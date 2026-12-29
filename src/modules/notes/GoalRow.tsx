import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { isDateStr, type DateStr } from '../../shared/core/dates.ts'
import type { Note } from '../../app/model.ts'
import { Card, type Cards } from '../../ui/card.ts'
import { goalPick, slotOf } from './goal.ts'
import { goalIdOf } from './inbox.ts'
import { dayText, inPlanText, planDayText, shortText } from './labels.ts'
import { listPick } from './list.ts'
import { noteAnchor, NoteCard } from './NoteItem.tsx'
import { Places, PlanCard } from './PlanItem.tsx'
import { isOverdue, withPlan } from './plan.ts'
import { patternLine, patternLink, patternOf } from './repeat.ts'

type Props = {
  /** Запись, какой её показать, — живая. */
  note: Note
  /** Она же на своём месте: по ней — список и вид карточки (Р-135). */
  laid: Note
  goalId: string
  /** Стоит в «Дальше»: крупно; не в плане или просрочено — с кнопками дня. */
  next?: boolean
  notes: readonly Note[]
  /** Замыслы в работе — выбор в карточке. */
  goals: readonly Note[]
  today: DateStr
  open: boolean
  cards: Cards
  onToggle: () => void
  onClose: () => void
  onError: (message: string) => void
  /** Галочка: сделано или снова в «Делах». */
  onCheck: () => void
  /** «Сделано» в карточке «Заметок»: пишет экран. */
  onDone: () => void
  /** «Сделано» в карточке плана: уже записано, `after` — какой стала. */
  onMarked: (after: Note) => void
  /** В план: `change` ставит свежую запись. */
  onPlan: (change: (fresh: Note) => Note | null) => void
  /** Правка, которая уводит запись со своего места: пишет и отвечает экран. */
  onLeave: (change: (fresh: Note) => Note) => void
  onDetach: () => void
  /** «Сделать следующим»; нет — уже «дальше», в плане или не дело. */
  onMakeNext?: (() => void) | undefined
  /** Кнопка справа: «Сделать делом», «Вернуть». У дела — своя, «В план». */
  side?: ReactNode
  /** Отклик с «Отменить» под строкой. */
  below?: ReactNode
}

/**
 * Строка экрана замысла (Р-139): дело, мысль, сделанное, отложенное — и «Дальше».
 * Компонент один, чтобы дело, ставшее «дальше», не теряло раскрытую карточку:
 * с тем же ключом в том же списке React переносит её вместе с набранным.
 *
 * Карточка — та, что у такой записи на её экране: у пункта плана и сделанного —
 * карточка плана, у остальных — «Заметок».
 */
