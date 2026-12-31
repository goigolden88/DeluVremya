/**
 * Тексты учёта времени. Числа в них — из констант кода, а не цифрами
 * (правило в CLAUDE.md).
 */

import {
  formatDateLong,
  formatDateLoose,
  formatPeriod,
  monthName,
  plural,
  yearOf,
  type DateStr,
  type MonthStr,
  type Period,
} from '../../shared/core/dates.ts'
import { MINUTES_PER_DAY, type CategoryKind, type NameProblem, type PresetProblem } from './categories.ts'
import { DAY_WINDOW, type DayWindow } from './day.ts'
import {
  clockMinutes,
  type DaySleep,
  type MarkProblem,
  type RoutineProblem,
  type SleepProblem,
  type SleepSource,
} from './sleep.ts'
import {
  MAX_NORM_DAYS,
  MAX_NORM_MINUTES,
  NORM_MIN_WEEKS,
  NORM_RULES,
  type KindTotal,
  type MonthDay,
  type Norm,
  type NormCheck,
  type NormHistory,
  type NormProblem,
  type NormRule,
  type PeriodSummary,
  type WeekMark,
} from './period.ts'
import type { BlockProblem } from './retro.ts'
import type { WholeBasis } from './shares.ts'
import {
  WEEKDAY_MIN_DAYS,
  WEEKDAY_RATIO,
  WEEKDAY_SHARE,
  WEEKDAY_TOP,
  WEEKDAY_WEEKS,
  type WeekdayPattern,
  type WeekdayRow,
} from './weekdays.ts'
import { datesText, specialTitle } from './specials.ts'
import type { Sleep, SpecialDays } from '../../app/model.ts'

/**
 * Признак категории. Нужен только обзору недели (Р-05): на экране дня
 * он не красит ничего, и слова «вредное» нет нигде.
 */
export const KIND_LABELS: Record<CategoryKind, string> = {
  useful: 'полезное',
  neutral: 'нейтральное',
  idle: 'праздное',
}

export const NAME_PROBLEMS: Record<NameProblem, string> = {
  empty: 'Название пустое',
  duplicate: 'Такая категория уже есть',
  archived: 'Такая категория лежит в архиве — верните её оттуда',
}

export const PRESET_PROBLEMS: Record<PresetProblem, string> = {
  range: `Минуты — целым числом, от одной до ${MINUTES_PER_DAY}`,
  duplicate: 'Такая кнопка у категории уже есть',
}

/** Удаление пустой категории — после подтверждения (Р-22). */
export function deleteConfirm(name: string): string {
  return `Удалить категорию «${name}»? Её кнопки уйдут вместе с ней.`
}

/** Удаление категории с блоками — только переносом (Р-22). Число — с основанием. */
export function moveLine(name: string, count: number): string {
  return `На «${name}» записано ${count} ${blocksWord(count)}. Удалить можно, только перенеся их в другую категорию:`
}

/** Подпись кнопки: «+30». Категория стоит рядом. */
export function presetLabel(minutes: number): string {
  return `+${minutes}`
}

/** Кнопка целиком, для чтения с экрана: «Чтение +30» — на ней самой только минуты. */
export function presetFullLabel(name: string, minutes: number): string {
  return `${name} ${presetLabel(minutes)}`
}

/** Раскрыть спрятанные кнопки строки: «ещё 2». */
export function morePresetsLabel(count: number): string {
  return `ещё ${count}`
}

/** Свернуть раскрытую строку кнопок. */
export const FEWER_PRESETS = 'свернуть'

const MINUTES_PER_HOUR = 60

/** `45` → `45 мин`, `60` → `1 ч`, `90` → `1 ч 30 мин`. */
export function formatMinutes(total: number): string {
  const rounded = Math.max(0, Math.round(total))
  const hours = Math.floor(rounded / MINUTES_PER_HOUR)
  const minutes = rounded % MINUTES_PER_HOUR
  if (hours === 0) return `${minutes} мин`
  return minutes === 0 ? `${hours} ч` : `${hours} ч ${minutes} мин`
}

/**
 * Строка по кускам, внутри которых не переносят: число со своим словом —
 * «1 ч», «30 мин», «4 дней ·», — остальное по слову. Длинное слово после
 * числа куском не становится: ему переноситься можно.
 */
export function amountParts(text: string): string[] {
  return text.match(/\d+ \S{1,6}(?: [·✓])?(?=\s|$)|\S+/g) ?? []
}

