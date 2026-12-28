import { useState, type Ref } from 'react'
import { db } from '../../app/core.ts'
import type { Note } from '../../app/model.ts'
import type { Edited, EditOptions } from '../../shared/core/edited.ts'
import { EditedNote } from '../../shared/ui/EditedNote.tsx'
import { useFollowing } from '../../ui/following.ts'
import { withText } from './inbox.ts'

function describe(error: unknown): string {
  return error instanceof Error ? error.message : 'Неизвестная ошибка'
}

/** Чем карточка пишет: у повтора вместе с ним правятся его пункты. */
export type NoteStore = {
  /** «Сохранить» — изменённое поверх свежей записи. */
  edit: (opened: Note, edited: Note, options: EditOptions<Note>) => Promise<Edited<Note>>
  /** Касание — своё поле поверх свежей записи; `null` — записи больше нет. */
  update: (id: string, change: (fresh: Note) => Note | null) => Promise<Note | null>
}

const NOTES: NoteStore = {
  edit: (opened, edited, options) => db.putEdited('notes', opened, edited, options),
  update: (id, change) => db.update('notes', id, change),
}

/**
 * Текст в карточке записи и касания рядом с ним (Р-135): заметка, пункт плана,
 * повтор, замысел. Не тронули — в поле живой текст, набрали — остаётся
 * набранное; «Сохранить» пишет один текст, касание — одно своё поле.
 *
 * Записи больше нет — отвечает форма: и «Сохранить», и касание. `onGone` —
 * «Оставить удалённой»: карточку закрыть.
 */
export function useNoteText(
  note: Note,
  { onError, onGone, store = NOTES }: { onError: (message: string) => void; onGone?: () => void; store?: NoteStore },
) {
  const form = useFollowing(note, (each) => each.text, !note.deleted)
  const [answer, setAnswer] = useState<Edited<Note> | null>(null)

  async function save(revive = false) {
    const edited = withText(form.opened, form.draft)
    if (edited === null) return
    setAnswer(null)
    try {
      const saved = await store.edit(form.opened, edited, {
        untouched: withText(form.opened, form.start) ?? form.opened,
        revive,
      })
      if (saved.kind !== 'gone') form.written(saved.record, form.draft)
      setAnswer(saved)
    } catch (failure) {
      onError(describe(failure))
    }
  }

  /** Записать касание. `null` — не записано: записи нет или ошибка. */
  async function touch(change: (fresh: Note) => Note | null): Promise<Note | null> {
    try {
      const next = await store.update(note.id, change)
      if (next === null) setAnswer({ kind: 'gone', was: undefined })
      return next
    } catch (failure) {
      onError(describe(failure))
      return null
    }
  }

  return {
    draft: form.draft,
    dirty: form.dirty,
    set: form.set,
    /** Есть что записать: набрано и не пусто. */
    ready: form.dirty && withText(form.opened, form.draft) !== null,
    answer,
    save,
    touch,
    close: () => {
      setAnswer(null)
      if (answer?.kind !== 'gone') return
      form.reset()
      onGone?.()
    },
  }
}

/** Поле, кнопка и ответ формы. */
export function NoteText({
  form,
  name,
  rows,
  label = 'Текст',
  field,
}: {
  form: ReturnType<typeof useNoteText>
  name: string
  rows: number
  label?: string
  /** Само поле — тому, кто ставит в него курсор. */
  field?: Ref<HTMLTextAreaElement>
}) {
  return (
    <>
      <label className="field">
        <span>{label}</span>
        <textarea
          ref={field ?? null}
          name={name}
          rows={rows}
          value={form.draft}
          onChange={(event) => form.set(event.target.value)}
        />
      </label>
      {form.ready && (
        <div className="form__actions">
          <button type="button" className="btn" onClick={() => void form.save()}>
            Сохранить текст
          </button>
        </div>
      )}
      <EditedNote
        result={form.answer}
        names={{ text: 'текст' }}
        onRevive={() => void form.save(true)}
        onClose={form.close}
      />
    </>
  )
}
