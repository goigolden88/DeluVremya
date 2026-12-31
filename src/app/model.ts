/**
 * Модель данных.
 *
 * Источник истины — docs/02-Архитектура.md, раздел «Модель данных».
 * Имена полей и опциональность взяты оттуда дословно. Если модель меняется,
 * сначала правится документ, потом этот файл, а не наоборот.
 *
 * Приложение целиком — типы записей, хранилища, версия схемы и миграции
 * (Р-83). Договор семьи — `Base`, `Migration` и механика миграций — в ядре,
 * `shared/core/model.ts`; ядро получает всё это конфигом из `app/config.ts`.
 */

import type { Base, Migration } from '../shared/core/model.ts'

/**
 * Версия схемы. Растёт с каждым шагом в `migrations` — и с добавлением
 * хранилища тоже: IndexedDB заводит хранилище только при смене версии.
 */
export const SCHEMA_VERSION = 4

// ─── Справочники ───────────────────────────────────────────────────────────

/** Категория учёта времени: Зарядка, Шахматы, Чтение, Ютуб, Прогулка, Прочее… */
export type Category = Base & {
  name: string
  /** порядок на экране дня и в сводках */
  order: number
  /** признак для обзора недели, не для дневного экрана (Р-05) */
  kind: 'useful' | 'neutral' | 'idle'
  archived?: boolean
  /** группа: кнопки и строки итогов по группам (Р-81) */
  group?: string
  /** у надгробия: куда перенесены её блоки (Р-22, Р-29) */
  movedTo?: string
  /** норма недели (Р-45); все правила необязательны */
  norm?: {
    /** дней с блоком — не меньше */
    minDays?: number
    /** минут — не меньше */
    minMinutes?: number
    /** минут — не больше */
    maxMinutes?: number
    /** YYYY-MM-DD, с какого дня считается история (Р-53, Р-56) */
    since?: string
  }
}

/** Пресет — кнопка «Чтение +30». Заводится с экрана категории. */
export type Preset = Base & {
  categoryId: string
  minutes: number
  order: number
}

/** Шаблон дня: «рабочий», «выходной». Порождает записи плана на конкретный день. */
export type DayTemplate = Base & {
  name: string
  items: { title: string; estMin?: number; main?: boolean }[]
  order: number
}

// ─── Записи ────────────────────────────────────────────────────────────────

/** Одна сущность на входящее, дело, наблюдение, замысел и пункт плана дня (Р-12, Р-31). */
export type Note = Base & {
  text: string
  /** Не выбран при захвате — 'task' (Р-13). */
  kind: NoteKind
  /** YYYY-MM-DD, когда записана; null → дата неизвестна (Р-08) */
  capturedOn: string | null
  /** YYYY-MM-DD, на какой день поставлена; null → лежит во входящих */
  plannedFor: string | null
  /**
   * YYYY-MM-DD, последний день периода, позже `plannedFor`: дело стоит в плане
   * каждого дня периода, пока не сделано (Р-101). Нет — дело на один день.
   */
  plannedTo?: string
  /** главное дело того дня, на который поставлена */
  main?: boolean
  /** место пункта в своём дне; нет — после упорядоченных, по id (Р-75) */
  order?: number
  /** оценка длительности, для реализма плана */
  estMin?: number
  /** `"ЧЧ:ММ"`, в какой час напомнить о деле в его день; у образца повтора — в каждый его день (Р-154) */
  remindAt?: string
  status: NoteStatus
  /** YYYY-MM-DD, когда выполнено */
  doneOn?: string
  /**
   * Связи с другими записями: `note:<id>` — замысел, к которому относится дело (Р-31);
   * `repeat:<id>` — повтор, из которого встал пункт дня (Р-107);
   * `next:<id>` — у замысла: дело, выбранное «дальше», одно (Р-139);
   * `list:<id>` — список, в котором стоит дело, один (Р-141);
   * `was:<id>` — список, из которого сделанное убрали, вместо `list:` (Р-142);
   * `trip:<id>` — у дела «весь список — в план»: какой это список (Р-142).
   */
  refs?: string[]
  /**
   * Список — «Покупки», «Дом» (Р-141): `kind: 'goal'` и `status: 'dropped'` — для сборок,
   * которые о списках не знают; новая на статус не смотрит. Узнаётся через `isList`.
   */
  list?: true
  /**
   * Правило повтора — у дела-образца (Р-107). Образец не в плане и не в неразобранном:
   * пункты дней — обычные дела, их id — `<id образца>:<день>`.
   */
  repeat?: NoteRepeat
}

