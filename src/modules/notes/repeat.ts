/**
 * Повтор дела (Р-107): правило у дела-образца, пункты дней — обычные дела.
 *
 * Образец — заметка с полем `repeat`: не в плане, не в неразобранном, свой
 * блок «Повторы» на «Заметках». Пункт дня встаёт, когда открыт план этого
 * дня — сегодня; у редкого повтора — ещё и последний пропущенный день,
 * в «С прошлых дней» (Р-117). Остальные прошлые дни не заполняются. id пункта —
 * `<id образца>:<день>`: два устройства заводят одну и ту же запись, и после
 * синхронизации она одна. Штамп `updatedAt` у порождённого — неподвижный
 * и старый, как у стартовых категорий: любая настоящая правка — «сделано»,
 * перенос, удаление — при встрече его побеждает, и удалённый пункт
 * не возвращается.
 *
 * Чистые функции, без React и без базы (02-Код, «Структура кода»).
 */

import {
  addDays,
  daysBetween,
  formatDate,
  isDateStr,
  lastDayOf,
  plural,
  toDateStr,
  weekStart,
  type DateStr,
} from '../../shared/core/dates.ts'
import { applyEdit, type Edited, type EditOptions } from '../../shared/core/edited.ts'
import type { Note, NoteRepeat } from '../../app/model.ts'
import { compareNotes, inboxLink } from './inbox.ts'
import { ahead, dayPlan, planLoad, withoutMain, withRemindAt, type DayGroup, type PlanLoad } from './plan.ts'

/** Кнопка формы правила. «Каждый день» — только кнопка: в записи это «каждые N дней» с шагом 1 (Р-146). */
export type RuleEvery = 'daily' | NoteRepeat['every']

/** Как часто — в порядке переключателя. */
export const REPEAT_EVERY: readonly RuleEvery[] = ['daily', 'week', 'days', 'month']

/** Подписи переключателя. */
export const EVERY_NAMES: Record<RuleEvery, string> = {
  daily: 'Каждый день',
  week: 'По дням недели',
  days: 'Каждые N дней',
  month: 'Каждый месяц',
}

/** Шаг «каждого дня» — и тот, с которого открываются «каждые N дней»: на один больше. */
const DAILY_STEP = 1
const FIRST_STEP = DAILY_STEP + 1

/** Дни недели по порядку, с понедельника: номер в правиле — место здесь плюс один. */
export const WEEKDAY_NAMES: readonly string[] = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс']
export const DAYS_PER_WEEK = WEEKDAY_NAMES.length

/** «Каждый пн», «каждую ср», «каждое вс» — по роду полного названия дня. */
const EVERY_WEEKDAY: readonly string[] = ['каждый', 'каждый', 'каждую', 'каждый', 'каждую', 'каждую', 'каждое']

/** Реже раза в год «каждые N дней» не ставится: такое — месяцем или вовсе не повтор. */
export const MAX_STEP = 365

/** Самое большое число месяца; в коротком месяце — последний день. */
export const MAX_MONTH_DAY = 31

/**
 * Редкий повтор (Р-117): по дням недели — не больше стольких дней, «каждые
 * N дней» — от стольких; раз в месяц — всегда. Пропущенный ждёт в «С прошлых
 * дней»: сам он вернётся нескоро. Чаще — пропуск повторится сам.
 */
export const RARE_WEEKDAYS = 3
export const RARE_STEP = 7

/**
 * Штамп порождённого пункта. Старше любой настоящей правки: пункт, который
 * второе устройство отметило, перенесло или удалило, при встрече побеждает.
 */
export const REPEAT_STAMP = '2000-01-01T00:00:00.000Z'

/** Ссылка пункта на свой образец в `refs`. */
const REPEAT_REF = 'repeat:'

// ─── Правило дат ───────────────────────────────────────────────────────────

/** День недели: 1 — понедельник … 7 — воскресенье. */
export function weekdayOf(day: DateStr): number {
  return daysBetween(weekStart(day), day) + 1
}

function isWhole(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
}

