import { describe, expect, it } from 'vitest'
import type { Note } from '../../app/model.ts'
import { addDays } from '../../shared/core/dates.ts'
import { isUnsorted, noteRef } from './inbox.ts'
import { pastAgo, pastMeta, pastMore, pastWeeksText } from './labels.ts'
import {
  fromSomeday,
  PAST_DAYS,
  PAST_WEEKS,
  pastIndex,
  pastThoughts,
  recall,
  RECALL_WEEKS,
  somedayOf,
  staleTasks,
  stuckGoals,
  withSomeday,
} from './review.ts'

const TODAY = '2026-09-13'

function note(id: string, over: Partial<Note> = {}): Note {
  return {
    id,
    updatedAt: '2026-09-13T08:00:00.000Z',
    text: `запись ${id}`,
    kind: 'task',
    capturedOn: '2026-08-01',
    plannedFor: null,
    status: 'open',
    ...over,
  }
}

const ids = (list: readonly Note[]) => list.map((each) => each.id)

describe('висяки — Р-46', () => {
  it('дела неразобранного не моложе порога, старые первыми', () => {
    const notes = [
      note('01', { capturedOn: '2026-08-14' }), // ровно тридцать дней
      note('02', { capturedOn: '2026-08-15' }), // двадцать девять
      note('03', { capturedOn: '2026-07-01' }),
      note('04', { capturedOn: '2026-07-01', kind: 'thought' }),
      note('05', { capturedOn: '2026-07-01', kind: 'goal' }),
      note('06', { capturedOn: '2026-07-01', plannedFor: TODAY }),
      note('07', { capturedOn: null }),
      note('08', { capturedOn: '2026-07-01', status: 'someday' }),
    ]
    expect(ids(staleTasks(notes, TODAY, 30))).toEqual(['03', '01'])
  })

  it('«когда-нибудь» уводит из неразобранного и плана, «Вернуть» — обратно', () => {
    const later = withSomeday(note('01', { plannedFor: TODAY, main: true }))
    expect(later).toMatchObject({ status: 'someday', plannedFor: null })
    expect('main' in later).toBe(false)
    expect(withSomeday(note('02', { plannedFor: TODAY, plannedTo: '2099-01-01' }))).not.toHaveProperty('plannedTo')
    expect(isUnsorted(later)).toBe(false)
    expect(isUnsorted(fromSomeday(later))).toBe(true)
  })

  it('отложенное — живое, в порядке экрана', () => {
    const notes = [
      note('01', { status: 'someday', capturedOn: '2026-08-01' }),
      note('02', { status: 'someday', capturedOn: '2026-09-01' }),
      note('03', { status: 'someday', deleted: true }),
      note('04'),
    ]
    expect(ids(somedayOf(notes))).toEqual(['02', '01'])
  })
})

describe('замыслы без движения — Р-47', () => {
  const goal = (id: string, capturedOn: string | null) => note(id, { kind: 'goal', capturedOn })

  it('без дел — от записи самого замысла', () => {
    const list = stuckGoals([goal('G1', '2026-08-01'), goal('G2', '2026-09-01')], TODAY, 28)
    expect(list).toEqual([{ goal: goal('G1', '2026-08-01'), since: '2026-08-01' }])
  })

  it('движение — запись или выполнение дела; удалённое дело не движение', () => {
    const old = goal('G1', '2026-06-01')
    const recent = note('T1', { capturedOn: '2026-07-01', status: 'done', doneOn: '2026-09-01', refs: [noteRef('G1')] })
    const deleted = note('T2', { capturedOn: '2026-09-10', refs: [noteRef('G1')], deleted: true })
    expect(stuckGoals([old, recent], TODAY, 28)).toEqual([])
    expect(stuckGoals([old, deleted], TODAY, 28)).toEqual([{ goal: old, since: '2026-06-01' }])
  })

  it('новая мысль о замысле — тоже движение; удалённая — нет — Р-102', () => {
    const old = goal('G1', '2026-06-01')
    const thought = note('M1', { kind: 'thought', capturedOn: '2026-09-10', refs: [noteRef('G1')] })
    expect(stuckGoals([old, thought], TODAY, 28)).toEqual([])
    expect(stuckGoals([old, { ...thought, deleted: true }], TODAY, 28)).toEqual([{ goal: old, since: '2026-06-01' }])
  })

  it('без единой даты — без движения; достигнутый — не здесь', () => {
    expect(stuckGoals([goal('G1', null)], TODAY, 28)).toEqual([{ goal: goal('G1', null), since: null }])
    expect(stuckGoals([{ ...goal('G2', '2026-01-01'), status: 'done' }], TODAY, 28)).toEqual([])
  })
})

