import { describe, expect, it } from 'vitest'
import { follow, type Followed } from './following.ts'

type Named = { name: string }
const read = (record: Named) => record.name
const form = (name: string): Followed<Named, string> => {
  const record = { name }
  return { seen: record, opened: record, start: name, draft: name }
}

describe('нетронутая форма идёт за записью — Р-134', () => {
  it('запись та же — форма та же', () => {
    const shown = form('Чтение')
    expect(follow(shown, shown.seen, read)).toBe(shown)
  })

  it('не набрано — поля и открытая запись новые', () => {
    const live = { name: 'Книги' }
    expect(follow(form('Чтение'), live, read)).toEqual({ seen: live, opened: live, start: 'Книги', draft: 'Книги' })
  })

  it('набрано — остаётся и оно, и запись, с которой открыли; стёрли — форма догоняет', () => {
    const typed = { ...form('Чтение'), draft: 'Чтение вслух' }
    expect(follow(typed, { name: 'Книги' }, read)).toBe(typed)
    expect(follow({ ...typed, draft: 'Чтение' }, { name: 'Книги' }, read).draft).toBe('Книги')
  })

  it('показанное зависит от выбора в форме — он передаётся чтению', () => {
    const at = { seen: 0, opened: 0, start: { day: 'вчера', hour: 7 }, draft: { day: 'вчера', hour: 7 } }
    const next = follow(at, 8, (hour, shown) => ({ day: shown?.day ?? 'сегодня', hour }))
    expect(next.draft).toEqual({ day: 'вчера', hour: 8 })
  })
})
