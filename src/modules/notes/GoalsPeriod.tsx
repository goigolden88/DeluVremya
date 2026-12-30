import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { DateStr, Period } from '../../shared/core/dates.ts'
import { Fold } from '../../shared/ui/Fold.tsx'
import { db } from '../../app/core.ts'
import type { Note } from '../../app/model.ts'
import { useSettled } from '../../ui/useSettled.ts'
import { goalBoard, goalLink, goalTitle, undoReply } from './goal.ts'
import { goalsPeriod, listsPeriod, loosePeriod, type Spent, type StillGoal } from './goalPeriod.ts'
import { listLink } from './inbox.ts'
import {
  doneDayText,
  doneName,
  doneNamesText,
  GOALS_PERIOD_BASIS,
  GOALS_PERIOD_TITLE,
  goalMoveText,
  goalsStillText,
  goalStillText,
  goalsUndatedText,
  inPlanText,
  inWeekText,
  listDoneText,
  LISTS_TITLE,
  listsPeriodBasis,
  LOOSE_TITLE,
  looseText,
  moreStillText,
  nextText,
  PLAN_WEEK,
  shortText,
  STILL_SHOWN,
  unbroken,
  undatedDoneText,
} from './labels.ts'
import { listName } from './list.ts'
import { isOverdue, takeWeek } from './plan.ts'
import { answerStands } from './review.ts'
import { useNotes } from './useNotes.ts'

function describe(error: unknown): string {
  return error instanceof Error ? error.message : 'Неизвестная ошибка'
}

/** Поставленное отсюда «На неделю»: какой запись была и какой стала. */
type Put = { before: Note; after: Note }

/** Название — вход на свой экран, под ним — что сделано. */
function MoveRow({ to, name, children }: { to: string; name: string; children: ReactNode }) {
  return (
    <Link className="move-row" to={to}>
      <span className="move-row__main">
        <span className="move-row__name">{name}</span>
        {children}
      </span>
      <span className="shelf__go muted" aria-hidden="true">
        ›
      </span>
    </Link>
  )
}

/**
 * Блоки «Замыслы», «Списки» и «Без замысла» обзора недели и итогов месяца (Р-104,
 * Р-145): что сделано за промежуток — названиями, — и тап на экран замысла или списка.
 * Нечего сказать — блока нет.
 *
 * `span` — «неделю», «месяц». `still` — назвать и замыслы без движения. `live` — ещё и
 * сегодняшнее: что дальше по замыслам, с «На неделю», и сколько осталось в списках.
 * `spent` — минуты, записанные из дел за эти же дни (Р-150), — от экрана: про учёт модуль
 * не знает. Null — ещё читаются.
 */
