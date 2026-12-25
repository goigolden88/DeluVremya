/**
 * Что сказать об отметке «Напоминать только в дни замера» (Р-123): с ней
 * напоминание о пустом дне молчит, пока замер не идёт, — и сказать об этом
 * больше некому. Когда оно молчит, решают `remind.ts` и ядро; здесь — только
 * слова о том же, и только о дне: зов к обзору отметка не трогает.
 *
 * Чистые функции, без React и без базы.
 */

import { addDays, type DateStr } from '../../shared/core/dates.ts'
import { SILENT_AFTER, stillAsking } from '../../shared/notify.ts'
import { quoted } from '../../ui/screenNames.ts'
import { daysAfter } from './draft.ts'
import { MEASURE_DAYS, measurePhase, type MeasureSettings } from './measure.ts'
import { silenceFrom } from './remind.ts'
import { shortDates } from './shifts.ts'

export const REMIND_ONLY_LABEL = 'Напоминать только в дни замера'
/** Кнопка, которая снимает отметку. */
export const REMIND_USUAL_LABEL = 'Напоминать как обычно'

/** «28 декабря»; год — только если он не нынешний. */
function shortDay(day: DateStr, today: DateStr): string {
  return shortDates({ from: day, to: day }, today)
}

/** Почему молчит и без отметки (Р-118): учёта давно или вовсе нет. Null — не молчит. */
function silentWhy(measure: MeasureSettings, last: DateStr | null, today: DateStr): string | null {
  if (stillAsking(today, silenceFrom(last, measure, today)) !== 'silent') return null
  return last === null ? 'учёта ещё не было' : `учёта нет больше ${daysAfter(SILENT_AFTER)} подряд`
}

/**
 * Отметка стоит — что с напоминанием о дне сейчас. Null — отметки нет.
 * `last` — день последнего учёта, `lastEntry` из `remind.ts`.
 */
export function remindOnlyText(measure: MeasureSettings, last: DateStr | null, today: DateStr): string | null {
  if (!measure.remindOnly) return null
  const mark = `стоит ${quoted(REMIND_ONLY_LABEL)}`
  const phase = measurePhase(measure, today)
  switch (phase.status) {
    case 'none':
    case 'over':
      return `О пустом дне сейчас молчит: ${mark}`
    case 'waiting':
      return `О пустом дне сейчас молчит, напоминать начнёт с ${shortDay(phase.from, today)}: ${mark}`
    case 'running': {
      const until = shortDay(addDays(phase.from, MEASURE_DAYS - 1), today)
      const why = silentWhy(measure, last, today)
      return why === null
        ? `О пустом дне напоминает по ${until}, пока идёт замер: ${mark}`
        : `О пустом дне сейчас молчит: ${why}. После первой записи напоминает только по ${until}: ${mark}`
    }
  }
}

/** Отметку сняли — что будет теперь: обещать напоминание можно не всегда. */
export function remindUsualText(measure: MeasureSettings, last: DateStr | null, today: DateStr): string {
  const why = silentWhy(measure, last, today)
  if (why === null) return 'Отметка снята: напоминает как обычно'
  const phase = measurePhase(measure, today)
  // С понедельника замера счёт пустых дней начинается заново.
  const start = phase.status === 'waiting' ? ` или до начала замера, ${shortDay(phase.from, today)}` : ''
  return `Отметка снята, но о пустом дне молчит до первой записи${start}: ${why}`
}
