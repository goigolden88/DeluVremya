import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { feedDateText } from '../shared/core/feed.ts'
import { db } from '../app/core.ts'
import type { Note, NoteKind } from '../app/model.ts'
import {
  attachable,
  attachDetail,
  captureForGoal,
  findAttachable,
  findGoal,
  goalBoard,
  goalTitle,
  goalVision,
  replyStands,
  replyText,
  SLOT_ORDER,
  slotOf,
  undoReply,
  withNext,
  type GoalReply,
  type GoalSlot,
} from '../modules/notes/goal.ts'
import { goalTime } from '../modules/notes/goalPeriod.ts'
import { GoalRepeat, GoalRow } from '../modules/notes/GoalRow.tsx'
import { liveOf, placed, useHeldNote } from '../modules/notes/heldNote.ts'
import {
  freedByGoal,
  goalProgress,
  goalsOf,
  inboxLink,
  markDone,
  queryWords,
  reopen,
  tasksOfGoal,
  withGoal,
  withKind,
} from '../modules/notes/inbox.ts'
import {
  DONE_LABELS,
  firstLine,
  freedOf,
  goalGoneText,
  KIND_NAMES,
  KIND_PLURALS,
  MAKE_TASK,
  progressText,
  reachedLine,
  shortText,
  SOMEDAY_TITLE,
  unbroken,
} from '../modules/notes/labels.ts'
import { noteAnchor, NoteLinks } from '../modules/notes/NoteItem.tsx'
import { NoteText, useNoteText } from '../modules/notes/NoteText.tsx'
import { fromSomeday } from '../modules/notes/review.ts'
import { useNotes } from '../modules/notes/useNotes.ts'
import { useSpent } from '../modules/time/useSpent.ts'
import { Fold } from '../shared/ui/Fold.tsx'
import { askToLeave, differs } from '../shared/ui/leave.ts'
import { useUnsaved } from '../shared/ui/useUnsaved.ts'
import { Card, useCards, useTyped } from '../ui/card.ts'
import { useOpened } from '../ui/useOpened.ts'
import { useScreenNames } from '../ui/useScreenNames.ts'
import { useToday } from '../shared/ui/useToday.ts'
import { observedIds } from './review.ts'
import { useReviews } from './useReview.ts'

/** Сколько сделанного видно сразу; остальное — «Ещё N». */
const DONE_SHOWN = 5

/**
 * Сколько после ответа не слушать касаний, мс: на месте дела «Дальше» встаёт
 * следующее, и второе касание двойного поставило бы в план и его.
 */
const SETTLE_MS = 500

function describe(error: unknown): string {
  return error instanceof Error ? error.message : 'Неизвестная ошибка'
}

/** Другой замысел — другой экран: ни набранное, ни «Отменить» к нему не переходят. */
export function Goal() {
  const { id = '' } = useParams()
  return <GoalScreen key={id} id={id} />
}

/**
 * Экран замысла `#/goal/<id>` (Р-103, Р-139). Сверху вниз: зачем, что дальше,
 * дела, мысли, сделанное, отложенное; внизу — «Прикрепить», «Править», «Достигнут».
 *
 * Карточки раскрываются здесь же (Р-30). «Дальше» и «Дела» — строки одного списка:
 * дело, которое стало «дальше» или перестало им быть, переезжает вместе с раскрытой
 * карточкой и набранным в ней.
 *
 * Вход — полка «Замыслы» на «Заметках» (Р-144), Лента, название замысла в плане
 * и «замыслы без движения» обзора. `?open=` раскрывает карточку записи.
 */
