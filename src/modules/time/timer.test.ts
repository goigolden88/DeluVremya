import { describe, expect, it } from 'vitest'
import { isUlid, ulidTime } from '../../shared/core/id.ts'
import type { Category, TimeBlock } from '../../app/model.ts'
import { MINUTES_PER_DAY } from './categories.ts'
import { blockFromThing, type DoneThing } from './fromPlan.ts'
import {
  ASK_AFTER_MINUTES,
  asksMinutes,
  blockFromTimer,
  parseTimer,
  runningMinutes,
  sameTimer,
  startOffer,
  startThingTimer,
  startTimer,
  stopMinutes,
  timerDate,
  timerRef,
  wholeMinutes,
  withBlockId,
  withThing,
} from './timer.ts'

const MINUTE = 60_000

const report: DoneThing = { ref: 'note:N1', memory: 'repeat:P', text: 'Дописать отчёт', minutes: 30, day: null }

describe('таймер у дела — Р-149', () => {
  const start = new Date(2026, 11, 30, 10, 0)
  const timer = startThingTimer(report, 'work', start)
  const after = (minutes: number) => new Date(start.getTime() + minutes * MINUTE)

  it('настройка с делом — туда и обратно; дело — первой ссылкой', () => {
    expect(timer.thing).toEqual({ refs: ['note:N1', 'repeat:P'], text: 'Дописать отчёт' })
    expect(parseTimer(JSON.parse(JSON.stringify(timer)))).toEqual(timer)
    expect(timerRef(timer)).toBe('note:N1')
    expect(timerRef(startTimer('work', start))).toBeNull()
  })

  it('испорченная часть про дело отбрасывается, время идёт дальше', () => {
    const plain = startTimer('work', start)
    for (const thing of [null, 5, 'x', {}, { refs: [], text: 'а' }, { refs: 'note:1', text: 'а' }, { refs: ['note:1', 5], text: 'а' }, { refs: [''], text: 'а' }, { refs: ['note:1'] }, { refs: ['note:1'], text: ' ' }]) {
      expect(parseTimer({ ...plain, thing })).toEqual(plain)
    }
  })

  it('блок — с названием и ссылками, теми же, что после галочки; без дела — без них', () => {
    const { note, refs } = blockFromThing({ ...report, day: '2026-12-30' }, 'work', 25)
    expect(blockFromTimer(timer, 25)).toMatchObject({ date: '2026-12-30', categoryId: 'work', minutes: 25, note, refs })
    const plain = blockFromTimer(startTimer('work', start), 25)
    expect('note' in plain || 'refs' in plain).toBe(false)
  })

  it('дело переименовали — в блоке нынешнее название, запуск тот же', () => {
    const renamed = withThing(timer, { ...report, text: ' Сдать отчёт ' })
    expect(blockFromTimer(renamed, 25).note).toBe('Сдать отчёт')
    expect(sameTimer(renamed, timer)).toBe(true)
  })

  it('тот же запуск — и с id блока; другое дело, другое начало и «не идёт» — нет', () => {
    expect(sameTimer(withBlockId(timer), timer)).toBe(true)
    expect(sameTimer(timer, startThingTimer({ ...report, ref: 'note:N2' }, 'work', start))).toBe(false)
    expect(sameTimer(timer, startThingTimer(report, 'work', after(1)))).toBe(false)
    expect(sameTimer(timer, null)).toBe(false)
  })

  it('минуты спрашиваются: начат вчера, дольше четырёх часов, часы перевели назад', () => {
    expect(asksMinutes(timer, after(25))).toBe(false)
    expect(asksMinutes(timer, after(ASK_AFTER_MINUTES))).toBe(false)
    expect(asksMinutes(timer, after(ASK_AFTER_MINUTES + 1))).toBe(true)
    expect(asksMinutes(startThingTimer(report, 'work', new Date(2026, 11, 29, 23, 50)), new Date(2026, 11, 30, 0, 10))).toBe(true)
    expect(asksMinutes(timer, after(-10))).toBe(true)
    // Часы подвели на секунды — это не перевод.
    expect(asksMinutes(timer, after(-0.2))).toBe(false)
  })

  it('меньше минуты — ноль: блока не будет; дальше — ближайшая', () => {
    expect(wholeMinutes(timer, after(0.9))).toBe(0)
    expect(wholeMinutes(timer, after(-0.2))).toBe(0)
    expect(wholeMinutes(timer, after(1))).toBe(1)
    expect(wholeMinutes(timer, after(24.6))).toBe(25)
  })
})

