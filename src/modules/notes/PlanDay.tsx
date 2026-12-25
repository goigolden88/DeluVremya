import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { DateStr } from '../../shared/core/dates.ts'
import { db } from '../../app/core.ts'
import type { Note } from '../../app/model.ts'
import { Fold } from '../../shared/ui/Fold.tsx'
import { differs } from '../../shared/ui/leave.ts'
import { useFold } from '../../shared/ui/useFold.ts'
import { useUnsaved } from '../../shared/ui/useUnsaved.ts'
import { useCards } from '../../ui/card.ts'
import { inboxOf } from './inbox.ts'
import {
  ageText,
  DONE_OFF_PLAN_TITLE,
  FROM_UNSORTED_TITLE,
  MAIN_TITLE,
  offPlanMeta,
  OVERDUE_TITLE,
  overdueLead,
  PLAN_TITLE,
  planDayText,
  realismText,
  shortText,
  TO_UNSORTED,
} from './labels.ts'
import {
  dayPlan,
  doneOffPlan,
  makeMain,
  movePlanItem,
  overdue,
  planNote,
  realism,
  spanEnd,
  withoutMain,
  withPlan,
} from './plan.ts'
import { PlanAhead } from './PlanAhead.tsx'
import { PlanRow } from './PlanItem.tsx'
import { PlanTemplates } from './PlanTemplates.tsx'
import { dueOccurrences, missedOccurrences, patternOf } from './repeat.ts'
import { useNotes } from './useNotes.ts'

/** Блок «Сделано вне плана»: свёрнут, пока туда не ушло только что отмеченное. */
const OFF_PLAN_FOLD = 'today:done-off-plan'

function describe(error: unknown): string {
  return error instanceof Error ? error.message : 'Неизвестная ошибка'
}

/**
 * План дня на «Сегодня» (Р-33): хвост прошлых дней, главное, пункты,
 * реализм, дела из неразобранного, неделя впереди (Р-121), сделанное вне плана.
 *
 * `left` — сколько минут осталось от окна дня. Окно — дело учёта времени,
 * а модули друг о друге не знают: число передаёт экран (Р-35).
 *
 * `under` — что показать под последним отмеченным пунктом (Р-119): туда экран
 * ставит запись времени. План помнит только, какой это пункт; ушли с экрана —
 * забыл. `apart` — самого пункта на виду нет, строку надо подписать.
 */
