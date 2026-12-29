import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { addDays, isDateStr, type DateStr } from '../../shared/core/dates.ts'
import { db } from '../../app/core.ts'
import type { Note } from '../../app/model.ts'
import { useUnsaved } from '../../shared/ui/useUnsaved.ts'
import { Card, useCards, type Cards } from '../../ui/card.ts'
import { goalProgress, linksOf, NOTE_KINDS, tasksOfGoal, withGoal, withKind, withList } from './inbox.ts'
import { ageText, deleteConfirm, DONE_LABELS, firstLine, goalLine, KIND_NAMES, progressText, SPAN_ERROR } from './labels.ts'
import { goalLink, goalPick } from './goal.ts'
import { listPick } from './list.ts'
import { NoteText, useNoteText } from './NoteText.tsx'
import { withPlanSpan } from './plan.ts'
import { GoalField, ListField, Places, PlanButtons } from './PlanItem.tsx'
import { RepeatSetup } from './Repeat.tsx'

function describe(error: unknown): string {
  return error instanceof Error ? error.message : 'Неизвестная ошибка'
}

type Props = {
  note: Note
  /** Все живые заметки: замысел дела и дела замысла берутся отсюда. */
  notes: readonly Note[]
  /** Замыслы в работе — выбор в карточке дела и мысли (Р-31, Р-102). */
  goals: readonly Note[]
  today: DateStr
  open: boolean
  /** Счёт набранного у списка, который держит открытую карточку (Р-132). */
  cards: Cards
  /** Уйдёт ли запись после правки из своего списка — в другой блок или из-под отбора. */
  leaves: (change: (note: Note) => Note) => boolean
  onToggle: () => void
  /** Закрыть карточку без вопроса: запись удалили. */
  onClose: () => void
  /** «Сделано» или «Достигнут»: отклик с «Отменить» — у экрана. */
  onDone: (note: Note) => void
  /** Дело — в план на день или период (Р-37, Р-101): `change` ставит свежую запись; отклик с «Отменить» — у экрана. */
  onPlan: (note: Note, change: (fresh: Note) => Note | null) => void
  onError: (message: string) => void
  /**
   * Записать правку, которая уводит запись из списка, — сам экран: у замысла на её
   * месте встаёт «Откреплено» и «Отменить» (Р-139). Нет — пишет карточка.
   */
  onLeave?: (change: (note: Note) => Note) => void
  /** Вид, замысел или список записала карточка; `after` — какой запись стала. */
  onChosen?: (after: Note) => void
  /** Свои кнопки экрана — рядом с «Сделано» и «Удалить». */
  actions?: ReactNode
}

/** Якорь строки записи: к нему экран прокручивает карточку, открытую из ленты (Р-59). */
export function noteAnchor(id: string): string {
  return `note-${id}`
}

/**
 * Строка записи: текст, вид и возраст серым, у дела — его замысел и список ссылками
 * (Р-143). Тап раскрывает карточку на месте (Р-30), а не уводит на другой экран.
 */
export function NoteItem({
  note,
  notes,
  goals,
  today,
  open,
  cards,
  leaves,
  onToggle,
  onClose,
  onDone,
  onPlan,
  onError,
  onChosen,
}: Omit<Props, 'onLeave' | 'actions'>) {
  const { goal } = goalPick(note, goals, notes)
  const { list } = listPick(note, notes)
  const linked = note.kind === 'task' && (goal !== null || list !== null)
  const meta = [KIND_NAMES[note.kind].toLowerCase(), ageText(note, today)]
  if (goal && !linked) meta.push(goalLine(goal))
  if (note.kind === 'goal') meta.push(progressText(goalProgress(note.id, notes)))

  return (
    <li className="note" id={noteAnchor(note.id)}>
      <button type="button" className="plain-btn note__main" aria-expanded={open} onClick={onToggle}>
        <span className="note__text">{note.text}</span>
      </button>
      <span className="muted note__meta">{meta.join(' · ')}</span>
      {linked && (
        <div className="plan-item__under">
          <Places goal={goal} list={list} />
        </div>
      )}
      {open && (
        <Card cards={cards}>
          <NoteCard
            note={note}
            notes={notes}
            goals={goals}
            today={today}
            cards={cards}
            leaves={leaves}
            onClose={onClose}
            onDone={onDone}
            onPlan={onPlan}
            onError={onError}
            {...(onChosen && { onChosen })}
          />
        </Card>
      )}
    </li>
  )
}

/**
 * Карточка записи (Р-30): ссылки, вид, текст, замысел у дела и мысли, список у дела
 * (Р-143), дела у замысла, «В план» у дела, «Сделано» и «Удалить». Вид, замысел и список
 * пишутся тапом сразу, текст — кнопкой; то и другое — поверх записи, какая лежит сейчас
 * (Р-135). Общая для «Заметок», экрана замысла и экрана списка.
 */
