import { useState } from 'react'
import type { DateStr } from '../shared/core/dates.ts'
import type { Cards } from './card.ts'

/**
 * Полночь ждёт набранного (Р-133).
 *
 * Формы, у которых день в ключе, новый день создаёт заново — и набранное
 * пропало бы молча. Пока внутри набрано и не записано, экран остаётся на дне,
 * который был; записали, стёрли, закрыли форму — встаёт новый:
 *
 *   const held = useHeldDay(useToday())
 *   <Card cards={held.inside}><Form key={held.day} … /></Card>   в форме — обычный useUnsaved
 *
 * Счёт — только того, что внутри `Card`: набранное в соседнем блоке день не держит.
 */
export function heldDay(shown: DateStr, today: DateStr, typed: boolean): DateStr {
  return typed ? shown : today
}

export type HeldDay = {
  /** День экрана: сегодня или, пока набрано, прежний. */
  day: DateStr
  /** Для `Card` вокруг форм. */
  inside: Pick<Cards, 'hold'>
  /** Перейти на новый день, бросив набранное; спросить — дело вызывающего. */
  release(): void
}

/** `on` — держать ли: экран с выбранным руками днём от полуночи и так не меняется. */
export function useHeldDay(today: DateStr, on = true): HeldDay {
  const [shown, setShown] = useState(today)
  const [typed, setTyped] = useState(0)
  // Объект — один на всю жизнь экрана: новый заставил бы формы сказать о себе заново.
  const [inside] = useState<HeldDay['inside']>(() => ({
    hold() {
      setTyped((count) => count + 1)
      return () => setTyped((count) => count - 1)
    },
  }))
  const day = heldDay(shown, today, on && typed > 0)
  if (day !== shown) setShown(day)
  return { day, inside, release: () => setShown(today) }
}
