import { describe, expect, it } from 'vitest'
import type { Note } from '../../app/model.ts'
import { importNotes } from './import.ts'

const NOW = '2026-09-13T10:00:00.000Z'

function note(text: string, capturedOn: string | null, extra: Partial<Note> = {}): Note {
  return {
    id: `${text}-${capturedOn}`,
    updatedAt: NOW,
    text,
    kind: 'task',
    capturedOn,
    plannedFor: null,
    status: 'open',
    ...extra,
  }
}

function run(raw: unknown, notes: Note[] = []) {
  let counter = 0
  return importNotes(raw, { notes }, { newId: () => `n${++counter}`, now: NOW })
}

describe('раздел «notes» импорта — Р-08', () => {
  it('одного текста хватает: дело, без даты, открыто, не в плане', () => {
    const plan = run([{ text: '  Заменить лампу  ' }])
    expect(plan.issues).toEqual([])
    expect(plan.writes.notes).toEqual([
      {
        id: 'n1',
        updatedAt: NOW,
        text: 'Заменить лампу',
        kind: 'task',
        capturedOn: null,
        plannedFor: null,
        status: 'open',
      },
    ])
    expect(plan.added).toEqual([{ count: 1, forms: ['заметка', 'заметки', 'заметок'] }])
  })

  it('вид: мысль и замысел — свои, регистр не важен; чужое слово — в отчёт', () => {
    const plan = run([
      { text: 'На ходу думается лучше', kind: 'thought' },
      { text: 'Научиться плавать', kind: ' Goal ' },
      { text: 'Непонятное', kind: 'idea' },
    ])
    expect(plan.writes.notes?.map((each) => each.kind)).toEqual(['thought', 'goal'])
    expect(plan.issues.map((each) => [each.title, each.reason])).toEqual([
      ['«Непонятное»', 'вид «idea» — не "task", "thought" или "goal"'],
    ])
  })

  it('дата: день — принимается; только месяц, кривая и будущая — в отчёт с причиной', () => {
    const plan = run([
      { text: 'Март', date: '2026-03-12' },
      { text: 'Месяц', date: '2026-03' },
      { text: 'Кривая', date: '12.03.2026' },
      { text: 'Будущая', date: '2026-09-14' },
      { text: 'Пустая', date: '' },
    ])
    expect(plan.writes.notes?.map((each) => [each.text, each.capturedOn])).toEqual([
      ['Март', '2026-03-12'],
      ['Пустая', null],
    ])
    expect(plan.issues.map((each) => each.reason)).toEqual([
      'дата «2026-03» — только месяц; не пиши её, и заметка ляжет без даты',
      'дата «12.03.2026» — не ГГГГ-ММ-ДД',
      'дата 2026-09-14 ещё не наступила — заметка про то, что уже записано',
    ])
  })

  it('текст обязателен; не строка — в отчёт, запись названа номером', () => {
    const plan = run([{ date: '2026-03-12' }, { text: 5 }, { text: '   ' }])
    expect(plan.issues.map((each) => [each.title, each.reason])).toEqual([
      ['заметка 1', 'нет текста ("text")'],
      ['заметка 2', 'текст «5» — не строка'],
      ['заметка 3', 'нет текста ("text")'],
    ])
    expect(plan.writes.notes).toEqual([])
  })

  it('только добавляет: совпавшее по тексту и дню с базой и повтор в файле пропускаются', () => {
    const plan = run(
      [
        { text: 'Лампа', date: '2026-03-12' },
        { text: 'Лампа', date: '2026-03-13' },
        { text: 'Без даты' },
        { text: 'Без даты' },
      ],
      [note('Лампа', '2026-03-12')],
    )
    expect(plan.writes.notes?.map((each) => [each.text, each.capturedOn])).toEqual([
      ['Лампа', '2026-03-13'],
      ['Без даты', null],
    ])
    expect(plan.skipped).toBe(2)
  })

  it('удалённая заметка не мешает загрузить такую же заново', () => {
    const plan = run([{ text: 'Лампа', date: '2026-03-12' }], [note('Лампа', '2026-03-12', { deleted: true })])
    expect(plan.writes.notes).toHaveLength(1)
  })

  it('раздел не список — в отчёт целиком', () => {
    expect(run({ text: 'одна' }).issues).toHaveLength(1)
  })
})

