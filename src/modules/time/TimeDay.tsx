import { Fragment, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { db } from '../../app/core.ts'
import type { Category, Preset, TimeBlock } from '../../app/model.ts'
import { Fold } from '../../shared/ui/Fold.tsx'
import { Card, useCards } from '../../ui/card.ts'
import { withOpened, type OpenedRow } from '../../ui/openedRow.ts'
import { useLongPress } from '../../ui/useLongPress.ts'
import { BlockForm } from './BlockForm.tsx'
import { DayDraft, DraftLinks } from './DayDraft.tsx'
import { DaySleep } from './DaySleep.tsx'
import { draftedText, undoBlocks } from './draft.ts'
import { categoryEditPath, hiddenPresets, presetLines, shownPresets, type PresetLine } from './categories.ts'
import { byGroup, groupMinutes, hasGroups } from './groups.ts'
import {
  blockFromPreset,
  blocksOn,
  canUndo,
  categoryName,
  clearDayBlocks,
  daySummary,
  type BlockAction,
  type DaySummary,
} from './day.ts'
import {
  addedLine,
  blocksWord,
  CLEAR_DAY,
  clearDayConfirm,
  DAY_HELD,
  FEWER_PRESETS,
  formatMinutes,
  morePresetsLabel,
  NO_GROUP,
  presetFullLabel,
  presetLabel,
  removedLine,
  savedLine,
  summaryLine,
  UNKNOWN_CATEGORY,
  unaccountedLine,
  writingFor,
} from './labels.ts'
import { dayWindow } from './sleep.ts'
import { TimerLine, TimerPanel } from './Timer.tsx'
import { useBlocks } from './useBlocks.ts'
import { useCatalog } from './useCatalog.ts'
import { useSleep } from './useSleep.ts'
import type { TimedThings } from './useTimedThing.ts'
import type { Timer } from './useTimer.ts'

function describe(error: unknown): string {
  return error instanceof Error ? error.message : 'Неизвестная ошибка'
}

/**
 * Учёт времени за день: кнопки, отклик, итог — и на «Времени» таймер,
 * ввод задним числом и список блоков.
 *
 * Отклик идёт сразу за вводом, а не отдельным экраном: привычка держится
 * только петлёй «записал → увидел» (03-План, логика порядка).
 *
 * `compact` — на «Сегодня»: кнопки, идущий таймер и итог, без остального.
 * Шапки со своим днём у него там нет, и об удержанном дне говорит он сам (Р-136).
 */
export function TimeDay({
  day,
  today = day,
  current = day === today,
  compact = false,
  timer,
  things,
}: {
  /** Показанный день: сегодня или прошлый (Р-25). */
  day: string
  /** Настоящее сегодня. Не задано — показан сегодняшний. */
  today?: string
  /** Сегодняшний или удержанный после полуночи (Р-133): таймер остаётся на месте. */
  current?: boolean
  compact?: boolean
  /** Таймер — один на экран: его держит экран (Р-149). */
  timer: Timer
  things: TimedThings
}) {
  const catalog = useCatalog()
  const time = useBlocks()
  const sleep = useSleep()
  const navigate = useNavigate()
  const longPress = useLongPress()
  /** Последний тап или «Убрать» — его снимает «Отменить» (Р-20, Р-109). */
  const [last, setLast] = useState<BlockAction | null>(null)
  /** Что записало последнее касание черновика (Р-120). «Отменить» одна: или эта, или у `last`. */
  const [drafted, setDrafted] = useState<TimeBlock[]>([])
  const [error, setError] = useState('')
  /** Смена ключа сбрасывает форму «задним числом» после записи. */
  const [retroKey, setRetroKey] = useState(0)
  const [retroSaved, setRetroSaved] = useState('')
  /** Категории, у которых раскрыты кнопки сверх первых. */
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set())
  /** Блок, открытый в списке дня, — каким его открыли (Р-134). */
  const [editing, setEditing] = useState<OpenedRow<TimeBlock> | null>(null)
  /** Блоки убраны здесь же — открытая форма одного из них закрывается, спрашивать не о чем. */
  const forget = (gone: readonly TimeBlock[]) =>
    setEditing((now) => (now && gone.some((each) => each.id === now.record.id) ? null : now))
  const toggle = (id: string) =>
    setOpened((current) => {
      const next = new Set(current)
      if (!next.delete(id)) next.add(id)
      return next
    })

  if (catalog.status === 'failed') return <p className="error">Категории не прочитались: {catalog.error}</p>
  if (time.status === 'failed') return <p className="error">Блоки времени не прочитались: {time.error}</p>
  if (catalog.status !== 'ready' || time.status !== 'ready') return null

  const lines = presetLines(catalog.categories, catalog.presets)
  // Окно — показанного дня (Р-94): прошлый день — со своим распорядком.
  const summary = daySummary(time.blocks, catalog.categories, day, new Date(), dayWindow(sleep.records, day))
  // Блок, снятый или вернувшийся другим путём, «Отменить» больше не предлагает.
  const undoable = last !== null && canUndo(last, time.blocks)
  const categoryTotal =
    last === null ? 0 : (summary.byCategory.find((each) => each.categoryId === last.block.categoryId)?.minutes ?? 0)
  const nameOf = (id: string) => categoryName(catalog.categories, id) ?? UNKNOWN_CATEGORY
  const isToday = day === today

  // Другое действие с днём — и «Отменить» черновика уходит: снимается только последнее.
  async function write(action: () => Promise<void>) {
    setError('')
    try {
      await action()
      setDrafted([])
    } catch (failure) {
      setError(describe(failure))
    }
  }

  const add = (category: Category, preset: Preset) =>
    write(async () => {
      const block = await db.put('time', blockFromPreset(preset, day))
      setLast({ kind: 'added', block, name: category.name })
    })

  // Сразу, без вопроса: промах пальцем снимает «Отменить» в строке отклика (Р-109).
  const remove = (block: TimeBlock) =>
    write(async () => {
      await db.remove('time', block.id)
      forget([block])
      setLast({ kind: 'removed', block, name: nameOf(block.categoryId) })
    })

  // Добавленный — снимается; убранный — пишется тем, каким был до «Убрать»:
  // без `deleted`, а `put` даёт новый `updatedAt`, и надгробие на другом
  // устройстве возврат не перебьёт.
  const undo = (action: BlockAction) =>
    write(async () => {
      if (action.kind === 'added') {
        await db.remove('time', action.block.id)
        forget([action.block])
      } else await db.put('time', action.block)
      setLast(null)
    })

  // Все блоки дня одной записью — после подтверждения, чтобы не стереть случайно.
  // Отклик прошлого действия уходит: последнее теперь — очистка.
  const clear = () => {
    const cleared = clearDayBlocks(time.blocks, day)
    if (cleared.length === 0 || !window.confirm(clearDayConfirm(cleared.length, day))) return
    void write(async () => {
      await db.putMany('time', cleared)
      forget(cleared)
      setLast(null)
    })
  }

  // По группам (Р-81), если они есть; у группы — сколько в ней учтено за день.
  const grouped = hasGroups(catalog.categories)
    ? byGroup(lines, catalog.categories, (line) => line.category.id)
    : null
  // Строка на категорию: название, рядом кнопки одними минутами. Долгий тап
  // по строке — по названию или кнопке — правка категории; блок не пишется.
  const presetLine = (line: PresetLine) => {
    const { category } = line
    const hidden = hiddenPresets(line)
    const open = hidden > 0 && opened.has(category.id)
    return (
      <div
        key={category.id}
        className="preset-line"
        {...longPress(() => void navigate(categoryEditPath(category.id)))}
      >
        {/* «Ещё» — у названия, а не за кнопками: столбцы кнопок у строк ровные. */}
        <span className="preset-line__name">
          <span>{category.name}</span>
          {hidden > 0 && (
            <button
              type="button"
              className="link-btn preset-line__more"
              aria-expanded={open}
              aria-label={`${category.name}: ${open ? FEWER_PRESETS : morePresetsLabel(hidden)}`}
              onClick={() => toggle(category.id)}
            >
              {open ? FEWER_PRESETS : morePresetsLabel(hidden)}
            </button>
          )}
        </span>
        <span className="preset-line__buttons">
          {shownPresets(line, open).map((preset) => (
            <button
              key={preset.id}
              type="button"
              className="preset"
              aria-label={presetFullLabel(category.name, preset.minutes)}
              onClick={() => void add(category, preset)}
            >
              {presetLabel(preset.minutes)}
            </button>
          ))}
        </span>
      </div>
    )
  }

  return (
    <>
      <section className="block">
        {compact && <TimerLine timer={timer} categories={catalog.categories} />}
        {/* На «Сегодня» прошлый день — только удержанный (Р-136); на «Учёте» строка под шапкой. */}
        {compact && !isToday && <p>{DAY_HELD}</p>}
        {!isToday && <p className="muted">{writingFor(day)}</p>}

        {lines.length === 0 ? (
          <p className="stub">
            Кнопок нет — заведите их в <Link to="/time/categories">категориях</Link>.
          </p>
        ) : grouped ? (
          grouped.map((group) => {
            const spent = groupMinutes(summary.byGroup, group.key)
            return (
              <Fold
                key={group.key ?? ''}
                id={`${compact ? 'today' : 'time'}:group:${group.key ?? ''}`}
                title={group.name ?? NO_GROUP}
                summary={spent > 0 ? formatMinutes(spent) : undefined}
                sub
              >
                <div className="presets">{group.items.map(presetLine)}</div>
              </Fold>
            )
          })
        ) : (
          <div className="presets">{lines.map(presetLine)}</div>
        )}

        {last && undoable && (
          <p className="added">
            <span>
              {last.kind === 'added'
                ? addedLine(last.name, last.block.minutes, categoryTotal)
                : removedLine(last.name, last.block.minutes)}
            </span>
            <button type="button" className="link-btn" onClick={() => void undo(last)}>
              Отменить
            </button>
          </p>
        )}
        {error && <p className="error">Не записалось: {error}</p>}

        <Summary summary={summary} categories={catalog.categories} compact={compact} />
        {/* Подъём и отбой дня — рядом с «неучтено», которое от них считается (Р-96). */}
        {sleep.status === 'failed' && <p className="error">Распорядок не прочитался: {sleep.error}</p>}
        {sleep.status === 'ready' && <DaySleep records={sleep.records} day={day} today={today} />}
        {/* На «Сегодня» от черновика — только ссылки на него (Р-120). «Сегодня» и «вчера»
            в них — настоящие, и когда показан удержанный день: туда они и ведут. */}
        {compact && sleep.status === 'ready' && (
          <DraftLinks blocks={time.blocks} categories={catalog.categories} sleep={sleep.records} day={today} />
        )}
      </section>

      {!compact && (
        <>
          {/* Таймер всегда про сейчас — на прошлом дне его нет (Р-25). */}
          {current && (
            <Fold id="time:timer" title="Таймер" summary={timer.timer ? 'идёт' : undefined}>
              <TimerPanel timer={timer} things={things} categories={catalog.categories} today={today} />
            </Fold>
          )}

          <Fold id="time:retro" title="Задним числом" summary="если забыл включить таймер" folded>
            <BlockForm
              key={retroKey}
              categories={catalog.categories}
              presets={catalog.presets}
              blocks={time.blocks}
              today={today}
              defaultDate={day}
              onDone={(saved) => {
                if (!saved) return
                setRetroSaved(savedLine(nameOf(saved.categoryId), saved.minutes, saved.date, day))
                setRetroKey((key) => key + 1)
              }}
            />
            {retroSaved && <p className="muted">{retroSaved}</p>}
          </Fold>

          {/* Без распорядка черновик учился бы и на днях до его смены — ждёт, пока прочитан. */}
          {sleep.status === 'ready' && (
            <DayDraft
              blocks={time.blocks}
              categories={catalog.categories}
              sleep={sleep.records}
              day={day}
              written={drafted}
              onWritten={(blocks) => {
                if (blocks.length === 0) forget(undoBlocks(drafted, time.blocks))
                setDrafted(blocks)
                setLast(null)
              }}
            />
          )}

          <DayBlocks
            blocks={blocksOn(time.blocks, day)}
            all={time.blocks}
            categories={catalog.categories}
            presets={catalog.presets}
            today={today}
            editing={editing}
            setEditing={setEditing}
            onRemove={(block) => void remove(block)}
            onClear={clear}
          />
        </>
      )}
    </>
  )
}

