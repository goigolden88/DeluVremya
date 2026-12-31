import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { addDays, isDateStr, type DateStr } from '../../shared/core/dates.ts'
import { db } from '../../app/core.ts'
import type { Note } from '../../app/model.ts'
import { differs } from '../../shared/ui/leave.ts'
import { useUnsaved } from '../../shared/ui/useUnsaved.ts'
import { Card, type Cards } from '../../ui/card.ts'
import { goalLink, goalTitle, type GoalPick } from './goal.ts'
import { listLink, markDone, reopen, withGoal, withList } from './inbox.ts'
import {
  deleteConfirm,
  durationText,
  firstLine,
  listLine,
  MOVE_TITLE,
  remindText,
  shortText,
  SPAN_ERROR,
  spanText,
  UNPLAN,
} from './labels.ts'
import { listName, type ListPick, type Trip } from './list.ts'
import { NoteText, useNoteText } from './NoteText.tsx'
import { changesList, ESTIMATE_CHOICES, readEstimate, spanEnd, withEstimate, withPlan, withSpan } from './plan.ts'
import { canRemind, pickRemindAt, remindAtOf } from './remind.ts'
import { RemindField } from './RemindField.tsx'
import { patternIdOf } from './repeat.ts'
import { RepeatOrigin, RepeatSetup } from './Repeat.tsx'

function describe(error: unknown): string {
  return error instanceof Error ? error.message : 'Неизвестная ошибка'
}

/**
 * Куда поставить: сегодня, завтра, любой день (Р-37). Кнопки дня, где запись
 * уже стоит, нет — ставить туда незачем. Общая для карточки пункта плана
 * и карточки дела на «Заметках».
 */
export function PlanButtons({ note, today, onMove }: { note: Note; today: DateStr; onMove: (day: DateStr) => void }) {
  const tomorrow = addDays(today, 1)
  return (
    <>
      <div className="row row--wrap">
        {note.plannedFor !== today && (
          <button type="button" className="btn" onClick={() => onMove(today)}>
            На сегодня
          </button>
        )}
        {note.plannedFor !== tomorrow && (
          <button type="button" className="btn" onClick={() => onMove(tomorrow)}>
            На завтра
          </button>
        )}
      </div>
      {/* Пустое значение после выбора: поле — кнопка «на день», а не хранилище даты. */}
      <label className="field">
        <span>На день</span>
        <input
          type="date"
          name="plan-day"
          min={today}
          value=""
          onChange={(event) => {
            const day = event.target.value
            if (isDateStr(day) && day >= today) onMove(day)
          }}
        />
      </label>
    </>
  )
}

/**
 * Поле «Замысел» (Р-31, Р-138): общее для карточки пункта плана и карточки
 * записи на «Заметках». Выбирать не из чего — поля нет.
 */
export function GoalField({
  name,
  pick: { goal, choices },
  onPick,
}: {
  name: string
  pick: GoalPick
  onPick: (goalId: string | null) => void
}) {
  if (choices.length === 0) return null
  return (
    <label className="field">
      <span>Замысел</span>
      <select name={name} value={goal?.id ?? ''} onChange={(event) => onPick(event.target.value || null)}>
        <option value="">— без замысла —</option>
        {choices.map((each) => (
          <option key={each.id} value={each.id}>
            {firstLine(each.text)}
          </option>
        ))}
      </select>
    </label>
  )
}

/**
 * Поле «Список» (Р-143) — рядом с «Замыслом» и от него отдельно: одно другого не
 * снимает. Списков нет или это не дело — поля нет.
 */
export function ListField({
  name,
  pick: { list, choices },
  onPick,
}: {
  name: string
  pick: ListPick
  onPick: (listId: string | null) => void
}) {
  if (choices.length === 0) return null
  return (
    <label className="field">
      <span>Список</span>
      <select name={name} value={list?.id ?? ''} onChange={(event) => onPick(event.target.value || null)}>
        <option value="">— без списка —</option>
        {choices.map((each) => (
          <option key={each.id} value={each.id}>
            {listName(each)}
          </option>
        ))}
      </select>
    </label>
  )
}

