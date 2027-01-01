/**
 * Что «Сегодня» может сказать сегодня — факты для «Заголовка» ядра (Р-156,
 * Я-61 «FamilyCore»). Что из них крупно, что строками и когда сменить, решает
 * ядро (`shared/core/headline.ts`); здесь — только что верно в этот день.
 *
 * Чистые функции. Ничего не считается заново: план, хвост, часы дел и итог
 * месяца — те же расчёты, что у блоков ниже. Живёт в `screens/`, а не в модуле:
 * знает и заметки, и учёт.
 *
 * Чего здесь нет намеренно: пустого учёта — ни вчерашнего, ни сегодняшнего
 * (Р-24: зов к записи задним числом — то, от чего умерла таблица), обзора
 * недели и «Вопроса недели» — у них свои карточки, второй раз звать незачем.
 *
 * Название человека не склоняется: оно после двоеточия.
 */

import type { Category, Note, SpecialDays, TimeBlock } from '../app/model.ts'
import { goalsOf } from '../modules/notes/inbox.ts'
import { durationText, shortText } from '../modules/notes/labels.ts'
import { dayPlan, futureLink, overdue } from '../modules/notes/plan.ts'
import { callBook } from '../modules/notes/remind.ts'
import { periodSummary } from '../modules/time/period.ts'
import { atTime } from '../shared/bell.ts'
import {
  addDays,
  addMonths,
  inPeriod,
  monthName,
  monthOf,
  monthPeriod,
  plural,
  toDateStr,
  weekPeriod,
  type DateStr,
} from '../shared/core/dates.ts'
import type { Fact } from '../shared/core/headline.ts'

/** Кнопка факта: пока одна — «Готово» у главного дела. */
export const DONE = 'done'

/** Факт и дело, о котором он: по нему пишет кнопка. */
export type TodayFact = Fact & { note?: Note }

export type TodayData = {
  /** Вместе с удалёнными: удалённый пункт повтора в свой час не звонит. */
  notes: readonly Note[]
  blocks: readonly TimeBlock[]
  categories: readonly Category[]
  specials: readonly SpecialDays[]
}

const tasks = (count: number): string => plural(count, ['дело', 'дела', 'дел'])

/** Всё, что верно в день `day`; `now` — минута, по ней прошедший час уходит из строк. */
export function todayFacts(data: TodayData, day: DateStr, now: Date): TodayFact[] {
  return [
    ...plan(data, day),
    ...nextHour(data, day, now),
    ...tail(data, day),
    ...tomorrow(data, day),
    ...spares(data, day),
  ]
}

/**
 * Главное дело — новость каждого дня, где его выбрали: поэтому день в id.
 * Без него ядро, сказав однажды, две недели держало бы то же дело строкой.
 */
function plan({ notes }: TodayData, day: DateStr): TodayFact[] {
  const { main, open, all } = dayPlan(notes, day)
  if (main?.status === 'open') {
    return [
      {
        id: `main:${main.id}:${day}`,
        kind: 'event',
        weight: 2,
        title: `Главное: ${shortText(main.text)}`,
        ...(main.estMin === undefined ? {} : { detail: `Оценка — ${durationText(main.estMin)}` }),
        actions: [{ id: DONE, label: 'Готово' }],
        note: main,
      },
    ]
  }
  if (all.length > 0 && open.length === 0) {
    return [
      {
        id: `plan-done:${day}`,
        kind: 'event',
        weight: 2,
        title: `План на сегодня сделан: ${all.length} ${tasks(all.length)}`,
      },
    ]
  }
  if (main === null && open.length > 1) {
    return [
      {
        id: 'no-main',
        kind: 'insight',
        title: `На сегодня ${open.length} ${tasks(open.length)}, главное не выбрано`,
        detail: 'Звезда у пункта плана делает его главным',
      },
    ]
  }
  return []
}

