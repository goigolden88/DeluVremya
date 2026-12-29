/**
 * Экран замысла (Р-103, Р-139): название и видение, что делать дальше,
 * его дела и мысли по спискам.
 *
 * Видение — тот же `text`: первая строка — название, остальное — видение.
 * Модель не растёт, старые замыслы читаются как есть.
 *
 * Чистые функции, без React и без базы.
 */

import { isDateStr, type DateStr } from '../../shared/core/dates.ts'
import type { Note, NoteKind } from '../../app/model.ts'
import { stateParts } from './feed.ts'
import {
  captureNote,
  compareNotes,
  dayOf,
  goalIdOf,
  goalOf,
  isGoal,
  listIdOf,
  matchesQuery,
  reopen,
  tasksOfGoal,
  thoughtsOfGoal,
  withGoal,
  withKind,
  withList,
} from './inbox.ts'
import { firstLine, KIND_NAMES, planDayText } from './labels.ts'
import { isOverdue, withPlan } from './plan.ts'
import { patternsOf } from './repeat.ts'

/** Адрес экрана замысла. */
export function goalLink(id: string): string {
  return `/goal/${encodeURIComponent(id)}`
}

/** Замысел по id: живая запись вида «замысел», в работе или достигнутая. Null — не найден. */
export function findGoal(id: string, notes: readonly Note[]): Note | null {
  return notes.find((note) => note.id === id && isGoal(note)) ?? null
}

/** Название — первая строка текста. */
export function goalTitle(goal: Note): string {
  return firstLine(goal.text).trim()
}

/** Видение — всё после первой строки. Пустая строка — видения не записано. */
export function goalVision(goal: Note): string {
  return goal.text.split('\n').slice(1).join('\n').trim()
}

// ─── Раскладка экрана (Р-139) ──────────────────────────────────────────────

/** Выбранное «дальше» — строкой в `refs` самого замысла, одной на замысел. */
const NEXT_REF = 'next:'

/** id дела, выбранного кнопкой «Сделать следующим». Null — не выбирали. */
export function nextIdOf(goal: Note): string | null {
  const ref = goal.refs?.find((each) => each.startsWith(NEXT_REF))
  return ref === undefined ? null : ref.slice(NEXT_REF.length)
}

/** «Сделать следующим»: прежний выбор заменяется, другие связи не трогаются. */
export function withNext(goal: Note, taskId: string): Note {
  const others = (goal.refs ?? []).filter((each) => !each.startsWith(NEXT_REF))
  return { ...goal, refs: [...others, `${NEXT_REF}${taskId}`] }
}

/** Списки экрана замысла. */
export type GoalSlot = 'tasks' | 'thoughts' | 'done' | 'someday'

/** В каком списке стоит запись замысла. Отложенное — одно на дела и мысли. */
export function slotOf(note: Note): GoalSlot {
  if (note.status === 'someday') return 'someday'
  if (note.kind !== 'task') return 'thoughts'
  return note.status === 'done' ? 'done' : 'tasks'
}

/** Очередь дел: по дню записи, старые первыми, внутри дня — по `id`; без даты — после всех. */
function byAge(a: Note, b: Note): number {
  const first = dayOf(a)
  const second = dayOf(b)
  if (first === second) return a.id.localeCompare(b.id)
  if (first === null) return 1
  if (second === null) return -1
  return first.localeCompare(second)
}

/** День, если он читается; иначе — пусто. */
const readable = (day: string | null | undefined) => (day && isDateStr(day) ? day : '')

/** Сделанное: свежие сверху; в одном дне — что отметили позже; без дня — внизу. */
function byDoneDay(a: Note, b: Note): number {
  return (
    readable(b.doneOn).localeCompare(readable(a.doneOn)) ||
    b.updatedAt.localeCompare(a.updatedAt) ||
    b.id.localeCompare(a.id)
  )
}

/** Порядок каждого списка. */
export const SLOT_ORDER: Record<GoalSlot, (a: Note, b: Note) => number> = {
  tasks: byAge,
  thoughts: compareNotes,
  done: byDoneDay,
  someday: compareNotes,
}

