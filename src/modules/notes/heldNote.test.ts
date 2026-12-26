import { describe, expect, it } from 'vitest'
import type { Note } from '../../app/model.ts'
import { holdNote, liveOf, placed, type HeldNote } from './heldNote.ts'
import { inboxOf } from './inbox.ts'
import { dayPlan, makeMain, withPlan } from './plan.ts'

const TODAY = '2026-12-25'
const TOMORROW = '2026-12-26'

function note(id: string, over: Partial<Note> = {}): Note {
  return {
    id,
    updatedAt: '2026-12-25T08:00:00.000Z',
    text: `дело ${id}`,
    kind: 'task',
    capturedOn: '2026-12-20',
    plannedFor: null,
    status: 'open',
    ...over,
  }
}

const ids = (notes: readonly Note[]) => notes.map((each) => each.id).sort().join(' ')
const there = (notes: readonly Note[]) => ({ notes, own: false })
const here = (notes: readonly Note[]) => ({ notes, own: true })

/** Открыли `a`, потом экран перечитывал базу. */
function after(first: readonly Note[], reads: { notes: readonly Note[]; own: boolean }[], typed = false): HeldNote | null {
  return reads.reduce<HeldNote | null>((held, read) => holdNote(held, 'a', typed, read), holdNote(null, 'a', false, there(first)))
}

describe('открытая карточка стоит на месте — Р-135', () => {
  const a = note('a')
  const b = note('b')

  it('ничего не открыто — записи как есть', () => {
    expect(holdNote(null, null, false, there([a, b]))).toBeNull()
    expect(placed([a, b], null)).toEqual([a, b])
  })

  it('там поставили день — здесь строка в прежнем списке, а показывает живое', () => {
    const live = { ...withPlan(a, TOMORROW), text: 'иначе' }
    const held = after([a, b], [there([live, b])])
    expect(ids(inboxOf(placed([live, b], held)))).toBe('a b')
    expect(liveOf(a, held)).toBe(live)
    // Закрыли — записи снова по своим местам.
    expect(ids(inboxOf(placed([live, b], holdNote(held, null, false, there([live, b])))))).toBe('b')
  })

  it('своя правка уводит, как раньше; чужой перенос с ней не всплывает', () => {
    const mine = withPlan(a, TODAY)
    expect(ids(inboxOf(placed([mine, b], after([a, b], [here([mine, b])]))))).toBe('b')

    const moved = withPlan(a, TOMORROW)
    const texted = { ...moved, text: 'дополнено' }
    expect(ids(inboxOf(placed([texted, b], after([a, b], [there([moved, b]), here([texted, b])]))))).toBe('a b')
  })

  it('удалили там: набрано — строка остаётся с меткой, не набрано — уходит', () => {
    expect(after([a, b], [there([b])])).toBeNull()
    const held = after([a, b], [there([b])], true)
    expect(ids(inboxOf(placed([b], held)))).toBe('a b')
    expect(liveOf(a, held).deleted).toBe(true)
    // Чужая карточка тем временем записана здесь — строка всё ещё на месте.
    expect(after([a, b], [there([b]), here([{ ...b, text: 'иначе' }])], true)).toEqual(held)
  })

  it('удалили здесь — держать нечего; вернули — снова живая', () => {
    expect(after([a, b], [here([b])], true)).toBeNull()
    const back = { ...a, text: 'с правкой' }
    const held = after([a, b], [there([b]), here([back, b])], true)
    expect(liveOf(a, held)).toBe(back)
  })

  it('главным там сделали другой — открытая остаётся в главном; здесь — уступает', () => {
    const main = note('a', { plannedFor: TODAY, main: true })
    const other = note('b', { plannedFor: TODAY })
    const [chosen, rest] = makeMain(other, [main, other])
    const read = [rest, chosen].filter((each) => each !== undefined)
    const held = after([main, other], [there(read)])
    expect(dayPlan(placed(read, held), TODAY).main?.id).toBe('a')
    expect(dayPlan(placed(read, after([main, other], [here(read)])), TODAY).main?.id).toBe('b')
  })
})
