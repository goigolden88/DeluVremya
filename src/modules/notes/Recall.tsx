import { useState } from 'react'
import { Link } from 'react-router-dom'
import type { DateStr } from '../../shared/core/dates.ts'
import { Fold } from '../../shared/ui/Fold.tsx'
import { notesLink } from './feed.ts'
import { listIds } from './inbox.ts'
import { PAST_TITLE, pastAgo, pastMeta, pastMore, RECALL_EMPTY, recallTitle } from './labels.ts'
import { pastIndex, pastThoughts, recall } from './review.ts'
import { useNotes } from './useNotes.ts'

/**
 * Какую мысль выбрали «Ещё» и в какой день. Вне экрана: открыл карточку,
 * вернулся на «Сегодня» — мысль та же. В базу не пишется.
 */
type Picked = { day: DateStr; id: string }
let kept: Picked | null = null

/**
 * «Мысль из прошлого» на «Сегодня» (Р-126): своя запись месяц, три месяца
 * или год назад. Подходящей нет — нет и блока. `observed` — id наблюдений
 * недели, их карточек на «Заметках» нет; null — ещё не известны, и мысль
 * стоит без ссылки.
 */
export function PastThought({ today, observed }: { today: DateStr; observed: ReadonlySet<string> | null }) {
  const read = useNotes()
  const [picked, setPicked] = useState(kept)
  // Заметки не прочитались — об этом уже сказал план над этим блоком.
  if (read.notes === null) return null

  const list = pastThoughts(read.notes, today)
  const index = pastIndex(list, picked?.day === today ? picked.id : null)
  const shown = list[index]
  if (shown === undefined) return null

  const link = observed === null ? null : notesLink(shown.note, listIds(read.notes), observed)
  const next = list[(index + 1) % list.length] ?? shown
  function showNext() {
    kept = { day: today, id: next.note.id }
    setPicked(kept)
  }

  return (
    <Fold id="today:past" title={PAST_TITLE} summary={pastAgo(shown.weeksAgo)}>
      {link === null ? (
        <div className="recall past">
          <span className="past__text">{shown.note.text}</span>
        </div>
      ) : (
        <Link className="recall past past--link" to={link}>
          <span className="past__text">{shown.note.text}</span>
          <span className="link-card__go" aria-hidden="true">
            ›
          </span>
        </Link>
      )}
      <div className="past__foot">
        <span className="muted">{pastMeta(shown.weeksAgo, shown.day)}</span>
        {list.length > 1 && (
          <button type="button" className="link-btn" onClick={showNext}>
            {pastMore(index, list.length)}
          </button>
        )}
      </div>
    </Fold>
  )
}

/**
 * Возврат мыслей — шаг обзора недели (Р-49, Р-04): мысли, записанные
 * в ту же неделю месяц и три месяца назад. Единственное, ради чего мысль
 * стоит вести здесь, а не в блокноте.
 */
export function RecallWeeks({ week }: { week: DateStr }) {
  const read = useNotes()
  if (read.error) return <p className="error">Записи не прочитались: {read.error}</p>
  if (read.notes === null) return null

  return (
    <>
      {recall(read.notes, week).map((each) => (
        <div key={each.weeksAgo} className="month-group">
          <h3 className="unit__name">{recallTitle(each.weeksAgo, each.period)}</h3>
          {each.notes.length === 0 ? (
            <p className="muted">{RECALL_EMPTY}</p>
          ) : (
            <ul className="plain">
              {each.notes.map((note) => (
                <li key={note.id} className="recall">
                  {note.text}
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
    </>
  )
}