/** Дело, мысль (она же наблюдение), замысел (Р-31). */
export type NoteKind = 'task' | 'thought' | 'goal'
export type NoteStatus = 'open' | 'done' | 'someday' | 'dropped'

/** Правило повтора дела (Р-107): с какого дня, как часто, до какого — по желанию. */
export type NoteRepeat = {
  /** YYYY-MM-DD, первый день повтора */
  from: string
  /** YYYY-MM-DD, последний день, включительно; нет — без конца */
  until?: string
  /** каждые N дней, неделя по дням недели, месяц по числу */
  every: 'days' | 'week' | 'month'
  /** каждые сколько дней — у `days` */
  step?: number
  /** дни недели, 1 — понедельник … 7 — воскресенье, — у `week` */
  weekdays?: number[]
  /** число месяца 1–31 — у `month`; в коротком месяце — последний день */
  monthDay?: number
}

/** Блок учтённого времени. */
export type TimeBlock = Base & {
  /** YYYY-MM-DD, дата события, не дата ввода */
  date: string
  categoryId: string
  minutes: number
  /** фоновая активность: покер под ютуб */
  bgCategoryId?: string
  note?: string
  refs?: string[]
}

/** Проведённый обзор недели. */
export type Review = Base & {
  /** YYYY-MM-DD, понедельник недели */
  weekStart: string
  /** ISO 8601, когда обзор провели */
  doneAt: string
  note?: string
  refs?: string[]
}

/**
 * Особые дни — поездка, поход: период, когда обычный учёт времени не имеет
 * смысла (Р-91). Периоды не пересекаются; один день — `from` = `to`.
 */
export type SpecialDays = Base & {
  /** YYYY-MM-DD, первый особый день */
  from: string
  /** YYYY-MM-DD, последний, включительно */
  to: string
  /** «Поездка в Казань»; нет — подпись «Особые дни» */
  title?: string
}

/**
 * Распорядок и сон (Р-94): подъём и отбой, время — `"ЧЧ:ММ"`. Без `day` —
 * распорядок, действует с дня `since` до следующего распорядка, id —
 * `routine:<since>`; с `day` — отметка одного дня, id — `sleep:<day>`.
 * Отбой не позже подъёма по часам — после полуночи.
 */
export type Sleep = Base & {
  /** YYYY-MM-DD, с какого дня действует распорядок */
  since?: string
  /** YYYY-MM-DD, день отметки */
  day?: string
  /** подъём, `"ЧЧ:ММ"` */
  wake: string
  /** отбой, `"ЧЧ:ММ"` */
  bed: string
}

// ─── Продуктивность (Р-112) ────────────────────────────────────────────────

/** Вид работы: «Статья» в знаках, «Чтение» в страницах. */
export type WorkKind = Base & {
  name: string
  /** единица объёма: «стр.», «знаков», «шт.» — подставляется в запись */
  unit: string
  /** порядок на экране «Продуктивность» */
  order: number
  /**
   * Включённые методики — id строк таблицы `modules/productivity/methods.ts`.
   * Выключение убирает id отсюда; значения в записях остаются.
   */
  methods?: string[]
}

/** Напарник — только имя в справочнике: доступа к приложению нет, учёт ведёт владелец. */
export type Partner = Base & {
  name: string
}

/** Запись продуктивности: что сделано, кем, сколько и за сколько минут. */
export type WorkEntry = Base & {
  /** YYYY-MM-DD, день работы */
  date: string
  /** id вида работы */
  kindId: string
  /** id напарника; нет — я */
  partnerId?: string
  /** объём в единицах вида; нет — работа не закончена */
  amount?: number
  /** сколько минут ушло; нет — работа не закончена */
  minutes?: number
  /**
   * Значения методик по id методики: `{ difficulty: 2, forecast: 90 }`.
   * Схемой не проверяются — читает сама методика; нет ключа — «нет данных».
   */
  methods?: { [id: string]: unknown }
}

