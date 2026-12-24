import { Fragment, useSyncExternalStore } from 'react'
import {
  formatMonth,
  monthName,
  monthPeriod,
  MONTHS_SHORT,
  yearPeriod,
  type DateStr,
  type MonthStr,
} from '../../shared/core/dates.ts'
import { BarChart, MiniBars } from '../../shared/ui/BarChart.tsx'
import { Fold } from '../../shared/ui/Fold.tsx'
import { Amount } from './Amount.tsx'
import { byGroup, groupMinutes, hasGroups } from './groups.ts'
import {
  backgroundText,
  formatMinutes,
  kindLine,
  lowerFirst,
  MONTH_RUNNING,
  nameCellClass,
  NO_GROUP,
  periodLine,
  runningMonthLine,
  UNKNOWN_CATEGORY,
} from './labels.ts'
import { specialTime, yearTime } from './period.ts'
import { ready, SpecialTimeList, Unready } from './Period.tsx'
import { PeriodShares } from './Shares.tsx'
import { useBlocks } from './useBlocks.ts'
import { useCatalog } from './useCatalog.ts'
import { useSpecials } from './useSpecials.ts'

/** Деления оси — целыми часами. */
const HOUR = 60

/**
 * Телефон: таблицы года ужимаются (`stats--wrap`). На планшете и компьютере
 * места хватает, и они остаются просторными. Запросом из кода, а не из стилей:
 * ширину малых столбиков ядро берёт числом.
 */
const PHONE = '(max-width: 599px)'

/** Ширина малых столбиков на телефоне; шире — как у ядра. */
const PHONE_BARS = 72

function onPhoneChange(changed: () => void): () => void {
  const query = window.matchMedia(PHONE)
  query.addEventListener('change', changed)
  return () => query.removeEventListener('change', changed)
}

function usePhone(): boolean {
  return useSyncExternalStore(onPhoneChange, () => window.matchMedia(PHONE).matches)
}

