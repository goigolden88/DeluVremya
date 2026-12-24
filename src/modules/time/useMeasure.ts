import { useEffect, useState } from 'react'
import { NO_MEASURE, type MeasureSettings } from './measure.ts'
import { readMeasure, watchMeasure } from './measureStore.ts'

/** Замер этого устройства (Р-123). Null — ещё не прочитан; не прочитался — замера нет. */
export function useMeasure(): MeasureSettings | null {
  const [value, setValue] = useState<MeasureSettings | null>(null)

  useEffect(() => {
    let alive = true
    readMeasure()
      .catch(() => NO_MEASURE)
      .then((read) => {
        if (alive) setValue(read)
      })
    const off = watchMeasure(setValue)
    return () => {
      alive = false
      off()
    }
  }, [])

  return value
}
