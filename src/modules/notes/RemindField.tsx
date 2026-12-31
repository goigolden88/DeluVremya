import { useState } from 'react'
import { Link } from 'react-router-dom'
import { isQuiet } from '../../shared/bell.ts'
import { toDateStr } from '../../shared/core/dates.ts'
import type { Note } from '../../app/model.ts'
import { useTaskReminds, type TaskReminds } from '../../ui/reminds.ts'
import { crowdedText, NO_REMIND, REMIND_LABEL } from './labels.ts'
import { crowdedDay, isPastHour, parseRemindAt } from './remind.ts'
import { useNotes } from './useNotes.ts'

/** Почему в этот час не придёт. Включено — сказать нечего. */
const SILENT: Record<Exclude<TaskReminds['state'], 'on'>, string> = {
  off: 'Напоминания на этом устройстве выключены.',
  browser: 'Напоминания включены, но не в выбранный час.',
  muted: 'Напоминания о делах на этом устройстве выключены.',
}

/**
 * «Напомнить в …» у пункта плана и повтора (Р-154): час любой, «Убрать час» — без
 * него. Час выбран — под полем сказано, если он не придёт или придёт позже.
 */
export function RemindField({
  name,
  note,
  time,
  onPick,
}: {
  name: string
  note: Note
  /** Час дела; у нетронутого пункта повтора — час повтора. */
  time: string | null
  onPick: (time: string | null) => void
}) {
  /** Пока в поле набирают, показано набранное: запись отвечает позже и сбила бы ввод. */
  const [draft, setDraft] = useState<string | null>(null)

  return (
    <>
      <label className="field">
        <span>{REMIND_LABEL}</span>
        <input
          type="time"
          name={name}
          value={draft ?? time ?? ''}
          onChange={(event) => {
            const value = event.target.value
            setDraft(value)
            // «Очистить» в поле телефона — то же, что «Убрать час».
            const picked = parseRemindAt(value)
            if (picked !== null || time !== null) onPick(picked)
          }}
          onBlur={() => setDraft(null)}
        />
      </label>
      {time !== null && (
        <>
          <RemindNotes note={note} time={time} />
          <button
            type="button"
            className="link-btn remind-clear"
            onClick={() => {
              setDraft(null)
              onPick(null)
            }}
          >
            {NO_REMIND}
          </button>
        </>
      )}
    </>
  )
}

/** Что с этим часом не так — словами; всё в порядке — ничего. */
function RemindNotes({ note, time }: { note: Note; time: string }) {
  const reminds = useTaskReminds()
  const { notes } = useNotes({ includeDeleted: true })
  const now = new Date()
  const crowded = notes === null ? null : crowdedDay(notes, note, now)

  return (
    <>
      {reminds !== null && reminds.state !== 'on' && (
        <p className="muted remind-off">
          {SILENT[reminds.state]} <Link to="/settings?open=reminders">«Настройки» → «Напоминания»</Link>
        </p>
      )}
      {isPastHour(note, time, now) && <p className="muted">Сегодня этот час уже прошёл — не напомнит.</p>}
      {reminds?.quiet && isQuiet(Number(time.slice(0, 2)), reminds.quiet) && (
        <p className="muted">Это тихие часы: напоминание придёт, когда они кончатся, — в {reminds.quiet.to}:00.</p>
      )}
      {crowded !== null && <p className="muted">{crowdedText(crowded, toDateStr(now))}</p>}
    </>
  )
}