export function GoalsPeriod({
  period,
  span,
  today,
  spent,
  still: withStill = false,
  live = false,
}: {
  period: Period
  span: string
  today: DateStr
  spent: Spent | null
  still?: boolean
  live?: boolean
}) {
  const read = useNotes()
  /** По id замысла: поставленное стоит на своём месте, а не сменяется следующим «дальше». */
  const [puts, setPuts] = useState<Readonly<Record<string, Put>>>({})
  const [error, setError] = useState('')
  const { act } = useSettled()

  if (read.error) {
    return (
      <section className="block">
        <h2>{GOALS_PERIOD_TITLE}</h2>
        <p className="error">Записи не прочитались: {read.error}</p>
      </section>
    )
  }
  // Без минут замысел успел бы встать среди стоящих и на глазах переехать.
  if (read.notes === null || spent === null) return null

  const notes = read.notes
  const { goals, moves, still, undated } = goalsPeriod(notes, period, spent)
  const stood = withStill ? still : []
  const lists = listsPeriod(notes, period)
  const loose = loosePeriod(notes, period)

  const change = (action: () => Promise<void>) =>
    act(async () => {
      setError('')
      try {
        await action()
      } catch (failure) {
        setError(describe(failure))
      }
    })

  const put = (goal: Note, next: Note) =>
    change(async () => {
      const was: { note: Note | null } = { note: null }
      const after = await db.update('notes', next.id, (fresh) => {
        const taken = takeWeek(next, fresh, today)
        was.note = taken && fresh
        return taken
      })
      const before = was.note
      if (before !== null && after !== null) setPuts((now) => ({ ...now, [goal.id]: { before, after } }))
    })

  const undo = (goal: Note, { before, after }: Put) =>
    change(async () => {
      await db.update('notes', after.id, (fresh) =>
        answerStands(after, fresh) ? undoReply({ act: 'planned', before, after, next: true }, fresh, goal.id) : null,
      )
      setPuts(({ [goal.id]: _undone, ...rest }) => rest)
    })

  /** «Дальше» под замыслом в работе; нет такого дела — ничего. */
  function step(goal: Note) {
    if (!live) return null
    const done = puts[goal.id]
    if (done && answerStands(done.after, notes.find((note) => note.id === done.after.id))) {
      return (
        <div className="move-next">
          <span className="move-next__text">{nextText(done.after)}</span>
          <p className="added goal-reply">
            <span>{inWeekText(done.after)}</span>
            <button
              type="button"
              className="link-btn"
              aria-label={`Отменить: ${shortText(done.after.text)}`}
              onClick={() => void undo(goal, done)}
            >
              Отменить
            </button>
          </p>
        </div>
      )
    }
    const { next } = goalBoard(goal, notes, today)
    if (next === null) return null
    return (
      <div className="move-next">
        <span className="move-next__text">
          {nextText(next)}
          {next.plannedFor !== null && <span className="muted move-next__day">{inPlanText(next)}</span>}
        </span>
        {/* Уже в плане — переставлять нечего; просроченное ждёт нового дня. */}
        {(next.plannedFor === null || isOverdue(next, today)) && (
          <button
            type="button"
            className="preset"
            aria-label={`${PLAN_WEEK}: ${shortText(next.text)}`}
            onClick={() => void put(goal, next)}
          >
            {PLAN_WEEK}
          </button>
        )}
      </div>
    )
  }

  const stillRow = ({ goal, since }: StillGoal) => (
    <li key={goal.id} className="move">
      <MoveRow to={goalLink(goal.id)} name={goalTitle(goal)}>
        <span className="move-row__text muted">{goalStillText(since, span)}</span>
      </MoveRow>
      {step(goal)}
    </li>
  )

  return (
    <>
      {goals > 0 && (
        <section className="block">
          <h2>{GOALS_PERIOD_TITLE}</h2>
          {moves.length + stood.length === 0 ? (
            <p className="muted">{goalsStillText(span)}</p>
          ) : (
            <ul className="plain moves">
              {moves.map((move) => {
                const recorded = goalMoveText(move)
                return (
                  <li key={move.goal.id} className="move">
                    <MoveRow to={goalLink(move.goal.id)} name={goalTitle(move.goal)}>
                      {move.done.count > 0 && <span className="move-row__text">{doneNamesText(move.done)}</span>}
                      {recorded && <span className="move-row__text muted">{unbroken(recorded)}</span>}
                    </MoveRow>
                    {step(move.goal)}
                  </li>
                )
              })}
              {stood.slice(0, STILL_SHOWN).map(stillRow)}
            </ul>
          )}
          {stood.length > STILL_SHOWN && (
            <Fold sub folded id="period:still" title={moreStillText(stood.length - STILL_SHOWN)}>
              <ul className="plain moves">{stood.slice(STILL_SHOWN).map(stillRow)}</ul>
            </Fold>
          )}
          {error && <p className="error">Не записалось: {error}</p>}
          <p className="muted moves__basis">{GOALS_PERIOD_BASIS}</p>
          {undated > 0 && <p className="muted moves__basis">{goalsUndatedText(undated)}</p>}
        </section>
      )}

      {lists.moves.length > 0 && (
        <section className="block">
          <h2>{LISTS_TITLE}</h2>
          <ul className="plain moves">
            {lists.moves.map(({ list, done, left }) => (
              <li key={list.id} className="move">
                <MoveRow to={listLink(list.id)} name={listName(list)}>
                  <span className="move-row__text muted">{listDoneText(done, live ? left : null)}</span>
                </MoveRow>
              </li>
            ))}
          </ul>
          <p className="muted moves__basis">{listsPeriodBasis(live)}</p>
          {lists.undated > 0 && <p className="muted moves__basis">{undatedDoneText(lists.undated)}</p>}
        </section>
      )}

      {loose.count > 0 && (
        <section className="block">
          <h2>{LOOSE_TITLE}</h2>
          <Fold sub folded id="period:loose" title={looseText(loose.count)}>
            <ul className="plain">
              {loose.lines.map((line) => (
                <li key={line.id} className="loose-done">
                  {doneName(line)} <span className="muted">— {doneDayText(line)}</span>
                </li>
              ))}
            </ul>
          </Fold>
          {loose.undated > 0 && <p className="muted moves__basis">{undatedDoneText(loose.undated)}</p>}
        </section>
      )}
    </>
  )
}
