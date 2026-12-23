/**
 * Учёт времени за день: блок из кнопки, блоки дня, итог.
 *
 * Чистые функции, без React и без базы (02-Архитектура, «Структура кода»).
 */

import { daysBetween, isDateStr, nowIso, toDateStr, type DateStr } from '../../shared/core/dates.ts'
import { ulid } from '../../shared/core/id.ts'
import type { Category, Preset, TimeBlock } from '../../app/model.ts'
import { groupTotals, type GroupTotal } from './groups.ts'

/**
 * Окно дня в часах от полуночи этого дня, с `from` до `to` (Р-21). Часы
 * дробные, когда есть минуты: подъём 7:30 — 7.5. `to` больше 24 — отбой
 * после полуночи, 0:30 следующих суток — 24.5 (Р-94).
 */
export type DayWindow = { from: number; to: number }

/**
 * Окно дня по умолчанию — без распорядка и отметок (Р-21, Р-94).
 * Неучтённое считается от прошедшей части окна, а не от суток: требование
 * закрыть все двадцать четыре часа — самый быстрый способ бросить учёт.
 */
export const DAY_WINDOW = { from: 8, to: 24 } as const

const MINUTES_PER_HOUR = 60
const MINUTES_PER_DAY = 24 * MINUTES_PER_HOUR

/** Часы окна — в целые минуты: дробь от «ЧЧ:ММ» не копит ошибку. */
function minutesOf(hours: number): number {
  return Math.round(hours * MINUTES_PER_HOUR)
}

/**
 * Какой день показать на «Времени» (Р-25): из адреса — прошлый или
 * сегодняшний; кривой, пустой или будущий — сегодня. Учёт про то, что
 * было, и в будущее экран не листается.
 */
export function viewedDay(param: string | null, today: DateStr): DateStr {
  return param !== null && isDateStr(param) && param <= today ? param : today
}

/** Тап по кнопке «Чтение +30» — новый блок на этот день (Р-20). */
export function blockFromPreset(preset: Preset, date: DateStr): TimeBlock {
  return { id: ulid(), updatedAt: nowIso(), date, categoryId: preset.categoryId, minutes: preset.minutes }
}

/** Живые блоки дня, свежие сверху — по id: ULID сортируется по времени создания. */
export function blocksOn(blocks: readonly TimeBlock[], date: DateStr): TimeBlock[] {
  return blocks
    .filter((block) => !block.deleted && block.date === date)
    .sort((a, b) => b.id.localeCompare(a.id))
}

/**
 * «Очистить день»: надгробия живых блоков этого дня — то же мягкое
 * удаление, что у `db.remove`, только одной записью. Другие дни и уже
 * удалённые не трогаются; пустой день — пустой список.
 */
export function clearDayBlocks(blocks: readonly TimeBlock[], date: DateStr): TimeBlock[] {
  return blocksOn(blocks, date).map((block) => ({ ...block, deleted: true }))
}

// ─── Метка черновика (Р-120) ───────────────────────────────────────────────

const DRAFT_REF = 'draft:'

/** Метка блока, записанного по черновику дня, — строкой в `refs`. */
export function draftRef(day: DateStr): string {
  return `${DRAFT_REF}${day}`
}

/** Записан ли блок по черновику и с тех пор не правлен рукой. */
export function isDrafted(block: TimeBlock): boolean {
  return (block.refs ?? []).some((ref) => ref.startsWith(DRAFT_REF))
}

/** Блок без метки черновика; прочие ссылки на месте. */
export function withoutDraftRef(block: TimeBlock): TimeBlock {
  if (!isDrafted(block)) return block
  const { refs = [], ...rest } = block
  const others = refs.filter((ref) => !ref.startsWith(DRAFT_REF))
  return others.length > 0 ? { ...rest, refs: others } : rest
}

/**
 * Название категории по id. Удалённая называется своим последним именем —
 * блок её помнит. Неизвестная — null: подпись решает экран.
 */
export function categoryName(categories: readonly Category[], id: string): string | null {
  return categories.find((category) => category.id === id)?.name ?? null
}

export type CategoryTotal = {
  categoryId: string
  name: string | null
  minutes: number
  /** Сколько блоков в сумме — основание числа. */
  count: number
}

/**
 * Суммы по категориям в порядке категорий; неизвестные — в конце.
 * `pick` выбирает, по какому полю блока суммировать: основная категория
 * или фоновая.
 */
