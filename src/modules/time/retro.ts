/**
 * Ретро-ввод — для «забыл включить»: блок задним числом, с датой.
 * И правка уже записанного блока — той же формой.
 *
 * Чистые функции, без React и без базы.
 */

import { addDays, isDateStr, nowIso, type DateStr } from '../../shared/core/dates.ts'
import { sameValue } from '../../shared/core/edited.ts'
import { ulid } from '../../shared/core/id.ts'
import type { TimeBlock } from '../../app/model.ts'
import { isMinutes } from './categories.ts'
import { withoutDraftRef } from './day.ts'

/** Сколько последних блоков категории берёт медиана: нынешняя привычка важнее давней. */
export const MEDIAN_OF = 20

/** Длительность, когда подсказать нечем: ни истории, ни кнопок. */
export const DEFAULT_MINUTES = 30

/**
 * Подстановка длительности по своей истории категории (01-Проект, модуль 3):
 * медиана последних блоков. Медиана, а не среднее: один забытый на ночь
 * таймер не должен сдвигать подсказку на неделю вперёд.
 */
export function medianMinutes(
  blocks: readonly TimeBlock[],
  categoryId: string,
  fallback: number = DEFAULT_MINUTES,
): number {
  const recent = blocks
    .filter((block) => !block.deleted && block.categoryId === categoryId && isMinutes(block.minutes))
    .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id))
    .slice(0, MEDIAN_OF)
    .map((block) => block.minutes)
  return medianOf(recent) ?? fallback
}

/** Медиана, целым числом; чётное число значений — среднее двух средних. Пусто — null. */
export function medianOf(values: readonly number[]): number | null {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  const upper = sorted[middle]
  if (upper === undefined) return null
  if (sorted.length % 2 === 1) return upper
  return Math.round(((sorted[middle - 1] ?? upper) + upper) / 2)
}

/** То, что вводится в форме. */
export type BlockDraft = {
  categoryId: string
  minutes: number
  date: string
  /** Фоновая активность: покер под ютуб. Нет — без фоновой. */
  bgCategoryId?: string
  /** Заметка к блоку, обрезанная. Нет — без заметки. */
  note?: string
}

export type BlockProblem = 'category' | 'minutes' | 'date' | 'future' | 'same-bg'

/**
 * Годится ли черновик. Будущего нет: учёт — про то, что было, а план
 * на завтра — другой модуль. Фоновая не может совпадать с основной:
 * это был бы тот же час, записанный дважды.
 */
export function blockProblem(draft: BlockDraft, today: DateStr): BlockProblem | null {
  if (!draft.categoryId) return 'category'
  if (!isMinutes(draft.minutes)) return 'minutes'
  if (!isDateStr(draft.date)) return 'date'
  if (draft.date > today) return 'future'
  if (draft.bgCategoryId && draft.bgCategoryId === draft.categoryId) return 'same-bg'
  return null
}

/**
 * Блок из черновика. Правка сохраняет id и прочие поля блока — меняется
 * ровно то, что есть в форме. Фоновая и заметка в форме есть всегда:
 * убранные там — убираются и из блока. Метка черновика дня снимается:
 * поправленный рукой блок — уже не догадка (Р-120).
 */
export function blockFromDraft(draft: BlockDraft, existing?: TimeBlock): TimeBlock {
  const block: TimeBlock = {
    ...(existing ? withoutDraftRef(existing) : { id: ulid(), updatedAt: nowIso() }),
    date: draft.date,
    categoryId: draft.categoryId,
    minutes: draft.minutes,
  }
  if (draft.bgCategoryId) block.bgCategoryId = draft.bgCategoryId
  else delete block.bgCategoryId
  if (draft.note) block.note = draft.note
  else delete block.note
  return block
}

/**
 * Тот же блок из нетронутых полей (`start`) — от него считается, что изменил
 * человек (Я-68 «FamilyCore»). Метку черновика сборка снимает всегда, а правка
 * это, только если изменено поле: тогда метка стоит здесь, как в открытом
 * блоке, и снимается вместе с ним. Не менял ничего — блок остаётся догадкой.
 */
export function untouchedBlock(start: BlockDraft, draft: BlockDraft, opened: TimeBlock): TimeBlock {
  const clean = blockFromDraft(start, opened)
  if (opened.refs === undefined || sameValue(clean, blockFromDraft(draft, opened))) return clean
  return { ...clean, refs: opened.refs }
}

/** Кнопки у поля даты: «сегодня» и «вчера» (Р-19). */
export function quickDates(today: DateStr): { label: string; date: DateStr }[] {
  return [
    { label: 'сегодня', date: today },
    { label: 'вчера', date: addDays(today, -1) },
  ]
}
