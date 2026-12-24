/**
 * Методики продуктивности (Р-112) — подключаемые оси учёта, таблицей,
 * по образцу `registry.ts`.
 *
 * Строка таблицы — методика: id, подпись, что даёт, поле формы записи
 * и, где есть, свои итоги. Включается методика по виду работы
 * (`WorkKind.methods`); значение лежит в записи под её id
 * (`WorkEntry.methods[id]`), и новая методика — новая строка здесь,
 * без новой схемы. Значения схемой ядра не проверяются — только `readMethod`
 * по полю методики: кривое и отсутствующее — «нет данных», а не ноль.
 *
 * Чистые функции, без React и без базы.
 */

import type { WorkEntry, WorkKind } from '../../app/model.ts'
import { byLast, byPrevious, byTime, minutesText, typedNumber, windows, type Finished } from './pace.ts'

/** Поле методики в форме записи. Значение — всегда одно число. */
export type MethodField =
  | {
      type: 'choice'
      label: string
      /** варианты по порядку; `value` — то, что лежит в записи */
      options: readonly { value: number; label: string }[]
    }
  | {
      type: 'minutes'
      label: string
      /** подсказка под полем */
      hint: string
    }

export type Method = {
  id: string
  /** подпись: переключатель вида, итоги, справка */
  label: string
  /** что даёт — одной фразой, у переключателя и в справке */
  about: string
  field: MethodField
  /**
   * Делит темп: сравниваются только записи с одним значением методики,
   * у каждого значения — своя строка темпа.
   */
  splitsPace: boolean
  /** Только у делящих: основание прогноза, посчитанного без деления (Р-124). */
  undivided?: string
  /**
   * Свои итоги по законченным записям одного вида и человека — строкой
   * с основанием. Нет — итогов, кроме деления темпа, у методики нет.
   */
  report?: (entries: readonly Finished[]) => string
}

/** Подпись значения, которого нет в записи: завели до включения методики. */
export const NO_DATA = 'нет данных'

/** Сложность: темп сравнивается только между записями одной сложности. */
const DIFFICULTY: Method = {
  id: 'difficulty',
  label: 'Сложность',
  about: 'у записи — знакомое, частично новое или новое; темп сравнивается только внутри одной сложности',
  field: {
    type: 'choice',
    label: 'Сложность',
    options: [
      { value: 1, label: 'знакомое' },
      { value: 2, label: 'частично новое' },
      { value: 3, label: 'новое' },
    ],
  },
  splitsPace: true,
  undivided: 'по всем сложностям',
}

/** Прогноз и факт (из Personal Software Process): насколько факт расходится с прогнозом. */
const FORECAST: Method = {
  id: 'forecast',
  label: 'Прогноз и факт',
  about: 'до начала — прогноз минут; в итогах — насколько факт расходится с прогнозом и меняется ли расхождение',
  field: {
    type: 'minutes',
    label: 'Прогноз, минут',
    hint: 'До начала работы. Объём и минуты можно дописать потом — тапом по записи.',
  },
  splitsPace: false,
  report: (entries) => forecastReport(entries),
}

/** Таблица методик. Новая методика — строка здесь. Порядок — порядок на экране. */
export const METHODS: readonly Method[] = [DIFFICULTY, FORECAST]

/** Методика по id; незнакомый id — null: запись с другого устройства, где методик больше. */
export function methodById(id: string): Method | null {
  return METHODS.find((method) => method.id === id) ?? null
}

/** Включённые у вида методики, в порядке таблицы. Незнакомые id пропускаются. */
export function methodsOf(kind: Pick<WorkKind, 'methods'> | undefined): Method[] {
  const on = new Set(kind?.methods ?? [])
  return METHODS.filter((method) => on.has(method.id))
}

/**
 * Значение методики в записи. Нет ключа или значение не то — null: «нет
 * данных», а не ноль. Выбор — только из вариантов поля, минуты — целые
 * больше нуля.
 */
export function readMethod(method: Method, entry: Pick<WorkEntry, 'methods'>): number | null {
  const raw = entry.methods?.[method.id]
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null
  if (method.field.type === 'choice') return method.field.options.some((option) => option.value === raw) ? raw : null
  return Number.isInteger(raw) && raw > 0 ? raw : null
}

/** Значение словами: вариант выбора — его подписью, минуты — минутами; нет — «нет данных». */
export function methodValueText(method: Method, value: number | null): string {
  if (value === null) return NO_DATA
  if (method.field.type === 'choice') {
    return method.field.options.find((option) => option.value === value)?.label ?? NO_DATA
  }
  return minutesText(value)
}

/**
 * Разбор ввода поля. Пусто — null (значения нет); не то — undefined
 * (форма назовёт ошибку).
 */
export function parseMethodInput(method: Method, input: string): number | null | undefined {
  const text = input.trim()
  if (text === '') return null
  const value = typedNumber(text)
  const parsed = readMethod(method, { methods: { [method.id]: value } })
  return parsed ?? undefined
}

/** Расхождение факта с прогнозом окна: сумма факта к сумме прогноза, в процентах. */
function deviation(pairs: readonly { fact: number; forecast: number }[]): number | null {
  if (pairs.length === 0) return null
  const fact = pairs.reduce((sum, pair) => sum + pair.fact, 0)
  const forecast = pairs.reduce((sum, pair) => sum + pair.forecast, 0)
  return Math.round((fact / forecast - 1) * 100)
}

/** «факт больше прогноза на 20 %», «факт меньше прогноза на 5 %», «факт совпал с прогнозом». */
function deviationText(value: number): string {
  if (value === 0) return 'факт совпал с прогнозом'
  return value > 0 ? `факт больше прогноза на ${value} %` : `факт меньше прогноза на ${-value} %`
}

/**
 * Итоги «Прогноза и факта»: расхождение по последним записям с прогнозом
 * против предыдущих и куда оно движется — по модулю, к нулю или от нуля.
 * Записи без прогноза не в счёте и названы числом; ни одной с прогнозом —
 * «нет данных».
 */
export function forecastReport(entries: readonly Finished[]): string {
  const pairs = [...entries]
    .sort(byTime)
    .flatMap((entry) => {
      const forecast = readMethod(FORECAST, entry)
      return forecast === null ? [] : [{ fact: entry.minutes, forecast }]
    })
  const without = entries.length - pairs.length
  const tail = without > 0 ? `; без прогноза — ${without}` : ''
  if (pairs.length === 0) return `${NO_DATA}: у законченных записей нет прогноза${tail}`

  const { recent, previous } = windows(pairs)
  const now = deviation(recent) ?? 0
  const before = deviation(previous)
  const head = `${deviationText(now)} ${byLast(recent.length)}`
  if (before === null) return `${head}; сравнивать пока не с чем${tail}`
  const trend =
    Math.abs(now) === Math.abs(before)
      ? 'расхождение то же'
      : Math.abs(now) < Math.abs(before)
        ? 'расхождение меньше'
        : 'расхождение больше'
  return `${head}, ${byPrevious(previous.length)} — ${before === 0 ? 'совпадал' : `${before > 0 ? '+' : '−'}${Math.abs(before)} %`}: ${trend}${tail}`
}
