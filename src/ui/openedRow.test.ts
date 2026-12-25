import { describe, expect, it } from 'vitest'
import { withOpened } from './openedRow.ts'

const row = (id: string, name = id) => ({ id, name })
const ids = (rows: readonly { id: string }[]) => rows.map((each) => each.id).join(' ')

describe('строка с открытой формой — Р-134', () => {
  it('ничего не открыто или открытая в списке — список прежний, строка живая', () => {
    const rows = [row('a'), row('b', 'новое')]
    expect(withOpened(rows, [])).toEqual(rows)
    expect(withOpened(rows, [{ record: row('b', 'прежнее'), at: 1 }])).toEqual(rows)
  })

  it('открытой в списке уже нет — стоит на прежнем месте, какой её открыли', () => {
    expect(ids(withOpened([row('a'), row('c')], [{ record: row('b'), at: 1 }]))).toBe('a b c')
    expect(ids(withOpened([], [{ record: row('b'), at: 3 }]))).toBe('b')
  })

  it('открытых несколько — у каждой своя строка', () => {
    const opened = [
      { record: row('a'), at: 0 },
      { record: row('c'), at: 2 },
    ]
    expect(ids(withOpened([row('b')], opened))).toBe('a b c')
  })
})
