/**
 * Заметки: захват одной строкой, неразобранное, замыслы, поиск.
 *
 * Чистые функции, без React и без базы (02-Код, «Структура кода»).
 */

import { daysBetween, isDateStr, nowIso, type DateStr } from '../../shared/core/dates.ts'
import { dateWords, normalize } from '../../shared/core/feed.ts'
import { ulid } from '../../shared/core/id.ts'
import type { Note, NoteKind } from '../../app/model.ts'

/** Вид записи, когда при захвате его не выбрали (Р-13). */
export const DEFAULT_KIND: NoteKind = 'task'

/** Виды в порядке переключателя и чипов (Р-31). */
export const NOTE_KINDS: readonly NoteKind[] = ['task', 'thought', 'goal']

/**
 * Запись из одного поля. Кроме текста — ничего обязательного (Р-09):
 * дата записи — сегодня, в план не поставлена, открыта, вид — дело,
 * если другой не выбрали. Null — текста нет, записывать нечего.
 */
export function captureNote(
  text: string,
  today: string,
  kind: NoteKind = DEFAULT_KIND,
  /** Сразу в план на этот день — только дело и только по желанию (Р-73). */
  plannedFor: string | null = null,
): Note | null {
  const trimmed = text.trim()
  if (!trimmed) return null
  return {
    id: ulid(),
    updatedAt: nowIso(),
    text: trimmed,
    kind,
    capturedOn: today,
    plannedFor: kind === 'task' ? plannedFor : null,
    status: 'open',
  }
}

// ─── Порядок и группы ──────────────────────────────────────────────────────

/** День записи, если он читается. Null — даты нет или она кривая. */
export function dayOf(note: Note): DateStr | null {
  return note.capturedOn !== null && isDateStr(note.capturedOn) ? note.capturedOn : null
}

/**
 * Порядок записей: по дню записи, свежие сверху; внутри дня — по `id`,
 * ULID сортируется по времени создания. Не по одному `id`: у заметки,
 * пришедшей импортом, он — момент импорта, и мартовская встала бы выше
 * сегодняшних. Без даты — в конце: сверху им не место, их находят поиском (Р-08).
 */
export function compareNotes(a: Note, b: Note): number {
  const first = dayOf(a)
  const second = dayOf(b)
  if (first !== second) {
    if (first === null) return 1
    if (second === null) return -1
    return second.localeCompare(first)
  }
  return b.id.localeCompare(a.id)
}

const NONE: ReadonlySet<string> = new Set()

/** Открыто и ждёт дня: не в плане, не замысел и не образец повтора — у них свои блоки (Р-31, Р-107). */
export function isWaiting(note: Note): boolean {
  return (
    !note.deleted &&
    note.plannedFor === null &&
    note.status === 'open' &&
    note.kind !== 'goal' &&
    note.repeat === undefined
  )
}

/** Куда разбирают записи: id замыслов в работе и живых списков (Р-144). */
export function placeIds(notes: readonly Note[]): Set<string> {
  return new Set([...listIds(notes), ...goalsOf(notes).map((goal) => goal.id)])
}

/** Ждёт дня при замысле в работе или в живом списке: разобрано (Р-141, Р-144). */
function isPlaced(note: Note, places: ReadonlySet<string>): boolean {
  return isWaiting(note) && [goalIdOf(note), listIdOf(note)].some((id) => id !== null && places.has(id))
}

/**
 * Лежит в неразобранном: ждёт дня, а замысла в работе и живого списка у записи нет
 * (Р-141, Р-144). Достигли замысел, удалили его или список — запись снова здесь.
 * `places` — `placeIds` всех записей: живо ли место, по одной записи не видно.
 * `observed` — id наблюдений недели: итог недели, разбирать в нём нечего (Р-106).
 * Чьи это наблюдения, модуль не знает — список даёт тот, кто читает обзоры.
 */
export function isUnsorted(note: Note, places: ReadonlySet<string>, observed: ReadonlySet<string> = NONE): boolean {
  return isWaiting(note) && !isPlaced(note, places) && !observed.has(note.id)
}

/** Неразобранное в порядке экрана. `notes` — все записи: по ним видно, живо ли место. */
export function inboxOf(notes: readonly Note[], observed: ReadonlySet<string> = NONE): Note[] {
  const places = placeIds(notes)
  return notes.filter((note) => isUnsorted(note, places, observed)).sort(compareNotes)
}

