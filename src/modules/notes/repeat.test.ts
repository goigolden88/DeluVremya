import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createDb } from '../../shared/core/db.ts'
import { config } from '../../app/config.ts'
import type { Note, NoteRepeat } from '../../app/model.ts'
import { noteLink, stateParts } from './feed.ts'
import { goalIdOf, inboxOf, isUnsorted, tasksOfGoal } from './inbox.ts'
import { dayPlan, mainOf, overdue } from './plan.ts'
import {
  AHEAD_DAYS,
  amendPattern,
  chooseEvery,
  draftOfRule,
  dueOccurrences,
  editPattern,
  EVERY_NAMES,
  everyText,
  fallsOn,
  futurePlan,
  isRare,
  MAX_MONTH_DAY,
  MAX_STEP,
  missedOccurrences,
  occurrence,
  occurrenceId,
  patternIdOf,
  patternLine,
  patternOf,
  patternsOf,
  readRule,
  REPEAT_EVERY,
  REPEAT_STAMP,
  ruleOf,
  ruleText,
  stopPattern,
  toggleWeekday,
  toPattern,
  weekAhead,
  weekdayOf,
} from './repeat.ts'

const AT = '2026-10-25T08:00:00.000Z'
/** Воскресенье. */
const TODAY = '2026-10-25'

function note(id: string, over: Partial<Note> = {}): Note {
  return {
    id,
    updatedAt: AT,
    text: `дело ${id}`,
    kind: 'task',
    capturedOn: '2026-10-20',
    plannedFor: null,
    status: 'open',
    ...over,
  }
}

function pattern(rule: NoteRepeat, over: Partial<Note> = {}): Note {
  return note('01P', { text: 'Полить цветы', repeat: rule, ...over })
}