export function GoalRow({
  note,
  laid,
  goalId,
  next = false,
  notes,
  goals,
  today,
  open,
  cards,
  onToggle,
  onClose,
  onError,
  onCheck,
  onDone,
  onMarked,
  onPlan,
  onLeave,
  onDetach,
  onMakeNext,
  side,
  below,
}: Props) {
  /** «Другой день» раскрыл поле даты. */
  const [picking, setPicking] = useState(false)
  const slot = slotOf(laid)
  const done = slot === 'done'
  const checkable = !next && (done || slot === 'tasks')
  const planned = note.plannedFor !== null
  const name = shortText(note.text)
  const lists = listPick(note, notes)
  // Кнопки строки уносят только свою карточку: набранное в чужой — не повод спрашивать.
  const ask = (go: () => void) => (open ? cards.ask(go) : go())
  const plan = (day: DateStr) => ask(() => onPlan((fresh) => withPlan(fresh, day)))

  const leaves = (change: (each: Note) => Note) => {
    const changed = change(laid)
    return goalIdOf(changed) !== goalId || slotOf(changed) !== slot
  }
  const actions = (
    <>
      {onMakeNext && (
        <button type="button" className="btn" onClick={onMakeNext}>
          Сделать следующим
        </button>
      )}
      <button type="button" className="btn" onClick={() => cards.ask(onDetach)}>
        Открепить
      </button>
    </>
  )

  return (
    <li id={noteAnchor(note.id)} className={next ? 'goal-next' : done ? 'plan-item plan-item--done' : 'plan-item'}>
      {next && <span className="muted">Дальше</span>}
      <div className={next ? 'goal-next__row' : slot === 'thoughts' ? 'plan-item__row goal-row goal-row--wrap' : 'plan-item__row goal-row'}>
        {checkable && (
          <button
            type="button"
            className="check-btn"
            aria-pressed={done}
            aria-label={`${done ? 'Не сделано' : 'Сделано'}: ${name}`}
            onClick={() => ask(onCheck)}
          >
            <span className="check-btn__box" aria-hidden="true">
              {done ? '✓' : ''}
            </span>
          </button>
        )}
        <button
          type="button"
          className={next ? 'plain-btn goal-next__text' : 'plain-btn plan-item__text'}
          aria-expanded={open}
          onClick={onToggle}
        >
          {note.text}
        </button>
        {side}
        {slot === 'tasks' &&
          !next &&
          (planned ? (
            <span className="muted goal-row__day">{inPlanText(note)}</span>
          ) : (
            <button
              type="button"
              className="preset goal-row__btn"
              aria-label={`В план на сегодня: ${name}`}
              onClick={() => plan(today)}
            >
              В план
            </button>
          ))}
      </div>

      {done && <span className="muted note__meta goal-row__meta">{note.doneOn ? dayText(note.doneOn, today) : 'без даты'}</span>}
      {/* Список дела — ссылкой; замысел здесь назван экраном (Р-143). */}
      {lists.list !== null && (
        <div className={checkable ? 'plan-item__under plan-item__under--text' : 'plan-item__under'}>
          <Places goal={null} list={lists.list} />
        </div>
      )}
      {next && planned && !below &&<span className="muted">В плане на {planDayText(note, today)}</span>}
      {next && (!planned || isOverdue(note, today)) && (
        <>
          <div className="row row--wrap">
            <button type="button" className="btn btn--primary" onClick={() => plan(today)}>
              На сегодня
            </button>
            <button type="button" className="btn" aria-expanded={picking} onClick={() => setPicking(!picking)}>
              Другой день
            </button>
          </div>
          {/* Пустое значение после выбора: поле — кнопка «на день», как в карточке. */}
          {picking && (
            <label className="field">
              <span>На день</span>
              <input
                type="date"
                name="next-day"
                min={today}
                value=""
                onChange={(event) => {
                  const day = event.target.value
                  if (!isDateStr(day) || day < today) return
                  setPicking(false)
                  plan(day)
                }}
              />
            </label>
          )}
        </>
      )}
      {below}

      {open && (
        <Card cards={cards}>
          {done || (slot === 'tasks' && laid.plannedFor !== null) ? (
            <PlanCard
              note={note}
              today={today}
              withDone={!checkable}
              pattern={patternOf(note, notes)}
              pick={goalPick(note, goals, notes)}
              lists={lists}
              cards={cards}
              onClose={onClose}
              onError={onError}
              onMarked={onMarked}
              onRelink={(change) => {
                if (!leaves(change)) return false
                cards.ask(() => onLeave(change))
                return true
              }}
              actions={actions}
            />
          ) : (
            <NoteCard
              note={note}
              notes={notes}
              goals={goals}
              today={today}
              cards={cards}
              leaves={leaves}
              onLeave={onLeave}
              onClose={onClose}
              onDone={onDone}
              onPlan={(_, change) => onPlan(change)}
              onError={onError}
              actions={actions}
            />
          )}
        </Card>
      )}
    </li>
  )
}

/** Повтор замысла в «Делах» (Р-139): правило, а не дело — ведёт к своей карточке в «Повторах». */
export function GoalRepeat({ pattern }: { pattern: Note }) {
  return (
    <li className="plan-item">
      <Link className="goal-repeat" to={patternLink(pattern.id)}>
        <span className="goal-repeat__main">
          <span>{pattern.text}</span>
          <span className="muted note__meta">повтор: {patternLine(pattern)}</span>
        </span>
        <span className="muted" aria-hidden="true">
          ›
        </span>
      </Link>
    </li>
  )
}
