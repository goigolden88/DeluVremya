import { describe, expect, it } from 'vitest'
import type { ImportContext } from '../../shared/core/importing.ts'
import type { Note } from '../../app/model.ts'
import { noteFeed, noteMarkdown } from './feed.ts'
import { attachable, findGoal, goalPick, movedBack } from './goal.ts'
import { goalsPeriod } from './goalPeriod.ts'
import { goalSteps, takeToday, tasksFromGoals, tasksFromLists, tasksFromUnsorted } from './goalSteps.ts'
import { importNotes } from './import.ts'
import {
  goalIdOf,
  goalOf,
  goalsOf,
  inboxOf,
  isUnsorted,
  listIdOf,
  listIds,
  listOf,
  markDone,
  reopen,
  withGoal,
  withKind,
  withList,
} from './inbox.ts'
import {
  LIST_PREVIEW,
  listDeleteText,
  listKeptText,
  listLeftText,
  listPreviewText,
  listSkippedText,
  listStayText,
  relistedLine,
} from './labels.ts'
import {
  addedStands,
  captureForList,
  clearDone,
  clearedStands,
  findList,
  listBoard,
  listDraft,
  listNamed,
  listPick,
  listRemoval,
  listsOf,
  newList,
  planTrip,
  removedText,
  removeList,
  renameList,
  splitItems,
  tripOf,
  tripToday,
  undoAdded,
  undoCleared,
} from './list.ts'
import { dayPlan, withPlan } from './plan.ts'
import { occurrence, patternsOf } from './repeat.ts'
import { NO_STUCK, somedayOf, staleTasks, stuckGoals, stuckQuestion } from './review.ts'

const TODAY = '2026-12-29'

function note(id: string, over: Partial<Note> = {}): Note {
  return {
    id,
    updatedAt: '2026-12-28T10:00:00.000Z',
    text: `запись ${id}`,
    kind: 'task',
    capturedOn: '2026-12-28',
    plannedFor: null,
    status: 'open',
    ...over,
  }
}

const shop = note('L', { kind: 'goal', list: true, status: 'dropped', text: 'Покупки', capturedOn: '2026-10-01' })
const goal = note('G', { kind: 'goal', text: 'Мастерская', capturedOn: '2026-12-27' })
const item = (id: string, over: Partial<Note> = {}) => note(id, { refs: ['list:L'], ...over })
const ids = (list: readonly Note[]) => list.map((each) => each.id).join(' ')

describe('деление набранного на пункты — Р-141', () => {
  it.each([
    ['лампочка, батарейки, краска', ['лампочка', 'батарейки', 'краска']],
    ['молоко 1,5 л, хлеб', ['молоко 1,5 л', 'хлеб']],
    ['гвозди 1, 2 шурупа', ['гвозди 1', '2 шурупа']],
    [',, лампочка , ,', ['лампочка']],
    ['Краска белая, 1 л\nКисть', ['Краска белая, 1 л', 'Кисть']],
    ['лампочка\r\n\r\n  краска  \n', ['лампочка', 'краска']],
    // Перенос в конце — не «несколько строк»: вторая пуста.
    ['лампочка, краска\n', ['лампочка', 'краска']],
    ['  ', []],
    [', ,', []],
  ])('«%s»', (text, parts) => {
    expect(splitItems(text)).toEqual(parts)
  })

  it('уже открытое в этом списке не встаёт и названо; сделанное и чужое — не помеха', () => {
    const notes = [
      shop,
      item('a', { text: 'Батарейки' }),
      item('b', { text: 'Губки', status: 'done', doneOn: TODAY }),
      note('c', { text: 'Краска' }),
      item('d', { text: 'Ёлка', plannedFor: TODAY }),
    ]
    const draft = listDraft('батарейки, губки, краска, елка', false, 'L', notes)
    expect(draft).toEqual({ add: ['губки', 'краска'], present: ['батарейки', 'елка'], twice: [] })
    expect(listSkippedText(draft)).toBe('Уже есть: батарейки, елка')
  })

  it('набранное дважды встаёт один раз', () => {
    const draft = listDraft('хлеб, соль, Хлеб', false, 'L', [shop])
    expect(draft).toEqual({ add: ['хлеб', 'соль'], present: [], twice: ['Хлеб'] })
    expect(listSkippedText(draft)).toBe('Набрано дважды: Хлеб')
  })

  it('«Одним пунктом» — всё набранное одной записью', () => {
    expect(listDraft(' Краска белая, 1 л ', true, 'L', [shop]).add).toEqual(['Краска белая, 1 л'])
    expect(listDraft('раз\nдва', true, 'L', [shop]).add).toEqual(['раз\nдва'])
    expect(listDraft('  ', true, 'L', [shop]).add).toEqual([])
  })

  it('что получится — числом и словами; длинное не расписывается целиком', () => {
    expect(listPreviewText(['лампочка', 'батарейки', 'краска'], false)).toBe('Добавится 3: лампочка · батарейки · краска')
    expect(listPreviewText(['Краска белая, 1 л'], true)).toBe('Добавится одним пунктом')
    const many = Array.from({ length: LIST_PREVIEW + 20 }, (_, i) => `п${i}`)
    expect(listPreviewText(many, false)).toMatch(/^Добавится 30: п0 .* · и ещё 20$/)
  })
})