/** Все дни промежутка, на которые выпадает правило. */
function hits(rule: NoteRepeat, from: string, to: string): string[] {
  const out: string[] = []
  for (let day = new Date(`${from}T12:00:00`); ; day.setDate(day.getDate() + 1)) {
    const text = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`
    if (text > to) break
    if (fallsOn(rule, text)) out.push(text)
  }
  return out
}

describe('правило дат', () => {
  it('день недели — с понедельника', () => {
    expect(weekdayOf('2026-10-26')).toBe(1)
    expect(weekdayOf('2026-10-28')).toBe(3)
    expect(weekdayOf('2026-11-01')).toBe(7)
  })

  it('каждые N дней — от первого дня, раньше него — нет', () => {
    const rule: NoteRepeat = { from: '2026-11-01', every: 'days', step: 3 }
    expect(hits(rule, '2026-10-25', '2026-11-12')).toEqual(['2026-11-01', '2026-11-04', '2026-11-07', '2026-11-10'])
  })

  it('каждые N дней — через смену месяца и года', () => {
    const rule: NoteRepeat = { from: '2026-12-30', every: 'days', step: 2 }
    expect(hits(rule, '2026-12-28', '2027-01-04')).toEqual(['2026-12-30', '2027-01-01', '2027-01-03'])
  })

  it('неделя — по выбранным дням', () => {
    const rule: NoteRepeat = { from: '2026-11-01', every: 'week', weekdays: [1, 3] }
    expect(hits(rule, '2026-10-26', '2026-11-11')).toEqual(['2026-11-02', '2026-11-04', '2026-11-09', '2026-11-11'])
  })

  it('месяц по числу; 31-го в коротком месяце — последний день', () => {
    const rule: NoteRepeat = { from: '2026-01-01', every: 'month', monthDay: 31 }
    expect(hits(rule, '2026-01-01', '2026-06-30')).toEqual([
      '2026-01-31',
      '2026-02-28',
      '2026-03-31',
      '2026-04-30',
      '2026-05-31',
      '2026-06-30',
    ])
  })

  it('29-го и 30-го в феврале — последний день; в високосный — 29-е', () => {
    expect(hits({ from: '2027-02-01', every: 'month', monthDay: 30 }, '2027-02-01', '2027-03-31')).toEqual([
      '2027-02-28',
      '2027-03-30',
    ])
    expect(hits({ from: '2028-02-01', every: 'month', monthDay: 29 }, '2028-02-01', '2028-02-29')).toEqual(['2028-02-29'])
    expect(hits({ from: '2027-02-01', every: 'month', monthDay: 29 }, '2027-02-01', '2027-02-28')).toEqual(['2027-02-28'])
  })

  it('«до» — последний день включительно, дальше ничего', () => {
    const rule: NoteRepeat = { from: '2026-11-01', until: '2026-11-03', every: 'days', step: 1 }
    expect(hits(rule, '2026-10-30', '2026-11-10')).toEqual(['2026-11-01', '2026-11-02', '2026-11-03'])
  })

  it('кривой день не выпадает', () => {
    expect(fallsOn({ from: '2026-11-01', every: 'days', step: 1 }, 'вчера')).toBe(false)
  })

  it('кривое правило не читается', () => {
    expect(ruleOf(note('a'))).toBeNull()
    expect(ruleOf(pattern({ from: 'завтра', every: 'days', step: 1 }))).toBeNull()
    expect(ruleOf(pattern({ from: '2026-11-01', every: 'days', step: 0 }))).toBeNull()
    expect(ruleOf(pattern({ from: '2026-11-01', every: 'week', weekdays: [] }))).toBeNull()
    expect(ruleOf(pattern({ from: '2026-11-01', every: 'week', weekdays: [8] }))).toBeNull()
    expect(ruleOf(pattern({ from: '2026-11-01', every: 'month', monthDay: MAX_MONTH_DAY + 1 }))).toBeNull()
    expect(ruleOf(pattern({ from: '2026-11-01', until: '2026-10-01', every: 'days', step: 1 }))).toBeNull()
    expect(ruleOf(pattern({ from: '2026-11-01', every: 'month', monthDay: 5 }))).not.toBeNull()
  })
})

describe('пункты дня', () => {
  const daily = pattern({ from: '2026-10-20', every: 'days', step: 1 }, { estMin: 15, main: true, refs: ['note:G1'] })

  it('встаёт сегодня: текст, оценка, главное, замысел — как у повтора', () => {
    const [made] = dueOccurrences([daily], TODAY)
    expect(made).toEqual({
      id: occurrenceId('01P', TODAY),
      updatedAt: REPEAT_STAMP,
      text: 'Полить цветы',
      kind: 'task',
      capturedOn: TODAY,
      plannedFor: TODAY,
      status: 'open',
      estMin: 15,
      main: true,
      refs: ['note:G1', 'repeat:01P'],
    })
    expect(made && patternIdOf(made)).toBe('01P')
    expect(made && goalIdOf(made)).toBe('G1')
  })

  it('пункт — обычное дело дня; образец — не в плане и не в неразобранном', () => {
    const made = dueOccurrences([daily], TODAY)
    const plan = dayPlan([daily, ...made], TODAY)
    expect(plan.all.map((each) => each.id)).toEqual([occurrenceId('01P', TODAY)])
    expect(isUnsorted(daily, new Set())).toBe(false)
    expect(inboxOf([daily])).toEqual([])
    expect(patternsOf([daily, note('a')])).toEqual([daily])
  })

  it('уже стоит — второй раз не встаёт: один пункт на день', () => {
    const made = dueOccurrences([daily], TODAY)
    expect(dueOccurrences([daily, ...made], TODAY)).toEqual([])
  })

  it('удалённый или сделанный пункт не возвращается', () => {
    const made = occurrence(daily, TODAY)
    expect(dueOccurrences([daily, { ...made, deleted: true }], TODAY)).toEqual([])
    expect(dueOccurrences([daily, { ...made, status: 'done', doneOn: TODAY }], TODAY)).toEqual([])
  })

  it('перенесённый пункт свой день держит: на прежний второй не встаёт', () => {
    const moved = { ...occurrence(daily, TODAY), plannedFor: '2026-10-26' }
    expect(dueOccurrences([daily, moved], TODAY)).toEqual([])
  })

  it('не в свой день, до начала, после «до» — ничего', () => {
    expect(dueOccurrences([pattern({ from: '2026-11-01', every: 'days', step: 1 })], TODAY)).toEqual([])
    expect(dueOccurrences([pattern({ from: '2026-10-01', until: '2026-10-24', every: 'days', step: 1 })], TODAY)).toEqual([])
    expect(dueOccurrences([pattern({ from: '2026-10-01', every: 'week', weekdays: [1] })], TODAY)).toEqual([])
  })

  it('остановленный и кривой повтор пунктов не ставят', () => {
    expect(dueOccurrences([{ ...daily, deleted: true }], TODAY)).toEqual([])
    expect(dueOccurrences([pattern({ from: '2026-10-01', every: 'days', step: 0 })], TODAY)).toEqual([])
  })

  it('без хвоста: пропущенные дни задним числом не встают', () => {
    // Приложение не открывали с 20-го — встаёт только сегодняшний пункт.
    const made = dueOccurrences([daily], TODAY)
    expect(made.map((each) => each.plannedFor)).toEqual([TODAY])
    expect(overdue([daily, ...made], TODAY)).toEqual([])
  })

  it('главное повтора уступает выбранному в дне рукой', () => {
    const chosen = note('01Z', { plannedFor: TODAY, main: true })
    const made = dueOccurrences([daily], TODAY)
    expect(mainOf([chosen, ...made])).toBe(chosen)
  })

  it('образец — правило, а не дело замысла: в счёт идут пункты', () => {
    const made = occurrence(daily, TODAY)
    expect(tasksOfGoal('G1', [daily, made]).map((each) => each.id)).toEqual([made.id])
  })

  it('пункт знает свой повтор; остановленный — молчит', () => {
    const made = occurrence(daily, TODAY)
    expect(patternOf(made, [daily, made])).toBe(daily)
    expect(patternOf(made, [{ ...daily, deleted: true }, made])).toBeNull()
    expect(patternOf(note('x'), [daily])).toBeNull()
  })
})

describe('«Впереди» — неделя по дням, с повторами — Р-121', () => {
  const FROM = '2026-10-01'
  /** Дни, под которыми стоит строка повтора. */
  const shown = (notes: readonly Note[], today: string = TODAY) =>
    weekAhead(notes, today)
      .days.filter(({ repeats }) => repeats.length > 0)
      .map(({ day }) => day)
  const at = (notes: readonly Note[], day: string) => weekAhead(notes, TODAY).days.find((each) => each.day === day)
  const nothing = { minutes: 0, estimated: 0, total: 0, spans: 0 }

  it('пустая база — семь пустых дней с завтрашнего, через границу месяца', () => {
    const week = weekAhead([], TODAY)
    expect(week.daily).toEqual([])
    expect(week.later).toEqual([])
    expect(week.days.map(({ day }) => day)).toEqual([
      '2026-10-26',
      '2026-10-27',
      '2026-10-28',
      '2026-10-29',
      '2026-10-30',
      '2026-10-31',
      '2026-11-01',
    ])
    expect(week.days.every(({ notes, repeats }) => notes.length + repeats.length === 0)).toBe(true)
    expect(week.days.map(({ load }) => load)).toEqual(Array.from({ length: AHEAD_DAYS }, () => nothing))
  })

  it('недельный — в своих днях, как пункт дня', () => {
    const weekly = pattern({ from: FROM, every: 'week', weekdays: [1, 3] }, { estMin: 20 })
    expect(shown([weekly])).toEqual(['2026-10-26', '2026-10-28'])
    expect(at([weekly], '2026-10-28')?.repeats).toEqual([occurrence(weekly, '2026-10-28')])
  })

  it('месячный: 31-е в коротком месяце — последний день; каждые N дней — через границу года', () => {
    expect(shown([pattern({ from: FROM, every: 'month', monthDay: 31 })], '2026-11-25')).toEqual(['2026-11-30'])
    expect(shown([pattern({ from: FROM, every: 'month', monthDay: 1 })], '2026-12-28')).toEqual(['2027-01-01'])
    expect(shown([pattern({ from: '2026-12-30', every: 'days', step: 3 })], '2026-12-28')).toEqual(['2026-12-30', '2027-01-02'])
  })

  it('на все семь дней — одной строкой со своей суммой, а дни свободны — Р-130', () => {
    const daily = pattern({ from: FROM, every: 'days', step: 1 }, { estMin: 15 })
    const everyWeekday = pattern({ from: FROM, every: 'week', weekdays: [1, 2, 3, 4, 5, 6, 7] }, { id: '01Q' })
    const week = weekAhead([daily, everyWeekday], TODAY)
    expect(week.daily.map((each) => each.id).sort()).toEqual(['01P', '01Q'])
    expect(week.dailyLoad).toEqual({ minutes: 15, estimated: 1, total: 2, spans: 0 })
    expect(shown([daily, everyWeekday])).toEqual([])
    expect(week.days.map(({ load }) => load)).toEqual(Array.from({ length: AHEAD_DAYS }, () => nothing))
  })

  it('ежедневный и недельный: у дня — только недельный — Р-130', () => {
    const daily = pattern({ from: FROM, every: 'days', step: 1 }, { id: '01Q', estMin: 15 })
    const weekly = pattern({ from: FROM, every: 'week', weekdays: [3] }, { estMin: 60 })
    const week = weekAhead([daily, weekly], TODAY)
    expect(week.dailyLoad).toEqual({ minutes: 15, estimated: 1, total: 1, spans: 0 })
    expect(week.days.map(({ load }) => load.total)).toEqual([0, 0, 1, 0, 0, 0, 0])
    expect(at([daily, weekly], '2026-10-28')?.load).toEqual({ minutes: 60, estimated: 1, total: 1, spans: 0 })
  })

  it('ежедневный, перенесённый на завтра, — одним делом сверх ежедневных — Р-130', () => {
    const daily = pattern({ from: FROM, every: 'days', step: 1 }, { estMin: 15 })
    const moved = { ...occurrence(daily, TODAY), plannedFor: '2026-10-26' }
    const week = weekAhead([daily, moved], TODAY)
    expect(week.daily).toEqual([daily])
    expect(week.dailyLoad.total).toBe(1)
    expect(week.days[0]?.notes).toEqual([moved])
    expect(week.days[0]?.repeats).toEqual([])
    expect(week.days.map(({ load }) => load.total)).toEqual([1, 0, 0, 0, 0, 0, 0])
  })

  it('«до» или начало посреди недели — не каждый день: строками в своих днях', () => {
    const until = pattern({ from: FROM, until: '2026-10-27', every: 'days', step: 1 })
    expect(weekAhead([until], TODAY).daily).toEqual([])
    expect(shown([until])).toEqual(['2026-10-26', '2026-10-27'])
    const from = pattern({ from: '2026-10-31', every: 'days', step: 1 })
    expect(weekAhead([from], TODAY).daily).toEqual([])
    expect(shown([from])).toEqual(['2026-10-31', '2026-11-01'])
  })

  it('«до» прошло, ещё не начался, правило не читается, остановлен — строки нет', () => {
    expect(shown([pattern({ from: FROM, until: TODAY, every: 'days', step: 1 })])).toEqual([])
    expect(shown([pattern({ from: '2026-11-02', every: 'days', step: 1 })])).toEqual([])
    expect(shown([pattern({ from: FROM, every: 'week', weekdays: [] })])).toEqual([])
    expect(shown([pattern({ from: FROM, every: 'days', step: 2 }, { deleted: true })])).toEqual([])
  })

  it('пункт этого дня уже есть — перенесён, сделан, удалён — второй строки нет', () => {
    const weekly = pattern({ from: FROM, every: 'week', weekdays: [1, 3] }, { estMin: 20 })
    const item = occurrence(weekly, '2026-10-28')
    expect(shown([weekly, item])).toEqual(['2026-10-26'])
    expect(at([weekly, item], '2026-10-28')?.load).toEqual({ minutes: 20, estimated: 1, total: 1, spans: 0 })
    expect(shown([weekly, { ...item, plannedFor: '2026-10-29' }])).toEqual(['2026-10-26'])
    expect(shown([weekly, { ...item, status: 'done', doneOn: TODAY }])).toEqual(['2026-10-26'])
    expect(shown([weekly, { ...item, deleted: true }])).toEqual(['2026-10-26'])
  })

  it('пункт другого дня перенесён сюда — свой пункт дня остаётся: обе строки, как и в сам день — Р-130', () => {
    const weekly = pattern({ from: FROM, every: 'week', weekdays: [1, 7] }, { estMin: 20 })
    const day = '2026-10-26'
    const moved = { ...occurrence(weekly, TODAY), plannedFor: day }
    const both = ['2026-10-26', '2026-11-01']
    expect(shown([weekly, moved])).toEqual(both)
    expect(at([weekly, moved], day)?.notes).toEqual([moved])
    expect(at([weekly, moved], day)?.repeats).toEqual([occurrence(weekly, day)])
    expect(at([weekly, moved], day)?.load).toEqual({ minutes: 40, estimated: 2, total: 2, spans: 0 })
    // В сам день встанет столько же, сколько обещано.
    expect(dayPlan([weekly, moved, ...dueOccurrences([weekly, moved], day)], day).all).toHaveLength(2)

    // Перенесённый сделан заранее — повтор этого дня остаётся один.
    const done: Note = { ...moved, status: 'done', doneOn: TODAY }
    expect(shown([weekly, done])).toEqual(both)
    expect(at([weekly, done], day)?.load.total).toBe(1)
    expect(shown([weekly, { ...moved, deleted: true }])).toEqual(both)
  })

  it('сумма дня: с оценками и без, дело на период — только в первом дне и не в сумме', () => {
    const day = '2026-10-27'
    const notes = [
      note('a', { plannedFor: day, estMin: 90 }),
      note('b', { plannedFor: day }),
      note('c', { plannedFor: day, plannedTo: '2026-10-29', estMin: 600 }),
      note('d', { plannedFor: day, status: 'done', doneOn: TODAY, estMin: 30 }),
      pattern({ from: FROM, every: 'week', weekdays: [2] }, { estMin: 45 }),
    ]
    expect(at(notes, day)?.notes.map(({ id }) => id)).toEqual(['a', 'b', 'c'])
    expect(at(notes, day)?.load).toEqual({ minutes: 135, estimated: 2, total: 3, spans: 1 })
    expect(at(notes, '2026-10-28')?.load).toEqual(nothing)
  })

  it('дальше недели — только дни, поставленные рукой', () => {
    const far = note('far', { plannedFor: '2026-11-02' })
    const near = note('near', { plannedFor: '2026-11-01' })
    const weekly = pattern({ from: FROM, every: 'week', weekdays: [1] })
    const week = weekAhead([far, near, weekly], TODAY)
    expect(week.later).toEqual([{ day: '2026-11-02', notes: [far] }])
    expect(week.days.at(-1)?.notes).toEqual([near])
  })
})

describe('будущий день целиком — Р-155', () => {
  const DAY = '2026-11-03'
  const daily = pattern({ from: '2026-10-01', every: 'days', step: 1 }, { estMin: 15, remindAt: '08:00' })
  const ids = (list: readonly Note[]) => list.map(({ id }) => id)

  it('пустой день — ни строк, ни суммы', () => {
    expect(futurePlan([], DAY)).toEqual({
      open: [],
      done: [],
      repeats: [],
      load: { minutes: 0, estimated: 0, total: 0, spans: 0 },
    })
  })

  it('ежедневный повтор — строкой, со своим часом, и в сумме — в отличие от «Впереди»', () => {
    const plan = futurePlan([daily, note('a', { plannedFor: DAY, estMin: 60 })], DAY)
    expect(ids(plan.open)).toEqual(['a'])
    expect(plan.repeats).toEqual([occurrence(daily, DAY)])
    expect(plan.repeats[0]?.remindAt).toBe('08:00')
    expect(plan.load).toEqual({ minutes: 75, estimated: 2, total: 2, spans: 0 })
  })

  it('несколько раз в день — каждый своей строкой', () => {
    const times = [1, 2, 3].map((number) => ({ ...daily, id: `01P${number}`, text: `Покормить · ${number} из 3` }))
    expect(futurePlan(times, DAY).repeats.map(({ text }) => text)).toEqual(times.map(({ text }) => text))
  })

  it('последний день `until` — ещё есть, на следующий — нет', () => {
    const until = pattern({ from: '2026-10-01', until: DAY, every: 'days', step: 1 })
    expect(futurePlan([until], DAY).repeats).toHaveLength(1)
    expect(futurePlan([until], '2026-11-04').repeats).toEqual([])
  })

  it('дело на период — в каждом его дне, и в последнем; в сумму не входит', () => {
    const span = note('s', { plannedFor: '2026-11-01', plannedTo: DAY, estMin: 600 })
    for (const day of ['2026-11-01', '2026-11-02', DAY]) {
      expect(futurePlan([span], day)).toMatchObject({ open: [span], load: { minutes: 0, total: 0, spans: 1 } })
    }
    expect(futurePlan([span], '2026-11-04').open).toEqual([])
  })

  it('сделанное заранее — отдельно и не в сумме; пункт повтора сделан, перенесён или удалён — второго нет', () => {
    const item = occurrence(daily, DAY)
    const done: Note = { ...item, status: 'done', doneOn: TODAY }
    expect(futurePlan([daily, done], DAY)).toMatchObject({ open: [], done: [done], repeats: [], load: { total: 0 } })
    expect(futurePlan([daily, { ...item, plannedFor: '2026-11-05' }], DAY).repeats).toEqual([])
    expect(futurePlan([daily, { ...item, deleted: true }], DAY)).toMatchObject({ open: [], done: [], repeats: [] })
  })

  it('показано ровно то, что встанет в свой день', () => {
    const weekly = pattern({ from: '2026-10-01', every: 'week', weekdays: [2] }, { id: '01Q' })
    const notes = [daily, weekly, note('a', { plannedFor: DAY }), note('b', { plannedFor: TODAY })]
    const plan = futurePlan(notes, DAY)
    const then = dayPlan([...notes, ...dueOccurrences(notes, DAY)], DAY)
    expect(ids([...plan.open, ...plan.repeats]).sort()).toEqual(ids(then.all).sort())
  })
})

describe('пропущенный редкий повтор — в «С прошлых дней» — Р-117', () => {
  /** Правлен 20.10 — раньше всех дней ниже. */
  const EDITED = '2026-10-20T08:00:00.000Z'
  const FROM = '2026-10-01'
  const rare = (rule: NoteRepeat, over: Partial<Note> = {}) => pattern(rule, { updatedAt: EDITED, ...over })
  const monthly = rare({ from: FROM, every: 'month', monthDay: 5 }, { text: 'Оплатить интернет', estMin: 10, main: true })
  /** Понедельники: 26.10, 02.11, 09.11. */
  const mondays = rare({ from: FROM, every: 'week', weekdays: [1] })
  /** Дни, на которые встали бы пропущенные. */
  const missed = (notes: readonly Note[], today: string) => missedOccurrences(notes, today).map((each) => each.plannedFor)

  it('5-е число, открыто 4, 6 и 10: 6-го в хвосте пункт с днём 5-го, 10-го он всё ещё один', () => {
    expect(missedOccurrences([monthly], '2026-11-04')).toEqual([])

    const made = missedOccurrences([monthly], '2026-11-06')
    expect(made).toEqual([
      {
        id: occurrenceId('01P', '2026-11-05'),
        updatedAt: REPEAT_STAMP,
        text: 'Оплатить интернет',
        kind: 'task',
        capturedOn: '2026-11-05',
        plannedFor: '2026-11-05',
        status: 'open',
        estMin: 10,
        refs: ['repeat:01P'],
      },
    ])
    expect(overdue([monthly, ...made], '2026-11-06')).toEqual(made)

    expect(missedOccurrences([monthly, ...made], '2026-11-10')).toEqual([])
    expect(overdue([monthly, ...made], '2026-11-10')).toEqual(made)
  })

  it('понедельник пропущен два раза подряд — один, последний', () => {
    expect(missed([mondays], '2026-11-04')).toEqual(['2026-11-02'])
  })

  it('повтор выпадает и сегодня — только сегодняшний пункт', () => {
    expect(missed([mondays], '2026-11-09')).toEqual([])
    expect(dueOccurrences([mondays], '2026-11-09').map((each) => each.plannedFor)).toEqual(['2026-11-09'])
  })

  it('неотмеченный пункт повтора уже есть — в хвосте, в плане, впереди, в неразобранном', () => {
    const open = occurrence(mondays, '2026-10-26')
    for (const plannedFor of ['2026-10-26', '2026-11-04', '2026-11-07', null]) {
      expect(missed([mondays, { ...open, plannedFor }], '2026-11-04')).toEqual([])
    }
    // Отмеченный, удалённый и пункт другого повтора не мешают.
    expect(missed([mondays, { ...open, status: 'done' }], '2026-11-04')).toEqual(['2026-11-02'])
    expect(missed([mondays, { ...open, deleted: true }], '2026-11-04')).toEqual(['2026-11-02'])
    expect(missed([mondays, occurrence({ ...mondays, id: '01Q' }, '2026-10-26')], '2026-11-04')).toEqual(['2026-11-02'])
  })

  it('пункт того дня уже был — сделан, перенесён, удалён — второй раз не встаёт, и более ранний тоже', () => {
    const last = occurrence(mondays, '2026-11-02')
    expect(missed([mondays, { ...last, status: 'done', doneOn: '2026-11-02' }], '2026-11-04')).toEqual([])
    expect(missed([mondays, { ...last, plannedFor: '2026-11-03', status: 'done', doneOn: '2026-11-03' }], '2026-11-04')).toEqual([])
    expect(missed([mondays, { ...last, deleted: true }], '2026-11-04')).toEqual([])
  })

  it('частый — как раньше, без хвоста', () => {
    expect(missed([rare({ from: FROM, every: 'days', step: 1 })], '2026-11-04')).toEqual([])
    // Выпадало 26.10, на 27.10 — нет: будь повтор редким, вчерашний бы встал.
    const everyOther: NoteRepeat = { from: '2026-10-22', every: 'days', step: 2 }
    expect(hits(everyOther, '2026-10-26', '2026-10-27')).toEqual(['2026-10-26'])
    expect(missed([rare(everyOther)], '2026-10-27')).toEqual([])
    expect(missed([rare({ from: FROM, every: 'week', weekdays: [1, 2, 3, 4, 5] })], '2026-10-31')).toEqual([])
  })

  it('граница редкого: три дня в неделю и каждые семь дней — ещё редкий', () => {
    expect(isRare({ from: FROM, every: 'week', weekdays: [1, 2, 3] })).toBe(true)
    expect(isRare({ from: FROM, every: 'week', weekdays: [1, 2, 3, 4] })).toBe(false)
    expect(isRare({ from: FROM, every: 'days', step: 7 })).toBe(true)
    expect(isRare({ from: FROM, every: 'days', step: 6 })).toBe(false)
    expect(missed([rare({ from: '2026-10-22', every: 'days', step: 7 })], '2026-10-31')).toEqual(['2026-10-29'])
  })

  it('«31-го» в коротком месяце — последний его день', () => {
    const last = rare({ from: FROM, every: 'month', monthDay: 31 })
    expect(missed([last], '2026-12-01')).toEqual(['2026-11-30'])
  })

  it('«до» прошло — последний день до него ждёт', () => {
    const until = rare({ from: FROM, until: '2026-11-04', every: 'week', weekdays: [1] })
    expect(missed([until], '2026-12-20')).toEqual(['2026-11-02'])
  })

  it('дни раньше последней правки повтора не в счёт, день правки — в счёт', () => {
    const at = (day: string) => ({ ...mondays, updatedAt: `${day}T12:00:00.000Z` })
    expect(missed([at('2026-11-03')], '2026-11-04')).toEqual([])
    expect(missed([at('2026-11-02')], '2026-11-04')).toEqual(['2026-11-02'])
    expect(missed([{ ...mondays, updatedAt: 'когда-то' }], '2026-11-04')).toEqual([])
  })

  it('раньше первого дня правила, остановленный и нечитаемый — ничего', () => {
    expect(missed([rare({ from: '2026-11-03', every: 'week', weekdays: [1] })], '2026-11-04')).toEqual([])
    expect(missed([{ ...mondays, deleted: true }], '2026-11-04')).toEqual([])
    expect(missed([rare({ from: FROM, every: 'week', weekdays: [] })], '2026-11-04')).toEqual([])
  })
})

describe('одно на двух устройствах', () => {
  const db = createDb(config)
  const daily = pattern({ from: '2026-10-20', every: 'days', step: 1 })

  beforeEach(async () => {
    await db.close().catch(() => {})
    globalThis.indexedDB = new IDBFactory()
  })

  afterEach(async () => {
    await db.close().catch(() => {})
  })

  it('пункт, заведённый вторым устройством, после синхронизации — тот же один', async () => {
    await db.merge('notes', dueOccurrences([daily], TODAY), 'imported')
    // Тот же пункт с другого устройства.
    expect(await db.merge('notes', [occurrence(daily, TODAY)], 'remote')).toBe(0)
    expect((await db.getAll('notes')).map((each) => each.id)).toEqual([occurrenceId('01P', TODAY)])
  })

  it('сделанный на другом устройстве побеждает порождённый здесь', async () => {
    await db.merge('notes', dueOccurrences([daily], TODAY), 'imported')
    const done: Note = { ...occurrence(daily, TODAY), status: 'done', doneOn: TODAY, updatedAt: AT }
    expect(await db.merge('notes', [done], 'remote')).toBe(1)
    expect(await db.get('notes', occurrenceId('01P', TODAY))).toMatchObject({ status: 'done' })
  })

  it('удалённый не воскресает: ни здесь, ни при встрече', async () => {
    await db.merge('notes', dueOccurrences([daily], TODAY), 'imported')
    await db.remove('notes', occurrenceId('01P', TODAY))
    // План открыт снова: живых записей пункта нет, но надгробие слияние не пропустит.
    expect(await db.merge('notes', dueOccurrences([daily, ...(await db.getAll('notes'))], TODAY), 'imported')).toBe(0)
    // Второе устройство, ещё не знавшее об удалении, прислало свой порождённый.
    expect(await db.merge('notes', [occurrence(daily, TODAY)], 'remote')).toBe(0)
    expect(await db.getAll('notes')).toEqual([])
  })

  it('пропущенный на двух устройствах — один; удалённый не возвращается, и более ранний вместо него — Р-117', async () => {
    const mondays = pattern({ from: '2026-10-01', every: 'week', weekdays: [1] }, { updatedAt: '2026-10-01T08:00:00.000Z' })
    const [made] = missedOccurrences([mondays], TODAY)
    expect(made?.plannedFor).toBe('2026-10-19')
    expect(await db.merge('notes', made ? [made] : [], 'imported')).toBe(1)
    expect(await db.merge('notes', missedOccurrences([mondays], TODAY), 'remote')).toBe(0)

    await db.remove('notes', occurrenceId('01P', '2026-10-19'))
    // Экран читает только живые записи и предложит тот же день снова.
    const again = missedOccurrences([mondays, ...(await db.getAll('notes'))], TODAY)
    expect(again.map((each) => each.plannedFor)).toEqual(['2026-10-19'])
    expect(await db.merge('notes', again, 'imported')).toBe(0)
    expect(await db.getAll('notes')).toEqual([])
  })

  it('правило вернулось в тот же день: сегодняшний пункт снова в плане — Р-117', async () => {
    const mondays: Note = { ...daily, repeat: { from: '2026-10-20', every: 'week', weekdays: [1] } }
    const all = () => db.getAll('notes', { includeDeleted: true })
    await db.put('notes', daily)
    await db.merge('notes', dueOccurrences([daily], TODAY), 'imported')

    await db.putMany('notes', editPattern(daily, mondays, await all(), TODAY))
    expect(dayPlan(await db.getAll('notes'), TODAY).all).toEqual([])

    await db.putMany('notes', editPattern(mondays, { ...daily, text: 'Полить фикус', estMin: 20 }, await all(), TODAY))
    expect(dayPlan(await db.getAll('notes'), TODAY).all).toMatchObject([
      { id: occurrenceId('01P', TODAY), text: 'Полить фикус', estMin: 20, status: 'open' },
    ])
  })
})

describe('правка и остановка повтора', () => {
  const weekly = pattern({ from: '2026-10-01', every: 'week', weekdays: [7, 1] }, { estMin: 30 })
  const past = { ...occurrence(weekly, '2026-10-19'), updatedAt: AT }
  const today = { ...occurrence(weekly, TODAY), updatedAt: AT }
  const doneToday = { ...today, id: 'other-done' }
  const tomorrow = { ...occurrence(weekly, '2026-10-26'), updatedAt: AT }
  const all = [weekly, past, today, tomorrow]

  it('текст и оценка — пунктам с сегодняшнего дня, ещё не отмеченным', () => {
    const after = { ...weekly, text: 'Полить все цветы', estMin: 45 }
    const done = { ...tomorrow, status: 'done' as const, doneOn: TODAY }
    const written = editPattern(weekly, after, [weekly, past, today, done], TODAY)
    expect(written.map((each) => each.id)).toEqual(['01P', today.id])
    expect(written[1]).toMatchObject({ text: 'Полить все цветы', estMin: 45 })
  })

  it('своё у пункта остаётся: правится только поменявшееся', () => {
    const own = { ...today, estMin: 10 }
    const written = editPattern(weekly, { ...weekly, text: 'Иначе' }, [weekly, own], TODAY)
    expect(written[1]).toMatchObject({ text: 'Иначе', estMin: 10 })
  })

  it('новое правило убирает пункты, которые больше не выпадают; перенесённый рукой — остаётся', () => {
    const moved = { ...occurrence(weekly, '2026-10-19'), plannedFor: '2026-10-27', updatedAt: AT }
    const after = { ...weekly, repeat: { from: '2026-10-01', every: 'week' as const, weekdays: [7] } }
    const written = editPattern(weekly, after, [...all, moved], TODAY)
    expect(written.find((each) => each.id === tomorrow.id)).toMatchObject({ deleted: true })
    expect(written.find((each) => each.id === today.id)).toBeUndefined()
    expect(written.find((each) => each.id === moved.id)).toBeUndefined()
    expect(written.find((each) => each.id === past.id)).toBeUndefined()
  })

  it('«главное» снимается и ставится пунктам', () => {
    const on = editPattern(weekly, { ...weekly, main: true }, all, TODAY)
    expect(on.filter((each) => each.main).map((each) => each.id)).toEqual(['01P', today.id, tomorrow.id])
    const off = editPattern({ ...weekly, main: true }, weekly, on, TODAY)
    expect(off.map((each) => each.id)).toEqual(['01P', today.id, tomorrow.id])
    expect(off.some((each) => each.main)).toBe(false)
  })

  it('остановка: образец и не отмеченные с сегодня — надгробием; прошлое и сделанное — как было', () => {
    const written = stopPattern(weekly, [...all, { ...doneToday, status: 'done' }], TODAY)
    expect(written.map((each) => each.id)).toEqual(['01P', today.id, tomorrow.id])
    expect(written.every((each) => each.deleted)).toBe(true)
  })

  describe('возврат правила в тот же день — Р-117', () => {
    const daily = pattern({ from: '2026-10-01', every: 'days', step: 1 }, { main: true })
    /** Сегодня — воскресенье: понедельничный на него не выпадает. */
    const mondays = { ...daily, repeat: { from: '2026-10-01', every: 'week' as const, weekdays: [1] } }
    const removed: Note = { ...occurrence(daily, TODAY), deleted: true, updatedAt: AT }

    it('убранный правилом пункт возвращается', () => {
      expect(editPattern(mondays, daily, [mondays, removed], TODAY)).toEqual([daily, occurrence(daily, TODAY)])
    })

    it('главное, выбранное в дне рукой, у него не отнимается', () => {
      const chosen = note('01Z', { plannedFor: TODAY, main: true })
      const [, back] = editPattern(mondays, daily, [mondays, removed, chosen], TODAY)
      expect(back).toMatchObject({ id: removed.id })
      expect(back?.main).toBeUndefined()
    })

    it('удалённый рукой при правке текста, оценки и «главного» не возвращается', () => {
      const after = { ...daily, text: 'Иначе', estMin: 5, main: false }
      expect(editPattern(daily, after, [daily, removed], TODAY)).toEqual([after])
    })

    it('правило на сегодня не выпадает или пункт жив — возвращать нечего', () => {
      const tuesdays = { ...daily, repeat: { from: '2026-10-01', every: 'week' as const, weekdays: [2] } }
      expect(editPattern(mondays, tuesdays, [mondays, removed], TODAY)).toEqual([tuesdays])
      const done: Note = { ...removed, deleted: false, status: 'done', doneOn: TODAY }
      expect(editPattern(mondays, daily, [mondays, done], TODAY)).toEqual([daily])
      expect(editPattern(mondays, daily, [mondays], TODAY)).toEqual([daily])
    })
  })

  describe('поверх свежих записей — Р-135', () => {
    const text = { ...weekly, text: 'Полить фикус' }

    it('там сменили оценку, здесь текст — у повтора и сегодняшнего пункта оба', () => {
      const fresh = [{ ...weekly, estMin: 45 }, { ...today, estMin: 45 }]
      const { result, records } = amendPattern(fresh, weekly, text, TODAY)
      expect(result.kind).toBe('saved')
      expect(records).toMatchObject([
        { id: '01P', text: 'Полить фикус', estMin: 45 },
        { id: today.id, text: 'Полить фикус', estMin: 45 },
      ])
    })

    it('текст и там и тут — здешний, сказано', () => {
      const { result, records } = amendPattern([{ ...weekly, text: 'Полить всё' }, today], weekly, text, TODAY)
      expect(result).toMatchObject({ kind: 'over', fields: ['text'] })
      expect(records.map((each) => each.text)).toEqual(['Полить фикус', 'Полить фикус'])
    })

    it('там сменили правило — здешний текст его не возвращает', () => {
      const repeat = { from: '2026-10-01', every: 'week' as const, weekdays: [1] }
      const { records } = amendPattern([{ ...weekly, repeat }], weekly, text, TODAY)
      expect(records).toMatchObject([{ id: '01P', repeat }])
    })

    it('там остановили — не заводится ни повтор, ни пункт', () => {
      const stopped = stopPattern(weekly, all, TODAY)
      expect(amendPattern(stopped, weekly, text, TODAY)).toMatchObject({ result: { kind: 'gone' }, records: [] })
      expect(amendPattern([], weekly, text, TODAY).records).toEqual([])
    })

    it('согласились вернуть — и сегодняшний пункт; удалённый рукой до остановки — нет', () => {
      const [stopped, item] = stopPattern(weekly, [weekly, today], TODAY)
      const fresh = [stopped, item].filter((each) => each !== undefined)
      const back = amendPattern(fresh, weekly, text, TODAY, { revive: true }).records
      expect(back.map((each) => [each.id, each.deleted ?? false, each.text])).toEqual([
        ['01P', false, 'Полить фикус'],
        [today.id, false, 'Полить фикус'],
      ])
      const byHand = fresh.map((each) => (each.id === today.id ? { ...each, updatedAt: '2026-10-25T07:00:00.000Z' } : each))
      expect(amendPattern(byHand, weekly, text, TODAY, { revive: true }).records.map((each) => each.id)).toEqual(['01P'])
    })
  })

  it('дело становится образцом: из плана уходит, главное остаётся', () => {
    const planned = note('a', { plannedFor: TODAY, plannedTo: '2026-10-28', order: 2, main: true })
    const rule: NoteRepeat = { from: TODAY, every: 'days', step: 1 }
    const made = toPattern(planned, rule)
    expect(made).toEqual({ ...note('a', { main: true }), repeat: rule })
  })
})

describe('форма правила', () => {
  it('новое — с дня: по тому же дню недели', () => {
    expect(draftOfRule(null, TODAY)).toEqual({
      from: TODAY,
      until: '',
      every: 'week',
      step: '2',
      weekdays: [7],
      monthDay: '25',
    })
  })

  it('«Каждый день» — шаг 1 в обе стороны, в записи — «каждые N дней» — Р-146', () => {
    const rule: NoteRepeat = { from: TODAY, every: 'days', step: 1 }
    expect(readRule({ ...draftOfRule(null, TODAY), every: 'daily' })).toEqual({ rule })
    const opened = draftOfRule(rule, TODAY)
    expect(opened.every).toBe('daily')
    expect(readRule(opened)).toEqual({ rule })
    expect(draftOfRule({ ...rule, step: 3 }, TODAY)).toMatchObject({ every: 'days', step: '3' })
    // Что стоит в поле шага, «каждому дню» всё равно.
    expect(readRule({ ...opened, step: 'x' })).toEqual({ rule })
  })

  it('«Каждые N дней» открываются с шага 2; набранная единица кнопку не меняет — Р-146', () => {
    const opened = draftOfRule({ from: TODAY, every: 'days', step: 1 }, TODAY)
    const days = { ...opened, ...chooseEvery(opened, 'days') }
    expect(days).toMatchObject({ every: 'days', step: '2' })
    const typed = { ...days, step: '1' }
    expect({ ...typed, ...chooseEvery(typed, 'days') }).toMatchObject({ every: 'days', step: '1' })
    expect(readRule(typed)).toEqual({ rule: { from: TODAY, every: 'days', step: 1 } })
    const back = { ...typed, ...chooseEvery(typed, 'daily') }
    expect({ ...back, ...chooseEvery(back, 'days') }).toMatchObject({ every: 'days', step: '2' })
    const kept = { ...days, step: '14', every: 'week' as const }
    expect({ ...kept, ...chooseEvery(kept, 'days') }).toMatchObject({ every: 'days', step: '14' })
    expect(REPEAT_EVERY.map((every) => EVERY_NAMES[every])).toEqual([
      'Каждый день',
      'По дням недели',
      'Каждые N дней',
      'Каждый месяц',
    ])
  })

  it('читается каждый вид; «до» — по желанию', () => {
    const draft = draftOfRule(null, '2026-11-01')
    expect(readRule({ ...draft, every: 'days', step: '3' })).toEqual({ rule: { from: '2026-11-01', every: 'days', step: 3 } })
    expect(readRule({ ...draft, weekdays: [3, 1, 3] })).toEqual({ rule: { from: '2026-11-01', every: 'week', weekdays: [1, 3] } })
    expect(readRule({ ...draft, every: 'month', monthDay: '31', until: '2027-01-31' })).toEqual({
      rule: { from: '2026-11-01', until: '2027-01-31', every: 'month', monthDay: 31 },
    })
  })

  it('кривое — причина', () => {
    const draft = draftOfRule(null, '2026-11-01')
    expect(readRule({ ...draft, from: '' })).toHaveProperty('error')
    expect(readRule({ ...draft, until: '2026-10-01' })).toHaveProperty('error')
    expect(readRule({ ...draft, weekdays: [] })).toHaveProperty('error')
    expect(readRule({ ...draft, every: 'days', step: '0' })).toHaveProperty('error')
    expect(readRule({ ...draft, every: 'days', step: String(MAX_STEP + 1) })).toHaveProperty('error')
    expect(readRule({ ...draft, every: 'month', monthDay: '32' })).toHaveProperty('error')
  })

  it('дни недели выбираются и снимаются', () => {
    expect(toggleWeekday([3], 1)).toEqual([1, 3])
    expect(toggleWeekday([1, 3], 3)).toEqual([1])
  })
})

describe('словами', () => {
  it('правило — одной строкой', () => {
    expect(ruleText({ from: '2026-11-01', every: 'week', weekdays: [1] })).toBe('каждый пн, с 01.11')
    expect(ruleText({ from: '2026-11-01', until: '2026-12-31', every: 'week', weekdays: [3] })).toBe(
      'каждую ср, с 01.11, до 31.12',
    )
    expect(everyText({ from: '2026-11-01', every: 'week', weekdays: [1, 3, 5] })).toBe('по пн, ср, пт')
    expect(everyText({ from: '2026-11-01', every: 'week', weekdays: [1, 2, 3, 4, 5, 6, 7] })).toBe('каждый день')
    expect(everyText({ from: '2026-11-01', every: 'days', step: 1 })).toBe('каждый день')
    expect(everyText({ from: '2026-11-01', every: 'days', step: 3 })).toBe('каждые 3 дня')
    expect(everyText({ from: '2026-11-01', every: 'days', step: 21 })).toBe('каждый 21 день')
    expect(everyText({ from: '2026-11-01', every: 'month', monthDay: 5 })).toBe('каждый месяц 5-го')
  })

  it('кривое правило — так и сказано', () => {
    expect(patternLine(pattern({ from: 'x', every: 'days', step: 1 }))).toBe('правило не читается')
  })

  it('в ленте образец — «повтор» и открывается на «Заметках»', () => {
    const daily = pattern({ from: TODAY, every: 'days', step: 1 })
    expect(stateParts(daily)).toEqual(['дело', 'повтор'])
    expect(noteLink(daily, [daily])).toBe('/inbox?open=01P')
    expect(noteLink(occurrence(daily, TODAY), [daily])).toBeNull()
  })
})