function Summary({
  summary,
  categories,
  compact,
}: {
  summary: DaySummary
  categories: Category[]
  compact: boolean
}) {
  // По группам (Р-81): строка группы с суммой, под ней её категории.
  const groups = hasGroups(categories) ? byGroup(summary.byCategory, categories, (row) => row.categoryId) : null
  const row = (each: DaySummary['byCategory'][number], sub: boolean) => (
    <tr key={each.categoryId}>
      <td className={sub ? 'stats__sub' : undefined}>{each.name ?? UNKNOWN_CATEGORY}</td>
      <td className="num">{formatMinutes(each.minutes)}</td>
    </tr>
  )
  return (
    <div className="day-sum">
      <p className="lead">
        {summaryLine(summary.total, summary.count)}
        {/* Доля черновика — на «Учёте»: на «Сегодня» от него только ссылки (Р-120). */}
        {!compact && summary.drafted > 0 && <span className="muted">, {draftedText(summary.drafted)}</span>}
      </p>
      {summary.elapsed > 0 && <p className="muted">{unaccountedLine(summary.unaccounted, summary.elapsed)}</p>}
      {summary.byCategory.length > 0 && (
        <table className="stats">
          <tbody>
            {groups
              ? groups.map((group) => (
                  <Fragment key={group.key ?? ''}>
                    <tr className="stats__group">
                      <td>{group.name ?? NO_GROUP}</td>
                      <td className="num">{formatMinutes(groupMinutes(summary.byGroup, group.key))}</td>
                    </tr>
                    {group.items.map((each) => row(each, true))}
                  </Fragment>
                ))
              : summary.byCategory.map((each) => row(each, false))}
          </tbody>
        </table>
      )}
      {summary.background.length > 0 && (
        <p className="muted">
          Фоном, в сумму не входит:{' '}
          {summary.background
            .map((row) => `${row.name ?? UNKNOWN_CATEGORY} ${formatMinutes(row.minutes)}`)
            .join(', ')}
        </p>
      )}
    </div>
  )
}

