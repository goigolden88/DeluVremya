import { useEffect, useState } from 'react'
import { db } from '../../app/core.ts'
import type { Category, TimeBlock } from '../../app/model.ts'
import { toDateStr } from '../../shared/core/dates.ts'
import { differs } from '../../shared/ui/leave.ts'
import { useSettled } from '../../ui/useSettled.ts'
import { categoryName } from './day.ts'
import type { DoneThing } from './fromPlan.ts'
import { BLOCK_PROBLEMS, savedLine, START_GONE, STOP_UNDO_GONE, stoppedLine, thingName, TIMER_CHANGED, UNKNOWN_CATEGORY } from './labels.ts'
import { blockProblem } from './retro.ts'
import {
  asksMinutes,
  sameTimer,
  startThingTimer,
  stopMinutes,
  timerDate,
  timerRef,
  wholeMinutes,
  withThing,
  type RunningTimer,
} from './timer.ts'
import { useBlocks } from './useBlocks.ts'
import { useCatalog } from './useCatalog.ts'
import { useTimer, type Timer } from './useTimer.ts'

/** Дело, каким оно лежит в базе. */
export type SeenThing = {
  thing: DoneThing
  /** Живое и не сделано: можно начать. */
  open: boolean
  /** Когда правили в последний раз: по нему видно, та же ли это запись. */
  stamp: string
}

export type FinishedThing = {
  /** Отмечено сейчас, было сделано раньше или отмечать нечего. */
  mark: 'marked' | 'already' | 'gone'
  stamp: string | null
  /** Снять отметку, которую поставили здесь. */
  undo: (() => Promise<void>) | null
}

/** Дела для таймера (Р-149): про заметки и план модуль не знает, их подводит экран. */
export type TimedThings = {
  /** Нынешнее название — для строки. Null — записи нет или её ещё не прочитали. */
  nameOf: (ref: string) => string | null
  /** Из базы, перед записью. Null — записи нет. Функция — одна на всю жизнь экрана. */
  read: (ref: string) => Promise<SeenThing | null>
  /** Отметить сделанным сегодня. Удалённое не воскрешает, сделанное не трогает. */
  finish: (ref: string) => Promise<FinishedThing>
}

/** Таймер, в котором дело названо так, как называется сейчас. */
export async function withCurrentThing(
  timer: RunningTimer,
  things: TimedThings,
): Promise<{ timer: RunningTimer; seen: SeenThing | null }> {
  const ref = timerRef(timer)
  const seen = ref === null ? null : await things.read(ref)
  return { timer: seen ? withThing(timer, seen.thing) : timer, seen }
}

/** Чем кончается остановка: «Готово», «Пауза» или таймер у другого дела. */
export type Intent = { kind: 'done' } | { kind: 'pause' } | { kind: 'switch'; thing: DoneThing; categoryId: string }

/** Поле минут перед записью. `offered` — что подставлено: не тронули — терять нечего (Р-132). */
export type Asking = { timer: RunningTimer; intent: Intent; offered: string; text: string }

/** Отклик на остановку — и всё, что нужно «Отменить». */
export type Outcome = {
  text: string
  /** Таймер, который вернёт «Отменить», — с прежним началом. */
  timer: RunningTimer
  /** Null — не прошло и минуты. */
  block: TimeBlock | null
  ref: string | null
  /** Каким осталось дело. */
  stamp: string | null
  undo: (() => Promise<void>) | null
  /** Вместо него уже идёт другой — отменять нельзя. */
  switched: boolean
}

/** Отказ со своими словами; прочие ошибки — «Не записалось». */
class Refusal extends Error {}

export type TimedSession = {
  timer: Timer
  things: TimedThings
  categories: Category[]
  blocks: TimeBlock[]
  /** Категории и блоки прочитаны: видно, что было в прошлый раз. */
  ready: boolean
  /** Поле минут; null — не спрашиваем. */
  asking: Asking | null
  type: (text: string) => void
  /** «Продолжить»: таймер идёт дальше. */
  goOn: () => void
  outcome: Outcome | null
  /** Отклик ещё можно отменить. */
  undoable: boolean
  /** Время этого дела — у таймера: предлагать записать его ещё раз нельзя. */
  owns: (ref: string) => boolean
  nameOf: (timer: RunningTimer) => string
  settling: () => boolean
  /** Сделать, если не идёт прошлое; ошибку — словами в `onError`. */
  act: (action: () => Promise<void>, onError: (message: string) => void) => Promise<void>
  /** Запустить у дела. Таймер уже идёт — отказ: сначала вопрос о прежнем. */
  start: (thing: DoneThing, categoryId: string) => Promise<void>
  /** Остановить показанный таймер. `typed` — минуты из поля; без них поле встанет само, если нужно. */
  stop: (shown: RunningTimer, intent: Intent, typed?: string) => Promise<void>
  undo: (outcome: Outcome) => Promise<void>
}

/**
 * Таймер у дела на «Сегодня» (Р-149): одно состояние на экран — его делят строка
 * над планом и «Начать» у пунктов. Порядок записи: id в настройку, блок, отметка
 * дела, сброс таймера — обрыв между шагами второго блока не даст.
 */
