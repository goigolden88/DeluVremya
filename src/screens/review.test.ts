import { describe, expect, it } from 'vitest'
import type { Note, Review } from '../app/model.ts'
import { noteFeed } from '../modules/notes/feed.ts'
import { captureNote, inboxOf, noteRef } from '../modules/notes/inbox.ts'
import {
  CALL_DAYS,
  DEFAULT_THRESHOLDS,
  doneText,
  dueWeek,
  familySummaryUrl,
  isRecentWeek,
  markReviewed,
  observedIds,
  parseThresholds,
  readThreshold,
  reviewCall,
  reviewId,
  reviewNotice,
  reviewOf,
  viewedWeek,
} from './review.ts'

// 13.09.2026 — воскресенье, 14.09.2026 — понедельник.
const SUNDAY = '2026-09-13'
const MONDAY = '2026-09-14'

function review(week: string, extra: Partial<Review> = {}): Review {
  return { id: reviewId(week), updatedAt: '2026-09-13T18:00:00.000Z', weekStart: week, doneAt: '2026-09-13T18:00:00.000Z', ...extra }
}

describe('неделя к обзору — Р-41', () => {
  it('в воскресенье — текущая, в остальные дни — прошлая', () => {
    expect(dueWeek(SUNDAY)).toBe('2026-09-07')
    expect(dueWeek(MONDAY)).toBe('2026-09-07')
    expect(dueWeek('2026-09-19')).toBe('2026-09-07')
    expect(dueWeek('2026-09-20')).toBe('2026-09-14')
  })

  it('из адреса — понедельник прошлой или текущей недели; будущая и кривая — к обзору', () => {
    expect(viewedWeek('2026-08-05', MONDAY)).toBe('2026-08-03')
    expect(viewedWeek('2026-09-16', MONDAY)).toBe('2026-09-14')
    expect(viewedWeek('2026-09-21', MONDAY)).toBe('2026-09-07')
    expect(viewedWeek('неделя', MONDAY)).toBe('2026-09-07')
    expect(viewedWeek(null, SUNDAY)).toBe('2026-09-07')
  })

  it('«дальше» и «осталось» — у идущей и прошлой недели, у старых нет — Р-145', () => {
    const recent = (week: string, today: string) => isRecentWeek(week, today)
    expect([recent('2026-09-14', MONDAY), recent('2026-09-07', MONDAY), recent('2026-08-31', MONDAY)]).toEqual([true, true, false])
    expect([recent('2026-08-31', SUNDAY), recent('2026-08-24', SUNDAY)]).toEqual([true, false])
    // Стык года: прошлая неделя началась в декабре.
    expect([recent('2026-12-28', '2027-01-04'), recent('2026-12-21', '2027-01-04')]).toEqual([true, false])
  })
})

describe('один обзор на неделю — Р-42', () => {
  it('id из понедельника; второй раз — та же запись, ссылки без повторов', () => {
    const first = markReviewed(null, '2026-09-07', '2026-09-13T18:00:00.000Z', ['note:A'])
    expect(first).toEqual({
      id: 'review:2026-09-07',
      updatedAt: '2026-09-13T18:00:00.000Z',
      weekStart: '2026-09-07',
      doneAt: '2026-09-13T18:00:00.000Z',
      refs: ['note:A'],
    })
    const again = markReviewed(first, '2026-09-07', '2026-09-14T09:00:00.000Z', ['note:A', 'note:B'])
    expect(again).toMatchObject({ id: 'review:2026-09-07', doneAt: '2026-09-14T09:00:00.000Z', refs: ['note:A', 'note:B'] })
    expect('refs' in markReviewed(null, '2026-09-07', '2026-09-13T18:00:00.000Z')).toBe(false)
  })

  it('проведённый — живой и той самой недели', () => {
    expect(reviewOf([review('2026-08-31'), review('2026-09-07', { deleted: true })], '2026-09-07')).toBeNull()
    expect(reviewOf([review('2026-09-07')], '2026-09-07')?.weekStart).toBe('2026-09-07')
  })

  it('когда проведён — по часам устройства; кривое время — без даты', () => {
    const at = new Date(2026, 8, 13, 19, 5).toISOString()
    expect(doneText(review('2026-09-07', { doneAt: at }))).toBe('Обзор проведён 13 сентября 2026 в 19:05')
    expect(doneText(review('2026-09-07', { doneAt: 'вчера' }))).toBe('Обзор проведён')
  })
})

