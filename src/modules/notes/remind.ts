/**
 * Час напоминания у дела и повтора (Р-154): какие дела звонят в какой день
 * и час, какой теме звонка достаётся час и что сказать, когда звонок пришёл.
 *
 * Тема звонка у ядра звучит раз в день, поэтому каждый час дня — своя тема,
 * и тем на день несколько (`topics`). Какая тема какому часу досталась,
 * помнит устройство (`Slots`): прозвеневшая тема остаётся за своим часом
 * до конца дня, и новый час рядом не сдвигает её и не звучит вместо неё.
 *
 * Чистые функции, без React и без базы (02-Код, «Структура кода»).
 */

import { atTime } from '../../shared/bell.ts'
import { addDays, isDateStr, toDateStr, type DateStr } from '../../shared/core/dates.ts'
import type { Note } from '../../app/model.ts'
import { isPlannedOn, spanEnd, withRemindAt } from './plan.ts'
import { dueOccurrences, fallsOn, isPattern, patternIdOf, REPEAT_STAMP, ruleOf } from './repeat.ts'

/** Разных часов на день: столько тем у дел. */
export const REMIND_HOURS = 4

/** Уведомлений в сутки на телефон — на все приложения семьи: предел «Звонка» (`DAY_CAP` его сервера). */
export const FAMILY_PER_DAY = 5

/**
 * Сколько ближайших звонков о делах уходит в план. У сервера в нём двадцать
 * мест, и важные — первыми: остаток держит напоминания о дне и обзоре. Дальние
 * доезжают при следующем пересчёте — после звонка, правки, открытия.
 */
export const REMIND_AHEAD = 12

/** На сколько дней вперёд искать: повтор раз в месяц виден всегда. */
export const REMIND_DAYS = 31

/** Сколько прошедших дней ещё в силе: столько звонок ждёт конца тихих часов и сети. */
const PAST_DAYS = 2

const HOUR = 3_600_000
const LIFE = PAST_DAYS * 24 * HOUR
/** Часы телефона могут отставать от сервера — столько же у ядра и у «Звонка». */
const EARLY = 2 * 60_000
/** Повторный пуш о том же говорит то же самое, а не «повода уже нет». */
const AGAIN = 10 * 60_000

/** Час дела; кривой — всё равно что нет. */
export function parseRemindAt(value: unknown): string | null {
  return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : null
}

/**
 * В какой час напомнить. Нетронутый пункт повтора — в час повтора: его могла
 * поставить сборка, которая о часах не знает.
 */
export function remindAtOf(note: Note, pattern: Note | null): string | null {
  return parseRemindAt(pattern !== null && note.updatedAt === REPEAT_STAMP ? pattern.remindAt : note.remindAt)
}

/**
 * Час выбран или убран в карточке. Пункт, у которого своего часа нет, а стоит
 * час повтора, — с пустым: иначе «Убрать час» ничего бы не изменил.
 */
export function pickRemindAt(note: Note, time: string | null): Note {
  const inherited = time === null && note.remindAt === undefined && note.updatedAt === REPEAT_STAMP
  return withRemindAt(note, inherited ? '' : time)
}

/** Дела одного часа одного дня: у них одно уведомление. */
export type HourCall = { time: string; notes: Note[] }

/**
 * Что звонит в день: открытые дела этого дня с часом и повторы, которые
 * на него выпадают, а пункта ещё нет. `notes` — вместе с удалёнными: удалённый
 * пункт повтора в свой день не звонит. Дело на период — в каждом его дне.
 */
