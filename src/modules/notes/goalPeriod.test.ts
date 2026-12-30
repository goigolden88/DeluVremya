import { describe, expect, it } from 'vitest'
import { monthPeriod, weekPeriod } from '../../shared/core/dates.ts'
import type { Note } from '../../app/model.ts'
import { goalsPeriod, listsPeriod, loosePeriod } from './goalPeriod.ts'
import { noteRef, withCleared, withList } from './inbox.ts'
import {
  doneDayText,
  doneName,
  doneNamesText,
  goalMoveText,
  goalsStillText,
  goalStillText,
  goalsUndatedText,
  listDoneText,
  undatedDoneText,
} from './labels.ts'
import { repeatRef } from './repeat.ts'

function note(id: string, over: Partial<Note> = {}): Note {
  return {
    id,
    updatedAt: '2026-10-11T10:00:00.000Z',
    text: `Запись ${id}`,
    kind: 'task',
    capturedOn: '2026-10-07',
    plannedFor: null,
    status: 'open',
    ...over,
  }
}

const goal = (id: string, text: string, over: Partial<Note> = {}) =>
  note(id, { kind: 'goal', text, capturedOn: '2026-09-01', ...over })
const of = (goalId: string, id: string, over: Partial<Note> = {}) => note(id, { refs: [noteRef(goalId)], ...over })

/** Неделя с понедельника 5 по воскресенье 11 октября 2026. */
const week = weekPeriod('2026-10-08')

describe('замыслы за промежуток — Р-104', () => {
  it('неделя — с понедельника, как у обзора', () => {
    expect(week).toEqual({ from: '2026-10-05', to: '2026-10-11' })
  })

  it('сделано — по дню выполнения, записано — по дню записи', () => {
    const notes = [
      goal('g', 'Испанский'),
      // Записано раньше, сделано на неделе: только «сделано».
      of('g', 'a', { capturedOn: '2026-09-20', status: 'done', doneOn: '2026-10-06' }),
      // Записано и сделано на неделе: и то и другое.
      of('g', 'b', { capturedOn: '2026-10-05', status: 'done', doneOn: '2026-10-11' }),
      // Записано на неделе, открыто.
      of('g', 'c', { capturedOn: '2026-10-09' }),
      // Записано на неделе, сделано позже: только «записано».
      of('g', 'd', { capturedOn: '2026-10-10', status: 'done', doneOn: '2026-10-12' }),
      of('g', 't', { kind: 'thought', capturedOn: '2026-10-08' }),
      // Мысль прошлой недели — мимо.
      of('g', 'u', { kind: 'thought', capturedOn: '2026-10-04' }),
    ]
    const result = goalsPeriod(notes, week)
    expect(result.goals).toBe(1)
    expect(result.moves).toHaveLength(1)
    expect(result.moves[0]).toMatchObject({ done: { count: 2 }, tasks: 3, thoughts: 1, reached: false })
    // Названия — свежие сверху.
    expect(doneNamesText(result.moves[0]!.done)).toBe('Сделано 2: Запись b; Запись a')
    expect(goalMoveText(result.moves[0]!)).toBe('записано дел 3 · мыслей 1')
  })

  it('нулевые части не пишутся', () => {
    const base = { goal: goal('g', 'Испанский'), done: { count: 0, lines: [] }, tasks: 0, thoughts: 0, time: null, reached: false }
    expect(goalMoveText({ ...base, done: { count: 1, lines: [] } })).toBe('')
    expect(goalMoveText({ ...base, thoughts: 2 })).toBe('записано мыслей 2')
    expect(goalMoveText({ ...base, tasks: 1 })).toBe('записано дел 1')
    expect(goalMoveText({ ...base, reached: true })).toBe('достигнут')
    expect(goalMoveText({ ...base, thoughts: 2, reached: true })).toBe('записано мыслей 2 · достигнут')
  })

  it('замысел, достигнутый в промежутке, — в блоке с пометкой, даже без дел', () => {
    const notes = [
      goal('g', 'Испанский', { status: 'done', doneOn: '2026-10-07' }),
      goal('h', 'Марафон', { status: 'done', doneOn: '2026-09-30' }),
    ]
    const result = goalsPeriod(notes, week)
    expect(result.goals).toBe(2)
    expect(result.moves.map((move) => [move.goal.id, move.reached])).toEqual([['g', true]])
  })

  it('без движения — пусто, но замыслы есть; замыслов нет — ноль', () => {
    const still = goalsPeriod([goal('g', 'Испанский'), of('g', 'a', { capturedOn: '2026-09-01' })], week)
    expect(still).toMatchObject({ goals: 1, moves: [] })
    expect(goalsStillText('неделю')).toBe('За неделю по замыслам движения нет')
    expect(goalsStillText('месяц')).toBe('За месяц по замыслам движения нет')

    expect(goalsPeriod([note('a'), note('t', { kind: 'thought' })], week).goals).toBe(0)
    // Удалённый замысел — не замысел.
    expect(goalsPeriod([goal('g', 'Испанский', { deleted: true })], week).goals).toBe(0)
  })

  it('удалённые и отброшенные записи и записи без замысла не считаются', () => {
    const notes = [
      goal('g', 'Испанский'),
      of('g', 'a', { deleted: true }),
      of('g', 'b', { status: 'dropped' }),
      note('c'),
      // Дело удалённого замысла — его замысла нет.
      of('x', 'd'),
      goal('x', 'Удалённый', { deleted: true }),
    ]
    expect(goalsPeriod(notes, week).moves).toEqual([])
  })

  it('без даты — в счёт не идут и названы числом', () => {
    const notes = [
      goal('g', 'Испанский'),
      of('g', 'a', { capturedOn: null }),
      of('g', 'b', { kind: 'thought', capturedOn: null }),
      // Сделано, а дня выполнения нет: «сделано» не посчитать.
      of('g', 'c', { capturedOn: '2026-09-01', status: 'done' }),
      // Кривая дата — как без даты.
      of('g', 'd', { capturedOn: '2026-13-01' }),
      of('g', 'e', { capturedOn: '2026-10-06' }),
    ]
    const result = goalsPeriod(notes, week)
    expect(result.undated).toBe(4)
    expect(result.moves[0]).toMatchObject({ done: { count: 0, lines: [] }, tasks: 1, thoughts: 0 })
    expect(goalsUndatedText(result.undated)).toBe('Без даты — 4 записи замыслов: в счёт не идут')
  })

  it('месяц — календарный', () => {
    const notes = [
      goal('g', 'Испанский'),
      of('g', 'a', { capturedOn: '2026-09-30' }),
      of('g', 'b', { capturedOn: '2026-10-01' }),
      of('g', 'c', { capturedOn: '2026-10-31' }),
      of('g', 'd', { capturedOn: '2026-11-01' }),
    ]
    expect(goalsPeriod(notes, monthPeriod('2026-10')).moves[0]).toMatchObject({ tasks: 2 })
  })

  it('больше движения — выше; при равном — по названию', () => {
    const notes = [
      goal('a', 'Яхта'),
      goal('b', 'Арфа'),
      goal('c', 'Марафон'),
      of('a', '1'),
      of('b', '2'),
      of('c', '3'),
      of('c', '4', { kind: 'thought' }),
    ]
    expect(goalsPeriod(notes, week).moves.map((move) => move.goal.id)).toEqual(['c', 'b', 'a'])
  })
})

