import { describe, expect, it } from 'vitest'
import type { Category, Note, TimeBlock } from '../app/model.ts'
import { addDays, type DateStr } from '../shared/core/dates.ts'
import { chooseHeadline } from '../shared/core/headline.ts'
import { demo } from './demo.ts'
import { lastEntryDay, todayFacts, type TodayData } from './facts.ts'

const DAY = '2026-12-23'
const at = (hour: number, minute = 0) => new Date(2026, 11, 23, hour, minute)

const note = (id: string, over: Partial<Note> = {}): Note => ({
  id,
  updatedAt: '2026-12-20T10:00:00.000Z',
  text: `дело ${id}`,
  kind: 'task',
  capturedOn: '2026-12-20',
  plannedFor: DAY,
  status: 'open',
  ...over,
})
const done = (id: string, doneOn: DateStr = DAY, over: Partial<Note> = {}) => note(id, { status: 'done', doneOn, ...over })

const WORK: Category = { id: 'cat:работа', updatedAt: '2026-01-01T00:00:00.000Z', name: 'Работа', kind: 'useful', order: 0 } as Category
const block = (id: string, date: DateStr, minutes: number): TimeBlock =>
  ({ id, updatedAt: '2026-11-30T10:00:00.000Z', date, minutes, categoryId: WORK.id }) as TimeBlock

const data = (notes: Note[], over: Partial<TodayData> = {}): TodayData => ({
  notes,
  blocks: [],
  categories: [WORK],
  specials: [],
  ...over,
})
const facts = (notes: Note[], now = at(10), day = DAY) => todayFacts(data(notes), day, now)
const titles = (notes: Note[], now = at(10)) => facts(notes, now).map(({ title }) => title)

describe('план дня', () => {
  it('главное — крупно, с «Готово» и оценкой; в другой день это другая новость', () => {
    const main = note('a', { text: 'Сдать отчёт', main: true, estMin: 90 })
    const [fact] = facts([main, note('b')])
    expect(fact).toMatchObject({ title: 'Главное: Сдать отчёт', detail: 'Оценка — 1 ч 30 мин', kind: 'event', note: main })
    expect(fact?.actions).toEqual([{ id: 'done', label: 'Готово' }])
    const [next] = todayFacts(data([{ ...main, plannedFor: '2026-12-24' }]), '2026-12-24', new Date(2026, 11, 24, 10))
    expect(next?.id).not.toBe(fact?.id)
  })

  it('удалённое, отложенное и вчерашнее главное — не факт', () => {
    expect(titles([note('a', { main: true, deleted: true })])).toEqual([])
    expect(titles([note('a', { main: true, status: 'someday', plannedFor: null })])).toEqual([])
    expect(titles([done('a', '2026-12-10', { main: true, plannedFor: '2026-12-10' })])).toEqual([])
  })

  it('сделано всё — так и сказано; осталось хоть одно — нет', () => {
    expect(titles([done('a', DAY, { main: true }), done('b')])).toEqual(['План на сегодня сделан: 2 дела'])
    expect(titles([done('a', DAY, { main: true }), note('b')])).toEqual([])
  })

  it('главное не выбрано — только когда выбирать есть из чего', () => {
    expect(titles([note('a'), note('b'), note('c')])).toEqual(['На сегодня 3 дела, главное не выбрано'])
    expect(titles([note('a')])).toEqual([])
  })

  it('главное на завтра — строкой, со ссылкой на тот день', () => {
    const [fact] = facts([note('a', { plannedFor: '2026-12-24', main: true })])
    expect(fact).toMatchObject({ title: 'Завтра главное: дело a', small: true, link: '/?day=2026-12-24' })
    expect(titles([note('a', { plannedFor: '2026-12-25', main: true })])).toEqual([])
  })
})

