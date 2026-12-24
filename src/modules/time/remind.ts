/**
 * О чём напоминает учёт времени (Р-24): за сегодня не учтено ни минуты.
 *
 * Сегодня, а не вчера: напоминание о вчерашнем толкало бы к записи
 * задним числом — той, от которой умерла таблица. Ни одного блока, а не
 * «мало»: порог «мало» — оценка, и она давит (Р-05).
 *
 * Чистая функция: зовёт её `notify.ts` — и из service worker, и по кнопке
 * «Проверить сейчас».
 */

import { addDays, type DateStr } from '../../shared/core/dates.ts'
import type { TimeBlock } from '../../app/model.ts'
import { quoted } from '../../ui/screenNames.ts'
import { blocksOn } from './day.ts'
import { measurePhase, type MeasureSettings } from './measure.ts'

export type Notice = { title: string; body: string }

/** Заголовок напоминания — им же его называет блок «Неделя-замер». */
export const UNFILLED_TITLE = 'Сегодня ничего не учтено'

/**
 * День последнего живого блока не позже `day` — от него ядро считает пустые
 * дни (Р-118). Блок, поставленный вперёд, не в счёт: сегодня его ещё не было.
 * Null — учёта до этого дня не было.
 */
export function lastEntry(blocks: readonly TimeBlock[], day: DateStr): DateStr | null {
  let last: DateStr | null = null
  for (const block of blocks) {
    if (block.deleted || block.date > day) continue
    if (last === null || block.date > last) last = block.date
  }
  return last
}

/**
 * От какого дня считать пустые дни напоминанию о дне. Начатый замер (Р-123) —
 * ответ «я снова веду»: первый пустой день — не раньше его понедельника, иначе
 * после долгой паузы позвать в понедельник было бы некому.
 */
export function silenceFrom(last: DateStr | null, measure: MeasureSettings, day: DateStr): DateStr | null {
  if (measure.from === null || day < measure.from) return last
  const eve = addDays(measure.from, -1)
  return last === null || last < eve ? eve : last
}

/** Напоминать ли о дне: «только в дни замера» молчит во все остальные (Р-123). */
export function remindsOn(measure: MeasureSettings, day: DateStr): boolean {
  return !measure.remindOnly || measurePhase(measure, day).status === 'running'
}

/**
 * Напоминание о незаполненном дне. Null — напоминать не о чем.
 * `screen` — название экрана учёта на этом устройстве (Р-26).
 */
export function unfilledNotice(blocks: readonly TimeBlock[], day: DateStr, screen: string): Notice | null {
  if (blocksOn(blocks, day).length > 0) return null
  return {
    title: UNFILLED_TITLE,
    body: `Одним тапом — кнопкой категории на экране ${quoted(screen)}. Забыл включить таймер — там же «задним числом».`,
  }
}
