import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createDb } from '../shared/core/db.ts'
import { createImporting } from '../shared/core/importing.ts'
import { createLayout } from '../shared/core/layout.ts'
import { LOCAL_STORES } from '../shared/core/model.ts'
import { config } from './config.ts'
import {
  SCHEMA_VERSION,
  SYNCED_STORES,
  type Note,
  type Partner,
  type Sleep,
  type StoreRecord,
  type SyncedStore,
  type TimeBlock,
  type WorkEntry,
  type WorkKind,
} from './model.ts'

/**
 * Конфиг «Делу Время» для ядра (Р-83, Р-84).
 *
 * Механику ядра проверяют его тесты на подставной «Полке», в CI ядра. Здесь —
 * своё: то, что до перевода проверялось тестами `core/*` на хранилищах
 * «Делу Время» и что лежит на устройствах и в `DeluVremyaData`, — имя базы,
 * хранилища, индексы, раскладка, промпт. И главное для перевода: база,
 * заведённая прежним кодом, открывается ядром с прежними записями (Р-83).
 */

const db = createDb(config)
const layout = createLayout(config)
const importing = createImporting(config)

const AT = '2026-09-09T10:00:00.000Z'

beforeEach(async () => {
  await db.close().catch(() => {})
  globalThis.indexedDB = new IDBFactory()
})

afterEach(async () => {
  await db.close().catch(() => {})
})

function note(id: string, capturedOn: string | null): Note {
  return { id, updatedAt: AT, text: 'Мысль', kind: 'thought', capturedOn, plannedFor: null, status: 'open' }
}

function block(id: string, date: string): TimeBlock {
  return { id, updatedAt: AT, date, categoryId: 'cat:Чтение', minutes: 30 }
}

function data(parts: Partial<{ [S in SyncedStore]: StoreRecord[S][] }>): { [S in SyncedStore]: StoreRecord[S][] } {
  return {
    categories: [],
    presets: [],
    templates: [],
    notes: [],
    time: [],
    reviews: [],
    specials: [],
    sleep: [],
    workKinds: [],
    partners: [],
    work: [],
    ...parts,
  }
}

/** Записи всех видов версии 1 — так лежат на телефоне до обновления. */
function v1Records(): Partial<{ [S in SyncedStore]: StoreRecord[S][] }> {
  return {
    categories: [{ id: 'cat:Чтение', updatedAt: AT, name: 'Чтение', order: 1, kind: 'useful', norm: { minDays: 3 } }],
    presets: [{ id: 'p1', updatedAt: AT, categoryId: 'cat:Чтение', minutes: 30, order: 1 }],
    templates: [{ id: 'tpl1', updatedAt: AT, name: 'Рабочий', items: [{ title: 'Почта', estMin: 20 }], order: 1 }],
    notes: [note('n1', '2026-09-10'), { ...note('n2', null), deleted: true }],
    time: [block('t1', '2026-09-11')],
    reviews: [{ id: 'review:2026-09-07', updatedAt: AT, weekStart: '2026-09-07', doneAt: AT }],
  }
}

const V1_STORES = ['categories', 'presets', 'templates', 'notes', 'time', 'reviews'] as const

/** Хранилища продуктивности — шаг на версию 4 (Р-112). */
const WORK_STORES = ['workKinds', 'partners', 'work'] as const

describe('данные не трогаются переводом', () => {
  it('база называется deluvremya — на общем origin только имя разводит приложения семьи', () => {
    expect(config.dbName).toBe('deluvremya')
  })

  it('шесть хранилищ версии 1 — в замороженной раскладке; особые дни, сон и продуктивность — после них, не в ней', () => {
    expect([...config.stores]).toEqual([...V1_STORES, 'specials', 'sleep', ...WORK_STORES])
    expect([...config.v1Stores]).toEqual([...V1_STORES])
    expect([...SYNCED_STORES]).toEqual([...config.stores])
  })

  it('формат импорта прежний', () => {
    expect(config.importFormat).toBe('deluvremya-import')
  })
})

