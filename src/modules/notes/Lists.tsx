import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import type { DateStr } from '../../shared/core/dates.ts'
import { Fold } from '../../shared/ui/Fold.tsx'
import { differs } from '../../shared/ui/leave.ts'
import { useUnsaved } from '../../shared/ui/useUnsaved.ts'
import { db } from '../../app/core.ts'
import type { Note } from '../../app/model.ts'
import { useSettled } from '../../ui/useSettled.ts'
import { listLink } from './inbox.ts'
import { LISTS_TITLE, NEW_LIST } from './labels.ts'
import { listName, listNamed, listsOf, newList } from './list.ts'

function describe(error: unknown): string {
  return error instanceof Error ? error.message : 'Неизвестная ошибка'
}

/**
 * «Новый список» — название и сразу его экран; такой уже есть — открывается он,
 * второй не заводится (Р-141). Общее для «Сегодня» и полки «Заметок» (Р-144).
 */
export function useNewList(today: DateStr) {
  const navigate = useNavigate()
  const [adding, setAdding] = useState(false)
  /** Второе касание чипа поле только прячет: набранное в нём остаётся. */
  const [name, setName] = useState('')
  useUnsaved(adding && differs('', name))
  const [error, setError] = useState('')
  const { act } = useSettled()

  /**
   * Куда перейти. Не сразу после записи: своё поле к этому времени уже пусто, а о
   * набранном в чужих формах переход спросит сам — `leaveQuietly` потерял бы его молча.
   */
  const [target, setTarget] = useState<string | null>(null)
  useEffect(() => {
    if (target === null) return
    setTarget(null)
    void navigate(listLink(target))
  }, [target, navigate])

  const create = () =>
    act(async () => {
      setError('')
      try {
        const draft = newList(name, today)
        if (draft === null) return
        // Из базы, а не с экрана: список могли завести в другом окне.
        const list = listNamed(draft.text, await db.getAll('notes')) ?? (await db.put('notes', draft))
        setName('')
        setAdding(false)
        setTarget(list.id)
      } catch (failure) {
        setError(describe(failure))
      }
    })

  const form = (
    <>
      {adding && (
        <form
          className="row list-new"
          onSubmit={(event) => {
            event.preventDefault()
            void create()
          }}
        >
          <input
            name="list-name"
            aria-label="Название списка"
            placeholder="Покупки"
            autoFocus
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <button type="submit" className="btn" disabled={!name.trim()}>
            Создать
          </button>
        </form>
      )}
      {error && <p className="error">Не записалось: {error}</p>}
    </>
  )
  return { adding, toggle: () => setAdding(!adding), form }
}

/** «Списки» на «Сегодня» (Р-141): чип — вход на экран списка, число — сколько осталось. */
export function Lists({ notes, today }: { notes: readonly Note[]; today: DateStr }) {
  const { adding, toggle, form } = useNewList(today)
  const lists = listsOf(notes)
  return (
    <Fold id="today:lists" title={LISTS_TITLE} summary={lists.length || undefined}>
      <div className="chips list-chips">
        {lists.map(({ list, open }) => (
          <Link key={list.id} className="chip list-chip" to={listLink(list.id)} title={listName(list)}>
            <span className="list-chip__name">{listName(list)}</span>
            {open > 0 && <span className="list-chip__count"> · {open}</span>}
          </Link>
        ))}
        <button type="button" className="chip" aria-expanded={adding} onClick={toggle}>
          {NEW_LIST}
        </button>
      </div>
      {form}
    </Fold>
  )
}