/** Разобранное и ждущее дня — при замыслах и в списках: на «Заметках» его находит поиск (Р-144). */
export function placedOf(notes: readonly Note[]): Note[] {
  const places = placeIds(notes)
  return notes.filter((note) => isPlaced(note, places)).sort(compareNotes)
}

/**
 * Что ляжет в неразобранное, когда замысел достигнут, удалён или стал делом: его открытые
 * записи без дня и без живого списка (Р-144). У достигнутого — то, что уже там лежит.
 */
export function freedByGoal(goalId: string, notes: readonly Note[], observed: ReadonlySet<string> = NONE): Note[] {
  return inboxOf(notes.filter((note) => note.id !== goalId), observed).filter((note) => goalIdOf(note) === goalId)
}

/** Живой замысел в любом состоянии. Список — не замысел, хотя вид у него тот же (Р-141). */
export function isGoal(note: Note): boolean {
  return !note.deleted && note.kind === 'goal' && !isList(note)
}

/** Замыслы в работе: не достигнуты, не отброшены, не удалены. */
export function goalsOf(notes: readonly Note[]): Note[] {
  return notes.filter((note) => isGoal(note) && note.status === 'open').sort(compareNotes)
}

// ─── Списки (Р-141) ────────────────────────────────────────────────────────

/** Ссылка дела на свой список в `refs`. */
const LIST_REF = 'list:'

/** Список, а не замысел — и удалённый тоже. На статус не смотрит. */
export function isList(note: Note): boolean {
  return note.kind === 'goal' && note.list === true
}

/** id живых списков. */
export function listIds(notes: readonly Note[]): Set<string> {
  return new Set(notes.filter((note) => !note.deleted && isList(note)).map((note) => note.id))
}

/** Из какого списка сделанное убрали: в нём его нет, но историей списка оно осталось (Р-142). */
const WAS_REF = 'was:'

/** Дело «весь список — в план»: какой список оно зовёт открыть (Р-142). */
const TRIP_REF = 'trip:'

/**
 * id списка, в котором стоит дело. Null — ни в каком; у мысли и замысла списка не бывает.
 * Убранное и снова открытое — опять в своём списке (Р-142).
 */
export function listIdOf(note: Note): string | null {
  if (note.kind !== 'task') return null
  return refIdOf(note, LIST_REF) ?? (note.status === 'done' ? null : refIdOf(note, WAS_REF))
}

/** Поставить в список или убрать (`null`). Список у дела один, другие связи не трогаются. */
export function withList(note: Note, listId: string | null): Note {
  return withRef(withRef(note, WAS_REF, null), LIST_REF, listId)
}

/** Из какого списка убрали это сделанное. Null — не убирали: стоит в списке, открыто или списка не было. */
export function clearedIdOf(note: Note): string | null {
  return note.kind === 'task' && note.status === 'done' && listIdOf(note) === null ? refIdOf(note, WAS_REF) : null
}

/** «Убрать сделанное»: из списка ушло, связь с ним осталась историей. Не в списке — та же запись. */
export function withCleared(note: Note): Note {
  const id = listIdOf(note)
  return id === null ? note : withRef(withList(note, null), WAS_REF, id)
}

/** id списка, ради которого стоит дело. Null — обычное дело; пунктом списка оно не считается. */
export function tripIdOf(note: Note): string | null {
  return note.kind === 'task' ? refIdOf(note, TRIP_REF) : null
}

export function withTrip(note: Note, listId: string): Note {
  return withRef(note, TRIP_REF, listId)
}

/** Живой список дела. Null — не в списке, или списка больше нет: дело тогда снова в неразобранном. */
export function listOf(note: Note, notes: readonly Note[]): Note | null {
  const id = listIdOf(note)
  if (id === null) return null
  return notes.find((each) => each.id === id && !each.deleted && isList(each)) ?? null
}

/**
 * Показано ли дело на экране этого списка: открытое, и в плане тоже, или сделанное.
 * Образец повтора — правило: в списке стоят его пункты. Отложенное — в «Когда-нибудь».
 */
export function isListed(note: Note, listId: string): boolean {
  return (
    !note.deleted &&
    note.repeat === undefined &&
    (note.status === 'open' || note.status === 'done') &&
    listIdOf(note) === listId
  )
}

