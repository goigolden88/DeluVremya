import { useState } from 'react'
import { db } from '../../app/core.ts'
import type { Sleep } from '../../app/model.ts'
import type { DateStr } from '../../shared/core/dates.ts'
import type { Edited } from '../../shared/core/edited.ts'
import { EditedNote } from '../../shared/ui/EditedNote.tsx'
import { useUnsaved } from '../../shared/ui/useUnsaved.ts'
import { Card, useCards } from '../../ui/card.ts'
import { useFollowing } from '../../ui/following.ts'
import { CLOCK_NAMES, daySleepLine, MARK_PROBLEMS, MARK_USUAL } from './labels.ts'
import {
  checkMark,
  CLOCK_TOGETHER,
  daySleep,
  markChange,
  openedSleep,
  usualChange,
  type MarkChange,
} from './sleep.ts'

function describe(error: unknown): string {
  return error instanceof Error ? error.message : 'Неизвестная ошибка'
}

/**
 * Подъём и отбой показанного дня рядом с итогом (Р-96): «Подъём 7:40 · отбой
 * 0:30». Без отметки — серым, с припиской, откуда время. Тап раскрывает
 * правку: «Сохранить» пишет отметку дня, «Как обычно» её снимает. Окно дня
 * и «неучтено» пересчитываются сами — `useSleep` перечитывает записи.
 *
 * Будущий день не отмечается: строка есть, кнопки нет.
 */
export function DaySleep({ records, day, today }: { records: Sleep[]; day: DateStr; today: DateStr }) {
  const [open, setOpen] = useState(false)
  const cards = useCards(() => setOpen(false))
  const entry = daySleep(records, day)
  const line = daySleepLine(entry)
  const className = entry.source === 'mark' ? 'day-sleep' : 'day-sleep day-sleep--usual'

  if (day > today) return <p className={`${className} muted`}>{line}</p>

  return (
    <div className={className}>
      <button
        type="button"
        className="plain-btn"
        aria-expanded={open}
        onClick={() => cards.ask(() => setOpen(!open))}
      >
        {line}
      </button>
      {/* Ключ — день, а не время дня: правка в другом окне стёрла бы набранное (Р-134). */}
      {open && (
        <Card cards={cards}>
          <MarkForm key={day} records={records} day={day} today={today} onDone={() => setOpen(false)} />
        </Card>
      )}
    </div>
  )
}

/**
 * Нетронутая форма идёт за записью дня, набранное остаётся; «Сохранить» пишет
 * поверх отметки, какая лежит сейчас (Р-134).
 */
function MarkForm({
  records,
  day,
  today,
  onDone,
}: {
  records: Sleep[]
  day: DateStr
  today: DateStr
  onDone: () => void
}) {
  const form = useFollowing(records, (live) => {
    const { wake, bed } = daySleep(live, day)
    return { wake, bed }
  })
  const { draft } = form
  useUnsaved(form.dirty)
  const [result, setResult] = useState<Edited<Sleep> | null>(null)
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)

  async function apply(change: MarkChange, revive = false) {
    setBusy(true)
    setProblem('')
    try {
      if (change.kind === 'put') {
        const { id } = change.record
        const opened = openedSleep(form.opened, records, id, form.start)
        const saved: Edited<Sleep> = opened
          ? await db.putEdited('sleep', opened, { ...opened, wake: draft.wake, bed: draft.bed }, { together: CLOCK_TOGETHER, revive })
          : { kind: 'saved', record: await db.put('sleep', change.record) }
        if (saved.kind !== 'saved') {
          if (saved.kind === 'over') {
            form.written([...records.filter((each) => each.id !== id), saved.record], draft)
          }
          setResult(saved)
          return
        }
      }
      if (change.kind === 'remove') await db.remove('sleep', change.id)
      onDone()
    } catch (failure) {
      setProblem(`Не записалось: ${describe(failure)}`)
    } finally {
      setBusy(false)
    }
  }

  function save(revive = false) {
    setResult(null)
    const found = checkMark(draft, day, today)
    if (found) {
      setProblem(MARK_PROBLEMS[found])
      return
    }
    void apply(markChange(records, draft, day), revive)
  }

  // noValidate: время проверяет `checkMark` и называет причину по-русски.
  return (
    <form
      className="form"
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        save()
      }}
    >
      <div className="row row--wrap">
        <label className="field">
          <span>Подъём</span>
          <input
            name="mark-wake"
            type="time"
            value={draft.wake}
            onChange={(event) => form.set({ ...draft, wake: event.target.value })}
          />
        </label>
        <label className="field">
          <span>Отбой</span>
          <input
            name="mark-bed"
            type="time"
            value={draft.bed}
            onChange={(event) => form.set({ ...draft, bed: event.target.value })}
          />
        </label>
      </div>
      <p className="muted">
        Только этот день: от его подъёма и отбоя считается неучтённое. Распорядок в «Настройках» не меняется.
      </p>
      {problem && <p className="error">{problem}</p>}
      <EditedNote
        result={result}
        names={CLOCK_NAMES}
        onRevive={() => save(true)}
        onClose={() => (result?.kind === 'over' && form.dirty ? setResult(null) : onDone())}
      />
      <div className="form__actions">
        <button type="submit" className="btn btn--primary" disabled={busy}>
          Сохранить
        </button>
        <button type="button" className="btn" disabled={busy} onClick={() => void apply(usualChange(records, day))}>
          {MARK_USUAL}
        </button>
      </div>
    </form>
  )
}
