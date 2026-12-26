import { useState } from 'react'
import { sameValue } from '../../shared/core/edited.ts'
import type { Note } from '../../app/model.ts'
import { withoutMain } from './plan.ts'
import type { NotesRead } from './useNotes.ts'

/**
 * Открытая карточка заметки стоит на месте, пока её не закрыли (Р-135).
 *
 * Списки «Сегодня» и «Заметок» раскладываются по полям записи: день, вид,
 * отметка. Поставили раскрытой записи день в соседнем окне — она ушла бы
 * в другой список, React создал бы карточку заново, и набранное пропало бы.
 * Поэтому место открытой записи помнит экран: чужая правка его не меняет,
 * своя — меняет, как раньше. Остальное — текст, оценка — показывается живым.
 *
 * Удалили там: набрано — строка остаётся, спросит форма; не набрано — уходит.
 */
export type HeldNote = {
  /** Запись, какой её открыли, — с тем, что с её местом сделали здесь. */
  place: Note
  /** Какой её прочитали в последний раз. */
  last: Note
  /** Удалена в другом окне или на другом устройстве. */
  gone: boolean
  /** Чьи отметки главного уже стояли: чужая новая открытую из главного не вытесняет. */
  mains: ReadonlySet<string>
}

/** По каким полям списки решают, где записи стоять. */
const PLACE = [
  'kind', 'status', 'capturedOn', 'plannedFor', 'plannedTo', 'doneOn', 'main', 'order', 'refs', 'repeat',
] as const satisfies readonly (keyof Note)[]

type PlaceField = (typeof PLACE)[number]

function withFields(note: Note, from: Note, fields: readonly PlaceField[]): Note {
  const next: Record<string, unknown> = { ...note }
  for (const field of fields) {
    if (from[field] === undefined) delete next[field]
    else next[field] = from[field]
  }
  return next as Note
}

const mainsOf = (notes: readonly Note[]) => new Set(notes.filter((note) => note.main).map((note) => note.id))

/** Что помнить после очередного чтения. `typed` — набрано ли в карточке. */
export function holdNote(
  held: HeldNote | null,
  id: string | null,
  typed: boolean,
  { notes, own }: { notes: readonly Note[]; own: boolean },
): HeldNote | null {
  if (id === null) return null
  const known = held?.place.id === id ? held : null
  const live = notes.find((note) => note.id === id)

  if (!live) {
    // Удалили здесь — человек сам и согласился; тогда держать нечего.
    if (!known || !typed || (own && !known.gone)) return null
    return known.gone ? known : { ...known, gone: true }
  }
  if (!known) return { place: live, last: live, gone: false, mains: mainsOf(notes) }
  if (live === known.last && !known.gone) return known
  if (!own || known.gone) return { ...known, last: live, gone: false }

  const moved = PLACE.filter((field) => !sameValue(live[field], known.last[field]))
  return { place: withFields(known.place, live, moved), last: live, gone: false, mains: mainsOf(notes) }
}

/** Записи для раскладки по спискам: открытая — на своём месте, прочие — как есть. */
export function placed(notes: readonly Note[], held: HeldNote | null): Note[] {
  if (held === null) return [...notes]
  const { place, last, gone, mains } = held
  const own = withFields(last, place, PLACE)
  const list = notes.map((note) => {
    if (note.id === place.id) return own
    return place.main && note.main && !mains.has(note.id) ? withoutMain(note) : note
  })
  return gone ? [...list, own] : list
}

/** Запись для строки и карточки — живая, а не разложенная; у удалённой там — метка. */
export function liveOf(note: Note, held: HeldNote | null): Note {
  if (held === null || held.place.id !== note.id) return note
  return held.gone ? { ...held.last, deleted: true } : held.last
}

export function useHeldNote(read: NotesRead, id: string | null, typed: boolean): HeldNote | null {
  const [held, setHeld] = useState<HeldNote | null>(null)
  const next = read.notes === null ? held : holdNote(held, id, typed, { notes: read.notes, own: read.own })
  if (next !== held) setHeld(next)
  return next
}