/** Сегодня в `NOW` — воскресенье, 13 сентября 2026. */
const TODAY = '2026-09-13'

describe('планы от ИИ — Р-147', () => {
  /** Записи без id и времени правки: их даёт контекст. */
  const written = (raw: unknown, notes: Note[] = []) =>
    (run(raw, notes).writes.notes ?? []).map(({ id: _id, updatedAt: _updatedAt, ...rest }) => rest)
  const summary = (raw: unknown, notes: Note[] = []) => run(raw, notes).notes?.map((each) => `${each.title}: ${each.text}`)
  const reasons = (record: object, notes: Note[] = []) => {
    const plan = run([{ text: 'Дело', ...record }], notes)
    expect(plan.writes.notes).toEqual([])
    return plan.issues.map((each) => each.reason)
  }
  const task = { kind: 'task', capturedOn: TODAY, plannedFor: null, status: 'open' }
  const daily = { every: 'days', from: '2026-09-14', until: '2026-09-20' }

  it('"day" — в план на день, записано сегодня; своя "date" остаётся', () => {
    const raw = [
      { text: 'К врачу в десять', day: '2026-09-15' },
      { text: 'Сегодняшнее', day: TODAY, date: '2026-03-12' },
    ]
    expect(written(raw)).toEqual([
      { ...task, text: 'К врачу в десять', plannedFor: '2026-09-15' },
      { ...task, text: 'Сегодняшнее', plannedFor: TODAY, capturedOn: '2026-03-12' },
    ])
    expect(run(raw).added).toEqual([{ count: 2, forms: ['дело в план', 'дела в план', 'дел в план'] }])
    expect(summary(raw)).toEqual(['«К врачу в десять»: 15.09', '«Сегодняшнее»: 13.09'])
  })

  it('"day" и "to" — одно дело на период', () => {
    const raw = [{ text: 'Сдать отчёт', day: TODAY, to: '2026-09-18' }]
    expect(written(raw)).toEqual([{ ...task, text: 'Сдать отчёт', plannedFor: TODAY, plannedTo: '2026-09-18' }])
    expect(summary(raw)).toEqual(['«Сдать отчёт»: 13.09–18.09'])
  })

  it('"repeat" — образцом повтора: дни, неделя, месяц; первый день не назван — сегодня', () => {
    const raw = [
      { text: 'Зарядка', repeat: { every: 'days' } },
      { text: 'Полив', repeat: { every: ' Days ', from: '2026-09-14', step: 3 } },
      { text: 'Бассейн', repeat: { every: 'week', weekdays: [4, 1, 4], until: '2026-12-31' } },
      { text: 'Интернет', repeat: { every: 'month', monthDay: 5 } },
    ]
    expect(run(raw).issues).toEqual([])
    expect(written(raw)).toEqual([
      { ...task, text: 'Зарядка', repeat: { every: 'days', from: TODAY, step: 1 } },
      { ...task, text: 'Полив', repeat: { every: 'days', from: '2026-09-14', step: 3 } },
      { ...task, text: 'Бассейн', repeat: { every: 'week', from: TODAY, until: '2026-12-31', weekdays: [1, 4] } },
      { ...task, text: 'Интернет', repeat: { every: 'month', from: TODAY, monthDay: 5 } },
    ])
    expect(summary(raw)).toEqual([
      '«Зарядка»: каждый день, с 13.09',
      '«Полив»: каждые 3 дня, с 14.09',
      '«Бассейн»: по пн, чт, 13.09–31.12',
      '«Интернет»: каждый месяц 5-го, с 13.09',
    ])
    expect(run(raw).added).toEqual([{ count: 4, forms: ['повтор', 'повтора', 'повторов'] }])
  })

  it('кошка целиком: три раза в день — три повтора, рядом туалет; второй раз — «уже есть»', () => {
    const raw = [
      { text: 'Покормить кошку', repeat: daily, times: 3 },
      { text: 'Убрать туалет', repeat: daily },
    ]
    const plan = run(raw)
    expect(plan.writes.notes?.map((each) => each.text)).toEqual([
      'Покормить кошку · 1 из 3',
      'Покормить кошку · 2 из 3',
      'Покормить кошку · 3 из 3',
      'Убрать туалет',
    ])
    expect(plan.added).toEqual([{ count: 4, forms: ['повтор', 'повтора', 'повторов'] }])
    expect(summary(raw)).toEqual([
      '«Покормить кошку» 3 раза в день: каждый день, 14.09–20.09',
      '«Убрать туалет»: каждый день, 14.09–20.09',
    ])

    const again = run(raw, plan.writes.notes)
    expect(again.writes.notes).toEqual([])
    expect([again.skipped, again.issues, again.notes]).toEqual([4, [], []])

    // Одно кормление остановили — встаёт только оно.
    const stopped = (plan.writes.notes ?? []).map((each, at) => (at === 1 ? { ...each, deleted: true } : each))
    expect(written(raw, stopped).map((each) => each.text)).toEqual(['Покормить кошку · 2 из 3'])
    expect(summary(raw, stopped)).toEqual(['«Покормить кошку» — 2 из 3: каждый день, 14.09–20.09'])
  })

  it('"estimate" и "goal" — и у дела на день, и у повтора, и у дела без дня', () => {
    const goal = note('Мастерская\nзачем она', '2026-03-01', { id: 'g1', kind: 'goal' })
    const refs = ['note:g1']
    const raw = [
      { text: 'Стол', day: TODAY, estimate: 90, goal: 'мастерская' },
      { text: 'Подмести', repeat: { every: 'days' }, estimate: '15', goal: ' МАСТЕРСКАЯ ' },
      { text: 'Краска', estimate: 1440, goal: 'Мастерская' },
    ]
    expect(run(raw, [goal]).issues).toEqual([])
    expect(written(raw, [goal]).map(({ text, estMin, refs: own, capturedOn }) => [text, estMin, own, capturedOn])).toEqual([
      ['Стол', 90, refs, TODAY],
      ['Подмести', 15, refs, TODAY],
      // Дня нет — дату старой заметке не выдумывают (Р-08).
      ['Краска', 1440, refs, null],
    ])
  })

  it('замысла нет, их два, он достигнут или это список — дело без замысла, и сводка это называет', () => {
    const goal = (id: string, text: string, extra: Partial<Note> = {}) =>
      note(text, '2026-03-01', { id, kind: 'goal', ...extra })
    const lying = [
      goal('g1', 'Ёлка'),
      goal('g2', 'елка'),
      goal('g3', 'Готово', { status: 'done' }),
      goal('g4', 'Покупки', { list: true, status: 'dropped' }),
    ]
    const raw = [
      { text: 'Раз', goal: 'Дача' },
      { text: 'Два', day: TODAY, goal: 'Ёлка' },
      { text: 'Три', goal: 'Готово' },
      { text: 'Четыре', goal: 'Покупки' },
    ]
    const plan = run(raw, lying)
    expect(plan.writes.notes?.map((each) => [each.kind, each.refs])).toEqual(Array(4).fill(['task', undefined]))
    expect(plan.issues).toEqual([])
    expect(summary(raw, lying)).toEqual([
      '«Раз»: замысла «Дача» в работе нет — будет без замысла',
      '«Два»: замыслов «Ёлка» в работе 2 — будет без замысла',
      '«Три»: замысла «Готово» в работе нет — будет без замысла',
      '«Четыре»: замысла «Покупки» в работе нет — будет без замысла',
      '«Два»: 13.09',
    ])
  })

  it.each([
    [{ day: '2026-09-12' }, 'день 2026-09-12 уже прошёл'],
    [{ day: '15.09.2026' }, 'день «15.09.2026» — не ГГГГ-ММ-ДД'],
    [{ day: '2026-09' }, 'день «2026-09» — не ГГГГ-ММ-ДД'],
    [{ to: '2026-09-15' }, '"to" без "day" — у периода нет первого дня'],
    [{ day: TODAY, to: 'пятница' }, 'последний день «пятница» — не ГГГГ-ММ-ДД'],
    [{ day: TODAY, to: TODAY }, 'последний день 2026-09-13 — не позже первого, 2026-09-13'],
    [{ day: TODAY, repeat: { every: 'days' } }, '"day" и "repeat" вместе — либо день, либо повтор'],
    [{ times: 3 }, '"times" без "repeat" — сколько раз в день бывает только у повтора'],
    [{ day: TODAY, times: 3 }, '"times" без "repeat" — сколько раз в день бывает только у повтора'],
    [{ repeat: { every: 'days' }, times: 1 }, 'раз в день «1» — не целое число от 2 до 9'],
    [{ repeat: { every: 'days' }, times: 10 }, 'раз в день «10» — не целое число от 2 до 9'],
    [{ repeat: { every: 'days' }, times: 2.5 }, 'раз в день «2.5» — не целое число от 2 до 9'],
    [{ repeat: 'daily' }, 'повтор «daily» — не объект с полем "every"'],
    [{ repeat: { from: TODAY } }, 'у повтора нет "every"'],
    [{ repeat: { every: 'year' } }, 'повтор «year» — не "days", "week" или "month"'],
    [{ repeat: { every: 'days', times: 3 } }, 'поля "times" у повтора "days" не бывает'],
    [{ repeat: { every: 'week', weekdays: [1], step: 2 } }, 'поля "step" у повтора "week" не бывает'],
    [{ repeat: { every: 'days', from: 'завтра' } }, 'первый день повтора «завтра» — не ГГГГ-ММ-ДД'],
    [{ repeat: { every: 'days', until: '2026-10' } }, 'последний день повтора «2026-10» — не ГГГГ-ММ-ДД'],
    [
      { repeat: { every: 'days', from: '2026-09-20', until: '2026-09-15' } },
      'последний день повтора 2026-09-15 раньше первого, 2026-09-20',
    ],
    [{ repeat: { every: 'days', from: '2026-09-01', until: '2026-09-12' } }, 'последний день повтора 2026-09-12 уже прошёл'],
    [{ repeat: { every: 'days', step: 0 } }, 'каждые сколько дней — целое число от 1 до 365'],
    [{ repeat: { every: 'days', step: 366 } }, 'каждые сколько дней — целое число от 1 до 365'],
    [{ repeat: { every: 'week' } }, 'не выбран ни один день недели'],
    [{ repeat: { every: 'week', weekdays: [1, 8] } }, 'дни недели «[1,8]» — не список чисел от 1 до 7'],
    [{ repeat: { every: 'week', weekdays: 'пн' } }, 'дни недели «пн» — не список чисел от 1 до 7'],
    [{ repeat: { every: 'month' } }, 'число месяца — от 1 до 31'],
    [{ repeat: { every: 'month', monthDay: 32 } }, 'число месяца — от 1 до 31'],
    [{ estimate: 0 }, '«0»: оценка — целое число минут от 1 до 1440'],
    [{ estimate: 1441 }, '«1441»: оценка — целое число минут от 1 до 1440'],
    [{ day: TODAY, estimate: 'час' }, '«час»: оценка — целое число минут от 1 до 1440'],
    [{ goal: 5 }, 'замысел «5» — не строка'],
  ])('кривое — в отчёт с причиной: %j', (record, reason) => {
    expect(reasons(record)).toEqual([reason])
  })

  it('поля плана у мысли и замысла — в отчёт; пустые — как будто их нет', () => {
    const fields = { day: TODAY, to: '2026-09-15', repeat: { every: 'days' }, times: 3, estimate: 30, goal: 'Дача' }
    for (const [name, value] of Object.entries(fields)) {
      for (const kind of ['thought', 'goal']) {
        expect(reasons({ kind, [name]: value })).toEqual([`"${name}" бывает только у дела`])
      }
    }
    const empty = { day: null, to: '', repeat: null, times: null, estimate: '', goal: null }
    expect(written([{ text: 'Мысль', kind: 'thought', ...empty }])).toEqual([
      { ...task, kind: 'thought', text: 'Мысль', capturedOn: null },
    ])
  })

  it('дело с днём: ключ — текст и день; сделанное не встаёт, удалённое встаёт; другой день — другое дело', () => {
    const raw = [{ text: 'К врачу', day: '2026-09-15' }]
    const lying = (extra: Partial<Note>) => [note('К врачу', '2026-09-10', { plannedFor: '2026-09-15', ...extra })]
    expect(run(raw, lying({})).skipped).toBe(1)
    expect(run(raw, lying({ status: 'done', doneOn: '2026-09-13' })).skipped).toBe(1)
    expect(written(raw, lying({ deleted: true }))).toHaveLength(1)
    expect(written(raw, lying({ plannedFor: '2026-09-16' }))).toHaveLength(1)
    // Такое же, но без дня, лежит в неразобранном — в план всё равно встаёт.
    expect(written(raw, lying({ plannedFor: null }))).toHaveLength(1)
    // Дважды в одном файле — один раз.
    expect(written([...raw, { text: 'к  врачу', day: '2026-09-15' }])).toHaveLength(1)
  })

  it('тот же ответ, загруженный позже: прошедшее, но лежащее в базе — «уже есть», а не ошибка', () => {
    const raw = [
      { text: 'К врачу', day: '2026-09-10' },
      { text: 'Кошка', repeat: { every: 'days', from: '2026-09-05', until: '2026-09-10' } },
      // Первый день не назван: повтор начат в день прошлой загрузки.
      { text: 'Зарядка', repeat: { every: 'days' } },
    ]
    const rule = { every: 'days', step: 1, from: '2026-09-05' } as const
    const lying = [
      note('К врачу', '2026-09-05', { plannedFor: '2026-09-10' }),
      note('Кошка', '2026-09-05', { repeat: { ...rule, until: '2026-09-10' } }),
      note('Зарядка', '2026-09-05', { repeat: rule }),
    ]
    const plan = run(raw, lying)
    expect([plan.writes.notes, plan.skipped, plan.issues]).toEqual([[], 3, []])
    // Правило другое — повтор другой.
    expect(written([{ text: 'Зарядка', repeat: { every: 'days', step: 2 } }], lying)).toHaveLength(1)
    // Начинается позже — ещё не он.
    const later = [note('Зарядка', '2026-09-05', { repeat: { ...rule, from: '2026-10-01' } })]
    expect(written([{ text: 'Зарядка', repeat: { every: 'days' } }], later)).toHaveLength(1)
  })

  it('повтор, который уже идёт: с "from" — правило формы, без него первый день любой — Р-148', () => {
    const lying = (repeat: Note['repeat']) => [note('Кошка', '2026-09-05', { repeat })]
    const stands = (repeat: object, own: Note['repeat']) => written([{ text: 'Кошка', repeat }], lying(own)).length > 0
    const everyDay = { every: 'days', step: 1, from: '2026-09-05', until: '2026-09-20' } as const

    // Живой начат раньше и кончается не раньше — второй не встаёт.
    expect(run([{ text: 'Кошка', repeat: daily }], lying(everyDay)).skipped).toBe(1)
    expect(stands(daily, everyDay)).toBe(false)
    expect(stands(daily, { ...everyDay, until: undefined })).toBe(false)
    expect(stands({ ...daily, until: '2026-09-21' }, everyDay)).toBe(true)
    expect(stands({ ...daily, from: '2026-09-04' }, everyDay)).toBe(true)
    expect(stands({ ...daily, from: TODAY }, { ...everyDay, from: '2026-09-14' })).toBe(true)

    // Каждые 3 дня с 5-го: 14-е — его день, 13-е — нет; без "from" первый день не сверяется.
    const third = { every: 'days', step: 3, from: '2026-09-05' } as const
    expect(stands({ every: 'days', step: 3, from: '2026-09-14' }, third)).toBe(false)
    expect(stands({ every: 'days', step: 3, from: TODAY }, third)).toBe(true)
    expect(stands({ every: 'days', step: 3 }, third)).toBe(false)
    // И без "from" конец сверяется тем же правилом: живой без конца уже стоит во все дни.
    expect(stands({ every: 'days', until: '2026-09-20' }, { ...everyDay, until: undefined })).toBe(false)
    expect(stands({ every: 'days' }, everyDay)).toBe(true)
  })

  it('день дальше года — в сводке с годом: ошибку ИИ видно', () => {
    expect(summary([{ text: 'Далеко', day: '2028-01-02' }])).toEqual(['«Далеко»: 02.01.2028'])
  })
})
