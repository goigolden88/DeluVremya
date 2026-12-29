/**
 * Дела замыслов на «Сегодня» (Р-140): «Дальше по замыслам» — одно дело не больше
 * чем трёх замыслов, — и откуда взять дело в план: из замыслов, из списков (Р-143)
 * и из неразобранного.
 *
 * Что у замысла «дальше», решает его экран (`goalBoard`): второго правила нет.
 *
 * Чистые функции, без React и без базы.
 */

import type { DateStr } from '../../shared/core/dates.ts'
import type { Note } from '../../app/model.ts'
import { findGoal, goalBoard, goalTitle } from './goal.ts'
import { goalIdOf, goalsOf, inboxOf, isWaiting } from './inbox.ts'
import { listBoard, listsOf } from './list.ts'
import { dayPlan, withPlan } from './plan.ts'
import { lastMove } from './review.ts'

/** Сколько замыслов в блоке: больше — и он стал бы вторым планом. */
export const GOAL_STEPS = 3

/** Дело «дальше», если его можно поставить в план. Null — дел нет или все уже в плане, и просроченные тоже. */
function stepOf(goal: Note, notes: readonly Note[], today: DateStr): Note | null {
  const { next } = goalBoard(goal, notes, today)
  return next !== null && next.plannedFor === null ? next : null
}

/** Строка блока. `put` — дело поставлено в план отсюда, и строка ждёт ухода с экрана. */
export type GoalStep = { goal: Note; task: Note; put: boolean }

/**
 * Какие замыслы и по какому делу. Сначала те, у кого в сегодняшнем плане дела ещё
 * нет — сделанное тоже дело; среди них — с более поздним движением; поровну — по
 * названию, а оно одно — по `id`. Язык сравнения назван: на двух устройствах порядок один.
 */
export function goalSteps(notes: readonly Note[], today: DateStr): GoalStep[] {
  const inPlan = new Set(dayPlan(notes, today).all.map(goalIdOf))
  return goalsOf(notes)
    .flatMap((goal) => {
      const task = stepOf(goal, notes, today)
      return task === null ? [] : [{ goal, task, busy: inPlan.has(goal.id), moved: lastMove(goal, notes) ?? '' }]
    })
    .sort(
      (a, b) =>
        Number(a.busy) - Number(b.busy) ||
        b.moved.localeCompare(a.moved) ||
        goalTitle(a.goal).localeCompare(goalTitle(b.goal), 'ru') ||
        a.goal.id.localeCompare(b.goal.id),
    )
    .slice(0, GOAL_STEPS)
    .map(({ goal, task }) => ({ goal, task, put: false }))
}

/**
 * «В план» и «+»: дело — на сегодня. Null — тем временем в другом окне его поставили
 * на свой день, сделали или переделали в мысль: чужое решение не переставляется.
 * Пункт списка — такое же дело: у замысла он бывает «дальше» (Р-141).
 */
export function takeToday(fresh: Note, today: DateStr): Note | null {
  return fresh.kind === 'task' && isWaiting(fresh) ? withPlan(fresh, today) : null
}

/** Место в блоке после первого «В план»: чей замысел и что с него поставлено отсюда. */
export type HeldStep = { goalId: string; taskId: string | null }

/**
 * Строки на своих местах: поставленное стоит, пока оно в сегодняшнем плане, — и
 * сделанное; вернули или унесли — на том же месте снова «дальше» этого замысла.
 * Другой замысел на освободившееся место не встаёт.
 */
export function heldSteps(held: readonly HeldStep[], notes: readonly Note[], today: DateStr): GoalStep[] {
  const planned = dayPlan(notes, today).all
  return held.flatMap(({ goalId, taskId }): GoalStep[] => {
    const goal = findGoal(goalId, notes)
    if (goal === null) return []
    const put = planned.find((task) => task.id === taskId)
    if (put) return [{ goal, task: put, put: true }]
    const task = stepOf(goal, notes, today)
    return task === null ? [] : [{ goal, task, put: false }]
  })
}

// ─── Откуда взять дело в план ──────────────────────────────────────────────

export type GoalTasks = { goal: Note; tasks: Note[] }

/** Дела не в плане по замыслам в работе — в порядке «Заметок», внутри — как на экране замысла, «дальше» первым. */
export function tasksFromGoals(notes: readonly Note[], today: DateStr): GoalTasks[] {
  return goalsOf(notes).flatMap((goal) => {
    const { next, tasks } = goalBoard(goal, notes, today)
    const free = [...(next ? [next] : []), ...tasks].filter((task) => task.plannedFor === null)
    return free.length === 0 ? [] : [{ goal, tasks: free }]
  })
}

export type ListTasks = { list: Note; tasks: Note[] }

/**
 * Открытые пункты не в плане по спискам (Р-143): списки — по алфавиту, внутри — как
 * на экране списка. Дело замысла стоит и здесь, и в `tasksFromGoals`.
 */
export function tasksFromLists(notes: readonly Note[]): ListTasks[] {
  return listsOf(notes).flatMap(({ list }) => {
    const tasks = listBoard(list.id, notes).open.filter((task) => task.plannedFor === null)
    return tasks.length === 0 ? [] : [{ list, tasks }]
  })
}

/** Дела неразобранного без замысла в работе: остальные — в `tasksFromGoals` и `tasksFromLists`. */
export function tasksFromUnsorted(notes: readonly Note[]): Note[] {
  const active = new Set<string | null>(goalsOf(notes).map((goal) => goal.id))
  return inboxOf(notes).filter((note) => note.kind === 'task' && !active.has(goalIdOf(note)))
}
