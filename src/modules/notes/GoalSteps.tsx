import { useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import type { DateStr } from '../../shared/core/dates.ts'
import { Fold } from '../../shared/ui/Fold.tsx'
import { db } from '../../app/core.ts'
import type { Note } from '../../app/model.ts'
import { SETTLE_MS, useSettled } from '../../ui/useSettled.ts'
import { goalLink, goalTitle } from './goal.ts'
import { goalSteps, heldSteps, takeToday, type GoalStep, type HeldStep } from './goalSteps.ts'
import { goalsOf } from './inbox.ts'
import { DONE_LABELS, GOAL_STEPS_TITLE, planDayText, shortText } from './labels.ts'
import { withPlan } from './plan.ts'

function describe(error: unknown): string {
  return error instanceof Error ? error.message : 'Неизвестная ошибка'
}

/**
 * «Дальше по замыслам» под планом (Р-140): дело «дальше» не больше чем трёх
 * замыслов, «В план» — одним касанием. До первого касания строки считаются
 * заново, после — стоят на своих местах, пока не ушли с экрана: другой замысел
 * под палец не встаёт. Не из чего выбрать — нет и блока.
 *
 * `touching` — сделать, спросив, если у этого дела раскрыта карточка с набранным (Р-132).
 */
export function GoalSteps({
  notes,
  today,
  touching,
}: {
  notes: readonly Note[]
  today: DateStr
  touching: (ids: readonly string[], go: () => void) => void
}) {
  const [held, setHeld] = useState<readonly HeldStep[] | null>(null)
  const [error, setError] = useState('')
  const { settling, act } = useSettled()
  /** Нажатая строка и где она была: план над ней растёт, и страница прокручивается следом. */
  const pinned = useRef<{ row: Element; top: number; until: number } | null>(null)

  // Без зависимостей: план и отклик дорисовываются разными проходами.
  useLayoutEffect(() => {
    const pin = pinned.current
    if (pin === null) return
    if (!pin.row.isConnected || performance.now() > pin.until) {
      pinned.current = null
      return
    }
    const shift = pin.row.getBoundingClientRect().top - pin.top
    if (Math.abs(shift) >= 1) window.scrollBy(0, shift)
  })

  const steps = held === null ? goalSteps(notes, today) : heldSteps(held, notes, today)
  if (steps.length === 0) return null
  const total = goalsOf(notes).length

  /** Поставить или вернуть. Места строк запоминаются до записи: перечитанный план их уже не переставит. */
  function change({ goal, task }: GoalStep, button: Element, edit: (fresh: Note) => Note | null) {
    return act(async () => {
      const row = button.closest('li')
      if (row) pinned.current = { row, top: row.getBoundingClientRect().top, until: Number.POSITIVE_INFINITY }
      setError('')
      const places = held ?? steps.map((step) => ({ goalId: step.goal.id, taskId: null }))
      setHeld(places.map((place) => (place.goalId === goal.id ? { ...place, taskId: task.id } : place)))
      try {
        await db.update('notes', task.id, edit)
      } catch (failure) {
        setError(describe(failure))
      } finally {
        if (pinned.current) pinned.current.until = performance.now() + SETTLE_MS
      }
    })
  }

  return (
    <Fold id="today:goal-steps" title={GOAL_STEPS_TITLE} summary={steps.length}>
      <ul className="plain">
        {steps.map((step) => {
          const { goal, task, put } = step
          return (
            <li key={goal.id} className="plan-item goal-step">
              <div className="plan-item__row goal-row">
                <span className="pick-row__main">
                  <span className="pick-row__text">{task.text}</span>
                  <Link className="note__meta goal-step__goal" to={goalLink(goal.id)}>
                    {goalTitle(goal)}
                  </Link>
                </span>
                {!put && (
                  <button
                    type="button"
                    className="preset goal-row__btn"
                    aria-label={`В план на сегодня: ${shortText(task.text)}`}
                    onClick={(event) => void change(step, event.currentTarget, (fresh) => takeToday(fresh, today))}
                  >
                    В план
                  </button>
                )}
              </div>
              {put && (
                <p className="added goal-reply">
                  <span>{task.status === 'done' ? DONE_LABELS.task : `В плане на ${planDayText(task, today)}`}</span>
                  {task.status === 'open' && (
                    <button
                      type="button"
                      className="link-btn"
                      aria-label={`Отменить: ${shortText(task.text)}`}
                      onClick={(event) => {
                        const button = event.currentTarget
                        // Второе касание двойного не слушается — и не спрашивает.
                        if (settling()) return
                        touching([task.id], () => void change(step, button, (fresh) => withPlan(fresh, null)))
                      }}
                    >
                      Отменить
                    </button>
                  )}
                </p>
              )}
            </li>
          )
        })}
      </ul>
      {error && <p className="error">Не записалось: {error}</p>}
      {total > steps.length && (
        <Link className="goal-steps__all" to="/inbox">
          Все · {total}
        </Link>
      )}
    </Fold>
  )
}