describe('возврат мыслей — Р-49', () => {
  it('мысли той же недели столько-то недель назад; дела и без даты — нет', () => {
    // Неделя обзора — 07.09–13.09; четыре недели назад — 10.08–16.08.
    const notes = [
      note('01', { kind: 'thought', capturedOn: '2026-08-12' }),
      note('02', { kind: 'thought', capturedOn: '2026-08-10' }),
      note('03', { kind: 'thought', capturedOn: '2026-08-17' }),
      note('04', { kind: 'task', capturedOn: '2026-08-12' }),
      note('05', { kind: 'thought', capturedOn: null }),
      note('06', { kind: 'thought', capturedOn: '2026-06-10' }),
      note('07', { kind: 'thought', capturedOn: '2026-08-11', deleted: true }),
    ]
    const found = recall(notes, '2026-09-10')
    expect(found.map((each) => each.weeksAgo)).toEqual([...RECALL_WEEKS])
    expect(found[0]?.period).toEqual({ from: '2026-08-10', to: '2026-08-16' })
    expect(ids(found[0]?.notes ?? [])).toEqual(['02', '01'])
    // Тринадцать недель назад — 08.06–14.06.
    expect(ids(found[1]?.notes ?? [])).toEqual(['06'])
  })
})

describe('мысль из прошлого — Р-126', () => {
  const thought = (id: string, capturedOn: string | null, over: Partial<Note> = {}) =>
    note(id, { kind: 'thought', capturedOn, ...over })
  const shown = (notes: readonly Note[], today = TODAY) => ids(pastThoughts(notes, today).map((each) => each.note))

  it('ровно 4, 13 и 52 недели назад — со своим сроком и днём', () => {
    // 13.09.2026 — воскресенье, и все три дня — воскресенья.
    for (const [weeksAgo, day] of [[4, '2026-08-16'], [13, '2026-06-14'], [52, '2025-09-14']] as const) {
      const each = thought('01', day)
      expect(pastThoughts([each], TODAY)).toEqual([{ note: each, day, weeksAgo }])
    }
  })

  it('держится свой день и два следующих; раньше срока и на третий день — нет', () => {
    for (const weeks of PAST_WEEKS) {
      const from = addDays(TODAY, -7 * weeks)
      const seen = [-1, 0, 1, 2, 3].filter((late) => shown([thought('01', addDays(from, -late))]).length > 0)
      expect(seen).toEqual([0, 1, 2])
    }
    expect(PAST_DAYS).toBe(3)
  })

  it('порядок: точный день раньше соседнего, год раньше месяца, внутри дня — по id', () => {
    const notes = [
      thought('06', '2026-08-15'), // месяц, вчера
      thought('05', '2025-09-12'), // год, позавчера
      thought('04', '2026-08-16'),
      thought('03', '2026-08-16'),
      thought('02', '2026-06-14'),
      thought('07', '2025-09-14'),
    ]
    expect(shown(notes)).toEqual(['07', '02', '03', '04', '05', '06'])
    expect(shown([...notes].reverse())).toEqual(shown(notes))
  })

  it('дело, замысел, удалённая, отброшенная, без даты, с кривой датой — нет', () => {
    const day = '2026-08-16'
    const notes = [
      thought('01', day, { kind: 'task' }),
      thought('02', day, { kind: 'goal' }),
      thought('03', day, { deleted: true }),
      thought('04', day, { status: 'dropped' }),
      thought('05', null),
      thought('06', '2026-08-32'),
      thought('07', '16.08.2026'),
    ]
    expect(shown(notes)).toEqual([])
  })

  it('через границу года и 29 февраля', () => {
    expect(shown([thought('01', '2025-12-18')], '2026-01-15')).toEqual(['01'])
    // 2028 — високосный: 52 недели после 29 февраля — 27 февраля, четыре — 28 марта.
    expect(shown([thought('01', '2028-02-29')], '2029-02-27')).toEqual(['01'])
    expect(shown([thought('01', '2028-02-29')], '2028-03-28')).toEqual(['01'])
    expect(shown([thought('01', '2028-02-01')], '2028-02-29')).toEqual(['01'])
  })

  it('пустая база — ничего', () => {
    expect(pastThoughts([], TODAY)).toEqual([])
  })

  it('выбранная «Ещё» остаётся на месте; пропала или не выбирали — первая', () => {
    const list = pastThoughts([thought('01', '2026-08-16'), thought('02', '2026-08-16')], TODAY)
    expect(pastIndex(list, '02')).toBe(1)
    expect(pastIndex(list, 'нет такой')).toBe(0)
    expect(pastIndex(list, null)).toBe(0)
  })

  it('слова срока, строка под мыслью и кнопка', () => {
    expect(PAST_WEEKS.map(pastAgo)).toEqual(['месяц назад', '3 месяца назад', 'год назад'])
    expect(pastWeeksText()).toBe('4, 13 или 52 недели')
    expect(pastMeta(4, '2026-11-26')).toBe('Месяц назад · 26 ноября 2026')
    expect(pastMore(0, 3)).toBe('Ещё · 1 из 3')
  })
})
