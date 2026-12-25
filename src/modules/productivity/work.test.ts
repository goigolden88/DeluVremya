import { describe, expect, it } from 'vitest'
import type { Partner, WorkEntry, WorkKind } from '../../app/model.ts'
import { forecastReport, METHODS, methodsOf, NO_DATA, parseMethodInput, readMethod } from './methods.ts'
import { isFinished, minutesText, PACE_WINDOW, paceLine, tempo, tempoText, windows, type Finished } from './pace.ts'
import {
  draftOf,
  draftProblem,
  draftText,
  entriesUsing,
  entryFromDraft,
  finishedWork,
  kindFromForm,
  ME,
  nameProblem,
  paceReport,
  workFeed,
  workForecast,
  workKindRef,
  workKindRefIn,
  workMarkdown,
  type WorkDraft,
} from './work.ts'

const AT = '2026-10-16T10:00:00.000Z'

const ARTICLE: WorkKind = { id: 'k1', updatedAt: AT, name: 'Статья', unit: 'знаков', order: 0 }
const READING: WorkKind = { id: 'k2', updatedAt: AT, name: 'Чтение', unit: 'стр.', order: 1 }
const ANYA: Partner = { id: 'p1', updatedAt: AT, name: 'Аня' }

let n = 0
function entry(more: Partial<WorkEntry> & { amount?: number; minutes?: number }): WorkEntry {
  n++
  return { id: `e${String(n).padStart(4, '0')}`, updatedAt: AT, date: '2026-10-01', kindId: 'k2', ...more }
}

/** Законченные записи чтения: минуты на страницы, по дням подряд. */
function series(pairs: readonly [number, number][], more: Partial<WorkEntry> = {}): WorkEntry[] {
  return pairs.map(([minutes, amount], index) =>
    entry({ minutes, amount, date: `2026-10-${String(index + 1).padStart(2, '0')}`, ...more }),
  )
}

describe('темп — минут на единицу', () => {
  it('сумма минут на сумму объёма, а не среднее темпов', () => {
    const list = series([
      [10, 10],
      [60, 20],
    ]) as Finished[]
    expect(tempo(list)).toBeCloseTo(70 / 30)
    expect(tempo([])).toBeNull()
  })

  it('законченная — есть объём и минуты больше нуля', () => {
    expect(isFinished(entry({ amount: 3, minutes: 30 }))).toBe(true)
    expect(isFinished(entry({ minutes: 30 }))).toBe(false)
    expect(isFinished(entry({ amount: 0, minutes: 30 }))).toBe(false)
  })

  it('окно: последние и столько же перед ними', () => {
    const list = Array.from({ length: 12 }, (_, index) => index)
    expect(windows(list)).toEqual({ recent: [7, 8, 9, 10, 11], previous: [2, 3, 4, 5, 6] })
    expect(windows([1, 2, 3])).toEqual({ recent: [1, 2, 3], previous: [] })
    expect(windows(Array.from({ length: 7 }, (_, index) => index))).toEqual({ recent: [2, 3, 4, 5, 6], previous: [0, 1] })
  })

  it('темп словами: от минуты на единицу — минутами, быстрее — единицами в минуту', () => {
    expect(tempoText(12, 'стр.')).toBe('12 мин / стр.')
    expect(tempoText(2.5, 'стр.')).toBe('2,5 мин / стр.')
    expect(tempoText(1 / 40, 'знаков')).toBe('40 знаков / мин')
    expect(minutesText(90)).toBe('1 ч 30 мин')
    expect(minutesText(45)).toBe('45 мин')
    expect(minutesText(120)).toBe('2 ч')
  })

  it('последние против предыдущих — с основанием и сдвигом', () => {
    // Пять старых по 3 мин/стр., пять новых по 2 мин/стр.
    const old = Array.from({ length: PACE_WINDOW }, (): [number, number] => [30, 10])
    const fresh = Array.from({ length: PACE_WINDOW }, (): [number, number] => [20, 10])
    const line = paceLine(series([...old, ...fresh]) as Finished[], 'стр.')
    expect(line).toBe('2 мин / стр. по 5 последним против 3 мин / стр. по 5 предыдущим — быстрее на 33 %')
    const slower = paceLine(series([...fresh, ...old]) as Finished[], 'стр.')
    expect(slower).toContain('медленнее на 50 %')
  })

  it('записей не больше окна — темп с основанием, сравнения нет', () => {
    expect(paceLine(series([[30, 10]]) as Finished[], 'стр.')).toBe(
      `3 мин / стр. по 1 записи; сравнение — когда записей станет больше ${PACE_WINDOW}`,
    )
    expect(paceLine([], 'стр.')).toBe('законченных записей нет')
  })
})

