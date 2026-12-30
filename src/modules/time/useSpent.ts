import { useMemo } from 'react'
import type { Period } from '../../shared/core/dates.ts'
import { minutesByThing } from './fromPlan.ts'
import { useBlocks } from './useBlocks.ts'

const NOTHING: ReadonlyMap<string, number> = new Map()

/**
 * Минуты, записанные из дел плана, по ссылке дела (Р-150); `period` — за эти дни, без
 * него — за всё время. Null — блоки ещё читаются. Не прочитались — пусто: о самой
 * ошибке говорят блоки учёта, а замыслы работают без времени.
 */
export function useSpent(period: Period | null = null): ReadonlyMap<string, number> | null {
  const { status, blocks } = useBlocks()
  const from = period?.from
  const to = period?.to
  return useMemo(() => {
    if (status === 'loading') return null
    if (status === 'failed') return NOTHING
    return minutesByThing(blocks, from === undefined || to === undefined ? null : { from, to })
  }, [status, blocks, from, to])
}