/**
 * Блоки дня, свежие сверху. Тап по блоку открывает правку той же формой,
 * что и ввод задним числом; снимается любой, не только последний (Р-20).
 * «Убрать» — и в строке, и в форме — уходит наверх: строка отклика
 * с «Отменить» одна на день (Р-109).
 *
 * Открытый блок помнит список: удалённый или перенесённый на другой день в
 * другом окне, он остаётся строкой, пока форму не закрыли, — спросить может
 * только она (Р-134). «Убрать» у удалённого нет.
 */
function DayBlocks({
  blocks,
  all,
  categories,
  presets,
  today,
  editing,
  setEditing,
  onRemove,
  onClear,
}: {
  blocks: TimeBlock[]
  all: TimeBlock[]
  categories: Category[]
  presets: Preset[]
  today: string
  /** Открытый блок. Держит экран дня: убранное им самим закрывается сразу, без вопроса. */
  editing: OpenedRow<TimeBlock> | null
  setEditing: (row: OpenedRow<TimeBlock> | null) => void
  onRemove: (block: TimeBlock) => void
  /** «Очистить день»: подтверждение и запись — у вызывающего. */
  onClear: () => void
}) {
  const cards = useCards(() => setEditing(null))
  const rows = withOpened(blocks, editing ? [editing] : [])
  if (rows.length === 0) return null

  return (
    <Fold id="time:day-blocks" title="Блоки дня" summary={`${blocks.length} ${blocksWord(blocks.length)}`}>
      <ul className="plain">
        {rows.map((block, at) => {
          const name = categoryName(categories, block.categoryId) ?? UNKNOWN_CATEGORY
          const background = block.bgCategoryId ? (categoryName(categories, block.bgCategoryId) ?? UNKNOWN_CATEGORY) : null
          const open = editing?.record.id === block.id
          const live = all.find((each) => each.id === block.id)
          return (
            <li key={block.id}>
              <div className="tblock">
                <button
                  type="button"
                  className="plain-btn tblock__main"
                  aria-expanded={open}
                  onClick={() => cards.ask(() => setEditing(open ? null : { record: block, at }))}
                >
                  {name} · {formatMinutes(block.minutes)}
                  {background && <span className="muted"> · фоном {background}</span>}
                </button>
                {live && (
                  <button
                    type="button"
                    className="link-btn"
                    aria-label={`Убрать: ${name}, ${formatMinutes(block.minutes)}`}
                    onClick={() => onRemove(live)}
                  >
                    Убрать
                  </button>
                )}
              </div>
              {block.note && <p className="muted tblock__note">{block.note}</p>}
              {open && (
                <Card cards={cards}>
                  <BlockForm
                    categories={categories}
                    presets={presets}
                    blocks={all}
                    today={today}
                    existing={block}
                    onDone={() => setEditing(null)}
                    onRemove={live && (() => onRemove(live))}
                  />
                </Card>
              )}
            </li>
          )
        })}
      </ul>
      <button type="button" className="btn btn--danger day-clear" onClick={onClear}>
        {CLEAR_DAY}
      </button>
    </Fold>
  )
}
