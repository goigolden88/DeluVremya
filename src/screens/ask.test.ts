import { describe, expect, it } from 'vitest'
import { ASK_SPANS, askChoice, askPeriod, askSpans } from '../shared/core/ask.ts'
import { SYNCED_STORES } from '../app/model.ts'
import { KIND_ORDER, KINDS, type Data } from '../registry.ts'
import { ASK_QUESTIONS, ASK_SECTIONS, ASK_UNKNOWN, askMarkdown } from './ask.ts'

// «Спросить ИИ» — Р-113, Я-50 «FamilyCore».

const at = '2026-12-02T10:00:00.000Z'
const day = '2026-12-02'

function data(): Data {
  const empty = Object.fromEntries(SYNCED_STORES.map((store) => [store, []])) as unknown as Data
  return {
    ...empty,
    categories: [{ id: 'cat:чтение', updatedAt: at, name: 'Чтение', order: 1, kind: 'useful' }],
    notes: [
      { id: 'n1', updatedAt: at, text: 'Старая мысль', kind: 'thought', capturedOn: '2026-11-10', plannedFor: null, status: 'open' },
      { id: 'n2', updatedAt: at, text: 'Купить фильтр', kind: 'task', capturedOn: '2026-11-30', plannedFor: null, status: 'open' },
    ],
    time: [
      { id: 't1', updatedAt: at, date: '2026-11-20', categoryId: 'cat:чтение', minutes: 45 },
      { id: 't2', updatedAt: at, date: '2026-11-27', categoryId: 'cat:чтение', minutes: 30 },
      { id: 't3', updatedAt: at, date: '2026-12-01', categoryId: 'cat:чтение', minutes: 60 },
    ],
  }
}

describe('выгрузка «Спросить ИИ»', () => {
  const week = askPeriod('week', day)

  it('за 7 дней — только записи дней периода, период назван в шапке', () => {
    const text = askMarkdown(data(), day, week, KIND_ORDER)
    expect(text).toContain('Период: 26 ноября – 2 декабря 2026.')
    expect(text).toContain('Купить фильтр')
    expect(text).not.toContain('Старая мысль')
    expect(text).toContain('- 27.11 — 30 мин')
    expect(text).toContain('- 01.12 — 1 ч')
    expect(text).not.toContain('20.11')
    expect(text).not.toContain('Разделы:')
  })

  it('выбран один раздел — в тексте только он и строка «Разделы: …»', () => {
    const text = askMarkdown(data(), day, week, ['time'])
    expect(text).toContain(`Разделы: ${KINDS.time.label}.`)
    for (const kind of KIND_ORDER) {
      if (kind === 'time') expect(text).toContain(`## ${KINDS[kind].label}`)
      else expect(text).not.toContain(`## ${KINDS[kind].label}`)
    }
    expect(text).not.toContain('Купить фильтр')
  })

  it('незнакомый раздел не выгружается', () => {
    const text = askMarkdown(data(), day, week, ['time', 'чужое'])
    expect(text).toContain(`Разделы: ${KINDS.time.label}.`)
  })
})

describe('вопросы и разделы «Спросить ИИ»', () => {
  it('вопросов два, id разные, тексты и подписи без цифр', () => {
    expect(ASK_QUESTIONS).toHaveLength(2)
    expect(new Set(ASK_QUESTIONS.map((each) => each.id)).size).toBe(2)
    for (const each of ASK_QUESTIONS) {
      expect(each.text).not.toMatch(/\d/)
      expect(each.label).not.toMatch(/\d/)
    }
    expect(ASK_UNKNOWN).not.toMatch(/\d/)
  })

  it('период и разделы — под вопрос: итог — неделя и всё, задуманное — месяц и три раздела (Р-127)', () => {
    const choice = (id: string) => askChoice(ASK_QUESTIONS, id, ASK_SECTIONS, { span: null, sections: null })
    expect(choice('time')).toEqual({ span: 'week', sections: KIND_ORDER, fits: null })
    expect(choice('plan')).toEqual({ span: 'month', sections: ['note', 'time', 'review'], fits: null })
  })

  it('каждый названный вопросом раздел есть в списке, «Всё время» никто не просит', () => {
    const known = ASK_SECTIONS.map((each) => each.id)
    for (const each of ASK_QUESTIONS) {
      for (const section of each.sections ?? []) expect(known).toContain(section)
      expect(each.span).not.toBe('all')
    }
    expect(askSpans(ASK_QUESTIONS)).toEqual(ASK_SPANS)
  })

  it('разделы — все виды записей в порядке реестра', () => {
    expect(ASK_SECTIONS.map((each) => each.id)).toEqual(KIND_ORDER)
    expect(ASK_SECTIONS.map((each) => each.label)).toEqual(KIND_ORDER.map((kind) => KINDS[kind].label))
  })
})
