import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { feedDateText } from '../shared/core/feed.ts'
import { db } from '../app/core.ts'
import type { Note, NoteKind } from '../app/model.ts'
import { notesLink } from '../modules/notes/feed.ts'
import {
  attachable,
  attachDetail,
  captureForGoal,
  entryDetail,
  findAttachable,
  findGoal,
  goalEntries,
  goalTitle,
  goalVision,
} from '../modules/notes/goal.ts'
import { compareNotes, goalProgress, groupByMonth, markDone, queryWords, reopen, withGoal } from '../modules/notes/inbox.ts'
import { DONE_LABELS, doneLine, firstLine, KIND_NAMES, monthHeading, progressText, savedLine } from '../modules/notes/labels.ts'
import { NoteText, useNoteText } from '../modules/notes/NoteText.tsx'
import { useNotes } from '../modules/notes/useNotes.ts'
import type { DateStr } from '../shared/core/dates.ts'
import { Fold } from '../shared/ui/Fold.tsx'
import { differs } from '../shared/ui/leave.ts'
import { useUnsaved } from '../shared/ui/useUnsaved.ts'
import { Card, useCards, useTyped } from '../ui/card.ts'
import { useScreenNames } from '../ui/useScreenNames.ts'
import { useToday } from '../shared/ui/useToday.ts'
import { observedIds } from './review.ts'
import { useReviews } from './useReview.ts'

function describe(error: unknown): string {
  return error instanceof Error ? error.message : 'Неизвестная ошибка'
}

/** Кнопки «Добавить …» — дело и мысль; замысел к замыслу не относится (Р-31). */
const ADD_KINDS: readonly NoteKind[] = ['task', 'thought']

/**
 * Экран замысла `#/goal/<id>` (Р-103): сверху название и видение, ниже —
 * его дела и мысли по дням записи, свежие сверху. Отсюда же — новое дело
 * или мысль, сразу к замыслу; уже записанные — «Прикрепить» с поиском,
 * обратно — «Открепить» в строке ленты.
 *
 * Список замыслов — по-прежнему блок на «Заметках»; вход сюда — «Открыть
 * замысел» в карточке и «замыслы без движения» обзора недели. Правка текста
 * и «Достигнут» — те же, что в карточке на «Заметках».
 */