describe('методики — таблица', () => {
  it('две методики: сложность и прогноз и факт; id не повторяются', () => {
    expect(METHODS.map((method) => method.id)).toEqual(['difficulty', 'forecast'])
    expect(new Set(METHODS.map((method) => method.id)).size).toBe(METHODS.length)
  })

  it('включённые — в порядке таблицы, незнакомые id пропускаются', () => {
    expect(methodsOf({ methods: ['forecast', 'unknown', 'difficulty'] }).map((method) => method.id)).toEqual([
      'difficulty',
      'forecast',
    ])
    expect(methodsOf({})).toEqual([])
  })

  it('значение читается полем методики: кривое и отсутствующее — null, а не ноль', () => {
    const [difficulty, forecast] = METHODS as [(typeof METHODS)[number], (typeof METHODS)[number]]
    expect(readMethod(difficulty, { methods: { difficulty: 2 } })).toBe(2)
    expect(readMethod(difficulty, { methods: { difficulty: 4 } })).toBeNull()
    expect(readMethod(difficulty, {})).toBeNull()
    expect(readMethod(forecast, { methods: { forecast: '90' } })).toBeNull()
    expect(readMethod(forecast, { methods: { forecast: 90 } })).toBe(90)
    expect(parseMethodInput(forecast, '')).toBeNull()
    expect(parseMethodInput(forecast, '0')).toBeUndefined()
    expect(parseMethodInput(forecast, 'сорок')).toBeUndefined()
  })
})

describe('сложность — темп только внутри одной сложности', () => {
  it('у вида со сложностью — строка на каждую сложность, без сложности — «нет данных» отдельно', () => {
    const kind = { ...READING, methods: ['difficulty'] }
    const entries = [
      ...series([[10, 10]], { methods: { difficulty: 1 } }),
      ...series([[60, 10]], { methods: { difficulty: 3 } }),
      ...series([[30, 10]]),
    ]
    const [reading] = paceReport([kind], [], entries)
    const groups = reading?.people[0]?.groups ?? []
    expect(groups.map((group) => group.split)).toEqual([
      'Сложность: знакомое',
      'Сложность: новое',
      `Сложность: ${NO_DATA}`,
    ])
    expect(groups[0]?.line).toContain('1 мин / стр.')
    expect(groups[1]?.line).toContain('6 мин / стр.')
  })

  it('сложность выключена — не делит: одна строка на все записи, значения в записях остаются', () => {
    const entries = series([[10, 10]], { methods: { difficulty: 1 } })
    const [reading] = paceReport([READING], [], entries)
    expect(reading?.people[0]?.groups).toEqual([{ split: null, line: expect.stringContaining('1 мин / стр.') }])
    expect(entries[0]?.methods).toEqual({ difficulty: 1 })
  })
})

describe('прогноз и факт', () => {
  it('нет ни одного прогноза — «нет данных», а не ноль', () => {
    expect(forecastReport(series([[30, 10]]) as Finished[])).toBe(`${NO_DATA}: у законченных записей нет прогноза; без прогноза — 1`)
  })

  it('расхождение последних против предыдущих и куда движется', () => {
    // Пять старых: прогноз 50, факт 100 (+100 %). Пять новых: прогноз 50, факт 60 (+20 %).
    const old = series(
      Array.from({ length: PACE_WINDOW }, (): [number, number] => [100, 10]),
      { methods: { forecast: 50 } },
    )
    const fresh = series(
      Array.from({ length: PACE_WINDOW }, (): [number, number] => [60, 10]),
      { methods: { forecast: 50 } },
    ).map((each, index) => ({ ...each, date: `2026-11-${String(index + 1).padStart(2, '0')}` }))
    const line = forecastReport([...old, ...fresh] as Finished[])
    expect(line).toBe('факт больше прогноза на 20 % по 5 последним, по 5 предыдущим — +100 %: расхождение меньше')
  })

  it('записи без прогноза не в счёте и названы числом', () => {
    const entries = [...series([[60, 10]], { methods: { forecast: 60 } }), ...series([[30, 10]])]
    expect(forecastReport(entries as Finished[])).toBe(
      'факт совпал с прогнозом по 1 последней; сравнивать пока не с чем; без прогноза — 1',
    )
  })

  it('итоги методики — только у включённой', () => {
    const entries = series([[60, 10]], { methods: { forecast: 60 } })
    expect(paceReport([READING], [], entries)[0]?.people[0]?.reports).toEqual([])
    const on = paceReport([{ ...READING, methods: ['forecast'] }], [], entries)[0]?.people[0]?.reports
    expect(on).toEqual([{ label: 'Прогноз и факт', line: expect.stringContaining('факт совпал с прогнозом') }])
  })
})

