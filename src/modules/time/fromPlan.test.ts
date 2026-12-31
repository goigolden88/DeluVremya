import { describe, expect, it } from 'vitest'
import type { Category, TimeBlock } from '../../app/model.ts'
import { createPreset, MINUTES_PER_DAY } from './categories.ts'
import {
  alreadyOn,
  blockFromThing,
  blockOf,
  blocksOf,
  canLink,
  isShared,
  joined,
  linked,
  minuteChoices,
  minutesByThing,
  minutesOf,
  pastTime,
  released,
  restored,
  timeOffer,
  undone,
  usualCategory,
  type DoneThing,
} from './fromPlan.ts'
import { keptManyLine, lastOnlyNote, otherButton, pastTimeLine, pastTooLongLine, sameButton, sameLine } from './labels.ts'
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

describe('несколько блоков одного дела — Р-150', () => {
  const paused = [
    block('1', { date: '2026-12-22', minutes: 45, refs: ['note:N2'] }),
    block('2', { date: TODAY, minutes: 30, refs: ['note:N2', 'repeat:P'] }),
    block('3', { date: TODAY, minutes: 20, refs: ['note:N2'], deleted: true }),
    block('4', { date: TODAY, minutes: 10, refs: ['note:N1', 'repeat:P'] }),
    block('5', { date: TODAY, minutes: 5, refs: ['work:W'] }),
    block('6', { date: TODAY, minutes: 5 }),
  ]

  it('под снятой галочкой — сумма, а снимается последний; удалённый и чужие не в счёт', () => {
    const own = blocksOf(paused, 'note:N2')
    expect(own.map((each) => each.id)).toEqual(['1', '2'])
    expect(blockOf(paused, 'note:N2')?.id).toBe('2')
    expect(keptManyLine(minutesOf(own), own.length, 30, false)).toBe(
      'В учёте осталось 1 ч 15 мин, 2 блока. «Убрать» снимет только последний, 30 мин',
    )
    expect(keptManyLine(75, 2, 30, true)).toBe(
      'В учёте осталось 1 ч 15 мин, 2 блока. «Убрать» отвяжет только последний, 30 мин: это время и записи о работе',
    )
    expect(lastOnlyNote(5)).toBe('всего 5 блоков, «Отменить» снимет только последний')
  })

  /** «Убрать» последнего блока дела, как на экране: что стало с блоками и что помнится. */
  const removeLast = (blocks: readonly TimeBlock[], ref = 'note:N2') => {
    const block = blockOf(blocks, ref)!
    const next = released(block, ref)
    const left = blocks.map((each) => (each.id === block.id ? (next ?? { ...each, deleted: true }) : each))
    return { left, removal: { block, unlinked: next !== null } }
  }

  it('«Отменить» после «Убрать» — та самая запись, и когда остались другие; снова «Убрать» — уже про следующую (Р-152)', () => {
    const three = [...paused, block('7', { date: TODAY, minutes: 15, note: 'Пробежка', refs: ['note:N2', 'repeat:P'] })]
    const first = removeLast(three)
    expect(blocksOf(first.left, 'note:N2').map((each) => each.id)).toEqual(['1', '2'])
    expect(restored(first.removal, thing(), first.left)).toBe(three.at(-1))

    const second = removeLast(first.left)
    expect(blocksOf(second.left, 'note:N2').map((each) => each.id)).toEqual(['1'])
    expect(restored(second.removal, thing(), second.left)).toBe(paused[1])

    // Последняя из всех — как раньше; блока нет и в базе — тоже есть что вернуть.
    const last = removeLast(second.left)
    expect(blockOf(last.left, 'note:N2')).toBeNull()
    expect(restored(last.removal, thing(), last.left)).toBe(paused[0])
    expect(restored(last.removal, thing(), [])).toBe(paused[0])
  })

  it('убранная вернулась другим путём — отменять нечего (Р-152)', () => {
    const { removal } = removeLast(paused)
    expect(restored(removal, thing(), paused)).toBeNull()
  })

  it('последняя общая с записью о работе: «Отменить» возвращает связь, пока у блока нет другого дела (Р-152)', () => {
    const shared = block('8', { date: TODAY, minutes: 90, refs: ['work:W', 'note:N2'] })
    const { left, removal } = removeLast([...paused, shared])
    expect(removal.unlinked).toBe(true)
    expect(minutesOf(blocksOf(left, 'note:N2'))).toBe(75)
    expect(restored(removal, thing(), left)).toEqual(shared)
    // Минуты с тех пор поправили — возвращается связь, а не прежний блок.
    const now = (over: Partial<TimeBlock>) => left.map((each) => (each.id === '8' ? { ...each, ...over } : each))
    expect(restored(removal, thing(), now({ minutes: 70 }))).toEqual({ ...shared, minutes: 70 })
    expect(restored(removal, thing(), now({ refs: ['work:W', 'note:N9'] }))).toBeNull()
    expect(restored(removal, thing(), now({ refs: ['work:W', 'note:N2'] }))).toBeNull()
    expect(restored(removal, thing(), now({ deleted: true }))).toBeNull()
  })

  it('минуты — по делам плана, за всё время или по дню блока, вместе с краями', () => {
    expect([...minutesByThing(paused)]).toEqual([['note:N2', 75], ['note:N1', 10]])
    expect([...minutesByThing(paused, { from: TODAY, to: TODAY })]).toEqual([['note:N2', 30], ['note:N1', 10]])
    expect([...minutesByThing(paused, { from: '2026-12-15', to: '2026-12-22' })]).toEqual([['note:N2', 45]])
  })
})

