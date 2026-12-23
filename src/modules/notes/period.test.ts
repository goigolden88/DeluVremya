import { describe, expect, it } from 'vitest'
import type { Note, NoteRepeat } from '../../app/model.ts'
import { planFact, plannedIn } from './period.ts'
import { missedOccurrences, occurrence } from './repeat.ts'

const WEEK = { from: '2026-09-07', to: '2026-09-13' }
/** Среда недели: понедельник и вторник прошли, четверг впереди. */
const WEDNESDAY = '2026-09-09'

function note(id: string, over: Partial<Note> = {}): Note {
  return {
    id,
    updatedAt: '2026-09-09T08:00:00.000Z',
    text: `пункт ${id}`,
    kind: 'task',
    capturedOn: '2026-09-01',
    plannedFor: '2026-09-08',
    status: 'open',
    ...over,
  }
}

const ids = (list: readonly Note[]) => list.map((each) => each.id)

describe('пункты промежутка — Р-44', () => {
  it('по дню плана; удалённые, отложенные, неразобранные и чужие недели не в счёт', () => {
    const notes = [
      note('03'),
      note('01', { status: 'done', doneOn: '2026-09-08' }),
      note('02', { deleted: true }),
      note('04', { status: 'someday' }),
      note('05', { plannedFor: null }),
      note('06', { plannedFor: '2026-09-14' }),
      note('07', { plannedFor: 'когда-то' }),
    ]
    expect(ids(plannedIn(notes, WEEK))).toEqual(['01', '03'])
  })
})

describe('план против факта — Р-44', () => {
  it('сделано из намеченного, позже своего дня; открытые — в хвосте или впереди', () => {
    const fact = planFact(
      [
        note('01', { status: 'done', doneOn: '2026-09-08' }),
        // Из хвоста: намечено на понедельник, сделано в среду.
        note('02', { plannedFor: '2026-09-07', status: 'done', doneOn: WEDNESDAY }),
        note('03', { plannedFor: '2026-09-07' }),
        note('04', { plannedFor: WEDNESDAY }),
        note('05', { plannedFor: '2026-09-11' }),
      ],
      WEEK,
      WEDNESDAY,
    )
    // Среда — сегодня: её открытый пункт «на сегодня», а не «впереди» (Р-76).
    expect(fact).toMatchObject({ planned: 5, done: 2, late: 1, waiting: 1, today: 1, ahead: 1 })
  })

  it('главное — по дням, где выбрано; при двух отметках — позднее (Р-40)', () => {
    const fact = planFact(
      [
        note('01', { plannedFor: '2026-09-07', main: true, status: 'done', doneOn: '2026-09-07' }),
        note('02', { plannedFor: '2026-09-08', main: true }),
        note('03', { plannedFor: '2026-09-09', main: true, updatedAt: '2026-09-09T09:00:00.000Z', status: 'done' }),
        note('04', { plannedFor: '2026-09-09', main: true, updatedAt: '2026-09-09T07:00:00.000Z' }),
        note('05', { plannedFor: '2026-09-10' }),
      ],
      WEEK,
      WEDNESDAY,
    )
    expect(fact).toMatchObject({ mainDays: 3, mainDone: 2 })
  })

  it('оценки — сумма намеченного и сделанного по пунктам с оценкой', () => {
    const fact = planFact(
      [
        note('01', { estMin: 60, status: 'done' }),
        note('02', { estMin: 30 }),
        note('03'),
      ],
      WEEK,
      WEDNESDAY,
    )
    expect(fact).toMatchObject({ estimated: 2, estPlanned: 90, estDone: 60 })
  })

  it('повторы — одинаковый текст в разные дни; регистр и пробелы не в счёт', () => {
    const fact = planFact(
      [
        note('01', { text: 'Зарядка', plannedFor: '2026-09-07', status: 'done' }),
        note('02', { text: 'зарядка ', plannedFor: '2026-09-08' }),
        note('03', { text: 'Зарядка', plannedFor: '2026-09-09', status: 'done' }),
        note('04', { text: 'Звонок', plannedFor: '2026-09-09' }),
        note('05', { text: 'Звонок', plannedFor: '2026-09-09' }),
      ],
      WEEK,
      WEDNESDAY,
    )
    // «Звонок» дважды в один день — один день, не повтор.
    expect(fact.repeats).toEqual([{ text: 'Зарядка', days: 3, done: 2 }])
  })

  it('пустая неделя — нули, а не падение', () => {
    expect(planFact([], WEEK, WEDNESDAY)).toMatchObject({ planned: 0, done: 0, mainDays: 0, estimated: 0, repeats: [] })
  })
})

