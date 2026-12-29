import { describe, expect, it } from 'vitest'
import type { Note } from '../../app/model.ts'
import { addDays } from '../../shared/core/dates.ts'
import { inboxOf, isUnsorted, markDone, noteRef } from './inbox.ts'
import { leftLine, lyingText, pastAgo, pastMeta, pastMore, pastWeeksText, stillText } from './labels.ts'
import { withPlan } from './plan.ts'
import {
  answerStands,
  ASK_AGAIN_WEEKS,
  fromSomeday,
  NO_STUCK,
  parseStuck,
  PAST_DAYS,
  PAST_WEEKS,
  pastIndex,
  pastThoughts,
  recall,
  RECALL_WEEKS,
  somedayOf,
  staleTasks,
  stillStuck,
  stuckGoals,
  stuckQuestion,
  withAsked,
  withSomeday,
  type StuckMemory,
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

  it('дело замысла висит, как висело, хотя в неразобранном его нет; пункт списка — нет — Р-144', () => {
    const notes = [
      note('G', { kind: 'goal' }),
      note('L', { kind: 'goal', status: 'dropped', list: true }),
      note('01', { refs: [noteRef('G')] }),
      note('02', { refs: ['list:L'] }),
      note('03', { refs: [noteRef('G'), 'list:L'] }),
    ]
    expect(inboxOf(notes)).toEqual([])
    expect(ids(staleTasks(notes, TODAY, 30))).toEqual(['01'])
    const stuck = stuckQuestion(notes, TODAY, { stale: 30, goal: 365 }, NO_STUCK)
    expect(stuck?.note.id).toBe('01')
    expect(stuck && stillStuck(stuck, stuck.note, new Set(['L']))).toBe(true)
  })

  it('«когда-нибудь» уводит из неразобранного и плана, «Вернуть» — обратно', () => {
    const later = withSomeday(note('01', { plannedFor: TODAY, main: true }))
    expect(later).toMatchObject({ status: 'someday', plannedFor: null })
    expect('main' in later).toBe(false)
    expect(withSomeday(note('02', { plannedFor: TODAY, plannedTo: '2099-01-01' }))).not.toHaveProperty('plannedTo')
    expect(isUnsorted(later, new Set())).toBe(false)
    expect(isUnsorted(fromSomeday(later), new Set())).toBe(true)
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

describe('вопрос недели о застрявшем — Р-128', () => {
  // 13.09.2026 — воскресенье, неделя с 07.09.
  const LIMITS = { stale: 30, goal: 28 }
  const goal = (id: string, capturedOn: string | null, over: Partial<Note> = {}) =>
    note(id, { kind: 'goal', capturedOn, ...over })
  const asks = (notes: readonly Note[], memory: StuckMemory = NO_STUCK, today = TODAY) =>
    stuckQuestion(notes, today, LIMITS, memory)?.note.id ?? null

  it('дело против замысла — кто дольше', () => {
    const task = note('T', { capturedOn: '2026-07-01' })
    expect(asks([task, goal('G', '2026-07-02')])).toBe('T')
    expect(asks([task, goal('G', '2026-06-30')])).toBe('G')
    // У замысла — последнее движение, а не день записи.
    const move = note('M', { capturedOn: '2026-07-10', status: 'done', doneOn: '2026-07-20', refs: [noteRef('G')] })
    expect(asks([task, goal('G', '2026-01-01'), move])).toBe('T')
    expect(stuckQuestion([goal('G', '2026-06-30')], TODAY, LIMITS, NO_STUCK)).toEqual({
      kind: 'goal',
      note: goal('G', '2026-06-30'),
      since: '2026-06-30',
    })
  })

  it('равные — порядок один и тот же', () => {
    const notes = [note('03', { capturedOn: '2026-07-01' }), goal('02', '2026-07-01'), note('01', { capturedOn: '2026-07-01' })]
    expect(asks(notes)).toBe('01')
    expect(asks([...notes].reverse())).toBe('01')
  })

  it('порог ровно — спрашивает, на день моложе — нет', () => {
    expect(asks([note('T', { capturedOn: addDays(TODAY, -LIMITS.stale) })])).toBe('T')
    expect(asks([note('T', { capturedOn: addDays(TODAY, 1 - LIMITS.stale) })])).toBeNull()
    expect(asks([goal('G', addDays(TODAY, -LIMITS.goal))])).toBe('G')
    expect(asks([goal('G', addDays(TODAY, 1 - LIMITS.goal))])).toBeNull()
  })

  it('замысел без единой даты — первым', () => {
    expect(asks([note('01', { capturedOn: '2020-01-01' }), goal('G', null)])).toBe('G')
  })

  it('пустая база, повтор, дело в плане, «Когда-нибудь», мысль, сделанное и удалённое — не спрашиваются', () => {
    const old = { capturedOn: '2026-01-01' }
    const notes = [
      note('01', { ...old, repeat: { from: '2026-01-01', every: 'days', step: 1 } }),
      note('02', { ...old, plannedFor: TODAY }),
      note('03', { ...old, status: 'someday' }),
      note('04', { ...old, kind: 'thought' }),
      note('05', { ...old, status: 'done' }),
      note('06', { ...old, deleted: true }),
      goal('07', '2026-01-01', { status: 'done' }),
      goal('08', '2026-01-01', { deleted: true }),
    ]
    expect(asks([])).toBeNull()
    expect(asks(notes)).toBeNull()
  })

  it('спрошенное на этой неделе — то же при новых застрявших и до воскресенья', () => {
    const memory = withAsked(NO_STUCK, 'T', '2026-09-08')
    const task = note('T', { capturedOn: '2026-08-01' })
    const older = note('A', { capturedOn: '2026-01-01' })
    expect(asks([task, older], memory, '2026-09-08')).toBe('T')
    expect(asks([task, older], memory)).toBe('T')
    // Показали ещё раз — память прежняя, писать нечего.
    expect(withAsked(memory, 'T', TODAY)).toBe(memory)
  })

  it('ответили или разобрали в другом месте — на этой неделе больше ничего', () => {
    const memory = withAsked(NO_STUCK, 'T', '2026-09-08')
    const task = note('T', { capturedOn: '2026-08-01' })
    const other = note('A', { capturedOn: '2026-01-01' })
    expect(asks([task, other], { ...memory, answered: true })).toBeNull()
    expect(asks([withPlan(task, TODAY), other], memory)).toBeNull()
    expect(asks([{ ...task, deleted: true }, other], memory)).toBeNull()
  })

  it('сменилась неделя — вопрос другой, прежний ждёт своих восьми недель', () => {
    const memory = withAsked(NO_STUCK, 'T', '2026-09-08')
    const task = note('T', { capturedOn: '2026-01-01' })
    const next = note('A', { capturedOn: '2026-08-01' })
    expect(asks([task, next], memory, '2026-09-14')).toBe('A')
    expect(asks([task], memory, '2026-09-14')).toBeNull()
  })

  it('спрошенное меньше восьми недель назад — нет, ровно восемь — снова, без ответа — так же', () => {
    const day = '2026-07-07'
    const task = note('T', { capturedOn: '2026-01-01' })
    const again = addDays(day, 7 * ASK_AGAIN_WEEKS)
    for (const answered of [true, false]) {
      const memory = { ...withAsked(NO_STUCK, 'T', day), answered }
      expect(asks([task], memory, addDays(again, -1))).toBeNull()
      expect(asks([task], memory, again)).toBe('T')
    }
  })

  it('память: новый вопрос рядом с прежними, старше восьми недель убираются', () => {
    const first = withAsked(NO_STUCK, 'A', '2026-07-07')
    expect(first).toEqual({ week: '2026-07-06', id: 'A', answered: false, asked: [{ id: 'A', day: '2026-07-07' }] })
    const second = withAsked({ ...first, answered: true }, 'B', '2026-07-14')
    expect(second).toEqual({
      week: '2026-07-13',
      id: 'B',
      answered: false,
      asked: [{ id: 'A', day: '2026-07-07' }, { id: 'B', day: '2026-07-14' }],
    })
    expect(withAsked(second, 'C', '2026-09-01').asked.map(({ id }) => id)).toEqual(['B', 'C'])
  })

  it('кривая настройка читается как пустая, своя — как записана', () => {
    const memory = withAsked(NO_STUCK, 'A', TODAY)
    expect(parseStuck(JSON.parse(JSON.stringify(memory)))).toEqual(memory)
    const crooked = [
      undefined,
      null,
      7,
      'вчера',
      [],
      {},
      { ...memory, week: '2026-09-08' }, // не понедельник
      { ...memory, week: null },
      { ...memory, id: '' },
      { ...memory, answered: 'да' },
      { ...memory, asked: 'A' },
      { ...memory, asked: [null] },
      { ...memory, asked: [{ id: 'A', day: 'вчера' }] },
    ]
    for (const each of crooked) expect(parseStuck(each)).toEqual(NO_STUCK)
  })

  it('«Отменить» есть, пока запись та же, что оставил ответ; правили позже — нет', () => {
    const before = note('T', { updatedAt: '2026-09-13T08:00:00.000Z' })
    const after = { ...withPlan(before, TODAY), updatedAt: '2026-09-13T09:00:00.000Z' }
    // Порядок ключей у записи с сервера свой — это не правка.
    const { text, ...rest } = after
    expect(answerStands(after, { ...rest, text })).toBe(true)
    // Экран ещё не перечитал ответ.
    expect(answerStands(after, before)).toBe(true)
    // «Пусть лежит»: ответ запись не менял.
    expect(answerStands(before, before)).toBe(true)

    const later = '2026-09-13T09:00:01.000Z'
    expect(answerStands(after, { ...markDone(after, TODAY), updatedAt: later })).toBe(false)
    expect(answerStands(after, { ...withPlan(after, '2026-09-14'), updatedAt: later })).toBe(false)
    expect(answerStands(after, { ...after, deleted: true, updatedAt: later })).toBe(false)
    // Поправили и вернули как было — всё равно правка.
    expect(answerStands(after, { ...after, updatedAt: later })).toBe(false)
    // Пришло с другого устройства с тем же временем, но другое.
    expect(answerStands(after, { ...after, text: 'другое' })).toBe(false)
    expect(answerStands(after, undefined)).toBe(false)
  })

  it('перед ответом: лежит ли запись по-прежнему', () => {
    const task = { kind: 'task', note: note('T'), since: '2026-08-01' } as const
    const stuck = { kind: 'goal', note: goal('G', null), since: null } as const
    const none = new Set<string>()
    expect(stillStuck(task, note('T', { text: 'поправлено' }), none)).toBe(true)
    expect(stillStuck(task, note('T', { plannedFor: TODAY }), none)).toBe(false)
    expect(stillStuck(task, note('T', { kind: 'thought' }), none)).toBe(false)
    expect(stillStuck(task, note('T', { refs: ['list:L'] }), new Set(['L']))).toBe(false)
    expect(stillStuck(stuck, goal('G', null), none)).toBe(true)
    expect(stillStuck(stuck, goal('G', null, { status: 'done' }), none)).toBe(false)
  })

  it('слова: сколько лежит, когда двигался, когда спросит снова', () => {
    const lying = (age: number) => lyingText(note('T', { capturedOn: addDays(TODAY, -age) }), TODAY)
    expect([1, 5, 30, 60, 400].map(lying)).toEqual([
      'Лежит 1 день',
      'Лежит 5 дней',
      'Лежит 4 недели',
      'Лежит 2 месяца',
      'Лежит 1 год',
    ])
    expect(stillText('2026-07-01')).toBe('Замысел · последнее движение — 1 июля 2026')
    expect(stillText(null)).toBe('Замысел · дат нет')
    expect(leftLine()).toBe('Оставлено как есть. Снова спросит не раньше чем через 8 недель')
  })
})
