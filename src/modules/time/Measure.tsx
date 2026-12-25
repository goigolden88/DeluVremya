import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { weekPeriod, type DateStr } from '../../shared/core/dates.ts'
import { Fold } from '../../shared/ui/Fold.tsx'
import {
  acknowledged,
  againText,
  dayText,
  fullWeeks,
  fullWeekText,
  measureAbout,
  measureAgain,
  measurePhase,
  measureResult,
  measureStart,
  nextWeek,
  resultText,
  runningText,
  startText,
  waitingText,
  type MeasurePhase,
  type MeasureSettings,
} from './measure.ts'
import { saveMeasure } from './measureStore.ts'
import { lastEntry, UNFILLED_TITLE } from './remind.ts'
import { REMIND_ONLY_LABEL, REMIND_USUAL_LABEL, remindOnlyText, remindUsualText } from './remindOnly.ts'
import { fullText, shortDates } from './shifts.ts'
import { useBlocks, type Blocks } from './useBlocks.ts'
import { useMeasure } from './useMeasure.ts'
import { useSpecials, type Specials } from './useSpecials.ts'

/** Заголовок блока на «Учёте» и карточки на «Сегодня». */
const TITLE = 'Неделя-замер'

function describe(error: unknown): string {
  return error instanceof Error ? error.message : 'Неизвестная ошибка'
}

/** Запись замера: одна за раз, сбой — словами. Истина — записалось. */
function useSave() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function save(settings: MeasureSettings): Promise<boolean> {
    setBusy(true)
    setError('')
    try {
      await saveMeasure(settings)
      return true
    } catch (failure) {
      setError(`Не записалось: ${describe(failure)}`)
      return false
    } finally {
      setBusy(false)
    }
  }

  return { busy, error, save }
}

/** Ошибка чтения — словами; ещё не прочитано — ничего. */
function Unread({ time, specials }: { time: Blocks; specials: Specials }) {
  if (time.status === 'failed') return <p className="error">Блоки времени не прочитались: {time.error}</p>
  if (specials.status === 'failed') return <p className="error">Особые дни не прочитались: {specials.error}</p>
  return null
}

/** «Неделя-замер: день 3 из 7 · записано дней — 2». */
function Running({ phase, today }: { phase: Extract<MeasurePhase, { status: 'running' }>; today: DateStr }) {
  const time = useBlocks()
  const specials = useSpecials()
  if (time.status !== 'ready' || specials.status !== 'ready') return <Unread time={time} specials={specials} />
  return <p className="measure-line">{runningText(phase.day, measureResult(time.blocks, specials.specials, phase.from, today))}</p>
}

/**
 * Итог закончившегося замера: сколько записано и что дальше. Стоит, пока
 * не нажали «Понятно» или не ушли в обзор, — сколько бы недель ни прошло.
 */
function Outcome({
  from,
  settings,
  today,
  onRepeat,
}: {
  from: DateStr
  settings: MeasureSettings
  today: DateStr
  /** Повторили: дальше на этом месте — с какого дня начнётся. */
  onRepeat?: () => void
}) {
  const time = useBlocks()
  const specials = useSpecials()
  const { busy, error, save } = useSave()
  if (time.status !== 'ready' || specials.status !== 'ready') return <Unread time={time} specials={specials} />

  const result = measureResult(time.blocks, specials.specials, from, today)
  const seen = acknowledged(settings)
  // Переход — тоже «видел»: карточка своё сказала.
  const review = (
    <Link
      className={result.full ? 'btn btn--primary' : 'btn'}
      to={`/review?week=${from}`}
      onClick={() => void save(seen)}
    >
      К обзору недели
    </Link>
  )

  return (
    <>
      <p className="lead">{resultText(result)}</p>
      <p className="muted">
        {shortDates(weekPeriod(from), today)}
        {!result.full && ` · нужен учёт не меньше чем ${fullText('week')}`}
      </p>
      <div className="row row--wrap measure-actions">
        {result.full ? (
          review
        ) : (
          <>
            <button
              type="button"
              className="btn btn--primary"
              disabled={busy}
              onClick={() => {
                onRepeat?.()
                void save({ ...seen, from: nextWeek(today) })
              }}
            >
              Повторить со следующей недели
            </button>
            {result.days > 0 && review}
          </>
        )}
        <button type="button" className="btn" disabled={busy} onClick={() => void save(seen)}>
          Понятно
        </button>
      </div>
      {error && <p className="error">{error}</p>}
    </>
  )
}

