import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { db } from '../../app/core.ts'
import type { Category, TimeBlock } from '../../app/model.ts'
import { useToday } from '../../shared/ui/useToday.ts'
import { hiddenPresets, shownPresets } from './categories.ts'
import { categoryName } from './day.ts'
import {
  alreadyOn,
  blockFromThing,
  blockOf,
  blocksOf,
  isExact,
  isShared,
  joined,
  maybeSame,
  minuteChoices,
  minutesOf,
  released,
  restored,
  timeOffer,
  undone,
  type DoneThing,
  type Joining,
  type NewBlockOffer,
  type Removal,
  type TooLong,
} from './fromPlan.ts'
import {
  alreadyLine,
  FEWER_PRESETS,
  keptLine,
  keptManyLine,
  keptSharedLine,
  lastOnlyNote,
  morePresetsLabel,
  otherButton,
  pastTooLongLine,
  presetFullLabel,
  presetLabel,
  previousLabel,
  recordLabel,
  removedLine,
  SAME_GONE,
  sameButton,
  sameLine,
  savedLine,
  sharedNote,
  UNKNOWN_CATEGORY,
  unlinkedLine,
} from './labels.ts'
import { useBlocks } from './useBlocks.ts'
import { useCatalog } from './useCatalog.ts'

function describe(error: unknown): string {
  return error instanceof Error ? error.message : 'Неизвестная ошибка'
}

/**
 * Сколько после записи не слушать касаний, мс: на месте «Записать» встаёт
 * другая строка, и второе касание двойного попало бы уже в «Отменить». Так же
 * и после «Убрать»: «Убрано» встаёт сверху, на его место.
 */
const SETTLE_MS = 500

/**
 * Строка под отмеченным делом (Р-119): записать его время в учёт одним
 * касанием. Само не пишется ничего. Что предложить — `fromPlan.ts`; откуда
 * дело, компонент не знает.
 *
 * `done` ложно — отметку сняли: записанный блок остаётся, и строка говорит
 * об этом. Блоков у дела несколько — пауза, — названы все, а снимается последний;
 * убранный — строкой выше, с «Отменить» (Р-152).
 * `title` — название, когда строка стоит не под самим делом.
 *
 * В этот день уже есть блок той же работы с другой стороны — из плана или
 * из записи о работе — сначала вопрос «Та же работа?» (Р-129). Общий блок
 * отсюда целиком не убирается: снимается только своя ссылка.
 */