/** Слово от стольких букв рядом с двумя столбцами времени на узком телефоне может не влезть. */
const LONG_WORD = 13

/** Класс ячейки названия: `stats__sub` — под группой, `stats__long` — с очень длинным словом. */
export function nameCellClass(name: string, sub = false): string | undefined {
  const long = name.split(/\s+/).some((word) => word.length >= LONG_WORD)
  return [sub ? 'stats__sub' : '', long ? 'stats__long' : ''].filter(Boolean).join(' ') || undefined
}

/** Категория блока, которой нет ни живой, ни в надгробиях. */
export const UNKNOWN_CATEGORY = 'без категории'

/** Категории без группы — последней группой (Р-81). */
export const NO_GROUP = 'Без группы'
export const GROUP_EMPTY = 'Название группы — хотя бы одно слово'

export function blocksWord(count: number): string {
  return plural(count, ['блок', 'блока', 'блоков'])
}

/** Главная строка итога: сумма с основанием — по скольким блокам. */
export function summaryLine(total: number, count: number): string {
  return count === 0 ? 'За день ничего не учтено' : `Учтено ${formatMinutes(total)} · ${count} ${blocksWord(count)}`
}

/** Неучтённое — с основанием: от чего оно считается (Р-21). */
export function unaccountedLine(unaccounted: number, elapsed: number): string {
  return `Неучтено ${formatMinutes(unaccounted)} из прошедших ${formatMinutes(elapsed)} окна дня`
}

/** Отклик на тап: что записано и сколько теперь по этой категории за день. */
export function addedLine(name: string, minutes: number, categoryTotal: number): string {
  return `Записано: ${name}, ${formatMinutes(minutes)}. По категории за день — ${formatMinutes(categoryTotal)}`
}

/** Отклик на «Убрать» блок: что снято — рядом с ним «Отменить» (Р-109). */
export function removedLine(name: string, minutes: number): string {
  return `Убрано: ${name} · ${formatMinutes(minutes)}`
}

// ─── Сделанное — в учёт (Р-119) ────────────────────────────────────────────

/** Кнопка под сделанным называет всё: «Записать 30 мин в «Спорт»». */
export function recordLabel(name: string, minutes: number): string {
  return `Записать ${formatMinutes(minutes)} в «${name}»`
}

/** Вторая кнопка — прошлый раз, когда он не равен оценке. */
export function previousLabel(minutes: number): string {
  return `в прошлый раз ${formatMinutes(minutes)}`
}

/** Подсказка у оценки (Р-151): «в прошлый раз — 55 мин, 27.12». Не в этом году — день с годом. */
export function pastTimeLine(minutes: number, date: DateStr, today: DateStr): string {
  const full = formatDateLoose(date)
  const day = yearOf(date) === yearOf(today) ? full.slice(0, 5) : full
  return `в прошлый раз — ${formatMinutes(minutes)}, ${day}`
}

/**
 * Над кнопками после галочки, когда прошлый раз больше суток (Р-153): целиком его
 * одной записью не внести. `piece` — и на кнопке не он, а один его блок.
 */
export function pastTooLongLine(minutes: number, date: DateStr, today: DateStr, piece: boolean): string {
  const line = `${pastTimeLine(minutes, date, today)}: больше суток одной записью не внести`
  return piece ? `${line}, на кнопке — один кусок того раза` : line
}

/** По этой категории за день записи время уже есть — вдруг записано таймером. */
export function alreadyLine(minutes: number, day: DateStr, today: DateStr): string {
  return `${day === today ? 'За сегодня' : 'За этот день'} уже ${formatMinutes(minutes)}`
}

/** Галочку сняли, а блок остался. */
export function keptLine(minutes: number): string {
  return `В учёте осталось ${formatMinutes(minutes)}`
}

/**
 * То же, когда блоков несколько: сколько всего и что «Убрать» снимет один последний.
 * `shared` — он общий с записью о работе, и снимется только связь с делом.
 */
export function keptManyLine(minutes: number, count: number, last: number, shared: boolean): string {
  const line = `${keptLine(minutes)}, ${count} ${blocksWord(count)}`
  return shared
    ? `${line}. «Убрать» отвяжет только последний, ${formatMinutes(last)}: это время и записи о работе`
    : `${line}. «Убрать» снимет только последний, ${formatMinutes(last)}`
}

