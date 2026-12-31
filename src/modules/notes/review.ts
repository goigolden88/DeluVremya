/**
 * Разбор в обзоре недели: висяки и «когда-нибудь» (Р-46), замыслы без
 * движения (Р-47), возврат мыслей (Р-49) — и то, что приходит на «Сегодня»:
 * мысль из прошлого (Р-126), вопрос недели о застрявшем (Р-128).
 *
 * Чистые функции, без React и без базы (02-Код, «Структура кода»).
 */

import {
  addDays,
  daysBetween,
  inPeriod,
  isDateStr,
  weekPeriod,
  weekStart,
  type DateStr,
  type Period,
} from '../../shared/core/dates.ts'
import { sortKeys } from '../../shared/core/layout.ts'
import type { Note } from '../../app/model.ts'
import { ageDays, compareNotes, dayOf, goalsOf, isList, isWaiting, listIdOf, listIds, tasksOfGoal, thoughtsOfGoal } from './inbox.ts'
import { withoutMain, withRemindAt, withSpan } from './plan.ts'

// ─── Пороги (Р-48) ─────────────────────────────────────────────────────────

/** Висяк — дело неразобранного не моложе стольких дней: «что висит месяц» (Р-46). */
export const STALE_DAYS = 30
/** Замысел без движения — ни одного дела и ни одной мысли за столько дней (Р-47, Р-102). */
export const GOAL_STILL_DAYS = 28
/** Пределы порога в настройках: от дня до года. */
export const MIN_THRESHOLD = 1
export const MAX_THRESHOLD = 365

/** Сколько висяков за один обзор: иначе он не уложится в десять минут (Р-46). */
export const STALE_BATCH = 5

// ─── Висяки и «когда-нибудь» (Р-46) ────────────────────────────────────────

/**
 * Может ли дело висеть: ждёт дня и не стоит в живом списке (Р-141). Дело замысла —
 * может, хотя в неразобранном его нет: двигается замысел — ещё не значит, что каждое
 * его дело нужно (Р-144). `lists` — `listIds`.
 */
function canHang(note: Note, lists: ReadonlySet<string>): boolean {
  const list = listIdOf(note)
  return note.kind === 'task' && isWaiting(note) && !(list !== null && lists.has(list))
}

/**
 * Висяки: дела без дня, чей возраст по `capturedOn` не меньше порога.
 * Старые первыми — они ждут дольше. Без даты возраста нет, и висяком такое
 * дело не станет (Р-08). Мысли не висят — у них возврат; замыслы — тоже (Р-31),
 * и пункты живого списка (Р-141).
 */
export function staleTasks(notes: readonly Note[], today: DateStr, days: number): Note[] {
  const lists = listIds(notes)
  return notes
    .filter((note) => canHang(note, lists) && (ageDays(note, today) ?? -1) >= days)
    .sort((a, b) => (a.capturedOn ?? '').localeCompare(b.capturedOn ?? '') || a.id.localeCompare(b.id))
}

/** «Когда-нибудь»: из неразобранного и из плана уходит, отметка главного, период и час напоминания снимаются. */
export function withSomeday(note: Note): Note {
  return { ...withRemindAt(withSpan(withoutMain(note), null), null), plannedFor: null, status: 'someday' }
}

/** «Вернуть» — обратно в неразобранное. */
export function fromSomeday(note: Note): Note {
  return { ...note, status: 'open' }
}

/** Отложенное на «когда-нибудь», в порядке экрана. Списка здесь нет, каким бы ни был его статус (Р-141). */
export function somedayOf(notes: readonly Note[]): Note[] {
  return notes.filter((note) => !note.deleted && note.status === 'someday' && !isList(note)).sort(compareNotes)
}

// ─── Замыслы без движения (Р-47) ───────────────────────────────────────────

export type StuckGoal = {
  goal: Note
  /**
   * Последнее движение: запись замысла, запись или выполнение его дела,
   * запись мысли о нём (Р-102). Null — дат нет.
   */
  since: DateStr | null
}

/**
 * Последнее движение замысла — `StuckGoal.since`. По нему же стоит «Дальше по замыслам»
 * на «Сегодня». `until` — смотреть не дальше этого дня: обзор прошлой недели.
 */
