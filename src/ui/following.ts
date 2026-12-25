import { useEffect, useRef, useState } from 'react'
import { differs } from '../shared/ui/leave.ts'

/**
 * Форма, которая после «Сохранить» остаётся на экране: нетронутая идёт за
 * записью, набранное остаётся (Р-134).
 *
 * Поля держали значение с первого показа: запись поправили в другом окне, а в
 * поле — прежнее, и «Сохранить» вернуло бы его. Здесь форма помнит запись, с
 * которой её открыли, и берёт новую, пока в ней ничего не набрано:
 *
 *   const form = useFollowing(category, (each) => each.name)
 *   useUnsaved(form.dirty)
 *   db.putEdited(store, form.opened, …)  →  form.written(saved.record, form.draft)
 */
export type Followed<R, D> = {
  /** Что показывал экран, когда поля сверяли с ним в последний раз. */
  seen: R
  /** С чем форму открыли — это и есть `opened` у `db.putEdited`. */
  opened: R
  /** Поля, какими они встали. */
  start: D
  /** Поля сейчас. */
  draft: D
}

/** Запись — в поля. `shown` — какими поля стояли: нужно, когда показанное зависит от выбора в самой форме. */
type Read<R, D> = (record: R, shown?: D) => D

export function follow<R, D>(form: Followed<R, D>, live: R, read: Read<R, D>): Followed<R, D> {
  if (live === form.seen || differs(form.start, form.draft)) return form
  return opened(live, read(live, form.start))
}

function opened<R, D>(live: R, start: D): Followed<R, D> {
  return { seen: live, opened: live, start, draft: start }
}

/** `alive` — запись не удалена: за надгробием форма не идёт. */
export function useFollowing<R, D>(live: R, read: Read<R, D>, alive = true) {
  const [kept, setKept] = useState(() => opened(live, read(live)))
  const form = alive ? follow(kept, live, read) : kept
  if (form !== kept) setKept(form)

  const latest = useRef(live)
  useEffect(() => {
    latest.current = live
  })

  return {
    opened: form.opened,
    start: form.start,
    draft: form.draft,
    dirty: differs(form.start, form.draft),
    set: (draft: D) => setKept((now) => ({ ...now, draft })),
    /** Бросить набранное. */
    reset: () => setKept((now) => ({ ...now, draft: now.start })),
    /**
     * Записано: `record` — что лежит теперь, `sent` — отправленные поля. Экран
     * мог её ещё не перечитать — прежнее с него не берётся. Дописанное, пока
     * писалось, остаётся.
     */
    written: (record: R, sent: D) =>
      setKept((now) => {
        const start = read(record, sent)
        return { seen: latest.current, opened: record, start, draft: now.draft === sent ? start : now.draft }
      }),
  }
}