/** Рядом с «Записано», когда блоков у дела несколько: «Отменить» — про один. */
export function lastOnlyNote(count: number): string {
  return `всего ${count} ${blocksWord(count)}, «Отменить» снимет только последний`
}

// ─── Одна работа — один блок (Р-129) ───────────────────────────────────────

/**
 * Вопрос вместо обычного предложения: «Из плана уже записано: Статья,
 * 3 000 знаков — 1 ч 40 мин. Та же работа?» Под делом — то же про запись
 * из «Продуктивности». `exact` — спрашивает запись о работе.
 */
export function sameLine(exact: boolean, name: string, minutes: number): string {
  return `${exact ? 'Из плана' : 'Из «Продуктивности»'} уже записано: ${name} — ${formatMinutes(minutes)}. Та же работа?`
}

/** «Та же»; минуты у блока другие — сразу видно, какими станут. */
export function sameButton(minutes: number, recorded: number): string {
  return minutes === recorded ? 'Та же' : `Та же — исправить на ${formatMinutes(minutes)}`
}

/** «Другая»: второй блок. Категория или минуты ещё не известны — на кнопке их нет, сначала выбор. */
export function otherButton(minutes: number | null): string {
  return minutes === null ? 'Другая' : `Другая — записать ${formatMinutes(minutes)}`
}

/** Блок общий с другой записью: «Отменить» рядом его не уберёт, а только отвяжет. */
export function sharedNote(exact: boolean): string {
  return exact ? 'вместе с делом из плана' : 'вместе с записью о работе'
}

/** Галочку сняли, а блок общий с записью о работе. */
export function keptSharedLine(minutes: number): string {
  return `${keptLine(minutes)} — это время и записи о работе`
}

/** «Убрать» у общего блока: снята только связь с делом. */
export function unlinkedLine(name: string, minutes: number): string {
  return `От дела отвязано: ${name} · ${formatMinutes(minutes)} — время осталось у записи о работе`
}

/** Пока экран показывал вопрос, блок убрали или уже связали. */
export const SAME_GONE = 'этот блок уже изменился — посмотрите на предложение ещё раз'

export const BLOCK_PROBLEMS:Record<BlockProblem, string> = {
  category: 'Не выбрана категория',
  minutes: PRESET_PROBLEMS.range,
  date: 'День не разобрался',
  future: 'Учёт — про то, что было: день в будущем не записывается',
  'same-bg': 'Фоном — другая категория: та же самая была бы тем же часом, записанным дважды',
}

/** Идущий таймер: что, сколько и что фоном. */
export function runningLine(name: string, minutes: number, background?: string | null): string {
  const line = `Идёт: ${name} · ${formatMinutes(minutes)}`
  return background ? `${line}, фоном ${background}` : line
}

function clock(moment: Date): string {
  return `${String(moment.getHours()).padStart(2, '0')}:${String(moment.getMinutes()).padStart(2, '0')}`
}

/**
 * С какого времени идёт. Запущен вчера — сказано, что блок ляжет на тот
 * день (Р-19): иначе запись после полуночи пропала бы из сегодняшнего
 * итога молча.
 */
export function startedLine(start: Date, date: DateStr, today: DateStr): string {
  return date === today
    ? `С ${clock(start)}`
    : `С ${clock(start)}, ${formatDateLong(date)} — блок ляжет на тот день`
}

/** Что записано. Не сегодня — с датой: блок не виден в итоге дня, и это сказано. */
export function savedLine(name: string, minutes: number, date: DateStr, today: DateStr): string {
  return date === today
    ? `Записано: ${name}, ${formatMinutes(minutes)}`
    : `Записано на ${formatDateLong(date)}: ${name}, ${formatMinutes(minutes)}`
}

// ─── Таймер у дела (Р-149) ─────────────────────────────────────────────────

export const START = 'Начать'
export const FINISH = 'Готово'
export const PAUSE = 'Пауза'

/** Начать, когда таймер уже идёт: прежнее время записывается. */
export const RECORD_AND_START = 'Записать и начать это'

/** Название дела в строке таймера — первая строка текста, целиком: длинное переносится. */
export function thingName(text: string): string {
  return text.trim().split('\n')[0] ?? ''
}

/** На «Учёте» таймер назван делом и категорией. */
export function thingInCategory(text: string, category: string): string {
  return `${thingName(text)} — ${category}`
}

/** Вопрос на месте «Начать»: что уже идёт. */
export function runningQuestion(name: string, minutes: number): string {
  return `Идёт «${name}» · ${formatMinutes(minutes)}`
}

