/**
 * Раздел «notes» импорта записей (02-Хранение, «Импорт записей»; Р-08, Р-147):
 * старые мысли, дела и замыслы — заметки Obsidian, «Избранное» мессенджера,
 * блокнот — и планы, рассказанные ИИ своими словами.
 *
 * Чистая функция: сырой раздел и то, что уже есть в базе, на входе, записи
 * к добавлению — на выходе. Импорт только добавляет: совпавшее по
 * естественному ключу пропускается. Без полей плана всё ложится открытым
 * и не в план: дела и мысли — в неразобранное, замыслы — в свой блок (Р-31).
 * С ними дело встаёт на день, на период или повтором (Р-147).
 *
 * Дата необязательна. Заметка без даты видна в списке и в поиске, но в
 * возврат наблюдений не попадёт (Р-08). Дата, известная до месяца, не
 * принимается: первое число было бы выдумкой, а у заметки нет даты-месяца.
 */

import { formatWeekday, isMonthStr, toDateStr, type DateStr } from '../../shared/core/dates.ts'
import {
  absent,
  dayOf,
  numberOf,
  recordsOf,
  shown,
  textOf,
  type Count,
  type ImportContext,
  type ImportPlan,
  type ImportSpec,
} from '../../shared/core/importing.ts'
import type { Note, NoteKind, NoteRepeat, StoreRecord } from '../../app/model.ts'
import { MAX_TIMES, MIN_TIMES } from './capture.ts'
import { goalTitle } from './goal.ts'
import { DEFAULT_KIND, goalsOf, normalize, NOTE_KINDS, withGoal } from './inbox.ts'
import { importedDayText, importedRepeatName, importedRuleText, noGoalText, repeatPartText, shortText } from './labels.ts'
import { MAX_ESTIMATE, readEstimate, withEstimate, withPlanSpan } from './plan.ts'
import {
  DAYS_PER_WEEK,
  isPattern,
  MAX_MONTH_DAY,
  MAX_STEP,
  patternsBy,
  readRule,
  ruleOf,
  toPattern,
} from './repeat.ts'

const SECTION = 'notes'

export const notesImportSpec: ImportSpec = {
  section: SECTION,
  about:
    'заметки: мысли, дела и замыслы из других сервисов — Obsidian, «Избранное» мессенджера, блокнот — ' +
    'и планы: можно не переносить старое, а рассказать своими словами, что и когда предстоит. ' +
    'Одна запись — одна заметка или одно дело.',
  fields: [
    '"text" — текст заметки целиком, обязательно; ссылки и переводы строк оставь как есть. Час («в десять», ' +
      '«к 18:30») оставляй здесь же, в тексте: времени суток у плана нет',
    '"kind" — вид: "task" — дело, конкретный шаг, который можно сделать; "thought" — мысль или наблюдение; ' +
      '"goal" — замысел, большая цель без конкретного шага: «выучить язык», «сменить работу». ' +
      'Не ясно — не писать: заметка станет делом',
    '"date" — когда записано, ГГГГ-ММ-ДД. Известен только месяц или дата неизвестна — не писать: ' +
      'заметка ляжет без даты, а выдуманное число хуже честного «без даты». Это не день плана: он — в "day"',
    'Поля ниже — только у дела и все необязательные. День не назван — не пиши "day", "to", "repeat" и "times", ' +
      'а минуты ("estimate") и замысел ("goal"), если они названы, пиши и без дня: дело ляжет в неразобранное, ' +
      'а с замыслом — к нему',
    '"day" — на какой день поставить дело, ГГГГ-ММ-ДД, не раньше сегодняшнего. Год не назван — ближайший ' +
      'такой день впереди',
    '"to" — вместе с "day": последний день периода, позже "day". Это одно дело, которое надо сделать один раз ' +
      'за эти дни: «до пятницы сдать отчёт» — "day" сегодня, "to" пятница',
    '"repeat" — вместо "day": делать заново каждый раз — «с 1 по 10 марта поливать рассаду» — это повтор на ' +
      'каждый день, а не "day" и "to". Объект с полями: "every" — "days" (каждые сколько-то дней), "week" ' +
      '(по дням недели) или "month" (раз в месяц); "from" — первый день, нет — сегодня; "until" — последний ' +
      'день, нет — без конца',
    `"step" внутри "repeat", только у "days" — каждые сколько дней, от 1 до ${MAX_STEP}; нет — каждый день. ` +
      `«Раз в две недели» — "days" и "step": ${2 * DAYS_PER_WEEK}`,
    `"weekdays" внутри "repeat", только у "week", обязательно — список дней недели числами: 1 — понедельник … ` +
      `${DAYS_PER_WEEK} — воскресенье`,
    `"monthDay" внутри "repeat", только у "month", обязательно — число месяца, от 1 до ${MAX_MONTH_DAY}`,
    `"times" — рядом с "repeat", а не внутри него: сколько раз в день, от ${MIN_TIMES} до ${MAX_TIMES}; один раз — ` +
      'не писать. Отдельную запись на каждый раз не заводи: одинаковые склеятся. Несколько раз за один ' +
      'день — повтор, у которого и "from", и "until" — этот день',
    `"estimate" — сколько минут займёт дело, целое число от 1 до ${MAX_ESTIMATE}. Не сказано — не писать`,
    '"goal" — название замысла, к которому относится дело, — только если я его назвал и он уже есть ' +
      'в приложении',
  ],
  // Примеры выдуманные, а не чьи-то записи: промпт уезжает к любому,
  // кто открыл приложение. Дни планов — далеко впереди: прошедший день
  // разбор не примет, а пример обязан проходить его всегда.
  example: [
    { text: 'Заменить лампу в коридоре', date: '2026-02-03' },
    { text: 'Лучше думается на ходу, чем за столом', kind: 'thought', date: '2026-02-05' },
    { text: 'Научиться плавать кролем', kind: 'goal' },
    { text: 'Встретить поезд в десять', day: '2030-03-04', estimate: 90 },
    { text: 'Сдать отчёт', day: '2030-03-01', to: '2030-03-05' },
    { text: 'Полить рассаду', repeat: { every: 'days', from: '2030-03-01', until: '2030-03-10' }, times: 2 },
    { text: 'Вынести бумагу на переработку', repeat: { every: 'week', weekdays: [1, 4] } },
  ],
}

