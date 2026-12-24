import { describe, expect, it } from 'vitest'
import { addDays, type DateStr } from '../../shared/core/dates.ts'
import { NO_MEASURE, type MeasureSettings } from './measure.ts'
import { remindOnlyText, remindUsualText } from './remindOnly.ts'

const MONDAY = '2026-12-21'
const SUNDAY = '2026-12-27'

const marked = (from: DateStr | null): MeasureSettings => ({ ...NO_MEASURE, from, remindOnly: true })
const plain = (from: DateStr | null): MeasureSettings => ({ ...NO_MEASURE, from })

/** Учёт есть и сегодня: тишина после пустых дней ни при чём. */
const told = (measure: MeasureSettings, today: DateStr) => remindOnlyText(measure, today, today)

describe('отметка «только в дни замера» — что сказать', () => {
  it('отметки нет — нечего, в каком бы состоянии ни был замер', () => {
    for (const from of [null, MONDAY, '2026-12-28', '2026-12-14']) expect(told(plain(from), MONDAY)).toBeNull()
  })

  it('стоит, а замера нет или он закончился — молчит', () => {
    const text = 'О пустом дне сейчас молчит: стоит «Напоминать только в дни замера»'
    expect(told(marked(null), MONDAY)).toBe(text)
    expect(told(marked(MONDAY), '2026-12-28')).toBe(text)
    expect(told(marked(MONDAY), '2027-01-11')).toBe(text)
  })

  it('ждёт — с какого дня; год — только если он другой', () => {
    expect(told(marked('2026-12-28'), SUNDAY)).toBe(
      'О пустом дне сейчас молчит, напоминать начнёт с 28 декабря: стоит «Напоминать только в дни замера»',
    )
    expect(told(marked('2027-01-04'), '2026-12-30')).toContain('начнёт с 4 января 2027:')
  })

  it('идёт, первый и последний день — по какой', () => {
    const text = 'О пустом дне напоминает по 27 декабря, пока идёт замер: стоит «Напоминать только в дни замера»'
    expect(told(marked(MONDAY), MONDAY)).toBe(text)
    expect(told(marked(MONDAY), SUNDAY)).toBe(text)
  })

  it('идёт, а учёта нет: три дня ещё напоминает, с четвёртого не обещает', () => {
    const long = '2026-11-01'
    expect(remindOnlyText(marked(MONDAY), long, '2026-12-23')).toContain('напоминает по 27 декабря')
    expect(remindOnlyText(marked(MONDAY), long, '2026-12-24')).toBe(
      'О пустом дне сейчас молчит: учёта нет больше 3 дней подряд. ' +
        'После первой записи напоминает только по 27 декабря: стоит «Напоминать только в дни замера»',
    )
  })
})

describe('отметку сняли — что теперь', () => {
  const after = (empty: number, measure = plain(null)) => remindUsualText(measure, addDays(SUNDAY, -empty), SUNDAY)

  it('учёта нет 2 и 3 дня — напоминает как обычно', () => {
    expect(after(0)).toBe('Отметка снята: напоминает как обычно')
    expect(after(2)).toBe('Отметка снята: напоминает как обычно')
    expect(after(3)).toBe('Отметка снята: напоминает как обычно')
  })

  it('4 дня — молчит до первой записи, и это сказано', () => {
    expect(after(4)).toBe('Отметка снята, но о пустом дне молчит до первой записи: учёта нет больше 3 дней подряд')
  })

  it('учёта не было вовсе — то же, своими словами', () => {
    expect(remindUsualText(plain(null), null, SUNDAY)).toBe(
      'Отметка снята, но о пустом дне молчит до первой записи: учёта ещё не было',
    )
  })

  it('замер ждёт понедельника — с него счёт пустых дней начнётся заново', () => {
    expect(after(4, plain('2026-12-28'))).toBe(
      'Отметка снята, но о пустом дне молчит до первой записи или до начала замера, 28 декабря: ' +
        'учёта нет больше 3 дней подряд',
    )
  })

  it('замер идёт: пустые дни до него не в счёт', () => {
    expect(remindUsualText(plain(MONDAY), '2026-11-01', '2026-12-23')).toBe('Отметка снята: напоминает как обычно')
    expect(remindUsualText(plain(MONDAY), '2026-11-01', '2026-12-24')).toContain('молчит до первой записи: учёта нет')
  })
})
