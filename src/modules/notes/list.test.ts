import { describe, expect, it } from 'vitest'
import type { ImportContext } from '../../shared/core/importing.ts'
import type { Note } from '../../app/model.ts'
import { noteFeed, noteMarkdown } from './feed.ts'
import { attachable, findGoal, goalPick, movedBack } from './goal.ts'
import { goalsPeriod } from './goalPeriod.ts'
import { goalSteps, takeToday, tasksFromGoals, tasksFromUnsorted } from './goalSteps.ts'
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
  withGoal,
  withKind,
  withList,
} from './inbox.ts'
import { LIST_PREVIEW, listLeftText, listPreviewText, listSkippedText } from './labels.ts'
import {
  addedStands,
  captureForList,
  findList,
  listBoard,
  listDraft,
  listNamed,
  listsOf,
  newList,
  splitItems,
  undoAdded,
} from './list.ts'
import { withPlan } from './plan.ts'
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
    expect(goalsPeriod([list, task], { from: '2026-12-01', to: '2026-12-31' })).toEqual({ goals: 0, moves: [], undated: 0 })
    expect(somedayOf([list])).toEqual([])
    expect(inboxOf([list])).toEqual([])
    expect(ids(attachable('G', notes))).toBe('t')
    const [row] = noteFeed([list])
    expect([row?.detail, row?.link]).toEqual(['список', '/list/L'])
    expect(noteMarkdown([list])).toContain('Покупки — список')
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
    expect(row('a')).toMatchObject({ detail: 'дело · в списке «Покупки»', link: '/list/L' })
    expect(row('b')).toMatchObject({ detail: 'дело · в плане на 30.12 · в списке «Покупки»', link: '/list/L' })
    expect(row('c')?.link).toBe('/list/L')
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