describe('чем открывается «Начать» — Р-149', () => {
  const at = '2026-12-30T08:00:00.000Z'
  const category = (id: string, over: Partial<Category> = {}): Category => ({ id, updatedAt: at, name: id, order: 0, kind: 'neutral', ...over })
  const past: TimeBlock = { id: '1', updatedAt: at, date: '2026-12-20', categoryId: 'work', minutes: 40, note: 'дописать  отчет' }

  it('категория известна по прошлому разу — и у дела на несколько дней', () => {
    expect(startOffer(report, [past], [category('work'), category('other')])).toEqual({ kind: 'known', category: category('work') })
  })

  it('прошлого раза нет или категория в архиве — выбор из рабочих', () => {
    const other = category('other')
    expect(startOffer(report, [], [other])).toEqual({ kind: 'choose', categories: [other] })
    expect(startOffer(report, [past], [category('work', { archived: true }), other])).toEqual({ kind: 'choose', categories: [other] })
  })

  it('выбирать не из чего', () => {
    expect(startOffer(report, [], [])).toEqual({ kind: 'no-categories' })
    expect(startOffer(report, [past], [category('work', { archived: true })])).toEqual({ kind: 'no-categories' })
  })
})

describe('таймер в настройках', () => {
  it('запуск и разбор — туда и обратно', () => {
    const now = new Date(2026, 8, 13, 21, 0)
    expect(parseTimer(startTimer('cat:ютуб', now))).toEqual({ categoryId: 'cat:ютуб', startedAt: now.toISOString() })
    expect(parseTimer(startTimer('cat:ютуб', now, 'cat:покер'))).toMatchObject({ bgCategoryId: 'cat:покер' })
  })

  it('кривое значение — «не идёт»', () => {
    for (const value of [null, 'x', {}, { categoryId: 'a' }, { categoryId: '', startedAt: '2026-09-13T10:00:00Z' }, { categoryId: 'a', startedAt: 'вчера' }, { categoryId: 'a', startedAt: '2026-09-13T10:00:00Z', bgCategoryId: 5 }]) {
      expect(parseTimer(value)).toBeNull()
    }
  })

  it('запомненный id блока переживает настройку, старая настройка без него читается (Р-114)', () => {
    const old = { categoryId: 'a', bgCategoryId: 'b', startedAt: '2026-09-13T10:00:00Z' }
    expect(parseTimer(old)).toEqual(old)
    const claimed = withBlockId(old)
    expect(isUlid(claimed.blockId ?? '')).toBe(true)
    expect(parseTimer(JSON.parse(JSON.stringify(claimed)))).toEqual(claimed)
  })

  it('кривой id блока отбрасывается, таймер идёт дальше (Р-114)', () => {
    const timer = { categoryId: 'a', startedAt: '2026-09-13T10:00:00Z' }
    for (const blockId of [null, 5, '', 'x', {}]) {
      expect(parseTimer({ ...timer, blockId })).toEqual(timer)
    }
  })
})

describe('минуты таймера', () => {
  const start = new Date(2026, 8, 13, 21, 0)
  const timer = startTimer('a', start)
  const after = (ms: number) => new Date(start.getTime() + ms)

  it('на экране — полные минуты, при остановке — ближайшая', () => {
    expect(runningMinutes(timer, after(29 * MINUTE + 40_000))).toBe(29)
    expect(stopMinutes(timer, after(29 * MINUTE + 40_000))).toBe(30)
  })

  it('часы перевели назад — ноль, забыли на двое суток — не больше суток', () => {
    expect(runningMinutes(timer, after(-5 * MINUTE))).toBe(0)
    expect(stopMinutes(timer, after(-5 * MINUTE))).toBe(0)
    expect(stopMinutes(timer, after(2 * MINUTES_PER_DAY * MINUTE))).toBe(MINUTES_PER_DAY)
  })
})

describe('блок из таймера', () => {
  it('день — день начала, даже если остановили после полуночи (Р-19)', () => {
    const timer = startTimer('cat:ютуб', new Date(2026, 8, 13, 23, 30), 'cat:покер')
    expect(timerDate(timer)).toBe('2026-09-13')
    expect(blockFromTimer(timer, 60)).toMatchObject({
      date: '2026-09-13',
      categoryId: 'cat:ютуб',
      bgCategoryId: 'cat:покер',
      minutes: 60,
    })
  })

  it('без фоновой — поля нет вовсе', () => {
    const block = blockFromTimer(startTimer('a', new Date(2026, 8, 13, 10, 0)), 15)
    expect('bgCategoryId' in block).toBe(false)
  })

  it('повторная запись той же остановки — тот же id, новые минуты (Р-114)', () => {
    const claimed = withBlockId(startTimer('a', new Date(2026, 8, 13, 10, 0)))
    const again = withBlockId(claimed)
    expect(blockFromTimer(claimed, 15)).toMatchObject({ id: claimed.blockId, minutes: 15 })
    expect(blockFromTimer(again, 40)).toMatchObject({ id: claimed.blockId, minutes: 40 })
  })

  it('id блока — по времени записи, а не старта (Р-114)', () => {
    const before = Date.now()
    const claimed = withBlockId(startTimer('a', new Date(2026, 8, 13, 10, 0)))
    expect(ulidTime(claimed.blockId ?? '')).toBeGreaterThanOrEqual(before)
  })
})
