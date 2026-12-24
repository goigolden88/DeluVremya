/** О чём спросил «Вопрос недели» (Р-128) — в настройках устройства: чтение и запись. */

import { db } from '../../app/core.ts'
import { parseStuck, STUCK_KEY, type StuckMemory } from './review.ts'

export async function readStuck(): Promise<StuckMemory> {
  return parseStuck(await db.settings.get<unknown>(STUCK_KEY))
}

export async function saveStuck(memory: StuckMemory): Promise<void> {
  await db.settings.set(STUCK_KEY, memory)
}
