import { describe, expect, it } from 'vitest'
import type { Note } from '../../app/model.ts'
import { atTime } from '../../shared/bell.ts'
import { crowdedText, ringingText } from './labels.ts'
import { withEstimate, withPlan, withRemindAt } from './plan.ts'
import { canRemind, crowdedDay, isPastHour, parseRemindAt, parseSlots, pickRemindAt, REMIND_HOURS, remindAtOf } from './remind.ts'
import { editPattern, occurrence, toPattern } from './repeat.ts'
import { withSomeday } from './review.ts'

// Звонки по плану — `src/taskMoments.test.ts`, вместе с расчётом ядра.

const TODAY = '2026-12-23'
const NOON = atTime(TODAY, '12:00')

const note = (id: string, over: Partial<Note> = {}): Note => ({
  id,
  updatedAt: '2026-12-20T10:00:00.000Z',
  text: `Дело ${id}`,
  kind: 'task',
  capturedOn: TODAY,
  plannedFor: TODAY,
  status: 'open',
  ...over,
})
const cat = note('P', { plannedFor: null, remindAt: '09:00', repeat: { from: '2026-12-01', every: 'days', step: 1 } })

describe('час у записи — Р-154', () => {
  it('другие правки час не трогают; без дня и в «Когда-нибудь» его нет', () => {
    const call = note('1', { remindAt: '15:00' })
    expect(withEstimate(call, 30).remindAt).toBe('15:00')
    expect(withPlan(call, '2026-12-25').remindAt).toBe('15:00')
    expect(withPlan(call, null)).not.toHaveProperty('remindAt')
    expect(withSomeday(call)).not.toHaveProperty('remindAt')
    expect(withRemindAt(note('1'), null)).not.toHaveProperty('remindAt')
  })

  it('дело стало повтором — час переходит ему и его пунктам', () => {
    const made = toPattern(note('1', { remindAt: '15:00' }), { from: TODAY, every: 'days', step: 1 })
    expect(made.remindAt).toBe('15:00')
    expect(occurrence(made, TODAY).remindAt).toBe('15:00')
    expect(occurrence(withRemindAt(made, null), TODAY)).not.toHaveProperty('remindAt')
  })

  it('час повтора сменили или убрали — у неотмеченных пунктов тоже; их текст прежний', () => {
    const item = { ...occurrence(cat, TODAY), text: 'Своё' }
    const written = (time: string | null) => editPattern(cat, withRemindAt(cat, time), [cat, item], TODAY)[1]
    expect(written('10:30')).toMatchObject({ id: item.id, text: 'Своё', remindAt: '10:30' })
    expect(written(null)).not.toHaveProperty('remindAt')
    expect(editPattern(cat, { ...cat, text: 'Иначе' }, [cat, item], TODAY)[1]?.remindAt).toBe('09:00')
  })

  it('«Убрать час» у нетронутого пункта без своего часа действует: после правки часа повтора у него нет', () => {
    const old = withRemindAt(occurrence(cat, TODAY), null)
    expect(remindAtOf(old, cat)).toBe('09:00')
    const cleared = { ...pickRemindAt(old, null), updatedAt: '2026-12-23T05:00:00.000Z' }
    expect(cleared).not.toEqual({ ...old, updatedAt: cleared.updatedAt })
    expect(remindAtOf(cleared, cat)).toBeNull()
    expect(remindAtOf(pickRemindAt(old, '10:00'), null)).toBe('10:00')
  })

  it('кривое — всё равно что нет', () => {
    expect(['24:00', '9:00', '', 5, undefined].map(parseRemindAt)).toEqual([null, null, null, null, null])
    expect(parseRemindAt('09:05')).toBe('09:05')
    expect(parseSlots('x')).toEqual({})
    expect(parseSlots({ [TODAY]: { '09:00': 't3', x: 't4', '10:00': 5 }, вчера: { '09:00': 't3' } })).toEqual({
      [TODAY]: { '09:00': 't3' },
    })
  })
})

