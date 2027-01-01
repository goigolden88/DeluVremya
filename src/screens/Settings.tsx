import { useCallback, useEffect, useRef, useState } from 'react'
import type { RecordKind } from '../app/model.ts'
import { exportSpan, monthChoices, monthTitle, yearChoices, yearText } from './period.ts'
import { useRecordDates } from './useRecordDates.ts'
import { Link } from 'react-router-dom'
import { CHANGES } from '../changes.ts'
import { db } from '../app/core.ts'
import { days, today } from '../shared/core/dates.ts'
import { OWN_STORES, SCHEMA_VERSION, SYNCED_STORES } from '../app/model.ts'
import type { SyncedStore } from '../app/model.ts'
import { deletedRows } from '../deleted.ts'
import { REMIND_LABEL } from '../modules/notes/labels.ts'
import { settingsReminders } from '../notify.ts'
import { SILENT_AFTER } from '../shared/notify.ts'
import { backupNote, backupSummary } from '../shared/ui/backup.ts'
import { canShareFiles, deliver, type Via } from '../shared/ui/deliver.ts'
import { DemoSettings } from '../shared/ui/Demo.tsx'
import { Fold } from '../shared/ui/Fold.tsx'
import { InstallNote } from '../shared/ui/Install.tsx'
import { differs } from '../shared/ui/leave.ts'
import { NearbySetting } from '../shared/ui/Nearby.tsx'
import { ReminderSettings } from '../shared/ui/ReminderSettings.tsx'
import { ReportBug } from '../shared/ui/Report.tsx'
import { SyncSettings } from '../shared/ui/SyncSettings.tsx'
import { useFold } from '../shared/ui/useFold.ts'
import { useSyncStatus } from '../shared/ui/useSync.ts'
import { useToday } from '../shared/ui/useToday.ts'
import { useUnsaved } from '../shared/ui/useUnsaved.ts'
import { RemindOnlyNote } from '../modules/time/Measure.tsx'
import { RoutineSettings } from '../modules/time/Routine.tsx'
import { DEFAULT_SCREEN_NAMES, MAX_SCREEN_NAME, quoted, SCREEN_KEYS, type ScreenKey } from '../ui/screenNames.ts'
import { useOpened } from '../ui/useOpened.ts'
import { saveScreenNames, useScreenNames } from '../ui/useScreenNames.ts'
import { importPrompt, KIND_ORDER, KINDS, markdownExport, planImport } from '../registry.ts'
import { isEmptyBase } from '../shared/screens/firstRun.ts'
import { ImportRecords } from '../shared/screens/ImportRecords.tsx'
import { RecentlyDeleted } from '../shared/screens/RecentlyDeleted.tsx'
import { ChangeList } from '../shared/screens/WhatsNew.tsx'
import { dayReminderOn } from './dayReminder.ts'
import { DEFAULT_THRESHOLDS, readThreshold, THRESHOLD_PROBLEM, type Thresholds } from './review.ts'
import { readThresholds, saveThresholds } from './useReview.ts'

const LABELS: Record<SyncedStore, string> = {
  categories: 'Категории',
  presets: 'Пресеты',
  templates: 'Шаблоны дня',
  notes: 'Заметки и план',
  time: 'Блоки времени',
  reviews: 'Обзоры недели',
  specials: 'Особые дни',
  sleep: 'Распорядок и сон',
  workKinds: 'Виды работ',
  partners: 'Напарники',
  work: 'Записи продуктивности',
}

type Row = { store: SyncedStore; live: number; total: number }

type State =
  | { status: 'loading' }
  | { status: 'ready'; rows: Row[] }
  | { status: 'failed'; message: string }

function describe(error: unknown): string {
  return error instanceof Error ? error.message : 'Неизвестная ошибка'
}

/**
 * Настройки разделами, как в «Дневниках». Разделы свёрнуты, пока их
 * не открыли: в настройки заходят за чем-то одним, и экран читается как
 * оглавление. Итог у заголовка говорит, стоит ли разворачивать, — отсутствие
 * копии видно и у свёрнутого.
 *
 * Синхронизация — первой: беда с ней видна в итоге у заголовка, и сюда
 * приходят по точке на меню «⋯» экрана «Сегодня».
 */
