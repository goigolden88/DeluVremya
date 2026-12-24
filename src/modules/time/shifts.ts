/**
 * «Что изменилось» в обзоре недели и итогах месяца (Р-122): самые большие
 * сдвиги времени по категориям — словами, с основанием.
 *
 * Сравнивается с прошлым промежутком, а если учёт в нём неполон — с последним
 * полным перед ним: две неполные недели рядом дают перемены, которых не было.
 * Счёт тот же, что у таблицы под фразами: по основной категории, фоновое
 * не входит (Р-43), особые дни — мимо с обеих сторон (Р-91); блок на
 * надгробии — под живой категорией (Р-29). Оценок нет: «было» и «стало» (Р-05).
 *
 * Чистые функции, без React и без базы (02-Архитектура, «Структура кода»).
 */

import {
  addDays,
  addMonths,
  formatPeriod,
  isDateStr,
  monthOf,
  monthPeriod,
  periodDays,
  plural,
  weekPeriod,
  type DateStr,
  type Period,
} from '../../shared/core/dates.ts'
import type { Category, SpecialDays, TimeBlock } from '../../app/model.ts'
import { formatMinutes, UNKNOWN_CATEGORY } from './labels.ts'
import { compareRows, liveBlocks, periodSummary, specialDaysIn, type PeriodSummary } from './period.ts'

/** Часть целого — целыми, чтобы порог сравнивался без деления. */
type Part = Readonly<{ part: number; of: number }>

/** Сколько фраз, не больше. */
export const SHIFTS_SHOWN = 3
/** Сдвиг заметный: не меньше стольких минут… */
export const SHIFT_MIN_MINUTES = 60
/** …и не меньше такой части большего из двух чисел. */
export const SHIFT_SHARE: Part = { part: 1, of: 4 }
/** Неделя полная: учёт не меньше чем в стольких обычных днях. */
export const FULL_WEEK_DAYS = 5
/** Месяц полный: учёт не меньше чем в такой части его обычных дней. */
export const FULL_MONTH_SHARE: Part = { part: 1, of: 2 }

export type SpanKind = 'week' | 'month'

// ─── Полный промежуток ─────────────────────────────────────────────────────

/** Хватает ли учёта, чтобы сравнивать: `days` дней с учётом из `ordinary` обычных. */
function full(kind: SpanKind, days: number, ordinary: number): boolean {
  if (kind === 'week') return days >= FULL_WEEK_DAYS
  return days > 0 && days * FULL_MONTH_SHARE.of >= ordinary * FULL_MONTH_SHARE.part
}

/** Неделя или месяц, в который входит день. */
function spanOf(kind: SpanKind, day: DateStr): Period {
  return kind === 'week' ? weekPeriod(day) : monthPeriod(monthOf(day))
}

/** Промежуток перед этим. */
function previousOf(kind: SpanKind, period: Period): Period {
  return kind === 'week' ? weekPeriod(addDays(period.from, -1)) : monthPeriod(addMonths(monthOf(period.from), -1))
}

/** Дни, в которых есть живой блок. Кривая дата — не день. */
function accountDays(blocks: readonly TimeBlock[]): Set<DateStr> {
  const days = new Set<DateStr>()
  for (const block of blocks) if (!block.deleted) days.add(block.date)
  // Проверка даты — по разным дням, а не по блокам: блоков десятки тысяч.
  for (const day of days) if (!isDateStr(day)) days.delete(day)
  return days
}

/** Последний полный промежуток перед `period`: назад до первого дня учёта, не дальше. */
function lastFullBefore(
  kind: SpanKind,
  days: ReadonlySet<DateStr>,
  period: Period,
  specials: readonly SpecialDays[],
): Period | null {
  let first: DateStr | null = null
  for (const day of days) if (first === null || day < first) first = day
  if (first === null) return null
  for (let each = previousOf(kind, period); each.to >= first; each = previousOf(kind, each)) {
    const special = specialDaysIn(specials, each)
    const ordinary = periodDays(each).filter((day) => !special.has(day))
    if (full(kind, ordinary.filter((day) => days.has(day)).length, ordinary.length)) return each
  }
  return null
}

/**
 * Последняя полная неделя до дня: раньше недели, в которую он входит, с учётом
 * не меньше чем в `FULL_WEEK_DAYS` обычных днях. Нет такой — null.
 */
export function lastFullWeek(
  blocks: readonly TimeBlock[],
  day: DateStr,
  specials: readonly SpecialDays[] = [],
): Period | null {
  return lastFullBefore('week', accountDays(blocks), weekPeriod(day), specials)
}

