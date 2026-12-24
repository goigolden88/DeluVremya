/**
 * Неделя-замер (Р-123) — запасной режим учёта: объявил календарную неделю,
 * честно записал семь дней, посмотрел обзор — и до следующего раза свободен.
 * Основной режим по-прежнему ежедневный: замер ничего не включает сам и не
 * прячет.
 *
 * Здесь — в каком состоянии замер в этот день, что вышло и какими словами это
 * сказать. Какая неделя полная, решает `shifts.ts`: тот же счёт, что у «Что
 * изменилось» (Р-122). Оценок и укоров нет (Р-05).
 *
 * Чистые функции, без React и без базы.
 */

import {
  addDays,
  days,
  daysBetween,
  isDateStr,
  plural,
  weekPeriod,
  weekStart,
  type DateStr,
  type Period,
} from '../../shared/core/dates.ts'
import type { SpecialDays, TimeBlock } from '../../app/model.ts'
import { periodSummary } from './period.ts'
import { lastFullWeek, shortDates } from './shifts.ts'

/** Замер — календарная неделя: столько в ней дней. */
export const MEASURE_DAYS = 7
/** Через столько недель после последней полной блок говорит, что замер можно повторить. */
export const MEASURE_AGAIN_WEEKS = 13
/** Сколько прошлых полных недель показывать. */
export const FULL_WEEKS_SHOWN = 5

// ─── Настройка устройства ──────────────────────────────────────────────────

/** Ключи в `settings` устройства: замер помнит то, на котором его начали. */
export const MEASURE_KEY = 'measureWeek'
export const MEASURE_REMIND_KEY = 'measureRemindOnly'

export type MeasureSettings = {
  /** Понедельник объявленного замера. Null — не объявлен. */
  from: DateStr | null
  /** Понедельник замера, чей итог уже видели: к обзору той же недели второй раз не зовут. */
  last: DateStr | null
  /** «Сегодня ничего не учтено» — только в дни замера. */
  remindOnly: boolean
}

export const NO_MEASURE: MeasureSettings = { from: null, last: null, remindOnly: false }

function monday(value: unknown): DateStr | null {
  return typeof value === 'string' && isDateStr(value) && weekStart(value) === value ? value : null
}

/** Замер из настроек. Кривое или пустое — замера нет, а не падение. */
export function parseMeasure(week: unknown, remindOnly: unknown): MeasureSettings {
  const { from, last } = (typeof week === 'object' && week !== null ? week : {}) as { from?: unknown; last?: unknown }
  return { from: monday(from), last: monday(last), remindOnly: remindOnly === true }
}

// ─── Состояние ─────────────────────────────────────────────────────────────

/** С какого дня начнётся замер, объявленный сегодня: в понедельник — сегодня, иначе — со следующего. */
export function measureStart(today: DateStr): DateStr {
  return weekStart(today) === today ? today : nextWeek(today)
}

/** Понедельник следующей недели — для «Повторить со следующей недели». */
export function nextWeek(today: DateStr): DateStr {
  return addDays(weekStart(today), MEASURE_DAYS)
}

export type MeasurePhase =
  | { status: 'none' }
  /** Объявлен, ждёт своего понедельника. */
  | { status: 'waiting'; from: DateStr }
  /** Идёт: `day` — который день, с единицы. */
  | { status: 'running'; from: DateStr; day: number }
  /** Неделя кончилась, итог ещё не видели. */
  | { status: 'over'; from: DateStr }

export function measurePhase({ from }: Pick<MeasureSettings, 'from'>, today: DateStr): MeasurePhase {
  if (from === null) return { status: 'none' }
  const passed = daysBetween(from, today)
  if (passed < 0) return { status: 'waiting', from }
  return passed < MEASURE_DAYS ? { status: 'running', from, day: passed + 1 } : { status: 'over', from }
}

/** Итог просмотрен: замера больше нет, его неделя запомнена. */
export function acknowledged(settings: MeasureSettings): MeasureSettings {
  return { ...settings, from: null, last: settings.from ?? settings.last }
}

/**
 * Зовёт ли к обзору этой недели уже замер — своей карточкой или звал, и её
 * закрыли. Пока замер идёт — нет: в воскресенье зов обычный (Р-41).
 */
export function calledByMeasure(settings: MeasureSettings, week: DateStr, today: DateStr): boolean {
  return settings.last === week || (settings.from === week && measurePhase(settings, today).status === 'over')
}

// ─── Что записано ──────────────────────────────────────────────────────────