/** `?open=` — какую карточку экран раскроет и прокрутит на вид (Р-59, Р-144). */
const opening = (noteId: string | undefined) => (noteId === undefined ? '' : `?open=${encodeURIComponent(noteId)}`)

/** Адрес экрана списка; `noteId` — с раскрытой карточкой этого пункта. */
export function listLink(id: string, noteId?: string): string {
  return `/list/${encodeURIComponent(id)}${opening(noteId)}`
}

/** Адрес экрана замысла; `noteId` — с раскрытой карточкой этой записи. */
export function goalLink(id: string, noteId?: string): string {
  return `/goal/${encodeURIComponent(id)}${opening(noteId)}`
}

/** Адрес карточки на «Заметках»: неразобранное и повторы. */
export function inboxLink(noteId: string): string {
  return `/inbox${opening(noteId)}`
}

/** Записи одного месяца. `month` — `ГГГГ-ММ`; null — без даты. */
export type MonthGroup = { month: string | null; notes: Note[] }

/** Разбивка по месяцам записи — «где то, что я записал в марте?». На входе порядок любой. */
export function groupByMonth(notes: readonly Note[]): MonthGroup[] {
  const groups: MonthGroup[] = []
  for (const note of [...notes].sort(compareNotes)) {
    const day = dayOf(note)
    const month = day === null ? null : day.slice(0, 7)
    const last = groups.at(-1)
    if (last && last.month === month) last.notes.push(note)
    else groups.push({ month, notes: [note] })
  }
  return groups
}

/** Сколько записей каждого вида. */
export function kindCounts(notes: readonly Note[]): Record<NoteKind, number> {
  const counts: Record<NoteKind, number> = { task: 0, thought: 0, goal: 0 }
  for (const note of notes) counts[note.kind] += 1
  return counts
}

// ─── Поиск ─────────────────────────────────────────────────────────────────

// Приведение текста, слова запроса и слова даты — общее правило ядра:
// лента ищет так же (Р-61). Отсюда их берут шаблоны и план против факта.
export { normalize, queryWords } from '../../shared/core/feed.ts'

/**
 * Подходит ли запись. Слова ищутся по отдельности и нужны все: «воды
 * фильтр» находит «Купить фильтр для воды»; дата — и цифрами, и словами.
 * `extra` — что ещё ищется, но в тексте записи не стоит: название замысла
 * у его дела.
 */
export function matchesQuery(note: Note, words: readonly string[], extra = ''): boolean {
  if (words.length === 0) return true
  const haystack = normalize(`${note.text} ${dateWords(note.capturedOn)} ${extra}`)
  return words.every((word) => haystack.includes(word))
}

/**
 * Ссылки в тексте — в карточке они нажимаются: текст записи сам кнопка,
 * и ссылка внутри неё не нажалась бы. Знак препинания в конце ссылке
 * не принадлежит; повтор — один раз.
 */
export function linksOf(text: string): string[] {
  const found = text.match(/https?:\/\/[^\s<>«»"]+/g) ?? []
  return [...new Set(found.map((link) => link.replace(/[.,;:!?)\]]+$/, '')))]
}

// ─── Возраст ───────────────────────────────────────────────────────────────

/**
 * Сколько дней записи. Null — дата неизвестна или не читается. Дата
 * в будущем — ноль: часы устройства бывают неверны, отрицательный возраст
 * ничего не значит.
 */
export function ageDays(note: Note, today: DateStr): number | null {
  const day = dayOf(note)
  return day === null ? null : Math.max(0, daysBetween(day, today))
}

// ─── Правки из карточки (Р-30) ─────────────────────────────────────────────

/** Новый текст. Null — пустой: запись без текста не бывает. Прежний — та же запись. */
export function withText(note: Note, text: string): Note | null {
  const trimmed = text.trim()
  if (!trimmed) return null
  return trimmed === note.text ? note : { ...note, text: trimmed }
}

/**
 * Смена вида. Дело и мысль замысел сохраняют; став замыслом, запись теряет
 * ссылку: замысел к замыслу не относится (Р-31, уточнено Р-102). Из списка запись
 * уходит при любой смене: в нём стоят только дела (Р-141).
 */
export function withKind(note: Note, kind: NoteKind): Note {
  if (note.kind === kind) return note
  const next = withList({ ...note, kind }, null)
  return kind === 'goal' ? withGoal(next, null) : next
}

