import { describe, expect, it } from 'vitest'
import type { Note } from '../../app/model.ts'
import {
  captureDraft,
  captureRepeats,
  NO_DAY_ERROR,
  PAST_DAY_ERROR,
  REPEAT_BATCH,
  repeatDraft,
  repeatLines,
  repeatSplits,
} from './capture.ts'
import { goalIdOf, isUnsorted } from './inbox.ts'
import { repeatedText, repeatPreviewText, repeatSkippedText, savedToList, SPAN_ERROR } from './labels.ts'
import { addToList } from './list.ts'
import { draftOfRule, isPattern, occurrence, patternsOf, undoPatterns, type RuleDraft } from './repeat.ts'

const TODAY = '2026-10-25'

/** Повторы, какие встали бы в пустую базу; ошибка — тест падает. */
function repeatsOf(read: ReturnType<typeof captureRepeats>): Note[] {
  if (read === null || 'error' in read) throw new Error('нет повторов')
  return read.notes
}

describe('дело при записи — день, период, повтор (Р-73, Р-108)', () => {
  it('ничего не выбрано — в неразобранное', () => {
    const read = captureDraft('Позвонить в сервис', TODAY, 'task', { at: 'unsorted' })
    expect(read).not.toBeNull()
    if (read === null || 'error' in read) throw new Error('нет черновика')
    expect(read.note).toMatchObject({ plannedFor: null, status: 'open', kind: 'task' })
    expect(read.note.repeat).toBeUndefined()
    expect(isUnsorted(read.note, new Set())).toBe(true)
  })

  it('пустой текст — записывать нечего, что бы ни было выбрано', () => {
    expect(captureDraft('  ', TODAY, 'task', { at: 'day', day: '', to: null })).toBeNull()
  })

  it('на любой день — в план этого дня, без периода', () => {
    const read = captureDraft('Сдать отчёт', TODAY, 'task', { at: 'day', day: '2026-11-03', to: null })
    expect(read).toMatchObject({ note: { plannedFor: '2026-11-03', text: 'Сдать отчёт' } })
    if (read === null || 'error' in read) throw new Error('нет черновика')
    expect('plannedTo' in read.note).toBe(false)
  })

  it('на день с «По какой день» — на период (Р-101)', () => {
    const read = captureDraft('Ремонт', TODAY, 'task', { at: 'day', day: TODAY, to: '2026-10-30' })
    expect(read).toMatchObject({ note: { plannedFor: TODAY, plannedTo: '2026-10-30' } })
  })

  it('кривой день и период — ошибка, ничего не пишется', () => {
    expect(captureDraft('Ремонт', TODAY, 'task', { at: 'day', day: '', to: null })).toEqual({ error: NO_DAY_ERROR })
    expect(captureDraft('Ремонт', TODAY, 'task', { at: 'day', day: '2026-10-24', to: null })).toEqual({
      error: PAST_DAY_ERROR,
    })
    expect(captureDraft('Ремонт', TODAY, 'task', { at: 'day', day: '2026-10-28', to: '2026-10-28' })).toEqual({
      error: SPAN_ERROR,
    })
  })

  it('повтором — сразу образец: не в плане и не в неразобранном (Р-107)', () => {
    const notes = repeatsOf(captureRepeats('Полить цветы', false, draftOfRule(null, TODAY), [], TODAY))
    expect(notes).toMatchObject([
      {
        text: 'Полить цветы',
        kind: 'task',
        plannedFor: null,
        status: 'open',
        repeat: { from: TODAY, every: 'week', weekdays: [7] },
      },
    ])
    expect(notes.every(isPattern)).toBe(true)
    expect(notes.some((note) => isUnsorted(note, new Set()))).toBe(false)
    expect(patternsOf(notes)).toHaveLength(1)
  })

  it('кривое правило — та же ошибка, что в карточке, ничего не пишется', () => {
    const rule = { ...draftOfRule(null, TODAY), weekdays: [] }
    expect(captureRepeats('Полить цветы', false, rule, [], TODAY)).toEqual({ error: 'Не выбран ни один день недели' })
    const early = { ...draftOfRule(null, TODAY), until: '2026-10-20' }
    expect(captureRepeats('Полить цветы', false, early, [], TODAY)).toEqual({
      error: '«До какого дня» — не раньше первого дня',
    })
  })

  it('у мысли и замысла выбор не действует — в план ставится дело', () => {
    const day = captureDraft('Мысль', TODAY, 'thought', { at: 'day', day: TODAY, to: null })
    expect(day).toMatchObject({ note: { kind: 'thought', plannedFor: null } })
    const goal = captureDraft('Замысел', TODAY, 'goal', { at: 'day', day: TODAY, to: null })
    expect(goal).toMatchObject({ note: { kind: 'goal', plannedFor: null } })
  })

  it('на день и без дня строки не делятся: многострочный текст — одна запись', () => {
    const text = 'Покормить кошку ×3\nУбрать туалет'
    for (const when of [{ at: 'unsorted' }, { at: 'day', day: TODAY, to: null }] as const) {
      expect(captureDraft(text, TODAY, 'task', when)).toMatchObject({ note: { text } })
    }
  })
})