/** Поле минут перед записью: чьё время и на какой день ляжет. */
export function minutesFieldLabel(name: string, date: DateStr): string {
  return `${name} — минут, ляжет на ${formatDateLong(date)}`
}

/** Меньше минуты: блока нет, и это сказано. */
const NO_BLOCK = 'Меньше минуты — в учёт не записано'

/**
 * Отклик «Готово» и «Паузы». `saved` — что записано, null — меньше минуты;
 * `mark` — что стало с делом: отмечено сейчас, сделано ещё раньше, отмечать
 * нечего; null — его и не отмечали.
 */
export function stoppedLine(saved: string | null, mark: 'marked' | 'already' | 'gone' | null): string {
  const line = saved ?? (mark === 'marked' ? `Сделано. ${NO_BLOCK}` : NO_BLOCK)
  return mark === 'gone' ? `${line}. Дело не отмечено: его удалили или переделали` : line
}

/** Рядом со «Стоп» на «Учёте», когда таймер — у дела. `today` — имя экрана в кавычках. */
export function stopKeepsThing(today: string): string {
  return `«Стоп» — та же «${PAUSE}»: время запишется, а дело останется. Отметить его — «${FINISH}» на экране ${today}.`
}

/** Пока экран показывал таймер, его остановили или запустили другой. */
export const TIMER_CHANGED = 'Таймер уже остановлен или идёт другой — на экране то, что есть сейчас'

/** «Отменить» опоздала. */
export const STOP_UNDO_GONE = 'Отменить уже нельзя — таймер, блок или дело с тех пор изменились'

/** Прежнее записано, а начинать уже нечего. */
export const START_GONE = 'Новый таймер не запущен: дело уже сделано или удалено'

/** Под шапкой «Учёта» и в блоке учёта на «Сегодня»: полночь прошла, а набранное ждёт (Р-133, Р-136). */
export const DAY_HELD = 'Наступил новый день — экран перейдёт на него после записи.'

/**
 * Подпись над кнопками прошлого дня (Р-25): тап пишет в показанный день,
 * и без подписи запись во вчера была бы незаметна.
 */
export function writingFor(day: DateStr): string {
  return `Кнопки записывают на ${formatDateLong(day)}`
}

/** Кнопка под «Блоками дня»: снять все блоки показанного дня. */
export const CLEAR_DAY = 'Очистить день'

/** Подтверждение «Очистить день»: сколько блоков и за какой день — с основанием. */
export function clearDayConfirm(count: number, day: DateStr): string {
  return `Убрать ${count} ${blocksWord(count)} за ${formatDateLong(day)}? Блоки других дней, таймер и особые дни не тронутся.`
}

/**
 * Час окна словами: 8 → «8», 7.5 → «7:30». За полночью — по часам
 * следующих суток: 24.5 → «0:30». Ровно 24 — «24», как в окне по умолчанию.
 */
function windowHour(hours: number): string {
  const total = Math.round(hours * MINUTES_PER_HOUR)
  const after = total > MINUTES_PER_DAY ? total - MINUTES_PER_DAY : total
  const hour = Math.floor(after / MINUTES_PER_HOUR)
  const minutes = after % MINUTES_PER_HOUR
  return minutes === 0 ? String(hour) : `${hour}:${String(minutes).padStart(2, '0')}`
}

/** Окно дня словами (Р-94): «с 8 до 24», «с 7:30 до 0:30 следующих суток». */
export function windowText(window: DayWindow): string {
  const next = Math.round(window.to * MINUTES_PER_HOUR) > MINUTES_PER_DAY ? ' следующих суток' : ''
  return `с ${windowHour(window.from)} до ${windowHour(window.to)}${next}`
}

/** Пояснение к «неучтено» под итогом дня: окно показанного дня (Р-94). */
export function windowNote(window: DayWindow = DAY_WINDOW): string {
  return `Окно дня — ${windowText(window)}: неучтённое считается от прошедшей его части, а не от суток.`
}

// ─── Распорядок (Р-94) ─────────────────────────────────────────────────────

export const SLEEP_PROBLEMS: Record<SleepProblem, string> = {
  clock: 'Нужны оба времени: подъём и отбой',
  same: 'Подъём и отбой совпадают — окна дня не выйдет',
}