function GoalScreen({ id }: { id: string }) {
  const read = useNotes()
  const names = useScreenNames()
  const today = useToday()
  /** «Новое дело» и «Мысль»: поле мысли раскрывает кнопка, набранное «Отмена» только прячет. */
  const [task, setTask] = useState('')
  const [thought, setThought] = useState('')
  const [thinking, setThinking] = useState(false)
  const captured = differs('', task) || (thinking && differs('', thought))
  useUnsaved(captured)
  /** Открыт выбор «Прикрепить» и что в его поиске. */
  const [attaching, setAttaching] = useState(false)
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState('')
  const [error, setError] = useState('')
  /** Последнее действие с записью — его снимает «Отменить». */
  const [reply, setReply] = useState<GoalReply | null>(null)
  /** Последнее «Достигнут» — его снимает «Отменить». */
  const [reached, setReached] = useState(false)
  const [openId, setOpenId] = useState<string | null>(null)
  const { cards, typed } = useTyped(useCards(() => setOpenId(null)))
  /** Открытая карточка: правка из соседнего окна её с места не сдвигает (Р-135). */
  const held = useHeldNote(read, openId, typed)
  /** «Править»: свой счёт набранного — чистым карточкам строк он не помеха. */
  const [editing, setEditing] = useState(false)
  const { cards: edits, typed: editTyped } = useTyped(useCards(() => setEditing(false)))
  /** Сколько раз нажали «Написать, зачем»: каждое ставит курсор в поле. */
  const [asked, setAsked] = useState(0)
  /** Всё сделанное, а не последние. */
  const [allDone, setAllDone] = useState(false)
  const working = useRef(false)
  const settledAt = useRef(Number.NEGATIVE_INFINITY)
  /** Замысел, каким его видели: удалённый там не уносит с экрана набранное (Р-135). */
  const [seen, setSeen] = useState<Note | null>(null)
  const found = findGoal(id, read.notes ?? [])
  if (found !== null && found !== seen) setSeen(found)

  // Из Ленты, поиска и «Мысли из прошлого» — к раскрытой карточке записи (Р-144).
  useOpened(read.notes !== null, (noteId) => {
    setOpenId(noteId)
    return noteAnchor(noteId)
  })

  /** Наблюдения недели: в неразобранное они не возвращаются (Р-106). */
  const { reviews } = useReviews()
  /** Время, записанное из дел, — за всё время (Р-150). Читается — строка пока без него. */
  const spent = useSpent()
  /** Замысел удаляют или делают делом: пока экран не сменился, «не найден» не мелькает. `to` — куда уйти, уже записано. */
  const [leaving, setLeaving] = useState<{ to: string | null } | null>(null)
  const navigate = useNavigate()
  useEffect(() => {
    if (leaving !== null && leaving.to !== null) void navigate(leaving.to)
  }, [leaving, navigate])

  if (read.error) return <p className="error">Записи не прочитались: {read.error}</p>
  if (read.notes === null) return null
  if (leaving !== null && found === null) return null

  const all = read.notes
  const kept = typed || editTyped || captured ? seen : null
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
  const active = goal.status === 'open'
  const vision = goalVision(goal)
  /** По ним строки и встают: открытая — на своём месте (Р-135). Сама строка показывает живую запись. */
  const board = goalBoard(goal, placed(all, held), today)
  const goals = goalsOf(all)
  /** Что ляжет в неразобранное без замысла; у достигнутого — уже там. */
  const freed = freedOf(freedByGoal(goalId, all, observedIds(reviews ?? [])))
  const meta = [progressText(goalProgress(goalId, all), spent && goalTime(tasksOfGoal(goalId, all), spent))]
  if (!active) meta.unshift(goal.doneOn ? `достигнут ${feedDateText(goal.doneOn)}` : 'достигнут')

  const shownReply = reply && replyStands(reply, all.find((note) => note.id === reply.after.id), goalId) ? reply : null

  /** Записать одно поле поверх свежей записи. Null — записи нет или ошибка. */
  async function write(noteId: string, change: (fresh: Note) => Note | null): Promise<Note | null> {
    setError('')
    setSaved('')
    try {
      const next = await db.update('notes', noteId, change)
      if (next === null) setError('запись удалили в другом окне или на другом устройстве')
      return next
    } catch (failure) {
      setError(describe(failure))
      return null
    }
  }

  /**
   * Действие строки. `shifts` — на её место встаёт соседняя: второе касание двойного
   * досталось бы ей. Галочки подряд не ждут: на месте отмеченного — строка отклика.
   */
  async function act(go: () => Promise<void>, shifts: boolean) {
    if (working.current || performance.now() - settledAt.current < SETTLE_MS) return
    working.current = true
    try {
      await go()
    } finally {
      working.current = false
      if (shifts) settledAt.current = performance.now()
    }
  }

  /** Правка записи, после которой есть что отменить. Запись уходит с места — карточка закрывается. */
  function change(what: GoalReply['act'], before: Note, edit: (fresh: Note) => Note | null) {
    const next = before.id === board.next?.id
    return act(async () => {
      const after = await write(before.id, edit)
      if (after === null) return
      setReply({ act: what, before, after, next })
      setOpenId((now) => (now === before.id ? null : now))
    }, next)
  }

  /** Правка, которую отменяют тем же касанием наоборот: снять галочку, «Вернуть». */
  const putBack = (note: Note, edit: (fresh: Note) => Note) =>
    act(async () => {
      if ((await write(note.id, edit)) === null) return
      setReply(null)
      setOpenId((now) => (now === note.id ? null : now))
    }, true)

  /** «Отменить» уносит запись с места: набрано в её карточке — сначала вопрос. */
  function undo(last: GoalReply) {
    const go = () =>
      void act(async () => {
        if ((await write(last.after.id, (fresh) => undoReply(last, fresh, goalId))) !== null) setReply(null)
      }, true)
    if (openId === last.after.id) cards.ask(go)
    else go()
  }

  async function add(kind: NoteKind) {
    const draft = captureForGoal(kind === 'task' ? task : thought, today, kind, goalId)
    if (!draft) return
    setBusy(true)
    setSaved('')
    setError('')
    try {
      await db.put('notes', draft)
      if (kind === 'task') setTask('')
      else {
        setThought('')
        setThinking(false)
      }
    } catch (failure) {
      setError(describe(failure))
    } finally {
      setBusy(false)
    }
  }

  async function attach(note: Note) {
    if ((await write(note.id, (fresh) => withGoal(fresh, goalId))) === null) return
    setAttaching(false)
    setQuery('')
    setSaved(`Прикреплено: ${KIND_NAMES[note.kind].toLowerCase()}`)
  }

  async function reach() {
    if ((await write(goalId, (fresh) => markDone(fresh, today))) === null) return
    setReply(null)
    setReached(true)
  }

  async function unreach() {
    if ((await write(goalId, reopen)) !== null) setReached(false)
  }

  /**
   * «Удалить» и «Сделать делом» уводят с экрана: о набранном в любом поле — спросить до
   * записи. `to` — куда уйти: стал делом — к его карточке в неразобранном.
   */
  const giveUp = (what: 'delete' | 'task') =>
    askToLeave(() => {
      const back = active ? freed : freedOf([])
      const asks = what === 'delete' || back.tasks + back.thoughts > 0
      if (asks && !window.confirm(goalGoneText(goal, what, back))) return
      setTask('')
      setThought('')
      setThinking(false)
      setOpenId(null)
      setEditing(false)
      setLeaving({ to: null })
      const write =
        what === 'delete' ? db.remove('notes', goalId) : db.update('notes', goalId, (fresh) => withKind(fresh, 'task'))
      write.then(
        () => setLeaving({ to: what === 'delete' ? '/inbox' : inboxLink(goalId) }),
        (failure: unknown) => {
          setLeaving(null)
          setError(describe(failure))
        },
      )
    })

  /** «Написать, зачем»: раскрыть «Править» и поставить курсор. */
  function writeVision() {
    setEditing(true)
    setAsked((count) => count + 1)
  }

  const answer = (last: GoalReply): ReactNode => (
    <p className="added goal-reply">
      <span>{replyText(last, goalId, today)}</span>
      <button type="button" className="link-btn" onClick={() => undo(last)}>
        Отменить
      </button>
    </p>
  )

  const row = (note: Note, next = false, side?: ReactNode) => (
    <GoalRow
      key={note.id}
      note={liveOf(note, held)}
      laid={note}
      goalId={goalId}
      next={next}
      notes={all}
      goals={goals}
      today={today}
      open={openId === note.id}
      cards={cards}
      onToggle={() => cards.ask(() => setOpenId(openId === note.id ? null : note.id))}
      onClose={() => setOpenId(null)}
      onError={setError}
      onCheck={() =>
        void (note.status === 'done' ? putBack(note, reopen) : change('done', note, (fresh) => markDone(fresh, today)))
      }
      onDone={() => void change('done', note, (fresh) => markDone(fresh, today))}
      onMarked={(after) => {
        setReply({ act: 'done', before: note, after, next })
        setOpenId(null)
      }}
      onPlan={(edit) => void change('planned', note, edit)}
      onLeave={(edit) => void change('moved', note, edit)}
      onDetach={() => void change('moved', note, (fresh) => withGoal(fresh, null))}
      onMakeNext={
        active && !next && slotOf(note) === 'tasks' && note.plannedFor === null
          ? () => void write(goalId, (fresh) => withNext(fresh, note.id))
          : undefined
      }
      side={side}
      below={
        shownReply?.act === 'planned' && shownReply.after.id === note.id && (next || !shownReply.next)
          ? answer(shownReply)
          : undefined
      }
    />
  )

  /** Кнопка справа — действие со своей записью: набрано в её карточке — сначала вопрос. */
  const side = (note: Note, label: string, title: string, go: () => void) => (
    <button
      type="button"
      className="preset goal-row__btn"
      aria-label={`${title}: ${shortText(note.text)}`}
      onClick={() => (openId === note.id ? cards.ask(go) : go())}
    >
      {label}
    </button>
  )

  /** Ушедшая со своего места запись: строка отклика стоит там, где стояла она. */
  const ghost = shownReply && shownReply.act !== 'planned' && !shownReply.next ? shownReply : null
  const listed = (slot: GoalSlot): Note[] =>
    ghost && slotOf(ghost.before) === slot ? [...board[slot], ghost.before].sort(SLOT_ORDER[slot]) : board[slot]
  const line = (note: Note, buttons?: (note: Note) => ReactNode) =>
    ghost && note === ghost.before ? (
      <li key="reply" className="plan-item">
        {answer(ghost)}
      </li>
    ) : (
      row(note, false, buttons?.(note))
    )

  const tasks = listed('tasks')
  const thoughts = listed('thoughts')
  const done = listed('done')
  const someday = listed('someday')
  /** К записи пришли по ссылке, а её блок свёрнут — он раскрывается (Р-78). */
  const holdsOpen = (notes: readonly Note[]) => notes.some((note) => note.id === openId)
  // Раскрытая карточка не прячется, даже когда новые отметки сдвинули её за предел.
  const doneShown = done.filter((note, index) => allDone || index < DONE_SHOWN || note.id === openId)

  /**
   * «Дальше» и «Дела» — один массив, а не два блока разметки: ключи React сверяет
   * внутри массива, и только так раскрытая карточка переезжает с набранным.
   */
  const taskList: ReactNode[] = []
  if (active && board.next) taskList.push(row(board.next, true))
  else if (active) {
    taskList.push(
      <li key="none" className="goal-next">
        <span className="muted">Дальше: дела нет</span>
      </li>,
    )
  }
  if (shownReply?.next && !(shownReply.act === 'planned' && shownReply.after.id === board.next?.id)) {
    taskList.push(<li key="reply-next">{answer(shownReply)}</li>)
  }
  if (tasks.length > 0 || board.repeats.length > 0) {
    taskList.push(
      <li key="head" className="goal-head">
        <h2>
          {KIND_PLURALS.task}
          {board.tasks.length > 0 && <span className="fold__summary"> · осталось {board.tasks.length}</span>}
        </h2>
      </li>,
    )
  }
  taskList.push(
    ...tasks.map((note) => line(note)),
    ...board.repeats.map((pattern) => <GoalRepeat key={pattern.id} pattern={pattern} />),
  )

  const thoughtForm = thinking ? (
    <form
      className="form goal-think"
      onSubmit={(event) => {
        event.preventDefault()
        void add('thought')
      }}
    >
      <label className="field">
        <span>Мысль к замыслу</span>
        <textarea
          name="goal-thought"
          className="inbox__field"
          autoFocus
          value={thought}
          onChange={(event) => setThought(event.target.value)}
        />
      </label>
      <div className="form__actions">
        <button type="submit" className="btn btn--primary" disabled={busy || !thought.trim()}>
          Записать
        </button>
        <button type="button" className="btn" onClick={() => setThinking(false)}>
          Отмена
        </button>
      </div>
    </form>
  ) : (
    <div className="row row--wrap goal-think">
      <button type="button" className="btn" onClick={() => setThinking(true)}>
        Добавить мысль
      </button>
    </div>
  )

  return (
    <>
      <header className="screen-head">
        <p className="muted">
          <Link to="/inbox">{names.inbox}</Link> · {KIND_NAMES.goal.toLowerCase()}
        </p>
        <h1 className="goal__title">{goalTitle(goal)}</h1>
        {vision ? (
          <p className="goal__vision">{vision}</p>
        ) : (
          <button type="button" className="link-btn goal__why" onClick={writeVision}>
            Написать, зачем
          </button>
        )}
        <p className="muted">{unbroken(meta.join(' · '))}</p>
      </header>

      <section className="block">
        {/* Не сворачивается: за «Дальше» и делами сюда и приходят. */}
        <ul className="plain">{taskList}</ul>

        <form
          className="row goal-add"
          onSubmit={(event) => {
            event.preventDefault()
            void add('task')
          }}
        >
          <input
            name="goal-task"
            aria-label="Новое дело"
            placeholder="Новое дело"
            value={task}
            onChange={(event) => setTask(event.target.value)}
          />
          <button type="submit" className="btn" disabled={busy || !task.trim()}>
            Добавить
          </button>
        </form>
        {error && <p className="error">Не записалось: {error}</p>}
      </section>

      {thoughts.length > 0 ? (
        <Fold id="goal:thoughts" title={KIND_PLURALS.thought} summary={board.thoughts.length} reveal={holdsOpen(thoughts)}>
          <ul className="plain">
            {thoughts.map((note) =>
              line(note, (each) =>
                side(each, MAKE_TASK, MAKE_TASK, () =>
                  void change('moved', each, (fresh) => withKind(fresh, 'task')),
                ),
              ),
            )}
          </ul>
          {thoughtForm}
        </Fold>
      ) : (
        <section className="block">{thoughtForm}</section>
      )}

      {done.length > 0 && (
        <Fold id="goal:done" title="Сделано" summary={board.done.length} reveal={holdsOpen(done)}>
          <ul className="plain">{doneShown.map((note) => line(note))}</ul>
          {doneShown.length < done.length && (
            <button type="button" className="btn goal-more" onClick={() => setAllDone(true)}>
              Ещё {done.length - doneShown.length}
            </button>
          )}
        </Fold>
      )}

      {someday.length > 0 && (
        <Fold id="goal:someday" title={SOMEDAY_TITLE} summary={board.someday.length} folded reveal={holdsOpen(someday)}>
          <ul className="plain">
            {someday.map((note) =>
              line(note, (each) => side(each, 'Вернуть', 'Вернуть', () => void putBack(each, fromSomeday))),
            )}
          </ul>
        </Fold>
      )}

      <section className="block">
        <div className="row row--wrap">
          <button
            type="button"
            className="btn"
            aria-expanded={attaching}
            onClick={() => {
              setAttaching(!attaching)
              setQuery('')
              setSaved('')
            }}
          >
            Прикрепить
          </button>
          <button
            type="button"
            className="btn"
            aria-expanded={editing}
            onClick={() =>
              edits.ask(() => {
                setEditing(!editing)
                setAsked(0)
              })
            }
          >
            Править
          </button>
          {active && (
            <button type="button" className="btn" onClick={() => void reach()}>
              {DONE_LABELS.goal}
            </button>
          )}
        </div>
        {saved && <p className="muted goal-reply">{saved}</p>}
        {reached && !active && (
          <p className="added goal-reply">
            <span>{reachedLine(board.left, freed)}</span>
            <button type="button" className="link-btn" onClick={() => void unreach()}>
              Отменить
            </button>
          </p>
        )}
        {attaching && (
          <AttachPicker
            goalId={goalId}
            all={all}
            query={query}
            onQuery={setQuery}
            onPick={(note) => void attach(note)}
            onClose={() => {
              setAttaching(false)
              setQuery('')
            }}
          />
        )}
        {editing && (
          <Card cards={edits}>
            <GoalEdit goal={goal} asked={asked} onError={setError} />
            {/* Раньше — в карточке замысла на «Заметках» (Р-144). */}
            {found !== null && (
              <div className="row row--wrap goal-form">
                {active && (
                  <button type="button" className="btn" onClick={() => giveUp('task')}>
                    {MAKE_TASK}
                  </button>
                )}
                <button type="button" className="btn btn--danger" onClick={() => giveUp('delete')}>
                  Удалить
                </button>
              </div>
            )}
          </Card>
        )}
      </section>
    </>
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
    <div className="form goal-form">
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

/**
 * Текст замысла и ссылки из него. `asked` — сколько раз нажали
 * «Написать, зачем»: курсор встаёт в конец, а видения нет — на новую строку,
 * иначе набранное дописалось бы к названию.
 */
function GoalEdit({ goal, asked, onError }: { goal: Note; asked: number; onError: (message: string) => void }) {
  const text = useNoteText(goal, { onError })
  useUnsaved(text.dirty)
  const field = useRef<HTMLTextAreaElement>(null)
  /** На какое нажатие курсор уже поставлен. */
  const [ready, setReady] = useState(0)

  if (asked > 0 && ready !== asked) {
    setReady(asked)
    if (!text.draft.includes('\n')) text.set(`${text.draft}\n`)
  }
  useEffect(() => {
    if (ready === 0 || !field.current) return
    const end = field.current.value.length
    field.current.focus()
    field.current.setSelectionRange(end, end)
  }, [ready])

  return (
    <div className="form goal-form">
      <NoteLinks text={goal.text} />
      <NoteText form={text} name="goal-text" rows={6} label="Текст: первая строка — название, дальше — видение" field={field} />
    </div>
  )
}