/**
 * Где ещё стоит дело — ссылками под его текстом (Р-138, Р-143): «Мастерская · в списке
 * „Покупки“». Название замысла обрезано стилями, целиком — в подсказке. Экран замысла
 * не называет замысел, экран списка — список: там это `null`.
 */
export function Places({ goal, list }: { goal: Note | null; list: Note | null }) {
  const title = goal === null ? '' : goalTitle(goal)
  return (
    <>
      {goal !== null && (
        <span className={list === null ? 'plan-item__goal' : 'plan-item__goal plan-item__goal--more'}>
          <Link className="note__meta" to={goalLink(goal.id)} title={title} aria-label={`Замысел: ${title}`}>
            <span>{title}</span>
          </Link>
          {list !== null && (
            <span className="muted note__meta" aria-hidden="true">
              ·
            </span>
          )}
        </span>
      )}
      {list !== null && (
        <span className="plan-item__list">
          <Link className="note__meta" to={listLink(list.id)}>
            {listLine(listName(list))}
          </Link>
        </span>
      )}
    </>
  )
}

/** У дела «весь список» — сколько в нём осталось, ссылкой на его экран (Р-142). */
function TripLine({ trip: { list, left } }: { trip: Trip }) {
  return (
    <span className="plan-item__goal plan-item__trip">
      <Link className="note__meta" to={listLink(list.id)} aria-label={`Список «${listName(list)}»: ${left}`}>
        <span>{left} →</span>
      </Link>
    </span>
  )
}

/**
 * Перенос пункта (Р-80): на завтра, любой день или из плана — в неразобранное, к своему
 * замыслу или списку (Р-143). Одни и те же кнопки — под ↷ в строке и в карточке пункта.
 */
function MoveButtons({
  note,
  today,
  ask,
  onError,
  onMoved,
}: {
  note: Note
  today: DateStr
  /** Перенос уносит карточку пункта: набранное в ней — сначала вопрос (Р-132). */
  ask: (go: () => void) => void
  onError: (message: string) => void
  onMoved?: () => void
}) {
  async function move(day: DateStr | null) {
    try {
      await db.update('notes', note.id, (fresh) => withPlan(fresh, day))
      onMoved?.()
    } catch (failure) {
      onError(describe(failure))
    }
  }

  return (
    <div className="plan-move">
      <PlanButtons note={note} today={today} onMove={(day) => ask(() => void move(day))} />
      <div className="row row--wrap">
        <button type="button" className="btn" onClick={() => ask(() => void move(null))}>
          {UNPLAN}
        </button>
      </div>
    </div>
  )
}

type Place = { first: boolean; last: boolean; onMove: (step: -1 | 1) => void }