/**
 * Правило, если оно читается. Null — поля нет или оно кривое: приехало
 * со сборки, которой ещё нет, или испорчено руками. Такой образец пунктов
 * не порождает.
 */
export function ruleOf(note: Note): NoteRepeat | null {
  const rule = note.repeat
  if (rule === undefined || typeof rule !== 'object' || rule === null) return null
  if (typeof rule.from !== 'string' || !isDateStr(rule.from)) return null
  if (rule.until !== undefined && (typeof rule.until !== 'string' || !isDateStr(rule.until) || rule.until < rule.from)) {
    return null
  }
  if (rule.every === 'days') return isWhole(rule.step, 1, MAX_STEP) ? rule : null
  if (rule.every === 'week') {
    const days = rule.weekdays
    return Array.isArray(days) && days.length > 0 && days.every((each) => isWhole(each, 1, DAYS_PER_WEEK)) ? rule : null
  }
  if (rule.every === 'month') return isWhole(rule.monthDay, 1, MAX_MONTH_DAY) ? rule : null
  return null
}

/**
 * Выпадает ли повтор на день. Раньше `from` и позже `until` — нет.
 * «Месяц 31-го» в месяце короче — последний день месяца.
 */
export function fallsOn(rule: NoteRepeat, day: DateStr): boolean {
  if (!isDateStr(day) || day < rule.from || (rule.until !== undefined && day > rule.until)) return false
  switch (rule.every) {
    case 'days':
      return rule.step !== undefined && daysBetween(rule.from, day) % rule.step === 0
    case 'week':
      return (rule.weekdays ?? []).includes(weekdayOf(day))
    case 'month': {
      const last = Number(lastDayOf(day.slice(0, 7)).slice(8))
      return Number(day.slice(8)) === Math.min(rule.monthDay ?? 0, last)
    }
  }
}

/** Редкий ли повтор: пропущенный пункт такого ждёт в «С прошлых дней» (Р-117). */
export function isRare(rule: NoteRepeat): boolean {
  switch (rule.every) {
    case 'days':
      return (rule.step ?? 0) >= RARE_STEP
    case 'week':
      return new Set(rule.weekdays).size <= RARE_WEEKDAYS
    case 'month':
      return true
  }
}

// ─── Образцы и пункты ──────────────────────────────────────────────────────

/**
 * Образец повтора: живое открытое дело с правилом. Правило кривое — образец
 * всё равно в «Повторах», а не пропадает молча; пунктов он не порождает.
 */
export function isPattern(note: Note): boolean {
  return !note.deleted && note.kind === 'task' && note.status === 'open' && note.repeat !== undefined
}

/** Повторы в порядке экрана — блок «Повторы» на «Заметках». */
export function patternsOf(notes: readonly Note[]): Note[] {
  return notes.filter(isPattern).sort(compareNotes)
}

/** id пункта дня — из образца и дня: на двух устройствах он один. */
export function occurrenceId(patternId: string, day: DateStr): string {
  return `${patternId}:${day}`
}

export function repeatRef(patternId: string): string {
  return `${REPEAT_REF}${patternId}`
}

/** id образца, из которого встал пункт. Null — пункт не из повтора. */
export function patternIdOf(note: Note): string | null {
  const ref = note.refs?.find((each) => each.startsWith(REPEAT_REF))
  return ref === undefined ? null : ref.slice(REPEAT_REF.length)
}

/** Ссылка на образец на «Заметках»: блок «Повторы» раскроется сам. */
export function patternLink(id: string): string {
  return inboxLink(id)
}

/** Образец пункта — живой повтор.Остановленный не показывается: ссылка молчит. */
export function patternOf(note: Note, notes: readonly Note[]): Note | null {
  const id = patternIdOf(note)
  if (id === null) return null
  return notes.find((each) => each.id === id && isPattern(each)) ?? null
}

/**
 * Пункт дня из образца: текст, оценка, час и «главное» — как у повтора; замысел
 * образца — тоже. Записан в свой день: в раскладке он ляжет в один и тот же
 * месячный файл на любом устройстве.
 */
