/**
 * Продуктивность (Р-112): виды работ, напарники, записи и итоги по ним —
 * темп по виду и человеку, деление по методикам, свои итоги методик; строки
 * ленты и раздел выгрузки markdown.
 *
 * Чистые функции, без React и без базы.
 */

import { formatDate, inPeriod, isDateStr, nowIso, type DateStr, type Period } from '../../shared/core/dates.ts'
import { escapeMarkdown as md, type FeedItem } from '../../shared/core/feed.ts'
import { ulid } from '../../shared/core/id.ts'
import type { Partner, WorkEntry, WorkKind } from '../../app/model.ts'
import { METHODS, methodsOf, methodValueText, parseMethodInput, readMethod, type Method } from './methods.ts'
import {
  byLast,
  byTime,
  isFinished,
  minutesText,
  numberText,
  paceLine,
  tempo,
  tempoText,
  typedNumber,
  windows,
  type Finished,
} from './pace.ts'

/** Подпись вида записи: заголовок экрана, чип ленты, раздел выгрузки. */
export const WORK_LABEL = 'Продуктивность'

/** Кто делал, если напарник не выбран. */
export const ME = 'я'

/** Единица вида, если её не вписали. */
export const DEFAULT_UNIT = 'ед.'

/** Сколько последних записей в списке экрана; остальные — в ленте и выгрузке. */
export const ENTRIES_SHOWN = 20

/** Вид работы, которого нет в справочнике: запись приехала раньше вида. */
export const UNKNOWN_KIND = 'вид не найден'

/** Имена без учёта регистра, «ё» и лишних пробелов. */
export function nameKey(name: string): string {
  return name.trim().toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ')
}

/** Живые виды по порядку, затем по названию. */
export function liveKinds(kinds: readonly WorkKind[]): WorkKind[] {
  return kinds
    .filter((kind) => !kind.deleted)
    .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name, 'ru') || a.id.localeCompare(b.id))
}

/** Живые напарники по имени. */
export function livePartners(partners: readonly Partner[]): Partner[] {
  return partners
    .filter((partner) => !partner.deleted)
    .sort((a, b) => a.name.localeCompare(b.name, 'ru') || a.id.localeCompare(b.id))
}

/** Живые записи, от старых к новым. */
export function liveEntries(entries: readonly WorkEntry[]): WorkEntry[] {
  return entries.filter((entry) => !entry.deleted).sort(byTime)
}

/** Вид по id — и удалённый: у надгробия остаётся название. */
export function kindOf(kinds: readonly WorkKind[], id: string): WorkKind | undefined {
  return kinds.find((kind) => kind.id === id)
}

/** Кто делал словами: «я» или имя напарника; удалённый — последним именем. */
export function whoName(partners: readonly Partner[], partnerId: string | undefined): string {
  if (!partnerId) return ME
  return partners.find((partner) => partner.id === partnerId)?.name ?? 'напарник не найден'
}

// ─── Справочники ───────────────────────────────────────────────────────────

/** Почему имя не годится. Null — годится. */
export function nameProblem(name: string, taken: readonly { id: string; name: string }[], ownId?: string): string | null {
  const key = nameKey(name)
  if (key === '') return 'Нужно название.'
  const other = taken.find((each) => each.id !== ownId && nameKey(each.name) === key)
  return other ? `«${other.name}» уже есть.` : null
}

/** Вид из формы: новый — в конец списка, правка — поверх прежнего. Пустая единица — `DEFAULT_UNIT`. */
export function kindFromForm(
  form: { name: string; unit: string; methods: readonly string[] },
  kinds: readonly WorkKind[],
  existing?: WorkKind,
): WorkKind {
  const order = existing?.order ?? Math.max(-1, ...kinds.filter((kind) => !kind.deleted).map((kind) => kind.order)) + 1
  const kind: WorkKind = {
    ...(existing ?? { id: ulid(), updatedAt: nowIso() }),
    name: form.name.trim().replace(/\s+/g, ' '),
    unit: form.unit.trim() || DEFAULT_UNIT,
    order,
  }
  // Порядок таблицы, а не порядок нажатий; незнакомые id с другого устройства — сохраняются.
  const unknown = (existing?.methods ?? []).filter((id) => !METHODS.some((method) => method.id === id))
  const methods = [...METHODS.filter((method) => form.methods.includes(method.id)).map((method) => method.id), ...unknown]
  if (methods.length > 0) kind.methods = methods
  else delete kind.methods
  return kind
}