describe('итоги по виду и человеку', () => {
  it('я — первым, напарники — по имени; незаконченные — числом, не в темпе', () => {
    const entries = [
      ...series([[30, 10]], { partnerId: 'p1' }),
      ...series([[20, 10]]),
      entry({ kindId: 'k2', methods: { forecast: 40 } }),
    ]
    const [reading] = paceReport([READING], [ANYA], entries)
    expect(reading?.people.map((person) => [person.name, person.finished, person.open])).toEqual([
      [ME, 1, 1],
      ['Аня', 1, 0],
    ])
    expect(reading?.people[1]?.groups[0]?.line).toContain('3 мин / стр.')
  })

  it('вид без записей — в итогах без людей; удалённые записи не считаются', () => {
    const report = paceReport([ARTICLE, READING], [], [entry({ kindId: 'k1', amount: 1, minutes: 1, deleted: true })])
    expect(report.map((each) => [each.kind.name, each.people.length])).toEqual([
      ['Статья', 0],
      ['Чтение', 0],
    ])
  })
})

describe('форма записи', () => {
  it('новая — на сегодня, вид и кто как в прошлый раз', () => {
    expect(draftOf('2026-10-16', [READING, ARTICLE])).toMatchObject({ date: '2026-10-16', kindId: 'k1', partnerId: '' })
    expect(draftOf('2026-10-16', [READING, ARTICLE], undefined, { kindId: 'k2', partnerId: 'p1' })).toMatchObject({
      kindId: 'k2',
      partnerId: 'p1',
    })
  })

  it('объём и минуты необязательны: прогноз пишется до начала', () => {
    const kind = { ...READING, methods: ['forecast'] }
    const draft = { ...draftOf('2026-10-16', [kind]), methods: { forecast: '45' } }
    expect(draftProblem(draft, kind, '2026-10-16')).toBeNull()
    const saved = entryFromDraft(draft, kind)
    expect(saved).toMatchObject({ date: '2026-10-16', kindId: 'k2', methods: { forecast: 45 } })
    expect(saved.amount).toBeUndefined()
    expect(saved.minutes).toBeUndefined()
    expect(saved.partnerId).toBeUndefined()
  })

  it('кривой ввод называется', () => {
    const kind = { ...READING, methods: ['forecast'] }
    const draft = draftOf('2026-10-16', [kind])
    const problem = (more: Partial<typeof draft>) => draftProblem({ ...draft, ...more }, kind, '2026-10-16')
    expect(problem({ amount: '0' })).toBe('Объём — число больше нуля.')
    expect(problem({ minutes: '1,5' })).toBe('Минуты — целое число больше нуля.')
    expect(problem({ methods: { forecast: 'час' } })).toBe('Прогноз, минут: не то значение.')
    expect(problem({ date: '' })).toBe('Нужен день.')
    expect(draftProblem(draft, undefined, '2026-10-16')).toBe('Нужен вид работы.')
    expect(problem({ amount: '2,5', minutes: '30' })).toBeNull()
  })

  it('разряды через пробел, обычный и неразрывный, — в объёме, минутах и прогнозе методики', () => {
    const kind = { ...ARTICLE, methods: ['forecast'] }
    const saved = (amount: string, minutes = '') =>
      entryFromDraft({ ...draftOf('2026-10-16', [kind]), amount, minutes }, kind)
    expect(saved('3 000').amount).toBe(3000)
    expect(saved('3 000').amount).toBe(3000)
    expect(saved('3 000').amount).toBe(3000)
    expect(saved(' 3 000,5 ').amount).toBe(3000.5)
    expect(saved('1 500 000').amount).toBe(1500000)
    expect(saved('3 000', '1 200').minutes).toBe(1200)
    expect(saved('3 000', '1 200').minutes).toBe(1200)
    expect(parseMethodInput(METHODS[1] as (typeof METHODS)[number], '1 200')).toBe(1200)
    // Пробел не на месте разрядов — опечатка, а не число.
    for (const amount of ['3 0а', '3 0', '1 5', '3000 00']) {
      expect(draftProblem({ ...draftOf('2026-10-16', [kind]), amount }, kind, '2026-10-16')).toBe('Объём — число больше нуля.')
    }
  })

  it('день в будущем: новая не записывается, старая с таким днём правится', () => {
    const refusal = 'Работа — про то, что было: день в будущем не записывается.'
    const draft = draftOf('2026-10-17', [READING])
    expect(draftProblem(draft, READING, '2026-10-16')).toBe(refusal)
    expect(draftProblem(draft, READING, '2026-10-17')).toBeNull()

    const old = entry({ date: '2026-10-20', amount: 10, minutes: 30 })
    const edit = { ...draftOf('2026-10-16', [READING], old), minutes: '35' }
    expect(draftProblem(edit, READING, '2026-10-16', old)).toBeNull()
    expect(draftProblem({ ...edit, date: '2026-10-15' }, READING, '2026-10-16', old)).toBeNull()
    expect(draftProblem({ ...edit, date: '2026-10-21' }, READING, '2026-10-16', old)).toBe(refusal)
  })

  it('правка при выключенной методике не стирает её значение; включили — всё на месте', () => {
    const before = entry({ amount: 10, minutes: 30, methods: { difficulty: 3, forecast: 25 } })
    const off = { ...READING, methods: ['forecast'] }
    const draft = { ...draftOf('2026-10-16', [off], before), minutes: '35' }
    const saved = entryFromDraft(draft, off, before)
    expect(saved.methods).toEqual({ difficulty: 3, forecast: 25 })
    expect(saved.minutes).toBe(35)
    expect(draftOf('2026-10-16', [READING], saved).methods).toEqual({ difficulty: '3', forecast: '25' })
  })

  it('пустое поле включённой методики снимает её значение; кто — я, если напарник снят', () => {
    const before = entry({ amount: 10, minutes: 30, partnerId: 'p1', methods: { forecast: 25 } })
    const kind = { ...READING, methods: ['forecast'] }
    const saved = entryFromDraft({ ...draftOf('2026-10-16', [kind], before), methods: {}, partnerId: '' }, kind, before)
    expect(saved.methods).toBeUndefined()
    expect(saved.partnerId).toBeUndefined()
  })

  it('открыли и сохранили без правок — та же запись — Р-134', () => {
    const kind = { ...READING, methods: ['forecast'] }
    const entries = [
      entry({}),
      entry({ amount: 2.5, minutes: 30, partnerId: 'p1', methods: { forecast: 25, difficulty: 3, later: 'x' } }),
    ]
    for (const each of entries) {
      expect(entryFromDraft(draftOf('2026-10-16', [kind], each), kind, each)).toEqual(each)
    }
  })
})