export function NoteCard({
  note,
  notes,
  goals,
  today,
  cards,
  leaves,
  onClose,
  onDone,
  onPlan,
  onError,
  onLeave,
  onChosen,
  actions,
}: Omit<Props, 'open' | 'onToggle'>) {
  const text = useNoteText(note, { onError, onGone: onClose })
  useUnsaved(text.dirty)
  /** Набранное в правиле повтора: форма есть только у дела, и смена вида убирает её сама (Р-132). */
  const repeat = useCards(() => undefined)
  const links = linksOf(note.text)
  const done = DONE_LABELS[note.kind]
  const [to, setTo] = useState<DateStr | null>(null)
  const [spanError, setSpanError] = useState('')

  function plan(day: DateStr) {
    if (withPlanSpan(note, day, to) === null) {
      setSpanError(SPAN_ERROR)
      return
    }
    setSpanError('')
    cards.ask(() => onPlan(note, (fresh) => withPlanSpan(fresh, day, to)))
  }

  /** Вид, замысел и список пишутся касанием; запись уходит с экрана или теряет форму правила — сначала вопрос. */
  function choose(change: (note: Note) => Note) {
    const go = () => void text.touch(change).then((after) => after && onChosen?.(after))
    if (leaves(change)) cards.ask(onLeave ? () => onLeave(change) : go)
    else if (change(note).kind !== 'task') repeat.ask(go)
    else go()
  }

  async function remove() {
    if (!window.confirm(deleteConfirm(note.text))) return
    try {
      await db.remove('notes', note.id)
      onClose()
    } catch (failure) {
      onError(describe(failure))
    }
  }

  return (
    <div className="form note__card">
      {links.length > 0 && (
        <ul className="plain note__links">
          {links.map((link) => (
            <li key={link}>
              <a href={link} target="_blank" rel="noreferrer">
                {link}
              </a>
            </li>
          ))}
        </ul>
      )}

      <div className="chips" role="group" aria-label="Вид записи">
        {NOTE_KINDS.map((kind) => (
          <button
            key={kind}
            type="button"
            className={kind === note.kind ? 'chip chip--on' : 'chip'}
            aria-pressed={kind === note.kind}
            onClick={() => choose((each) => withKind(each, kind))}
          >
            {KIND_NAMES[kind]}
          </button>
        ))}
      </div>

      <NoteText form={text} name="note-text" rows={3} />

      <GoalField
        name="note-goal"
        pick={goalPick(note, goals, notes)}
        onPick={(id) => choose((each) => withGoal(each, id))}
      />
      <ListField name="note-list" pick={listPick(note, notes)} onPick={(id) => choose((each) => withList(each, id))} />

      {note.kind === 'goal' && (
        <>
          <GoalTasks goal={note} notes={notes} />
          {/* Видение, «Дальше», дела и мысли — на экране замысла (Р-103, Р-139). */}
          <div className="row row--wrap">
            <Link className="btn" to={goalLink(note.id)}>
              Открыть замысел
            </Link>
          </div>
        </>
      )}

      {/* В план — только дело: мысль и замысел на день не ставятся. */}
      {note.kind === 'task' && note.status === 'open' && (
        <>
          {/* Сразу на период (Р-101): необязательно, без него — на один день. */}
          <label className="field">
            <span>По какой день</span>
            <input
              type="date"
              name="plan-to"
              min={addDays(today, 1)}
              value={to ?? ''}
              onChange={(event) => {
                const day = event.target.value
                setSpanError('')
                if (day === '') setTo(null)
                else if (isDateStr(day) && day > today) setTo(day)
              }}
            />
          </label>
          {spanError && <p className="error">{spanError}</p>}
          <PlanButtons note={note} today={today} onMove={plan} />
          {/* Или повторять по датам: дело уйдёт в «Повторы» (Р-107). */}
          <Card cards={repeat}>
            <RepeatSetup note={note} today={today} cards={cards} onTouch={text.touch} />
          </Card>
        </>
      )}

      <div className="row row--wrap">
        {done && (
          <button type="button" className="btn" onClick={() => cards.ask(() => onDone(note))}>
            {done}
          </button>
        )}
        {actions}
        <button type="button" className="btn btn--danger" onClick={() => void remove()}>
          Удалить
        </button>
      </div>
    </div>
  )
}

/** Дела замысла: сделанные — с галочкой. Относятся к замыслу в карточке дела. */
function GoalTasks({ goal, notes }: { goal: Note; notes: readonly Note[] }) {
  const tasks = tasksOfGoal(goal.id, notes)
  if (tasks.length === 0) {
    return <p className="muted">Дел пока нет — дело относится к замыслу в своей карточке.</p>
  }
  return (
    <ul className="plain">
      {tasks.map((task) => (
        <li key={task.id} className="muted">
          {task.status === 'done' ? '✓ ' : '· '}
          {firstLine(task.text)}
        </li>
      ))}
    </ul>
  )
}
