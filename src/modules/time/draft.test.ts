import { describe, expect, it } from 'vitest'
import { addDays } from '../../shared/core/dates.ts'
import type { Category, Sleep, SpecialDays, TimeBlock } from '../../app/model.ts'
import { daySummary, draftRef, isDrafted } from './day.ts'
import {
  basisText,
  blocksFromItems,
  dayDraft,
  DRAFT_DAYS,
  DRAFT_LOOKBACK,
  DRAFT_MIN_DAYS,
  draftCounts,
  draftedOnlyText,
  recordAllLabel,
  todayLinkText,
  undoBlocks,
  waitText,
  writtenText,
  yesterdayLinkText,
  type DraftSource,
} from './draft.ts'
import { blockFromDraft, type BlockDraft } from './retro.ts'
import { routineStart } from './sleep.ts'

const AT = '2026-09-13T10:00:00.000Z'
const DAY = '2026-09-20'
/** Поздний вечер показанного дня: окно по умолчанию прошло почти всё — 15 ч. */
const EVENING = new Date(2026, 8, 20, 23, 0)

function cat(id: string, name: string, order: number, extra: Partial<Category> = {}): Category {
  return { id, updatedAt: AT, name, order, kind: 'neutral', ...extra }
}
const categories = [cat('w', 'Работа', 0), cat('c', 'Готовка', 1), cat('r', 'Чтение', 2), cat('p', 'Подкаст', 3)]

let seq = 0
/** Блок за `back` дней до показанного. */
function ago(back: number, categoryId: string, minutes: number, extra: Partial<TimeBlock> = {}): TimeBlock {
  seq += 1
  return { id: `b${seq}`, updatedAt: AT, date: addDays(DAY, -back), categoryId, minutes, ...extra }
}
/** Одинаковые блоки категории в дни `backs`. */
function on(categoryId: string, backs: readonly number[], minutes: number, extra: Partial<TimeBlock> = {}) {
  return backs.map((back) => ago(back, categoryId, minutes, extra))
}
const drafted = (back: number): Partial<TimeBlock> => ({ refs: [draftRef(addDays(DAY, -back))] })

function special(from: number, to = from): SpecialDays {
  return { id: `s${from}`, updatedAt: AT, from: addDays(DAY, -from), to: addDays(DAY, -to) }
}
function routine(back: number, wake: string, bed: string): Sleep {
  const since = addDays(DAY, -back)
  return { id: `routine:${since}`, updatedAt: AT, since, wake, bed }
}

function draftOf(blocks: readonly TimeBlock[], more: Partial<DraftSource> = {}, day = DAY, now = EVENING) {
  return dayDraft({ blocks, categories, sleep: [], specials: [], ...more }, day, now)
}
function ready(...args: Parameters<typeof draftOf>) {
  const draft = draftOf(...args)
  if (draft?.kind !== 'ready') throw new Error(`черновика нет: ${JSON.stringify(draft)}`)
  return draft
}
const names = (draft: ReturnType<typeof ready>) => draft.items.map((item) => item.name)

const WEEK = [1, 2, 3, 4, 5, 6, 7]