export function lastMove(goal: Note, notes: readonly Note[], until?: DateStr): DateStr | null {
  const dates = [
    goal.capturedOn,
    ...tasksOfGoal(goal.id, notes).flatMap((task) => [task.capturedOn, task.doneOn ?? null]),
    ...thoughtsOfGoal(goal.id, notes).map((thought) => thought.capturedOn),
  ]
  return dates.reduce<DateStr | null>((last, date) => {
    if (date === null || !isDateStr(date) || (until !== undefined && date > until)) return last
    return last === null || date > last ? date : last
  }, null)
}

/**
 * Открытые замыслы, у которых за `days` дней не было движения. Без единой
 * даты — тоже здесь: сказать, что двигался, нечем.
 */
export function stuckGoals(notes: readonly Note[], today: DateStr, days: number): StuckGoal[] {
  return goalsOf(notes).flatMap((goal) => {
    const since = lastMove(goal, notes)
    return since !== null && daysBetween(since, today) < days ? [] : [{ goal, since }]
  })
}

// ─── Возврат мыслей (Р-49) ─────────────────────────────────────────────────

/** Сколько недель назад смотреть: «месяц назад» и «три месяца назад». */
export const RECALL_WEEKS: readonly number[] = [4, 13]

export type Recall = { weeksAgo: number; period: Period; notes: Note[] }

/**
 * Мысли, записанные в ту же неделю столько-то недель назад. Неделя — любой
 * день недели обзора. Без даты в возврат не попадают (Р-08).
 */
export function recall(notes: readonly Note[], week: DateStr): Recall[] {
  const from = weekPeriod(week).from
  return RECALL_WEEKS.map((weeksAgo) => {
    const period = weekPeriod(addDays(from, -7 * weeksAgo))
    const found = notes
      .filter(
        (note) =>
          !note.deleted && note.kind === 'thought' && note.capturedOn !== null && inPeriod(note.capturedOn, period),
      )
      .sort((a, b) => (a.capturedOn ?? '').localeCompare(b.capturedOn ?? '') || a.id.localeCompare(b.id))
    return { weeksAgo, period, notes: found }
  })
}

// ─── Мысль из прошлого на «Сегодня» (Р-126) ────────────────────────────────

/** Через сколько недель мысль приходит на «Сегодня»: месяц, три месяца, год. */
export const PAST_WEEKS: readonly number[] = [4, 13, 52]
/** Сколько дней она держится: свой день и следующие. */
export const PAST_DAYS = 3

export type PastThought = { note: Note; day: DateStr; weeksAgo: number }

/**
 * Мысли, чей срок пришёл сегодня или на днях, в порядке показа: первой та,
 * чей день точно сегодня, среди равных — самая давняя, внутри дня — по `id`.
 * Только из записей и дня: на двух устройствах ответ один, хранить нечего.
 * Дела, замыслы, удалённое, отброшенное и мысли без читаемой даты — мимо.
 */
export function pastThoughts(notes: readonly Note[], today: DateStr): PastThought[] {
  return notes
    .flatMap((note) => {
      const day = dayOf(note)
      if (day === null || note.deleted || note.kind !== 'thought' || note.status === 'dropped') return []
      const age = daysBetween(day, today)
      const weeksAgo = PAST_WEEKS.find((weeks) => age >= weeks * 7 && age < weeks * 7 + PAST_DAYS)
      return weeksAgo === undefined ? [] : [{ note, day, weeksAgo, late: age > weeksAgo * 7 }]
    })
    .sort((a, b) => Number(a.late) - Number(b.late) || a.day.localeCompare(b.day) || a.note.id.localeCompare(b.note.id))
    .map(({ note, day, weeksAgo }) => ({ note, day, weeksAgo }))
}

/** Какая по счёту показана: выбранная «Ещё», а нет её в списке — первая. */
export function pastIndex(list: readonly PastThought[], picked: string | null): number {
  return Math.max(0, list.findIndex((each) => each.note.id === picked))
}

// ─── Вопрос недели о застрявшем (Р-128) ────────────────────────────────────

/** О спрошенном снова — не раньше чем через столько недель, даже если ответа не было. */
export const ASK_AGAIN_WEEKS = 8

/** Ключ в `settings`: о чём уже спросили, у каждого устройства своё. */
export const STUCK_KEY = 'stuckQuestion'

