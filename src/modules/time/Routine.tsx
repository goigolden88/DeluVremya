import { useState } from 'react'
import { db } from '../../app/core.ts'
import type { Sleep } from '../../app/model.ts'
import type { DateStr } from '../../shared/core/dates.ts'
import type { Edited } from '../../shared/core/edited.ts'
import { EditedNote } from '../../shared/ui/EditedNote.tsx'
import { Fold } from '../../shared/ui/Fold.tsx'
import { useUnsaved } from '../../shared/ui/useUnsaved.ts'
import { Card } from '../../ui/card.ts'
import { useFollowing } from '../../ui/following.ts'
import { useHeldDay } from '../../ui/heldDay.ts'
import { CLOCK_NAMES, NO_ROUTINE, ROUTINE_PROBLEMS, routineLine, routineSavedLine, windowText } from './labels.ts'
import {
  checkRoutine,
  CLOCK_TOGETHER,
  dayWindow,
  nextRoutine,
  openedSleep,
  routineDraft,
  routineFrom,
  routineId,
  routineOn,
} from './sleep.ts'
import { useSleep } from './useSleep.ts'

function describe(error: unknown): string {
  return error instanceof Error ? error.message : 'Неизвестная ошибка'
}

/**
 * «Распорядок» в «Настройках» (Р-94): подъём и отбой — окно дня учёта.
 * Сохранение — распорядок с выбранного дня, сегодня или прошлого (Р-99);
 * тот же день — та же запись.
 * У свёрнутого — распорядок на сегодня или что действует окно по умолчанию.
 */
export function RoutineSettings({ today }: { today: DateStr }) {
  const data = useSleep()
  const held = useHeldDay(today)
  const routine =data.status === 'ready' ? routineOn(data.records, today) : null
  const summary =
    data.status !== 'ready' ? undefined : routine ? routineLine(routine) : NO_ROUTINE

  return (
    <Fold id="settings:routine" title="Распорядок" summary={summary} folded>
      {data.status === 'failed' && <p className="error">Распорядок не прочитался: {data.error}</p>}
      {/* Ключ — день: после полуночи форма встаёт заново, уже на новый день.
          Набрано и не записано — ждёт (Р-133). */}
      {data.status === 'ready' && (
        <Card cards={held.inside}>
          <RoutineForm key={held.day} today={today} records={data.records} />
        </Card>
      )}
    </Fold>
  )
}

/**
 * Нетронутая форма показывает распорядок, действующий сейчас, а не при открытии
 * экрана; набранное остаётся. Правит она запись выбранного дня — ту, что уже
 * лежит, — и только изменённое (Р-134).
 */
function RoutineForm({ today, records }: { today: DateStr; records: Sleep[] }) {
  const form = useFollowing(records, (live, shown?: Pick<Sleep, 'wake' | 'bed'> & { since: DateStr }) => {
    const day = shown?.since ?? today
    return { ...routineDraft(live, day), since: day }
  })
  // Смена дня не подставляет в форму время того дня: форма держит введённое (Р-99).
  const { draft } = form
  const { since } = draft
  useUnsaved(form.dirty)
  const [result, setResult] = useState<Edited<Sleep> | null>(null)
  const [note, setNote] = useState('')
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)

  async function save(revive = false) {
    setResult(null)
    const found = checkRoutine(draft, since, today)
    if (found) {
      setProblem(ROUTINE_PROBLEMS[found])
      return
    }
    const next = nextRoutine(records, since)?.since ?? null
    setBusy(true)
    setProblem('')
    setNote('')
    try {
      const opened = openedSleep(form.opened, records, routineId(since), routineDraft(form.opened, since))
      const saved: Edited<Sleep> = opened
        ? await db.putEdited('sleep', opened, { ...opened, wake: draft.wake, bed: draft.bed }, { together: CLOCK_TOGETHER, revive })
        : { kind: 'saved', record: await db.put('sleep', routineFrom(draft, since)) }
      setResult(saved)
      if (saved.kind === 'gone') return
      // Записанное отпускает новый день (Р-133), и форма встаёт заново по записям
      // экрана — к этому мигу `useSleep` должен их перечитать, иначе в полях
      // оказалось бы прежнее время. Его чтение началось раньше этого.
      await db.getAll('sleep')
      form.written([...records.filter((each) => each.id !== saved.record.id), saved.record], draft)
      setNote(routineSavedLine(since, dayWindow([saved.record], since), next))
    } catch (failure) {
      setProblem(`Не записалось: ${describe(failure)}`)
    } finally {
      setBusy(false)
    }
  }

  // noValidate: время проверяет `checkSleep` и называет причину по-русски.
  return (
    <form
      className="form"
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      <div className="row row--wrap">
        <label className="field">
          <span>Подъём</span>
          <input
            name="routine-wake"
            type="time"
            value={draft.wake}
            onChange={(event) => form.set({ ...draft, wake: event.target.value })}
          />
        </label>
        <label className="field">
          <span>Отбой</span>
          <input
            name="routine-bed"
            type="time"
            value={draft.bed}
            onChange={(event) => form.set({ ...draft, bed: event.target.value })}
          />
        </label>
        <label className="field">
          <span>С какого дня</span>
          <input
            name="routine-since"
            type="date"
            max={today}
            value={since}
            onChange={(event) => form.set({ ...draft, since: event.target.value })}
          />
        </label>
      </div>
      <p className="muted">
        Окно дня — с подъёма до отбоя: от него считаются неучтённое и остаток дня в плане. Отбой раньше
        подъёма по часам — после полуночи. Сегодня окно {windowText(dayWindow(records, today))}.
      </p>
      <p className="muted">
        Распорядок действует с выбранного дня до следующего распорядка, если тот есть; дни раньше остаются со
        своим, отметки дней важнее. С прошлого дня пересчитаются «неучтено» прошлых дней, доли «от всего» и
        сон за ночь. Распорядок общий для всех устройств — уезжает с синхронизацией.
      </p>
      {problem && <p className="error">{problem}</p>}
      <EditedNote
        result={result}
        names={CLOCK_NAMES}
        onRevive={() => void save(true)}
        onClose={() => {
          setResult(null)
          if (result?.kind === 'gone') form.reset()
        }}
      />
      {note && <p className="muted">{note}</p>}
      <div className="form__actions">
        <button type="submit" className="btn btn--primary" disabled={busy}>
          Сохранить
        </button>
      </div>
    </form>
  )
}