describe('повторы пачкой — Р-146', () => {
  const daily: RuleDraft = { ...draftOfRule(null, TODAY), every: 'daily', until: '2026-10-31' }
  const CAT = 'Покормить кошку ×3\nУбрать туалет'
  const texts = (text: string, whole = false, fresh: readonly Note[] = []) =>
    repeatsOf(captureRepeats(text, whole, daily, fresh, TODAY)).map((note) => note.text)

  it('каждая непустая строка — свой повтор; запятая не делит, любой перенос — делит', () => {
    expect(texts('\n  Покормить кошку, утро \r\n\n   \nУбрать туалет\rПолить цветы\n')).toEqual([
      'Покормить кошку, утро',
      'Убрать туалет',
      'Полить цветы',
    ])
    expect(captureRepeats(' \n\n ', false, daily, [], TODAY)).toBeNull()
  })

  it('«×3» в конце строки — три повтора с подписью, правило у всех одно', () => {
    const notes = repeatsOf(captureRepeats(CAT, false, daily, [], TODAY))
    expect(notes.map((note) => note.text)).toEqual([
      'Покормить кошку · 1 из 3',
      'Покормить кошку · 2 из 3',
      'Покормить кошку · 3 из 3',
      'Убрать туалет',
    ])
    for (const note of notes) {
      expect(note.repeat).toEqual({ from: TODAY, until: '2026-10-31', every: 'days', step: 1 })
      expect(isPattern(note)).toBe(true)
    }
    // Порядок пунктов дня держит id.
    expect(notes.map((note) => note.id)).toEqual(notes.map((note) => note.id).sort())
  })

  it.each(['×3', 'x3', 'х3', '* 3', '*3', '× 3', '(х3)', '(x3)', '(×3)', '(* 3)'])('«корм %s» — три раза в день', (sign) => {
    expect(repeatLines(`корм ${sign}`)).toEqual([{ text: 'корм', times: 3 }])
  })

  it('от двух до девяти; «B12 ×9» — тоже', () => {
    expect(repeatLines('Принять B12 ×9')).toEqual([{ text: 'Принять B12', times: 9 }])
    expect(repeatLines('Умыться ×2')).toEqual([{ text: 'Умыться', times: 2 }])
  })

  it.each([
    'Купить 3 лампочки', 'корм ×1', 'корм ×0', 'корм ×20', 'корм 2x3', 'корм2×3', 'корм×3', 'корм 3', 'корм (3)', 'корм (х3',
    'доска 2 х 3', 'Помыть BMW X3', '×3', '×3 корм', 'корм ×3 утром',
  ])('«%s» остаётся текстом', (text) => {
    expect(repeatLines(text)).toEqual([{ text, times: 1 }])
    expect(repeatSplits(text)).toBe(false)
  })

  it('подсказка: число и названия; длинное — с многоточием, подпись при нём цела', () => {
    expect(repeatPreviewText(repeatDraft(CAT, false, daily, []), false)).toBe(
      'Встанет повторов — 4: Покормить кошку — 3 раза в день · Убрать туалет',
    )
    expect(repeatPreviewText(repeatDraft('Лекарство ×5', false, daily, []), false)).toBe('Встанет повторов — 5: Лекарство — 5 раз в день')
    const long = repeatPreviewText(repeatDraft(`${'Д'.repeat(60)} ×2`, false, daily, []), false)
    expect(long).toBe(`Встанет повторов — 2: ${'Д'.repeat(40)}… — 2 раза в день`)
    expect([repeatSplits(CAT), repeatSplits('Корм ×2'), repeatSplits('Корм\n'), repeatSplits('')]).toEqual([true, true, false, false])
  })

  it('«Одним делом» — весь текст одним повтором', () => {
    expect(texts(CAT, true)).toEqual([CAT])
    expect(repeatPreviewText(repeatDraft(CAT, true, daily, []), true)).toBe('Встанет одним повтором')
  })

  it('такой же живой повтор второй раз не встаёт: регистр и «ё» не в счёт', () => {
    const lying = repeatsOf(captureRepeats('Убрать ёлку', false, daily, [], TODAY))
    const read = captureRepeats('убрать елку\nПокормить кошку', false, daily, lying, TODAY)
    expect(repeatsOf(read).map((note) => note.text)).toEqual(['Покормить кошку'])
    expect(read).toMatchObject({ skipped: 'Уже есть: убрать елку' })
    expect(captureRepeats('Убрать ёлку', false, daily, lying, TODAY)).toEqual({ error: 'Уже есть: Убрать ёлку' })
  })

  it('уже есть все — ошибка; часть «×3» — встают остальные, и видно какие', () => {
    const lying = repeatsOf(captureRepeats(CAT, false, daily, [], TODAY))
    expect(captureRepeats(CAT, false, daily, lying, TODAY)).toEqual({
      error: 'Уже есть: Покормить кошку — 3 раза в день, Убрать туалет',
    })
    const draft = repeatDraft(CAT, false, daily, lying.slice(1))
    expect(repeatPreviewText(draft, false)).toBe('Встанет повторов — 1: Покормить кошку · 1 из 3')
    expect(repeatSkippedText(draft)).toBe('Уже есть: Покормить кошку · 2 из 3, Покормить кошку · 3 из 3, Убрать туалет')
  })

  it('другое правило, остановленный повтор и обычное дело не мешают', () => {
    const [lying] = repeatsOf(captureRepeats('Убрать туалет', false, daily, [], TODAY))
    if (!lying) throw new Error('нет повтора')
    const { repeat: _repeat, ...plain } = lying
    const others: Note[] = [
      { ...lying, repeat: { from: TODAY, until: '2026-10-31', every: 'days', step: 2 } },
      { ...lying, repeat: { from: TODAY, until: '2026-10-31', every: 'week', weekdays: [1, 3] } },
      { ...lying, deleted: true },
      { ...lying, status: 'done' },
      plain,
    ]
    expect(texts('Убрать туалет', false, others)).toEqual(['Убрать туалет'])
    // Порядок полей и дней в записи — не другое правило.
    const weekly = { ...daily, every: 'week' as const, weekdays: [1, 3] }
    const same: Note = { ...lying, repeat: { weekdays: [3, 1], every: 'week', until: '2026-10-31', from: TODAY } }
    expect(captureRepeats('Убрать туалет', false, weekly, [same], TODAY)).toHaveProperty('error')
  })

  describe('повтор, который уже идёт, — Р-148', () => {
    /** Встаёт ли новый повтор, когда живой с тем же текстом идёт по правилу `lying`. */
    const stands = (lying: NonNullable<Note['repeat']>, rule: Partial<RuleDraft>): boolean => {
      const [note] = repeatsOf(captureRepeats('Кошка', false, daily, [], TODAY))
      if (!note) throw new Error('нет повтора')
      const read = captureRepeats('кошка', false, { ...daily, ...rule }, [{ ...note, repeat: lying }], TODAY)
      if (read === null || 'notes' in read) return read !== null
      expect(read).toEqual({ error: 'Уже есть: кошка' })
      return false
    }
    const START = '2026-10-24'
    const everyDay = { from: START, until: '2026-10-31', every: 'days', step: 1 } as const

    it('та же пачка назавтра не встаёт: живой начат раньше и кончается тогда же', () => {
      expect(stands(everyDay, {})).toBe(false)
      const lying = repeatsOf(captureRepeats(CAT, false, daily, [], TODAY))
      expect(captureRepeats(CAT, false, { ...daily, from: '2026-10-26' }, lying, '2026-10-26')).toEqual({
        error: 'Уже есть: Покормить кошку — 3 раза в день, Убрать туалет',
      })
    })

    it('живой без конца или кончается позже — не встаёт; новый длиннее или без конца — встаёт', () => {
      expect(stands({ from: START, every: 'days', step: 1 }, {})).toBe(false)
      expect(stands({ from: START, every: 'days', step: 1 }, { until: '' })).toBe(false)
      expect(stands(everyDay, { until: '2026-10-30' })).toBe(false)
      expect(stands(everyDay, { until: '2026-11-01' })).toBe(true)
      expect(stands(everyDay, { until: '' })).toBe(true)
    })

    it('новый начинается раньше живого — встаёт', () => {
      expect(stands(everyDay, { from: '2026-10-23' })).toBe(true)
      expect(stands({ ...everyDay, from: '2026-10-26' }, {})).toBe(true)
      expect(stands({ from: '2026-10-26', every: 'week', weekdays: [1, 3] }, { every: 'week', weekdays: [1, 3] })).toBe(true)
      expect(stands({ from: '2026-10-26', every: 'month', monthDay: 5 }, { every: 'month', monthDay: '5' })).toBe(true)
    })

    it('«каждые 3 дня»: со сдвигом — другие дни, встаёт; в те же дни — нет', () => {
      const third = { from: START, every: 'days', step: 3 } as const
      const rule = { every: 'days', step: '3' } as const
      expect(stands(third, { ...rule, from: '2026-10-25' })).toBe(true)
      expect(stands(third, { ...rule, from: '2026-10-26' })).toBe(true)
      expect(stands(third, { ...rule, from: '2026-10-27' })).toBe(false)
    })

    it('по дням недели и по числу первый день дней не сдвигает', () => {
      const weekly = { from: START, every: 'week', weekdays: [1, 3] } as const
      expect(stands({ ...weekly, weekdays: [3, 1] }, { every: 'week', weekdays: [1, 3] })).toBe(false)
      expect(stands({ ...weekly, weekdays: [1, 3] }, { every: 'week', weekdays: [1] })).toBe(true)
      expect(stands({ from: START, every: 'month', monthDay: 5 }, { every: 'month', monthDay: '5' })).toBe(false)
      expect(stands({ from: START, every: 'month', monthDay: 5 }, { every: 'month', monthDay: '6' })).toBe(true)
    })
  })

  it('набрано дважды — встаёт один раз, и это сказано', () => {
    const read = captureRepeats('Корм\nкорм\nВода', false, daily, [], TODAY)
    expect(repeatsOf(read).map((note) => note.text)).toEqual(['Корм', 'Вода'])
    expect(read).toMatchObject({ skipped: 'Набрано дважды: корм' })
  })

  it('больше предела за раз не ставится; ровно предел — ставится', () => {
    const lines = (count: number) => Array.from({ length: count }, (_, i) => `Дело ${i}`).join('\n')
    expect(texts(lines(REPEAT_BATCH))).toHaveLength(REPEAT_BATCH)
    expect(captureRepeats(lines(REPEAT_BATCH + 1), false, daily, [], TODAY)).toEqual({
      error: 'За раз — не больше 20 повторов, а набрано 21: запишите частями',
    })
    expect(captureRepeats('А ×9\nБ ×9\nВ ×3', false, daily, [], TODAY)).toHaveProperty('error')
    expect(texts(lines(REPEAT_BATCH + 1), true)).toHaveLength(1)
  })

  it('замысел из «Куда» — у каждого из пачки', () => {
    const notes = repeatsOf(captureRepeats(CAT, false, daily, [], TODAY, 'G'))
    expect(notes.map(goalIdOf)).toEqual(['G', 'G', 'G', 'G'])
    const goal: Note = { ...(notes[0] as Note), id: 'G', kind: 'goal', text: 'Кошка' }
    expect(repeatedText(4, goal)).toBe('Поставлено повторов — 4 к замыслу «Кошка»')
    expect(repeatedText(4, null)).toBe('Поставлено повторов — 4')
  })

  it('«Отменить» убирает только пачку, вместе с её пунктами на сегодня', () => {
    const [other] = repeatsOf(captureRepeats('Зарядка', false, daily, [], TODAY))
    const notes = repeatsOf(captureRepeats(CAT, false, daily, [], TODAY))
    if (!other) throw new Error('нет повтора')
    const items = [other, ...notes].map((note) => occurrence(note, TODAY))
    const undone = undoPatterns(notes, [other, ...notes, ...items], TODAY)
    expect(undone.every((note) => note.deleted)).toBe(true)
    expect(undone.map((note) => note.id).sort()).toEqual([...notes, ...items.slice(1)].map((note) => note.id).sort())
    // Остановленный тем временем в другом окне — уже не наш.
    expect(undoPatterns(notes, notes.map((note) => ({ ...note, deleted: true })), TODAY)).toEqual([])
  })
})