describe('прогноз по темпу (Р-124)', () => {
  const HARD = { ...READING, methods: ['difficulty'] }
  const ask = (amount: string, more: Partial<WorkDraft> = {}, kind: WorkKind = READING) => ({
    ...draftOf('2026-10-16', [kind]),
    amount,
    ...more,
  })

  it('по пяти последним — на том же окне, что и темп; старые не в счёт', () => {
    const entries = series([[500, 10], ...Array.from({ length: PACE_WINDOW }, (): [number, number] => [20, 10])])
    expect(workForecast(ask('42'), READING, entries)).toEqual({ minutes: 85, line: 'Около 1 ч 25 мин — по 5 последним' })
    expect(paceReport([READING], [], entries)[0]?.people[0]?.groups[0]?.line).toContain('2 мин / стр. по 5 последним')
  })

  it('записей меньше окна — основание говорит, сколько', () => {
    expect(workForecast(ask('10'), READING, series([[20, 10], [40, 10]]))?.line).toBe('Около 30 мин — по 2 последним')
    expect(workForecast(ask('10'), READING, series([[20, 10]]))?.line).toBe('Около 20 мин — по 1 последней')
  })

  it('выбрана сложность — по записям этой сложности', () => {
    const entries = [
      ...series([[10, 10]], { methods: { difficulty: 1 } }),
      ...series([[60, 10]], { methods: { difficulty: 3 } }),
    ]
    expect(workForecast(ask('10', { methods: { difficulty: '3' } }, HARD), HARD, entries)?.line).toBe('Около 1 ч — по 1 последней')
    // Такой ещё не было — по всем, и это сказано; сложность не выбрана — так же.
    const all = { minutes: 35, line: 'Около 35 мин — по 2 последним, по всем сложностям' }
    expect(workForecast(ask('10', { methods: { difficulty: '2' } }, HARD), HARD, entries)).toEqual(all)
    expect(workForecast(ask('10', {}, HARD), HARD, entries)).toEqual(all)
    // Методика у вида выключена — делить не по чему.
    expect(workForecast(ask('10'), READING, entries)?.line).toBe('Около 35 мин — по 2 последним')
  })

  it('у напарника — по его записям, у меня — по моим', () => {
    const entries = [...series([[20, 10]]), ...series([[50, 10]], { partnerId: 'p1' })]
    expect(workForecast(ask('10', { partnerId: 'p1' }), READING, entries)?.minutes).toBe(50)
    expect(workForecast(ask('10'), READING, entries)?.minutes).toBe(20)
  })

  it('законченных записей этого вида нет — прогноз появится позже', () => {
    const later = { minutes: null, line: 'Прогноз появится после первой законченной записи' }
    expect(workForecast(ask('10'), READING, [])).toEqual(later)
    const others = [entry({ amount: 10 }), entry({ minutes: 10 }), entry({ kindId: 'k1', amount: 10, minutes: 10 })]
    expect(workForecast(ask('10'), READING, others)).toEqual(later)
  })

  it('нет объёма, он кривой или минуты уже введены — говорить не о чем', () => {
    const entries = series([[20, 10]])
    expect(workForecast(ask(''), READING, entries)).toBeNull()
    expect(workForecast(ask('3 0а'), READING, entries)).toBeNull()
    expect(workForecast(ask('10', { minutes: '3' }), READING, entries)).toBeNull()
    expect(workForecast(ask('10'), undefined, entries)).toBeNull()
  })

  it('округление — до пяти минут, меньше пяти — «до 5 мин»', () => {
    const entries = series([[10, 10]])
    const line = (amount: string) => workForecast(ask(amount), READING, entries)
    expect(line('4,9')).toEqual({ minutes: 5, line: 'До 5 мин — по 1 последней' })
    expect(line('5')?.line).toBe('Около 5 мин — по 1 последней')
    expect(line('7,4')?.minutes).toBe(5)
    expect(line('7,5')?.minutes).toBe(10)
    expect(line('122')?.line).toBe('Около 2 ч — по 1 последней')
  })

  it('дело для плана — вид и объём; вида без единицы не бывает', () => {
    expect(draftText(ask('3 000', {}, ARTICLE), ARTICLE)).toBe('Статья, 3 000 знаков')
    expect(draftText(ask('2,5'), { ...READING, unit: '' })).toBe('Чтение, 2,5 ед.')
    expect(draftText(ask(''), READING)).toBeNull()
  })
})

