import { useRef, useState } from 'react'

/**
 * Сколько после действия не слушать касаний, мс: на месте нажатой кнопки встаёт
 * другая — «Отменить», соседнее дело, — и второе касание двойного досталось бы ей.
 */
export const SETTLE_MS = 500

export type Settled = {
  /** Действие идёт или только что закончилось. */
  settling: () => boolean
  /** Сделать `action`, если не идёт прошлое. Ошибки ловит сам `action`. */
  act: (action: () => Promise<void>) => Promise<void>
}

/** Защита от второго касания двойного — одна на блок экрана. */
export function useSettled(): Settled {
  const busy = useRef(false)
  const settledAt = useRef(Number.NEGATIVE_INFINITY)
  const [settled] = useState<Settled>(() => {
    const settling = () => busy.current || performance.now() - settledAt.current < SETTLE_MS
    return {
      settling,
      async act(action) {
        if (settling()) return
        busy.current = true
        try {
          await action()
        } finally {
          busy.current = false
          settledAt.current = performance.now()
        }
      },
    }
  })
  return settled
}
