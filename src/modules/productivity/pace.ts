/**
 * Темп однотипной работы (Р-112): минут на единицу объёма и сравнение
 * последних записей с предыдущими.
 *
 * Окно — `PACE_WINDOW` последних законченных записей против стольких же
 * перед ними. Темп окна — сумма минут на сумму объёма, а не среднее темпов
 * записей: большая работа весит больше маленькой.
 *
 * Чистые функции, без React и без базы. Методики (`methods.ts`) пользуются
 * теми же окнами.
 */

import { plural } from '../../shared/core/dates.ts'
import type { WorkEntry } from '../../app/model.ts'

/** Сколько последних записей сравнивается со столькими же предыдущими. */
export const PACE_WINDOW = 5

/** Законченная запись: есть и объём, и минуты, оба больше нуля. */
export type Finished = WorkEntry & { amount: number; minutes: number }

export function isFinished(entry: WorkEntry): entry is Finished {
  return positive(entry.amount) && positive(entry.minutes)
}

function positive(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

/** По дню работы, в один день — по id: ULID растёт со временем ввода. */
export function byTime(a: WorkEntry, b: WorkEntry): number {
  return a.date.localeCompare(b.date) || a.id.localeCompare(b.id)
}

/** Последние `size` и столько же перед ними; список — от старых к новым. */
export function windows<T>(sorted: readonly T[], size: number = PACE_WINDOW): { recent: T[]; previous: T[] } {
  const cut = Math.max(0, sorted.length - size)
  return { recent: sorted.slice(cut), previous: sorted.slice(Math.max(0, cut - size), cut) }
}

/** Минут на единицу: сумма минут на сумму объёма. Записей нет — null. */
export function tempo(entries: readonly Finished[]): number | null {
  if (entries.length === 0) return null
  const minutes = entries.reduce((sum, entry) => sum + entry.minutes, 0)
  const amount = entries.reduce((sum, entry) => sum + entry.amount, 0)
  return minutes / amount
}

/** Разряды через пробел, в том числе неразрывный: «3 000», «1 500 000,5» — так пишет и само приложение. */
const GROUPED = /^\d{1,3}(\s+\d{3})+([.,]\d+)?$/

/** Число из поля: запятая — как точка, разряды — через пробел. Не число — NaN; пустое проверяет вызывающий. */
export function typedNumber(input: string): number {
  const text = input.trim()
  return Number((GROUPED.test(text) ? text.replace(/\s+/g, '') : text).replace(',', '.'))
}

/** Число по-русски: от десяти — целым, меньше — с одним знаком после запятой. */
export function numberText(value: number): string {
  return new Intl.NumberFormat('ru-RU', { maximumFractionDigits: Math.abs(value) >= 10 ? 0 : 1 }).format(value)
}

/**
 * Темп словами. Минута на единицу и больше — «12 мин / стр.»; меньше —
 * наоборот, единиц в минуту: «40 знаков / мин» читается лучше, чем «0,03 мин».
 */
export function tempoText(value: number, unit: string): string {
  return value >= 1 ? `${numberText(value)} мин / ${unit}` : `${numberText(1 / value)} ${unit} / мин`
}

/** Минуты словами: «45 мин», «1 ч 30 мин», «2 ч». */
export function minutesText(minutes: number): string {
  const whole = Math.round(minutes)
  const hours = Math.floor(whole / 60)
  const rest = whole % 60
  if (hours === 0) return `${rest} мин`
  return rest === 0 ? `${hours} ч` : `${hours} ч ${rest} мин`
}

/** Насколько одно больше другого, в процентах, целым: 1,2 к 1 — 20. */
export function percent(value: number, base: number): number {
  return Math.round((value / base - 1) * 100)
}

/** «по 5 записям», «по 1 записи». */
export function byEntries(count: number): string {
  return `по ${count} ${plural(count, ['записи', 'записям', 'записям'])}`
}

/** «по 5 последним», «по 1 последней» — о записях окна. */
export function byLast(count: number): string {
  return `по ${count} ${plural(count, ['последней', 'последним', 'последним'])}`
}

/** «по 3 предыдущим», «по 1 предыдущей». */
export function byPrevious(count: number): string {
  return `по ${count} ${plural(count, ['предыдущей', 'предыдущим', 'предыдущим'])}`
}

/**
 * Темп группы словами, с основанием: последние против предыдущих и куда
 * сдвинулся. Меньше минут на единицу — быстрее.
 */
export function paceLine(finished: readonly Finished[], unit: string): string {
  const sorted = [...finished].sort(byTime)
  const { recent, previous } = windows(sorted)
  const now = tempo(recent)
  if (now === null) return 'законченных записей нет'
  const before = tempo(previous)
  if (before === null) {
    return `${tempoText(now, unit)} ${byEntries(recent.length)}; сравнение — когда записей станет больше ${PACE_WINDOW}`
  }
  const shift = percent(now, before)
  const verdict = shift === 0 ? 'так же' : shift < 0 ? `быстрее на ${-shift} %` : `медленнее на ${shift} %`
  return `${tempoText(now, unit)} ${byLast(recent.length)} против ${tempoText(before, unit)} ${byPrevious(previous.length)} — ${verdict}`
}
