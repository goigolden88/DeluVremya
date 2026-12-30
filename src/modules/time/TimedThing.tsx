import { useState } from 'react'
import { Link } from 'react-router-dom'
import { differs } from '../../shared/ui/leave.ts'
import { useNow } from '../../shared/ui/useNow.ts'
import { useUnsaved } from '../../shared/ui/useUnsaved.ts'
import { MINUTES_PER_DAY } from './categories.ts'
import type { DoneThing } from './fromPlan.ts'
import {
  FINISH,
  minutesFieldLabel,
  PAUSE,
  RECORD_AND_START,
  runningLine,
  runningQuestion,
  START,
  thingName,
} from './labels.ts'
import { TICK_MS } from './Timer.tsx'
import { asksMinutes, runningMinutes, startOffer, timerDate, timerRef } from './timer.ts'
import type { TimedSession } from './useTimedThing.ts'

/**
 * Строка вверху плана (Р-149): идущее дело с «Готово» и «Паузой», поле минут
 * перед записью, отклик с «Отменить». Стоит, даже если дела в плане уже нет.
 * Таймер без дела здесь не показывается — он в блоке учёта; но если вместо него
 * начинают дело, а минуты надо спросить, поле — тут же.
 *
 * `touching` — сделать, спросив: действие переносит дело, а в его карточке набрано.
 */
export function TimedLine({
  session,
  touching,
}: {
  session: TimedSession
  touching: (ref: string | null, go: () => void) => void
}) {
  const { timer, asking, outcome } = session
  const running = timer.timer?.thing ? timer.timer : null
  const now = useNow(TICK_MS, running !== null && asking === null)
  const [error, setError] = useState('')

  if (!timer.known) return null
  const ref = timerRef(running)
  const failed = error || (timer.error && `Таймер не прочитался: ${timer.error}`)
  const problem = failed && <p className="error">{failed}</p>

  if (asking) {
    return (
      <div className="timed">
        {/* Ключ — запуск: сменилось только то, что будет после записи, — набранное на месте. */}
        <MinutesForm key={asking.timer.startedAt} session={session} touching={touching} onError={setError} />
        {problem}
      </div>
    )
  }

  const done = () => {
    if (running === null || session.settling()) return
    const go = () => void session.act(() => session.stop(running, { kind: 'done' }), setError)
    // Сначала поле минут — дело ещё никуда не уходит, спрашивать рано.
    if (asksMinutes(running, new Date())) go()
    else touching(ref, go)
  }

  if (running === null && outcome === null && !problem) return null
  return (
    <div className="timed">
      {running && (
        <div className="timed__row">
          <span className="timed__text">{runningLine(session.nameOf(running), runningMinutes(running, now))}</span>
          <span className="timed__buttons">
            <button type="button" className="btn btn--primary" onClick={done}>
              {FINISH}
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => void session.act(() => session.stop(running, { kind: 'pause' }), setError)}
            >
              {PAUSE}
            </button>
          </span>
        </div>
      )}
      {outcome && (
        <div className="timed__row">
          <span className={running ? 'timed__text muted' : 'timed__text'}>{outcome.text}</span>
          {session.undoable && (
            <button
              type="button"
              className="link-btn"
              onClick={() => {
                if (session.settling()) return
                touching(outcome.ref, () => void session.act(() => session.undo(outcome), setError))
              }}
            >
              Отменить
            </button>
          )}
        </div>
      )}
      {problem}
    </div>
  )
}

