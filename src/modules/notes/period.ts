/**
 * План против факта за промежуток дней (Р-44).
 *
 * Пункт относится к промежутку по `plannedFor`; сделанное — в какой бы день
 * ни сделано, `doneOn` — день факта. Удалённые не считаются: надгробием
 * уходят и пункты, снятые «Отменить» после шаблона. Перенесённый считается
 * днём, на котором стоит сейчас: прежнего дня запись не помнит (Р-38).
 * Дело на период — один пункт в последний день периода (Р-101).
 *
 * Счёт пунктов — по тем, что в плане стояли. Только у строк «Повторы» дни
 * живого повтора берутся из его правила: день, когда приложение не открывали,
 * пункта не получил, но пропуском остался (Р-116).
 *
 * Промежуток, а не неделя: на тех же расчётах встанут месяц и год (Р-52).
 * Чистые функции, без React и без базы (02-Архитектура, «Структура кода»).
 */

import { inPeriod, periodDays, type DateStr, type Period } from '../../shared/core/dates.ts'
import type { Note } from '../../app/model.ts'
import { dayOf, normalize } from './inbox.ts'
import { mainOf, spanEnd } from './plan.ts'
import { fallsOn, occurrenceId, patternIdOf, patternsOf, ruleOf } from './repeat.ts'

/** День пункта в плане против факта: день плана, у дела на период — последний день (Р-101). */
function factDay(note: Note): string {
  return spanEnd(note) ?? note.plannedFor ?? ''
}

/** Пункты плана промежутка: живые, открытые или сделанные, по порядку добавления. */
export function plannedIn(notes: readonly Note[], period: Period): Note[] {
  return notes
    .filter(
      (note) =>
        !note.deleted &&
        note.plannedFor !== null &&
        inPeriod(factDay(note), period) &&
        (note.status === 'open' || note.status === 'done'),
    )
    .sort((a, b) => a.id.localeCompare(b.id))
}

/**
 * Живой повтор (Р-107) или одинаковый текст в разные дни — так видны
 * привычки из шаблонов (Р-03, Р-39).
 */
export type Repeat = {
  /** Нынешний текст повтора; у обычных пунктов — текст первого такого. */
  text: string
  /** В скольких днях стоял; у живого повтора — ещё и дни, на которые он выпал (Р-116). */
  days: number
  /** В скольких из них сделан. */
  done: number
}

/** Как считается план против факта (Р-44): число не врёт молча. */
export const PLAN_FACT_BASIS =
  'Пункт считается днём, на котором стоит сейчас, дело на период — последним днём периода; удалённые не считаются.'

/** Как считаются дни повтора (Р-116). Своя строка: `PLAN_FACT_BASIS` уходит и в срез итогов. */
export const REPEATS_BASIS =
  'У повторов по датам в счёт идут все дни, на которые они выпали, — и те, когда приложение не открывали.'

/** С какого числа дней одинаковый пункт считается повтором. */
export const REPEAT_FROM = 2

export type PlanFact = {
  /** Намечено: живые пункты промежутка. */
  planned: number
  done: number
  /** Сделано позже своего дня — например, из хвоста. */
  late: number
  /** Открытые, чей день прошёл: ждут решения в хвосте (Р-34). */
  waiting: number
  /** Открытые сегодняшнего дня: он не кончился, это не хвост и не «впереди» (Р-76). */
  today: number
  /** Открытые, чей день ещё не настал. */
  ahead: number
  /** В скольких днях главное было выбрано (Р-40) и в скольких сделано. */
  mainDays: number
  mainDone: number
  /** Сколько пунктов с оценкой — основание сумм ниже (Р-35). */
  estimated: number
  /** Сумма оценок всех пунктов с оценкой и сделанных из них, минут. */
  estPlanned: number
  estDone: number
  repeats: Repeat[]
}

const sumEstimates = (list: readonly Note[]) => list.reduce((sum, note) => sum + (note.estMin ?? 0), 0)