/** Время записи для глаз: `"07:30"` → «7:30», `"00:30"` → «0:30»; кривое — как лежит. */
export function clockText(value: string): string {
  const minutes = clockMinutes(value)
  if (minutes === null) return value
  return `${Math.floor(minutes / MINUTES_PER_HOUR)}:${String(minutes % MINUTES_PER_HOUR).padStart(2, '0')}`
}

/** Итог у свёрнутого «Распорядка»: «подъём 7:30, отбой 0:30». */
export function routineLine(entry: Pick<Sleep, 'wake' | 'bed'>): string {
  return `подъём ${clockText(entry.wake)}, отбой ${clockText(entry.bed)}`
}

export const ROUTINE_PROBLEMS: Record<RoutineProblem, string> = {
  ...SLEEP_PROBLEMS,
  date: 'Не выбран день, с которого действует распорядок',
  future: 'День ещё не наступил — распорядок задаётся с сегодня или с прошлого дня',
}

/**
 * Что записано (Р-99): с какого дня и какое окно. Есть распорядок позже —
 * сказано, что новый действует до него: «с 1 сентября до 7 октября;
 * дальше — распорядок с 7 октября».
 */
export function routineSavedLine(since: DateStr, window: DayWindow, next: DateStr | null = null): string {
  const line = `Сохранено: с ${formatDateLong(since)} окно дня — ${windowText(window)}.`
  if (next === null) return `${line} Дни раньше остаются со своим.`
  return `${line} Действует с ${formatDateLong(since)} до ${formatDateLong(next)}; дальше — распорядок с ${formatDateLong(next)}.`
}

/** Распорядка нет — так и сказано: у свёрнутого «Распорядка» и в строке дня. */
export const DEFAULT_WINDOW_NOTE = 'окно по умолчанию'

/** Итог свёрнутого «Распорядка», когда его нет. */
export const NO_ROUTINE = `не задан — ${DEFAULT_WINDOW_NOTE}`

// ─── Отметка дня (Р-96) ────────────────────────────────────────────────────

const SLEEP_SOURCE_NOTES: Record<SleepSource, string | null> = {
  mark: null,
  routine: 'по распорядку',
  default: DEFAULT_WINDOW_NOTE,
}

/**
 * Строка дня над итогом: «Подъём 7:40 · отбой 0:30»; без отметки — с
 * припиской, откуда время: «· по распорядку» или «· окно по умолчанию».
 */
export function daySleepLine(entry: DaySleep): string {
  const line = `Подъём ${clockText(entry.wake)} · отбой ${clockText(entry.bed)}`
  const note = SLEEP_SOURCE_NOTES[entry.source]
  return note === null ? line : `${line} · ${note}`
}

export const MARK_PROBLEMS: Record<MarkProblem, string> = {
  ...SLEEP_PROBLEMS,
  future: 'День ещё не наступил — отмечается сегодня или прошлый день',
}

/** Подъём и отбой — в ответе «в другом окне изменили и это». */
export const CLOCK_NAMES = { wake: 'подъём', bed: 'отбой' }

/** Кнопка: снять отметку дня, день снова по распорядку. */
export const MARK_USUAL = 'Как обычно'

// ─── Нормы недели (Р-45) ───────────────────────────────────────────────────

export const NORM_PROBLEMS: Record<NormProblem, string> = {
  days: `Дней — целым числом, от одного до ${MAX_NORM_DAYS}`,
  hours: `Часы — числом больше нуля и не больше ${MAX_NORM_MINUTES / MINUTES_PER_HOUR}`,
  order: 'Предел «не больше» меньше нормы «не меньше»',
}

/** После «из» и «не меньше»: «из 1 дня», «из 3 дней», «из 21 дня». */
function daysAfter(count: number): string {
  return plural(count, ['дня', 'дней', 'дней'])
}

/** Правило словами: «не меньше 3 дней», «не меньше 5 ч», «не больше 10 ч». */
export function normRuleText(rule: NormRule, target: number): string {
  if (rule === 'minDays') return `не меньше ${target} ${daysAfter(target)}`
  return `${rule === 'minMinutes' ? 'не меньше' : 'не больше'} ${formatMinutes(target)}`
}

/** Норма целиком, правила по порядку. */
export function normText(norm: Norm): string {
  return NORM_RULES.flatMap((rule) => {
    const target = norm[rule]
    return target === undefined ? [] : [normRuleText(rule, target)]
  }).join(' · ')
}

