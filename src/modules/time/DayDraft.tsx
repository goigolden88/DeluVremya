import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { db } from '../../app/core.ts'
import type { Category, Sleep, TimeBlock } from '../../app/model.ts'
import { addDays, type DateStr } from '../../shared/core/dates.ts'
import { Fold } from '../../shared/ui/Fold.tsx'
import { categoryName } from './day.ts'
import {
  basisText,
  blocksFromItems,
  dayDraft,
  DRAFT_LEAD,
  DRAFT_TITLE,
  draftCounts,
  draftedOnlyText,
  itemsText,
  recordAllLabel,
  todayLinkText,
  undoBlocks,
  waitText,
  writtenText,
  yesterdayLinkText,
  type DraftItem,
} from './draft.ts'
import { formatMinutes, UNKNOWN_CATEGORY } from './labels.ts'
import { useSpecials } from './useSpecials.ts'

function describe(error: unknown): string {
  return error instanceof Error ? error.message : 'Неизвестная ошибка'
}

/**
 * Сколько после записи не слушать касаний, мс: строки сдвигаются, и второе
 * касание двойного попало бы в соседнюю или в «Отменить» — как в `DoneToTime`.
 */
const SETTLE_MS = 500

type Records = { blocks: TimeBlock[]; categories: Category[]; sleep: Sleep[] }

/**
 * Черновик показанного дня на «Учёте» (Р-120): обычные занятия, которых
 * в этом дне ещё нет. Касание строки пишет один блок, «Записать все» — весь
 * список; само не пишется ничего. Что предложить — `draft.ts`.
 *
 * Что записало последнее касание, помнит вызывающий: «Отменить» на экране
 * дня одна (Р-109), и другое действие снимает эту.
 */
export function DayDraft({
  blocks,
  categories,
  sleep,
  day,
  written,
  onWritten,
}: Records & {
  day: DateStr
  /** Блоки последнего касания черновика; пусто — отменять нечего. */
  written: TimeBlock[]
  onWritten: (blocks: TimeBlock[]) => void
}) {
  const specials = useSpecials()
  const [error, setError] = useState('')
  const busy = useRef(false)
  const settledAt = useRef(Number.NEGATIVE_INFINITY)

  // Без особых дней черновик учился бы на поездке — пока не прочитаны, его нет.
  if (specials.status !== 'ready') return null

  const draft = dayDraft({ blocks, categories, sleep, specials: specials.specials }, day, new Date())
  // Поправленное рукой «Отменить» не снимает — и строка над ним о нём молчит (Р-125).
  const undoable = undoBlocks(written, blocks)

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

  // Блоки — из базы, а не с экрана: он мог ещё не перечитать записанное.
  const record = (items: readonly DraftItem[]) =>
    act(async () => {
      const fresh = blocksFromItems(items, day, await db.getAll('time'))
      if (fresh.length > 0) onWritten(await db.putMany('time', fresh))
    })

  const undo = () =>
    act(async () => {
      await db.putMany('time', undoBlocks(written, await db.getAll('time')))
      onWritten([])
    })

  const items = draft?.kind === 'ready' ? draft.items : []
  if (items.length === 0 && undoable.length === 0 && !error) {
    if (draft?.kind === 'drafted') return <p className="muted block">{draftedOnlyText()}</p>
    return draft?.kind === 'wait' ? <p className="muted block">{waitText(draft.days)}</p> : null
  }

  return (
    <Fold id="time:draft" title={DRAFT_TITLE} summary={items.length > 0 ? itemsText(items.length) : undefined}>
      {undoable.length > 0 && (
        <p className="added draft__done">
          <span>
            {writtenText(undoable, day, categoryName(categories, undoable[0]?.categoryId ?? '') ?? UNKNOWN_CATEGORY)}
          </span>
          <button type="button" className="link-btn" onClick={() => void undo()}>
            Отменить
          </button>
        </p>
      )}
      {error && <p className="error">Не записалось: {error}</p>}
      {draft?.kind === 'ready' && (
        <>
          <p className="muted">{DRAFT_LEAD}</p>
          <div className="draft">
            {items.map((item) => (
              <button key={item.categoryId} type="button" className="draft__row" onClick={() => void record([item])}>
                {item.name} {formatMinutes(item.minutes)}
                <span className="muted"> — {basisText(item, draft.days)}</span>
              </button>
            ))}
            {/* Одна строка — и есть весь список. */}
            {draft.fits && items.length > 1 && (
              <button type="button" className="btn draft__all" onClick={() => void record(items)}>
                {recordAllLabel(items)}
              </button>
            )}
          </div>
        </>
      )}
    </Fold>
  )
}

/** Ссылки на черновик под итогом дня на «Сегодня» — когда есть что предложить (Р-120). */
export function DraftLinks({ blocks, categories, sleep, day }: Records & { day: DateStr }) {
  const specials = useSpecials()
  if (specials.status !== 'ready') return null

  const counts = draftCounts({ blocks, categories, sleep, specials: specials.specials }, day, new Date())
  return (
    <>
      {counts.today > 0 && (
        <Link className="draft-link" to="/time">
          {todayLinkText(counts.today)}
        </Link>
      )}
      {counts.yesterday > 0 && (
        <Link className="draft-link" to={`/time?day=${addDays(day, -1)}`}>
          {yesterdayLinkText(counts.yesterday)}
        </Link>
      )}
    </>
  )
}