/**
 * Сделано — или замысел достигнут: из неразобранного и из блока замыслов уходит.
 * Пункт списка — в его «Сделано», и тот, что из списка убирали, а потом открыли снова (Р-142).
 */
export function markDone(note: Note, today: DateStr): Note {
  const back = refIdOf(note, WAS_REF) === null ? null : listIdOf(note)
  return { ...(back === null ? note : withList(note, back)), status: 'done', doneOn: today }
}

/** «Отменить» после «Сделано»: снова открыта, дня выполнения нет. */
export function reopen(note: Note): Note {
  const { doneOn: _doneOn, ...rest } = note
  return { ...rest, status: 'open' }
}

// ─── Замыслы и их дела (Р-31) ──────────────────────────────────────────────

/** Ссылка на заметку в `refs`: вид записи — в начале строки (02-Архитектура). */
const NOTE_REF = 'note:'

export function noteRef(id: string): string {
  return `${NOTE_REF}${id}`
}

/** id заметки из ссылки в `refs`. Null — ссылка не на заметку. */
export function noteIdOf(ref: string): string | null {
  return ref.startsWith(NOTE_REF) ? ref.slice(NOTE_REF.length) : null
}

/** id замысла, к которому относится дело или мысль (Р-102). Null — ни к какому. */
export function goalIdOf(note: Note): string | null {
  return refIdOf(note, NOTE_REF)
}

/**
 * Отнести к замыслу или отвязать (`null`). Одно дело — один замысел:
 * прежняя ссылка на заметку заменяется. Ссылки на заметки сейчас бывают
 * только такие; другие связи в `refs` не трогаются.
 */
export function withGoal(note: Note, goalId: string | null): Note {
  return withRef(note, NOTE_REF, goalId)
}

/** id из ссылки своего вида. Null — такой нет. */
function refIdOf(note: Note, prefix: string): string | null {
  const ref = note.refs?.find((each) => each.startsWith(prefix))
  return ref === undefined ? null : ref.slice(prefix.length)
}

/** Одна ссылка своего вида в `refs`: прежняя заменяется, другие связи не трогаются. */
function withRef(note: Note, prefix: string, id: string | null): Note {
  const others = (note.refs ?? []).filter((each) => !each.startsWith(prefix))
  const refs = id === null ? others : [...others, `${prefix}${id}`]
  const { refs: _refs, ...rest } = note
  return refs.length > 0 ? { ...rest, refs } : rest
}

/**
 * Замысел дела или мысли — живая запись вида «замысел». Удалённый или переделанный
 * в другой вид не показывается: ссылка просто молчит (Р-31).
 */
export function goalOf(note: Note, notes: readonly Note[]): Note | null {
  const id = goalIdOf(note)
  if (id === null) return null
  return notes.find((each) => each.id === id && isGoal(each)) ?? null
}

/**
 * Записи замысла одного вида: живые, не отброшенные, в порядке экрана.
 * Образец повтора — правило, а не дело: в счёт идут его пункты дней (Р-107).
 */
function ofGoal(goalId: string, kind: NoteKind, notes: readonly Note[]): Note[] {
  return notes.filter((note) => note.kind === kind && isOfGoal(note, goalId)).sort(compareNotes)
}

/** Показана ли запись на экране этого замысла: и в плане, и сделанная, и отложенная. */
export function isOfGoal(note: Note, goalId: string): boolean {
  return (
    !note.deleted &&
    note.kind !== 'goal' &&
    note.status !== 'dropped' &&
    note.repeat === undefined &&
    goalIdOf(note) === goalId
  )
}

/** Дела замысла. */
export function tasksOfGoal(goalId: string, notes: readonly Note[]): Note[] {
  return ofGoal(goalId, 'task', notes)
}

/** Мысли о замысле (Р-102). */
export function thoughtsOfGoal(goalId: string, notes: readonly Note[]): Note[] {
  return ofGoal(goalId, 'thought', notes)
}

export type GoalProgress = { total: number; done: number; thoughts: number }

/** Сколько дел у замысла, сколько из них сделано и сколько мыслей — число с основанием. */
export function goalProgress(goalId: string, notes: readonly Note[]): GoalProgress {
  const tasks = tasksOfGoal(goalId, notes)
  return {
    total: tasks.length,
    done: tasks.filter((task) => task.status === 'done').length,
    thoughts: thoughtsOfGoal(goalId, notes).length,
  }
}