// ─── Сдвиги ────────────────────────────────────────────────────────────────

/** Сдвиг категории: было `before`, стало `minutes`. Ноль — не было вовсе. */
export type Shift = {
  categoryId: string
  /** Удалённая — своим последним именем; неизвестная — null. */
  name: string | null
  minutes: number
  before: number
}

function noticeable(minutes: number, before: number): boolean {
  const shift = Math.abs(minutes - before)
  return shift >= SHIFT_MIN_MINUTES && shift * SHIFT_SHARE.of >= Math.max(minutes, before) * SHIFT_SHARE.part
}

/**
 * Заметные сдвиги, самые большие первыми. Равные — в порядке категорий, дальше
 * по имени и id: порядок не зависит от того, как легли блоки.
 */
export function shiftsOf(
  current: PeriodSummary,
  before: PeriodSummary,
  categories: readonly Category[],
): Shift[] {
  const orders = new Map(categories.map((category) => [category.id, category.order]))
  const order = (id: string) => orders.get(id) ?? Number.MAX_SAFE_INTEGER
  return compareRows(current, before, categories)
    .filter((row) => noticeable(row.minutes, row.before))
    .map(({ categoryId, name, minutes, before: was }) => ({ categoryId, name, minutes, before: was }))
    .sort(
      (a, b) =>
        Math.abs(b.minutes - b.before) - Math.abs(a.minutes - a.before) ||
        order(a.categoryId) - order(b.categoryId) ||
        (a.name ?? '').localeCompare(b.name ?? '', 'ru') ||
        (a.categoryId < b.categoryId ? -1 : 1),
    )
}

export type ShiftReport = { kind: SpanKind } & (
  | { status: 'running' }
  /** Неполон сам открытый промежуток. */
  | { status: 'few'; current: PeriodSummary }
  /** Полных раньше не было. */
  | { status: 'alone'; current: PeriodSummary }
  | {
      status: 'compared'
      current: PeriodSummary
      period: Period
      /** С чем сравнили. */
      base: Period
      before: PeriodSummary
      /** Соседний промежуток, если сравнили не с ним. */
      skipped: PeriodSummary | null
      /** Все заметные, самые большие первыми; фразами — не больше `SHIFTS_SHOWN`. */
      shifts: Shift[]
    }
)

/**
 * Что изменилось за неделю или месяц дня `day`. Последний день промежутка уже
 * годится: обзор проводят в воскресенье. Учёта нет вообще — null.
 */
export function shiftReport(
  kind: SpanKind,
  blocks: readonly TimeBlock[],
  categories: readonly Category[],
  day: DateStr,
  today: DateStr,
  specials: readonly SpecialDays[],
): ShiftReport | null {
  const days = accountDays(blocks)
  if (days.size === 0) return null
  const period = spanOf(kind, day)
  if (period.to > today) return { kind, status: 'running' }

  const summary = (span: Period) =>
    periodSummary(liveBlocks(blocks, categories, span), categories, span, today, specials)
  const current = summary(period)
  if (!full(kind, current.days, current.elapsedDays)) return { kind, status: 'few', current }

  const base = lastFullBefore(kind, days, period, specials)
  if (base === null) return { kind, status: 'alone', current }
  const previous = previousOf(kind, period)
  const before = summary(base)
  return {
    kind,
    status: 'compared',
    current,
    period,
    base,
    before,
    skipped: base.from === previous.from ? null : summary(previous),
    shifts: shiftsOf(current, before, categories),
  }
}

// ─── Тексты ────────────────────────────────────────────────────────────────

const WORDS: Record<
  SpanKind,
  {
    running: string
    alone: string
    first: string
    withPrevious: string
    previous: string
    special: string
    partial: string
  }
> = {
  week: {
    running: 'Будет видно, когда неделя закончится',
    alone: 'Сравнить пока не с чем: полных недель учёта — одна',
    first: 'Эта — первая',
    withPrevious: 'По сравнению с прошлой неделей',
    previous: 'Прошлая неделя',
    special: 'особая',
    partial: 'неполная',
  },
  month: {
    running: 'Будет видно, когда месяц закончится',
    alone: 'Сравнить пока не с чем: полных месяцев учёта — один',
    first: 'Этот — первый',
    withPrevious: 'По сравнению с прошлым месяцем',
    previous: 'Прошлый месяц',
    special: 'особый',
    partial: 'неполный',
  },
}

