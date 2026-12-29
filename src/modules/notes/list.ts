/**
 * Списки — «Покупки», «Дом» (Р-141): блок на «Сегодня» и экран списка.
 *
 * Список — запись вида «замысел» с пометкой `list`, пункт — обычное дело со
 * строкой `list:<id>` в `refs`. Что из них список, а что замысел, решает `inbox.ts`.
 *
 * Чистые функции, без React и без базы.
 */

import { nowIso, type DateStr } from '../../shared/core/dates.ts'
import { applyEdit, type Edited, type EditOptions } from '../../shared/core/edited.ts'
import { ulid } from '../../shared/core/id.ts'
import type { Note } from '../../app/model.ts'
import { SLOT_ORDER } from './goal.ts'
import {
  captureNote,
  clearedIdOf,
  goalOf,
  isList,
  isListed,
  listOf,
  normalize,
  tripIdOf,
  withCleared,
  withList,
  withTrip,
} from './inbox.ts'
import { firstLine, listGoneText, listLeftText, listSkippedText, type ListStay } from './labels.ts'
import { dayPlan, planNote } from './plan.ts'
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

/** Список дела и то, из чего он выбирается, — поле «Список» в карточке (Р-143). */
export type ListPick = {
  /** Что стоит в выборе. Null — без списка: не отнесено, список удалён или пункт из него убран. */
  list: Note | null
  /** Пусто — списков нет или это не дело: поля нет. */
  choices: readonly Note[]
}

/** В списке стоят только дела — и сделанные тоже (Р-141, Р-143). */
export function listPick(note: Note, notes: readonly Note[]): ListPick {
  if (note.kind !== 'task') return { list: null, choices: [] }
  return { list: listOf(note, notes), choices: listsOf(notes).map(({ list }) => list) }
}

/** Название одной строкой: пробелы и переносы внутри — один пробел. */
const oneLine = (name: string) => name.trim().replace(/\s+/g, ' ')