describe('карточка', () => {
  it('час — у открытого дела, чей день не прошёл', () => {
    expect(canRemind(note('1'), TODAY)).toBe(true)
    expect(canRemind(note('1', { plannedFor: '2026-12-20', plannedTo: TODAY }), TODAY)).toBe(true)
    expect(canRemind(note('1', { plannedFor: '2026-12-22' }), TODAY)).toBe(false)
    expect(canRemind(note('1', { plannedFor: null }), TODAY)).toBe(false)
    expect(canRemind(note('1', { status: 'done', doneOn: TODAY }), TODAY)).toBe(false)
  })

  it('прошедший час назван у сегодняшнего; у завтрашнего, повтора и периода впереди ещё есть дни', () => {
    expect(isPastHour(note('1'), '11:00', NOON)).toBe(true)
    expect(isPastHour(note('1'), '13:00', NOON)).toBe(false)
    expect(isPastHour(note('1', { plannedFor: '2026-12-24' }), '11:00', NOON)).toBe(false)
    expect(isPastHour(note('1', { plannedTo: '2026-12-25' }), '11:00', NOON)).toBe(false)
    expect(isPastHour(cat, '09:00', NOON)).toBe(false)
  })

  it('разных часов больше, чем напоминаний, — назван день и сколько их; одинаковые — один', () => {
    const at = (day: string, hours: string[]) => hours.map((hour) => note(`${day}-${hour}`, { plannedFor: day, remindAt: hour }))
    const four = at(TODAY, ['13:00', '14:00', '15:00', '16:00'])
    const first = four[0] as Note
    expect(four).toHaveLength(REMIND_HOURS)
    expect(crowdedDay([...four, note('same', { remindAt: '13:00' })], first, NOON)).toBeNull()
    const five = [...four, note('fifth', { remindAt: '17:00' })]
    expect(crowdedDay(five, first, NOON)).toEqual({ day: TODAY, hours: 5 })
    // Повтор считается с делами того дня, где часов много, — и завтра.
    const tomorrow = at('2026-12-24', ['13:00', '14:00', '15:00', '16:00'])
    expect(crowdedDay([cat, ...tomorrow], cat, NOON)).toEqual({ day: '2026-12-24', hours: 5 })
    expect(crowdedDay([cat, ...tomorrow], note('other'), NOON)).toBeNull()
  })

  it('сделанное: прошедший час место занял, будущий — освободил', () => {
    const done = (hour: string) => note(hour, { status: 'done', doneOn: TODAY, remindAt: hour })
    const open = ['13:00', '14:00', '15:00', '16:00'].map((hour) => note(hour, { remindAt: hour }))
    expect(crowdedDay([...open, done('09:00')], open[0] as Note, NOON)?.hours).toBe(5)
    expect(crowdedDay([...open, done('18:00')], open[0] as Note, NOON)).toBeNull()
  })
})

describe('тексты', () => {
  it('предупреждение — с числами и причиной', () => {
    expect(crowdedText({ day: TODAY, hours: 5 }, TODAY)).toBe(
      'На сегодня — 5 разных часов, а напомнит только о 4: в сутки приходит не больше 5 уведомлений на все приложения семьи.',
    )
  })

  it('уведомление: одно дело — его первой строкой; несколько — все; дни разные — с днём', () => {
    const one = { day: TODAY, time: '15:00', notes: [note('1', { text: 'Позвонить\nпро ёлку' })] }
    const old = { day: '2026-12-22', time: '23:00', notes: [note('2', { text: 'Мусор' })] }
    expect(ringingText([one], TODAY)).toEqual({ title: 'Позвонить', body: 'Напоминание на 15:00' })
    expect(ringingText([old], TODAY)).toEqual({ title: 'Мусор', body: 'Напоминание на 22.12, 23:00' })
    expect(ringingText([old, one], TODAY)).toEqual({ title: '2 дела', body: '22.12, 23:00 — Мусор\n15:00 — Позвонить' })
  })
})
