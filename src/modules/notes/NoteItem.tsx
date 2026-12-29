import { useState, type ReactNode } from 'react'
import { addDays, isDateStr, type DateStr } from '../../shared/core/dates.ts'
import { db } from '../../app/core.ts'
import type { Note } from '../../app/model.ts'
import { useUnsaved } from '../../shared/ui/useUnsaved.ts'
import { Card, useCards, type Cards } from '../../ui/card.ts'
import { linksOf, NOTE_KINDS, withGoal, withKind, withList } from './inbox.ts'
import { capturedText, deleteConfirm, DONE_LABELS, goalLine, KIND_NAMES, shortText, SPAN_ERROR } from './labels.ts'
import { goalPick } from './goal.ts'
import { takeToday } from './goalSteps.ts'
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
  /** Все живые заметки: замысел и список записи берутся отсюда. */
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
  /**
   * Карточка записала вид, замысел или список, и правка увела запись — по `leaves`, а не
   * по записи: день, поставленный тем временем в другом окне, её с места не сдвигает (Р-135).
   */
  onLeft?: (after: Note) => void
  /** Свои кнопки экрана — рядом с «Сделано» и «Удалить». */
  actions?: ReactNode
}

/** Якорь строки записи: к нему экран прокручивает карточку, открытую из ленты (Р-59). */
export function noteAnchor(id: string): string {
  return `note-${id}`
}

/**
 * Строка неразобранного: текст, вид и возраст серым; справа у дела — «В план» на сегодня,
 * у мысли — стрелка (Р-144). Замысел назван, когда он уже достигнут: дело — здесь, а связь
 * цела (Р-143). Тап раскрывает карточку на месте (Р-30), а не уводит на другой экран.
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
  onLeft,
}: Omit<Props, 'onLeave' | 'actions'>) {
  const { goal } = goalPick(note, goals, notes)
  const { list } = listPick(note, notes)
  const linked = note.kind === 'task' && (goal !== null || list !== null)
  const meta = [KIND_NAMES[note.kind].toLowerCase(), capturedText(note, today)]
  if (goal && !linked) meta.push(goalLine(goal))
  const toToday = () => onPlan(note, (fresh) => takeToday(fresh, today))

  return (
    <li className="note" id={noteAnchor(note.id)}>
      <div className="note__row">
        <button type="button" className="plain-btn note__main" aria-expanded={open} onClick={onToggle}>
          <span className="note__text">{note.text}</span>
        </button>
        {note.kind === 'task' ? (
          <button
            type="button"
            className="preset goal-row__btn"
            aria-label={`В план на сегодня: ${shortText(note.text)}`}
            onClick={() => (open ? cards.ask(toToday) : toToday())}
          >
            В план
          </button>
        ) : (
          // Для чтения с экрана стрелка лишняя: карточку раскрывает сам текст.
          <button type="button" className="plain-btn note__go muted" tabIndex={-1} aria-hidden="true" onClick={onToggle}>
            ›
          </button>
        )}
      </div>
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
            {...(onLeft && { onLeft })}
          />
        </Card>
      )}
    </li>
  )
}

/**
 * Карточка записи (Р-30): ссылки, вид, текст, замысел у дела и мысли, список у дела
 * (Р-143), «В план» у дела, «Сделано» и «Удалить». Вид, замысел и список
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
  onLeft,
  actions,
}: Omit<Props, 'open' | 'onToggle'>) {
  const text = useNoteText(note, { onError, onGone: onClose })
  useUnsaved(text.dirty)
  /** Набранное в правиле повтора: форма есть только у дела, и смена вида убирает её сама (Р-132). */
  const repeat = useCards(() => undefined)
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
    const leaving = leaves(change)
    const go = () => void text.touch(change).then((after) => after && leaving && onLeft?.(after))
    if (leaving) cards.ask(onLeave ? () => onLeave(change) : go)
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
      <NoteLinks text={note.text} />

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

/** Ссылки из текста записи — отдельными строками, чтобы нажимались. */
export function NoteLinks({ text }: { text: string }) {
  const links = linksOf(text)
  if (links.length === 0) return null
  return (
    <ul className="plain note__links">
      {links.map((link) => (
        <li key={link}>
          <a href={link} target="_blank" rel="noreferrer">
            {link}
          </a>
        </li>
      ))}
    </ul>
  )
}
