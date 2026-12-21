import { db } from '../app/core.ts'
import { today, type Period } from '../shared/core/dates.ts'
import { AskAi } from '../shared/screens/AskAi.tsx'
import { ASK_QUESTIONS, ASK_SECTIONS, ASK_UNKNOWN, askMarkdown } from './ask.ts'

/**
 * «Спросить ИИ» (Р-113): экран ядра со своими вопросами и выгрузкой
 * (Я-50 «FamilyCore»). Вход — значком в шапке главного.
 */
export function Ask() {
  async function markdown(period: Period, sections: readonly string[]): Promise<string> {
    const snapshot = await db.exportAll()
    return askMarkdown(snapshot.data, today(), period, sections)
  }

  return <AskAi questions={ASK_QUESTIONS} sections={ASK_SECTIONS} markdown={markdown} unknown={ASK_UNKNOWN} />
}