describe('на чём учится черновик — Р-120', () => {
  it('семь последних дней с учётом, хотя в двух неделях их больше', () => {
    // Чтение — в семи давних днях из четырнадцати: в последние семь не попало.
    const draft = ready([...on('w', WEEK, 420), ...on('r', [8, 9, 10, 11, 12, 13, 14], 30)])
    expect(draft.days).toBe(DRAFT_DAYS)
    expect(draft.items).toEqual([{ categoryId: 'w', name: 'Работа', minutes: 420, days: 7 }])
  })

  it('дни без учёта пропускаются, но не дальше двух недель', () => {
    expect(ready(on('w', [2, 7, DRAFT_LOOKBACK], 60)).days).toBe(3)
    expect(draftOf(on('w', [2, 7, DRAFT_LOOKBACK + 1], 60))).toEqual({ kind: 'wait', days: 2 })
  })

  it('дней меньше трёх — ждёт и называет, сколько есть; показанный день и поздние не в счёт', () => {
    expect(draftOf(on('w', [1, 2], 60))).toEqual({ kind: 'wait', days: 2 })
    expect(draftOf([ago(0, 'w', 60), ago(-1, 'w', 60), ago(1, 'w', 60, { deleted: true })])).toEqual({ kind: 'wait', days: 0 })
    expect(ready(on('w', [1, 2, 3], 60)).days).toBe(DRAFT_MIN_DAYS)
  })

  it('учёта не было никогда — ничего', () => {
    expect(draftOf([])).toBeNull()
    expect(draftOf([ago(1, 'w', 60, { deleted: true })])).toBeNull()
    expect(dayDraft({ blocks: [], categories: [], sleep: [], specials: [] }, DAY, EVENING)).toBeNull()
  })

  it('особые дни внутри — мимо, вместо них более ранние; сам показанный особый — черновика нет', () => {
    const blocks = [...on('w', [4, 5, 6], 60), ...on('r', [1, 2, 3], 300)]
    const draft = ready(blocks, { specials: [special(3, 1)] })
    expect(draft.days).toBe(3)
    expect(names(draft)).toEqual(['Работа'])
    expect(draftOf(on('w', WEEK, 60), { specials: [special(0)] })).toBeNull()
  })

  it('день, целиком записанный по черновику, не учит; записанный частью — учит весь', () => {
    const own = on('w', [3, 4, 5], 60)
    const whole = [ago(1, 'r', 30, drafted(1)), ago(2, 'r', 30, drafted(2))]
    expect(ready([...own, ...whole])).toMatchObject({ days: 3, items: [{ name: 'Работа' }] })
    const part = [...whole, ago(1, 'c', 40), ago(2, 'c', 40)]
    expect(ready([...own, ...part]).days).toBe(5)
    expect(draftOf([...own.slice(0, 2), ...whole])).toEqual({ kind: 'wait', days: 2 })
  })

  it('все дни записаны по черновику — причина, а не «пока 0»; учёта в этих днях нет — ждёт как прежде — Р-125', () => {
    const whole = [ago(1, 'r', 30, drafted(1)), ago(2, 'r', 30, drafted(2)), ago(4, 'w', 60, drafted(4))]
    expect(draftOf(whole)).toEqual({ kind: 'drafted' })
    expect(draftedOnlyText()).toContain('учится он на том, что записано не из него')
    expect(draftedOnlyText()).toContain(`после ${DRAFT_MIN_DAYS} дней`)
    // Давний свой учёт в эти дни не входит, свой блок хоть в одном дне — уже входит.
    const old = ago(DRAFT_LOOKBACK + 1, 'w', 60)
    expect(draftOf([...whole, old])).toEqual({ kind: 'drafted' })
    expect(draftOf([...whole, ago(4, 'c', 40)])).toEqual({ kind: 'wait', days: 1 })
    expect(draftOf([old])).toEqual({ kind: 'wait', days: 0 })
  })
})

describe('смена распорядка — Р-94, Р-120', () => {
  const blocks = [...on('w', [4, 5, 6, 7, 8], 420), ...on('r', [1, 2, 3], 60)]

  it('внутри дней — только дни с нового распорядка, его первый день тоже', () => {
    const draft = ready(blocks, { sleep: [routine(100, '07:00', '23:00'), routine(3, '08:00', '23:59')] })
    expect(draft.days).toBe(3)
    expect(names(draft)).toEqual(['Чтение'])
  })

  it('на сегодня — учиться пока не на чем', () => {
    const sleep = [routine(100, '07:00', '23:00'), routine(0, '08:00', '23:59')]
    expect(draftOf(blocks, { sleep })).toEqual({ kind: 'wait', days: 0 })
    // Вчерашнему дню сегодняшняя смена не мешает: у него прежний распорядок.
    expect(ready(blocks, { sleep }, addDays(DAY, -1)).days).toBe(7)
  })

  it('раньше окна — не мешает', () => {
    expect(ready(blocks, { sleep: [routine(100, '07:00', '23:00'), routine(20, '08:00', '23:59')] }).days).toBe(7)
  })

  it('сохранён заново с тем же временем — не смена', () => {
    const sleep = [routine(100, '07:00', '23:00'), routine(50, '08:00', '23:59'), routine(2, '08:00', '23:59')]
    expect(ready(blocks, { sleep }).days).toBe(7)
    expect(routineStart(sleep, DAY)).toBe(addDays(DAY, -50))
    expect(routineStart(sleep, addDays(DAY, -200))).toBeNull()
  })
})

