import { useState } from 'react'
import { Link } from 'react-router-dom'
import { db } from '../../app/core.ts'
import type { Partner, WorkEntry, WorkKind } from '../../app/model.ts'
import { formatDate, plural } from '../../shared/core/dates.ts'
import { Fold } from '../../shared/ui/Fold.tsx'
import { useToday } from '../../shared/ui/useToday.ts'
import { methodsOf } from './methods.ts'
import { PACE_WINDOW } from './pace.ts'
import {
  DEFAULT_UNIT,
  draftOf,
  draftProblem,
  ENTRIES_SHOWN,
  entryFromDraft,
  entryTempo,
  entryTitle,
  kindOf,
  liveEntries,
  liveKinds,
  livePartners,
  ME,
  methodsText,
  paceReport,
  WORK_LABEL,
  type WorkDraft,
} from './work.ts'
import { useWork } from './useWork.ts'

function describe(error: unknown): string {
  return error instanceof Error ? error.message : 'Неизвестная ошибка'
}

/**
 * «Продуктивность» `#/productivity` (Р-112): записать сделанное, темп по виду
 * работы и человеку, последние записи с правкой. Виды работ и напарники —
 * на своём экране, `#/productivity/kinds`.
 */
export function Productivity() {
  const work = useWork()
  const day = useToday()

  if (work.status === 'failed') return <p className="error">Продуктивность не прочиталась: {work.error}</p>
  if (work.status !== 'ready') return null

  const kinds = liveKinds(work.kinds)
  const entries = liveEntries(work.entries)

  return (
    <>
      <header className="screen-head">
        <h1>{WORK_LABEL}</h1>
        <p className="muted">Темп однотипной работы — минут на единицу объёма, по виду работы и человеку.</p>
        <p>
          <Link to="/productivity/kinds">Виды работ и напарники →</Link>
        </p>
      </header>

      {kinds.length === 0 ? (
        <section className="block">
          <p>
            Сначала заведите вид работы — «Статья» в знаках, «Чтение» в страницах: <Link to="/productivity/kinds">виды работ</Link>.
          </p>
        </section>
      ) : (
        <Fold id="productivity:add" title="Новая запись">
          <WorkForm day={day} kinds={work.kinds} partners={work.partners} />
        </Fold>
      )}

      <Fold id="productivity:pace" title="Темп" summary={`${kinds.length} ${plural(kinds.length, ['вид', 'вида', 'видов'])}`}>
        <PaceBlock kinds={work.kinds} partners={work.partners} entries={entries} />
      </Fold>

      <Fold
        id="productivity:entries"
        title="Записи"
        summary={entries.length > ENTRIES_SHOWN ? `последние ${ENTRIES_SHOWN} из ${entries.length}` : String(entries.length)}
      >
        <EntryList day={day} kinds={work.kinds} partners={work.partners} entries={entries} />
      </Fold>
    </>
  )
}