describe('«Куда» при записи — Р-143', () => {
  const noteOf = (read: ReturnType<typeof captureDraft>): Note => {
    if (read === null || 'error' in read) throw new Error('нет черновика')
    return read.note
  }
  const shop: Note = {
    id: 'L', updatedAt: '2026-10-01T10:00:00.000Z', text: 'Покупки', kind: 'goal', list: true, capturedOn: '2026-10-01', plannedFor: null, status: 'dropped',
  }

  it('не выбрано — запись ровно как раньше, без связей', () => {
    const plain = noteOf(captureDraft('Краска', TODAY, 'task', { at: 'unsorted' }))
    const chosen = noteOf(captureDraft('Краска', TODAY, 'task', { at: 'unsorted' }, null))
    expect('refs' in plain).toBe(false)
    expect({ ...chosen, id: '', updatedAt: '' }).toEqual({ ...plain, id: '', updatedAt: '' })
  })

  it('к замыслу — дело и мысль; у замысла выбор не действует', () => {
    expect(noteOf(captureDraft('Краска', TODAY, 'task', { at: 'unsorted' }, 'G')).refs).toEqual(['note:G'])
    expect(noteOf(captureDraft('Мысль', TODAY, 'thought', { at: 'unsorted' }, 'G')).refs).toEqual(['note:G'])
    expect(noteOf(captureDraft('Замысел', TODAY, 'goal', { at: 'unsorted' }, 'G')).refs).toBeUndefined()
  })

  it('к замыслу вместе с днём, периодом и повтором; пункт повтора — тоже к нему', () => {
    const day = captureDraft('Краска', TODAY, 'task', { at: 'day', day: TODAY, to: '2026-10-30' }, 'G')
    expect(noteOf(day)).toMatchObject({ plannedFor: TODAY, plannedTo: '2026-10-30', refs: ['note:G'] })
    const [pattern] = repeatsOf(captureRepeats('Полив', false, draftOfRule(null, TODAY), [], TODAY, 'G'))
    if (!pattern) throw new Error('нет повтора')
    expect(isPattern(pattern)).toBe(true)
    expect(goalIdOf(pattern)).toBe('G')
    expect(goalIdOf(occurrence(pattern, TODAY))).toBe('G')
    expect(captureDraft('Краска', TODAY, 'task', { at: 'day', day: '', to: null }, 'G')).toEqual({ error: NO_DAY_ERROR })
  })

  it('в список: строка — пунктами, «Одним пунктом» — одной записью; открытое там не встаёт', () => {
    const { notes, skipped } = addToList('хлеб, молоко 1,5 л, соль', false, 'L', [shop], TODAY)
    expect(skipped).toBe('')
    expect(notes.map((each) => each.text)).toEqual(['хлеб', 'молоко 1,5 л', 'соль'])
    for (const each of notes) {
      expect(each).toMatchObject({ kind: 'task', status: 'open', plannedFor: null, capturedOn: TODAY, refs: ['list:L'] })
      expect(isUnsorted(each, new Set(['L']))).toBe(false)
    }
    const again = addToList('Хлеб, краска', false, 'L', [shop, ...notes], TODAY)
    expect(again.notes.map((each) => each.text)).toEqual(['краска'])
    expect(again.skipped).toBe('Уже есть: Хлеб')
    expect(addToList('Краска белая, 1 л', true, 'L', [shop], TODAY).notes.map((each) => each.text)).toEqual(['Краска белая, 1 л'])
    expect(savedToList(notes.length, 'Покупки')).toBe('Записано 3 в список «Покупки»')
  })
})