/**
 * Описание раздела для промпта этого дня: сегодня — с днём недели. Дату без
 * него промпт ядра называет сам, а «в пятницу» от неё не посчитать.
 */
export function notesPromptSpec(day: DateStr): ImportSpec {
  return {
    ...notesImportSpec,
    about: `${notesImportSpec.about} Сегодня — ${formatWeekday(day)}: от него считай «завтра», «в пятницу», «через неделю».`,
  }
}

/** Естественный ключ заметки (02-Хранение, «Импорт записей»): текст и день записи. */
function key(text: string, capturedOn: string | null): string {
  return `${capturedOn ?? ''}|${text}`
}

/** Ключ дела с днём (Р-147): текст и день плана. Сделанное стоит на своём дне и второй раз не встаёт. */
function dayKey(text: string, day: string): string {
  return `${day}|${normalize(text)}`
}

function kindOf(value: unknown): NoteKind | null {
  const text = textOf(value)?.toLowerCase()
  return NOTE_KINDS.find((kind) => kind === text) ?? null
}

// ─── Поля плана (Р-147) ────────────────────────────────────────────────────

const PLAN_FIELDS = ['day', 'to', 'repeat', 'times', 'estimate', 'goal'] as const

/** Своё поле у каждого «как часто»: чужое — ошибка, а не молчание. */
const OWN_FIELD: Record<NoteRepeat['every'], string> = { days: 'step', week: 'weekdays', month: 'monthDay' }
const EVERY = Object.keys(OWN_FIELD) as NoteRepeat['every'][]

/** Прочитанный повтор. `anyStart` — первый день не назван: такой же, начатый раньше, — тот же самый. */
type Repeat = { rule: NoteRepeat; anyStart: boolean }

type TaskPlan = {
  day: DateStr | null
  to: DateStr | null
  repeat: Repeat | null
  times: number
  estMin: number | null
  goal: string | null
}

type Failed = { error: string }

/** Причина из формы — с маленькой буквы: в отчёте она стоит после названия дела. */
function lowerFirst(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1)
}

function wholeOf(value: unknown, min: number, max: number): number | null {
  const number = numberOf(value)
  return number !== null && Number.isInteger(number) && number >= min && number <= max ? number : null
}

