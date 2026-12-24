import { describe, expect, it } from 'vitest'
import type { SpecialDays, TimeBlock } from '../../app/model.ts'
import { addDays, weekPeriod, type DateStr } from '../../shared/core/dates.ts'
import {
  acknowledged,
  againText,
  calledByMeasure,
  FULL_WEEKS_SHOWN,
  fullWeeks,
  fullWeekText,
  MEASURE_AGAIN_WEEKS,
  measureAgain,
  measurePhase,
  measureResult,
  measureStart,
  nextWeek,
  NO_MEASURE,
  parseMeasure,
  resultText,
  runningText,
  startText,
  waitingText,
  type MeasureSettings,
} from './measure.ts'

const AT = '2026-12-21T10:00:00.000Z'
const MONDAY = '2026-12-21'
const SUNDAY = '2026-12-27'

let count = 0
function block(date: DateStr, extra: Partial<TimeBlock> = {}): TimeBlock {
  count += 1
  return { id: `b${count}`, updatedAt: AT, date, categoryId: 'a', minutes: 30, ...extra }
}

/** Учёт в первых `length` днях с этого дня. */
function filled(from: DateStr, length: number): TimeBlock[] {
  return Array.from({ length }, (_, index) => block(addDays(from, index)))
}

function special(from: DateStr, to: DateStr): SpecialDays {
  return { id: `s${from}`, updatedAt: AT, from, to }
}

const announced = (from: DateStr): MeasureSettings => ({ ...NO_MEASURE, from })

describe('когда начинается — Р-123', () => {
  it('в понедельник — сегодня, в воскресенье — завтра, в среду — со следующего понедельника', () => {
    expect(measureStart(MONDAY)).toBe(MONDAY)
    expect(measureStart(SUNDAY)).toBe('2026-12-28')
    expect(measureStart('2026-12-23')).toBe('2026-12-28')
  })

  it('дата названа; год — только если он другой', () => {
    expect(startText(MONDAY)).toBe('Начнётся сегодня, 21 декабря')
    expect(startText('2026-12-23')).toBe('Начнётся в понедельник, 28 декабря')
    expect(startText('2026-12-30')).toBe('Начнётся в понедельник, 4 января 2027')
    expect(waitingText('2026-12-28', SUNDAY)).toBe('Замер начнётся в понедельник, 28 декабря')
  })

  it('«Повторить со следующей недели» — и в понедельник следующая', () => {
    expect(nextWeek(MONDAY)).toBe('2026-12-28')
    expect(nextWeek(SUNDAY)).toBe('2026-12-28')
  })
})

describe('состояние замера — Р-123', () => {
  it('не объявлен', () => {
    expect(measurePhase(NO_MEASURE, MONDAY)).toEqual({ status: 'none' })
  })

  it('ждёт понедельника', () => {
    expect(measurePhase(announced(MONDAY), '2026-12-20')).toEqual({ status: 'waiting', from: MONDAY })
  })

  it('день 1 и день 7', () => {
    expect(measurePhase(announced(MONDAY), MONDAY)).toEqual({ status: 'running', from: MONDAY, day: 1 })
    expect(measurePhase(announced(MONDAY), SUNDAY)).toEqual({ status: 'running', from: MONDAY, day: 7 })
  })

  it('закончился — и через две недели итог всё ещё ждёт', () => {
    expect(measurePhase(announced(MONDAY), '2026-12-28')).toEqual({ status: 'over', from: MONDAY })
    expect(measurePhase(announced(MONDAY), '2027-01-11')).toEqual({ status: 'over', from: MONDAY })
  })

  it('переход через Новый год счёт дней не сбивает', () => {
    expect(measurePhase(announced('2026-12-28'), '2027-01-01')).toEqual({ status: 'running', from: '2026-12-28', day: 5 })
    expect(measurePhase(announced('2026-12-28'), '2027-01-03')).toEqual({ status: 'running', from: '2026-12-28', day: 7 })
    expect(measurePhase(announced('2026-12-28'), '2027-01-04')).toEqual({ status: 'over', from: '2026-12-28' })
  })

  it('итог увидели — замера больше нет, отметка о напоминаниях остаётся', () => {
    const seen = acknowledged({ from: MONDAY, last: null, remindOnly: true })
    expect(seen).toEqual({ from: null, last: MONDAY, remindOnly: true })
    expect(measurePhase(seen, '2026-12-28')).toEqual({ status: 'none' })
  })
})

describe('кривая настройка — замера нет, а не падение', () => {
  it.each([
    undefined,
    null,
    42,
    MONDAY,
    [],
    {},
    { from: 'вчера' },
    { from: '2026-02-31' },
    { from: 20261221 },
    // Вторник: замер — только с понедельника.
    { from: '2026-12-22', last: '2026-12-15' },
  ])('%j', (value) => {
    expect(parseMeasure(value, undefined)).toEqual(NO_MEASURE)
  })

  it('верная читается, отметка — только настоящее «да»', () => {
    expect(parseMeasure({ from: MONDAY, last: '2026-12-14' }, true)).toEqual({
      from: MONDAY,
      last: '2026-12-14',
      remindOnly: true,
    })
    expect(parseMeasure({ from: MONDAY, last: 'мусор' }, 'true')).toEqual({ from: MONDAY, last: null, remindOnly: false })
  })
})

