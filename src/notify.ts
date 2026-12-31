/**
 * Напоминания: о незаполненном дне (Р-14, Р-24), об обзоре недели (Р-51)
 * и о деле в его час (Р-154).
 *
 * Механика — звонок в выбранный час и пробуждение браузера запасным, окно со
 * звуком, правило тишины, журнал, разрешение — ядра (`shared/notify.ts`
 * и `shared/bell.ts`, Р-83, Р-118). Своё здесь — о чём напоминать и куда
 * ведёт тап.
 *
 * Регулярных тем две, и у каждой свои дни громкого и тихого: громкое одной
 * не глушит другую. Дела звонят важными моментами: тема звучит раз в день,
 * поэтому каждому часу дня — своя из `TASK_TOPICS`. Тот же объект зовут работник (`remind`, `ring`) и «Настройки»
 * (остальное): считают они одинаково, и разойтись это не должно.
 *
 * Живёт на уровне приложения, рядом с `app.tsx`, а не в модуле: оно знает
 * и учёт времени, и обзор недели, и дела.
 */

import { db, sync } from './app/core.ts'
import type { Note, Review, TimeBlock } from './app/model.ts'
import { ringingText } from './modules/notes/labels.ts'
import { parseSlots, planMoments, REMIND_HOURS, ringingCalls, type Rung } from './modules/notes/remind.ts'
import { NO_MEASURE, type MeasureSettings } from './modules/time/measure.ts'
import { readMeasure } from './modules/time/measureStore.ts'
import { lastEntry, remindsOn, silenceFrom, unfilledNotice, type Notice } from './modules/time/remind.ts'
import { zvonok } from './push.ts'
import { dueWeek, reviewNotice } from './screens/review.ts'
import { atTime, BELL_KEYS, type Bell, type BellAlarm, type BellSetup } from './shared/bell.ts'
import { toDateStr, weekPeriod, type DateStr } from './shared/core/dates.ts'
import type { KeyValue } from './shared/core/db.ts'
import { createReminders, DAY_KEYS, stillAsking, type Reminders, type Topic } from './shared/notify.ts'
import { readScreenNames } from './ui/screenNames.ts'

/**
 * Дни напоминания об обзоре недели (Р-51): свои, прежние ключи дня смысла
 * не меняют. Имена лежат в настройках устройств и не меняются никогда.
 */
export const REVIEW_KEYS = { loud: 'reminderReviewDay', quiet: 'reminderReviewQuietDay' } as const

/**
 * Имена тем уходят на сервер вместе с датами, поэтому условные (Я-51
 * «FamilyCore», п. 10): `t1` — не учтённый день, `t2` — обзор недели.
 * После выпуска не меняются и не переиспользуются; новая тема — `t7`.
 */
export const DAY_TOPIC = 't1'
export const REVIEW_TOPIC = 't2'
/** Дела с часом (Р-154): первому часу дня — первая свободная. Выключатель у них один, по первой. */
export const TASK_TOPICS: readonly string[] = Array.from({ length: REMIND_HOURS }, (_, index) => `t${index + 3}`)
const TASK_SWITCH = 't3'
/** Подпись выключателя в «Настройках» — на неё же ссылается карточка дела. */
export const TASK_LABEL = 'Дела с часом'
/** Какой теме достался какой час: `{ день: { "ЧЧ:ММ": тема } }`. Ключ устройства, не меняется. */
export const TASK_HOURS_KEY = 'reminderTaskHours'

/** Час напоминания, пока человек не выбрал свой. */
export const REMIND_TIME = '20:00'

/** Третий пустой день: дальше — тишина, и об этом сказано (Р-118). */
export const LAST_CALL = 'Больше не напомню, пока не появится запись.'

/** Был ли учёт в неделе, к обзору которой зовут в этот день: к пустой не зовут. */
function weekHasTime(blocks: readonly TimeBlock[], day: DateStr): boolean {
  const { from, to } = weekPeriod(dueWeek(day))
  return blocks.some((block) => !block.deleted && block.date >= from && block.date <= to)
}

/**
 * Темы на день. Замолчать после трёх пустых дней решает ядро — по `lastEntry`;
 * здесь — только прощальная фраза. Звонок зовёт это и на две недели вперёд.
 *
 * Неделя-замер (Р-123) касается только темы о дне: с неё счёт пустых дней
 * начинается заново, и напоминание может быть только в её дни. Зов к обзору
 * о замере не знает.
 */
