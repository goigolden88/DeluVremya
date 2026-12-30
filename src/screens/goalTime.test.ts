/**
 * Время замысла (Р-150) — на стыке модулей: минуты по ссылкам дел считает учёт,
 * чьи это дела — знают заметки. Сводят их экраны, потому и проверка здесь.
 */

import { describe, expect, it } from 'vitest'
import { monthPeriod, weekPeriod } from '../shared/core/dates.ts'
import type { Note, TimeBlock } from '../app/model.ts'
import { goalsPeriod, goalTime } from '../modules/notes/goalPeriod.ts'
import { goalProgress, noteRef, tasksOfGoal, withGoal } from '../modules/notes/inbox.ts'
import { goalMoveText, goalTimeText, progressText, unbroken } from '../modules/notes/labels.ts'
import { occurrenceId, repeatRef } from '../modules/notes/repeat.ts'
import { blockFromThing, joined, minutesByThing } from '../modules/time/fromPlan.ts'

const AT = '2026-12-31T10:00:00.000Z'

function note(id: string, over: Partial<Note> = {}): Note {
  return { id, updatedAt: AT, text: `Запись ${id}`, kind: 'task', capturedOn: '2026-12-01', plannedFor: null, status: 'open', ...over }
}

const goal = (id: string, text: string, over: Partial<Note> = {}) => note(id, { kind: 'goal', text, ...over })
const of = (goalId: string, id: string, over: Partial<Note> = {}) => note(id, { refs: [noteRef(goalId)], ...over })
const done = (doneOn: string, over: Partial<Note> = {}): Partial<Note> => ({ status: 'done', doneOn, ...over })

let blocks = 0
/** Блок, записанный из дела, — тем же путём, что галочка и таймер. */
function from(noteId: string, day: string, minutes: number, over: Partial<TimeBlock> = {}): TimeBlock {
  blocks += 1
  const thing = { ref: noteRef(noteId), memory: null, text: 'Дело', minutes: null, day }
  return { ...blockFromThing(thing, 'sport', minutes), id: `B${blocks}`, updatedAt: AT, ...over }
}

/** Неделя с понедельника 28 декабря 2026 по воскресенье 3 января 2027. */
const week = weekPeriod('2026-12-30')
const weekOf = (notes: readonly Note[], time: readonly TimeBlock[], period = week) =>
  goalsPeriod(notes, period, minutesByThing(time, period))
const lines = (notes: readonly Note[], time: readonly TimeBlock[], period = week) =>
  weekOf(notes, time, period).moves.map((move) => `${move.goal.id}: ${goalMoveText(move)}`)

