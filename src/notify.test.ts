import { describe, expect, it } from 'vitest'
import type { Review, TimeBlock } from './app/model.ts'
import { NO_MEASURE, type MeasureSettings } from './modules/time/measure.ts'
import { addDays, type DateStr } from './shared/core/dates.ts'
import { DAY_KEYS, REMINDER_TAG, settleTopics } from './shared/notify.ts'
import {
  DAY_TOPIC,
  LAST_CALL,
  REMIND_TIME,
  REVIEW_KEYS,
  REVIEW_TOPIC,
  reminders,
  settingsReminders,
  TASK_LABEL,
  TASK_TOPICS,
  topicsOn,
} from './notify.ts'

// Механика напоминаний и её тесты — ядра (`shared/notify.test.ts`, Р-83).
// Здесь — имена, которые лежат на устройствах «Делу Время», и свои темы.
describe('имена напоминаний на устройствах — не меняются никогда', () => {
  it('фоновая проверка и дни напоминания о дне — Р-24', () => {
    expect(REMINDER_TAG).toBe('remind')
    expect(DAY_KEYS).toEqual({ loud: 'reminderLastDay', quiet: 'reminderQuietDay' })
  })

  it('дни напоминания об обзоре — свои — Р-51', () => {
    expect(REVIEW_KEYS).toEqual({ loud: 'reminderReviewDay', quiet: 'reminderReviewQuietDay' })
  })

  it('темы на сервере — условные, все с выключателем — Р-118, Р-154', () => {
    expect([DAY_TOPIC, REVIEW_TOPIC]).toEqual(['t1', 't2'])
    expect(REMIND_TIME).toBe('20:00')
    expect(reminders.bell?.topicList.map(({ topic }) => topic)).toEqual(['t1', 't2', ...TASK_TOPICS])
    expect(settingsReminders.bell?.topicList.map(({ label }) => label)).toEqual(['Не учтённый день', 'Обзор недели', TASK_LABEL])
  })
})

const AT = '2026-12-21T10:00:00.000Z'
/** Понедельник. */
const MONDAY = '2026-12-21'
const SUNDAY = '2026-12-27'

let count = 0
function block(date: DateStr, extra: Partial<TimeBlock> = {}): TimeBlock {
  count += 1
  return { id: `b${count}`, updatedAt: AT, date, categoryId: 'a', minutes: 30, ...extra }
}

/** Что дошло бы до человека в этот день: темы — здешние, молчание — ядра. */
function heard(blocks: TimeBlock[], day: DateStr, reviews: Review[] = [], measure?: MeasureSettings) {
  const [unfilled, review] = settleTopics(topicsOn({ blocks, reviews, screen: 'Учёт', measure }, day), day)
  return { day: unfilled?.notice ?? null, review: review?.notice ?? null }
}

describe('тишина после трёх пустых дней — Р-118', () => {
  const blocks = [block(MONDAY)]

  it('в день с учётом не зовёт', () => {
    expect(heard(blocks, MONDAY).day).toBeNull()
  })

  it('первый и второй пустые дни — обычное напоминание', () => {
    for (const empty of [1, 2]) {
      const notice = heard(blocks, addDays(MONDAY, empty)).day
      expect(notice?.title).toBe('Сегодня ничего не учтено')
      expect(notice?.body).not.toContain(LAST_CALL)
    }
  })

  it('третий — последнее, и это сказано', () => {
    const notice = heard(blocks, addDays(MONDAY, 3)).day
    expect(notice?.title).toBe('Сегодня ничего не учтено')
    expect(notice?.body).toContain('Больше не напомню, пока не появится запись')
  })

  it('четвёртый и тридцатый — тишина', () => {
    expect(heard(blocks, addDays(MONDAY, 4)).day).toBeNull()
    expect(heard(blocks, addDays(MONDAY, 30)).day).toBeNull()
  })

  it('пустая база — тишина в любой день, и об обзоре тоже', () => {
    for (let i = 0; i < 8; i += 1) expect(heard([], addDays(MONDAY, i))).toEqual({ day: null, review: null })
  })

  it('записал задним числом за вчера — счёт заново', () => {
    const day = addDays(MONDAY, 10)
    const returned = [...blocks, block(addDays(day, -1))]
    expect(heard(blocks, day).day).toBeNull()
    expect(heard(returned, day).day?.body).not.toContain(LAST_CALL)
    expect(heard(returned, day).day).not.toBeNull()
    expect(heard(returned, addDays(day, 2)).day?.body).toContain(LAST_CALL)
    expect(heard(returned, addDays(day, 3)).day).toBeNull()
  })

  it('блок, поставленный вперёд, счёт не сбивает; удалённый — тоже', () => {
    const ahead = [...blocks, block(addDays(MONDAY, 9)), block(addDays(MONDAY, 3), { deleted: true })]
    expect(heard(ahead, addDays(MONDAY, 3)).day?.body).toContain(LAST_CALL)
    expect(heard(ahead, addDays(MONDAY, 4)).day).toBeNull()
  })
})