/**
 * Как идёт правило: «2 из 3 дней», «4 ч из 5 ч», «11 ч при пределе 10 ч».
 * Выполненное — галочкой; невыполненное — без цвета и без упрёка (Р-05).
 * Неделя не судится (`judged` ложно) — одни числа, без галочки (Р-91).
 */
export function checkText(check: NormCheck, judged = true): string {
  const text =
    check.rule === 'minDays'
      ? `${check.actual} из ${check.target} ${daysAfter(check.target)}`
      : check.rule === 'minMinutes'
        ? `${formatMinutes(check.actual)} из ${formatMinutes(check.target)}`
        : `${formatMinutes(check.actual)} при пределе ${formatMinutes(check.target)}`
  return judged && check.met ? `${text} ✓` : text
}

/** Подпись недели, задевшей особые дни (Р-91). */
export const SPECIAL_WEEK = 'особая неделя — не судится'

function upperFirst(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** «Особая неделя — не судится: «Поездка», 7–9 октября 2026, 3 дня» — почему она не судится. */
export function specialWeekText(specials: readonly SpecialDays[]): string {
  const list = specials.map((special) => `«${specialTitle(special)}», ${datesText(special)}`).join('; ')
  return `${upperFirst(SPECIAL_WEEK)}: ${list}`
}

/**
 * Особые недели среди недель промежутка (Р-91): месяц — числами дней,
 * «Особая неделя 7–13 — не судится»; год — числом, «3 особые недели —
 * не судятся». Нет — null.
 */
export function specialMarksText(marks: readonly WeekMark[], cells: boolean): string | null {
  const special = marks.filter((mark) => mark.special)
  const count = special.length
  if (count === 0) return null
  const verb = plural(count, ['не судится', 'не судятся', 'не судятся'])
  if (!cells) return `${count} ${plural(count, ['особая неделя', 'особые недели', 'особых недель'])} — ${verb}`
  const list = special.map((mark) => weekCell(mark.week)).join(', ')
  return `${count === 1 ? 'Особая неделя' : 'Особые недели'} ${list} — ${verb}`
}

/** Вместо серии (Р-45): в скольких из последних недель норма выполнена. */
export function keptText(kept: number, weeks: number): string {
  return `выполнена в ${kept} из ${weeks} ${plural(weeks, ['недели', 'недель', 'недель'])}`
}

/** С какого дня норма: «с 14 сентября 2026» (Р-56). */
export function normSinceText(since: DateStr): string {
  return `с ${formatDateLong(since)}`
}

/**
 * Истории ещё нет (Р-53, Р-56): с какого дня норма и сколько полных недель
 * набралось из нужных. Строка есть всегда — история не пропадает молча.
 */
export function historyWaitText(since: DateStr | null, weeks: number): string {
  const need = `история — с ${NORM_MIN_WEEKS} ${plural(NORM_MIN_WEEKS, ['полной недели', 'полных недель', 'полных недель'])}, пока ${weeks}`
  return since === null ? need : `норма ${normSinceText(since)} · ${need}`
}

/** Неделя в отметках нормы — числами дней: «7–13», через месяц «31–6». */
export function weekCell(week: Period): string {
  return `${Number(week.from.slice(8))}–${Number(week.to.slice(8))}`
}

/**
 * Отметки нормы по неделям в счёт (Р-55): «31–6 ✓ · 7–13 —». Недели не
 * в счёт не показываются — число недель в счёт названо в строке истории.
 */
export function marksLine(marks: readonly WeekMark[]): string {
  return marks
    .filter((mark) => mark.counted)
    .map((mark) => `${weekCell(mark.week)} ${mark.met ? '✓' : '—'}`)
    .join(' · ')
}

/** Как читать отметки по неделям месяца (Р-55, Р-56, Р-91). */
export const MARKS_BASIS =
  'Недели — те, чьё воскресенье в этом месяце. В счёт — закончившиеся, полные с дня нормы и без особых дней; ✓ — норма выполнена, «—» — нет.'

/** Как считаются нормы за год. */
export const YEAR_NORMS_BASIS =
  'Недели — те, чьё воскресенье в этом году. В счёт — закончившиеся, полные с дня нормы и без особых дней.'

/** История нормы словами: «выполнена в N из M недель» или когда появится. */
export function historyText(history: NormHistory): string {
  return history.enough ? keptText(history.kept, history.weeks) : historyWaitText(history.since, history.weeks)
}

// ─── Итог промежутка (Р-43) ────────────────────────────────────────────────

/** Строка итога после подписи с двоеточием: «Август: учтено …». */
export function lowerFirst(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1)
}

