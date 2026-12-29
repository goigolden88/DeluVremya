import { describe, expect, it } from 'vitest'
import type { Note } from '../../app/model.ts'
import { noteLink } from './feed.ts'
import {
  attachable,
  attachDetail,
  captureForGoal,
  entryDetail,
  findAttachable,
  findGoal,
  goalBoard,
  goalLink,
  goalPick,
  goalTitle,
  goalVision,
  nextIdOf,
  replyStands,
  replyText,
  undoReply,
  withNext,
  type GoalReply,
} from './goal.ts'
import { goalIdOf, goalsOf, isUnsorted, markDone, noteRef, queryWords, withGoal, withKind } from './inbox.ts'
import { goalGoneText, inPlanText, reachedLine } from './labels.ts'
import { withPlan } from './plan.ts'

function note(id: string, over: Partial<Note> = {}): Note {
  return {
    id,
    updatedAt: '2026-10-11T10:00:00.000Z',
    text: `Запись ${id}`,
    kind: 'task',
    capturedOn: '2026-10-10',
    plannedFor: null,
    status: 'open',
    ...over,
  }
}

const goal = note('g', { kind: 'goal', text: 'Выучить испанский\nЧитать книги без словаря\n\nЧерез год' })
const of = (id: string, over: Partial<Note> = {}) => note(id, { refs: [noteRef('g')], ...over })

describe('экран замысла — Р-103', () => {
  it('название — первая строка, видение — остальное', () => {
    expect(goalTitle(goal)).toBe('Выучить испанский')
    expect(goalVision(goal)).toBe('Читать книги без словаря\n\nЧерез год')
    expect(goalVision(note('x', { kind: 'goal', text: 'Одна строка' }))).toBe('')
  })

  it('адрес — #/goal/<id>', () => {
    expect(goalLink('01ABC')).toBe('/goal/01ABC')
  })

  it('замысел находится, пока он живой замысел — в работе или достигнут', () => {
    const done = note('d', { kind: 'goal', status: 'done', doneOn: '2026-10-11' })
    const notes = [goal, done, note('t'), note('x', { kind: 'goal', deleted: true })]
    expect(findGoal('g', notes)).toBe(goal)
    expect(findGoal('d', notes)).toBe(done)
    expect(findGoal('t', notes)).toBeNull()
    expect(findGoal('x', notes)).toBeNull()
    expect(findGoal('нет', notes)).toBeNull()
  })

  it('подпись: дело открыто, в плане, сделано; мысль', () => {
    expect(entryDetail(of('a'))).toBe('дело · открыто')
    expect(entryDetail(of('b', { plannedFor: '2026-10-15' }))).toBe('дело · в плане на 15.10')
    expect(entryDetail(of('c', { status: 'done', doneOn: '2026-10-14', plannedFor: '2026-10-12' }))).toBe(
      'дело · сделано 14.10',
    )
    expect(entryDetail(of('d', { kind: 'thought' }))).toBe('мысль')
  })

  it('карточка записи замысла — на его экране: и в плане, и сделанной, и отложенной — Р-144', () => {
    const shown: Partial<Note>[] = [
      {},
      { kind: 'thought' },
      { plannedFor: '2026-10-15' },
      { status: 'done', doneOn: '2026-10-14' },
      { status: 'someday' },
    ]
    for (const over of shown) expect(noteLink(of('a', over), [goal, of('a', over)])).toBe('/goal/g?open=a')
    // Отброшенного на экране нет; повтор — в своём блоке на «Заметках».
    expect(noteLink(of('a', { status: 'dropped' }), [goal])).toBeNull()
    expect(noteLink(of('p', { repeat: { from: '2026-10-01', every: 'days', step: 1 } }), [goal])).toBe('/inbox?open=p')
  })

  it('замысел достигнут: без дня — на «Заметках», остальное — на его экране; удалён — только «Заметки» — Р-144', () => {
    const reached = markDone(goal, '2026-10-11')
    expect(noteLink(of('a'), [reached])).toBe('/inbox?open=a')
    expect(noteLink(of('a', { plannedFor: '2026-10-15' }), [reached])).toBe('/goal/g?open=a')
    expect(noteLink(of('a', { status: 'done', doneOn: '2026-10-10' }), [reached])).toBe('/goal/g?open=a')
    const gone = { ...goal, deleted: true }
    expect(noteLink(of('a'), [gone])).toBe('/inbox?open=a')
    expect(noteLink(of('a', { plannedFor: '2026-10-15' }), [gone])).toBeNull()
  })

  it('сам замысел — сразу своим экраном, и достигнутый', () => {
    expect(noteLink(goal, [goal])).toBe('/goal/g')
    expect(noteLink(markDone(goal, '2026-10-11'), [goal])).toBe('/goal/g')
  })

  it('добавленное — во входящих и сразу к замыслу', () => {
    const task = captureForGoal('  Купить учебник ', '2026-10-11', 'task', 'g')
    expect(task).toMatchObject({ text: 'Купить учебник', kind: 'task', capturedOn: '2026-10-11', plannedFor: null })
    expect(task && isUnsorted(task, new Set())).toBe(true)
    expect(task && goalIdOf(task)).toBe('g')
    const thought = captureForGoal('Сериалы с субтитрами', '2026-10-11', 'thought', 'g')
    if (thought === null) throw new Error('мысль не записалась')
    expect(goalIdOf(thought)).toBe('g')
    expect(captureForGoal('   ', '2026-10-11', 'task', 'g')).toBeNull()
  })
})

