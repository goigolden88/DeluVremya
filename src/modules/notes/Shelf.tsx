import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Fold } from '../../shared/ui/Fold.tsx'
import { firstLine, NEW_LABEL, shelfCount } from './labels.ts'
import { SHELF_SHOWN, type ShelfLine } from './shelves.ts'

/**
 * Полка «Заметок» (Р-144): строка — ссылка на экран замысла или списка, больше пяти —
 * под «Ещё N», «Новый» — рядом с заголовком. Свёрнута ли, помнит устройство.
 *
 * Ищут — полка раскрыта и показывает всё подошедшее: найденное не прячется (Р-78).
 */
export function Shelf({
  id,
  title,
  lines,
  total,
  searching,
  empty,
  link,
  newLabel,
  onNew,
  adding,
  form,
}: {
  /** Ключ свёртки: по нему помнит устройство. */
  id: string
  title: string
  /** Подошедшее под поиск, а без него — всё. */
  lines: readonly ShelfLine[]
  total: number
  searching: boolean
  /** Что сказать на пустой полке. */
  empty: string
  link: (id: string) => string
  /** «Новый замысел» — «Новый» для чтения с экрана. */
  newLabel: string
  onNew: () => void
  /** Раскрыта ли форма нового — у списков. */
  adding?: boolean
  form?: ReactNode
}) {
  const [all, setAll] = useState(false)
  const shown = searching || all ? lines : lines.slice(0, SHELF_SHOWN)
  const summary = shelfCount(lines.length, total, searching)

  const rows = (
    <>
      {lines.length === 0 ? (
        // Поиску хватает «0 из 10» у заголовка.
        total === 0 && <p className="muted">{empty}</p>
      ) : (
        <ul className="plain shelf__list">
          {shown.map(({ note, text }) => (
            <li key={note.id}>
              <Link className="shelf__row" to={link(note.id)} title={firstLine(note.text)}>
                <span className="shelf__main">
                  <span className="shelf__name">{firstLine(note.text)}</span>
                  <span className="shelf__text muted">{text}</span>
                </span>
                <span className="shelf__go muted" aria-hidden="true">
                  ›
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {shown.length < lines.length && (
        <button type="button" className="link-btn shelf__more" onClick={() => setAll(true)}>
          Ещё {lines.length - shown.length}
        </button>
      )}
    </>
  )

  if (searching) {
    return (
      <section className="block">
        <h2>
          {title} <span className="fold__summary">· {summary}</span>
        </h2>
        {rows}
      </section>
    )
  }

  return (
    <div className="shelf">
      {/* Форма внутри блока: раскрыли её у свёрнутой полки — раскрылась и полка. */}
      <Fold id={id} title={title} summary={summary} reveal={adding === true}>
        {form}
        {rows}
      </Fold>
      {/* После блока, а не в нём: заголовок ядра — одна кнопка свёртки. */}
      <button type="button" className="link-btn shelf__new" aria-label={newLabel} aria-expanded={adding} onClick={onNew}>
        {NEW_LABEL}
      </button>
    </div>
  )
}
