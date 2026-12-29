import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { addDays, isDateStr, type DateStr } from '../shared/core/dates.ts'
import { db } from '../app/core.ts'
import type { Note, NoteKind } from '../app/model.ts'
import { captureDraft, type CaptureWhen } from '../modules/notes/capture.ts'
import { goalTitle } from '../modules/notes/goal.ts'
import {
  DEFAULT_KIND,
  goalOf,
  goalsOf,
  groupByMonth,
  inboxOf,
  kindCounts,
  listIdOf,
  listOf,
  markDone,
  matchesQuery,
  NOTE_KINDS,
  queryWords,
  reopen,
  withList,
} from '../modules/notes/inbox.ts'
import {
  ageText,
  doneLine,
  KIND_NAMES,
  KIND_PLURALS,
  LISTS_TITLE,
  monthHeading,
  PLACE_LABEL,
  PLACE_LATER,
  plannedCountText,
  plannedLine,
  relistedLine,
  savedLine,
  savedToList,
  shortText,
  shownText,
  SOMEDAY_TITLE,
  UNSORTED_TITLE,
} from '../modules/notes/labels.ts'
import { addedStands, addToList, listDraft, listName, listsOf, undoAdded, type Added } from '../modules/notes/list.ts'
import { ListPreview } from '../modules/notes/ListPreview.tsx'
import { liveOf, placed, useHeldNote } from '../modules/notes/heldNote.ts'
import { noteAnchor, NoteItem } from '../modules/notes/NoteItem.tsx'
import { plannedCount, withPlan } from '../modules/notes/plan.ts'
import { draftOfRule, patternLine, patternsOf, stopPattern, type RuleDraft } from '../modules/notes/repeat.ts'
import { REPEAT_LABEL, RepeatItem, REPEATS_TITLE, RuleFields } from '../modules/notes/Repeat.tsx'
import { answerStands, fromSomeday, somedayOf } from '../modules/notes/review.ts'
import { useNotes } from '../modules/notes/useNotes.ts'
import { Fold } from '../shared/ui/Fold.tsx'
import { differs } from '../shared/ui/leave.ts'
import { useUnsaved } from '../shared/ui/useUnsaved.ts'
import { useCards, useTyped } from '../ui/card.ts'
import { useSettled } from '../ui/useSettled.ts'
import { monthFoldedByDefault } from '../shared/ui/monthFold.ts'
import { useScreenNames } from '../ui/useScreenNames.ts'
import { useToday } from '../shared/ui/useToday.ts'
import { observedIds } from './review.ts'
import { useReviews } from './useReview.ts'

/** Чипы отбора неразобранного: замыслы живут своим блоком (Р-31). */
const UNSORTED_KINDS = NOTE_KINDS.filter((kind) => kind !== 'goal')

/** Куда дело при записи (Р-73, Р-108): чип под видом; не выбран — в неразобранное. */
type Choice = 'today' | 'tomorrow' | 'other' | 'repeat'

const CHOICE_NAMES: Record<Choice, string> = {
  today: 'На сегодня',
  tomorrow: 'На завтра',
  other: 'Другой день',
  repeat: REPEAT_LABEL,
}

const CHOICES = Object.keys(CHOICE_NAMES) as Choice[]

function describe(error: unknown): string {
  return error instanceof Error ? error.message : 'Неизвестная ошибка'
}

/**
 * Заметки (Р-32) — адрес `/inbox`: одна точка захвата всего, что пришло
 * в голову или прилетело ссылкой, — замена «Избранному» Телеграма.
 * Здесь лежит неразобранное: дела отсюда уходят в план дня, мысли —
 * в обзор недели. Замыслы — своим блоком (Р-31). Наблюдений недели здесь
 * нет — они в ленте и в обзоре (Р-106).
 *
 * Сюда же приходит то, чем поделились: `launch.ts` кладёт текст
 * в `?shared=` (Р-16). Поле подставляется, но записывается только по кнопке:
 * расшаренное можно поправить или дописать мыслью.
 */