describe('раскладка экрана замысла — Р-139', () => {
  const ids = (notes: readonly Note[]) => notes.map((each) => each.id)
  const planned = { plannedFor: '2026-12-30' }
  const done = (doneOn: string, over: Partial<Note> = {}): Partial<Note> => ({ status: 'done', doneOn, ...over })
  const old = of('old', { capturedOn: '2026-09-01' })
  const mid = of('mid', { capturedOn: '2026-10-01' })
  const fresh = of('new', { capturedOn: '2026-11-01' })
  const undated = of('none', { capturedOn: null })
  const TODAY = '2026-12-28'
  const board = (notes: readonly Note[], of_: Note = goal) => goalBoard(of_, [of_, ...notes], TODAY)
  const next = (notes: readonly Note[], of_: Note = goal) => board(notes, of_).next?.id ?? null
  /** Замысел, где кнопкой выбрано дело `mid`. */
  const chosen = withNext(goal, 'mid')

  it('«дальше» — самое давнее не в плане; в одном дне — записанное раньше', () => {
    expect(next([fresh, old, mid])).toBe('old')
    expect(next([fresh, { ...old, ...planned }, mid])).toBe('mid')
    expect(next([of('b'), of('a')])).toBe('a')
  })

  it('без даты записи — после датированных; одно такое — «дальше» оно', () => {
    expect(next([undated, fresh])).toBe('new')
    expect(next([undated])).toBe('none')
    expect(ids(board([undated, fresh, old]).tasks)).toEqual(['new', 'none'])
  })

  it('выбранное рукой — впереди очереди, выбор один и чужих связей не трогает', () => {
    expect(next([old, mid, fresh], chosen)).toBe('mid')
    expect(ids(board([old, mid, fresh], chosen).tasks)).toEqual(['old', 'new'])
    expect(withNext({ ...goal, refs: ['dnevniki:x', 'next:old'] }, 'mid').refs).toEqual(['dnevniki:x', 'next:mid'])
    expect(nextIdOf(chosen)).toBe('mid')
    expect(nextIdOf(goal)).toBeNull()
  })

  it('выбранное в плане, сделано, отложено, удалено, мысль или у другого замысла — снова по порядку', () => {
    const unfit: Partial<Note>[] = [
      planned,
      done('2026-12-01'),
      { status: 'someday' },
      { status: 'dropped' },
      { deleted: true },
      { kind: 'thought' },
      { refs: [noteRef('o')] },
      { refs: [] },
    ]
    for (const over of unfit) expect(next([old, { ...mid, ...over }, fresh], chosen)).toBe('old')
    expect(next([old, fresh], chosen)).toBe('old')
    // Вернули из плана — опять оно.
    expect(next([old, withPlan({ ...mid, ...planned }, null)], chosen)).toBe('mid')
  })

  it('все в плане — ближайшее по дню, кривой день последним; остальные — в «Делах»', () => {
    const notes = [
      { ...old, plannedFor: 'когда-то' },
      { ...mid, plannedFor: '2027-01-02' },
      { ...fresh, plannedFor: '2026-12-30' },
    ]
    expect(next(notes)).toBe('new')
    expect(ids(board(notes).tasks)).toEqual(['old', 'mid'])
    expect(next([{ ...old, plannedFor: 'когда-то' }])).toBe('old')
  })

  it('все в плане, есть просроченное — «дальше» ближайшее с сегодняшнего дня — Р-140', () => {
    const late = { ...old, plannedFor: '2026-12-27' }
    expect(next([late, { ...mid, plannedFor: '2026-12-30' }, { ...fresh, plannedFor: TODAY }])).toBe('new')
    expect(next([late, { ...mid, plannedFor: '2027-01-02' }])).toBe('mid')
    // Период, который уже идёт, — сегодняшнее дело, а не просроченное; закончился — просрочен.
    const span = { ...fresh, plannedFor: '2026-12-26', plannedTo: '2026-12-29' }
    expect(next([late, span, { ...mid, plannedFor: '2026-12-29' }])).toBe('new')
    expect(next([{ ...span, plannedTo: '2026-12-27' }, { ...mid, plannedFor: '2026-12-29' }])).toBe('mid')
  })

  it('в плане только просроченные — «дальше» то, что ждёт дольше — Р-140', () => {
    expect(next([{ ...mid, plannedFor: '2026-12-27' }, { ...fresh, plannedFor: '2026-12-20' }])).toBe('new')
    // Есть дело не в плане — оно, как и было.
    expect(next([{ ...old, plannedFor: '2026-12-27' }, fresh])).toBe('new')
  })

  it('пусто — «дальше» нет и списки пусты; чужое, удалённое и отброшенное не видно', () => {
    const empty = { next: null, tasks: [], repeats: [], thoughts: [], done: [], someday: [], left: 0 }
    expect(board([])).toEqual(empty)
    expect(board([note('other'), of('gone', { deleted: true }), of('dropped', { status: 'dropped' })])).toEqual(empty)
    // Сделанное, мысли и отложенное «дальше» не бывают.
    expect(next([of('a', done('2026-12-01')), of('b', { kind: 'thought' }), of('c', { status: 'someday' })])).toBeNull()
  })

  it('у достигнутого «дальше» нет, незакрытое — всё в «Делах»', () => {
    const reached = { ...chosen, status: 'done' as const, doneOn: '2026-12-28' }
    const { next: none, tasks, left } = board([old, mid], reached)
    expect(none).toBeNull()
    expect(ids(tasks)).toEqual(['old', 'mid'])
    expect(left).toBe(2)
  })

  it('«Достигнут» говорит, куда легли дела и мысли, — Р-144', () => {
    const base = 'Замысел достигнут — убран из замыслов'
    expect(reachedLine(0, { tasks: 0, thoughts: 0 })).toBe(base)
    expect(reachedLine(3, { tasks: 3, thoughts: 0 })).toBe(`${base}; дел осталось 3 — они в «Неразобранном»`)
    expect(reachedLine(1, { tasks: 1, thoughts: 0 })).toBe(`${base}; дел осталось 1 — оно в «Неразобранном»`)
    expect(reachedLine(3, { tasks: 3, thoughts: 2 })).toBe(`${base}; дел осталось 3, мыслей 2 — они в «Неразобранном»`)
    expect(reachedLine(0, { tasks: 0, thoughts: 1 })).toBe(`${base}; мыслей 1 — она в «Неразобранном»`)
    // Стоящее в плане и в списке туда не идёт — и об этом не врём.
    expect(reachedLine(3, { tasks: 2, thoughts: 0 })).toBe(
      `${base}; дел осталось 3, из них 2 — в «Неразобранном», остальные в плане или в списке`,
    )
    expect(reachedLine(2, { tasks: 0, thoughts: 1 })).toBe(
      `${base}; дел осталось 2 — они в плане или в списке; мыслей 1 — в «Неразобранном»`,
    )
  })

  it('«Удалить» и «Сделать делом» предупреждают, сколько вернётся, — Р-144', () => {
    expect(goalGoneText(goal, 'delete', { tasks: 3, thoughts: 1 })).toBe(
      'Удалить замысел «Выучить испанский»? В «Неразобранное» вернётся: 3 дела и 1 мысль.',
    )
    expect(goalGoneText(goal, 'task', { tasks: 0, thoughts: 2 })).toBe(
      'Сделать замысел «Выучить испанский» делом? В «Неразобранное» вернётся: 2 мысли.',
    )
    expect(goalGoneText(goal, 'delete', { tasks: 0, thoughts: 0 })).toBe('Удалить замысел «Выучить испанский»?')
  })

  it('повтор — своей строкой, не «дальше» и не в счёте; его пункт — обычное дело с днём', () => {
    const pattern = of('p', { capturedOn: '2026-01-01', repeat: { from: '2026-01-01', every: 'days', step: 1 } })
    const item = of('p:2026-12-28', { plannedFor: '2026-12-28', refs: [noteRef('g'), 'repeat:p'] })
    expect(board([pattern])).toMatchObject({ next: null, tasks: [], left: 0 })
    expect(ids(board([pattern]).repeats)).toEqual(['p'])
    const { next: first, tasks, repeats, left } = board([pattern, item, old], withNext(goal, 'p'))
    expect([first?.id, ids(tasks), ids(repeats), left]).toEqual(['old', ['p:2026-12-28'], ['p'], 2])
    expect(next([pattern, item])).toBe('p:2026-12-28')
  })

  it('«Дела» — старые сверху, добавленное сегодня последним, вместе с теми, что в плане', () => {
    const added = captureForGoal('Купить краску', '2026-12-28', 'task', 'g')
    if (added === null) throw new Error('дело не записалось')
    expect(ids(board([added, fresh, { ...mid, ...planned }, old]).tasks)).toEqual(['mid', 'new', added.id])
  })

  it('«Когда-нибудь» — дела и мысли вместе; из «Мыслей» отложенная уходит', () => {
    const { thoughts, someday, left } = board([
      of('t', { kind: 'thought' }),
      of('later', { kind: 'thought', status: 'someday' }),
      of('task', { status: 'someday', capturedOn: '2026-09-01' }),
    ])
    expect(ids(thoughts)).toEqual(['t'])
    expect(ids(someday)).toEqual(['later', 'task'])
    expect(left).toBe(0)
  })

  it('«Сделано» — свежие сверху, в одном дне — отмеченное позже; без дня — внизу', () => {
    const notes = [
      of('noday', { status: 'done' }),
      of('a', done('2026-12-27', { updatedAt: '2026-12-27T10:00:00.000Z' })),
      of('b', done('2026-12-27', { updatedAt: '2026-12-27T09:00:00.000Z' })),
      of('c', done('2026-12-28')),
      of('odd', done('как-то')),
    ]
    expect(ids(board(notes).done)).toEqual(['c', 'a', 'b', 'odd', 'noday'])
  })

  it('в плане: день коротко, период — с последним днём, кривой — как лежит', () => {
    expect(inPlanText(of('a', planned))).toBe('в плане на 30.12')
    expect(inPlanText(of('a', { ...planned, plannedTo: '2027-01-02' }))).toBe('в плане на 30.12–02.01')
    expect(inPlanText(of('a', { plannedFor: 'скоро' }))).toBe('в плане на скоро')
  })
})

