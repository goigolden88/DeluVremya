/**
 * Придёт ли на этом устройстве напоминание о деле в его час (Р-154): карточке
 * дела это отдаёт `app.tsx`, сама она о `notify.ts` не знает.
 */

import { reminders, tasksOff } from '../notify.ts'
import type { TaskReminds } from '../ui/reminds.ts'

export async function taskReminds(): Promise<TaskReminds> {
  const { bell } = reminders
  if (!bell || (await reminders.reminderStatus()) !== 'on') return { state: 'off', quiet: null }
  if ((await bell.status()) !== 'on') return { state: 'browser', quiet: null }
  const { off, quiet } = await bell.readPrefs()
  return { state: tasksOff(off) ? 'muted' : 'on', quiet }
}
