/**
 * Полки «Заметок» (Р-144): замыслы и что по ним дальше, списки и что в них осталось.
 *
 * Правила здесь чужие и готовые: «дальше» решает экран замысла (`goalBoard`), порядок
 * замыслов — тот же, что у «Дальше по замыслам», списков — тот же, что у чипов «Сегодня».
 *
 * Чистые функции, без React и без базы.
 */

import type { DateStr } from '../../shared/core/dates.ts'
import type { Note } from '../../app/model.ts'
import { goalBoard, goalTitle } from './goal.ts'
import { goalIdOf, goalOf, goalsOf, listOf, matchesQuery } from './inbox.ts'
import { inGoalLine, KIND_NAMES, leftText, listLine, nextText, relistedLine } from './labels.ts'
import { listBoard, listName, listsOf } from './list.ts'
import { lastMove } from './review.ts'

/** Сколько строк полки видно сразу; остальное — «Ещё N». */
export const SHELF_SHOWN = 5

/** Строка полки: запись и что сказано под её названием. */
export type ShelfLine = { note: Note; text: string }

/** Недавно двигавшиеся первыми; поровну — по названию, а оно одно — по `id`: на двух устройствах порядок один. */
export function byMove(notes: readonly Note[]): Note[] {
  return goalsOf(notes)
    .map((goal) => ({ goal, moved: lastMove(goal, notes) ?? '' }))
    .sort(
      (a, b) =>
        b.moved.localeCompare(a.moved) ||
        goalTitle(a.goal).localeCompare(goalTitle(b.goal), 'ru') ||
        a.goal.id.localeCompare(b.goal.id),
    )
    .map(({ goal }) => goal)
}

/** Полка «Замыслы»: замыслы в работе и дело «дальше» каждого. */
export function goalShelf(notes: readonly Note[], today: DateStr): ShelfLine[] {
  return byMove(notes).map((goal) => ({ note: goal, text: nextText(goalBoard(goal, notes, today).next) }))
}

/** Полка «Списки»: открытые пункты — в порядке экрана списка. */
export function listShelf(notes: readonly Note[]): ShelfLine[] {
  return listsOf(notes).map(({ list }) => ({ note: list, text: leftText(listBoard(list.id, notes).open) }))
}

// ─── Поиск ─────────────────────────────────────────────────────────────────

/** Подходит ли запись под слова. Замысел и список ищутся тоже: «испанский» находит его дела. */
export function noteMatches(note: Note, words: readonly string[], notes: readonly Note[]): boolean {
  return matchesQuery(note, words, `${goalOf(note, notes)?.text ?? ''} ${listOf(note, notes)?.text ?? ''}`)
}

/** Где лежит запись: «в замысле „Мастерская“ · в списке „Покупки“». */
export function whereText(note: Note, notes: readonly Note[]): string {
  const goal = goalOf(note, notes)
  const list = listOf(note, notes)
  return [...(goal ? [inGoalLine(goalTitle(goal))] : []), ...(list ? [listLine(listName(list))] : [])].join(' · ')
}

/**
 * Что сказать на месте записи, которая ушла из неразобранного от правки в карточке:
 * поставили замысел или список, сменили вид.
 */
export function movedText(before: Note, after: Note, notes: readonly Note[]): string {
  const goal = goalOf(after, notes)
  if (after.kind === 'goal') return `Теперь ${KIND_NAMES.goal.toLowerCase()}`
  if (goal !== null && goalIdOf(before) !== goal.id) return `Теперь ${inGoalLine(goalTitle(goal))}`
  const list = listOf(after, notes)
  return list !== null ? relistedLine(listName(list)) : `Теперь ${KIND_NAMES[after.kind].toLowerCase()}`
}