describe('отклик с «Отменить» на экране замысла — Р-139', () => {
  const TODAY = '2026-12-28'
  const make = (act: GoalReply['act'], before: Note, after: Note): GoalReply => ({ act, before, after, next: false })
  const task = of('t')
  const thought = of('m', { kind: 'thought' })

  it('в план: назван день, «Отменить» снимает и период', () => {
    const after: Note = { ...task, plannedFor: TODAY, plannedTo: '2026-12-30' }
    expect(replyText(make('planned', task, { ...task, plannedFor: TODAY }), 'g', TODAY)).toBe('В плане на сегодня')
    expect(replyText(make('planned', task, after), 'g', TODAY)).toBe('В плане на 28.12–30.12')
    expect(undoReply(make('planned', task, after), after, 'g')).toEqual(task)
  })

  it('просроченное на сегодня и обратно: день, период, «главное» и место — прежние — Р-140', () => {
    const late: Note = { ...task, plannedFor: '2026-12-25', plannedTo: '2026-12-27' }
    const main: Note = { ...task, plannedFor: '2026-12-27', main: true, order: 2 }
    for (const before of [late, main]) {
      const after = withPlan(before, TODAY)
      expect(after).toEqual({ ...task, plannedFor: TODAY })
      expect(undoReply(make('planned', before, after), { ...after, text: 'Поправлено' }, 'g')).toEqual({
        ...before,
        text: 'Поправлено',
      })
    }
  })

  it('«Сделать делом» и обратно: замысел тот же, правленый тем временем текст остаётся', () => {
    const after = withKind(thought, 'task')
    const reply = make('moved', thought, after)
    expect(replyText(reply, 'g', TODAY)).toBe('Теперь дело')
    expect(undoReply(reply, { ...after, text: 'Поправлено' }, 'g')).toEqual({ ...thought, text: 'Поправлено' })
  })

  it('откреплено — и к другому замыслу тоже; стало замыслом — возвращается с прежним видом', () => {
    for (const goalId of [null, 'o']) {
      const reply = make('moved', task, withGoal(task, goalId))
      expect(replyText(reply, 'g', TODAY)).toBe('Откреплено')
      expect(undoReply(reply, reply.after, 'g')).toEqual(task)
    }
    const reply = make('moved', task, withKind(task, 'goal'))
    expect(replyText(reply, 'g', TODAY)).toBe('Теперь замысел')
    expect(undoReply(reply, reply.after, 'g')).toEqual(task)
  })

  it('сделанное из «Когда-нибудь» возвращается в «Когда-нибудь»', () => {
    const later = of('l', { status: 'someday' })
    const reply = make('done', later, markDone(later, TODAY))
    expect(undoReply(reply, reply.after, 'g')).toEqual(later)
  })

  it('отменять нечего, когда запись удалили, вернули или переставили в другом месте', () => {
    const after: Note = { ...task, plannedFor: TODAY }
    const reply = make('planned', task, after)
    expect(replyStands(reply, { ...after, text: 'Поправлено' }, 'g')).toBe(true)
    expect(replyStands(reply, undefined, 'g')).toBe(false)
    expect(replyStands(reply, { ...after, deleted: true }, 'g')).toBe(false)
    expect(replyStands(reply, { ...after, plannedFor: '2026-12-29' }, 'g')).toBe(false)
    expect(replyStands(reply, markDone(after, TODAY), 'g')).toBe(false)
    expect(replyStands(reply, task, 'g')).toBe(false)
    // Откреплённую ставят в план на других экранах — вернуть к замыслу это не мешает.
    const detached = make('moved', task, withGoal(task, null))
    expect(replyStands(detached, { ...detached.after, plannedFor: TODAY }, 'g')).toBe(true)
    expect(replyStands(detached, task, 'g')).toBe(false)
  })
})

