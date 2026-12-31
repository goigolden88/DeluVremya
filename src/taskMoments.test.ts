import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { trimPlan } from '../zvonok/client/due.ts'
import { LIMITS } from '../zvonok/client/protocol.ts'
import type { Note } from './app/model.ts'
import { FAMILY_PER_DAY, REMIND_HOURS } from './modules/notes/remind.ts'
import { withPlan, withRemindAt } from './modules/notes/plan.ts'
import { occurrence, stopPattern } from './modules/notes/repeat.ts'
import { DAY_TOPIC, REVIEW_KEYS, REVIEW_TOPIC, TASK_HOURS_KEY, TASK_TOPICS, taskMoments, tasksOff, withTaskSwitch } from './notify.ts'
import { BELL_KEYS, type BellAlarm } from './shared/bell.ts'
import type { KeyValue } from './shared/core/db.ts'
import { addDays, toDateStr, type DateStr } from './shared/core/dates.ts'
import { createReminders, DAY_KEYS } from './shared/notify.ts'

// Дела с часом (Р-154) — через настоящий расчёт ядра: план, звонок и отметки.
// Подделан только сервер.

const TODAY = '2026-12-23'
const at = (hour: number, minute = 0, day = TODAY) => {
  const [year, month, date] = day.split('-').map(Number) as [number, number, number]
  return new Date(year, month - 1, date, hour, minute)
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(at(8))
})
afterEach(() => void vi.useRealTimers())

function memory(): KeyValue & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>()
  return {
    data,
    get: <T>(key: string) => Promise.resolve(data.get(key) as T | undefined),
    set: (key, value) => Promise.resolve(void data.set(key, value)),
    remove: (key) => Promise.resolve(void data.delete(key)),
    keys: () => Promise.resolve([...data.keys()]),
  }
}

let count = 0
function task(text: string, remindAt: string | undefined, over: Partial<Note> = {}): Note {
  count += 1
  return {
    id: `N${String(count).padStart(3, '0')}`,
    updatedAt: '2026-12-20T10:00:00.000Z',
    text,
    kind: 'task',
    capturedOn: '2026-12-20',
    plannedFor: TODAY,
    status: 'open',
    ...(remindAt === undefined ? {} : { remindAt }),
    ...over,
  }
}

const daily = (text: string, remindAt: string, until?: DateStr): Note =>
  task(text, remindAt, {
    plannedFor: null,
    repeat: { from: '2026-12-01', every: 'days', step: 1, ...(until ? { until } : {}) },
  })

