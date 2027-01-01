import { useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { addDays, isDateStr, type DateStr } from '../shared/core/dates.ts'
import { Fold } from '../shared/ui/Fold.tsx'
import { IosNote } from '../shared/ui/Install.tsx'
import { Nearby } from '../shared/ui/Nearby.tsx'
import { TopBar, type TopBarItem } from '../shared/ui/TopBar.tsx'
import { useNow } from '../shared/ui/useNow.ts'
import { useToday } from '../shared/ui/useToday.ts'
import { Card } from '../ui/card.ts'
import { useHeldDay } from '../ui/heldDay.ts'
import { useScreenNames } from '../ui/useScreenNames.ts'
import { noteIdOf, noteRef } from '../modules/notes/inbox.ts'
import { futureDayText, shortText, TO_TODAY } from '../modules/notes/labels.ts'
import { futureDay } from '../modules/notes/plan.ts'
import { PlanDay } from '../modules/notes/PlanDay.tsx'
import { PlanFuture } from '../modules/notes/PlanFuture.tsx'
import { QuickNote } from '../modules/notes/QuickNote.tsx'
import { useNotes } from '../modules/notes/useNotes.ts'
import { PastThought } from '../modules/notes/Recall.tsx'
import { StuckQuestion } from '../modules/notes/Stuck.tsx'
import { windowLeft } from '../modules/time/day.ts'
import { DoneToTime } from '../modules/time/DoneToTime.tsx'
import { DAY_HELD } from '../modules/time/labels.ts'
import { MeasureCard, MeasureLine } from '../modules/time/Measure.tsx'
import { PreviousTime } from '../modules/time/PreviousTime.tsx'
import { dayWindow } from '../modules/time/sleep.ts'
import { useSleep } from '../modules/time/useSleep.ts'
import { useSpecials } from '../modules/time/useSpecials.ts'
import { SpecialToday } from '../modules/time/Special.tsx'
import { StartThing, TimedLine } from '../modules/time/TimedThing.tsx'
import { TimeDay } from '../modules/time/TimeDay.tsx'
import { useTimedThing } from '../modules/time/useTimedThing.ts'
import { dayReminderOn } from './dayReminder.ts'
import { lastEntryDay, todayFacts, type TodayFact } from './facts.ts'
import { ReviewCall } from './Review.tsx'
import { observedIds, reviewCall } from './review.ts'
import { doneThing, useTimedThings } from './timedThings.ts'
import { useReviews, useThresholds } from './useReview.ts'
import { Headline } from '../shared/screens/Headline.tsx'
import { useFirstRun } from '../shared/screens/useFirstRun.ts'
import { DemoOffer } from '../shared/ui/Demo.tsx'
import { useWhatsNew } from '../shared/screens/useWhatsNew.ts'
import { Welcome } from './Welcome.tsx'
import { WhatsNew } from '../shared/screens/WhatsNew.tsx'
import { OWN_STORES, type Note } from '../app/model.ts'
import { CHANGES } from '../changes.ts'

/** Остаток дня в реализме плана пересчитывается раз в минуту. */
const MINUTE = 60 * 1000

/** Меню «⋯» (Р-156). Точка о синхронизации — на кнопке и у «Настроек», рисует её ядро. */
const MENU: readonly TopBarItem[] = [
  { to: '/ai', name: 'Спросить ИИ' },
  { to: '/help', name: 'Справка' },
  { to: '/settings', name: 'Настройки', sync: true },
]

/** «Отменить» не вернуло бы прежнее: дело поменяли в плане или на другом устройстве. */
const CHANGED = 'дело с тех пор поменяли — отметку снимет галочка в плане'

/**
 * Главный экран «Сегодня»: «Заголовок» — главное одной фразой (Р-156) — и что
 * я делаю сегодня (Р-33): план дня с главным
 * делом и реализмом, под ним — что дальше по замыслам (Р-140), вопрос недели
 * о застрявшем (Р-128) и своя мысль из прошлого (Р-126), если есть, и учёт времени
 * кнопками и итогом. Время целиком — таймер, «задним числом», блоки, прошлые
 * дни — на экране учёта. Ниже — кто зовёт из соседних приложений (Р-127)
 * и поле «Записать» (Р-140).
 *
 * Здесь встречаются два модуля: план — заметок, окно дня — учёта. Друг
 * о друге они не знают, остаток окна передаёт в план этот экран (Р-35),
 * он же ставит под отмеченный пункт запись времени (Р-119), а у открытых —
 * «Начать» и над планом строку идущего дела (Р-149), в карточке у оценки —
 * сколько вышло в прошлый раз (Р-151).
 *
 * Стрелками и выбором даты — вперёд (Р-155): `?day=ГГГГ-ММ-ДД` показывает план
 * того дня целиком и ничего больше. Прошлых дней здесь нет: день в адресе
 * прошёл или не читается — показывается сегодня.
 */
export function Today() {
  const first = useFirstRun(OWN_STORES)
  const news = useWhatsNew(first, CHANGES)
  const day = useToday()
  // День одного блока учёта: набрали отбой до полуночи — ждёт прежний; остальное — по `day`.
  const held = useHeldDay(day)
  const now = useNow(MINUTE)
  // Окно дня — из распорядка и отметки сна (Р-94).
  const sleep = useSleep()
  const names = useScreenNames()
  // Наблюдения недели в неразобранном не лежат (Р-106); null — обзоры не прочитаны.
  const { reviews } = useReviews()
  const observed = reviews === null ? null : observedIds(reviews)
  const thresholds = useThresholds()
  // Таймер на экране один (Р-149): его делят строка над планом, «Начать» и блок учёта.
  const things = useTimedThings()
  const timed = useTimedThing(things)
  // «Заголовок» (Р-156): вместе с удалёнными — удалённый пункт повтора в свой час не звонит.
  const { notes } = useNotes({ includeDeleted: true })
  const specials = useSpecials()
  // Половины фактов нет: фраза выбралась бы из неё и простояла до завтра.
  const facts =
    notes !== null && timed.ready && specials.status === 'ready'
      ? todayFacts({ notes, blocks: timed.blocks, categories: timed.categories, specials: specials.specials }, day, now)
      : null
  /** Последнее отмеченное — в плане или в «Заголовке»: под ним запись времени (Р-119). */
  const [markedId, setMarkedId] = useState<string | null>(null)
  /** Чем вернуть отмеченное в «Заголовке». */
  const undos = useRef(new Map<string, () => Promise<void>>())

  /** «Готово» пишет то же, что галочка в плане. */
  async function finish({ id, note }: TodayFact) {
    if (!note) return
    const { undo } = await things.finish(noteRef(note.id))
    if (undo) undos.current.set(id, undo)
    else undos.current.delete(id)
    setMarkedId(note.id)
  }

  async function reopen({ id, note }: TodayFact) {
    if (!note) return
    await undos.current.get(id)?.()
    // Тронутое с тех пор не возвращается — и молчать об этом нельзя.
    if (!(await things.read(noteRef(note.id)))?.open) throw new Error(CHANGED)
    setMarkedId(note.id)
  }

  // Листание вперёд (Р-155): день — в адресе. Набрано на нём — полночь ждёт (Р-133).
  const [params, setParams] = useSearchParams()
  const aheadHeld = useHeldDay(day)
  const future = futureDay(params.get('day'), aheadHeld.day)
  const shown = future ?? day
  // Сегодняшний — без параметра: тот же адрес, что у вкладки.
  const show = (next: DateStr) => setParams(next > day ? { day: next } : {})
  const previous = (note: Note) => <PreviousTime thing={doneThing(note, day)} />

  const head = (
    <div className="day-head">
      {/* «Спросить ИИ» (Р-113), справка (Р-64) и настройки — в меню «⋯» (Р-156). */}
      <TopBar title={names.today} day={shown} items={MENU} />
      <div className="day-nav">
        <button
          type="button"
          className="icon-btn"
          aria-label="Предыдущий день"
          disabled={shown <= day}
          onClick={() => show(addDays(shown, -1))}
        >
          ‹
        </button>
        {/* Поле даты браузера, как на «Учёте» (Р-27): касание открывает календарь. */}
        <input
          type="date"
          name="plan-date"
          className="day-nav__date"
          aria-label="Выбрать день"
          min={day}
          value={shown}
          onChange={(event) => {
            // Пустое и прошлое — остаёмся: `min` обходят ввод с клавиатуры и Safari.
            const next = event.target.value
            if (isDateStr(next) && next >= day) show(next)
          }}
        />
        <button type="button" className="icon-btn" aria-label="Следующий день" onClick={() => show(addDays(shown, 1))}>
          ›
        </button>
      </div>
      {future !== null && <p className="muted">{futureDayText(future, day)}</p>}
      {future !== null && future <= day && <p>{DAY_HELD}</p>}
      {future !== null && (
        <button type="button" className="btn day-nav__back" onClick={() => show(day)}>
          {TO_TODAY}
        </button>
      )}
    </div>
  )

  // Будущий день — только его план: остальное на экране — про сегодня.
  if (future !== null) {
    return (
      <>
        {head}
        <Card cards={aheadHeld.inside}>
          <PlanFuture key={future} day={future} today={day} previous={previous} />
        </Card>
      </>
    )
  }

  return (
    <>
      {head}

      {/* Первый запуск: демо — один раз и только устройству без токена «семья»
          (Я-45 «FamilyCore»), затем приветствие, пока база пуста и его не закрыли. */}
      <DemoOffer own={OWN_STORES} />
      {first.welcome && <Welcome onDone={first.dismissWelcome} />}

      {/* Главное на сегодня одной фразой, под ней — строки (Р-156). */}
      <Headline
        facts={facts}
        day={day}
        lastEntry={facts && notes && lastEntryDay(notes, timed.blocks)}
        onAct={finish}
        onUndo={reopen}
      />

      {/* Сегодня особый день — плашкой; отмечают на «Учёте» (Р-91). */}
      <SpecialToday day={day} />

      {/* После обновления — что поменялось (Р-65). Свежей установке — ничего. */}
      {news.show.length > 0 && <WhatsNew changes={news.show} onDone={news.dismiss} />}

      {/* iPhone во вкладке Safari: у установленного своё хранилище. */}
      {first.iosNote && (
        <section className="stub block">
          <IosNote empty={first.iosNote === 'before'} />
          <button type="button" className="link-btn" onClick={first.hideIosNote}>
            Скрыть
          </button>
        </section>
      )}

      {/* Неделя-замер закончилась (Р-123): зов к её обзору — этот, второго рядом нет. */}
      <MeasureCard today={day} reminds={dayReminderOn} />

      {/* В воскресенье и понедельник, пока обзор недели не проведён (Р-41). */}
      <ReviewCall today={day} />

      {/* Под отмеченным пунктом — его время в учёт одним касанием (Р-119). */}
      <PlanDay
        today={day}
        left={windowLeft(day, now, dayWindow(sleep.records, day))}
        markedId={markedId}
        onMark={setMarkedId}
        // Время этого дела — у таймера: предложение под ним записало бы его дважды (Р-149).
        under={(note, { apart, onClose }) =>
          timed.owns(noteRef(note.id)) ? null : (
            <DoneToTime
              // Не голый id: у главного дела рядом «Начать», и на одинаковых ключах строки копились бы.
              key={`time:${note.id}`}
              thing={doneThing(note, day)}
              done={note.status === 'done'}
              title={apart ? shortText(note.text) : undefined}
              onClose={onClose}
            />
          )
        }
        running={(touching) => (
          <TimedLine
            session={timed}
            touching={(ref, go) => {
              const id = ref === null ? null : noteIdOf(ref)
              touching(id === null ? [] : [id], go)
            }}
          />
        )}
        start={(note) => <StartThing key={`start:${note.id}`}session={timed} thing={doneThing(note, day)} />}
        previous={previous}
      />

      {/* Раз в неделю — про одно застрявшее (Р-128). Зовёт обзор — молчит: в нём то же самое. */}
      {reviews !== null && observed !== null && thresholds !== null && reviewCall(reviews, day) === null && (
        <StuckQuestion today={day} staleDays={thresholds.stale} goalDays={thresholds.goal} observed={observed} />
      )}

      {/* Своя мысль месячной, трёхмесячной или годовой давности (Р-126). */}
      <PastThought today={day} observed={observed} />

      {/* Идёт неделя-замер — строкой над учётом (Р-123). */}
      <MeasureLine today={day} />

      {/* Учёт времени: кнопки и итог дня. Список блоков — на экране учёта. */}
      <Fold id="today:time" title={names.time}>
        {/* Полночь ждёт набранного только здесь (Р-136): `Card` — вокруг одного учёта.
            Ключ — день, как на «Учёте»: «Отменить» и форма подъёма — про свой день. */}
        <Card cards={held.inside}>
          <TimeDay key={held.day} day={held.day} today={day} compact timer={timed.timer} things={timed.things} />
        </Card>
        <p>
          <Link to="/time">Все блоки дня →</Link>
        </p>
      </Fold>

      {/* Кто зовёт из соседних приложений (Р-127): после своего плана и учёта. */}
      <Nearby />

      {/* Мысль или дело, не уходя на «Заметки» (Р-140). */}
      <QuickNote today={day} />

      {/* Обзор, итоги, лента и продуктивность — не вкладки: их открывают не каждый день (Р-41, Р-54, Р-62, Р-112).
          Каждый — своей карточкой, чтобы было видно, что это разные экраны (Р-71). */}
      <section className="block">
        <h2>Итоги и история</h2>
        <nav className="link-cards" aria-label="Итоги и история">
          {HISTORY_LINKS.map((link) => (
            <Link key={link.to} className="link-card" to={link.to}>
              <LinkIcon kind={link.icon} />
              <span className="link-card__main">
                <span className="link-card__title">{link.title}</span>
                <span className="link-card__sub">{link.sub}</span>
              </span>
              <span className="link-card__go" aria-hidden="true">
                ›
              </span>
            </Link>
          ))}
        </nav>
      </section>
    </>
  )
}

type IconKind = 'week' | 'month' | 'year' | 'feed' | 'pace'

/** Экраны, которые открывают не каждый день: обзор, итоги, лента, продуктивность (Р-112). */
const HISTORY_LINKS: readonly { to: string; icon: IconKind; title: string; sub: string }[] = [
  { to: '/review', icon: 'week', title: 'Обзор недели', sub: 'план против факта, нормы, висяки' },
  { to: '/month', icon: 'month', title: 'Итоги месяца', sub: 'время против прошлого месяца' },
  { to: '/year', icon: 'year', title: 'Итоги года', sub: 'месяцы столбцами, категории за год' },
  { to: '/feed', icon: 'feed', title: 'Лента', sub: 'все записи хроникой, с поиском' },
  { to: '/productivity', icon: 'pace', title: 'Продуктивность', sub: 'темп однотипной работы — по видам и людям' },
]

/**
 * Значок карточки — своим SVG: символы вроде ▦ на части телефонов
 * рисуются пустым квадратом.
 */
function LinkIcon({ kind }: { kind: IconKind }) {
  const paths: Record<IconKind, string> = {
    week: 'M20 12a8 8 0 1 1-2.3-5.7M20 4v5h-5',
    month: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
    year: 'M6 20v-8M12 20V5M18 20v-11',
    feed: 'M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01',
    pace: 'M4 18a8 8 0 1 1 16 0M12 18l4-6',
  }
  return (
    <span className="link-card__icon" aria-hidden="true">
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d={paths[kind]} />
      </svg>
    </span>
  )
}