describe('выбор замысла в карточке — Р-31, Р-138', () => {
  const second = note('o', { kind: 'goal', text: 'Байкал' })
  const reached = note('d', { kind: 'goal', text: 'Ремонт', status: 'done', doneOn: '2026-10-11' })
  const notes = [goal, second, reached]
  /** Как на экране: замыслы в работе — из тех же записей. */
  const pick = (each: Note, all: readonly Note[] = notes) => {
    const { goal: chosen, choices } = goalPick(each, goalsOf(all), all)
    return { chosen: chosen?.id ?? null, choices: choices.map((one) => one.id) }
  }

  it('без замысла — стоит пустое, в выборе замыслы в работе', () => {
    expect(pick(note('t'))).toEqual({ chosen: null, choices: ['o', 'g'] })
  })

  it('с открытым — стоит он, второй раз в списке его нет; у сделанного дела — так же', () => {
    expect(pick(of('t'))).toEqual({ chosen: 'g', choices: ['o', 'g'] })
    expect(pick(of('t', { plannedFor: '2026-10-11', status: 'done', doneOn: '2026-10-11' }))).toEqual({
      chosen: 'g',
      choices: ['o', 'g'],
    })
  })

  it('с достигнутым — стоит он и есть в выборе; у чужого дела его там нет', () => {
    expect(pick(note('t', { refs: [noteRef('d')] }))).toEqual({ chosen: 'd', choices: ['d', 'o', 'g'] })
    // Других замыслов нет — поле у своего дела всё равно есть.
    expect(pick(note('t', { refs: [noteRef('d')] }), [reached])).toEqual({ chosen: 'd', choices: ['d'] })
    expect(pick(note('t'), [reached])).toEqual({ chosen: null, choices: [] })
  })

  it('с удалённым или переделанным в другой вид — как без замысла', () => {
    expect(pick(of('t'), [{ ...goal, deleted: true }, second])).toEqual({ chosen: null, choices: ['o'] })
    expect(pick(of('t'), [{ ...goal, kind: 'thought' }, second])).toEqual({ chosen: null, choices: ['o'] })
    expect(pick(of('t'), [])).toEqual({ chosen: null, choices: [] })
  })

  it('у самого замысла выбора нет — и у достигнутого в «Сделано вне плана»', () => {
    expect(pick(goal)).toEqual({ chosen: null, choices: [] })
    expect(pick(reached)).toEqual({ chosen: null, choices: [] })
  })

  it('пункт повтора: замысел меняется, ссылка на повтор остаётся', () => {
    const item = note('r:2026-10-11', { refs: [noteRef('g'), 'repeat:r'] })
    const moved = withGoal(item, 'o')
    expect(pick(moved).chosen).toBe('o')
    expect(moved.refs).toEqual(['repeat:r', noteRef('o')])
  })
})

