import { useMemo } from 'react'
import type { DateStr } from '../../shared/core/dates.ts'
import { Amount } from './Amount.tsx'
import { ready, Unready } from './Period.tsx'
import { shiftLines, shiftPhrases, shiftReport, type ShiftReport, type SpanKind } from './shifts.ts'
import { useBlocks } from './useBlocks.ts'
import { useCatalog } from './useCatalog.ts'
import { useSpecials, type Specials } from './useSpecials.ts'

export type ShiftState = {
  catalog: ReturnType<typeof useCatalog>
  time: ReturnType<typeof useBlocks>
  specials: Specials
  /** Не прочитано или учёта нет вообще — null. */
  report: ShiftReport | null
}

/**
 * Что изменилось за неделю или месяц дня `day` (Р-122). Считается на изменение
 * данных, а не на отрисовку: перебор прежних недель идёт по всем блокам.
 * Один на экран: и фразам, и строке над таблицей нужен один и тот же ответ.
 */
export function useShifts(kind: SpanKind, day: DateStr, today: DateStr): ShiftState {
  const catalog = useCatalog()
  const time = useBlocks()
  const specials = useSpecials()
  const done = ready(catalog, time, specials)
  const report = useMemo(
    () => (done ? shiftReport(kind, time.blocks, catalog.categories, day, today, specials.specials) : null),
    [done, kind, time.blocks, catalog.categories, day, today, specials.specials],
  )
  return { catalog, time, specials, report }
}

/**
 * Блок «Что изменилось» — первым в обзоре недели и итогах месяца: до трёх
 * фраз и под ними основание. Сравнить нельзя — сказано почему; учёта нет
 * вообще — блока нет.
 */
export function Shifts({ state: { catalog, time, specials, report } }: { state: ShiftState }) {
  if (!ready(catalog, time, specials)) return <Unready catalog={catalog} time={time} specials={specials} />
  if (report === null) return null
  const { phrases, lead, basis } = shiftLines(report)

  return (
    <section className="block">
      <h2>Что изменилось</h2>
      {lead && <p>{lead}</p>}
      {phrases.length > 0 && (
        <ul className="plain shifts">
          {phrases.map((phrase, index) => (
            <li key={index}>
              <Amount text={phrase} />
            </li>
          ))}
        </ul>
      )}
      {basis.map((line) => (
        <p key={line} className="muted">
          {line}
        </p>
      ))}
    </section>
  )
}

/** Первая из фраз недели — на карточке «Обзор недели ждёт». Нет фраз — ничего. */
export function FirstShift({ week, today }: { week: DateStr; today: DateStr }) {
  const { report } = useShifts('week', week, today)
  const [phrase] = shiftPhrases(report)
  return phrase ? (
    <p className="shift-first">
      <Amount text={phrase} />
    </p>
  ) : null
}