describe('схема базы', () => {
  it('свежая база доезжает до версии 4 теми же шагами: все хранилища; индексы сверх updatedAt — прежние', async () => {
    await db.ready()
    await db.close()
    const raw = await openRaw()
    try {
      expect(raw.version).toBe(4)
      for (const store of [...SYNCED_STORES, ...LOCAL_STORES]) expect(raw.objectStoreNames.contains(store)).toBe(true)
      const tx = raw.transaction([...SYNCED_STORES], 'readonly')
      const indexes = (store: SyncedStore) => [...tx.objectStore(store).indexNames].sort()
      expect(indexes('notes')).toEqual(['capturedOn', 'plannedFor', 'updatedAt'])
      expect(indexes('time')).toEqual(['date', 'updatedAt'])
      expect(indexes('reviews')).toEqual(['updatedAt', 'weekStart'])
      for (const store of ['categories', 'presets', 'templates', 'specials', 'sleep', ...WORK_STORES] as const) {
        expect(indexes(store)).toEqual(['updatedAt'])
      }
    } finally {
      raw.close()
    }
  })

  it('база, заведённая прежним кодом, открывается с записями, настройкой и очередью отправки', async () => {
    // Ровно так её заводил `createStores` в `core/db.ts` до перевода:
    // на телефоне лежит именно она, и переустанавливать приложение нельзя.
    await legacyBase({ notes: [note('n1', '2026-09-10')], time: [block('t1', '2026-09-11')] })

    await db.ready()
    expect(await db.get('notes', 'n1')).toMatchObject({ text: 'Мысль', capturedOn: '2026-09-10' })
    expect(await db.get('time', 't1')).toMatchObject({ minutes: 30 })
    expect(await db.settings.get('syncRepo')).toBe('me/DeluVremyaData')
    // Неотправленное до обновления уедет первым же проходом.
    expect(await db.listDirty()).toEqual([{ store: 'time', id: 't1', at: AT }])
  })
})

describe('шаги схемы', () => {
  it('три шага: на версии 2, 3 и 4, все только добавляют', () => {
    expect(SCHEMA_VERSION).toBe(4)
    expect(config.schemaVersion).toBe(4)
    expect(config.migrations.map((step) => ({ to: step.to, additive: step.additive }))).toEqual([
      { to: 2, additive: true },
      { to: 3, additive: true },
      { to: 4, additive: true },
    ])
  })
})

