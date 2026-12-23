import { describe, expect, it } from 'vitest'
import type { TimeBlock } from '../../app/model.ts'
import { lastEntry, unfilledNotice } from './remind.ts'

const AT = '2026-09-13T10:00:00.000Z'
const DAY = '2026-09-13'

function block(id: string, extra: Partial<TimeBlock> = {}): TimeBlock {
  return { id, updatedAt: AT, date: DAY, categoryId: 'a', minutes: 30, ...extra }
}

describe('незаполненный день — Р-24', () => {
  it('за сегодня ни одного блока — напоминает', () => {
    expect(unfilledNotice([], DAY, 'Учёт')?.title).toBe('Сегодня ничего не учтено')
  })

  it('хоть один блок сегодня — молчит, сколько бы минут в нём ни было', () => {
    expect(unfilledNotice([block('1', { minutes: 5 })], DAY, 'Учёт')).toBeNull()
  })

  it('вчерашние и удалённые не в счёт', () => {
    expect(unfilledNotice([block('1', { date: '2026-09-12' }), block('2', { deleted: true })], DAY, 'Учёт')).not.toBeNull()
  })

  it('экран назван своим именем, в кавычках и без склонения — Р-26', () => {
    expect(unfilledNotice([], DAY, 'Хронометраж')?.body).toContain('на экране «Хронометраж»')
  })
})

describe('день последнего учёта — Р-118', () => {
  it('самый поздний день, порядок записей не важен; сегодняшний — в счёт', () => {
    expect(lastEntry([block('1', { date: '2026-09-11' }), block('2', { date: '2026-09-09' })], DAY)).toBe('2026-09-11')
    expect(lastEntry([block('1')], DAY)).toBe(DAY)
  })

  it('поставленный вперёд и удалённый — не в счёт', () => {
    const blocks = [block('1', { date: '2026-09-10' }), block('2', { date: '2026-09-14' }), block('3', { deleted: true })]
    expect(lastEntry(blocks, DAY)).toBe('2026-09-10')
  })

  it('учёта не было — null', () => {
    expect(lastEntry([], DAY)).toBeNull()
    expect(lastEntry([block('1', { date: '2026-09-14' })], DAY)).toBeNull()
  })
})
