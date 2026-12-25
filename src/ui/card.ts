import { createElement, useCallback, useContext, useState, type ReactNode } from 'react'
import { askToLeave } from '../shared/ui/leave.ts'
import { UnsavedInside } from '../shared/ui/useUnsaved.ts'

/**
 * Карточки списка и набранное в них (Р-132).
 *
 * Карточка раскрывается на месте (Р-30): адрес прежний, и ядро не узнаёт, что
 * её закрыла соседняя строка или что запись ушла в другой список — там React
 * создаёт карточку заново, и набранное пропадает молча. Просто `askToLeave`
 * не годится: он смотрит на весь экран и из-за мысли, набранной наверху,
 * спрашивал бы на каждое раскрытие чистой карточки.
 *
 * Поэтому у списка свой счёт набранного — тот же приём, что у блока `Fold`:
 *
 *   const cards = useCards(() => setOpenId(null))
 *   <Card cards={cards}><NoteCard … /></Card>       в карточке — обычный useUnsaved
 *   cards.ask(() => setOpenId(id))                   набрано — вопрос, нет — сразу
 */
export type Cards = {
  /** Форма в карточке: «у меня есть несохранённое». Вернёт — «больше нет». */
  hold(): () => void
  /**
   * Сделать `go`, спросив, если в карточке набрано. Звать до записи. `own` —
   * «кроме меня»: форма отправляет саму себя и о себе не спрашивает.
   */
  ask(go: () => void, own?: boolean): void
}

/** Счёт без React. `close` закрывает карточку: согласились уйти — набранного в ней больше нет. */
export function createCards(close: () => void, askFirst: (go: () => void) => void = askToLeave): Cards {
  let typed = 0
  return {
    hold() {
      typed += 1
      return () => {
        typed -= 1
      }
    },
    ask(go, own = false) {
      if (typed <= (own ? 1 : 0)) {
        go()
        return
      }
      askFirst(() => {
        close()
        go()
      })
    },
  }
}

/** Счёт набранного у списка, который держит открытую карточку. `close` — только через `set…`: берётся первый. */
export function useCards(close: () => void): Cards {
  const [cards] = useState(() => createCards(close))
  return cards
}

/**
 * Тот же счёт — ещё и состоянием экрана: набрано ли в карточке. Список, где
 * правка из другого окна переносит строку, держит её по нему на месте (Р-134).
 */
export function useTyped(cards: Cards): { cards: Cards; typed: boolean } {
  const [count, setCount] = useState(0)
  // Объект — один на всю жизнь экрана: новый заставил бы формы сказать о себе заново.
  const [counted] = useState<Cards>(() => ({
    hold() {
      const free = cards.hold()
      setCount((now) => now + 1)
      return () => {
        free()
        setCount((now) => now - 1)
      }
    },
    ask: cards.ask,
  }))
  return { cards: counted, typed: count > 0 }
}

/**
 * Место карточки: форма внутри говорит о набранном и списку, и блоку вокруг —
 * иначе свёртка блока перестала бы спрашивать. Счёт нужен один: тем же местом
 * держит день `useHeldDay` (Р-133).
 */
export function Card({ cards, children }: { cards: Pick<Cards, 'hold'>; children: ReactNode }) {
  const outer = useContext(UnsavedInside)
  const hold = useCallback(() => {
    const free = cards.hold()
    const freeOuter = outer?.()
    return () => {
      free()
      freeOuter?.()
    }
  }, [cards, outer])
  return createElement(UnsavedInside, { value: hold }, children)
}