export function occurrence(pattern: Note, day: DateStr): Note {
  const goals = (pattern.refs ?? []).filter((each) => !each.startsWith(REPEAT_REF))
  return {
    id: occurrenceId(pattern.id, day),
    updatedAt: REPEAT_STAMP,
    text: pattern.text,
    kind: 'task',
    capturedOn: day,
    plannedFor: day,
    status: 'open',
    ...(pattern.estMin !== undefined ? { estMin: pattern.estMin } : {}),
    ...(pattern.remindAt !== undefined ? { remindAt: pattern.remindAt } : {}),
    ...(pattern.main ? { main: true } : {}),
    refs: [...goals, repeatRef(pattern.id)],
  }
}

/**
 * Пункты повторов, которых в дне ещё нет, — встают, когда открыт план дня.
 * Есть запись с тем же id — живая или удалённая — пункт не ставится:
 * удалённый сам не возвращается. Записывать — слиянием с этим штампом:
 * надгробие на устройстве его не пропустит.
 */
export function dueOccurrences(notes: readonly Note[], day: DateStr): Note[] {
  const taken = new Set(notes.map((note) => note.id))
  return patternsOf(notes).flatMap((pattern) => {
    const rule = ruleOf(pattern)
    const id = occurrenceId(pattern.id, day)
    return rule !== null && fallsOn(rule, day) && !taken.has(id) ? [occurrence(pattern, day)] : []
  })
}

/** День последней правки по часам устройства. Null — время не читается. */
function editedOn(note: Note): DateStr | null {
  const at = new Date(note.updatedAt)
  return Number.isNaN(at.getTime()) ? null : toDateStr(at)
}

/**
 * Последний прошедший день повтора: от вчера, а с «до» в прошлом — от него,
 * назад до первого дня правила. Не раньше дня последней правки повтора: дней
 * по новому правилу тогда ещё не было. Null — такого дня нет.
 */
function lastPastDay(pattern: Note, rule: NoteRepeat, today: DateStr): DateStr | null {
  const edited = editedOn(pattern)
  if (edited === null) return null
  const first = edited > rule.from ? edited : rule.from
  const yesterday = addDays(today, -1)
  const last = rule.until !== undefined && rule.until < yesterday ? rule.until : yesterday
  for (let day = last; day >= first; day = addDays(day, -1)) if (fallsOn(rule, day)) return day
  return null
}

/**
 * Пропущенные пункты редких повторов (Р-117): по одному на повтор, последний
 * прошедший день — он встаёт в «С прошлых дней». Не встаёт, если повтор
 * выпадает и на сегодня, если неотмеченный пункт повтора уже где-то стоит
 * или если пункт того дня уже был. «Главного» у него нет: у прошлого дня
 * могло быть своё. Записывать — как `dueOccurrences`, слиянием: удалённый
 * пункт того дня надгробие не пропустит, а более ранний вместо него не встанет.
 */
export function missedOccurrences(notes: readonly Note[], today: DateStr): Note[] {
  const taken = new Set(notes.map((note) => note.id))
  const waiting = new Set(
    notes.filter((note) => !note.deleted && note.status === 'open').map((note) => patternIdOf(note)),
  )
  return patternsOf(notes).flatMap((pattern) => {
    const rule = ruleOf(pattern)
    if (rule === null || !isRare(rule) || fallsOn(rule, today) || waiting.has(pattern.id)) return []
    const day = lastPastDay(pattern, rule, today)
    return day === null || taken.has(occurrenceId(pattern.id, day)) ? [] : [withoutMain(occurrence(pattern, day))]
  })
}

// ─── Впереди: неделя по дням (Р-121, Р-130) ────────────────────────────────

/** Сколько ближайших дней «Впереди» показывает все, с пустыми и повторами. */
export const AHEAD_DAYS = 7

