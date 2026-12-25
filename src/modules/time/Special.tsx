import { useState } from 'react'
import { Link } from 'react-router-dom'
import { db } from '../../app/core.ts'
import type { SpecialDays } from '../../app/model.ts'
import type { DateStr } from '../../shared/core/dates.ts'
import type { Edited } from '../../shared/core/edited.ts'
import { EditedNote } from '../../shared/ui/EditedNote.tsx'
import { differs } from '../../shared/ui/leave.ts'
import { useUnsaved } from '../../shared/ui/useUnsaved.ts'
import { Card, useCards } from '../../ui/card.ts'
import {
  checkSpecial,
  datesText,
  draftOf,
  specialFromDraft,
  specialOn,
  specialProblemText,
  specialTitle,
  type SpecialDraft,
} from './specials.ts'
import { useSpecials } from './useSpecials.ts'

function describe(error: unknown): string {
  return error instanceof Error ? error.message : 'Неизвестная ошибка'
}

/** Название и даты периода — одинаково на «Учёте» и на «Сегодня». */
function PlateText({ special }: { special: SpecialDays }) {
  return (
    <>
      <span className="special__title">{specialTitle(special)}</span>
      <span className="special__dates">{datesText(special)}</span>
    </>
  )
}

/**
 * Особые дни на «Учёте» (Р-91): у показанного дня — кнопка «Особый день»
 * и форма; в дни периода — плашка, тап по ней — правка и удаление.
 */
export function SpecialDay({ day }: { day: DateStr }) {
  const data = useSpecials()
  /**
   * Открытая форма: `existing` — период, каким его открыли, нет — отмечают новый.
   * Не «период показанного дня»: удалят его в другом окне — форма стала бы новой
   * и завела бы второй (Р-134).
   */
  const [open, setOpen] = useState<{ existing: SpecialDays | null } | null>(null)
  const cards = useCards(() => setOpen(null))
  /** Что сделала форма — строкой: период мог и не задеть показанный день. */
  const [done, setDone] = useState('')
  /** Убранный период, каким был до «Убрать», — его возвращает «Отменить» (Р-109). */
  const [removed, setRemoved] = useState<SpecialDays | null>(null)
  const [error, setError] = useState('')

  if (data.status === 'failed') return <p className="error">Особые дни не прочитались: {data.error}</p>
  if (data.status !== 'ready') return null

  const special = specialOn(data.specials, day)
  const close = (line: string, gone: SpecialDays | null = null) => {
    setOpen(null)
    setDone(line)
    setRemoved(gone)
    setError('')
  }
  const reset = () => {
    setDone('')
    setRemoved(null)
    setError('')
  }
  // Пишется тот же объект, без `deleted`; `put` даёт новый `updatedAt`,
  // и надгробие с другого устройства возврат не перебьёт.
  const undo = async (back: SpecialDays) => {
    setError('')
    try {
      await db.put('specials', back)
      setDone('')
      setRemoved(null)
    } catch (failure) {
      setError(`Не записалось: ${describe(failure)}`)
    }
  }
  // Период вернулся другим путём — синхронизацией — отменять нечего.
  const undoable = removed !== null && !data.specials.some((each) => each.id === removed.id)

  return (
    <section className="block special-day">
      {special ? (
        <button
          type="button"
          className="special"
          aria-expanded={open !== null}
          onClick={() =>
            cards.ask(() => {
              setOpen(open ? null : { existing: special })
              reset()
            })
          }
        >
          <PlateText special={special} />
        </button>
      ) : (
        !open && (
          <button
            type="button"
            className="btn"
            onClick={() => {
              setOpen({ existing: null })
              reset()
            }}
          >
            Особый день
          </button>
        )
      )}
      {open && (
        <Card cards={cards}>
          <SpecialForm
            day={day}
            existing={open.existing ?? undefined}
            specials={data.specials}
            onDone={close}
          />
        </Card>
      )}
      {done && (
        <p className="muted added">
          <span>{done}</span>
          {removed && undoable && (
            <button type="button" className="link-btn" onClick={() => void undo(removed)}>
              Отменить
            </button>
          )}
        </p>
      )}
      {error && <p className="error">{error}</p>}
    </section>
  )
}

/**
 * Плашка на «Сегодня» (Р-91) — только если сегодня особый день. Отметки
 * здесь нет: отмечают редко. Тап ведёт на «Учёт», где период правится.
 */
