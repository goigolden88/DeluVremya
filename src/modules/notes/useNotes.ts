import { useEffect, useState } from 'react'
import { db } from '../../app/core.ts'
import type { Note } from '../../app/model.ts'

/**
 * Все живые заметки. Перечитываются на любую запись в `notes` — своей рукой
 * или приехавшую синхронизацией. Null — ещё не прочитано.
 *
 * Все, а не только неразобранное: у замысла считаются его дела, в том
 * числе сделанные (Р-31). Удалённые — только по просьбе, `includeDeleted`:
 * они нужны счёту повторов (Р-116).
 */
export function useNotes({ includeDeleted = false }: { includeDeleted?: boolean } = {}): {
  notes: Note[] | null
  error: string
} {
  const [notes, setNotes] = useState<Note[] | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true

    async function load() {
      try {
        const all = await db.getAll('notes', { includeDeleted })
        if (alive) setNotes(all)
      } catch (failure) {
        if (alive) setError(failure instanceof Error ? failure.message : 'Неизвестная ошибка')
      }
    }

    void load()
    const off = db.onChange((event) => {
      if (event.store === 'notes') void load()
    })
    return () => {
      alive = false
      off()
    }
  }, [includeDeleted])

  return { notes, error }
}
