/**
 * Сделанное дело — в учёт одним касанием (Р-119): что предложить записать.
 *
 * Память — сами блоки: категория и минуты берутся из прошлого блока того же
 * дела. Блок помнит, из какого дела записан, строками в `refs`, а название —
 * в `note`. Про заметки и план модуль не знает: дело приходит общим видом
 * `DoneThing`, его собирает экран.
 *
 * Чистые функции, без React и без базы (02-Архитектура, «Структура кода»).
 */

import type { DateStr } from '../../shared/core/dates.ts'
import { normalize } from '../../shared/core/feed.ts'
import type { Category, Preset, TimeBlock } from '../../app/model.ts'
import { activeCategories, isMinutes, presetsOf, type PresetLine } from './categories.ts'
import { blocksOn } from './day.ts'
import { blockFromDraft, medianMinutes } from './retro.ts'

/** Сделанное, время которого можно записать. */
export type DoneThing = {
  /** Ссылка на саму запись: по ней видно, что она уже в учёте. */
  ref: string
  /** Ссылка, общая у одного и того же дела в разные дни, — повтор. Null — такой нет. */
  memory: string | null
  text: string
  /** Оценка, минут. Null — её нет. */
  minutes: number | null
  /** В какой день сделано. Null — дело на несколько дней: его время по дням отсюда не узнать. */
  day: DateStr | null
}

/** Что показать под сделанным. Null вместо предложения — ничего. */
export type TimeOffer =
  /** Уже в учёте. */
  | { kind: 'recorded'; block: TimeBlock }
  /** Категория известна по прошлому разу. */
  | {
      kind: 'known'
      category: Category
      /** Оценка, а без неё — сколько вышло в прошлый раз. */
      minutes: number
      /** Сколько вышло в прошлый раз, если это не то же самое. */
      previous: number | null
    }
  /** Прошлого раза нет: категорию выбирает человек. */
  | { kind: 'choose'; categories: Category[] }
  /** Выбирать не из чего. */
  | { kind: 'no-categories' }

/** Живой блок, записанный из этого дела. Блоков два — с двух устройств — поздний. */
export function blockOf(blocks: readonly TimeBlock[], ref: string): TimeBlock | null {
  return latest(blocks.filter((block) => !block.deleted && (block.refs ?? []).includes(ref)))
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
 * Прошлый блок того же дела: того же повтора или с тем же текстом в заметке —
 * регистр, «ё» и лишние пробелы не в счёт.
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

/** Что предложить по сделанному. `categories` — вместе с надгробиями. */
export function timeOffer(
  thing: DoneThing,
  blocks: readonly TimeBlock[],
  categories: readonly Category[],
): TimeOffer | null {
  if (thing.day === null) return null

  const recorded = blockOf(blocks, thing.ref)
  if (recorded) return { kind: 'recorded', block: recorded }

  const previous = previousOf(blocks, thing)
  const category = previous && writable(categories, previous.categoryId)
  if (previous && category) {
    const minutes = estimateOf(thing) ?? previous.minutes
    return { kind: 'known', category, minutes, previous: previous.minutes === minutes ? null : previous.minutes }
  }

  const active = activeCategories(categories)
  return active.length === 0 ? { kind: 'no-categories' } : { kind: 'choose', categories: active }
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

/** Блок из сделанного: название дела — в заметке, связь с делом и повтором — в `refs`. */
export function blockFromThing(thing: DoneThing & { day: DateStr }, categoryId: string, minutes: number): TimeBlock {
  return {
    ...blockFromDraft({ categoryId, minutes, date: thing.day, note: thing.text.trim() }),
    refs: thing.memory === null ? [thing.ref] : [thing.ref, thing.memory],
  }
}
