import { useState } from 'react'
import { Link } from 'react-router-dom'
import { db } from '../../app/core.ts'
import type { Partner, WorkEntry, WorkKind } from '../../app/model.ts'
import type { Edited } from '../../shared/core/edited.ts'
import { EditedNote } from '../../shared/ui/EditedNote.tsx'
import { Fold } from '../../shared/ui/Fold.tsx'
import { differs } from '../../shared/ui/leave.ts'
import { useUnsaved } from '../../shared/ui/useUnsaved.ts'
import { useFollowing } from '../../ui/following.ts'
import { withOpened, type OpenedRow } from '../../ui/openedRow.ts'
import { METHODS, methodsOf } from './methods.ts'
import {
  DEFAULT_UNIT,
  entriesUsing,
  kindFromForm,
  liveKinds,
  livePartners,
  nameProblem,
  partnerFromForm,
} from './work.ts'
import { useWork } from './useWork.ts'

function describe(error: unknown): string {
  return error instanceof Error ? error.message : 'Неизвестная ошибка'
}

/**
 * Виды работ и напарники `#/productivity/kinds` (Р-112). У вида — название,
 * единица объёма и включённые методики; выключение прячет поля методики
 * в записи, значения не стирает. Напарник — только имя. Убрать вид или
 * напарника можно, пока на них нет записей; переименовать — всегда.
 *
 * Открытые помнит список: убранные в другом окне остаются строкой, пока форму
 * не закрыли, — спросить может только она (Р-134).
 */
export function WorkKinds() {
  const work = useWork()
  const [openKinds, kindRow] = useOpened<WorkKind>()
  const [openPartners, partnerRow] = useOpened<Partner>()
  if (work.status === 'failed') return <p className="error">Продуктивность не прочиталась: {work.error}</p>
  if (work.status !== 'ready') return null

  const kinds = liveKinds(work.kinds)
  const partners = livePartners(work.partners)

  return (
    <>
      <header className="screen-head">
        <h1>Виды работ и напарники</h1>
        <p>
          <Link to="/productivity">← Продуктивность</Link>
        </p>
      </header>

      <Fold id="productivity:kinds" title="Виды работ" summary={String(kinds.length)}>
        <p className="muted">
          Вид — однотипная работа с единицей объёма: «Статья» в знаках, «Чтение» в страницах. Методики включаются
          по виду.
        </p>
        <ul className="plain">
          {withOpened(kinds, openKinds).map((kind, at) => (
            <li key={kind.id}>
              <KindCard kind={kind} kinds={work.kinds} entries={work.entries} {...kindRow(kind, at)} />
            </li>
          ))}
        </ul>
        <AddKind kinds={work.kinds} />
      </Fold>

      <Fold id="productivity:partners" title="Напарники" summary={String(partners.length)}>
        <p className="muted">
          Напарник — только имя: доступа к приложению у него нет, записи за него ведёте вы. В записи — поле «Кто
          делал», без выбора — вы.
        </p>
        <ul className="plain">
          {withOpened(partners, openPartners).map((partner, at) => (
            <li key={partner.id}>
              <PartnerCard
                partner={partner}
                partners={work.partners}
                entries={work.entries}
                {...partnerRow(partner, at)}
              />
            </li>
          ))}
        </ul>
        <AddPartner partners={work.partners} />
      </Fold>
    </>
  )
}

/** Открыта ли строка и чем её открыть и закрыть. */
type Row = { open: boolean; onOpen: () => void; onClose: () => void }

/** Открытые строки справочника — их бывает несколько разом. */
function useOpened<T extends { id: string }>(): [OpenedRow<T>[], (record: T, at: number) => Row] {
  const [opened, setOpened] = useState<OpenedRow<T>[]>([])
  const row = (record: T, at: number): Row => ({
    open: opened.some((each) => each.record.id === record.id),
    onOpen: () => setOpened((now) => [...now, { record, at }]),
    onClose: () => setOpened((now) => now.filter((each) => each.record.id !== record.id)),
  })
  return [opened, row]
}

/** Строка вида; тап — форма правки. */
function KindCard({
  kind,
  kinds,
  entries,
  open,
  onOpen,
  onClose,
}: Row & { kind: WorkKind; kinds: WorkKind[]; entries: WorkEntry[] }) {
  const on = methodsOf(kind)
  if (open) return <KindForm kinds={kinds} existing={kind} entries={entries} onDone={onClose} />
  return (
    <button type="button" className="work-entry" onClick={onOpen}>
      <span className="work-entry__title">
        {kind.name} <span className="muted">· {kind.unit}</span>
      </span>
      <span className="muted">{on.length > 0 ? on.map((method) => method.label).join(' · ') : 'без методик'}</span>
    </button>
  )
}

