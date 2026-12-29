import { listPreviewText, listSkippedText, SPLIT_LABEL, WHOLE_LABEL } from './labels.ts'
import { splitItems, type ListDraft } from './list.ts'

/**
 * Что ляжет в список из набранного: «Добавится 3: …», «Уже есть: …» и «Одним
 * пунктом». Одно на экран списка (Р-141) и запись с «Куда» на «Заметках» (Р-143).
 */
export function ListPreview({
  text,
  draft,
  whole,
  onWhole,
}: {
  text: string
  draft: ListDraft
  /** «Одним пунктом»: набранное не делится. */
  whole: boolean
  onWhole: (whole: boolean) => void
}) {
  const skipped = listSkippedText(draft)
  return (
    <div className="list-add__preview">
      {draft.add.length > 0 && <span>{listPreviewText(draft.add, whole)}</span>}
      {skipped && <span>{skipped}</span>}
      {splitItems(text).length > 1 && (
        <button type="button" className="link-btn" onClick={() => onWhole(!whole)}>
          {whole ? SPLIT_LABEL : WHOLE_LABEL}
        </button>
      )}
    </div>
  )
}
