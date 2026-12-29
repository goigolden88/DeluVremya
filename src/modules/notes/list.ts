/**
 * Списки — «Покупки», «Дом» (Р-141): блок на «Сегодня» и экран списка.
 *
 * Список — запись вида «замысел» с пометкой `list`, пункт — обычное дело со
 * строкой `list:<id>` в `refs`. Что из них список, а что замысел, решает `inbox.ts`.
 *
 * Чистые функции, без React и без базы.
 */

import { nowIso, type DateStr } from '../../shared/core/dates.ts'
import { ulid } from '../../shared/core/id.ts'
import type { Note } from '../../app/model.ts'
import { SLOT_ORDER } from './goal.ts'
import { captureNote, isList, isListed, normalize, withList } from './inbox.ts'
import { firstLine } from './labels.ts'
import { answerStands } from './review.ts'

/** Больше стольких сделанных — «Сделано» само свёрнуто. */
export const LIST_DONE_SHOWN = 5

/** Название — первая строка. */
export function listName(list: Note): string {
  return firstLine(list.text).trim()
}

/** Живой список по id. Null — не найден: удалён, адрес чужой или это замысел. */
export function findList(id: string, notes: readonly Note[]): Note | null {
  return notes.find((note) => note.id === id && !note.deleted && isList(note)) ?? null
}

export type ListCount = { list: Note; open: number }

/** Живые списки по алфавиту и сколько в каждом осталось. Названия равны — по `id`: порядок на устройствах один. */
export function listsOf(notes: readonly Note[]): ListCount[] {
  return notes
    .filter((note) => !note.deleted && isList(note))
    .sort((a, b) => listName(a).localeCompare(listName(b), 'ru') || a.id.localeCompare(b.id))
    .map((list) => ({ list, open: openItems(list.id, notes).length }))
}

/** Список с таким названием; регистр, «ё» и пробелы не в счёт. Null — нет. */
export function listNamed(name: string, notes: readonly Note[]): Note | null {
  return listsOf(notes).find(({ list }) => normalize(listName(list)) === normalize(name))?.list ?? null
}

/** Новый список. Null — названия нет. Статус — для сборок, которые о списках не знают (Р-141). */
export function newList(name: string, today: DateStr): Note | null {
  const text = name.trim().replace(/\s+/g, ' ')
  if (!text) return null
  return {
    id: ulid(),
    updatedAt: nowIso(),
    text,
    kind: 'goal',
    capturedOn: today,
    plannedFor: null,
    status: 'dropped',
    list: true,
  }
}

// ─── Пункты ────────────────────────────────────────────────────────────────

function openItems(listId: string, notes: readonly Note[]): Note[] {
  return notes.filter((note) => note.status === 'open' && isListed(note, listId))
}

export type ListBoard = { open: Note[]; done: Note[] }

/** Пункты экрана: открытые — как записаны, новые внизу; сделанные — свежие сверху. */
export function listBoard(listId: string, notes: readonly Note[]): ListBoard {
  return {
    open: openItems(listId, notes).sort(SLOT_ORDER.tasks),
    done: notes.filter((note) => note.status === 'done' && isListed(note, listId)).sort(SLOT_ORDER.done),
  }
}

// ─── Набранное — в пункты ──────────────────────────────────────────────────

const isDigit = (char: string | undefined) => char !== undefined && char >= '0' && char <= '9'

/** По запятым, кроме запятой между цифрами: «молоко 1,5 л» — один пункт. */
function byCommas(line: string): string[] {
  const parts: string[] = []
  let from = 0
  for (let at = 0; at < line.length; at++) {
    if (line[at] !== ',' || (isDigit(line[at - 1]) && isDigit(line[at + 1]))) continue
    parts.push(line.slice(from, at))
    from = at + 1
  }
  return [...parts, line.slice(from)]
}

/**
 * Набранное — по пунктам. Есть перенос строки — только по строкам: запятая внутри
 * строки тогда часть пункта. Строка одна — по запятым. Пустые куски выброшены.
 */
export function splitItems(text: string): string[] {
  const lines = text.trim().split(/\r\n|\r|\n/)
  return (lines.length > 1 ? lines : byCommas(lines[0] ?? '')).map((part) => part.trim()).filter(Boolean)
}

export type ListDraft = {
  /** Что встанет, в порядке набранного. */
  add: string[]
  /** Уже открыто в списке. */
  present: string[]
  /** Набрано дважды: встанет один раз. */
  twice: string[]
}

/** Что получится из набранного. `whole` — «Одним пунктом», без деления. */
export function listDraft(text: string, whole: boolean, listId: string, notes: readonly Note[]): ListDraft {
  const trimmed = text.trim()
  const parts = whole ? (trimmed ? [trimmed] : []) : splitItems(text)
  const open = new Set(openItems(listId, notes).map((note) => normalize(note.text)))
  const seen = new Set<string>()
  const draft: ListDraft = { add: [], present: [], twice: [] }
  for (const part of parts) {
    const key = normalize(part)
    if (seen.has(key)) {
      if (!open.has(key)) draft.twice.push(part)
      continue
    }
    seen.add(key)
    if (open.has(key)) draft.present.push(part)
    else draft.add.push(part)
  }
  return draft
}

/** Пункты одной пачкой: дела сегодняшним днём, без плана, в этом списке. Порядок держит `ulid`. */
export function captureForList(texts: readonly string[], today: DateStr, listId: string): Note[] {
  return texts.flatMap((text) => {
    const note = captureNote(text, today)
    return note === null ? [] : [withList(note, listId)]
  })
}

/** Можно ли отменить добавленное: все пункты те же, какими легли. Отметили или поправили — уже нельзя. */
export function addedStands(added: readonly Note[], notes: readonly Note[]): boolean {
  return added.length > 0 && added.every((note) => answerStands(note, notes.find((each) => each.id === note.id)))
}

/** «Отменить» — убрать только добавленное; что записать. Тем временем поправленное остаётся. */
export function undoAdded(added: readonly Note[], fresh: readonly Note[]): Note[] {
  return addedStands(added, fresh)
    ? fresh.filter((note) => added.some((each) => each.id === note.id)).map((note) => ({ ...note, deleted: true }))
    : []
}