const done = (doneOn: string, over: Partial<Note> = {}): Partial<Note> => ({
  capturedOn: '2026-09-01',
  status: 'done',
  doneOn,
  ...over,
})

describe('сделанное названиями — Р-145', () => {
  const only = (notes: readonly Note[]) => goalsPeriod(notes, week).moves[0]!.done

  it('больше пяти — пять свежих «и ещё N»; ровно пять — без хвоста', () => {
    const tasks = [5, 6, 7, 8, 9, 10, 11].map((day) =>
      of('g', `d${day}`, done(`2026-10-${String(day).padStart(2, '0')}`, { text: `Дело ${day}\nподробности` })),
    )
    expect(doneNamesText(only([goal('g', 'Испанский'), ...tasks]))).toBe(
      'Сделано 7: Дело 11; Дело 10; Дело 9; Дело 8; Дело 7 и ещё 2',
    )
    expect(doneNamesText(only([goal('g', 'Испанский'), ...tasks.slice(0, 5)]))).toBe(
      'Сделано 5: Дело 9; Дело 8; Дело 7; Дело 6; Дело 5',
    )
  })

  it('пункты одного повтора — одной строкой, а в счёте каждый; того же текста без повтора — отдельно', () => {
    const water = [5, 6, 7, 8, 9, 10, 11].map((day) => {
      const date = `2026-10-${String(day).padStart(2, '0')}`
      return note(`P:${date}`, done(date, { text: 'Полить цветы', refs: [noteRef('g'), repeatRef('P')] }))
    })
    const notes = [goal('g', 'Дом'), ...water, of('g', 'a', done('2026-10-08', { text: 'Полить цветы' }))]
    const result = only(notes)
    expect(result.count).toBe(8)
    expect(doneNamesText(result)).toBe('Сделано 8: Полить цветы ×7; Полить цветы')
    expect(result.lines.map((line) => doneDayText(line))).toEqual(['последний раз 11.10, вс', '08.10, чт'])
    // «И ещё» — в делах: числа сходятся и с повтором.
    const many = [1, 2, 3, 4, 5].map((i) => of('g', `m${i}`, done('2026-10-05', { text: `Дело ${i}` })))
    expect(doneNamesText(only([...notes.slice(0, -1), ...many]))).toMatch(/^Сделано 12: Полить цветы ×7; .* и ещё 1$/)
  })

  it('без движения — замыслы в работе, недавно двигавшиеся первыми; движение после недели не в счёт', () => {
    const notes = [
      goal('a', 'Яхта'),
      goal('b', 'Арфа', { capturedOn: '2026-08-01' }),
      of('b', '1', done('2026-10-01')),
      // Двигался и после недели: в её обзоре — прежнее движение.
      goal('c', 'Марафон', { capturedOn: '2026-08-01' }),
      of('c', '2', { capturedOn: '2026-10-13' }),
      goal('d', 'Достигнутый', { status: 'done', doneOn: '2026-09-02' }),
      // Записан позже недели — тогда его ещё не было.
      goal('e', 'Новый', { capturedOn: '2026-10-12' }),
      goal('f', 'Без дат', { capturedOn: null }),
      goal('m', 'Движется'),
      of('m', '3'),
    ]
    const { still, moves } = goalsPeriod(notes, week)
    expect(moves.map((move) => move.goal.id)).toEqual(['m'])
    expect(still.map((each) => [each.goal.id, each.since])).toEqual([
      ['b', '2026-10-01'],
      ['a', '2026-09-01'],
      ['c', '2026-08-01'],
      ['f', null],
    ])
    expect(goalStillText('2026-10-01', 'неделю')).toBe('За неделю ничего не сделано · последнее движение — 1 октября 2026')
    expect(goalStillText(null, 'неделю')).toBe('За неделю ничего не сделано · дат нет')
  })
})

