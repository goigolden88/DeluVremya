import { describe, expect, it } from 'vitest'
import type { Note } from '../../app/model.ts'
import { movedBack } from './goal.ts'
import { freedByGoal, inboxOf, markDone, noteRef, placedOf, queryWords, withGoal, withKind, withList } from './inbox.ts'
import { freedOf, NO_LISTS, shelfCount } from './labels.ts'
import { goalShelf, listShelf, movedText, noteMatches, whereText } from './shelves.ts'

const TODAY = '2026-12-29'

function note(id: string, over: Partial<Note> = {}): Note {
  return {
    id,
    updatedAt: '2026-12-29T08:00:00.000Z',
    text: `запись ${id}`,
    kind: 'task',
    capturedOn: '2026-12-01',
    plannedFor: null,
    status: 'open',
    ...over,
  }
}

const goal = (id: string, over: Partial<Note> = {}) => note(id, { kind: 'goal', ...over })
const list = (id: string, over: Partial<Note> = {}) => note(id, { kind: 'goal', status: 'dropped', list: true, ...over })
const ids = (notes: readonly Note[]) => notes.map((each) => each.id).join(' ')

const G = goal('G', { text: 'Мастерская на балконе\nЧтобы было где чинить' })
const L = list('L', { text: 'Покупки' })
const inGoal = note('a', { text: 'Краска', refs: [noteRef('G')] })
const inList = note('b', { text: 'Батарейки', refs: ['list:L'] })
const inBoth = note('c', { text: 'Лампочка', refs: [noteRef('G'), 'list:L'] })
const thought = note('t', { text: 'Свет сбоку', kind: 'thought', refs: [noteRef('G')] })
const free = note('f', { text: 'Позвонить в поликлинику' })
const all = [G, L, inGoal, inList, inBoth, thought, free]
/** Те же записи, но с другим замыслом или списком. */
const with_ = (...changed: Note[]) => all.map((each) => changed.find(({ id }) => id === each.id) ?? each)

describe('что «неразобранное» — Р-144', () => {
  it('при замысле в работе, в списке или с обоими — нет; без места — здесь', () => {
    expect(ids(inboxOf(all))).toBe('f')
    expect(ids(placedOf(all))).toBe('t c b a')
  })

  it('замысел достигнут или удалён — его записи снова здесь, кроме стоящих в списке', () => {
    for (const gone of [markDone(G, TODAY), { ...G, deleted: true }, withKind(G, 'task')]) {
      expect(ids(inboxOf(with_(gone)).filter((each) => each.id !== 'G'))).toBe('t f a')
    }
  })

  it('список удалён — пункты здесь, а дело замысла — у замысла', () => {
    expect(ids(inboxOf(with_({ ...L, deleted: true })))).toBe('f b')
    expect(ids(inboxOf(with_({ ...L, deleted: true }, markDone(G, TODAY))))).toBe('t f c b a')
  })

  it('наблюдение недели не возвращается и без замысла — Р-106', () => {
    expect(ids(inboxOf(with_(markDone(G, TODAY)), new Set(['t'])))).toBe('f a')
    expect(freedOf(freedByGoal('G', all, new Set(['t'])))).toEqual({ tasks: 1, thoughts: 0 })
  })

  it('сколько вернётся: открытое без дня и без списка; у достигнутого — то, что уже вернулось', () => {
    const more = [...all, note('p', { refs: [noteRef('G')], plannedFor: TODAY }), note('d', { refs: [noteRef('G')], status: 'done' })]
    expect(ids(freedByGoal('G', more))).toBe('t a')
    expect(ids(freedByGoal('G', more.map((each) => (each === G ? markDone(G, TODAY) : each))))).toBe('t a')
    expect(freedOf(freedByGoal('G', more))).toEqual({ tasks: 1, thoughts: 1 })
  })
})

describe('полки — Р-144', () => {
  it('замыслы — недавно двигавшиеся сверху, поровну — по названию; под названием — «дальше»', () => {
    const notes = [
      goal('1', { text: 'Старый', capturedOn: '2026-10-01' }),
      goal('2', { text: 'Яхта', capturedOn: '2026-11-01' }),
      goal('3', { text: 'Арфа', capturedOn: '2026-11-01' }),
      note('n', { text: 'Разобрать балкон\nи полки', capturedOn: '2026-12-20', refs: [noteRef('1')] }),
      goal('4', { status: 'done' }),
      L,
    ]
    expect(goalShelf(notes, TODAY).map((line) => [line.note.text, line.text])).toEqual([
      ['Старый', 'Дальше: Разобрать балкон'],
      ['Арфа', 'Дел пока нет'],
      ['Яхта', 'Дел пока нет'],
    ])
  })

  it('списки — по алфавиту; названы первые три пункта, остальные числом; пусто — «Пусто»', () => {
    const item = (text: string, over: Partial<Note> = {}) => note(text, { text, refs: ['list:L'], ...over })
    const names = (...texts: string[]) => listShelf([L, ...texts.map((text) => item(text))]).at(0)?.text
    expect(names('1', '2', '3', '4', '5')).toBe('Осталось 5: 1, 2, 3 и ещё 2')
    expect(names('1', '2', '3')).toBe('Осталось 3: 1, 2, 3')
    const lines = listShelf([L, list('D', { text: 'Дом' }), item('мел', { status: 'done' })])
    expect(lines.map((line) => [line.note.text, line.text])).toEqual([
      ['Дом', 'Пусто'],
      ['Покупки', 'Пусто'],
    ])
    expect(listShelf([])).toEqual([])
    expect(NO_LISTS).toBe('Списков пока нет')
  })

  it('число у заголовка: при поиске — «2 из 10», пусто — без числа', () => {
    expect([shelfCount(10, 10, false), shelfCount(2, 10, true), shelfCount(0, 0, false)]).toEqual([10, '2 из 10', undefined])
  })
})

describe('поиск и отклик — Р-144', () => {
  it('ушедшее находится по тексту, замыслу и списку; названо, где лежит', () => {
    const find = (query: string) => ids(placedOf(all).filter((each) => noteMatches(each, queryWords(query), all)))
    expect(find('батарейки')).toBe('b')
    expect(find('мастерская')).toBe('t c a')
    expect(find('покупки')).toBe('c b')
    expect(find('поликлинику')).toBe('')
    expect(whereText(inGoal, all)).toBe('в замысле «Мастерская на балконе»')
    expect(whereText(inBoth, all)).toBe('в замысле «Мастерская на балконе» · в списке «Покупки»')
  })

  it('поставили замысел, список, сменили вид — сказано, чем стало; «Отменить» возвращает', () => {
    const toGoal = withGoal(free, 'G')
    const toList = withList(free, 'L')
    expect(movedText(free, toGoal, all)).toBe('Теперь в замысле «Мастерская на балконе»')
    expect(movedText(free, toList, all)).toBe('Теперь в списке «Покупки»')
    expect(movedText(free, withKind(free, 'goal'), all)).toBe('Теперь замысел')
    expect(movedText(free, withKind(free, 'thought'), all)).toBe('Теперь мысль')
    for (const after of [toGoal, toList]) expect(movedBack(free, after)).toEqual(free)
  })
})