describe('неделя-замер — Р-123', () => {
  const measure = (remindOnly: boolean): MeasureSettings => ({ ...NO_MEASURE, from: MONDAY, remindOnly })
  /** Вчерашний учёт перед каждым из дней: тишина ни при чём. */
  const steady = (day: DateStr) => [block(addDays(day, -1))]

  it('вне замера: без отметки — как сейчас, с отметкой — молчит', () => {
    for (const day of [addDays(MONDAY, -1), addDays(SUNDAY, 1)]) {
      expect(heard(steady(day), day, [], measure(false)).day).not.toBeNull()
      expect(heard(steady(day), day, [], measure(true)).day).toBeNull()
    }
  })

  it('отметка стоит, а замера нет — молчит, пока не снимут', () => {
    expect(heard(steady(MONDAY), MONDAY, [], { ...NO_MEASURE, remindOnly: true }).day).toBeNull()
  })

  it('в день замера: пустой — напоминает, записанный — нет', () => {
    for (const day of [MONDAY, SUNDAY]) {
      expect(heard(steady(day), day, [], measure(true)).day?.title).toBe('Сегодня ничего не учтено')
      expect(heard([block(day)], day, [], measure(true)).day).toBeNull()
    }
  })

  it('после долгой паузы и на пустой базе зовёт с понедельника; счёт пустых дней — заново', () => {
    for (const blocks of [[], [block(addDays(MONDAY, -40))]]) {
      expect(heard(blocks, addDays(MONDAY, -1), [], measure(false)).day).toBeNull()
      expect(heard(blocks, MONDAY, [], measure(false)).day?.body).not.toContain(LAST_CALL)
      expect(heard(blocks, MONDAY, [], measure(false)).day).not.toBeNull()
      expect(heard(blocks, addDays(MONDAY, 2), [], measure(false)).day?.body).toContain(LAST_CALL)
      expect(heard(blocks, addDays(MONDAY, 3), [], measure(false)).day).toBeNull()
      expect(heard(blocks, addDays(SUNDAY, 2), [], measure(false)).day).toBeNull()
    }
  })

  it('зов к обзору о замере не знает', () => {
    const blocks = [block(addDays(SUNDAY, -1))]
    for (const day of [SUNDAY, addDays(SUNDAY, 1)]) {
      expect(heard(blocks, day, [], measure(true)).review).toEqual(heard(blocks, day).review)
    }
    // Давняя пауза: в понедельник замера обзор прошлой недели по-прежнему молчит.
    expect(heard([block(addDays(MONDAY, -5))], MONDAY, [], measure(false)).review).toBeNull()
  })
})

describe('обзор недели и та же тишина — Р-51, Р-118', () => {
  it('в воскресенье зовёт, если на неделе есть учёт и он не брошен', () => {
    expect(heard([block(addDays(SUNDAY, -1))], SUNDAY).review?.title).toBe('Обзор недели ждёт')
    expect(heard([block(addDays(SUNDAY, -1))], addDays(SUNDAY, 1)).review?.title).toBe('Обзор недели ждёт')
  })

  it('в воскресенье с пустой неделей — тишина', () => {
    expect(heard([block(addDays(MONDAY, -1))], SUNDAY).review).toBeNull()
  })

  it('последний раз — с той же фразой', () => {
    expect(heard([block(addDays(SUNDAY, -3))], SUNDAY).review?.body).toContain(LAST_CALL)
    expect(heard([block(addDays(SUNDAY, -4))], SUNDAY).review).toBeNull()
  })

  it('вернулся в понедельник — к прошлой пустой неделе всё равно не зовёт', () => {
    const next = addDays(SUNDAY, 1)
    expect(heard([block(next)], next).review).toBeNull()
  })

  it('дни зова прежние, проведённый обзор снимает напоминание', () => {
    const blocks = [block(SUNDAY)]
    expect(heard(blocks, addDays(SUNDAY, 2)).review).toBeNull()
    const done: Review = { id: `review:${MONDAY}`, updatedAt: AT, weekStart: MONDAY, doneAt: AT }
    expect(heard(blocks, SUNDAY, [done]).review).toBeNull()
  })
})
