/**
 * План дня: пункты, главное дело, хвост прошлых дней, будущие пункты,
 * сумма оценок.
 *
 * Пункт плана — та же заметка с `plannedFor` (Р-12): поставить в план
 * и вернуть обратно — правка полей, а не превращение одной записи в другую.
 *
 * Чистые функции, без React и без базы (02-Код, «Структура кода»).
 */

import { addDays, isDateStr, weekPeriod, type DateStr, type Period } from '../../shared/core/dates.ts'
import type { Note } from '../../app/model.ts'
import { captureNote } from './inbox.ts'

// ─── Пункты дня ────────────────────────────────────────────────────────────

/** Новый пункт с экрана дня: дело, записано сегодня, стоит на `day`. Null — текста нет. */
export function planNote(text: string, today: DateStr, day: DateStr): Note | null {
  const note = captureNote(text, today)
  return note && { ...note, plannedFor: day }
}

// ─── Дело на период (Р-101) ────────────────────────────────────────────────

/**
 * Последний день периода дела. Null — дело на один день: поля нет, или оно
 * кривое, или не позже дня начала. Такое поле не значит ничего — дело
 * стоит, как стояло бы без него.
 */
export function spanEnd(note: Note): DateStr | null {
  const { plannedFor: from, plannedTo: to } = note
  if (to === undefined || from === null || !isDateStr(from) || !isDateStr(to)) return null
  return to > from ? to : null
}

/**
 * Последний день периода — или снять период (`null`). Главным дело
 * на период не бывает: отметка снимается. День не позже начала — та же
 * запись: один день — обычное дело.
 */
export function withSpan(note: Note, to: DateStr | null): Note {
  if (to === null) {
    if (!('plannedTo' in note)) return note
    const { plannedTo: _plannedTo, ...rest } = note
    return rest
  }
  if (spanEnd({ ...note, plannedTo: to }) === null) return note
  return { ...withoutMain(note), plannedTo: to }
}

/**
 * В какой день сделанное дело на период стоит в плане: в день выполнения,
 * а раньше начала или позже конца — в крайний день периода. В следующих
 * днях периода его нет.
 */
function doneDay(note: Note, from: DateStr, to: DateStr): DateStr {
  const day = note.doneOn !== undefined && isDateStr(note.doneOn) ? note.doneOn : from
  return day < from ? from : day > to ? to : day
}

/**
 * Стоит в плане дня: живая, открытая или сделанная. Дело на период —
 * в каждом дне периода, пока открыто; сделанное — в день выполнения.
 */
export function isPlannedOn(note: Note, day: DateStr): boolean {
  if (note.deleted || (note.status !== 'open' && note.status !== 'done')) return false
  const to = spanEnd(note)
  const from = note.plannedFor
  if (to === null || from === null) return from === day
  if (note.status === 'open') return day >= from && day <= to
  return doneDay(note, from, to) === day
}

/** Порядок пунктов — порядок добавления: ULID сортируется по времени создания. */
function byId(a: Note, b: Note): number {
  return a.id.localeCompare(b.id)
}

/**
 * Порядок пунктов дня (Р-75): с `order` — по нему, без — после, по времени
 * добавления. Бесконечность минус бесконечность — NaN, ложна, и сравнение
 * уходит к `id`.
 */
function byPlace(a: Note, b: Note): number {
  const place = (note: Note) => note.order ?? Number.POSITIVE_INFINITY
  return place(a) - place(b) || byId(a, b)
}

/**
 * Главное дело среди пунктов дня. Слот один (Р-07); если после обмена
 * устройств отмечено два — позднее по времени правки, при равенстве —
 * по id: на обоих устройствах ответ один (Р-40). Дело на период главным
 * не бывает (Р-101), даже если отметку поставила старая сборка.
 */
export function mainOf(items: readonly Note[]): Note | null {
  let found: Note | null = null
  for (const item of items) {
    if (!item.main || spanEnd(item) !== null) continue
    if (
      found === null ||
      item.updatedAt > found.updatedAt ||
      (item.updatedAt === found.updatedAt && item.id > found.id)
    ) {
      found = item
    }
  }
  return found
}

export type DayPlan = {
  /** Главное дело — открытое или уже сделанное. */
  main: Note | null
  /** Открытые, кроме главного, по порядку дня (Р-75). */
  open: Note[]
  /** Сделанные, кроме главного. */
  done: Note[]
  /** Все пункты дня вместе с главным. */
  all: Note[]
}

export function dayPlan(notes: readonly Note[], day: DateStr): DayPlan {
  const all = notes.filter((note) => isPlannedOn(note, day)).sort(byPlace)
  const main = mainOf(all)
  const rest = all.filter((note) => note !== main)
  return {
    main,
    open: rest.filter((note) => note.status === 'open'),
    done: rest.filter((note) => note.status === 'done'),
    all,
  }
}

