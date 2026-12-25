import { useState } from 'react'
import { Link } from 'react-router-dom'
import { db } from '../../app/core.ts'
import type { Partner, WorkEntry, WorkKind } from '../../app/model.ts'
import { Fold } from '../../shared/ui/Fold.tsx'
import { differs } from '../../shared/ui/leave.ts'
import { useUnsaved } from '../../shared/ui/useUnsaved.ts'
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
 */
export function WorkKinds() {
  const work = useWork()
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
          {kinds.map((kind) => (
            <li key={kind.id}>
              <KindCard kind={kind} kinds={work.kinds} entries={work.entries} />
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
          {partners.map((partner) => (
            <li key={partner.id}>
              <PartnerCard partner={partner} partners={work.partners} entries={work.entries} />
            </li>
          ))}
        </ul>
        <AddPartner partners={work.partners} />
      </Fold>
    </>
  )
}

/** Строка вида; тап — форма правки. */
function KindCard({ kind, kinds, entries }: { kind: WorkKind; kinds: WorkKind[]; entries: WorkEntry[] }) {
  const [open, setOpen] = useState(false)
  const on = methodsOf(kind)
  if (open) return <KindForm kinds={kinds} existing={kind} entries={entries} onDone={() => setOpen(false)} />
  return (
    <button type="button" className="work-entry" onClick={() => setOpen(true)}>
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

/** Форма вида: название, единица, методики переключателями. */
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
  const [start] = useState(draft)
  useUnsaved(differs(start, draft))
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  const used = existing ? entriesUsing(entries, { kindId: existing.id }) : 0

  async function run(action: () => Promise<string>) {
    setBusy(true)
    setProblem('')
    try {
      onDone(await action())
    } catch (failure) {
      setProblem(`Не записалось: ${describe(failure)}`)
    } finally {
      setBusy(false)
    }
  }

  function save() {
    const found = nameProblem(name, liveKinds(kinds), existing?.id)
    if (found) {
      setProblem(found)
      return
    }
    void run(async () => {
      const kind = await db.put('workKinds', kindFromForm({ name, unit, methods }, kinds, existing))
      return `${existing ? 'Сохранено' : 'Добавлено'}: «${kind.name}».`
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
      {existing && used > 0 && <p className="muted">Записей этого вида — {used}: убрать нельзя, переименовать можно.</p>}

      <div className="form__actions">
        {existing && used === 0 && (
          <button
            type="button"
            className="btn btn--danger"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await db.remove('workKinds', existing.id)
                return `Убрано: «${existing.name}».`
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
          {existing ? 'Сохранить' : 'Добавить'}
        </button>
      </div>
    </form>
  )
}

/** Строка напарника; тап — переименовать или убрать. */
function PartnerCard({ partner, partners, entries }: { partner: Partner; partners: Partner[]; entries: WorkEntry[] }) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState(partner.name)
  useUnsaved(open && differs(partner.name, name))
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  const used = entriesUsing(entries, { partnerId: partner.id })

  if (!open) {
    return (
      <button type="button" className="work-entry" onClick={() => setOpen(true)}>
        <span className="work-entry__title">{partner.name}</span>
        <span className="muted">записей — {used}</span>
      </button>
    )
  }

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setProblem('')
    try {
      await action()
      setOpen(false)
    } catch (failure) {
      setProblem(`Не записалось: ${describe(failure)}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      className="form"
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        const found = nameProblem(name, livePartners(partners), partner.id)
        if (found) setProblem(found)
        else void run(async () => void (await db.put('partners', partnerFromForm(name, partner))))
      }}
    >
      <label className="field">
        <span>Имя</span>
        <input name="partner-name" type="text" value={name} onChange={(event) => setName(event.target.value)} />
      </label>
      {problem && <p className="error">{problem}</p>}
      {used > 0 && <p className="muted">Записей с этим напарником — {used}: убрать нельзя, переименовать можно.</p>}
      <div className="form__actions">
        {used === 0 && (
          <button
            type="button"
            className="btn btn--danger"
            disabled={busy}
            onClick={() => void run(async () => void (await db.remove('partners', partner.id)))}
          >
            Убрать
          </button>
        )}
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() => {
            setOpen(false)
            setName(partner.name)
            setProblem('')
          }}
        >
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