describe('что записано', () => {
  it('идёт: дни с учётом по сегодня; поставленное вперёд и удалённое — не в счёт', () => {
    const blocks = [block(MONDAY), block(MONDAY), block('2026-12-22'), block('2026-12-23', { deleted: true }), block(SUNDAY)]
    const result = measureResult(blocks, [], MONDAY, '2026-12-23')
    expect(result).toEqual({ days: 2, ordinary: 3, special: 0, full: false })
    expect(runningText(3, result)).toBe('Неделя-замер: день 3 из 7 · записано дней — 2')
  })

  it('закончился полным', () => {
    const result = measureResult(filled(MONDAY, 6), [], MONDAY, '2026-12-28')
    expect(result.full).toBe(true)
    expect(resultText(result)).toBe('Замер готов: учёт в 6 днях из 7')
  })

  it('пять дней — уже полный, четыре — мало', () => {
    expect(measureResult(filled(MONDAY, 5), [], MONDAY, '2026-12-28').full).toBe(true)
    expect(measureResult(filled(MONDAY, 4), [], MONDAY, '2026-12-28').full).toBe(false)
  })

  it('закончился неполным — «для вывода мало»', () => {
    const text = (length: number) => resultText(measureResult(filled(MONDAY, length), [], MONDAY, '2026-12-28'))
    expect(text(3)).toBe('Записано 3 дня из 7: для вывода мало')
    expect(text(1)).toBe('Записан 1 день из 7: для вывода мало')
  })

  it('не открывали и две недели после — честно «0 дней», чужие недели не в счёт', () => {
    const result = measureResult(filled('2026-12-14', 7), [], MONDAY, '2027-01-11')
    expect(resultText(result)).toBe('Записано 0 дней из 7: для вывода мало')
  })

  it('особые дни названы, полнота — по обычным', () => {
    const trip = [special('2026-12-26', SUNDAY)]
    const running = measureResult(filled(MONDAY, 7), trip, MONDAY, SUNDAY)
    expect(runningText(7, running)).toBe('Неделя-замер: день 7 из 7 · записано дней — 5 · особых дней — 2')
    const done = measureResult(filled(MONDAY, 7), trip, MONDAY, '2026-12-28')
    expect(resultText(done)).toBe('Замер готов: учёт в 5 днях из 5 обычных, особых дней — 2')
    const few = measureResult(filled(MONDAY, 7), [special('2026-12-22', SUNDAY)], MONDAY, '2026-12-28')
    expect(resultText(few)).toBe('Записан 1 день из 1 обычного, особых дней — 6: для вывода мало')
  })

  it('неделя через Новый год — полная', () => {
    expect(measureResult(filled('2026-12-28', 7), [], '2026-12-28', '2027-01-04')).toMatchObject({ days: 7, full: true })
  })
})

describe('прошлые полные недели', () => {
  it('любые, не только замеры; свежие первыми, неполные и идущая — мимо', () => {
    const blocks = [
      ...filled('2026-11-02', 7),
      ...filled('2026-11-09', 4),
      ...filled('2026-11-16', 5),
      ...filled(MONDAY, 6),
    ]
    const weeks = fullWeeks(blocks, [], '2026-12-26')
    expect(weeks).toEqual([
      { period: weekPeriod('2026-11-16'), days: 5 },
      { period: weekPeriod('2026-11-02'), days: 7 },
    ])
    expect(weeks.map(fullWeekText)).toEqual(['учёт в 5 днях', 'учёт в 7 днях'])
  })

  it('не больше последних пяти; учёта нет — пусто', () => {
    const weeks = fullWeeks(filled('2026-10-05', 70), [], MONDAY)
    expect(weeks).toHaveLength(FULL_WEEKS_SHOWN)
    expect(weeks[0]?.period.from).toBe('2026-12-07')
    expect(fullWeeks([], [], MONDAY)).toEqual([])
  })
})

describe('повторить — через 13 недель тихой строкой', () => {
  const last = weekPeriod('2026-11-02')

  it('раньше срока и без полных недель — молчит', () => {
    const due = addDays(last.to, MEASURE_AGAIN_WEEKS * 7)
    expect(measureAgain(last, addDays(due, -1))).toBe(false)
    expect(measureAgain(last, due)).toBe(true)
    expect(measureAgain(null, due)).toBe(false)
  })

  it('неделя названа датами; год — только если он не нынешний', () => {
    expect(againText(last, '2026-12-31')).toBe('Последняя полная неделя — 2–8 ноября. Можно повторить замер')
    expect(againText(last, '2027-02-08')).toBe('Последняя полная неделя — 2–8 ноября 2026. Можно повторить замер')
  })
})

describe('зов к обзору один', () => {
  it('в воскресенье замера зовёт обзор, дальше — карточка замера', () => {
    expect(calledByMeasure(announced(MONDAY), MONDAY, SUNDAY)).toBe(false)
    expect(calledByMeasure(announced(MONDAY), MONDAY, '2026-12-28')).toBe(true)
  })

  it('карточку закрыли — в тот же понедельник обзор не зовёт снова', () => {
    expect(calledByMeasure(acknowledged(announced(MONDAY)), MONDAY, '2026-12-28')).toBe(true)
  })

  it('другая неделя и замера нет — зов прежний', () => {
    expect(calledByMeasure(announced(MONDAY), '2026-12-28', '2027-01-04')).toBe(false)
    expect(calledByMeasure(NO_MEASURE, MONDAY, '2026-12-28')).toBe(false)
  })
})