export function DoneToTime({
  thing,
  done,
  title,
  onClose,
}: {
  thing: DoneThing
  done: boolean
  title?: string | undefined
  /** «Не надо»: убрать строку. */
  onClose: () => void
}) {
  const catalog = useCatalog()
  const time = useBlocks()
  const today = useToday()
  /** Выбранная категория; пусто — выбор сняли. Null — не трогали: стоит известная по виду работы, если она есть (Р-153). */
  const [chosenId, setChosenId] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  /** Убранный здесь последним блок: рядом с ним «Отменить» (Р-109). Записали новое время — забыт (Р-152). */
  const [removed, setRemoved] = useState<Removal | null>(null)
  /** Каким блок был до «Та же»: прежние минуты помнит только открытый экран. */
  const [joining, setJoining] = useState<Joining | null>(null)
  /** Ответили «Другая», а категория или минуты не известны: вместо вопроса — выбор. */
  const [another, setAnother] = useState(false)
  const [error, setError] = useState('')
  const busy = useRef(false)
  const settledAt = useRef(Number.NEGATIVE_INFINITY)

  if (catalog.status === 'failed') return <p className="error">Категории не прочитались: {catalog.error}</p>
  if (time.status === 'failed') return <p className="error">Блоки времени не прочитались: {time.error}</p>
  if (catalog.status !== 'ready' || time.status !== 'ready') return null

  const { day } = thing
  const offer = timeOffer(thing, time.blocks, catalog.categories)
  if (day === null || offer === null) return null

  const nameOf = (id: string) => categoryName(catalog.categories, id) ?? UNKNOWN_CATEGORY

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

  // Блоки — из базы, а не с экрана: снял галочку, поставил снова — экран мог
  // ещё не перечитать записанное, и дело легло бы в учёт дважды.
  const record = (category: Category, minutes: number) =>
    act(async () => {
      if (blockOf(await db.getAll('time'), thing.ref)) return
      await db.put('time', blockFromThing({ ...thing, day }, category.id, minutes))
      setRemoved(null)
    })

  // Дальше — тоже из базы: связать, отвязать и убрать можно только то, что в блоке сейчас.
  const join = (shown: TimeBlock) =>
    act(async () => {
      const before = await db.get('time', shown.id)
      if (!before || !maybeSame(before, thing)) throw new Error(SAME_GONE)
      const after = await db.put('time', joined(before, thing))
      setJoining({ before, after })
      setRemoved(null)
    })

  /** Блок, каким он лежит сейчас, — если он ещё живой и ещё записан из этого сделанного. */
  async function ownNow(id: string): Promise<TimeBlock | null> {
    const block = await db.get('time', id)
    return block ? blockOf([block], thing.ref) : null
  }

  const undo = (shown: TimeBlock) =>
    act(async () => {
      const block = await ownNow(shown.id)
      if (!block) return
      const next = undone(block, thing.ref, joining)
      if (next) await db.put('time', next)
      else await db.remove('time', block.id)
      setJoining(null)
      setAnother(false)
    })

  const remove = (shown: TimeBlock) =>
    act(async () => {
      const block = await ownNow(shown.id)
      if (!block) return
      const next = released(block, thing.ref)
      if (next) await db.put('time', next)
      else await db.remove('time', block.id)
      setRemoved({ block, unlinked: next !== null })
    })

  const restore = (removal: Removal) =>
    act(async () => {
      const current = await db.get('time', removal.block.id)
      const block = restored(removal, thing, current ? [current] : [])
      if (block) await db.put('time', block)
      setRemoved(null)
    })

  const row = (text: string, button: string, onClick: () => void) => (
    <p className="done-time__row">
      <span>{text}</span>
      <button type="button" className="link-btn" onClick={onClick}>
        {button}
      </button>
    </p>
  )

  const recordButton = (category: Category, minutes: number) => (
    <button type="button" className="preset" onClick={() => void record(category, minutes)}>
      {recordLabel(category.name, minutes)}
    </button>
  )

  const already = (category: Category) => {
    const minutes = alreadyOn(time.blocks, category.id, day)
    return minutes > 0 && <p className="muted">{alreadyLine(minutes, day, today)}</p>
  }

  /** Прошлый раз больше суток (Р-153). */
  const tooLongNote = ({ minutes, date, piece }: TooLong) => (
    <p className="muted">{pastTooLongLine(minutes, date, today, piece)}</p>
  )

  const close = (
    <button type="button" className="link-btn" onClick={onClose}>
      Не надо
    </button>
  )

  /** Минуты выбранной в первый раз категории — кнопками, как на «Учёте». */
  function firstTime(category: Category) {
    const { main, line } = minuteChoices(thing, category, catalog.presets, time.blocks)
    const hidden = hiddenPresets(line)
    return (
      <>
        {already(category)}
        {main === null && <p>Записать в «{category.name}»:</p>}
        <div className="done-time__buttons">
          {main !== null && recordButton(category, main)}
          {shownPresets(line, open).map((preset) => (
            <button
              key={preset.id}
              type="button"
              className="preset"
              aria-label={presetFullLabel(category.name, preset.minutes)}
              onClick={() => void record(category, preset.minutes)}
            >
              {presetLabel(preset.minutes)}
            </button>
          ))}
          {hidden > 0 && (
            <button type="button" className="link-btn" aria-expanded={open} onClick={() => setOpen(!open)}>
              {open ? FEWER_PRESETS : morePresetsLabel(hidden)}
            </button>
          )}
        </div>
      </>
    )
  }

  /** Убранное последним — с «Отменить», пока возвращать есть что. */
  function removedRow() {
    const block = removed && restored(removed, thing, time.blocks)
    if (!block) return null
    const line = removed.unlinked ? unlinkedLine : removedLine
    return row(line(nameOf(block.categoryId), block.minutes), 'Отменить', () => void restore(removed))
  }

  /** Сколько времени дела осталось в учёте, хоть галочку и сняли. */
  function keptRow(block: TimeBlock) {
    const own = blocksOf(time.blocks, thing.ref)
    const shared = isShared(block, thing.ref)
    const line =
      own.length > 1
        ? keptManyLine(minutesOf(own), own.length, block.minutes, shared)
        : shared
          ? keptSharedLine(block.minutes)
          : keptLine(block.minutes)
    return row(line, 'Убрать', () => void remove(block))
  }

  function content() {
    if (offer === null || day === null) return null
    if (!done) {
      const above = removedRow()
      if (offer.kind !== 'recorded') return above
      const kept = keptRow(offer.block)
      if (above === null) return kept
      return (
        <>
          {above}
          {kept}
        </>
      )
    }

    switch (offer.kind) {
      case 'recorded': {
        const { block } = offer
        const count = blocksOf(time.blocks, thing.ref).length
        const notes = [isShared(block, thing.ref) && sharedNote(isExact(thing)), count > 1 && lastOnlyNote(count)]
        const line = [savedLine(nameOf(block.categoryId), block.minutes, block.date, day), notes.filter(Boolean).join('; ')]
        return row(line.filter(Boolean).join(' — '), 'Отменить', () => void undo(block))
      }
      case 'same': {
        if (another) return newBlock(offer.other)
        const { block, minutes, other } = offer
        const known = other.kind === 'known' ? other : null
        return (
          <>
            <p>{sameLine(isExact(thing), block.note ?? nameOf(block.categoryId), block.minutes)}</p>
            {/* Кусок прошлого раза — на кнопке «Другая»; с оценкой о прошлом разе здесь речи нет. */}
            {known?.tooLong?.piece && tooLongNote(known.tooLong)}
            <div className="done-time__buttons">
              <button type="button" className="preset" onClick={() => void join(block)}>
                {sameButton(minutes, block.minutes)}
              </button>
              <button
                type="button"
                className="preset"
                onClick={() =>
                  void (known ? record(known.category, known.minutes) : act(async () => setAnother(true)))
                }
              >
                {otherButton(known?.minutes ?? null)}
              </button>
              {close}
            </div>
          </>
        )
      }
      default:
        return newBlock(offer)
    }
  }

  /** Записать новый блок: категория известна, выбирается или её не из чего выбрать. */
  function newBlock(offer: NewBlockOffer) {
    switch (offer.kind) {
      case 'known':
        return (
          <>
            {already(offer.category)}
            {offer.tooLong && tooLongNote(offer.tooLong)}
            <div className="done-time__buttons">
              {recordButton(offer.category, offer.minutes)}
              {offer.previous !== null && (
                <button
                  type="button"
                  className="preset"
                  aria-label={`${recordLabel(offer.category.name, offer.previous)} — ${previousLabel(offer.previous)}`}
                  onClick={() => void record(offer.category, offer.previous ?? offer.minutes)}
                >
                  {previousLabel(offer.previous)}
                </button>
              )}
              {close}
            </div>
          </>
        )
      case 'choose': {
        const picked = chosenId ?? offer.category?.id
        const chosen = offer.categories.find((category) => category.id === picked)
        return (
          <>
            <label className="field">
              <span>Записать время — в какую категорию</span>
              <select
                name="done-category"
                value={chosen?.id ?? ''}
                onChange={(event) => {
                  setChosenId(event.target.value)
                  setOpen(false)
                }}
              >
                <option value="">не выбрана</option>
                {offer.categories.map((category) => (
                  <option key={category.id} value={category.id}>
                    {category.name}
                  </option>
                ))}
              </select>
            </label>
            {chosen && firstTime(chosen)}
            <div className="done-time__buttons">{close}</div>
          </>
        )
      }
      case 'no-categories':
        return (
          <>
            <p>
              Чтобы записать время, заведите <Link to="/time/categories">категории</Link>.
            </p>
            <div className="done-time__buttons">{close}</div>
          </>
        )
    }
  }

  const shown = content()
  if (shown === null && !error) return null
  return (
    <div className="done-time">
      {title !== undefined && <p className="muted done-time__title">{title}</p>}
      {shown}
      {error && <p className="error">Не записалось: {error}</p>}
    </div>
  )
}
