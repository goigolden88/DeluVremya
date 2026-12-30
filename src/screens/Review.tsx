import { useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { addDays, formatPeriod, weekPeriod, weekStart, type DateStr } from '../shared/core/dates.ts'
import { db } from '../app/core.ts'
import { captureNote, noteRef } from '../modules/notes/inbox.ts'
import { GoalsPeriod } from '../modules/notes/GoalsPeriod.tsx'
import { durationText } from '../modules/notes/labels.ts'
import { PlanPeriod } from '../modules/notes/PlanPeriod.tsx'
import { RecallWeeks } from '../modules/notes/Recall.tsx'
import { StaleReview } from '../modules/notes/StaleReview.tsx'
import { useNotes } from '../modules/notes/useNotes.ts'
import { calledByMeasure } from '../modules/time/measure.ts'
import { PeriodTime } from '../modules/time/Period.tsx'
import { shiftTableNote } from '../modules/time/shifts.ts'
import { FirstShift, Shifts, useShifts } from '../modules/time/Shifts.tsx'
import { useMeasure } from '../modules/time/useMeasure.ts'
import { useSpent } from '../modules/time/useSpent.ts'
import { WeekNorms } from '../modules/time/Week.tsx'
import { WeekdayPattern } from '../modules/time/Weekdays.tsx'
import { quoted } from '../ui/screenNames.ts'
import { useScreenNames } from '../ui/useScreenNames.ts'
import { differs } from '../shared/ui/leave.ts'
import { useToday } from '../shared/ui/useToday.ts'
import { useUnsaved } from '../shared/ui/useUnsaved.ts'
import {
  doneText,
  familySummaryUrl,
  isRecentWeek,
  markReviewed,
  REVIEW_MINUTES,
  reviewCall,
  reviewOf,
  viewedWeek,
} from './review.ts'
import { closedMonth, monthLabel } from './period.ts'
import { useReviews, useThresholds } from './useReview.ts'

const MINUTE = 60 * 1000

function describe(error: unknown): string {
  return error instanceof Error ? error.message : 'Неизвестная ошибка'
}

/**
 * Обзор недели — экран `#/review?week=` (Р-41). Читает оба модуля и потому
 * живёт в `screens/` (Р-10): расчёты — в модулях, каждый своё, здесь они
 * сведены шагами по порядку. Последний шаг — наблюдение недели обычной
 * мыслью (Р-49) и запись обзора, одна на неделю (Р-42).
 */
export function Review() {
  const today = useToday()
  const names = useScreenNames()
  const [params, setParams] = useSearchParams()
  const week = viewedWeek(params.get('week'), today)
  const current = week === weekStart(today)
  const closed = closedMonth(week, today)
  const reviews = useReviews()
  const thresholds = useThresholds()
  const notes = useNotes()
  const shifts = useShifts('week', week, today)
  const spent = useSpent(weekPeriod(week))
  /** С какого момента идёт обзор — чтобы сказать, сколько он занял. */
  const opened = useRef(Date.now())
  const [text, setText] = useState('')
  useUnsaved(differs('', text))
  // Форма переживает смену недели: брошенное наблюдение легло бы в чужую (Р-132).
  // По адресу, а не по самой неделе: в полночь она сменяется сама, без вопроса.
  const [typedAt, setTypedAt] = useState(params.get('week'))
  if (typedAt !== params.get('week')) {
    setTypedAt(params.get('week'))
    setText('')
  }
  const [saved, setSaved] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const done = reviews.reviews === null ? null : reviewOf(reviews.reviews, week)
  const linked =
    done === null || notes.notes === null
      ? []
      : notes.notes.filter((note) => !note.deleted && (done.refs ?? []).includes(noteRef(note.id)))

  async function finish() {
    setBusy(true)
    setError('')
    setSaved('')
    try {
      const thought = captureNote(text, today, 'thought')
      if (thought) await db.put('notes', thought)
      await db.put('reviews', markReviewed(done, week, new Date().toISOString(), thought ? [noteRef(thought.id)] : []))
      setText('')
      const spent = Math.max(1, Math.round((Date.now() - opened.current) / MINUTE))
      setSaved(done === null ? `Обзор записан · занял ${durationText(spent)}` : 'Наблюдение записано')
    } catch (failure) {
      setError(describe(failure))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <header className="screen-head">
        <Link className="back" to="/">
          ← {names.today}
        </Link>
        <h1>Обзор недели</h1>
        <div className="day-nav">
          <button
            type="button"
            className="icon-btn"
            aria-label="Предыдущая неделя"
            onClick={() => setParams({ week: addDays(week, -7) })}
          >
            ‹
          </button>
          {/* Любая неделя — полем даты (Р-77): любой день открывает свою неделю. */}
          <input
            type="date"
            name="week"
            className="day-nav__date"
            aria-label="Выбрать неделю — любой её день"
            max={today}
            value={week}
            onChange={(event) => {
              // Пустое — поле очистили крестиком: переходить некуда.
              if (event.target.value) setParams({ week: viewedWeek(event.target.value, today) })
            }}
          />
          <button
            type="button"
            className="icon-btn"
            aria-label="Следующая неделя"
            disabled={current}
            onClick={() => setParams({ week: addDays(week, 7) })}
          >
            ›
          </button>
        </div>
        <p className="muted">
          {formatPeriod(weekPeriod(week))} · {done ? doneText(done) : 'Обзор не проведён'}
          {current && ' · неделя ещё идёт'}
        </p>
      </header>

      {/* Ради этого обзор и открывают: что изменилось — словами (Р-122). */}
      <Shifts state={shifts} />

      {/* Неделя закрыла месяц — итоги месяца отсюда (Р-54): отдельного зова у них нет. */}
      {closed && (
        <section className="block">
          <h2>{monthLabel(closed)} закончился</h2>
          <p>
            <Link className="btn" to={`/month?m=${closed}`}>
              Итоги месяца
            </Link>
          </p>
        </section>
      )}

      {reviews.error && <p className="error">Обзоры не прочитались: {reviews.error}</p>}

      <section className="block">
        <h2>Время недели</h2>
        {/* Против прошлой недели — тем же вторым столбцом, что у месяца (Р-105). */}
        <PeriodTime
          period={weekPeriod(week)}
          today={today}
          scope="review"
          compare={{ period: weekPeriod(addDays(week, -7)), label: 'Прошлая неделя', own: 'Неделя' }}
          note={shiftTableNote(shifts.report)}
        />
      </section>

      {/* Что свойственно дню недели — за много недель, окно идёт за обозреваемой (Р-110). */}
      <section className="block">
        <h2>По дням недели</h2>
        <WeekdayPattern week={week} today={today} />
      </section>

      <section className="block">
        <h2>План против факта</h2>
        <PlanPeriod period={weekPeriod(week)} today={today} />
      </section>

      <section className="block">
        <h2>Нормы</h2>
        <WeekNorms week={week} today={today} />
      </section>

      <GoalsPeriod
        period={weekPeriod(week)}
        span="неделю"
        today={today}
        spent={spent}
        still
        live={isRecentWeek(week, today)}
      />

      <section className="block">
        <h2>Висяки и замыслы</h2>
        {thresholds && <StaleReview today={today} staleDays={thresholds.stale} goalDays={thresholds.goal} />}
      </section>

      <section className="block">
        <h2>Возврат</h2>
        <RecallWeeks week={week} />
      </section>

      <section className="block">
        <h2>Наблюдение недели</h2>
        {linked.length > 0 && (
          <ul className="plain">
            {linked.map((note) => (
              <li key={note.id} className="recall">
                {note.text}
              </li>
            ))}
          </ul>
        )}
        <form
          className="form"
          onSubmit={(event) => {
            event.preventDefault()
            void finish()
          }}
        >
          <label className="field">
            <span>Что заметил за неделю — необязательно</span>
            <textarea name="observation" value={text} onChange={(event) => setText(event.target.value)} />
          </label>
          <p className="muted">
            Запишется мыслью: будет здесь и в «Ленте», в неразобранное {quoted(names.inbox)} не ляжет —
            разбирать в итоге недели нечего. Через несколько недель вернётся в обзоре.
          </p>
          <div className="form__actions">
            <button
              type="submit"
              className="btn btn--primary"
              disabled={busy || reviews.reviews === null || (done !== null && !text.trim())}
            >
              {done ? 'Записать наблюдение' : 'Обзор проведён'}
            </button>
          </div>
        </form>
        {saved && <p className="added">{saved}</p>}
        {error && <p className="error">Не записалось: {error}</p>}
      </section>

      {/* Факты соседей — не здесь, а в метаприложении (Р-86): только ссылка. */}
      <section className="block">
        <h2>Факты соседей</h2>
        <p>
          <a
            className="btn"
            href={familySummaryUrl(window.location.origin, import.meta.env.BASE_URL)}
            target="_blank"
            rel="noopener"
          >
            Сводка семьи
          </a>
        </p>
        <p className="muted">В «Тотальном Учёте» — факты соседей за неделю: здоровье, еда, деньги.</p>
      </section>
    </>
  )
}

/**
 * Карточка на «Сегодня»: в воскресенье и понедельник, пока обзор недели
 * не проведён (Р-41). Звать только к одной неделе — долг не копится. К неделе
 * закончившегося замера зовёт его карточка, и второго зова нет (Р-123).
 */
export function ReviewCall({ today }: { today: DateStr }) {
  const reviews = useReviews()
  const measure = useMeasure()
  if (reviews.reviews === null || measure === null) return null
  const week = reviewCall(reviews.reviews, today)
  if (week === null || calledByMeasure(measure, week, today)) return null

  return (
    <section className="block">
      <h2>Обзор недели ждёт</h2>
      {/* Первая из фраз «Что изменилось» — повод открыть (Р-122). */}
      <FirstShift week={week} today={today} />
      <p className="muted">{formatPeriod(weekPeriod(week))} — шаги по порядку, минут на {REVIEW_MINUTES}.</p>
      <p>
        <Link className="btn btn--primary" to="/review">
          Провести обзор
        </Link>
      </p>
    </section>
  )
}