/** Сдвиг фразой: «Чтение — 4 ч, было 2 ч», «Настолки — 3 ч, раньше не было», «Сериалы — нет, было 5 ч». */
export function shiftText(shift: Shift): string {
  const name = shift.name ?? UNKNOWN_CATEGORY.charAt(0).toUpperCase() + UNKNOWN_CATEGORY.slice(1)
  const now = shift.minutes > 0 ? formatMinutes(shift.minutes) : 'нет'
  return `${name} — ${now}, ${shift.before > 0 ? `было ${formatMinutes(shift.before)}` : 'раньше не было'}`
}

/** Фразы отчёта — не больше `SHIFTS_SHOWN`; нет заметных — пусто. */
export function shiftPhrases(report: ShiftReport | null): string[] {
  return report?.status === 'compared' ? report.shifts.slice(0, SHIFTS_SHOWN).map(shiftText) : []
}

/** «7 из 7»; с особыми — «5 из 5 обычных (особых — 2)». */
function outOf(summary: PeriodSummary, word = ''): string {
  const text = `${summary.days}${word} из ${summary.elapsedDays}`
  if (summary.specialDays === 0) return text
  return `${text} ${plural(summary.elapsedDays, ['обычного', 'обычных', 'обычных'])} (особых — ${summary.specialDays})`
}

/** «учёт в 6 днях из 7». */
function accounted(summary: PeriodSummary): string {
  return `учёт в ${outOf(summary, plural(summary.days, [' дне', ' днях', ' днях']))}`
}

/** «2–8 ноября»; год — только если он не тот, что у открытого промежутка. */
function baseDates(base: Period, period: Period): string {
  const text = formatPeriod(base)
  const year = period.to.slice(0, 4)
  const same = base.from.slice(0, 4) === year && base.to.slice(0, 4) === year
  return same ? text.slice(0, -` ${year}`.length) : text
}

/** «2–8 ноября», «28 декабря»; год — только если он не нынешний. */
export function shortDates(period: Period, today: DateStr): string {
  return baseDates(period, { from: today, to: today })
}

/** Почему сравнили не с соседним:«без учёта», «неполная», «особая». */
function skippedText(kind: SpanKind, skipped: PeriodSummary): string {
  if (skipped.elapsedDays === 0) return WORDS[kind].special
  if (skipped.days > 0) return WORDS[kind].partial
  return skipped.specialDays > 0 ? 'без учёта в обычные дни' : 'без учёта'
}

/** Строки блока: `lead` — вместо фраз, когда их нет; `basis` — серым под ними. */
export function shiftLines(report: ShiftReport): { phrases: string[]; lead: string | null; basis: string[] } {
  const { kind } = report
  const words = WORDS[kind]
  switch (report.status) {
    case 'running':
      return { phrases: [], lead: words.running, basis: [] }
    case 'few':
      return {
        phrases: [],
        lead: `Для вывода мало: ${accounted(report.current)}`,
        basis: [`Нужен учёт не меньше чем ${fullText(kind)}`],
      }
    case 'alone':
      return { phrases: [], lead: words.alone, basis: [`${words.first}: ${accounted(report.current)}`] }
    case 'compared': {
      const dates = baseDates(report.base, report.period)
      const against =
        report.skipped === null
          ? `${words.withPrevious}, ${dates}`
          : `${words.previous} ${skippedText(kind, report.skipped)} — сравнение с ${dates}`
      const basis = [`${against}: ${accounted(report.current)} против ${outOf(report.before)}`]
      const count = report.shifts.length
      if (count > SHIFTS_SHOWN) basis.push(`Заметных перемен — ${count}, названы самые большие`)
      return { phrases: shiftPhrases(report), lead: count === 0 ? 'Заметных перемен нет' : null, basis }
    }
  }
}

/** Строка над таблицей: фразы сравнивают не с тем, что в её столбце. С тем же — null. */
export function shiftTableNote(report: ShiftReport | null): string | null {
  if (report?.status !== 'compared' || report.skipped === null) return null
  const previous = WORDS[report.kind].previous.toLowerCase()
  return `«Что изменилось» — против ${baseDates(report.base, report.period)}, в таблице — ${previous}`
}

/** «в 5 днях недели», «в половине обычных дней месяца» — после «не меньше чем». */
export function fullText(kind: SpanKind): string {
  if (kind === 'week') return `в ${FULL_WEEK_DAYS} ${plural(FULL_WEEK_DAYS, ['дне', 'днях', 'днях'])} недели`
  const { part, of } = FULL_MONTH_SHARE
  return `в ${part === 1 && of === 2 ? 'половине' : `${part}/${of}`} обычных дней месяца`
}

/** «четверти» — после «не меньше». */
export function shiftShareText(): string {
  const { part, of } = SHIFT_SHARE
  return part === 1 && of === 4 ? 'четверти' : `${part}/${of}`
}