describe('список и его пункты', () => {
  it('новый — запись «замысел» с пометкой, для прежних сборок отброшенная', () => {
    expect(newList('  Дом   и дача ', TODAY)).toMatchObject({
      text: 'Дом и дача', kind: 'goal', list: true, status: 'dropped', capturedOn: TODAY, plannedFor: null,
    })
    expect(newList('  ', TODAY)).toBeNull()
  })

  it('такой уже есть — регистр и «ё» не в счёт; удалённый и замысел с тем же именем — не он', () => {
    const tree = note('T', { ...shop, id: 'T', text: 'Ёлка' })
    expect(listNamed(' елка', [shop, tree])?.id).toBe('T')
    expect(listNamed('мастерская', [goal])).toBeNull()
    expect(listNamed('покупки', [{ ...shop, deleted: true }])).toBeNull()
  })

  it('чипы — по алфавиту, число — открытые, вместе с теми, что в плане', () => {
    const home = { ...shop, id: 'H', text: 'дом' }
    const notes = [shop, home, item('a'), item('b', { plannedFor: TODAY }), item('c', { status: 'done' }), item('d', { deleted: true })]
    expect(listsOf(notes).map(({ list, open }) => `${list.text} ${open}`)).toEqual(['дом 0', 'Покупки 2'])
  })

  it('порядок — как написаны, новые внизу; сделанные отдельно, снятая галочка — на своё место', () => {
    const batch = captureForList(['лампочка', 'батарейки', 'краска'], TODAY, 'L')
    const old = item('Z', { capturedOn: '2026-12-01' })
    const notes = [shop, ...[...batch].reverse(), old]
    expect(listBoard('L', notes).open.map((each) => each.text)).toEqual(['запись Z', 'лампочка', 'батарейки', 'краска'])
    const [, second] = batch
    const ticked = notes.map((each) => (each === second ? markDone(each, TODAY) : each))
    expect(listBoard('L', ticked).open.map((each) => each.text)).toEqual(['запись Z', 'лампочка', 'краска'])
    expect(listBoard('L', ticked).done.map((each) => each.text)).toEqual(['батарейки'])
  })

  it('под названием: осталось, всё сделано, пусто', () => {
    expect([listLeftText(3, 1), listLeftText(0, 2), listLeftText(0, 0)]).toEqual(['осталось 3', 'всё сделано', 'пунктов пока нет'])
  })

  it('«Отменить» убирает только добавленное; отметили одно — отменять уже нечего', () => {
    const batch = captureForList(['соль', 'хлеб'], TODAY, 'L')
    const notes = [shop, item('a'), ...batch]
    expect(undoAdded(batch, notes).map((each) => [each.text, each.deleted])).toEqual([['соль', true], ['хлеб', true]])
    const later = notes.map((each) => (each === batch[0] ? { ...markDone(each, TODAY), updatedAt: '2099-01-01T00:00:00.000Z' } : each))
    expect(addedStands(batch, later)).toBe(false)
    expect(undoAdded(batch, later)).toEqual([])
    expect(addedStands([], notes)).toBe(false)
  })

  it('повтор из списка: пункт дня — в том же списке, образца в нём нет', () => {
    const pattern = item('P', { repeat: { from: TODAY, every: 'days', step: 1 } })
    const day = occurrence(pattern, TODAY)
    expect(ids(listBoard('L', [shop, pattern, day]).open)).toBe(day.id)
    expect(ids(patternsOf([shop, pattern]))).toBe('P')
  })

  it('замысел и список у дела — порознь; сменило вид — из списка вышло, «Отменить» вернёт оба', () => {
    const both = withGoal(item('a'), 'G')
    expect([goalIdOf(both), listIdOf(both)]).toEqual(['G', 'L'])
    expect(listIdOf(withGoal(both, null))).toBe('L')
    expect(withList(both, null).refs).toEqual(['note:G'])
    const thought = withKind(both, 'thought')
    expect(thought.refs).toEqual(['note:G'])
    expect(movedBack(both, thought).refs?.slice().sort()).toEqual(['list:L', 'note:G'])
    expect(movedBack(both, withKind(both, 'goal')).refs?.slice().sort()).toEqual(['list:L', 'note:G'])
    // Вид сменила прежняя сборка: ссылка осталась, но у мысли она молчит.
    expect(listIdOf({ ...both, kind: 'thought' })).toBeNull()
  })
})