export function PlanDay({
  today,
  left,
  under,
}: {
  today: DateStr
  left: number
  under?: (note: Note, place: { apart: boolean; onClose: () => void }) => ReactNode
}) {
  const read = useNotes()
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [openId, setOpenId] = useState<string | null>(null)
  /** Набранное в открытой карточке: то, что её закроет или перенесёт, спрашивает до записи (Р-132). */
  const cards = useCards(() => setOpenId(null))
  useUnsaved(differs('', text))
  /** Последний пункт, у которого поставили или сняли «сделано» (Р-119). */
  const [markedId, setMarkedId] = useState<string | null>(null)
  const offPlanFold = useFold(OFF_PLAN_FOLD, true)
  /** Пункты повторов, уже предложенные базе: надгробие слияние не пропустит, и просить снова незачем. */
  const offered = useRef(new Set<string>())

  // Открыт план дня — встают пункты повторов на сегодня (Р-107) и последний
  // пропущенный у редких — в хвост (Р-117). Слиянием с неподвижным штампом,
  // как стартовые категории: удалённый пункт не вернётся, настоящая правка
  // с другого устройства победит.
  const notes = read.notes
  useEffect(() => {
    if (notes === null) return
    const due = [...dueOccurrences(notes, today), ...missedOccurrences(notes, today)].filter(
      (note) => !offered.current.has(note.id),
    )
    if (due.length === 0) return
    for (const note of due) offered.current.add(note.id)
    db.merge('notes', due, 'imported').catch((failure: unknown) => setError(describe(failure)))
  }, [notes, today])

  if (read.error) return <p className="error">Записи не прочитались: {read.error}</p>
  if (read.notes === null) return null

  const all = read.notes
  const plan = dayPlan(all, today)
  const tail = overdue(all, today)
  const offPlan = doneOffPlan(all, today)
  const tasks = inboxOf(all).filter((note) => note.kind === 'task')
  const verdict = realism(plan.all, left)

  /** Несколько записей одним действием: главное и его прежнее, весь хвост разом. */
  async function write(records: Note[]) {
    setError('')
    try {
      await db.putMany('notes', records)
    } catch (failure) {
      setError(describe(failure))
    }
  }

  async function add() {
    const draft = planNote(text, today, today)
    if (!draft) return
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

  /** Сделать `go` с этими пунктами: набрано в карточке одного из них — сначала вопрос. */
  function touching(ids: readonly string[], go: () => void) {
    if (openId !== null && ids.includes(openId)) cards.ask(go)
    else go()
  }

  // Звезда: у главного снимает отметку, у другого пункта — переносит её (Р-40).
  // Спрашивает у любого пункта: вместе с отметкой переезжает и прежнее главное.
  const star = (note: Note) => () =>
    cards.ask(() => void write(note === plan.main ? [withoutMain(note)] : makeMain(note, plan.all)))

  // Дело из хвоста или заранее уходит в «Сделано вне плана»: блок раскрывается
  // один раз, чтобы строка под делом была видна; дальше его сворачивает человек.
  function marked(note: Note) {
    setMarkedId(note.id)
    if (under && spanEnd(note) === null && doneOffPlan([note], today).length > 0) offPlanFold.set(false)
  }

  const below = (note: Note, apart = false) =>
    note.id === markedId ? under?.(note, { apart, onClose: () => setMarkedId(null) }) : undefined

  // Сняли отметку с того, чего в плане нет, — дело ушло в свёрнутый список
  // или в неразобранное, и строка о его блоке стоит отдельно, с названием.
  const inSight = new Set([...tail, ...plan.all, ...offPlan].map((note) => note.id))
  const apart = all.find(
    (note) => note.id === markedId && !note.deleted && note.status === 'open' && !inSight.has(note.id),
  )

  const common = (note: Note) => ({
    onMarked: marked,
    below: below(note),
    note,
    today,
    open: openId === note.id,
    cards,
    onToggle: () => cards.ask(() => setOpenId(openId === note.id ? null : note.id)),
    onError: setError,
    pattern: patternOf(note, all),
  })

  return (
    <>
      {/* Хвост — первым: пока он не разобран, план дня не собран (Р-34). */}
      {tail.length > 0 && (
        <section className="block">
          <h2>{OVERDUE_TITLE}</h2>
          <p className="muted">{overdueLead(tail.length)}</p>
          {tail.length > 1 && (
            <div className="row row--wrap plan__bulk">
              <button
                type="button"
                className="btn"
                onClick={() =>
                  touching(
                    tail.map((note) => note.id),
                    () => void write(tail.map((note) => withPlan(note, today))),
                  )
                }
              >
                Всё — на сегодня
              </button>
            </div>
          )}
          <ul className="plain">
            {tail.map((note) => (
              <PlanRow
                key={note.id}
                {...common(note)}
                meta={planDayText(note, today)}
                actions={
                  <div className="row row--wrap plan-item__actions">
                    <button
                      type="button"
                      className="btn"
                      aria-label={`На сегодня: ${shortText(note.text)}`}
                      onClick={() => touching([note.id], () => void write([withPlan(note, today)]))}
                    >
                      На сегодня
                    </button>
                    <button
                      type="button"
                      className="btn"
                      aria-label={`${TO_UNSORTED}: ${shortText(note.text)}`}
                      onClick={() => touching([note.id], () => void write([withPlan(note, null)]))}
                    >
                      {TO_UNSORTED}
                    </button>
                  </div>
                }
              />
            ))}
          </ul>
        </section>
      )}

      <section className="block">
        <h2>{PLAN_TITLE}</h2>

        {/* Реализм — первым, плашкой: видно до пунктов, а не после (Р-72). */}
        {verdict && (
          <p className={verdict.over > 0 ? 'plan__realism plan__realism--over' : 'plan__realism'}>
            {realismText(verdict)}
          </p>
        )}

        {plan.all.length > 0 && (
          <div className="plan__main">
            <span className="plan__label">{MAIN_TITLE}</span>
            {plan.main ? (
              <ul className="plain">
                <PlanRow {...common(plan.main)} check main onMain={star(plan.main)} move />
              </ul>
            ) : (
              <p className="muted">Главное не выбрано — ☆ у пункта плана.</p>
            )}
          </div>
        )}

        <form
          className="row plan__add"
          onSubmit={(event) => {
            event.preventDefault()
            void add()
          }}
        >
          <input
            name="plan-text"
            placeholder="Добавить в план"
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
          <button type="submit" className="btn" disabled={busy || !text.trim()}>
            Добавить
          </button>
        </form>

        {plan.open.length > 0 && (
          <ul className="plain">
            {plan.open.map((note, index) => (
              <PlanRow
                key={note.id}
                {...common(note)}
                check
                onMain={star(note)}
                move
                place={{
                  first: index === 0,
                  last: index === plan.open.length - 1,
                  onMove: (step) => void write(movePlanItem(plan.open, note.id, step)),
                }}
              />
            ))}
          </ul>
        )}

        {plan.done.length > 0 && (
          <ul className="plain">
            {plan.done.map((note) => (
              <PlanRow key={note.id} {...common(note)} check />
            ))}
          </ul>
        )}

        {plan.all.length === 0 && (
          <p className="muted">В плане пусто — дела из неразобранного ниже или полем выше.</p>
        )}
        {error && <p className="error">Не записалось: {error}</p>}
      </section>

      <PlanTemplates notes={all} plan={plan} today={today} onRemove={touching} />

      {/* Дело в план одним тапом (План, Этап 4, п. 1). Список бывает длинным — свёрнут. */}
      {tasks.length > 0 && (
        <Fold id="today:from-unsorted" title={FROM_UNSORTED_TITLE} summary={tasks.length} folded>
          <ul className="plain">
            {tasks.map((note) => (
              <li key={note.id} className="plan-item">
                <div className="plan-item__row">
                  <span className="plan-item__text">{note.text}</span>
                  <span className="muted plan-item__est">{ageText(note, today)}</span>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`В план на сегодня: ${shortText(note.text)}`}
                    onClick={() => void write([withPlan(note, today)])}
                  >
                    +
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </Fold>
      )}

      <PlanAhead
        notes={all}
        today={today}
        row={(note) => <PlanRow key={note.id} {...common(note)} below={undefined} move />}
      />

      {offPlan.length > 0 && (
        <Fold id={OFF_PLAN_FOLD} title={DONE_OFF_PLAN_TITLE} summary={offPlan.length} folded>
          <ul className="plain">
            {offPlan.map((note) => (
              <PlanRow key={note.id} {...common(note)} check meta={offPlanMeta(note, today)} />
            ))}
          </ul>
        </Fold>
      )}
      {apart && below(apart, true)}
    </>
  )
}