export function topicsOn(
  {
    blocks,
    reviews,
    screen,
    measure = NO_MEASURE,
  }: { blocks: readonly TimeBlock[]; reviews: readonly Review[]; screen: string; measure?: MeasureSettings },
  day: DateStr,
): Topic[] {
  const last = lastEntry(blocks, day)
  const since = silenceFrom(last, measure, day)
  const say = (notice: Notice | null, from: DateStr | null): Notice | null =>
    notice && stillAsking(day, from) === 'last' ? { ...notice, body: `${notice.body} ${LAST_CALL}` } : notice
  return [
    {
      notice: remindsOn(measure, day) ? say(unfilledNotice(blocks, day, screen), since) : null,
      tag: DAY_TOPIC,
      target: '/time',
      loudKey: DAY_KEYS.loud,
      quietKey: DAY_KEYS.quiet,
      lastEntry: since,
    },
    {
      notice: weekHasTime(blocks, day) ? say(reviewNotice(reviews, day), last) : null,
      tag: REVIEW_TOPIC,
      target: '/review',
      loudKey: REVIEW_KEYS.loud,
      quietKey: REVIEW_KEYS.quiet,
      lastEntry: last,
    },
  ]
}

/**
 * Звонки о делах (Р-154): `list` раздаёт часам темы и помнит раздачу, `notice`
 * по теме находит её час и называет дела — какими они лежат сейчас.
 * `readNotes` — вместе с удалёнными: удалённый пункт повтора не звонит.
 */
export function taskMoments(
  settings: KeyValue,
  readNotes: () => Promise<readonly Note[]>,
): NonNullable<BellSetup['important']> {
  const read = async () => {
    const [notes, slots, rung] = await Promise.all([
      readNotes(),
      settings.get<unknown>(TASK_HOURS_KEY),
      settings.get<Rung>(BELL_KEYS.rung),
    ])
    return { notes, slots: parseSlots(slots), rung: rung ?? {} }
  }
  return {
    async list(now) {
      const { notes, slots: before, rung } = await read()
      const { moments, slots } = planMoments(notes, { before, rung, topics: TASK_TOPICS, now })
      if (JSON.stringify(slots) !== JSON.stringify(before)) await settings.set(TASK_HOURS_KEY, slots)
      return moments.map(({ topic, day, time }) => ({ topic, at: atTime(day, time) }))
    },
    async notice(topic, now) {
      const [{ notes, slots, rung }, plan] = await Promise.all([
        read(),
        settings.get<{ alarms: BellAlarm[] }>(BELL_KEYS.plan),
      ])
      const calls = ringingCalls(notes, { topic, slots, rung, alarms: plan?.alarms ?? [], now })
      return calls.length === 0 ? null : { ...ringingText(calls, toDateStr(now)), target: '/' }
    },
  }
}

export const reminders = createReminders(
  db.settings,
  {
    async topics(day) {
      // Экран в тексте — своим именем этого устройства (Р-26).
      const [names, blocks, reviews, measure] = await Promise.all([
        readScreenNames(),
        db.getAll('time'),
        db.getAll('reviews'),
        readMeasure(),
      ])
      return topicsOn({ blocks, reviews, screen: names.time, measure }, day)
    },
    idle: {
      title: 'Напоминать не о чем',
      body:
        'За сегодня время учтено, учёт давно на паузе или напоминания ждут замера; обзор недели не ждёт. ' +
        'Уведомление пришло, чтобы было видно: они доходят.',
      tag: DAY_TOPIC,
      target: '/time',
    },
  },
  {
    zvonok,
    db,
    time: REMIND_TIME,
    topics: [
      { topic: DAY_TOPIC, label: 'Не учтённый день' },
      { topic: REVIEW_TOPIC, label: 'Обзор недели' },
      ...TASK_TOPICS.map((topic) => ({ topic, label: TASK_LABEL })),
    ],
    // Повод исчез, пока звонок шёл: день записан или дело сделано на другом устройстве.
    idle: {
      title: 'Напоминать уже не о чем',
      body: 'Записи появились или дело сделано раньше напоминания.',
      target: '/',
    },
    important: taskMoments(db.settings, () => db.getAll('notes', { includeDeleted: true })),
    refresh: async () => sync?.syncNow(),
  },
)

/**
 * У дел тем несколько, а выключатель один: раздел «Напоминания» ядра рисует
 * его по первой, а пишутся все разом.
 */
export function withTaskSwitch(bell: Bell): Bell {
  return {
    ...bell,
    topicList: bell.topicList.filter(({ topic }) => topic === TASK_SWITCH || !TASK_TOPICS.includes(topic)),
    savePrefs: ({ off, ...patch }) => {
      if (off === undefined) return bell.savePrefs(patch)
      const others = off.filter((topic) => !TASK_TOPICS.includes(topic))
      return bell.savePrefs({ ...patch, off: off.includes(TASK_SWITCH) ? [...others, ...TASK_TOPICS] : others })
    },
  }
}

/** Напоминания для раздела в «Настройках». */
export const settingsReminders: Reminders = {
  ...reminders,
  bell: reminders.bell && withTaskSwitch(reminders.bell),
}

/** Выключены ли напоминания о делах — тем же выключателем. */
export const tasksOff = (off: readonly string[]): boolean => off.includes(TASK_SWITCH)
