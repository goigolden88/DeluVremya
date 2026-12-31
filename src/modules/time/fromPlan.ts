/**
 * Сделанное дело — в учёт одним касанием (Р-119): что предложить записать.
 *
 * Память — сами блоки: категория и минуты берутся из прошлого блока того же
 * дела; тот же прошлый раз подсказывают и у оценки (Р-151). Вид работы помнит
 * только категорию (Р-153). Блок помнит, из какого дела записан, строками в `refs`, а название —
 * в `note`. Про заметки и план модуль не знает: дело приходит общим видом
 * `DoneThing`, его собирает экран.
 *
 * Дело плана и запись о работе бывают одной работой (Р-129): тогда блок у них
 * один, со ссылками на обе записи. Кто откуда — видно по началу ссылки.
 *
 * Чистые функции, без React и без базы (02-Код, «Структура кода»).
 */

import { inPeriod, type DateStr, type Period } from '../../shared/core/dates.ts'
import { normalize } from '../../shared/core/feed.ts'
import type { Category, Preset, TimeBlock } from '../../app/model.ts'
import { activeCategories, isMinutes, presetsOf, type PresetLine } from './categories.ts'
import { blocksOn, canUndo } from './day.ts'
import { blockFromDraft, medianMinutes } from './retro.ts'

/** Сделанное, время которого можно записать. */
export type DoneThing = {
  /** Ссылка на саму запись: по ней видно, что она уже в учёте. */
  ref: string
  /** Ссылка, общая у одного и того же дела в разные дни, — повтор или вид работы. Null — такой нет. */
  memory: string | null
  text: string
  /** Оценка дела, а у записи о работе — точные минуты. Null — их нет. */
  minutes: number | null
  /** В какой день сделано. Null — дело на несколько дней: его время по дням отсюда не узнать. */
  day: DateStr | null
}

/** Ссылка блока на пункт плана, на запись о работе и на вид работы: вид записи — в начале строки (02-Архитектура). */
const PLAN_REF = 'note:'
const WORK_REF = 'work:'
const KIND_REF = 'workKind:'

/** Ссылка на саму запись, время которой в блоке, — а не на повтор, вид работы или черновик. */
function isOwnerRef(ref: string): boolean {
  return ref.startsWith(PLAN_REF) || ref.startsWith(WORK_REF)
}

/** Минуты точные: сделанное — запись о работе. У дела плана минуты — оценка. */
export function isExact(thing: Pick<DoneThing, 'ref'>): boolean {
  return thing.ref.startsWith(WORK_REF)
}

/** Что показать под сделанным. Null вместо предложения — ничего. */
export type TimeOffer =
  /** Уже в учёте. */
  | { kind: 'recorded'; block: TimeBlock }
  /** В этот день уже есть блок похожей работы с другой стороны — та же ли она (Р-129). */
  | {
      kind: 'same'
      block: TimeBlock
      /** Сколько минут станет у блока, если работа та же. */
      minutes: number
      /** Что предложить, если другая. */
      other: NewBlockOffer
    }
  | NewBlockOffer

/** Предложение записать новый блок. */
export type NewBlockOffer =
  /** Категория известна, и минуты тоже. */
  | {
      kind: 'known'
      category: Category
      /** Оценка, а без неё — сколько вышло в прошлый раз, все блоки того дела вместе (Р-151). */
      minutes: number
      /** Сколько вышло в прошлый раз, если это не то же самое и влезает в один блок. У точных минут — всегда null: чужое время им ни к чему. */
      previous: number | null
      /** Прошлый раз в один блок не влезает — об этом говорит строка (Р-153). Влезает или его нет — поля нет. */
      tooLong?: TooLong
    }
  /**
   * Выбирает человек. `category` — известна по виду работы, а минут взять неоткуда:
   * она подставлена, минуты — её кнопками (Р-153).
   */
  | { kind: 'choose'; categories: Category[]; category?: Category }
  /** Выбирать не из чего. */
  | { kind: 'no-categories' }

/** Прошлый раз больше суток: сколько и когда. */
export type TooLong = {
  minutes: number
  date: DateStr
  /** Оценки нет, и предложенные минуты — один блок того раза, а не весь он. */
  piece: boolean
}