/** Напарник из формы: новый или переименованный. */
export function partnerFromForm(name: string, existing?: Partner): Partner {
  return { ...(existing ?? { id: ulid(), updatedAt: nowIso() }), name: name.trim().replace(/\s+/g, ' ') }
}

/** Сколько живых записей ссылается на вид или напарника: с записями их не убрать. */
export function entriesUsing(entries: readonly WorkEntry[], ref: { kindId?: string; partnerId?: string }): number {
  return entries.filter(
    (entry) =>
      !entry.deleted &&
      ((ref.kindId !== undefined && entry.kindId === ref.kindId) ||
        (ref.partnerId !== undefined && entry.partnerId === ref.partnerId)),
  ).length
}

// ─── Форма записи ──────────────────────────────────────────────────────────

/** Что ввёл человек: строки полей, как в форме. `partnerId` пустой — я. */
export type WorkDraft = {
  date: string
  kindId: string
  partnerId: string
  amount: string
  minutes: string
  /** ввод полей методик по id */
  methods: Record<string, string>
}

function inputOf(value: number | undefined): string {
  return value === undefined ? '' : String(value).replace('.', ',')
}

/**
 * Форма: правка — из записи; новая — на день `day`, вид и кто — как
 * в прошлый раз (`last`), иначе первый вид и я.
 */
export function draftOf(day: DateStr, kinds: readonly WorkKind[], existing?: WorkEntry, last?: Partial<WorkDraft>): WorkDraft {
  if (existing) {
    const methods: Record<string, string> = {}
    for (const method of METHODS) {
      const value = readMethod(method, existing)
      if (value !== null) methods[method.id] = String(value)
    }
    return {
      date: existing.date,
      kindId: existing.kindId,
      partnerId: existing.partnerId ?? '',
      amount: inputOf(existing.amount),
      minutes: inputOf(existing.minutes),
      methods,
    }
  }
  const live = liveKinds(kinds)
  const kindId = last?.kindId && live.some((kind) => kind.id === last.kindId) ? last.kindId : (live[0]?.id ?? '')
  return { date: day, kindId, partnerId: last?.partnerId ?? '', amount: '', minutes: '', methods: {} }
}

/** Число больше нуля из ввода, как его понимает `typedNumber`. Пусто — null, не число — undefined. */
function parsePositive(input: string): number | null | undefined {
  if (input.trim() === '') return null
  const value = typedNumber(input)
  return Number.isFinite(value) && value > 0 ? value : undefined
}

/**
 * Почему запись не сохраняется. Null — можно. День в будущем не записывается;
 * `existing` — запись, где он уже стоит: с тем же днём она правится.
 */
export function draftProblem(
  draft: WorkDraft,
  kind: WorkKind | undefined,
  today: DateStr,
  existing?: WorkEntry,
): string | null {
  if (!isDateStr(draft.date)) return 'Нужен день.'
  if (draft.date > today && draft.date !== existing?.date) {
    return 'Работа — про то, что было: день в будущем не записывается.'
  }
  if (!kind || kind.deleted) return 'Нужен вид работы.'
  if (parsePositive(draft.amount) === undefined) return 'Объём — число больше нуля.'
  const minutes = parsePositive(draft.minutes)
  if (minutes === undefined || (minutes !== null && !Number.isInteger(minutes))) return 'Минуты — целое число больше нуля.'
  for (const method of methodsOf(kind)) {
    if (parseMethodInput(method, draft.methods[method.id] ?? '') === undefined) return `${method.field.label}: не то значение.`
  }
  return null
}

/**
 * Запись из формы. Объём и минуты необязательны: без них работа не закончена
 * (прогноз пишется до начала). Поля включённых у вида методик — из формы,
 * пустое снимает значение; значения выключенных остаются как были — включат
 * снова, и всё на месте.
 */
