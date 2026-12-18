import { useEffect, useState } from 'react'
import { db } from '../../app/core.ts'
import type { Partner, WorkEntry, WorkKind } from '../../app/model.ts'

export type Work = {
  status: 'loading' | 'ready' | 'failed'
  error: string
  /** Виды с надгробиями: у записи удалённого вида остаётся название. */
  kinds: WorkKind[]
  /** Напарники с надгробиями — так же. */
  partners: Partner[]
  /** Живые записи. */
  entries: WorkEntry[]
}

const STORES = new Set(['workKinds', 'partners', 'work'])

function describe(error: unknown): string {
  return error instanceof Error ? error.message : 'Неизвестная ошибка'
}

/**
 * Продуктивность из базы (Р-112). Перечитывается на любую запись в свои
 * хранилища — своей рукой или приехавшую синхронизацией.
 */
export function useWork(): Work {
  const [state, setState] = useState<Work>({ status: 'loading', error: '', kinds: [], partners: [], entries: [] })

  useEffect(() => {
    let alive = true

    async function load() {
      try {
        const [kinds, partners, entries] = await Promise.all([
          db.getAll('workKinds', { includeDeleted: true }),
          db.getAll('partners', { includeDeleted: true }),
          db.getAll('work'),
        ])
        if (alive) setState({ status: 'ready', error: '', kinds, partners, entries })
      } catch (failure) {
        if (alive) setState((previous) => ({ ...previous, status: 'failed', error: describe(failure) }))
      }
    }

    void load()
    const off = db.onChange((event) => {
      if (STORES.has(event.store)) void load()
    })
    return () => {
      alive = false
      off()
    }
  }, [])

  return state
}
