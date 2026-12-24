import { describe, expect, it } from 'vitest'
import { addDays, periodDays, monthPeriod, type DateStr } from '../../shared/core/dates.ts'
import type { Category, SpecialDays, TimeBlock } from '../../app/model.ts'
import { amountParts, nameCellClass } from './labels.ts'
import {
  FULL_WEEK_DAYS,
  lastFullWeek,
  shiftLines,
  shiftPhrases,
  shiftReport,
  shiftTableNote,
  type ShiftReport,
} from './shifts.ts'

const AT = '2026-11-01T10:00:00.000Z'
/** Понедельники: открытая неделя и прежние. */
const OPEN = '2026-11-16'
const PREVIOUS = '2026-11-09'
const EARLIER = '2026-11-02'
/** Среда после открытой недели. */
const TODAY = '2026-11-25'

function cat(id: string, name: string, order: number, extra: Partial<Category> = {}): Category {
  return { id, updatedAt: AT, name, order, kind: 'neutral', ...extra }
}

const CATEGORIES = [cat('r', 'Чтение', 0), cat('g', 'Настолки', 1), cat('s', 'Сериалы', 2), cat('w', 'Работа', 3)]

let count = 0
function block(date: DateStr, categoryId: string, minutes: number, extra: Partial<TimeBlock> = {}): TimeBlock {
  return { id: `b${count++}`, updatedAt: AT, date, categoryId, minutes, ...extra }
}

/** Учёт с дня `from` — по ровному часу «Работы» в день; `extra` — минуты за промежуток, в первый день. */
function filled(from: DateStr, days: number, extra: Record<string, number> = {}): TimeBlock[] {
  return [
    ...Array.from({ length: days }, (_, index) => block(addDays(from, index), 'w', 60)),
    ...Object.entries(extra).map(([id, minutes]) => block(from, id, minutes)),
  ]
}

function special(from: DateStr, to: DateStr): SpecialDays {
  return { id: `s${from}`, updatedAt: AT, from, to }
}

function week(blocks: readonly TimeBlock[], options: { day?: DateStr; today?: DateStr; specials?: SpecialDays[] } = {}) {
  return shiftReport('week', blocks, CATEGORIES, options.day ?? OPEN, options.today ?? TODAY, options.specials ?? [])
}

function lines(report: ShiftReport | null) {
  if (report === null) throw new Error('отчёта нет')
  return shiftLines(report)
}