export function entryFromDraft(draft: WorkDraft, kind: WorkKind, existing?: WorkEntry): WorkEntry {
  const entry: WorkEntry = {
    ...(existing ?? { id: ulid(), updatedAt: nowIso() }),
    date: draft.date,
    kindId: kind.id,
  }
  if (draft.partnerId) entry.partnerId = draft.partnerId
  else delete entry.partnerId

  const amount = parsePositive(draft.amount)
  if (typeof amount === 'number') entry.amount = amount
  else delete entry.amount
  const minutes = parsePositive(draft.minutes)
  if (typeof minutes === 'number') entry.minutes = minutes
  else delete entry.minutes

  const methods: Record<string, unknown> = { ...(existing?.methods ?? {}) }
  for (const method of methodsOf(kind)) {
    const value = parseMethodInput(method, draft.methods[method.id] ?? '')
    if (typeof value === 'number') methods[method.id] = value
    else delete methods[method.id]
  }
  if (Object.keys(methods).length > 0) entry.methods = methods
  else delete entry.methods
  return entry
}

// ─── Прогноз, план и учёт (Р-124) ──────────────────────────────────────────

/** До скольких минут округляется прогноз; меньше — «до» стольких. */
export const FORECAST_STEP = 5

/** Прогноза ещё нет: считать не по чему. */
export const FORECAST_LATER = 'Прогноз появится после первой законченной записи'

export type WorkForecast = {
  /** Минуты, округлённые; null — законченных записей ещё нет. */
  minutes: number | null
  /** Строка с основанием. */
  line: string
}

/**
 * Сколько займёт введённый объём: по темпу того же вида и человека, на том же
 * окне, что и блок «Темп». Выбрано значение делящей методики — по записям
 * с ним; таких нет или не выбрано — по всем, и это названо. Null — объёма
 * нет, он не число или минуты уже введены: говорить не о чем.
 */
export function workForecast(
  draft: WorkDraft,
  kind: WorkKind | undefined,
  entries: readonly WorkEntry[],
): WorkForecast | null {
  const amount = parsePositive(draft.amount)
  if (!kind || kind.deleted || typeof amount !== 'number' || draft.minutes.trim() !== '') return null

  const finished = liveEntries(entries)
    .filter((entry) => entry.kindId === kind.id && (entry.partnerId ?? '') === draft.partnerId)
    .filter(isFinished)
  const splitting = methodsOf(kind)
    .filter((method) => method.splitsPace)
    .map((method) => ({ method, value: parseMethodInput(method, draft.methods[method.id] ?? '') ?? null }))
  const same = finished.filter((entry) =>
    splitting.every(({ method, value }) => value === null || readMethod(method, entry) === value),
  )
  const { recent } = windows(same.length > 0 ? same : finished)
  const pace = tempo(recent)
  if (pace === null) return { minutes: null, line: FORECAST_LATER }

  const undivided = splitting.flatMap(({ method, value }) =>
    method.undivided !== undefined && (value === null || same.length === 0) ? [method.undivided] : [],
  )
  const raw = pace * amount
  const minutes = Math.max(FORECAST_STEP, Math.round(raw / FORECAST_STEP) * FORECAST_STEP)
  const about = `${raw < FORECAST_STEP ? 'До' : 'Около'} ${minutesText(minutes)}`
  return { minutes, line: `${about} — ${[byLast(recent.length), ...undivided].join(', ')}` }
}

/** «Статья, 3 000 знаков» — работа одной строкой: дело плана и заметка блока учёта. */
export function workText(kind: WorkKind | undefined, amount: number): string {
  return `${kind?.name ?? UNKNOWN_KIND}, ${numberText(amount)} ${kind?.unit?.trim() || DEFAULT_UNIT}`
}

/** То же — из формы. Объём не введён или не число — null. */
export function draftText(draft: WorkDraft, kind: WorkKind | undefined): string | null {
  const amount = parsePositive(draft.amount)
  return typeof amount === 'number' ? workText(kind, amount) : null
}

/** Ссылка на вид работы — в `refs` дела плана (Р-129) и блока учёта (Р-124). */
const WORK_KIND_REF = 'workKind:'

export function workKindRef(kindId: string): string {
  return `${WORK_KIND_REF}${kindId}`
}

/** Ссылка на вид работы среди ссылок записи. Null — её нет. */
export function workKindRefIn(refs: readonly string[] | undefined): string | null {
  return refs?.find((ref) => ref.startsWith(WORK_KIND_REF)) ?? null
}

