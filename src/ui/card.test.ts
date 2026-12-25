import { describe, expect, it } from 'vitest'
import { createCards } from './card.ts'

/** Список карточек с подставным вопросом: `answer` — «Уйти», без него — «Остаться». */
function list() {
  const log: string[] = []
  let pending: (() => void) | null = null
  const cards = createCards(
    () => log.push('закрыта'),
    (go) => {
      log.push('вопрос')
      pending = go
    },
  )
  return { cards, log, leave: () => pending?.() }
}

describe('карточки списка — Р-132', () => {
  it('чистая карточка не спрашивает и не закрывается', () => {
    const { cards, log } = list()
    cards.ask(() => log.push('дело'))
    expect(log).toEqual(['дело'])
  })

  it('набрано — сначала вопрос; дело — только после согласия, карточка закрыта', () => {
    const { cards, log, leave } = list()
    cards.hold()
    cards.ask(() => log.push('дело'))
    expect(log).toEqual(['вопрос'])
    leave()
    expect(log).toEqual(['вопрос', 'закрыта', 'дело'])
  })

  it('записали или стёрли — вопроса больше нет', () => {
    const { cards, log } = list()
    const free = cards.hold()
    free()
    cards.ask(() => log.push('дело'))
    expect(log).toEqual(['дело'])
  })

  it('форма отправляет себя: о себе не спрашивает, о соседней в той же карточке — да', () => {
    const { cards, log } = list()
    const free = cards.hold()
    cards.ask(() => log.push('правило'), true)
    expect(log).toEqual(['правило'])

    cards.hold()
    cards.ask(() => log.push('правило'), true)
    expect(log).toEqual(['правило', 'вопрос'])

    // Своё не набрано, набран только текст — тоже вопрос.
    free()
    cards.ask(() => log.push('правило'), false)
    expect(log).toEqual(['правило', 'вопрос', 'вопрос'])
  })
})
