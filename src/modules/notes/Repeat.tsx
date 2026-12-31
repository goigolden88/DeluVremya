import { useState } from 'react'
import { Link } from 'react-router-dom'
import { isDateStr, type DateStr } from '../../shared/core/dates.ts'
import { db } from '../../app/core.ts'
import type { Note, NoteRepeat } from '../../app/model.ts'
import type { Edited } from '../../shared/core/edited.ts'
import { EditedNote } from '../../shared/ui/EditedNote.tsx'
import { differs } from '../../shared/ui/leave.ts'
import { useUnsaved } from '../../shared/ui/useUnsaved.ts'
import { Card, type Cards } from '../../ui/card.ts'
import { useFollowing } from '../../ui/following.ts'
import { durationText, remindText } from './labels.ts'
import { NoteText, useNoteText, type NoteStore } from './NoteText.tsx'
import { ESTIMATE_CHOICES, readEstimate, withEstimate, withRemindAt } from './plan.ts'
import { parseRemindAt } from './remind.ts'
import { RemindField } from './RemindField.tsx'
import {
  amendPattern,
  chooseEvery,
  draftOfRule,
  editPattern,
  EVERY_NAMES,
  patternLine,
  patternLink,
  readRule,
  REPEAT_EVERY,
  ruleOf,
  ruleText,
  stopPattern,
  toggleWeekday,
  toPattern,
  WEEKDAY_NAMES,
  withPatternMain,
  type RuleDraft,
} from './repeat.ts'

/** Заголовок блока на «Заметках» и кнопка в карточке дела (Р-107). */
export const REPEATS_TITLE = 'Повторы'
export const REPEAT_LABEL = 'Повторять'

function describe(error: unknown): string {
  return error instanceof Error ? error.message : 'Неизвестная ошибка'
}

/**
 * Поля правила: с какого дня, как часто, до какого — по желанию. Общие
 * для формы правила в карточке и для записи дела на «Заметках» (Р-108).
 */
export function RuleFields({ draft, onChange }: { draft: RuleDraft; onChange: (part: Partial<RuleDraft>) => void }) {
  return (
    <>
      <label className="field">
        <span>С какого дня</span>
        <input
          type="date"
          name="repeat-from"
          value={draft.from}
          onChange={(event) => {
            const day = event.target.value
            if (isDateStr(day)) onChange({ from: day })
          }}
        />
      </label>

      <div className="chips rule-chips" role="group" aria-label="Как часто">
        {REPEAT_EVERY.map((every) => (
          <button
            key={every}
            type="button"
            className={draft.every === every ? 'chip chip--on' : 'chip'}
            aria-pressed={draft.every === every}
            onClick={() => onChange(chooseEvery(draft, every))}
          >
            {EVERY_NAMES[every]}
          </button>
        ))}
      </div>

      {draft.every === 'days' && (
        <label className="field">
          <span>Каждые сколько дней</span>
          <input
            name="repeat-step"
            inputMode="numeric"
            value={draft.step}
            onChange={(event) => onChange({ step: event.target.value })}
          />
        </label>
      )}
      {draft.every === 'week' && (
        <div className="chips rule-chips" role="group" aria-label="Дни недели">
          {WEEKDAY_NAMES.map((name, index) => {
            const day = index + 1
            const on = draft.weekdays.includes(day)
            return (
              <button
                key={name}
                type="button"
                className={on ? 'chip chip--on' : 'chip'}
                aria-pressed={on}
                onClick={() => onChange({ weekdays: toggleWeekday(draft.weekdays, day) })}
              >
                {name}
              </button>
            )
          })}
        </div>
      )}
      {draft.every === 'month' && (
        <label className="field">
          <span>Какого числа — в коротком месяце последний день</span>
          <input
            name="repeat-month-day"
            inputMode="numeric"
            value={draft.monthDay}
            onChange={(event) => onChange({ monthDay: event.target.value })}
          />
        </label>
      )}

      <label className="field">
        <span>До какого дня — по желанию</span>
        <input
          type="date"
          name="repeat-until"
          min={draft.from}
          value={draft.until}
          onChange={(event) => onChange({ until: event.target.value })}
        />
      </label>
    </>
  )
}

