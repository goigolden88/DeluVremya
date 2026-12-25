import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { db } from '../../app/core.ts'
import { formatDateLong, type DateStr } from '../../shared/core/dates.ts'
import type { Category } from '../../app/model.ts'
import { differs } from '../../shared/ui/leave.ts'
import { useNow } from '../../shared/ui/useNow.ts'
import { useUnsaved } from '../../shared/ui/useUnsaved.ts'
import { activeCategories, MINUTES_PER_DAY } from './categories.ts'
import { categoryName } from './day.ts'
import { BLOCK_PROBLEMS, runningLine, savedLine, startedLine, UNKNOWN_CATEGORY } from './labels.ts'
import { blockProblem } from './retro.ts'
import { blockFromTimer, runningMinutes, stopMinutes, timerDate } from './timer.ts'
import type { Timer } from './useTimer.ts'

/** Как часто перерисовывать идущие минуты. Чаще минуты незачем, реже — отстаёт. */
const TICK_MS = 10_000

function describe(error: unknown): string {
  return error instanceof Error ? error.message : 'Неизвестная ошибка'
}

function backgroundName(categories: Category[], id: string | undefined): string | null {
  return id ? (categoryName(categories, id) ?? UNKNOWN_CATEGORY) : null
}

/** Строка идущего таймера на «Сегодня»: видно, что идёт, и где остановить. */
export function TimerLine({ timer, categories }: { timer: Timer; categories: Category[] }) {
  const now = useNow(TICK_MS, timer.timer !== null)
  if (!timer.timer) return null
  const name = categoryName(categories, timer.timer.categoryId) ?? UNKNOWN_CATEGORY
  const background = backgroundName(categories, timer.timer.bgCategoryId)
  return (
    <p className="added">
      <span className="lead">{runningLine(name, runningMinutes(timer.timer, now), background)}</span>
      <Link to="/time">Остановить →</Link>
    </p>
  )
}

/**
 * Таймер на «Времени»: запуск, остановка с правкой минут, сброс.
 *
 * Остановка не пишет сразу: сначала показывает минуты, которые запишутся,
 * и день, на который лягут. Забытый на ночь таймер правится до записи,
 * а не после.
 */
export function TimerPanel({ timer, categories, today }: { timer: Timer; categories: Category[]; today: DateStr }) {
  const active = activeCategories(categories)
  const [choice, setChoice] = useState('')
  const [backgroundChoice, setBackgroundChoice] = useState('')
  /** Минуты в поле остановки. Null — не останавливаем. */
  const [stopping, setStopping] = useState<string | null>(null)
  /** Что подставил «Стоп»: не тронули — терять нечего, таймер идёт дальше (Р-132). */
  const [offered, setOffered] = useState('')
  useUnsaved(timer.timer !== null && stopping !== null && differs(offered, stopping))
  const [problem, setProblem] = useState('')
  const [saved, setSaved] = useState('')
  const [busy, setBusy] = useState(false)
  /**
   * То же «занято», но видно сразу: второе касание до перерисовки застало бы
   * прежнее состояние и записало бы блок ещё раз (Р-114).
   */
  const working = useRef(false)
  const now = useNow(TICK_MS, timer.timer !== null && stopping === null)

  if (!timer.known) return null
  if (timer.error) return <p className="error">Таймер не прочитался: {timer.error}</p>

  async function run(action: () => Promise<void>) {
    if (working.current) return
    working.current = true
    setBusy(true)
    setProblem('')
    try {
      await action()
    } catch (failure) {
      setProblem(describe(failure))
    } finally {
      working.current = false
      setBusy(false)
    }
  }

  const running = timer.timer
  if (running === null) {
    const categoryId = active.some((each) => each.id === choice) ? choice : (active[0]?.id ?? '')
    const backgrounds = active.filter((each) => each.id !== categoryId)
    const background = backgrounds.some((each) => each.id === backgroundChoice) ? backgroundChoice : ''
    return (
      <>
        <div className="row row--wrap">
          <select
            name="timer-category"
            aria-label="Категория таймера"
            value={categoryId}
            onChange={(event) => setChoice(event.target.value)}
          >
            {active.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn btn--primary"
            disabled={!categoryId}
            onClick={() =>
              void run(async () => {
                setSaved('')
                await timer.start(categoryId, background || undefined)
              })
            }
          >
            Старт
          </button>
        </div>
        <label className="field">
          <span>Фоном — необязательно</span>
          <select name="timer-bg" value={background} onChange={(event) => setBackgroundChoice(event.target.value)}>
            <option value="">нет</option>
            {backgrounds.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
          </select>
        </label>
        {saved && <p className="muted">{saved}</p>}
        {problem && <p className="error">{problem}</p>}
      </>
    )
  }

  const name = categoryName(categories, running.categoryId) ?? UNKNOWN_CATEGORY
  const date = timerDate(running)

  if (stopping === null) {
    return (
      <>
        <p className="lead">
          {runningLine(name, runningMinutes(running, now), backgroundName(categories, running.bgCategoryId))}
        </p>
        <p className="muted">{startedLine(new Date(running.startedAt), date, today)}</p>
        <div className="row">
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => {
              const minutes = String(stopMinutes(running, new Date()))
              setOffered(minutes)
              setStopping(minutes)
            }}
          >
            Стоп
          </button>
        </div>
        {problem && <p className="error">{problem}</p>}
      </>
    )
  }

  const save = () => {
    const minutes = Number(stopping)
    const found = blockProblem({ categoryId: running.categoryId, minutes, date }, today)
    if (found) {
      setProblem(BLOCK_PROBLEMS[found])
      return
    }
    void run(async () => {
      // Сначала id в настройку, потом блок: обрыв до сброса не даст второго (Р-114).
      const claimed = await timer.claimBlock(running)
      await db.put('time', blockFromTimer(claimed, minutes))
      await timer.clear()
      setStopping(null)
      setSaved(savedLine(name, minutes, date, today))
    })
  }

  // noValidate: иначе браузер сам не пустит ноль минут своей подсказкой
  // на своём языке, и наша причина с пределами не покажется.
  return (
    <form
      className="form"
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        save()
      }}
    >
      <label className="field">
        <span>
          {name} — минут, ляжет на {formatDateLong(date)}
        </span>
        <input
          name="timer-minutes"
          type="number"
          inputMode="numeric"
          min={1}
          max={MINUTES_PER_DAY}
          value={stopping}
          onChange={(event) => setStopping(event.target.value)}
        />
      </label>
      {problem && <p className="error">{problem}</p>}
      <div className="form__actions">
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await timer.clear()
              setStopping(null)
              setSaved('')
            })
          }
        >
          Сбросить
        </button>
        <button type="button" className="btn" disabled={busy} onClick={() => setStopping(null)}>
          Продолжить
        </button>
        <button type="submit" className="btn btn--primary" disabled={busy}>
          Записать
        </button>
      </div>
    </form>
  )
}
