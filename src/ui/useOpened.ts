import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'

/** Сколько кадров ждать строку: блок рисует её, когда прочтёт, свёрнут ли он. */
const WAIT_FRAMES = 60

/** Прокрутить к строке, когда она нарисована, — ещё двумя кадрами позже, уже с карточкой. */
function scrollToRow(id: string, left = WAIT_FRAMES): void {
  requestAnimationFrame(() => {
    if (document.getElementById(id) === null) {
      if (left > 0) scrollToRow(id, left - 1)
      return
    }
    requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: 'center' }))
  })
}

/**
 * `?open=<id>` в адресе экрана (Р-59, Р-144): раскрыть карточку записи и прокрутить к ней.
 *
 * Параметр снимается сразу: «назад» и перезагрузка его не повторяют. `ready` — записи
 * прочитаны; до того раскрывать нечего. `open` отдаёт id строки на странице; null —
 * карточка не здесь, и экран уже увёл к ней.
 */
export function useOpened(ready: boolean, open: (id: string) => string | null): void {
  const [params, setParams] = useSearchParams()
  const opened = params.get('open')
  const [target, setTarget] = useState<string | null>(null)
  /** Последний: экран даёт новый на каждом рисовании. */
  const go = useRef(open)
  useEffect(() => {
    go.current = open
  })

  useEffect(() => {
    if (!opened) return
    setTarget(opened)
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        next.delete('open')
        return next
      },
      { replace: true },
    )
  }, [opened, setParams])

  useEffect(() => {
    if (target === null || !ready) return
    setTarget(null)
    const row = go.current(target)
    if (row !== null) scrollToRow(row)
  }, [target, ready])
}
