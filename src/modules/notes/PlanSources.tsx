import { useState } from 'react'
import type { DateStr } from '../../shared/core/dates.ts'
import type { Note } from '../../app/model.ts'
import { useSettled } from '../../ui/useSettled.ts'
import { goalTitle } from './goal.ts'
import type { GoalTasks, ListTasks } from './goalSteps.ts'
import { goalOf, listOf } from './inbox.ts'
import { capturedText, FROM_GOALS_TITLE, FROM_LISTS_TITLE, FROM_UNSORTED_TITLE, shortText } from './labels.ts'
import { listName } from './list.ts'
import { Places } from './PlanItem.tsx'

type Source = 'goals' | 'lists' | 'unsorted'

const countOf = (groups: readonly { tasks: readonly Note[] }[]) => groups.reduce((sum, { tasks }) => sum + tasks.length, 0)

/**
 * Откуда взять дело в план (Р-140, Р-143): чипы под полем «Добавить в план». Тап раскрывает
 * список с «+» у каждого дела, второй тап убирает; открыт один. Пусто — чипа нет.
 * Дело с замыслом и списком стоит в обоих, и строка называет второе место.
 */
export function PlanSources({
  notes,
  fromGoals,
  fromLists,
  unsorted,
  today,
  onPick,
}: {
  /** Все заметки: по ним — замысел и список дела. */
  notes: readonly Note[]
  fromGoals: readonly GoalTasks[]
  fromLists: readonly ListTasks[]
  unsorted: readonly Note[]
  today: DateStr
  onPick: (note: Note) => Promise<void>
}) {
  const [source, setSource] = useState<Source | null>(null)
  // «+» убирает строку, и на её место встаёт соседняя.
  const { act } = useSettled()
  const chips: { id: Source; title: string; count: number }[] = [
    { id: 'goals', title: FROM_GOALS_TITLE, count: countOf(fromGoals) },
    { id: 'lists', title: FROM_LISTS_TITLE, count: countOf(fromLists) },
    { id: 'unsorted', title: FROM_UNSORTED_TITLE, count: unsorted.length },
  ]
  const shown = chips.filter(({ count }) => count > 0)
  if (shown.length === 0) return null

  /** `other` — где ещё стоит дело: место, названное заголовком, в строке не повторяется. */
  const rows = (tasks: readonly Note[], other?: (note: Note) => { goal: Note | null; list: Note | null }) => (
    <ul className="plain">
      {tasks.map((note) => (
        <li key={note.id} className="plan-item">
          <div className="plan-item__row goal-row">
            <span className="pick-row__main">
              <span className="pick-row__text">{note.text}</span>
              <span className="plan-item__under">
                <span className="muted note__meta">{capturedText(note, today)}</span>
                {other && <Places {...other(note)} />}
              </span>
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
            {rows(tasks, (note) => ({ goal: null, list: listOf(note, notes) }))}
          </div>
        ))}
      {source === 'lists' &&
        fromLists.map(({ list, tasks }) => (
          <div key={list.id} className="plan-sources__goal">
            <h3 className="unit__name">{listName(list)}</h3>
            {rows(tasks, (note) => ({ goal: goalOf(note, notes), list: null }))}
          </div>
        ))}
      {source === 'unsorted' && unsorted.length > 0 && rows(unsorted)}
    </div>
  )
}
