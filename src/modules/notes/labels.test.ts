import { describe, expect, it } from 'vitest'
import { addDays } from '../../shared/core/dates.ts'
import type { Note } from '../../app/model.ts'
import {
  AGE_MONTHS_FROM,
  AGE_WEEKS_FROM,
  AGE_YEARS_FROM,
  ageText,
  aheadDailyText,
  aheadDayText,
  aheadLoadText,
  aheadSummary,
  dayText,
  deleteConfirm,
  durationText,
  estimateFactText,
  futureDayText,
  futureLoadText,
  mainFactText,
  monthHeading,
  offPlanMeta,
  overdueLead,
  planFactText,
  plannedCountText,
  planDayText,
  plannedLine,
  progressText,
  realismText,
  recallTitle,
  repeatText,
  shownText,
  spanText,
  staleLead,
  staleNone,
  staleRest,
} from './labels.ts'
import type { PlanFact } from './period.ts'
import type { PlanLoad, Realism } from './plan.ts'
import type { WeekAhead } from './repeat.ts'

describe('тексты обзора недели — Р-44, Р-46, Р-49', () => {
  const fact = (over: Partial<PlanFact>): PlanFact => ({
    planned: 0,
    done: 0,
    late: 0,
    waiting: 0,
    today: 0,
    ahead: 0,
    mainDays: 0,
    mainDone: 0,
    estimated: 0,
    estPlanned: 0,
    estDone: 0,
    repeats: [],
    ...over,
  })

  it('план против факта — с основанием и хвостом', () => {
    expect(planFactText(fact({}))).toBe('В плане не было ни одного пункта')
    expect(planFactText(fact({ planned: 12, done: 9, late: 2, waiting: 3 }))).toBe(
      'Сделано 9 из 12, из них 2 позже своего дня; 3 ждут решения в «С прошлых дней»',
    )
    expect(planFactText(fact({ planned: 3, done: 1, ahead: 2 }))).toBe('Сделано 1 из 3; 2 впереди')
    // Сегодняшний день не кончился — его открытые не «впереди» (Р-76).
    expect(planFactText(fact({ planned: 4, done: 1, today: 2, ahead: 1 }))).toBe('Сделано 1 из 4; 2 на сегодня; 1 впереди')
  })

  it('главное — по дням, где выбрано; оценки — по скольким пунктам', () => {
    expect(mainFactText(fact({}))).toBe('Главное дело не выбиралось')
    expect(mainFactText(fact({ mainDays: 5, mainDone: 4 }))).toBe('Главное сделано в 4 из 5 дней, где было выбрано')
    expect(estimateFactText(fact({ planned: 4 }))).toBeNull()
    expect(estimateFactText(fact({ planned: 12, estimated: 10, estPlanned: 1800, estDone: 1320 }))).toBe(
      'По оценкам намечено 30 ч по 10 пунктам из 12, сделано пунктов на 22 ч',
    )
  })

  it('повтор, висяки, возврат', () => {
    expect(repeatText({ text: 'Зарядка', days: 6, done: 4 })).toBe('Зарядка — 4 из 6 дней')
    expect(staleLead(7, 30)).toBe('Висят 30 дней и дольше: 7 дел')
    expect(staleNone(28)).toBe('Висяков нет: ни одно дело не лежит без дня 28 дней и дольше')
    expect(staleRest(1)).toBe('Ещё 1 дело — в следующий раз')
    expect(recallTitle(4, { from: '2026-08-10', to: '2026-08-16' })).toBe('4 недели назад · 10–16 августа 2026')
  })
})

const TODAY = '2026-09-13'

function captured(capturedOn: string | null): Note {
  return {
    id: '01A',
    updatedAt: '2026-09-13T10:00:00.000Z',
    text: 'запись',
    kind: 'task',
    capturedOn,
    plannedFor: null,
    status: 'open',
  }
}

const age = (daysBack: number) => ageText(captured(addDays(TODAY, -daysBack)), TODAY)

describe('возраст записи словами', () => {
  it('сегодня, вчера, дни', () => {
    expect(age(0)).toBe('сегодня')
    expect(age(1)).toBe('вчера')
    expect(age(5)).toBe('5 дней назад')
    expect(age(AGE_WEEKS_FROM - 1)).toBe('13 дней назад')
  })

  it('с порога — неделями, месяцами, годами', () => {
    expect(age(AGE_WEEKS_FROM)).toBe('2 недели назад')
    expect(age(AGE_MONTHS_FROM - 1)).toBe('8 недель назад')
    expect(age(AGE_MONTHS_FROM)).toBe('2 месяца назад')
    expect(age(AGE_YEARS_FROM - 1)).toBe('12 месяцев назад')
    expect(age(AGE_YEARS_FROM)).toBe('1 год назад')
  })

  it('без даты — так и сказано; кривая дата — как лежит', () => {
    expect(ageText(captured(null), TODAY)).toBe('без даты')
    expect(ageText(captured('12.03'), TODAY)).toBe('12.03')
  })
})

