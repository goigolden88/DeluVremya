/**
 * Клиент «Звонка» — сервера-будильника семьи (Р-118): адрес сервера и имя
 * приложения на нём. Сервер знает адрес доставки, пояс, время и условное имя
 * темы; о чём напоминание, составляет само устройство (`notify.ts`).
 *
 * Имя `deluvremya` лежит на сервере и в базе устройства — после выпуска
 * не меняется.
 */

import { createZvonok } from '../zvonok/client/index.ts'

export const zvonok = createZvonok({ server: 'https://zvonok.goigolden88.workers.dev', app: 'deluvremya' })