describe('что предлагается — Р-120', () => {
  it('ровно половина дней — да, меньше — нет', () => {
    const four = on('w', [1, 2, 3, 4], 60)
    expect(names(ready([...four, ...on('r', [1, 2], 30)]))).toEqual(['Работа', 'Чтение'])
    expect(names(ready([...four, ago(5, 'w', 60), ...on('r', [1, 2], 30)]))).toEqual(['Работа'])
  })

  it('минуты — медиана дневных сумм, а не блоков, за дни, когда занятие было', () => {
    const blocks = [
      ...on('w', [1, 2, 3, 4], 10),
      ago(1, 'c', 20),
      ago(1, 'c', 25),
      ago(2, 'c', 40),
      ago(3, 'c', 300),
    ]
    expect(ready(blocks).items.find((item) => item.categoryId === 'c')).toMatchObject({ minutes: 45, days: 3 })
    // Чётное число дней — среднее двух средних, целым.
    const even = [...on('w', [1, 2, 3, 4], 10), ago(1, 'c', 30), ago(2, 'c', 45)]
    expect(ready(even).items.find((item) => item.categoryId === 'c')?.minutes).toBe(38)
  })

  it('уже учтённое в этот день — нет; фоном — не учтено и не предлагается', () => {
    const blocks = [...on('w', WEEK, 60, { bgCategoryId: 'p' }), ...on('r', WEEK, 30)]
    expect(names(ready(blocks))).toEqual(['Работа', 'Чтение'])
    expect(names(ready([...blocks, ago(0, 'w', 5)]))).toEqual(['Чтение'])
    expect(draftOf([...blocks, ago(0, 'w', 5), ago(0, 'r', 5)])).toBeNull()
  })

  it('не влезает в неучтённую прошедшую часть дня — строки нет', () => {
    const blocks = [...on('w', WEEK, 480), ...on('c', WEEK, 40)]
    const noon = new Date(2026, 8, 20, 13, 0)
    expect(names(ready(blocks, {}, DAY, noon))).toEqual(['Готовка'])
    // Ровно впритык — влезает.
    expect(names(ready(blocks, {}, DAY, new Date(2026, 8, 20, 16, 0)))).toEqual(['Работа', 'Готовка'])
    // День ещё не начался — предлагать нечего.
    expect(draftOf(blocks, {}, DAY, new Date(2026, 8, 20, 7, 0))).toBeNull()
  })

  it('влезают поодиночке, но не вместе — обе строки, «все» нет', () => {
    const blocks = [...on('w', WEEK, 480), ...on('c', WEEK, 40)]
    const afternoon = new Date(2026, 8, 20, 16, 30)
    expect(ready(blocks, {}, DAY, afternoon)).toMatchObject({ minutes: 520, fits: false })
    expect(ready(blocks)).toMatchObject({ minutes: 520, fits: true })
  })

  it('прошлый день — по дням перед ним, и окно прошло всё', () => {
    const blocks = [...on('w', [3, 4, 5], 900), ...on('r', [1, 2], 30)]
    const draft = ready(blocks, {}, addDays(DAY, -2), new Date(2026, 8, 20, 9, 0))
    expect(draft).toMatchObject({ days: 3, items: [{ name: 'Работа', minutes: 900 }] })
  })

  it('отбой после полуночи — вчерашний день ещё идёт и в первые часы', () => {
    const blocks = on('w', [2, 3, 4], 1020)
    const sleep = [routine(100, '08:00', '02:00')]
    const yesterday = addDays(DAY, -1)
    // Окно 18 ч; к 0:30 прошло 16,5 ч, к 1:00 — 17.
    expect(draftOf(blocks, { sleep }, yesterday, new Date(2026, 8, 20, 0, 30))).toBeNull()
    expect(ready(blocks, { sleep }, yesterday, new Date(2026, 8, 20, 1, 0)).items).toHaveLength(1)
  })

  it('категория удалена с переносом — под новой, вместе с её днями; удалённая совсем и архивная — нет', () => {
    const list = [
      cat('w', 'Работа', 0),
      cat('old', 'Кухня', 1, { deleted: true, movedTo: 'c' }),
      cat('c', 'Готовка', 2),
      cat('r', 'Чтение', 3, { archived: true }),
      cat('gone', 'Прочее', 4, { deleted: true }),
    ]
    const blocks = [
      ...on('w', WEEK, 60),
      ...on('old', [3, 4], 30),
      ...on('c', [1, 2], 50),
      ...on('r', WEEK, 20),
      ...on('gone', WEEK, 20),
    ]
    const draft = ready(blocks, { categories: list })
    expect(draft.items).toEqual([
      { categoryId: 'w', name: 'Работа', minutes: 60, days: 7 },
      { categoryId: 'c', name: 'Готовка', minutes: 40, days: 4 },
    ])
    // Учтено сегодня под надгробием — тоже учтено.
    expect(names(ready([...blocks, ago(0, 'old', 5)], { categories: list }))).toEqual(['Работа'])
  })
})

