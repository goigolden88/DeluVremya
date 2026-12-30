import { useState } from 'react'
import type { Edited } from '../../shared/core/edited.ts'
import { EditedNote } from '../../shared/ui/EditedNote.tsx'
import { useUnsaved } from '../../shared/ui/useUnsaved.ts'
import { db } from '../../app/core.ts'
import type { Note } from '../../app/model.ts'
import { useSettled } from '../../ui/useSettled.ts'
import {
  DELETE_LIST,
  DROP_ITEMS,
  KEEP_ITEMS,
  KEEP_PLACED,
  LIST_TAKEN,
  listDeleteText,
  listKeptText,
  listStayText,
} from './labels.ts'
import { listName, renameList, type ListRemoval } from './list.ts'
import { useNoteText, type NoteStore } from './NoteText.tsx'

/** Название пишется, если его не занял другой список — по записям, какие лежат сейчас. */
const LISTS: NoteStore = {
  async edit(opened, edited, options) {
    let result = null as Edited<Note> | null
    await db.updateMany(
      'notes',
      (fresh) => {
        const renamed = renameList(fresh, opened, edited, options)
        result = renamed?.result ?? null
        return renamed?.records ?? []
      },
      { includeDeleted: true },
    )
    if (result === null) throw new Error(LIST_TAKEN)
    return result
  },
  update: (id, change) => db.update('notes', id, change),
}

/** «Править» на экране списка (Р-142): название и «Удалить список». */
export function ListEdit({
  list,
  removal,
  onRemove,
  onClose,
}: {
  /** Удалён в другом окне — с меткой: «Сохранить» так и ответит. */
  list: Note
  removal: ListRemoval
  /** Удалить; `drop` — какие пункты вместе со списком. */
  onRemove: (drop: readonly string[]) => void
  onClose: () => void
}) {
  const [error, setError] = useState('')
  const text = useNoteText(list, { onError: setError, onGone: onClose, store: LISTS })
  useUnsaved(text.dirty)
  /** Спрошено про открытые пункты: у `confirm` трёх ответов нет. */
  const [asking, setAsking] = useState(false)
  /** На место кнопки встаёт вопрос: второе касание двойного на него не отвечает. */
  const { settling, act } = useSettled()
  const kept = listKeptText(removal.kept, removal.open)
  /** Есть пункты замысла в работе или в плане: в неразобранное лягут не все — сказано, куда сколько. */
  const stay = listStayText(removal.stay)

  function remove() {
    if (removal.open > 0) void act(async () => setAsking(true))
    else if (window.confirm(listDeleteText(listName(list), 0))) onRemove([])
  }

  function answer(drop: readonly string[]) {
    if (!settling()) onRemove(drop)
  }

  return (
    <div className="form goal-form list-edit">
      <form
        className="list-edit__name"
        onSubmit={(event) => {
          event.preventDefault()
          setError('')
          void text.save()
        }}
      >
        <label className="field">
          <span>Название</span>
          <input
            name="list-title"
            value={text.draft}
            onChange={(event) => {
              setError('')
              text.set(event.target.value)
            }}
          />
        </label>
        {text.ready && (
          <div className="form__actions">
            <button type="submit" className="btn">
              Сохранить
            </button>
          </div>
        )}
      </form>
      {error && <p className="error">{error === LIST_TAKEN ? error : `Не записалось: ${error}`}</p>}
      <EditedNote
        result={text.answer}
        names={{ text: 'название' }}
        onRevive={() => {
          setError('')
          void text.save(true)
        }}
        onClose={text.close}
      />

      {asking ? (
        <div className="list-ask" role="group" aria-label={DELETE_LIST}>
          <p>{listDeleteText(listName(list), removal.open)}</p>
          {kept && <p className="muted">{kept}</p>}
          {stay && <p className="muted">{stay}</p>}
          <button type="button" className="btn btn--primary" onClick={() => answer([])}>
            {stay ? KEEP_PLACED : KEEP_ITEMS}
          </button>
          <button type="button" className="btn btn--danger" onClick={() => answer(removal.drop)}>
            {DROP_ITEMS}
          </button>
          <button type="button" className="btn" onClick={() => setAsking(false)}>
            Отмена
          </button>
        </div>
      ) : (
        !list.deleted && (
          <div className="row row--wrap">
            <button type="button" className="btn btn--danger" onClick={remove}>
              {DELETE_LIST}
            </button>
          </div>
        )
      )}
    </div>
  )
}