describe('живой повтор — по дням правила — Р-116', () => {
  /** Прошлая неделя: понедельник — воскресенье, все дни прошли. */
  const PAST = { from: '2026-12-07', to: '2026-12-13' }
  const AFTER = '2026-12-14'
  const DAILY: NoteRepeat = { from: '2026-12-01', every: 'days', step: 1 }

  const pattern = (rule: NoteRepeat = DAILY, over: Partial<Note> = {}) =>
    note('01P', { text: 'Зарядка', capturedOn: '2026-12-01', plannedFor: null, repeat: rule, ...over })
  const daily = pattern()
  /** Пункт дня — как встал бы, когда открыт «Сегодня». */
  const on = (day: string, over: Partial<Note> = {}): Note => ({ ...occurrence(daily, day), ...over })
  const doneOn = (day: string, over: Partial<Note> = {}) => on(day, { status: 'done', doneOn: day, ...over })
  const repeats = (notes: readonly Note[], today = AFTER, period = PAST) => planFact(notes, period, today).repeats

  it('дни, когда приложение не открывали, — пропуски; счёт пунктов плана прежний', () => {
    const fact = planFact(
      [daily, doneOn('2026-12-07'), doneOn('2026-12-09'), doneOn('2026-12-12')],
      PAST,
      AFTER,
    )
    expect(fact.repeats).toEqual([{ text: 'Зарядка', days: 7, done: 3 }])
    expect(fact).toMatchObject({ planned: 3, done: 3, waiting: 0 })
  })

  it('неделя без единого открытия — ноль из всех дней', () => {
    expect(repeats([daily])).toEqual([{ text: 'Зарядка', days: 7, done: 0 }])
    expect(planFact([daily], PAST, AFTER).planned).toBe(0)
  })

  it('идущая неделя — дни по сегодня включительно; будущая — ни одного', () => {
    expect(repeats([daily, doneOn('2026-12-07')], '2026-12-09')).toEqual([{ text: 'Зарядка', days: 3, done: 1 }])
    expect(repeats([daily], '2026-12-06')).toEqual([])
  })

  it('начался в середине недели и с «до» — только дни правила', () => {
    expect(repeats([pattern({ ...DAILY, from: '2026-12-10' })])).toMatchObject([{ days: 4, done: 0 }])
    expect(repeats([pattern({ ...DAILY, until: '2026-12-08' })])).toMatchObject([{ days: 2, done: 0 }])
    expect(repeats([pattern({ from: '2026-12-01', every: 'week', weekdays: [1, 3, 5] })])).toMatchObject([{ days: 3 }])
  })

  it('первый день задним числом — счёт со дня записи; дня записи нет — с первого дня правила', () => {
    expect(repeats([pattern(DAILY, { capturedOn: '2026-12-11' })])).toMatchObject([{ days: 3, done: 0 }])
    expect(repeats([pattern(DAILY, { capturedOn: null })])).toMatchObject([{ days: 7, done: 0 }])
  })

  it('пункт, удалённый в свой день, этот день из счёта убирает', () => {
    const notes = [daily, doneOn('2026-12-07'), on('2026-12-08', { deleted: true })]
    expect(repeats(notes)).toEqual([{ text: 'Зарядка', days: 6, done: 1 }])
    // В тот же день стоит такой же пункт из шаблона — день в счёте.
    expect(repeats([...notes, note('T', { text: 'зарядка', plannedFor: '2026-12-08' })])).toMatchObject([{ days: 7 }])
  })

  it('перенесённый — в счёте и день правила, и день, где стоит; один день — один раз', () => {
    const moved = doneOn('2026-12-08', { plannedFor: '2026-12-09', doneOn: '2026-12-09' })
    expect(repeats([daily, moved, doneOn('2026-12-09')])).toEqual([{ text: 'Зарядка', days: 7, done: 1 }])
    const mondays = pattern({ from: '2026-12-01', every: 'week', weekdays: [1, 5] })
    const late = doneOn('2026-12-07', { plannedFor: '2026-12-08', doneOn: '2026-12-08' })
    expect(repeats([mondays, late])).toEqual([{ text: 'Зарядка', days: 3, done: 1 }])
  })

  it('пропущенный, вставший в хвост, второй раз день не считает; в счёте пунктов — обычный — Р-117', () => {
    const mondays = pattern({ from: '2026-12-01', every: 'week', weekdays: [1, 4] }, { updatedAt: '2026-12-01T08:00:00.000Z' })
    const missed = missedOccurrences([mondays], '2026-12-12')
    expect(missed.map((each) => each.plannedFor)).toEqual(['2026-12-10'])
    expect(repeats([mondays], '2026-12-12')).toEqual([{ text: 'Зарядка', days: 2, done: 0 }])
    expect(repeats([mondays, ...missed], '2026-12-12')).toEqual([{ text: 'Зарядка', days: 2, done: 0 }])
    expect(planFact([mondays, ...missed], PAST, '2026-12-12')).toMatchObject({ planned: 1, done: 0, waiting: 1 })
  })

  it('текст поменяли — одна строка с нынешним; пункт шаблона с тем же текстом — в ней же', () => {
    const renamed = pattern(DAILY, { text: 'Зарядка и растяжка' })
    const notes = [
      renamed,
      doneOn('2026-12-07'),
      doneOn('2026-12-12', { text: 'Зарядка и растяжка' }),
      note('T', { text: 'зарядка и  растяжка', plannedFor: '2026-12-10', status: 'done', doneOn: '2026-12-10' }),
    ]
    expect(repeats(notes)).toEqual([{ text: 'Зарядка и растяжка', days: 7, done: 3 }])
  })

  it('остановлен или правило не читается — по вставшим пунктам', () => {
    const items = [doneOn('2026-12-07'), on('2026-12-09'), doneOn('2026-12-12')]
    const byItems = [{ text: 'Зарядка', days: 3, done: 2 }]
    expect(repeats([{ ...daily, deleted: true }, ...items])).toEqual(byItems)
    expect(repeats([pattern({ ...DAILY, step: 0 }), ...items])).toEqual(byItems)
  })

  it('раз в месяц — в неделе и месяце строки нет, в году есть', () => {
    const monthly = pattern({ from: '2026-10-09', every: 'month', monthDay: 9 }, { capturedOn: '2026-10-01' })
    expect(repeats([monthly])).toEqual([])
    expect(repeats([monthly], AFTER, { from: '2026-12-01', to: '2026-12-31' })).toEqual([])
    expect(repeats([monthly], AFTER, { from: '2026-01-01', to: '2026-12-31' })).toMatchObject([{ days: 3, done: 0 }])
  })
})