describe('ближайший час', () => {
  const hours = [note('a', { remindAt: '09:00' }), note('b', { remindAt: '15:00' }), note('c', { remindAt: '19:00' })]
  const hour = (now: Date, notes = hours) => facts(notes, now).filter(({ num }) => num?.includes(':'))

  it('назван только ближайший; прошедший уходит', () => {
    expect(hour(at(10))).toMatchObject([{ num: '15:00', text: 'дело b', small: true }])
    expect(hour(at(15))).toMatchObject([{ num: '19:00' }])
    expect(hour(at(19))).toEqual([])
  })

  it('на один час несколько дел — счётом', () => {
    expect(hour(at(10), [note('a', { remindAt: '15:00' }), note('b', { remindAt: '15:00' })])).toMatchObject([
      { title: 'В 15:00: 2 дела' },
    ])
  })

  it('минута ещё вчерашняя, а день уже новый — молчит', () => {
    expect(hour(new Date(2026, 11, 22, 23, 59))).toEqual([])
  })
})

describe('хвост прошлых дней', () => {
  it('одно названо, несколько — счётом; имя новости от числа не зависит', () => {
    const one = facts([note('a', { plannedFor: '2026-12-21' })])
    const two = facts([note('a', { plannedFor: '2026-12-21' }), note('b', { plannedFor: '2026-12-22' })])
    expect(one).toMatchObject([{ title: 'Ждёт с прошлых дней: дело a', kind: 'spare' }])
    expect(two).toMatchObject([{ title: 'С прошлых дней ждут 2 дела', kind: 'spare' }])
    expect(one[0]?.id).toBe(two[0]?.id)
  })

  it('строкой не стоит: его блок сразу под фразой', () => {
    const late = note('a', { plannedFor: '2026-12-21' })
    const withMain = chooseHeadline(facts([late, note('b', { main: true })]), DAY, null)
    expect(withMain.lead?.title).toBe('Главное: дело b')
    expect([...withMain.rows, ...withMain.rest]).toEqual([])
    expect(chooseHeadline(facts([late]), DAY, null).lead?.id).toBe('tail')
  })
})

describe('запасные', () => {
  it('сделанное за прошлую неделю: понедельник и воскресенье входят, соседние дни — нет', () => {
    const week = ['2026-12-13', '2026-12-14', '2026-12-20', '2026-12-21'].map((day, i) => done(`n${i}`, day, { plannedFor: null }))
    expect(facts(week)).toMatchObject([
      { kind: 'spare', title: 'За прошлую неделю сделано 2 дела', link: '/review?week=2026-12-14' },
    ])
  })

  it('учтено за прошлый месяц — с числом дней; нынешний не в счёт', () => {
    const blocks = [block('1', '2026-11-01', 90), block('2', '2026-11-30', 60), block('3', '2026-11-30', 30), block('4', '2026-12-01', 500)]
    expect(todayFacts(data([], { blocks }), DAY, at(10))).toMatchObject([
      { title: 'За ноябрь учтено 3 ч', detail: 'По 2 дням с записями', link: '/month?m=2026-11' },
    ])
  })

  it('замыслы в работе; достигнутый не в счёт', () => {
    const goal = (id: string, over: Partial<Note> = {}) => note(id, { kind: 'goal', plannedFor: null, ...over })
    expect(titles([goal('a'), goal('b'), goal('c', { status: 'done' })])).toEqual(['В работе 2 замысла'])
  })

  it('пустая база — пусто', () => {
    expect(facts([])).toEqual([])
    expect(lastEntryDay([], [])).toBeNull()
  })
})

describe('две недели на демо-данных', () => {
  it('каждый день есть что сказать, и одна новость крупно два дня подряд не стоит', () => {
    const { notes = [], time = [], categories = [], specials = [] } = demo(DAY) as unknown as Record<string, never[]>
    const own = { notes, blocks: time, categories, specials } as unknown as TodayData
    let saved: unknown = null
    const leads: string[] = []
    for (let i = 0; i < 14; i += 1) {
      const day = addDays(DAY, i)
      const { lead, state } = chooseHeadline(todayFacts(own, day, new Date(2026, 11, 23 + i, 10)), day, saved)
      saved = state
      leads.push(lead?.id ?? '')
    }
    expect(leads).not.toContain('')
    leads.forEach((id, i) => expect(id).not.toBe(leads[i - 1]))
  })
})