function readRepeat(raw: unknown, today: DateStr): Repeat | Failed {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { error: `повтор «${shown(raw)}» — не объект с полем "every"` }
  }
  const fields = raw as Record<string, unknown>
  if (absent(fields.every)) return { error: 'у повтора нет "every"' }
  const every = EVERY.find((each) => each === textOf(fields.every)?.toLowerCase())
  if (every === undefined) return { error: `повтор «${shown(fields.every)}» — не "days", "week" или "month"` }

  const known = ['every', 'from', 'until', OWN_FIELD[every]]
  const extra = Object.keys(fields).find((name) => !known.includes(name) && !absent(fields[name]))
  if (extra !== undefined) return { error: `поля "${extra}" у повтора "${every}" не бывает` }

  const anyStart = absent(fields.from)
  const from = anyStart ? today : dayOf(fields.from)
  if (from === null) return { error: `первый день повтора «${shown(fields.from)}» — не ГГГГ-ММ-ДД` }
  const until = absent(fields.until) ? '' : dayOf(fields.until)
  if (until === null) return { error: `последний день повтора «${shown(fields.until)}» — не ГГГГ-ММ-ДД` }
  if (until !== '' && until < from) return { error: `последний день повтора ${until} раньше первого, ${from}` }

  // Кривой номер дня форма молча выбросила бы: там его не нажать.
  const listed = absent(fields.weekdays) ? [] : fields.weekdays
  const weekdays = Array.isArray(listed) ? listed.map((each) => wholeOf(each, 1, DAYS_PER_WEEK)) : [null]
  if (weekdays.includes(null)) {
    return { error: `дни недели «${shown(listed)}» — не список чисел от 1 до ${DAYS_PER_WEEK}` }
  }

  const read = readRule({
    from,
    until,
    every,
    step: absent(fields.step) ? '1' : shown(fields.step),
    weekdays: weekdays.filter((each) => each !== null),
    monthDay: shown(fields.monthDay),
  })
  return 'error' in read ? { error: lowerFirst(read.error) } : { rule: read.rule, anyStart }
}

/** Поля плана дела. Прошёл ли день, здесь не смотрят: сперва — не лежит ли дело уже. */
function readPlan(record: Record<string, unknown>, today: DateStr): TaskPlan | Failed {
  const has = (name: (typeof PLAN_FIELDS)[number]) => !absent(record[name])
  if (has('day') && has('repeat')) return { error: '"day" и "repeat" вместе — либо день, либо повтор' }
  if (has('to') && !has('day')) return { error: '"to" без "day" — у периода нет первого дня' }
  if (has('times') && !has('repeat')) return { error: '"times" без "repeat" — сколько раз в день бывает только у повтора' }

  const plan: TaskPlan = { day: null, to: null, repeat: null, times: 1, estMin: null, goal: null }
  if (has('day')) {
    plan.day = dayOf(record.day)
    if (plan.day === null) return { error: `день «${shown(record.day)}» — не ГГГГ-ММ-ДД` }
    if (has('to')) {
      plan.to = dayOf(record.to)
      if (plan.to === null) return { error: `последний день «${shown(record.to)}» — не ГГГГ-ММ-ДД` }
      if (plan.to <= plan.day) return { error: `последний день ${plan.to} — не позже первого, ${plan.day}` }
    }
  }
  if (has('repeat')) {
    const repeat = readRepeat(record.repeat, today)
    if ('error' in repeat) return repeat
    plan.repeat = repeat
    if (has('times')) {
      const times = wholeOf(record.times, MIN_TIMES, MAX_TIMES)
      if (times === null) return { error: `раз в день «${shown(record.times)}» — не целое число от ${MIN_TIMES} до ${MAX_TIMES}` }
      plan.times = times
    }
  }
  if (has('estimate')) {
    const read = readEstimate(shown(record.estimate))
    if ('error' in read) return { error: `«${shown(record.estimate)}»: ${lowerFirst(read.error)}` }
    plan.estMin = read.minutes
  }
  if (has('goal')) {
    plan.goal = textOf(record.goal)
    if (plan.goal === null) return { error: `замысел «${shown(record.goal)}» — не строка` }
  }
  return plan
}

/**
 * Живые повторы, которые уже стоят во все дни этого, — правило то же, что у формы (Р-148).
 * Первый день не назван — подходит любой начатый, и «каждые 3 дня» со сдвигом тоже: тот же
 * ответ ИИ, загруженный назавтра, второго повтора не заводит.
 */
function samePatterns({ rule, anyStart }: Repeat, notes: readonly Note[], today: DateStr): Note[] {
  if (!anyStart) return patternsBy(rule, notes)
  return notes.filter((note) => {
    const own = isPattern(note) ? ruleOf(note) : null
    return own !== null && own.from <= today && patternsBy({ ...rule, from: own.from }, [note]).length > 0
  })
}

// ─── Раздел ────────────────────────────────────────────────────────────────