describe('список дела из карточки — Р-143', () => {
  const home = { ...shop, id: 'H', text: 'дом' }
  const all = [shop, home, goal]

  it('замысел и список — в любом порядке, друг друга не снимают; другой список заменяет прежний', () => {
    const plain = note('a')
    const both = ['list:L', 'note:G']
    expect(withList(withGoal(plain, 'G'), 'L').refs?.slice().sort()).toEqual(both)
    expect(withGoal(withList(plain, 'L'), 'G').refs?.slice().sort()).toEqual(both)
    const moved = withList(withGoal(withList(plain, 'L'), 'G'), 'H')
    expect([goalIdOf(moved), listIdOf(moved)]).toEqual(['G', 'H'])
    expect(withGoal(withList(moved, null), null).refs).toBeUndefined()
  })

  it('выбор: списки по алфавиту — у дела, и у сделанного; у мысли, замысла и без списков поля нет', () => {
    const pick = (each: Note, notes: readonly Note[] = all) => {
      const { list, choices } = listPick(each, notes)
      return `${list?.id ?? '—'}: ${ids(choices)}`
    }
    expect(pick(item('a'))).toBe('L: H L')
    expect(pick(note('a', { status: 'done' }))).toBe('—: H L')
    expect(pick(note('a', { kind: 'thought', refs: ['list:L'] }))).toBe('—: ')
    expect(pick(goal)).toBe('—: ')
    expect(pick(item('a'), [goal])).toBe('—: ')
    expect(pick(item('a'), [{ ...shop, deleted: true }, home])).toBe('—: H')
    // Убранное из списка сделанное — без списка; выбрали его снова — опять в «Сделано» (Р-142).
    const cleared = note('a', { status: 'done', doneOn: TODAY, refs: ['was:L'] })
    expect(pick(cleared)).toBe('—: H L')
    expect(ids(listBoard('L', [shop, withList(cleared, 'L')]).done)).toBe('a')
  })

  it('«без списка» — в неразобранном, если нет дня', () => {
    const free = withList(item('a'), null)
    expect(ids(inboxOf([...all, free]))).toBe('a')
    expect(inboxOf([...all, withPlan(free, TODAY)])).toEqual([])
    expect([relistedLine(null), relistedLine('Дом')]).toEqual(['Убрано из списка', 'Теперь в списке «Дом»'])
  })
})

