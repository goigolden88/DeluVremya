import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { db } from '../../app/core.ts'
import type { Category, TimeBlock } from '../../app/model.ts'
import { useToday } from '../../shared/ui/useToday.ts'
import { hiddenPresets, shownPresets } from './categories.ts'
import { canUndo, categoryName } from './day.ts'
import { alreadyOn, blockFromThing, blockOf, minuteChoices, timeOffer, type DoneThing } from './fromPlan.ts'
import {
  alreadyLine,
  FEWER_PRESETS,
  keptLine,
  morePresetsLabel,
  presetFullLabel,
  presetLabel,
  previousLabel,
  recordLabel,
  removedLine,
  savedLine,
  UNKNOWN_CATEGORY,
} from './labels.ts'
import { useBlocks } from './useBlocks.ts'
import { useCatalog } from './useCatalog.ts'

function describe(error: unknown): string {
  return error instanceof Error ? error.message : 'Неизвестная ошибка'
}

/**
 * Сколько после записи не слушать касаний, мс: на месте «Записать» встаёт
 * другая строка, и второе касание двойного попало бы уже в «Отменить».
 */
const SETTLE_MS = 500

/**
 * Строка под отмеченным делом (Р-119): записать его время в учёт одним
 * касанием. Само не пишется ничего. Что предложить — `fromPlan.ts`; откуда
 * дело, компонент не знает.
 *
 * `done` ложно — отметку сняли: записанный блок остаётся, и строка говорит
 * об этом. `title` — название, когда строка стоит не под самим делом.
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
  const [chosenId, setChosenId] = useState('')
  const [open, setOpen] = useState(false)
  /** Убранный здесь блок: рядом с ним «Отменить» (Р-109). */
  const [removed, setRemoved] = useState<TimeBlock | null>(null)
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
    })

  const undo = (block: TimeBlock) =>
    act(async () => {
      await db.remove('time', block.id)
    })

  const remove = (block: TimeBlock) =>
    act(async () => {
      await db.remove('time', block.id)
      setRemoved(block)
    })

  const restore = (block: TimeBlock) =>
    act(async () => {
      await db.put('time', block)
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

  function content() {
    if (offer === null || day === null) return null
    if (!done) {
      if (offer.kind === 'recorded') {
        return row(keptLine(offer.block.minutes), 'Убрать', () => void remove(offer.block))
      }
      // Вернувшийся другим путём блок уже показан строкой выше.
      if (removed && canUndo({ kind: 'removed', block: removed, name: '' }, time.blocks)) {
        return row(removedLine(nameOf(removed.categoryId), removed.minutes), 'Отменить', () => void restore(removed))
      }
      return null
    }

    switch (offer.kind) {
      case 'recorded': {
        const { block } = offer
        return row(savedLine(nameOf(block.categoryId), block.minutes, block.date, day), 'Отменить', () => void undo(block))
      }
      case 'known':
        return (
          <>
            {already(offer.category)}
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
        const chosen = offer.categories.find((category) => category.id === chosenId)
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