export function callBook(notes: readonly Note[]): (day: DateStr) => HourCall[] {
  const patterns = new Map(notes.filter(isPattern).map((note) => [note.id, note]))
  const hourOf = (note: Note) => remindAtOf(note, patterns.get(patternIdOf(note) ?? '') ?? null)
  const planned = notes.filter(
    (note) => note.status === 'open' && note.plannedFor !== null && note.repeat === undefined && hourOf(note) !== null,
  )
  const hourly = [...patterns.values()].filter((note) => parseRemindAt(note.remindAt) !== null)
  // Для «выпадет ли» нужны только образцы с часом и пункты повторов — у тех в id двоеточие.
  const repeats = hourly.length === 0 ? [] : [...hourly, ...notes.filter((note) => note.id.includes(':'))]

  return (day) => {
    const hours = new Map<string, Note[]>()
    for (const note of [...planned.filter((each) => isPlannedOn(each, day)), ...dueOccurrences(repeats, day)]) {
      const time = hourOf(note)
      if (time !== null) hours.set(time, [...(hours.get(time) ?? []), note])
    }
    return [...hours]
      .map(([time, list]) => ({ time, notes: list.sort((a, b) => a.id.localeCompare(b.id)) }))
      .sort((a, b) => a.time.localeCompare(b.time))
  }
}

// ─── План звонков ──────────────────────────────────────────────────────────

/** День → час → тема. Ключ устройства `reminderTaskHours`. */
export type Slots = Record<DateStr, Record<string, string>>

/** Что отзвонило: id будильника ядра → когда. */
export type Rung = Readonly<Record<string, number>>

/** Настройка, как она лежит; кривое — всё равно что нет. */
export function parseSlots(value: unknown): Slots {
  if (typeof value !== 'object' || value === null) return {}
  const slots: Slots = {}
  for (const [day, hours] of Object.entries(value)) {
    if (!isDateStr(day) || typeof hours !== 'object' || hours === null) continue
    slots[day] = Object.fromEntries(
      Object.entries(hours as Record<string, unknown>).filter(
        (pair): pair is [string, string] => parseRemindAt(pair[0]) !== null && typeof pair[1] === 'string',
      ),
    )
  }
  return slots
}

/** Id важного момента у ядра: тема и день (`momentId` в `shared/bell.ts`). */
const alarmId = (topic: string, day: DateStr): string => `${topic}:${day}`

export type TaskMoment = { topic: string; day: DateStr; time: string }

/**
 * Ближайшие звонки о делах и какая тема какому часу досталась.
 *
 * Прозвеневшая тема держит свой час: второй раз в этот день не звонит ни час,
 * ни тема. Ждущий час остаётся при своей теме, пока дело не сделано и не ушло;
 * новому достаётся свободная. Часов больше, чем тем, — ранние. Прошедший час
 * звонит, только если тема у него уже была: звонок может быть в пути.
 */
export function planMoments(
  notes: readonly Note[],
  { before, rung, topics, now }: { before: Slots; rung: Rung; topics: readonly string[]; now: Date },
): { moments: TaskMoment[]; slots: Slots } {
  const book = callBook(notes)
  const today = toDateStr(now)
  const moments: TaskMoment[] = []
  const slots: Slots = {}
  let ahead = 0

  for (let i = -PAST_DAYS; i <= REMIND_DAYS && ahead < REMIND_AHEAD; i += 1) {
    const day = addDays(today, i)
    const old = Object.fromEntries(Object.entries(before[day] ?? {}).filter(([, topic]) => topics.includes(topic)))
    const rang = (topic: string) => alarmId(topic, day) in rung
    const own: Record<string, string> = Object.fromEntries(Object.entries(old).filter(([, topic]) => rang(topic)))
    const free = topics.filter((topic) => !rang(topic))
    const future = (time: string) => atTime(day, time).getTime() > now.getTime()
    const hours = book(day)
      .map(({ time }) => time)
      .filter((time) => !(time in own) && (time in old || future(time)))
      .slice(0, free.length)

    // Сначала — прежние темы, потом новым часам — оставшиеся.
    const kept = new Set(hours.flatMap((time) => old[time] ?? []))
    const spare = free.filter((topic) => !kept.has(topic))
    for (const time of hours) {
      if (future(time) && ahead >= REMIND_AHEAD) break
      const topic = old[time] ?? spare.shift()
      if (topic === undefined) continue
      own[time] = topic
      moments.push({ topic, day, time })
      if (future(time)) ahead += 1
    }
    if (Object.keys(own).length > 0) slots[day] = own
  }
  return { moments, slots }
}

/** Дела, о которых говорит пришедший звонок. */
export type RungCall = HourCall & { day: DateStr }

/** Будильник плана, как его хранит ядро. */
export type PlannedAlarm = { id: string; topic: string; at: number }

