import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Category, Note, Preset, TimeBlock } from './app/model.ts'
import { presetIdFor } from './modules/time/categories.ts'
import { dueOccurrences, missedOccurrences, occurrenceId } from './modules/notes/repeat.ts'

/**
 * Два и три окна «Делу Время» (Я-66 «FamilyCore»): база одна, у каждого окна
 * своё соединение и свои правила. Запись соседа приходит как чужая, и правила
 * отвечают на неё сами — сделанное второй раз не пишут, иначе окна звали бы
 * друг друга по кругу.
 *
 * Таких правил два: слияние одноимённых категорий (`watchCategoryMerges`)
 * и пункты повторов, которые ставит открытый план дня (`PlanDay`).
 */

const TODAY = '2026-12-14' // понедельник

type Window = {
  db: (typeof import('./app/core.ts'))['db']
  close: () => Promise<void>
  /** Что это окно записало само: «хранилище: сколько». */
  wrote: string[]
}

/** Окно — свой экземпляр модулей: своя база-соединение, свой канал, свои таймеры. */
async function openWindow(): Promise<Window> {
  vi.resetModules()
  const { db } = await import('./app/core.ts')
  const { watchCategoryMerges } = await import('./modules/time/useCatalog.ts')
  await db.ready()
  const wrote: string[] = []
  db.onChange(({ store, origin, count }) => {
    if (origin !== 'remote') wrote.push(`${store}: ${count}`)
  })
  const offs = [watchCategoryMerges(), planDay(db)]
  return {
    db,
    wrote,
    close: async () => {
      for (const off of offs) off()
      await db.close()
    },
  }
}

/**
 * Открытый план дня без экрана — то, что делает эффект `PlanDay`: записи
 * перечитались — встают пункты повторов. Без его памяти о предложенном: тихо
 * должно быть и без неё.
 */
function planDay(db: Window['db']): () => void {
  const stand = async () => {
    const notes = await db.getAll('notes')
    await db.merge('notes', [...dueOccurrences(notes, TODAY), ...missedOccurrences(notes, TODAY)], 'imported')
  }
  void stand()
  return db.onChange((event) => {
    if (event.store === 'notes') void stand()
  })
}

/** Типов node в проекте нет. */
declare const setImmediate: (run: () => void) => void

/** База и канал отвечают по-настоящему — дать им доработать. */
async function settle() {
  for (let i = 0; i < 100; i += 1) await new Promise<void>((resolve) => setImmediate(resolve))
}

/** Прошло столько секунд: слияние ждёт секунду тишины, круг виден за несколько. */
async function pass(seconds: number) {
  await settle()
  for (let i = 0; i < seconds; i += 1) {
    await vi.advanceTimersByTimeAsync(1000)
    await settle()
  }
}

const EARLY = '2026-12-01T10:00:00.000Z'
const LATE = '2026-12-02T10:00:00.000Z'

const run: Category = { id: 'cat:бег', updatedAt: EARLY, name: 'Бег', order: 0, kind: 'neutral' }
const runToo: Category = { id: 'phone-run', updatedAt: LATE, name: 'бег', order: 1, kind: 'useful' }
const read: Category = { id: 'cat:чтение', updatedAt: EARLY, name: 'Чтение', order: 2, kind: 'neutral' }
const button = (categoryId: string, minutes: number): Preset => ({
  id: presetIdFor(categoryId, minutes),
  updatedAt: EARLY,
  categoryId,
  minutes,
  order: 0,
})
const block = (id: string, categoryId: string, extra: Partial<TimeBlock> = {}): TimeBlock => ({
  id,
  updatedAt: EARLY,
  date: '2026-12-02',
  categoryId,
  minutes: 30,
  ...extra,
})
const task = (id: string, extra: Partial<Note> = {}): Note => ({
  id,
  updatedAt: EARLY,
  text: 'Зарядка',
  kind: 'task',
  capturedOn: '2026-12-01',
  plannedFor: null,
  status: 'open',
  ...extra,
})

let windows: Window[] = []

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory()
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
})

afterEach(async () => {
  for (const each of windows) await each.close()
  windows = []
  vi.useRealTimers()
})

