import { useToday } from '../../shared/ui/useToday.ts'
import { pastForEstimate, type DoneThing } from './fromPlan.ts'
import { pastTimeLine } from './labels.ts'
import { useBlocks } from './useBlocks.ts'

/**
 * Подсказка у оценки дела (Р-151): сколько то же дело заняло в прошлый раз.
 * Только текст: оценку ставит человек. Прошлого раза нет — строки нет.
 */
export function PreviousTime({ thing }: { thing: DoneThing }) {
  const time = useBlocks()
  const today = useToday()

  if (time.status === 'failed') return <p className="error">Блоки времени не прочитались: {time.error}</p>
  if (time.status !== 'ready') return null
  const past = pastForEstimate(time.blocks, thing)
  return past && <span className="muted previous-time">{pastTimeLine(past.minutes, past.date, today)}</span>
}
