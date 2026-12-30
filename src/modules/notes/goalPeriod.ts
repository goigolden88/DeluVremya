/**
 * Сделанное за промежуток дней — блоки «Замыслы», «Списки» и «Без замысла» обзора
 * недели и итогов месяца (Р-104, Р-145): что сделано — названиями, — и какие замыслы
 * стояли.
 *
 * Сделано дело — по `doneOn`, записано дело или мысль — по `capturedOn`,
 * достигнут — замысел с `status: 'done'` и `doneOn` в промежутке. Дела
 * и мысли — живые и не отброшенные, как в счёте у замысла (Р-102). Запись
 * без даты в счёт не идёт, и это названо числом.
 *
 * Время замысла — минуты, записанные из его дел (Р-150): их по ссылкам дел
 * приносит экран, про учёт модуль не знает. По категории не угадывается ничего.
 *
 * Дело с замыслом и списком стоит в обоих блоках, поэтому общей суммы здесь нет.
 *
 * Промежуток, а не неделя: тот же расчёт у недели и у месяца (как Р-52).
 * Чистые функции, без React и без базы (02-Код, «Структура кода»).
 */

import { inPeriod, isDateStr, type DateStr, type Period } from '../../shared/core/dates.ts'
import type { Note } from '../../app/model.ts'
import { clearedIdOf, goalOf, isGoal, listIdOf, noteRef, tasksOfGoal, thoughtsOfGoal } from './inbox.ts'
import { goalTitle, SLOT_ORDER } from './goal.ts'
import { listsOf } from './list.ts'
import { patternIdOf } from './repeat.ts'
import { lastMove } from './review.ts'

/** Строка сделанного: дело — или все сделанные пункты одного повтора. */
export type DoneLine = {
  id: string
  /** Текст дела; у повтора — последнего сделанного пункта. */
  text: string
  times: number
  /** Когда сделано; у повтора — в последний раз. */
  day: DateStr
}

/** Сделанное: сколько дел — пункт повтора тоже дело — и строками, свежие сверху. */
export type Done = { count: number; lines: DoneLine[] }

/** Минуты, записанные из дел, по ссылке дела — `noteRef`. */
export type Spent = ReadonlyMap<string, number>

/** Время замысла — с основанием: «2 ч 30 мин по 3 делам из 5». */
export type GoalTime = {
  minutes: number
  /** Дел, по которым время есть. */
  timed: number
  /** Дел сделанных или с временем: из скольких оно могло быть. */
  tasks: number
}

/** Движение одного замысла за промежуток. */
export type GoalMove = {
  goal: Note
  /** Сделанные дела: `doneOn` в промежутке. */
  done: Done
  /** Дел записано: `capturedOn` в промежутке. */
  tasks: number
  /** Мыслей записано: `capturedOn` в промежутке. */
  thoughts: number
  /** Время его дел в промежутке. Null — не записано: о нём ни слова. */
  time: GoalTime | null
  /** Замысел достигнут в промежутке. */
  reached: boolean
}

/** Замысел в работе, который за промежуток не двигался. */
export type StillGoal = {
  goal: Note
  /** Последнее движение — не позже конца промежутка. Null — дат нет. */
  since: DateStr | null
}

export type GoalsPeriod = {
  /** Замыслов всего — живых, в любом состоянии. Ноль — блока нет. */
  goals: number
  /** Замыслы с движением: больше движения — выше, при равном — по названию; те, где только время, — последними. */
  moves: GoalMove[]
  /** Замыслы в работе без движения: недавно двигавшиеся первыми, поровну — по названию. */
  still: StillGoal[]
  /** Записей замыслов без даты: дат записи или выполнения нет — в счёт не идут. */
  undated: number
}

const dated = (day: string | null | undefined): boolean => typeof day === 'string' && isDateStr(day)
const within = (day: string | null | undefined, period: Period): boolean => typeof day === 'string' && inPeriod(day, period)

/** Сделанные из `tasks` в промежутке; пункты одного повтора — одной строкой, на месте последнего. */
function doneOf(tasks: readonly Note[], period: Period): Done {
  const lines = new Map<string, DoneLine>()
  const done = tasks.filter((task) => task.status === 'done' && within(task.doneOn, period)).sort(SLOT_ORDER.done)
  for (const task of done) {
    const key = patternIdOf(task) ?? task.id
    const line = lines.get(key)
    if (line) line.times += 1
    else lines.set(key, { id: task.id, text: task.text, times: 1, day: task.doneOn ?? period.to })
  }
  return { count: done.length, lines: [...lines.values()] }
}