/**
 * Сколько после записи не слушать касаний, мс: на месте кнопки встаёт
 * «Отменить», и второе касание двойного вернуло бы отметку.
 */
const SETTLE_MS = 500

/**
 * Стоит отметка «Напоминать только в дни замера» — что сейчас с напоминанием
 * о дне, и кнопка, которая её снимает; сняли — отклик с «Отменить», пока
 * не ушли с экрана. Отметки нет или напоминание о дне на устройстве
 * не придёт — ничего. Слова — `remindOnly.ts`.
 */
export function RemindOnlyNote({
  today,
  reminds,
  apart = false,
}: {
  today: DateStr
  /** Придёт ли на устройстве напоминание о дне: включены, тема не снята. Читается при открытии. */
  reminds: () => Promise<boolean>
  /** Стоит между разделами экрана, а не внутри блока. */
  apart?: boolean
}) {
  const settings = useMeasure()
  const time = useBlocks()
  const { busy, error, save } = useSave()
  const [on, setOn] = useState(false)
  /** Отметку сняли здесь: вместо кнопки — отклик. */
  const [removed, setRemoved] = useState(false)
  const settledAt = useRef(Number.NEGATIVE_INFINITY)

  useEffect(() => {
    let alive = true
    reminds()
      // Не прочиталось — молчим: обещать и пугать не о чем.
      .catch(() => false)
      .then((read) => {
        if (alive) setOn(read)
      })
    return () => {
      alive = false
    }
  }, [reminds])

  if (!on || settings === null || !(settings.remindOnly || removed)) return null
  if (time.status === 'failed') return <p className="error">Блоки времени не прочитались: {time.error}</p>
  if (time.status !== 'ready') return null

  async function mark(remindOnly: boolean) {
    if (settings === null || performance.now() - settledAt.current < SETTLE_MS) return
    // До записи: о ней узнают все места разом, и отклик пропал бы на миг.
    if (!remindOnly) setRemoved(true)
    if ((await save({ ...settings, remindOnly })) && remindOnly) setRemoved(false)
    settledAt.current = performance.now()
  }

  const last = lastEntry(time.blocks, today)
  const text = remindOnlyText(settings, last, today)
  return (
    <div className={apart ? 'block remind-only' : 'remind-only'}>
      {text !== null ? (
        <>
          <p>{text}</p>
          <button type="button" className="btn" disabled={busy} onClick={() => void mark(false)}>
            {REMIND_USUAL_LABEL}
          </button>
        </>
      ) : (
        <p className="added">
          <span>{remindUsualText(settings, last, today)}</span>
          <button type="button" className="link-btn" disabled={busy} onClick={() => void mark(true)}>
            Отменить
          </button>
        </p>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  )
}

/** На «Сегодня», над учётом: замер идёт — одной строкой. Не идёт — ничего. */
export function MeasureLine({ today }: { today: DateStr }) {
  const settings = useMeasure()
  if (settings === null) return null
  const phase = measurePhase(settings, today)
  return phase.status === 'running' ? <Running phase={phase} today={today} /> : null
}

/**
 * На «Сегодня»: замер закончился — карточка с итогом. Повторили прямо отсюда —
 * на её месте, пока не ушли с экрана, — с какого дня начнётся. Ниже — об
 * отметке «только в дни замера»: с концом замера она и замолкает.
 */
export function MeasureCard({ today, reminds }: { today: DateStr; reminds: () => Promise<boolean> }) {
  const settings = useMeasure()
  const [repeated, setRepeated] = useState(false)
  if (settings === null) return null
  const phase = measurePhase(settings, today)
  if (phase.status !== 'over' && !(phase.status === 'waiting' && repeated)) return null

  return (
    <section className="block">
      <h2>{TITLE}</h2>
      {phase.status === 'over' ? (
        <Outcome from={phase.from} settings={settings} today={today} onRepeat={() => setRepeated(true)} />
      ) : (
        <p>{waitingText(phase.from, today)}</p>
      )}
      <RemindOnlyNote today={today} reminds={reminds} />
    </section>
  )
}

/**
 * Блок «Неделя-замер» внизу «Учёта» (Р-123): начать, отменить, закончить
 * раньше, итог, прошлые полные недели. Свёрнут: замер — запасной ход, а не
 * ежедневный; пора повторить — видно и у свёрнутого.
 */
export function MeasureBlock({ today, reminds }: { today: DateStr; reminds: () => Promise<boolean> }) {
  const settings = useMeasure()
  const time = useBlocks()
  const specials = useSpecials()
  const { busy, error, save } = useSave()
  /** Что сделали — строкой: после «Отменить» и «Закончить раньше» от замера следа нет. */
  const [done, setDone] = useState('')
  const weeks = useMemo(
    () => (time.status === 'ready' && specials.status === 'ready' ? fullWeeks(time.blocks, specials.specials, today) : []),
    [time, specials, today],
  )
  if (settings === null) return null
  if (time.status !== 'ready' || specials.status !== 'ready') return <Unread time={time} specials={specials} />

  const phase = measurePhase(settings, today)
  const last = weeks[0]?.period ?? null
  const again = phase.status === 'none' && last !== null && measureAgain(last, today)
  const start = () => {
    setDone('')
    void save({ ...settings, from: measureStart(today) })
  }
  const stop = (line: string) => void save({ ...settings, from: null }).then((saved) => setDone(saved ? line : ''))

  return (
    <Fold id="time:measure" title={TITLE} summary={summaryText(phase, again, today)} folded>
      <>
        <p className="muted">{measureAbout()}</p>

        {phase.status === 'none' && (
          <>
            {done && (
              <>
                <p>{done}</p>
                <RemindOnlyNote today={today} reminds={reminds} />
              </>
            )}
            {again && last !== null && <p>{againText(last, today)}</p>}
            <button type="button" className="btn btn--primary" disabled={busy} onClick={start}>
              Начать замер
            </button>
            <p className="muted">{startText(today)}</p>
          </>
        )}
        {phase.status === 'waiting' && (
          <>
            <p>{waitingText(phase.from, today)}</p>
            <button type="button" className="btn" disabled={busy} onClick={() => stop('Замер отменён.')}>
              Отменить
            </button>
          </>
        )}
        {phase.status === 'running' && (
          <>
            <Running phase={phase} today={today} />
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => {
                if (window.confirm('Закончить замер сейчас? Записи останутся.')) stop('Замер закончен, записи на месте.')
              }}
            >
              Закончить раньше
            </button>
          </>
        )}
        {phase.status === 'over' && <Outcome from={phase.from} settings={settings} today={today} />}
        {error && <p className="error">{error}</p>}

        <label className="work-toggle">
          <input
            type="checkbox"
            name="measure-remind"
            checked={settings.remindOnly}
            disabled={busy}
            onChange={(event) => void save({ ...settings, remindOnly: event.target.checked })}
          />
          <span>{REMIND_ONLY_LABEL}</span>
        </label>
        <p className="muted">
          {settings.remindOnly
            ? `«${UNFILLED_TITLE}» приходит лишь в дни замера. В остальные молчит, пока отметка стоит.`
            : `Без отметки «${UNFILLED_TITLE}» приходит как обычно.`}
        </p>

        <h3 className="unit__name">Последние полные недели учёта</h3>
        {weeks.length === 0 ? (
          <p className="muted">Пока ни одной. Полная — учёт не меньше чем {fullText('week')}.</p>
        ) : (
          <ul className="feed">
            {weeks.map((week) => (
              <li key={week.period.from}>
                <Link className="feed__row" to={`/review?week=${week.period.from}`}>
                  <span className="feed__main">
                    <span className="feed__title">{shortDates(week.period, today)}</span>
                    <span className="feed__detail muted">{fullWeekText(week)}</span>
                  </span>
                  <span className="feed__go muted" aria-hidden="true">
                    ›
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}

        <p className="muted">
          Замер помнит это устройство: на другом строки о нём и карточки с итогом не будет, а записи и обзор недели —
          те же.
        </p>
      </>
    </Fold>
  )
}

/** Состояние рядом с заголовком — видно и у свёрнутого. Не идёт и повторять рано — ничего. */
function summaryText(phase: MeasurePhase, again: boolean, today: DateStr): string {
  switch (phase.status) {
    case 'none':
      return again ? 'можно повторить' : ''
    case 'waiting':
      return `с ${shortDates({ from: phase.from, to: phase.from }, today)}`
    case 'running':
      return dayText(phase.day)
    case 'over':
      return 'закончился'
  }
}
