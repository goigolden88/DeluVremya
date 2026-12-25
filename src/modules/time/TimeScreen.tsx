import { Link, useSearchParams } from 'react-router-dom'
import { addDays, formatDateLong, type DateStr } from '../../shared/core/dates.ts'
import { useToday } from '../../shared/ui/useToday.ts'
import { useScreenNames } from '../../ui/useScreenNames.ts'
import { viewedDay } from './day.ts'
import { windowNote } from './labels.ts'
import { MeasureBlock } from './Measure.tsx'
import { dayWindow } from './sleep.ts'
import { SpecialDay } from './Special.tsx'
import { TimeDay } from './TimeDay.tsx'
import { useSleep } from './useSleep.ts'
import { WeekProgress } from './Week.tsx'

/**
 * Учёт времени — экран `/time`. Сюда ведёт ярлык «Учесть время» по долгому
 * тапу на иконке (`?go=time`, Р-16): адрес зашит в установленное приложение
 * и меняться не должен.
 *
 * Прошлый день — тот же экран с `?day=ГГГГ-ММ-ДД` (Р-25): день в адресе
 * переживает перезагрузку и кнопку «назад», а без параметра — сегодня.
 *
 * `reminds` — придёт ли на устройстве напоминание о дне: знает `app.tsx`,
 * нужно блоку «Неделя-замер».
 */
export function TimeScreen({ reminds }: { reminds: () => Promise<boolean> }) {
  const today = useToday()
  const names = useScreenNames()
  const sleep = useSleep()
  const [params, setParams] = useSearchParams()
  const day = viewedDay(params.get('day'), today)
  const isToday = day === today

  // Сегодняшний — без параметра: ровно тот адрес, что открывает ярлык.
  const show = (next: DateStr) => setParams(next === today ? {} : { day: next })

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
        {!isToday && (
          <button type="button" className="link-btn" onClick={() => show(today)}>
            К сегодняшнему дню
          </button>
        )}
      </header>

      {/* Особые дни (Р-91): плашка периода или кнопка отметки — про показанный день. */}
      <SpecialDay key={`special:${day}`} day={day} />

      {/* Ключ — день: отклик «Отменить» и форма «задним числом» — про свой день. */}
      <TimeDay key={day} day={day} today={today} />

      {/* Нормы — про идущую неделю: на прошлом дне они сбивали бы с толку. */}
      {isToday && <WeekProgress today={today} />}

      {/* Неделя-замер (Р-123) — запасной ход, свёрнутым внизу; тоже про сейчас. */}
      {isToday && <MeasureBlock today={today} reminds={reminds} />}

      <p className="muted">{windowNote(dayWindow(sleep.records, day))}</p>
    </>
  )
}