/** Темп по каждому виду и человеку, деление и итоги включённых методик. */
function PaceBlock({ kinds, partners, entries }: { kinds: WorkKind[]; partners: Partner[]; entries: WorkEntry[] }) {
  const report = paceReport(kinds, partners, entries)
  if (report.length === 0) return <p className="muted">Видов работ пока нет.</p>
  return (
    <>
      <p className="muted">
        Последние {PACE_WINDOW} законченных записей против {PACE_WINDOW} предыдущих. Темп — сумма минут на сумму
        объёма; без объёма или минут запись не закончена и в темп не входит.
      </p>
      {report.map(({ kind, people }) => (
        <section key={kind.id} className="work-pace">
          <h3>
            {kind.name} <span className="muted">· {kind.unit}</span>
          </h3>
          {people.length === 0 && <p className="muted">Записей нет.</p>}
          {people.map((person) => (
            <div key={person.partnerId} className="work-pace__person">
              <p className="work-pace__who">
                <b>{person.name}</b>{' '}
                <span className="muted">
                  · законченных {person.finished}
                  {person.open > 0 ? `, не закончено ${person.open}` : ''}
                </span>
              </p>
              <ul className="work-pace__lines">
                {person.groups.map((group) => (
                  <li key={group.split ?? ''}>
                    {group.split && <span className="muted">{group.split}: </span>}
                    {group.line}
                  </li>
                ))}
                {person.reports.map((each) => (
                  <li key={each.label}>
                    <span className="muted">{each.label}: </span>
                    {each.line}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      ))}
    </>
  )
}

/** Последние записи, новые сверху; тап — правка на месте. */
function EntryList({
  day,
  kinds,
  partners,
  entries,
}: {
  day: string
  kinds: WorkKind[]
  partners: Partner[]
  entries: WorkEntry[]
}) {
  const [open, setOpen] = useState<string | null>(null)
  const [done, setDone] = useState('')
  if (entries.length === 0) return <p className="muted">Записей пока нет.</p>
  const shown = [...entries].reverse().slice(0, ENTRIES_SHOWN)
  return (
    <>
      {done && <p className="muted added">{done}</p>}
      {entries.length > ENTRIES_SHOWN && (
        <p className="muted">
          Показаны последние {ENTRIES_SHOWN} из {entries.length}; все — в ленте.
        </p>
      )}
      <ul className="plain">
        {shown.map((entry) =>
          open === entry.id ? (
            <li key={entry.id}>
              <WorkForm
                day={day}
                kinds={kinds}
                partners={partners}
                existing={entry}
                onDone={(line) => {
                  setOpen(null)
                  setDone(line)
                }}
              />
            </li>
          ) : (
            <li key={entry.id}>
              <button
                type="button"
                className="work-entry"
                onClick={() => {
                  setOpen(entry.id)
                  setDone('')
                }}
              >
                <span className="work-entry__title">{entryTitle(entry, kinds, partners)}</span>
                <span className="muted">
                  {[
                    formatDate(entry.date),
                    entryTempo(entry, kindOf(kinds, entry.kindId)?.unit ?? DEFAULT_UNIT),
                    ...methodsText(entry, kinds),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </button>
            </li>
          ),
        )}
      </ul>
    </>
  )
}

/**
 * Форма записи: день, вид, кто, поля включённых у вида методик, объём,
 * минуты. Объём и минуты можно оставить пустыми — работа не закончена,
 * допишутся тапом по записи. Новая запись после сохранения — форма снова
 * пустая, вид и кто остаются.
 */
function WorkForm({
  day,
  kinds,
  partners,
  existing,
  onDone,
}: {
  day: string
  kinds: WorkKind[]
  partners: Partner[]
  existing?: WorkEntry
  /** Только у правки: строка о сделанном, пустая — отменено. */
  onDone?: (line: string) => void
}) {
  const [draft, setDraft] = useState<WorkDraft>(() => draftOf(day, kinds, existing))
  const [problem, setProblem] = useState('')
  const [saved, setSaved] = useState('')
  const [busy, setBusy] = useState(false)
  const set = (patch: Partial<WorkDraft>) => {
    setDraft((current) => ({ ...current, ...patch }))
    setSaved('')
  }

  const kind = kindOf(kinds, draft.kindId)
  const unit = kind?.unit ?? DEFAULT_UNIT
  const methods = methodsOf(kind)
  // Вид и напарник записи могли уйти в надгробие — остаются в выборе своей строкой.
  const kindOptions = liveKinds(kinds)
  if (kind && kind.deleted) kindOptions.push(kind)
  const partnerOptions = livePartners(partners)
  const ownPartner = partners.find((partner) => partner.id === draft.partnerId)
  if (ownPartner && ownPartner.deleted) partnerOptions.push(ownPartner)

  async function run(action: () => Promise<string>) {
    setBusy(true)
    setProblem('')
    try {
      const line = await action()
      if (onDone) onDone(line)
      else {
        setSaved(line)
        setDraft((current) => draftOf(current.date, kinds, undefined, current))
      }
    } catch (failure) {
      setProblem(`Не записалось: ${describe(failure)}`)
    } finally {
      setBusy(false)
    }
  }

  function save() {
    const found = draftProblem(draft, kind)
    if (found || !kind) {
      setProblem(found ?? 'Нужен вид работы.')
      return
    }
    void run(async () => {
      const entry = await db.put('work', entryFromDraft(draft, kind, existing))
      return `${existing ? 'Сохранено' : 'Записано'}: ${entryTitle(entry, kinds, partners)}.`
    })
  }

  // noValidate: числа проверяет `draftProblem` и называет причину по-русски.
  return (
    <form
      className="form"
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        save()
      }}
    >
      <div className="work-form__grid">
        <label className="field">
          <span>День</span>
          <input name="work-date" type="date" value={draft.date} onChange={(event) => set({ date: event.target.value })} />
        </label>
        <label className="field">
          <span>Вид работы</span>
          <select name="work-kind" value={draft.kindId} onChange={(event) => set({ kindId: event.target.value })}>
            {kindOptions.map((each) => (
              <option key={each.id} value={each.id}>
                {each.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Кто делал</span>
          <select name="work-who" value={draft.partnerId} onChange={(event) => set({ partnerId: event.target.value })}>
            <option value="">{ME}</option>
            {partnerOptions.map((each) => (
              <option key={each.id} value={each.id}>
                {each.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      {methods.map((method) => {
        const value = draft.methods[method.id] ?? ''
        const change = (next: string) => set({ methods: { ...draft.methods, [method.id]: next } })
        return method.field.type === 'choice' ? (
          <label key={method.id} className="field">
            <span>{method.field.label}</span>
            <select name={`work-${method.id}`} value={value} onChange={(event) => change(event.target.value)}>
              <option value="">— не выбрано</option>
              {method.field.options.map((option) => (
                <option key={option.value} value={String(option.value)}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <label key={method.id} className="field">
            <span>{method.field.label}</span>
            <input
              name={`work-${method.id}`}
              type="text"
              inputMode="numeric"
              value={value}
              onChange={(event) => change(event.target.value)}
            />
            <span>{method.field.hint}</span>
          </label>
        )
      })}

      <div className="work-form__grid">
        <label className="field">
          <span>Объём, {unit}</span>
          <input
            name="work-amount"
            type="text"
            inputMode="decimal"
            value={draft.amount}
            onChange={(event) => set({ amount: event.target.value })}
          />
        </label>
        <label className="field">
          <span>Минут ушло</span>
          <input
            name="work-minutes"
            type="text"
            inputMode="numeric"
            value={draft.minutes}
            onChange={(event) => set({ minutes: event.target.value })}
          />
        </label>
      </div>

      {problem && <p className="error">{problem}</p>}
      {saved && <p className="muted added">{saved}</p>}

      <div className="form__actions">
        {existing && (
          <button
            type="button"
            className="btn btn--danger"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await db.remove('work', existing.id)
                return `Убрано: ${entryTitle(existing, kinds, partners)}.`
              })
            }
          >
            Убрать
          </button>
        )}
        {onDone && (
          <button type="button" className="btn" disabled={busy} onClick={() => onDone('')}>
            Отмена
          </button>
        )}
        <button type="submit" className="btn btn--primary" disabled={busy}>
          {existing ? 'Сохранить' : 'Записать'}
        </button>
      </div>
    </form>
  )
}