describe('дело на период в плане против факта — Р-101', () => {
  const NEXT = { from: '2026-09-14', to: '2026-09-20' }

  it('один пункт — в последний день периода, а не в первый', () => {
    // Со вторника по понедельник следующей недели: в этой неделе его нет.
    const span = note('01', { plannedFor: '2026-09-08', plannedTo: '2026-09-14' })
    expect(plannedIn([span], WEEK)).toEqual([])
    expect(ids(plannedIn([span], NEXT))).toEqual(['01'])
    expect(planFact([span], NEXT, WEDNESDAY)).toMatchObject({ planned: 1, ahead: 1 })
  })

  it('сделано внутри периода — в срок; открыто, пока период идёт, — впереди', () => {
    const fact = planFact(
      [
        note('01', { plannedFor: '2026-09-07', plannedTo: '2026-09-10', status: 'done', doneOn: WEDNESDAY }),
        note('02', { plannedFor: '2026-09-08', plannedTo: '2026-09-10' }),
        note('03', { plannedFor: '2026-09-07', plannedTo: '2026-09-08' }),
      ],
      WEEK,
      WEDNESDAY,
    )
    expect(fact).toMatchObject({ planned: 3, done: 1, late: 0, waiting: 1, today: 0, ahead: 1 })
  })

  it('кривое поле — пункт днём плана, как однодневный', () => {
    expect(ids(plannedIn([note('01', { plannedTo: '2026-09-01' })], WEEK))).toEqual(['01'])
  })
})