describe('откуда взять дело в план: три чипа — Р-143', () => {
  const both = withGoal(item('b', { capturedOn: '2026-12-20' }), 'G')
  const notes = [
    shop,
    { ...shop, id: 'H', text: 'Дом' },
    { ...shop, id: 'E', text: 'Аптека' },
    goal,
    item('a'),
    both,
    item('h', { refs: ['list:H'] }),
    item('p', { plannedFor: '2026-12-30' }),
    item('d', { status: 'done', doneOn: TODAY }),
    item('s', { status: 'someday' }),
    item('r', { repeat: { from: TODAY, every: 'days', step: 1 } }),
    note('g', { refs: ['note:G'] }),
    note('u'),
  ]
  const chips = (all: readonly Note[]) => [
    tasksFromGoals(all, TODAY).map(({ goal: own, tasks }) => `${own.id}: ${ids(tasks)}`).join('; '),
    tasksFromLists(all).map(({ list, tasks }) => `${list.id}: ${ids(tasks)}`).join('; '),
    ids(tasksFromUnsorted(all)),
  ]

  it('из списков — открытые не в плане, списки по алфавиту, порядок как на экране; дело с замыслом — в обоих', () => {
    expect(chips(notes)).toEqual(['G: b g', 'H: h; L: b a', 'u'])
    expect(tasksFromLists([shop, goal])).toEqual([])
  })

  it('поставлено в план — ушло отовсюду; убрано из плана — вернулось и туда и туда', () => {
    const swap = (next: Note | null) => notes.map((each) => (each.id === next?.id ? next : each))
    const put = takeToday(both, TODAY)
    expect(chips(swap(put))).toEqual(['G: g', 'H: h; L: a', 'u'])
    expect(chips(swap(put && withPlan(put, null)))).toEqual(chips(notes))
  })
})

describe('пункты живого списка — не неразобранное и не висяки', () => {
  const old = item('a', { capturedOn: '2026-06-01' })
  const free = note('b', { capturedOn: '2026-06-02' })

  it('список жив — нет ни там, ни там; удалён — открытое без дня снова там', () => {
    const live = [shop, old, free]
    expect(ids(inboxOf(live))).toBe('b')
    expect(ids(tasksFromUnsorted(live))).toBe('b')
    expect(ids(staleTasks(live, TODAY, 30))).toBe('b')
    expect(stuckQuestion(live, TODAY, { stale: 30, goal: 28 }, NO_STUCK)?.note.id).toBe('b')

    const dead = [{ ...shop, deleted: true }, old, item('p', { plannedFor: TODAY }), item('d', { status: 'done' }), free]
    expect(ids(inboxOf(dead))).toBe('b a')
    expect(ids(staleTasks(dead, TODAY, 30))).toBe('a b')
    expect(stuckQuestion(dead, TODAY, { stale: 30, goal: 28 }, NO_STUCK)?.note.id).toBe('a')
    expect(listOf(old, dead)).toBeNull()
  })

  it('список удалили там, пункт дописали здесь — пункт в неразобранном, а не потерян', () => {
    const [late] = captureForList(['соль'], TODAY, 'L')
    expect(late && isUnsorted(late, listIds([{ ...shop, deleted: true }]))).toBe(true)
    // Надгробие ещё или уже не лежит вовсе — то же.
    expect(late && inboxOf([late])).toEqual([late])
  })

  it('пункт замысла — «дальше» и «Из замыслов», и в план берётся', () => {
    const both = withGoal(item('a'), 'G')
    const notes = [shop, goal, both]
    expect(goalSteps(notes, TODAY).map(({ task }) => task.id)).toEqual(['a'])
    expect(tasksFromGoals(notes, TODAY).map(({ tasks }) => ids(tasks))).toEqual(['a'])
    expect(takeToday(both, TODAY)?.plannedFor).toBe(TODAY)
    expect(listIdOf(withPlan(both, TODAY))).toBe('L')
  })
})