/**
 * Дни промежутка по сегодня, на которые выпадает живой повтор. Не раньше дня
 * его записи: первый день правила ставится и задним числом. Пункт, удалённый
 * в свой день, этот день убирает — `removed`, id таких пунктов.
 */
function ruleDays(pattern: Note, removed: ReadonlySet<string>, period: Period, today: DateStr): DateStr[] {
  const rule = ruleOf(pattern)
  if (rule === null) return []
  const recorded = dayOf(pattern)
  return periodDays(period).filter(
    (day) =>
      day <= today &&
      (recorded === null || day >= recorded) &&
      fallsOn(rule, day) &&
      !removed.has(occurrenceId(pattern.id, day)),
  )
}

/**
 * Строки «Повторы». У живого повтора с читаемым правилом — одна строка с его
 * нынешним текстом: дни правила и дни, где его пункты стоят на самом деле;
 * пункт с тем же текстом из шаблона — в ней же. Остальное — по вставшим
 * пунктам. Регистр, «ё» и лишние пробелы не в счёт — как при применении шаблона.
 */
function repeatsOf(notes: readonly Note[], items: readonly Note[], period: Period, today: DateStr): Repeat[] {
  const patterns = new Map(
    patternsOf(notes)
      .filter((pattern) => ruleOf(pattern) !== null)
      .map((pattern) => [pattern.id, pattern]),
  )
  const removed = new Set(
    notes
      .filter((note) => {
        const id = note.deleted ? patternIdOf(note) : null
        return id !== null && note.plannedFor !== null && note.id === occurrenceId(id, note.plannedFor)
      })
      .map((note) => note.id),
  )

  const groups = new Map<string, { text: string; days: Set<string>; done: Set<string> }>()
  const groupOf = (text: string) => {
    const key = normalize(text)
    const group = groups.get(key) ?? { text, days: new Set<string>(), done: new Set<string>() }
    groups.set(key, group)
    return group
  }

  // Сначала повторы: текст строки — их, а не первого пункта.
  for (const pattern of patterns.values()) {
    const group = groupOf(pattern.text)
    for (const day of ruleDays(pattern, removed, period, today)) group.days.add(day)
  }
  for (const item of items) {
    const group = groupOf((patterns.get(patternIdOf(item) ?? '') ?? item).text)
    group.days.add(factDay(item))
    if (item.status === 'done') group.done.add(factDay(item))
  }

  return [...groups.values()]
    .filter((group) => group.days.size >= REPEAT_FROM)
    .map((group) => ({ text: group.text, days: group.days.size, done: group.done.size }))
    .sort((a, b) => b.days - a.days || a.text.localeCompare(b.text, 'ru'))
}

/**
 * `notes` — вместе с удалёнными: сами они не считаются, но пункт повтора,
 * удалённый в свой день, без них выглядел бы пропуском.
 */
export function planFact(notes: readonly Note[], period: Period, today: DateStr): PlanFact {
  const items = plannedIn(notes, period)
  const done = items.filter((note) => note.status === 'done')
  const open = items.filter((note) => note.status === 'open')

  const byDay = new Map<string, Note[]>()
  for (const item of items) {
    const day = factDay(item)
    byDay.set(day, [...(byDay.get(day) ?? []), item])
  }
  let mainDays = 0
  let mainDone = 0
  for (const list of byDay.values()) {
    const main = mainOf(list)
    if (!main) continue
    mainDays += 1
    if (main.status === 'done') mainDone += 1
  }

  const estimated = items.filter((note) => note.estMin !== undefined)

  return {
    planned: items.length,
    done: done.length,
    late: done.filter((note) => note.doneOn !== undefined && note.doneOn > factDay(note)).length,
    waiting: open.filter((note) => factDay(note) < today).length,
    today: open.filter((note) => factDay(note) === today).length,
    ahead: open.filter((note) => factDay(note) > today).length,
    mainDays,
    mainDone,
    estimated: estimated.length,
    estPlanned: sumEstimates(estimated),
    estDone: sumEstimates(estimated.filter((note) => note.status === 'done')),
    repeats: repeatsOf(notes, items, period, today),
  }
}
