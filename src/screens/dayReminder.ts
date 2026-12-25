/**
 * Придёт ли на этом устройстве напоминание о пустом дне: напоминания включены
 * и тема не снята. Модулю учёта это отдают экран и `app.tsx`: о `notify.ts`
 * модуль не знает.
 *
 * Снятая тема молчит и тогда, когда напоминает не звонок, а браузер:
 * ядро отбирает темы до того, как решить, кто напомнит.
 */

import { DAY_TOPIC, reminders } from '../notify.ts'

export async function dayReminderOn(): Promise<boolean> {
  if ((await reminders.reminderStatus()) !== 'on') return false
  const prefs = await reminders.bell?.readPrefs()
  return !prefs?.off.includes(DAY_TOPIC)
}