describe('миграция на версию 2 — особые дни (Р-91)', () => {
  it('база версии 1 с записями всех видов открывается на текущей версии: записи на месте, хранилища specials и sleep есть', async () => {
    const records = v1Records()
    await legacyBase(records)

    await db.ready()
    await db.close()
    const raw = await openRaw()
    try {
      expect(raw.version).toBe(4)
      for (const store of ['specials', 'sleep', ...WORK_STORES]) {
        expect(raw.objectStoreNames.contains(store)).toBe(true)
        expect([...raw.transaction(store, 'readonly').objectStore(store).indexNames]).toEqual(['updatedAt'])
      }
    } finally {
      raw.close()
    }

    // Каждая запись — как лежала, с надгробиями: без них второе устройство воскресит удалённое.
    for (const store of V1_STORES) {
      expect(await db.getAll(store, { includeDeleted: true })).toEqual(records[store])
    }
    expect(await db.getAll('specials')).toEqual([])
    expect(await db.getAll('sleep')).toEqual([])
    expect(await db.meta.get('schemaVersion')).toBe(4)
    expect(await db.settings.get('syncRepo')).toBe('me/DeluVremyaData')
    expect(await db.listDirty()).toEqual([{ store: 'time', id: 't1', at: AT }])

    // В новое хранилище пишется и читается.
    await db.put('specials', { id: 's1', updatedAt: AT, from: '2026-10-05', to: '2026-10-07', title: 'Поездка' })
    expect(await db.get('specials', 's1')).toMatchObject({ from: '2026-10-05', to: '2026-10-07', title: 'Поездка' })
  })

  it('та же база версии 1 путём ядра — теми же шагами доезжает до текущей версии', async () => {
    const records = v1Records()
    expect(await db.createLegacyBase(1, records)).toEqual([])
    await db.ready()
    for (const store of V1_STORES) {
      expect(await db.getAll(store, { includeDeleted: true })).toEqual(records[store])
    }
    expect(await db.getAll('specials')).toEqual([])
  })

  it('слепок версии 1 принимается: особых дней в нём нет — хранилище пустое', async () => {
    const snapshot = db.parseSnapshot(
      JSON.stringify({ schemaVersion: 1, exportedAt: AT, data: { notes: [note('n1', '2026-09-10')] } }),
    )
    expect(snapshot.data.specials).toEqual([])
    expect(() => db.checkSnapshotVersion(1)).not.toThrow()
    expect(await db.importAll(snapshot)).toBe(1)
    expect(await db.get('notes', 'n1')).toMatchObject({ text: 'Мысль' })
  })

  it('слепок с особыми днями — туда и обратно', async () => {
    await db.put('specials', { id: 's1', updatedAt: AT, from: '2026-10-05', to: '2026-10-07' })
    const snapshot = await db.exportAll()
    expect(snapshot.schemaVersion).toBe(4)
    expect(snapshot.data.specials).toMatchObject([{ id: 's1', from: '2026-10-05', to: '2026-10-07' }])
  })
})

describe('миграция на версию 3 — распорядок и сон (Р-94)', () => {
  const ROUTINE: Sleep = { id: 'routine:2026-10-06', updatedAt: AT, since: '2026-10-06', wake: '07:30', bed: '00:30' }

  it('база версии 2 с записями всех видов открывается на текущей версии: записи на месте, хранилище sleep есть', async () => {
    const records = { ...v1Records(), specials: [{ id: 's1', updatedAt: AT, from: '2026-10-05', to: '2026-10-07', title: 'Поездка' }] }
    await legacyBase(records, 2)

    await db.ready()
    await db.close()
    const raw = await openRaw()
    try {
      expect(raw.version).toBe(4)
      expect(raw.objectStoreNames.contains('sleep')).toBe(true)
      expect([...raw.transaction('sleep', 'readonly').objectStore('sleep').indexNames]).toEqual(['updatedAt'])
    } finally {
      raw.close()
    }

    for (const store of [...V1_STORES, 'specials'] as const) {
      expect(await db.getAll(store, { includeDeleted: true })).toEqual(records[store])
    }
    expect(await db.getAll('sleep')).toEqual([])
    expect(await db.meta.get('schemaVersion')).toBe(4)
    expect(await db.settings.get('syncRepo')).toBe('me/DeluVremyaData')
    expect(await db.listDirty()).toEqual([{ store: 'time', id: 't1', at: AT }])

    // В новое хранилище пишется и читается.
    await db.put('sleep', ROUTINE)
    expect(await db.get('sleep', ROUTINE.id)).toMatchObject({ since: '2026-10-06', wake: '07:30', bed: '00:30' })
  })

  it('слепок версии 2 принимается: распорядка в нём нет — хранилище пустое', async () => {
    const snapshot = db.parseSnapshot(
      JSON.stringify({
        schemaVersion: 2,
        exportedAt: AT,
        data: { specials: [{ id: 's1', updatedAt: AT, from: '2026-10-05', to: '2026-10-07' }] },
      }),
    )
    expect(snapshot.data.sleep).toEqual([])
    expect(() => db.checkSnapshotVersion(2)).not.toThrow()
    expect(await db.importAll(snapshot)).toBe(1)
    expect(await db.get('specials', 's1')).toMatchObject({ from: '2026-10-05' })
  })

  it('слепок с распорядком и отметкой — туда и обратно', async () => {
    const mark: Sleep = { id: 'sleep:2026-10-07', updatedAt: AT, day: '2026-10-07', wake: '09:00', bed: '01:00' }
    await db.putMany('sleep', [ROUTINE, mark])
    const snapshot = await db.exportAll()
    expect(snapshot.schemaVersion).toBe(4)
    expect(snapshot.data.sleep).toMatchObject([
      { id: 'routine:2026-10-06', since: '2026-10-06', wake: '07:30', bed: '00:30' },
      { id: 'sleep:2026-10-07', day: '2026-10-07', wake: '09:00', bed: '01:00' },
    ])

    // Другое устройство: чистая база, та же копия.
    await db.close()
    globalThis.indexedDB = new IDBFactory()
    expect(await db.importAll(db.parseSnapshot(JSON.stringify(snapshot)))).toBe(2)
    expect(await db.get('sleep', 'routine:2026-10-06')).toMatchObject({ wake: '07:30', bed: '00:30' })
  })

  it('два устройства — одна дата: одна запись по id из даты, побеждает поздняя правка', async () => {
    // Телефон сохранил распорядок утром, компьютер — тот же день позже.
    await db.put('sleep', { ...ROUTINE, wake: '07:00', bed: '23:00' })
    const later: Sleep = { ...ROUTINE, updatedAt: '2999-01-01T00:00:00.000Z', wake: '06:30', bed: '00:00' }
    expect(await db.merge('sleep', [later], 'remote')).toBe(1)
    expect(await db.getAll('sleep')).toEqual([later])

    // Пришедшая с опозданием старая правка не побеждает.
    expect(await db.merge('sleep', [{ ...ROUTINE, updatedAt: AT }], 'remote')).toBe(0)
    expect(await db.getAll('sleep')).toEqual([later])
  })
})

