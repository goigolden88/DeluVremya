/**
 * Тексты заметок. Числа в них — из констант кода, а не цифрами
 * (правило в CLAUDE.md).
 */

import {
  days,
  daysBetween,
  formatDate,
  formatDateLong,
  formatMonth,
  formatPeriod,
  isDateStr,
  plural,
  type DateStr,
  type Period,
} from '../../shared/core/dates.ts'
import type { Note, NoteKind, NoteRepeat } from '../../app/model.ts'
import { quoted } from '../../ui/screenNames.ts'
import type { Done, DoneLine, GoalMove, GoalTime } from './goalPeriod.ts'
import { ageDays, type GoalProgress } from './inbox.ts'
import type { PlanFact, Repeat } from './period.ts'
import { spanEnd, type PlanLoad, type Realism } from './plan.ts'
import { FAMILY_PER_DAY, REMIND_HOURS, type RungCall } from './remind.ts'
import { everyText, WEEKDAY_NAMES, weekdayOf, type WeekAhead } from './repeat.ts'
import { ASK_AGAIN_WEEKS, PAST_WEEKS } from './review.ts'

/** Вид записи на переключателе и в карточке (Р-13, Р-31). */
export const KIND_NAMES: Record<NoteKind, string> = {
  task: 'Дело',
  thought: 'Мысль',
  goal: 'Замысел',
}

/** Вид во множественном — на чипах отбора. */
export const KIND_PLURALS: Record<NoteKind, string> = {
  task: 'Дела',
  thought: 'Мысли',
  goal: 'Замыслы',
}

/**
 * Что ещё не разобрано — заголовок списка на экране заметок (Р-32). Это не
 * название вкладки, и в тексте оно склоняется как обычное слово (Р-74).
 */
export const UNSORTED_TITLE = 'Неразобранное'

/** С какого возраста он называется неделями, месяцами и годами. */
export const AGE_WEEKS_FROM = 14
export const AGE_MONTHS_FROM = 60
export const AGE_YEARS_FROM = 365

const DAYS_PER_WEEK = 7
const DAYS_PER_MONTH = 30

function counted(count: number, forms: [string, string, string]): string {
  return `${count} ${plural(count, forms)}`
}

/**
 * Возраст записи: «сегодня», «вчера», «5 дней назад», «3 недели назад»,
 * «2 месяца назад». Без даты — так и сказано; кривая дата — как лежит.
 * Серым и без оценки: давно записанное не провинилось (как в Р-05).
 */
export function ageText(note: Note, today: DateStr): string {
  if (note.capturedOn === null) return 'без даты'
  const age = ageDays(note, today)
  if (age === null) return note.capturedOn
  if (age === 0) return 'сегодня'
  if (age === 1) return 'вчера'
  return `${ageSpan(age)} назад`
}

/** Возраст рядом с планом: «записано вчера» — голое «сегодня» читалось бы как день дела (Р-140). */
export function capturedText(note: Note, today: DateStr): string {
  const age = ageText(note, today)
  return note.capturedOn === null ? age : `записано ${age}`
}

/** Сколько это дней словами: «5 дней», «3 недели», «2 месяца», «1 год». */
function ageSpan(age: number): string {
  if (age < AGE_WEEKS_FROM) return days(age)
  if (age < AGE_MONTHS_FROM) return counted(Math.floor(age / DAYS_PER_WEEK), ['неделю', 'недели', 'недель'])
  if (age < AGE_YEARS_FROM) return counted(Math.floor(age / DAYS_PER_MONTH), ['месяц', 'месяца', 'месяцев'])
  return counted(Math.floor(age / AGE_YEARS_FROM), ['год', 'года', 'лет'])
}

/** «12 записей». */
export function recordsText(count: number): string {
  return counted(count, ['запись', 'записи', 'записей'])
}

/** Сколько показано. Фильтр не прячет записи молча: скрытое названо числом. */
export function shownText(shown: number, total: number): string {
  return shown === total ? recordsText(total) : `Показано ${shown} из ${total}`
}

