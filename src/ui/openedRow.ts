/**
 * Строка с открытой формой не уходит из списка сама (Р-134).
 *
 * Форма стоит в строке, и запись, удалённая или перенесённая в другом окне,
 * уносила её вместе с набранным — раньше, чем форма успевала спросить. Поэтому
 * открытую запись помнит список, а не ищет среди живых:
 *
 *   const [open, setOpen] = useState<OpenedRow<TimeBlock> | null>(null)
 *   withOpened(blocks, open ? [open] : []).map((block, at) => …)
 */
export type OpenedRow<T> = {
  /** Запись, какой её открыли. */
  record: T
  /** Каким по счёту она стояла. */
  at: number
}

/** Строки списка; открытая, которой среди них уже нет, — на прежнем месте. */
export function withOpened<T extends { id: string }>(rows: readonly T[], opened: readonly OpenedRow<T>[]): T[] {
  const list = [...rows]
  for (const { record, at } of opened) {
    if (!list.some((each) => each.id === record.id)) list.splice(at, 0, record)
  }
  return list
}