/** Законченная работа, время которой можно записать в учёт. */
export type FinishedWork = {
  /** Ссылка на запись — `work:<id>`. */
  ref: string
  /** Ссылка на вид работы — `workKind:<id>`: по ней учёт помнит категорию. */
  kindRef: string
  text: string
  minutes: number
  day: DateStr
}

/** Что из записи идёт в учёт времени. Null — не закончена, не моя, удалена или из будущего. */
export function finishedWork(
  entry: WorkEntry | undefined,
  kinds: readonly WorkKind[],
  today: DateStr,
): FinishedWork | null {
  if (!entry || entry.deleted || entry.partnerId || !isFinished(entry)) return null
  if (!isDateStr(entry.date) || entry.date > today) return null
  return {
    ref: `work:${entry.id}`,
    kindRef: workKindRef(entry.kindId),
    text: workText(kindOf(kinds, entry.kindId), entry.amount),
    minutes: entry.minutes,
    day: entry.date,
  }
}

// ─── Строка записи ─────────────────────────────────────────────────────────

/** «3 000 знаков за 1 ч 30 мин»; не закончено — что есть и «не закончено». */
export function amountText(entry: WorkEntry, unit: string): string {
  const parts: string[] = []
  if (entry.amount !== undefined) parts.push(`${numberText(entry.amount)} ${unit}`)
  if (entry.minutes !== undefined) parts.push(`${entry.amount !== undefined ? 'за ' : ''}${minutesText(entry.minutes)}`)
  const done = isFinished(entry)
  if (!done) parts.push(parts.length > 0 ? '— не закончено' : 'не закончено')
  return parts.join(' ')
}

/**
 * Значения методик записи словами — «Сложность: новое»: только включённых
 * у вида (выключенная прячется, но не стирается) и только тех, что в записи
 * есть. Вида нет в справочнике — все, что есть.
 */
export function methodsText(entry: WorkEntry, kinds: readonly WorkKind[]): string[] {
  const kind = kindOf(kinds, entry.kindId)
  return (kind ? methodsOf(kind) : METHODS).flatMap((method) => {
    const value = readMethod(method, entry)
    return value === null ? [] : [`${method.label}: ${methodValueText(method, value)}`]
  })
}

/** Строка записи: вид, кто (если не я), объём и минуты, темп. */
export function entryTitle(entry: WorkEntry, kinds: readonly WorkKind[], partners: readonly Partner[]): string {
  const kind = kindOf(kinds, entry.kindId)
  const who = entry.partnerId ? `, ${whoName(partners, entry.partnerId)}` : ''
  return `${kind?.name ?? UNKNOWN_KIND}${who}: ${amountText(entry, kind?.unit ?? DEFAULT_UNIT)}`
}

/** Темп одной записи — «12 мин / стр.»; не закончена — null. */
export function entryTempo(entry: WorkEntry, unit: string): string | null {
  if (!isFinished(entry)) return null
  const value = tempo([entry])
  return value === null ? null : tempoText(value, unit)
}

// ─── Итоги ─────────────────────────────────────────────────────────────────

/** Строка темпа: вся пара «вид — человек» или одно значение делящих методик. */
export type PaceGroup = {
  /** «Сложность: новое»; null — темп без деления */
  split: string | null
  line: string
}

/** Итоги вида у одного человека. */
export type PersonPace = {
  partnerId: string
  name: string
  /** законченных записей */
  finished: number
  /** незаконченных: нет объёма или минут */
  open: number
  groups: PaceGroup[]
  /** свои итоги включённых методик */
  reports: { label: string; line: string }[]
}

export type KindPace = {
  kind: WorkKind
  /** люди с записями этого вида: я первым, затем напарники по имени */
  people: PersonPace[]
}

/**
 * Итоги по каждому живому виду и человеку. Включённые делящие методики
 * разводят темп по значениям: записи без значения — своей строкой «нет
 * данных», а не в общий счёт. Выключенные методики не делят и не дают итогов.
 */