export function Inbox() {
  const [params, setParams] = useSearchParams()
  const shared = params.get('shared') ?? ''
  const field = useRef<HTMLTextAreaElement>(null)
  const [text, setText] = useState(shared)
  // И пришедшее через «Поделиться»: оно ещё нигде не записано.
  useUnsaved(differs('', text))
  const [kind, setKind] = useState<NoteKind>(DEFAULT_KIND)
  /** Куда дело при записи (Р-73, Р-108): null — во входящие. */
  const [when, setWhen] = useState<Choice | null>(null)
  /** «Другой день»: день — строкой поля, пустой — не выбран; «По какой день» — по желанию (Р-101). */
  const [otherDay, setOtherDay] = useState('')
  const [otherTo, setOtherTo] = useState<DateStr | null>(null)
  /** Кривой день, период или правило: запись не пишется, текст остаётся. */
  const [captureError, setCaptureError] = useState('')
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState('')
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [only, setOnly] = useState<NoteKind | null>(null)
  const [openId, setOpenId] = useState<string | null>(null)
  /** Набранное в открытой карточке: то, что её закроет или перенесёт, спрашивает до записи (Р-132). */
  const { cards, typed } = useTyped(useCards(() => setOpenId(null)))
  /** Последнее «Сделано» — его снимает «Отменить». */
  const [finished, setFinished] = useState<Note | null>(null)
  /** Последнее «В план» — его тоже снимает «Отменить». */
  const [planned, setPlanned] = useState<Note | null>(null)
  /** Последний повтор, поставленный при записи, — «Отменить» убирает его целиком. */
  const [repeated, setRepeated] = useState<Note | null>(null)
  /** «Куда» (Р-143): id замысла или списка; пусто — разобрать потом. */
  const [place, setPlace] = useState('')
  /** «Одним пунктом»: набранное для списка не делится. */
  const [whole, setWhole] = useState(false)
  /** Последняя запись в список — её пункты снимает «Отменить». */
  const [added, setAdded] = useState<(Added & { name: string }) | null>(null)
  /** Дело поставили в список из карточки: отсюда оно ушло, «Отменить» возвращает. */
  const [listed, setListed] = useState<{ before: Note; after: Note } | null>(null)
  /** Кнопки после записи в список сдвигаются: второе касание двойного — не им. */
  const { settling, act } = useSettled()
  const read = useNotes()
  /** Открытая карточка: правка из соседнего окна её с места не сдвигает (Р-135). */
  const held = useHeldNote(read, openId, typed)
  const reviews = useReviews()
  const names = useScreenNames()
  const today = useToday()
  /** «Повторять»: правило, как в карточке; первый день — сегодня (Р-107). */
  const [rule, setRule] = useState<RuleDraft>(() => draftOfRule(null, today))

  // Второе «Поделиться», пока экран открыт, приходит новым адресом.
  useEffect(() => {
    if (!shared) return
    setText(shared)
    setWhole(false)
  }, [shared])

  // Ярлык «Записать» (`?go=inbox` → `?write=1`): курсор сразу в поле.
  // Параметр снимается, чтобы «назад» и перезагрузка его не повторяли.
  // Откроется ли клавиатура сама — решает телефон.
  const write = params.has('write')
  useEffect(() => {
    if (!write) return
    field.current?.focus()
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        next.delete('write')
        return next
      },
      { replace: true },
    )
  }, [write, setParams])

  // Из ленты (Р-59): `?open=<id>` раскрывает карточку записи. Параметр
  // снимается, как `write`; к строке экран прокручивает, когда записи прочтены.
  const opened = params.get('open')
  const [scrollTo, setScrollTo] = useState<string | null>(null)
  useEffect(() => {
    if (!opened) return
    setOpenId(opened)
    setScrollTo(opened)
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        next.delete('open')
        return next
      },
      { replace: true },
    )
  }, [opened, setParams])

  // Записи — когда прочитаны и заметки, и обзоры: без обзоров наблюдения
  // мелькнули бы в неразобранном (Р-106). Обзоры не прочитались — показ без них.
  const loaded = read.notes !== null && (reviews.reviews !== null || reviews.error !== '')
  useEffect(() => {
    if (scrollTo === null || !loaded) return
    const target = scrollTo
    setScrollTo(null)
    // Свёрнутый месяц или «Замыслы» раскрываются своим эффектом (Р-78) —
    // прокрутка двумя кадрами позже, когда карточка уже нарисована.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => document.getElementById(noteAnchor(target))?.scrollIntoView({ block: 'center' })),
    )
  }, [scrollTo, loaded])

  const all = read.notes ?? []
  const choices = goalsOf(all)
  // «Куда» у мысли — только замысел, у замысла поля нет. Выбранное удалили в другом
  // окне — в поле снова «разобрать потом», туда и ляжет.
  const lists = kind === 'task' ? listsOf(all).map(({ list }) => list) : []
  const goalPlaces = kind === 'goal' ? [] : choices
  const toGoal = goalPlaces.find((goal) => goal.id === place) ?? null
  const toList = lists.find((list) => list.id === place) ?? null

  /** Набранное: «Одним пунктом» — про него, а не про следующее. */
  function type(next: string) {
    setText(next)
    if (!next.trim()) setWhole(false)
  }

  /** Выбор под видом — в черновик записи. */
  function captureWhen(): CaptureWhen {
    switch (when) {
      case 'today':
        return { at: 'day', day: today, to: null }
      case 'tomorrow':
        return { at: 'day', day: addDays(today, 1), to: null }
      case 'other':
        return { at: 'day', day: otherDay, to: otherTo }
      case 'repeat':
        return { at: 'repeat', rule }
      case null:
        return { at: 'unsorted' }
    }
  }

  function choose(next: Choice | null) {
    setCaptureError('')
    setWhen(next)
    // Каждый раз с чистого: день и правило прошлого выбора молча не ложатся.
    setOtherDay('')
    setOtherTo(null)
    setRule(draftOfRule(null, today))
  }

  /** Другое «Куда». У списка дня нет: там делят строку, а день — у каждого пункта свой. */
  function choosePlace(id: string) {
    setPlace(id)
    setWhole(false)
    if (lists.some((list) => list.id === id)) choose(null)
  }

  /** Другой вид. Мысль в список не ставится, а замысел — никуда: выбранное снимается (Р-143). */
  function chooseKind(next: NoteKind) {
    setKind(next)
    if (next === 'task') return
    choose(null)
    if (next === 'goal' || toList !== null) choosePlace('')
  }

  /** Записано: поле и выбор — с чистого. */
  function clearForm() {
    setText('')
    choose(null)
    choosePlace('')
    // Вид — на каждую запись свой: выбранная раз «Мысль» не должна
    // молча лечь и на следующую (Р-13).
    setKind(DEFAULT_KIND)
    // Иначе перезагрузка подставила бы уже записанное второй раз.
    if (shared) setParams({}, { replace: true })
  }

  /** Отклики прежних действий: виден один — о последнем. */
  function clearReplies() {
    setFinished(null)
    setPlanned(null)
    setRepeated(null)
    setAdded(null)
    setListed(null)
  }

  /** Набранное — в список, как с его экрана: строка делится, открытое там второй раз не встаёт (Р-143). */
  const saveToList = (list: Note) =>
    act(async () => {
      setBusy(true)
      setSaved('')
      setError('')
      try {
        let skipped = ''
        const notes = await db.updateMany('notes', (fresh) => {
          const result = addToList(text, whole, list.id, fresh, today)
          skipped = result.skipped
          return result.notes
        })
        clearReplies()
        setAdded({ notes, skipped, name: listName(list) })
        clearForm()
      } catch (failure) {
        setError(describe(failure))
      } finally {
        setBusy(false)
      }
    })

  const unadd = (notes: readonly Note[]) =>
    act(async () => {
      setError('')
      try {
        await db.updateMany('notes', (fresh) => undoAdded(notes, fresh))
        setAdded(null)
      } catch (failure) {
        setError(describe(failure))
      }
    })

  const unlist = ({ before }: { before: Note }) =>
    act(async () => {
      setError('')
      try {
        await db.update('notes', before.id, (fresh) => withList(fresh, listIdOf(before)))
        setListed(null)
      } catch (failure) {
        setError(describe(failure))
      }
    })

  async function save() {
    if (toList !== null) return saveToList(toList)
    const draft = captureDraft(text, today, kind, captureWhen(), toGoal?.id ?? null)
    if (!draft) return
    // Кривой день, период или правило — не пишется, текст остаётся.
    if ('error' in draft) {
      setCaptureError(draft.error)
      return
    }
    setBusy(true)
    setSaved('')
    setError('')
    try {
      const stored = await db.put('notes', draft.note)
      setSaved(savedLine(kind, toGoal))
      clearReplies()
      // Поставленное в план — с «Отменить», как «В план» из карточки; повтор — тоже.
      setPlanned(stored.plannedFor !== null ? stored : null)
      setRepeated(stored.repeat !== undefined ? stored : null)
      clearForm()
    } catch (failure) {
      setError(describe(failure))
    } finally {
      setBusy(false)
    }
  }

  async function finish(note: Note) {
    setError('')
    try {
      const next = await db.update('notes', note.id, (fresh) => markDone(fresh, today))
      clearReplies()
      setFinished(next)
      setOpenId(null)
    } catch (failure) {
      setError(describe(failure))
    }
  }

  async function undo() {
    if (!finished) return
    setError('')
    try {
      await db.update('notes', finished.id, reopen)
      setFinished(null)
    } catch (failure) {
      setError(describe(failure))
    }
  }

  // Дело уходит из неразобранного в план дня или на период (Р-37, Р-101) —
  // отклик с «Отменить»; «Отменить» снимает и период.
  async function plan(note: Note, change: (fresh: Note) => Note | null) {
    setError('')
    try {
      const next = await db.update('notes', note.id, change)
      clearReplies()
      setPlanned(next)
      setOpenId(null)
    } catch (failure) {
      setError(describe(failure))
    }
  }

  async function unplan() {
    if (!planned) return
    setError('')
    try {
      await db.update('notes', planned.id, (fresh) => withPlan(fresh, null))
      setPlanned(null)
    } catch (failure) {
      setError(describe(failure))
    }
  }

  // Повтор, поставленный при записи, убирается целиком — как «Остановить повтор»:
  // с ним и пункт, если «Сегодня» уже успел его поставить (Р-107).
  async function unrepeat() {
    if (!repeated) return
    setError('')
    const notes = read.notes ?? []
    const current = notes.find((note) => note.id === repeated.id) ?? repeated
    try {
      await db.putMany('notes', stopPattern(current, notes, today))
      setRepeated(null)
    } catch (failure) {
      setError(describe(failure))
    }
  }

  // «Когда-нибудь» — обратно в неразобранное (Р-46).
  async function back(note: Note) {
    setError('')
    try {
      await db.update('notes', note.id, fromSomeday)
    } catch (failure) {
      setError(describe(failure))
    }
  }

  /** По ним строки и встают: открытая — на своём месте (Р-135). Сама строка показывает живую запись. */
  const laid = placed(all, held)
  const someday = somedayOf(laid)
  const repeats = patternsOf(laid)
  const words = queryWords(query)
  const goals = goalsOf(laid)
  // У дела ищется и название его замысла: «испанский» находит его дела.
  const matches = (note: Note) =>
    note.kind === 'goal'
      ? matchesQuery(note, words)
      : (only === null || note.kind === only) && matchesQuery(note, words, goalOf(note, all)?.text)
  // Открытую находит и прежний текст: новый, из соседнего окна, не уводит её из-под поиска.
  const fits = (note: Note) =>
    matches(note) || (held?.place.id === note.id && matches({ ...note, text: held.place.text }))
  const shownGoals = goals.filter(fits)
  // Наблюдения недели — итог, не разбор: в неразобранное не идут (Р-106).
  const unsorted = inboxOf(laid, observedIds(reviews.reviews ?? []))
  const counts = kindCounts(unsorted)
  const waiting = plannedCount(all)
  const shown = unsorted.filter(fits)
  // Поиск и отбор раскрывают все месяцы: найденное не прячется (Р-78).
  const filtering = words.length > 0 || only !== null

  const toggle = (note: Note) => cards.ask(() => setOpenId(openId === note.id ? null : note.id))

  /** Поиск и отбор пересобирают неразобранное и замыслы; «Повторы» — нет, их карточке ничего не грозит. */
  function refilter(go: () => void) {
    if (repeats.some((note) => note.id === openId)) go()
    else cards.ask(go)
  }

  const item = (note: Note) => (
    <NoteItem
      key={note.id}
      note={liveOf(note, held)}
      notes={all}
      goals={choices}
      today={today}
      open={openId === note.id}
      cards={cards}
      leaves={(change) => {
        const next = change(note)
        return (next.kind === 'goal') !== (note.kind === 'goal') || listOf(next, all) !== null || !fits(next)
      }}
      onChosen={(after) => {
        // Пункту списка здесь не место (Р-141) — сказано, куда он делся.
        if (listOf(after, all) === null) return
        clearReplies()
        setListed({ before: note, after })
        setOpenId(null)
      }}
      onToggle={() => toggle(note)}
      onClose={() => setOpenId(null)}
      onDone={(done) => void finish(done)}
      onPlan={(each, change) => void plan(each, change)}
      onError={setError}
    />
  )

  return (
    <>
      <header className="screen-head">
        <h1>{names.inbox}</h1>
        <p className="muted">Мысль, дело или замысел — одной строкой. Разбор потом.</p>
      </header>

      <form
        className="form block"
        onSubmit={(event) => {
          event.preventDefault()
          void save()
        }}
      >
        <label className="field">
          <span>{shared ? 'Пришло через «Поделиться»' : 'Что записать'}</span>
          <textarea
            ref={field}
            name="text"
            className="inbox__field"
            value={text}
            onChange={(event) => type(event.target.value)}
          />
        </label>
        {/* Вид — не обязателен: не тронул — дело (Р-13). */}
        <div className="chips" role="group" aria-label="Вид записи">
          {NOTE_KINDS.map((each) => (
            <button
              key={each}
              type="button"
              className={each === kind ? 'chip chip--on' : 'chip'}
              aria-pressed={each === kind}
              onClick={() => {
                if (!settling()) chooseKind(each)
              }}
            >
              {KIND_NAMES[each]}
            </button>
          ))}
        </div>
        {/* Сразу к замыслу или в список — по желанию: не тронул — в неразобранное (Р-143). Не из чего — поля нет. */}
        {goalPlaces.length + lists.length > 0 && (
          <label className="field">
            <span>{PLACE_LABEL}</span>
            <select
              name="capture-place"
              value={toGoal?.id ?? toList?.id ?? ''}
              onChange={(event) => choosePlace(event.target.value)}
            >
              <option value="">{PLACE_LATER}</option>
              {goalPlaces.length > 0 && (
                <optgroup label={KIND_PLURALS.goal}>
                  {goalPlaces.map((goal) => (
                    <option key={goal.id} value={goal.id}>
                      {goalTitle(goal)}
                    </option>
                  ))}
                </optgroup>
              )}
              {lists.length > 0 && (
                <optgroup label={LISTS_TITLE}>
                  {lists.map((list) => (
                    <option key={list.id} value={list.id}>
                      {listName(list)}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </label>
        )}
        {toList !== null && text.trim() !== '' && (
          <ListPreview text={text} draft={listDraft(text, whole, toList.id, all)} whole={whole} onWhole={setWhole} />
        )}
        {/* В план или повтором сразу — только дело и только по желанию: не выбрал — во входящие (Р-73, Р-108). */}
        {kind === 'task' && toList === null && (
          <div className="chips" role="group" aria-label="В план при записи">
            {CHOICES.map((each) => (
              <button
                key={each}
                type="button"
                className={when === each ? 'chip chip--on' : 'chip'}
                aria-pressed={when === each}
                onClick={() => {
                  if (!settling()) choose(when === each ? null : each)
                }}
              >
                {CHOICE_NAMES[each]}
              </button>
            ))}
          </div>
        )}
        {kind === 'task' && when === 'other' && (
          <>
            {/* Сегодня или завтра в поле — то же, что их чипы. */}
            <label className="field">
              <span>На день</span>
              <input
                type="date"
                name="capture-day"
                min={today}
                value={otherDay}
                onChange={(event) => {
                  const day = event.target.value
                  setCaptureError('')
                  if (day === '' || (isDateStr(day) && day >= today)) setOtherDay(day)
                }}
              />
            </label>
            {/* Сразу на период (Р-101): необязательно, без него — на один день. */}
            <label className="field">
              <span>По какой день</span>
              <input
                type="date"
                name="capture-to"
                min={addDays(isDateStr(otherDay) ? otherDay : today, 1)}
                value={otherTo ?? ''}
                onChange={(event) => {
                  const day = event.target.value
                  setCaptureError('')
                  if (day === '') setOtherTo(null)
                  else if (isDateStr(day) && day > today) setOtherTo(day)
                }}
              />
            </label>
          </>
        )}
        {/* Та же форма правила, что в карточке дела (Р-107): дело уйдёт в «Повторы». */}
        {kind === 'task' && when === 'repeat' && (
          <RuleFields
            draft={rule}
            onChange={(part) => {
              setCaptureError('')
              setRule({ ...rule, ...part })
            }}
          />
        )}
        {captureError && <p className="error">{captureError}</p>}
        <div className="form__actions">
          <button type="submit" className="btn btn--primary" disabled={busy || !text.trim()}>
            Записать
          </button>
        </div>
      </form>

      {saved && <p className="muted">{saved}</p>}
      {added && (added.notes.length > 0 || added.skipped) && (
        <p className="added goal-reply">
          {added.notes.length > 0 && <span>{savedToList(added.notes.length, added.name)}</span>}
          {added.skipped && <span>{added.skipped}</span>}
          {addedStands(added.notes, all) && (
            <button type="button" className="link-btn" onClick={() => void unadd(added.notes)}>
              Отменить
            </button>
          )}
        </p>
      )}
      {listed && answerStands(listed.after, all.find((note) => note.id === listed.after.id)) && (
        <p className="added goal-reply">
          <span>{relistedLine(listName(listOf(listed.after, all) ?? listed.after))}</span>
          <button type="button" className="link-btn" onClick={() => void unlist(listed)}>
            Отменить
          </button>
        </p>
      )}
      {finished && (
        <p className="added">
          <span>{doneLine(finished.kind)}</span>
          <button type="button" className="link-btn" onClick={() => void undo()}>
            Отменить
          </button>
        </p>
      )}
      {planned && (
        <p className="added">
          <span>{plannedLine(planned.plannedFor ?? today, today)}</span>
          <button type="button" className="link-btn" onClick={() => void unplan()}>
            Отменить
          </button>
        </p>
      )}
      {repeated && (
        <p className="added">
          <span>
            Повтор: {patternLine(repeated)} — в блоке «{REPEATS_TITLE}»
          </span>
          <button
            type="button"
            className="link-btn"
            onClick={() => (openId === repeated.id ? cards.ask(() => void unrepeat()) : void unrepeat())}
          >
            Отменить
          </button>
        </p>
      )}
      {error && <p className="error">Не записалось: {error}</p>}
      {read.error && <p className="error">Записи не прочитались: {read.error}</p>}
      {reviews.error && <p className="error">Обзоры не прочитались: {reviews.error}</p>}

      {loaded && (
        <>
          {all.length > 0 && (
            <input
              type="search"
              name="search"
              className="search"
              value={query}
              placeholder="Поиск: слова в любом порядке, «март», 12.03.2026"
              onChange={(event) => {
                const next = event.target.value
                refilter(() => setQuery(next))
              }}
            />
          )}

          {goals.length > 0 && (
            <Fold
              id="notes:goals"
              title={KIND_PLURALS.goal}
              summary={words.length > 0 ? `${shownGoals.length} из ${goals.length}` : goals.length}
              reveal={goals.some((goal) => goal.id === openId)}
            >
              {shownGoals.length === 0 ? (
                <p className="muted">Под поиск ни один замысел не подошёл.</p>
              ) : (
                <ul className="plain">{shownGoals.map(item)}</ul>
              )}
            </Fold>
          )}

          <section className="block">
            <h2>{UNSORTED_TITLE}</h2>
            {unsorted.length === 0 ? (
              <p className="stub">Неразобранного нет.</p>
            ) : (
              <>
                <div className="chips" role="group" aria-label="Отбор по виду">
                  <button
                    type="button"
                    className={only === null ? 'chip chip--on' : 'chip'}
                    aria-pressed={only === null}
                    onClick={() => refilter(() => setOnly(null))}
                  >
                    Все {unsorted.length}
                  </button>
                  {UNSORTED_KINDS.map((each) => (
                    <button
                      key={each}
                      type="button"
                      className={only === each ? 'chip chip--on' : 'chip'}
                      aria-pressed={only === each}
                      onClick={() => refilter(() => setOnly(only === each ? null : each))}
                    >
                      {KIND_PLURALS[each]} {counts[each]}
                    </button>
                  ))}
                </div>
                <p className="muted">{shownText(shown.length, unsorted.length)}</p>
                {shown.length === 0 ? (
                  <p className="muted">Под поиск и отбор ничего не подошло.</p>
                ) : (
                  groupByMonth(shown).map((group, index) => (
                    <div key={group.month ?? 'без даты'} className="month-group">
                      {filtering ? (
                        <>
                          <h3 className="unit__name">{monthHeading(group.month)}</h3>
                          <ul className="plain">{group.notes.map(item)}</ul>
                        </>
                      ) : (
                        // Месяц — сворачиваемым блоком (Р-78, Р-82); запись из ленты его раскрывает.
                        <Fold
                          id={`inbox:month:${group.month ?? 'undated'}`}
                          title={monthHeading(group.month)}
                          summary={group.notes.length}
                          folded={monthFoldedByDefault(index, unsorted.length)}
                          reveal={group.notes.some((note) => note.id === openId)}
                          sub
                        >
                          <ul className="plain">{group.notes.map(item)}</ul>
                        </Fold>
                      )}
                    </div>
                  ))
                )}
              </>
            )}
            {/* Поставленное в план отсюда ушло — не молча: числом и где искать. */}
            {waiting > 0 && (
              <p className="muted">
                <Link to="/">{plannedCountText(waiting, names.today)}</Link>
              </p>
            )}
          </section>

          {/* Повторы — правила, а не дела: в неразобранном их нет, в план встают их пункты (Р-107). */}
          {repeats.length > 0 && (
            <Fold
              id="notes:repeats"
              title={REPEATS_TITLE}
              summary={repeats.length}
              folded
              reveal={repeats.some((note) => note.id === openId)}
            >
              <ul className="plain">
                {repeats.map((note) => (
                  <RepeatItem
                    key={note.id}
                    pattern={liveOf(note, held)}
                    today={today}
                    open={openId === note.id}
                    cards={cards}
                    onToggle={() => toggle(note)}
                    onClose={() => setOpenId(null)}
                    onError={setError}
                    anchor={noteAnchor(note.id)}
                  />
                ))}
              </ul>
            </Fold>
          )}

          {/* Отложенное из разбора висяков: без блока «когда-нибудь» значило бы «пропало» (Р-46). */}
          {someday.length > 0 && (
            <Fold id="notes:someday" title={SOMEDAY_TITLE} summary={someday.length} folded>
              <ul className="plain">
                {someday.map((note) => (
                  <li key={note.id} className="plan-item">
                    <div className="plan-item__row">
                      <span className="plan-item__text">{note.text}</span>
                      <span className="muted plan-item__est">{ageText(note, today)}</span>
                      <button
                        type="button"
                        className="link-btn"
                        aria-label={`Вернуть в неразобранное: ${shortText(note.text)}`}
                        onClick={() => void back(note)}
                      >
                        Вернуть
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </Fold>
          )}
        </>
      )}
    </>
  )
}