/** Ближайший час с делом (Р-154) — строкой: о нём и так напомнят. */
function nextHour({ notes }: TodayData, day: DateStr, now: Date): TodayFact[] {
  // В полночь минута и день экрана на миг расходятся.
  if (toDateStr(now) !== day) return []
  const call = callBook(notes)(day).find(({ time }) => atTime(day, time).getTime() > now.getTime())
  const [first] = call?.notes ?? []
  if (call === undefined || first === undefined) return []
  const what = call.notes.length === 1 ? shortText(first.text) : `${call.notes.length} ${tasks(call.notes.length)}`
  return [
    {
      id: `hour:${day}:${call.time}`,
      kind: 'event',
      weight: 1,
      small: true,
      title: `В ${call.time}: ${what}`,
      num: call.time,
      text: what,
    },
  ]
}

/**
 * Хвост прошлых дней (Р-34) — запасным: крупно, когда главного нет, а строкой — никогда.
 * Его блок стоит сразу под «Заголовком» и сказал бы то же второй раз.
 */
function tail({ notes }: TodayData, day: DateStr): TodayFact[] {
  const late = overdue(notes, day)
  const [first] = late
  if (first === undefined) return []
  const count = late.length
  return [
    {
      id: 'tail',
      kind: 'spare',
      weight: 2,
      title:
        count === 1
          ? `Ждёт с прошлых дней: ${shortText(first.text)}`
          : `С прошлых дней ${plural(count, ['ждёт', 'ждут', 'ждут'])} ${count} ${tasks(count)}`,
    },
  ]
}

/** Главное на завтра, если уже выбрано. */
function tomorrow({ notes }: TodayData, day: DateStr): TodayFact[] {
  const next = addDays(day, 1)
  const { main } = dayPlan(notes, next)
  if (main?.status !== 'open') return []
  return [
    {
      id: `main-next:${main.id}:${next}`,
      kind: 'event',
      small: true,
      title: `Завтра главное: ${shortText(main.text)}`,
      link: futureLink(next),
    },
  ]
}

/** Запасные: когда сказать больше нечего. Числа — с основанием. */
function spares({ notes, blocks, categories, specials }: TodayData, day: DateStr): TodayFact[] {
  const facts: TodayFact[] = []

  const week = weekPeriod(addDays(day, -7))
  const done = notes.filter(
    (note) =>
      !note.deleted &&
      note.kind === 'task' &&
      note.status === 'done' &&
      note.doneOn !== undefined &&
      inPeriod(note.doneOn, week),
  ).length
  if (done > 0) {
    facts.push({
      id: `done:${week.from}`,
      kind: 'spare',
      weight: 1,
      title: `За прошлую неделю сделано ${done} ${tasks(done)}`,
      link: `/review?week=${week.from}`,
    })
  }

  const month = addMonths(monthOf(day), -1)
  const time = periodSummary(blocks, categories, monthPeriod(month), day, specials)
  if (time.total > 0) {
    facts.push({
      id: `time:${month}`,
      kind: 'spare',
      title: `За ${monthName(Number(month.slice(5)))} учтено ${durationText(time.total)}`,
      detail: `По ${time.days} ${plural(time.days, ['дню', 'дням', 'дням'])} с записями`,
      link: `/month?m=${month}`,
    })
  }

  const goals = goalsOf(notes).length
  if (goals > 0) {
    facts.push({
      id: 'goals',
      kind: 'spare',
      title: `В работе ${goals} ${plural(goals, ['замысел', 'замысла', 'замыслов'])}`,
      link: '/inbox',
    })
  }
  return facts
}

/** День последней правки записей: по нему ядро узнаёт перерыв. Null — записей нет. */
export function lastEntryDay(...lists: readonly (readonly { updatedAt: string }[])[]): DateStr | null {
  let last = ''
  for (const list of lists) for (const { updatedAt } of list) if (updatedAt > last) last = updatedAt
  const at = new Date(last)
  return Number.isNaN(at.getTime()) ? null : toDateStr(at)
}