describe('список — не замысел, каким бы ни был его статус', () => {
  it.each(['dropped', 'open', 'done', 'someday'] as const)('%s', (status) => {
    const list = { ...shop, status, ...(status === 'done' ? { doneOn: TODAY } : {}) }
    const task = note('t', { refs: ['note:L'] })
    const notes = [list, goal, task]
    expect(findList('L', notes)).toBe(list)
    expect(findList('G', notes)).toBeNull()
    expect(ids(goalsOf(notes))).toBe('G')
    expect(findGoal('L', notes)).toBeNull()
    expect(goalOf(task, notes)).toBeNull()
    expect(ids([...goalPick(task, goalsOf(notes), notes).choices])).toBe('G')
    expect(goalSteps([list, task], TODAY)).toEqual([])
    expect(stuckGoals([list], TODAY, 28)).toEqual([])
    expect(goalsPeriod([list, task], { from: '2026-12-01', to: '2026-12-31' })).toEqual({
      goals: 0,
      moves: [],
      still: [],
      undated: 0,
    })
    expect(somedayOf([list])).toEqual([])
    expect(inboxOf([list])).toEqual([])
    expect(ids(attachable('G', notes))).toBe('t')
    const [row] = noteFeed([list])
    expect([row?.detail, row?.link]).toEqual(['список', '/list/L'])
    expect(noteMarkdown([list])).toContain('Покупки — список')
  })
})

describe('«Убрать сделанное» — Р-142', () => {
  const merged = (notes: readonly Note[], next: readonly Note[]) =>
    [...notes, ...next.filter((each) => !notes.some((note) => note.id === each.id))].map(
      (each) => next.find((one) => one.id === each.id) ?? each,
    )
  const board = (notes: readonly Note[]) => {
    const { open, done } = listBoard('L', notes)
    return `${ids(open)} / ${ids(done)}`
  }
  const done = (id: string, over: Partial<Note> = {}) => item(id, { status: 'done', doneOn: TODAY, ...over })
  const notes = [shop, item('a'), done('b'), done('c', { plannedFor: TODAY, refs: ['list:L', 'note:G'] }), note('x', { status: 'done', refs: ['list:H'] })]

  it('из списка ушли, сами целы: статус, день и план прежние, связь — историей', () => {
    const gone = clearDone('L', notes)
    expect(gone.map((each) => [each.id, each.refs])).toEqual([['c', ['note:G', 'was:L']], ['b', ['was:L']]])
    expect(gone[0]).toMatchObject({ status: 'done', doneOn: TODAY, plannedFor: TODAY })
    const after = merged(notes, gone)
    expect(board(after)).toBe('a / ')
    expect(ids(dayPlan(after, TODAY).done)).toBe('c')
    expect(noteFeed(after).map((each) => each.id)).toContain('b')
    expect(clearDone('L', after)).toEqual([])
  })

  it('тридцать — одним действием', () => {
    const many = Array.from({ length: 30 }, (_, i) => done(`m${i}`))
    expect(clearDone('L', [shop, ...many])).toHaveLength(30)
  })

  it('«Отменить» возвращает убранное; открытое тем временем и удалённое не трогает', () => {
    const after = merged(notes, clearDone('L', notes))
    expect(clearedStands('L', ['b', 'c'], after)).toBe(true)
    expect(board(merged(after, undoCleared('L', ['b', 'c'], after)))).toBe('a / c b')
    const later = after.map((each) => (each.id === 'b' ? reopen(each) : each.id === 'c' ? { ...each, deleted: true } : each))
    expect(clearedStands('L', ['b', 'c'], later)).toBe(false)
    expect(undoCleared('L', ['b', 'c'], later)).toEqual([])
  })

  it('сняли галочку с убранного — снова в списке; отметили опять — в «Сделано», а не пропало', () => {
    const [cleared] = clearDone('L', [shop, done('b')])
    if (!cleared) throw new Error('не убралось')
    const back = reopen(cleared)
    expect(listIdOf(back)).toBe('L')
    expect(board([shop, back])).toBe('b / ')
    expect(inboxOf([shop, back])).toEqual([])
    expect(board([shop, markDone(back, TODAY)])).toBe(' / b')
    // Списка тем временем не стало — открытое в неразобранном.
    expect(ids(inboxOf([{ ...shop, deleted: true }, back]))).toBe('b')
    expect(withKind(back, 'thought').refs).toBeUndefined()
  })

  it('отметка обычного пункта связей не переставляет', () => {
    expect(markDone(item('a', { refs: ['list:L', 'note:G'] }), TODAY).refs).toEqual(['list:L', 'note:G'])
  })

  it('два устройства: здесь убрали, там отметили ещё — он в «Сделано», убранные не вернулись', () => {
    const there = markDone(item('a'), TODAY)
    expect(board(merged(merged(notes, clearDone('L', notes)), [there]))).toBe(' / a')
  })
})

