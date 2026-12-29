import type { Note } from '../../app/model.ts'
import { repeatDraft, repeatRefusal, repeatSplits } from './capture.ts'
import { repeatPreviewText, repeatSkippedText, SPLIT_LABEL, WHOLE_REPEAT } from './labels.ts'
import type { RuleDraft } from './repeat.ts'

/**
 * Что встанет из набранного при «Повторять» (Р-146): «Встанет повторов — 4: …»,
 * «Уже есть: …» и «Одним делом». Одна строка без «×N» — ничего.
 */
export function RepeatPreview({
  text,
  rule,
  notes,
  whole,
  said,
  onWhole,
}: {
  text: string
  rule: RuleDraft
  notes: readonly Note[]
  /** «Одним делом»: набранное не делится. */
  whole: boolean
  /** Причина, уже показанная под формой после «Записать»: дважды её не говорят. */
  said: string
  onWhole: (whole: boolean) => void
}) {
  if (!repeatSplits(text)) return null
  const draft = repeatDraft(text, whole, rule, notes)
  const refusal = repeatRefusal(draft)
  const lines = refusal ? [refusal] : [repeatPreviewText(draft, whole), repeatSkippedText(draft)]
  return (
    <div className="list-add__preview">
      {lines.map((line) => line && line !== said && <span key={line}>{line}</span>)}
      <button type="button" className="link-btn" onClick={() => onWhole(!whole)}>
        {whole ? SPLIT_LABEL : WHOLE_REPEAT}
      </button>
    </div>
  )
}
