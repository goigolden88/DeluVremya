import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { addDays, isDateStr, type DateStr } from '../shared/core/dates.ts'
import { db } from '../app/core.ts'
import type { Note, NoteKind } from '../app/model.ts'
import { captureDraft, captureRepeats, type CaptureWhen } from '../modules/notes/capture.ts'
import { noteLink } from '../modules/notes/feed.ts'
import { goalTitle, movedBack } from '../modules/notes/goal.ts'
import {
  compareNotes,
  DEFAULT_KIND,
  goalLink,
  goalsOf,
  groupByMonth,
  inboxLink,
  inboxOf,
  isUnsorted,
  kindCounts,
  listLink,
  markDone,
  matchesQuery,
  NOTE_KINDS,
  placedOf,
  placeIds,
  queryWords,
  reopen,
} from '../modules/notes/inbox.ts'
import {
  ageText,
  capturedText,
  doneLine,
  KIND_NAMES,
  KIND_PLURALS,
  LISTS_TITLE,
  monthHeading,
  NEW_LIST,
  NO_GOALS,
  NO_LISTS,
  PLACE_LABEL,
  PLACE_LATER,
  PLACED_TITLE,
  plannedCountText,
  plannedLine,
  repeatedText,
  savedLine,
  savedToList,
  shelfCount,
  shortText,
  shownText,
  SOMEDAY_TITLE,
  TELL_AI,
  UNSORTED_TITLE,
} from '../modules/notes/labels.ts'
import { addedStands, addToList, listDraft, listName, listsOf, undoAdded, type Added } from '../modules/notes/list.ts'
import { ListPreview } from '../modules/notes/ListPreview.tsx'
import { useNewList } from '../modules/notes/Lists.tsx'
import { liveOf, placed, useHeldNote } from '../modules/notes/heldNote.ts'
import { noteAnchor, NoteItem } from '../modules/notes/NoteItem.tsx'
import { plannedCount, withPlan } from '../modules/notes/plan.ts'
import { draftOfRule, patternLine, patternsOf, undoPatterns, type RuleDraft } from '../modules/notes/repeat.ts'
import { REPEAT_LABEL, RepeatItem, REPEATS_TITLE, RuleFields } from '../modules/notes/Repeat.tsx'
import { RepeatPreview } from '../modules/notes/RepeatPreview.tsx'
import { answerStands, fromSomeday, somedayOf } from '../modules/notes/review.ts'
import { Shelf } from '../modules/notes/Shelf.tsx'
import { goalShelf, listShelf, movedText, noteMatches, whereText, type ShelfLine } from '../modules/notes/shelves.ts'
import { useNotes } from '../modules/notes/useNotes.ts'
import { Fold } from '../shared/ui/Fold.tsx'
import { differs } from '../shared/ui/leave.ts'
import { useUnsaved } from '../shared/ui/useUnsaved.ts'
import { useCards, useTyped } from '../ui/card.ts'
import { useOpened } from '../ui/useOpened.ts'
import { useSettled } from '../ui/useSettled.ts'
import { monthFoldedByDefault } from '../shared/ui/monthFold.ts'
import { useScreenNames } from '../ui/useScreenNames.ts'
import { useToday } from '../shared/ui/useToday.ts'
import { observedIds } from './review.ts'
import { IMPORT_LINK } from './Settings.tsx'
import { useReviews } from './useReview.ts'

/** Чипы отбора неразобранного: замыслы живут на своей полке (Р-31, Р-144). */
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

/** Запись ушла из неразобранного: на её месте — что с ней стало и «Отменить». */
type Gone = { act: 'planned' | 'done' | 'moved'; before: Note; after: Note }

/** Поставленные при записи повторы: сами они, что не встало и замысел из «Куда» (Р-146). */
type Repeated = { notes: Note[]; skipped: string; goal: Note | null }

/** Один — правилом словами, как в «Повторах»; пачка — числом. */
function repeatedLine({ notes, skipped, goal }: Repeated): string {
  const [first] = notes
  return first !== undefined && notes.length === 1 && !skipped
    ? `Повтор: ${patternLine(first)} — в блоке «${REPEATS_TITLE}»`
    : repeatedText(notes.length, goal)
}