describe('«Весь список — в план» — Р-142', () => {
  const live = [shop, item('a'), item('b'), item('c', { status: 'done' })]

  it('одно обычное дело с названием списка; второй раз за день не встаёт', () => {
    const [trip, ...rest] = planTrip('L', live, TODAY)
    if (!trip) throw new Error('не встало')
    expect(rest).toEqual([])
    expect(trip).toMatchObject({ text: 'Покупки', kind: 'task', status: 'open', plannedFor: TODAY, refs: ['trip:L'] })
    const after = [...live, trip]
    expect(planTrip('L', after, TODAY)).toEqual([])
    expect(tripToday('L', after, TODAY)).toBe(trip)
    // Пунктом списка не считается; из плана — в неразобранное.
    expect(ids(listBoard('L', after).open)).toBe('a b')
    expect(ids(inboxOf([...live, withPlan(trip, null)]))).toBe(trip.id)
  })

  it('сделанное и вчерашнее — не помеха; отметка пунктов не трогает', () => {
    const [trip] = planTrip('L', live, TODAY)
    if (!trip) throw new Error('не встало')
    const after = [...live, markDone(trip, TODAY), { ...trip, id: 'old', plannedFor: '2026-12-28' }]
    expect(planTrip('L', after, TODAY)).toHaveLength(1)
    expect(ids(listBoard('L', after).open)).toBe('a b')
  })

  it('открытых пунктов нет или списка нет — ставить нечего', () => {
    expect(planTrip('L', [shop, item('c', { status: 'done' })], TODAY)).toEqual([])
    expect(planTrip('L', [{ ...shop, deleted: true }, item('a')], TODAY)).toEqual([])
  })

  it('в строке плана — сколько осталось; переименован — тот же список, удалён — обычное дело', () => {
    const trip = note('t', { text: 'Покупки', plannedFor: TODAY, refs: ['trip:L'] })
    expect(tripOf(trip, live)).toMatchObject({ list: shop, left: 'осталось 2' })
    const renamed = { ...shop, text: 'Магазин' }
    expect(tripOf(trip, [renamed, item('a')])).toMatchObject({ list: renamed, left: 'осталось 1' })
    expect(tripOf(trip, [{ ...shop, deleted: true }, item('a')])).toBeNull()
    expect(tripOf(item('a'), live)).toBeNull()
  })
})

describe('«Править» список — Р-142', () => {
  const home = { ...shop, id: 'H', text: 'Дом' }
  const typed = (text: string) => ({ ...shop, text })

  it('название — одной строкой, поверх свежей записи; своё название не занято', () => {
    const fresh = [{ ...shop, updatedAt: '2026-12-29T09:00:00.000Z', refs: ['x:1'] }, home]
    expect(renameList(fresh, shop, typed(' Магазин  у дома '), {})?.records).toEqual([{ ...fresh[0], text: 'Магазин у дома' }])
    expect(renameList(fresh, shop, typed('покупки'), {})?.records).toHaveLength(1)
  })

  it('занято другим списком — не пишется; удалённый и замысел — не помеха', () => {
    expect(renameList([shop, home], shop, typed(' дом'), {})).toBeNull()
    expect(renameList([shop, { ...home, deleted: true }, goal], shop, typed('Дом'), {})?.result.kind).toBe('saved')
    expect(renameList([shop, goal], shop, typed('Мастерская'), {})?.result.kind).toBe('saved')
  })

  it('поправили там — сказано; удалили там — не пишется, пока не согласились вернуть', () => {
    const there = { ...shop, text: 'Рынок' }
    expect(renameList([there], shop, typed('Магазин'), {})?.result).toMatchObject({ kind: 'over', was: there })
    const gone = [{ ...shop, deleted: true }, home]
    expect(renameList(gone, shop, typed('Магазин'), {})).toMatchObject({ result: { kind: 'gone' }, records: [] })
    expect(renameList(gone, shop, typed('Магазин'), { revive: true })?.records[0]).toMatchObject({ text: 'Магазин' })
    expect(renameList(gone, shop, typed('Дом'), { revive: true })).toBeNull()
  })
})