export function importNotes(raw: unknown, data: { notes: readonly Note[] }, ctx: ImportContext): ImportPlan<StoreRecord> {
  const { records, issues } = recordsOf(SECTION, raw)
  const issue = (title: string, reason: string) => issues.push({ section: SECTION, title, reason })
  const today = toDateStr(new Date(ctx.now))

  const live = data.notes.filter((note) => !note.deleted)
  const seen = new Set(live.map((note) => key(note.text, note.capturedOn)))
  const planned = new Set(live.flatMap((note) => (note.plannedFor === null ? [] : [dayKey(note.text, note.plannedFor)])))
  const patterns = live.filter(isPattern)
  const goals = goalsOf(data.notes)

  const added: Note[] = []
  const counts = { notes: 0, days: 0, repeats: 0 }
  /** Что встанет в план — строкой на дело; замечания о замыслах — раньше: длинный список сводка режет. */
  const lines: { title: string; text: string }[] = []
  const warnings: { title: string; text: string }[] = []
  let skipped = 0

  for (const { raw: record, index } of records) {
    const text = textOf(record.text)
    if (text === null) {
      issue(
        `заметка ${index + 1}`,
        absent(record.text) ? 'нет текста ("text")' : `текст «${shown(record.text)}» — не строка`,
      )
      continue
    }
    const where = `«${shortText(text)}»`

    let kind = DEFAULT_KIND
    if (!absent(record.kind)) {
      const known = kindOf(record.kind)
      if (known === null) {
        issue(where, `вид «${shown(record.kind)}» — не "task", "thought" или "goal"`)
        continue
      }
      kind = known
    }

    let capturedOn: string | null = null
    if (!absent(record.date)) {
      const month = textOf(record.date)
      if (month !== null && isMonthStr(month)) {
        issue(where, `дата «${month}» — только месяц; не пиши её, и заметка ляжет без даты`)
        continue
      }
      const day = dayOf(record.date)
      if (day === null) {
        issue(where, `дата «${shown(record.date)}» — не ГГГГ-ММ-ДД`)
        continue
      }
      if (day > today) {
        issue(where, `дата ${day} ещё не наступила — заметка про то, что уже записано`)
        continue
      }
      capturedOn = day
    }

    const alien = kind === 'task' ? undefined : PLAN_FIELDS.find((name) => !absent(record[name]))
    if (alien !== undefined) {
      issue(where, `"${alien}" бывает только у дела`)
      continue
    }
    const plan = readPlan(record, today)
    if ('error' in plan) {
      issue(where, plan.error)
      continue
    }

    const fitting = plan.goal === null ? [] : goals.filter((goal) => normalize(goalTitle(goal)) === normalize(plan.goal ?? ''))
    /** Замысел — только один подходящий: из двух не выбирают, незнакомый не заводят. */
    const goalId = fitting.length === 1 ? (fitting[0]?.id ?? null) : null
    const make = (own: string): Note => {
      const note: Note = {
        id: ctx.newId(),
        updatedAt: ctx.now,
        text: own,
        kind,
        // В план ставят сегодня, как при записи руками; старой заметке дату не выдумывают (Р-08).
        capturedOn: capturedOn ?? (plan.day !== null || plan.repeat !== null ? today : null),
        plannedFor: null,
        status: 'open',
      }
      return withGoal(withEstimate(note, plan.estMin), goalId)
    }

    if (plan.repeat !== null) {
      const { rule } = plan.repeat
      const line = { text, times: plan.times }
      const present = new Set(samePatterns(plan.repeat, patterns, today).map((note) => normalize(note.text)))
      const numbers = Array.from({ length: plan.times }, (_, at) => at + 1).filter(
        (number) => !present.has(normalize(repeatPartText(line, number))),
      )
      if (numbers.length > 0 && rule.until !== undefined && rule.until < today) {
        issue(where, `последний день повтора ${rule.until} уже прошёл`)
        continue
      }
      skipped += plan.times - numbers.length
      if (numbers.length === 0) continue
      const own = numbers.map((number) => toPattern(make(repeatPartText(line, number)), rule))
      added.push(...own)
      patterns.push(...own)
      counts.repeats += own.length
      lines.push({ title: importedRepeatName({ line, numbers }), text: importedRuleText(rule, today) })
    } else if (plan.day !== null) {
      const found = dayKey(text, plan.day)
      if (planned.has(found)) {
        skipped += 1
        continue
      }
      if (plan.day < today) {
        issue(where, `день ${plan.day} уже прошёл`)
        continue
      }
      const note = withPlanSpan(make(text), plan.day, plan.to)
      if (note === null) continue
      planned.add(found)
      added.push(note)
      counts.days += 1
      lines.push({ title: where, text: importedDayText(plan.day, plan.to, today) })
    } else {
      const found = key(text, capturedOn)
      if (seen.has(found)) {
        skipped += 1
        continue
      }
      seen.add(found)
      added.push(make(text))
      counts.notes += 1
    }

    if (plan.goal !== null && goalId === null) {
      warnings.push({ title: where, text: noGoalText(plan.goal, fitting.length) })
    }
  }

  const said: Count[] = [
    { count: counts.notes, forms: ['заметка', 'заметки', 'заметок'] },
    { count: counts.days, forms: ['дело в план', 'дела в план', 'дел в план'] },
    { count: counts.repeats, forms: ['повтор', 'повтора', 'повторов'] },
  ]
  return {
    writes: { notes: added },
    added: said.filter(({ count }) => count > 0),
    skipped,
    issues,
    notes: [...warnings, ...lines].map((each) => ({ section: SECTION, ...each })),
  }
}