describe('«Прикрепить» и «Открепить» — задача #66', () => {
  const other = note('o', { kind: 'goal', text: 'Байкал\nЛетом' })
  const elsewhere = note('elsewhere', { refs: [noteRef('o')], text: 'Билеты' })
  const notes = [
    goal,
    other,
    of('mine'),
    note('free', { capturedOn: '2026-09-01' }),
    note('thought', { kind: 'thought', capturedOn: '2026-10-11' }),
    note('planned', { plannedFor: '2026-10-15' }),
    elsewhere,
    note('done', { status: 'done', doneOn: '2026-10-11' }),
    note('dropped', { status: 'dropped' }),
    note('gone', { deleted: true }),
  ]

  it('в выборе — открытые дела и мысли, кроме уже этого замысла; замыслов нет', () => {
    expect(attachable('g', notes).map((each) => each.id)).toEqual(['thought', 'planned', 'elsewhere', 'free'])
  })

  it('все уже здесь — выбирать нечего', () => {
    expect(attachable('g', [goal, of('a'), of('b', { kind: 'thought' }), note('d', { status: 'done' })])).toEqual([])
  })

  it('поиск — как на «Заметках», и по названию замысла записи', () => {
    const candidates = attachable('g', notes)
    expect(findAttachable(candidates, queryWords('байкал'), notes).map((each) => each.id)).toEqual(['elsewhere'])
    expect(findAttachable(candidates, queryWords('сентябрь'), notes).map((each) => each.id)).toEqual(['free'])
    expect(findAttachable(candidates, queryWords('нет такого'), notes)).toEqual([])
    expect(findAttachable(candidates, [], notes)).toEqual(candidates)
  })

  it('подпись называет, к какому замыслу запись относится сейчас', () => {
    expect(attachDetail(elsewhere, notes)).toBe('дело · открыто · сейчас к «Байкал»')
    expect(attachDetail(note('free'), notes)).toBe('дело · открыто')
    // Замысел удалён — ссылка молчит (Р-31).
    expect(attachDetail(elsewhere, [goal, elsewhere])).toBe('дело · открыто')
  })

  it('прикреплённая — на экране и уходит из другого замысла; откреплённая — без замысла', () => {
    const moved = withGoal(elsewhere, 'g')
    expect(goalIdOf(moved)).toBe('g')
    expect(goalBoard(goal, [goal, other, moved], '2026-10-11').next).toBe(moved)
    expect(goalBoard(other, [goal, other, moved], '2026-10-11').left).toBe(0)
    expect(attachable('g', [goal, moved])).toEqual([])
    const detached = withGoal(moved, null)
    expect(goalIdOf(detached)).toBeNull()
    expect(detached.refs).toBeUndefined()
    expect(attachable('g', [goal, detached]).map((each) => each.id)).toEqual(['elsewhere'])
  })
})