describe('законченная запись — в учёт (Р-124)', () => {
  const today = '2026-10-16'
  const done = entry({ id: 'w9', kindId: 'k1', date: today, amount: 3000, minutes: 90 })

  it('моя законченная: ссылки на запись и вид, минуты и день записи', () => {
    expect(finishedWork(done, [ARTICLE], today)).toEqual({
      ref: 'work:w9',
      kindRef: 'workKind:k1',
      text: 'Статья, 3 000 знаков',
      minutes: 90,
      day: today,
    })
    expect(finishedWork({ ...done, date: '2026-10-01' }, [ARTICLE], today)?.day).toBe('2026-10-01')
  })

  it('не закончена, напарника, из будущего, удалена — не предлагается', () => {
    const { minutes: _minutes, ...open } = done
    expect(finishedWork(open, [ARTICLE], today)).toBeNull()
    expect(finishedWork({ ...done, partnerId: 'p1' }, [ARTICLE], today)).toBeNull()
    expect(finishedWork({ ...done, date: '2026-10-17' }, [ARTICLE], today)).toBeNull()
    expect(finishedWork({ ...done, deleted: true }, [ARTICLE], today)).toBeNull()
    expect(finishedWork(undefined, [ARTICLE], today)).toBeNull()
  })

  it('ссылка на вид: у дела плана — та же строка, что у записи; среди чужих ссылок находится (Р-129)', () => {
    expect(workKindRef('k1')).toBe(finishedWork(done, [ARTICLE], today)?.kindRef)
    expect(workKindRefIn(['note:G1', 'work:w9', workKindRef('k1')])).toBe('workKind:k1')
    expect(workKindRefIn(['note:G1', 'work:w9'])).toBeNull()
    expect(workKindRefIn(undefined)).toBeNull()
  })
})