/** Что отдаёт форма правила. */
type SentRule = {
  rule: NoteRepeat
  /** В самом правиле есть несохранённое: отправляя его, о нём не спрашивают (Р-132). */
  typed: boolean
  /** Правило, с которым форму открыли, и оно же, собранное из нетронутых полей. */
  opened: NoteRepeat | null
  untouched: NoteRepeat | null
  revive: boolean
}

/**
 * Правило повтора: поля и кнопка. Кривое — причина под кнопкой,
 * ничего не пишется. Не тронули — в полях нынешнее правило (Р-135).
 */
function RuleForm({
  rule,
  from,
  alive = true,
  submit,
  onSave,
  onCancel,
  onGone,
}: {
  rule: NoteRepeat | null
  from: DateStr
  /** Повтор не остановлен в другом окне. */
  alive?: boolean
  submit: string
  /** Отдаёт, чем кончилось, — форма скажет о помехах. Пусто — отвечает карточка. */
  onSave: (sent: SentRule) => void | Promise<Edited<Note> | null>
  onCancel: () => void
  /** «Оставить удалённым»: закрыть карточку. */
  onGone?: () => void
}) {
  const form = useFollowing<NoteRepeat | null, RuleDraft>(rule, (each) => draftOfRule(each, from), alive)
  const [error, setError] = useState('')
  const [answer, setAnswer] = useState<Edited<Note> | null>(null)
  useUnsaved(form.dirty)
  const change = (part: Partial<RuleDraft>) => {
    setError('')
    form.set({ ...form.draft, ...part })
  }

  async function save(revive = false) {
    setAnswer(null)
    const read = readRule(form.draft)
    if ('error' in read) {
      setError(read.error)
      return
    }
    const clean = readRule(form.start)
    const saved = await onSave({
      rule: read.rule,
      typed: form.dirty,
      opened: form.opened,
      untouched: 'error' in clean ? null : clean.rule,
      revive,
    })
    if (!saved) return
    if (saved.kind !== 'gone') form.written(ruleOf(saved.record), form.draft)
    setAnswer(saved)
  }

  return (
    <form
      className="form"
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      <RuleFields draft={form.draft} onChange={change} />
      {error && <p className="error">{error}</p>}
      <EditedNote
        result={answer}
        names={{ repeat: 'правило' }}
        onRevive={() => void save(true)}
        onClose={() => {
          setAnswer(null)
          if (answer?.kind === 'gone') onGone?.()
          else if (!form.dirty) onCancel()
        }}
      />
      <div className="row row--wrap">
        <button type="submit" className="btn">
          {submit}
        </button>
        <button type="button" className="link-btn" onClick={onCancel}>
          Отмена
        </button>
      </div>
    </form>
  )
}

/**
 * «Повторять» в карточке дела — на «Заметках» и в плане (Р-107). Дело
 * становится повтором: уходит в блок «Повторы», а в план встают его пункты.
 * Первый день — день, на который дело стоит, иначе сегодня. Карточка при этом
 * закрывается: набраны ещё текст или оценка — сначала вопрос (Р-132).
 */
export function RepeatSetup({
  note,
  today,
  cards,
  onTouch,
}: {
  note: Note
  today: DateStr
  /** Счёт набранного в карточке, где стоит форма. */
  cards: Cards
  /** Записать поверх свежей записи; нет её — отвечает карточка. */
  onTouch: (change: (fresh: Note) => Note) => Promise<unknown>
}) {
  const [open, setOpen] = useState(false)
  const from = note.plannedFor !== null && isDateStr(note.plannedFor) ? note.plannedFor : today

  if (!open) {
    return (
      <div className="row row--wrap">
        <button type="button" className="btn" aria-expanded={false} onClick={() => setOpen(true)}>
          {REPEAT_LABEL}
        </button>
      </div>
    )
  }
  return (
    <>
      <span className="plan__label">{REPEAT_LABEL}</span>
      <RuleForm
        rule={null}
        from={from}
        submit="Повторять"
        onSave={({ rule, typed }) => cards.ask(() => void onTouch((fresh) => toPattern(fresh, rule)), typed)}
        onCancel={() => setOpen(false)}
      />
    </>
  )
}

