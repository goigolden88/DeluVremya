import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { weekStart, type DateStr } from '../../shared/core/dates.ts'
import { askToLeave } from '../../shared/ui/leave.ts'
import { db } from '../../app/core.ts'
import type { Note } from '../../app/model.ts'
import { goalBoard, goalLink } from './goal.ts'
import { freedByGoal, listIds, markDone } from './inbox.ts'
import {
  DONE_LABELS,
  firstLine,
  freedOf,
  LEAVE_LABEL,
  leftLine,
  lyingText,
  plannedLine,
  reachedLine,
  SOMEDAY_TITLE,
  somedayLine,
  stillText,
  STUCK_TITLE,
} from './labels.ts'
import { withPlan } from './plan.ts'
import {
  answerStands,
  stillStuck,
  stuckQuestion,
  withAsked,
  withSomeday,
  type Stuck,
  type StuckMemory,
} from './review.ts'
import { readStuck, saveStuck } from './stuckStore.ts'
import { useNotes } from './useNotes.ts'

function describe(error: unknown): string {
  return error instanceof Error ? error.message : 'Неизвестная ошибка'
}

/**
 * Сколько после ответа не слушать касаний, мс: на месте кнопок встаёт
 * «Отменить», и второе касание двойного попало бы уже в неё.
 */
const SETTLE_MS = 500

/** Последний ответ: запись до него и какой он её оставил. */
type Answer = { week: DateStr; before: Note; after: Note; text: string }

/**
 * «Вопрос недели» на «Сегодня» (Р-128): одно самое давнее дело или замысел
 * из списков обзора (Р-46, Р-47), ответ одним касанием, рядом — «Отменить».
 * Спрашивать нечего — нет и блока. Пороги и то, не время ли обзора, знает экран.
 */
export function StuckQuestion({
  today,
  staleDays,
  goalDays,
  observed,
}: {
  today: DateStr
  staleDays: number
  goalDays: number
  /** Наблюдения недели: достигнутый замысел в неразобранное их не возвращает (Р-106). */
  observed: ReadonlySet<string>
}) {
  // Вместе с удалёнными: «Отменить» сверяет и запись, которую удалил ответ.
  const { notes } = useNotes({ includeDeleted: true })
  const [memory, setMemory] = useState<StuckMemory | null>(null)
  const [last, setLast] = useState<Answer | null>(null)
  const [error, setError] = useState('')
  const busy = useRef(false)
  const settledAt = useRef(Number.NEGATIVE_INFINITY)

  useEffect(() => {
    let alive = true
    readStuck()
      .then((read) => {
        if (alive) setMemory(read)
      })
      // Память не прочиталась — молчим: иначе спросили бы об одном и том же дважды.
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])

  const asked =
    notes === null || memory === null
      ? null
      : stuckQuestion(notes, today, { stale: staleDays, goal: goalDays }, memory)
  const askedId = asked?.note.id ?? null

  // Показан — запомнен: до конца недели вопрос тот же, и снова о нём не скоро.
  useEffect(() => {
    if (memory === null || askedId === null) return
    const next = withAsked(memory, askedId, today)
    if (next === memory) return
    setMemory(next)
    saveStuck(next).catch((failure: unknown) => setError(describe(failure)))
  }, [memory, askedId, today])

  if (notes === null || memory === null) return null

  function settling(): boolean {
    return busy.current || performance.now() - settledAt.current < SETTLE_MS
  }

  async function act(action: () => Promise<void>) {
    if (settling()) return
    busy.current = true
    setError('')
    try {
      await action()
    } catch (failure) {
      setError(describe(failure))
    } finally {
      busy.current = false
      settledAt.current = performance.now()
    }
  }

  /** `write` — правка записи; отдаёт, какой она легла в базу. */
  const answer = (stuck: Stuck, text: string, write: (note: Note) => Promise<Note | undefined>) =>
    act(async () => {
      const answered = { ...memory, answered: true }
      // Запись — из базы, а не с экрана: её могли поправить в другом окне.
      const before = await db.get('notes', stuck.note.id)
      await saveStuck(answered)
      if (before && stillStuck(stuck, before, listIds(notes ?? []))) {
        let after: Note | undefined
        try {
          after = await write(before)
        } catch (failure) {
          await saveStuck(memory)
          throw failure
        }
        if (after) setLast({ week: weekStart(today), before, after, text })
      }
      setMemory(answered)
    })

  const undo = ({ before, after }: Answer) =>
    act(async () => {
      // «Пусть лежит» записи не меняло — возвращать нечего, только вопрос.
      if (answerStands(after, await db.get('notes', after.id))) {
        if (after !== before) await db.put('notes', before)
        const open = { ...memory, answered: false }
        await saveStuck(open)
        setMemory(open)
      }
      setLast(null)
    })

  const problem = error && <p className="error">Не записалось: {error}</p>

  if (asked === null) {
    if (last === null || last.week !== weekStart(today)) return null
    const undoable = answerStands(last.after, notes.find((note) => note.id === last.after.id))
    return (
      <section className="block stuck">
        <h2>{STUCK_TITLE}</h2>
        <p className="added stuck__done">
          <span>{last.text}</span>
          {undoable && (
            <button
              type="button"
              className="link-btn"
              onClick={() => {
                // Пункт уйдёт из плана вместе с карточкой, а в ней могли набрать (Р-132).
                // Второе касание двойного не слушается — и не спрашивает.
                if (!settling()) askToLeave(() => void undo(last))
              }}
            >
              Отменить
            </button>
          )}
        </p>
        {problem}
      </section>
    )
  }

  const { note } = asked
  const leave = (
    <button type="button" className="btn" onClick={() => void answer(asked, leftLine(), async (same) => same)}>
      {LEAVE_LABEL}
    </button>
  )

  return (
    <section className="block stuck">
      <h2>{STUCK_TITLE}</h2>
      <p className="muted">{asked.kind === 'goal' ? stillText(asked.since) : lyingText(note, today)}</p>
      <p className="stuck__text">{asked.kind === 'goal' ? firstLine(note.text) : note.text}</p>
      {asked.kind === 'goal' ? (
        <div className="row row--wrap">
          {/* Открыл — тоже ответ: вернётся на «Сегодня» — вопроса уже нет. */}
          <Link
            className="btn"
            to={goalLink(note.id)}
            onClick={(event) => {
              if (settling()) event.preventDefault()
              else saveStuck({ ...memory, answered: true }).catch(() => {})
            }}
          >
            Открыть замысел
          </Link>
          <button
            type="button"
            className="btn"
            onClick={() => {
              const left = goalBoard(note, notes, today).left
              const freed = freedOf(freedByGoal(note.id, notes, observed))
              void answer(asked, reachedLine(left, freed), (goal) => db.put('notes', markDone(goal, today)))
            }}
          >
            {DONE_LABELS.goal}
          </button>
          {leave}
        </div>
      ) : (
        <div className="row row--wrap">
          <button
            type="button"
            className="btn"
            onClick={() => void answer(asked, plannedLine(today, today), (task) => db.put('notes', withPlan(task, today)))}
          >
            На сегодня
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => void answer(asked, somedayLine(), (task) => db.put('notes', withSomeday(task)))}
          >
            {SOMEDAY_TITLE}
          </button>
          <button
            type="button"
            className="btn"
            onClick={() =>
              void answer(asked, 'Удалено', async (task) => {
                await db.remove('notes', task.id)
                return db.get('notes', task.id)
              })
            }
          >
            Удалить
          </button>
          {leave}
        </div>
      )}
      {problem}
    </section>
  )
}