/**
 * Итог промежутка — с основанием: сколько блоков и в скольких днях из
 * наступивших. Были особые дни — итог по обычным, и особые названы (Р-91):
 * «учёт был в 5 днях из 5 обычных; особых — 2».
 */
export function periodLine(summary: PeriodSummary): string {
  if (summary.count === 0) {
    return summary.specialDays === 0
      ? 'Ничего не учтено'
      : `Ничего не учтено в обычные дни · особых — ${summary.specialDays}`
  }
  return `Учтено ${formatMinutes(summary.total)} · ${summary.count} ${blocksWord(summary.count)} · ${daysText(summary)}`
}

/** «учёт был в 5 днях из 5», с особыми — «… из 5 обычных; особых — 2». */
function daysText(summary: PeriodSummary): string {
  const days = `учёт был в ${summary.days} ${plural(summary.days, ['дне', 'днях', 'днях'])} из ${summary.elapsedDays}`
  if (summary.specialDays === 0) return days
  return `${days} ${plural(summary.elapsedDays, ['обычного', 'обычных', 'обычных'])}; особых — ${summary.specialDays}`
}

/** Пометка идущего месяца в подсказке столбца года. */
export const MONTH_RUNNING = 'идёт'

/**
 * Идущий месяц под графиком года — с основанием, тем же, что в «Месяцах
 * таблицей»: «Октябрь идёт: учёт был в 5 днях из 7». Высота его столбца —
 * не итог месяца.
 */
export function runningMonthLine(month: MonthStr, summary: PeriodSummary): string {
  const name = monthName(Number(month.slice(5, 7)))
  return `${name.charAt(0).toUpperCase()}${name.slice(1)} ${MONTH_RUNNING}: ${daysText(summary)}`
}

// ─── Месяц по дням (Р-92) ──────────────────────────────────────────────────

/**
 * Подписан первый день и каждый `DAY_LABEL_STEP`-й: столбцов до тридцати
 * одного, и на телефоне подпись каждого налезла бы на соседнюю.
 */
export const DAY_LABEL_STEP = 5

/** Подпись под столбцом дня — число дня или пусто. */
export function dayLabel(date: DateStr): string {
  const day = Number(date.slice(8, 10))
  return day === 1 || day % DAY_LABEL_STEP === 0 ? String(day) : ''
}

/** Подсказка столбца дня: учтено с основанием; особый и будущий — словами, почему столбца нет. */
export function dayTitle(day: MonthDay): string {
  const date = formatDateLong(day.date)
  if (day.special) return `${date}: особый день «${specialTitle(day.special)}» — в итог месяца не входит`
  if (day.future) return `${date}: ещё не наступил`
  return `${date}: ${lowerFirst(summaryLine(day.value ?? 0, day.count))}`
}

/** Категории строкой — «Чтение 1 ч · Ходьба 3 ч»: для особого периода, где таблица была бы лишней. */
export function categoriesLine(byCategory: readonly { name: string | null; minutes: number }[]): string {
  return byCategory
    .filter((row) => row.minutes > 0)
    .map((row) => `${row.name ?? UNKNOWN_CATEGORY} ${formatMinutes(row.minutes)}`)
    .join(' · ')
}

/** По признаку категории — только в обзоре (Р-05). */
export function kindLine(byKind: readonly KindTotal[]): string {
  return byKind
    .map((each) => `${each.kind === null ? 'без признака' : KIND_LABELS[each.kind]} ${formatMinutes(each.minutes)}`)
    .join(' · ')
}

/** Фоновое у категории — отдельно и не в сумме (Р-43). */
export function backgroundText(minutes: number): string {
  return `ещё ${formatMinutes(minutes)} фоном`
}

// ─── Доли от всего (Р-98) ──────────────────────────────────────────────────

/** Подписи переключателя «Долей». */
export const SHARE_MODES = { accounted: 'от учтённого', whole: 'от всего' } as const

/** Строки «от всего» под группами. */
export const UNACCOUNTED_ROW = 'Неучтено'
export const SLEEP_ROW = 'Сон'

/** Распорядка нет — режим «от всего» не считается. */
export const WHOLE_NO_ROUTINE = 'Задайте распорядок в „Настройках“ — без него сон неизвестен.'

/** Ни одного прошедшего обычного дня в периоде. */
export const WHOLE_NO_DAYS = 'Нет прошедших дней.'