/** У пункта повтора в плане: из какого он повтора и где повтор правится. */
export function RepeatOrigin({ pattern }: { pattern: Note }) {
  return (
    <p className="muted">
      Повтор: {patternLine(pattern)}. <Link to={patternLink(pattern.id)}>Править повтор</Link> — на «Заметках»,
      в «{REPEATS_TITLE}».
    </p>
  )
}

type ItemProps = {
  pattern: Note
  today: DateStr
  open: boolean
  /** Счёт набранного у списка, который держит открытую карточку (Р-132). */
  cards: Cards
  onToggle: () => void
  /** Закрыть карточку без вопроса: повтор остановлен. */
  onClose: () => void
  onError: (message: string) => void
  /** Якорь строки — к нему прокручивает переход из плана и ленты. */
  anchor: string
}

/** Строка повтора в блоке «Повторы»: текст и правило словами, тап — правка (Р-107). */
export function RepeatItem({ pattern, today, open, cards, onToggle, onClose, onError, anchor }: ItemProps) {
  const meta = [patternLine(pattern)]
  if (pattern.estMin !== undefined) meta.push(durationText(pattern.estMin))
  const remindAt = parseRemindAt(pattern.remindAt)
  if (remindAt !== null) meta.push(remindText(remindAt))
  if (pattern.main) meta.push('главное')
  return (
    <li className="note" id={anchor}>
      <button type="button" className="plain-btn note__main" aria-expanded={open} onClick={onToggle}>
        <span className="note__text">{pattern.text}</span>
      </button>
      <span className="muted note__meta">{meta.join(' · ')}</span>
      {open && (
        <Card cards={cards}>
          <RepeatCard pattern={pattern} today={today} onClose={onClose} onError={onError} />
        </Card>
      )}
    </li>
  )
}

/**
 * Повтор пишется вместе со своими пунктами — одной транзакцией, по записям,
 * какие лежат сейчас (Р-135). С удалёнными: правило вернулось в тот же день —
 * вернётся и сегодняшний пункт (Р-117).
 */
function patternStore(today: DateStr): NoteStore {
  const write = (plan: (fresh: Note[]) => Note[]) => db.updateMany('notes', plan, { includeDeleted: true })
  return {
    async edit(opened, edited, options) {
      let result: Edited<Note> = { kind: 'gone', was: undefined }
      await write((fresh) => {
        const amended = amendPattern(fresh, opened, edited, today, options)
        result = amended.result
        return amended.records
      })
      return result
    },
    async update(id, change) {
      let next: Note | null = null
      await write((fresh) => {
        const lying = fresh.find((each) => each.id === id && !each.deleted)
        if (!lying) return []
        next = change(lying) ?? lying
        return editPattern(lying, next, fresh, today)
      })
      return next
    },
  }
}

/**
 * Правка повтора: текст, оценка, час напоминания, «главное», правило, «Остановить повтор».
 * Правка уходит и в пункты с сегодняшнего дня, ещё не отмеченные; прошлые
 * и сделанные — как были.
 */
