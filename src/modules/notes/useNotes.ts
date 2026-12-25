import { useEffect, useState } from 'react'
import { db } from '../../app/core.ts'
import type { Note } from '../../app/model.ts'

/**
 * Прочитанное: записи и чья правка заставила их перечитать. `own` — этого окна;
 * соседнего окна, обмена и слияния — нет. По нему список решает, идти ли
 * открытой карточке за записью (`heldNote.ts`).
 */
export type NotesRead = { notes: Note[] | null; own: boolean }

/**
 * Все живые заметки. Перечитываются на любую запись в `notes` — своей рукой
 * или приехавшую синхронизацией. Null — ещё не прочитано.
 *
 * Все, а не только неразобранное: у замысла считаются его дела, в том
 * числе сделанные (Р-31). Удалённые — только по просьбе, `includeDeleted`:
 * они нужны счёту повторов (Р-116).
 */
export function useNotes({ includeDeleted = false }: { includeDeleted?: boolean } = {}): NotesRead & { error: string } {
  const [read, setRead] = useState<NotesRead>({ notes: null, own: false })
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true

    async function load(own: boolean) {
      try {
        const notes = await db.getAll('notes', { includeDeleted })
        if (alive) setRead({ notes, own })
      } catch (failure) {
        if (alive) setError(failure instanceof Error ? failure.message : 'Неизвестная ошибка')
      }
    }

    void load(false)
    const off = db.onChange((event) => {
      if (event.store === 'notes') void load(event.origin === 'local')
    })
    return () => {
      alive = false
      off()
    }
  }, [includeDeleted])

  return { ...read, error }
}