type RowProps = {
  note: Note
  today: DateStr
  open: boolean
  /** Счёт набранного у списка, который держит открытую карточку (Р-132). */
  cards: Cards
  onToggle: () => void
  /** Закрыть карточку без вопроса: запись удалили. */
  onClose: () => void
  onError: (message: string) => void
  /** Галочка «сделано» в строке — у пунктов сегодняшнего дня и сделанного вне плана. */
  check?: boolean
  /** Главное ли — звездой; без `onMain` звезды нет, у дела на период — тоже (Р-101). */
  main?: boolean
  onMain?: () => void
  /** Серая строка под текстом: день пункта, откуда он. Нет — у дела на период его период. */
  meta?: string
  /** Кнопки прямо в строке — у хвоста прошлых дней (Р-34). */
  actions?: ReactNode
  /** Кнопка ↷ «Перенести» в строке — у открытых пунктов плана и «Впереди» (Р-80). */
  move?: boolean
  /** Место среди открытых пунктов дня: «Выше» и «Ниже» в карточке (Р-75). */
  place?: Place
  /** Повтор, из которого встал пункт (Р-107): в карточке — ссылка на его правку. */
  pattern?: Note | null
  /** Замысел пункта — в строке ссылкой, в карточке выбором (Р-138). */
  pick: GoalPick
  /** Список дела — так же: ссылкой и выбором (Р-143). */
  lists: ListPick
  /** Дело «весь список»: какой это список и сколько в нём осталось (Р-142). */
  trip?: Trip | null
  /** «Сделано» поставлено или снято и записано — галочкой или в карточке; `note` — какой стала (Р-119). */
  onMarked?: ((note: Note) => void) | undefined
  /** Что показать под пунктом — у последнего отмеченного (Р-119). */
  below?: ReactNode
  /** «Начать» (Р-149): у главного — под строкой, у прочих — первой в карточке. */
  start?: ReactNode
  /** Подсказка у кнопок оценки в карточке: сколько вышло в прошлый раз (Р-151). */
  previous?: ReactNode
}

/**
 * Строка пункта плана: галочка, текст, оценка, звезда главного. Тап по
 * тексту раскрывает карточку на месте, как у заметки (Р-30).
 */
export function PlanRow({
  note,
  today,
  open,
  cards,
  onToggle,
  onClose,
  onError,
  check = false,
  main = false,
  onMain,
  meta,
  actions,
  move = false,
  place,
  pattern = null,
  pick,
  lists,
  trip = null,
  onMarked,
  below,
  start,
  previous,
}: RowProps) {
  const done = note.status === 'done'
  const name = shortText(note.text)
  const [moving, setMoving] = useState(false)
  const movable = move && note.status === 'open'
  // Час — только у того, о чём ещё напомнит: сделанное и просроченное молчат (Р-154).
  const remindAt = canRemind(note, today) ? remindAtOf(note, pattern) : null
  const line = [meta ?? spanText(note), remindAt && remindText(remindAt)].filter(Boolean).join(' · ')
  const star = spanEnd(note) === null ? onMain : undefined
  // Галочка и перенос уносят только свою карточку: набранное в чужой — не повод спрашивать.
  const ask = (go: () => void) => (open ? cards.ask(go) : go())

  async function toggleDone() {
    try {
      const next = await db.update('notes', note.id, (fresh) => (done ? reopen(fresh) : markDone(fresh, today)))
      if (next) onMarked?.(next)
    } catch (failure) {
      onError(describe(failure))
    }
  }

  return (
    <li className={done ? 'plan-item plan-item--done' : 'plan-item'}>
      <div className="plan-item__row">
        {check && (
          <button
            type="button"
            className="check-btn"
            aria-pressed={done}
            aria-label={`${done ? 'Не сделано' : 'Сделано'}: ${name}`}
            onClick={() => ask(() => void toggleDone())}
          >
            <span className="check-btn__box" aria-hidden="true">
              {done ? '✓' : ''}
            </span>
          </button>
        )}
        <button type="button" className="plain-btn plan-item__text" aria-expanded={open} onClick={onToggle}>
          {note.text}
        </button>
        {note.estMin !== undefined && <span className="muted plan-item__est">{durationText(note.estMin)}</span>}
        {movable && (
          <button
            type="button"
            className="move-btn"
            aria-expanded={moving}
            aria-label={`Перенести: ${name}`}
            onClick={() => setMoving(!moving)}
          >
            ↷
          </button>
        )}
        {star && (
          <button
            type="button"
            className="star-btn"
            aria-pressed={main}
            aria-label={`${main ? 'Снять главное' : 'Сделать главным'}: ${name}`}
            onClick={star}
          >
            {main ? '★' : '☆'}
          </button>
        )}
      </div>
      {pick.goal === null && lists.list === null && trip === null ? (
        line && <span className="muted note__meta">{line}</span>
      ) : (
        <div className={check && !line ? 'plan-item__under plan-item__under--text' : 'plan-item__under'}>
          {line && <span className="muted note__meta">{line}</span>}
          {trip !== null && <TripLine trip={trip} />}
          <Places goal={pick.goal} list={lists.list} />
        </div>
      )}
      {below}
      {main && start}
      {actions}
      {movable && moving && (
        <MoveButtons
          note={note}
          today={today}
          ask={ask}
          onError={onError}
          onMoved={() => setMoving(false)}
        />
      )}
      {open && (
        <Card cards={cards}>
          <PlanCard
            note={note}
            today={today}
            withDone={!check}
            place={place}
            pattern={pattern}
            pick={pick}
            lists={lists}
            cards={cards}
            onClose={onClose}
            onError={onError}
            onMarked={onMarked}
            start={main ? undefined : start}
            previous={previous}
          />
        </Card>
      )}
    </li>
  )
}