export function Goal() {
  const { id = '' } = useParams()
  const read = useNotes()
  const reviews = useReviews()
  const names = useScreenNames()
  const today = useToday()
  const [adding, setAdding] = useState<NoteKind | null>(null)
  /** Открыт выбор «Прикрепить» и что в его поиске. */
  const [picking, setPicking] = useState(false)
  const [query, setQuery] = useState('')
  const [text, setText] = useState('')
  // «Отмена» прячет поле, а текст в нём остаётся: о спрятанном не спрашивают.
  useUnsaved(adding !== null && differs('', text))
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState('')
  /** Последнее «Достигнут» — его снимает «Отменить». */
  const [finished, setFinished] = useState<Note | null>(null)
  /** Последнее «Открепить» — запись уже без замысла; его снимает «Отменить». */
  const [detached, setDetached] = useState<Note | null>(null)
  const [error, setError] = useState('')
  /** Набранное в «Править замысел». */
  const { cards, typed } = useTyped(useCards(() => undefined))
  /** Замысел, каким его видели: удалённый там не уносит с экрана набранное (Р-135). */
  const [seen, setSeen] = useState<Note | null>(null)
  const found = findGoal(id, read.notes ?? [])
  if (found !== null && found !== seen) setSeen(found)

  if (read.error) return <p className="error">Записи не прочитались: {read.error}</p>
  if (read.notes === null) return null

  const all = read.notes
  const kept = seen?.id === id && (typed || (adding !== null && differs('', text))) ? seen : null
  // Стал другим видом — запись есть, и текст ей записать можно; нет её — с меткой.
  const goal = found ?? (kept && (all.find((note) => note.id === id) ?? { ...kept, deleted: true }))
  if (goal === null) {
    return (
      <>
        <header className="screen-head">
          <h1>Замысел не найден</h1>
          <p className="muted">Его удалили или переделали в другой вид — либо адрес устарел.</p>
        </header>
        <p>
          <Link to="/inbox">К экрану «{names.inbox}»</Link>
        </p>
      </>
    )
  }

  const goalId = goal.id
  const vision = goalVision(goal)
  const entries = goalEntries(goalId, all)
  const observed = observedIds(reviews.reviews ?? [])
  // Откреплённая стоит на своём месте строкой «Откреплено», пока её не вернули.
  // Берётся нынешний вид записи: её могли поправить, пока висит «Отменить».
  const detachedNow = detached && all.find((note) => note.id === detached.id && !note.deleted)
  const undetachable = detachedNow && !entries.includes(detachedNow) ? detachedNow : null
  const shown = undetachable ? [...entries, undetachable].sort(compareNotes) : entries
  const meta = [progressText(goalProgress(goalId, all))]
  if (goal.status === 'done') meta.unshift(goal.doneOn ? `достигнут ${feedDateText(goal.doneOn)}` : 'достигнут')

  async function add() {
    if (adding === null) return
    const draft = captureForGoal(text, today, adding, goalId)
    if (!draft) return
    setBusy(true)
    setSaved('')
    setError('')
    try {
      await db.put('notes', draft)
      setText('')
      setSaved(savedLine(adding))
      setAdding(null)
    } catch (failure) {
      setError(describe(failure))
    } finally {
      setBusy(false)
    }
  }

  /** Прикрепить — или открепить (`null`): связь та же строка в `refs` (Р-31). */
  async function relink(note: Note, to: string | null) {
    setSaved('')
    setError('')
    try {
      const next = await db.update('notes', note.id, (fresh) => withGoal(fresh, to))
      if (to !== null) {
        setPicking(false)
        setQuery('')
        setSaved(`Прикреплено: ${KIND_NAMES[note.kind].toLowerCase()}`)
      } else {
        setDetached(next)
      }
    } catch (failure) {
      setError(describe(failure))
    }
  }

  /** Вернуть откреплённое к этому замыслу: место в ленте — по дню записи, то же. */
  async function undetach() {
    if (!undetachable) return
    setError('')
    try {
      await db.update('notes', undetachable.id, (fresh) => withGoal(fresh, goalId))
      setDetached(null)
    } catch (failure) {
      setError(describe(failure))
    }
  }


  async function undo() {
    if (!finished) return
    setError('')
    try {
      await db.update('notes', finished.id, reopen)
      setFinished(null)
    } catch (failure) {
      setError(describe(failure))
    }
  }

  return (
    <>
      <header className="screen-head">
        <p className="muted">
          <Link to="/inbox">{names.inbox}</Link> · {KIND_NAMES.goal.toLowerCase()}
        </p>
        <h1 className="goal__title">{goalTitle(goal)}</h1>
        {vision && <p className="goal__vision">{vision}</p>}
        <p className="muted">{meta.join(' · ')}</p>
      </header>

      {/* Правка — та же, что в карточке на «Заметках»: текст кнопкой, «Достигнут». */}
      <Fold id="goal:edit" title="Править замысел" folded>
        <Card cards={cards}>
          <GoalEdit key={goal.id} goal={goal} today={today} onDone={setFinished} onError={setError} />
        </Card>
      </Fold>

      {finished && (
        <p className="added">
          <span>{doneLine('goal')}</span>
          <button type="button" className="link-btn" onClick={() => void undo()}>
            Отменить
          </button>
        </p>
      )}

      <section className="block">
        <h2>Дела и мысли</h2>

        {picking ? (
          <AttachPicker
            goalId={goalId}
            all={all}
            query={query}
            onQuery={setQuery}
            onPick={(note) => void relink(note, goalId)}
            onClose={() => {
              setPicking(false)
              setQuery('')
            }}
          />
        ) : adding === null ? (
          <div className="row row--wrap">
            {ADD_KINDS.map((kind) => (
              <button
                key={kind}
                type="button"
                className="btn"
                onClick={() => {
                  setAdding(kind)
                  setSaved('')
                }}
              >
                Добавить {KIND_NAMES[kind].toLowerCase()}
              </button>
            ))}
            <button
              type="button"
              className="btn"
              onClick={() => {
                setPicking(true)
                setSaved('')
              }}
            >
              Прикрепить
            </button>
          </div>
        ) : (
          <form
            className="form"
            onSubmit={(event) => {
              event.preventDefault()
              void add()
            }}
          >
            <label className="field">
              <span>
                {KIND_NAMES[adding]} к замыслу
                {adding === 'task' ? ' — ляжет в неразобранное' : ''}
              </span>
              <textarea
                name="goal-entry"
                className="inbox__field"
                autoFocus
                value={text}
                onChange={(event) => setText(event.target.value)}
              />
            </label>
            <div className="form__actions">
              <button type="submit" className="btn btn--primary" disabled={busy || !text.trim()}>
                Записать
              </button>
              <button type="button" className="btn" onClick={() => setAdding(null)}>
                Отмена
              </button>
            </div>
          </form>
        )}

        {saved && <p className="muted">{saved}</p>}
        {error && <p className="error">Не записалось: {error}</p>}

        {shown.length === 0 ? (
          <p className="stub">Пока ничего: добавьте дело или мысль.</p>
        ) : (
          groupByMonth(shown).map((group) => (
            <div key={group.month ?? 'без даты'} className="month-group">
              <h3 className="unit__name">
                {monthHeading(group.month)}
                <span className="muted"> · {group.notes.length}</span>
              </h3>
              <ul className="feed">
                {group.notes.map((note) =>
                  note === undetachable ? (
                    <li key={note.id} className="goal-entry">
                      <p className="added feed__row">
                        <span>Откреплено</span>
                        <button type="button" className="link-btn" onClick={() => void undetach()}>
                          Отменить
                        </button>
                      </p>
                    </li>
                  ) : (
                    <GoalEntry
                      key={note.id}
                      note={note}
                      observed={observed}
                      onDetach={() => void relink(note, null)}
                    />
                  ),
                )}
              </ul>
            </div>
          ))
        )}
      </section>
    </>
  )
}