/** Телефон со звонком: записи, сервер-подделка и пришедшие уведомления. `asks` — дни, когда зовут день и обзор. */
function phone(notes: Note[], asks: (day: DateStr) => boolean = () => false) {
  const world = { notes }
  const settings = memory()
  let alarms: BellAlarm[] = []
  const regular = (tag: string, keys: { loud: string; quiet: string }) => (day: DateStr) => ({
    notice: asks(day) ? { title: tag, body: '' } : null,
    tag,
    target: '/',
    loudKey: keys.loud,
    quietKey: keys.quiet,
  })
  const reminders = createReminders(
    settings,
    {
      topics: (day) => Promise.resolve([regular(DAY_TOPIC, DAY_KEYS)(day), regular(REVIEW_TOPIC, REVIEW_KEYS)(day)]),
      idle: { title: 'Не о чем', body: '', tag: DAY_TOPIC, target: '/' },
    },
    {
      zvonok: {
        status: () => Promise.resolve('on'),
        enable: () => Promise.resolve('sent'),
        disable: () => Promise.resolve(),
        // Как клиент «Звонка»: лишнее отрезается здесь.
        setPlan: (plan) => {
          alarms = trimPlan(plan.alarms, Date.now()) as BellAlarm[]
          return Promise.resolve('sent')
        },
        sync: () => Promise.resolve('same'),
        test: () => Promise.resolve(null),
      },
      db: { demo: false, name: 'x', onChange: () => () => undefined },
      time: '20:00',
      topics: [DAY_TOPIC, REVIEW_TOPIC, ...TASK_TOPICS].map((topic) => ({ topic, label: topic })),
      idle: { title: 'Уже не о чем', body: '', target: '/' },
      important: taskMoments(settings, () => Promise.resolve(world.notes)),
    },
  )
  const bell = reminders.bell
  if (!bell) throw new Error('звонка нет')
  const clock = (ms: number) => {
    const date = new Date(ms)
    return `${toDateStr(date).slice(8)} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
  }
  const plan = async () => {
    await bell.replan()
    return alarms.filter(({ topic }) => TASK_TOPICS.includes(topic)).map((alarm) => clock(alarm.at))
  }
  /** Наступил час: что показано — «заголовок | текст», тихая строка — «—». */
  async function ringAt(now: Date): Promise<string[]> {
    vi.setSystemTime(now)
    // Как `pickDue` клиента: наступившее, а нет его — то, до чего отстали часы телефона.
    const passed = alarms.filter((alarm) => alarm.at <= now.getTime())
    const due = passed.length > 0 ? passed : alarms.filter((alarm) => alarm.at <= now.getTime() + 2 * 60_000)
    const shown: string[] = []
    for (const alarm of due) {
      const notice = await reminders.ring.notice(alarm.topic, alarm)
      if (notice) shown.push(`${notice.title} | ${notice.options?.body ?? ''}`)
    }
    await reminders.ring.onRing({ at: now.getTime(), alarms: due, shown: shown.length > 0 ? 'notice' : 'idle' })
    if (due.length > 0 && shown.length === 0) shown.push('—')
    return shown
  }
  const all = () => alarms
  return { world, settings, reminders, bell, plan, ringAt, all }
}

const today = (hours: string[]) => hours.filter((each) => each.startsWith('23 ')).map((each) => each.slice(3))

describe('имена — на сервере и на устройствах, не меняются', () => {
  it('темы дел условные, по одной на час; с регулярной влезают в пять уведомлений', () => {
    expect(TASK_TOPICS).toEqual(['t3', 't4', 't5', 't6'])
    expect(TASK_TOPICS).toHaveLength(REMIND_HOURS)
    expect(REMIND_HOURS).toBeLessThan(FAMILY_PER_DAY)
    expect(TASK_HOURS_KEY).toBe('reminderTaskHours')
  })
})

describe('звонок в час дела', () => {
  it('приходит в свой час с первой строкой дела и ведёт на «Сегодня»; второй раз не звонит', async () => {
    const own = phone([task('Позвонить маме\nспросить про ёлку', '15:00')])
    expect(await own.plan()).toEqual(['23 15:00'])
    vi.setSystemTime(at(15))
    const alarm = own.all()[0] as BellAlarm
    const notice = await own.reminders.ring.notice(alarm.topic, alarm)
    expect(notice?.title).toBe('Позвонить маме')
    expect((notice?.options as { data: { url: string } }).data.url).toMatch(/#\/$/)
    expect(await own.ringAt(at(15))).toEqual(['Позвонить маме | Напоминание на 15:00'])
    expect(await own.plan()).toEqual([])
  })

  it('дела без часа и с кривым часом не звонят', async () => {
    expect(await phone([task('Почта', undefined), task('Почта', '25:00'), task('Почта', '')]).plan()).toEqual([])
  })

  it('несколько дел на один час — одно уведомление, названы все', async () => {
    const own = phone([task('Чай', '12:30'), task('Обед', '12:30'), task('Прогулка', '12:30')])
    expect(await own.plan()).toHaveLength(1)
    expect(await own.ringAt(at(12, 30))).toEqual(['3 дела на 12:30 | Чай\nОбед\nПрогулка'])
  })

  it('дело на период звонит в каждый день периода, пока не сделано', async () => {
    const own = phone([task('Ремонт', '10:00', { plannedTo: '2026-12-25' })])
    expect(await own.plan()).toEqual(['23 10:00', '24 10:00', '25 10:00'])
  })

  it('час прошёл до того, как его выбрали, — не звонит', async () => {
    vi.setSystemTime(at(16))
    expect(await phone([task('Поздно', '15:00')]).plan()).toEqual([])
  })

  it('час в тихих часах дождался утра — вчерашнее дело ещё в силе и названо со днём', async () => {
    const own = phone([task('Вынести мусор', '23:00'), task('Зарядка', '09:00', { plannedFor: '2026-12-24' })])
    await own.plan()
    const shown = await own.ringAt(at(9, 0, '2026-12-24'))
    expect(shown.join('\n')).toContain('Вынести мусор')
    expect(shown.join('\n')).toContain('23.12, 23:00')
    expect(shown.join('\n')).toContain('Зарядка')
  })
})

describe('повтор', () => {
  it('звонит в каждый свой день, хотя пунктов в плане ещё нет; после последнего дня — молчит', async () => {
    const own = phone([daily('Кошка', '09:30', '2026-12-26')])
    expect(await own.plan()).toEqual(['23 09:30', '24 09:30', '25 09:30', '26 09:30'])
    expect(await own.ringAt(at(9, 30))).toEqual(['Кошка | Напоминание на 09:30'])
    // Приложение не открывали: звонок сам пересчитал план, пункта дня по-прежнему нет.
    expect(await own.ringAt(at(9, 30, '2026-12-24'))).toEqual(['Кошка | Напоминание на 09:30'])
    await own.ringAt(at(9, 30, '2026-12-25'))
    await own.ringAt(at(9, 30, '2026-12-26'))
    vi.setSystemTime(at(8, 0, '2026-12-27'))
    expect(await own.plan()).toEqual([])
  })

  it('пункт дня встал — звонок тот же, а не второй', async () => {
    const cat = daily('Кошка', '09:30', TODAY)
    expect(await phone([cat, occurrence(cat, TODAY)]).plan()).toEqual(['23 09:30'])
  })

  it('пункт поставила сборка, которая о часах не знает, — звонит в час повтора; своя правка пункта главнее', async () => {
    const cat = daily('Кошка', '09:30', TODAY)
    const old = withRemindAt(occurrence(cat, TODAY), null)
    expect(old).not.toHaveProperty('remindAt')
    expect(await phone([cat, old]).plan()).toEqual(['23 09:30'])
    expect(await phone([cat, { ...old, updatedAt: '2026-12-23T04:00:00.000Z' }]).plan()).toEqual([])
  })

  it('пункт дня сделан, удалён или перенесён — в этот день не звонит, в остальные — по-прежнему', async () => {
    const cat = daily('Кошка', '09:30', '2026-12-24')
    const item = { ...occurrence(cat, TODAY), updatedAt: '2026-12-23T04:00:00.000Z' }
    expect(await phone([cat, { ...item, status: 'done', doneOn: TODAY }]).plan()).toEqual(['24 09:30'])
    expect(await phone([cat, { ...item, deleted: true }]).plan()).toEqual(['24 09:30'])
    expect(await phone([cat, withPlan(item, '2026-12-26')]).plan()).toEqual(['24 09:30', '26 09:30'])
  })

  it('повтор остановлен — молчит', async () => {
    const cat = daily('Кошка', '09:30')
    expect(await phone(stopPattern(cat, [cat], TODAY)).plan()).toEqual([])
  })
})

describe('повод исчез', () => {
  const gone: [string, (note: Note) => Note][] = [
    ['сделано', (note) => ({ ...note, status: 'done', doneOn: TODAY })],
    ['удалено', (note) => ({ ...note, deleted: true })],
    ['отложено', (note) => ({ ...note, status: 'someday', plannedFor: null })],
    ['перенесено', (note) => withPlan(note, '2026-12-24')],
    ['убрано из плана', (note) => withPlan(note, null)],
    ['час убран', (note) => withRemindAt(note, null)],
    ['час сменён', (note) => withRemindAt(note, '18:00')],
  ]
  it.each(gone)('%s заранее — в этот час не звонит', async (_name, change) => {
    const call = task('Позвонить', '15:00')
    const own = phone([call])
    await own.plan()
    own.world.notes = [change(call)]
    expect(today(await own.plan())).not.toContain('15:00')
  })

  it.each(gone)('%s, пока звонок шёл, — тихая строка', async (_name, change) => {
    const call = task('Позвонить', '15:00')
    const own = phone([call])
    await own.plan()
    own.world.notes = [change(call)]
    expect(await own.ringAt(at(15))).toEqual(['—'])
  })

  it('перенесённое звонит в свой новый день в тот же час', async () => {
    expect(await phone([withPlan(task('Позвонить', '15:00'), '2026-12-24')]).plan()).toEqual(['24 15:00'])
  })
})

describe('несколько часов в день', () => {
  it('три часа — три звонка, каждый о своём', async () => {
    const own = phone([task('Утро', '09:00'), task('День', '14:00'), task('Вечер', '19:00')])
    expect(await own.plan()).toEqual(['23 09:00', '23 14:00', '23 19:00'])
    expect(await own.ringAt(at(9))).toEqual(['Утро | Напоминание на 09:00'])
    expect(await own.ringAt(at(14))).toEqual(['День | Напоминание на 14:00'])
    expect(await own.ringAt(at(19))).toEqual(['Вечер | Напоминание на 19:00'])
    expect(await own.plan()).toEqual([])
  })

  it('час, добавленный после прозвеневшего, звонит в свой; прозвеневший — не второй раз', async () => {
    const morning = task('Утро', '09:00')
    const evening = task('Вечер', '19:00')
    const own = phone([morning, evening])
    await own.plan()
    await own.ringAt(at(9))
    vi.setSystemTime(at(10))
    own.world.notes = [morning, evening, task('Обед', '12:00')]
    expect(await own.plan()).toEqual(['23 12:00', '23 19:00'])
    expect(await own.ringAt(at(12))).toEqual(['Обед | Напоминание на 12:00'])
    expect(await own.ringAt(at(19))).toEqual(['Вечер | Напоминание на 19:00'])
  })

  it('прозвеневшее сделано — следующий час не теряется, а его тема не звучит заново', async () => {
    const morning = task('Утро', '09:00')
    const evening = task('Вечер', '19:00')
    const own = phone([morning, evening])
    await own.plan()
    await own.ringAt(at(9))
    own.world.notes = [{ ...morning, status: 'done', doneOn: TODAY }, evening]
    expect(await own.plan()).toEqual(['23 19:00'])
    expect(await own.ringAt(at(19))).toEqual(['Вечер | Напоминание на 19:00'])
  })

  it('добавлен час раньше прозвеневшего, уже прошедший, — ничего не сдвигает и не повторяет', async () => {
    const own = phone([task('Утро', '09:00'), task('Вечер', '19:00')])
    await own.plan()
    await own.ringAt(at(9))
    vi.setSystemTime(at(10))
    own.world.notes = [...own.world.notes, task('Рано', '08:30')]
    expect(await own.plan()).toEqual(['23 19:00'])
  })

  it('часов больше, чем тем, — ранние; прозвеневший место не освобождает', async () => {
    const hours = ['09:00', '11:00', '13:00', '15:00', '17:00']
    const own = phone(hours.map((hour) => task(hour, hour)))
    expect(await own.plan()).toEqual(hours.slice(0, REMIND_HOURS).map((hour) => `23 ${hour}`))
    await own.ringAt(at(9))
    expect(await own.plan()).toEqual(hours.slice(1, REMIND_HOURS).map((hour) => `23 ${hour}`))
  })

  it('звонок ещё в пути — пересчёт его не теряет', async () => {
    const own = phone([task('Утро', '09:00')])
    await own.plan()
    vi.setSystemTime(at(9, 1))
    expect(await own.plan()).toEqual(['23 09:00'])
    expect(await own.ringAt(at(9, 2))).toEqual(['Утро | Напоминание на 09:00'])
  })
})

// Ядро по звонку отмечает прозвеневшим и то, что наступит в ближайшие две минуты.
describe('часы почти рядом', () => {
  it('15:00 и 15:01 — первый звонок называет оба, второй раз не звонит ни один', async () => {
    const own = phone([task('Чай', '15:00'), task('Почта', '15:01')])
    expect(await own.plan()).toEqual(['23 15:00', '23 15:01'])
    expect(await own.ringAt(at(15))).toEqual(['2 дела | 15:00 — Чай\n15:01 — Почта'])
    expect(await own.plan()).toEqual([])
    expect(await own.ringAt(at(15, 1))).toEqual([])
    expect(await own.plan()).toEqual([])
  })

  it('разница в три минуты — два звонка, каждый в свой час', async () => {
    const own = phone([task('Чай', '15:00'), task('Почта', '15:03')])
    await own.plan()
    expect(await own.ringAt(at(15))).toEqual(['Чай | Напоминание на 15:00'])
    expect(await own.ringAt(at(15, 3))).toEqual(['Почта | Напоминание на 15:03'])
  })

  it('звонок опоздал и пришёл перед самым следующим часом — тот не теряется', async () => {
    const own = phone([task('Чай', '15:00'), task('Почта', '15:10')])
    await own.plan()
    expect(await own.ringAt(at(15, 8))).toEqual(['2 дела | 15:00 — Чай\n15:10 — Почта'])
    expect(await own.ringAt(at(15, 10))).toEqual([])
  })

  it('наступили два часа, третий рядом — каждое дело названо один раз', async () => {
    const own = phone([task('Чай', '15:00'), task('Почта', '15:01'), task('Кошка', '15:03')])
    await own.plan()
    const shown = (await own.ringAt(at(15, 1))).join('\n')
    for (const name of ['Чай', 'Почта', 'Кошка']) expect(shown.split(name)).toHaveLength(2)
    expect(await own.ringAt(at(15, 3))).toEqual([])
  })

  it('часы телефона отстают — оба названы, каждое один раз', async () => {
    const own = phone([task('Чай', '15:00'), task('Почта', '15:01')])
    await own.plan()
    expect(await own.ringAt(at(14, 59))).toEqual(['Чай | Напоминание на 15:00', 'Почта | Напоминание на 15:01'])
    expect(await own.ringAt(at(15, 1))).toEqual([])
  })

  it('одно из двух сделано, пока звонок шёл, — названо только другое', async () => {
    const tea = task('Чай', '15:00')
    const mail = task('Почта', '15:01')
    const done = (note: Note): Note => ({ ...note, status: 'done', doneOn: TODAY })
    const first = phone([tea, mail])
    await first.plan()
    first.world.notes = [done(tea), mail]
    expect(await first.ringAt(at(15))).toEqual(['Почта | Напоминание на 15:01'])

    vi.setSystemTime(at(8))
    const second = phone([tea, mail])
    await second.plan()
    second.world.notes = [tea, withPlan(mail, '2026-12-24')]
    expect(await second.ringAt(at(15))).toEqual(['Чай | Напоминание на 15:00'])
    expect(await second.plan()).toEqual(['24 15:01'])
  })

  it('часы по разные стороны полуночи — названы оба', async () => {
    const own = phone([task('Чай', '23:59'), task('Почта', '00:00', { plannedFor: '2026-12-24' })])
    await own.plan()
    expect(await own.ringAt(at(23, 59))).toEqual(['2 дела | 23:59 — Чай\n24.12, 00:00 — Почта'])
    expect(await own.ringAt(at(0, 0, '2026-12-24'))).toEqual([])
  })

  it('выключатель сняли и вернули: непрозвеневший утренний час соседей не крадёт', async () => {
    const own = phone([task('Утро', '09:00'), task('Чай', '15:00'), task('Почта', '15:01')])
    const shown = withTaskSwitch(own.bell)
    await shown.savePrefs({ off: ['t3'] })
    vi.setSystemTime(at(10))
    await shown.savePrefs({ off: [] })
    expect(await own.ringAt(at(15))).toEqual(['2 дела | 15:00 — Чай\n15:01 — Почта'])
  })
})

describe('предел плана', () => {
  const cats = [daily('Утро', '09:30'), daily('День', '14:00'), daily('Вечер', '19:00')]

  it('повтор каждый день с тремя часами: план в пределах, ближайшие на месте, день и обзор не вытеснены', async () => {
    const own = phone(cats, () => true)
    const hours = await own.plan()
    expect(own.all().length).toBeLessThanOrEqual(LIMITS.alarms)
    expect(hours.slice(0, 6)).toEqual(['23 09:30', '23 14:00', '23 19:00', '24 09:30', '24 14:00', '24 19:00'])
    for (const topic of [DAY_TOPIC, REVIEW_TOPIC]) {
      const days = own.all().filter((alarm) => alarm.topic === topic).map((alarm) => toDateStr(new Date(alarm.at)))
      expect(days.slice(0, 3)).toEqual([TODAY, addDays(TODAY, 1), addDays(TODAY, 2)])
    }
  })

  it('дальние доезжают сами: неделю приложение не открывали, а звонит каждый день', async () => {
    const own = phone(cats)
    await own.plan()
    for (let i = 0; i < 7; i += 1) {
      const day = addDays(TODAY, i)
      expect(await own.ringAt(at(9, 30, day))).toEqual(['Утро | Напоминание на 09:30'])
      expect(await own.ringAt(at(14, 0, day))).toEqual(['День | Напоминание на 14:00'])
      expect(await own.ringAt(at(19, 0, day))).toEqual(['Вечер | Напоминание на 19:00'])
    }
  })

  it('повтор раз в месяц виден заранее', async () => {
    const rent = task('Квартплата', '11:00', { plannedFor: null, repeat: { from: '2026-12-01', every: 'month', monthDay: 20 } })
    expect(await phone([rent]).plan()).toEqual(['20 11:00'])
  })
})

describe('выключатель дел — один на все темы', () => {
  it('в «Настройках» одна строка; снят — не звонит ни один час, день и обзор — по-прежнему', async () => {
    const own = phone([task('Утро', '09:00'), task('Вечер', '19:00')], () => true)
    const shown = withTaskSwitch(own.bell)
    expect(shown.topicList.map(({ topic }) => topic)).toEqual([DAY_TOPIC, REVIEW_TOPIC, 't3'])

    await shown.savePrefs({ off: ['t3'] })
    expect(own.settings.data.get(BELL_KEYS.off)).toEqual(TASK_TOPICS)
    expect(tasksOff((await shown.readPrefs()).off)).toBe(true)
    expect(await own.plan()).toEqual([])
    expect(own.all().some(({ topic }) => topic === DAY_TOPIC)).toBe(true)

    // Как раздел ядра: убрать свою тему из списка, остальное оставить.
    const { off } = await shown.readPrefs()
    await shown.savePrefs({ off: [...off.filter((topic) => topic !== 't3'), DAY_TOPIC] })
    expect(own.settings.data.get(BELL_KEYS.off)).toEqual([DAY_TOPIC])
    expect(await own.plan()).toEqual(['23 09:00', '23 19:00'])
  })

  it('час и тихие часы сохраняются, не трогая выключателей', async () => {
    const own = phone([])
    await withTaskSwitch(own.bell).savePrefs({ time: '21:00' })
    expect(own.settings.data.get(BELL_KEYS.time)).toBe('21:00')
    expect(own.settings.data.has(BELL_KEYS.off)).toBe(false)
  })
})