/** Минуты перед записью: таймер начат не сегодня или забыт — видно до записи, а не после. */
function MinutesForm({
  session,
  touching,
  onError,
}: {
  session: TimedSession
  touching: (ref: string | null, go: () => void) => void
  onError: (message: string) => void
}) {
  const { asking } = session
  useUnsaved(asking !== null && differs(asking.offered, asking.text))
  if (asking === null) return null
  const { timer, intent, text } = asking

  return (
    // noValidate: причину с пределами называем сами, как поле остановки на «Учёте».
    <form
      className="form"
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        if (session.settling()) return
        const go = () => void session.act(() => session.stop(timer, intent, text), onError)
        if (intent.kind === 'done') touching(timerRef(timer), go)
        else go()
      }}
    >
      <label className="field">
        <span>{minutesFieldLabel(session.nameOf(timer), timerDate(timer))}</span>
        {/* Поле встало по нажатию — и при «Начать» у дальнего пункта экран подведёт к нему. */}
        <input
          name="timed-minutes"
          type="number"
          inputMode="numeric"
          min={1}
          max={MINUTES_PER_DAY}
          autoFocus
          value={text}
          onChange={(event) => session.type(event.target.value)}
        />
      </label>
      {intent.kind === 'switch' && <p className="muted timed__next">Потом начнётся «{thingName(intent.thing.text)}».</p>}
      <div className="form__actions">
        <button
          type="button"
          className="btn"
          onClick={() => {
            onError('')
            session.goOn()
          }}
        >
          Продолжить
        </button>
        <button type="submit" className="btn btn--primary">
          Записать
        </button>
      </div>
    </form>
  )
}

/**
 * «Начать» у открытого дела (Р-149). Категория известна по прошлому разу —
 * таймер идёт с одного касания; нет — её выбор тут же. Идёт другой таймер —
 * вопрос на месте кнопки: прежнее время молча не теряется.
 */
export function StartThing({ session, thing }: { session: TimedSession; thing: DoneThing }) {
  const { timer, ready } = session
  const running = timer.timer
  const [open, setOpen] = useState(false)
  const [chosenId, setChosenId] = useState('')
  const [error, setError] = useState('')
  const now = useNow(TICK_MS, open && running !== null)

  // Своё дело уже идёт — оно строкой над планом.
  if (!timer.known || timer.error || !ready || timerRef(running) === thing.ref) return null

  const offer = startOffer(thing, session.blocks, session.categories)
  const problem = error && <p className="error">{error}</p>

  if (!open) {
    return (
      <div className="timed-start">
        <button
          type="button"
          className="btn"
          aria-label={`${START}: ${thingName(thing.text)}`}
          onClick={() =>
            void session.act(async () => {
              const lying = await timer.fresh()
              if (lying === null && offer.kind === 'known') await session.start(thing, offer.category.id)
              else setOpen(true)
            }, setError)
          }
        >
          {START}
        </button>
        {problem}
      </div>
    )
  }

  const cancel = (
    <button type="button" className="btn" onClick={() => setOpen(false)}>
      Отмена
    </button>
  )

  if (offer.kind === 'no-categories') {
    return (
      <div className="timed-start">
        <p>
          Чтобы записать время, заведите <Link to="/time/categories">категории</Link>.
        </p>
        <div className="timed__buttons">{cancel}</div>
      </div>
    )
  }

  const category =
    offer.kind === 'known' ? offer.category : offer.categories.find((each) => each.id === chosenId)

  return (
    <div className="timed-start">
      {running && <p>{runningQuestion(session.nameOf(running), runningMinutes(running, now))}</p>}
      {offer.kind === 'choose' && (
        <label className="field">
          <span>В какую категорию пойдёт время</span>
          <select name="timed-category" value={category?.id ?? ''} onChange={(event) => setChosenId(event.target.value)}>
            <option value="">не выбрана</option>
            {offer.categories.map((each) => (
              <option key={each.id} value={each.id}>
                {each.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="timed__buttons">
        <button
          type="button"
          className="btn btn--primary"
          disabled={!category}
          onClick={() =>
            void session.act(async () => {
              if (!category) return
              if (running) await session.stop(running, { kind: 'switch', thing, categoryId: category.id })
              else await session.start(thing, category.id)
              setOpen(false)
            }, setError)
          }
        >
          {running ? RECORD_AND_START : START}
        </button>
        {cancel}
      </div>
      {problem}
    </div>
  )
}
