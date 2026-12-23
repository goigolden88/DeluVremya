import { describe, expect, it } from 'vitest'
import type { Category, TimeBlock } from '../../app/model.ts'
import { createPreset } from './categories.ts'
import { alreadyOn, blockFromThing, blockOf, minuteChoices, timeOffer, type DoneThing } from './fromPlan.ts'
import { blockFromDraft, DEFAULT_MINUTES } from './retro.ts'

const AT = '2026-12-23T10:00:00.000Z'
const TODAY = '2026-12-23'

function category(id: string, over: Partial<Category> = {}): Category {
  return { id, updatedAt: AT, name: id, order: 0, kind: 'neutral', ...over }
}

function block(id: string, over: Partial<TimeBlock> = {}): TimeBlock {
  return { id, updatedAt: AT, date: '2026-12-20', categoryId: 'sport', minutes: 45, ...over }
}

function thing(over: Partial<DoneThing> = {}): DoneThing {
  return { ref: 'note:N2', memory: null, text: 'Пробежка', minutes: 30, day: TODAY, ...over }
}

const sport = category('sport')
const reading = category('reading', { order: 1 })
const all = [sport, reading]

describe('что предложить после галочки', () => {
  it('первый раз — выбор из рабочих категорий по порядку', () => {
    const archived = category('old', { archived: true })
    const deleted = category('gone', { deleted: true })
    expect(timeOffer(thing(), [], [reading, archived, deleted, sport])).toEqual({
      kind: 'choose',
      categories: [sport, reading],
    })
  })

  it('прошлый раз — по тексту: регистр, «ё» и пробелы не в счёт', () => {
    const blocks = [block('1', { note: '  зелёная   ПРОБЕЖКА ' })]
    expect(timeOffer(thing({ text: 'Зеленая пробежка' }), blocks, all)).toEqual({
      kind: 'known',
      category: sport,
      minutes: 30,
      previous: 45,
    })
    expect(timeOffer(thing({ text: 'Пробежка' }), blocks, all)?.kind).toBe('choose')
  })

  it('прошлый раз — по повтору, даже если текст поменялся; чужой повтор не подходит', () => {
    const blocks = [block('1', { note: 'Бег', refs: ['note:N1', 'repeat:P'] })]
    expect(timeOffer(thing({ memory: 'repeat:P' }), blocks, all)).toMatchObject({ kind: 'known', category: sport })
    expect(timeOffer(thing({ memory: 'repeat:Q' }), blocks, all)?.kind).toBe('choose')
  })

  it('из нескольких прошлых раз — последний по дню, внутри дня — по времени записи', () => {
    const blocks = [
      block('9', { note: 'Пробежка', date: '2026-12-01', categoryId: 'reading', minutes: 10 }),
      block('2', { note: 'Пробежка', minutes: 50 }),
      block('1', { note: 'Пробежка', minutes: 40 }),
    ]
    expect(timeOffer(thing({ minutes: null }), blocks, all)).toMatchObject({ category: sport, minutes: 50 })
  })

  it('минуты: оценка есть, оценки нет, оценка равна прошлому разу', () => {
    const blocks = [block('1', { note: 'Пробежка' })]
    expect(timeOffer(thing({ minutes: 30 }), blocks, all)).toMatchObject({ minutes: 30, previous: 45 })
    expect(timeOffer(thing({ minutes: null }), blocks, all)).toMatchObject({ minutes: 45, previous: null })
    expect(timeOffer(thing({ minutes: 45 }), blocks, all)).toMatchObject({ minutes: 45, previous: null })
  })

  it('уже записано — тот самый блок, второго не предлагается', () => {
    const own = block('1', { refs: ['note:N2'], note: 'Пробежка', date: TODAY })
    expect(timeOffer(thing(), [own], all)).toEqual({ kind: 'recorded', block: own })
    expect(blockOf([own], 'note:N2')).toBe(own)
    expect(blockOf([own], 'note:N1')).toBeNull()
  })

  it('записанный блок удалён — предлагается снова, как будто его не было', () => {
    const own = block('1', { refs: ['note:N2'], note: 'Пробежка', deleted: true })
    expect(timeOffer(thing(), [own], all)?.kind).toBe('choose')
  })

  it('категория удалена с переносом — берётся та, куда перенесли, и по цепочке', () => {
    const blocks = [block('1', { note: 'Пробежка', categoryId: 'a' })]
    const a = category('a', { deleted: true, movedTo: 'b' })
    expect(timeOffer(thing(), blocks, [a, category('b', { deleted: true, movedTo: 'sport' }), sport])).toMatchObject({
      kind: 'known',
      category: sport,
    })
    // Кольцо и перенос в архивную — как в первый раз.
    expect(timeOffer(thing(), blocks, [a, category('b', { deleted: true, movedTo: 'a' }), sport])?.kind).toBe('choose')
    expect(timeOffer(thing(), blocks, [a, category('b', { archived: true }), sport])?.kind).toBe('choose')
  })

  it('категория в архиве, удалена совсем или неизвестна — как в первый раз', () => {
    const blocks = [block('1', { note: 'Пробежка' })]
    const choose = { kind: 'choose', categories: [reading] }
    expect(timeOffer(thing(), blocks, [category('sport', { archived: true }), reading])).toEqual(choose)
    expect(timeOffer(thing(), blocks, [category('sport', { deleted: true }), reading])).toEqual(choose)
    expect(timeOffer(thing(), blocks, [reading])).toEqual(choose)
  })

  it('дело на период — ничего', () => {
    expect(timeOffer(thing({ day: null }), [block('1', { note: 'Пробежка' })], all)).toBeNull()
  })

  it('категорий нет — выбирать не из чего, и это сказано', () => {
    expect(timeOffer(thing(), [], [])).toEqual({ kind: 'no-categories' })
    expect(timeOffer(thing(), [], [category('old', { archived: true })])).toEqual({ kind: 'no-categories' })
  })
})

