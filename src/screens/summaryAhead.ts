/**
 * Планы вперёд для среза итогов (Р-131; Я-63 «FamilyCore»): дела, поставленные
 * рукой на день позже сегодняшнего, и редкие повторы — ближайшим днём.
 *
 * Срок, порядок, число и длину названия ставит ядро (`aheadOf`) — здесь
 * ничего не режется. Только записи и день: настроек устройства в срезе
 * нет (Я-16 «FamilyCore»).
 *
 * Уходит первая строка дела, и только она: дальше — заметка. О здоровье —
 * ничего, даже счёта. Мысли и замыслы сюда не идут.
 */

import { aboutHealth, AHEAD_MONTHS, type Ahead } from '../shared/core/ahead.ts'
import { addDays, addMonths, lastDayOf, monthOf, type DateStr } from '../shared/core/dates.ts'
import type { Note, NoteRepeat } from '../app/model.ts'
import { ahead } from '../modules/notes/plan.ts'
import {
  fallsOn,
  isPattern,
  occurrence,
  occurrenceId,
  patternIdOf,
  patternLink,
  patternsOf,
  ruleOf,
} from '../modules/notes/repeat.ts'

/** «Каждые N дней» от стольких — уже раз в месяц: в феврале дней не больше. */
export const MONTHLY_STEP = 28

/** Имя дела, у которого в первой строке одна ссылка. */
export const LINK_ONLY = 'Дело со ссылкой'

/** Экран плана: дела дней вперёд — там же, во «Впереди». */
const PLAN_LINK = '/'

/** Ссылка вместе со своими скобками или кавычками и знаком в конце. */
const LINK = /[([«"<]?https?:\/\/[^\s<>«»"]+[»">]?/gi

/** Что осталось по краям от «Статья: https://…» и «https://… — прочитать». */
const EDGES = /^[\s,;:–—-]+|[\s,;:–—-]+$/g

/**
 * Первая строка текста. Концы строк — те же, что у ядра (`aheadName`): иначе
 * оно взяло бы за название следующую, а это уже заметка.
 */
function headOf(text: string): string {
  return text.trim().split(/[\r\n\p{Zl}\p{Zp}]/u)[0] ?? ''
}

/** Первая строка без ссылок. Без ссылок — как написана. */
function withoutLinks(line: string): string {
  const bare = line.replace(LINK, ' ')
  if (bare === line) return line
  const name = bare.replace(EDGES, '')
  return /[\p{L}\p{N}]/u.test(name) ? name : LINK_ONLY
}

/** План из дела с днём. О здоровье — пусто. */
function planOf(note: Note, key: string, link: string): Ahead[] {
  const line = headOf(note.text)
  if (note.plannedFor === null || aboutHealth(line)) return []
  return [{ key, name: withoutLinks(line), when: note.plannedFor, link }]
}

/** Раз в месяц и реже. Чаще — привычка, а не событие. */
function isMonthly(rule: NoteRepeat): boolean {
  return rule.every === 'month' || (rule.every === 'days' && (rule.step ?? 0) >= MONTHLY_STEP)
}

/**
 * Ближайший пункт повтора позже `day`: стоящий в плане — туда его перенесли
 * рукой — или тот, что встанет по правилу. День, чей пункт уже есть — сделан
 * или перенесён, — пропускается, как в `dueOccurrences`. `future` — открытые
 * пункты позже `day`, ближние первыми.
 */
function nextItem(
  pattern: Note,
  rule: NoteRepeat,
  future: readonly Note[],
  taken: ReadonlySet<string>,
  day: DateStr,
): Note | null {
  const standing = future.find((note) => patternIdOf(note) === pattern.id) ?? null
  const last = lastDayOf(addMonths(monthOf(day), AHEAD_MONTHS))
  for (let next = addDays(day, 1); next <= last; next = addDays(next, 1)) {
    if (standing?.plannedFor === next) return standing
    if (fallsOn(rule, next) && !taken.has(occurrenceId(pattern.id, next))) return occurrence(pattern, next)
  }
  return standing
}

/** Планы вперёд на день `day`. Впереди ничего нет — пустой список. */
export function summaryAhead(notes: readonly Note[], day: DateStr): Ahead[] {
  const future = ahead(notes, day).flatMap((group) => group.notes)
  const taken = new Set(notes.map((note) => note.id))

  // Пункт повтора — не «поставленное рукой»: одно дело пришло бы под двумя ключами.
  const tasks = future.filter((note) => note.kind === 'task' && patternIdOf(note) === null && !isPattern(note))
  return [
    ...tasks.flatMap((note) => planOf(note, `task.${note.id}`, PLAN_LINK)),
    ...patternsOf(notes).flatMap((pattern) => {
      const rule = ruleOf(pattern)
      if (rule === null || !isMonthly(rule)) return []
      const item = nextItem(pattern, rule, future, taken, day)
      return item === null ? [] : planOf(item, `repeat.${pattern.id}`, patternLink(pattern.id))
    }),
  ]
}
