import { useEffect, type ReactNode } from 'react'
import type { DateStr } from '../../shared/core/dates.ts'
import type { Note } from '../../app/model.ts'
import { aheadDayText, futureLoadText, PLAN_TITLE, unbroken } from './labels.ts'
import { AddToDay, RepeatRow } from './PlanAhead.tsx'
import { PlanRow } from './PlanItem.tsx'
import { futurePlan } from './repeat.ts'
import { useNotes } from './useNotes.ts'
import { usePlanRows } from './usePlanRows.ts'

/**
 * План будущего дня на «Сегодня» (Р-155): дела, повторы — все, и ежедневные, —
 * и сколько намечено. Строка дела — та же, что во «Впереди»; повтор ведёт
 * к своему правилу. Показ ничего не пишет: пункты повторов встанут в свой
 * день (Р-121), здесь пишет только поле и карточка дела.
 *
 * Ставить с ключом — днём: набранное и открытая карточка — про свой день.
 */
export function PlanFuture({
  day,
  today,
  previous,
}: {
  day: DateStr
  today: DateStr
  previous?: (note: Note) => ReactNode
}) {
  const { notes, own, error: unread } = useNotes({ includeDeleted: true })
  const alive = notes === null ? null : notes.filter((note) => !note.deleted)
  const { laid, row, error } = usePlanRows({ notes: alive, own }, today, previous)

  // Сюда ведёт и «Впереди» снизу экрана: день открывается с начала.
  // Скобки нужны: в новых браузерах `scrollTo` отдаёт обещание, а React ждёт здесь уборку.
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [])

  if (unread) return <p className="error">Записи не прочитались: {unread}</p>
  if (notes === null) return null

  const plan = futurePlan([...laid, ...notes.filter((note) => note.deleted)], day)

  return (
    <section className="block plan-future">
      <h2>{PLAN_TITLE}</h2>
      <p className="muted">{unbroken(futureLoadText(plan.load))}</p>
      <AddToDay day={day} name={aheadDayText(day, today)} today={today} />
      {plan.open.length + plan.repeats.length > 0 && (
        <ul className="plain">
          {plan.open.map((note) => (
            <PlanRow key={note.id} {...row(note)} move />
          ))}
          {plan.repeats.map((item) => (
            <RepeatRow key={item.id} item={item} />
          ))}
        </ul>
      )}
      {/* Сделанное заранее: галочка — чтобы её можно было снять. */}
      {plan.done.length > 0 && (
        <ul className="plain">
          {plan.done.map((note) => (
            <PlanRow key={note.id} {...row(note)} check />
          ))}
        </ul>
      )}
      {error && <p className="error">Не записалось: {error}</p>}
    </section>
  )
}
