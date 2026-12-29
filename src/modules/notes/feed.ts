/**
 * Заметки в ленте и в выгрузке markdown (Р-59, Р-63).
 *
 * Строка стоит в дне записи, `capturedOn`, — там же, где заметка лежит
 * в раскладке и на «Заметках». Без даты — пустая дата: лента поставит её
 * внизу, в «Без даты» (Р-08). Лента только читает: тап открывает карточку
 * лишь у того, что показывают «Заметки», — неразобранного и замыслов; у списка
 * и его дела — экран списка (Р-141).
 *
 * Чистые функции, без React и без базы.
 */

import { formatDate, inPeriod, isDateStr, type Period } from '../../shared/core/dates.ts'
import { dateWords, escapeMarkdown as md, type FeedItem } from '../../shared/core/feed.ts'
import type { Note } from '../../app/model.ts'
import { goalOf, groupByMonth, isGoal, isList, isListed, isUnsorted, listIds, listLink, listOf } from './inbox.ts'
import { firstLine, goalLine, KIND_NAMES, LIST_NAME, listLine, monthHeading } from './labels.ts'
import { spanEnd } from './plan.ts'
import { isPattern } from './repeat.ts'

/** День в подписи: в ленте — `14.09`, месяц и год стоят заголовком; в выгрузке — полностью. */
type DayFormat = (day: string) => string

const shortDay: DayFormat = (day) => (isDateStr(day) ? formatDate(day).slice(0, 5) : day)
const fullDay: DayFormat = (day) => (isDateStr(day) ? formatDate(day) : day)

/**
 * Вид и состояние: «дело · сделано 14.09», «дело · в плане на 15.09 · главное», «мысль».
 * Дни — `14.09`, если `day` не задан; так же — в выборе «Прикрепить».
 */
export function stateParts(note: Note, day: DayFormat = shortDay): string[] {
  // Статус списка — для сборок, которые о списках не знают: словом он не называется (Р-141).
  if (isList(note)) return [LIST_NAME]
  const parts = [KIND_NAMES[note.kind].toLowerCase()]
  if (note.status === 'done') {
    const word = note.kind === 'goal' ? 'достигнут' : 'сделано'
    parts.push(note.doneOn ? `${word} ${day(note.doneOn)}` : word)
  } else if (note.status === 'someday') {
    parts.push('когда-нибудь')
  } else if (note.status === 'dropped') {
    parts.push('отброшено')
  } else if (note.repeat !== undefined) {
    // Образец повтора (Р-107): в план встают его пункты, сам он — правило.
    parts.push('повтор')
  } else if (note.plannedFor !== null) {
    // Дело на период — с последним днём: «в плане на 12.10–15.10» (Р-101).
    const to = spanEnd(note)
    parts.push(`в плане на ${day(note.plannedFor)}${to === null ? '' : `–${day(to)}`}`)
  }
  if (note.main && note.plannedFor !== null) parts.push('главное')
  return parts
}

/**
 * Открывается ли карточка на «Заметках»: там лежат неразобранное, замыслы
 * в работе (Р-59) и повторы (Р-107).
 * `lists` — id живых списков, `observed` — наблюдений недели: в неразобранном их нет (Р-106, Р-141).
 */
function opensOnNotes(note: Note, lists: ReadonlySet<string>, observed?: ReadonlySet<string>): boolean {
  return isUnsorted(note, lists, observed) || (isGoal(note) && note.status === 'open') || isPattern(note)
}

/** Переход к карточке записи на «Заметках» — из ленты и из «Мысли из прошлого». Null — её там нет. */
export function notesLink(note: Note, lists: ReadonlySet<string>, observed?: ReadonlySet<string>): string | null {
  return opensOnNotes(note, lists, observed) ? `/inbox?open=${encodeURIComponent(note.id)}` : null
}

/** Переход на экран списка — у него самого и у дела, которое там показано (Р-141). */
function toList(note: Note, list: Note | null): string | null {
  if (isList(note)) return listLink(note.id)
  return list !== null && isListed(note, list.id) ? listLink(list.id) : null
}

export function noteFeed(notes: readonly Note[], observed?: ReadonlySet<string>): FeedItem[] {
  const lists = listIds(notes)
  return notes
    .filter((note) => !note.deleted)
    .map((note): FeedItem => {
      const goal = goalOf(note, notes)
      const list = listOf(note, notes)
      const link = toList(note, list) ?? notesLink(note, lists, observed)
      // Весь текст, замысел, список и дни плана и выполнения ищутся, но в строке их нет.
      const extra = [
        note.text,
        goal?.text ?? '',
        list?.text ?? '',
        note.plannedFor !== null ? dateWords(note.plannedFor) : '',
        note.doneOn ? dateWords(note.doneOn) : '',
      ]
        .filter(Boolean)
        .join(' ')
      return {
        kind: 'note',
        id: note.id,
        date: note.capturedOn ?? '',
        title: firstLine(note.text),
        detail: [
          ...stateParts(note, shortDay),
          ...(list ? [listLine(firstLine(list.text))] : []),
          ...(goal ? [goalLine(goal)] : []),
        ].join(' · '),
        extra,
        ...(link !== null ? { link } : {}),
      }
    })
}

/**
 * Раздел выгрузки — дневником: месяцы от старых к новым, внутри — по дню
 * записи; без даты — в конце (Р-63). Заголовок раздела ставит реестр.
 */
export function noteMarkdown(notes: readonly Note[], period: Period | null = null): string {
  const live = notes.filter((note) => !note.deleted)
  // За период — по дню записи; без даты в период не попадает (Р-79). Замысел
  // у дела ищется среди всех: он мог быть записан в другом месяце.
  const shown =
    period === null
      ? live
      : live.filter((note) => note.capturedOn !== null && isDateStr(note.capturedOn) && inPeriod(note.capturedOn, period))
  if (shown.length === 0) return 'Записей нет.'

  // `groupByMonth` отдаёт свежие сверху и «без даты» последней группой.
  const groups = groupByMonth(shown)
  const dated = groups.filter((group) => group.month !== null).reverse()
  const undated = groups.filter((group) => group.month === null)

  const lines: string[] = []
  for (const group of [...dated, ...undated]) {
    const list = group.month === null ? group.notes : [...group.notes].reverse()
    lines.push(`### ${monthHeading(group.month)}`, '', ...list.map((note) => line(note, live)), '')
  }
  return lines.join('\n').trimEnd()
}

function line(note: Note, notes: readonly Note[]): string {
  const dated = note.capturedOn !== null && isDateStr(note.capturedOn)
  const day = dated && note.capturedOn !== null ? `${shortDay(note.capturedOn)} · ` : ''
  const parts = stateParts(note, fullDay)
  const list = listOf(note, notes)
  if (list) parts.push(listLine(md(firstLine(list.text))))
  const goal = goalOf(note, notes)
  if (goal) parts.push(`к замыслу «${md(firstLine(goal.text))}»`)
  // Кривая дата называется прямо: без этого непонятно, почему запись в «Без даты».
  if (note.capturedOn !== null && !dated) parts.push(`дата не разобрана: «${md(note.capturedOn)}»`)
  return `- ${day}${md(note.text)} — ${parts.join(' · ')}`
}
