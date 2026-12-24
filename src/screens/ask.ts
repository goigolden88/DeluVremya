/**
 * «Спросить ИИ» (Р-113, Я-50 «FamilyCore»): вопросы «Делу Время», разделы
 * и выгрузка за период. Экран — ядра (`shared/screens/AskAi.tsx`), здесь
 * только своё: что спросить и какой markdown отдать.
 *
 * Выгрузка та же, что в «Настройках» → «Markdown для чтения» (Р-63, Р-79):
 * один источник — ИИ и человек читают одинаковый текст.
 *
 * Знает все виды записей через реестр — потому в `screens/`, а не в модуле.
 */

import type { RecordKind } from '../app/model.ts'
import type { AskQuestion } from '../shared/core/ask.ts'
import { formatPeriod, type DateStr, type Period } from '../shared/core/dates.ts'
import type { AskSection } from '../shared/screens/AskAi.tsx'
import { KIND_ORDER, KINDS, markdownExport, type Data } from '../registry.ts'

/**
 * Готовые вопросы — первым тот, ради которого учёт ведётся. Цифр в текстах
 * нет: период называет шапка ядра. «Свой вопрос» ядро добавляет само.
 *
 * `span` и `sections` — период и разделы, которые вопрос ставит сам (Р-127,
 * Я-60 «FamilyCore»): за неделю не видно, что застряло. Нет — неделя и все.
 */
export const ASK_QUESTIONS: readonly AskQuestion[] = [
  {
    id: 'time',
    label: 'Итог периода: куда ушло время',
    text: 'Это мой учёт времени, заметки и обзоры за период. Подведи итог: куда ушло время — по категориям и по дням; что заняло больше, чем стоило бы; что было задумано и не сделано. Если данных хватает — сравни будни и выходные. Дай несколько конкретных шагов на следующую неделю. Скажи, в чём сомневаешься: где учёт неполный и выводы могут быть неверны.',
  },
  {
    id: 'plan',
    label: 'Задуманное и сделанное',
    text: 'Посмотри мои заметки, дела и замыслы за период рядом с учётом времени: что из задуманного движется, что застряло и почему так может быть. Что стоит бросить, а что — сделать первым на следующей неделе?',
    span: 'month',
    sections: ['note', 'time', 'review'] satisfies RecordKind[],
  },
]

/** Чего приложение не знает — оговорка в шапке текста, чтобы ИИ не делал выводов из пустоты. */
export const ASK_UNKNOWN =
  'Время, не внесённое в учёт, здесь не видно: пустой час или день — «не записано», а не «ничего не делал». Сон и распорядок дня в данные не входят. Минуты «Продуктивности» вносятся руками и с учётом времени не сверяются.'

/** Разделы — виды записей в порядке реестра, как чипы выгрузки в «Настройках». */
export const ASK_SECTIONS: readonly AskSection[] = KIND_ORDER.map((kind) => ({ id: kind, label: KINDS[kind].label }))

/**
 * Markdown за период и выбранные разделы — та же выгрузка, что в «Настройках».
 * Незнакомый id раздела пропускается: список видов — реестра.
 */
export function askMarkdown(data: Data, day: DateStr, period: Period, sections: readonly string[]): string {
  const kinds = KIND_ORDER.filter((kind) => sections.includes(kind))
  return markdownExport(data, day, { kinds, span: { period, label: formatPeriod(period) } })
}
