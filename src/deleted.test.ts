import { describe, expect, it } from 'vitest'
import { SYNCED_STORES, type Category, type Note, type Review, type Sleep } from './app/model.ts'
import { deletedRows } from './deleted.ts'
import { removeList } from './modules/notes/list.ts'
import type { Data } from './registry.ts'
import { deletions } from './shared/core/deleted.ts'

const AT = '2026-12-23T10:00:00.000Z'
const LATER = '2026-12-23T11:00:00.000Z'

function data(own: Partial<Data>): Data {
  return { ...(Object.fromEntries(SYNCED_STORES.map((store) => [store, []])) as unknown as Data), ...own }
}

/** Подписи списка «Недавно удалённое» — тем же расчётом, что на экране. */
function titles(own: Partial<Data>): string[] {
  const { list } = deletions(data(own), { stores: SYNCED_STORES, rows: deletedRows, limit: 20 })
  return list.flatMap((each) => each.records.map((record) => record.title))
}

const reading: Category = { id: 'cat:чтение', updatedAt: AT, name: 'Чтение', order: 1, kind: 'useful' }
const week: Review = { id: 'review:2026-12-14', updatedAt: AT, weekStart: '2026-12-14', doneAt: AT }
const gone = { deleted: true, updatedAt: LATER }

describe('подписи «Недавно удалённого» — Я-54 «FamilyCore»', () => {
  it('блок времени — категория, минуты и день', () => {
    const [title] = titles({
      categories: [reading],
      time: [{ id: 't', date: '2026-12-22', categoryId: reading.id, minutes: 90, ...gone }],
    })
    expect(title).toContain('Время: Чтение, 1 ч 30 мин')
    expect(title).toContain('2026')
  })

  it('дело, мысль, повтор — своим словом', () => {
    const note: Note = { id: 'n', text: 'Полить цветы', kind: 'task', capturedOn: null, plannedFor: null, status: 'open', ...gone }
    expect(titles({ notes: [note] })).toEqual(['Дело: Полить цветы'])
    expect(titles({ notes: [{ ...note, kind: 'thought' }] })).toEqual(['Мысль: Полить цветы'])
    expect(titles({ notes: [{ ...note, repeat: { from: '2026-12-01', every: 'days', step: 1 } }] })).toEqual(['Повтор: Полить цветы'])
  })

  it('список — «Список», а не «Замысел» — Р-141', () => {
    const list: Note = {
      id: 'l', text: 'Покупки', kind: 'goal', list: true, capturedOn: '2026-12-22', plannedFor: null, status: 'dropped', ...gone,
    }
    expect(titles({ notes: [list] })).toEqual(['Список: Покупки'])
  })

  it('список, удалённый с пунктами, — одной строкой: возвращается вместе с ними — Р-142', () => {
    const list: Note = {
      id: '01L', updatedAt: AT, text: 'Покупки', kind: 'goal', list: true, capturedOn: '2026-12-22', plannedFor: null, status: 'dropped',
    }
    const item = (id: string, more: Partial<Note> = {}): Note => ({
      id, updatedAt: AT, text: id, kind: 'task', capturedOn: '2026-12-22', plannedFor: null, status: 'open', refs: ['list:01L'], ...more,
    })
    const notes = [list, item('02соль'), item('03хлеб'), item('04краска', { plannedFor: '2026-12-24' })]
    const removed = removeList('01L', notes, ['02соль', '03хлеб']).map((each) => ({ ...each, updatedAt: LATER }))
    const after = notes.map((each) => removed.find((one) => one.id === each.id) ?? each)
    const { list: rows } = deletions(data({ notes: after }), { stores: SYNCED_STORES, rows: deletedRows, limit: 20 })
    expect(rows.map((each) => each.records.map((record) => record.title))).toEqual([['Список: Покупки', 'Дело: 02соль', 'Дело: 03хлеб']])
  })

  it('категория с тем же названием жива — удалённой в списке нет', () => {
    const old = { ...reading, id: 'old', ...gone }
    expect(titles({ categories: [old] })).toEqual(['Категория: Чтение'])
    expect(titles({ categories: [old, { ...reading, name: ' чтение' }] })).toEqual([])
  })

  it('перенесённая категория — не удаление', () => {
    expect(titles({ categories: [{ ...reading, movedTo: 'other', ...gone }] })).toEqual([])
  })

  it('обзор той же недели есть — удалённого в списке нет', () => {
    const old = { ...week, id: 'old', ...gone }
    expect(titles({ reviews: [old] })[0]).toContain('Обзор недели с')
    expect(titles({ reviews: [old, week] })).toEqual([])
  })

  it('отметка сна того же дня есть — удалённой в списке нет', () => {
    const old: Sleep = { id: 'old', day: '2026-12-22', wake: '08:00', bed: '23:30', ...gone }
    expect(titles({ sleep: [old] })[0]).toContain('Сон: подъём 08:00, отбой 23:30')
    expect(titles({ sleep: [old, { ...old, id: 'new', deleted: false, updatedAt: AT }] })).toEqual([])
  })
})