describe('сдвиги недели — фразами', () => {
  it('больше, появилось, пропало, меньше — самые большие первыми, не больше трёх, об остальных сказано', () => {
    const report = week([
      ...filled(PREVIOUS, 7, { r: 120, s: 300 }),
      ...filled(OPEN, 6, { r: 240, g: 180, s: 60 }),
    ])
    expect(lines(report)).toEqual({
      phrases: ['Сериалы — 1 ч, было 5 ч', 'Настолки — 3 ч, раньше не было', 'Чтение — 4 ч, было 2 ч'],
      lead: null,
      basis: ['По сравнению с прошлой неделей, 9–15 ноября: учёт в 6 днях из 7 против 7 из 7'],
    })

    const more = week([
      ...filled(PREVIOUS, 5, { r: 120, s: 300 }),
      ...filled(OPEN, 7, { r: 240, g: 180 }),
    ])
    // Работа: 7 ч против 5 — тоже заметно, но четвёртым.
    expect(lines(more).phrases[0]).toBe('Сериалы — нет, было 5 ч')
    expect(lines(more).phrases).toHaveLength(3)
    expect(lines(more).basis[1]).toBe('Заметных перемен — 4, названы самые большие')
  })

  it('порог ровно: час и четверть большего — заметно, на минуту меньше — нет', () => {
    const shift = (now: number, was: number) =>
      shiftPhrases(week([...filled(PREVIOUS, 7, { r: was }), ...filled(OPEN, 7, { r: now })]))
    expect(shift(120, 60)).toEqual(['Чтение — 2 ч, было 1 ч'])
    expect(shift(119, 60)).toEqual([])
    expect(shift(60, 0)).toEqual(['Чтение — 1 ч, раньше не было'])
    expect(shift(59, 0)).toEqual([])
    // Четверть от большего: 480 → 120.
    expect(shift(480, 360)).toEqual(['Чтение — 8 ч, было 6 ч'])
    expect(shift(480, 361)).toEqual([])
    expect(shift(360, 480)).toEqual(['Чтение — 6 ч, было 8 ч'])
    expect(shift(361, 480)).toEqual([])
  })

  it('заметного нет — так и сказано, с основанием', () => {
    expect(lines(week([...filled(PREVIOUS, 7), ...filled(OPEN, 7)]))).toEqual({
      phrases: [],
      lead: 'Заметных перемен нет',
      basis: ['По сравнению с прошлой неделей, 9–15 ноября: учёт в 7 днях из 7 против 7 из 7'],
    })
  })

  it('равные сдвиги — в порядке категорий, как бы ни легли блоки; неизвестные — в конце', () => {
    const blocks = [
      ...filled(PREVIOUS, 7, { s: 120 }),
      ...filled(OPEN, 7, { r: 120, g: 120 }),
    ]
    const expected = ['Чтение — 2 ч, раньше не было', 'Настолки — 2 ч, раньше не было', 'Сериалы — нет, было 2 ч']
    expect(shiftPhrases(week(blocks))).toEqual(expected)
    expect(shiftPhrases(week([...blocks].reverse()))).toEqual(expected)

    const unknown = [...filled(PREVIOUS, 7), ...filled(OPEN, 7, { y: 120, x: 120, r: 120 })]
    const ids = (report: ShiftReport | null) =>
      report?.status === 'compared' ? report.shifts.map((each) => each.categoryId) : null
    expect(ids(week(unknown))).toEqual(['r', 'x', 'y'])
    expect(ids(week([...unknown].reverse()))).toEqual(['r', 'x', 'y'])
    expect(shiftPhrases(week(unknown))[1]).toBe('Без категории — 2 ч, раньше не было')
  })

  it('фоновое и особые дни не в счёт — с обеих сторон', () => {
    const report = week(
      [
        ...filled(PREVIOUS, 7),
        ...filled(OPEN, 7),
        block(PREVIOUS, 'w', 1, { bgCategoryId: 's' }),
        block(addDays(OPEN, 1), 'w', 0, { bgCategoryId: 'r' }),
        block(addDays(OPEN, 6), 'g', 600),
        block(addDays(PREVIOUS, 6), 's', 600),
      ],
      { specials: [special(addDays(OPEN, 5), addDays(OPEN, 6)), special(addDays(PREVIOUS, 6), addDays(PREVIOUS, 6))] },
    )
    expect(lines(report)).toEqual({
      phrases: [],
      lead: 'Заметных перемен нет',
      basis: [
        'По сравнению с прошлой неделей, 9–15 ноября: учёт в 5 днях из 5 обычных (особых — 2) против 6 из 6 обычных (особых — 1)',
      ],
    })
  })
})

