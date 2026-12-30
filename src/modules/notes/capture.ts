/**
 * Дело при записи на «Заметках» (Р-73, Р-108): куда оно встаёт сразу —
 * в неразобранное, в план дня (и на период) или повтором. Ничего не выбрано —
 * в неразобранное: обязательных полей нет (Р-09).
 *
 * Чистые функции, без React и без базы (02-Код, «Структура кода»).
 */

import { isDateStr, type DateStr } from '../../shared/core/dates.ts'
import type { Note, NoteKind } from '../../app/model.ts'
import { captureNote, normalize, withGoal } from './inbox.ts'
import {
  repeatCount,
  repeatPartText,
  repeatSkippedText,
  repeatTooManyText,
  SPAN_ERROR,
  type RepeatDraft,
  type RepeatLine,
} from './labels.ts'
import { withPlanSpan } from './plan.ts'
import { patternsBy, readRule, toPattern, type RuleDraft } from './repeat.ts'

/** «Другой день» выбран, а поле дня пустое. */
export const NO_DAY_ERROR = 'Не выбран день'

/** День в прошлом: в прошлое дело не ставится. */
export const PAST_DAY_ERROR = 'День — не раньше сегодня'

/**
 * Куда встаёт дело: никуда — в неразобранное; на день и, по желанию, по какой
 * день (Р-101). День — строкой поля: пустой — ещё не выбран. Повтором — отдельно,
 * `captureRepeats`: там запись бывает не одна.
 */
export type CaptureWhen = { at: 'unsorted' } | { at: 'day'; day: string; to: DateStr | null }

/**
 * Черновик записи. Null — текста нет, записывать нечего. Ошибка — день или
 * период кривые: не пишется ничего. У мысли и замысла выбор не действует —
 * в план ставится дело.
 *
 * `goalId` — замысел из «Куда» (Р-143): у дела и мысли, вместе с днём.
 * В список пишет `addToList` в `list.ts`: там запись бывает не одна.
 */
export function captureDraft(
  text: string,
  today: DateStr,
  kind: NoteKind,
  when: CaptureWhen,
  goalId: string | null = null,
): { note: Note } | { error: string } | null {
  const captured = captureNote(text, today, kind)
  if (captured === null) return null
  const draft = kind === 'goal' ? captured : withGoal(captured, goalId)
  if (kind !== 'task' || when.at === 'unsorted') return { note: draft }
  if (!isDateStr(when.day)) return { error: NO_DAY_ERROR }
  if (when.day < today) return { error: PAST_DAY_ERROR }
  const planned = withPlanSpan(draft, when.day, when.to)
  return planned === null ? { error: SPAN_ERROR } : { note: planned }
}

// ─── «Повторять»: каждая строка — свой повтор (Р-146) ──────────────────────

/** Больше стольких повторов за раз не ставится. */
export const REPEAT_BATCH = 20

/** Сколько раз в день понимает «×N» в конце строки. */
export const MIN_TIMES = 2
export const MAX_TIMES = 9

/**
 * «×3», «* 3» и «x3» латинской или русской буквой, можно в скобках, всегда через пробел
 * от дела. Буква — вплотную к числу и строчная: «доска 2 х 3» — размер, «BMW X3» — имя.
 */
const SIGN = `(?:[×*]\\s*|[xх])([${MIN_TIMES}-${MAX_TIMES}])`
const TIMES = new RegExp(`^(.*\\S)\\s+(?:${SIGN}|\\(\\s*${SIGN}\\s*\\))$`)

/** Набранное — по строкам, пустые выброшены. Запятая не делит: она часть дела. */
export function repeatLines(text: string): RepeatLine[] {
  return text
    .split(/\r\n|\r|\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [, name, bare, bracketed] = TIMES.exec(line) ?? []
      return name === undefined ? { text: line, times: 1 } : { text: name, times: Number(bare ?? bracketed) }
    })
}

/** Есть ли что делить: несколько строк или «×N». Иначе — ни подсказки, ни «Одним делом». */
export function repeatSplits(text: string): boolean {
  const lines = repeatLines(text)
  return lines.length > 1 || lines.some(({ times }) => times > 1)
}

/**
 * Что встанет из набранного. `whole` — «Одним делом», без деления. Живой повтор с тем же
 * текстом уже стоит во все эти дни — второй не встаёт; правило ещё кривое — сверять не с чем.
 */
export function repeatDraft(text: string, whole: boolean, rule: RuleDraft, notes: readonly Note[]): RepeatDraft {
  const trimmed = text.trim()
  const lines = whole ? (trimmed ? [{ text: trimmed, times: 1 }] : []) : repeatLines(text)
  const read = readRule(rule)
  const same = 'error' in read ? [] : patternsBy(read.rule, notes)
  const present = new Set(same.map((note) => normalize(note.text)))
  const seen = new Set<string>()
  const draft: RepeatDraft = { add: [], present: [], twice: [] }

  for (const line of lines) {
    const found: Record<keyof RepeatDraft, number[]> = { add: [], present: [], twice: [] }
    for (let number = 1; number <= line.times; number++) {
      const key = normalize(repeatPartText(line, number))
      found[present.has(key) ? 'present' : seen.has(key) ? 'twice' : 'add'].push(number)
      seen.add(key)
    }
    for (const fate of ['add', 'present', 'twice'] as const) {
      if (found[fate].length > 0) draft[fate].push({ line, numbers: found[fate] })
    }
  }
  return draft
}

/** Почему не ставится ничего: уже есть все или их больше предела. Пусто — ставить можно. */
export function repeatRefusal(draft: RepeatDraft): string {
  const count = repeatCount(draft)
  if (count === 0) return repeatSkippedText(draft)
  return count > REPEAT_BATCH ? repeatTooManyText(count, REPEAT_BATCH) : ''
}

/**
 * Набранное — в повторы с общим правилом (Р-108, Р-146), по записям, какие лежат сейчас:
 * `notes` — что записать, одной пачкой; `goalId` — замысел из «Куда», у каждого. Порядок
 * держит `ulid`. Null — текста нет; ошибка — кривое правило или `repeatRefusal`.
 */
export function captureRepeats(
  text: string,
  whole: boolean,
  rule: RuleDraft,
  fresh: readonly Note[],
  today: DateStr,
  goalId: string | null = null,
): { notes: Note[]; skipped: string } | { error: string } | null {
  if (!text.trim()) return null
  const read = readRule(rule)
  if ('error' in read) return read
  const draft = repeatDraft(text, whole, rule, fresh)
  const refusal = repeatRefusal(draft)
  if (refusal) return { error: refusal }
  const texts = draft.add.flatMap(({ line, numbers }) => numbers.map((number) => repeatPartText(line, number)))
  const notes = texts.flatMap((each) => {
    const note = captureNote(each, today)
    return note === null ? [] : [toPattern(withGoal(note, goalId), read.rule)]
  })
  return { notes, skipped: repeatSkippedText(draft) }
}