/**
 * Что делать дальше: выбранное рукой, иначе самое давнее открытое дело не в плане.
 * Все в плане — ближайшее с сегодняшнего дня; просроченное — только если других нет
 * (Р-140). Выбор, который не годится, — сделан, отложен, в плане, у другого
 * замысла — просто молчит: вернётся дело — вернётся и он.
 */
function nextOf(goal: Note, open: readonly Note[], today: DateStr): Note | null {
  if (goal.status !== 'open') return null
  const free = open.filter((task) => task.plannedFor === null)
  const chosen = nextIdOf(goal)
  const next = free.find((task) => task.id === chosen) ?? free[0]
  if (next) return next
  const day = (task: Note) => {
    // Кривой день — после всех: какой он, не сказать.
    const from = readable(task.plannedFor) || '9999-12-31'
    // Период уже идёт — дело стоит и сегодня.
    return from < today && !isOverdue(task, today) ? today : from
  }
  const late = (task: Note) => Number(isOverdue(task, today))
  return [...open].sort((a, b) => late(a) - late(b) || day(a).localeCompare(day(b)) || byAge(a, b))[0] ?? null
}

export type GoalBoard = {
  /** Дело «дальше»; в плане оно, только когда в плане все. Null — открытых нет или замысел достигнут. */
  next: Note | null
  /** Открытые дела, кроме «дальше», — и те, что в плане. */
  tasks: Note[]
  /** Образцы повторов: не дела и «дальше» не бывают — названы строкой (Р-107). */
  repeats: Note[]
  thoughts: Note[]
  done: Note[]
  someday: Note[]
  /** Сколько дел не закрыто, вместе с «дальше». */
  left: number
}

/** Записи замысла по спискам экрана. Отброшенных нет — как в счёте у замысла. */
export function goalBoard(goal: Note, notes: readonly Note[], today: DateStr): GoalBoard {
  const own = [...tasksOfGoal(goal.id, notes), ...thoughtsOfGoal(goal.id, notes)]
  const list = (slot: GoalSlot) => own.filter((note) => slotOf(note) === slot).sort(SLOT_ORDER[slot])
  const open = list('tasks')
  const next = nextOf(goal, open, today)
  return {
    next,
    tasks: open.filter((task) => task !== next),
    repeats: patternsOf(notes)
      .filter((note) => goalIdOf(note) === goal.id)
      .sort(byAge),
    thoughts: list('thoughts'),
    done: list('done'),
    someday: list('someday'),
    left: open.length,
  }
}

// ─── Отклик с «Отменить» ───────────────────────────────────────────────────

/**
 * Последнее сделанное на экране замысла: дело поставили в план, отметили — или
 * запись ушла со своего места: откреплена, стала другим видом.
 */
export type GoalReply = {
  act: 'planned' | 'done' | 'moved'
  /** Запись, какой она стояла: по ней — место строки. */
  before: Note
  after: Note
  /** Было «дальше»: отклик — под «Дальше», а не в списке. */
  next: boolean
}

export function replyText({ act, after }: GoalReply, goalId: string, today: DateStr): string {
  if (act === 'planned') return `В плане на ${planDayText(after, today)}`
  if (act === 'done') return 'Сделано'
  if (goalIdOf(after) !== goalId && after.kind !== 'goal') return 'Откреплено'
  return `Теперь ${KIND_NAMES[after.kind].toLowerCase()}`
}

/**
 * Есть ли ещё что отменять: запись могли тем временем удалить, вернуть или
 * поставить в план — отсюда или с другого устройства. Откреплённую правят
 * на других экранах, и её день «Отменить» не мешает.
 */
export function replyStands({ after }: GoalReply, now: Note | undefined, goalId: string): boolean {
  if (!now || now.deleted) return false
  if (now.kind !== after.kind || now.status !== after.status || goalIdOf(now) !== goalIdOf(after)) return false
  return goalIdOf(after) !== goalId || now.plannedFor === after.plannedFor
}

