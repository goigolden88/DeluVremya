/**
 * Таймер — второй режим записи, для длинных осознанных блоков.
 *
 * Идущий таймер — настройка устройства, а не запись (Р-18): блок без минут
 * сломал бы суммы, импорт и слияние. Остановка превращает его в обычный
 * блок; день блока — день начала (Р-19).
 *
 * Запущен у дела — помнит и его (Р-149): ссылки будущего блока и название.
 * Откуда дело, модуль не знает.
 *
 * Чистые функции, без React и без базы.
 */

import { nowIso, toDateStr, type DateStr } from '../../shared/core/dates.ts'
import { isUlid, ulid } from '../../shared/core/id.ts'
import type { Category, TimeBlock } from '../../app/model.ts'
import { activeCategories, MINUTES_PER_DAY } from './categories.ts'
import { ownRefs, usualCategory, type DoneThing } from './fromPlan.ts'

/** Ключ в `settings` (Р-18). Лежит в базе на устройствах — не переименовывать. */
export const TIMER_KEY = 'timer'

/** Идёт дольше стольких минут — перед записью спросить, сколько: похоже, забыли выключить (Р-149). */
export const ASK_AFTER_MINUTES = 4 * 60

/** Дело, у которого идёт таймер (Р-149). */
export type TimerThing = {
  /** Ссылки будущего блока; первая — на само дело. */
  refs: [string, ...string[]]
  text: string
}

export type RunningTimer = {
  categoryId: string
  bgCategoryId?: string
  /** ISO 8601 — момент запуска. */
  startedAt: string
  /**
   * Id блока этой остановки (Р-114): появляется при первой записи. Блок
   * записан, а таймер не сброшен — повторная запись заменит тот же блок.
   */
  blockId?: string
  /** Нет — таймер запущен на «Учёте», без дела. */
  thing?: TimerThing
}

const MS_PER_MINUTE = 60_000

/**
 * Таймер из настроек. Кривое значение — «не идёт», а не падение экрана.
 * Кривые `blockId` и `thing` только отбрасываются: идущее время дороже них.
 */
export function parseTimer(value: unknown): RunningTimer | null {
  if (typeof value !== 'object' || value === null) return null
  const { categoryId, bgCategoryId, startedAt, blockId, thing } = value as Record<string, unknown>
  if (typeof categoryId !== 'string' || !categoryId) return null
  if (typeof startedAt !== 'string' || Number.isNaN(Date.parse(startedAt))) return null
  if (bgCategoryId !== undefined && typeof bgCategoryId !== 'string') return null
  const known = parseThing(thing)
  return {
    categoryId,
    ...(bgCategoryId ? { bgCategoryId } : {}),
    startedAt,
    ...(typeof blockId === 'string' && isUlid(blockId) ? { blockId } : {}),
    ...(known ? { thing: known } : {}),
  }
}

function parseThing(value: unknown): TimerThing | null {
  if (typeof value !== 'object' || value === null) return null
  const { refs, text } = value as Record<string, unknown>
  if (typeof text !== 'string' || !text.trim() || !Array.isArray(refs)) return null
  if (!refs.every((ref): ref is string => typeof ref === 'string' && ref !== '')) return null
  const [own, ...others] = refs
  return own === undefined ? null : { refs: [own, ...others], text }
}

export function startTimer(categoryId: string, now: Date, bgCategoryId?: string): RunningTimer {
  const startedAt = now.toISOString()
  return bgCategoryId ? { categoryId, bgCategoryId, startedAt } : { categoryId, startedAt }
}

/** Таймер у дела (Р-149). */
export function startThingTimer(thing: DoneThing, categoryId: string, now: Date): RunningTimer {
  return withThing(startTimer(categoryId, now), thing)
}

/** Дело — каким оно стало: его могли переименовать, пока таймер шёл. */
export function withThing(timer: RunningTimer, thing: DoneThing): RunningTimer {
  return { ...timer, thing: { refs: ownRefs(thing), text: thing.text.trim() || (timer.thing?.text ?? '') } }
}