describe('прошлый раз — Р-151', () => {
  /** Прошлая пробежка с двумя паузами: 20 + 25 + 10. */
  const past = [
    block('1', { date: '2026-12-26', minutes: 20, note: 'Пробежка', refs: ['note:N1'] }),
    block('2', { date: '2026-12-27', minutes: 25, note: 'Пробежка', refs: ['note:N1'], categoryId: 'reading' }),
    block('3', { date: '2026-12-27', minutes: 10, note: 'Пробежка', refs: ['note:N1'] }),
  ]
  const seen = (blocks: readonly TimeBlock[], over: Partial<DoneThing> = {}) => {
    const found = pastTime(blocks, thing({ day: '2026-12-30', ...over }))
    return found && [found.minutes, found.date]
  }

  it('дело с паузами — сумма всех его блоков и день последнего', () => {
    expect(seen(past)).toEqual([55, '2026-12-27'])
    // Дело переименовали на ходу — его блоки всё равно вместе.
    expect(seen([{ ...past[0]!, note: 'Бег' }, past[1]!, past[2]!])).toEqual([55, '2026-12-27'])
  })

  it('прошлого раза нет — ничего; удалённый блок не в счёт', () => {
    expect(seen([])).toBeNull()
    expect(seen(past, { text: 'Плавание' })).toBeNull()
    expect(seen([past[0]!, past[1]!, { ...past[2]!, deleted: true }])).toEqual([45, '2026-12-27'])
    expect(seen(past.map((each) => ({ ...each, deleted: true })))).toBeNull()
  })

  it('свои блоки не в счёт: после паузы — о том, что было до этого дела; категорию «Начать» помнит и по своим', () => {
    const own = block('4', { date: '2026-12-30', minutes: 30, note: 'Пробежка', refs: ['note:N2'], categoryId: 'reading' })
    expect(seen([...past, own])).toEqual([55, '2026-12-27'])
    expect(seen([own])).toBeNull()
    expect(usualCategory(thing(), [...past, own], all)).toBe(reading)
  })

  it('повтор помнится и под другим названием, чужой — нет; дело на несколько дней — тоже с подсказкой', () => {
    const repeated = past.map((each) => ({ ...each, note: 'Бег', refs: ['note:P:2026-12-27', 'repeat:P'] }))
    expect(seen(repeated, { memory: 'repeat:P' })).toEqual([55, '2026-12-27'])
    expect(seen(repeated, { memory: 'repeat:Q' })).toBeNull()
    expect(seen(past, { day: null })).toEqual([55, '2026-12-27'])
  })

  it('тот же вид работы — не то же дело: только тот же текст', () => {
    const KIND = 'workKind:K'
    const short = block('1', { minutes: 5, note: 'Статья, 50 знаков', refs: ['note:N1', KIND] })
    const same = block('0', { minutes: 95, note: 'статья,  3 000 знаков', refs: ['work:W', KIND] })
    const deal = { memory: KIND, text: 'Статья, 3 000 знаков' }
    expect(seen([short], deal)).toBeNull()
    expect(seen([short, same], deal)).toEqual([95, '2026-12-20'])
  })

  it('блок, записанный руками с тем же текстом, — сам по себе', () => {
    const byHand = [
      block('8', { date: '2026-12-28', minutes: 40, note: ' ПРОБЕЖКА ' }),
      block('9', { date: '2026-12-28', minutes: 35, note: 'Пробежка' }),
    ]
    expect(seen([...past, ...byHand])).toEqual([35, '2026-12-28'])
  })

  it('два таких дела в один день — позднее по записи, без минут соседнего', () => {
    const other = block('5', { date: '2026-12-27', minutes: 15, note: 'Пробежка', refs: ['note:N0'] })
    expect(seen([other, ...past])).toEqual([15, '2026-12-27'])
    expect(seen([{ ...other, id: '0' }, ...past])).toEqual([55, '2026-12-27'])
  })

  it('после галочки — та же сумма: и кнопкой рядом с оценкой, и вместо неё; категория — последнего блока', () => {
    expect(timeOffer(thing(), past, all)).toEqual({ kind: 'known', category: sport, minutes: 30, previous: 55 })
    expect(timeOffer(thing({ minutes: null }), past, all)).toMatchObject({ minutes: 55, previous: null })
    expect(timeOffer(thing({ minutes: 55 }), past, all)).toMatchObject({ minutes: 55, previous: null })
  })

  it('прошлый раз длиннее суток — подсказка есть, а одним блоком он не предлагается', () => {
    const long = past.map((each) => ({ ...each, minutes: 600 }))
    expect(seen(long)).toEqual([1800, '2026-12-27'])
    expect(timeOffer(thing(), long, all)).toMatchObject({ minutes: 30, previous: null })
    expect(timeOffer(thing({ minutes: null }), long, all)).toMatchObject({ minutes: 600, previous: null })
  })

  it('больше суток — предложение несёт сумму и день, а без оценки — и что на кнопке кусок; ровно сутки — обычная кнопка (Р-153)', () => {
    const lasting = (last: number) => [{ ...past[0]!, minutes: 600 }, { ...past[1]!, minutes: 600 }, { ...past[2]!, minutes: last }]
    const day = lasting(240)
    expect(seen(day)).toEqual([MINUTES_PER_DAY, '2026-12-27'])
    expect(timeOffer(thing(), day, all)).toEqual({ kind: 'known', category: sport, minutes: 30, previous: MINUTES_PER_DAY })
    expect(timeOffer(thing({ minutes: null }), day, all)).toEqual({
      kind: 'known',
      category: sport,
      minutes: MINUTES_PER_DAY,
      previous: null,
    })

    const over = lasting(241)
    const tooLong = { minutes: MINUTES_PER_DAY + 1, date: '2026-12-27' }
    expect(seen(over)).toEqual([MINUTES_PER_DAY + 1, '2026-12-27'])
    expect(timeOffer(thing(), over, all)).toEqual({
      kind: 'known',
      category: sport,
      minutes: 30,
      previous: null,
      tooLong: { ...tooLong, piece: false },
    })
    expect(timeOffer(thing({ minutes: null }), over, all)).toEqual({
      kind: 'known',
      category: sport,
      minutes: 241,
      previous: null,
      tooLong: { ...tooLong, piece: true },
    })
  })

  it('слова о прошлом разе больше суток: с оценкой и без, день не этого года — с годом (Р-153)', () => {
    expect(pastTooLongLine(1800, '2026-12-27', '2026-12-30', false)).toBe(
      'в прошлый раз — 30 ч, 27.12: больше суток одной записью не внести',
    )
    expect(pastTooLongLine(1800, '2025-12-27', '2026-01-02', true)).toBe(
      'в прошлый раз — 30 ч, 27.12.2025: больше суток одной записью не внести, на кнопке — один кусок того раза',
    )
  })

  it('число в карточке и на кнопке — одно: обычное дело, повтор и дело из «Продуктивности» (Р-153)', () => {
    const KIND = 'workKind:K'
    const [text, kindText] = ['Пробежка', 'Статья, 3 000 знаков']
    const blocks = [
      ...past,
      block('4', { date: '2026-12-28', minutes: 70, note: 'Зарядка', refs: ['note:P:2026-12-28', 'repeat:P'] }),
      block('5', { date: '2026-12-26', minutes: 95, note: kindText, refs: ['note:N5', KIND] }),
      block('6', { date: '2026-12-28', minutes: 5, note: 'Статья, 50 знаков', refs: ['note:N6', KIND] }),
    ]
    const cases: [Partial<DoneThing>, number | null][] = [
      [{ text }, 55],
      [{ text: 'Растяжка', memory: 'repeat:P' }, 70],
      [{ text: kindText, memory: KIND }, 95],
      [{ text: 'Статья, 700 знаков', memory: KIND }, null],
    ]
    for (const [over, minutes] of cases) {
      expect(seen(blocks, over)?.[0] ?? null).toBe(minutes)
      expect(timeOffer(thing(over), blocks, all)).toMatchObject({ kind: 'known', minutes: 30, previous: minutes })
      expect(timeOffer(thing({ ...over, minutes: null }), blocks, all)).toMatchObject(
        minutes === null ? { kind: 'choose', category: sport } : { kind: 'known', minutes, previous: null },
      )
    }
  })

  it('слова: день без года, а не в этом году — с годом', () => {
    expect(pastTimeLine(55, '2026-12-27', '2026-12-30')).toBe('в прошлый раз — 55 мин, 27.12')
    expect(pastTimeLine(90, '2025-12-27', '2026-01-02')).toBe('в прошлый раз — 1 ч 30 мин, 27.12.2025')
  })
})

