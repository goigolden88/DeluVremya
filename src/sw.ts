/**
 * Service worker «Делу Время» — точка входа `injectManifest`. Кеш, работа без
 * сети, автообновление, фоновая проверка и тап по уведомлению — ядра
 * (`shared/sw.ts`, Р-83); приём звонка — клиента «Звонка» (Р-118);
 * своё — о чём напоминать (`notify.ts`).
 */

import { listen } from '../zvonok/client/worker.ts'
import { startWorker } from './shared/sw.ts'
import { reminders } from './notify.ts'
import { zvonok } from './push.ts'

startWorker({ remind: (registration) => reminders.remind(registration) })
listen(zvonok, reminders.ring)