/** «Отменить» — поверх записи, какая лежит сейчас. */
function undoGone({ act, before }: Gone, fresh: Note): Note {
  if (act === 'planned') return withPlan(fresh, null)
  return act === 'done' ? reopen(fresh) : movedBack(before, fresh)
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : 'Неизвестная ошибка'
}

/**
 * Заметки (Р-32) — адрес `/inbox`: одна точка захвата всего, что пришло
 * в голову или прилетело ссылкой, — замена «Избранному» Телеграма.
 * Ниже — полки (Р-144): замыслы, списки и неразобранное — только то, чему места
 * ещё не нашлось. Записи замыслов и списков лежат на их экранах, здесь их находит
 * поиск. Наблюдений недели в неразобранном нет — они в ленте и в обзоре (Р-106).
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
  /** Кривой день, период или правило, а у повторов — ещё предел и «уже есть»: не пишется, текст остаётся. */
  const [captureError, setCaptureError] = useState('')
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState('')
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [only, setOnly] = useState<NoteKind | null>(null)
  const [openId, setOpenId] = useState<string | null>(null)
  /** Набранное в открытой карточке: то, что её закроет или перенесёт, спрашивает до записи (Р-132). */
  const { cards, typed } = useTyped(useCards(() => setOpenId(null)))
  /** Последнее, что увело запись из неразобранного: «В план», «Сделано», замысел, список, вид. */
  const [gone, setGone] = useState<Gone | null>(null)
  /** Последнее дело, записанное сразу в план, — его снимает «Отменить». */
  const [planned, setPlanned] = useState<Note | null>(null)
  /** Последние повторы, поставленные при записи, — «Отменить» убирает их целиком. */
  const [repeated, setRepeated] = useState<Repeated | null>(null)
  /** «Куда» (Р-143): id замысла или списка; пусто — разобрать потом. */
  const [place, setPlace] = useState('')
  /** «Одним пунктом» у списка и «Одним делом» у повтора: набранное не делится. */
  const [whole, setWhole] = useState(false)
  /** Последняя запись в список — её пункты снимает «Отменить». */
  const [added, setAdded] = useState<(Added & { name: string }) | null>(null)
  /** Кнопки и строки после записи сдвигаются: второе касание двойного — не им. */
  const { settling, act } = useSettled()
  const read = useNotes()
  /** Открытая карточка: правка из соседнего окна её с места не сдвигает (Р-135). */
  const held = useHeldNote(read, openId, typed)
  const reviews = useReviews()
  const names = useScreenNames()
  const today = useToday()
  const navigate = useNavigate()
  const newList = useNewList(today)
  /** «Повторять»: правило, как в карточке; первый день — сегодня (Р-107). */
  const [rule, setRule] = useState<RuleDraft>(() => draftOfRule(null, today))

  // Второе «Поделиться», пока экран открыт, приходит новым адресом.
  useEffect(() => {
    if (!shared) return
    setText(shared)
    setWhole(false)
    setCaptureError('')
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

  // Записи — когда прочитаны и заметки, и обзоры: без обзоров наблюдения
  // мелькнули бы в неразобранном (Р-106). Обзоры не прочитались — показ без них.
  const loaded = read.notes !== null && (reviews.reviews !== null || reviews.error !== '')
  const all = read.notes ?? []
  const observed = observedIds(reviews.reviews ?? [])

  // Из ленты (Р-59): `?open=<id>` раскрывает карточку записи. Запись лежит у замысла
  // или в списке — экран уводит туда: адрес мог остаться прежним (Р-144).
  useOpened(loaded, (id) => {
    const note = all.find((each) => each.id === id)
    const link = note ? noteLink(note, all, observed) : null
    if (link !== null && link !== inboxLink(id)) {
      void navigate(link, { replace: true })
      return null
    }
    setOpenId(id)
    return noteAnchor(id)
  })

  const choices = goalsOf(all)
  // «Куда» у мысли — только замысел, у замысла поля нет. Выбранное удалили в другом
  // окне — в поле снова «разобрать потом», туда и ляжет.
  const lists = kind === 'task' ? listsOf(all).map(({ list }) => list) : []
  const goalPlaces = kind === 'goal' ? [] : choices
  const toGoal = goalPlaces.find((goal) => goal.id === place) ?? null
  const toList = lists.find((list) => list.id === place) ?? null

  /** Набранное: «Одним пунктом» и причина отказа — про него, а не про следующее. */
  function type(next: string) {
    setText(next)
    setCaptureError('')
    if (!next.trim()) setWhole(false)
  }

  /** Выбор под видом — в черновик записи. */
  function captureWhen(choice: Exclude<Choice, 'repeat'> | null): CaptureWhen {
    switch (choice) {
      case 'today':
        return { at: 'day', day: today, to: null }
      case 'tomorrow':
        return { at: 'day', day: addDays(today, 1), to: null }
      case 'other':
        return { at: 'day', day: otherDay, to: otherTo }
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
    setWhole(false)
  }

  /** Другое «Куда». У списка дня нет: там делят строку, а день — у каждого пункта свой. */
  function choosePlace(id: string) {
    setPlace(id)
    // Смена замысла набранного не касается: «Одним делом» у повтора остаётся.
    if (toList !== null) setWhole(false)
    if (lists.some((list) => list.id === id)) choose(null)
  }

  /** Другой вид. Мысль в список не ставится, а замысел — никуда: выбранное снимается (Р-143). */
  function chooseKind(next: NoteKind) {
    setKind(next)
    if (next === 'task') return
    choose(null)
    if (next === 'goal' || toList !== null) choosePlace('')
  }

  /** «Новый» на полке замыслов: курсор — в поле записи, вид выбран. Набранное остаётся. */
  function newGoal() {
    chooseKind('goal')
    field.current?.focus()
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
    setSaved('')
    setGone(null)
    setPlanned(null)
    setRepeated(null)
    setAdded(null)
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

  /** Правка, которая уводит запись отсюда: на её месте — отклик с «Отменить» (Р-37, Р-144). */
  const leave = (what: Gone['act'], before: Note, change: (fresh: Note) => Note | null) =>
    act(async () => {
      setError('')
      try {
        const after = await db.update('notes', before.id, change)
        // Null — тем временем поставили, сделали или удалили в другом окне: чужое не переставляется.
        if (after !== null) replyAt({ act: what, before, after })
      } catch (failure) {
        setError(describe(failure))
      }
    })

  function replyAt(next: Gone) {
    clearReplies()
    setGone(next)
    setOpenId((now) => (now === next.before.id ? null : now))
  }

  const comeBack = (last: Gone) =>
    act(async () => {
      setError('')
      try {
        await db.update('notes', last.after.id, (fresh) => undoGone(last, fresh))
        setGone(null)
      } catch (failure) {
        setError(describe(failure))
      }
    })

  /** «Повторять»: каждая строка — свой повтор, все — одним действием (Р-108, Р-146). Отказ — текст остаётся. */
  const saveRepeats = () =>
    act(async () => {
      setBusy(true)
      setSaved('')
      setError('')
      try {
        let skipped = ''
        let refusal = ''
        const notes = await db.updateMany('notes', (fresh) => {
          const result = captureRepeats(text, whole, rule, fresh, today, toGoal?.id ?? null)
          if (result === null) return []
          if ('error' in result) {
            refusal = result.error
            return []
          }
          skipped = result.skipped
          return result.notes
        })
        if (notes.length === 0) {
          setCaptureError(refusal)
          return
        }
        clearReplies()
        // У пачки число и замысел — в её отклике: «Записано: дело» было бы об одном.
        if (notes.length === 1 && !skipped) setSaved(savedLine('task', toGoal))
        setRepeated({ notes, skipped, goal: toGoal })
        clearForm()
      } catch (failure) {
        setError(describe(failure))
      } finally {
        setBusy(false)
      }
    })

  async function save() {
    if (toList !== null) return saveToList(toList)
    if (when === 'repeat') return saveRepeats()
    const draft = captureDraft(text, today, kind, captureWhen(when), toGoal?.id ?? null)
    if (!draft) return
    // Кривой день или период — не пишется, текст остаётся.
    if ('error' in draft) {
      setCaptureError(draft.error)
      return
    }
    setBusy(true)
    setSaved('')
    setError('')
    try {
      const stored = await db.put('notes', draft.note)
      clearReplies()
      setSaved(savedLine(kind, toGoal))
      // Поставленное в план — с «Отменить», как «В план» из карточки.
      setPlanned(stored.plannedFor !== null ? stored : null)
      clearForm()
    } catch (failure) {
      setError(describe(failure))
    } finally {
      setBusy(false)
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

  // Повторы, поставленные при записи, убираются целиком — как «Остановить повтор»:
  // с ними и пункты, если «Сегодня» уже успел их поставить (Р-107).
  const unrepeat = (notes: readonly Note[]) =>
    act(async () => {
      setError('')
      try {
        await db.updateMany('notes', (fresh) => undoPatterns(notes, fresh, today))
        setRepeated(null)
      } catch (failure) {
        setError(describe(failure))
      }
    })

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
  const searching = words.length > 0
  // Наблюдения недели — итог, не разбор: в неразобранное не идут (Р-106).
  const unsorted = inboxOf(laid, observed)
  // Разбирать нечего — нет и чипов: невидимый отбор искать не мешает.
  const kindOnly = unsorted.length === 0 ? null : only
  const matches = (note: Note) => (kindOnly === null || note.kind === kindOnly) && noteMatches(note, words, all)
  // Открытую находит и прежний текст: новый, из соседнего окна, не уводит её из-под поиска.
  const fits = (note: Note) =>
    matches(note) || (held?.place.id === note.id && matches({ ...note, text: held.place.text }))
  const counts = kindCounts(unsorted)
  const waiting = plannedCount(all)
  const shown = unsorted.filter(fits)
  // Поиск и отбор раскрывают все месяцы: найденное не прячется (Р-78).
  const filtering = searching || kindOnly !== null
  const places = placeIds(all)
  /** Останется ли запись после правки на виду. */
  const stays = (note: Note) => isUnsorted(note, places, observed) && fits(note)

  /** Отклик — на месте ушедшей: она стояла здесь и под нынешним отбором. */
  const ghost =
    gone !== null &&
    answerStands(gone.after, all.find((note) => note.id === gone.after.id)) &&
    !shown.some((note) => note.id === gone.before.id) &&
    fits(gone.before)
      ? gone
      : null
  const laidOut = ghost === null ? shown : [...shown, ghost.before].sort(compareNotes)

  // Полки и то, что из неразобранного ушло к ним: при поиске — только подошедшее, с числом.
  const goalLines = goalShelf(all, today)
  const listLines = listShelf(all)
  const found = (lines: readonly ShelfLine[]) => lines.filter(({ note }) => matchesQuery(note, words))
  const placedNotes = searching ? placedOf(all) : []
  const foundPlaced = placedNotes.filter(matches)

  const toggle = (note: Note) => cards.ask(() => setOpenId(openId === note.id ? null : note.id))

  /** Поиск и отбор пересобирают неразобранное; «Повторы» — нет, их карточке ничего не грозит. */
  function refilter(go: () => void) {
    if (repeats.some((note) => note.id === openId)) go()
    else cards.ask(go)
  }

  const goneText = ({ act: what, before, after }: Gone) => {
    if (what === 'planned') return plannedLine(after.plannedFor ?? today, today)
    return what === 'done' ? doneLine(after.kind) : movedText(before, after, all)
  }

  const item = (note: Note) =>
    note === ghost?.before ? (
      <li key="gone" className="note">
        <p className="added goal-reply">
          <span>{goneText(ghost)}</span>
          <button type="button" className="link-btn" onClick={() => void comeBack(ghost)}>
            Отменить
          </button>
        </p>
      </li>
    ) : (
      <NoteItem
        key={note.id}
        note={liveOf(note, held)}
        notes={all}
        goals={choices}
        today={today}
        open={openId === note.id}
        cards={cards}
        leaves={(change) => !stays(change(note))}
        // Ушла на свою полку или из-под отбора — сказано, куда делась.
        onLeft={(after) => replyAt({ act: 'moved', before: note, after })}
        onToggle={() => toggle(note)}
        onClose={() => setOpenId(null)}
        onDone={() => void leave('done', note, (fresh) => markDone(fresh, today))}
        onPlan={(_, change) => void leave('planned', note, change)}
        onError={setError}
      />
    )

  /** Сколько в месяце записей — без строки отклика. */
  const countOf = (notes: readonly Note[]) => notes.filter((note) => note !== ghost?.before).length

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
        {/* Та же форма правила, что в карточке дела (Р-107): дело уйдёт в «Повторы», каждая строка — своим (Р-146). */}
        {kind === 'task' && when === 'repeat' && (
          <>
            <RuleFields
              draft={rule}
              onChange={(part) => {
                setCaptureError('')
                setRule({ ...rule, ...part })
              }}
            />
            <RepeatPreview
              text={text}
              rule={rule}
              notes={all}
              whole={whole}
              said={captureError}
              onWhole={(next) => {
                setCaptureError('')
                setWhole(next)
              }}
            />
          </>
        )}
        {captureError && <p className="error">{captureError}</p>}
        <div className="form__actions">
          <button type="submit" className="btn btn--primary" disabled={busy || !text.trim()}>
            Записать
          </button>
        </div>
      </form>

      {/* Много сразу проще рассказать, чем набрать (Р-147). В демо импорта нет — нет и ссылки. */}
      {!db.demo && (
        <Link className="tell-ai" to={IMPORT_LINK}>
          {TELL_AI}
        </Link>
      )}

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
      {planned && (
        <p className="added">
          <span>{plannedLine(planned.plannedFor ?? today, today)}</span>
          <button type="button" className="link-btn" onClick={() => void unplan()}>
            Отменить
          </button>
        </p>
      )}
      {repeated && (
        <p className="added goal-reply">
          <span>{repeatedLine(repeated)}</span>
          {repeated.skipped && <span>{repeated.skipped}</span>}
          <button
            type="button"
            className="link-btn"
            onClick={() => {
              const undo = () => void unrepeat(repeated.notes)
              if (repeated.notes.some((note) => note.id === openId)) cards.ask(undo)
              else undo()
            }}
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

          <Shelf
            id="notes:goals"
            title={KIND_PLURALS.goal}
            lines={found(goalLines)}
            total={goalLines.length}
            searching={searching}
            empty={NO_GOALS}
            link={goalLink}
            newLabel="Новый замысел"
            onNew={newGoal}
          />
          <Shelf
            id="notes:lists"
            title={LISTS_TITLE}
            lines={found(listLines)}
            total={listLines.length}
            searching={searching}
            empty={NO_LISTS}
            link={listLink}
            newLabel={NEW_LIST}
            onNew={newList.toggle}
            adding={newList.adding}
            form={newList.form}
          />

          <section className="block">
            <h2>{UNSORTED_TITLE}</h2>
            {unsorted.length === 0 && ghost !== null && <ul className="plain">{item(ghost.before)}</ul>}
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
                {laidOut.length === 0 ? (
                  <p className="muted">Под поиск и отбор ничего не подошло.</p>
                ) : (
                  groupByMonth(laidOut).map((group, index) => (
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
                          summary={countOf(group.notes)}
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

          {/* Ищут — и там, куда записи ушли: тап ведёт к раскрытой карточке (Р-144). */}
          {placedNotes.length > 0 && (
            <section className="block">
              <h2>
                {PLACED_TITLE}{' '}
                <span className="fold__summary">· {shelfCount(foundPlaced.length, placedNotes.length, true)}</span>
              </h2>
              {foundPlaced.length === 0 ? (
                <p className="muted">Под поиск{kindOnly !== null && ' и отбор'} ничего не подошло.</p>
              ) : (
                <ul className="plain shelf__list">
                  {foundPlaced.map((note) => (
                    <li key={note.id}>
                      <Link className="shelf__row" to={noteLink(note, all, observed) ?? inboxLink(note.id)}>
                        <span className="shelf__main">
                          <span className="pick-row__text">{note.text}</span>
                          <span className="shelf__where muted">
                            {KIND_NAMES[note.kind].toLowerCase()} · {capturedText(note, today)} · {whereText(note, all)}
                          </span>
                        </span>
                        <span className="shelf__go muted" aria-hidden="true">
                          ›
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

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
