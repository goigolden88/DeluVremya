/**
 * Реестр видов записей (02-Код, «Реестр видов записей»).
 *
 * Таблица, а не механизм: на каждый вид записи — подпись, строки ленты,
 * раздел выгрузки в markdown и, где есть, раздел импорта. Сами функции живут
 * в модулях, здесь они только сведены. Тип `{ [K in RecordKind]: … }`
 * проверяется компилятором на полноту — новый вид в модели не соберётся,
 * пока здесь нет его строки.
 *
 * Рос по этапам (Р-23): с Этапа 1 — подпись и импорт, с Этапа 6 — лента
 * и markdown (Р-63). Импортируются заметки и учёт времени; обзор недели,
 * особые дни (Р-91) и продуктивность (Р-112) — нет. Строки обзора — из `screens/reviewFeed.ts`:
 * обзор не модуль (Р-60).
 *
 * Чего здесь нет намеренно: маршрутов, вкладок и блоков «Сегодня» —
 * это продуктовые решения, из списка они не выводятся.
 *
 * Одно из немногих мест, которые знают все модули разом, — вместе
 * с `app.tsx`, `notify.ts` и `screens/`. Модули друг про друга не знают.
 */

import type { Snapshot } from './shared/core/db.ts'
import { formatDate, type DateStr, type Period } from './shared/core/dates.ts'
import type { FeedItem } from './shared/core/feed.ts'
import { mergeResults, type ImportContext, type ImportPlan, type ImportSpec } from './shared/core/importing.ts'
import { importing } from './app/core.ts'
import type { RecordKind, StoreRecord } from './app/model.ts'
import { noteFeed, noteMarkdown } from './modules/notes/feed.ts'
import { importNotes, notesImportSpec, notesPromptSpec } from './modules/notes/import.ts'
import { timeFeed, timeMarkdown } from './modules/time/feed.ts'
import { importTime, timeImportSpec } from './modules/time/import.ts'
import { SPECIAL_LABEL, specialFeed, specialMarkdown } from './modules/time/specials.ts'
import { WORK_LABEL, workFeed, workMarkdown } from './modules/productivity/work.ts'
import { observedIds } from './screens/review.ts'
import { reviewFeed, reviewMarkdown } from './screens/reviewFeed.ts'

/**
 * Все синхронизируемые хранилища, вместе с надгробиями. Надгробия нужны
 * справочникам: по ним видно, какие id заняты, и у блока удалённой
 * категории остаётся имя. Сами записи без надгробий отбирают модули.
 */
export type Data = Snapshot<StoreRecord>['data']

/** План импорта «Делу Время»: записи — его хранилищ. */
export type Plan = ImportPlan<StoreRecord>

type ImportEntry = {
  spec: ImportSpec
  /** Описание раздела, в котором нужен сегодняшний день; нет — `spec` (Р-147). */
  specOn?: (day: DateStr) => ImportSpec
  run: (raw: unknown, data: Data, ctx: ImportContext) => Plan
}

type KindEntry = {
  /** Подпись вида: чип ленты, заголовок раздела выгрузки. */
  label: string
  /** Строки ленты, без порядка: порядок — дело `shared/core/feed.ts`. */
  feed: (data: Data, day: DateStr) => FeedItem[]
  /**
   * Раздел выгрузки без заголовка: заголовок — подпись вида. `period` — вид
   * отбирает свои записи по своей дате; null — за всё время (Р-79).
   */
  markdown: (data: Data, day: DateStr, period: Period | null) => string
  /** Раздел импорта записей. Нет — вид не импортируется. */
  import?: ImportEntry
}

export const KINDS: { readonly [K in RecordKind]: KindEntry } = {
  note: {
    label: 'Заметки и план',
    // Наблюдение недели карточку на «Заметках» не открывает: в неразобранном его нет (Р-106).
    feed: (data) => noteFeed(data.notes, observedIds(data.reviews)),
    markdown: (data, _day, period) => noteMarkdown(data.notes, period),
    import: { spec: notesImportSpec, specOn: notesPromptSpec, run: importNotes },
  },
  time: {
    label: 'Учёт времени',
    feed: (data) => timeFeed(data.time, data.categories),
    markdown: (data, day, period) => timeMarkdown(data.time, data.categories, day, period),
    import: { spec: timeImportSpec, run: importTime },
  },
  review: {
    label: 'Обзоры недели',
    feed: (data) => reviewFeed(data.reviews, data.notes),
    markdown: (data, _day, period) => reviewMarkdown(data.reviews, data.notes, period),
  },
  // Особые дни (Р-91): импорта нет — отмечают на «Учёте».
  special: {
    label: SPECIAL_LABEL,
    feed: (data) => specialFeed(data.specials),
    markdown: (data, _day, period) => specialMarkdown(data.specials, period),
  },
  // Продуктивность (Р-112): импорта нет — записывают на своём экране.
  work: {
    label: WORK_LABEL,
    feed: (data) => workFeed(data.work, data.workKinds, data.partners),
    markdown: (data, _day, period) => workMarkdown(data.work, data.workKinds, data.partners, period),
  },
}