export function useTimedThing(things: TimedThings): TimedSession {
  const timer = useTimer()
  const catalog = useCatalog()
  const time = useBlocks()
  const settled = useSettled()
  const [asked, setAsked] = useState<Asking | null>(null)
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const { read } = things

  // Блок или дело тронули — отклик о них уже не последний, и «Отменить» стёрла бы свежее.
  useEffect(() => {
    if (outcome === null) return undefined
    let alive = true
    const off = db.onChange(() => {
      stands(outcome, read)
        .then((same) => {
          if (alive && !same) setOutcome((now) => (now === outcome ? null : now))
        })
        // Не прочиталось — спросит само «Отменить».
        .catch(() => undefined)
    })
    return () => {
      alive = false
      off()
    }
  }, [outcome, read])

  const running = timer.timer
  // Таймера больше нет, а минуты набраны — поле остаётся, пока не ответят (Р-132).
  const asking = asked && (sameTimer(running, asked.timer) || differs(asked.offered, asked.text)) ? asked : null
  const undoable = outcome !== null && !outcome.switched && running === null

  const nameOf = (which: RunningTimer) => {
    if (!which.thing) return categoryName(catalog.categories, which.categoryId) ?? UNKNOWN_CATEGORY
    return thingName(things.nameOf(which.thing.refs[0]) || which.thing.text)
  }

  async function start(thing: DoneThing, categoryId: string) {
    if ((await timer.fresh()) !== null) throw new Refusal(TIMER_CHANGED)
    const target = await read(thing.ref)
    if (!target?.open) throw new Refusal(START_GONE)
    await timer.set(startThingTimer(target.thing, categoryId, new Date()))
    setAsked(null)
    setOutcome(null)
  }

  async function stop(shown: RunningTimer, intent: Intent, typed?: string) {
    const now = new Date()
    const today = toDateStr(now)
    const lying = await timer.fresh()
    if (lying === null || !sameTimer(lying, shown)) {
      setAsked(null)
      throw new Refusal(TIMER_CHANGED)
    }
    if (typed === undefined && asksMinutes(lying, now)) {
      const offered = String(stopMinutes(lying, now) || '')
      // Поле уже открыто и в нём набрано — меняется только то, что будет после записи.
      setAsked(asking ? { ...asking, intent } : { timer: lying, intent, offered, text: offered })
      return
    }
    const date = timerDate(lying)
    const minutes = typed === undefined ? wholeMinutes(lying, now) : Number(typed)
    const problem = typed === undefined ? null : blockProblem({ categoryId: lying.categoryId, minutes, date }, today)
    if (problem) throw new Refusal(BLOCK_PROBLEMS[problem])

    const { timer: named, seen } = await withCurrentThing(lying, things)
    const written = minutes > 0 ? await timer.record(named, minutes) : null
    const ref = timerRef(named)
    const finished = intent.kind === 'done' && ref !== null ? await things.finish(ref) : null

    const target = intent.kind === 'switch' ? await read(intent.thing.ref) : null
    if (intent.kind === 'switch' && target?.open) {
      await timer.set(startThingTimer(target.thing, intent.categoryId, new Date()))
    } else {
      await timer.clear()
    }

    const category = categoryName(catalog.categories, named.categoryId) ?? UNKNOWN_CATEGORY
    const text = stoppedLine(written && savedLine(category, minutes, date, today), finished?.mark ?? null)
    setAsked(null)
    setOutcome({
      text: intent.kind === 'switch' && !target?.open ? `${text}. ${START_GONE}` : text,
      timer: written?.timer ?? named,
      block: written?.block ?? null,
      ref,
      stamp: finished ? finished.stamp : (seen?.stamp ?? null),
      undo: finished?.undo ?? null,
      switched: intent.kind === 'switch' && target?.open === true,
    })
  }

  // Сначала таймер — с id того же блока, — потом блок и отметка: оборвётся
  // посередине — время не пропало, а повторная запись заменит блок (Р-114).
  async function undo(last: Outcome) {
    if ((await timer.fresh()) !== null || !(await stands(last, read))) {
      setOutcome(null)
      throw new Refusal(STOP_UNDO_GONE)
    }
    await timer.set(last.timer)
    if (last.block) await db.remove('time', last.block.id)
    await last.undo?.()
    setOutcome(null)
  }

  return {
    timer,
    things,
    categories: catalog.categories,
    blocks: time.blocks,
    ready: catalog.status === 'ready' && time.status === 'ready',
    asking,
    type: (text) => setAsked((now) => now && { ...now, text }),
    goOn: () => setAsked(null),
    outcome,
    undoable,
    owns: (ref) => timerRef(running) === ref || (undoable && outcome?.ref === ref),
    nameOf,
    settling: settled.settling,
    act: (action, onError) =>
      settled.act(async () => {
        onError('')
        try {
          await action()
        } catch (failure) {
          const message = failure instanceof Error ? failure.message : 'Неизвестная ошибка'
          onError(failure instanceof Refusal ? message : `Не записалось: ${message}`)
        }
      }),
    start,
    stop,
    undo,
  }
}

/** Блок и дело — те же, что оставила остановка. */
async function stands({ block, ref, stamp }: Outcome, read: TimedThings['read']): Promise<boolean> {
  if (block) {
    const now = await db.get('time', block.id)
    if (!now || now.deleted || now.updatedAt !== block.updatedAt) return false
  }
  return ref === null || ((await read(ref))?.stamp ?? null) === stamp
}