describe('числа с основанием', () => {
  it('отбор называет скрытое числом', () => {
    expect(shownText(12, 12)).toBe('12 записей')
    expect(shownText(3, 12)).toBe('Показано 3 из 12')
  })

  it('дела замысла — сколько и сколько сделано; мысли — если есть (Р-102)', () => {
    expect(progressText({ total: 0, done: 0, thoughts: 0 })).toBe('дел пока нет')
    expect(progressText({ total: 3, done: 1, thoughts: 0 })).toBe('3 дела, сделано 1')
    expect(progressText({ total: 3, done: 1, thoughts: 2 })).toBe('3 дела, сделано 1 · мыслей 2')
    expect(progressText({ total: 0, done: 0, thoughts: 1 })).toBe('дел пока нет · мыслей 1')
  })
})

describe('подписи', () => {
  it('заголовок месяца с прописной; без даты — своя группа', () => {
    expect(monthHeading('2026-03')).toBe('Март 2026')
    expect(monthHeading(null)).toBe('Без даты')
  })

  it('удаление называет запись началом первой строки', () => {
    expect(deleteConfirm('Купить фильтр\nссылка')).toBe('Удалить запись «Купить фильтр»?')
    expect(deleteConfirm('а'.repeat(50))).toBe(`Удалить запись «${'а'.repeat(40)}…»?`)
  })
})

describe('«Впереди» — Р-121', () => {
  const load = (minutes: number, estimated: number, total: number, spans = 0): PlanLoad => ({ minutes, estimated, total, spans })
  const week = (counts: number[], later = 0, dailyLoad: PlanLoad = load(0, 0, 0)): WeekAhead => ({
    daily: Array.from({ length: dailyLoad.total }, () => ({}) as Note),
    dailyLoad,
    days: counts.map((total) => ({ day: '2026-12-24', notes: [], repeats: [], load: load(0, 0, total) })),
    later: later > 0 ? [{ day: '2027-02-01', notes: Array.from({ length: later }, () => ({}) as Note) }] : [],
  })

  it('день — с названием дня недели', () => {
    expect(aheadDayText('2026-12-24', '2026-12-23')).toBe('завтра, чт')
    expect(aheadDayText('2027-01-03', '2026-12-31')).toBe('3 января 2027, вс')
  })

  it('сколько намечено — с тем, что в сумму не вошло', () => {
    expect(aheadLoadText(load(135, 2, 3))).toBe('3 дела · 2 ч 15 мин, без оценки — 1')
    expect(aheadLoadText(load(30, 1, 1))).toBe('1 дело · 30 мин')
    expect(aheadLoadText(load(0, 0, 2))).toBe('2 дела · без оценки')
    expect(aheadLoadText(load(30, 1, 1, 1))).toBe('1 дело · 30 мин · 1 дело на период')
    expect(aheadLoadText(load(0, 0, 0, 2))).toBe('2 дела на период')
    expect(aheadLoadText(load(0, 0, 0))).toBe('свободно')
  })

  it('будущий день: дата, день недели и через сколько; пустой — «Свободно» — Р-155', () => {
    expect(futureDayText('2027-01-07', '2026-12-31')).toBe('7 января 2027, чт · через 7 дней')
    expect(futureDayText('2027-01-02', '2026-12-31')).toBe('2 января 2027, сб · через 2 дня')
    expect(futureDayText('2027-01-01', '2026-12-31')).toBe('1 января 2027, пт · завтра')
    // Полночь наступила, а на дне набрано: он уже сегодняшний.
    expect(futureDayText('2027-01-01', '2027-01-01')).toBe('1 января 2027, пт · сегодня')
    expect(futureLoadText(load(0, 0, 0))).toBe('Свободно')
    expect(futureLoadText(load(30, 1, 1))).toBe('1 дело · 30 мин')
  })

  it('свёрнутый блок называет ближайшее; пустой — «свободно»', () => {
    expect(aheadSummary(week([3, 0, 2, 0, 0, 4, 0]))).toBe('завтра 3 · за неделю 9')
    expect(aheadSummary(week([0, 2]))).toBe('завтра свободно · за неделю 2')
    expect(aheadSummary(week([0, 0], 2))).toBe('неделя свободна · дальше 2')
    expect(aheadSummary(week([0, 0]))).toBe('свободно')
  })

  it('ежедневные — своим временем: с оценкой, у части, ни у одного — Р-130', () => {
    expect(aheadDailyText(week([], 0, load(45, 2, 2)))).toBe('45 мин')
    expect(aheadDailyText(week([], 0, load(45, 1, 2)))).toBe('45 мин, без оценки — 1')
    expect(aheadDailyText(week([], 0, load(0, 0, 2)))).toBeNull()
    expect(aheadDailyText(week([]))).toBeNull()
  })

  it('свёрнутый блок ежедневные не считает; впереди одни они — так и сказано — Р-130', () => {
    const daily = load(45, 2, 2)
    expect(aheadSummary(week([1, 0, 4], 0, daily))).toBe('завтра 1 · за неделю 5')
    expect(aheadSummary(week([0, 3], 0, daily))).toBe('завтра свободно · за неделю 3')
    expect(aheadSummary(week([0, 0], 0, daily))).toBe('свободно, кроме ежедневных')
    expect(aheadSummary(week([0, 0], 2, daily))).toBe('неделя свободна · дальше 2')
  })
})