export type AheadDay = {
  day: DateStr
  /** Дела, поставленные на день рукой, — открытые. */
  notes: Note[]
  /** Повторы, которые на него выпадут, без ежедневных: пункты только для показа, в базе их нет. */
  repeats: Note[]
  /** Сколько намечено сверх ежедневных: дела дня и его повторы — те же, что строками. */
  load: PlanLoad
}

export type WeekAhead = {
  /** Образцы, которые выпадают на все дни недели, — одной строкой сверху. */
  daily: Note[]
  /** Сколько ежедневные занимают в каждом дне. В `load` дней не входят. */
  dailyLoad: PlanLoad
  /** Все ближайшие дни, с завтрашнего, и пустые тоже. */
  days: AheadDay[]
  /** Дальше недели — только дни, на которые что-то поставлено рукой. */
  later: DayGroup[]
}

/**
 * Ближайшая неделя по дням — с повторами — и дальние дни, как поставлены (Р-121).
 * Ежедневные — своей суммой, в счёт дней не идут: иначе ни один не «свободно».
 * Повторы дня — ровно те пункты, что встанут в свой день (`dueOccurrences`):
 * перенесённый сюда пункт того же повтора их не заслоняет (Р-130).
 */
export function weekAhead(notes: readonly Note[], today: DateStr): WeekAhead {
  const week = Array.from({ length: AHEAD_DAYS }, (_, index) => addDays(today, index + 1))
  const daily = patternsOf(notes).filter((pattern) => {
    const rule = ruleOf(pattern)
    return rule !== null && week.every((day) => fallsOn(rule, day))
  })
  const everyDay = new Set<string | null>(daily.map((pattern) => pattern.id))
  const groups = ahead(notes, today)
  const byDay = new Map(groups.map((group) => [group.day, group.notes]))

  return {
    daily,
    dailyLoad: planLoad(daily),
    days: week.map((day) => {
      const own = byDay.get(day) ?? []
      const repeats = dueOccurrences(notes, day).filter((item) => !everyDay.has(patternIdOf(item)))
      return { day, notes: own, repeats, load: planLoad([...own, ...repeats]) }
    }),
    later: groups.filter((group) => !week.includes(group.day)),
  }
}

// ─── Будущий день целиком (Р-155) ──────────────────────────────────────────

export type FuturePlan = {
  /** Открытые дела дня по порядку, с делами на период, который на него приходится. */
  open: Note[]
  /** Сделанные заранее. */
  done: Note[]
  /** Повторы, которые выпадут, — все, и ежедневные: пункты только для показа, в базе их нет. */
  repeats: Note[]
  /** Сколько намечено: открытые дела и повторы — те же, что строками. */
  load: PlanLoad
}

/**
 * План будущего дня целиком — каким он встанет в свой день. В отличие от
 * `weekAhead`, ежедневные повторы здесь строками и в счёте. `notes` — вместе
 * с удалёнными: удалённый пункт этого дня сам не вернётся.
 */
export function futurePlan(notes: readonly Note[], day: DateStr): FuturePlan {
  const { all } = dayPlan(notes, day)
  const open = all.filter((note) => note.status === 'open')
  // Через `dayPlan` — порядок тот же, что в сам день: «1 из 3» раньше «2 из 3».
  const repeats = dayPlan(dueOccurrences(notes, day), day).all
  return { open, done: all.filter((note) => note.status === 'done'), repeats, load: planLoad([...open, ...repeats]) }
}

// ─── Правки ────────────────────────────────────────────────────────────────

/**
 * Дело становится образцом: из плана уходит, период, место в дне и день
 * выполнения снимаются. «Главное» и час напоминания остаются — перейдут пунктам.
 */
export function toPattern(note: Note, rule: NoteRepeat): Note {
  const { plannedTo: _plannedTo, order: _order, doneOn: _doneOn, ...rest } = note
  return { ...rest, kind: 'task', plannedFor: null, status: 'open', repeat: rule }
}

/** «Главное» у образца — отметка перейдёт его пунктам. */
export function withPatternMain(pattern: Note, main: boolean): Note {
  return main ? { ...pattern, main: true } : withoutMain(pattern)
}