// ─── Правки ────────────────────────────────────────────────────────────────

export function withoutMain(note: Note): Note {
  if (!('main' in note)) return note
  const { main: _main, ...rest } = note
  return rest
}

/**
 * Поставить на день или вернуть в неразобранное (`null`). Отметка главного
 * и место в дне снимаются: и то и другое выбирается на свой день (Р-34, Р-75).
 * Период снимается так же — дело снова на один день (Р-101). Час напоминания
 * переезжает вместе с делом, а без дня снимается: звонить не в чем (Р-154).
 */
export function withPlan(note: Note, day: DateStr | null): Note {
  const { order: _order, ...rest } = withSpan(withoutMain(note), null)
  return { ...(day === null ? withRemindAt(rest, null) : rest), plannedFor: day }
}

/**
 * В план из входящих сразу на период (Р-101): с `day` по `to`. Без `to` —
 * на один день, как `withPlan`. Последний день не позже первого — `null`:
 * в план дело не уходит, экран говорит почему.
 */
export function withPlanSpan(note: Note, day: DateStr, to: DateStr | null): Note | null {
  if (to !== null && to <= day) return null
  return withSpan(withPlan(note, day), to)
}

/**
 * Дни «На неделю» (Р-145): с сегодня по воскресенье этой недели. В воскресенье — вся
 * следующая: от неё остался один день, а период из одного дня — не период.
 */
export function weekSpan(today: DateStr): Period {
  const { to } = weekPeriod(today)
  return today < to ? { from: today, to } : weekPeriod(addDays(today, 1))
}

/**
 * «На неделю»: дело — на период `weekSpan`. `seen` — каким его показали: тем временем
 * в другом окне его сделали, удалили или переставили — `null`, чужое решение не меняется.
 */
export function takeWeek(seen: Note, fresh: Note, today: DateStr): Note | null {
  const same = !fresh.deleted && fresh.status === 'open' && fresh.repeat === undefined
  if (!same || fresh.kind !== 'task' || fresh.plannedFor !== seen.plannedFor) return null
  const { from, to } = weekSpan(today)
  return withPlanSpan(fresh, from, to)
}

/**
 * Сдвиг пункта выше или ниже среди `list` — открытых пунктов дня в порядке
 * экрана (Р-75). Нумерует список подряд с нуля, возвращает изменённые.
 * Сдвигать некуда — пусто.
 */
export function movePlanItem(list: readonly Note[], id: string, step: -1 | 1): Note[] {
  const items = [...list]
  const from = items.findIndex((note) => note.id === id)
  const a = items[from]
  const b = items[from + step]
  if (from === -1 || !a || !b) return []
  items[from] = b
  items[from + step] = a
  return items.flatMap((note, order) => (note.order === order ? [] : [{ ...note, order }]))
}

/**
 * Сделать главным. Прежнее главное того же дня теряет отметку — всё,
 * что вернулось, записывается одним действием (Р-40). `items` — пункты дня.
 */
export function makeMain(note: Note, items: readonly Note[]): Note[] {
  const others = items.filter((item) => item.id !== note.id && item.main).map(withoutMain)
  return [{ ...note, main: true }, ...others]
}

// ─── Оценка ────────────────────────────────────────────────────────────────

/** Оценки кнопками, минут. Остальное — полем. */
export const ESTIMATE_CHOICES: readonly number[] = [15, 30, 60, 120]

/** Длиннее суток пункт на день не бывает: такое дело — проект (Р-38). */
export const MAX_ESTIMATE = 24 * 60

/** Новая оценка; `null` — убрать. */
export function withEstimate(note: Note, minutes: number | null): Note {
  if (minutes !== null) return { ...note, estMin: minutes }
  if (!('estMin' in note)) return note
  const { estMin: _estMin, ...rest } = note
  return rest
}

/** Час напоминания; `null` — убрать (Р-154). */
export function withRemindAt(note: Note, time: string | null): Note {
  if (time !== null) return { ...note, remindAt: time }
  if (!('remindAt' in note)) return note
  const { remindAt: _remindAt, ...rest } = note
  return rest
}

/**
 * Оценка из поля: целые минуты. Пусто — оценки нет, это не ошибка:
 * оценка необязательна (02-Правила-модели). Кривое — причина с пределами.
 */
export function readEstimate(input: string): { minutes: number | null } | { error: string } {
  const text = input.trim()
  if (!text) return { minutes: null }
  const minutes = Number(text)
  if (!/^\d+$/.test(text) || minutes < 1 || minutes > MAX_ESTIMATE) {
    return { error: `Оценка — целое число минут от 1 до ${MAX_ESTIMATE}` }
  }
  return { minutes }
}

// ─── Другие дни ────────────────────────────────────────────────────────────

/**
 * Просрочено: открытый пункт, чей день прошёл. Кривая дата плана — тоже: ни в плане,
 * ни в неразобранном такого пункта не было бы вовсе. Дело на период — когда прошёл
 * его последний день (Р-101).
 */