/**
 * Карточка пункта: текст, замысел и список, оценка, час напоминания, другой день, «Убрать из плана»,
 * «Повторять» — или, у пункта повтора, откуда он (Р-107), — «Сделано»,
 * где в строке нет галочки, и «Удалить». Пишется своё поле поверх свежей
 * записи (Р-135). Общая для «Сегодня», экрана замысла и экрана списка.
 */
export function PlanCard({
  note,
  today,
  withDone,
  place,
  pattern,
  pick,
  lists,
  cards,
  onClose,
  onError,
  onMarked,
  onRelink,
  actions,
  start,
  previous,
}: {
  note: Note
  today: DateStr
  withDone: boolean
  place?: Place | undefined
  pattern: Note | null
  pick: GoalPick
  lists: ListPick
  cards: Cards
  onClose: () => void
  onError: (message: string) => void
  onMarked?: ((note: Note) => void) | undefined
  /**
   * Смена замысла или списка уводит дело с экрана — пишет её сам экран (Р-139, Р-143):
   * `true` — взял на себя. Нет — пишет карточка: место в плане от них не зависит.
   */
  onRelink?: (change: (note: Note) => Note) => boolean
  /** Свои кнопки экрана — рядом с «Удалить». */
  actions?: ReactNode
  /** «Начать» — у пункта сегодняшнего плана (Р-149); у экранов замысла и списка её нет. */
  start?: ReactNode
  /** Сколько вышло в прошлый раз (Р-151) — только на «Сегодня»: день планируют там. */
  previous?: ReactNode
}) {
  const text = useNoteText(note, { onError, onGone: onClose })
  const [estimate, setEstimate] = useState('')
  const [estimateError, setEstimateError] = useState('')
  const [spanError, setSpanError] = useState('')
  // Отвергнутая оценка остаётся в поле — и считается набранной.
  useUnsaved(text.dirty || differs('', estimate))
  const isOpen = note.status === 'open'
  // Первый и последний день периода; у кривого дня плана периода не выбрать.
  const from = note.plannedFor !== null && isDateStr(note.plannedFor) ? note.plannedFor : null
  const to = spanEnd(note)

  async function finish() {
    const next = await text.touch((fresh) => markDone(fresh, today))
    if (next) onMarked?.(next)
  }

  /** Срок: у обычного пункта карточка на месте, у главного и у хвоста — переезжает (Р-132). */
  function saveSpan(day: DateStr | null) {
    const go = () => void text.touch((fresh) => withSpan(fresh, day))
    if (changesList(note, withSpan(note, day), today)) cards.ask(go)
    else go()
  }

  async function remove() {
    if (!window.confirm(deleteConfirm(note.text))) return
    try {
      await db.remove('notes', note.id)
      onClose()
    } catch (failure) {
      onError(describe(failure))
    }
  }

  function relink(change: (each: Note) => Note) {
    if (!onRelink?.(change)) void text.touch(change)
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
    <div className="form plan-card">
      {start}
      <NoteText form={text} name="plan-note-text" rows={2} />

      {/* Место в плане от них не зависит, и вопроса о набранном нет. Пункт повтора — только он сам (Р-138). */}
      <GoalField name="plan-goal" pick={pick} onPick={(id) => relink((each) => withGoal(each, id))} />
      <ListField name="plan-list" pick={lists} onPick={(id) => relink((each) => withList(each, id))} />

      {/* Оценка необязательна: без неё пункт просто не входит в сумму (Р-35). */}
      <div className="chips" role="group" aria-label="Оценка">
        {ESTIMATE_CHOICES.map((minutes) => (
          <button
            key={minutes}
            type="button"
            className={note.estMin === minutes ? 'chip chip--on' : 'chip'}
            aria-pressed={note.estMin === minutes}
            onClick={() => void putEstimate(note.estMin === minutes ? null : minutes)}
          >
            {durationText(minutes)}
          </button>
        ))}
      </div>
      {/* Под кнопками, а не над: строка встаёт, когда прочитан учёт, и кнопки под пальцем не сдвигает. */}
      {previous}
      <form
        className="row"
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          void saveEstimate()
        }}
      >
        <input
          name="plan-estimate"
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
      {note.estMin !== undefined && (
        <button type="button" className="link-btn" onClick={() => void putEstimate(null)}>
          Без оценки
        </button>
      )}

      {/* Час напоминания (Р-154): у просроченного звонить не в чем — появится, когда дело перенесут. */}
      {canRemind(note, today) && (
        <RemindField
          name="plan-remind"
          note={note}
          time={remindAtOf(note, pattern)}
          onPick={(time) => void text.touch((fresh) => pickRemindAt(fresh, time))}
        />
      )}

      {/* Дело на период (Р-101): последний день — позже первого, один день — обычное дело. */}
      {isOpen && from !== null && (
        <>
          <label className="field">
            <span>По какой день</span>
            <input
              type="date"
              name="plan-to"
              min={addDays(from, 1)}
              value={to ?? ''}
              onChange={(event) => {
                const day = event.target.value
                // День не позже начала не пишется, но и не молчит: поле обходят ввод с клавиатуры и Safari.
                const early = isDateStr(day) && day <= from
                setSpanError(early ? SPAN_ERROR : '')
                if (day === '') saveSpan(null)
                else if (isDateStr(day) && day > from) saveSpan(day)
              }}
            />
          </label>
          {spanError && <p className="error">{spanError}</p>}
          {to !== null && (
            <button type="button" className="link-btn" onClick={() => saveSpan(null)}>
              Один день — без периода
            </button>
          )}
        </>
      )}

      {/* Порядок пунктов дня (Р-75). */}
      {place && (
        <div className="row row--wrap">
          <button type="button" className="btn" disabled={place.first} onClick={() => place.onMove(-1)}>
            ↑ Выше
          </button>
          <button type="button" className="btn" disabled={place.last} onClick={() => place.onMove(1)}>
            ↓ Ниже
          </button>
        </div>
      )}

      {isOpen && (
        <>
          <span className="plan__label">{MOVE_TITLE}</span>
          <MoveButtons note={note} today={today} ask={cards.ask} onError={onError} />
        </>
      )}

      {/* Пункт повтора правится сам по себе; повтор целиком — на «Заметках» (Р-107). */}
      {pattern !== null ? (
        <RepeatOrigin pattern={pattern} />
      ) : (
        isOpen && patternIdOf(note) === null && <RepeatSetup note={note} today={today} cards={cards} onTouch={text.touch} />
      )}

      <div className="row row--wrap">
        {withDone && isOpen && (
          <button type="button" className="btn" onClick={() => cards.ask(() => void finish())}>
            Сделано
          </button>
        )}
        {actions}
        <button type="button" className="btn btn--danger" onClick={() => void remove()}>
          Удалить
        </button>
      </div>
    </div>
  )
}
