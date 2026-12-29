import { useState } from 'react'
import type { DateStr } from '../../shared/core/dates.ts'
import { differs } from '../../shared/ui/leave.ts'
import { useUnsaved } from '../../shared/ui/useUnsaved.ts'
import { db } from '../../app/core.ts'
import type { Note } from '../../app/model.ts'
import { useSettled } from '../../ui/useSettled.ts'
import { captureNote, DEFAULT_KIND, withKind } from './inbox.ts'
import { QUICK_TITLE, quickLine } from './labels.ts'
import { answerStands } from './review.ts'
import { useNotes } from './useNotes.ts'

function describe(error: unknown): string {
  return error instanceof Error ? error.message : 'Неизвестная ошибка'
}

/**
 * «Записать» на «Сегодня» (Р-140): мысль или дело одним полем, не уходя
 * на «Заметки». Записывается дело (Р-13), «Это мысль» — вторым касанием.
 * «Отменить» убирает запись. Отклик стоит, пока запись та же, какой он её
 * оставил: поставили её в план или поправили — отменять уже нечего.
 */
export function QuickNote({ today }: { today: DateStr }) {
  // Вместе с удалёнными: нет записи в списке — значит, её ещё не перечитали.
  const { notes } = useNotes({ includeDeleted: true })
  const [text, setText] = useState('')
  useUnsaved(differs('', text))
  const [saved, setSaved] = useState<Note | null>(null)
  const [error, setError] = useState('')
  const { act } = useSettled()

  const lying = notes?.find((note) => note.id === saved?.id)
  const reply = saved !== null && (lying === undefined || answerStands(saved, lying)) ? saved : null

  const write = (action: () => Promise<void>) =>
    act(async () => {
      setError('')
      try {
        await action()
      } catch (failure) {
        setError(describe(failure))
      }
    })

  const save = () =>
    write(async () => {
      const draft = captureNote(text, today, DEFAULT_KIND)
      if (draft === null) return
      setSaved(await db.put('notes', draft))
      // Дописанное, пока писалось, остаётся.
      setText((now) => (now === text ? '' : now))
    })

  const toThought = (last: Note) =>
    write(async () => {
      const next = await db.update('notes', last.id, (fresh) =>
        answerStands(last, fresh) ? withKind(fresh, 'thought') : null,
      )
      setSaved(next?.kind === 'thought' ? next : null)
    })

  const undo = (last: Note) =>
    write(async () => {
      if (answerStands(last, await db.get('notes', last.id))) await db.remove('notes', last.id)
      setSaved(null)
    })

  return (
    <section className="block quick">
      <h2>{QUICK_TITLE}</h2>
      <form
        className="row"
        onSubmit={(event) => {
          event.preventDefault()
          void save()
        }}
      >
        <input
          name="quick-text"
          aria-label="Что записать"
          placeholder="Мысль или дело"
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <button type="submit" className="btn" disabled={!text.trim()}>
          Записать
        </button>
      </form>
      {reply && (
        <p className="added goal-reply">
          <span>{quickLine(reply.kind)}</span>
          {reply.kind === 'task' && (
            <button type="button" className="link-btn" onClick={() => void toThought(reply)}>
              Это мысль
            </button>
          )}
          <button type="button" className="link-btn" onClick={() => void undo(reply)}>
            Отменить
          </button>
        </p>
      )}
      {error && <p className="error">Не записалось: {error}</p>}
    </section>
  )
}