/** Порядок видов на экране, в промпте и в выгрузке — порядок строк таблицы. */
export const KIND_ORDER = Object.keys(KINDS) as RecordKind[]

/**
 * Подпись вида по строке ленты. Лента ядра держит `kind` строкой — вид любого
 * приложения семьи; незнакомый вид подписывается как есть.
 */
export function kindLabel(kind: string): string {
  const known = KIND_ORDER.find((each) => each === kind)
  return known ? KINDS[known].label : kind
}

/** Все строки ленты, без порядка: порядок — дело `shared/core/feed.ts`. */
export function feedItems(data: Data, day: DateStr): FeedItem[] {
  return KIND_ORDER.flatMap((kind) => KINDS[kind].feed(data, day))
}

/** Что выгружать (Р-79): разделы и период с названием для шапки. Не задано — всё и за всё время. */
export type MarkdownChoice = {
  kinds?: readonly RecordKind[]
  span?: { period: Period; label: string } | null
}

/**
 * Выгрузка в markdown одним файлом: раздел на вид записи (Р-63), разделы
 * и период — на выбор (Р-79).
 *
 * Читать глазами, а не переносить: обратно файл не загружается, для
 * переноса — копия в JSON из тех же «Настроек».
 */
export function markdownExport(data: Data, day: DateStr, choice: MarkdownChoice = {}): string {
  const kinds = KIND_ORDER.filter((kind) => (choice.kinds ?? KIND_ORDER).includes(kind))
  const span = choice.span ?? null
  const head = [
    '# Делу Время',
    '',
    `Выгрузка от ${formatDate(day)}. Для чтения: обратно в приложение этот файл не загружается,`,
    'для переноса данных есть копия в JSON — «Настройки» → «Экспорт и импорт».',
  ]
  // Что выгружено — в шапке: выборка не прячет записи молча (Р-79).
  if (kinds.length < KIND_ORDER.length) head.push('', `Разделы: ${kinds.map((kind) => KINDS[kind].label).join(', ')}.`)
  if (span) head.push('', `Период: ${span.label}. Записи без даты — только в выгрузке за всё время.`)
  const sections = kinds.map(
    (kind) => `## ${KINDS[kind].label}\n\n${KINDS[kind].markdown(data, day, span?.period ?? null)}`,
  )
  return `${[head.join('\n'), ...sections].join('\n\n')}\n`
}

/** Разделы импорта в порядке таблицы. */
function importEntries(): ImportEntry[] {
  return KIND_ORDER.flatMap((kind) => {
    const entry = KINDS[kind].import
    return entry ? [entry] : []
  })
}

/**
 * План импорта записей: что добавится, что уже есть, что не разобрано.
 * В базу не пишет — сначала сводка, запись только по кнопке.
 * Кидает, если файл не тот вовсе.
 */
export function planImport(text: string, data: Data, ctx: ImportContext): Plan {
  const sections = importing.readImportFile(text)
  const bySection = new Map(importEntries().map((entry) => [entry.spec.section, entry]))

  const results = Object.entries(sections).map(([section, raw]): Plan => {
    const entry = bySection.get(section)
    if (entry) return entry.run(raw, data, ctx)
    return {
      writes: {},
      added: [],
      skipped: 0,
      issues: [{ section, title: `раздел «${section}»`, reason: 'такого раздела нет — пропущен целиком' }],
    }
  })
  return mergeResults(results)
}

/** Промпт для ИИ — из описаний всех разделов, в порядке таблицы. */
export function importPrompt(day: DateStr): string {
  return importing.buildPrompt(
    importEntries().map((entry) => entry.specOn?.(day) ?? entry.spec),
    day,
  )
}
