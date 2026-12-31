import { useState, type ReactNode } from 'react'
import type { DateStr } from '../../shared/core/dates.ts'
import type { Note } from '../../app/model.ts'
import { useCards, useTyped } from '../../ui/card.ts'
import { goalPick } from './goal.ts'
import { liveOf, placed, useHeldNote } from './heldNote.ts'
import { goalsOf } from './inbox.ts'
import { listPick, tripOf } from './list.ts'
import { patternOf } from './repeat.ts'
import type { NotesRead } from './useNotes.ts'

/**
 * Строки дел и открытая карточка — одни у плана дня и у будущего дня (Р-155):
 * какая карточка открыта, набрано ли в ней, что передать `PlanRow`.
 *
 * `previous` — подсказка у кнопок оценки в карточке открытого дела (Р-151).
 */
export function usePlanRows(read: NotesRead, today: DateStr, previous?: (note: Note) => ReactNode) {
  const [openId, setOpenId] = useState<string | null>(null)
  /** Набранное в открытой карточке: то, что её закроет или перенесёт, спрашивает до записи (Р-132). */
  const { cards, typed } = useTyped(useCards(() => setOpenId(null)))
  /** Открытая карточка: правка из соседнего окна её с места не сдвигает (Р-135). */
  const held = useHeldNote(read, openId, typed)
  const [error, setError] = useState('')

  const all = read.notes ?? []
  const goals = goalsOf(all)
  /** Строка показывает живую запись, а не разложенную по спискам. */
  const live = (note: Note) => liveOf(note, held)

  /** Только у открытого; открытая карточка держит на месте и сделанное, и удалённое в другом окне. */
  const ifOpen = (note: Note, show: ((note: Note) => ReactNode) | undefined) => {
    const each = live(note)
    return each.status === 'open' && !each.deleted ? show?.(each) : undefined
  }

  const row = (note: Note) => ({
    previous: ifOpen(note, previous),
    note: live(note),
    today,
    open: openId === note.id,
    cards,
    onToggle: () => cards.ask(() => setOpenId(openId === note.id ? null : note.id)),
    onClose: () => setOpenId(null),
    onError: setError,
    pattern: patternOf(note, all),
    pick: goalPick(live(note), goals, all),
    lists: listPick(live(note), all),
    trip: tripOf(note, all),
  })

  return {
    openId,
    cards,
    /** По ним строки и встают: открытая — на своём месте (Р-135). */
    laid: placed(all, held),
    live,
    ifOpen,
    row,
    error,
    setError,
  }
}