function totals(
  blocks: readonly TimeBlock[],
  categories: readonly Category[],
  pick: (block: TimeBlock) => string | undefined,
): CategoryTotal[] {
  const byId = new Map<string, CategoryTotal>()
  for (const block of blocks) {
    const id = pick(block)
    if (!id) continue
    const entry = byId.get(id) ?? { categoryId: id, name: categoryName(categories, id), minutes: 0, count: 0 }
    entry.minutes += block.minutes
    entry.count += 1
    byId.set(id, entry)
  }

  const order = (id: string) => categories.find((category) => category.id === id)?.order ?? Number.POSITIVE_INFINITY
  return [...byId.values()].sort(
    (a, b) => order(a.categoryId) - order(b.categoryId) || (a.name ?? '').localeCompare(b.name ?? '', 'ru'),
  )
}

/** Длина окна, минут. */
export function windowLength(window: DayWindow): number {
  return minutesOf(window.to) - minutesOf(window.from)
}

/**
 * Сколько минут окна дня уже прошло: от начала окна до сейчас, не меньше
 * нуля и не больше окна. Сейчас считается по часам от полуночи этого дня —
 * окно с отбоем после полуночи идёт и в первые часы следующих суток (Р-94).
 * Отсюда прошедший день — всё окно, как только оно кончилось, будущий — ноль.
 */
export function windowElapsed(date: DateStr, now: Date, window: DayWindow = DAY_WINDOW): number {
  const sinceMidnight =
    daysBetween(date, toDateStr(now)) * MINUTES_PER_DAY + now.getHours() * MINUTES_PER_HOUR + now.getMinutes()
  return Math.min(windowLength(window), Math.max(0, sinceMidnight - minutesOf(window.from)))
}

/**
 * Сколько минут окна дня осталось до его конца: основание реализма плана
 * (Р-35). Прошедший день — ноль, будущий — всё окно.
 */
export function windowLeft(date: DateStr, now: Date, window: DayWindow = DAY_WINDOW): number {
  return windowLength(window) - windowElapsed(date, now, window)
}

export type DaySummary = {
  /** Минуты по основной категории. Фоновая сюда не входит. */
  total: number
  /** Сколько блоков в сумме. */
  count: number
  /** Сколько минут из суммы записано по черновику (Р-120). */
  drafted: number
  byCategory: CategoryTotal[]
  /** Фоновая активность отдельно: покер под ютуб не удваивает час. */
  background: CategoryTotal[]
  /** По группам (Р-81): сумма группы за день — экран берёт отсюда, а не складывает сам. */
  byGroup: GroupTotal[]
  /** Прошедшая часть окна дня, минут. */
  elapsed: number
  /** Прошедшая часть окна минус учтённое, не меньше нуля. */
  unaccounted: number
}

/**
 * Последнее действие с блоком на экране дня — его снимает «Отменить»:
 * тап по кнопке (Р-20) или «Убрать» (Р-109). `block` — каким был до
 * действия: убранный возвращается им же, без `deleted`.
 */
export type BlockAction = { kind: 'added' | 'removed'; block: TimeBlock; name: string }

/**
 * «Отменить» ещё про этот блок: добавленный — пока он живой, убранный —
 * пока не живой. Блок мог уйти или вернуться другим путём — синхронизацией
 * или из списка дня, — и тогда отменять уже нечего.
 */
export function canUndo(action: BlockAction, blocks: readonly TimeBlock[]): boolean {
  const live = blocks.some((each) => each.id === action.block.id && !each.deleted)
  return action.kind === 'added' ? live : !live
}

/** Итог дня — то, что видно сразу после записи. Окно — этого дня (Р-94); не задано — по умолчанию. */
export function daySummary(
  blocks: readonly TimeBlock[],
  categories: readonly Category[],
  date: DateStr,
  now: Date,
  window: DayWindow = DAY_WINDOW,
): DaySummary {
  const day = blocksOn(blocks, date)
  const total = day.reduce((sum, block) => sum + block.minutes, 0)
  const elapsed = windowElapsed(date, now, window)
  return {
    total,
    count: day.length,
    drafted: day.filter(isDrafted).reduce((sum, block) => sum + block.minutes, 0),
    byCategory: totals(day, categories, (block) => block.categoryId),
    background: totals(day, categories, (block) => block.bgCategoryId),
    byGroup: groupTotals(day, categories),
    elapsed,
    unaccounted: Math.max(0, elapsed - total),
  }
}
