import { Fragment } from 'react'
import { amountParts } from './labels.ts'

/**
 * Время, которое переносится между «1 ч» и «30 мин», но не между числом
 * и его единицей: узкой колонке таблицы и фразе на телефоне.
 */
export function Amount({ text }: { text: string }) {
  return amountParts(text).map((part, index) => (
    <Fragment key={index}>
      {index > 0 && ' '}
      {/^\d/.test(part) ? <span className="amount">{part}</span> : part}
    </Fragment>
  ))
}
