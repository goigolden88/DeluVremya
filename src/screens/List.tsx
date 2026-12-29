import { useRef, useState, type ReactNode } from 'react'
import { Link, useParams } from 'react-router-dom'
import { db } from '../app/core.ts'
import type { Note } from '../app/model.ts'
import { movedBack, SLOT_ORDER } from '../modules/notes/goal.ts'
import { liveOf, placed, useHeldNote } from '../modules/notes/heldNote.ts'
import { goalsOf, listIdOf, markDone, reopen } from '../modules/notes/inbox.ts'
import {
  DONE_LABELS,
  KIND_NAMES,
  LIST_HINT,
  LIST_NAME,
  listLeftText,
  listPreviewText,
  listSkippedText,
  SPLIT_LABEL,
  WHOLE_LABEL,
} from '../modules/notes/labels.ts'
import {
  addedStands,
  captureForList,
  findList,
  LIST_DONE_SHOWN,
  listBoard,
  listDraft,
  listName,
  splitItems,
  undoAdded,
  type ListDraft,
} from '../modules/notes/list.ts'
import { ListRow } from '../modules/notes/ListRow.tsx'
import { patternLine, patternLink } from '../modules/notes/repeat.ts'
import { REPEATS_TITLE } from '../modules/notes/Repeat.tsx'
import { answerStands } from '../modules/notes/review.ts'
import { useNotes } from '../modules/notes/useNotes.ts'
import { Fold } from '../shared/ui/Fold.tsx'
import { differs } from '../shared/ui/leave.ts'
import { useToday } from '../shared/ui/useToday.ts'
import { useUnsaved } from '../shared/ui/useUnsaved.ts'
import { useCards, useTyped } from '../ui/card.ts'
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

/** Что добавили последним: пункты — их снимает «Отменить» — и что не встало. */
type Added = { notes: Note[]; skipped: string }

/**
 * Экран списка `#/list/<id>` (Р-141): поле, которое делит набранное на пункты,
 * сами пункты с галочками и сделанное. Вход — «Списки» на «Сегодня» и Лента.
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
  const [added, setAdded] = useState<Added | null>(null)
  /** Дело сменило вид и ушло из списка: на его месте — отклик с «Отменить». */
  const [moved, setMoved] = useState<{ before: Note; after: Note } | null>(null)
  const [error, setError] = useState('')
  const [openId, setOpenId] = useState<string | null>(null)
  const { cards, typed } = useTyped(useCards(() => setOpenId(null)))
  /** Открытая карточка: правка из соседнего окна её с места не сдвигает (Р-135). */
  const held = useHeldNote(read, openId, typed)
  const { act } = useSettled()
  /** Последняя галочка: когда и где. */
  const checked = useRef({ at: Number.NEGATIVE_INFINITY, y: Number.NaN })
  /** Список, каким его видели: удалённый там не уносит с экрана набранное (Р-135). */
  const [seen, setSeen] = useState<Note | null>(null)
  const found = findList(id, read.notes ?? [])
  if (found !== null && found !== seen) setSeen(found)

  if (read.error) return <p className="error">Записи не прочитались: {read.error}</p>
  if (read.notes === null) return null

  const all = read.notes
  const list = found ?? (typed || captured ? seen : null)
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

  const draft = listDraft(text, whole, id, all)
  const skipped = listSkippedText(draft)
  const divisible = splitItems(text).length > 1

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
        let result: ListDraft = draft
        const notes = await db.updateMany('notes', (fresh) => {
          result = listDraft(text, whole, id, fresh)
          return captureForList(result.add, today, id)
        })
        setAdded({ notes, skipped: listSkippedText(result) })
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
      alive={found !== null}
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

  /** Ушедшее из списка — на своём месте названо, куда делось: сменило вид или стало повтором. */
  // Стало повтором в другом окне — раскрытая карточка ещё на месте, и второй строки не надо.
  const turned = board.open.some((note) => note.id === openId)
    ? undefined
    : all.find((note) => note.id === openId && note.repeat !== undefined && listIdOf(note) === id)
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
              <span>
                Теперь {KIND_NAMES[moved.after.kind].toLowerCase()} — на экране «{names.inbox}»
              </span>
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
  const rows = gone === null ? board.open : [...board.open, gone.note].sort(SLOT_ORDER.tasks)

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
            Список удалили в другом окне или на другом устройстве. Набранное можно записать — оно ляжет в неразобранное.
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
            <div className="list-add__preview">
              {draft.add.length > 0 && <span>{listPreviewText(draft.add, whole)}</span>}
              {skipped && <span>{skipped}</span>}
              {divisible && (
                <button type="button" className="link-btn" onClick={() => setWhole(!whole)}>
                  {whole ? SPLIT_LABEL : WHOLE_LABEL}
                </button>
              )}
            </div>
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

        {rows.length > 0 && (
          <ul className="plain">
            {rows.map((note) =>
              note === gone?.note ? (
                <li key="gone" className="plan-item">
                  <p className="added goal-reply">{gone.line}</p>
                </li>
              ) : (
                row(note)
              ),
            )}
          </ul>
        )}
      </section>

      {board.done.length > 0 && (
        <Fold
          id={`list:done:${id}`}
          title={DONE_LABELS.task ?? ''}
          summary={board.done.length}
          // Раскрытую карточку блок сам не прячет: в ней могли набрать.
          folded={board.done.length > LIST_DONE_SHOWN && !board.done.some((note) => note.id === openId)}
        >
          <ul className="plain">{board.done.map(row)}</ul>
        </Fold>
      )}
    </>
  )
}