describe('наблюдение недели — не в неразобранном — Р-106', () => {
  // Старое наблюдение записано прежде, новое — только что, тем же путём, что `Review.tsx`.
  const old = { ...(captureNote('Старое наблюдение', '2026-09-06', 'thought') as Note), id: 'OLD' }
  const fresh = captureNote('Новое наблюдение', SUNDAY, 'thought') as Note
  const thought = captureNote('Обычная мысль', SUNDAY, 'thought') as Note
  const task = captureNote('Позвонить в сервис', SUNDAY) as Note
  const notes = [old, fresh, thought, task]
  const reviews = [
    review('2026-08-31', { refs: [noteRef(old.id)] }),
    markReviewed(null, '2026-09-07', '2026-09-13T18:00:00.000Z', [noteRef(fresh.id)]),
  ]

  it('наблюдения — старое и новое — уходят; обычная мысль и дело остаются', () => {
    const observed = observedIds(reviews)
    expect([...observed].sort()).toEqual([fresh.id, 'OLD'].sort())
    expect(inboxOf(notes, observed).map((note) => note.text).sort()).toEqual(['Обычная мысль', 'Позвонить в сервис'])
    // Без списка — как раньше: план дня и висяки берут только дела.
    expect(inboxOf(notes)).toHaveLength(4)
  })

  it('обзор удалён — его наблюдение снова в неразобранном; ссылки не на заметки — мимо', () => {
    const observed = observedIds([review('2026-08-31', { refs: [noteRef(old.id)], deleted: true }), review('2026-09-07', { refs: ['time:X'] })])
    expect(observed.size).toBe(0)
    expect(inboxOf([old], observed)).toHaveLength(1)
  })

  it('в ленте наблюдение есть, но карточку на «Заметках» не открывает', () => {
    const items = noteFeed(notes, observedIds(reviews))
    expect(items.map((item) => item.id).sort()).toEqual(notes.map((note) => note.id).sort())
    expect(items.find((item) => item.id === fresh.id)?.date).toBe(SUNDAY)
    expect(items.find((item) => item.id === fresh.id)?.link).toBeUndefined()
    expect(items.find((item) => item.id === thought.id)?.link).toBe(`/inbox?open=${thought.id}`)
  })
})

describe('звать к обзору — Р-41, Р-51', () => {
  it('в воскресенье и понедельник, пока обзора нет', () => {
    expect(CALL_DAYS).toBe(2)
    expect(reviewCall([], SUNDAY)).toBe('2026-09-07')
    expect(reviewCall([], MONDAY)).toBe('2026-09-07')
    expect(reviewCall([review('2026-09-07')], MONDAY)).toBeNull()
  })

  it('со вторника по субботу — не звать', () => {
    for (const day of ['2026-09-15', '2026-09-16', '2026-09-19']) expect(reviewCall([], day)).toBeNull()
  })

  it('напоминание — про ту же неделю, после обзора — молчит', () => {
    expect(reviewNotice([], SUNDAY)?.body).toContain('7–13 сентября 2026')
    expect(reviewNotice([review('2026-09-07')], SUNDAY)).toBeNull()
  })
})

describe('ссылка на «Сводку» соседа — Р-86', () => {
  it('ведёт на «Учёт» того же аккаунта', () => {
    expect(familySummaryUrl('https://goigolden88.github.io', '/DeluVremya/')).toBe('https://goigolden88.github.io/TotalUchet/')
    expect(familySummaryUrl('https://friend.github.io', '/DeluVremya/')).toBe('https://friend.github.io/TotalUchet/')
  })
})

describe('пороги обзора — Р-48', () => {
  it('по умолчанию 30 и 28 дней', () => {
    expect(DEFAULT_THRESHOLDS).toEqual({ stale: 30, goal: 28 })
  })

  it('из настроек: кривое и пустое — умолчание', () => {
    expect(parseThresholds(45, 14)).toEqual({ stale: 45, goal: 14 })
    expect(parseThresholds('45', 0)).toEqual(DEFAULT_THRESHOLDS)
    expect(parseThresholds(undefined, 3.5)).toEqual(DEFAULT_THRESHOLDS)
  })

  it('из поля — целые дни в пределах', () => {
    expect(readThreshold(' 21 ')).toBe(21)
    expect(readThreshold('0')).toBeNull()
    expect(readThreshold('400')).toBeNull()
    expect(readThreshold('2,5')).toBeNull()
    expect(readThreshold('')).toBeNull()
  })
})