describe('минуты первого раза', () => {
  const presets = [createPreset('sport', 60), createPreset('sport', 30), createPreset('reading', 15)]
  const minutes = (over: Partial<DoneThing>, chosen: Category) => {
    const { main, line } = minuteChoices(thing(over), chosen, presets, [])
    return { main, line: line.presets.map((preset) => preset.minutes) }
  }

  it('оценка — главной, рядом кнопки категории без её повтора', () => {
    expect(minutes({ minutes: 30 }, sport)).toEqual({ main: 30, line: [60] })
    expect(minutes({ minutes: 20 }, sport)).toEqual({ main: 20, line: [30, 60] })
  })

  it('оценки нет — одни кнопки; нет и кнопок — минуты из истории категории', () => {
    expect(minutes({ minutes: null }, sport)).toEqual({ main: null, line: [30, 60] })
    expect(minutes({ minutes: null }, category('empty'))).toEqual({ main: DEFAULT_MINUTES, line: [] })
  })
})

describe('запись', () => {
  it('сколько по категории уже есть за день: другой день, категория, удалённое и фоновое не в счёт', () => {
    const blocks = [
      block('1', { date: TODAY, minutes: 10 }),
      block('2', { date: TODAY, minutes: 20 }),
      block('3', { date: TODAY, minutes: 5, deleted: true }),
      block('4', { date: TODAY, minutes: 5, categoryId: 'reading', bgCategoryId: 'sport' }),
      block('5'),
    ]
    expect(alreadyOn(blocks, 'sport', TODAY)).toBe(30)
  })

  it('блок — в день дела, с названием в заметке и связями; правка блока связи сохраняет', () => {
    const made = blockFromThing({ ...thing({ memory: 'repeat:P' }), day: TODAY }, 'sport', 30)
    expect(made).toMatchObject({
      date: TODAY,
      categoryId: 'sport',
      minutes: 30,
      note: 'Пробежка',
      refs: ['note:N2', 'repeat:P'],
    })
    expect(blockFromThing({ ...thing(), day: TODAY }, 'sport', 30).refs).toEqual(['note:N2'])

    const edited = blockFromDraft({ categoryId: 'reading', minutes: 40, date: TODAY }, made)
    expect(timeOffer(thing(), [edited], all)).toEqual({ kind: 'recorded', block: edited })
    // Завтра такое же дело — уже с категорией и минутами.
    expect(timeOffer(thing({ ref: 'note:N3', minutes: null }), [made], all)).toMatchObject({
      kind: 'known',
      category: sport,
      minutes: 30,
    })
  })
})