describe('миграция на версию 4 — продуктивность (Р-112)', () => {
  const KIND: WorkKind = { id: 'k1', updatedAt: AT, name: 'Статья', unit: 'знаков', order: 0, methods: ['forecast'] }
  const PARTNER: Partner = { id: 'p1', updatedAt: AT, name: 'Аня' }
  const ENTRY: WorkEntry = {
    id: 'w1',
    updatedAt: AT,
    date: '2026-10-16',
    kindId: 'k1',
    partnerId: 'p1',
    amount: 3000,
    minutes: 90,
    methods: { forecast: 80 },
  }

  it('база версии 3 с записями всех видов открывается на версии 4: записи на месте, три новых хранилища есть', async () => {
    const records = {
      ...v1Records(),
      specials: [{ id: 's1', updatedAt: AT, from: '2026-10-05', to: '2026-10-07', title: 'Поездка' }],
      sleep: [{ id: 'routine:2026-10-06', updatedAt: AT, since: '2026-10-06', wake: '07:30', bed: '00:30' }],
    }
    await legacyBase(records, 3)

    await db.ready()
    await db.close()
    const raw = await openRaw()
    try {
      expect(raw.version).toBe(4)
      for (const store of WORK_STORES) {
        expect(raw.objectStoreNames.contains(store)).toBe(true)
        expect([...raw.transaction(store, 'readonly').objectStore(store).indexNames]).toEqual(['updatedAt'])
      }
    } finally {
      raw.close()
    }

    for (const store of [...V1_STORES, 'specials', 'sleep'] as const) {
      expect(await db.getAll(store, { includeDeleted: true })).toEqual(records[store])
    }
    for (const store of WORK_STORES) expect(await db.getAll(store)).toEqual([])
    expect(await db.meta.get('schemaVersion')).toBe(4)
    expect(await db.settings.get('syncRepo')).toBe('me/DeluVremyaData')
    expect(await db.listDirty()).toEqual([{ store: 'time', id: 't1', at: AT }])

    // В новые хранилища пишется и читается.
    await db.put('work', ENTRY)
    expect(await db.get('work', 'w1')).toMatchObject({ amount: 3000, minutes: 90, methods: { forecast: 80 } })
  })

  it('слепок версии 3 принимается: продуктивности в нём нет — хранилища пустые', async () => {
    const snapshot = db.parseSnapshot(
      JSON.stringify({ schemaVersion: 3, exportedAt: AT, data: { notes: [note('n1', '2026-09-10')] } }),
    )
    expect(snapshot.data.work).toEqual([])
    expect(snapshot.data.workKinds).toEqual([])
    expect(() => db.checkSnapshotVersion(3)).not.toThrow()
    expect(await db.importAll(snapshot)).toBe(1)
  })

  it('второе устройство: записи, виды, напарники и включённые методики приезжают', async () => {
    await db.put('workKinds', KIND)
    await db.put('partners', PARTNER)
    await db.put('work', ENTRY)
    const snapshot = await db.exportAll()
    expect(snapshot.schemaVersion).toBe(4)

    await db.close()
    globalThis.indexedDB = new IDBFactory()
    expect(await db.importAll(db.parseSnapshot(JSON.stringify(snapshot)))).toBe(3)
    expect(await db.get('workKinds', 'k1')).toMatchObject({ name: 'Статья', unit: 'знаков', methods: ['forecast'] })
    expect(await db.get('partners', 'p1')).toMatchObject({ name: 'Аня' })
    expect(await db.get('work', 'w1')).toMatchObject({ partnerId: 'p1', methods: { forecast: 80 } })

    // Слияние — по записи: поздняя правка вида побеждает.
    const later: WorkKind = { ...KIND, updatedAt: '2999-01-01T00:00:00.000Z', methods: ['difficulty', 'forecast'] }
    expect(await db.merge('workKinds', [later], 'remote')).toBe(1)
    expect(await db.get('workKinds', 'k1')).toEqual(later)
  })

  it('раскладка: виды и напарники — одним файлом, записи — по месяцу дня работы', () => {
    const files = layout.buildFiles(data({ workKinds: [KIND], partners: [PARTNER], work: [ENTRY] }))
    const paths = files.map((file) => file.path)
    expect(paths).toContain('work-kinds.json')
    expect(paths).toContain('partners.json')
    expect(paths).toContain('work/2026-10.json')
    expect(files.find((file) => file.path === 'work/2026-10.json')?.content).toContain('"forecast": 80')
  })
})

