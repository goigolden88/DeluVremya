import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { db } from '../app/core.ts'
import type { Note } from '../app/model.ts'
import { goalTitle, movedBack, SLOT_ORDER, slotOf } from '../modules/notes/goal.ts'
import { liveOf, placed, useHeldNote } from '../modules/notes/heldNote.ts'
import { goalIdOf, goalsOf, listIdOf, listOf, markDone, reopen } from '../modules/notes/inbox.ts'
import {
  CLEAR_DONE,
  clearedText,
  DONE_LABELS,
  EDIT_LIST,
  inGoalLine,
  KIND_NAMES,
  LIST_HINT,
  LIST_IN_PLAN,
  LIST_NAME,
  listLeftText,
  PLAN_LIST,
  relistedLine,
} from '../modules/notes/labels.ts'
import {
  addedStands,
  addToList,
  clearDone,
  clearedStands,
  findList,
  LIST_DONE_SHOWN,
  listBoard,
  listDraft,
  listName,
  listRemoval,
  planTrip,
  removedText,
  removeList,
  tripToday,
  undoAdded,
  undoCleared,
  type Added,
} from '../modules/notes/list.ts'
import { ListEdit } from '../modules/notes/ListEdit.tsx'
import { ListPreview } from '../modules/notes/ListPreview.tsx'
import { ListRow } from '../modules/notes/ListRow.tsx'
import { noteAnchor } from '../modules/notes/NoteItem.tsx'
import { patternLine, patternLink } from '../modules/notes/repeat.ts'
import { REPEATS_TITLE } from '../modules/notes/Repeat.tsx'
import { answerStands } from '../modules/notes/review.ts'
import { useNotes } from '../modules/notes/useNotes.ts'
import { Fold } from '../shared/ui/Fold.tsx'
import { askToLeave, differs } from '../shared/ui/leave.ts'
import { useToday } from '../shared/ui/useToday.ts'
import { useUnsaved } from '../shared/ui/useUnsaved.ts'
import { Card, useCards, useTyped } from '../ui/card.ts'
import { useOpened } from '../ui/useOpened.ts'
import { SETTLE_MS, useSettled } from '../ui/useSettled.ts'
import { useScreenNames } from '../ui/useScreenNames.ts'

/** Выше стольких строк поле не растёт: пункты под ним должны быть видны. */
const FIELD_ROWS = 6
/** Сколько знаков в строке поля на телефоне — для браузера, который высоту по тексту не ставит. */
const ROW_CHARS = 24

function rowsOf(text: string): number {
  const rows = text.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / ROW_CHARS)), 0)
  return Math.min(FIELD_ROWS, rows)
}

/** Второе касание двойного — рядом с первым: ближе высоты строки, px. */
const SAME_SPOT = 44

function describe(error: unknown): string {
  return error instanceof Error ? error.message : 'Неизвестная ошибка'
}

/** Другой список — другой экран: ни набранное, ни «Отменить» к нему не переходят. */
export function List() {
  const { id = '' } = useParams()
  return <ListScreen key={id} id={id} />
}

/**
 * Экран списка `#/list/<id>` (Р-141): поле, которое делит набранное на пункты,
 * сами пункты с галочками и сделанное. Вход — «Списки» на «Сегодня» и «Заметках», Лента.
 * Внизу — над всем списком (Р-142): «Убрать сделанное», «Весь список — в план», «Править».
 */