describe('запись по черновику и «Отменить» — Р-120', () => {
  const blocks = [...on('w', WEEK, 420), ...on('c', [1, 2, 3, 4, 5], 40)]
  const { items } = ready(blocks)

  it('блоки — в показанный день, с меткой; итог дня называет их долю', () => {
    const made = blocksFromItems(items, DAY, blocks)
    expect(made).toMatchObject([
      { date: DAY, categoryId: 'w', minutes: 420, refs: [`draft:${DAY}`] },
      { date: DAY, categoryId: 'c', minutes: 40 },
    ])
    expect(new Set(made.map((block) => block.id)).size).toBe(2)
    expect(made.every(isDrafted)).toBe(true)
    const summary = daySummary([...made, ago(0, 'r', 30)], categories, DAY, EVENING)
    expect(summary).toMatchObject({ total: 490, drafted: 460 })
  })

  it('занятие уже записано — второе касание ничего не добавляет', () => {
    const made = blocksFromItems(items, DAY, blocks)
    expect(blocksFromItems(items, DAY, [...blocks, ...made])).toEqual([])
    expect(blocksFromItems(items, DAY, [...blocks, ...made.slice(0, 1)])).toHaveLength(1)
  })

  it('«Отменить» — надгробия ровно записанных; убранный раньше не трогается', () => {
    const [work, cooking] = blocksFromItems(items, DAY, blocks)
    if (!work || !cooking) throw new Error('блоков нет')
    const other = ago(0, 'r', 30)
    expect(undoBlocks([work, cooking], [...blocks, work, { ...cooking, deleted: true }, other])).toEqual([
      { ...work, deleted: true },
    ])
    expect(undoBlocks([], [...blocks, work])).toEqual([])
  })

  it('«Отменить» не трогает поправленное рукой, и строка считает только то, что уйдёт — Р-125', () => {
    const [work, cooking] = blocksFromItems(items, DAY, blocks)
    if (!work || !cooking) throw new Error('блоков нет')
    const made = [work, cooking]
    /** Правка формой: `change` — то, что человек в ней поменял. */
    const edit = (block: TimeBlock, change: Partial<BlockDraft> = {}) =>
      blockFromDraft({ categoryId: block.categoryId, minutes: block.minutes, date: block.date, ...change }, block)

    const leaving = undoBlocks(made, [...blocks, work, edit(cooking, { minutes: 50 })])
    expect(leaving).toEqual([{ ...work, deleted: true }])
    expect(writtenText(leaving, DAY, 'Работа')).toBe('Записано: Работа, 7 ч')
    // Поправить можно не только минуты.
    for (const change of [{ note: 'плов' }, { categoryId: 'r' }, { date: addDays(DAY, -1) }, { bgCategoryId: 'p' }]) {
      expect(undoBlocks(made, [work, edit(cooking, change)])).toEqual([{ ...work, deleted: true }])
    }
    // Правлены все — отменять нечего.
    expect(undoBlocks(made, [edit(work, { minutes: 400 }), edit(cooking, { minutes: 50 })])).toEqual([])
    // Категорию слили с другой (Р-29) — это не правка рукой: блок по-прежнему снимается.
    expect(undoBlocks(made, [work, { ...cooking, categoryId: 'r' }])).toHaveLength(2)
  })
})

describe('«Сегодня» и тексты — Р-120', () => {
  const blocks = [...on('w', [2, 3, 4], 420), ...on('c', [2, 3, 4], 40)]
  const source = { blocks, categories, sleep: [], specials: [] }

  it('сколько предложить сегодня и вчера; вчера есть хоть один блок — о нём молчит', () => {
    expect(draftCounts(source, DAY, EVENING)).toEqual({ today: 2, yesterday: 2 })
    expect(draftCounts({ ...source, blocks: [...blocks, ago(1, 'r', 5)] }, DAY, EVENING)).toEqual({ today: 2, yesterday: 0 })
    expect(draftCounts({ ...source, blocks: blocks.slice(0, 1) }, DAY, EVENING)).toEqual({ today: 0, yesterday: 0 })
  })

  it('числа — с основанием и из констант', () => {
    const { items, days } = ready(blocks)
    expect(items.map((item) => basisText(item, days))).toEqual(['в 3 из 3 дней', 'в 3 из 3 дней'])
    expect(recordAllLabel(items)).toBe('Записать все: 2 занятия, 7 ч 40 мин')
    expect(waitText(1)).toBe(`Черновик появится после ${DRAFT_MIN_DAYS} дней учёта, пока 1`)
    expect(todayLinkText(4)).toBe('Черновик дня: 4 занятия')
    expect(yesterdayLinkText(5)).toBe('Вчера не записано — черновик на 5 занятий')
    const made = blocksFromItems(items, DAY, [])
    expect(writtenText(made, DAY, 'Работа')).toBe('Записано по черновику: 2 занятия, 7 ч 40 мин')
    expect(writtenText(made.slice(0, 1), DAY, 'Работа')).toBe('Записано: Работа, 7 ч')
  })
})