/** Кто что записал — и за двадцать секунд после не прибавилось ни у кого. */
async function thenQuiet(): Promise<string[][]> {
  const wrote = windows.map((each) => [...each.wrote])
  await pass(20)
  expect(windows.map((each) => each.wrote)).toEqual(wrote)
  return wrote
}

describe.each([2, 3])('окон — %i: ответ правил на запись соседа', (count) => {
  beforeEach(async () => {
    for (let i = 0; i < count; i += 1) windows.push(await openWindow())
    await pass(2)
  })

  it('одноимённые категории, пришедшие с сервера, слиты один раз, и дальше тихо', async () => {
    const [first, second] = windows as [Window, Window]
    await first.db.merge('categories', [run, runToo, read], 'remote')
    await first.db.merge('presets', [button(run.id, 15), button(runToo.id, 15), button(runToo.id, 40)], 'remote')
    await first.db.merge('time', [block('1', run.id), block('2', runToo.id), block('3', read.id, { bgCategoryId: runToo.id })], 'remote')
    await settle()
    // Пока правило ждёт тишины, человек правит блок в другом окне — правка цела.
    await second.db.put('time', block('2', runToo.id, { minutes: 45 }))
    await pass(4)

    const all = await first.db.getAll('categories', { includeDeleted: true })
    expect(all).toHaveLength(3)
    expect(all.find((each) => each.id === run.id)?.deleted).toBeUndefined()
    expect(all.find((each) => each.id === runToo.id)).toMatchObject({ deleted: true, movedTo: run.id })
    const blocks = await first.db.getAll('time')
    expect(blocks.map((each) => [each.id, each.categoryId, each.bgCategoryId, each.minutes])).toEqual([
      ['1', run.id, undefined, 30],
      ['2', run.id, undefined, 45],
      ['3', read.id, run.id, 30],
    ])
    expect((await first.db.getAll('presets')).map((each) => each.id).sort()).toEqual(
      [presetIdFor(run.id, 15), presetIdFor(run.id, 40)].sort(),
    )

    // Приход видят все разом, и план пишет каждое — но не больше раза, а потом молчат.
    const wrote = await thenQuiet()
    const merges = wrote.flat().filter((each) => each.startsWith('categories'))
    expect(merges.length).toBeGreaterThan(0)
    for (const each of wrote) expect(each.filter((line) => line.startsWith('categories')).length).toBeLessThanOrEqual(1)
  })

  it('повтор, заведённый в одном окне: пункт дня и пропущенный — по одному, и дальше тихо', async () => {
    const [first] = windows as [Window]
    const daily = task('D', { repeat: { from: '2026-12-01', every: 'days', step: 1 } })
    const sundays = task('S', { text: 'Полив', repeat: { from: '2026-12-01', every: 'week', weekdays: [7] } })
    await first.db.merge('notes', [daily, sundays], 'imported')
    await pass(2)

    const items = (await first.db.getAll('notes')).filter((each) => !each.repeat)
    expect(items.map((each) => each.id).sort()).toEqual([occurrenceId('D', TODAY), occurrenceId('S', '2026-12-13')].sort())
    await thenQuiet()
  })

  it('пункт повтора, сделанный и удалённый в одном окне, в другом не возвращается', async () => {
    const [first, second] = windows as [Window, Window]
    const mine = occurrenceId('D', TODAY)
    const other = occurrenceId('E', TODAY)
    const every = { from: '2026-12-01', every: 'days', step: 1 } as const
    await first.db.merge('notes', [task('D', { repeat: every }), task('E', { repeat: every })], 'imported')
    await pass(2)
    const item = await second.db.get('notes', mine)
    await second.db.put('notes', { ...(item as Note), status: 'done', doneOn: TODAY })
    await second.db.remove('notes', other)
    await pass(2)

    expect(await first.db.get('notes', mine)).toMatchObject({ status: 'done', doneOn: TODAY })
    expect((await first.db.getAll('notes')).map((each) => each.id)).not.toContain(other)
    await thenQuiet()
  })

  it('обычные правки в разных окнах правил не будят: пишет только человек', async () => {
    const [first, second] = windows as [Window, Window]
    await first.db.put('categories', read)
    await second.db.put('time', block('1', read.id))
    await pass(20)

    expect(windows.map((each) => each.wrote)).toEqual([['categories: 1'], ['time: 1'], []].slice(0, count))
  })
})