function ListScreen({ id }: { id: string }) {
  const read = useNotes()
  const names = useScreenNames()
  const today = useToday()
  const [text, setText] = useState('')
  /** «Одним пунктом»: набранное не делится. */
  const [whole, setWhole] = useState(false)
  const captured = differs('', text)
  useUnsaved(captured)
  /** Что добавили последним: пункты — их снимает «Отменить» — и что не встало. */
  const [added, setAdded] = useState<Added | null>(null)
  /** Дело сменило вид или список и ушло отсюда: на его месте — отклик с «Отменить». */
  const [moved, setMoved] = useState<{ before: Note; after: Note } | null>(null)
  const [error, setError] = useState('')
  const [openId, setOpenId] = useState<string | null>(null)
  const { cards, typed } = useTyped(useCards(() => setOpenId(null)))
  /** Открытая карточка: правка из соседнего окна её с места не сдвигает (Р-135). */
  const held = useHeldNote(read, openId, typed)
  const { settling, act } = useSettled()
  /** Последняя галочка: когда и где. */
  const checked = useRef({ at: Number.NEGATIVE_INFINITY, y: Number.NaN })
  /** Что убрали последним «Убрать сделанное»: id — их возвращает «Отменить». */
  const [cleared, setCleared] = useState<string[]>([])
  /** «Править»: свой счёт набранного — чистым карточкам строк он не помеха. */
  const [editing, setEditing] = useState(false)
  const { cards: edits, typed: editTyped } = useTyped(useCards(() => setEditing(false)))
  /** Список, каким его видели: удалённый там не уносит с экрана набранное (Р-135). */
  const [seen, setSeen] = useState<Note | null>(null)
  const found = findList(id, read.notes ?? [])
  if (found !== null && found !== seen) setSeen(found)

  // Из Ленты и поиска — к раскрытой карточке пункта (Р-144).
  useOpened(read.notes !== null, (noteId) => {
    setOpenId(noteId)
    return noteAnchor(noteId)
  })

  /** Удаляют отсюда: пока экран не сменился, «Список не найден» не мелькает. Удалён — уходим на «Сегодня». */
  const [removing, setRemoving] = useState<'asked' | 'done' | null>(null)
  /** Итог удаления: пункты остались у замысла — сказано здесь же, и на «Сегодня» никто не уводит. */
  const [goneText, setGoneText] = useState('')
  const navigate = useNavigate()
  useEffect(() => {
    if (removing === 'done' && goneText === '') void navigate('/')
  }, [removing, goneText, navigate])

  if (read.error) return <p className="error">Записи не прочитались: {read.error}</p>
  if (read.notes === null) return null
  if (removing !== null && found === null) {
    if (goneText === '') return null
    return (
      <>
        <header className="screen-head">
          <h1 className="goal__title">Список «{seen ? listName(seen) : ''}» удалён</h1>
          <p className="muted">{goneText}</p>
        </header>
        <p>
          <Link to="/">К экрану «{names.today}»</Link>
        </p>
      </>
    )
  }

  const all = read.notes
  const list = found ?? (typed || captured || editTyped ? seen : null)
  if (list === null) {
    return (
      <>
        <header className="screen-head">
          <h1>Список не найден</h1>
          <p className="muted">Его удалили — либо адрес устарел.</p>
        </header>
        <p>
          <Link to="/">К экрану «{names.today}»</Link>
        </p>
      </>
    )
  }

  /** По нему строки и встают: открытая — на своём месте (Р-135). Сама строка показывает живую запись. */
  const board = listBoard(id, placed(all, held))
  const goals = goalsOf(all)

  // ─── Поле ────────────────────────────────────────────────────────────────

  function type(next: string) {
    setText(next)
    // «Одним пунктом» — про это набранное, а не про следующее.
    if (!next.trim()) setWhole(false)
  }

  /** Всё набранное — одним действием, по записям, какие лежат сейчас. */
  const add = () =>
    act(async () => {
      setError('')
      try {
        let skipped = ''
        const notes = await db.updateMany('notes', (fresh) => {
          const result = addToList(text, whole, id, fresh, today)
          skipped = result.skipped
          return result.notes
        })
        setAdded({ notes, skipped })
        setWhole(false)
        // Дописанное, пока писалось, остаётся.
        setText((now) => (now === text ? '' : now))
      } catch (failure) {
        setError(describe(failure))
      }
    })

  const undoable = added !== null && addedStands(added.notes, all)

  function unadd(notes: readonly Note[]) {
    const go = () =>
      void act(async () => {
        setError('')
        try {
          await db.updateMany('notes', (fresh) => undoAdded(notes, fresh))
          setAdded(null)
        } catch (failure) {
          setError(describe(failure))
        }
      })
    if (notes.some((note) => note.id === openId)) cards.ask(go)
    else go()
  }

  // ─── Весь список (Р-142) ─────────────────────────────────────────────────

  /** Несколько записей одним действием. Null — не записалось. */
  async function writeAll(change: (fresh: Note[]) => Note[]): Promise<Note[] | null> {
    setError('')
    try {
      return await db.updateMany('notes', change)
    } catch (failure) {
      setError(describe(failure))
      return null
    }
  }

  /** Раскрытая карточка сделанного уйдёт вместе со строкой: набрано в ней — сначала вопрос. */
  function clear() {
    const go = () =>
      void act(async () => {
        const gone = await writeAll((fresh) => clearDone(id, fresh))
        if (gone === null || gone.length === 0) return
        const ids = gone.map((note) => note.id)
        setCleared(ids)
        setOpenId((now) => (now !== null && ids.includes(now) ? null : now))
      })
    if (board.done.some((note) => note.id === openId)) cards.ask(go)
    else go()
  }

  const unclear = () =>
    act(async () => {
      if ((await writeAll((fresh) => undoCleared(id, cleared, fresh))) !== null) setCleared([])
    })

  const planned = tripToday(id, all, today) !== null

  /** Удаление уводит с экрана: о набранном — в поле, карточке, названии — спросить до записи. */
  function remove(drop: readonly string[]) {
    askToLeave(() => {
      setText('')
      setOpenId(null)
      setEditing(false)
      setRemoving('asked')
      let result = ''
      void writeAll((fresh) => {
        const gone = removeList(id, fresh, drop)
        result = removedText(id, fresh, gone)
        return gone
      }).then((gone) => {
        if (gone !== null) setGoneText(result)
        setRemoving(gone === null ? null : 'done')
      })
    })
  }

  // ─── Пункты ──────────────────────────────────────────────────────────────

  /** Правка одной записи поверх свежей. Запись уходит с места — её карточка закрывается. */
  async function write(noteId: string, change: (fresh: Note) => Note | null): Promise<Note | null> {
    setError('')
    try {
      const next = await db.update('notes', noteId, change)
      if (next === null) setError('запись удалили в другом окне или на другом устройстве')
      else setOpenId((now) => (now === noteId ? null : now))
      return next
    } catch (failure) {
      setError(describe(failure))
      return null
    }
  }

  /**
   * Галочки подряд не ждут, но отмеченное уходит, и на его место встаёт соседнее:
   * второе касание двойного — в ту же точку — отметило бы и его.
   */
  function check(note: Note, y: number) {
    // После «Убрать сделанное» страница короче, и под палец встаёт строка пункта.
    if (settling()) return
    const last = checked.current
    const now = performance.now()
    if (now - last.at < SETTLE_MS && Math.abs(y - last.y) < SAME_SPOT) return
    checked.current = { at: now, y }
    void write(note.id, note.status === 'done' ? reopen : (fresh) => markDone(fresh, today))
  }

  async function leave(before: Note, change: (fresh: Note) => Note) {
    const after = await write(before.id, change)
    if (after !== null) setMoved({ before, after })
  }

  const row = (note: Note) => (
    <ListRow
      key={note.id}
      note={liveOf(note, held)}
      laid={note}
      listId={id}
      notes={all}
      goals={goals}
      today={today}
      open={openId === note.id}
      cards={cards}
      onToggle={() => cards.ask(() => setOpenId(openId === note.id ? null : note.id))}
      onClose={() => setOpenId(null)}
      onError={setError}
      onCheck={(y) => check(note, y)}
      onPlan={(change) => void write(note.id, change)}
      onLeave={(change) => void leave(note, change)}
    />
  )

  /** Ушедшее из списка — на своём месте названо, куда делось: сменило вид или список, стало повтором. */
  // Стало повтором в другом окне — раскрытая карточка ещё на месте, и второй строки не надо.
  const turned = board.open.some((note) => note.id === openId)
    ? undefined
    : all.find((note) => note.id === openId && note.repeat !== undefined && listIdOf(note) === id)
  const movedTo = moved && listOf(moved.after, all)
  const movedGoal = moved ? goals.find((goal) => goal.id === goalIdOf(moved.after)) : undefined
  const gone: { note: Note; line: ReactNode } | null = turned
    ? {
        note: turned,
        line: (
          <>
            <span>Теперь повтор: {patternLine(turned)}</span>
            <Link to={patternLink(turned.id)}>«{REPEATS_TITLE}»</Link>
          </>
        ),
      }
    : moved && answerStands(moved.after, all.find((note) => note.id === moved.after.id))
      ? {
          note: moved.before,
          line: (
            <>
              {moved.after.kind === 'task' ? (
                <span>{relistedLine(movedTo && listName(movedTo))}</span>
              ) : (
                // Мысль при замысле в работе — у него, а не в неразобранном (Р-144).
                <span>
                  Теперь {KIND_NAMES[moved.after.kind].toLowerCase()} —{' '}
                  {movedGoal !== undefined ? inGoalLine(goalTitle(movedGoal)) : `на экране «${names.inbox}»`}
                </span>
              )}
              <button
                type="button"
                className="link-btn"
                onClick={() =>
                  void act(async () => {
                    await write(moved.after.id, (fresh) => movedBack(moved.before, fresh))
                    setMoved(null)
                  })
                }
              >
                Отменить
              </button>
            </>
          ),
        }
      : null
  /** Строки списка — и отклик на месте ушедшей: сделанное уходит из «Сделано». */
  const laidOut = (slot: 'tasks' | 'done') => {
    const notes = slot === 'done' ? board.done : board.open
    return gone !== null && slotOf(gone.note) === slot ? [...notes, gone.note].sort(SLOT_ORDER[slot]) : notes
  }
  const rows = laidOut('tasks')
  const doneRows = laidOut('done')
  const line = (note: Note) =>
    note === gone?.note ? (
      <li key="gone" className="plan-item">
        <p className="added goal-reply">{gone.line}</p>
      </li>
    ) : (
      row(note)
    )

  return (
    <>
      <header className="screen-head">
        <p className="muted">
          <Link to="/">{names.today}</Link> · {LIST_NAME}
        </p>
        <h1 className="goal__title">{listName(list)}</h1>
        <p className="muted">{listLeftText(board.open.length, board.done.length)}</p>
      </header>

      <section className="block">
        {found === null && (
          <p className="error">
            Список удалили в другом окне или на другом устройстве.
            {(typed || captured) && ' Набранное можно записать — оно ляжет в неразобранное.'}
          </p>
        )}
        <form
          className="list-add"
          onSubmit={(event) => {
            event.preventDefault()
            void add()
          }}
        >
          <div className="list-add__row">
            {/* Не `input`: он выбрасывает переносы вставленного текста. */}
            <textarea
              name="list-text"
              aria-label="Новые пункты"
              placeholder="Лампочка, краска"
              rows={rowsOf(text)}
              value={text}
              onChange={(event) => type(event.target.value)}
            />
            <button type="submit" className="btn" disabled={!captured}>
              Добавить
            </button>
          </div>
          <p className="muted list-add__hint">{LIST_HINT}</p>
          {captured && (
            <ListPreview text={text} draft={listDraft(text, whole, id, all)} whole={whole} onWhole={setWhole} />
          )}
        </form>
        {added && !captured && (undoable || added.skipped) && (
          <p className="added goal-reply">
            {undoable && <span>Добавлено {added.notes.length}</span>}
            {added.skipped && <span>{added.skipped}</span>}
            {undoable && (
              <button type="button" className="link-btn" onClick={() => unadd(added.notes)}>
                Отменить
              </button>
            )}
          </p>
        )}
        {error && <p className="error">Не записалось: {error}</p>}

        {rows.length > 0 && <ul className="plain">{rows.map(line)}</ul>}
      </section>

      {doneRows.length > 0 && (
        <Fold
          id={`list:done:${id}`}
          title={DONE_LABELS.task ?? ''}
          summary={board.done.length}
          // Раскрытую карточку блок сам не прячет: в ней могли набрать.
          folded={board.done.length > LIST_DONE_SHOWN && !board.done.some((note) => note.id === openId)}
          reveal={board.done.some((note) => note.id === openId)}
        >
          <ul className="plain">{doneRows.map(line)}</ul>
        </Fold>
      )}

      <section className="block list-all">
        {/* Вне «Сделано»: блок бывает свёрнут, а после «Убрать» его нет вовсе. */}
        {found !== null && board.done.length > 0 && (
          <div className="row row--wrap">
            <button type="button" className="btn" onClick={clear}>
              {CLEAR_DONE}
            </button>
          </div>
        )}
        {found !== null && clearedStands(id, cleared, all) && (
          <p className="added goal-reply">
            <span>{clearedText(cleared.length)}</span>
            <button type="button" className="link-btn" onClick={() => void unclear()}>
              Отменить
            </button>
          </p>
        )}
        <div className="row row--wrap">
          {found !== null &&
            (planned ? (
              <span className="muted">{LIST_IN_PLAN}</span>
            ) : (
              board.open.length > 0 && (
                <button
                  type="button"
                  className="btn"
                  onClick={() => void act(async () => void (await writeAll((fresh) => planTrip(id, fresh, today))))}
                >
                  {PLAN_LIST}
                </button>
              )
            ))}
          {(found !== null || editing) && (
            <button
              type="button"
              className="btn"
              aria-expanded={editing}
              onClick={() => {
                // Ряд сдвинулся после «Убрать сделанное» — второе касание двойного не сюда.
                if (!settling()) edits.ask(() => setEditing(!editing))
              }}
            >
              {EDIT_LIST}
            </button>
          )}
        </div>
        {editing && (
          <Card cards={edits}>
            <ListEdit
              list={found ?? { ...list, deleted: true }}
              removal={listRemoval(id, all)}
              onRemove={remove}
              onClose={() => setEditing(false)}
            />
          </Card>
        )}
      </section>
    </>
  )
}