function RepeatCard({
  pattern,
  today,
  onClose,
  onError,
}: {
  pattern: Note
  today: DateStr
  onClose: () => void
  onError: (message: string) => void
}) {
  const store = patternStore(today)
  const text = useNoteText(pattern, { onError, onGone: onClose, store })
  const [estimate, setEstimate] = useState('')
  const [estimateError, setEstimateError] = useState('')
  const [ruleOpen, setRuleOpen] = useState(false)
  useUnsaved(text.dirty || differs('', estimate))
  const rule = ruleOf(pattern)

  async function saveRule({ rule: next, opened: before, untouched, revive }: SentRule): Promise<Edited<Note> | null> {
    // Открывали живой: метка остановки, пришедшая потом, — не то, с чем форму открыли.
    const { deleted: _deleted, ...alive } = pattern
    // Правило не читалось — отсчёт от него самого: предложенное вместо него — уже правка.
    const opened: Note = before === null ? alive : { ...alive, repeat: before }
    try {
      const saved = await store.edit(opened, { ...opened, repeat: next }, {
        untouched: before === null || untouched === null ? opened : { ...opened, repeat: untouched },
        revive,
      })
      if (saved.kind === 'saved') setRuleOpen(false)
      return saved
    } catch (failure) {
      onError(describe(failure))
      return null
    }
  }

  async function stop() {
    if (!window.confirm(`Остановить повтор «${pattern.text}»? Не отмеченные пункты с сегодняшнего дня уберутся.`)) return
    try {
      await db.updateMany('notes', (fresh) => {
        const lying = fresh.find((each) => each.id === pattern.id)
        return lying ? stopPattern(lying, fresh, today) : []
      })
      onClose()
    } catch (failure) {
      onError(describe(failure))
    }
  }

  const putEstimate = (minutes: number | null) => text.touch((fresh) => withEstimate(fresh, minutes))

  async function saveEstimate() {
    const read = readEstimate(estimate)
    if ('error' in read) {
      setEstimateError(read.error)
      return
    }
    setEstimateError('')
    // Не записалось — набранное остаётся; дописанное, пока писалось, — тоже.
    if (await putEstimate(read.minutes)) setEstimate((now) => (now === estimate ? '' : now))
  }

  return (
    <div className="form note__card">
      <NoteText form={text} name="repeat-text" rows={2} />

      <div className="chips" role="group" aria-label="Оценка">
        {ESTIMATE_CHOICES.map((minutes) => (
          <button
            key={minutes}
            type="button"
            className={pattern.estMin === minutes ? 'chip chip--on' : 'chip'}
            aria-pressed={pattern.estMin === minutes}
            onClick={() => void putEstimate(pattern.estMin === minutes ? null : minutes)}
          >
            {durationText(minutes)}
          </button>
        ))}
      </div>
      <form
        className="row"
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          void saveEstimate()
        }}
      >
        <input
          name="repeat-estimate"
          inputMode="numeric"
          placeholder="Своя оценка, минут"
          value={estimate}
          onChange={(event) => setEstimate(event.target.value)}
        />
        <button type="submit" className="btn">
          Поставить
        </button>
      </form>
      {estimateError && <p className="error">{estimateError}</p>}

      <RemindField
        name="repeat-remind"
        note={pattern}
        time={parseRemindAt(pattern.remindAt)}
        onPick={(time) => void text.touch((fresh) => withRemindAt(fresh, time))}
      />

      <div className="chips" role="group" aria-label="Главное">
        <button
          type="button"
          className={pattern.main ? 'chip chip--on' : 'chip'}
          aria-pressed={Boolean(pattern.main)}
          onClick={() => void text.touch((fresh) => withPatternMain(fresh, !pattern.main))}
        >
          ★ Главное
        </button>
      </div>

      <span className="plan__label">Правило</span>
      {ruleOpen ? (
        <RuleForm
          rule={rule}
          from={today}
          alive={!pattern.deleted}
          submit="Сохранить правило"
          onSave={saveRule}
          onCancel={() => setRuleOpen(false)}
          onGone={onClose}
        />
      ) : (
        <div className="row row--wrap">
          <span>{rule === null ? patternLine(pattern) : ruleText(rule)}</span>
          <button type="button" className="link-btn" onClick={() => setRuleOpen(true)}>
            Изменить
          </button>
        </div>
      )}

      <div className="row row--wrap">
        <button type="button" className="btn btn--danger" onClick={() => void stop()}>
          Остановить повтор
        </button>
      </div>
    </div>
  )
}