/** Живые блоки, записанные из этого дела: пауза даёт несколько (Р-149). */
export function blocksOf(blocks: readonly TimeBlock[], ref: string): TimeBlock[] {
  return blocks.filter((block) => !block.deleted && (block.refs ?? []).includes(ref))
}

/** Живой блок, записанный из этого дела. Блоков несколько — поздний. */
export function blockOf(blocks: readonly TimeBlock[], ref: string): TimeBlock | null {
  return latest(blocksOf(blocks, ref))
}

/** Сколько в блоках вместе. */
export const minutesOf =(blocks: readonly TimeBlock[]): number =>
  blocks.reduce((sum, block) => sum + block.minutes, 0)

/**
 * Сколько минут записано из каждого дела плана, по его ссылке (Р-150): все блоки
 * дела вместе. `period` — только блоки этих дней, null — за всё время. Блок, общий
 * с записью о работе, — один раз; фоновое — не время дела. Чьи это дела, модуль
 * не знает: замыслы сводит экран.
 */
export function minutesByThing(blocks: readonly TimeBlock[], period: Period | null = null): Map<string, number> {
  const minutes = new Map<string, number>()
  for (const block of blocks) {
    if (block.deleted || (period !== null && !inPeriod(block.date, period))) continue
    for (const ref of new Set(block.refs)) {
      if (ref.startsWith(PLAN_REF)) minutes.set(ref, (minutes.get(ref) ?? 0) + block.minutes)
    }
  }
  return minutes
}

/** Последний по дню, внутри дня — по `id`: ULID сортируется по времени создания. */
function latest(blocks: readonly TimeBlock[]): TimeBlock | null {
  return blocks.reduce<TimeBlock | null>(
    (best, each) =>
      best === null || each.date > best.date || (each.date === best.date && each.id > best.id) ? each : best,
    null,
  )
}

/**
 * Прошлый блок с той же памятью — повтором или видом работы — или с тем же
 * текстом в заметке: регистр, «ё» и лишние пробелы не в счёт.
 */
function previousOf(blocks: readonly TimeBlock[], thing: DoneThing): TimeBlock | null {
  const text = normalize(thing.text)
  return latest(
    blocks.filter(
      (block) =>
        !block.deleted &&
        isMinutes(block.minutes) &&
        ((thing.memory !== null && (block.refs ?? []).includes(thing.memory)) ||
          (text !== '' && block.note !== undefined && normalize(block.note) === text)),
    ),
  )
}

/** Прошлый раз дела: сколько вышло и когда (Р-151). */
export type PastTime = {
  /** Всё время того дела вместе: пауза делит его на блоки. Дело на несколько дней бывает и больше суток. */
  minutes: number
  /** День последнего из блоков. */
  date: DateStr
  /** Блок, по которому прошлый раз узнан. */
  block: TimeBlock
}

/**
 * Прошлый раз того же дела — целиком, а не последний кусок. Чьи блоки одно дело,
 * говорит ссылка на пункт плана; ссылки нет — блок сам по себе. Блоки самого
 * дела не в счёт: сделанное до паузы — ещё не прошлый раз.
 *
 * Тот же вид работы — не то же дело: объём другой, и для него есть прогноз.
 * Остаётся тот же текст. Правило одно и для подсказки у оценки, и для
 * предложения после галочки (Р-153).
 */
export function pastTime(blocks: readonly TimeBlock[], thing: DoneThing): PastTime | null {
  const others = blocks.filter((block) => !(block.refs ?? []).includes(thing.ref))
  const block = previousOf(others, thing.memory?.startsWith(KIND_REF) ? { ...thing, memory: null } : thing)
  if (block === null) return null
  const ref = block.refs?.find((each) => each.startsWith(PLAN_REF))
  const whole = ref === undefined ? [block] : blocksOf(others, ref).filter((each) => isMinutes(each.minutes))
  return { minutes: minutesOf(whole), date: (latest(whole) ?? block).date, block }
}

/**
 * Категория, в которую можно записать: сама, а удалённая с переносом — та,
 * куда перенесли (Р-22), по цепочке. Null — удалена совсем, в архиве или
 * цепочка замкнулась.
 */
