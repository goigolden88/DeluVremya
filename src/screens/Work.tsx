import { db } from '../app/core.ts'
import type { DateStr } from '../shared/core/dates.ts'
import { MAX_ESTIMATE, planNote, withEstimate } from '../modules/notes/plan.ts'
import type { FinishedWork } from '../modules/productivity/work.ts'
import { Productivity } from '../modules/productivity/Productivity.tsx'
import { isMinutes } from '../modules/time/categories.ts'
import { DoneToTime } from '../modules/time/DoneToTime.tsx'

/** Дело в план на сегодня, с оценкой и видом работы (Р-129); вернувшееся — «Отменить». */
async function planWork(text: string, minutes: number, today: DateStr, kindRef: string): Promise<() => Promise<void>> {
  const note = planNote(text, today, today)
  if (!note) throw new Error('У дела нет текста')
  await db.put('notes', { ...withEstimate(note, minutes), refs: [kindRef] })
  return async () => {
    await db.remove('notes', note.id)
  }
}

/** Законченная работа — в учёт: та же строка, что под отмеченным делом (Р-119). Категорию помнит вид работы. */
function WorkToTime({ work, onClose }: { work: FinishedWork; onClose: () => void }) {
  if (!isMinutes(work.minutes)) return <p className="muted">Дольше суток — одним блоком в учёт не запишется.</p>
  return (
    <DoneToTime
      thing={{ ref: work.ref, memory: work.kindRef, text: work.text, minutes: work.minutes, day: work.day }}
      done
      title={`Записать и в учёт: ${work.text}`}
      onClose={onClose}
    />
  )
}

/**
 * Экран «Продуктивность» `#/productivity`. Здесь встречаются три модуля
 * (Р-124): прогноз продуктивности уходит делом в план — заметки, законченная
 * запись — блоком в учёт времени. Друг о друге они не знают.
 */
export function Work() {
  return (
    <Productivity
      plan={planWork}
      planLimit={MAX_ESTIMATE}
      account={(work, onClose) => <WorkToTime key={work.ref} work={work} onClose={onClose} />}
    />
  )
}