describe('план дня', () => {
  const load = (minutes: number, estimated: number, total: number, left: number, spans = 0): Realism => ({
    minutes,
    estimated,
    total,
    spans,
    left,
    over: Math.max(0, minutes - left),
  })

  it('длительность — часами и минутами', () => {
    expect(durationText(45)).toBe('45 мин')
    expect(durationText(120)).toBe('2 ч')
    expect(durationText(90)).toBe('1 ч 30 мин')
  })

  it('реализм — число с основанием и вывод (Р-35)', () => {
    expect(realismText(load(570, 6, 8, 420))).toBe(
      'Намечено 9 ч 30 мин по 6 пунктам из 8 — до конца дня 7 ч: не влезает на 2 ч 30 мин',
    )
    expect(realismText(load(90, 1, 1, 600))).toBe('Намечено 1 ч 30 мин по 1 пункту — до конца дня 10 ч: влезает, в запасе 8 ч 30 мин')
    expect(realismText(load(60, 1, 1, 60))).toBe('Намечено 1 ч по 1 пункту — до конца дня 1 ч: влезает впритык')
  })

  it('оценок нет — посчитать нечего, и это сказано', () => {
    expect(realismText(load(0, 0, 5, 600))).toBe('Влезает ли в день — не посчитать: оценки нет ни у одного из 5 пунктов. Оценка — тап по пункту')
    expect(realismText(load(0, 0, 1, 600))).toBe('Влезает ли в день — не посчитать: у пункта нет оценки. Оценка — тап по пункту')
  })

  it('день плана словами', () => {
    expect(dayText('2026-09-13', TODAY)).toBe('сегодня')
    expect(dayText('2026-09-12', TODAY)).toBe('вчера')
    expect(dayText('2026-09-14', TODAY)).toBe('завтра')
    expect(dayText('2026-09-20', TODAY)).toBe('20 сентября 2026')
    expect(dayText('14.09', TODAY)).toBe('14.09')
    expect(plannedLine('2026-09-14', TODAY)).toBe('Поставлено на завтра')
  })

  it('поставленное в план названо числом и экраном — своим именем устройства', () => {
    expect(plannedCountText(3, 'День')).toBe('Ещё 3 записи в плане — экран «День»')
  })

  it('хвост прошлых дней — сколько ждут решения', () => {
    expect(overdueLead(1)).toBe('1 пункт ждёт решения')
    expect(overdueLead(3)).toBe('3 пункта ждут решения')
    expect(overdueLead(5)).toBe('5 пунктов ждут решения')
  })

  it('сделанное вне плана — откуда оно', () => {
    expect(offPlanMeta(captured(TODAY), TODAY)).toBe('не было в плане')
    expect(offPlanMeta({ ...captured(TODAY), plannedFor: '2026-09-12' }, TODAY)).toBe('из плана на вчера')
    expect(offPlanMeta({ ...captured(TODAY), plannedFor: '2026-09-08', plannedTo: '2026-09-11' }, TODAY)).toBe(
      'из плана на 08.09–11.09',
    )
  })

  it('дело на период — подпись периода; в реализме названо, сколько таких не в счёте (Р-101)', () => {
    const span = { ...captured(TODAY), plannedFor: '2026-10-12', plannedTo: '2026-10-15' }
    expect(spanText(span)).toBe('12.10–15.10')
    expect(spanText({ ...span, plannedTo: '2026-10-12' })).toBeNull()
    expect(spanText(captured(TODAY))).toBeNull()
    expect(planDayText(span, TODAY)).toBe('12.10–15.10')
    expect(planDayText({ ...captured(TODAY), plannedFor: '2026-09-12' }, TODAY)).toBe('вчера')
    expect(realismText(load(90, 1, 2, 600, 1))).toBe(
      'Намечено 1 ч 30 мин по 1 пункту из 2, без 1 дела на период — до конца дня 10 ч: влезает, в запасе 8 ч 30 мин',
    )
    expect(realismText(load(0, 0, 1, 600, 2))).toBe(
      'Влезает ли в день — не посчитать: у пункта нет оценки, без 2 дел на период. Оценка — тап по пункту',
    )
  })
})