export function Settings() {
  const [state, setState] = useState<State>({ status: 'loading' })
  const day = useToday()

  const load = useCallback(async () => {
    try {
      await db.ready()
      const rows: Row[] = []
      for (const store of SYNCED_STORES) {
        rows.push({
          store,
          live: await db.count(store),
          total: await db.count(store, { includeDeleted: true }),
        })
      }
      setState({ status: 'ready', rows })
    } catch (error) {
      setState({ status: 'failed', message: describe(error) })
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  // `#/settings?open=reminders` — из карточки дела с часом (Р-154).
  const remindersFold = useFold('settings:reminders', true)
  useOpened(
    remindersFold.known,
    (id) => {
      if (id !== REMINDERS_OPEN) return null
      remindersFold.set(false)
      return REMINDERS_ANCHOR
    },
    'start',
  )

  return (
    <>
      <header className="screen-head">
        <h1>Настройки</h1>
      </header>

      <SyncSettings onChanged={load} />

      <DataTransfer onChanged={load} />

      <div id={REMINDERS_ANCHOR} className="fold-anchor">
        <ReminderSettings reminders={settingsReminders} about={REMINDER_ABOUT} />
      </div>

      {/* Отметка «только в дни замера» (Р-123) заглушает обещанное разделом — сказано рядом: раздел ядра кнопку не вмещает. */}
      <RemindOnlyNote today={day} reminds={dayReminderOn} apart />

      {/* «Рядом» на «Сегодня» (Р-127). В демо блока нет — нет и выключателя. */}
      {!db.demo && (
        <Fold id="settings:nearby" title="Рядом" folded>
          <NearbySetting />
          <p className="muted">
            Показ — только на этом устройстве. Соседи видят от «Делу Время» один повод — «обзор недели не
            проведён» — без дел, мыслей и часов.
          </p>
        </Fold>
      )}

      <ReviewSection />

      {/* Подъём и отбой — окно дня учёта (Р-94). */}
      <RoutineSettings today={day} />

      <ScreenNamesSection />

      {/* Категории, кнопки, группы и нормы живут у учёта; сюда — ссылкой (Р-81). */}
      <section className="block">
        <Link className="link-card" to="/time/categories">
          <span className="link-card__main">
            <span className="link-card__title">Категории и группы</span>
            <span className="link-card__sub">кнопки, группы, нормы, архив</span>
          </span>
          <span className="link-card__go" aria-hidden="true">
            ›
          </span>
        </Link>
      </section>

      {/* Удалённое — списком, с «Вернуть» (Я-54 «FamilyCore»). */}
      <RecentlyDeleted rows={deletedRows} />

      {/* Демо-данные (Я-44 «FamilyCore»): вход в любой момент, в демо — выход. */}
      <DemoSettings />

      <About state={state} />
    </>
  )
}

/**
 * Версия, сборка и что лежит в базе. Сюда смотрят, когда что-то не так,
 * и когда проверяют, доехало ли обновление.
 */
function About({ state }: { state: State }) {
  const [persistent, setPersistent] = useState<boolean | null | undefined>(undefined)

  useEffect(() => {
    void db.persisted().then(setPersistent)
  }, [])

  // Дата сборки — в итоге у заголовка: по ней проверяют, доехало ли
  // обновление, и разворачивать ради этого раздел незачем.
  const built = new Date(__BUILD_TIME__)
  const short = built.toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })

  return (
    <Fold id="settings:about" title="О приложении" summary={`сборка ${short}`} folded>
      <dl className="facts">
        <dt>Версия схемы</dt>
        <dd>{SCHEMA_VERSION}</dd>
        <dt>Сборка</dt>
        <dd>{built.toLocaleString('ru-RU')}</dd>
        {persistent !== undefined && (
          <>
            {/* Не копия: данные те же и там же. Вопрос один — вправе ли
                браузер стереть их сам, никого не спросив. */}
            <dt>Очистка браузером</dt>
            <dd>
              {persistent === true
                ? 'не грозит — стереть данные можно только самому'
                : persistent === false
                  ? 'возможна при нехватке места'
                  : 'браузер не сообщает'}
            </dd>
          </>
        )}
      </dl>

      {/* Сюда за установкой возвращаются, когда приветствие закрыто. */}
      <h3 className="unit__name">Установка</h3>
      <InstallNote
        empty={
          state.status !== 'ready' ||
          isEmptyBase(Object.fromEntries(state.rows.map((row) => [row.store, row.live])), OWN_STORES)
        }
      />

      {/* Весь список изменений (Р-65): блок на главном экране закрыли, а спросить
          «что тогда поменялось» можно и потом. */}
      <Fold id="settings:about:changes" title="Что нового" sub folded>
        <ChangeList changes={CHANGES} />
      </Fold>

      {/* Отзыв доходит до кода, а не теряется в переписке (Р-66). */}
      <Fold id="settings:about:report" title="Сообщить об ошибке" sub folded>
        <ReportBug />
      </Fold>

      {state.status === 'loading' && <p className="muted">Открываю базу…</p>}

      {state.status === 'failed' && <p className="error">База не открылась: {state.message}</p>}

      {state.status === 'ready' && (
        <table className="stats">
          <tbody>
            {state.rows.map((row) => (
              <tr key={row.store}>
                <td>{LABELS[row.store]}</td>
                <td className="num">{row.live}</td>
                <td className="num muted">
                  {row.total > row.live ? `+${row.total - row.live} удал.` : ''}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Fold>
  )
}

/**
 * Ручной перенос файлом. Запасной путь на случай отвалившейся синхронизации,
 * единственный — у того, кто её не заводил, и способ забрать всё с собой
 * при отказе от приложения.
 */
function DataTransfer({ onChanged }: { onChanged: () => Promise<void> }) {
  const input = useRef<HTMLInputElement>(null)
  const sync = useSyncStatus()
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [lastSaved, setLastSaved] = useState<string | null | undefined>(undefined)
  const [sharable] = useState(canShareFiles)
  /** Что выгружать в markdown (Р-79): разделы — все, период — всё время. */
  const [kinds, setKinds] = useState<RecordKind[]>([...KIND_ORDER])
  const [span, setSpan] = useState('')
  const months = monthChoices(useRecordDates(), today())
  /** Пришли с «Заметок» за импортом (Р-147): раздел раскрывается один раз, дальше его сворачивают как хотят. */
  const [wanted, setWanted] = useState(false)
  useOpened(
    true,
    (id) => {
      if (id !== IMPORT_FOLD) return null
      setWanted(true)
      return IMPORT_ANCHOR
    },
    'start',
  )
  const arrived = useCallback(() => setWanted(false), [])

  // Дата последней выгрузки лежит в настройках: они не синхронизируются,
  // и это правильно — «когда я забирал копию» у каждого устройства своё.
  useEffect(() => {
    void db.settings.get<string>(LAST_EXPORT).then((value) => setLastSaved(value ?? null))
  }, [])

  async function save(via: Via) {
    setBusy(true)
    setNote('')
    setError('')
    try {
      const snapshot = await db.exportAll()
      const sent = await deliver(via, `deluvremya-${today()}.json`, JSON.stringify(snapshot, null, 2), 'application/json')
      if (!sent) return
      // Браузер не сообщает, дошёл ли файл до диска: диалог мог быть отменён.
      // Отметка означает «выгрузку запускали», а не «копия точно есть».
      const at = new Date().toISOString()
      await db.settings.set(LAST_EXPORT, at)
      setLastSaved(at)
      setNote(via === 'share' ? 'Копия отправлена' : 'Файл сохранён')
    } catch (failure) {
      setError(describe(failure))
    } finally {
      setBusy(false)
    }
  }

  /**
   * Markdown — для чтения глазами и на случай отказа от приложения (Р-63):
   * записи остаются текстом, который открывается где угодно. Отметку
   * о выгрузке не ставит — из markdown не восстановиться.
   */
  async function saveMarkdown(via: Via) {
    setBusy(true)
    setNote('')
    setError('')
    try {
      const snapshot = await db.exportAll()
      const text = markdownExport(snapshot.data, today(), { kinds, span: exportSpan(span) })
      if (!(await deliver(via, `deluvremya-${today()}.md`, text, 'text/markdown'))) return
      setNote(
        `Markdown ${via === 'share' ? 'отправлен' : 'сохранён'}. Он для чтения: обратно в приложение загружается только копия.`,
      )
    } catch (failure) {
      setError(describe(failure))
    } finally {
      setBusy(false)
    }
  }

  async function open(file: File) {
    setBusy(true)
    setNote('')
    setError('')
    try {
      const snapshot = db.parseSnapshot(await file.text())
      const applied = await db.importAll(snapshot)
      await onChanged()
      setNote(
        applied === 0
          ? 'Ничего не изменилось: в файле нет записей новее здешних'
          : `Загружено записей: ${applied}`,
      )
    } catch (failure) {
      setError(describe(failure))
    } finally {
      setBusy(false)
      // Одинаковый файл должен открываться повторно — без сброса
      // второй выбор того же файла не даёт события.
      if (input.current) input.current.value = ''
    }
  }

  const summary = lastSaved === undefined ? undefined : backupSummary(lastSaved, sync, today())

  return (
    <Fold
      id="settings:transfer"
      title="Экспорт и импорт"
      summary={
        summary && (summary.tone === 'error' ? <span className="error">{summary.text}</span> : summary.text)
      }
      folded
      reveal={wanted}
    >
      <Fold id="settings:transfer:copy" title="Копия всех данных" sub>
        <div className="row row--wrap">
          <button type="button" className="btn" onClick={() => void save('file')} disabled={busy}>
            Сохранить в файл
          </button>
          {/* На телефоне файл уходит сразу в мессенджер или на диск, а не
              ищется потом в «Загрузках». Не умеет браузер — кнопки нет. */}
          {sharable && (
            <button type="button" className="btn" onClick={() => void save('share')} disabled={busy}>
              Поделиться
            </button>
          )}
          <button
            type="button"
            className="btn"
            onClick={() => input.current?.click()}
            disabled={busy}
          >
            Восстановить из копии
          </button>
        </div>

        <LastExport at={lastSaved} />

        <p className="muted">
          Восстановление не стирает то, что уже есть: записи сливаются по времени правки,
          побеждает более поздняя.
        </p>
      </Fold>

      {/* Читать без приложения (Р-63): в одну сторону, не копия. */}
      <Fold id="settings:transfer:markdown" title="Markdown для чтения" sub folded>
        <p className="muted">
          Записи одним файлом: заметки, учёт по дням, обзоры — раздел на вид, внутри месяцы и дни.
          Разделы и период — ниже, по умолчанию всё. Открывается где угодно; обратно в приложение не
          загружается — для этого копия.
        </p>
        {/* Что выгружать (Р-79): разделы и период; шапка файла это называет. */}
        <div className="chips" role="group" aria-label="Разделы markdown">
          {KIND_ORDER.map((kind) => (
            <button
              key={kind}
              type="button"
              className={kinds.includes(kind) ? 'chip chip--on' : 'chip'}
              aria-pressed={kinds.includes(kind)}
              onClick={() => setKinds(kinds.includes(kind) ? kinds.filter((each) => each !== kind) : [...kinds, kind])}
            >
              {KINDS[kind].label}
            </button>
          ))}
        </div>
        <label className="field">
          <span>Период</span>
          <select name="md-period" value={span} onChange={(event) => setSpan(event.target.value)}>
            <option value="">За всё время</option>
            {yearChoices(months).map((year) => (
              <option key={`y:${year}`} value={`y:${yearText(year)}`}>
                {yearText(year)} год
              </option>
            ))}
            {months.map((month) => (
              <option key={`m:${month}`} value={`m:${month}`}>
                {monthTitle(month)}
              </option>
            ))}
          </select>
        </label>
        <div className="row row--wrap">
          <button
            type="button"
            className="btn"
            onClick={() => void saveMarkdown('file')}
            disabled={busy || kinds.length === 0}
          >
            Сохранить markdown
          </button>
          {sharable && (
            <button
              type="button"
              className="btn"
              onClick={() => void saveMarkdown('share')}
              disabled={busy || kinds.length === 0}
            >
              Поделиться markdown
            </button>
          )}
        </div>
      </Fold>

      {/* Чужие записи — свой вход: копия приложения сюда не принимается (Р-08). */}
      <Fold id="settings:transfer:import" title="Импорт записей" sub folded reveal={wanted}>
        <ImportRecords
          planImport={planImport}
          importPrompt={importPrompt}
          intro={<ImportIntro wanted={wanted} onShown={arrived} />}
          onChanged={onChanged}
        />
      </Fold>

      {/* .txt — копия, отправленная через «Поделиться» (см. deliver). */}
      <input
        ref={input}
        type="file"
        accept="application/json,.json,text/plain,.txt"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0]
          if (file) void open(file)
        }}
      />

      {note && <p className="muted">{note}</p>}
      {error && <p className="error">{error}</p>}
    </Fold>
  )
}

const LAST_EXPORT = 'lastExportAt'

/** `#/settings?open=import` — «Импорт записей», раскрытый и на виду; ссылка — на «Заметках» (Р-147). */
const IMPORT_FOLD = 'import'
export const IMPORT_LINK = `/settings?open=${IMPORT_FOLD}`

/** К чему прокрутить: вводная строка появляется вместе с раскрытым разделом. */
const IMPORT_ANCHOR = 'settings-import'

/** Вводная строка раздела; нарисована — значит, раскрыт, и держать его раскрытым больше незачем. */
function ImportIntro({ wanted, onShown }: { wanted: boolean; onShown: () => void }) {
  useEffect(() => {
    if (wanted) onShown()
  }, [wanted, onShown])
  return (
    <p id={IMPORT_ANCHOR} className="muted import-intro">
      Планы своими словами, записи из таблиц, заметок и других сервисов. Расскажи ИИ, что и когда предстоит, — дела
      встанут в план на свои дни.
    </p>
  )
}

// ─── Названия экранов (Р-26) ───────────────────────────────────────────────

/**
 * Свои названия вкладок. Пустое поле — название по умолчанию. Итог
 * у свёрнутого — нынешние названия: видно, не разворачивая.
 */
function ScreenNamesSection() {
  const names = useScreenNames()
  const [draft, setDraft] = useState<Record<ScreenKey, string> | null>(null)
  const [note, setNote] = useState('')
  const value = draft ?? names
  useUnsaved(differs(names, value))

  async function save(input: Partial<Record<ScreenKey, string>>) {
    setNote('')
    try {
      await saveScreenNames(input)
      setDraft(null)
      setNote('Сохранено')
    } catch (failure) {
      setNote(describe(failure))
    }
  }

  return (
    <Fold
      id="settings:names"
      title="Названия экранов"
      summary={SCREEN_KEYS.map((key) => names[key]).join(' · ')}
      folded
    >
      <form
        className="form"
        onSubmit={(event) => {
          event.preventDefault()
          void save(value)
        }}
      >
        {SCREEN_KEYS.map((key) => (
          <label key={key} className="field">
            <span>Вкладка {quoted(DEFAULT_SCREEN_NAMES[key])}</span>
            <input
              name={`screen-${key}`}
              maxLength={MAX_SCREEN_NAME}
              value={value[key]}
              onChange={(event) => setDraft({ ...value, [key]: event.target.value })}
            />
          </label>
        ))}
        <p className="muted">
          Названия — этого устройства. Ярлыки по долгому тапу на иконке и название приложения остаются
          прежними: они зашиты при установке.
        </p>
        {note && <p className="muted">{note}</p>}
        <div className="form__actions">
          <button type="button" className="btn" onClick={() => void save({})}>
            Вернуть по умолчанию
          </button>
          <button type="submit" className="btn btn--primary">
            Сохранить
          </button>
        </div>
      </form>
    </Fold>
  )
}

// ─── Обзор недели (Р-48) ──────────────────────────────────────────────────

/** Пороги так, как они стоят в полях. */
const thresholdFields = ({ stale, goal }: Thresholds) => ({ stale: String(stale), goal: String(goal) })

/**
 * Пороги разбора в обзоре: висяк и замысел без движения. У свёрнутого —
 * нынешние пороги. Пороги — этого устройства: синхронизируемых настроек нет.
 */
function ReviewSection() {
  const [current, setCurrent] = useState<Thresholds | null>(null)
  const [draft, setDraft] = useState<{ stale: string; goal: string } | null>(null)
  const [note, setNote] = useState('')
  useUnsaved(current !== null && draft !== null && differs(thresholdFields(current), draft))

  useEffect(() => {
    void readThresholds()
      .catch(() => DEFAULT_THRESHOLDS)
      .then((read) => {
        setCurrent(read)
        setDraft(thresholdFields(read))
      })
  }, [])

  async function save() {
    if (!draft) return
    const stale = readThreshold(draft.stale)
    const goal = readThreshold(draft.goal)
    if (stale === null || goal === null) {
      setNote(THRESHOLD_PROBLEM)
      return
    }
    setNote('')
    try {
      await saveThresholds({ stale, goal })
      setCurrent({ stale, goal })
      // Поля — тоже из записанного: набранное «014» записалось как «14».
      setDraft(thresholdFields({ stale, goal }))
      setNote('Сохранено')
    } catch (failure) {
      setNote(describe(failure))
    }
  }

  return (
    <Fold
      id="settings:review"
      title="Обзор недели"
      summary={current ? `висяки — ${days(current.stale)}, замыслы — ${days(current.goal)}` : undefined}
      folded
    >
      {draft && (
        <form
          className="form"
          noValidate
          onSubmit={(event) => {
            event.preventDefault()
            void save()
          }}
        >
          <label className="field">
            <span>Висяк — дело лежит без дня столько дней и дольше</span>
            <input
              name="review-stale"
              inputMode="numeric"
              value={draft.stale}
              onChange={(event) => setDraft({ ...draft, stale: event.target.value })}
            />
          </label>
          <label className="field">
            <span>Замысел без движения — ни дел, ни мыслей столько дней</span>
            <input
              name="review-goal"
              inputMode="numeric"
              value={draft.goal}
              onChange={(event) => setDraft({ ...draft, goal: event.target.value })}
            />
          </label>
          <p className="muted">
            По умолчанию — {days(DEFAULT_THRESHOLDS.stale)} и {days(DEFAULT_THRESHOLDS.goal)}. Пороги — этого
            устройства: на телефоне и компьютере они свои.
          </p>
          {note && <p className="muted">{note}</p>}
          <div className="form__actions">
            <button type="submit" className="btn btn--primary">
              Сохранить
            </button>
          </div>
        </form>
      )}
    </Fold>
  )
}

// ─── Напоминания (Р-14, Р-24, Р-51, Р-118) ─────────────────────────────────

/** Цель перехода из карточки дела и место раздела на экране: сам раздел — ядра, id у него нет. */
const REMINDERS_OPEN = 'reminders'
const REMINDERS_ANCHOR = 'settings-reminders'

/** О чём напоминает; сам раздел — ядра. */
const REMINDER_ABOUT =
  'Приложение, даже закрытое, напомнит, если за день не учтено ни минуты, а в воскресенье и понедельник — ' +
  `если обзор недели не проведён. Нет учёта ${days(SILENT_AFTER)} подряд — замолчит, пока не появится запись. ` +
  `И о деле — в час, который выбран в его карточке: «${REMIND_LABEL}».`

/**
 * Где лежит копия данных и стоит ли об этом беспокоиться.
 *
 * Само правило — в `shared/ui/backup.ts`: оно неочевидное и зависит от того,
 * проходила ли синхронизация хоть раз, а такое должно проверяться
 * тестами, а не глазами.
 */
function LastExport({ at }: { at: string | null | undefined }) {
  const sync = useSyncStatus()

  // undefined — настройки ещё читаются. Мигать тревогой на полсекунды
  // при каждом открытии экрана незачем.
  if (at === undefined) return null

  const note = backupNote(at, sync, today())
  return <p className={note.tone}>{note.text}</p>
}