/**
 * Строка ленты замысла. Неразобранное ведёт на «Заметки» к своей карточке
 * (Р-59); дело в плане, сделанное и наблюдение недели (Р-106) там не лежат —
 * строка без перехода. Рядом — «Открепить»: запись остаётся в заметках,
 * но без замысла.
 */
function GoalEntry({
  note,
  observed,
  onDetach,
}: {
  note: Note
  observed: ReadonlySet<string>
  onDetach: () => void
}) {
  const link = notesLink(note, observed)
  const row = (
    <>
      <span className="feed__date">{feedDateText(note.capturedOn ?? '')}</span>
      <span className="feed__main">
        <span className="feed__title">{firstLine(note.text)}</span>
        <span className="feed__detail muted">{entryDetail(note)}</span>
      </span>
      {link && (
        <span className="feed__go muted" aria-hidden="true">
          ›
        </span>
      )}
    </>
  )
  return (
    <li className="goal-entry">
      {link ? (
        <Link className="feed__row" to={link}>
          {row}
        </Link>
      ) : (
        <div className="feed__row">{row}</div>
      )}
      <button type="button" className="link-btn" onClick={onDetach}>
        Открепить
      </button>
    </li>
  )
}

/**
 * Выбор «Прикрепить»: открытые дела и мысли, кроме уже этого замысла, с поиском
 * как на «Заметках». У записи другого замысла — к какому она сейчас: выбор
 * её переведёт (Р-31, Р-102).
 */
function AttachPicker({
  goalId,
  all,
  query,
  onQuery,
  onPick,
  onClose,
}: {
  goalId: string
  all: readonly Note[]
  query: string
  onQuery: (query: string) => void
  onPick: (note: Note) => void
  onClose: () => void
}) {
  const candidates = attachable(goalId, all)
  const shown = findAttachable(candidates, queryWords(query), all)

  return (
    <div className="form">
      {candidates.length === 0 ? (
        <p className="muted">Нечего прикрепить: все дела и мысли уже здесь</p>
      ) : (
        <>
          <input
            type="search"
            name="attach-search"
            className="search"
            autoFocus
            value={query}
            placeholder="Поиск: слова в любом порядке, «март», 12.03.2026"
            onChange={(event) => onQuery(event.target.value)}
          />
          {shown.length === 0 ? (
            <p className="muted">Ничего не нашлось</p>
          ) : (
            <ul className="feed">
              {shown.map((note) => (
                <li key={note.id}>
                  <button type="button" className="feed__row feed__pick" onClick={() => onPick(note)}>
                    <span className="feed__date">{feedDateText(note.capturedOn ?? '')}</span>
                    <span className="feed__main">
                      <span className="feed__title">{firstLine(note.text)}</span>
                      <span className="feed__detail muted">{attachDetail(note, all)}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      <div className="form__actions">
        <button type="button" className="btn" onClick={onClose}>
          Отмена
        </button>
      </div>
    </div>
  )
}

/** Текст замысла и «Достигнут» — как в его карточке на «Заметках». */
function GoalEdit({
  goal,
  today,
  onDone,
  onError,
}: {
  goal: Note
  today: DateStr
  /** «Достигнут» записано: отклик с «Отменить» — у экрана. */
  onDone: (note: Note) => void
  onError: (message: string) => void
}) {
  const text = useNoteText(goal, { onError })
  useUnsaved(text.dirty)
  const done = DONE_LABELS.goal

  async function finish() {
    onError('')
    const next = await text.touch((fresh) => markDone(fresh, today))
    if (next) onDone(next)
  }

  return (
    <div className="form">
      <NoteText form={text} name="goal-text" rows={6} label="Текст: первая строка — название, дальше — видение" />
      {done && goal.status === 'open' && (
        <div className="row row--wrap">
          <button type="button" className="btn" onClick={() => void finish()}>
            {done}
          </button>
        </div>
      )}
    </div>
  )
}
