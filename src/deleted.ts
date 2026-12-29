/**
 * Подписи «Недавно удалённого» (Я-54 «FamilyCore») — по хранилищам.
 * null — показывать незачем: такая запись уже есть живой.
 */

import type { DeletedRows } from './shared/core/deleted.ts'
import { formatDateLoose } from './shared/core/dates.ts'
import type { StoreRecord } from './app/model.ts'
import { isList } from './modules/notes/inbox.ts'
import { normName } from './modules/time/categories.ts'
import { categoryName } from './modules/time/day.ts'
import { formatMinutes } from './modules/time/labels.ts'
import type { Data } from './registry.ts'

const category = (data: Data, id: string) => categoryName(data.categories, id) ?? 'категория удалена'
const live = <T extends { deleted?: boolean }>(list: readonly T[], test: (each: T) => boolean) =>
  list.some((each) => !each.deleted && test(each))

const NOTE_KINDS = { task: 'Дело', thought: 'Мысль', goal: 'Замысел' } as const

export const deletedRows: DeletedRows<StoreRecord> = {
  categories: (each, data) =>
    live(data.categories, (other) => normName(other.name) === normName(each.name)) ? null : `Категория: ${each.name}`,
  presets: (each, data) => `Кнопка: ${category(data, each.categoryId)} +${each.minutes}`,
  templates: (each) => `Шаблон дня: ${each.name}`,
  notes: (note) => {
    const kind = isList(note) ? 'Список' : note.repeat ? 'Повтор' : NOTE_KINDS[note.kind]
    return `${kind}: ${note.text}${note.plannedFor ? `, ${formatDateLoose(note.plannedFor)}` : ''}`
  },
  time: (block, data) => `Время: ${category(data, block.categoryId)}, ${formatMinutes(block.minutes)}, ${formatDateLoose(block.date)}`,
  reviews: (each, data) =>
    live(data.reviews, (other) => other.weekStart === each.weekStart) ? null : `Обзор недели с ${formatDateLoose(each.weekStart)}`,
  specials: (each) => `Особые дни: ${each.title ?? 'без названия'}, ${formatDateLoose(each.from)} — ${formatDateLoose(each.to)}`,
  sleep: (each, data) => {
    if (live(data.sleep, (other) => other.day === each.day && other.since === each.since)) return null
    const day = each.day ?? each.since
    return `Сон: подъём ${each.wake}, отбой ${each.bed}${day ? `, ${each.day ? '' : 'с '}${formatDateLoose(day)}` : ''}`
  },
  workKinds: (each) => `Вид работы: ${each.name}`,
  partners: (each) => `Напарник: ${each.name}`,
  work: (each, data) => {
    const kind = data.workKinds.find((other) => other.id === each.kindId)
    const amount = each.amount === undefined ? '' : `, ${each.amount} ${kind?.unit ?? ''}`.trimEnd()
    return `Работа: ${kind?.name ?? 'вид удалён'}${amount}, ${formatDateLoose(each.date)}`
  },
}