/** Пункты повтора с сегодняшнего дня, ещё не отмеченные, — их меняет правка повтора. */
function pendingOf(pattern: Note, notes: readonly Note[], today: DateStr): Note[] {
  return notes.filter(
    (note) =>
      !note.deleted &&
      note.status === 'open' &&
      patternIdOf(note) === pattern.id &&
      note.plannedFor !== null &&
      isDateStr(note.plannedFor) &&
      note.plannedFor >= today,
  )
}

function sameRule(a: NoteRepeat | undefined, b: NoteRepeat | undefined): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
}

/**
 * Сегодняшний пункт, убранный прежним правилом и нужный новому (Р-117):
 * сам он не встанет — надгробие слияние не пропустит. Возвращается с нынешними
 * текстом и оценкой повтора и пишется свежей правкой. Такая правка в споре
 * за главное (Р-40) победила бы выбранное рукой, поэтому отметка — только
 * если главного у дня нет. Правило выпадало на сегодня и раньше — пункт
 * удалён рукой и не возвращается.
 */
function returnedToday(before: Note, after: Note, notes: readonly Note[], today: DateStr): Note[] {
  const rule = ruleOf(after)
  const old = before.deleted ? null : ruleOf(before)
  if (rule === null || !fallsOn(rule, today) || (old !== null && fallsOn(old, today))) return []
  const id = occurrenceId(after.id, today)
  const removed = notes.find((note) => note.id === id && note.deleted)
  // Возвращают остановленный повтор — с ним и пункт, убранный остановкой, но не удалённый рукой раньше.
  if (!removed || (before.deleted && removed.updatedAt < before.updatedAt)) return []
  const item = occurrence(after, today)
  return [dayPlan(notes, today).main === null ? item : withoutMain(item)]
}

/**
 * Правка повтора: новый образец и его пункты с сегодняшнего дня, ещё
 * не отмеченные. Пунктам переходит то, что поменялось, — текст, оценка, час
 * напоминания, «главное»; своё у пункта остаётся. Пункт, который больше не выпадает
 * по новому правилу, убирается — кроме перенесённого рукой: его день выбран
 * человеком. Вернулось правило в тот же день — возвращается и сегодняшний
 * пункт. Прошлые и сделанные — как были. `notes` — вместе с удалёнными.
 * Возвращает, что записать.
 */
export function editPattern(before: Note, after: Note, notes: readonly Note[], today: DateStr): Note[] {
  const rule = ruleOf(after)
  const ruleChanged = !sameRule(before.repeat, after.repeat)
  const changed: Note[] = []

  for (const item of pendingOf(before, notes, today)) {
    const day = item.plannedFor ?? ''
    const moved = item.id !== occurrenceId(before.id, day)
    if (ruleChanged && !moved && (rule === null || !fallsOn(rule, day))) {
      changed.push({ ...item, deleted: true })
      continue
    }
    let next = item
    if (after.text !== before.text) next = { ...next, text: after.text }
    if (after.estMin !== before.estMin) {
      if (after.estMin === undefined) {
        const { estMin: _estMin, ...rest } = next
        next = rest
      } else {
        next = { ...next, estMin: after.estMin }
      }
    }
    if (after.remindAt !== before.remindAt) next = withRemindAt(next, after.remindAt ?? null)
    if (Boolean(after.main) !== Boolean(before.main)) next = after.main ? { ...next, main: true } : withoutMain(next)
    if (next !== item) changed.push(next)
  }
  changed.push(...returnedToday(before, after, notes, today))

  return after === before ? changed : [after, ...changed]
}

/**
 * «Сохранить» в карточке повтора — поверх свежих записей (Р-135): изменённое
 * поле ложится на образец, какой лежит сейчас, и от него же — пунктам.
 * `fresh` — вместе с удалёнными. Повтор остановили там — `gone`, писать нечего:
 * ни его, ни пункта; `revive` — человек согласился вернуть.
 */
