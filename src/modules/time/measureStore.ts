/**
 * Неделя-замер в настройках устройства (Р-123): чтение и запись. Без React:
 * `readMeasure` зовёт и работник — через `notify.ts`.
 */

import { db } from '../../app/core.ts'
import { MEASURE_KEY, MEASURE_REMIND_KEY, parseMeasure, type MeasureSettings } from './measure.ts'

type Listener = (settings: MeasureSettings) => void

/**
 * Настройки не объявляют о записи, как хранилища записей, а замер виден сразу
 * в нескольких местах «Сегодня», и за ним следует план звонков (Р-118).
 */
const listeners = new Set<Listener>()

/** Слушать записи замера. Возвращает отписку. */
export function watchMeasure(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export async function readMeasure(): Promise<MeasureSettings> {
  const [week, remindOnly] = await Promise.all([
    db.settings.get<unknown>(MEASURE_KEY),
    db.settings.get<unknown>(MEASURE_REMIND_KEY),
  ])
  return parseMeasure(week, remindOnly)
}

export async function saveMeasure({ from, last, remindOnly }: MeasureSettings): Promise<void> {
  await db.settings.set(MEASURE_KEY, { from, last })
  await db.settings.set(MEASURE_REMIND_KEY, remindOnly)
  const saved = await readMeasure()
  for (const listener of listeners) listener(saved)
}
