import { describe, expect, it } from 'vitest'
import type { Note } from '../../app/model.ts'
import { withNext } from './goal.ts'
import { GOAL_STEPS, goalSteps, heldSteps, takeToday, tasksFromGoals, tasksFromUnsorted } from './goalSteps.ts'
import { isWaiting, markDone, noteRef } from './inbox.ts'
import { capturedText, quickLine } from './labels.ts'
import { withPlan } from './plan.ts'

const TODAY = '2026-12-28'

function note(id: string, over: Partial<Note> = {}): Note {
  return {
    id,
    updatedAt: '2026-12-01T10:00:00.000Z',
    text: `Запись ${id}`,
    kind: 'task',
    capturedOn: '2026-10-10',
    plannedFor: null,
    status: 'open',
    ...over,
  }
}

const goal = (id: string, over: Partial<Note> = {}) => note(id, { kind: 'goal', capturedOn: '2026-10-01', ...over })
const of = (goalId: string, id: string, over: Partial<Note> = {}) => note(id, { refs: [noteRef(goalId)], ...over })

/** «замысел:дело» — строками, как на экране. */
const steps = (notes: readonly Note[]) => goalSteps(notes, TODAY).map(({ goal: own, task }) => `${own.id}:${task.id}`)

describe('«Дальше по замыслам» — Р-140', () => {
  it('десять замыслов по пять дел — три строки, с поздним движением первыми, у каждого «дальше» с его экрана', () => {
    const notes = Array.from({ length: 10 }, (_, g) => [
      goal(`g${g}`),
      ...Array.from({ length: 5 }, (_, t) => of(`g${g}`, `g${g}t${t}`, { capturedOn: `2026-11-${10 + g}` })),
    ]).flat()
    expect(steps(notes)).toEqual(['g9:g9t0', 'g8:g8t0', 'g7:g7t0'])
    expect(GOAL_STEPS).toBe(3)
    // Записи пришли в другом порядке, как на втором устройстве, — строки те же.
    expect(steps([...notes].reverse())).toEqual(steps(notes))
    const chosen = notes.map((each) => (each.id === 'g9' ? withNext(each, 'g9t3') : each))
    expect(steps(chosen)[0]).toBe('g9:g9t3')
  })

  it('дело замысла уже в плане на сегодня — и сделанное, и на период — замысел ниже остальных', () => {
    const fresh = { capturedOn: '2026-12-20' }
    const base = [goal('a'), of('a', 'a1', fresh), of('a', 'a2', fresh), goal('b'), of('b', 'b1')]
    expect(steps(base)).toEqual(['a:a1', 'b:b1'])
    const planned: Partial<Note>[] = [
      { plannedFor: TODAY },
      { plannedFor: TODAY, status: 'done', doneOn: TODAY },
      { plannedFor: '2026-12-27', plannedTo: '2026-12-29' },
    ]
    for (const over of planned) {
      expect(steps(base.map((each) => (each.id === 'a1' ? { ...each, ...over } : each)))).toEqual(['b:b1', 'a:a2'])
    }
    // На завтра — не сегодняшний план.
    expect(steps(base.map((each) => (each.id === 'a1' ? withPlan(each, '2026-12-29') : each)))).toEqual(['a:a2', 'b:b1'])
  })

  it('без дел, всё в плане, просроченное, достигнутый, удалённый — мимо', () => {
    const notes = [
      goal('empty'),
      goal('thoughts'),
      of('thoughts', 'm', { kind: 'thought' }),
      goal('planned'),
      of('planned', 'p1', { plannedFor: TODAY }),
      of('planned', 'p2', { plannedFor: '2027-01-05' }),
      goal('late'),
      of('late', 'l', { plannedFor: '2026-12-27' }),
      goal('later'),
      of('later', 's', { status: 'someday' }),
      goal('reached', { status: 'done', doneOn: '2026-12-01' }),
      of('reached', 'r'),
      goal('gone', { deleted: true }),
      of('gone', 'x'),
    ]
    expect(steps(notes)).toEqual([])
    expect(steps([])).toEqual([])
    expect(steps([...notes, goal('ok'), of('ok', 'o')])).toEqual(['ok:o'])
  })

  it('движение равное — по названию, названия равные — по id; движения нет — последним', () => {
    const notes = [
      goal('1', { text: 'Ремонт' }),
      of('1', 't1'),
      goal('2', { text: 'Ёлка\nК празднику' }),
      of('2', 't2'),
      goal('4', { text: 'Ёлка' }),
      of('4', 't4'),
    ]
    expect(steps(notes)).toEqual(['2:t2', '4:t4', '1:t1'])
    const undated = [goal('0', { text: 'Арка', capturedOn: null }), of('0', 't0', { capturedOn: null })]
    expect(steps([...undated, ...notes.slice(0, 2)])).toEqual(['1:t1', '0:t0'])
  })

  it('после «В план» строки стоят на местах: четвёртый не встаёт, «Отменить» возвращает то же дело', () => {
    const notes = ['a', 'b', 'c', 'd'].flatMap((id) => [goal(id), of(id, `${id}1`), of(id, `${id}2`)])
    const held = ['a', 'b', 'c'].map((goalId) => ({ goalId, taskId: goalId === 'a' ? 'a1' : null }))
    const show = (list: readonly Note[]) =>
      heldSteps(held, list, TODAY).map(({ task, put }) => (put ? `${task.id} в плане` : task.id))
    const put = notes.map((each) => (each.id === 'a1' ? withPlan(each, TODAY) : each))
    expect(steps(put)).toEqual(['b:b1', 'c:c1', 'd:d1'])
    expect(show(put)).toEqual(['a1 в плане', 'b1', 'c1'])
    expect(show(notes)).toEqual(['a1', 'b1', 'c1'])
    // Отметили сделанным — строка на месте; унесли на другой день — следующее дело того же замысла.
    expect(show(put.map((each) => (each.id === 'a1' ? markDone(each, TODAY) : each)))).toEqual(['a1 в плане', 'b1', 'c1'])
    expect(show(put.map((each) => (each.id === 'a1' ? withPlan(each, '2026-12-30') : each)))).toEqual(['a2', 'b1', 'c1'])
    expect(show(put.filter((each) => each.id !== 'b'))).toEqual(['a1 в плане', 'c1'])
  })

  it('в план — только дело неразобранного: переставленное в другом окне остаётся как есть', () => {
    expect(takeToday(note('t'), TODAY)?.plannedFor).toBe(TODAY)
    for (const over of [{ plannedFor: '2026-12-30' }, { status: 'done' }, { kind: 'thought' }] satisfies Partial<Note>[]) {
      expect(takeToday(note('t', over), TODAY)).toBeNull()
    }
  })
})