/** Новый список. Null — названия нет. Статус — для сборок, которые о списках не знают (Р-141). */
export function newList(name: string, today: DateStr): Note | null {
  const text = oneLine(name)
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

// ─── Действия над всем списком (Р-142) ─────────────────────────────────────

/**
 * «Убрать сделанное»: что записать. Записи остаются — в Ленте, в плане своего дня
 * и в итогах; в списке их нет, пока не снимут галочку.
 */
export function clearDone(listId: string, fresh: readonly Note[]): Note[] {
  return listBoard(listId, fresh).done.map(withCleared)
}

/** Какие из убранных отсюда ещё можно вернуть: сделаны и убраны из этого же списка. */
function clearedOf(listId: string, ids: readonly string[], notes: readonly Note[]): Note[] {
  return notes.filter((note) => !note.deleted && ids.includes(note.id) && clearedIdOf(note) === listId)
}

/** Есть ли что отменять после «Убрать сделанное». */
export function clearedStands(listId: string, ids: readonly string[], notes: readonly Note[]): boolean {
  return clearedOf(listId, ids, notes).length > 0
}

/** «Отменить» после «Убрать сделанное»: что записать. Остальное в записях — как лежит сейчас. */
export function undoCleared(listId: string, ids: readonly string[], fresh: readonly Note[]): Note[] {
  return clearedOf(listId, ids, fresh).map((note) => withList(note, listId))
}

/** Открытое дело «весь список» в сегодняшнем плане. Null — его нет, сделано или стоит на другой день. */
export function tripToday(listId: string, notes: readonly Note[], today: DateStr): Note | null {
  return dayPlan(notes, today).all.find((note) => note.status === 'open' && tripIdOf(note) === listId) ?? null
}

/**
 * «Весь список — в план»: что записать — одно обычное дело с названием списка на
 * сегодня. Пусто — уже стоит, покупать нечего или списка больше нет.
 */
export function planTrip(listId: string, fresh: readonly Note[], today: DateStr): Note[] {
  const list = findList(listId, fresh)
  if (list === null || openItems(listId, fresh).length === 0 || tripToday(listId, fresh, today) !== null) return []
  const note = planNote(listName(list), today, today)
  return note === null ? [] : [withTrip(note, listId)]
}

/** Список, который зовёт открыть дело плана, и сколько в нём осталось. */
export type Trip = { list: Note; left: string }

/** Null — обычное дело или списка больше нет: ссылка тогда молчит. */
export function tripOf(note: Note, notes: readonly Note[]): Trip | null {
  const id = tripIdOf(note)
  const list = id === null ? null : findList(id, notes)
  if (list === null) return null
  const board = listBoard(list.id, notes)
  return { list, left: listLeftText(board.open.length, board.done.length) }
}

/**
 * «Сохранить» название — поверх записи, какая лежит сейчас (Р-135). `fresh` — вместе
 * с удалёнными. Null — название занято другим списком, писать нечего.
 */
export function renameList(
  fresh: readonly Note[],
  opened: Note,
  edited: Note,
  options: EditOptions<Note> = {},
): { result: Edited<Note>; records: Note[] } | null {
  const lying = fresh.find((note) => note.id === opened.id)
  const text = oneLine(edited.text)
  const result = applyEdit(lying, opened, { ...edited, text }, options)
  if (result.kind === 'gone') return { result, records: [] }
  if (listNamed(text, fresh.filter((note) => note.id !== opened.id)) !== null) return null
  return { result, records: [result.record] }
}

/** Нужен только списку: без замысла и не в плане. Прочие пункты живут и без него. */
function isOnlyListed(note: Note, notes: readonly Note[]): boolean {
  return note.plannedFor === null && goalOf(note, notes) === null
}

/** О чём спросить, удаляя список. */
export type ListRemoval = {
  /** Сколько в нём открытых пунктов. */
  open: number
  /** Сколько из них «Удалить и пункты» не тронет. */
  kept: number
  /** Что оно удалит: пункт, дописанный позже вопроса, сюда не входит. */
  drop: string[]
  /** Где окажутся пункты, если их оставить (Р-144). */
  stay: ListStay
}

export function listRemoval(listId: string, notes: readonly Note[]): ListRemoval {
  const open = openItems(listId, notes)
  const drop = open.filter((note) => isOnlyListed(note, notes))
  return {
    open: open.length,
    kept: open.length - drop.length,
    drop: drop.map((note) => note.id),
    stay: stayOf(open, notes),
  }
}

/** Замысел в работе — первым: дело при нём, даже если стоит в плане. У достигнутого — в неразобранном. */
function stayOf(items: readonly Note[], notes: readonly Note[]): ListStay {
  const rest = items.filter((note) => goalOf(note, notes)?.status !== 'open')
  const plan = rest.filter((note) => note.plannedFor !== null).length
  return { goal: items.length - rest.length, plan, unsorted: rest.length - plan }
}

/** Итог удаления: `gone` — что записано `removeList`, `fresh` — записи до него. Пусто — говорить не о чем. */
export function removedText(listId: string, fresh: readonly Note[], gone: readonly Note[]): string {
  const dropped = new Set(gone.map((note) => note.id))
  const open = openItems(listId, fresh)
  const left = open.filter((note) => !dropped.has(note.id))
  return listGoneText(stayOf(left, fresh), open.length - left.length)
}

/**
 * Удалить список, а с ним — пункты `drop`: что записать. Тем временем отмеченное,
 * поставленное в план или к замыслу остаётся, сделанное не удаляется никогда. Связь
 * со списком у оставшихся цела: вернут список — вернутся в него и они.
 */
export function removeList(listId: string, fresh: readonly Note[], drop: readonly string[] = []): Note[] {
  const list = findList(listId, fresh)
  if (list === null) return []
  const items = openItems(listId, fresh).filter((note) => drop.includes(note.id) && isOnlyListed(note, fresh))
  return [list, ...items].map((note) => ({ ...note, deleted: true }))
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

/** Что легло в список и что не встало. */
export type Added = { notes: Note[]; skipped: string }

/**
 * Набранное — в список, по записям, какие лежат сейчас: `notes` — что записать.
 * Правило одно на экран списка и «Куда» на «Заметках» (Р-143).
 */
export function addToList(text: string, whole: boolean, listId: string, fresh: readonly Note[], today: DateStr): Added {
  const draft = listDraft(text, whole, listId, fresh)
  return { notes: captureForList(draft.add, today, listId), skipped: listSkippedText(draft) }
}

/** Можно ли отменить добавленное:все пункты те же, какими легли. Отметили или поправили — уже нельзя. */
export function addedStands(added: readonly Note[], notes: readonly Note[]): boolean {
  return added.length > 0 && added.every((note) => answerStands(note, notes.find((each) => each.id === note.id)))
}

/** «Отменить» — убрать только добавленное; что записать. Тем временем поправленное остаётся. */
export function undoAdded(added: readonly Note[], fresh: readonly Note[]): Note[] {
  return addedStands(added, fresh)
    ? fresh.filter((note) => added.some((each) => each.id === note.id)).map((note) => ({ ...note, deleted: true }))
    : []
}