/** «Отменить» — поверх записи, какая лежит сейчас. */
export function undoReply({ act, before }: GoalReply, fresh: Note, goalId: string): Note {
  if (act === 'planned') {
    // Просроченное возвращается на свой день — вместе с периодом, «главным» и местом в дне.
    const { plannedFor, plannedTo, main, order } = before
    return {
      ...withPlan(fresh, plannedFor),
      ...(plannedTo !== undefined && { plannedTo }),
      ...(main !== undefined && { main }),
      ...(order !== undefined && { order }),
    }
  }
  // «Сделано» бывает и у отложенного: возвращается туда, где стояло.
  if (act === 'done') return { ...reopen(fresh), status: before.status }
  return movedBack(before, fresh, goalId)
}

/** Прежний вид — а с ним и то, что смена вида сняла: замысел и список (Р-141). */
export function movedBack(before: Note, fresh: Note, goalId: string | null = goalIdOf(before)): Note {
  return withList(withGoal(withKind(fresh, before.kind), goalId), listIdOf(before))
}

// ─── Подписи и захват ──────────────────────────────────────────────────────

/**
 * Подпись строки выбора: «дело · открыто», «дело · в плане на 15.10», «мысль».
 * День записи стоит в строке отдельно.
 */
export function entryDetail(note: Note): string {
  const parts = stateParts(note)
  if (note.kind === 'task' && note.status === 'open' && note.plannedFor === null) parts.push('открыто')
  return parts.join(' · ')
}

/**
 * Запись с экрана замысла: как с «Заметок» — во входящие, сегодняшним
 * днём, — и сразу к замыслу. Null — текста нет.
 */
export function captureForGoal(text: string, today: DateStr, kind: NoteKind, goalId: string): Note | null {
  const draft = captureNote(text, today, kind)
  return draft === null ? null : withGoal(draft, goalId)
}

// ─── Выбор замысла в карточке ──────────────────────────────────────────────

/** Замысел записи и то, из чего он выбирается: карточка на «Заметках» и карточка пункта плана. */
export type GoalPick = {
  /** Что стоит в выборе. Null — без замысла: не отнесена, замысел удалён или переделан в другой вид. */
  goal: Note | null
  /** Пусто — выбирать не из чего, поля нет. */
  choices: readonly Note[]
}

/**
 * К замыслу относятся дело и мысль (Р-31, Р-102); замысел к замыслу — нет.
 * `goals` — замыслы в работе. Достигнутый среди них не стоит, но у своей
 * записи остаётся в выборе: сам собой он не снимается.
 */
export function goalPick(note: Note, goals: readonly Note[], notes: readonly Note[]): GoalPick {
  if (note.kind === 'goal') return { goal: null, choices: [] }
  const goal = goalOf(note, notes)
  return { goal, choices: goal && !goals.some((each) => each.id === goal.id) ? [goal, ...goals] : goals }
}

// ─── «Прикрепить» и «Открепить» ────────────────────────────────────────────

/**
 * Что можно прикрепить к замыслу: открытые дела и мысли — и в плане тоже, —
 * кроме уже его. Сделанное и отброшенное не берётся; замысел к замыслу
 * не относится (Р-31). Порядок — как на «Заметках».
 */
export function attachable(goalId: string, notes: readonly Note[]): Note[] {
  return notes
    .filter(
      (note) => !note.deleted && note.kind !== 'goal' && note.status === 'open' && goalIdOf(note) !== goalId,
    )
    .sort(compareNotes)
}

/** Поиск в выборе — как на «Заметках»: название замысла записи тоже ищется. */
export function findAttachable(candidates: readonly Note[], words: readonly string[], notes: readonly Note[]): Note[] {
  return candidates.filter((note) => matchesQuery(note, words, goalOf(note, notes)?.text))
}

/**
 * Подпись строки в выборе: вид и состояние, и к какому замыслу запись относится
 * сейчас — выбор её переведёт: одна запись — один замысел (Р-31, Р-102).
 */
export function attachDetail(note: Note, notes: readonly Note[]): string {
  const goal = goalOf(note, notes)
  const detail = entryDetail(note)
  return goal === null ? detail : `${detail} · сейчас к «${goalTitle(goal)}»`
}