/**
 * Вид записи. Пять значений — ровно то, что описано выше; распорядок
 * и сон (Р-94) — не вид: в ленте и выгрузке markdown их нет. Виды работ
 * и напарники — справочники, не виды записи.
 */
export type RecordKind = 'note' | 'time' | 'review' | 'special' | 'work'

// ─── Хранилища ─────────────────────────────────────────────────────────────

/**
 * Хранилища, которые уезжают в синхронизацию. Имена совпадают с раскладкой
 * в репозитории данных (02-Хранение, «Локальное хранилище»).
 * Менять имена нельзя — они в базе на устройстве. Порядок — тот, в котором
 * пишут импорт и слепок: справочники раньше записей, что на них ссылаются.
 * Локальные `meta`, `settings`, `dirty` — ядра, одинаковы у всей семьи.
 */
export const SYNCED_STORES = [
  'categories',
  'presets',
  'templates',
  'notes',
  'time',
  'reviews',
  'specials',
  'sleep',
  'workKinds',
  'partners',
  'work',
] as const

export type SyncedStore = (typeof SYNCED_STORES)[number]

/**
 * Что лежит в каком хранилище. Позволяет db.get('notes') возвращать Note;
 * это и есть таблица `R` для `AppConfig<R>` ядра.
 */
export type StoreRecord = {
  categories: Category
  presets: Preset
  templates: DayTemplate
  notes: Note
  time: TimeBlock
  reviews: Review
  specials: SpecialDays
  sleep: Sleep
  workKinds: WorkKind
  partners: Partner
  work: WorkEntry
}

/** Любая синхронизируемая запись. */
export type AnyRecord = StoreRecord[SyncedStore]

/**
 * Где лежат записи человека — по ним первый запуск отличается от установленной
 * копии. Справочники не в счёт: категории заводятся сами при первом запуске
 * (Этап 1), пресеты и шаблоны дня — только вслед за записями.
 */
export const OWN_STORES = ['notes', 'time', 'reviews', 'work'] as const satisfies readonly SyncedStore[]

// ─── Миграции ──────────────────────────────────────────────────────────────

/**
 * Шаги схемы. Реестр заведён пустым с первого дня: на версии 1 мигрировать
 * нечего. Шаг сам создаёт своё хранилище и его индексы — `v1Stores`
 * в `app/config.ts` после первого релиза заморожен. Что такое шаг и как он
 * применяется — `Migration` ядра.
 */
export const migrations: Migration[] = [
  {
    to: 2,
    note: 'хранилище specials — особые дни (Р-91)',
    // Только новое хранилище: прежние записи не трогаются, и слепок
    // версии 1 принимается как есть.
    additive: true,
    run: (database) => {
      const specials = database.createObjectStore('specials', { keyPath: 'id' })
      specials.createIndex('updatedAt', 'updatedAt') // нужен слиянию
    },
  },
  {
    to: 3,
    note: 'хранилище sleep — распорядок и сон (Р-94)',
    // Так же только новое хранилище: слепки версий 1 и 2 принимаются как есть.
    additive: true,
    run: (database) => {
      const sleep = database.createObjectStore('sleep', { keyPath: 'id' })
      sleep.createIndex('updatedAt', 'updatedAt') // нужен слиянию
    },
  },
  {
    to: 4,
    note: 'хранилища workKinds, partners, work — продуктивность (Р-112)',
    // Только новые хранилища: прежние записи не трогаются, слепки версий 1–3
    // принимаются как есть.
    additive: true,
    run: (database) => {
      for (const name of ['workKinds', 'partners', 'work']) {
        const store = database.createObjectStore(name, { keyPath: 'id' })
        store.createIndex('updatedAt', 'updatedAt') // нужен слиянию
      }
    },
  },
]