export function SpecialToday({ day }: { day: DateStr }) {
  const data = useSpecials()
  if (data.status !== 'ready') return null
  const special = specialOn(data.specials, day)
  if (!special) return null
  return (
    <Link className="special block" to="/time">
      <PlateText special={special} />
    </Link>
  )
}

/**
 * Форма периода: «с», «по», название. Новый — с показанного дня по него же.
 * Пересечение и «по» раньше «с» не сохраняются — причина словами (Р-91).
 * Правка пишет только изменённое — поверх периода, какой лежит сейчас (Р-134).
 *
 * `onDone` — строка о сделанном; пустая — отменено. После «Убрать» вторым
 * — период, каким был до удаления: его вернёт «Отменить» (Р-109).
 */
function SpecialForm({
  day,
  existing,
  specials,
  onDone,
}: {
  day: DateStr
  existing?: SpecialDays
  specials: SpecialDays[]
  onDone: (line: string, removed?: SpecialDays) => void
}) {
  const [opened, setOpened] = useState(existing)
  const [draft, setDraft] = useState<SpecialDraft>(() => draftOf(day, existing))
  const [start, setStart] = useState(draft)
  const dirty = differs(start, draft)
  useUnsaved(dirty)
  const [problem, setProblem] = useState('')
  const [result, setResult] = useState<Edited<SpecialDays> | null>(null)
  /** Период, какой он сейчас. Удалён в другом окне — нет: и «Убрать» нечего. */
  const live = opened && specials.find((each) => each.id === opened.id)
  const [busy, setBusy] = useState(false)
  const set = (patch: Partial<SpecialDraft>) => setDraft((current) => ({ ...current, ...patch }))

  /** Строка о сделанном закрывает форму; `null` — форма остаётся с ответом. */
  async function run(action: () => Promise<string | null>, removed?: SpecialDays) {
    setBusy(true)
    setProblem('')
    try {
      const line = await action()
      if (line !== null) onDone(line, removed)
    } catch (failure) {
      setProblem(`Не записалось: ${describe(failure)}`)
    } finally {
      setBusy(false)
    }
  }

  function save(revive = false) {
    setResult(null)
    const found = checkSpecial({ ...draft, id: opened?.id }, specials)
    if (found) {
      setProblem(specialProblemText(found))
      return
    }
    void run(async () => {
      if (!opened) {
        const made = await db.put('specials', specialFromDraft(draft))
        return `Отмечено: «${specialTitle(made)}», ${datesText(made)}.`
      }
      const saved = await db.putEdited('specials', opened, specialFromDraft(draft, opened), {
        untouched: specialFromDraft(start, opened),
        // «С» от одного окна и «по» от другого — период, которого никто не ставил.
        together: [['from', 'to']],
        revive,
      })
      if (saved.kind === 'saved') return `Сохранено: «${specialTitle(saved.record)}», ${datesText(saved.record)}.`
      if (saved.kind === 'over') {
        setOpened(saved.opened)
        setStart(draft)
      }
      setResult(saved)
      return null
    })
  }

  // noValidate: даты проверяет `checkSpecial` и называет причину по-русски.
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
        <label className="field special-form__date">
          <span>С</span>
          <input name="special-from" type="date" value={draft.from} onChange={(event) => set({ from: event.target.value })} />
        </label>
        <label className="field special-form__date">
          <span>По</span>
          <input name="special-to" type="date" value={draft.to} onChange={(event) => set({ to: event.target.value })} />
        </label>
      </div>

      <label className="field">
        <span>Название — необязательно</span>
        <input
          name="special-title"
          type="text"
          placeholder="Поездка, поход"
          value={draft.title}
          onChange={(event) => set({ title: event.target.value })}
        />
      </label>

      {problem && <p className="error">{problem}</p>}
      <EditedNote
        result={result}
        names={{ from: 'начало', to: 'конец', title: 'название' }}
        onRevive={() => save(true)}
        onClose={() => (result?.kind === 'over' && dirty ? setResult(null) : onDone(''))}
      />

      <div className="form__actions">
        {live && (
          <button
            type="button"
            className="btn btn--danger"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await db.remove('specials', live.id)
                return `Убрано: «${specialTitle(live)}», ${datesText(live)}.`
              }, live)
            }
          >
            Убрать
          </button>
        )}
        <button type="button" className="btn" disabled={busy} onClick={() => onDone('')}>
          Отмена
        </button>
        <button type="submit" className="btn btn--primary" disabled={busy}>
          {opened ? 'Сохранить' : 'Отметить'}
        </button>
      </div>
    </form>
  )
}
