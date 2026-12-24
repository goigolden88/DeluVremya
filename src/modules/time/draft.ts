/**
 * Черновик дня (Р-120): какие занятия обычны для такого дня и ещё не учтены.
 * Предложение, а не запись — пишет человек касанием.
 *
 * Учится на последних `DRAFT_DAYS` днях с учётом перед показанным, не старше
 * `DRAFT_LOOKBACK` дней. Мимо — особые дни (Р-91), дни до смены распорядка
 * (Р-94) и дни, целиком записанные по черновику: иначе он учился бы на себе.
 * Занятие — основная категория блока; фоновая, архивная и удалённая не
 * предлагаются, блок на надгробии — под живой, куда оно указывает (Р-29).
 *
 * `BlockDraft` в `retro.ts` — другое: поля формы.
 *
 * Чистые функции, без React и без базы (02-Архитектура, «Структура кода»).
 */

import { addDays, nowIso, plural, type DateStr } from '../../shared/core/dates.ts'
import { ulid } from '../../shared/core/id.ts'
import type { Category, Sleep, SpecialDays, TimeBlock } from '../../app/model.ts'
import { activeCategories, isMinutes } from './categories.ts'
import { blocksOn, daySummary, draftRef, isDrafted } from './day.ts'
import { formatMinutes, savedLine } from './labels.ts'
import { liveBlocks, specialDaysIn } from './period.ts'
import { medianOf } from './retro.ts'
import { dayWindow, routineStart } from './sleep.ts'

/** На скольких последних днях с учётом учится черновик. */
export const DRAFT_DAYS = 7
/** Не дальше стольких дней назад от показанного. */
export const DRAFT_LOOKBACK = 14
/** Со скольких дней для учёбы черновик появляется. */
export const DRAFT_MIN_DAYS = 3
/** Часть этих дней, в которых занятие было: не меньше. */
export const DRAFT_SHARE: Readonly<{ part: number; of: number }> = { part: 1, of: 2 }

/** Занятие, которое черновик предлагает записать. */
export type DraftItem = {
  categoryId: string
  name: string
  /** Обычные минуты: медиана дневных сумм за дни, когда занятие было. */
  minutes: number
  /** В скольких днях было — основание «в 5 из 7 дней». */
  days: number
}

export type DayDraft =
  /** Дней для учёбы ещё мало. */
  | { kind: 'wait'; days: number }
  /** Учёт за эти дни есть, но весь — по черновику: учиться не на чем. */
  | { kind: 'drafted' }
  | {
      kind: 'ready'
      /** На скольких днях построен. */
      days: number
      /** Самые частые первыми. */
      items: DraftItem[]
      /** Минуты всех занятий вместе. */
      minutes: number
      /** Влезают ли все вместе в неучтённую прошедшую часть дня. */
      fits: boolean
    }

export type DraftSource = {
  /** Блоки за всё время. */
  blocks: readonly TimeBlock[]
  /** Категории — вместе с надгробиями. */
  categories: readonly Category[]
  sleep: readonly Sleep[]
  specials: readonly SpecialDays[]
}

/** Дни с учётом, которые черновик смотрит, — с их блоками; записанные целиком по нему — тоже здесь. */
function recentDays({ blocks, categories, sleep, specials }: DraftSource, day: DateStr): [DateStr, TimeBlock[]][] {
  const start = addDays(day, -DRAFT_LOOKBACK)
  const routine = routineStart(sleep, day)
  const period = { from: routine !== null && routine > start ? routine : start, to: addDays(day, -1) }
  if (period.from > period.to) return []

  const special = specialDaysIn(specials, period)
  const byDay = new Map<DateStr, TimeBlock[]>()
  for (const block of liveBlocks(blocks, categories, period)) {
    if (special.has(block.date)) continue
    byDay.set(block.date, [...(byDay.get(block.date) ?? []), block])
  }
  return [...byDay]
}

/** Дни, на которых черновик учится, от поздних к ранним, — их блоки. */
function learningDays(recent: readonly [DateStr, TimeBlock[]][]): TimeBlock[][] {
  return recent
    .filter(([, own]) => !own.every(isDrafted))
    .sort(([a], [b]) => b.localeCompare(a))
    .slice(0, DRAFT_DAYS)
    .map(([, own]) => own)
}

/** Минуты каждого занятия по дням, в которые оно было. */
function dailySums(days: readonly TimeBlock[][]): Map<string, number[]> {
  const sums = new Map<string, number[]>()
  for (const own of days) {
    const today = new Map<string, number>()
    for (const block of own) today.set(block.categoryId, (today.get(block.categoryId) ?? 0) + block.minutes)
    for (const [id, minutes] of today) sums.set(id, [...(sums.get(id) ?? []), minutes])
  }
  return sums
}

/**
 * Черновик показанного дня. Null — показывать нечего: учёта не было никогда,
 * сам день особый (обычные занятия — не про него) или предложить нечего.
 */