describe('«Списки» и «Без замысла» — Р-145', () => {
  const list = (id: string, text: string, over: Partial<Note> = {}) =>
    note(id, { kind: 'goal', list: true, status: 'dropped', text, ...over })
  const item = (listId: string, id: string, over: Partial<Note> = {}) => withList(note(id, over), listId)

  it('сделано — по дню выполнения, и убранное тоже; осталось — открытое сейчас; без сделанного списка нет', () => {
    const notes = [
      list('S', 'Покупки'),
      list('H', 'Дом'),
      list('E', 'Аптека'),
      item('S', 'a', done('2026-10-06')),
      withCleared(item('S', 'b', done('2026-10-07'))),
      item('S', 'c', done('2026-10-12')),
      item('S', 'd', done('', { doneOn: undefined })),
      item('S', 'e'),
      item('H', 'f', done('2026-10-11')),
      item('E', 'g'),
    ]
    const result = listsPeriod(notes, week)
    expect(result.moves.map(({ list: each, done: count, left }) => [each.id, count, left])).toEqual([
      ['H', 1, 0],
      ['S', 2, 1],
    ])
    expect(result.undated).toBe(1)
    expect(undatedDoneText(1)).toBe('Без дня выполнения — 1 дело: в счёт не идут')
    expect([listDoneText(2, 3), listDoneText(2, null)]).toEqual(['сделано 2, осталось 3', 'сделано 2'])
    expect(loosePeriod(notes, week).count).toBe(0)
  })

  it('дело с замыслом и списком — в обоих блоках, а в «Без замысла» его нет', () => {
    const both = item('S', 'a', done('2026-10-06', { refs: [noteRef('g')] }))
    const notes = [goal('g', 'Мастерская'), list('S', 'Покупки'), both]
    expect(goalsPeriod(notes, week).moves[0]?.done.count).toBe(1)
    expect(listsPeriod(notes, week).moves[0]?.done).toBe(1)
    expect(loosePeriod(notes, week)).toEqual({ count: 0, lines: [], undated: 0 })
  })

  it('замысел или список удалили — сделанное в «Без замысла»; достигнутый — на своём месте', () => {
    const notes = [
      goal('g', 'Удалённый', { deleted: true }),
      goal('r', 'Достигнутый', { status: 'done', doneOn: '2026-10-01' }),
      list('S', 'Покупки', { deleted: true }),
      of('g', 'a', done('2026-10-06')),
      of('r', 'b', done('2026-10-06')),
      item('S', 'c', done('2026-10-07')),
      withCleared(item('S', 'd', done('2026-10-05'))),
      note('e', done('2026-10-08')),
      note('x', done('', { doneOn: undefined })),
      note('t', { kind: 'thought' }),
      note('z', done('2026-10-08', { deleted: true })),
    ]
    const loose = loosePeriod(notes, week)
    expect(loose.lines.map((line) => line.id)).toEqual(['e', 'c', 'a', 'd'])
    expect([loose.count, loose.undated]).toEqual([4, 1])
    expect(doneName(loose.lines[0]!)).toBe('Запись e')
    expect(goalsPeriod(notes, week).moves.map((move) => [move.goal.id, move.done.count])).toEqual([['r', 1]])
    expect(listsPeriod(notes, week).moves).toEqual([])
  })
})