export function amendPattern(
  fresh: readonly Note[],
  opened: Note,
  edited: Note,
  today: DateStr,
  options: EditOptions<Note> = {},
): { result: Edited<Note>; records: Note[] } {
  const lying = fresh.find((note) => note.id === opened.id)
  const result = applyEdit(lying, opened, edited, options)
  if (result.kind === 'gone') return { result, records: [] }
  return { result, records: lying ? editPattern(lying, result.record, fresh, today) : [result.record] }
}

/**
 * «Остановить повтор»: образец удаляется, новых пунктов нет; его пункты
 * с сегодняшнего дня, ещё не отмеченные, убираются. Прошлые и сделанные
 * остаются. Возвращает, что записать.
 */
export function stopPattern(pattern: Note, notes: readonly Note[], today: DateStr): Note[] {
  return [pattern, ...pendingOf(pattern, notes, today)].map((note) => ({ ...note, deleted: true }))
}

/**
 * «Отменить» после записи: убрать только поставленные повторы, каждый — как
 * «Остановить повтор» (Р-108, Р-146). `fresh` — записи, какие лежат сейчас;
 * тем временем остановленный пропускается.
 */
export function undoPatterns(added: readonly Note[], fresh: readonly Note[], today: DateStr): Note[] {
  return fresh
    .filter((note) => isPattern(note) && added.some((each) => each.id === note.id))
    .flatMap((note) => stopPattern(note, fresh, today))
}

/** «Как часто» одной строкой — для сравнения: порядок и лишние поля в записи не в счёт. */
function everyKey(rule: NoteRepeat): string {
  const days = [...new Set(rule.weekdays)].sort((a, b) => a - b).join()
  const by = { days: rule.step, week: days, month: rule.monthDay }[rule.every]
  return [rule.every, by].join('|')
}

/**
 * Стоит ли повтор `own` во все дни `rule`: то же «как часто», начат не позже, кончается
 * не раньше. «Каждые N дней» считаются от первого дня — он должен выпадать и у `own`.
 */
function covers(own: NoteRepeat, rule: NoteRepeat): boolean {
  if (everyKey(own) !== everyKey(rule) || own.from > rule.from) return false
  if (own.until !== undefined && (rule.until === undefined || own.until < rule.until)) return false
  return rule.every !== 'days' || fallsOn(own, rule.from)
}

/** Живые повторы, которые уже стоят во все дни правила: второй с тем же текстом не ставится (Р-146, Р-148). */
export function patternsBy(rule: NoteRepeat, notes: readonly Note[]): Note[] {
  return notes.filter((note) => {
    const own = isPattern(note) ? ruleOf(note) : null
    return own !== null && covers(own, rule)
  })
}

// ─── Форма правила ─────────────────────────────────────────────────────────

/** Правило в правке: числа — строками полей, как их вводят. */
export type RuleDraft = {
  from: string
  until: string
  every: RuleEvery
  step: string
  weekdays: number[]
  monthDay: string
}

/**
 * Правка правила. Нового — с `from`: по дням недели, в тот же день недели;
 * месяц — того же числа. Записанное «каждые 1 день» — кнопкой «Каждый день».
 */
export function draftOfRule(rule: NoteRepeat | null, from: DateStr): RuleDraft {
  const start = rule?.from ?? from
  const daily = rule?.every === 'days' && rule.step === DAILY_STEP
  return {
    from: start,
    until: rule?.until ?? '',
    every: daily ? 'daily' : (rule?.every ?? 'week'),
    step: String(daily ? FIRST_STEP : (rule?.step ?? FIRST_STEP)),
    weekdays: rule?.weekdays ?? [weekdayOf(start)],
    monthDay: String(rule?.monthDay ?? Number(start.slice(8))),
  }
}

/**
 * Нажата кнопка «как часто». «Каждые N дней» с шагом 1 не открываются: это «Каждый
 * день». Кнопку меняет только нажатие: набирая «14», на миг проходят через «1».
 */
export function chooseEvery(draft: RuleDraft, every: RuleEvery): Partial<RuleDraft> {
  const again = every === 'days' && draft.every !== 'days' && Number(draft.step) === DAILY_STEP
  return again ? { every, step: String(FIRST_STEP) } : { every }
}