export function dayDraft(source: DraftSource, day: DateStr, now: Date): DayDraft | null {
  const { blocks, categories, sleep, specials } = source
  if (!blocks.some((block) => !block.deleted)) return null
  const today = { from: day, to: day }
  if (specialDaysIn(specials, today).has(day)) return null

  const recent = recentDays(source, day)
  const learned = learningDays(recent)
  const days = learned.length
  if (days === 0 && recent.length > 0) return { kind: 'drafted' }
  if (days < DRAFT_MIN_DAYS) return { kind: 'wait', days }

  const taken = new Set(liveBlocks(blocks, categories, today).map((block) => block.categoryId))
  const left = daySummary(blocks, categories, day, now, dayWindow(sleep, day)).unaccounted
  const sums = dailySums(learned)

  const items = activeCategories(categories)
    .flatMap((category): DraftItem[] => {
      const own = sums.get(category.id) ?? []
      if (own.length === 0 || taken.has(category.id)) return []
      if (own.length * DRAFT_SHARE.of < days * DRAFT_SHARE.part) return []
      const minutes = medianOf(own) ?? 0
      return isMinutes(minutes) && minutes <= left
        ? [{ categoryId: category.id, name: category.name, minutes, days: own.length }]
        : []
    })
    // Равные остаются в порядке категорий: сортировка устойчивая.
    .sort((a, b) => b.days - a.days || b.minutes - a.minutes)
  if (items.length === 0) return null

  const minutes = totalMinutes(items)
  return { kind: 'ready', days, items, minutes, fits: minutes <= left }
}

function totalMinutes(list: readonly { minutes: number }[]): number {
  return list.reduce((sum, each) => sum + each.minutes, 0)
}

/**
 * Блоки по строкам черновика, с меткой. `stored` — блоки из базы: занятие,
 * которое в этот день уже записано, второго блока не даёт.
 */
export function blocksFromItems(
  items: readonly DraftItem[],
  day: DateStr,
  stored: readonly TimeBlock[],
): TimeBlock[] {
  const taken = new Set(blocksOn(stored, day).map((block) => block.categoryId))
  return items
    .filter((item) => !taken.has(item.categoryId))
    .map((item) => ({
      id: ulid(),
      updatedAt: nowIso(),
      date: day,
      categoryId: item.categoryId,
      minutes: item.minutes,
      refs: [draftRef(day)],
    }))
}

/**
 * Что снимает «Отменить»: надгробия записанного последним касанием. Берутся
 * блоки, какими они лежат сейчас; уже убранные и поправленные рукой не
 * трогаются (Р-125): правка снимает метку черновика, по ней и видно.
 */
export function undoBlocks(written: readonly TimeBlock[], stored: readonly TimeBlock[]): TimeBlock[] {
  const ids = new Set(written.map((block) => block.id))
  return stored
    .filter((block) => !block.deleted && ids.has(block.id) && isDrafted(block))
    .map((block) => ({ ...block, deleted: true }))
}

/** Черновик на «Сегодня» — только числа занятий для ссылок. Ноль — ссылки нет. */
export type DraftCounts = { today: number; yesterday: number }

/** Сколько занятий предложить сегодня и вчера; вчера — только если за него нет ни одного блока. */
export function draftCounts(source: DraftSource, today: DateStr, now: Date): DraftCounts {
  const count = (day: DateStr) => {
    const draft = dayDraft(source, day, now)
    return draft?.kind === 'ready' ? draft.items.length : 0
  }
  const yesterday = addDays(today, -1)
  return { today: count(today), yesterday: blocksOn(source.blocks, yesterday).length === 0 ? count(yesterday) : 0 }
}

// ─── Тексты ────────────────────────────────────────────────────────────────

export const DRAFT_TITLE = 'Черновик дня'

export const DRAFT_LEAD = 'Обычные занятия последних дней. Верно — коснитесь строки, нет — просто мимо.'

/** «4 занятия». Для «на 5 занятий» формы те же. */
export function itemsText(count: number): string {
  return `${count} ${plural(count, ['занятие', 'занятия', 'занятий'])}`
}

/** После «из», «после», «не старше»: «из 21 дня», «после 3 дней». */
export function daysAfter(count: number): string {
  return `${count} ${plural(count, ['дня', 'дней', 'дней'])}`
}

/** Основание строки: «в 5 из 7 дней». */
export function basisText(item: DraftItem, days: number): string {
  return `в ${item.days} из ${daysAfter(days)}`
}

/** «Записать все: 4 занятия, 9 ч 10 мин». */
export function recordAllLabel(items: readonly DraftItem[]): string {
  return `Записать все: ${itemsText(items.length)}, ${formatMinutes(totalMinutes(items))}`
}

/** Черновика ещё нет: со скольких дней он появится и сколько набралось. */
export function waitText(days: number): string {
  return `Черновик появится после ${daysAfter(DRAFT_MIN_DAYS)} учёта, пока ${days}`
}

/** Черновика нет, хотя учёт вёлся: последние дни записаны целиком по нему. */
export function draftedOnlyText(): string {
  return `Последние дни записаны только по черновику, а учится он на том, что записано не из него. Появится после ${daysAfter(DRAFT_MIN_DAYS)} со своими записями`
}

/** Отклик на касание — про то, что снимет «Отменить». `name` — название занятия, если оно одно. */
export function writtenText(written: readonly TimeBlock[], day: DateStr, name: string): string {
  const [first] = written
  if (written.length === 1 && first) return savedLine(name, first.minutes, day, day)
  return `Записано по черновику: ${itemsText(written.length)}, ${formatMinutes(totalMinutes(written))}`
}

/** В итоге дня, после суммы: «из них по черновику — 9 ч 10 мин». */
export function draftedText(minutes: number): string {
  return `из них по черновику — ${formatMinutes(minutes)}`
}

/** Ссылки на «Сегодня». */
export function todayLinkText(count: number): string {
  return `${DRAFT_TITLE}: ${itemsText(count)}`
}

export function yesterdayLinkText(count: number): string {
  return `Вчера не записано — черновик на ${itemsText(count)}`
}

/** «половине» — после «не меньше чем в». */
export function draftShareText(): string {
  const { part, of } = DRAFT_SHARE
  return part === 1 && of === 2 ? 'половине' : `${part}/${of}`
}
