import type { DateStr } from '../../shared/core/dates.ts'
import type { Note } from '../../app/model.ts'
import { Card, type Cards } from '../../ui/card.ts'
import { goalPick } from './goal.ts'
import { listIdOf } from './inbox.ts'
import { inPlanText, shortText } from './labels.ts'
import { NoteCard } from './NoteItem.tsx'
import { GoalLine, PlanCard } from './PlanItem.tsx'
import { patternOf } from './repeat.ts'

type Props = {
  /** Запись, какой её показать, — живая. */
  note: Note
  /** Она же на своём месте: по ней — вид карточки (Р-135). */
  laid: Note
  listId: string
  /** Список жив: из плана дело вернётся в него. */
  alive: boolean
  notes: readonly Note[]
  /** Замыслы в работе — выбор в карточке. */
  goals: readonly Note[]
  today: DateStr
  open: boolean
  cards: Cards
  onToggle: () => void
  onClose: () => void
  onError: (message: string) => void
  /** Сделано или снова открыто. `y` — где нажали: второе касание двойного экран отличает по нему. */
  onCheck: (y: number) => void
  onPlan: (change: (fresh: Note) => Note | null) => void
  /** Правка, которая уводит дело из списка, — сменили вид: пишет и отвечает экран. */
  onLeave: (change: (fresh: Note) => Note) => void
}

/**
 * Строка списка (Р-141): галочка, текст, под ним — день, если дело в плане,
 * и замысел ссылкой. Карточка — та же, что у дела на экране замысла: у дела
 * в плане и сделанного — карточка плана, у прочих — «Заметок».
 */
export function ListRow({
  note,
  laid,
  listId,
  alive,
  notes,
  goals,
  today,
  open,
  cards,
  onToggle,
  onClose,
  onError,
  onCheck,
  onPlan,
  onLeave,
}: Props) {
  const done = laid.status === 'done'
  const pick = goalPick(note, goals, notes)
  const day = !done && note.plannedFor !== null ? inPlanText(note) : null
  const check = (y: number) => (open ? cards.ask(() => onCheck(y)) : onCheck(y))

  return (
    <li className={done ? 'plan-item plan-item--done' : 'plan-item'}>
      <div className="plan-item__row">
        <button
          type="button"
          className="check-btn"
          aria-pressed={done}
          aria-label={`${done ? 'Не сделано' : 'Сделано'}: ${shortText(note.text)}`}
          onClick={(event) => check(event.clientY)}
        >
          <span className="check-btn__box" aria-hidden="true">
            {done ? '✓' : ''}
          </span>
        </button>
        <button type="button" className="plain-btn plan-item__text" aria-expanded={open} onClick={onToggle}>
          {note.text}
        </button>
      </div>
      {(day !== null || pick.goal !== null) && (
        <div className="plan-item__under plan-item__under--text">
          {day !== null && <span className="muted note__meta">{day}</span>}
          {pick.goal !== null && <GoalLine goal={pick.goal} />}
        </div>
      )}
      {open && (
        <Card cards={cards}>
          {done || laid.plannedFor !== null ? (
            <PlanCard
              note={note}
              today={today}
              withDone={false}
              pattern={patternOf(note, notes)}
              pick={pick}
              listed={alive}
              cards={cards}
              onClose={onClose}
              onError={onError}
            />
          ) : (
            <NoteCard
              note={note}
              notes={notes}
              goals={goals}
              today={today}
              cards={cards}
              leaves={(change) => listIdOf(change(laid)) !== listId}
              onLeave={onLeave}
              onClose={onClose}
              onDone={() => onCheck(Number.NaN)}
              onPlan={(_, change) => onPlan(change)}
              onError={onError}
            />
          )}
        </Card>
      )}
    </li>
  )
}