describe('раскладка репозитория данных', () => {
  it('справочники, обзоры, особые дни и сон — одним файлом, заметки и учёт — по месяцам', () => {
    const paths = layout
      .buildFiles(data({ notes: [note('a', '2026-01-31')], time: [block('b', '2026-02-01')] }))
      .map((file) => file.path)
    expect(paths).toEqual([
      'categories.json',
      'meta.json',
      'notes/2026-01.json',
      'partners.json',
      'presets.json',
      'reviews.json',
      'sleep.json',
      'specials.json',
      'templates.json',
      'time/2026-02.json',
      'work-kinds.json',
    ])
  })

  it('особые дни уезжают в specials.json; meta.json — версия 4', () => {
    const trip = { id: 's1', updatedAt: AT, from: '2026-10-05', to: '2026-10-07', title: 'Поездка в Казань' }
    const files = layout.buildFiles(data({ specials: [trip] }))
    expect(files.find((file) => file.path === 'specials.json')?.content).toContain('Поездка в Казань')
    expect(JSON.parse(files.find((file) => file.path === 'meta.json')?.content ?? '{}')).toEqual({
      app: 'deluvremya',
      schemaVersion: 4,
    })
  })

  it('распорядок и отметки сна уезжают в sleep.json — Р-94', () => {
    const routine: Sleep = { id: 'routine:2026-10-06', updatedAt: AT, since: '2026-10-06', wake: '07:30', bed: '00:30' }
    const content = layout.buildFiles(data({ sleep: [routine] })).find((file) => file.path === 'sleep.json')?.content
    expect(content).toContain('routine:2026-10-06')
    expect(content).toContain('00:30')
  })

  it('заметка — по дню записи; без даты и с испорченной датой — в undated, не пропадает (Р-08)', () => {
    const paths = layout
      .buildFiles(data({ notes: [note('a', null), note('b', '2026-02-30')], time: [block('c', 'вчера')] }))
      .map((file) => file.path)
    expect(paths).toContain('notes/undated.json')
    expect(paths).toContain('time/undated.json')
  })

  it('README называет каждый файл раскладки', () => {
    const text = layout.readmeFile().content
    for (const path of [
      'categories.json',
      'presets.json',
      'templates.json',
      'notes/ГГГГ-ММ.json',
      'time/ГГГГ-ММ.json',
      'reviews.json',
      'specials.json',
      'sleep.json',
      'work-kinds.json',
      'partners.json',
      'work/ГГГГ-ММ.json',
    ]) {
      expect(text).toContain(`\`${path}\``)
    }
    expect(text).toContain('учёт времени, план дня, заметки и обзоры недели')
  })
})