function writable(categories: readonly Category[], id: string): Category | null {
  const seen = new Set<string>()
  let current = categories.find((category) => category.id === id)
  while (current?.deleted) {
    const next = current.movedTo
    if (next === undefined || seen.has(current.id)) return null
    seen.add(current.id)
    current = categories.find((category) => category.id === next)
  }
  return current && !current.archived ? current : null
}

/** Категория прошлого раза того же дела или вида работы, если в неё можно писать. */
export function usualCategory(
  thing: DoneThing,
  blocks: readonly TimeBlock[],
  categories: readonly Category[],
): Category | null {
  const previous = previousOf(blocks, thing)
  return previous && writable(categories, previous.categoryId)
}

/** Что предложить по сделанному. `categories` — вместе с надгробиями. */
export function timeOffer(
  thing: DoneThing,
  blocks: readonly TimeBlock[],
  categories: readonly Category[],
): TimeOffer | null {
  if (thing.day === null) return null

  const recorded = blockOf(blocks, thing.ref)
  if (recorded) return { kind: 'recorded', block: recorded }

  const other = newBlockOffer(thing, blocks, categories)
  const same = latest(blocks.filter((block) => maybeSame(block, thing)))
  return same ? { kind: 'same', block: same, minutes: joined(same, thing).minutes, other } : other
}

function newBlockOffer(
  thing: DoneThing,
  blocks: readonly TimeBlock[],
  categories: readonly Category[],
): NewBlockOffer {
  const category = usualCategory(thing, blocks, categories)
  if (category) {
    const estimate = estimateOf(thing)
    // Точным минутам прошлый раз ни к чему.
    const past = isExact(thing) ? null : pastTime(blocks, thing)
    // Больше суток в один блок не записать: тогда кнопки прошлого раза нет, а без оценки — минуты его блока.
    const whole = past !== null && isMinutes(past.minutes) ? past.minutes : null
    const minutes = estimate ?? whole ?? past?.block.minutes ?? null
    if (minutes !== null) {
      const known = { kind: 'known' as const, category, minutes, previous: whole === minutes ? null : whole }
      return past === null || whole !== null
        ? known
        : { ...known, tooLong: { minutes: past.minutes, date: past.date, piece: estimate === null } }
    }
  }

  const active = activeCategories(categories)
  if (active.length === 0) return { kind: 'no-categories' }
  return category ? { kind: 'choose', categories: active, category } : { kind: 'choose', categories: active }
}

/** Оценка дела, если такой блок бывает. */
function estimateOf(thing: DoneThing): number | null {
  return thing.minutes !== null && isMinutes(thing.minutes) ? thing.minutes : null
}

/**
 * Минуты на выбор, когда категорию выбрали в первый раз: `main` — оценка дела,
 * `line` — кнопки категории, как на «Учёте», без повтора оценки. Нет ни оценки,
 * ни кнопок — `main` из своей истории категории: записать должно быть чем.
 */
export function minuteChoices(
  thing: DoneThing,
  category: Category,
  presets: readonly Preset[],
  blocks: readonly TimeBlock[],
): { main: number | null; line: PresetLine } {
  const estimate = estimateOf(thing)
  const own = presetsOf(presets, category.id)
  return {
    main: estimate ?? (own.length === 0 ? medianMinutes(blocks, category.id) : null),
    line: { category, presets: own.filter((preset) => preset.minutes !== estimate) },
  }
}

/** Сколько по категории уже учтено в день дела — вдруг записано таймером. Фоновое не в счёт. */
export function alreadyOn(blocks: readonly TimeBlock[], categoryId: string, day: DateStr): number {
  return blocksOn(blocks, day)
    .filter((block) => block.categoryId === categoryId)
    .reduce((sum, block) => sum + block.minutes, 0)
}

/** Ссылки блока, записанного из дела: само дело и его повтор или вид работы. */
export function ownRefs(thing: DoneThing): [string, ...string[]] {
  return thing.memory === null ? [thing.ref] : [thing.ref, thing.memory]
}

/** Блок из сделанного: название дела — в заметке, связь с делом и повтором — в `refs`. */
export function blockFromThing(thing: DoneThing & { day: DateStr }, categoryId: string, minutes: number): TimeBlock {
  return {
    ...blockFromDraft({ categoryId, minutes, date: thing.day, note: thing.text.trim() }),
    refs: ownRefs(thing),
  }
}

