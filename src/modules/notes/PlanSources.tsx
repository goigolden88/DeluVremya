import { useState } from 'react'
import type { DateStr } from '../../shared/core/dates.ts'
import type { Note } from '../../app/model.ts'
import { useSettled } from '../../ui/useSettled.ts'
import { goalTitle } from './goal.ts'
import type { GoalTasks } from './goalSteps.ts'
import { capturedText, FROM_GOALS_TITLE, FROM_UNSORTED_TITLE, shortText } from './labels.ts'

type Source = 'goals' | 'unsorted'

/**
 * Откуда взять дело в план (Р-140): чипы под полем «Добавить в план». Тап раскрывает
 * список с «+» у каждого дела, второй тап убирает; открыт один. Пусто — чипа нет.
 */
export function PlanSources({
  fromGoals,
  unsorted,
  today,
  onPick,
}: {
  fromGoals: readonly GoalTasks[]
  unsorted: readonly Note[]
  today: DateStr
  onPick: (note: Note) => Promise<void>
}) {
  const [source, setSource] = useState<Source | null>(null)
  // «+» убирает строку, и на её место встаёт соседняя.
  const { act } = useSettled()
  const chips: { id: Source; title: string; count: number }[] = [
    { id: 'goals', title: FROM_GOALS_TITLE, count: fromGoals.reduce((sum, { tasks }) => sum + tasks.length, 0) },
    { id: 'unsorted', title: FROM_UNSORTED_TITLE, count: unsorted.length },
  ]
  const shown = chips.filter(({ count }) => count > 0)
  if (shown.length === 0) return null

  const list = (tasks: readonly Note[]) => (
    <ul className="plain">
      {tasks.map((note) => (
        <li key={note.id} className="plan-item">
          <div className="plan-item__row goal-row">
            <span className="pick-row__main">
              <span className="pick-row__text">{note.text}</span>
              <span className="muted note__meta">{capturedText(note, today)}</span>
            </span>
            <button
              type="button"
              className="icon-btn"
              aria-label={`В план на сегодня: ${shortText(note.text)}`}
              onClick={() => void act(() => onPick(note))}
            >
              +
            </button>
          </div>
        </li>
      ))}
    </ul>
  )

  return (
    <div className="plan-sources">
      <div className="chips" role="group" aria-label="Откуда взять дело">
        {shown.map(({ id, title, count }) => (
          <button
            key={id}
            type="button"
            className={id === source ? 'chip chip--on' : 'chip'}
            aria-expanded={id === source}
            onClick={() => setSource(id === source ? null : id)}
          >
            {title} · {count}
          </button>
        ))}
      </div>
      {source === 'goals' &&
        fromGoals.map(({ goal, tasks }) => (
          <div key={goal.id} className="plan-sources__goal">
            <h3 className="unit__name">{goalTitle(goal)}</h3>
            {list(tasks)}
          </div>
        ))}
      {source === 'unsorted' && unsorted.length > 0 && list(unsorted)}
    </div>
  )
}