/** Заголовок месяца: «Сентябрь 2026»; без даты — «Без даты». */
export function monthHeading(month: string | null): string {
  if (month === null) return 'Без даты'
  const text = formatMonth(month)
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/**
 * Дела замысла — число с основанием: «3 дела, сделано 1»; есть мысли —
 * «… · мыслей 2» (Р-102), есть время — «… · время 6 ч 10 мин по 3 делам» (Р-150).
 * Чего нет — о том части нет.
 */
export function progressText(progress: GoalProgress, time: GoalTime | null = null): string {
  const parts = [
    progress.total === 0 ? 'дел пока нет' : `${counted(progress.total, ['дело', 'дела', 'дел'])}, сделано ${progress.done}`,
  ]
  if (progress.thoughts > 0) parts.push(`мыслей ${progress.thoughts}`)
  if (time) parts.push(goalTimeText(time))
  return parts.join(' · ')
}

/** «Время 2 ч 30 мин по 3 делам из 5»; время есть у всех — без «из» (Р-150). */
export function goalTimeText({ minutes, timed, tasks }: GoalTime): string {
  const basis = `по ${counted(timed, ['делу', 'делам', 'делам'])}${timed < tasks ? ` из ${tasks}` : ''}`
  return `время ${durationText(minutes)} ${basis}`
}

/** Строка счёта, которая на узком экране переносится по словам, но не между числом и его словом. */
export function unbroken(text: string): string {
  return text
    .replace(/(\d) (?=\p{L})/gu, '$1 ')
    .replace(/(^|\s)(из|дел|мыслей|сделано) (?=\d)/g, '$1$2 ')
}

/** Отклик после записи; `goal` — замысел, к которому она легла (Р-143). */
export function savedLine(kind: NoteKind, goal: Note | null = null): string {
  return `Записано: ${KIND_NAMES[kind].toLowerCase()}${goal === null ? '' : ` ${goalLine(goal)}`}`
}

/** «Куда» при записи на «Заметках» (Р-143): поле и то, что стоит в нём само. */
export const PLACE_LABEL = 'Куда'
export const PLACE_LATER = 'разобрать потом'

/** Отклик на запись в список: «Записано 3 в список „Покупки“». */
export function savedToList(count: number, name: string): string {
  return `Записано ${count} в список «${name}»`
}

/** Отклик на запись с «Сегодня»: списка на экране нет, и сказано, где она (Р-140). */
export function quickLine(kind: NoteKind): string {
  return `${savedLine(kind)} — в неразобранном`
}

/** Кнопка выполнения: у дела — «Сделано», у замысла — «Достигнут» (Р-31). У мысли её нет. */
export const DONE_LABELS: Partial<Record<NoteKind, string>> = {
  task: 'Сделано',
  goal: 'Достигнут',
}

/** Отклик после «Сделано»: запись уходит из списка, и это сказано (Р-30). */
export function doneLine(kind: NoteKind): string {
  return kind === 'goal' ? 'Замысел достигнут — убран из замыслов' : 'Сделано — убрано из неразобранного'
}

/** У мысли замысла и у самого замысла в «Править». */
export const MAKE_TASK = 'Сделать делом'

/** Сколько дел и мыслей замысла ляжет в неразобранное без него — `freedByGoal`. */
export type Freed = { tasks: number; thoughts: number }

export function freedOf(notes: readonly Note[]): Freed {
  const tasks = notes.filter((note) => note.kind === 'task').length
  return { tasks, thoughts: notes.length - tasks }
}

/**
 * Отклик на «Достигнут»: сколько дел не закрыто и куда они и мысли легли (Р-139, Р-144).
 * `left` — все открытые дела: стоящие в плане и в списке в неразобранное не идут.
 */
export function reachedLine(left: number, freed: Freed): string {
  const there = 'в «Неразобранном»'
  const parts = [doneLine('goal')]
  if (left === freed.tasks) {
    const named = [...(left > 0 ? [`дел осталось ${left}`] : []), ...(freed.thoughts > 0 ? [`мыслей ${freed.thoughts}`] : [])]
    const total = left + freed.thoughts
    if (total > 0) parts.push(`${named.join(', ')} — ${total > 1 ? 'они' : left > 0 ? 'оно' : 'она'} ${there}`)
  } else {
    const rest = freed.tasks > 0 ? `из них ${freed.tasks} — ${there}, остальные` : left > 1 ? 'они' : 'оно'
    parts.push(`дел осталось ${left}${freed.tasks > 0 ? ', ' : ' — '}${rest} в плане или в списке`)
    if (freed.thoughts > 0) parts.push(`мыслей ${freed.thoughts} — ${there}`)
  }
  return parts.join('; ')
}

/** Что вернётся в неразобранное: «3 дела и 1 мысль». Пусто — нечему. */
function freedText({ tasks, thoughts }: Freed): string {
  return [
    ...(tasks > 0 ? [tasksText(tasks)] : []),
    ...(thoughts > 0 ? [counted(thoughts, ['мысль', 'мысли', 'мыслей'])] : []),
  ].join(' и ')
}

/** Вопрос перед «Удалить» и «Сделать делом» у замысла: сколько его записей вернётся в неразобранное (Р-144). */
export function goalGoneText(goal: Note, what: 'delete' | 'task', freed: Freed): string {
  const name = `«${shortText(goal.text)}»`
  const question = what === 'delete' ? `Удалить замысел ${name}?` : `Сделать замысел ${name} делом?`
  const back = freedText(freed)
  return back === '' ? question : `${question} В «${UNSORTED_TITLE}» вернётся: ${back}.`
}

/** У дела замысла вместо кнопки «В план»: «в плане на 30.12», у дела на период — с последним днём. */
export function inPlanText(note: Note): string {
  const day = note.plannedFor ?? ''
  return `в плане на ${spanText(note) ?? (isDateStr(day) ? formatDate(day).slice(0, 5) : day)}`
}

/** Сколько знаков текста называют запись в вопросе и в отчёте. */
const SHORT_TEXT = 40

/** Запись одной короткой строкой: начало первой строки текста. */
export function shortText(text: string): string {
  const first = text.split('\n')[0] ?? ''
  return first.length > SHORT_TEXT ? `${first.slice(0, SHORT_TEXT)}…` : first
}

/** Вопрос перед удалением: запись названа началом её текста. */
export function deleteConfirm(text: string): string {
  return `Удалить запись «${shortText(text)}»?`
}

/** Первая строка текста: в выборе замысла и в списке его дел. */
export function firstLine(text: string): string {
  return text.split('\n')[0] ?? ''
}

/** Подпись дела или мысли со ссылкой на замысел. */
export function goalLine(goal: Note): string {
  return `к замыслу «${firstLine(goal.text)}»`
}

// ─── Списки (Р-141) ────────────────────────────────────────────────────────

/** Чем названа запись в Ленте и выгрузке — вместо вида и состояния. */
export const LIST_NAME = 'список'
/** Блок на «Сегодня» и чип в нём. */
export const LISTS_TITLE = 'Списки'
export const NEW_LIST = 'Новый список'
export const LIST_HINT = 'Через запятую или с новой строки: каждое станет отдельным пунктом'
/** Не делить набранное — и обратно. */
export const WHOLE_LABEL = 'Одним пунктом'
export const SPLIT_LABEL = 'По отдельности'

/** Подпись дела: «в списке „Покупки“». */
export function listLine(name: string): string {
  return `в списке «${name}»`
}

/** Где запись: «в замысле „Мастерская“». */
export function inGoalLine(name: string): string {
  return `в замысле «${name}»`
}

// Полки «Заметок» (Р-144).
export const NEW_LABEL = 'Новый'
export const NO_GOALS = 'Замыслов пока нет'
export const NO_LISTS = 'Списков пока нет'
/** Группа найденного поиском, что в неразобранном уже не лежит. */
export const PLACED_TITLE = 'При замыслах и в списках'

/** Под названием замысла: дело «дальше». */
export function nextText(next: Note | null): string {
  return next === null ? 'Дел пока нет' : `Дальше: ${firstLine(next.text)}`
}

/** Сколько пунктов списка названо на полке; остальные — числом. */
export const LEFT_NAMES = 3

/** Под названием списка: «Осталось 5: лампочка, батарейки, краска и ещё 2». */
export function leftText(open: readonly Note[]): string {
  if (open.length === 0) return 'Пусто'
  const rest = open.length - LEFT_NAMES
  const names = open.slice(0, LEFT_NAMES).map((note) => firstLine(note.text)).join(', ')
  return `Осталось ${open.length}: ${names}${rest > 0 ? ` и ещё ${rest}` : ''}`
}

/** Число у заголовка: при поиске — «2 из 10»; пусто — без числа. */
export function shelfCount(shown: number, total: number, searching: boolean): string | number | undefined {
  if (searching) return `${shown} из ${total}`
  return total > 0 ? total : undefined
}

/** Отклик, когда дело ушло с экрана, сменив список в карточке (Р-143). Null — теперь без списка. */
export function relistedLine(name: string | null): string {
  return name === null ? 'Убрано из списка' : `Теперь ${listLine(name)}`
}

/** Под названием списка. Пустой и весь сделанный названы словами, а не нулём. */
export function listLeftText(open: number, done: number): string {
  if (open > 0) return `осталось ${open}`
  return done > 0 ? 'всё сделано' : 'пунктов пока нет'
}

// Действия над всем списком (Р-142).
export const CLEAR_DONE = 'Убрать сделанное'
export const PLAN_LIST = 'Весь список — в план'
/** Вместо кнопки, пока дело «весь список» стоит в сегодняшнем плане открытым. */
export const LIST_IN_PLAN = 'в плане на сегодня'
export const EDIT_LIST = 'Править'
export const DELETE_LIST = 'Удалить список'
/** Ответы на вопрос об открытых пунктах удаляемого списка. */
export const KEEP_ITEMS = 'Пункты — в неразобранное'
/** То же, когда часть пунктов останется у замысла в работе или в плане: в неразобранное лягут не все (Р-144, Р-148). */
export const KEEP_PLACED = 'Оставить пункты'
export const DROP_ITEMS = 'Удалить и пункты'
export const LIST_TAKEN = 'Такой список уже есть'

/** Отклик на «Убрать сделанное». */
export function clearedText(count: number): string {
  return `Убрано ${count}`
}

/** Вопрос перед удалением списка. Открытые пункты названы числом. */
export function listDeleteText(name: string, open: number): string {
  const question = `Удалить список «${shortText(name)}»?`
  return open > 0
    ? `${question} В нём ${counted(open, ['открытый пункт', 'открытых пункта', 'открытых пунктов'])}.`
    : question
}

/** Скольких пунктов «Удалить и пункты» не тронет: они нужны и вне списка. Пусто — тронет все. */
export function listKeptText(kept: number, open: number): string {
  if (kept === 0) return ''
  const them = plural(kept, ['его', 'их', 'их'])
  const who = kept < open ? `Из них ${kept}` : open === 1 ? 'Он' : 'Все они'
  return `${who} — в плане или у замысла: «${DROP_ITEMS}» ${them} не тронет.`
}

/** Где окажутся открытые пункты без списка: у замысла в работе, в плане, в неразобранном. */
export type ListStay = { goal: number; plan: number; unsorted: number }

/** Кто-то останется не в неразобранном: у замысла в работе или в плане. */
const staysPlaced = ({ goal, plan }: ListStay): boolean => goal + plan > 0

/** Сколько пунктов где; нулевые части не пишутся. */
const stayText = ({ goal, plan, unsorted }: ListStay, dropped = 0): string =>
  [
    ...(goal > 0 ? [`у замысла — ${goal}`] : []),
    ...(plan > 0 ? [`в плане — ${plan}`] : []),
    ...(unsorted > 0 ? [`в «Неразобранном» — ${unsorted}`] : []),
    ...(dropped > 0 ? [`удалено — ${dropped}`] : []),
  ].join(', ')

/** Куда денутся пункты по «Оставить пункты» — до нажатия. Пусто — все и правда лягут в неразобранное. */
export function listStayText(stay: ListStay): string {
  return staysPlaced(stay) ? `«${KEEP_PLACED}»: ${stayText(stay)}.` : ''
}

/** То же — итогом после удаления; `dropped` — сколько пунктов удалено со списком. */
export function listGoneText(stay: ListStay, dropped: number): string {
  return staysPlaced(stay) ? `Открытые пункты: ${stayText(stay, dropped)}.` : ''
}

/** Сколько пунктов названо в «Добавится»; остальные — числом. */
export const LIST_PREVIEW = 10

/** Что получится из набранного: «Добавится 3: лампочка · батарейки · краска». */
export function listPreviewText(texts: readonly string[], whole: boolean): string {
  if (whole) return 'Добавится одним пунктом'
  const rest = texts.length - LIST_PREVIEW
  const names = texts.slice(0, LIST_PREVIEW).map(shortText).join(' · ')
  return `Добавится ${texts.length}: ${names}${rest > 0 ? ` · и ещё ${rest}` : ''}`
}

/** Что не встанет: уже открыто в списке, набрано дважды. Пусто — всё встанет. */
export function listSkippedText({ present, twice }: { present: readonly string[]; twice: readonly string[] }): string {
  return skippedText(present.map(shortText), twice.map(shortText))
}

function skippedText(present: readonly string[], twice: readonly string[]): string {
  const named = (title: string, names: readonly string[]) => (names.length > 0 ? [`${title}: ${names.join(', ')}`] : [])
  return [...named('Уже есть', present), ...named('Набрано дважды', twice)].join('. ')
}

// ─── Повторы пачкой (Р-146) ────────────────────────────────────────────────

/** Не делить набранное; обратно — `SPLIT_LABEL`. */
export const WHOLE_REPEAT = 'Одним делом'

/** Строка набранного: дело и сколько раз в день. */
export type RepeatLine = { text: string; times: number }
/** Какие из повторов строки — номерами с единицы. */
export type RepeatPart = { line: RepeatLine; numbers: readonly number[] }
export type RepeatDraft = {
  /** Что встанет, в порядке набранного. */
  add: RepeatPart[]
  /** Такой повтор уже есть живой. */
  present: RepeatPart[]
  /** Набрано дважды: встанет один раз. */
  twice: RepeatPart[]
}

/** Текст повтора: «Покормить кошку · 1 из 3»; дело раз в день — как набрано. */
export function repeatPartText({ text, times }: RepeatLine, number: number): string {
  return times === 1 ? text : `${text} · ${number} из ${times}`
}

/** Строка целиком — «Покормить кошку — 3 раза в день», иначе — повторы по одному. */
function repeatPartName({ line, numbers }: RepeatPart): string {
  const short = { ...line, text: shortText(line.text) }
  if (numbers.length < line.times) return numbers.map((number) => repeatPartText(short, number)).join(', ')
  return line.times === 1 ? short.text : `${short.text} — ${timesText(line.times)}`
}

function timesText(times: number): string {
  return `${counted(times, ['раз', 'раза', 'раз'])} в день`
}

export function repeatCount({ add }: RepeatDraft): number {
  return add.reduce((sum, { numbers }) => sum + numbers.length, 0)
}

/** «Встанет повторов — 4: Покормить кошку — 3 раза в день · Убрать туалет». */
export function repeatPreviewText(draft: RepeatDraft, whole: boolean): string {
  if (whole) return 'Встанет одним повтором'
  return `Встанет повторов — ${repeatCount(draft)}: ${draft.add.map(repeatPartName).join(' · ')}`
}

/** Что не встанет. Пусто — всё встанет. */
export function repeatSkippedText({ present, twice }: RepeatDraft): string {
  return skippedText(present.map(repeatPartName), twice.map(repeatPartName))
}

export function repeatTooManyText(count: number, limit: number): string {
  return `За раз — не больше ${limit} повторов, а набрано ${count}: запишите частями`
}

/** Отклик на пачку; `goal` — замысел, к которому она легла. */
export function repeatedText(count: number, goal: Note | null): string {
  return `Поставлено повторов — ${count}${goal === null ? '' : ` ${goalLine(goal)}`}`
}

// ─── Планы от ИИ (Р-147) ───────────────────────────────────────────────────

/** Ссылка под формой записи на «Импорт записей». */
export const TELL_AI = 'Рассказать ИИ — встанет в план'

/** «02.01»; год и дальше — с годом: иначе ошибку ИИ в годе в сводке не увидеть. */
function importedShort(day: DateStr, today: DateStr): string {
  const full = formatDate(day)
  return Math.abs(daysBetween(today, day)) < AGE_YEARS_FROM ? full.slice(0, 5) : full
}

/** Когда встанет дело: «02.01», на период — «30.12–05.01». */
export function importedDayText(day: DateStr, to: DateStr | null, today: DateStr): string {
  return [day, ...(to === null || to === day ? [] : [to])].map((each) => importedShort(each, today)).join('–')
}

/** Правило в сводке: «каждый день, 30.12–05.01», без последнего дня — «каждый пн, с 30.12». */
export function importedRuleText(rule: NoteRepeat, today: DateStr): string {
  const span =
    rule.until === undefined ? `с ${importedShort(rule.from, today)}` : importedDayText(rule.from, rule.until, today)
  return `${everyText(rule)}, ${span}`
}

/** «„Покормить кошку“ 3 раза в день»; часть уже есть — «„Покормить кошку“ — 2, 3 из 3». */
export function importedRepeatName({ line, numbers }: RepeatPart): string {
  const name = `«${shortText(line.text)}»`
  if (line.times === 1) return name
  if (numbers.length < line.times) return `${name} — ${numbers.join(', ')} из ${line.times}`
  return `${name} ${timesText(line.times)}`
}

/** Названного замысла нет — или их несколько: дело встаёт без него. */
export function noGoalText(name: string, found: number): string {
  const reason = found === 0 ? `замысла «${shortText(name)}» в работе нет` : `замыслов «${shortText(name)}» в работе ${found}`
  return `${reason} — будет без замысла`
}

// ─── План дня (Р-33) ───────────────────────────────────────────────────────

/** Заголовки блоков плана на «Сегодня». */
export const MAIN_TITLE = 'Главное'
export const PLAN_TITLE = 'План'
export const OVERDUE_TITLE = 'С прошлых дней'
export const AHEAD_TITLE = 'Впереди'
export const DONE_OFF_PLAN_TITLE = 'Сделано вне плана'
/** Чипы под полем плана — откуда взять дело (Р-140): «Из замыслов · 4». */
export const FROM_GOALS_TITLE = 'Из замыслов'
export const FROM_LISTS_TITLE = 'Из списков'
export const FROM_UNSORTED_TITLE = 'Из неразобранного'
/** Блок под планом: по одному делу замысла (Р-140). */
export const GOAL_STEPS_TITLE = 'Дальше по замыслам'
/** Блок с полем внизу «Сегодня» (Р-140). */
export const QUICK_TITLE = 'Записать'
/** Кнопка возврата пункта из плана: дело замысла или списка возвращается к ним, а не в неразобранное (Р-143). */
export const UNPLAN = 'Убрать из плана'
/** Заголовок кнопок переноса в карточке пункта (Р-80). */
export const MOVE_TITLE = 'Перенести'

const MINUTES_PER_HOUR = 60

/**
 * Длительность: «45 мин», «2 ч», «1 ч 30 мин». Та же запись, что у учёта
 * времени, — своя копия: модули друг о друге не знают.
 */
export function durationText(total: number): string {
  const rounded = Math.max(0, Math.round(total))
  const hours = Math.floor(rounded / MINUTES_PER_HOUR)
  const minutes = rounded % MINUTES_PER_HOUR
  if (hours === 0) return `${minutes} мин`
  return minutes === 0 ? `${hours} ч` : `${hours} ч ${minutes} мин`
}

/** Где поставить оценку — строка реализма без оценок говорит это сама (Р-72). */
export const ESTIMATE_HINT = 'Оценка — тап по пункту'

/**
 * Влезает ли план в остаток дня (Р-35) — число с основанием: по скольким
 * пунктам из скольких посчитано. Без оценок — так и сказано, а не ноль.
 */
export function realismText(realism: Realism): string {
  // Дела на период в сумму не входят — сказано, сколько их (Р-101).
  const spans =
    realism.spans > 0 ? `, без ${realism.spans} ${plural(realism.spans, ['дела', 'дел', 'дел'])} на период` : ''
  if (realism.estimated === 0) {
    const none =
      realism.total === 1
        ? 'у пункта нет оценки'
        : `оценки нет ни у одного из ${realism.total} ${plural(realism.total, ['пункта', 'пунктов', 'пунктов'])}`
    return `Влезает ли в день — не посчитать: ${none}${spans}. ${ESTIMATE_HINT}`
  }
  const basis =
    `по ${realism.estimated} ${plural(realism.estimated, ['пункту', 'пунктам', 'пунктам'])}` +
    (realism.estimated < realism.total ? ` из ${realism.total}` : '') +
    spans
  const left = realism.left > 0 ? `до конца дня ${durationText(realism.left)}` : 'окно дня закончилось'
  const spare = realism.left - realism.minutes
  const verdict =
    realism.over > 0
      ? `не влезает на ${durationText(realism.over)}`
      : spare === 0
        ? 'влезает впритык'
        : `влезает, в запасе ${durationText(spare)}`
  return `Намечено ${durationText(realism.minutes)} ${basis} — ${left}: ${verdict}`
}

// ─── Час напоминания (Р-154) ───────────────────────────────────────────────

/** Поле в карточке пункта плана и повтора. */
export const REMIND_LABEL = 'Напомнить в'
export const NO_REMIND = 'Убрать час'

/** Час в строке дела: «напомнить в 15:00». */
export function remindText(time: string): string {
  return `напомнить в ${time}`
}

/**
 * Уведомление о деле: заголовок — первая строка, под ним — час. Дел несколько —
 * одно уведомление, в нём названы все; часы разные — у каждого свой.
 */
export function ringingText(calls: readonly RungCall[], today: DateStr): { title: string; body: string } {
  const when = ({ day, time }: RungCall) => (day === today ? time : `${formatDate(day).slice(0, 5)}, ${time}`)
  const all = calls.flatMap((call) => call.notes.map((note) => ({ name: firstLine(note.text), when: when(call) })))
  const [first] = all
  if (first && all.length === 1) return { title: first.name, body: `Напоминание на ${first.when}` }
  const same = calls.length === 1
  return {
    title: tasksText(all.length) + (same && first ? ` на ${first.when}` : ''),
    body: all.map(({ name, when: at }) => (same ? name : `${at} — ${name}`)).join('\n'),
  }
}

/** Часов на день больше, чем напоминаний: сказано, какой день, сколько придёт и почему. */
export function crowdedText({ day, hours }: { day: DateStr; hours: number }, today: DateStr): string {
  return (
    `На ${dayText(day, today)} — ${counted(hours, ['разный час', 'разных часа', 'разных часов'])}, а напомнит только ` +
    `о ${REMIND_HOURS}: в сутки приходит не больше ${FAMILY_PER_DAY} уведомлений на все приложения семьи.`
  )
}

/** День плана словами: «вчера», «завтра», «20 сентября 2026». Кривой — как лежит. */
export function dayText(day: string, today: DateStr): string {
  if (!isDateStr(day)) return day
  const diff = daysBetween(today, day)
  if (diff === 0) return 'сегодня'
  if (diff === -1) return 'вчера'
  if (diff === 1) return 'завтра'
  return formatDateLong(day)
}

/** День недели «Впереди» — с названием: «завтра, чт», «25 декабря 2026, пт» (Р-121). */
export function aheadDayText(day: DateStr, today: DateStr): string {
  return `${dayText(day, today)}, ${WEEKDAY_NAMES[weekdayOf(day) - 1] ?? ''}`
}

/** День или неделя, где ничего не намечено — сверх ежедневных повторов (Р-130). */
export const FREE = 'свободно'

/** Сумма оценок с основанием: «45 мин, без оценки — 1». Null — оценки нет ни у одного. */
function estimatesText(load: PlanLoad): string | null {
  if (load.estimated === 0) return null
  const bare = load.total - load.estimated
  return durationText(load.minutes) + (bare > 0 ? `, без оценки — ${bare}` : '')
}

/** Сколько занимают ежедневные — в строке «Каждый день» (Р-130). Null — сказать нечего. */
export function aheadDailyText(ahead: WeekAhead): string | null {
  return estimatesText(ahead.dailyLoad)
}

/**
 * Сколько намечено на день впереди (Р-121): «3 дела · 2 ч 15 мин, без оценки — 1».
 * Дела на период в сумму не входят, как в реализме, — названы отдельно.
 */
export function aheadLoadText(load: PlanLoad): string {
  const parts: string[] = []
  if (load.total > 0) parts.push(tasksText(load.total), estimatesText(load) ?? 'без оценки')
  if (load.spans > 0) parts.push(`${tasksText(load.spans)} на период`)
  return parts.length > 0 ? parts.join(' · ') : FREE
}

/** Под датой будущего дня (Р-155): «7 января 2027, чт · через 7 дней»; завтрашний — «· завтра». */
export function futureDayText(day: DateStr, today: DateStr): string {
  const away = daysBetween(today, day)
  const when = away > 1 ? `через ${days(away)}` : dayText(day, today)
  return `${formatDateLong(day)}, ${WEEKDAY_NAMES[weekdayOf(day) - 1] ?? ''} · ${when}`
}

/** Над пунктами будущего дня: как у дня «Впереди», но с начала строки. */
export function futureLoadText(load: PlanLoad): string {
  const text = aheadLoadText(load)
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** С будущего дня — обратно. */
export const TO_TODAY = 'К сегодня'

/**
 * Итог блока «Впереди» — виден и у свёрнутого: «завтра 3 · за неделю 9».
 * Неделя пуста, а дальше дела есть — сказано и то и другое. Ежедневные
 * в счёт не идут; впереди только они — так и сказано (Р-130).
 */
export function aheadSummary(ahead: WeekAhead): string {
  const counts = ahead.days.map(({ load }) => load.total + load.spans)
  const week = counts.reduce((sum, count) => sum + count, 0)
  if (week > 0) return `завтра ${counts[0] || FREE} · за неделю ${week}`
  const later = ahead.later.reduce((sum, group) => sum + group.notes.length, 0)
  if (later > 0) return `неделя свободна · дальше ${later}`
  return ahead.daily.length > 0 ? `${FREE}, кроме ежедневных` : FREE
}

/** Над хвостом прошлых дней: сколько ждут решения (Р-34). */
export function overdueLead(count: number): string {
  return `${count} ${plural(count, ['пункт ждёт', 'пункта ждут', 'пунктов ждут'])} решения`
}

/** Подпись дела на период: «12.10–15.10». Null — дело на один день (Р-101). */
export function spanText(note: Note): string | null {
  const to = spanEnd(note)
  if (to === null || note.plannedFor === null) return null
  const short = (day: string) => formatDate(day).slice(0, 5)
  return `${short(note.plannedFor)}–${short(to)}`
}

/** День пункта в хвосте: «вчера», «12 октября 2026»; у дела на период — период. */
export function planDayText(note: Note, today: DateStr): string {
  return spanText(note) ?? dayText(note.plannedFor ?? '', today)
}

/** Откуда сделанное вне плана: не стояло в плане — или стояло на другой день. */
export function offPlanMeta(note: Note, today: DateStr): string {
  return note.plannedFor === null ? 'не было в плане' : `из плана на ${planDayText(note, today)}`
}

/** Отклик после «В план»: куда поставлено. */
export function plannedLine(day: DateStr, today: DateStr): string {
  return `Поставлено на ${dayText(day, today)}`
}

/** Последний день периода не позже первого — дело в план не уходит (Р-101). */
export const SPAN_ERROR = '«По какой день» — позже дня начала'

// ─── Шаблоны дня (Р-39) ────────────────────────────────────────────────────

export const TEMPLATES_TITLE = 'Шаблоны'

/** «3 пункта». */
export function itemsText(count: number): string {
  return counted(count, ['пункт', 'пункта', 'пунктов'])
}

/** Отклик после применения шаблона — число с основанием: сколько встало и сколько уже было. */
export function appliedText(name: string, added: number, present: number): string {
  return `«${name}»: добавлено ${added} из ${added + present}` + (present > 0 ? `, уже было ${present}` : '')
}

export function templateSavedLine(name: string, count: number): string {
  return `Шаблон «${name}» сохранён — ${itemsText(count)}`
}

/**
 * Под неразобранным: поставленное в план отсюда ушло — сказано числом
 * и где искать. `screen` — название главного экрана на этом устройстве (Р-26).
 */
export function plannedCountText(count: number, screen: string): string {
  return `Ещё ${recordsText(count)} в плане — экран ${quoted(screen)}`
}

// ─── Обзор недели (Р-44, Р-46, Р-47, Р-49) ─────────────────────────────────

/** Отложенное из разбора висяков — свой блок на экране заметок (Р-46). */
export const SOMEDAY_TITLE = 'Когда-нибудь'

function tasksText(count: number): string {
  return counted(count, ['дело', 'дела', 'дел'])
}

/** План против факта главной строкой — с основанием и тем, что ждёт в хвосте. */
export function planFactText(fact: PlanFact): string {
  if (fact.planned === 0) return 'В плане не было ни одного пункта'
  const parts = [`Сделано ${fact.done} из ${fact.planned}` + (fact.late > 0 ? `, из них ${fact.late} позже своего дня` : '')]
  if (fact.waiting > 0) {
    parts.push(`${fact.waiting} ${plural(fact.waiting, ['ждёт', 'ждут', 'ждут'])} решения в «${OVERDUE_TITLE}»`)
  }
  // Сегодняшний день не кончился: его открытые — «на сегодня», а не «впереди» (Р-76).
  if (fact.today > 0) parts.push(`${fact.today} на сегодня`)
  if (fact.ahead > 0) parts.push(`${fact.ahead} впереди`)
  return parts.join('; ')
}

export { PLAN_FACT_BASIS, REPEATS_BASIS } from './period.ts'

/** Главное дело по дням (Р-40). */
export function mainFactText(fact: PlanFact): string {
  if (fact.mainDays === 0) return 'Главное дело не выбиралось'
  return `Главное сделано в ${fact.mainDone} из ${fact.mainDays} ${plural(fact.mainDays, ['дня', 'дней', 'дней'])}, где было выбрано`
}

/** Оценки против сделанного — по скольким пунктам. Null — оценок не было. */
export function estimateFactText(fact: PlanFact): string | null {
  if (fact.estimated === 0) return null
  const basis =
    `по ${fact.estimated} ${plural(fact.estimated, ['пункту', 'пунктам', 'пунктам'])}` +
    (fact.estimated < fact.planned ? ` из ${fact.planned}` : '')
  return `По оценкам намечено ${durationText(fact.estPlanned)} ${basis}, сделано пунктов на ${durationText(fact.estDone)}`
}

/** Повтор пункта — привычка: «Зарядка — 4 из 6 дней». Как считаются дни — `REPEATS_BASIS`. */
export function repeatText(repeat: Repeat): string {
  return `${firstLine(repeat.text)} — ${repeat.done} из ${repeat.days} ${plural(repeat.days, ['дня', 'дней', 'дней'])}`
}

/** Над висяками: от какого порога и сколько всего (Р-46, Р-48). */
export function staleLead(count: number, threshold: number): string {
  return `Висят ${days(threshold)} и дольше: ${tasksText(count)}`
}

/** Висяков нет — сказано, от какого порога. Дела замыслов в счёте тоже, потому не «в неразобранном» (Р-144). */
export function staleNone(threshold: number): string {
  return `Висяков нет: ни одно дело не лежит без дня ${days(threshold)} и дольше`
}

/** Остальные висяки — числом, а не молча (Р-46). */
export function staleRest(count: number): string {
  return `Ещё ${tasksText(count)} — в следующий раз`
}

/** Над замыслами без движения (Р-47, Р-48). */
export function stuckLead(threshold: number): string {
  return `Замыслы без движения ${days(threshold)} и дольше`
}

/** Когда замысел двигался последний раз. */
export function stuckMeta(since: DateStr | null): string {
  return since === null ? 'дат нет' : `последнее движение — ${formatDateLong(since)}`
}

/** Возврат мыслей (Р-49): «4 недели назад · 10–16 августа 2026». */
export function recallTitle(weeksAgo: number, period: Period): string {
  return `${counted(weeksAgo, ['неделю', 'недели', 'недель'])} назад · ${formatPeriod(period)}`
}

export const RECALL_EMPTY = 'Мыслей в ту неделю не записано'

/** Блок на «Сегодня» (Р-126). */
export const PAST_TITLE = 'Мысль из прошлого'

const MONTHS_PER_YEAR = 12

/** Срок мысли из прошлого словами: «месяц назад», «3 месяца назад», «год назад». */
export function pastAgo(weeksAgo: number): string {
  const months = Math.round((weeksAgo * DAYS_PER_WEEK) / DAYS_PER_MONTH)
  if (months === 1) return 'месяц назад'
  if (months === MONTHS_PER_YEAR) return 'год назад'
  return `${counted(months, ['месяц', 'месяца', 'месяцев'])} назад`
}

/** Все сроки для справки: «4, 13 или 52 недели». */
export function pastWeeksText(): string {
  const last = PAST_WEEKS.at(-1) ?? 0
  return `${PAST_WEEKS.slice(0, -1).join(', ')} или ${counted(last, ['неделю', 'недели', 'недель'])}`
}

/** Под мыслью: «Месяц назад · 26 ноября 2026». */
export function pastMeta(weeksAgo: number, day: DateStr): string {
  const ago = pastAgo(weeksAgo)
  return `${ago.charAt(0).toUpperCase()}${ago.slice(1)} · ${formatDateLong(day)}`
}

/** Кнопка следующей мысли: «Ещё · 1 из 3». */
export function pastMore(index: number, total: number): string {
  return `Ещё · ${index + 1} из ${total}`
}

// ─── Вопрос недели (Р-128) ─────────────────────────────────────────────────

/** Карточка на «Сегодня»: одно застрявшее дело или замысел. */
export const STUCK_TITLE = 'Вопрос недели'
/** Ответ, который ничего не меняет. */
export const LEAVE_LABEL = 'Пусть лежит'

/** Над делом: «Лежит 2 месяца». Без оценки — как возраст в `ageText`. */
export function lyingText(note: Note, today: DateStr): string {
  return `Лежит ${ageSpan(ageDays(note, today) ?? 0)}`
}

/** Над замыслом: «Замысел · последнее движение — 1 июля 2026». */
export function stillText(since: DateStr | null): string {
  return `${KIND_NAMES.goal} · ${stuckMeta(since)}`
}

/** Через сколько спросит о том же: «8 недель». */
export function askAgainText(): string {
  return counted(ASK_AGAIN_WEEKS, ['неделю', 'недели', 'недель'])
}

/** Отклик на «Когда-нибудь». */
export function somedayLine(): string {
  return `Отложено в «${SOMEDAY_TITLE}»`
}

/** Отклик на «Пусть лежит»: когда вопрос вернётся. */
export function leftLine(): string {
  return `Оставлено как есть. Снова спросит не раньше чем через ${askAgainText()}`
}

// ─── Замыслы за промежуток (Р-104) ─────────────────────────────────────────

/** Заголовок блока в обзоре недели и итогах месяца. */
export const GOALS_PERIOD_TITLE = 'Замыслы'

/** Как считается движение замыслов: число не врёт молча. */
export const GOALS_PERIOD_BASIS =
  'Сделано — по дню выполнения дела, записано — по дню записи; без даты, удалённые и отброшенные не считаются. Время — только записанное из самих дел: после галочки или таймером у дела. Кнопки категорий, «задним числом» и черновик дня сюда не входят, даже если категория та же.'

/** Сколько сделанных дел названо в строке замысла; остальные — числом. */
export const DONE_NAMES = 5
/** Сколько замыслов без движения видно сразу; остальные — «Ещё N без движения». */
export const STILL_SHOWN = 3

/** Название сделанного; пункты одного повтора — «Полить цветы ×7». */
export function doneName({ text, times }: DoneLine): string {
  return firstLine(text) + (times > 1 ? ` ×${times}` : '')
}

/** «Сделано 2: вынести старый шкаф; посмотреть, где розетка». Больше пяти — «… и ещё 3». */
export function doneNamesText({ count, lines }: Done): string {
  const shown = lines.slice(0, DONE_NAMES)
  // Дел, а не строк: иначе с повтором число в начале не сошлось бы.
  const rest = count - shown.reduce((sum, line) => sum + line.times, 0)
  return `Сделано ${count}: ${shown.map(doneName).join('; ')}${rest > 0 ? ` и ещё ${rest}` : ''}`
}

/** Под сделанным, серым: «время 2 ч по 1 делу · записано дел 1 · мыслей 3 · достигнут». Нулевые части не пишутся; дел не записано — «записано мыслей 3». */
export function goalMoveText(move: GoalMove): string {
  const parts = move.time ? [goalTimeText(move.time)] : []
  if (move.tasks > 0) parts.push(`записано дел ${move.tasks}`)
  if (move.thoughts > 0) parts.push(move.tasks > 0 ? `мыслей ${move.thoughts}` : `записано мыслей ${move.thoughts}`)
  if (move.reached) parts.push('достигнут')
  return parts.join(' · ')
}

/** Ни у одного замысла движения не было. `span` — «неделю», «месяц». */
export function goalsStillText(span: string): string {
  return `За ${span} по замыслам движения нет`
}

/** Записи замыслов без даты — числом, а не молча. */
export function goalsUndatedText(count: number): string {
  return `Без даты — ${recordsText(count)} замыслов: в счёт не идут`
}

/** Замысел без движения: «За неделю ничего не сделано · последнее движение — 7 декабря 2026». */
export function goalStillText(since: DateStr | null, span: string): string {
  return `За ${span} ничего не сделано · ${stuckMeta(since)}`
}

export function moreStillText(count: number): string {
  return `Ещё ${count} без движения`
}

/** Кнопка у «Дальше» в обзоре недели (Р-145). */
export const PLAN_WEEK = 'На неделю'

/** Отклик на неё: «В плане 28.12–03.01». */
export function inWeekText(note: Note): string {
  return `В плане ${spanText(note) ?? ''}`
}

/** Под названием списка: «сделано 2, осталось 3». `left` — `null`: о прошлом осталось неизвестно. */
export function listDoneText(done: number, left: number | null): string {
  return `сделано ${done}${left === null ? '' : `, осталось ${left}`}`
}

/** `left` — сказано ли, сколько осталось. */
export function listsPeriodBasis(left: boolean): string {
  return `Сделано — по дню выполнения, и убранное из списка тоже${left ? '; осталось — на сегодня' : ''}. Дело с замыслом названо и у замысла.`
}

export const LOOSE_TITLE = 'Без замысла'

export function looseText(count: number): string {
  return `Сделано дел: ${count}`
}

/** День сделанного: «27.12, вс»; у повтора — «последний раз 27.12, вс». */
export function doneDayText({ day, times }: DoneLine): string {
  const text = `${formatDate(day).slice(0, 5)}, ${WEEKDAY_NAMES[weekdayOf(day) - 1] ?? ''}`
  return times > 1 ? `последний раз ${text}` : text
}

/** Сделанные без дня выполнения — в «Списках» и «Без замысла». */
export function undatedDoneText(count: number): string {
  return `Без дня выполнения — ${tasksText(count)}: в счёт не идут`
}
