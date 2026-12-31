import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { DateStr } from '../../shared/core/dates.ts'
import { db } from '../../app/core.ts'
import type { Note } from '../../app/model.ts'
import { Fold } from '../../shared/ui/Fold.tsx'
import { differs } from '../../shared/ui/leave.ts'
import { useUnsaved } from '../../shared/ui/useUnsaved.ts'
import { Card, useCards } from '../../ui/card.ts'
import {
  AHEAD_TITLE,
  aheadDailyText,
  aheadDayText,
  aheadLoadText,
  aheadSummary,
  dayText,
  durationText,
  firstLine,
  remindText,
} from './labels.ts'
import { futureLink, planNote } from './plan.ts'
import { parseRemindAt } from './remind.ts'
import { patternIdOf, patternLink, weekAhead } from './repeat.ts'

function describe(error: unknown): string {
  return error instanceof Error ? error.message : 'Неизвестная ошибка'
}

/**
 * Поле под днём: дело сразу встаёт на него. Остаётся открытым — дел бывает несколько.
 * `focus` — поле раскрыли кнопкой; стоит на экране само — клавиатура не выскакивает.
 */
export function AddToDay({
  day,
  name,
  today,
  focus = false,
}: {
  day: DateStr
  name: string
  today: DateStr
  focus?: boolean
}) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useUnsaved(differs('', text))

  async function add() {
    const draft = planNote(text, today, day)
    if (!draft || busy) return
    setBusy(true)
    setError('')
    try {
      await db.put('notes', draft)
      setText('')
    } catch (failure) {
      setError(describe(failure))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <form
        className="row ahead__add"
        onSubmit={(event) => {
          event.preventDefault()
          void add()
        }}
      >
        <input
          name="ahead-text"
          aria-label={`Дело на день: ${name}`}
          placeholder="Дело на этот день"
          autoFocus={focus}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <button type="submit" className="btn" disabled={busy || !text.trim()}>
          Добавить
        </button>
      </form>
      {error && <p className="error">Не записалось: {error}</p>}
    </>
  )
}

/**
 * Повтор, который выпадет на день: до своего дня пункта нет, отмечать
 * и переносить нечего — тап ведёт к самому повтору на «Заметках».
 */
export function RepeatRow({ item }: { item: Note }) {
  const remindAt = parseRemindAt(item.remindAt)
  return (
    <li className="plan-item">
      <div className="plan-item__row">
        <Link className="plan-item__text ahead__repeat" to={patternLink(patternIdOf(item) ?? '')}>
          <span role="img" aria-label="Повтор">
            ↻
          </span>
          <span className="ahead__repeat-text">{item.text}</span>
        </Link>
        {item.estMin !== undefined && <span className="muted plan-item__est">{durationText(item.estMin)}</span>}
      </div>
      {remindAt !== null && <span className="muted note__meta">{remindText(remindAt)}</span>}
    </li>
  )
}

/**
 * «Впереди» (Р-37, Р-121): ближайшая неделя по дням — дела, повторы и сколько
 * намечено, — а дальше только дни, на которые что-то поставлено рукой.
 * Ежедневные — одной строкой сверху, со своим временем: в счёте дней их нет (Р-130).
 * Повторы считаются по правилу, в базу отсюда пишется только дело из поля «+».
 * Название дня ведёт на его план целиком (Р-155).
 *
 * `row` — строка дела: та же, что в плане дня, её состояние держит `PlanDay`.
 */
export function PlanAhead({
  notes,
  today,
  row,
}: {
  notes: readonly Note[]
  today: DateStr
  row: (note: Note) => ReactNode
}) {
  /** День, под которым раскрыто поле «+». */
  const [addTo, setAddTo] = useState<DateStr | null>(null)
  /** Набранное в этом поле: «+» у другого дня или повторный его убирает (Р-132). */
  const fields = useCards(() => setAddTo(null))
  const week = weekAhead(notes, today)
  const dailyTime = aheadDailyText(week)

  return (
    <Fold id="today:ahead" title={AHEAD_TITLE} summary={aheadSummary(week)} folded>
      {week.daily.length > 0 && (
        <div className="ahead__daily">
          <span className="muted">
            <span role="img" aria-label="Повтор">
              ↻
            </span>{' '}
            Каждый день:
          </span>
          {week.daily.map((pattern, index) => (
            <span key={pattern.id} className="ahead__daily-item">
              <Link to={patternLink(pattern.id)}>{firstLine(pattern.text)}</Link>
              {parseRemindAt(pattern.remindAt) !== null && <span className="muted"> в {pattern.remindAt}</span>}
              {index < week.daily.length - 1 && ','}
            </span>
          ))}
          {dailyTime !== null && <span className="muted">· {dailyTime}</span>}
        </div>
      )}

      {week.days.map(({ day, notes: own, repeats, load }) => {
        const name = aheadDayText(day, today)
        return (
          <div key={day} className="ahead__day">
            <div className="ahead__head">
              <div className="ahead__title">
                <h3 className="unit__name">
                  <Link className="ahead__link" to={futureLink(day)}>
                    {name}
                  </Link>
                </h3>
                <span className="muted">{aheadLoadText(load)}</span>
              </div>
              <button
                type="button"
                className="icon-btn"
                aria-expanded={addTo === day}
                aria-label={`Добавить на день: ${name}`}
                onClick={() => fields.ask(() => setAddTo(addTo === day ? null : day))}
              >
                +
              </button>
            </div>
            {addTo === day && (
              <Card cards={fields}>
                <AddToDay day={day} name={name} today={today} focus />
              </Card>
            )}
            {own.length + repeats.length > 0 && (
              <ul className="plain">
                {own.map(row)}
                {repeats.map((item) => (
                  <RepeatRow key={item.id} item={item} />
                ))}
              </ul>
            )}
          </div>
        )
      })}

      {week.later.map((group) => (
        <div key={group.day} className="ahead__later">
          <h3 className="unit__name">
            <Link className="ahead__link" to={futureLink(group.day)}>
              {dayText(group.day, today)}
            </Link>
          </h3>
          <ul className="plain">{group.notes.map(row)}</ul>
        </div>
      ))}
    </Fold>
  )
}
