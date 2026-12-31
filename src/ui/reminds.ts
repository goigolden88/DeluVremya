import { createContext, useContext, useEffect, useState } from 'react'

/**
 * Придёт ли на этом устройстве напоминание о деле в его час (Р-154).
 * `off` — напоминания не включены; `browser` — включены, но не в выбранный час;
 * `muted` — снят выключатель дел; `on` — придёт.
 */
export type TaskReminds = {
  state: 'off' | 'browser' | 'muted' | 'on'
  /** Тихие часы устройства: внутри них не звонят. */
  quiet: { from: number; to: number } | null
}

/**
 * Карточка дела о `notify.ts` не знает: ответ даёт `app.tsx`. Контекстом, а не
 * пропсами: карточка открывается с пяти экранов.
 */
export const TaskRemindsContext = createContext<() => Promise<TaskReminds>>(() =>
  Promise.resolve({ state: 'off', quiet: null }),
)

/** Null — ещё не прочитано. Читается, когда открыта карточка: включают в «Настройках», на другом экране. */
export function useTaskReminds(): TaskReminds | null {
  const read = useContext(TaskRemindsContext)
  const [reminds, setReminds] = useState<TaskReminds | null>(null)
  useEffect(() => {
    let alive = true
    void read()
      .catch((): TaskReminds => ({ state: 'off', quiet: null }))
      .then((value) => {
        if (alive) setReminds(value)
      })
    return () => {
      alive = false
    }
  }, [read])
  return reminds
}