describe('промпт импорта', () => {
  it('свои правила — первыми, общие ядра — следом, нумерация сплошная', () => {
    const prompt = importing.buildPrompt([], '2026-09-24')
    expect(prompt).toContain('приложение «Делу Время»')
    expect(prompt).toContain('таблицы учёта времени, заметки или скриншоты из других сервисов, планы своими словами')
    expect(prompt).toContain('2. Даты — ГГГГ-ММ-ДД.')
    expect(prompt).toContain('пиши ГГГГ-ММ, без выдуманного числа')
    expect(prompt).toContain('3. Время — в минутах')
    expect(prompt).toContain('5. Разделы, для которых данных нет, не пиши.')
    expect(prompt).toContain('7. После JSON')
  })
})

function openRaw(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('deluvremya')
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

const LEGACY_INDEXES: Partial<Record<SyncedStore, readonly string[]>> = {
  categories: [],
  presets: [],
  templates: [],
  notes: ['capturedOn', 'plannedFor'],
  time: ['date'],
  reviews: ['weekStart'],
}

/**
 * База прежней версии — так она лежит на телефоне до обновления. Версия 1 —
 * как её заводил `createStores` до перевода; версия 2 — та же плюс `specials`
 * с индексом `updatedAt`, как её оставил шаг на версию 2; версия 3 — плюс
 * `sleep` так же.
 */
function legacyBase(records: Partial<{ [S in SyncedStore]: StoreRecord[S][] }>, version: 1 | 2 | 3 = 1): Promise<void> {
  const stores: SyncedStore[] =
    version === 1 ? [...V1_STORES] : version === 2 ? [...V1_STORES, 'specials'] : [...V1_STORES, 'specials', 'sleep']
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('deluvremya', version)
    request.onupgradeneeded = () => {
      const database = request.result
      for (const store of stores) {
        const created = database.createObjectStore(store, { keyPath: 'id' })
        created.createIndex('updatedAt', 'updatedAt')
        for (const field of LEGACY_INDEXES[store] ?? []) created.createIndex(field, field)
      }
      database.createObjectStore('meta', { keyPath: 'key' })
      database.createObjectStore('settings', { keyPath: 'key' })
      database.createObjectStore('dirty', { keyPath: ['store', 'id'] })
    }
    request.onsuccess = () => {
      const database = request.result
      const tx = database.transaction([...stores, 'meta', 'settings', 'dirty'], 'readwrite')
      for (const store of stores) {
        for (const record of records[store] ?? []) tx.objectStore(store).put(record)
      }
      tx.objectStore('meta').put({ key: 'schemaVersion', value: version })
      tx.objectStore('settings').put({ key: 'syncRepo', value: 'me/DeluVremyaData' })
      tx.objectStore('dirty').put({ store: 'time', id: 't1', at: AT })
      tx.oncomplete = () => {
        database.close()
        resolve()
      }
      tx.onerror = () => reject(tx.error)
    }
    request.onerror = () => reject(request.error)
  })
}
