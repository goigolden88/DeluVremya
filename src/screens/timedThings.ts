import { useMemo } from 'react'
import { db } from '../app/core.ts'
import type { Note } from '../app/model.ts'
import { toDateStr, type DateStr } from '../shared/core/dates.ts'
import { markDone, noteIdOf, noteRef } from '../modules/notes/inbox.ts'
import { spanEnd } from '../modules/notes/plan.ts'
import { patternIdOf, repeatRef } from '../modules/notes/repeat.ts'
import { useNotes } from '../modules/notes/useNotes.ts'
import { workKindRefIn } from '../modules/productivity/work.ts'
import type { DoneThing } from '../modules/time/fromPlan.ts'
import type { TimedThings } from '../modules/time/useTimedThing.ts'

/**
 * Пункт плана — общим видом, который понимает учёт времени (Р-119): сам пункт,
 * его повтор, а у дела из «Продуктивности» — вид работы (Р-129), оценка
 * и день, когда отмечено. Повтор главнее вида. У дела на период дня нет.
 */
export function doneThing(note: Note, today: DateStr): DoneThing {
  const patternId = patternIdOf(note)
  return {
    ref: noteRef(note.id),
    memory: patternId === null ? workKindRefIn(note.refs) : repeatRef(patternId),
    text: note.text,
    minutes: note.estMin ?? null,
    day: spanEnd(note) === null ? (note.doneOn ?? today) : null,
  }
}

/** Отметить ещё можно: пока шёл таймер, дело могли удалить, сделать замыслом, списком или повтором. */
function markable(note: Note): boolean {
  return !note.deleted && note.kind !== 'goal' && note.repeat === undefined
}

async function noteOf(ref: string): Promise<Note | null> {
  const id = noteIdOf(ref)
  return id === null ? null : ((await db.get('notes', id)) ?? null)
}

const read: TimedThings['read'] = async (ref) => {
  const note = await noteOf(ref)
  return (
    note && {
      thing: doneThing(note, toDateStr(new Date())),
      open: markable(note) && note.status === 'open',
      stamp: note.updatedAt,
    }
  )
}

const finish: TimedThings['finish'] = async (ref) => {
  const before = await noteOf(ref)
  if (before === null || !markable(before)) return { mark: 'gone', stamp: before?.updatedAt ?? null, undo: null }
  /** Каким дело было до отметки. Пусто — отметили раньше и не здесь. */
  const was: Note[] = []
  const after = await db.update('notes', before.id, (fresh) => {
    if (!markable(fresh) || fresh.status === 'done') return null
    was.push(fresh)
    return markDone(fresh, toDateStr(new Date()))
  })
  if (after === null || !markable(after)) {
    return { mark: 'gone', stamp: (await noteOf(ref))?.updatedAt ?? null, undo: null }
  }
  const [back] = was
  if (back === undefined) return { mark: 'already', stamp: after.updatedAt, undo: null }
  return {
    mark: 'marked',
    stamp: after.updatedAt,
    // Прежняя целиком — с местом в плане и в списке; тронутую с тех пор не трогаем.
    undo: async () => {
      await db.update('notes', after.id, (fresh) => (fresh.updatedAt === after.updatedAt ? back : null))
    },
  }
}

/** Дела для таймера (Р-149): модуль времени про заметки не знает, их подводит экран. */
export function useTimedThings(): TimedThings {
  // Вместе с удалёнными: строка таймера называет и дело, которого в плане уже нет.
  const { notes } = useNotes({ includeDeleted: true })
  return useMemo(
    () => ({
      nameOf: (ref) => notes?.find((note) => noteRef(note.id) === ref)?.text ?? null,
      read,
      finish,
    }),
    [notes],
  )
}
