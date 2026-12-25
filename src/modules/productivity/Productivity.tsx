import { useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { db } from '../../app/core.ts'
import type { Partner, WorkEntry, WorkKind } from '../../app/model.ts'
import { formatDate, plural, type DateStr } from '../../shared/core/dates.ts'
import type { Edited } from '../../shared/core/edited.ts'
import { EditedNote } from '../../shared/ui/EditedNote.tsx'
import { Fold } from '../../shared/ui/Fold.tsx'
import { differs } from '../../shared/ui/leave.ts'
import { useToday } from '../../shared/ui/useToday.ts'
import { useUnsaved } from '../../shared/ui/useUnsaved.ts'
import { Card, useCards } from '../../ui/card.ts'
import { withOpened, type OpenedRow } from '../../ui/openedRow.ts'
import { methodsOf } from './methods.ts'
import { minutesText, PACE_WINDOW } from './pace.ts'
import {
  DEFAULT_UNIT,
  draftOf,
  draftProblem,
  draftText,
  ENTRIES_SHOWN,
  entryFromDraft,
  entryTempo,
  entryTitle,
  finishedWork,
  kindOf,
  liveEntries,
  liveKinds,
  livePartners,
  ME,
  methodsText,
  paceReport,
  WORK_LABEL,
  workForecast,
  workKindRef,
  type FinishedWork,
  type WorkDraft,
  type WorkForecast,
} from './work.ts'
import { useWork } from './useWork.ts'

function describe(error: unknown): string {
  return error instanceof Error ? error.message : 'Неизвестная ошибка'
}

/**
 * Сколько после нажатия не слушать касаний, мс: на месте кнопки встаёт
 * другая, и второе касание двойного попало бы уже в неё.
 */
const SETTLE_MS = 500

/**
 * Поставить дело в план на сегодня; вернувшееся действие его убирает.
 * `kindRef` — ссылка на вид работы: по ней учёт узнает дело (Р-129).
 */
type PlanWork = (text: string, minutes: number, today: DateStr, kindRef: string) => Promise<() => Promise<void>>

type Planner = {
  plan: PlanWork
  /** Дольше стольких минут дело на один день не встаёт. */
  planLimit: number
}

/**
 * «Продуктивность» `#/productivity` (Р-112): записать сделанное, темп по виду
 * работы и человеку, последние записи с правкой. Виды работ и напарники —
 * на своём экране, `#/productivity/kinds`.
 *
 * Про план и учёт времени модуль не знает: `plan` ставит дело, `account`
 * рисует запись времени под законченной работой — их даёт экран (Р-124).
 */
export function Productivity({
  plan,
  planLimit,
  account,
}: Planner & { account: (work: FinishedWork, onClose: () => void) => ReactNode }) {
  const work = useWork()
  const day = useToday()
  /**
   * Последняя сохранённая запись и где под ней предлагать учёт. Только id:
   * правка или удаление записи видны предложению сразу.
   */
  const [saved, setSaved] = useState<{ id: string; at: 'form' | 'list' } | null>(null)

  if (work.status === 'failed') return <p className="error">Продуктивность не прочиталась: {work.error}</p>
  if (work.status !== 'ready') return null

  const kinds = liveKinds(work.kinds)
  const entries = liveEntries(work.entries)
  const finished = saved && finishedWork(entries.find((entry) => entry.id === saved.id), work.kinds, day)
  const offer = finished && account(finished, () => setSaved(null))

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
          <WorkForm
            day={day}
            kinds={work.kinds}
            partners={work.partners}
            entries={entries}
            planner={{ plan, planLimit }}
            onSaved={(id) => setSaved({ id, at: 'form' })}
          />
          {saved?.at === 'form' && offer}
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
        <EntryList
          day={day}
          kinds={work.kinds}
          partners={work.partners}
          entries={entries}
          planner={{ plan, planLimit }}
          onSaved={(id) => setSaved({ id, at: 'list' })}
          offer={saved?.at === 'list' && offer ? { id: saved.id, content: offer } : null}
        />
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

/**
 * Последние записи, новые сверху; тап — правка на месте. Открытую помнит
 * список: удалённая в другом окне остаётся строкой, пока форму не закрыли (Р-134).
 */
function EntryList({
  day,
  kinds,
  partners,
  entries,
  planner,
  onSaved,
  offer,
}: {
  day: string
  kinds: WorkKind[]
  partners: Partner[]
  entries: WorkEntry[]
  planner: Planner
  onSaved: (id: string) => void
  /** Запись времени в учёт — под исправленной записью. */
  offer: { id: string; content: ReactNode } | null
}) {
  const [open, setOpen] = useState<OpenedRow<WorkEntry> | null>(null)
  const cards = useCards(() => setOpen(null))
  const [done, setDone] = useState('')
  const shown = withOpened([...entries].reverse().slice(0, ENTRIES_SHOWN), open ? [open] : [])
  if (shown.length === 0) return <p className="muted">Записей пока нет.</p>
  return (
    <>
      {done && <p className="muted added">{done}</p>}
      {/* День исправили на давний — среди последних записи уже нет. */}
      {offer && !shown.some((entry) => entry.id === offer.id) && offer.content}
      {entries.length > ENTRIES_SHOWN && (
        <p className="muted">
          Показаны последние {ENTRIES_SHOWN} из {entries.length}; все — в ленте.
        </p>
      )}
      <ul className="plain">
        {shown.map((entry, at) =>
          open?.record.id === entry.id ? (
            <li key={entry.id}>
              <Card cards={cards}>
                <WorkForm
                  day={day}
                  kinds={kinds}
                  partners={partners}
                  entries={entries}
                  planner={planner}
                  onSaved={onSaved}
                  existing={entry}
                  onDone={(line) => {
                    setOpen(null)
                    setDone(line)
                  }}
                />
              </Card>
            </li>
          ) : (
            <li key={entry.id}>
              <button
                type="button"
                className="work-entry"
                onClick={() =>
                  cards.ask(() => {
                    setOpen({ record: entry, at })
                    setDone('')
                  })
                }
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
              {offer?.id === entry.id && offer.content}
            </li>
          ),
        )}
      </ul>
    </>
  )
}

/**
 * Прогноз под объёмом и «В план на сегодня» (Р-124): дело с этой оценкой,
 * без записи о работе — она появится, когда закончу. `text` — дело словами;
 * null — делаю не я, и в мой план оно не идёт. Поставленное видно строкой
 * с «Отменить», пока форму не сохранили, — даже если объём уже поменяли.
 */
function ForecastLine({
  forecast,
  text,
  kindId,
  day,
  planner,
}: {
  forecast: WorkForecast | null
  text: string | null
  kindId: string
  day: DateStr
  planner: Planner
}) {
  const [planned, setPlanned] = useState<{ text: string; minutes: number; undo: () => Promise<void> } | null>(null)
  const [error, setError] = useState('')
  const busy = useRef(false)
  const settledAt = useRef(Number.NEGATIVE_INFINITY)

  async function act(action: () => Promise<void>) {
    if (busy.current || performance.now() - settledAt.current < SETTLE_MS) return
    busy.current = true
    setError('')
    try {
      await action()
    } catch (failure) {
      setError(describe(failure))
    } finally {
      busy.current = false
      settledAt.current = performance.now()
    }
  }

  const minutes = forecast?.minutes ?? null
  const already = planned !== null && planned.text === text && planned.minutes === minutes
  if (!forecast && !planned && !error) return null
  return (
    <div className="work-forecast">
      {forecast && (
        <div className="work-forecast__row">
          <span>{forecast.line}</span>
          {text !== null && minutes !== null && !already && minutes <= planner.planLimit && (
            <button
              type="button"
              className="btn"
              onClick={() =>
                void act(async () => {
                  const undo = await planner.plan(text, minutes, day, workKindRef(kindId))
                  setPlanned({ text, minutes, undo })
                })
              }
            >
              В план на сегодня
            </button>
          )}
        </div>
      )}
      {text !== null && minutes !== null && minutes > planner.planLimit && (
        <p className="muted">Дольше суток — делом на один день не встанет.</p>
      )}
      {planned && (
        <div className="work-forecast__row">
          <span className="muted">
            В плане на сегодня: {planned.text}, {minutesText(planned.minutes)}.
          </span>
          <button
            type="button"
            className="link-btn"
            onClick={() =>
              void act(async () => {
                await planned.undo()
                setPlanned(null)
              })
            }
          >
            Отменить
          </button>
        </div>
      )}
      {error && <p className="error">Не записалось: {error}</p>}
    </div>
  )
}

/**
 * Форма записи: день, вид, кто, поля включённых у вида методик, объём,
 * минуты. Объём и минуты можно оставить пустыми — работа не закончена,
 * допишутся тапом по записи. Новая запись после сохранения — форма снова
 * пустая, вид и кто остаются. Объём есть, минут нет — под ними прогноз
 * и «В план на сегодня» (Р-124). Правка пишет только изменённое — поверх
 * записи, какая лежит сейчас (Р-134).
 */
function WorkForm({
  day,
  kinds,
  partners,
  entries,
  planner,
  onSaved,
  existing,
  onDone,
}: {
  day: string
  kinds: WorkKind[]
  partners: Partner[]
  /** Живые записи: по ним прогноз. */
  entries: WorkEntry[]
  planner: Planner
  onSaved: (id: string) => void
  existing?: WorkEntry
  /** Только у правки: строка о сделанном, пустая — отменено. */
  onDone?: (line: string) => void
}) {
  const [opened, setOpened] = useState(existing)
  const [draft, setDraft] = useState<WorkDraft>(() => draftOf(day, kinds, existing))
  const [start, setStart] = useState(draft)
  const [result, setResult] = useState<Edited<WorkEntry> | null>(null)
  /** Запись, какая она сейчас. Удалена в другом окне — нет: и «Убрать» нечего. */
  const live = opened && entries.find((entry) => entry.id === opened.id)
  const [problem, setProblem] = useState('')
  const [saved, setSaved] = useState('')
  const [busy, setBusy] = useState(false)
  /** Сколько раз форма сохранена: отклик «В плане на сегодня» — про прошлую работу, у новой он чистый. */
  const [round, setRound] = useState(0)
  const set =(patch: Partial<WorkDraft>) => {
    setDraft((current) => ({ ...current, ...patch }))
    setSaved('')
  }

  const kind = kindOf(kinds, draft.kindId)
  const unit = kind?.unit ?? DEFAULT_UNIT
  const methods = methodsOf(kind)
  // У новой записи вид, кто и день после сохранения остаются — набранным считается
  // остальное, и только видимое: поле методики чужого вида с экрана ушло (Р-132).
  const typed = [draft.amount, draft.minutes, ...methods.map((method) => draft.methods[method.id])]
  const dirty = opened ? differs(start, draft) : differs([], typed)
  useUnsaved(dirty)
  // Вид и напарник записи могли уйти в надгробие — остаются в выборе своей строкой.
  const kindOptions = liveKinds(kinds)
  if (kind && kind.deleted) kindOptions.push(kind)
  const partnerOptions = livePartners(partners)
  const ownPartner = partners.find((partner) => partner.id === draft.partnerId)
  if (ownPartner && ownPartner.deleted) partnerOptions.push(ownPartner)

  /** Строка о сделанном; `null` — форма остаётся с ответом. */
  async function run(action: () => Promise<string | null>) {
    setBusy(true)
    setProblem('')
    try {
      const line = await action()
      if (line === null) return
      if (onDone) onDone(line)
      else {
        setSaved(line)
        setDraft((current) => draftOf(current.date, kinds, undefined, current))
        setRound((current) => current + 1)
      }
    } catch (failure) {
      setProblem(`Не записалось: ${describe(failure)}`)
    } finally {
      setBusy(false)
    }
  }

  function save(revive = false) {
    setResult(null)
    const found = draftProblem(draft, kind, day, opened)
    if (found || !kind) {
      setProblem(found ?? 'Нужен вид работы.')
      return
    }
    void run(async () => {
      if (!opened) {
        const entry = await db.put('work', entryFromDraft(draft, kind))
        onSaved(entry.id)
        return `Записано: ${entryTitle(entry, kinds, partners)}.`
      }
      const was = kindOf(kinds, start.kindId)
      const saved = await db.putEdited('work', opened, entryFromDraft(draft, kind, opened), {
        untouched: was && entryFromDraft(start, was, opened),
        // Объём — в единицах вида, методики — у каждого вида свои.
        together: [['kindId', 'amount', 'methods']],
        revive,
      })
      if (saved.kind === 'gone') {
        setResult(saved)
        return null
      }
      onSaved(saved.record.id)
      if (saved.kind === 'saved') return `Сохранено: ${entryTitle(saved.record, kinds, partners)}.`
      setOpened(saved.opened)
      setStart(draft)
      setResult(saved)
      return null
    })
  }

  // Вида или напарника больше нет — возвращать запись не к чему: сначала другие.
  const revivable =
    kind !== undefined && !kind.deleted && (draft.partnerId === '' || (ownPartner !== undefined && !ownPartner.deleted))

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

      <ForecastLine
        key={round}
        forecast={workForecast(draft, kind, entries)}
        text={draft.partnerId === '' ? draftText(draft, kind) : null}
        kindId={draft.kindId}
        day={day}
        planner={planner}
      />

      {problem && <p className="error">{problem}</p>}
      {saved && <p className="muted added">{saved}</p>}
      <EditedNote
        result={result}
        names={{
          date: 'день',
          kindId: 'вид работы',
          partnerId: 'кто делал',
          amount: 'объём',
          minutes: 'минуты',
          methods: 'методики',
        }}
        onRevive={revivable ? () => save(true) : undefined}
        onClose={() => (result?.kind === 'over' && dirty ? setResult(null) : onDone?.(''))}
      />

      <div className="form__actions">
        {live && (
          <button
            type="button"
            className="btn btn--danger"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await db.remove('work', live.id)
                return `Убрано: ${entryTitle(live, kinds, partners)}.`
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
          {opened ? 'Сохранить' : 'Записать'}
        </button>
      </div>
    </form>
  )
}