describe('с чем сравнивать', () => {
  it('прошлая пустая — последняя полная перед ней, даты названы; над таблицей — тоже', () => {
    const report = week([...filled(EARLIER, 7, { r: 60 }), ...filled(OPEN, 7, { r: 180 })])
    expect(lines(report)).toEqual({
      phrases: ['Чтение — 3 ч, было 1 ч'],
      lead: null,
      basis: ['Прошлая неделя без учёта — сравнение с 2–8 ноября: учёт в 7 днях из 7 против 7 из 7'],
    })
    expect(shiftTableNote(report)).toBe('«Что изменилось» — против 2–8 ноября, в таблице — прошлая неделя')
    expect(shiftTableNote(week([...filled(PREVIOUS, 7), ...filled(OPEN, 7)]))).toBeNull()
    expect(shiftTableNote(null)).toBeNull()
  })

  it('прошлая неполная — тоже дальше; пять дней — уже полная', () => {
    const report = (days: number) =>
      lines(week([...filled(EARLIER, 7), ...filled(PREVIOUS, days), ...filled(OPEN, FULL_WEEK_DAYS)])).basis[0]
    expect(report(4)).toBe('Прошлая неделя неполная — сравнение с 2–8 ноября: учёт в 5 днях из 7 против 7 из 7')
    expect(report(5)).toBe('По сравнению с прошлой неделей, 9–15 ноября: учёт в 5 днях из 7 против 5 из 7')
  })

  it('прошлая целиком особая — мимо, хотя блоки в ней есть; наполовину особая без учёта — названа', () => {
    const blocks = [...filled(EARLIER, 7), ...filled(PREVIOUS, 7), ...filled(OPEN, 7)]
    expect(lines(week(blocks, { specials: [special(PREVIOUS, addDays(PREVIOUS, 6))] })).basis[0]).toBe(
      'Прошлая неделя особая — сравнение с 2–8 ноября: учёт в 7 днях из 7 против 7 из 7',
    )
    const half = [...filled(EARLIER, 7), ...filled(PREVIOUS, 3), ...filled(OPEN, 7)]
    expect(lines(week(half, { specials: [special(PREVIOUS, addDays(PREVIOUS, 3))] })).basis[0]).toMatch(
      /^Прошлая неделя без учёта в обычные дни — сравнение с 2–8 ноября/,
    )
  })

  it('перерыв в месяцы не мешает; у другого года год назван', () => {
    const report = week([...filled('2025-12-08', 7), ...filled(OPEN, 7)])
    expect(lines(report).basis[0]).toMatch(/^Прошлая неделя без учёта — сравнение с 8–14 декабря 2025: /)
  })

  it('полных раньше не было — сравнить не с чем', () => {
    const report = week([...filled(PREVIOUS, 4), ...filled(OPEN, 6)])
    expect(lines(report)).toEqual({
      phrases: [],
      lead: 'Сравнить пока не с чем: полных недель учёта — одна',
      basis: ['Эта — первая: учёт в 6 днях из 7'],
    })
  })

  it('неполна сама открытая — для вывода мало; пустая — тоже', () => {
    expect(lines(week([...filled(PREVIOUS, 7), ...filled(OPEN, 3)]))).toEqual({
      phrases: [],
      lead: 'Для вывода мало: учёт в 3 днях из 7',
      basis: ['Нужен учёт не меньше чем в 5 днях недели'],
    })
    expect(lines(week(filled(PREVIOUS, 7))).lead).toBe('Для вывода мало: учёт в 0 днях из 7')
  })

  it('неделя идёт — вывода нет; в воскресенье — уже есть', () => {
    const blocks = [...filled(PREVIOUS, 7), ...filled(OPEN, 6, { r: 120 })]
    expect(lines(week(blocks, { today: addDays(OPEN, 5) }))).toEqual({
      phrases: [],
      lead: 'Будет видно, когда неделя закончится',
      basis: [],
    })
    expect(shiftPhrases(week(blocks, { today: addDays(OPEN, 6) }))).toEqual(['Чтение — 2 ч, раньше не было'])
  })

  it('учёта нет вообще — отчёта нет; удалённые блоки и кривые даты — не учёт', () => {
    expect(week([])).toBeNull()
    expect(shiftPhrases(null)).toEqual([])
    expect(week([block(OPEN, 'r', 60, { deleted: true }), block('2026-13-40', 'r', 60)])).toBeNull()
    expect(shiftPhrases(week([block('', 'r', 60), ...filled(PREVIOUS, 7), ...filled(OPEN, 7, { r: 60 })]))).toEqual([
      'Чтение — 1 ч, раньше не было',
    ])
  })
})

describe('последняя полная неделя до дня', () => {
  const blocks = [...filled(EARLIER, 5), ...filled(PREVIOUS, 4), ...filled(OPEN, 7)]

  it('раньше недели этого дня, какой бы день ни был; своя неделя — не в счёт', () => {
    const earlier = { from: '2026-11-02', to: '2026-11-08' }
    expect(lastFullWeek(blocks, OPEN)).toEqual(earlier)
    expect(lastFullWeek(blocks, addDays(OPEN, 6))).toEqual(earlier)
    expect(lastFullWeek(blocks, addDays(OPEN, 7))).toEqual({ from: OPEN, to: '2026-11-22' })
  })

  it('нет такой — null; особые дни полноту снимают', () => {
    expect(lastFullWeek(blocks, EARLIER)).toBeNull()
    expect(lastFullWeek([], OPEN)).toBeNull()
    expect(lastFullWeek(blocks, OPEN, [special(EARLIER, EARLIER)])).toBeNull()
  })
})