function daysWord(count: number): string {
  return plural(count, ['день', 'дня', 'дней'])
}

/** Заголовок блока «от всего»: «от 6 суток». */
export function wholeTitle(days: number): string {
  return `от ${days} суток`
}

/**
 * Основание «от всего»: «6 суток — 144 ч; сон: отмечено 2, по распорядку 4;
 * не в счёт: сегодня, до распорядка — 3 дня».
 */
export function wholeBasisText(basis: WholeBasis): string {
  const parts =
    basis.days === 0
      ? ['Суток в счёте нет']
      : [
          `${basis.days} ${plural(basis.days, ['сутки', 'суток', 'суток'])} — ${formatMinutes(basis.days * MINUTES_PER_DAY)}`,
          `сон: отмечено ${basis.marked}, по распорядку ${basis.routine}`,
        ]
  const out = [
    ...(basis.today ? ['сегодня'] : []),
    ...(basis.beforeRoutine > 0 ? [`до распорядка — ${basis.beforeRoutine} ${daysWord(basis.beforeRoutine)}`] : []),
    ...(basis.special > 0 ? [`особые — ${basis.special} ${daysWord(basis.special)}`] : []),
  ]
  if (out.length > 0) parts.push(`не в счёт: ${out.join(', ')}`)
  return parts.join('; ')
}

/** Пояснение под долями «от всего». */
export const WHOLE_NOTE =
  'Доля — от суток прошедших дней. Сон — сутки минус окно дня (отметка дня, иначе распорядок); неучтено — окно минус учтённое в нём; учтённое сверх окна отнимается от сна. Фоновое не входит.'

// ─── По дням недели (Р-110) ────────────────────────────────────────────────

/** Дни недели коротко: пн — 0 … вс — 6. */
export const WEEKDAY_SHORT: readonly string[] = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс']

/** «за 8 недель». */
export function weekdayWeeksText(): string {
  return `за ${WEEKDAY_WEEKS} ${plural(WEEKDAY_WEEKS, ['неделю', 'недели', 'недель'])}`
}

/** «половине» — после «хотя бы в». */
export function weekdayShareText(): string {
  const { part, of } = WEEKDAY_SHARE
  return part === 1 && of === 2 ? 'половине' : `${part}/${of}`
}

/** «вдвое» — перед «чаще». */
export function weekdayRatioText(): string {
  return WEEKDAY_RATIO === 2 ? 'вдвое' : `в ${WEEKDAY_RATIO} раза`
}

/** Окно над строками: «за 8 недель · <даты>», с особыми днями — «… · особые дни не считаются — 14» (Р-111). */
export function weekdayWindowLine(pattern: Pick<WeekdayPattern, 'window' | 'specialDays'>): string {
  const head = `${weekdayWeeksText()} · ${formatPeriod(pattern.window)}`
  return pattern.specialDays === 0 ? head : `${head} · особые дни не считаются — ${pattern.specialDays}`
}

/** Как считается блок — под строками. */
export function weekdayBasis(): string {
  return (
    `Свойственно дню — категория была хотя бы в ${weekdayShareText()} таких дней учёта и ${weekdayRatioText()} чаще, ` +
    `чем в остальные дни недели; до ${WEEKDAY_TOP} на день. День учёта — день с хоть одним блоком. ` +
    'В среднем — минуты в те дни, когда категория была. Фоновое и особые дни не считаются.'
  )
}

/** Строка дня: «вт: Спорт — в среднем 1 ч, 6 из 8 вт · …», «мало данных», «ничего особенного». */
export function weekdayLine(row: WeekdayRow): string {
  const day = WEEKDAY_SHORT[row.weekday] ?? ''
  if (row.few) return `${day}: мало данных — дней учёта ${row.days}, нужно от ${WEEKDAY_MIN_DAYS}`
  if (row.items.length === 0) return `${day}: ничего особенного — дней учёта ${row.days}`
  const items = row.items.map(
    (item) =>
      `${item.name ?? UNKNOWN_CATEGORY} — в среднем ${formatMinutes(item.average)}, ${item.days} из ${row.days} ${day}`,
  )
  return `${day}: ${items.join(' · ')}`
}

/** Пояснение к блоку «Неделя» на экране учёта. */
export function progressLead(from: DateStr): string {
  return `С понедельника, ${formatDateLong(from)}. Здесь нормы «не меньше»; пределы «не больше» — только в обзоре недели.`
}
