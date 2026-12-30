import { useCallback, useEffect, useState } from 'react'
import { db } from '../../app/core.ts'
import type { TimeBlock } from '../../app/model.ts'
import { blockFromTimer, parseTimer, TIMER_KEY, withBlockId, type RunningTimer } from './timer.ts'

export type Timer = {
  /** Прочитано ли из настроек. До этого не показывается ничего. */
  known: boolean
  timer: RunningTimer | null
  error: string
  /**
   * Перечитать настройку и показать её: перед стартом и перед записью решает
   * она, а не то, что нарисовано, — таймер могли остановить в другом окне (Р-149).
   */
  fresh: () => Promise<RunningTimer | null>
  /** Поставить таймер — новый или прежний, после «Отменить». Идёт ли другой, проверяет вызывающий. */
  set: (next: RunningTimer) => Promise<void>
  /**
   * Записать блок. Сначала id в настройку, потом блок: обрыв до сброса не даст
   * второго (Р-114). Сбросить таймер — дело вызывающего, последним шагом.
   */
  record: (running: RunningTimer, minutes: number) => Promise<{ timer: RunningTimer; block: TimeBlock }>
  clear: () => Promise<void>
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : 'Неизвестная ошибка'
}

/**
 * Идущий таймер этого устройства (Р-18). Лежит в `settings`, поэтому
 * переживает закрытие приложения, а на другое устройство не уезжает.
 *
 * Настройки не объявляют о записи, как хранилища записей, поэтому при возврате
 * из фона таймер перечитывается. На экране хук один: два друг о друге не узнали
 * бы, — зовёт его экран и отдаёт блокам.
 */
export function useTimer(): Timer {
  const [timer, setTimer] = useState<RunningTimer | null>(null)
  const [known, setKnown] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true

    async function read() {
      try {
        const value = parseTimer(await db.settings.get<unknown>(TIMER_KEY))
        if (alive) setTimer(value)
      } catch (failure) {
        if (alive) setError(describe(failure))
      } finally {
        if (alive) setKnown(true)
      }
    }

    function onVisible() {
      if (document.visibilityState === 'visible') void read()
    }

    void read()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      alive = false
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])

  const fresh = useCallback(async () => {
    const value = parseTimer(await db.settings.get<unknown>(TIMER_KEY))
    setTimer(value)
    return value
  }, [])

  const set = useCallback(async (next: RunningTimer) => {
    await db.settings.set(TIMER_KEY, next)
    setTimer(next)
  }, [])

  const record = useCallback(
    async (running: RunningTimer, minutes: number) => {
      const claimed = withBlockId(running)
      if (claimed !== running) await set(claimed)
      return { timer: claimed, block: await db.put('time', blockFromTimer(claimed, minutes)) }
    },
    [set],
  )

  const clear = useCallback(async () => {
    await db.settings.remove(TIMER_KEY)
    setTimer(null)
  }, [])

  return { known, timer, error, fresh, set, record, clear }
}