export function isOverdue(note: Note, today: DateStr): boolean {
  return (
    !note.deleted &&
    note.status === 'open' &&
    note.plannedFor !== null &&
    (!isDateStr(note.plannedFor) || (spanEnd(note) ?? note.plannedFor) < today)
  )
}

/**
 * Хвост прошлых дней (Р-34): просроченные пункты. Ждут решения, сколько бы дней
 * ни прошло. Старые сверху — ждут дольше.
 */
export function overdue(notes: readonly Note[], today: DateStr): Note[] {
  return notes
    .filter((note) => isOverdue(note, today))
    .sort((a, b) => (a.plannedFor ?? '').localeCompare(b.plannedFor ?? '') || byPlace(a, b))
}

/**
 * Уходит ли пункт после правки срока в другой список экрана: из главного —
 * в обычные, из хвоста — в план и обратно. Карточка там открывается заново,
 * и о набранном в ней спрашивают до записи (Р-132).
 */
export function changesList(note: Note, next: Note, today: DateStr): boolean {
  return Boolean(note.main) !== Boolean(next.main) || isOverdue(note, today) !== isOverdue(next, today)
}

/**
 * Будущий день, который листают на «Сегодня» (Р-155), — из адреса. Null — показывать
 * сегодня: дня в адресе нет, он не читается, прошёл или это сам сегодняшний.
 */
export function futureDay(param: string | null, today: DateStr): DateStr | null {
  return param !== null && isDateStr(param) && param > today ? param : null
}

/** Ссылка на план будущего дня. */
export function futureLink(day: DateStr): string {
  return `/?day=${day}`
}

export type DayGroup = { day: DateStr; notes: Note[] }

/** Впереди: открытые пункты будущих дней, по дням, ближние сверху (Р-37). */
export function ahead(notes: readonly Note[], today: DateStr): DayGroup[] {
  const future = notes
    .filter(
      (note) =>
        !note.deleted &&
        note.status === 'open' &&
        note.plannedFor !== null &&
        isDateStr(note.plannedFor) &&
        note.plannedFor > today,
    )
    .sort((a, b) => (a.plannedFor ?? '').localeCompare(b.plannedFor ?? '') || byPlace(a, b))

  const groups: DayGroup[] = []
  for (const note of future) {
    const day = note.plannedFor ?? ''
    const last = groups.at(-1)
    if (last && last.day === day) last.notes.push(note)
    else groups.push({ day, notes: [note] })
  }
  return groups
}

/**
 * Сделано сегодня, но не из сегодняшнего плана: в «Заметках», из хвоста,
 * заранее. Иначе сделанное пропадало бы из виду молча.
 */
export function doneOffPlan(notes: readonly Note[], today: DateStr): Note[] {
  return notes
    .filter((note) => !note.deleted && note.status === 'done' && note.doneOn === today && !isPlannedOn(note, today))
    .sort(byId)
}

/** Сколько открытых записей стоит в плане на любой день — в неразобранном их нет, и это сказано числом. */
export function plannedCount(notes: readonly Note[]): number {
  return notes.filter((note) => !note.deleted && note.status === 'open' && note.plannedFor !== null).length
}

// ─── Реализм (Р-35) ────────────────────────────────────────────────────────

export type PlanLoad = {
  /** Сумма оценок, минут. */
  minutes: number
  /** У скольких открытых пунктов оценка есть. */
  estimated: number
  /** Сколько открытых пунктов всего — без дел на период. */
  total: number
  /** Сколько открытых дел на период: их оценка в сумму не входит (Р-101). */
  spans: number
}

/**
 * Сумма оценок открытых пунктов — с основанием: по скольким из скольких.
 * Дело на период не делается за один день: его оценка не в счёте, но число
 * таких дел названо (Р-101).
 */
export function planLoad(items: readonly Note[]): PlanLoad {
  const open = items.filter((item) => item.status === 'open')
  const single = open.filter((item) => spanEnd(item) === null)
  const estimated = single.filter((item) => item.estMin !== undefined)
  return {
    minutes: estimated.reduce((sum, item) => sum + (item.estMin ?? 0), 0),
    estimated: estimated.length,
    total: single.length,
    spans: open.length - single.length,
  }
}

export type Realism = PlanLoad & {
  /** Сколько минут осталось до конца окна дня. */
  left: number
  /** На сколько минут не влезает; ноль — влезает. */
  over: number
}

/**
 * Влезает ли намеченное в остаток дня. Null — открытых пунктов нет,
 * говорить не о чем. `left` считает экран: окно дня — дело учёта времени,
 * а модули друг о друге не знают.
 */
export function realism(items: readonly Note[], left: number): Realism | null {
  const load = planLoad(items)
  if (load.total === 0) return null
  return { ...load, left, over: Math.max(0, load.minutes - left) }
}