describe('время замысла за неделю и месяц — Р-150', () => {
  it('все блоки дела складываются; «из» — сделанные и те, по которым время есть', () => {
    const notes = [
      goal('g', 'Пробежать десять километров'),
      of('g', 'a', done('2026-12-29')),
      of('g', 'b', done('2026-12-30')),
      of('g', 'c', done('2026-12-30')),
      of('g', 'd', done('2026-12-31')),
      // Не закончено, а время есть, и записано на неделе.
      of('g', 'e', { capturedOn: '2026-12-28' }),
      // Ни сделано, ни время — в «из» не входит.
      of('g', 'f'),
    ]
    const time = [from('a', '2026-12-28', 30), from('a', '2026-12-29', 45), from('b', '2026-12-30', 60), from('e', '2026-12-30', 15)]
    expect(lines(notes, time)).toEqual(['g: время 2 ч 30 мин по 3 делам из 5 · записано дел 1'])
  })

  it('время есть у всех — без «из»; времени нет — ни слова', () => {
    const notes = [goal('g', 'Бег'), of('g', 'a', done('2026-12-29')), goal('h', 'Арфа'), of('h', 'b', done('2026-12-29'))]
    expect(lines(notes, [from('a', '2026-12-29', 40)])).toEqual(['h: ', 'g: время 40 мин по 1 делу'])
  })

  it('пункты повтора — дела замысла, каждый сам по себе', () => {
    const day = (date: string) => note(occurrenceId('P', date), done(date, { refs: [noteRef('g'), repeatRef('P')] }))
    const notes = [goal('g', 'Бег'), day('2026-12-28'), day('2026-12-29'), day('2026-12-30')]
    const time = [
      from(occurrenceId('P', '2026-12-28'), '2026-12-28', 20),
      from(occurrenceId('P', '2026-12-29'), '2026-12-29', 25),
    ]
    expect(lines(notes, time)).toEqual(['g: время 45 мин по 2 делам из 3'])
  })

  it('общий с записью о работе — один раз; кнопки той же категории и фоновое — мимо', () => {
    const notes = [goal('g', 'Книга'), of('g', 'a', done('2026-12-29'))]
    const work = { ref: 'work:W', memory: 'workKind:K', text: 'Глава', minutes: 90, day: '2026-12-29' }
    const { refs: _refs, ...button } = from('a', '2026-12-29', 30)
    const time = [joined(from('a', '2026-12-29', 60, { bgCategoryId: 'music' }), work), button, { ...button, id: 'X', refs: ['work:W2'] }]
    expect(lines(notes, time)).toEqual(['g: время 1 ч 30 мин по 1 делу'])
  })

  it('удалённое и отброшенное дело, дело без замысла и удалённый блок времени не дают', () => {
    const notes = [
      goal('g', 'Бег'),
      of('g', 'a', { deleted: true }),
      of('g', 'b', { status: 'dropped' }),
      of('g', 'c', done('2026-12-29')),
      note('free', done('2026-12-29')),
    ]
    const time = [
      from('a', '2026-12-29', 10),
      from('b', '2026-12-29', 10),
      from('free', '2026-12-29', 10),
      from('c', '2026-12-29', 10, { deleted: true }),
    ]
    expect(lines(notes, time)).toEqual(['g: '])
  })

  it('дело перевели — время ушло с ним', () => {
    const task = of('g', 'a', done('2026-12-29'))
    const goals = [goal('g', 'Бег'), goal('h', 'Арфа')]
    const time = [from('a', '2026-12-29', 40)]
    expect(lines([...goals, task], time)).toEqual(['g: время 40 мин по 1 делу'])
    expect(lines([...goals, withGoal(task, 'h')], time)).toEqual(['h: время 40 мин по 1 делу'])
  })

  it('минуты — по дню блока: в воскресенье бежал, в понедельник отметил', () => {
    const notes = [goal('g', 'Бег'), of('g', 'a', done('2026-12-28'))]
    const time = [from('a', '2026-12-27', 50)]
    expect(lines(notes, time, weekPeriod('2026-12-27'))).toEqual(['g: время 50 мин по 1 делу'])
    expect(lines(notes, time)).toEqual(['g: '])
    // Месяц у них один, и день блока — его первый или последний — в нём.
    expect(lines(notes, [...time, from('a', '2026-12-31', 10), from('a', '2027-01-01', 5)], monthPeriod('2026-12'))).toEqual([
      'g: время 1 ч по 1 делу · записано дел 1',
    ])
  })

  it('одно время — тоже движение: после замыслов со сделанным и записанным, и не среди стоящих', () => {
    const notes = [
      goal('t', 'Арфа'),
      of('t', 'a'),
      goal('m', 'Байкал'),
      of('m', 'b', { kind: 'thought', capturedOn: '2026-12-29' }),
      goal('d', 'Гитара'),
      of('d', 'c', done('2026-12-29')),
      of('d', 'e', done('2026-12-30')),
      goal('s', 'Дача'),
    ]
    const { moves, still } = weekOf(notes, [from('a', '2026-12-29', 600)])
    expect(moves.map((move) => move.goal.id)).toEqual(['d', 'm', 't'])
    expect(goalMoveText(moves[2]!)).toBe('время 10 ч по 1 делу')
    expect(still.map((each) => each.goal.id)).toEqual(['s'])
    // Блоки не прочитались — всё, как без времени.
    expect(goalsPeriod(notes, week).still.map((each) => each.goal.id)).toEqual(['t', 's'])
  })
})

describe('время замысла на его экране — Р-150', () => {
  const line = (notes: readonly Note[], time: readonly TimeBlock[]) =>
    progressText(goalProgress('g', notes), goalTime(tasksOfGoal('g', notes), minutesByThing(time)))
  const notes = [
    goal('g', 'Бег'),
    of('g', 'a', done('2026-12-01')),
    of('g', 'b', done('2026-12-20')),
    // Без дня выполнения — всё равно сделано: здесь за всё время.
    of('g', 'c', { status: 'done' }),
    of('g', 'd'),
    of('g', 'e'),
    of('g', 't', { kind: 'thought' }),
    of('g', 'u', { kind: 'thought' }),
  ]

  it('за всё время, после дел и мыслей; времени нет — строка прежняя', () => {
    const time = [from('a', '2026-12-01', 200), from('b', '2026-12-20', 100), from('c', '2027-01-20', 70)]
    expect(line(notes, time)).toBe('5 дел, сделано 3 · мыслей 2 · время 6 ч 10 мин по 3 делам')
    expect(line(notes, time.slice(0, 1))).toBe('5 дел, сделано 3 · мыслей 2 · время 3 ч 20 мин по 1 делу из 3')
    expect(line(notes, [])).toBe('5 дел, сделано 3 · мыслей 2')
  })
})

describe('слова — Р-150', () => {
  it('число дел склоняется', () => {
    const text = (timed: number, tasks: number) => goalTimeText({ minutes: 60, timed, tasks })
    expect([text(1, 1), text(3, 5), text(11, 11), text(21, 22)]).toEqual([
      'время 1 ч по 1 делу',
      'время 1 ч по 3 делам из 5',
      'время 1 ч по 11 делам',
      'время 1 ч по 21 делу из 22',
    ])
  })

  it('число от своего слова не отрывается, а по словам переносится', () => {
    const pieces = (text: string) => unbroken(text).split(' ')
    expect(pieces('время 2 ч 30 мин по 3 делам из 5 · записано дел 1 · мыслей 3').map((each) => each.replace(/ /g, '_'))).toEqual(
      ['время', '2_ч', '30_мин', 'по', '3_делам', 'из_5', '·', 'записано', 'дел_1', '·', 'мыслей_3'],
    )
    expect(unbroken('5 дел, сделано 3 · время 6 ч')).toBe('5 дел, сделано 3 · время 6 ч')
  })
})