function capitalized(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/**
 * Время года (Р-57): итог с основанием, столбцы месяцев — тап открывает
 * месяц, — те же числа таблицей в свёрнутом блоке, «Доли» открытым блоком
 * (Р-95), категории строками с малыми столбиками по месяцам — в свёрнутом
 * «По месяцам». Признак не красит (Р-05); фоновое —
 * отдельно и в сумму не входит (Р-43). Итог, столбцы и категории — по
 * обычным дням; особые — ниже, своим блоком (Р-91).
 *
 * Адрес месяца даёт экран: модуль маршрутов не знает.
 */
export function YearTime({
  year,
  today,
  monthHref,
}: {
  year: number
  today: DateStr
  monthHref: (month: MonthStr) => string
}) {
  const catalog = useCatalog()
  const time = useBlocks()
  const specials = useSpecials()
  const phone = usePhone()
  if (!ready(catalog, time, specials)) return <Unready catalog={catalog} time={time} specials={specials} />

  const data = yearTime(time.blocks, catalog.categories, year, today, specials.specials)
  const special = specialTime(time.blocks, catalog.categories, specials.specials, yearPeriod(year), today)
  const past = data.months.filter(({ month }) => monthPeriod(month).from <= today)
  // Идущий месяц — бледным, как пустые: его столбец — не итог месяца.
  // Основание — строкой под графиком; в прошлых годах его нет.
  const running = data.months.find(({ month }) => month === today.slice(0, 7)) ?? null
  const items = data.months.map(({ month, summary }, index) => {
    const future = monthPeriod(month).from > today
    const now = month === running?.month
    const state = future ? 'ещё не наступил' : `${now ? `${MONTH_RUNNING} · ` : ''}${lowerFirst(periodLine(summary))}`
    return {
      value: future ? null : summary.total,
      label: MONTHS_SHORT[index] ?? month,
      title: `${capitalized(formatMonth(month))}: ${state}`,
      muted: future || now || summary.count === 0,
      ...(future ? {} : { href: monthHref(month) }),
    }
  })

  // По группам (Р-81): у группы — сумма за год и столбики сложенных месяцев.
  const groups = hasGroups(catalog.categories)
    ? byGroup(data.categories, catalog.categories, (row) => row.categoryId)
    : null
  const tableClass = phone ? 'stats stats--wrap' : 'stats'
  const dash = (minutes: number) => <Amount text={minutes > 0 ? formatMinutes(minutes) : '—'} />
  const bars = (values: number[]) => (
    <td className="minibars-cell">
      <MiniBars
        {...(phone ? { width: PHONE_BARS } : {})}
        values={values}
        titles={values.map((minutes, index) => `${MONTHS_SHORT[index] ?? ''}: ${formatMinutes(minutes)}`)}
      />
    </td>
  )
  const line = (row: (typeof data.categories)[number], sub: boolean) => (
    <tr key={row.categoryId}>
      <td className={nameCellClass(row.name ?? UNKNOWN_CATEGORY, sub)}>
        {row.name ?? UNKNOWN_CATEGORY}
        {row.background > 0 && <span className="muted"> · {backgroundText(row.background)}</span>}
      </td>
      {bars(row.byMonth)}
      <td className="num">{dash(row.minutes)}</td>
    </tr>
  )

  return (
    <div className="day-sum">
      <p className="lead">{periodLine(data.total)}</p>
      <BarChart
        items={items}
        label={`Учтено по месяцам ${year} года`}
        tickText={formatMinutes}
        peakText={formatMinutes}
        unit={HOUR}
      />
      {running && <p>{runningMonthLine(running.month, running.summary)}</p>}
      <p className="muted">Столбец — учтено за месяц по основной категории; тап — итоги месяца.</p>

      {past.length > 0 && (
        <Fold id="year:months" title="Месяцы таблицей" folded sub>
          <table className={tableClass}>
            <thead>
              <tr>
                <th />
                <th className="num">Учтено</th>
                <th className="num">Дней с учётом</th>
              </tr>
            </thead>
            <tbody>
              {past.map(({ month, summary }) => (
                <tr key={month}>
                  <td>{capitalized(monthName(Number(month.slice(5, 7))))}</td>
                  <td className="num">{dash(summary.total)}</td>
                  <td className="num muted">
                    <span className="amount">
                      {summary.days} из {summary.elapsedDays}
                    </span>
                    {summary.specialDays > 0 && (
                      <>
                        {phone ? <br /> : ' · '}
                        <span className="amount">особых {summary.specialDays}</span>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Fold>
      )}

      <PeriodShares
        id="year:shares"
        summary={data.total}
        categories={catalog.categories}
        blocks={time.blocks}
        specials={specials.specials}
        period={yearPeriod(year)}
        today={today}
      />

      {data.categories.length > 0 && (
        <Fold id="year:by-months" title="По месяцам" summary={data.categories.length} folded sub>
          <table className={tableClass}>
            <tbody>
              {groups
                ? groups.map((group) => {
                    const total = groupMinutes(data.total.byGroup, group.key)
                    const months = data.months.map(({ summary }) => groupMinutes(summary.byGroup, group.key))
                    return (
                      <Fragment key={group.key ?? ''}>
                        <tr className="stats__group">
                          <td className={nameCellClass(group.name ?? NO_GROUP)}>{group.name ?? NO_GROUP}</td>
                          {bars(months)}
                          <td className="num">{dash(total)}</td>
                        </tr>
                        {group.items.map((row) => line(row, true))}
                      </Fragment>
                    )
                  })
                : data.categories.map((row) => line(row, false))}
            </tbody>
          </table>
          <p className="muted">
            Малые столбики — месяцы по порядку, у каждой категории своя шкала: видно, когда она росла. Сколько —
            числом справа.
          </p>
        </Fold>
      )}
      {data.total.byKind.length > 0 && <p className="muted">По признаку: {kindLine(data.total.byKind)}</p>}
      <SpecialTimeList rows={special} />
    </div>
  )
}