export function paceReport(
  kinds: readonly WorkKind[],
  partners: readonly Partner[],
  entries: readonly WorkEntry[],
): KindPace[] {
  const live = liveEntries(entries)
  return liveKinds(kinds).map((kind) => {
    const own = live.filter((entry) => entry.kindId === kind.id)
    const methods = methodsOf(kind)
    const ids = [...new Set(own.map((entry) => entry.partnerId ?? ''))].sort((a, b) => {
      if (a === '' || b === '') return a === '' ? -1 : 1
      return whoName(partners, a).localeCompare(whoName(partners, b), 'ru') || a.localeCompare(b)
    })
    const people = ids.map((partnerId): PersonPace => {
      const mine = own.filter((entry) => (entry.partnerId ?? '') === partnerId)
      const finished = mine.filter(isFinished)
      return {
        partnerId,
        name: whoName(partners, partnerId || undefined),
        finished: finished.length,
        open: mine.length - finished.length,
        groups: splitGroups(finished, methods, kind.unit),
        reports: methods.flatMap((method) => (method.report ? [{ label: method.label, line: method.report(finished) }] : [])),
      }
    })
    return { kind, people }
  })
}

/** Темп по значениям делящих методик; нет делящих — одна строка на всё. */
function splitGroups(finished: readonly Finished[], methods: readonly Method[], unit: string): PaceGroup[] {
  const splitting = methods.filter((method) => method.splitsPace)
  if (splitting.length === 0 || finished.length === 0) return [{ split: null, line: paceLine(finished, unit) }]
  const groups = new Map<string, { values: (number | null)[]; entries: Finished[] }>()
  for (const entry of finished) {
    const values = splitting.map((method) => readMethod(method, entry))
    const key = JSON.stringify(values)
    const group = groups.get(key) ?? { values, entries: [] }
    group.entries.push(entry)
    groups.set(key, group)
  }
  // По значениям; «нет данных» — после всех.
  const rank = (value: number | null) => value ?? Number.POSITIVE_INFINITY
  return [...groups.values()]
    .sort((a, b) => {
      for (let index = 0; index < a.values.length; index++) {
        const diff = rank(a.values[index] ?? null) - rank(b.values[index] ?? null)
        if (diff !== 0 && !Number.isNaN(diff)) return diff
      }
      return 0
    })
    .map((group) => ({
      split: splitting
        .map((method, index) => `${method.label}: ${methodValueText(method, group.values[index] ?? null)}`)
        .join(' · '),
      line: paceLine(group.entries, unit),
    }))
}

// ─── Лента и выгрузка ──────────────────────────────────────────────────────

/** Строка ленты на запись: вид, кто, объём и минуты; ниже — темп и методики. Тап — экран продуктивности. */
export function workFeed(entries: readonly WorkEntry[], kinds: readonly WorkKind[], partners: readonly Partner[]): FeedItem[] {
  return liveEntries(entries).map((entry): FeedItem => {
    const unit = kindOf(kinds, entry.kindId)?.unit ?? DEFAULT_UNIT
    const pace = entryTempo(entry, unit)
    return {
      kind: 'work',
      id: entry.id,
      date: entry.date,
      title: entryTitle(entry, kinds, partners),
      detail: [WORK_LABEL, ...(pace ? [pace] : []), ...methodsText(entry, kinds)].join(' · '),
      link: '/productivity',
    }
  })
}

/**
 * Раздел выгрузки: запись строкой, от старых к новым — день, вид, кто,
 * объём, минуты, темп, методики. Кривая дата — в конце, как лежит.
 */
export function workMarkdown(
  entries: readonly WorkEntry[],
  kinds: readonly WorkKind[],
  partners: readonly Partner[],
  /** За период — по дню работы; кривая дата в период не попадает (Р-79). */
  period: Period | null = null,
): string {
  const shown = liveEntries(entries).filter(
    (entry) => period === null || (isDateStr(entry.date) && inPeriod(entry.date, period)),
  )
  if (shown.length === 0) return 'Записей нет.'
  const dated = shown.filter((entry) => isDateStr(entry.date))
  const crooked = shown.filter((entry) => !isDateStr(entry.date))
  const line = (day: string, entry: WorkEntry) => {
    const unit = kindOf(kinds, entry.kindId)?.unit ?? DEFAULT_UNIT
    const pace = entryTempo(entry, unit)
    const more = [...(pace ? [pace] : []), ...methodsText(entry, kinds)].map(md)
    return `- ${day} — ${md(entryTitle(entry, kinds, partners))}${more.length > 0 ? `; ${more.join('; ')}` : ''}`
  }
  return [
    ...dated.map((entry) => line(formatDate(entry.date), entry)),
    ...crooked.map((entry) => line(`«${md(entry.date)}»`, entry)),
  ].join('\n')
}