export type MeasureResult = {
  /** В скольких обычных днях есть учёт. */
  days: number
  /** Сколько обычных дней прошло. */
  ordinary: number
  /** Сколько прошло особых (Р-91): в полноту они не входят. */
  special: number
  /** Полная ли неделя — правилом `shifts.ts`. Идущая — ещё нет. */
  full: boolean
}

/** Что записано за неделю замера по сегодня. Блок, поставленный вперёд, не в счёт. */
export function measureResult(
  blocks: readonly TimeBlock[],
  specials: readonly SpecialDays[],
  from: DateStr,
  today: DateStr,
): MeasureResult {
  const until = blocks.filter((block) => block.date <= today)
  const summary = periodSummary(until, [], weekPeriod(from), today, specials)
  const after = addDays(from, MEASURE_DAYS)
  return {
    days: summary.days,
    ordinary: summary.elapsedDays,
    special: summary.specialDays,
    full: today >= after && lastFullWeek(blocks, after, specials)?.from === from,
  }
}

/** Полная неделя и во скольких её обычных днях есть учёт. */
export type FullWeek = { period: Period; days: number }

/** Последние полные недели учёта раньше идущей, свежие первыми: любые, не только замеры. */
export function fullWeeks(
  blocks: readonly TimeBlock[],
  specials: readonly SpecialDays[],
  today: DateStr,
): FullWeek[] {
  const weeks: FullWeek[] = []
  let period = lastFullWeek(blocks, today, specials)
  while (period !== null && weeks.length < FULL_WEEKS_SHOWN) {
    weeks.push({ period, days: periodSummary(blocks, [], period, today, specials).days })
    period = lastFullWeek(blocks, period.from, specials)
  }
  return weeks
}

/** Пора ли сказать, что замер можно повторить: последняя полная неделя давно кончилась. */
export function measureAgain(last: Period | null, today: DateStr): boolean {
  return last !== null && daysBetween(last.to, today) >= MEASURE_AGAIN_WEEKS * MEASURE_DAYS
}

// ─── Тексты ────────────────────────────────────────────────────────────────

/** «28 декабря»; год — только если он не нынешний. */
function shortDay(day: DateStr, today: DateStr): string {
  return shortDates({ from: day, to: day }, today)
}

/** Что это — в две строки на телефоне. */
export function measureAbout(): string {
  return `${days(MEASURE_DAYS)} честного учёта — и видно, куда уходит время. Потом можно не вести до следующего замера.`
}

/** Когда начнётся, если начать сейчас. */
export function startText(today: DateStr): string {
  const from = measureStart(today)
  return `Начнётся ${from === today ? 'сегодня, ' : 'в понедельник, '}${shortDay(from, today)}`
}

export function waitingText(from: DateStr, today: DateStr): string {
  return `Замер начнётся в понедельник, ${shortDay(from, today)}`
}

/** « · особых дней — 2»; нет особых — пусто. */
function specialText(special: number, before: string): string {
  return special > 0 ? `${before}особых дней — ${special}` : ''
}

/** «день 3 из 7». */
export function dayText(day: number): string {
  return `день ${day} из ${MEASURE_DAYS}`
}

/** «Неделя-замер: день 3 из 7 · записано дней — 2». */
export function runningText(day: number, result: MeasureResult): string {
  return `Неделя-замер: ${dayText(day)} · записано дней — ${result.days}${specialText(result.special, ' · ')}`
}

/** «из 7»; с особыми — «из 5 обычных, особых дней — 2». */
function outOf({ ordinary, special }: MeasureResult): string {
  if (special === 0) return `из ${ordinary}`
  return `из ${ordinary} ${plural(ordinary, ['обычного', 'обычных', 'обычных'])}${specialText(special, ', ')}`
}

/** «6 днях», «1 дне» — после «в». */
function inDays(count: number): string {
  return `${count} ${plural(count, ['дне', 'днях', 'днях'])}`
}

/** «Замер готов: учёт в 6 днях из 7» или «Записано 3 дня из 7: для вывода мало». */
export function resultText(result: MeasureResult): string {
  return result.full
    ? `Замер готов: учёт в ${inDays(result.days)} ${outOf(result)}`
    : `${plural(result.days, ['Записан', 'Записано', 'Записано'])} ${days(result.days)} ${outOf(result)}: для вывода мало`
}

/** «учёт в 6 днях» — у строки прошлой недели. */
export function fullWeekText({ days: count }: FullWeek): string {
  return `учёт в ${inDays(count)}`
}

/** «Последняя полная неделя — 2–8 ноября. Можно повторить замер». */
export function againText(last: Period, today: DateStr): string {
  return `Последняя полная неделя — ${shortDates(last, today)}. Можно повторить замер`
}
