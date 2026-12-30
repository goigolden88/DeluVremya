import { Link, useSearchParams } from 'react-router-dom'
import { addMonths, monthOf, monthPeriod } from '../shared/core/dates.ts'
import { GoalsPeriod } from '../modules/notes/GoalsPeriod.tsx'
import { PlanPeriod } from '../modules/notes/PlanPeriod.tsx'
import { MonthDays } from '../modules/time/MonthDays.tsx'
import { PeriodNorms, PeriodTime } from '../modules/time/Period.tsx'
import { shiftTableNote } from '../modules/time/shifts.ts'
import { Shifts, useShifts } from '../modules/time/Shifts.tsx'
import { useSpent } from '../modules/time/useSpent.ts'
import { useScreenNames } from '../ui/useScreenNames.ts'
import { useToday } from '../shared/ui/useToday.ts'
import { monthChoices, monthLabel, monthTitle, runningText, viewedMonth } from './period.ts'
import { useRecordDates } from './useRecordDates.ts'

/** Адрес дня в учёте — у экрана, а не у модуля: модули маршрутов не знают. */
const dayHref = (day: string) => `#/time?day=${day}`

/**
 * Итоги месяца — экран `#/month?m=` (Р-54). Читает оба модуля и потому живёт
 * в `screens/` (Р-10). Записи о проведении нет: месяц читают, а решения
 * принимает обзор недели. Первым — «Что изменилось» словами (Р-122). Время против прошлого месяца блоками «По дням»
 * (Р-92), «Доли» и «Таблица» (Р-95), нормы по неделям месяца, план против факта (Р-55),
 * сделанное по замыслам — со временем (Р-150), — спискам и без них (Р-104, Р-145).
 */
export function Month() {
  const today = useToday()
  const names = useScreenNames()
  const [params, setParams] = useSearchParams()
  const month = viewedMonth(params.get('m'), today)
  const period = monthPeriod(month)
  const previous = addMonths(month, -1)
  const running = runningText(period, today, 'Месяц')
  const shifts = useShifts('month', period.from, today)
  const spent = useSpent(period)
  const choices = monthChoices(useRecordDates(), today, month)

  return (
    <>
      <header className="screen-head">
        <Link className="back" to="/">
          ← {names.today}
        </Link>
        <h1>Итоги месяца</h1>
        <div className="day-nav">
          <button
            type="button"
            className="icon-btn"
            aria-label="Предыдущий месяц"
            onClick={() => setParams({ m: previous })}
          >
            ‹
          </button>
          {/* Любой месяц — списком (Р-77): поля месяца нет в Firefox на компьютере. */}
          <select
            name="month"
            className="day-nav__date"
            aria-label="Выбрать месяц"
            value={month}
            onChange={(event) => setParams({ m: event.target.value })}
          >
            {choices.map((each) => (
              <option key={each} value={each}>
                {monthTitle(each)}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="icon-btn"
            aria-label="Следующий месяц"
            disabled={month === monthOf(today)}
            onClick={() => setParams({ m: addMonths(month, 1) })}
          >
            ›
          </button>
        </div>
        {running && <p className="muted">{running}</p>}
      </header>

      {/* Вывод раньше таблицы: что изменилось — словами (Р-122). */}
      <Shifts state={shifts} />

      <section className="block">
        <h2>Время месяца</h2>
        <PeriodTime
          period={period}
          today={today}
          scope="month"
          compare={{ period: monthPeriod(previous), label: monthLabel(previous), own: monthLabel(month) }}
          note={shiftTableNote(shifts.report)}
          chart={<MonthDays month={month} today={today} dayHref={dayHref} />}
        />
      </section>

      <section className="block">
        <h2>Нормы</h2>
        <PeriodNorms period={period} today={today} marks />
      </section>

      <section className="block">
        <h2>План против факта</h2>
        <PlanPeriod period={period} today={today} />
      </section>

      <GoalsPeriod period={period} span="месяц" today={today} spent={spent} />

      <p className="muted">
        <Link to={`/year?y=${month.slice(0, 4)}`}>Итоги года →</Link>
      </p>
    </>
  )
}