describe('одна работа — один блок (Р-129)', () => {
  const KIND = 'workKind:K'
  /** Дело из «Продуктивности»: намечено 3 000 знаков, оценка 1 ч 40 мин. */
  const deal = (over: Partial<DoneThing> = {}) =>
    thing({ ref: 'note:N', memory: KIND, text: 'Статья, 3 000 знаков', minutes: 100, ...over })
  /** Запись о работе: вышло 3 200 знаков за 1 ч 30 мин. */
  const work = (over: Partial<DoneThing> = {}) =>
    thing({ ref: 'work:W', memory: KIND, text: 'Статья, 3 200 знаков', minutes: 90, ...over })
  const fromDeal = (over: Partial<TimeBlock> = {}) =>
    block('1', { date: TODAY, minutes: 100, note: 'Статья, 3 000 знаков', refs: ['note:N', KIND], ...over })
  const fromWork = (over: Partial<TimeBlock> = {}) =>
    block('1', { date: TODAY, minutes: 90, note: 'Статья, 3 200 знаков', refs: ['work:W', KIND], ...over })

  it('сначала план: запись о работе спрашивает про блок дела, хоть объём и другой; минуты — из записи', () => {
    const own = fromDeal()
    expect(timeOffer(work(), [own], all)).toEqual({
      kind: 'same',
      block: own,
      minutes: 90,
      other: { kind: 'known', category: sport, minutes: 90, previous: null },
    })
    const after = joined(own, work())
    expect(after).toEqual({ ...own, minutes: 90, refs: ['note:N', KIND, 'work:W'] })
    // Блок один, и уже записан — у обоих.
    expect(timeOffer(work(), [after], all)).toEqual({ kind: 'recorded', block: after })
    expect(timeOffer(deal(), [after], all)).toEqual({ kind: 'recorded', block: after })
  })

  it('сначала «Продуктивность»: дело спрашивает про блок записи; её минуты точные и остаются', () => {
    const own = fromWork()
    expect(timeOffer(deal(), [own], all)).toMatchObject({ kind: 'same', block: own, minutes: 90, other: { minutes: 100 } })
    const after = joined(own, deal())
    expect(after).toEqual({ ...own, refs: ['work:W', KIND, 'note:N'] })
    expect(timeOffer(deal(), [after], all)).toEqual({ kind: 'recorded', block: after })
  })

  it('минуты совпали — блок не меняется, но больше не спрашивает', () => {
    const own = fromDeal({ minutes: 90 })
    const after = joined(own, work())
    expect(after.minutes).toBe(90)
    expect(timeOffer(work(), [after], all)?.kind).toBe('recorded')
  })

  it('другой день, другой вид, удалённый, записанный кнопкой, таймером или по черновику — вопроса нет', () => {
    const others = [
      fromDeal({ date: '2026-12-22' }),
      fromDeal({ refs: ['note:N', 'workKind:X'], note: work().text }),
      fromDeal({ deleted: true }),
      block('1', { date: TODAY, note: work().text }),
      block('1', { date: TODAY, note: work().text, refs: [`draft:${TODAY}`] }),
    ]
    for (const each of others) expect(timeOffer(work(), [each], all)?.kind).not.toBe('same')
    expect(timeOffer(deal(), [fromWork({ date: '2026-12-22' })], all)?.kind).toBe('known')
    expect(timeOffer(deal(), [fromWork({ refs: ['work:W', 'workKind:X'], note: deal().text })], all)?.kind).toBe('known')
    expect(timeOffer(deal(), [block('1', { date: TODAY, note: deal().text })], all)?.kind).toBe('known')
  })

  it('два дела за день — про последний блок без записи о работе; связанный второй раз не предлагается', () => {
    const first = fromDeal()
    const second = fromDeal({ id: '2', refs: ['note:N2', KIND] })
    expect(timeOffer(work(), [first, second], all)).toMatchObject({ kind: 'same', block: second })
    const taken = joined(second, work())
    const next = work({ ref: 'work:W2' })
    expect(timeOffer(next, [first, taken], all)).toMatchObject({ kind: 'same', block: first })
    expect(timeOffer(next, [joined(first, work({ ref: 'work:W3' })), taken], all)?.kind).toBe('known')
    // И с другой стороны: блок записи, у которого дело уже есть, второму делу не предлагается.
    expect(timeOffer(deal({ ref: 'note:N3' }), [taken], all)?.kind).toBe('known')
  })

  it('дело без связи с видом — поставлено раньше или вписано руками — узнаётся по тому же тексту', () => {
    const old = fromDeal({ refs: ['note:N'], note: work().text })
    expect(timeOffer(work(), [old], all)).toMatchObject({ kind: 'same', block: old, minutes: 90 })
    expect(timeOffer(work(), [{ ...old, note: 'Статья, 3 000 знаков' }], all)?.kind).toBe('choose')
    // После «Та же» вид известен и блоку: категория дальше помнится по нему.
    expect(joined(old, work()).refs).toEqual(['note:N', 'work:W', KIND])
    expect(timeOffer(deal({ memory: null, text: work().text }), [fromWork()], all)?.kind).toBe('same')
    expect(timeOffer(deal({ memory: null }), [fromWork()], all)?.kind).toBe('choose')
  })

  it('дело с повтором — как прежде: без вопроса с обеих сторон', () => {
    const repeated = deal({ memory: 'repeat:P', text: work().text })
    expect(timeOffer(repeated, [fromWork()], all)).toMatchObject({ kind: 'known', minutes: 100, previous: 90 })
    const own = fromDeal({ refs: ['note:N', 'repeat:P'], note: work().text })
    expect(timeOffer(work(), [own], all)?.kind).toBe('known')
  })

  it('«в прошлый раз» — у дела есть, у точных минут записи нет', () => {
    const past = [fromWork({ date: '2026-12-20', minutes: 45 })]
    // Объём другой — прошлого раза нет, а категория известна (Р-153).
    expect(timeOffer(deal(), past, all)).toEqual({ kind: 'known', category: sport, minutes: 100, previous: null })
    const same = [fromWork({ date: '2026-12-20', minutes: 45, note: 'статья,  3 000 знаков' })]
    expect(timeOffer(deal(), same, all)).toEqual({ kind: 'known', category: sport, minutes: 100, previous: 45 })
    expect(timeOffer(work({ ref: 'work:W2' }), past, all)).toEqual({
      kind: 'known',
      category: sport,
      minutes: 90,
      previous: null,
    })
  })

  it('ни оценки, ни того же текста — категория по виду подставлена, минуты выбирает человек (Р-153)', () => {
    const other = [fromWork({ date: '2026-12-20', minutes: 45 })]
    const choose = { kind: 'choose', categories: [sport, reading], category: sport }
    expect(timeOffer(deal({ minutes: null }), other, all)).toEqual(choose)
    // Тот же текст есть — время того раза, хоть другой объём записан и позже; категория — последнего по виду.
    const same = fromDeal({ id: '0', date: '2026-12-19', minutes: 95, refs: ['note:N0', KIND], categoryId: 'reading' })
    expect(timeOffer(deal({ minutes: null }), [...other, same], all)).toEqual({
      kind: 'known',
      category: sport,
      minutes: 95,
      previous: null,
    })
    // «Другая» после вопроса — с тем же выбором, а категория в архиве — как в первый раз.
    expect(timeOffer(deal({ minutes: null }), [fromWork()], all)).toMatchObject({ kind: 'same', other: choose })
    expect(timeOffer(deal({ minutes: null }), other, [category('sport', { archived: true }), reading])).toEqual({
      kind: 'choose',
      categories: [reading],
    })
  })

  it('«Отменить» сразу после «Та же» — прежние минуты и ссылки; блок с тех пор меняли — снимается только ссылка', () => {
    const before = fromDeal()
    const after = { ...joined(before, work()), updatedAt: '2026-12-23T11:00:00.000Z' }
    expect(undone(after, 'work:W', { before, after })).toBe(before)
    const edited = { ...after, minutes: 70, updatedAt: '2026-12-23T12:00:00.000Z' }
    expect(undone(edited, 'work:W', { before, after })).toEqual({ ...edited, refs: ['note:N', KIND] })
    // Экран прежнего не помнит — минуты остаются, как есть.
    expect(undone(after, 'work:W', null)).toMatchObject({ minutes: 90, refs: ['note:N', KIND] })
  })

  it('«Убрать»: у общего блока снимается только своя ссылка, единственная — блок убирается', () => {
    const shared = joined(fromWork(), deal())
    expect(isShared(shared, 'note:N')).toBe(true)
    const left = released(shared, 'note:N')
    expect(left).toEqual(fromWork())
    expect(isShared(fromWork(), 'work:W')).toBe(false)
    expect(released(fromWork(), 'work:W')).toBeNull()
    expect(undone(fromDeal(), 'note:N', null)).toBeNull()
    // «Отменить» рядом возвращает ссылку, пока блок живой и без другого дела.
    expect(canLink(fromWork(), deal())).toBe(true)
    expect(linked(fromWork(), deal())).toEqual(shared)
    expect(canLink(fromWork({ deleted: true }), deal())).toBe(false)
    expect(canLink(joined(fromWork(), deal({ ref: 'note:N2' })), deal())).toBe(false)
  })

  it('слова: вопрос с обеих сторон, «Та же» с новыми минутами и без, «Другая»', () => {
    expect(sameLine(true, 'Статья, 3 000 знаков', 100)).toBe(
      'Из плана уже записано: Статья, 3 000 знаков — 1 ч 40 мин. Та же работа?',
    )
    expect(sameLine(false, 'Статья', 90)).toBe('Из «Продуктивности» уже записано: Статья — 1 ч 30 мин. Та же работа?')
    expect(sameButton(90, 100)).toBe('Та же — исправить на 1 ч 30 мин')
    expect(sameButton(90, 90)).toBe('Та же')
    expect(otherButton(90)).toBe('Другая — записать 1 ч 30 мин')
    expect(otherButton(null)).toBe('Другая')
  })
})