export type StuckMemory = {
  /** Понедельник недели, в которую спросили. Null — ещё не спрашивали. */
  week: DateStr | null
  /** О чём спросили в ту неделю. */
  id: string | null
  answered: boolean
  /** Всё спрошенное за последние `ASK_AGAIN_WEEKS` недель, вместе с нынешним, и в какой день. */
  asked: { id: string; day: DateStr }[]
}

export const NO_STUCK: StuckMemory = { week: null, id: null, answered: false, asked: [] }

function isId(value: unknown): value is string {
  return typeof value === 'string' && value !== ''
}

function isAsked(value: unknown): value is { id: string; day: DateStr } {
  const { id, day } = (value ?? {}) as { id?: unknown; day?: unknown }
  return isId(id) && typeof day === 'string' && isDateStr(day)
}

/** Память из настройки. Кривая читается как пустая, а не роняет экран. */
export function parseStuck(value: unknown): StuckMemory {
  const { week, id, answered, asked } = (value ?? {}) as Record<string, unknown>
  if (typeof week !== 'string' || !isDateStr(week) || weekStart(week) !== week) return NO_STUCK
  if (!isId(id) || typeof answered !== 'boolean' || !Array.isArray(asked) || !asked.every(isAsked)) return NO_STUCK
  return { week, id, answered, asked: asked.map((each) => ({ id: each.id, day: each.day })) }
}

/** Застрявшее: дело — с какого дня лежит, замысел — когда двигался. Null — дат у замысла нет. */
export type Stuck = { kind: 'task' | 'goal'; note: Note; since: DateStr | null }

/** Дела и замыслы вместе, самые давние первыми; без единой даты — раньше всех, равные — по `id`. */
function stuckList(notes: readonly Note[], today: DateStr, limits: { stale: number; goal: number }): Stuck[] {
  const tasks = staleTasks(notes, today, limits.stale).map((note): Stuck => ({ kind: 'task', note, since: note.capturedOn }))
  const goals = stuckGoals(notes, today, limits.goal).map(({ goal, since }): Stuck => ({ kind: 'goal', note: goal, since }))
  return [...tasks, ...goals].sort(
    (a, b) => (a.since ?? '').localeCompare(b.since ?? '') || a.note.id.localeCompare(b.note.id),
  )
}

function askedLately({ day }: { day: DateStr }, today: DateStr): boolean {
  return daysBetween(day, today) < ASK_AGAIN_WEEKS * 7
}

/**
 * О чём спросить на этой неделе — одно, самое давнее из списков обзора
 * (Р-46, Р-47). Уже спросили — до конца недели то же самое; ответили или
 * разобрали в другом месте — ничего, новый вопрос не встаёт.
 */
export function stuckQuestion(
  notes: readonly Note[],
  today: DateStr,
  limits: { stale: number; goal: number },
  memory: StuckMemory,
): Stuck | null {
  const list = stuckList(notes, today, limits)
  if (memory.week === weekStart(today)) {
    return memory.answered ? null : (list.find(({ note }) => note.id === memory.id) ?? null)
  }
  const lately = new Set(memory.asked.filter((each) => askedLately(each, today)).map(({ id }) => id))
  return list.find(({ note }) => !lately.has(note.id)) ?? null
}

/** Вопрос показан: запомнить его и забыть давние. Уже запомнен — та же память. */
export function withAsked(memory: StuckMemory, id: string, today: DateStr): StuckMemory {
  const week = weekStart(today)
  if (memory.week === week && memory.id === id) return memory
  const lately = memory.asked.filter((each) => each.id !== id && askedLately(each, today))
  return { week, id, answered: false, asked: [...lately, { id, day: today }] }
}

/** Лежит ли запись по-прежнему: дело — без дня и не в списке, замысел — в работе. `lists` — `listIds`. */
export function stillStuck({ kind }: Stuck, note: Note, lists: ReadonlySet<string>): boolean {
  return kind === 'goal' ? goalsOf([note]).length > 0 : canHang(note, lists)
}

/**
 * Можно ли отменить ответ: запись та же, что он оставил. Правили позже —
 * нельзя: вернулась бы старая копия и стёрла свежее. Запись старше ответа —
 * экран ещё не перечитал её, это не правка.
 */
export function answerStands(after: Note, now: Note | undefined): boolean {
  if (now === undefined) return false
  return now.updatedAt < after.updatedAt || JSON.stringify(sortKeys(now)) === JSON.stringify(sortKeys(after))
}