describe('откуда взять дело в план — Р-140', () => {
  const ids = (notes: readonly Note[]) => notes.map((each) => each.id)
  const notes = [
    withNext(goal('a', { capturedOn: '2026-10-05' }), 'a2'),
    of('a', 'a1', { capturedOn: '2026-10-06' }),
    of('a', 'a2', { capturedOn: '2026-10-07' }),
    of('a', 'a3', { plannedFor: TODAY }),
    of('a', 'a4', { plannedFor: '2026-12-20' }),
    of('a', 'a5', { kind: 'thought' }),
    goal('b', { capturedOn: '2026-10-09' }),
    of('b', 'b1'),
    goal('full'),
    of('full', 'f1', { plannedFor: TODAY }),
    goal('reached', { status: 'done', doneOn: '2026-12-01' }),
    of('reached', 'r1', { capturedOn: '2026-10-03' }),
    of('gone', 'g1', { capturedOn: '2026-10-02' }),
    note('free', { capturedOn: '2026-10-04' }),
    note('thought', { kind: 'thought' }),
    note('rule', { repeat: { from: '2026-12-01', every: 'days', step: 1 } }),
  ]

  it('из замыслов — по замыслам в работе, «дальше» первым, без тех, что в плане', () => {
    expect(tasksFromGoals(notes, TODAY).map(({ goal: own, tasks }) => [own.id, ids(tasks)])).toEqual([
      ['b', ['b1']],
      ['a', ['a2', 'a1']],
    ])
    expect(tasksFromGoals([], TODAY)).toEqual([])
  })

  it('из неразобранного — без замысла в работе; вместе — все дела без дня, каждое один раз', () => {
    expect(ids(tasksFromUnsorted(notes))).toEqual(['free', 'r1', 'g1'])
    const both = [...tasksFromGoals(notes, TODAY).flatMap(({ tasks }) => tasks), ...tasksFromUnsorted(notes)]
    expect(ids(both).sort()).toEqual(ids(notes.filter((each) => isWaiting(each) && each.kind === 'task')).sort())
  })

  it('возраст — «записано вчера», а не день дела', () => {
    expect(capturedText(note('t', { capturedOn: TODAY }), TODAY)).toBe('записано сегодня')
    expect(capturedText(note('t', { capturedOn: '2026-12-27' }), TODAY)).toBe('записано вчера')
    expect(capturedText(note('t', { capturedOn: null }), TODAY)).toBe('без даты')
  })

  it('отклик на запись говорит, чем она стала и где лежит', () => {
    expect(quickLine('task')).toBe('Записано: дело — в неразобранном')
    expect(quickLine('thought')).toBe('Записано: мысль — в неразобранном')
  })
})