describe('удаление списка — Р-142', () => {
  const both = item('g', { refs: ['list:L', 'note:G'] })
  const planned = item('p', { plannedFor: TODAY })
  const bought = item('d', { status: 'done', doneOn: TODAY })
  const pattern = item('r', { repeat: { from: TODAY, every: 'days', step: 1 } })
  const later = item('s', { status: 'someday' })
  const all = [shop, goal, item('a'), item('b'), both, planned, bought, pattern, later]
  const after = (gone: readonly Note[], notes: readonly Note[] = all) =>
    notes.map((each) => gone.find((one) => one.id === each.id) ?? each)

  it('в вопросе — сколько открытых и сколько останется при любом ответе', () => {
    expect(listRemoval('L', all)).toMatchObject({ open: 4, kept: 2, drop: ['a', 'b'] })
    expect(listDeleteText('Покупки', 4)).toBe('Удалить список «Покупки»? В нём 4 открытых пункта.')
    expect(listDeleteText('Покупки', 0)).toBe('Удалить список «Покупки»?')
    expect(listKeptText(2, 4)).toBe('Из них 2 — в плане или у замысла: «Удалить и пункты» их не тронет.')
    expect([listKeptText(0, 4), listKeptText(1, 1), listKeptText(3, 3)].map((text) => text.split(' — ')[0])).toEqual(['', 'Он', 'Все они'])
  })

  it('пункты замысла в работе и плана в неразобранное не лягут — числом до и после; нет таких — слов нет', () => {
    const { stay } = listRemoval('L', all)
    expect(stay).toEqual({ goal: 1, plan: 1, unsorted: 2 })
    expect(listStayText(stay)).toBe('«Оставить пункты»: у замысла — 1, в плане — 1, в «Неразобранном» — 2.')
    expect(removedText('L', all, removeList('L', all))).toBe(
      'Открытые пункты: у замысла — 1, в плане — 1, в «Неразобранном» — 2.',
    )
    expect(removedText('L', all, removeList('L', all, listRemoval('L', all).drop))).toBe(
      'Открытые пункты: у замысла — 1, в плане — 1, удалено — 2.',
    )
    // Замысел достигнут — его пункт ляжет в неразобранное; остался только план — слова есть, нулевых частей нет (Р-148).
    const reached = all.map((each) => (each.id === 'G' ? markDone(each, TODAY) : each))
    expect(listRemoval('L', reached).stay).toEqual({ goal: 0, plan: 1, unsorted: 3 })
    expect(listStayText(listRemoval('L', reached).stay)).toBe('«Оставить пункты»: в плане — 1, в «Неразобранном» — 3.')
    expect(removedText('L', reached, removeList('L', reached))).toBe('Открытые пункты: в плане — 1, в «Неразобранном» — 3.')
    expect(removedText('L', reached, removeList('L', reached, listRemoval('L', reached).drop))).toBe(
      'Открытые пункты: в плане — 1, в «Неразобранном» — 1, удалено — 2.',
    )
    // Ни замысла в работе, ни плана — все и правда в неразобранном: слов нет.
    const loose = reached.filter((each) => each.id !== 'p')
    expect(listRemoval('L', loose).stay).toEqual({ goal: 0, plan: 0, unsorted: 3 })
    expect([listStayText(listRemoval('L', loose).stay), removedText('L', loose, removeList('L', loose))]).toEqual(['', ''])
  })

  it('«Пункты — в неразобранное»: уходит один список, открытые без дня — в неразобранном', () => {
    const gone = removeList('L', all)
    expect(gone.map((each) => [each.id, each.deleted])).toEqual([['L', true]])
    // Дело замысла `g` — у замысла в работе, а не здесь (Р-144).
    expect(ids(inboxOf(after(gone)))).toBe('b a')
  })

  it('«Удалить и пункты»: у замысла, в плане, сделанный, образец и отложенный — на местах', () => {
    const gone = removeList('L', all, listRemoval('L', all).drop)
    expect(ids(gone)).toBe('L a b')
    const left = after(gone).filter((each) => !each.deleted)
    expect(ids(left)).toBe('G g p d r s')
    expect(ids(dayPlan(left, TODAY).open)).toBe('p')
    expect(ids(patternsOf(left))).toBe('r')
  })

  it('пока спрашивали: дописанный пункт цел, поставленный в план и отмеченный — тоже', () => {
    const drop = listRemoval('L', all).drop
    const fresh = [
      ...all.map((each) => (each.id === 'a' ? withPlan(each, TODAY) : each.id === 'b' ? markDone(each, TODAY) : each)),
      item('new'),
    ]
    expect(ids(removeList('L', fresh, drop))).toBe('L')
    expect(removeList('L', [{ ...shop, deleted: true }, item('a')], ['a'])).toEqual([])
  })

  it('список вернули — он снова со своими пунктами', () => {
    const gone = removeList('L', all, ['a', 'b'])
    const back = after(gone).map(({ deleted: _deleted, ...rest }): Note => rest)
    expect(ids(listBoard('L', back).open)).toBe('a b g p')
    expect(ids(listBoard('L', back).done)).toBe('d')
  })
})