/**
 * Что назвать по теме — по нынешним записям. Пусто — повода уже нет: сделано,
 * удалено, отложено, перенесено. Вчерашний час, дождавшийся конца тихих часов,
 * назван вместе с сегодняшним: пуш у темы один.
 *
 * По звонку ядро отмечает прозвеневшим и всё, что наступит за `EARLY`, хотя
 * тему такого часа не спросит: своего звонка у него уже не будет. Поэтому его
 * называет самый ранний из наступивших — один, чтобы дело не прозвучало дважды.
 * Не наступил ни один (часы телефона отстали) — ядро спросит каждую тему само.
 */
export function ringingCalls(
  notes: readonly Note[],
  { topic, slots, rung, alarms, now }: { topic: string; slots: Slots; rung: Rung; alarms: readonly PlannedAlarm[]; now: Date },
): RungCall[] {
  const book = callBook(notes)
  const today = toDateStr(now)
  const hours = new Set(Object.entries(slots).flatMap(([day, own]) => Object.values(own).map((each) => alarmId(each, day))))
  const [first] = alarms
    .filter(({ id, at }) => hours.has(id) && !(id in rung) && at <= now.getTime())
    .sort((a, b) => a.at - b.at)
  const speaksForNext = first?.topic === topic
  // Завтра — тоже: час сразу после полуночи рядом с последним часом дня.
  return Array.from({ length: PAST_DAYS + 2 }, (_, i) => addDays(today, i - PAST_DAYS)).flatMap((day) => {
    const due = Object.entries(slots[day] ?? {}).filter(([time, own]) => {
      const at = atTime(day, time).getTime()
      if (at > now.getTime() + EARLY || at <= now.getTime() - LIFE) return false
      const rang = rung[alarmId(own, day)]
      if (own === topic) return (rang ?? Infinity) >= now.getTime() - AGAIN
      return speaksForNext && at > now.getTime() && rang === undefined
    })
    return book(day)
      .filter(({ time }) => due.some(([each]) => each === time))
      .map((call) => ({ ...call, day }))
  })
}

// ─── Для карточки ──────────────────────────────────────────────────────────

/** Звонит ли ещё: открытое дело, чей день не прошёл. У просроченного час молчит, пока дело не перенесут. */
export function canRemind(note: Note, today: DateStr): boolean {
  const day = note.plannedFor
  return note.status === 'open' && day !== null && isDateStr(day) && (spanEnd(note) ?? day) >= today
}

/** Сегодняшний час уже прошёл, а других дней у дела нет: звонка не будет. */
export function isPastHour(note: Note, time: string, now: Date): boolean {
  const today = toDateStr(now)
  return (spanEnd(note) ?? note.plannedFor) === today && atTime(today, time).getTime() <= now.getTime()
}

/**
 * Первый день дела или повтора, где разных часов больше, чем тем: часть
 * промолчит. Null — таких нет. Сегодня в счёт идут и сделанные, чей час
 * прошёл: тему он уже занял.
 */
export function crowdedDay(notes: readonly Note[], note: Note, now: Date): { day: DateStr; hours: number } | null {
  const today = toDateStr(now)
  const book = callBook(notes)
  const rule = isPattern(note) ? ruleOf(note) : null
  const stands = (day: DateStr) => (isPattern(note) ? rule !== null && fallsOn(rule, day) : isPlannedOn(note, day))
  const patterns = new Map(notes.filter(isPattern).map((each) => [each.id, each]))
  const spent = notes.flatMap((each) => {
    if (each.status !== 'done' || !isPlannedOn(each, today)) return []
    const time = remindAtOf(each, patterns.get(patternIdOf(each) ?? '') ?? null)
    return time !== null && atTime(today, time).getTime() <= now.getTime() ? [time] : []
  })
  for (let i = 0; i <= REMIND_DAYS; i += 1) {
    const day = addDays(today, i)
    if (!stands(day)) continue
    const hours = new Set([...book(day).map(({ time }) => time), ...(i === 0 ? spent : [])]).size
    if (hours > REMIND_HOURS) return { day, hours }
  }
  return null
}