// ─── Одна работа — один блок (Р-129) ───────────────────────────────────────

/** Можно ли связать блок со сделанным: он живой и с этой стороны — плана или записей о работе — ещё ничей. */
export function canLink(block: TimeBlock, thing: DoneThing): boolean {
  const side = isExact(thing) ? WORK_REF : PLAN_REF
  return !block.deleted && !(block.refs ?? []).some((ref) => ref.startsWith(side))
}

/**
 * Может ли блок быть той же работой: записан в тот же день с другой стороны —
 * из плана для записи о работе и наоборот — и того же вида. Связи по виду
 * нет — дело поставлено до Р-129 или вписано руками — решает тот же текст.
 * Дело с повтором помнит повтор, а не вид, и сюда не попадает; записанное
 * кнопкой, таймером или по черновику — тоже: чьё оно, блок не знает.
 */
export function maybeSame(block: TimeBlock, thing: DoneThing): boolean {
  const refs = block.refs ?? []
  const otherSide = isExact(thing) ? PLAN_REF : WORK_REF
  if (block.date !== thing.day || !canLink(block, thing) || !refs.some((ref) => ref.startsWith(otherSide))) return false
  if (thing.memory !== null && refs.includes(thing.memory)) return true
  // Память другая — работа другая, даже если названа так же.
  const remembers = isExact(thing) ? refs.some((ref) => !isOwnerRef(ref)) : thing.memory !== null
  const text = normalize(thing.text)
  return !remembers && text !== '' && block.note !== undefined && normalize(block.note) === text
}

/** Блок со ссылкой и на это сделанное; прежние ссылки и минуты — как были. */
export function linked(block: TimeBlock, thing: DoneThing): TimeBlock {
  return { ...block, refs: [...new Set([...(block.refs ?? []), ...ownRefs(thing)])] }
}

/** «Та же»: блок общий, а минуты — точные, если сделанное их знает. Оценка точных не заменяет. */
export function joined(block: TimeBlock, thing: DoneThing): TimeBlock {
  const exact = isExact(thing) ? estimateOf(thing) : null
  return { ...linked(block, thing), minutes: exact ?? block.minutes }
}

/** Время в блоке — ещё и другой записи. */
export function isShared(block: TimeBlock, ref: string): boolean {
  return (block.refs ?? []).some((each) => isOwnerRef(each) && each !== ref)
}

/** Снять с блока ссылку этой записи: время остаётся у второй. Null — второй нет, блок убирается целиком. */
export function released(block: TimeBlock, ref: string): TimeBlock | null {
  return isShared(block, ref) ? { ...block, refs: (block.refs ?? []).filter((each) => each !== ref) } : null
}

/** Что помнит экран после «Убрать»: блок до неё. `unlinked` — он остался, снята только ссылка. */
export type Removal = { block: TimeBlock; unlinked: boolean }

/**
 * «Отменить» после «Убрать» (Р-152): блок, каким его записать обратно. Убранный —
 * прежний, пока не вернулся другим путём; отвязанный — нынешний со своей ссылкой,
 * пока он живой и без другого дела. Null — отменять уже нечего.
 */
export function restored(removal: Removal, thing: DoneThing, blocks: readonly TimeBlock[]): TimeBlock | null {
  const { block, unlinked } = removal
  if (!unlinked) return canUndo({ kind: 'removed', block, name: '' }, blocks) ? block : null
  const current = blocks.find((each) => each.id === block.id)
  return current && canLink(current, thing) ? linked(current, thing) : null
}

/** Что помнит экран после «Та же»: блок до неё и после. */
export type Joining = { before: TimeBlock; after: TimeBlock }

/**
 * «Отменить»: блок сразу после «Та же» — каким был, с прежними минутами; его
 * с тех пор меняли или экран прежнего не помнит — снимается только ссылка.
 * Null — блок убирается.
 */
export function undone(block: TimeBlock, ref: string, joining: Joining | null): TimeBlock | null {
  if (joining !== null && joining.after.id === block.id && joining.after.updatedAt === block.updatedAt) {
    return joining.before
  }
  return released(block, ref)
}