/** Ссылка на дело таймера. Null — таймер без дела. */
export function timerRef(timer: RunningTimer | null): string | null {
  return timer?.thing?.refs[0] ?? null
}

/** Тот же запуск. Id блока не в счёт: он появляется по ходу записи. */
export function sameTimer(a: RunningTimer | null, b: RunningTimer | null): boolean {
  if (a === null || b === null) return a === b
  return a.startedAt === b.startedAt && a.categoryId === b.categoryId && timerRef(a) === timerRef(b)
}

/** Чем открывается «Начать» (Р-149): таймер сразу, выбор категории или ссылка завести её. */
export type StartOffer =
  | { kind: 'known'; category: Category }
  | { kind: 'choose'; categories: Category[] }
  | { kind: 'no-categories' }

/** Категория — из прошлого раза того же дела, как в предложении после галочки. `categories` — с надгробиями. */
export function startOffer(
  thing: DoneThing,
  blocks: readonly TimeBlock[],
  categories: readonly Category[],
): StartOffer {
  const category = usualCategory(thing, blocks, categories)
  if (category) return { kind: 'known', category }
  const active = activeCategories(categories)
  return active.length === 0 ? { kind: 'no-categories' } : { kind: 'choose', categories: active }
}

function msRunning(timer: RunningTimer, now: Date): number {
  // Часы устройства перевели назад — ноль, а не минус.
  return Math.max(0, now.getTime() - Date.parse(timer.startedAt))
}

/** Сколько идёт — для экрана: полные минуты, как на часах. */
export function runningMinutes(timer: RunningTimer, now: Date): number {
  return Math.floor(msRunning(timer, now) / MS_PER_MINUTE)
}

/**
 * Сколько записать при остановке — подставляется в поле, человек правит.
 * Округление к ближайшей минуте; больше суток не бывает — таймер,
 * забытый на ночь, даёт сутки, и это видно в поле до записи.
 */
export function stopMinutes(timer: RunningTimer, now: Date): number {
  return Math.min(MINUTES_PER_DAY, Math.round(msRunning(timer, now) / MS_PER_MINUTE))
}

/**
 * Спросить ли минуты до записи (Р-149): начат не сегодня, идёт дольше
 * `ASK_AFTER_MINUTES` или часы перевели назад — тогда сколько прошло, неизвестно.
 */
export function asksMinutes(timer: RunningTimer, now: Date): boolean {
  const passed = now.getTime() - Date.parse(timer.startedAt)
  return timerDate(timer) !== toDateStr(now) || passed > ASK_AFTER_MINUTES * MS_PER_MINUTE || passed <= -MS_PER_MINUTE
}

/** Минуты записи сразу, без поля. Ноль — не прошло и минуты: блока не будет (Р-149). */
export function wholeMinutes(timer: RunningTimer, now: Date): number {
  return msRunning(timer, now) < MS_PER_MINUTE ? 0 : stopMinutes(timer, now)
}

/** День блока — день начала (Р-19): ютуб с 23:30 до 00:30 — вчерашний. */
export function timerDate(timer: RunningTimer): DateStr {
  return toDateStr(new Date(Date.parse(timer.startedAt)))
}

/**
 * Таймер с id будущего блока; уже выбранный не меняется (Р-114). Id — по
 * времени записи, а не старта: по нему блоки дня стоят свежими сверху.
 */
export function withBlockId(timer: RunningTimer): RunningTimer {
  return timer.blockId ? timer : { ...timer, blockId: ulid() }
}

/** Блок из остановленного таймера; у дела — с его названием и ссылками, как после галочки. Минуты проверяются до вызова. */
export function blockFromTimer(timer: RunningTimer, minutes: number): TimeBlock {
  return {
    id: timer.blockId ?? ulid(),
    updatedAt: nowIso(),
    date: timerDate(timer),
    categoryId: timer.categoryId,
    minutes,
    ...(timer.bgCategoryId ? { bgCategoryId: timer.bgCategoryId } : {}),
    ...(timer.thing ? { note: timer.thing.text, refs: timer.thing.refs } : {}),
  }
}