function AddKind({ kinds }: { kinds: WorkKind[] }) {
  const [open, setOpen] = useState(false)
  const [done, setDone] = useState('')
  return (
    <>
      {open ? (
        <KindForm
          kinds={kinds}
          entries={[]}
          onDone={(line) => {
            setOpen(false)
            setDone(line)
          }}
        />
      ) : (
        <p>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setOpen(true)
              setDone('')
            }}
          >
            Добавить вид
          </button>
        </p>
      )}
      {done && <p className="muted added">{done}</p>}
    </>
  )
}

/**
 * Форма вида: название, единица, методики переключателями. Правка пишет только
 * изменённое — поверх вида, какой лежит сейчас (Р-134).
 */
function KindForm({
  kinds,
  existing,
  entries,
  onDone,
}: {
  kinds: WorkKind[]
  existing?: WorkKind
  entries: WorkEntry[]
  onDone: (line: string) => void
}) {
  const [name, setName] = useState(existing?.name ?? '')
  const [unit, setUnit] = useState(existing?.unit ?? '')
  const [methods, setMethods] = useState<string[]>(() => methodsOf(existing).map((method) => method.id))
  // По порядку: сняли и вернули галочку — методики те же, а порядок другой.
  const draft = { name, unit, methods: [...methods].sort() }
  const [opened, setOpened] = useState(existing)
  const [start, setStart] = useState(draft)
  const dirty = differs(start, draft)
  useUnsaved(dirty)
  const [result, setResult] = useState<Edited<WorkKind> | null>(null)
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  /** Вид, какой он сейчас. Убран в другом окне — нет: и «Убрать» нечего. */
  const live = opened && liveKinds(kinds).find((kind) => kind.id === opened.id)
  const used = live ? entriesUsing(entries, { kindId: live.id }) : 0

  /** Строка о сделанном закрывает форму; `null` — форма остаётся с ответом. */
  async function run(action: () => Promise<string | null>) {
    setBusy(true)
    setProblem('')
    try {
      const line = await action()
      if (line !== null) onDone(line)
    } catch (failure) {
      setProblem(`Не записалось: ${describe(failure)}`)
    } finally {
      setBusy(false)
    }
  }

  function save(revive = false) {
    setResult(null)
    const found = nameProblem(name, liveKinds(kinds), opened?.id)
    if (found) {
      setProblem(found)
      return
    }
    void run(async () => {
      if (!opened) {
        const kind = await db.put('workKinds', kindFromForm(draft, kinds))
        return `Добавлено: «${kind.name}».`
      }
      const saved = await db.putEdited('workKinds', opened, kindFromForm(draft, kinds, opened), {
        untouched: kindFromForm(start, kinds, opened),
        revive,
      })
      if (saved.kind === 'saved') return `Сохранено: «${saved.record.name}».`
      if (saved.kind === 'over') {
        setOpened(saved.opened)
        setStart(draft)
      }
      setResult(saved)
      return null
    })
  }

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
          <span>Название</span>
          <input name="kind-name" type="text" placeholder="Статья" value={name} onChange={(event) => setName(event.target.value)} />
        </label>
        <label className="field">
          <span>Единица объёма</span>
          <input
            name="kind-unit"
            type="text"
            placeholder={`знаков, стр., шт.; пусто — «${DEFAULT_UNIT}»`}
            value={unit}
            onChange={(event) => setUnit(event.target.value)}
          />
        </label>
      </div>

      <fieldset className="work-methods">
        <legend>Методики</legend>
        {METHODS.map((method) => (
          <label key={method.id} className="work-toggle">
            <input
              type="checkbox"
              name={`kind-method-${method.id}`}
              checked={methods.includes(method.id)}
              onChange={(event) =>
                setMethods((current) =>
                  event.target.checked ? [...current, method.id] : current.filter((id) => id !== method.id),
                )
              }
            />
            <span>
              <b>{method.label}</b> <span className="muted">— {method.about}</span>
            </span>
          </label>
        ))}
        <p className="muted">Выключенная методика прячет свои поля; записанное в них остаётся и вернётся, если включить снова.</p>
      </fieldset>

      {problem && <p className="error">{problem}</p>}
      <EditedNote
        result={result}
        names={{ name: 'название', unit: 'единица объёма', methods: 'методики' }}
        onRevive={() => save(true)}
        onClose={() => (result?.kind === 'over' && dirty ? setResult(null) : onDone(''))}
      />
      {used > 0 && <p className="muted">Записей этого вида — {used}: убрать нельзя, переименовать можно.</p>}

      <div className="form__actions">
        {live && used === 0 && (
          <button
            type="button"
            className="btn btn--danger"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await db.remove('workKinds', live.id)
                return `Убрано: «${live.name}».`
              })
            }
          >
            Убрать
          </button>
        )}
        <button type="button" className="btn" disabled={busy} onClick={() => onDone('')}>
          Отмена
        </button>
        <button type="submit" className="btn btn--primary" disabled={busy}>
          {opened ? 'Сохранить' : 'Добавить'}
        </button>
      </div>
    </form>
  )
}