describe('Лента и выгрузка', () => {
  it('пункт — «в списке „Покупки“», тап — экран списка; список удалён — обычное дело', () => {
    const notes = [
      shop,
      item('a'),
      item('b', { plannedFor: '2026-12-30' }),
      item('c', { status: 'done', doneOn: '2026-12-28' }),
      item('d', { status: 'someday' }),
      item('p', { repeat: { from: TODAY, every: 'days', step: 1 } }),
    ]
    const row = (id: string, all: readonly Note[] = notes) => noteFeed(all).find((each) => each.id === id)
    expect(row('a')).toMatchObject({ detail: 'дело · в списке «Покупки»', link: '/list/L?open=a' })
    expect(row('b')).toMatchObject({ detail: 'дело · в плане на 30.12 · в списке «Покупки»', link: '/list/L?open=b' })
    expect(row('c')?.link).toBe('/list/L?open=c')
    expect(row('L')?.link).toBe('/list/L')
    // На экране списка их нет — и ссылки туда нет.
    expect(row('d')?.link).toBeUndefined()
    expect(row('p')?.link).toBe('/inbox?open=p')
    expect(row('a')?.extra).toContain('Покупки')
    expect(noteMarkdown(notes)).toContain('запись a — дело · в списке «Покупки»')
    expect(noteMarkdown(notes)).not.toContain('отброшено')

    const dead = [{ ...shop, deleted: true }, item('a')]
    expect(row('a', dead)).toMatchObject({ detail: 'дело', link: '/inbox?open=a' })
  })
})

describe('импорт списков не знает', () => {
  it('пометка и связь из файла не берутся', () => {
    let next = 0
    const ctx = { now: '2026-12-29T10:00:00.000Z', newId: () => `N${(next += 1)}` } as ImportContext
    const plan = importNotes([{ text: 'Покупки', kind: 'goal', list: true }, { text: 'Соль', refs: ['list:L'] }], { notes: [] }, ctx)
    expect(plan.writes.notes).toEqual([
      expect.not.objectContaining({ list: true }),
      expect.not.objectContaining({ refs: expect.anything() }),
    ])
    expect(plan.writes.notes?.[0]).toMatchObject({ kind: 'goal', status: 'open' })
  })
})