/** Выбрать или снять день недели. Порядок — с понедельника. */
export function toggleWeekday(days: readonly number[], day: number): number[] {
  return days.includes(day) ? days.filter((each) => each !== day) : [...days, day].sort((a, b) => a - b)
}

function readWhole(text: string, min: number, max: number): number | null {
  const trimmed = text.trim()
  const value = Number(trimmed)
  return /^\d+$/.test(trimmed) && value >= min && value <= max ? value : null
}

/** Правка → правило. Кривое — причина с пределами. */
export function readRule(draft: RuleDraft): { rule: NoteRepeat } | { error: string } {
  if (!isDateStr(draft.from)) return { error: 'Нет дня, с которого повторять' }
  const until = draft.until.trim()
  if (until !== '' && (!isDateStr(until) || until < draft.from)) {
    return { error: '«До какого дня» — не раньше первого дня' }
  }
  const every = draft.every === 'daily' ? 'days' : draft.every
  const base: NoteRepeat = { from: draft.from, every, ...(until !== '' ? { until } : {}) }

  switch (draft.every) {
    case 'daily':
      return { rule: { ...base, step: DAILY_STEP } }
    case 'days': {
      const step = readWhole(draft.step, 1, MAX_STEP)
      if (step === null) return { error: `Каждые сколько дней — целое число от 1 до ${MAX_STEP}` }
      return { rule: { ...base, step } }
    }
    case 'week': {
      const weekdays = [...new Set(draft.weekdays)].filter((day) => isWhole(day, 1, DAYS_PER_WEEK)).sort((a, b) => a - b)
      if (weekdays.length === 0) return { error: 'Не выбран ни один день недели' }
      return { rule: { ...base, weekdays } }
    }
    case 'month': {
      const monthDay = readWhole(draft.monthDay, 1, MAX_MONTH_DAY)
      if (monthDay === null) return { error: `Число месяца — от 1 до ${MAX_MONTH_DAY}` }
      return { rule: { ...base, monthDay } }
    }
  }
}

// ─── Словами ───────────────────────────────────────────────────────────────

/** «01.11». */
function shortDay(day: string): string {
  return isDateStr(day) ? formatDate(day).slice(0, 5) : day
}

/** «Каждый» или «каждые» по числу: «каждый 21 день», «каждые 3 дня». */
function everyDays(step: number): string {
  if (step === 1) return 'каждый день'
  const one = step % 10 === 1 && step % 100 !== 11
  return `${one ? 'каждый' : 'каждые'} ${step} ${plural(step, ['день', 'дня', 'дней'])}`
}

/** Как часто словами: «каждый пн», «по пн, ср, пт», «каждые 3 дня», «каждый месяц 5-го». */
export function everyText(rule: NoteRepeat): string {
  switch (rule.every) {
    case 'days':
      return everyDays(rule.step ?? 1)
    case 'week': {
      const days = [...(rule.weekdays ?? [])].sort((a, b) => a - b)
      if (days.length === DAYS_PER_WEEK) return 'каждый день'
      const names = days.map((day) => WEEKDAY_NAMES[day - 1] ?? '')
      const first = days[0]
      if (days.length === 1 && first !== undefined) return `${EVERY_WEEKDAY[first - 1] ?? 'каждый'} ${names[0]}`
      return `по ${names.join(', ')}`
    }
    case 'month':
      return `каждый месяц ${rule.monthDay ?? ''}-го`
  }
}

/** Правило словами: «каждый пн, с 01.11», «… до 31.12». */
export function ruleText(rule: NoteRepeat): string {
  const until = rule.until !== undefined ? `, до ${shortDay(rule.until)}` : ''
  return `${everyText(rule)}, с ${shortDay(rule.from)}${until}`
}

/** Строка образца в блоке «Повторы»; кривое правило — так и сказано. */
export function patternLine(note: Note): string {
  const rule = ruleOf(note)
  return rule === null ? 'правило не читается' : ruleText(rule)
}