/** Строка напарника; тап — переименовать или убрать. */
function PartnerCard({
  partner,
  partners,
  entries,
  open,
  onOpen,
  onClose,
}: Row & { partner: Partner; partners: Partner[]; entries: WorkEntry[] }) {
  if (open) return <PartnerForm existing={partner} partners={partners} entries={entries} onDone={onClose} />
  return (
    <button type="button" className="work-entry" onClick={onOpen}>
      <span className="work-entry__title">{partner.name}</span>
      <span className="muted">записей — {entriesUsing(entries, { partnerId: partner.id })}</span>
    </button>
  )
}

/** Имя напарника: не тронули — в поле нынешнее, и писать нечего (Р-134). */
function PartnerForm({
  existing,
  partners,
  entries,
  onDone,
}: {
  existing: Partner
  partners: Partner[]
  entries: WorkEntry[]
  onDone: () => void
}) {
  const named = livePartners(partners)
  /** Убран в другом окне — нет: и «Убрать» нечего. */
  const live = named.find((partner) => partner.id === existing.id)
  const form = useFollowing(live ?? existing, (partner) => partner.name, live !== undefined)
  useUnsaved(form.dirty)
  const [result, setResult] = useState<Edited<Partner> | null>(null)
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  const used = entriesUsing(entries, { partnerId: existing.id })

  /** `true` — закрыть форму. */
  async function run(action: () => Promise<boolean>) {
    setBusy(true)
    setProblem('')
    try {
      if (await action()) onDone()
    } catch (failure) {
      setProblem(`Не записалось: ${describe(failure)}`)
    } finally {
      setBusy(false)
    }
  }

  function save(revive = false) {
    setResult(null)
    const found = nameProblem(form.draft, named, existing.id)
    if (found) {
      setProblem(found)
      return
    }
    void run(async () => {
      const saved = await db.putEdited('partners', form.opened, partnerFromForm(form.draft, form.opened), {
        untouched: partnerFromForm(form.start, form.opened),
        revive,
      })
      if (saved.kind === 'over') form.written(saved.record, form.draft)
      if (saved.kind !== 'saved') setResult(saved)
      return saved.kind === 'saved'
    })
  }

  return (
    <form
      className="form"
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        save()
      }}
    >
      <label className="field">
        <span>Имя</span>
        <input name="partner-name" type="text" value={form.draft} onChange={(event) => form.set(event.target.value)} />
      </label>
      {problem && <p className="error">{problem}</p>}
      <EditedNote
        result={result}
        names={{ name: 'имя' }}
        onRevive={() => save(true)}
        onClose={() => (result?.kind === 'over' && form.dirty ? setResult(null) : onDone())}
      />
      {used > 0 && <p className="muted">Записей с этим напарником — {used}: убрать нельзя, переименовать можно.</p>}
      <div className="form__actions">
        {live && used === 0 && (
          <button
            type="button"
            className="btn btn--danger"
            disabled={busy}
            onClick={() => void run(async () => (await db.remove('partners', live.id), true))}
          >
            Убрать
          </button>
        )}
        <button type="button" className="btn" disabled={busy} onClick={onDone}>
          Отмена
        </button>
        <button type="submit" className="btn btn--primary" disabled={busy}>
          Сохранить
        </button>
      </div>
    </form>
  )
}

/** Новый напарник — одно поле и кнопка. */
function AddPartner({ partners }: { partners: Partner[] }) {
  const [name, setName] = useState('')
  useUnsaved(differs('', name))
  const [problem, setProblem] = useState('')
  const [done, setDone] = useState('')
  const [busy, setBusy] = useState(false)

  async function add() {
    const found = nameProblem(name, livePartners(partners))
    if (found) {
      setProblem(found)
      return
    }
    setBusy(true)
    setProblem('')
    try {
      const partner = await db.put('partners', partnerFromForm(name))
      setName('')
      setDone(`Добавлен напарник: ${partner.name}.`)
    } catch (failure) {
      setProblem(`Не записалось: ${describe(failure)}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="work-add">
      <form
        className="row"
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          void add()
        }}
      >
        <input
          name="partner-new"
          type="text"
          placeholder="Имя напарника"
          aria-label="Имя напарника"
          value={name}
          onChange={(event) => {
            setName(event.target.value)
            setDone('')
          }}
        />
        <button type="submit" className="btn" disabled={busy}>
          Добавить
        </button>
      </form>
      {problem && <p className="error">{problem}</p>}
      {done && <p className="muted added">{done}</p>}
    </div>
  )
}