describe('месяц', () => {
  const month = (blocks: readonly TimeBlock[], day: DateStr, today: DateStr, specials: SpecialDays[] = []) =>
    shiftReport('month', blocks, CATEGORIES, day, today, specials)

  it('февраль в 28 дней против января в 31: половина обычных дней — уже полный', () => {
    const report = (january: number, february: number) =>
      lines(month([...filled('2026-01-01', january), ...filled('2026-02-01', february, { r: 90 })], '2026-02-01', TODAY))
    expect(report(16, 14)).toEqual({
      phrases: ['Чтение — 1 ч 30 мин, раньше не было'],
      lead: null,
      basis: ['По сравнению с прошлым месяцем, 1–31 января: учёт в 14 днях из 28 против 16 из 31'],
    })
    expect(report(16, 13).lead).toBe('Для вывода мало: учёт в 13 днях из 28')
    expect(report(16, 13).basis).toEqual(['Нужен учёт не меньше чем в половине обычных дней месяца'])
    expect(report(15, 14)).toMatchObject({
      lead: 'Сравнить пока не с чем: полных месяцев учёта — один',
      basis: ['Этот — первый: учёт в 14 днях из 28'],
    })
  })

  it('прошлый без учёта — последний полный перед ним; половина — от обычных дней', () => {
    const blocks = [...filled('2026-08-01', 31), ...filled('2026-10-01', 5)]
    const october = [special('2026-10-06', '2026-10-31')]
    expect(lines(month(blocks, '2026-10-01', TODAY, october)).basis[0]).toBe(
      'Прошлый месяц без учёта — сравнение с 1–31 августа: учёт в 5 днях из 5 обычных (особых — 26) против 31 из 31',
    )
    expect(shiftTableNote(month(blocks, '2026-10-01', TODAY, october))).toBe(
      '«Что изменилось» — против 1–31 августа, в таблице — прошлый месяц',
    )
    // Целиком особый — не полный, хотя блоки есть.
    expect(month(blocks, '2026-10-01', TODAY, [special('2026-10-01', '2026-10-31')])?.status).toBe('few')
  })

  it('идёт — вывода нет; в последний день — есть', () => {
    const blocks = periodDays(monthPeriod('2026-10')).map((day) => block(day, 'w', 60))
    expect(lines(month(blocks, '2026-10-01', '2026-10-30')).lead).toBe('Будет видно, когда месяц закончится')
    expect(month(blocks, '2026-10-01', '2026-10-31')?.status).toBe('alone')
  })
})

describe('категория менялась', () => {
  const blocks = [...filled(PREVIOUS, 7, { r: 120 }), ...filled(OPEN, 7, { r: 240 })]
  const report = (categories: Category[], list: TimeBlock[] = blocks) =>
    shiftPhrases(shiftReport('week', list, categories, OPEN, TODAY, []))

  it('переименована — под нынешним именем', () => {
    expect(report([cat('r', 'Книги', 0), cat('w', 'Работа', 3)])).toEqual(['Книги — 4 ч, было 2 ч'])
  })

  it('удалена с переносом — её прежние блоки под той, куда перенесена: ни «пропало», ни «появилось»', () => {
    const moved = [cat('r', 'Чтение', 0, { deleted: true, movedTo: 'k' }), cat('k', 'Книги', 1), cat('w', 'Работа', 3)]
    expect(report(moved, [...filled(PREVIOUS, 7, { r: 120 }), ...filled(OPEN, 7, { k: 120 })])).toEqual([])
    expect(report(moved)).toEqual(['Книги — 4 ч, было 2 ч'])
  })

  it('удалена совсем — своим последним именем', () => {
    expect(report([cat('r', 'Чтение', 0, { deleted: true }), cat('w', 'Работа', 3)])).toEqual(['Чтение — 4 ч, было 2 ч'])
  })
})

describe('перенос времени в узкой колонке', () => {
  it('число — вместе со своим словом, название — по словам', () => {
    expect(amountParts('2 из 4 дней · 1 ч 15 мин из 3 ч ✓')).toEqual(['2 из', '4 дней ·', '1 ч', '15 мин', 'из', '3 ч ✓'])
    expect(amountParts('Чтение — 4 ч, было 2 ч')).toEqual(['Чтение', '—', '4 ч,', 'было', '2 ч'])
    expect(amountParts('—')).toEqual(['—'])
    // Длинное слово после числа — не единица: ему переноситься можно.
    expect(amountParts('2 Профессиональная')).toEqual(['2', 'Профессиональная'])
  })

  it('ячейка названия: длинное слово и место под группой — классом', () => {
    expect(nameCellClass('Чтение перед сном')).toBeUndefined()
    expect(nameCellClass('Чтение', true)).toBe('stats__sub')
    expect(nameCellClass('Профессиональная переподготовка', true)).toBe('stats__sub stats__long')
  })
})
