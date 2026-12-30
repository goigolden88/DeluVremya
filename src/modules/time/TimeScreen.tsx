import { Link, useSearchParams } from 'react-router-dom'
import { addDays, formatDateLong, type DateStr } from '../../shared/core/dates.ts'
import { askToLeave } from '../../shared/ui/leave.ts'
import { useToday } from '../../shared/ui/useToday.ts'
import { Card } from '../../ui/card.ts'
import { useHeldDay } from '../../ui/heldDay.ts'
import { useScreenNames } from '../../ui/useScreenNames.ts'
import { viewedDay } from './day.ts'
import { DAY_HELD, windowNote } from './labels.ts'
import { MeasureBlock } from './Measure.tsx'
import { dayWindow } from './sleep.ts'
import { SpecialDay } from './Special.tsx'
import { TimeDay } from './TimeDay.tsx'
import { useSleep } from './useSleep.ts'
import type { TimedThings } from './useTimedThing.ts'
import { useTimer } from './useTimer.ts'
import { WeekProgress } from './Week.tsx'

/**
 * Учёт времени — экран `/time`. Сюда ведёт ярлык «Учесть время» по долгому
 * тапу на иконке (`?go=time`, Р-16): адрес зашит в установленное приложение
 * и меняться не должен.
 *
 * Прошлый день — тот же экран с `?day=ГГГГ-ММ-ДД` (Р-25): день в адресе
 * переживает перезагрузку и кнопку «назад», а без параметра — сегодня.
 * Наступила полночь, а здесь набрано, — весь экран остаётся на прежнем дне,
 * пока не запишут, не сотрут или не закроют форму (Р-133).
 *
 * `reminds` — придёт ли на устройстве напоминание о дне: знает `app.tsx`,
 * нужно блоку «Неделя-замер». `things` — дела для таймера (Р-149): их знает
 * `screens/Time.tsx`.
 */
export function TimeScreen({ reminds, things }: { reminds: () => Promise<boolean>; things: TimedThings }) {
  const timer = useTimer()
  const today = useToday()
  const names = useScreenNames()
  const sleep = useSleep()
  const [params, setParams] = useSearchParams()
  const asked = params.get('day')
  // День из адреса от полуночи не меняется — держать нужно только сегодняшний (Р-133).
  const held = useHeldDay(today, asked === null || viewedDay(asked, today) !== asked)
  const day = viewedDay(asked, held.day)
  const isToday = day === today
  /** Сегодняшний — или тот, что был сегодняшним, пока на нём дописывают. */
  const isCurrent = day === held.day

  // Сегодняшний — без параметра: ровно тот адрес, что открывает ярлык.
  const show = (next: DateStr) => {
    // С удержанного дня на новый адрес тот же — маршруты о набранном не спросят.
    if (next === today && held.day !== today) askToLeave(held.release)
    else setParams(next === today ? {} : { day: next })
  }

  return (
    <>
      <header className="screen-head">
        <div className="screen-head__row">
          <h1>{names.time}</h1>
          <div className="screen-head__tools">
            <Link className="gear" to="/time/categories" aria-label="Категории">
              <span aria-hidden="true">☰</span>
            </Link>
          </div>
        </div>
        <div className="day-nav">
          <button type="button" className="icon-btn" aria-label="Предыдущий день" onClick={() => show(addDays(day, -1))}>
            ‹
          </button>
          {/* Календарь — поле даты браузера (Р-27): к дню месяцы назад
              одним выбором, а не сотней тапов «‹». */}
          <input
            type="date"
            name="day"
            className="day-nav__date"
            aria-label="Выбрать день"
            max={today}
            value={day}
            onChange={(event) => {
              // Пустое — поле очистили крестиком: переходить некуда.
              if (event.target.value) show(viewedDay(event.target.value, today))
            }}
          />
          <button
            type="button"
            className="icon-btn"
            aria-label="Следующий день"
            disabled={isToday}
            onClick={() => show(addDays(day, 1))}
          >
            ›
          </button>
        </div>
        <p className="muted">
          {formatDateLong(day)}
          {isToday && ' · сегодня'}
        </p>
        {held.day !== today && <p>{DAY_HELD}</p>}
        {!isToday && (
          <button type="button" className="link-btn" onClick={() => show(today)}>
            К сегодняшнему дню
          </button>
        )}
      </header>

      {/* Набранное здесь держит день после полуночи (Р-133). */}
      <Card cards={held.inside}>
        {/* Особые дни (Р-91): плашка периода или кнопка отметки — про показанный день. */}
        <SpecialDay key={`special:${day}`} day={day} />

        {/* Ключ — день: отклик «Отменить» и форма «задним числом» — про свой день. */}
        <TimeDay key={day} day={day} today={today} current={isCurrent} timer={timer} things={things} />
      </Card>

      {/* Нормы — про идущую неделю: на прошлом дне они сбивали бы с толку. */}
      {isCurrent && <WeekProgress today={day} />}

      {/* Неделя-замер (Р-123) — запасной ход, свёрнутым внизу; тоже про сейчас:
          начинается с настоящего сегодня, а не с удержанного дня. */}
      {isCurrent && <MeasureBlock today={today} reminds={reminds} />}

      <p className="muted">{windowNote(dayWindow(sleep.records, day))}</p>
    </>
  )
}