describe('справочники', () => {
  it('вид: новый — в конец, пустая единица — «ед.», методики — в порядке таблицы', () => {
    const made = kindFromForm({ name: '  Отчёт ', unit: '', methods: ['forecast', 'difficulty'] }, [ARTICLE, READING])
    expect(made).toMatchObject({ name: 'Отчёт', unit: 'ед.', order: 2, methods: ['difficulty', 'forecast'] })
  })

  it('вид: выключить все методики — поле снимается; незнакомые id с другого устройства остаются', () => {
    const kind = { ...READING, methods: ['difficulty', 'later'] }
    expect(kindFromForm({ name: 'Чтение', unit: 'стр.', methods: [] }, [kind], kind).methods).toEqual(['later'])
    expect(kindFromForm({ name: 'Чтение', unit: 'стр.', methods: [] }, [READING], READING).methods).toBeUndefined()
  })

  it('вид: сохранили без правок — та же запись, в каком порядке ни стоят галочки — Р-134', () => {
    const kind = { ...READING, methods: ['difficulty', 'forecast', 'later'] }
    const form = { name: 'Чтение', unit: 'стр.', methods: ['forecast', 'difficulty'] }
    expect(kindFromForm(form, [ARTICLE, kind], kind)).toEqual(kind)
    expect(kindFromForm({ ...form, methods: [] }, [READING], READING)).toEqual(READING)
  })

  it('имя: пустое и занятое — называются, своё — не спорит с собой', () => {
    expect(nameProblem(' ', [ARTICLE])).toBe('Нужно название.')
    expect(nameProblem('статья', [ARTICLE])).toBe('«Статья» уже есть.')
    expect(nameProblem('Статья', [ARTICLE], 'k1')).toBeNull()
  })

  it('вид и напарник с записями — их не убрать', () => {
    const entries = [entry({ kindId: 'k1', partnerId: 'p1' }), entry({ kindId: 'k2', deleted: true })]
    expect(entriesUsing(entries, { kindId: 'k1' })).toBe(1)
    expect(entriesUsing(entries, { kindId: 'k2' })).toBe(0)
    expect(entriesUsing(entries, { partnerId: 'p1' })).toBe(1)
  })
})

describe('лента и выгрузка', () => {
  const entries = [
    entry({ id: 'w1', date: '2026-10-02', kindId: 'k1', amount: 3000, minutes: 90, partnerId: 'p1', methods: { difficulty: 3 } }),
    entry({ id: 'w2', date: '2026-10-01', kindId: 'k2', methods: { forecast: 40 } }),
    entry({ id: 'w3', date: '2026-10-03', kindId: 'k2', amount: 1, minutes: 1, deleted: true }),
  ]

  const ON = [
    { ...ARTICLE, methods: ['difficulty'] },
    { ...READING, methods: ['forecast'] },
  ]

  it('строка ленты на запись: вид, кто, объём и минуты; темп и методики — ниже', () => {
    const feed = workFeed(entries, ON, [ANYA])
    expect(feed.map((item) => item.id)).toEqual(['w2', 'w1'])
    expect(feed[1]).toMatchObject({
      kind: 'work',
      date: '2026-10-02',
      // Разряды Intl разделяет неразрывным пробелом.
      title: 'Статья, Аня: 3 000 знаков за 1 ч 30 мин',
      detail: 'Продуктивность · 33 знаков / мин · Сложность: новое',
      link: '/productivity',
    })
    expect(feed[0]?.title).toBe('Чтение: не закончено')
  })

  it('выключенная у вида методика в строках не показывается, а в записи остаётся', () => {
    const feed = workFeed(entries, [ARTICLE, READING], [ANYA])
    expect(feed[1]?.detail).toBe('Продуктивность · 33 знаков / мин')
    expect(entries[0]?.methods).toEqual({ difficulty: 3 })
  })

  it('выгрузка — за период по дню работы; пусто — «Записей нет.»', () => {
    const text = workMarkdown(entries, ON, [ANYA])
    expect(text.split('\n')).toHaveLength(2)
    expect(text).toContain('Прогноз и факт: 40 мин')
    expect(workMarkdown(entries, ON, [ANYA], { from: '2026-10-02', to: '2026-10-31' })).not.toContain(
      'Чтение',
    )
    expect(workMarkdown([], [], [])).toBe('Записей нет.')
  })
})