/**
 * Время по делам одного замысла; `period` — null, если за всё время. `spent` — минуты
 * за тот же промежуток.
 */
export function goalTime(tasks: readonly Note[], spent: Spent, period: Period | null = null): GoalTime | null {
  const time: GoalTime = { minutes: 0, timed: 0, tasks: 0 }
  for (const task of tasks) {
    const minutes = spent.get(noteRef(task.id)) ?? 0
    const done = task.status === 'done' && (period === null || within(task.doneOn, period))
    if (minutes > 0) time.timed += 1
    if (minutes > 0 || done) time.tasks += 1
    time.minutes += minutes
  }
  return time.timed > 0 ? time : null
}

/** Сколько всего сдвинулось — для порядка строк. Время сюда не входит: с делами его не сложить. */
const weight = (move: GoalMove) => move.done.count + move.tasks + move.thoughts + (move.reached ? 1 : 0)

const byTitle = (a: { goal: Note }, b: { goal: Note }) =>
  goalTitle(a.goal).localeCompare(goalTitle(b.goal), 'ru') || a.goal.id.localeCompare(b.goal.id)

/** `spent` — минуты, записанные из дел в те же дни. */
export function goalsPeriod(notes: readonly Note[], period: Period, spent: Spent = new Map()): GoalsPeriod {
  const goals = notes.filter(isGoal)
  let undated = 0
  const moves: GoalMove[] = []
  const still: StillGoal[] = []

  for (const goal of goals) {
    const tasks = tasksOfGoal(goal.id, notes)
    const thoughts = thoughtsOfGoal(goal.id, notes)
    // Сделанное дело без дня выполнения или запись без дня записи — дата неизвестна.
    undated += [...tasks, ...thoughts].filter(
      (note) => !dated(note.capturedOn) || (note.status === 'done' && !dated(note.doneOn)),
    ).length

    const move: GoalMove = {
      goal,
      done: doneOf(tasks, period),
      tasks: tasks.filter((task) => within(task.capturedOn, period)).length,
      thoughts: thoughts.filter((thought) => within(thought.capturedOn, period)).length,
      time: goalTime(tasks, spent, period),
      reached: goal.status === 'done' && within(goal.doneOn, period),
    }
    if (weight(move) > 0 || move.time !== null) moves.push(move)
    else if (goal.status === 'open') {
      const since = lastMove(goal, notes, period.to)
      // Все даты позже промежутка — тогда замысла ещё не было, и стоять он не мог.
      if (since !== null || lastMove(goal, notes) === null) still.push({ goal, since })
    }
  }

  moves.sort((a, b) => weight(b) - weight(a) || byTitle(a, b))
  still.sort((a, b) => (b.since ?? '').localeCompare(a.since ?? '') || byTitle(a, b))
  return { goals: goals.length, moves, still, undated }
}

// ─── Списки и без замысла (Р-145) ──────────────────────────────────────────

/** Сделанное дело; образец повтора — правило, а не дело. */
const isDoneTask = (note: Note) =>
  !note.deleted && note.kind === 'task' && note.status === 'done' && note.repeat === undefined

/** Список сделанного — и тот, из которого его потом убрали (Р-142). */
const doneListId = (note: Note) => listIdOf(note) ?? clearedIdOf(note)

/** `left` — сколько в списке открытого сейчас, а не в конце промежутка. */
export type ListMove = { list: Note; done: number; left: number }

/** `undated` — сделанных без дня выполнения: в счёт не идут. */
export type ListsPeriod = { moves: ListMove[]; undated: number }

/** Живые списки, где за промежуток что-то сделано, по алфавиту. */
export function listsPeriod(notes: readonly Note[], period: Period): ListsPeriod {
  const done = notes.filter(isDoneTask)
  let undated = 0
  const moves = listsOf(notes).flatMap(({ list, open }): ListMove[] => {
    const own = done.filter((note) => doneListId(note) === list.id)
    undated += own.filter((note) => !dated(note.doneOn)).length
    const { count } = doneOf(own, period)
    return count > 0 ? [{ list, done: count, left: open }] : []
  })
  return { moves, undated }
}

/** Сделанное без живого замысла и без живого списка. `undated` — как у списков. */
export function loosePeriod(notes: readonly Note[], period: Period): Done & { undated: number } {
  const lists = new Set(listsOf(notes).map(({ list }) => list.id))
  const loose = notes.filter(
    (note) => isDoneTask(note) && goalOf(note, notes) === null && !lists.has(doneListId(note) ?? ''),
  )
  return { ...doneOf(loose, period), undated: loose.filter((note) => !dated(note.doneOn)).length }
}
