import { TimeScreen } from '../modules/time/TimeScreen.tsx'
import { dayReminderOn } from './dayReminder.ts'
import { useTimedThings } from './timedThings.ts'

/** «Учёт»: экран модуля времени и то, чего модуль не знает сам, — дело таймера (Р-149) и придёт ли напоминание. */
export function Time() {
  return <TimeScreen reminds={dayReminderOn} things={useTimedThings()} />
}
