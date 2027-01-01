/**
 * Снимки и замер всех экранов на демо-данных (Ш-202, Ш-238 Штаба).
 *
 * Что делает. Собирает приложение, открывает его в браузере с пустым
 * временным профилем, входит в демо и проходит каждый экран дважды — как
 * открылся и со всеми раскрытыми блоками. Кладёт картинки в `shots/`
 * (в репозиторий не попадают) и меряет вёрстку на шести ширинах: прокрутка
 * вбок, элемент за краем окна, надпись шире своего места.
 *
 * Запуск: `npm run shots`; часть экранов — `npm run shots -- time`: все, чьё
 * имя начинается с этого слова. Код выхода 1 — новое нарушение вёрстки,
 * ошибка в консоли, запрос в сеть или не открывшийся экран.
 *
 * Данные — демо приложения (Я-44 «FamilyCore») и три выдуманных повтора: настоящих записей
 * и токена в пустом профиле нет, а любой запрос мимо своего сервера —
 * ошибка. Часы страницы стоят на `NOW`: два запуска дают те же экраны.
 *
 * Обвязка — короткая копия из `smoke.mjs`, а не общий модуль: прогон
 * дополняют соседние задачи, и делить с ним код значило бы мешать им.
 */

import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, preview } from 'vite'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const OUT = join(ROOT, 'shots')

/** Свой порт отладки: 9333 — у прогона, 9222 — у открытого браузера. */
const DEBUG_PORT = 9334

/** Миг, на котором стоят часы страницы: четверг, середина дня по Москве. */
const NOW = '2026-10-15T14:30:00+03:00'
const TIMEZONE = 'Europe/Moscow'

/**
 * Экраны: имя — начало имени файла, адрес — маршрут из `src/app.tsx`.
 * Новый экран — новая строка здесь. Адрес замысла берётся из ссылки.
 */
const SCREENS = [
  { name: 'today', route: '/' },
  { name: 'inbox', route: '/inbox' },
  { name: 'goal', route: null },
  { name: 'time', route: '/time' },
  { name: 'time-categories', route: '/time/categories' },
  { name: 'templates', route: '/templates' },
  { name: 'review', route: '/review' },
  { name: 'month', route: '/month' },
  { name: 'year', route: '/year' },
  { name: 'feed', route: '/feed' },
  { name: 'productivity', route: '/productivity' },
  { name: 'productivity-kinds', route: '/productivity/kinds' },
  { name: 'settings', route: '/settings' },
  // Один раскрытый раздел: на снимке со всеми его не разглядеть.
  { name: 'settings-deleted', route: '/settings', fold: 'Недавно удалённое' },
  // Не в демо: звонка там нет (Р-118) — см. `bellScreen`.
  { name: 'settings-bell', route: '/settings', bell: true },
  // Отметка «Напоминать только в дни замера» (Р-123) — тоже со включённым
  // звонком, см. `remindOnlyScreen`; `from` — понедельник замера, `press` — кнопка строки.
  { name: 'settings-remind-only', route: '/settings', bell: true, remindOnly: { from: null, expect: 'О пустом дне сейчас молчит: стоит' } },
  { name: 'settings-remind-waiting', route: '/settings', bell: true, remindOnly: { from: '2026-10-19', expect: 'напоминать начнёт с 19 октября' } },
  { name: 'settings-remind-usual', route: '/settings', bell: true, remindOnly: { from: '2026-10-19', press: 'Напоминать как обычно', expect: 'Отметка снята, но о пустом дне молчит до первой записи или до начала замера, 19 октября' } },
  { name: 'measure-remind-only', route: '/', bell: true, remindOnly: { from: '2026-10-05', expect: 'О пустом дне сейчас молчит: стоит' } },
  { name: 'help', route: '/help' },
  { name: 'ai', route: '/ai' },
  // Планы от ИИ (Р-147) — не в демо: импорта там нет. Ссылка, раздел по ней, сводка, план, см. `tellAiScreen`.
  { name: 'plans-link', route: '/inbox', tellAi: 'link' },
  { name: 'plans-import', route: '/settings', tellAi: 'import' },
  { name: 'plans-summary', route: '/settings', tellAi: 'summary' },
  { name: 'plans-today', route: '/', tellAi: 'today' },
  // Прогноз, дело в план и минуты в учёт (Р-124): после чужих экранов, см. `workScreen`.
  { name: 'productivity-forecast', route: '/productivity', work: 'forecast' },
  { name: 'productivity-planned', route: '/productivity', work: 'planned' },
  { name: 'productivity-time', route: '/productivity', work: 'time' },
  // Запись за вчера, а время за тот день уже есть (Р-125).
  { name: 'productivity-past', route: '/productivity', work: 'past' },
  // «Та же работа?» (Р-129) с длинным видом работы: под записью и ниже — под делом, см. `putSameWork`.
  { name: 'productivity-same', route: '/productivity', work: 'same' },
  // «Сегодня» сразу после галочки (Р-119) — последними: свои записи и отметки
  // чужих экранов не трогают, см. `doneScreen`.
  // Два блока у дела, галочка снята (Р-150): строка с суммой — самая длинная; за собой убирает и потому первой.
  { name: 'today-done-kept', route: '/', done: 'Разобрать почту', kept: true },
  // Прошлый раз больше суток (Р-153): с оценкой и без неё — строка длиннее; за собой убирают, см. `longScreen`.
  { name: 'today-done-long', route: '/', done: 'Разобрать кладовку', long: 90 },
  { name: 'today-done-long-piece', route: '/', done: 'Разобрать кладовку', long: null },
  { name: 'today-done', route: '/', done: 'Разобрать почту' },
  { name: 'today-done-first', route: '/', done: 'Пробежка, три километра', pick: 'Чтение' },
  { name: 'today-done-same', route: '/', done: 'Редактура научно-популярных статей для университетского сборника, 3 000 знаков с пробелами', same: true },
  // Черновик дня (Р-120): вчера не записано ничего; записан целиком — тоже
  // после чужих экранов, см. `draftScreen`.
  { name: 'today-draft', route: '/', draft: 'links' },
  { name: 'time-draft', route: '/time', draft: 'written' },
  // Один из записанных поправлен рукой; последние дни — только по черновику (Р-125).
  { name: 'time-draft-edited', route: '/time?day=2026-10-14', draft: 'edited' },
  { name: 'time-draft-reason', route: '/time?day=2025-01-12', draft: 'reason' },
  // Полночь прошла, а набран блок задним числом (Р-133), см. `heldScreen`.
  { name: 'time-held', route: '/time', held: true },
  // То же на «Сегодня» (Р-136): набран отбой, прежний день — в одном блоке учёта, см. `heldMainScreen`.
  { name: 'today-held', route: '/', heldMain: true },
  // Ответ формы блока, который тем временем поправили и удалили в другом окне (Р-134), см. `editedScreen`.
  { name: 'time-edited-over', route: '/time?day=2026-10-14', edited: 'over' },
  { name: 'time-edited-gone', route: '/time?day=2026-10-14', edited: 'gone' },
  // То же в карточке заметки и шаблона (Р-135), см. `cardScreen`.
  { name: 'inbox-edited-over', route: '/inbox', card: 'over' },
  { name: 'inbox-edited-gone', route: '/inbox', card: 'gone' },
  { name: 'templates-edited-over', route: '/templates', card: 'over' },
  // «Мысль из прошлого» (Р-126): длинная с карточкой и без неё, см. `pastScreen`.
  { name: 'today-past', route: '/', past: 'link' },
  { name: 'today-past-text', route: '/', past: 'text' },
  // «Вопрос недели» (Р-128): дело, ответ на него и замысел с длинным названием, см. `stuckScreen`.
  { name: 'today-stuck', route: '/', stuck: 'task' },
  { name: 'today-stuck-answered', route: '/', stuck: 'answered' },
  { name: 'today-stuck-goal', route: '/', stuck: 'goal' },
  // Замысел в строке плана и в карточке пункта (Р-138), см. `planGoalScreen`.
  { name: 'today-plan-goal', route: '/', planGoal: true },
  // «В прошлый раз» у оценки (Р-151): дело с двумя паузами, год другой — самая длинная строка, см. `previousScreen`.
  { name: 'today-previous', route: '/', previous: true },
  // Час напоминания (Р-154) в карточке дела и повтора, см. `remindScreen`; во «Впереди» — на `today-ahead`.
  { name: 'remind-card', route: '/', remind: 'card' },
  { name: 'remind-repeat', route: '/inbox', remind: 'repeat' },
  // Вход к замыслам с «Сегодня» (Р-140): десять замыслов по пять дел, после «В план» и записи, раскрытые чипы, см. `stepsScreen`.
  { name: 'today-steps', route: '/', steps: 'full' },
  { name: 'today-steps-put', route: '/', steps: 'put' },
  { name: 'today-steps-goals', route: '/', steps: 'goals' },
  { name: 'today-steps-unsorted', route: '/', steps: 'unsorted' },
  // Экран замысла (Р-139): полный, пустой, после «На сегодня», с карточкой, достигнутый, см. `goalScreen`.
  { name: 'goal-full', route: null, goalState: 'full' },
  { name: 'goal-empty', route: null, goalState: 'empty' },
  { name: 'goal-planned', route: null, goalState: 'planned' },
  { name: 'goal-card', route: null, goalState: 'card' },
  { name: 'goal-reached', route: null, goalState: 'reached' },
  // «Править»: текст, «Сделать делом» и «Удалить» (Р-144).
  { name: 'goal-edit', route: null, goalState: 'edit' },
  // Осталось одно просроченное дело: день, «На сегодня» и «Другой день» рядом (Р-140).
  { name: 'goal-overdue', route: null, goalState: 'overdue' },
  // Списки (Р-141): чипы на «Сегодня», экран списка — полный, с набранным, после записи, с карточкой, пустой, см. `listScreen`.
  { name: 'today-lists', route: '/', listState: 'chips' },
  { name: 'list-full', route: null, listState: 'full' },
  { name: 'list-typed', route: null, listState: 'typed' },
  { name: 'list-added', route: null, listState: 'added' },
  { name: 'list-card', route: null, listState: 'card' },
  { name: 'list-empty', route: null, listState: 'empty' },
  // Над всем списком (Р-142): после «Убрать сделанное», вопрос об открытых пунктах, дело «весь список» в плане.
  { name: 'list-cleared', route: null, listState: 'cleared' },
  { name: 'list-delete', route: null, listState: 'delete' },
  { name: 'list-delete-plan', route: null, listState: 'deletePlan' },
  { name: 'list-planned', route: '/', listState: 'planned' },
  // Замысел и список у дела (Р-143): карточка в плане, «Из списков», экран замысла, «Куда» при записи, см. `placeScreen`.
  { name: 'place-card', route: '/', place: 'card' },
  { name: 'place-sources', route: '/', place: 'sources' },
  { name: 'place-goal', route: null, place: 'goal' },
  { name: 'place-capture', route: '/inbox', place: 'capture' },
  { name: 'place-saved', route: '/inbox', place: 'saved' },
  // Повтор пачкой (Р-146): набрано, записано, больше предела, форма правила в карточке дела, см. `batchScreen`.
  { name: 'repeat-batch', route: '/inbox', batch: 'typed' },
  { name: 'repeat-saved', route: '/inbox', batch: 'saved' },
  { name: 'repeat-many', route: '/inbox', batch: 'many' },
  { name: 'repeat-card', route: '/inbox', batch: 'card' },
  // Таймер у дела (Р-149): «Начать» у главного и в карточке, идущее с длинным названием, вопрос поверх идущего,
  // поле минут, отклик и «Учёт», см. `timedScreen`.
  { name: 'timed-main', route: '/', timed: 'main' },
  { name: 'timed-card', route: '/', timed: 'card' },
  { name: 'timed-running', route: '/', timed: 'running' },
  { name: 'timed-question', route: '/', timed: 'question' },
  { name: 'timed-minutes', route: '/', timed: 'minutes' },
  { name: 'timed-stopped', route: '/', timed: 'stopped' },
  { name: 'timed-panel', route: '/time', timed: 'panel' },
  // Полки «Заметок» (Р-144): полные, поиск, после «В план» из строки, см. `shelvesScreen`.
  { name: 'shelves-full', route: '/inbox', shelves: 'full' },
  { name: 'shelves-search', route: '/inbox', shelves: 'search' },
  { name: 'shelves-planned', route: '/inbox', shelves: 'planned' },
  // Сделанное названиями и «На неделю» (Р-145), см. `donePeriodScreen`.
  { name: 'done-week', route: '/review', donePeriod: 'week' },
  { name: 'done-full', route: '/review', donePeriod: 'full' },
  { name: 'done-put', route: '/review', donePeriod: 'put' },
  { name: 'done-old', route: '/review?week=2026-09-07', donePeriod: 'old' },
  { name: 'done-month', route: '/month?m=2026-10', donePeriod: 'month' },
  // «Впереди» (Р-121): свои дела на неделю — потому последним, см. `aheadScreen`.
  { name: 'today-ahead', route: '/', ahead: 'week' },
  // Будущий день целиком (Р-155): с делами и повторами, с открытой карточкой, свободный, см. `futureScreen`.
  { name: 'today-future', route: '/?day=2026-10-19', ahead: 'day' },
  { name: 'today-future-card', route: '/?day=2026-10-19', ahead: 'card' },
  { name: 'today-future-free', route: '/?day=2026-12-02', ahead: 'free' },
  // «Что изменилось» (Р-122): свой учёт за два месяца и воскресные часы —
  // потому после всех, см. `shiftsScreen`.
  { name: 'shifts-today', route: '/', shifts: ['Обзор недели ждёт', 'Профессиональная переподготовка — 11 ч 5 мин, было 21 ч 35 мин'] },
  { name: 'shifts-review', route: '/review', shifts: ['По сравнению с прошлой неделей', 'раньше не было'] },
  { name: 'shifts-month', route: '/month?m=2026-09', shifts: ['Прошлый месяц без учёта — сравнение с 1–31 июля', 'в таблице — прошлый месяц'] },
  { name: 'shifts-time', route: '/time', shifts: ['Профессиональная переподготовка'] },
  // Неделя-замер (Р-123): на том же учёте и в то же воскресенье, 18 октября;
  // `measure` — понедельник замера в настройке, см. `measureScreen`.
  { name: 'measure-start', route: '/time', measure: null, expect: ['Начнётся в понедельник, 19 октября', '5–11 октября'] },
  { name: 'measure-waiting', route: '/time', measure: '2026-10-19', expect: ['Замер начнётся в понедельник, 19 октября', 'Отменить'] },
  { name: 'measure-running', route: '/', measure: '2026-10-12', expect: ['Неделя-замер: день 7 из 7 · записано дней — 7', 'Обзор недели ждёт'] },
  { name: 'measure-over', route: '/', measure: '2026-10-05', expect: ['Замер готов: учёт в 7 днях из 7', 'К обзору недели', 'Понятно'] },
  { name: 'measure-few', route: '/', measure: '2026-08-10', expect: ['Записан 1 день из 7: для вывода мало', 'Повторить со следующей недели'] },
  // Год с сотнями часов в месяце и особыми днями: дописывает учёт за девять
  // месяцев — потому последним, см. `yearScreen`.
  { name: 'year-long', route: '/year', yearly: ['Профессиональная переподготовка', '204 ч 58 мин', '17 из 17', 'особых 13'] },
]

/** Где искать ссылку на замысел: экраны, которые называют замыслы по имени. */
const GOAL_LINKS_ON = ['/review', '/month']

/** Виды экрана: `open` — как открылся, `all` — все блоки раскрыты. */
const VIEWS = ['open', 'all']

/** Ширины замера; `shot` — в каких видах на этой ширине делается снимок. */
const WIDTHS = [
  { width: 320, height: 640, scale: 2, mobile: true, shot: [] },
  { width: 360, height: 740, scale: 2, mobile: true, shot: ['open', 'all'] },
  { width: 390, height: 844, scale: 2, mobile: true, shot: [] },
  { width: 768, height: 1024, scale: 1, mobile: true, shot: [] },
  { width: 1280, height: 800, scale: 1, mobile: false, shot: ['open'] },
  { width: 1920, height: 1080, scale: 1, mobile: false, shot: [] },
]

/** Что меряется — слова для вывода и для `KNOWN`. */
const SCROLL = 'прокрутка вбок'
const EDGE = 'за краем окна'
const LABEL = 'надпись шире места'

/**
 * Нарушения, которые уже есть: их разберёт аудит, код выхода они не портят.
 * Строка — экран, вид, ширины, что не так и текст элемента, как в выводе.
 * Починили — строка убирается: команда сама скажет, что нарушения больше нет.
 * Вид строки: `{ name: 'year', view: 'all', widths: [320], kind: SCROLL, text: 'страница' }`.
 *
 * Сейчас пусто. Меряется на Linux: на другой системе шрифт другой ширины,
 * и набор может отличаться.
 */
const KNOWN = []

const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

// ─── Какие экраны ──────────────────────────────────────────────────────────

const only = process.argv[2] ?? ''
const chosen = SCREENS.filter(({ name }) => name.startsWith(only))
if (chosen.length === 0) {
  console.log(`Экрана «${only}» нет. Есть: ${SCREENS.map(({ name }) => name).join(', ')}`)
  process.exit(1)
}

// ─── Запуск ────────────────────────────────────────────────────────────────

/** Любой браузер на Chromium; свой путь — в переменной CHROME_PATH. */
function findBrowser() {
  const found = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ].find((path) => path && existsSync(path))
  if (!found) throw new Error('Браузер на Chromium не найден. Укажите путь в переменной CHROME_PATH.')
  return found
}

/**
 * Сборка и просмотр через API Vite; адрес — у самого сервера, вместе с `base`.
 * Время сборки — тоже `NOW`: «О приложении» показывает его на экране.
 */
async function startServer() {
  await build({
    root: ROOT,
    logLevel: 'warn',
    define: { __BUILD_TIME__: JSON.stringify(new Date(NOW).toISOString()) },
  })
  const started = await preview({ root: ROOT })
  const url = started.resolvedUrls?.local?.[0]
  if (!url) {
    await started.close()
    throw new Error('Сервер просмотра не назвал адрес')
  }
  return { started, url }
}

async function pageSocket() {
  for (let i = 0; i < 40; i++) {
    try {
      const tabs = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`).then((r) => r.json())
      const page = tabs.find((tab) => tab.type === 'page')
      if (page) return page.webSocketDebuggerUrl
    } catch {
      // Браузер ещё не открыл порт.
    }
    await sleep(250)
  }
  throw new Error('Браузер не отдал порт отладки')
}

// ─── Разговор с браузером ──────────────────────────────────────────────────

/** Ошибки консоли, запросы в сеть, не открывшиеся экраны. Любая — код 1. */
const problems = []

/** Что сейчас на экране — чтобы ошибка называла своё место. */
let place = 'запуск'

function problem(text) {
  problems.push(`${place}: ${text}`)
}

/** Адрес своего сервера: запрос куда-то ещё — ошибка. */
let origin = ''

let socket
let seq = 0
const waiting = new Map()

function connect(url) {
  socket = new WebSocket(url)
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data)
    if (message.id !== undefined) {
      waiting.get(message.id)?.(message)
      waiting.delete(message.id)
      return
    }
    const { method, params } = message
    if (method === 'Runtime.exceptionThrown') {
      problem(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text)
    }
    if (method === 'Runtime.consoleAPICalled' && params.type === 'error') {
      problem(params.args.map((arg) => arg.value ?? arg.description).join(' '))
    }
    if (method === 'Network.requestWillBeSent') {
      const asked = params.request.url
      if (/^(https?|wss?):/.test(asked) && new URL(asked).origin !== origin) problem(`запрос в сеть — ${asked}`)
    }
  }
  return new Promise((done, fail) => {
    socket.onopen = done
    socket.onerror = () => fail(new Error('Браузер не принял соединение'))
  })
}

function send(method, params = {}) {
  const id = ++seq
  return new Promise((done, fail) => {
    waiting.set(id, (message) =>
      message.error ? fail(new Error(`${method}: ${message.error.message}`)) : done(message.result),
    )
    socket.send(JSON.stringify({ id, method, params }))
  })
}

/** Выполняет выражение на странице; исключение в нём — ошибка сценария. */
async function run(expression) {
  const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text)
  }
  return result.result.value
}

/** То же, но без ошибки: пока страница загружается заново, контекста у неё нет. */
async function probe(expression) {
  try {
    return await run(expression)
  } catch {
    return null
  }
}

/** Сколько ждать экран, мс, и сколько он должен простоять неизменным. */
const WAIT_LIMIT = 15000
const QUIET = 250

/** Слова, при которых экран ещё не готов. */
const LOADING = ['Открываю базу…', 'Собираю записи…', 'Читаю настройки…', 'Читаю журнал ошибок…']

/**
 * Ждёт, пока экран дорисуется: шрифты загружены, слов о загрузке нет, текст
 * и размер страницы не меняются. Не дождались — ошибка с названием места.
 */
async function quiet() {
  const until = Date.now() + WAIT_LIMIT
  let last = null
  let since = Date.now()
  while (Date.now() < until) {
    const state = await probe(`document.fonts.ready.then(() => {
      const text = document.querySelector('#root')?.innerText ?? ''
      const root = document.documentElement
      return text.trim() === '' || ${JSON.stringify(LOADING)}.some((word) => text.includes(word))
        ? null
        : [innerWidth, root.scrollWidth, root.scrollHeight, text].join('|')
    })`)
    if (state === null || state !== last) {
      last = state
      since = Date.now()
    } else if (Date.now() - since >= QUIET) {
      return true
    }
    await sleep(50)
  }
  problem('экран не дорисовался')
  return false
}

async function resize({ width, height, scale, mobile }) {
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile })
}

// ─── Сценарий ──────────────────────────────────────────────────────────────

/** Часы страницы стоят на `NOW` — до первого скрипта приложения. */
const FROZEN_CLOCK = `(() => {
  const now = ${Date.parse(NOW)}
  const Real = Date
  Real.now = () => now
  globalThis.Date = new Proxy(Real, {
    construct: (target, args) => (args.length === 0 ? new target(now) : new target(...args)),
    apply: (target) => new target(now).toString(),
  })
})()`

/**
 * Подставной «Звонок»: и сервер, и служба пушей отвечают прямо на странице.
 * Настоящих не касается ни один запрос — иначе это был бы запрос в сеть.
 */
const FAKE_BELL = `(() => {
  const real = window.fetch
  window.fetch = (input, init) =>
    String(input).startsWith('https://zvonok.') ? Promise.resolve(Response.json({ key: 'QUJD' })) : real(input, init)
  PushManager.prototype.getSubscription = async () => null
  PushManager.prototype.subscribe = async () => ({
    endpoint: 'https://push.invalid/shots', options: {}, unsubscribe: async () => true,
  })
})()`

/**
 * «Напоминания» со включённым звонком (Р-118): час, тихие часы, темы и ответ
 * «Проверить». В пустой базе и до демо: демо сервера не касается, и поля там
 * не появляются. Подмена снимается до входа в демо — чтобы не прятать запрос,
 * которого там быть не должно.
 */
async function bellScreen(url, name) {
  place = `${name}, включение`
  const { identifier } = await send('Page.addScriptToEvaluateOnNewDocument', { source: FAKE_BELL })
  await send('Browser.grantPermissions', { origin, permissions: ['notifications'] })
  await send('Page.navigate', { url: `${url}#/` })
  await quiet()
  // Раздел спрашивает о работнике один раз, при открытии: тот должен уже стоять.
  await run('navigator.serviceWorker.ready.then(() => true)')
  await go('/settings')
  await run(`[...document.querySelectorAll('.fold__btn')].find((el) => el.textContent.startsWith('Напоминания'))?.click()`)
  await quiet()
  for (const label of ['Включить напоминания', 'Проверить']) {
    await run(`(() => {
      const button = [...document.querySelectorAll('button')].find((el) => el.textContent.trim() === '${label}')
      if (!button) throw new Error('кнопки «${label}» нет')
      button.click()
    })()`)
    await quiet()
  }
  const text = await run(`document.querySelector('#root').innerText`)
  for (const part of ['Напоминать в', 'Тихо с', 'Не учтённый день', 'Дела с часом', 'Звонок придёт через']) {
    if (!text.includes(part)) problem(`нет «${part}»`)
  }
  // Тем у дел несколько, выключатель — один (Р-154).
  if (text.split('Дела с часом').length !== 2) problem('выключатель «Дела с часом» не один')
  await pass(name, 'open')
  await send('Page.removeScriptToEvaluateOnNewDocument', { identifier })
  await send('Browser.resetPermissions')
}

/**
 * Строка об отметке «только в дни замера» (Р-123) — под свёрнутыми
 * «Напоминаниями» и в карточке итога на «Сегодня». Видна лишь там, где
 * напоминания включены, — потому в пустой базе с подставным звонком, как
 * `bellScreen`. Сверх общего замера — высота под палец.
 */
async function remindOnlyScreen(url, { name, route, remindOnly: { from, press: label, expect } }) {
  place = `${name}, подготовка`
  const { identifier } = await send('Page.addScriptToEvaluateOnNewDocument', { source: FAKE_BELL })
  await send('Browser.grantPermissions', { origin, permissions: ['notifications'] })
  await send('Page.navigate', { url: `${url}#/` })
  await quiet()
  // После чужого снимка меняется один хеш — а подмена встаёт только с загрузкой.
  await send('Page.reload')
  await sleep(1000)
  await quiet()
  await run('navigator.serviceWorker.ready.then(() => true)')
  await go('/settings')
  const fold = (open) => run(`[...document.querySelectorAll('.fold__btn[aria-expanded="${!open}"]')]
    .find((el) => el.textContent.trim() === 'Напоминания')?.click()`)
  await fold(true)
  await quiet()
  // Включены предыдущим снимком — кнопки уже нет.
  await run(`[...document.querySelectorAll('button')].find((el) => el.textContent.trim() === 'Включить напоминания')?.click()`)
  await quiet()
  await fold(false)
  await run(`new Promise((done, fail) => {
    const request = indexedDB.open('deluvremya')
    request.onerror = () => fail(request.error)
    request.onsuccess = () => {
      const tx = request.result.transaction('settings', 'readwrite')
      tx.objectStore('settings').put({ key: 'measureWeek', value: { from: ${JSON.stringify(from)}, last: null } })
      tx.objectStore('settings').put({ key: 'measureRemindOnly', value: true })
      tx.oncomplete = () => { request.result.close(); done(true) }
      tx.onerror = () => fail(tx.error)
    }
  })`)
  await go('/help')
  await go(route)
  if (label) await press('.remind-only button', label)
  const text = await run(`(document.querySelector('.remind-only')?.innerText ?? '').replace(/\\u00A0/g, ' ')`)
  if (!shown(text, expect)) problem(`нет «${expect}», строка: «${text}»`)
  await pass(name, 'open', [320])
  await touchable(name, '.remind-only button')
  await send('Page.removeScriptToEvaluateOnNewDocument', { identifier })
  await send('Browser.resetPermissions')
}

/** Ответ ИИ для снимков: три кормления, длинное дело на период, прошедший день и незнакомый замысел. */
const AI_ANSWER = {
  format: 'deluvremya-import',
  version: 1,
  notes: [
    { text: 'Покормить кошку', repeat: { every: 'days', from: '2026-10-15', until: '2026-10-21' }, times: 3 },
    { text: 'Убрать туалет', repeat: { every: 'days', from: '2026-10-15', until: '2026-10-21' } },
    { text: 'К врачу в десять', day: '2026-10-19', estimate: 60, goal: 'Здоровье' },
    { text: 'Сдать отчёт по командировке в бухгалтерию', day: '2026-10-15', to: '2026-10-16' },
    { text: 'Забрать посылку', day: '2026-10-14' },
  ],
}

/**
 * Планы от ИИ (Р-147) — в своей базе, до входа в демо. `link` — ссылка под формой записи,
 * `import` — раздел, раскрытый ею, `summary` — сводка ответа, `today` — загруженное в плане.
 * Сверх общего замера: ссылка под палец и ни на что не налезает, раздел стоит в окне.
 */
async function tellAiScreen(url, { name, route, tellAi }) {
  place = name
  await resize(WIDTHS[1])
  await send('Page.navigate', { url: `${url}#/` })
  await quiet()
  await go('/inbox')
  if (tellAi === 'link') {
    await pass(name, 'open', [320])
    await touchable(name, '.tell-ai')
    return
  }
  await run(`document.querySelector('.tell-ai').click()`)
  await quiet()
  if (tellAi === 'import') {
    for (const size of WIDTHS) {
      place = `${name}, ${size.width} px`
      await resize(size)
      await go('/inbox')
      await run(`document.querySelector('.tell-ai').click()`)
      await quiet()
      const top = await run(`Math.round([...document.querySelectorAll('.fold__btn')]
        .find((el) => el.textContent.trim() === 'Импорт записей').getBoundingClientRect().top)`)
      if (!(top >= 0 && top < size.height / 2)) problem(`«Импорт записей» не на виду: верх на ${top} px`)
    }
    await pass(name, 'open', [320])
    return
  }
  await run(`(() => {
    const el = document.querySelector('.import__text')
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, ${JSON.stringify(JSON.stringify(AI_ANSWER))})
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })()`)
  await quiet()
  await press('.import button', 'Разобрать')
  const expectText = async (parts) => {
    const text = await run(`document.querySelector('#root').innerText.replace(/\\u00A0/g, ' ')`)
    for (const part of parts) if (!shown(text, part)) problem(`нет «${part}»`)
  }
  if (tellAi === 'summary') {
    await expectText([
      'Добавится: 2 дела в план, 4 повтора',
      '«Покормить кошку» 3 раза в день: каждый день, 15.10–21.10',
      'замысла «Здоровье» в работе нет — будет без замысла',
      'день 2026-10-14 уже прошёл',
    ])
    await pass(name, 'open', [320])
    await press('.import__plan button', 'Отмена')
    return
  }
  await press('.import__plan button', 'Загрузить')
  await go(route)
  await expectText(['Покормить кошку · 3 из 3', 'Сдать отчёт по командировке в бухгалтерию'])
  await pass(name, 'open')
}

/** Вход в демо — из настроек, как в прогоне. */
async function enterDemo(url) {
  place = 'вход в демо'
  await send('Page.navigate', { url: `${url}#/settings` })
  await quiet()
  await run(`[...document.querySelectorAll('.fold__btn[aria-expanded="false"]')]
    .find((el) => el.textContent.trim() === 'Демо-данные')?.click()`)
  await quiet()
  await run(`(() => {
    window.confirm = () => true
    const button = [...document.querySelectorAll('button')].find((el) => el.textContent.trim() === 'Открыть демо')
    if (!button) throw new Error('кнопки «Открыть демо» нет')
    button.click()
  })()`)
  const until = Date.now() + WAIT_LIMIT
  while (!(await probe(`Boolean(document.querySelector('.demo-bar'))`))) {
    if (Date.now() > until) throw new Error('демо не открылось')
    await sleep(100)
  }
  await quiet()
}

/**
 * Повторы (Р-107, Р-116): в демо их нет, а строки «Повторы» в плане против
 * факта иначе не увидеть. Выдуманные, пишутся прямо в демо-базу: каждый день
 * с двумя отметками и одним удалённым пунктом и по дням недели без отметок.
 * Третий — раз в месяц, свой день уже пропустил: на «Сегодня» он встаёт
 * в «С прошлых дней» (Р-117).
 */
async function addRepeats() {
  place = 'повторы для снимков'
  const updatedAt = '2026-10-15T08:00:00.000Z'
  const repeat = (id, text, rule) => ({
    id, updatedAt, text, kind: 'task', capturedOn: '2026-10-01', plannedFor: null, status: 'open', repeat: rule,
  })
  const daily = repeat('01SHOTSDAILY', 'Зарядка и растяжка перед завтраком', { from: '2026-10-01', every: 'days', step: 1 })
  const weekly = repeat('01SHOTSWEEKLY', 'Полить цветы', { from: '2026-10-01', every: 'week', weekdays: [1, 4] })
  const monthly = {
    ...repeat('01SHOTSMONTHLY', 'Оплатить домашний интернет и мобильную связь', { from: '2026-10-01', every: 'month', monthDay: 5 }),
    updatedAt: '2026-10-01T08:00:00.000Z',
  }
  const on = (day, more) => ({
    id: `${daily.id}:${day}`, updatedAt, text: daily.text, kind: 'task', capturedOn: day, plannedFor: day,
    status: 'open', refs: [`repeat:${daily.id}`], ...more,
  })
  const notes = [
    daily,
    weekly,
    monthly,
    on('2026-10-12', { status: 'done', doneOn: '2026-10-12' }),
    // Своё время правки: надгробие рядом с живой той же пачки — замена, и в «Недавно удалённом» его нет.
    on('2026-10-13', { deleted: true, updatedAt: '2026-10-15T09:00:00.000Z' }),
    on('2026-10-14', { status: 'done', doneOn: '2026-10-14' }),
  ]
  await run(`new Promise((done, fail) => {
    const request = indexedDB.open('deluvremya-demo')
    request.onerror = () => fail(request.error)
    request.onsuccess = () => {
      const tx = request.result.transaction('notes', 'readwrite')
      for (const each of ${JSON.stringify(notes)}) tx.objectStore('notes').put(each)
      tx.oncomplete = () => { request.result.close(); done(true) }
      tx.onerror = () => fail(tx.error)
    }
  })`)
}

/** Под палец — не ниже стольких пикселей. */
const TOUCH = 44

const LONG_CATEGORY = 'Переписка, документы и прочие административные обязанности'

/** Вчерашний блок того же дела — в категории с длинным названием, с минутами не по оценке. */
async function addPreviousTime() {
  const updatedAt = '2026-10-14T08:00:00.000Z'
  const category = {
    id: '01SHOTSLONG', updatedAt, order: 99, kind: 'neutral', name: LONG_CATEGORY,
  }
  const block = {
    id: '01SHOTSBLOCK', updatedAt, date: '2026-10-14', categoryId: category.id, minutes: 45, note: 'Разобрать почту',
  }
  await run(`new Promise((done, fail) => {
    const request = indexedDB.open('deluvremya-demo')
    request.onerror = () => fail(request.error)
    request.onsuccess = () => {
      const tx = request.result.transaction(['categories', 'time'], 'readwrite')
      tx.objectStore('categories').put(${JSON.stringify(category)})
      tx.objectStore('time').put(${JSON.stringify(block)})
      tx.oncomplete = () => { request.result.close(); done(true) }
      tx.onerror = () => fail(tx.error)
    }
  })`)
}

/** Вид работы с длинным названием — для вопроса «Та же работа?» (Р-129). */
const SAME_KIND = {
  id: '01SHOTSKIND', updatedAt: '2026-10-14T08:00:00.000Z', order: 99,
  name: 'Редактура научно-популярных статей для университетского сборника', unit: 'знаков с пробелами',
}

/**
 * Блок той же работы с другой стороны (Р-129): `side` — чей он, `note` или
 * `work`; для блока записи ставится и само дело. `drop` убирает блок и дело:
 * черновику дня и учёту следующих снимков они ни к чему.
 */
async function putSameWork(side, drop = false) {
  const updatedAt = '2026-10-15T08:00:00.000Z'
  const text = `${SAME_KIND.name}, 3 000 ${SAME_KIND.unit}`
  const category = { id: '01SHOTSWORK', updatedAt, order: 98, kind: 'useful', name: 'Работа с текстами' }
  const block = {
    id: '01SHOTSSAME', updatedAt, date: '2026-10-15', categoryId: category.id, minutes: 100, note: text,
    refs: [`${side}:01SHOTSOTHER`, `workKind:${SAME_KIND.id}`],
  }
  const deal = {
    id: '01SHOTSDEAL', updatedAt, text, kind: 'task', capturedOn: '2026-10-15', plannedFor: '2026-10-15', status: 'open',
    estMin: 95, refs: [`workKind:${SAME_KIND.id}`],
  }
  await run(`new Promise((done, fail) => {
    const request = indexedDB.open('deluvremya-demo')
    request.onerror = () => fail(request.error)
    request.onsuccess = () => {
      const tx = request.result.transaction(['workKinds', 'categories', 'time', 'notes'], 'readwrite')
      if (${drop}) {
        tx.objectStore('time').delete(${JSON.stringify(block.id)})
        tx.objectStore('notes').delete(${JSON.stringify(deal.id)})
        tx.objectStore('categories').delete(${JSON.stringify(category.id)})
      } else {
        tx.objectStore('workKinds').put(${JSON.stringify(SAME_KIND)})
        tx.objectStore('categories').put(${JSON.stringify(category)})
        tx.objectStore('time').put(${JSON.stringify(block)})
        if (${side === 'work'}) tx.objectStore('notes').put(${JSON.stringify(deal)})
      }
      tx.oncomplete = () => { request.result.close(); done(true) }
      tx.onerror = () => fail(tx.error)
    }
  })`)
}

/** Два блока дела с этим текстом, как после паузы (Р-150); `drop` убирает их. */
async function putPaused(text, drop = false) {
  const blocks = [['1', 100], ['2', 45]].map(([id, minutes]) => ({
    id: `01SHOTSPAUSE${id}`, updatedAt: '2026-10-15T08:00:00.000Z', date: '2026-10-15', categoryId: '01SHOTSLONG', minutes, note: text,
  }))
  await run(`new Promise((done, fail) => {
    const request = indexedDB.open('deluvremya-demo')
    request.onerror = () => fail(request.error)
    request.onsuccess = () => {
      const tx = request.result.transaction(['notes', 'time'], 'readwrite')
      const time = tx.objectStore('time')
      tx.objectStore('notes').getAll().onsuccess = ({ target }) => {
        const task = target.result.find((each) => !each.deleted && each.plannedFor === '2026-10-15' && each.text === ${JSON.stringify(text)})
        for (const each of ${JSON.stringify(blocks)}) {
          if (${drop}) time.delete(each.id)
          else time.put({ ...each, refs: ['note:' + task.id] })
        }
      }
      tx.oncomplete = () => { request.result.close(); done(true) }
      tx.onerror = () => fail(tx.error)
    }
  })`)
}

/**
 * «Сегодня» сразу после галочки (Р-119): под делом — запись времени. С прошлым
 * разом — обе кнопки, `pick` — первый раз и выбранная категория, `same` —
 * вопрос «Та же работа?» (Р-129), `kept` — два блока у дела и снятая галочка
 * (Р-150), потом «Убрать» — две строки (Р-152). Сверх общего замера — высота под палец у всего, что в строке нажимается.
 */
async function doneScreen({ name, done, pick, same, kept }) {
  place = name
  if (same) await putSameWork('work')
  if (kept) await putPaused(done)
  await resize(WIDTHS[1])
  await go('/help')
  await go('/')
  const tick = () => run(`(() => {
    const row = [...document.querySelectorAll('li.plan-item')]
      .find((el) => el.querySelector('.plan-item__text')?.textContent.trim() === ${JSON.stringify(done)})
    if (!row) throw new Error('дела «${done}» нет')
    row.querySelector('.check-btn').click()
  })()`)
  await tick()
  await quiet()
  if (kept) {
    const said = () => run(`document.querySelector('.done-time')?.innerText.replace(/\\u00A0/g, ' ') ?? ''`)
    if (!shown(await said(), 'всего 2 блока, «Отменить» снимет только последний')) problem(`после галочки — «${await said()}»`)
    await tick()
    await quiet()
    if (!shown(await said(), 'В учёте осталось 2 ч 25 мин, 2 блока. «Убрать» снимет только последний, 45 мин')) problem(`без галочки — «${await said()}»`)
    await pass(name, 'open', [320])
    await touchable(name, '.done-time button')
    // Последний убрали (Р-152): «Убрано · Отменить» — над строкой об оставшихся.
    await press('.done-time button', 'Убрать')
    const lines = (await said()).replace(/\s+/g, ' ')
    if (!shown(lines, `Убрано: ${LONG_CATEGORY} · 45 мин Отменить В учёте осталось 1 ч 40 мин Убрать`)) problem(`после «Убрать» — «${lines}»`)
    await pass(`${name}-removed`, 'open', [320])
    await touchable(`${name}-removed`, '.done-time button')
    await putPaused(done, true)
    return
  }
  if (pick) await pickCategory(pick)
  if (!(await run(`Boolean(document.querySelector('.done-time .preset'))`))) problem('кнопки записи нет')
  if (same && !(await run(`document.querySelector('.done-time').innerText.includes('Та же работа?')`))) problem('вопроса «Та же работа?» нет')
  await pass(name, 'open', same ? [320] : [])
  await touchable(name, '.done-time button, .done-time select')
  if (same) await putSameWork('work', true)
}

/**
 * После галочки, когда прошлый раз больше суток (Р-153): серая строка над кнопками, категория с длинным
 * названием, день прошлого года — строка самая длинная. `long` — оценка дела, null — её нет, и на кнопке
 * один кусок. Сверх общего замера: слова и числа не рвутся, строка — над кнопками, кнопки под палец.
 */
async function longScreen({ name, done, long }) {
  place = name
  await resize(WIDTHS[1])
  const updatedAt = '2026-10-15T08:00:00.000Z'
  const note = {
    id: '01SHOTSLG0', updatedAt, text: done, kind: 'task', capturedOn: '2026-10-15', plannedFor: '2026-10-15', status: 'open', order: -3,
    ...(long === null ? {} : { estMin: long }),
  }
  const block = (id, date, minutes, more) => ({ id: `01SHOTSLG${id}`, updatedAt, date, categoryId: '01SHOTSLONG', minutes, ...more })
  const past = { note: done, refs: ['note:01SHOTSLGPAST'] }
  // Третий — сегодня, без дела: рядом встаёт и строка «За сегодня уже».
  const blocks = [block('1', '2025-12-26', 1100, past), block('2', '2025-12-27', 745, past), block('3', '2026-10-15', 45)]
  const inBase = (body) => run(`new Promise((done, fail) => {
    const request = indexedDB.open('deluvremya-demo')
    request.onerror = () => fail(request.error)
    request.onsuccess = () => {
      const tx = request.result.transaction(['notes', 'time'], 'readwrite')
      for (const [store, list] of ${JSON.stringify([['notes', [note]], ['time', blocks]])}) for (const each of list) ${body}
      tx.oncomplete = () => { request.result.close(); done(true) }
      tx.onerror = () => fail(tx.error)
    }
  })`)
  await inBase('tx.objectStore(store).put(each)')
  await go('/help')
  await go('/')
  await run(`(() => {
    const row = [...document.querySelectorAll('li.plan-item')]
      .find((el) => el.querySelector('.plan-item__text')?.textContent.trim() === ${JSON.stringify(done)})
    if (!row) throw new Error('дела «${done}» нет')
    row.querySelector('.check-btn').click()
  })()`)
  await quiet()
  const line = 'в прошлый раз — 30 ч 45 мин, 27.12.2025: больше суток одной записью не внести' + (long === null ? ', на кнопке — один кусок того раза' : '')
  const button = `Записать ${long === null ? '12 ч 25 мин' : '1 ч 30 мин'} в «${LONG_CATEGORY}»`
  for (const size of WIDTHS) {
    place = `${name}, ${size.width} px`
    await resize(size)
    await quiet()
    const seen = JSON.parse(await run(`(() => {
      const flat = (el) => el.innerText.replace(/\\s+/g, ' ').trim()
      const lines = [...document.querySelectorAll('.done-time p.muted')]
      const said = lines.find((el) => flat(el).startsWith('в прошлый раз'))
      const presets = [...document.querySelectorAll('.done-time .preset')]
      const text = said?.firstChild
      const torn = [...(text?.data ?? '').matchAll(/[\\p{L}\\p{N}]+/gu)].filter((found) => {
        const range = document.createRange()
        range.setStart(text, found.index)
        range.setEnd(text, found.index + found[0].length)
        return new Set([...range.getClientRects()].filter((rect) => rect.width > 0).map((rect) => Math.round(rect.top))).size > 1
      })
      return JSON.stringify({
        line: said ? flat(said) : '',
        lines: lines.length,
        above: Boolean(said && presets[0]) && said.getBoundingClientRect().bottom <= presets[0].getBoundingClientRect().top,
        buttons: presets.map(flat),
        torn: torn.map((found) => found[0]).join(),
      })
    })()`))
    if (seen.line !== line || seen.lines !== 2 || !seen.above || seen.torn) problem(`строка не та, не на месте или слово разорвано: ${JSON.stringify(seen)}`)
    if (seen.buttons.join('|') !== button) problem(`кнопки не те: ${seen.buttons.join(' | ')}`)
    const numbers = await tornNumbers('.done-time p.muted')
    if (numbers) problem(`число оторвано от своего слова: ${numbers}`)
  }
  await pass(name, 'open', [320])
  await touchable(name, '.done-time button')
  await inBase('tx.objectStore(store).delete(each.id)')
}

/** Выбирает категорию в предложении записать время. */
async function pickCategory(name) {
  await run(`(() => {
    const select = document.querySelector('.done-time select')
    if (!select) throw new Error('выбора категории нет')
    const option = [...select.options].find((each) => each.textContent === ${JSON.stringify(name)})
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, option.value)
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })()`)
  await quiet()
}

/**
 * «Продуктивность» с введённым объёмом (Р-124). `forecast` — прогноз по всем
 * сложностям и кнопка, `planned` — дело уже в плане, `time` — законченная
 * запись предлагает учёт, `past` — она же за вчера (Р-125), `same` — та же
 * работа уже записана из плана (Р-129). Поставленное дело за собой убирает: на «Сегодня»
 * соседних снимков его быть не должно.
 */
async function workScreen({ name, route, work }) {
  place = name
  if (work === 'same') await putSameWork('note')
  await resize(WIDTHS[1])
  await go('/help')
  await go(route)
  const type = (field, value) =>
    run(`(() => {
      const input = document.querySelector('input[name=${field}]')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(value)})
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })()`)
  const expectText = async (parts) => {
    const text = await run(`document.querySelector('#root').innerText.replace(/\\u00A0/g, ' ')`)
    for (const part of parts) if (!text.includes(part)) problem(`нет «${part}»`)
  }
  await type('work-amount', '3 000')
  await quiet()
  if (work === 'forecast') {
    await expectText(['по 5 последним, по всем сложностям', 'В план на сегодня'])
    await pass(name, 'open', [320])
    await touchable(name, '.work-forecast button')
    // Уйти с набранным объёмом — вопрос (Р-132).
    await type('work-amount', '')
  }
  if (work === 'planned') {
    await press('.work-forecast button', 'В план на сегодня')
    await expectText(['В плане на сегодня: Статья, 3 000 знаков'])
    await pass(name, 'open', [320])
    await touchable(name, '.work-forecast button')
    await press('.work-forecast button', 'Отменить')
    if (await run(`document.querySelector('.work-forecast .link-btn') !== null`)) problem('дело из плана не убралось')
    await type('work-amount', '')
  }
  if (work === 'time') {
    await type('work-minutes', '95')
    await press('button[type=submit]', 'Записать')
    await expectText(['Записать и в учёт: Статья, 3 000 знаков', 'в какую категорию'])
    await pass(name, 'open', [320])
    await touchable(name, '.done-time button, .done-time select')
  }
  if (work === 'past') {
    await type('work-date', '2026-10-14')
    await type('work-minutes', '95')
    await press('button[type=submit]', 'Записать')
    await pickCategory('Чтение')
    await expectText(['За этот день уже'])
    await pass(name, 'open')
    await touchable(name, '.done-time button, .done-time select')
  }
  if (work === 'same') {
    await run(`(() => {
      const select = document.querySelector('select[name=work-kind]')
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, ${JSON.stringify(SAME_KIND.id)})
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })()`)
    await quiet()
    await type('work-amount', '3 200')
    await type('work-minutes', '90')
    await press('button[type=submit]', 'Записать')
    await expectText(['Из плана уже записано:', 'Та же — исправить на 1 ч 30 мин', 'Другая — записать 1 ч 30 мин'])
    await pass(name, 'open', [320])
    await touchable(name, '.done-time button')
    await putSameWork('note', true)
  }
}

/** Нажимаемое ниже пальца — на всех ширинах, на открытом экране. */
async function touchable(name, selector) {
  for (const size of WIDTHS) {
    place = `${name}, ${size.width} px`
    await resize(size)
    await quiet()
    const low = await run(`[...document.querySelectorAll(${JSON.stringify(selector)})]
      .filter((el) => el.offsetParent !== null && el.getBoundingClientRect().height < ${TOUCH})
      .map((el) => el.innerText.slice(0, 40)).join('; ')`)
    if (low) problem(`ниже ${TOUCH} px — ${low}`)
  }
}

/** Нажимает первое, чей текст начинается с `label`. */
async function press(selector, label) {
  await run(`(() => {
    const found = [...document.querySelectorAll(${JSON.stringify(selector)})]
      .find((el) => el.innerText.trim().startsWith(${JSON.stringify(label)}))
    if (!found) throw new Error('нет «${label}»')
    found.click()
  })()`)
  await quiet()
}

/**
 * Черновик дня (Р-120). `links` — «Сегодня», когда вчера не записано ничего:
 * обе ссылки, и вторая ведёт на вчерашний черновик. `written` — «Учёт» сразу
 * после «Записать все»: отклик, «Отменить» и доля в итоге дня. `edited` —
 * вчера записан весь список, один блок поправлен: строка — про остальные.
 * `reason` — давний день, перед которым учёт только по черновику (Р-125).
 */
async function draftScreen({ name, route, draft }) {
  place = name
  await resize(WIDTHS[1])
  if (draft === 'links') {
    await go('/time?day=2026-10-14')
    await run('window.confirm = () => true')
    if (await run(`[...document.querySelectorAll('.fold__btn[aria-expanded="false"]')].some((el) => el.textContent.trim() === 'Блоки дня')`)) {
      await press('.fold__btn', 'Блоки дня')
    }
    await press('button', 'Очистить день')
    await touchable(name, '.draft button')
    await go(route)
    await pass(name, 'open')
    await touchable(name, '.draft-link')
    await press('.draft-link', 'Вчера не записано — черновик на')
    if (!(await run(`location.hash === '#/time?day=2026-10-14' && document.querySelector('.draft__row') !== null`))) {
      problem('ссылка не привела к вчерашнему черновику')
    }
    return
  }
  if (draft === 'edited') {
    await go(route)
    await run('window.confirm = () => true')
    if (await run(`[...document.querySelectorAll('.fold__btn[aria-expanded="false"]')].some((el) => el.textContent.trim() === 'Блоки дня')`)) {
      await press('.fold__btn', 'Блоки дня')
    }
    if (await run(`document.querySelector('.tblock__main') !== null`)) await press('button', 'Очистить день')
    // Касание сразу после записи черновик не слушает — здесь запись первая.
    await press('.draft button', 'Записать все')
    const all = await run(`document.querySelector('.draft__done span')?.innerText ?? ''`)
    await run(`document.querySelector('.tblock__main').click()`)
    await quiet()
    await run(`(() => {
      const field = [...document.querySelectorAll('input[name=block-minutes]')].at(-1)
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, '25')
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })()`)
    await quiet()
    await run(`[...document.querySelectorAll('input[name=block-minutes]')].at(-1).closest('form').querySelector('button[type=submit]').click()`)
    await quiet()
    const rest = await run(`document.querySelector('.draft__done span')?.innerText ?? ''`)
    if (rest === '' || rest === all) problem(`строка над «Отменить» не пересчиталась: «${all}» → «${rest}»`)
    await pass(name, 'open')
    await touchable(name, '.draft__done button')
    return
  }
  if (draft === 'reason') {
    await run(`new Promise((done, fail) => {
      const request = indexedDB.open('deluvremya-demo')
      request.onerror = () => fail(request.error)
      request.onsuccess = () => {
        const tx = request.result.transaction(['categories', 'time'], 'readwrite')
        const found = tx.objectStore('categories').getAll()
        found.onsuccess = () => tx.objectStore('time').put({
          id: '01SHOTSDRAFTED', updatedAt: '2025-01-10T08:00:00.000Z', date: '2025-01-10', minutes: 60,
          categoryId: found.result.find((each) => !each.deleted).id, refs: ['draft:2025-01-10'],
        })
        tx.oncomplete = () => { request.result.close(); done(true) }
        tx.onerror = () => fail(tx.error)
      }
    })`)
    await go('/help')
    await go(route)
    const text = await run(`document.querySelector('#root').innerText`)
    if (!text.includes('учится он на том, что записано не из него')) problem('причины, почему черновика нет, не видно')
    await pass(name, 'open')
    return
  }
  await go(route)
  // «Неделя» раскрыта прошлыми экранами — снимок не про неё.
  await run(`[...document.querySelectorAll('.fold__btn[aria-expanded="true"]')]
    .find((el) => el.textContent.trim() === 'Неделя')?.click()`)
  await touchable(name, '.draft button')
  await press('.draft button', 'Записать все')
  await pass(name, 'open')
  await touchable(name, '.draft__done button')
  const text = await run(`document.querySelector('#root').innerText`)
  for (const part of ['из них по черновику', 'Записано по черновику']) if (!text.includes(part)) problem(`нет «${part}»`)
}

/** Переводит часы открытой страницы; о новом дне экран узнаёт, как после возврата из фона. */
const clock = (now) => run(`(() => {
  globalThis.Date = new Proxy(Date, {
    construct: (target, args) => (args.length === 0 ? new target(${now}) : new target(...args)),
  })
  document.dispatchEvent(new Event('visibilitychange'))
})()`)

/**
 * «Сегодня» после полуночи с набранным отбоем (Р-136): в шапке новый день,
 * в блоке учёта — прежний, строка о нём и подпись кнопок. Потом «Уйти» и часы обратно.
 */
async function heldMainScreen({ name, route }) {
  place = name
  await resize(WIDTHS[1])
  await go('/help')
  await go(route)
  const line = `document.querySelector('.day-sleep .plain-btn')`
  await run(`${line}.click()`)
  await quiet()
  await run(`(() => {
    const field = document.querySelector('input[name=mark-bed]')
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, '23:47')
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })()`)
  await clock(Date.parse(NOW) + 24 * 60 * 60 * 1000)
  await quiet()
  const head = await run(`document.querySelector('.day-head, .screen-head').innerText`)
  if (!shown(head, '16 октября')) problem(`в шапке не новый день: «${head}»`)
  const text = await run(`${line}.closest('section').innerText`)
  for (const part of ['Наступил новый день', 'Кнопки записывают на 15 октября']) if (!shown(text, part)) problem(`в блоке учёта нет «${part}»`)
  await pass(name, 'open', [320])
  await run(`${line}.click()`)
  await quiet()
  await press('dialog.leave button', 'Уйти без сохранения')
  await clock(Date.parse(NOW))
  await quiet()
}

/**
 * «Учёт» после полуночи с набранным блоком (Р-133): день прежний, под шапкой —
 * строка о новом. Часы страницы — на сутки вперёд и потом обратно; набранное
 * стирается: уход с ним спросил бы.
 */
async function heldScreen({ name, route }) {
  place = name
  await resize(WIDTHS[1])
  await go('/help')
  await go(route)
  const fold = (open) => run(`[...document.querySelectorAll('.fold__btn[aria-expanded="${!open}"]')]
    .find((el) => el.textContent.trim() === 'Задним числом')?.click()`)
  const type = (text) => run(`(() => {
    const field = document.querySelector('textarea[name=block-note]')
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, ${JSON.stringify(text)})
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })()`)
  await fold(true)
  await quiet()
  await type('Дописать про вечернюю прогулку')
  await clock(Date.parse(NOW) + 24 * 60 * 60 * 1000)
  await quiet()
  const text = await run(`document.querySelector('.day-head, .screen-head').innerText`)
  for (const part of ['15 октября', 'Наступил новый день']) if (!shown(text, part)) problem(`в шапке нет «${part}»: «${text}»`)
  if (shown(text, '· сегодня')) problem('удержанный день назван сегодняшним')
  await pass(name, 'open', [320])
  await type('')
  await clock(Date.parse(NOW))
  await fold(false)
  await quiet()
}

/**
 * Ответ на «Сохранить» (Р-134). Соседнее окно здесь — запись прямо в базу демо
 * и сообщение каналом: `over` — у открытого блока сменились минуты, `gone` — он удалён.
 * Блок потом возвращается каким был.
 */
async function editedScreen({ name, route, edited }) {
  place = name
  await resize(WIDTHS[1])
  await go('/help')
  await go(route)
  const base = (body) => run(`new Promise((done, fail) => {
    const request = indexedDB.open('deluvremya-demo')
    request.onerror = () => fail(request.error)
    request.onsuccess = () => {
      const tx = request.result.transaction('time', 'readwrite')
      const time = tx.objectStore('time')
      ${body}
      tx.oncomplete = () => {
        request.result.close()
        // О записи соседнее окно говорит каналом ядра — экран перечитывает базу.
        const channel = new BroadcastChannel('deluvremya-demo:changed')
        channel.postMessage(['time'])
        channel.close()
        done(true)
      }
      tx.onerror = () => fail(tx.error)
    }
  })`)
  const type = async (value) => {
    await run(`(() => {
      const field = document.querySelector('li input[name=block-minutes]')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, ${JSON.stringify(value)})
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })()`)
    await quiet()
  }
  if (await run(`[...document.querySelectorAll('.fold__btn[aria-expanded="false"]')].some((el) => el.textContent.trim() === 'Блоки дня')`)) {
    await press('.fold__btn', 'Блоки дня')
  }
  await base(`time.getAll().onsuccess = (event) => { window.__shotsTime = event.target.result }`)
  await run(`document.querySelector('.tblock__main').click()`)
  await quiet()
  await base(`for (const each of window.__shotsTime.filter((block) => block.date === '2026-10-14')) {
    time.put({ ...each, ${edited === 'gone' ? 'deleted: true' : 'minutes: each.minutes + 7'} })
  }`)
  // Не «25»: столько оставляет блоку `draftScreen`, и правки бы не вышло.
  await type('26')
  await press('li form button[type=submit]', 'Сохранить')
  const text = await run(`document.querySelector('[role=alert]')?.innerText ?? ''`)
  for (const part of edited === 'gone' ? ['удалили', 'Вернуть с моей правкой', 'Оставить удалённой'] : ['Записано.', 'минуты', 'Понятно']) {
    if (!text.includes(part)) problem(`в ответе нет «${part}»: «${text}»`)
  }
  await pass(name, 'open', [320])
  await touchable(name, '[role=alert] button')
  await press('[role=alert] button', edited === 'gone' ? 'Оставить удалённой' : 'Понятно')
  await base(`for (const each of window.__shotsTime) time.put(each)`)
}

/**
 * Ответ карточки заметки и шаблона (Р-135): соседнее окно — как в `editedScreen`,
 * запись прямо в базу демо и сообщение каналом. `over` — там поправили то же,
 * `gone` — удалили. Запись потом возвращается какой была.
 */
async function cardScreen({ name, route, card }) {
  place = name
  await resize(WIDTHS[1])
  await go('/help')
  await go(route)
  const [store, row, field, save] =
    route === '/inbox'
      ? ['notes', 'section .note .note__main', 'textarea[name=note-text]', 'Сохранить текст']
      : ['templates', '.cat .cat__name', 'input[name=template-item]', 'Сохранить']
  /** Запись соседнего окна: `change` — выражение от прежней записи `was`. */
  const there = (change) => run(`new Promise((done, fail) => {
    const request = indexedDB.open('deluvremya-demo')
    request.onerror = () => fail(request.error)
    request.onsuccess = () => {
      const tx = request.result.transaction('${store}', 'readwrite')
      const target = tx.objectStore('${store}')
      target.getAll().onsuccess = (event) => {
        window.__shotsCard ??= event.target.result.find((each) => !each.deleted && (each.text ?? each.name) === window.__shotsRow)
        const was = window.__shotsCard
        target.put(${change})
      }
      tx.oncomplete = () => {
        request.result.close()
        const channel = new BroadcastChannel('deluvremya-demo:changed')
        channel.postMessage(['${store}'])
        channel.close()
        done(true)
      }
      tx.onerror = () => fail(tx.error)
    }
  })`)
  await run(`(() => {
    const found = document.querySelector('${row}')
    window.__shotsRow = found.textContent
    window.__shotsCard = undefined
    found.click()
  })()`)
  await quiet()
  await run(`(() => {
    const field = document.querySelector('${field}')
    Object.getOwnPropertyDescriptor(field.constructor.prototype, 'value').set.call(field, 'Набрано здесь, пока запись правили в другом окне')
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })()`)
  await quiet()
  const theirs = store === 'notes' ? `{ ...was, text: 'Поправлено там' }` : `{ ...was, items: [{ title: 'Поправлено там' }] }`
  await there(card === 'gone' ? '{ ...was, deleted: true }' : theirs)
  await quiet()
  await press('button', save)
  const text = await run(`document.querySelector('[role=alert]')?.innerText ?? ''`)
  const what = store === 'notes' ? 'текст' : 'пункты'
  for (const part of card === 'gone' ? ['удалили', 'Вернуть с моей правкой', 'Оставить удалённой'] : ['Записано.', what, 'Понятно']) {
    if (!text.includes(part)) problem(`в ответе нет «${part}»: «${text}»`)
  }
  await run(`document.querySelector('[role=alert]')?.scrollIntoView({ block: 'center' })`)
  await pass(name, 'open', [320])
  await touchable(name, '[role=alert] button')
  await press('[role=alert] button', card === 'gone' ? 'Оставить удалённой' : 'Понятно')
  await there('was')
}

/** Не больше стольких строк у мысли, которую можно открыть карточкой (Р-126). */
const PAST_LINES = 6

/**
 * «Мысль из прошлого» (Р-126): к двум мыслям демо — две длинные годовой
 * давности. `link` — первая, с карточкой: обрезана до шести строк; `text` —
 * вторая, из «Когда-нибудь»: карточки нет, стоит целиком. Прочие блоки не
 * трогаются. Сверх общего замера — высота под палец.
 */
async function pastScreen({ name, route, past }) {
  place = name
  await resize(WIDTHS[1])
  const long =
    'Понял, почему бросаю начатое на середине: в первую неделю беру вдвое больше, чем смогу держать месяц. ' +
    'Надо наоборот — начинать с такого малого, чтобы было смешно пропускать, и прибавлять, только когда стало скучно. ' +
    'Проверить на гитаре: десять минут в день, без песен, одни переходы между аккордами.\n' +
    'Источник: https://example.invalid/zametki/kak-ne-brosat-nachatoe-na-seredine-i-pochemu-malye-shagi-rabotayut'
  const thought = (id, status) => ({
    id, updatedAt: '2026-10-15T08:00:00.000Z', text: long, kind: 'thought', capturedOn: '2025-10-16', plannedFor: null, status,
  })
  await run(`new Promise((done, fail) => {
    const request = indexedDB.open('deluvremya-demo')
    request.onerror = () => fail(request.error)
    request.onsuccess = () => {
      const tx = request.result.transaction('notes', 'readwrite')
      for (const each of ${JSON.stringify([thought('01SHOTSPAST1', 'open'), thought('01SHOTSPAST2', 'someday')])}) tx.objectStore('notes').put(each)
      tx.oncomplete = () => { request.result.close(); done(true) }
      tx.onerror = () => fail(tx.error)
    }
  })`)
  await go('/help')
  await go(route)
  await run(`[...document.querySelectorAll('.fold__btn[aria-expanded="false"]')]
    .find((el) => el.textContent.trim() === 'Мысль из прошлого')?.click()`)
  await quiet()
  if (past === 'text') await press('.past__foot button', 'Ещё · 1 из 4')
  const seen = JSON.parse(
    await run(`JSON.stringify((() => {
      const text = document.querySelector('.past__text')
      return {
        foot: document.querySelector('.past__foot')?.innerText ?? '',
        link: document.querySelector('a.past--link') !== null,
        lines: text ? Math.round(text.clientHeight / parseFloat(getComputedStyle(text).lineHeight)) : 0,
        cut: text ? text.scrollHeight > text.clientHeight + 1 : false,
      }
    })())`),
  )
  if (!seen.foot.includes('Год назад · 16 октября 2025')) problem(`под мыслью не то: «${seen.foot}»`)
  if (past === 'link' && !(seen.link && seen.cut && seen.lines === PAST_LINES)) problem(`длинная мысль с карточкой: строк ${seen.lines}, ссылка ${seen.link}`)
  if (past === 'text' && (seen.link || seen.cut || seen.lines <= PAST_LINES)) problem(`мысль без карточки не целиком: строк ${seen.lines}, ссылка ${seen.link}`)
  await pass(name, 'open', [320])
  await touchable(name, '.past--link, .past__foot button')
}

/**
 * «Вопрос недели» (Р-128): своя запись давнее порога и пустая память. `task` —
 * вопрос о деле, `answered` — самый длинный ответ с «Отменить», `goal` — вопрос
 * о замысле с длинным названием. Сверх общего замера — высота под палец
 * и одинаковая у кнопок ряда. Запись и память за собой убирает: в соседних
 * снимках вопроса быть не должно.
 */
async function stuckScreen({ name, route, stuck }) {
  place = name
  await resize(WIDTHS[1])
  const note = {
    id: '01SHOTSSTUCK', updatedAt: '2026-08-10T08:00:00.000Z', plannedFor: null, status: 'open', capturedOn: '2026-08-10',
    ...(stuck === 'goal'
      ? { kind: 'goal', text: 'Подготовиться к международному экзамену по испанскому и сдать его с запасом\nЧитать без словаря' }
      : { kind: 'task', text: 'Разобрать антресоль и отвезти в благотворительный магазин всё, чем не пользовались больше года' }),
  }
  const inBase = (body) => run(`new Promise((done, fail) => {
    const request = indexedDB.open('deluvremya-demo')
    request.onerror = () => fail(request.error)
    request.onsuccess = () => {
      const tx = request.result.transaction(['notes', 'settings'], 'readwrite')
      tx.objectStore('settings').delete('stuckQuestion')
      ${body}
      tx.oncomplete = () => { request.result.close(); done(true) }
      tx.onerror = () => fail(tx.error)
    }
  })`)
  await inBase(`tx.objectStore('notes').put(${JSON.stringify(note)})`)
  await go('/help')
  await go(route)
  if (stuck === 'answered') await press('.stuck button', 'Пусть лежит')
  const text = await run(`(document.querySelector('.stuck')?.innerText ?? '').replace(/\\u00A0/g, ' ')`)
  const expected = {
    task: ['Лежит 2 месяца', 'Разобрать антресоль', 'На сегодня', 'Когда-нибудь', 'Удалить', 'Пусть лежит'],
    answered: ['Оставлено как есть', 'Отменить'],
    goal: ['последнее движение — 10 августа 2026', 'Подготовиться к международному', 'Открыть замысел', 'Достигнут', 'Пусть лежит'],
  }
  for (const part of expected[stuck]) if (!shown(text, part)) problem(`нет «${part}»`)
  await pass(name, 'open', [320])
  await touchable(name, '.stuck .btn, .stuck .link-btn')
  for (const size of WIDTHS) {
    place = `${name}, ${size.width} px`
    await resize(size)
    await quiet()
    const heights = await run(`[...new Set([...document.querySelectorAll('.stuck .btn')].map((el) => Math.round(el.getBoundingClientRect().height)))].join(', ')`)
    if (heights.includes(',')) problem(`кнопки разной высоты — ${heights}`)
  }
  await inBase(`tx.objectStore('notes').delete('${note.id}')`)
  await go('/help')
}

/**
 * Замысел у пунктов «Сегодня» (Р-138): с длинным названием — у дела плана, у дела
 * на период и в хвосте, короткий — у сделанного; карточка первого раскрыта. Сверх
 * общего замера: ссылка — под палец, название — в одну строку и на 320 px обрезано,
 * подпись дня на месте. Записи за собой убирает.
 */
async function planGoalScreen({ name, route }) {
  place = name
  await resize(WIDTHS[1])
  const note = (id, text, more) => ({
    id: `01SHOTSPG${id}`, updatedAt: '2026-10-15T08:00:00.000Z', text, kind: 'task', capturedOn: '2026-10-10', plannedFor: '2026-10-15',
    status: 'open', ...more,
  })
  const long = { refs: ['note:01SHOTSPGLONG'] }
  const notes = [
    note('LONG', 'Подготовиться к международному экзамену по испанскому и сдать его с запасом', { kind: 'goal', plannedFor: null }),
    note('SHORT', 'Дом', { kind: 'goal', plannedFor: null }),
    note('1', 'Повторить неправильные глаголы', { ...long, order: -2, estMin: 30 }),
    note('2', 'Прочитать первую главу без словаря', { ...long, order: -1, plannedFor: '2026-10-14', plannedTo: '2026-10-18' }),
    note('3', 'Записаться на пробный экзамен', { ...long, plannedFor: '2026-10-12' }),
    note('4', 'Поменять лампочку в коридоре', { refs: ['note:01SHOTSPGSHORT'], status: 'done', doneOn: '2026-10-15' }),
  ]
  const inBase = (body) => run(`new Promise((done, fail) => {
    const request = indexedDB.open('deluvremya-demo')
    request.onerror = () => fail(request.error)
    request.onsuccess = () => {
      const tx = request.result.transaction('notes', 'readwrite')
      for (const each of ${JSON.stringify(notes)}) ${body}
      tx.oncomplete = () => { request.result.close(); done(true) }
      tx.onerror = () => fail(tx.error)
    }
  })`)
  await inBase(`tx.objectStore('notes').put(each)`)
  await go('/help')
  await go(route)
  await press('button.plan-item__text', 'Повторить неправильные глаголы')
  const picked = await run(`document.querySelector('select[name=plan-goal]')?.value ?? ''`)
  if (picked !== '01SHOTSPGLONG') problem(`в поле «Замысел» не тот замысел: «${picked}»`)
  await pass(name, 'open', [320])
  await touchable(name, '.plan-item__goal a, select[name=plan-goal]')
  for (const size of WIDTHS) {
    place = `${name}, ${size.width} px`
    await resize(size)
    await quiet()
    const rows = JSON.parse(await run(`JSON.stringify([...document.querySelectorAll('li.plan-item')].flatMap((row) => {
      const goal = row.querySelector('.plan-item__goal a > span')
      if (!goal) return []
      return [{
        text: row.querySelector('.plan-item__text').innerText,
        meta: row.querySelector('.plan-item__under > .muted')?.innerText ?? '',
        cut: goal.scrollHeight > goal.clientHeight + 1,
        lines: Math.round(goal.clientHeight / parseFloat(getComputedStyle(goal).lineHeight)),
        wide: goal.getBoundingClientRect().right > row.getBoundingClientRect().right + 0.5,
      }]
    }))`))
    const of = (text) => rows.find((row) => row.text.startsWith(text))
    if (rows.some(({ lines, wide }) => lines !== 1 || wide)) problem(`название замысла не в одну строку или вылезло: ${JSON.stringify(rows)}`)
    if (size.width === 320 && !of('Повторить')?.cut) problem('длинное название на 320 px не обрезано')
    if (of('Поменять')?.cut !== false) problem('короткое название обрезано или его нет')
    if (of('Прочитать')?.meta !== '14.10–18.10' || !of('Записаться')?.meta) problem('у дела на период или в хвосте нет дня рядом с замыслом')
  }
  await inBase(`tx.objectStore('notes').delete(each.id)`)
  await go('/help')
}

/**
 * Подсказка у оценки (Р-151) в карточке дела плана: три блока прошлого раза — одной суммой, у второго
 * дела прошлый раз — в прошлом году: строка самая длинная. Сверх общего замера: подсказка стоит под
 * кнопками оценки и не налезает на соседей, оценка — какой была. Записи за собой убирает.
 */
async function previousScreen({ name, route }) {
  place = name
  await resize(WIDTHS[1])
  const updatedAt = '2026-10-15T08:00:00.000Z'
  const note = (id, text, more) => ({
    id: `01SHOTSPT${id}`, updatedAt, text, kind: 'task', capturedOn: '2026-10-15', plannedFor: '2026-10-15', status: 'open', ...more,
  })
  const block = (id, date, minutes, text, ref) => ({
    id: `01SHOTSPT${id}`, updatedAt, date, categoryId: '01SHOTSLONG', minutes, note: text, refs: [ref],
  })
  const [paused, old] = ['Погладить рубашки', 'Разобрать кладовку']
  const notes = [note('1', paused, { order: -3, estMin: 30 }), note('2', old, { order: -2 })]
  const blocks = [
    block('3', '2026-10-12', 20, paused, 'note:01SHOTSPTA'),
    block('4', '2026-10-13', 25, paused, 'note:01SHOTSPTA'),
    block('5', '2026-10-13', 10, paused, 'note:01SHOTSPTA'),
    block('6', '2025-12-27', 1130, old, 'note:01SHOTSPTB'),
  ]
  const inBase = (body) => run(`new Promise((done, fail) => {
    const request = indexedDB.open('deluvremya-demo')
    request.onerror = () => fail(request.error)
    request.onsuccess = () => {
      const tx = request.result.transaction(['notes', 'time'], 'readwrite')
      for (const [store, list] of ${JSON.stringify([['notes', notes], ['time', blocks]])}) for (const each of list) ${body}
      tx.oncomplete = () => { request.result.close(); done(true) }
      tx.onerror = () => fail(tx.error)
    }
  })`)
  await inBase('tx.objectStore(store).put(each)')
  await go('/help')
  await go(route)
  for (const [text, hint] of [[old, 'в прошлый раз — 18 ч 50 мин, 27.12.2025'], [paused, 'в прошлый раз — 55 мин, 13.10']]) {
    await press('button.plan-item__text', text)
    for (const size of WIDTHS) {
      place = `${name}, «${text}», ${size.width} px`
      await resize(size)
      await quiet()
      const seen = JSON.parse(await run(`(() => {
        const line = document.querySelector('.plan-card .previous-time')
        const box = (el) => el?.getBoundingClientRect()
        return JSON.stringify({
          text: line?.innerText.replace(/\\u00A0/g, ' ') ?? '',
          under: Boolean(line) && box(line).top >= box(document.querySelector('.plan-card .chips')).bottom,
          over: Boolean(line) && box(line).bottom <= box(document.querySelector('input[name=plan-estimate]')).top,
          pressed: [...document.querySelectorAll('.plan-card .chip[aria-pressed="true"]')].map((el) => el.innerText).join(),
        })
      })()`))
      if (seen.text !== hint || !seen.under || !seen.over) problem(`подсказка не та или не на месте: ${JSON.stringify(seen)}`)
      if (Boolean(seen.pressed) !== (text === paused)) problem(`оценка изменилась: «${seen.pressed}»`)
    }
    if (text === old) await pass(name, 'open')
  }
  await pass(name, 'open', [320])
  await inBase('tx.objectStore(store).delete(each.id)')
  await go('/help')
}

/**
 * Час напоминания (Р-154): карточка пункта плана и карточка повтора. Часов в дне пять,
 * напоминания в демо не включены — под полем все строки, какие бывают; у строки с замыслом
 * час стоит рядом с ним. Сверх общего замера — поле, ссылка и «Убрать час» под палец.
 * Записи за собой убирает.
 */
async function remindScreen({ name, route, remind }) {
  place = name
  await resize(WIDTHS[1])
  const note = (id, text, more) => ({
    id: `01SHOTSRM${id}`, updatedAt: '2026-10-15T08:00:00.000Z', text, kind: 'task', capturedOn: '2026-10-15', plannedFor: '2026-10-15',
    status: 'open', ...more,
  })
  const pattern = 'Покормить кошку и насыпать корм в автоматическую кормушку'
  const notes = [
    note('GOAL', 'Подготовиться к международному экзамену по испанскому', { kind: 'goal', plannedFor: null }),
    note('1', 'Позвонить преподавателю', { order: -5, remindAt: '15:00', refs: ['note:01SHOTSRMGOAL'] }),
    note('2', 'Вынести мусор', { order: -4, remindAt: '16:00' }),
    note('3', 'Забрать посылку', { order: -3, remindAt: '18:30', plannedTo: '2026-10-17' }),
    note('4', 'Разобрать стол', { order: -2, remindAt: '21:00' }),
    note('5', pattern, { plannedFor: null, remindAt: '19:00', repeat: { from: '2026-10-15', every: 'days', step: 1 } }),
  ]
  const inBase = (body) => run(`new Promise((done, fail) => {
    const request = indexedDB.open('deluvremya-demo')
    request.onerror = () => fail(request.error)
    request.onsuccess = () => {
      const tx = request.result.transaction('notes', 'readwrite')
      for (const each of ${JSON.stringify(notes)}) ${body}
      tx.objectStore('notes').delete('01SHOTSRM5:2026-10-15')
      tx.oncomplete = () => { request.result.close(); done(true) }
      tx.onerror = () => fail(tx.error)
    }
  })`)
  await inBase(`tx.objectStore('notes').put(each)`)
  await go('/help')
  await go(route)
  if (remind === 'repeat') await run(`[...document.querySelectorAll('.fold__btn[aria-expanded="false"]')].find((el) => el.textContent.trim() === 'Повторы')?.click()`)
  await quiet()
  await press(remind === 'card' ? 'button.plan-item__text' : 'button.note__main', remind === 'card' ? 'Позвонить' : 'Покормить')
  const text = await run(`document.querySelector('#root').innerText.replace(/\\u00A0/g, ' ')`)
  const lines = remind === 'card' ? ['напомнить в 15:00', '15.10–17.10 · напомнить в 18:30'] : ['каждый день, с 15.10 · напомнить в 19:00']
  for (const part of [...lines, 'Напомнить в', 'Напоминания на этом устройстве выключены', 'На сегодня — 5 разных часов', 'Убрать час']) {
    if (!text.includes(part)) problem(`нет «${part}»`)
  }
  await pass(name, 'open', [320])
  await touchable(name, 'input[type=time], .remind-off a, .remind-clear')
  await inBase(`tx.objectStore('notes').delete(each.id)`)
  await go('/help')
}

/**
 * Таймер у дела (Р-149): главное короткое, второе дело — с длинным названием, у него таймер и идёт.
 * Сверх общего замера — всё нажимаемое под палец. Дела, блок и таймер за собой убирает.
 */
async function timedScreen({ name, route, timed }) {
  place = name
  await resize(WIDTHS[1])
  const LONG = 'Дописать отчёт о международной конференции преподавателей-исследователей и согласовать его с организаторами'
  const note = (id, text, more) => ({
    id: `01SHOTSTM${id}`, updatedAt: '2026-10-15T09:00:00.000Z', text, kind: 'task', capturedOn: '2026-10-15', plannedFor: '2026-10-15',
    status: 'open', ...more,
  })
  const notes = [note('MAIN', 'Разобрать почту за неделю', { main: true, estMin: 30 }), note('LONG', LONG, { order: -5, estMin: 90 })]
  const running = ['running', 'question', 'minutes', 'stopped', 'panel'].includes(timed)
  const startedAt = new Date(Date.parse(NOW) - (timed === 'minutes' ? 310 : 85) * 60_000).toISOString()
  const inBase = (body) => run(`new Promise((done, fail) => {
    const request = indexedDB.open('deluvremya-demo')
    request.onerror = () => fail(request.error)
    request.onsuccess = () => {
      const tx = request.result.transaction(['notes', 'time', 'settings', 'categories'], 'readwrite')
      ${body}
      tx.oncomplete = () => { request.result.close(); done(true) }
      tx.onerror = () => fail(tx.error)
    }
  })`)
  await inBase(`
    for (const each of ${JSON.stringify(notes)}) tx.objectStore('notes').put(each)
    if (${running}) tx.objectStore('categories').getAll().onsuccess = (event) => {
      const category = event.target.result.find((each) => !each.deleted && !each.archived)
      tx.objectStore('settings').put({ key: 'timer', value: {
        categoryId: category.id, startedAt: ${JSON.stringify(startedAt)},
        thing: { refs: ['note:01SHOTSTMLONG'], text: ${JSON.stringify(LONG)} },
      } })
    }
  `)
  await go('/help')
  await go(route)
  const text = async (part) => {
    if (!(await run(`document.querySelector('#root').innerText.replace(/\\u00A0/g, ' ').includes(${JSON.stringify(part)})`))) problem(`нет «${part}»`)
  }
  if (timed === 'main') await text('Начать')
  if (timed === 'card') {
    await press('button.plan-item__text', LONG)
    if (!(await run(`Boolean(document.querySelector('.plan-card .timed-start button'))`))) problem('в карточке нет «Начать»')
  }
  if (timed === 'running') await text('1 ч 25 мин')
  if (timed === 'question') {
    await press('.timed-start button', 'Начать')
    await text('Записать и начать это')
  }
  if (timed === 'minutes') {
    await press('.timed button', 'Пауза')
    await text('минут, ляжет на 15 октября 2026')
  }
  if (timed === 'stopped') {
    await press('.timed button', 'Пауза')
    await text('Отменить')
  }
  if (timed === 'panel') {
    await run(`[...document.querySelectorAll('.fold__btn[aria-expanded="false"]')].find((el) => el.textContent.trim() === 'Таймер')?.click()`)
    await quiet()
    await text('«Стоп» — та же «Пауза»')
  }
  await pass(name, 'open', [320])
  await touchable(name, '.timed button, .timed input, .timed-start button, .timed-start select')
  await go('/help')
  await inBase(`
    for (const each of ${JSON.stringify(notes)}) tx.objectStore('notes').delete(each.id)
    tx.objectStore('settings').delete('timer')
    tx.objectStore('time').getAll().onsuccess = (event) => {
      for (const each of event.target.result) if (each.refs?.[0]?.startsWith('note:01SHOTSTM')) tx.objectStore('time').delete(each.id)
    }
  `)
}

/**
 * Вход к замыслам с «Сегодня» (Р-140): десять замыслов по пять дел, у первого дело
 * и название длинные. `full` — как открылся, `put` — «В план» у первого и запись
 * с раскрытым откликом, `goals` и `unsorted` — раскрытый чип. Сверх общего замера:
 * всё нажимаемое — под палец, кнопка справа не сжата и не налезает на текст,
 * чипы на 320 px — в две строки. Записи за собой убирает.
 */
async function stepsScreen({ name, route, steps }) {
  place = name
  await resize(WIDTHS[1])
  const note = (id, text, capturedOn, more = {}) => ({
    id: `01SHOTSST${id}`, updatedAt: '2026-10-15T08:00:00.000Z', text, kind: 'task', capturedOn, plannedFor: null, status: 'open', ...more,
  })
  const names = [
    'Подготовиться к международному экзамену по испанскому и сдать его с запасом', 'Мастерская на балконе', 'Байкал летом',
    'Дача', 'Гитара', 'Архив фотографий', 'Полумарафон', 'Книга рецептов', 'Свой сайт', 'Машина',
  ]
  const long = 'Договориться с преподавателем о пробном занятии и выбрать учебник, по которому заниматься до весны'
  const notes = [
    ...names.flatMap((title, g) => [
      note(`G${g}`, title, '2026-10-01', { kind: 'goal' }),
      ...Array.from({ length: 5 }, (_, t) =>
        note(`G${g}T${t}`, g === 0 && t === 0 ? long : `Шаг ${t + 1}: ${title.split(' ')[0].toLowerCase()}`, `2026-10-${14 - g}`, { refs: [`note:01SHOTSSTG${g}`] })),
    ]),
    note('F1', 'Разобрать антресоль и отвезти в благотворительный магазин всё, чем не пользовались больше года', '2026-09-20'),
  ]
  const inBase = (body) => run(`new Promise((done, fail) => {
    const request = indexedDB.open('deluvremya-demo')
    request.onerror = () => fail(request.error)
    request.onsuccess = () => {
      const tx = request.result.transaction('notes', 'readwrite')
      for (const each of ${JSON.stringify(notes)}) ${body}
      tx.oncomplete = () => { request.result.close(); done(true) }
      tx.onerror = () => fail(tx.error)
    }
  })`)
  await inBase(`tx.objectStore('notes').put(each)`)
  await go('/help')
  await go(route)
  if (steps === 'put') {
    await press('.goal-step button', 'В план')
    await run(`(() => {
      const field = document.querySelector('input[name=quick-text]')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, 'Спросить у соседа про дрель')
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })()`)
    await quiet()
    await press('.quick button', 'Записать')
  }
  if (steps === 'goals') await press('.plan-sources .chip', 'Из замыслов')
  if (steps === 'unsorted') await press('.plan-sources .chip', 'Из неразобранного')
  const text = await run(`document.querySelector('#root').innerText.replace(/\\u00A0/g, ' ')`)
  const expected = {
    full: ['Дальше по замыслам', 'Все · ', 'Из замыслов · '],
    put: ['В плане на сегодня', 'Записано: дело — в неразобранном', 'Это мысль'],
    goals: ['Полумарафон', 'записано вчера'],
    unsorted: ['Разобрать антресоль', 'записано 3 недели назад'],
  }
  for (const part of expected[steps]) if (!shown(text, part)) problem(`нет «${part}»`)
  const count = await run(`document.querySelectorAll('.goal-step').length`)
  if (count !== 3) problem(`строк в «Дальше по замыслам» — ${count}, а не 3`)
  await pass(name, 'open', [320])
  await touchable(name, '.goal-step a, .goal-step button, .goal-steps__all, .plan-sources button, .quick button, .quick input')
  for (const size of WIDTHS) {
    place = `${name}, ${size.width} px`
    await resize(size)
    await quiet()
    const bad = await run(`[...document.querySelectorAll('.goal-step .goal-row, .plan-sources .goal-row')].flatMap((row) => {
      const main = row.querySelector('.pick-row__main').getBoundingClientRect()
      const button = row.querySelector('button')
      if (!button) return []
      const side = button.getBoundingClientRect()
      return side.left < main.right - 0.5 || side.height > 50 || side.right > row.getBoundingClientRect().right + 0.5 || main.width < 120
        ? [row.innerText.slice(0, 40)] : []
    }).join('; ')`)
    if (bad) problem(`кнопка справа сжата, вылезла или налезла на текст — ${bad}`)
    const lines = await run(`new Set([...document.querySelectorAll('.plan-sources .chip')].map((el) => Math.round(el.getBoundingClientRect().top))).size`)
    if (size.width === 320 && lines !== 2) problem(`чипы на 320 px — строк ${lines}, а не 2`)
  }
  // Записанное с «Сегодня» — со своим id: убирается его же «Отменить».
  if (steps === 'put') await press('.quick .added button', 'Отменить')
  await inBase(`tx.objectStore('notes').delete(each.id)`)
  await go('/help')
}

/**
 * Экран замысла (Р-139). `full` — длинные дела, мысль, повтор, сделанного больше
 * показанного, отложенное; `empty` — одно название; `planned` — после «На сегодня»;
 * `card` — раскрытая карточка дела; `edit` — раскрыто «Править»; `reached` — достигнут с незакрытыми делами;
 * `overdue` — одно просроченное дело: день и обе кнопки видны и друг на друга не налезают.
 * Сверх общего замера: всё нажимаемое — под палец, кнопка справа не сжата
 * и не налезает на текст. Записи за собой убирает.
 */
async function goalScreen({ name, goalState }) {
  place = name
  await resize(WIDTHS[1])
  const GOAL = '01SHOTSGOAL'
  const note = (id, text, capturedOn, more = {}) => ({
    id: `${GOAL}${id}`, updatedAt: '2026-10-15T08:00:00.000Z', text, kind: 'task', capturedOn, plannedFor: null, status: 'open',
    refs: [`note:${GOAL}`], ...more,
  })
  const long = 'Договориться с управляющей компанией о перепланировке и получить письменное согласие'
  const goal = {
    ...note('', goalState === 'empty' ? 'Мастерская на балконе' : 'Мастерская на балконе\nУгол, где можно пилить и красить, не убирая всё каждый вечер. К весне.', '2026-09-01', { kind: 'goal' }),
    refs: undefined,
  }
  const rows = goalState === 'empty' ? [] : goalState === 'overdue' ? [note('3', long, '2026-09-04', { plannedFor: '2026-09-28' })] : [
    note('1', 'Разобрать балкон', '2026-09-02'),
    note('2', 'Измерить нишу под верстак', '2026-09-03'),
    note('3', long, '2026-09-04'),
    note('4', 'Спросить у Димы про дверь', '2026-09-05', { plannedFor: '2026-10-21' }),
    note('5', 'Собрать стеллаж', '2026-09-06', { plannedFor: '2026-10-24', plannedTo: '2026-10-26' }),
    note('6', 'Протереть инструмент', '2026-09-07', { repeat: { from: '2026-10-01', every: 'week', weekdays: [6] } }),
    note('7', 'Верстак можно сделать из старой двери', '2026-09-08', { kind: 'thought' }),
    ...['Вынести старый шкаф', 'Посмотреть, где розетка', 'Купить респиратор', 'Снять старые полки', 'Вымыть окно', 'Нарисовать план']
      .map((text, i) => note(`8${i}`, text, '2026-09-02', { status: 'done', doneOn: `2026-10-${15 - i}` })),
    note('9', 'Провести отдельную линию электричества', '2026-09-09', { status: 'someday' }),
  ]
  const inBase = (body) => run(`new Promise((done, fail) => {
    const request = indexedDB.open('deluvremya-demo')
    request.onerror = () => fail(request.error)
    request.onsuccess = () => {
      const tx = request.result.transaction('notes', 'readwrite')
      for (const each of ${JSON.stringify([goal, ...rows])}) ${body}
      tx.oncomplete = () => { request.result.close(); done(true) }
      tx.onerror = () => fail(tx.error)
    }
  })`)
  await inBase(`tx.objectStore('notes').put(each)`)
  // Время — у двух сделанных и у незаконченного (Р-150).
  const spent = [[`${GOAL}80`, 190, '2026-10-15'], [`${GOAL}81`, 100, '2026-10-13'], [`${GOAL}81`, 25, '2026-10-14'], [`${GOAL}1`, 55, '2026-09-20']]
  await putSpent(spent)
  await go('/help')
  await go(`/goal/${GOAL}`)
  if (goalState === 'planned') await press('.goal-next button', 'На сегодня')
  if (goalState === 'card') await press('button.plan-item__text', 'Измерить нишу')
  if (goalState === 'reached') await press('button', 'Достигнут')
  if (goalState === 'edit') await press('button', 'Править')
  // Раскрыт другими снимками — остаётся; за собой блок сворачивает.
  const someday = (open) => run(`[...document.querySelectorAll('.fold__btn[aria-expanded="${!open}"]')]
    .find((el) => el.textContent.trim() === 'Когда-нибудь')?.click()`)
  await someday(goalState === 'full')
  await quiet()
  const text =await run(`document.querySelector('#root').innerText.replace(/\\u00A0/g, ' ')`)
  const expected = {
    full: ['12 дел, сделано 6 · мыслей 1 · время 6 ч 10 мин по 3 делам из 7', 'Разобрать балкон', 'осталось 4', 'в плане на 21.10', 'в плане на 24.10–26.10', 'повтор: каждую сб', 'Сделать делом', 'Ещё 1', 'Вернуть'],
    empty: ['Написать, зачем', 'Дальше: дела нет', 'Добавить мысль'],
    planned: ['В плане на сегодня', 'Отменить', 'осталось 4'],
    card: ['Сделать следующим', 'Открепить', 'Удалить'],
    reached: ['достигнут 15.10', 'время 6 ч 10 мин по 3 делам из 7','дел осталось 5, из них 3 — в «Неразобранном»', 'Отменить'],
    edit: ['Текст: первая строка — название', 'Сделать делом', 'Удалить'],
    overdue: ['В плане на 28 сентября 2026', 'На сегодня', 'Другой день'],
  }
  for (const part of expected[goalState]) if (!shown(text, part)) problem(`нет «${part}»`)
  const extra = { empty: ['Дела', 'Мысли', 'Сделано', 'Когда-нибудь'], reached: ['Дальше'] }[goalState] ?? []
  const heads = await run(`[...document.querySelectorAll('h2, .goal-next')].map((el) => el.innerText.trim().toLowerCase()).join('|')`)
  for (const part of extra) if (heads.split('|').some((head) => head.startsWith(part.toLowerCase()) && head !== 'дальше: дела нет')) problem(`лишний блок «${part}»`)
  await pass(name, 'open', [320])
  // Чипы вида и оценки в карточке — каркаса ядра, их высота не здешняя.
  await touchable(name, '.goal-next button, .plan-item__row button, .goal-reply button, .goal-repeat, .goal__why, .goal-add button, .btn')
  for (const size of WIDTHS) {
    place = `${name}, ${size.width} px`
    await resize(size)
    await quiet()
    const bad = await run(`[...document.querySelectorAll('.goal-row')].flatMap((row) => {
      const text = row.querySelector('.plan-item__text')?.getBoundingClientRect()
      const button = row.querySelector('.goal-row__btn, .goal-row__day')
      if (!text || !button) return []
      const side = button.getBoundingClientRect()
      const over = side.left < text.right - 0.5 && side.top < text.bottom - 0.5 && side.bottom > text.top + 0.5
      const lines = button.matches('.goal-row__btn') && side.height > 50
      return over || lines || button.scrollWidth > button.clientWidth || side.right > row.getBoundingClientRect().right + 0.5
        ? [row.innerText.slice(0, 40)] : []
    }).join('; ')`)
    if (bad) problem(`кнопка справа сжата, вылезла или налезла на текст — ${bad}`)
    const over = await overlaps('.goal-next', '.goal-next__text, .goal-next > .muted, .goal-next .btn')
    if (over) problem(`в «Дальше» налезает или вылезло — ${over}`)
    const torn = await tornNumbers('.goal__title ~ .muted')
    if (torn) problem(`число оторвано от слова — ${torn}`)
  }
  await someday(false)
  await putSpent(spent, true)
  await inBase(`tx.objectStore('notes').delete(each.id)`)
  await go('/help')
}

/** Блоки времени, записанные из дел: `[id дела, минуты, день]`; `drop` убирает их (Р-150). */
const putSpent = (spent, drop = false) => run(`new Promise((done, fail) => {
  const request = indexedDB.open('deluvremya-demo')
  request.onerror = () => fail(request.error)
  request.onsuccess = () => {
    const tx = request.result.transaction(['categories', 'time'], 'readwrite')
    const time = tx.objectStore('time')
    tx.objectStore('categories').getAll().onsuccess = ({ target }) => {
      const categoryId = target.result.find((each) => !each.deleted).id
      for (const [i, [task, minutes, date]] of ${JSON.stringify([...spent.entries()])}) {
        const id = '01SHOTSSPENT' + i
        if (${drop}) time.delete(id)
        else time.put({ id, updatedAt: '2026-10-15T08:00:00.000Z', date, categoryId, minutes, refs: ['note:' + task] })
      }
    }
    tx.oncomplete = () => { request.result.close(); done(true) }
    tx.onabort = () => fail(tx.error)
  }
})`)

/** Числа, оторванные от своего слова переносом: «2 / ч», «из / 5». Пусто — порядок. */
const tornNumbers = (selector) => run(`[...document.querySelectorAll(${JSON.stringify(selector)})].flatMap((el) => {
  const text = el.firstChild
  if (text?.nodeType !== 3) return []
  return [...text.data.matchAll(/(?:(?:из|дел|мыслей|сделано)\\s\\d+)|(?:\\d+\\s\\p{L}+)/gu)].filter((found) => {
    const range = document.createRange()
    range.setStart(text, found.index)
    range.setEnd(text, found.index + found[0].length)
    return new Set([...range.getClientRects()].filter((rect) => rect.width > 0).map((rect) => Math.round(rect.top))).size > 1
  }).map((found) => found[0])
}).join('; ')`)

/** Части блока `box`, которые налезают друг на друга или вышли за него: их тексты. Пусто — порядок. */
const overlaps = (box, parts) => run(`[...document.querySelectorAll(${JSON.stringify(box)})].flatMap((box) => {
  const edge = box.getBoundingClientRect()
  const all = [...box.querySelectorAll(${JSON.stringify(parts)})].filter((el) => el.offsetParent !== null).map((el) => [el, el.getBoundingClientRect()])
  return all.flatMap(([el, a], i) => {
    const out = a.left < edge.left - 0.5 || a.right > edge.right + 0.5
    const hit = all.slice(i + 1).some(([other, b]) => !el.contains(other) && !other.contains(el) &&
      a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5)
    return out || hit ? [el.innerText.slice(0, 40) || el.getAttribute('name') || el.className] : []
  })
}).join('; ')`)

/**
 * Списки (Р-141): названия списка, пункта и замысла длинные. `chips` — «Сегодня»
 * с полем нового; `full` — пункт в плане, пункт с замыслом, сделанные; `typed` —
 * набрана строка с повтором; `added` — отклик после записи; `card` — раскрытая
 * карточка; `empty` — пустой; `cleared` — после «Убрать сделанное»; `delete` — «Править»
 * с вопросом об открытых пунктах; `deletePlan` — то же, но замысел достигнут: на местах
 * остаётся только план (Р-148); `planned` — дело «весь список» на «Сегодня», и оно же
 * с замыслом (Р-142). Сверх общего замера: нажимаемое — под палец, части
 * строк и поля не налезают, число у обрезанного чипа видно. Записи за собой убирает.
 */
async function listScreen({ name, listState }) {
  place = name
  await resize(WIDTHS[1])
  const LIST = '01SHOTSLIST'
  const note = (id, text, more = {}) => ({
    id: `${LIST}${id}`, updatedAt: '2026-10-15T08:00:00.000Z', text, kind: 'task', capturedOn: '2026-10-10', plannedFor: null, status: 'open',
    refs: [`list:${LIST}`], ...more,
  })
  const list = (id, text) => note(id, text, { kind: 'goal', list: true, status: 'dropped', refs: undefined })
  const goal = `note:${LIST}GOAL`
  const reached = listState === 'deletePlan' ? { status: 'done', doneOn: '2026-10-14' } : {}
  const deleting = listState === 'delete' || listState === 'deletePlan'
  const notes = [
    list('', listState === 'empty' ? 'Покупки' : 'Покупки для ремонта мастерской на балконе и кладовки'),
    list('HOME', 'Дом'),
    note('HOME1', 'Поменять лампочку', { refs: [`list:${LIST}HOME`] }),
    ...(listState === 'empty' ? [] : [
      note('GOAL', 'Мастерская на балконе и кладовка рядом с ней', { kind: 'goal', refs: undefined, ...reached }),
      note('1', 'Лампочка Е27, тёплая'),
      note('2', 'Влагостойкая грунтовка глубокого проникновения для бетонных и оштукатуренных стен', { refs: [`list:${LIST}`, goal] }),
      note('3', 'Краска белая, 1 л', { refs: [`list:${LIST}`, goal], plannedFor: '2026-10-24', plannedTo: '2026-10-26' }),
      note('4', 'Батарейки АА', { plannedFor: '2026-10-18' }),
      note('5', 'Губки', { status: 'done', doneOn: '2026-10-15' }),
      note('6', 'Мешки для мусора', { status: 'done', doneOn: '2026-10-14' }),
    ]),
    ...(listState === 'planned' ? [
      note('7', 'Покупки для ремонта мастерской на балконе и кладовки', { refs: [`trip:${LIST}`, goal], plannedFor: '2026-10-15' }),
      note('8', 'Дом', { refs: [`trip:${LIST}HOME`], plannedFor: '2026-10-15', plannedTo: '2026-10-17' }),
    ] : []),
  ]
  const inBase = (body) => run(`new Promise((done, fail) => {
    const request = indexedDB.open('deluvremya-demo')
    request.onerror = () => fail(request.error)
    request.onsuccess = () => {
      const tx = request.result.transaction('notes', 'readwrite')
      for (const each of ${JSON.stringify(notes)}) ${body}
      tx.oncomplete = () => { request.result.close(); done(true) }
      tx.onerror = () => fail(tx.error)
    }
  })`)
  const type = async (field, text) => {
    await run(`(() => {
      const field = document.querySelector(${JSON.stringify(field)})
      Object.getOwnPropertyDescriptor(field.constructor.prototype, 'value').set.call(field, ${JSON.stringify(text)})
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })()`)
    await quiet()
  }
  const FIELD = 'textarea[name=list-text]'
  await inBase(`tx.objectStore('notes').put(each)`)
  await go('/help')
  const onToday = listState === 'chips' || listState === 'planned'
  await go(onToday ? '/' : `/list/${LIST}`)
  if (listState === 'cleared') await press('button', 'Убрать сделанное')
  if (deleting) {
    await press('button', 'Править')
    await press('button', 'Удалить список')
  }
  if (listState === 'chips') await press('.list-chips .chip', 'Новый список')
  if (listState === 'typed') await type(FIELD, 'Кисть, валик, саморезы 3,5 мм, батарейки аа')
  if (listState === 'added') {
    await type(FIELD, 'Кисть, валик, батарейки аа')
    await press('.list-add button', 'Добавить')
  }
  if (listState === 'card') await press('button.plan-item__text', 'Влагостойкая')
  const text = await run(`document.querySelector('#root').innerText.replace(/\\u00A0/g, ' ')`)
  const expected = {
    chips: ['Списки', 'Дом', '· 1','Новый список', 'Создать'],
    full: ['осталось 4', 'в плане на 24.10–26.10', 'в плане на 18.10', 'Сделано', 'Губки', 'Убрать сделанное', 'Весь список — в план', 'Править'],
    cleared: ['осталось 4', 'Убрано 2', 'Отменить', 'Весь список — в план'],
    delete: ['Название', 'В нём 4 открытых пункта', '«Оставить пункты»: у замысла — 2, в плане — 1, в «Неразобранном» — 1', 'Из них 3', 'Оставить пункты', 'Удалить и пункты', 'Отмена'],
    deletePlan: ['В нём 4 открытых пункта', '«Оставить пункты»: в плане — 2, в «Неразобранном» — 2', 'Удалить и пункты', 'Отмена'],
    planned: ['осталось 4 →','осталось 1 →', '15.10–17.10'],
    typed: ['Добавится 3: Кисть · валик · саморезы 3,5 мм', 'Уже есть: батарейки аа', 'Одним пунктом'],
    added: ['осталось 6', 'Добавлено 2', 'Уже есть: батарейки аа', 'Отменить'],
    card: ['Замысел', 'На сегодня', 'Удалить'],
    empty: ['пунктов пока нет', 'Через запятую или с новой строки'],
  }
  for (const part of expected[listState]) if (!shown(text, part)) problem(`нет «${part}»`)
  await pass(name, 'open', [320])
  // Чипы вида в карточке — каркаса ядра, их высота не здешняя.
  await touchable(name, listState === 'chips'
    ? '.list-chips .chip, .list-new input, .list-new button'
    : listState === 'planned' ? '.plan-item__row button, .plan-item__goal a'
    : '.list-edit input, .list-add textarea, .list-add button, .goal-reply button, .plan-item__row button, .plan-item__goal a, .btn')
  for (const size of WIDTHS) {
    place = `${name}, ${size.width} px`
    await resize(size)
    await quiet()
    const over = listState === 'chips'
      ? await overlaps('.list-chips', '.chip, .list-chip__name, .list-chip__count')
      : (await overlaps('.list-add', 'textarea, button, p, span')) || (await overlaps('.list-all', 'button, input, p')) ||
        (await overlaps('.plan-item', '.check-btn__box, .plan-item__text, .plan-item__under > *'))
    if (over) problem(`налезает или вылезло — ${over}`)
    const hidden = await run(`(() => { const field = document.querySelector('${FIELD}'); return field !== null && field.scrollHeight > field.clientHeight + 1 })()`)
    if (hidden) problem('набранное или подсказка в поле видны не целиком')
    if (deleting) {
      const tops = await run(`JSON.stringify([...document.querySelectorAll('.list-ask button')].map((el) => Math.round(el.getBoundingClientRect().left)))`)
      if (new Set(JSON.parse(tops)).size !== 1 || JSON.parse(tops).length !== 3) problem(`ответы вопроса не столбиком — ${tops}`)
    }
    if (listState === 'chips' && size.width === 320) {
      const cut = await run(`(() => {
        const name = [...document.querySelectorAll('.list-chip__name')].find((el) => el.innerText.startsWith('Покупки для'))
        return name.scrollHeight > name.clientHeight + 1 && name.parentElement.innerText.trim().endsWith('· 4')
      })()`)
      if (!cut) problem('длинное название на 320 px не обрезано или число у него не видно')
    }
  }
  // Записанное с экрана — со своими id: убирается его же «Отменить».
  if (listState === 'added') await press('.goal-reply button', 'Отменить')
  if (listState === 'typed') await type(FIELD, '')
  await inBase(`tx.objectStore('notes').delete(each.id)`)
  await go('/help')
}

/**
 * Замысел и список у дела (Р-143): десять замыслов и десять списков, у первых названия
 * длинные. `card` — дело плана с обоими и раскрытой карточкой; `sources` — чип «Из
 * списков»; `goal` — экран замысла; `capture` — набрана строка в список; `saved` — после
 * записи. Сверх общего замера: нажимаемое — под палец, части строк не налезают, «+» и
 * галочка целы, на 320 px список — под замыслом. Записи за собой убирает.
 */
async function placeScreen({ name, route, place: state }) {
  place = name
  await resize(WIDTHS[1])
  const ID = '01SHOTS'
  const note = (id, text, more = {}) => ({
    id: `${ID}${id}`, updatedAt: '2026-10-15T08:00:00.000Z', text, kind: 'task', capturedOn: '2026-10-10', plannedFor: null, status: 'open', ...more,
  })
  const goals = ['Мастерская на балконе и кладовка рядом с ней', 'Байкал', 'Гитара', 'Дача', 'Испанский', 'Книга', 'Машина', 'Полумарафон', 'Сайт', 'Архив']
  const lists = ['Покупки для ремонта мастерской на балконе и кладовки', 'Аптека', 'Дом', 'Подарки', 'Поездка', 'Продукты', 'Рынок', 'Школа', 'Хозяйство', 'Электрика']
  const both = { refs: [`note:${ID}G0`, `list:${ID}L0`] }
  const notes = [
    ...goals.map((text, i) => note(`G${i}`, text, { kind: 'goal' })),
    ...lists.map((text, i) => note(`L${i}`, text, { kind: 'goal', list: true, status: 'dropped' })),
    note('1', 'Краска белая, 1 л', { ...both, plannedFor: '2026-10-15', order: -1 }),
    note('2', 'Влагостойкая грунтовка глубокого проникновения для бетонных и оштукатуренных стен', both),
    note('3', 'Кисть', both),
    note('4', 'Лампочка', { refs: [`list:${ID}L2`, `note:${ID}G3`] }),
    note('5', 'Батарейки АА', { refs: [`list:${ID}L2`] }),
    note('6', 'Валик', { ...both, status: 'done', doneOn: '2026-10-14' }),
  ]
  const inBase = (body) => run(`new Promise((done, fail) => {
    const request = indexedDB.open('deluvremya-demo')
    request.onerror = () => fail(request.error)
    request.onsuccess = () => {
      const tx = request.result.transaction('notes', 'readwrite')
      for (const each of ${JSON.stringify(notes)}) ${body}
      tx.oncomplete = () => { request.result.close(); done(true) }
      tx.onerror = () => fail(tx.error)
    }
  })`)
  await inBase(`tx.objectStore('notes').put(each)`)
  await go('/help')
  await go(route ?? `/goal/${ID}G0`)
  if (state === 'card') await press('button.plan-item__text', 'Краска белая')
  if (state === 'sources') await press('.plan-sources .chip', 'Из списков')
  if (state === 'capture' || state === 'saved') {
    await run(`(() => {
      const put = (el, value, event) => {
        Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value').set.call(el, value)
        el.dispatchEvent(new Event(event, { bubbles: true }))
      }
      put(document.querySelector('textarea[name=text]'), 'Скотч, кисть, саморезы 3,5 мм', 'input')
      put(document.querySelector('select[name=capture-place]'), '${ID}L0', 'change')
    })()`)
    await quiet()
  }
  if (state === 'saved') await press('form.form button[type=submit]', 'Записать')
  const text = await run(`document.querySelector('#root').innerText.replace(/\\u00A0/g, ' ')`)
  const expected = {
    card: ['Замысел', 'Список', 'в списке «Покупки для ремонта', 'Убрать из плана'],
    sources: ['Из списков · ', 'Дом', 'Батарейки АА', 'Мастерская на балконе'],
    goal: ['в списке «Покупки для ремонта', 'Валик'],
    capture: ['Куда', 'Добавится 2: Скотч · саморезы 3,5 мм', 'Уже есть: кисть', 'Одним пунктом'],
    saved: ['Записано 2 в список «Покупки для ремонта', 'Уже есть: кисть', 'Отменить', 'На сегодня'],
  }
  for (const part of expected[state]) if (!shown(text, part)) problem(`нет «${part}»`)
  await pass(name, 'open', [320])
  // Чипы вида и дня — каркаса ядра, их высота не здешняя.
  await touchable(name, '.plan-item__under a, .plan-item__row button, .plan-sources button, .plan-card select, .form select, .list-add__preview button, .goal-reply button, .form__actions button')
  for (const size of WIDTHS) {
    place = `${name}, ${size.width} px`
    await resize(size)
    await quiet()
    const over = (await overlaps('.plan-item', '.check-btn__box, .icon-btn, .plan-item__text, .plan-item__under > *')) ||
      (await overlaps('.goal-next', '.goal-next__text, .plan-item__under > *, .btn')) ||
      (await overlaps('form.form', 'textarea, select, .chip, .list-add__preview > *, .btn')) || (await overlaps('.goal-reply', 'span, button'))
    if (over) problem(`налезает или вылезло — ${over}`)
    const small = await run(`[...document.querySelectorAll('.plan-sources .icon-btn, .plan-item .check-btn')]
      .filter((el) => el.offsetParent !== null && (el.offsetWidth < ${TOUCH} || el.offsetHeight < ${TOUCH})).length`)
    if (small > 0) problem(`«+» или галочка сжаты — ${small}`)
    if (state === 'card' && size.width === 320) {
      const wrapped = await run(`(() => {
        const row = [...document.querySelectorAll('.plan-item')].find((el) => el.innerText.includes('Краска белая'))
        const top = (selector) => row.querySelector(selector).getBoundingClientRect().top
        return top('.plan-item__list') >= top('.plan-item__goal') + ${TOUCH} - 1
      })()`)
      if (!wrapped) problem('на 320 px список не под замыслом')
    }
  }
  // Записанное с экрана — со своими id: убирается его же «Отменить»; набранное — стирается.
  if (state === 'saved') await press('.goal-reply button', 'Отменить')
  if (state === 'capture') {
    await run(`(() => {
      const field = document.querySelector('textarea[name=text]')
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, '')
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })()`)
    await quiet()
  }
  await inBase(`tx.objectStore('notes').delete(each.id)`)
  await go('/help')
}

/**
 * Повтор пачкой на «Заметках» (Р-146): `typed` — строки с «×N», длинная и уже стоящая;
 * `saved` — после записи; `many` — больше предела, после «Записать»; `card` — форма
 * правила в карточке дела. Сверх общего замера: кнопки правила и подсказки — под палец,
 * в форме ничего не налезает. За собой убирает.
 */
async function batchScreen({ name, route, batch }) {
  place = name
  await resize(WIDTHS[1])
  const FIELD = 'textarea[name=text]'
  const type = async (field, value) => {
    await run(`(() => {
      const el = document.querySelector(${JSON.stringify(field)})
      Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value').set.call(el, ${JSON.stringify(value)})
      el.dispatchEvent(new Event('input', { bubbles: true }))
    })()`)
    await quiet()
  }
  const deal = {
    id: '01SHOTSBATCH', updatedAt: '2026-10-15T08:00:00.000Z', text: 'Протереть пыль в кладовке', kind: 'task',
    capturedOn: '2026-10-15', plannedFor: null, status: 'open',
  }
  const inBase = (body) => run(`new Promise((done, fail) => {
    const request = indexedDB.open('deluvremya-demo')
    request.onerror = () => fail(request.error)
    request.onsuccess = () => {
      const tx = request.result.transaction('notes', 'readwrite')
      tx.objectStore('notes').${body}
      tx.oncomplete = () => { request.result.close(); done(true) }
      tx.onerror = () => fail(tx.error)
    }
  })`)
  if (batch === 'card') await inBase(`put(${JSON.stringify(deal)})`)
  await go('/help')
  await go(route)
  if (batch === 'card') {
    await press('.note__main', deal.text)
    await press('.note__card button', 'Повторять')
    await press('.note__card [aria-label="Как часто"] button', 'Каждые N дней')
  } else {
    // «Зарядка…» с первого октября каждый день — из `addRepeats`; пачка — с сегодня, и она «уже есть» (Р-148).
    const long = 'Проверить автоматическую поилку, фильтр и уровень воды в запасном резервуаре на кухне'
    const lines = ['Покормить кошку ×3', 'Убрать туалет', `${long} ×2`, 'Зарядка и растяжка перед завтраком']
    await type(FIELD, batch === 'many' ? 'Корм ×9\nВода ×9\nЛекарство ×9' : lines.join('\n'))
    await press('[aria-label="В план при записи"] button', 'Повторять')
    await press('[aria-label="Как часто"] button', 'Каждый день')
    if (batch !== 'typed') await press('form.form button[type=submit]', 'Записать')
  }
  const text = await run(`document.querySelector('#root').innerText.replace(/\\u00A0/g, ' ')`)
  const expected = {
    typed: ['Встанет повторов — 6: Покормить кошку — 3 раза в день · Убрать туалет', '… — 2 раза в день', 'Уже есть: Зарядка и растяжка', 'Одним делом'],
    saved: ['Поставлено повторов — 6', 'Уже есть: Зарядка', 'Отменить'],
    many: ['За раз — не больше 20 повторов, а набрано 27', 'Одним делом'],
    card: ['Каждый день', 'По дням недели', 'Каждый месяц', 'Каждые сколько дней'],
  }
  for (const part of expected[batch]) if (!shown(text, part)) problem(`нет «${part}»`)
  await pass(name, 'open', [320])
  await touchable(name, '.rule-chips button, .list-add__preview button, .goal-reply button')
  for (const size of WIDTHS) {
    place = `${name}, ${size.width} px`
    await resize(size)
    await quiet()
    const over = (await overlaps('form.form', 'textarea, input, .chip, .list-add__preview > *, .error, .btn')) || (await overlaps('.goal-reply', 'span, button'))
    if (over) problem(`налезает или вылезло — ${over}`)
  }
  if (batch === 'saved') await press('.goal-reply button', 'Отменить')
  if (batch === 'typed' || batch === 'many') await type(FIELD, '')
  if (batch === 'card') {
    await press('.note__card [aria-label="Как часто"] button', 'По дням недели')
    await press('.note__card button', 'Отмена')
    await inBase(`delete(${JSON.stringify(deal.id)})`)
  }
  await go('/help')
}

/**
 * Полки «Заметок» (Р-144): десять замыслов, десять списков, тридцать записей в неразобранном;
 * у первых названия длинные. `full` — как открылись, `search` — найдено на полках и при
 * замысле, `planned` — после «В план» из строки. Сверх общего замера: нажимаемое — под палец,
 * части строк не налезают, «В план» и «Новый» целы, длинное — одной строкой, а до
 * «Неразобранного» не больше двух экранов телефона. Записи за собой убирает.
 */
async function shelvesScreen({ name, route, shelves }) {
  place = name
  await resize(WIDTHS[1])
  const ID = '01SHOTSSHELF'
  const note = (id, text, more = {}) => ({
    id: `${ID}${id}`, updatedAt: '2026-10-15T08:00:00.000Z', text, kind: 'task', capturedOn: '2026-10-14', plannedFor: null, status: 'open', ...more,
  })
  const goals = ['Мастерская на балконе и кладовка рядом с ней, чтобы не хранить инструмент в коридоре', 'Байкал', 'Гитара', 'Дача', 'Испанский', 'Книга', 'Машина', 'Полумарафон', 'Сайт', 'Архив']
  const lists = ['Аптека и всё, что нужно в домашней аптечке к зиме и на поездку', 'Дом', 'Подарки', 'Поездка', 'Продукты', 'Рынок', 'Школа', 'Хозяйство', 'Электрика', 'Ящик']
  const things = ['Лампочка Е27, тёплая', 'батарейки АА', 'краска белая, матовая, для стен в мастерской', 'кисть', 'валик']
  const notes = [
    // Первый двигался последним — он и сверху.
    ...goals.map((text, i) => note(`G${i}`, text, { kind: 'goal', capturedOn: i === 0 ? '2026-10-15' : '2026-10-01' })),
    ...lists.map((text, i) => note(`L${i}`, text, { kind: 'goal', list: true, status: 'dropped' })),
    note('D1', 'Договориться с управляющей компанией о перепланировке и получить письменное согласие', { refs: [`note:${ID}G0`] }),
    note('D2', 'Поменять струны', { refs: [`note:${ID}G2`, `list:${ID}L1`] }),
    ...things.map((text, i) => note(`P${i}`, text, { refs: [`list:${ID}L0`] })),
    ...Array.from({ length: 30 }, (_, i) => note(`F${String(30 - i).padStart(2, '0')}`,
      i === 0 ? 'Разобрать антресоль и отвезти в благотворительный магазин всё, чем не пользовались больше года' : `Запись номер ${i + 1}`,
      { kind: i % 3 === 1 ? 'thought' : 'task', capturedOn: i === 0 ? '2026-10-15' : '2026-10-13' })),
  ]
  const inBase = (body) => run(`new Promise((done, fail) => {
    const request = indexedDB.open('deluvremya-demo')
    request.onerror = () => fail(request.error)
    request.onsuccess = () => {
      const tx = request.result.transaction('notes', 'readwrite')
      for (const each of ${JSON.stringify(notes)}) ${body}
      tx.oncomplete = () => { request.result.close(); done(true) }
      tx.onerror = () => fail(tx.error)
    }
  })`)
  const search = async (query) => {
    await run(`(() => {
      const field = document.querySelector('input[name=search]')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, ${JSON.stringify(query)})
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })()`)
    await quiet()
  }
  await inBase(`tx.objectStore('notes').put(each)`)
  await go('/help')
  await go(route)
  if (shelves === 'search') await search('согласие мастерская')
  if (shelves === 'planned') await press('.note .preset', 'В план')
  const text = await run(`document.querySelector('#root').innerText.replace(/\\u00A0/g, ' ')`)
  const expected = {
    full: ['Мастерская на балконе', 'Дальше: Договориться', 'Дел пока нет', 'Осталось 5: Лампочка', 'и ещё 2', 'Пусто', 'Ещё 5', 'Новый', 'Неразобранное', 'записано сегодня'],
    search: ['При замыслах и в списках', '1 из 7', 'в замысле «Мастерская на балконе'],
    planned: ['Поставлено на сегодня', 'Отменить'],
  }
  for (const part of expected[shelves]) if (!shown(text, part)) problem(`нет «${part}»`)
  await pass(name, 'open', [320])
  await touchable(name, '.shelf__row, .shelf__new, .shelf__more, .note__row button, .goal-reply button')
  for (const size of WIDTHS) {
    place = `${name}, ${size.width} px`
    await resize(size)
    await quiet()
    const over = (await overlaps('.shelf__row', '.shelf__name, .shelf__text, .shelf__where, .shelf__go')) ||
      (await overlaps('.note__row', '.note__main, .preset, .note__go')) || (await overlaps('.shelf', '.fold__btn, .fold__summary, .shelf__new'))
    if (over) problem(`налезает или вылезло — ${over}`)
    const small = await run(`[...document.querySelectorAll('.note__row .preset')].filter((el) => el.offsetHeight > 50 || el.offsetWidth < 64).length`)
    if (small > 0) problem(`«В план» сжата — ${small}`)
    if (shelves !== 'full') continue
    const cut = JSON.parse(await run(`(() => {
      const row = document.querySelector('.shelf__row')
      return JSON.stringify([row.querySelector('.shelf__name'), row.querySelector('.shelf__text')].map((el) => [el.clientHeight, el.scrollHeight]))
    })()`))
    if (cut.some(([seen]) => seen > 26)) problem(`название или «Дальше» не одной строкой — ${JSON.stringify(cut)}`)
    if (size.width === 320 && cut.some(([seen, whole]) => whole <= seen + 1)) problem('длинное на 320 px не обрезано — замер ничего не проверил')
    const top = await run(`(() => {
      const head = [...document.querySelectorAll('h2')].find((el) => el.textContent.trim() === 'Неразобранное')
      return Math.round(head.getBoundingClientRect().top + scrollY)
    })()`)
    // Телефон — от 360 px: у окна 320 × 640 форма записи одна занимает почти экран.
    if (size.mobile && size.width >= 360 && size.width < 768 && top > size.height * 2) problem(`до «Неразобранного» — ${top} px, больше двух экранов по ${size.height}`)
  }
  if (shelves === 'search') await search('')
  await inBase(`tx.objectStore('notes').delete(each.id)`)
  await go('/help')
}

/**
 * Сделанное за неделю и месяц (Р-145): десять замыслов — у первого длинное название, — два списка
 * и дела без замысла. `week` — прошлая неделя: четыре замысла с движением, повтор и больше пяти
 * дел, прочие стоят; `full` — у девяти по три дела и «Дальше»; `put` — после «На неделю»; `old` —
 * неделя месячной давности; `month` — итоги месяца. Сверх общего замера: нажимаемое — под палец,
 * части строк не налезают, «На неделю» одной строкой, а «Замыслы» не длиннее двух экранов
 * телефона, числа от своих слов не оторваны (Р-150). Записи за собой убирает.
 */
async function donePeriodScreen({ name, route, donePeriod: state }) {
  place = name
  await resize(WIDTHS[1])
  const ID = '01SHOTSDONE'
  const note = (id, text, more = {}) => ({
    id: `${ID}${id}`, updatedAt: '2026-10-12T08:00:00.000Z', text, kind: 'task', capturedOn: '2026-08-10', plannedFor: null, status: 'open', ...more,
  })
  const done = (day) => ({ status: 'done', doneOn: day })
  // Десятый замысел — свой у демо.
  const goals = ['Мастерская на балконе и кладовка рядом с ней, чтобы не хранить инструмент в коридоре', 'Байкал', 'Гитара', 'Дача', 'Испанский', 'Книга', 'Машина', 'Полумарафон', 'Сайт']
  const deeds = ['вынести старый шкаф', 'посмотреть, где розетка', 'позвонить мастеру', 'купить струны', 'разобрать почту', 'записаться на осмотр']
  const at = (goal, list) => ({ refs: [`note:${ID}G${goal}`, ...(list === undefined ? [] : [`list:${ID}L${list}`])] })
  const old = state === 'old' ? '2026-09-09' : '2026-10-07'
  const moving = state === 'full' ? goals.length : 4
  const notes = [
    ...goals.map((text, i) => note(`G${i}`, text, { kind: 'goal', capturedOn: '2026-08-01' })),
    note('L0', 'Покупки для ремонта мастерской на балконе и кладовки', { kind: 'goal', list: true, status: 'dropped' }),
    note('L1', 'Дом', { kind: 'goal', list: true, status: 'dropped' }),
    // У `full` вместе с «Краской», покупками и делами без замысла — больше тридцати.
    ...Array.from({ length: moving * 3 }, (_, i) => note(`D${i}`, deeds[i % deeds.length], { ...at(Math.floor(i / 3)), ...done(old) })),
    ...(state === 'full' ? [] : [
      ...[5, 6, 7, 8, 9, 10, 11].map((day) => note(`R:${day}`, 'Полить цветы', { refs: [`note:${ID}G1`, `repeat:${ID}R`], ...done(`2026-10-${String(day).padStart(2, '0')}`) })),
      ...deeds.map((text, i) => note(`E${i}`, `${text}, второй раз`, { ...at(2), ...done(old) })),
    ]),
    ...goals.map((_, i) => note(`N${i}`, i === 0 ? 'Договориться с управляющей компанией о перепланировке и получить письменное согласие' : 'разобрать балкон', at(i))),
    note('T', 'Свет — тёплый', { kind: 'thought', ...at(0), capturedOn: old }),
    note('P1', 'Краска белая, 1 л', { ...at(0, 0), ...done(old) }),
    note('P2', 'Кисть', { refs: [`list:${ID}L0`], ...done(old) }),
    note('P3', 'Валик', { refs: [`list:${ID}L0`] }),
    note('P4', 'Лампочка', { refs: [`was:${ID}L1`], ...done(old) }),
    note('X1', 'Влагостойкая грунтовка глубокого проникновения для бетонных и оштукатуренных стен', done(old)),
    note('X2', 'Забрать посылку', done(old)),
  ]
  const inBase = (body) => run(`new Promise((done, fail) => {
    const request = indexedDB.open('deluvremya-demo')
    request.onerror = () => fail(request.error)
    request.onsuccess = () => {
      const tx = request.result.transaction('notes', 'readwrite')
      for (const each of ${JSON.stringify(notes)}) ${body}
      tx.oncomplete = () => { request.result.close(); done(true) }
      tx.onerror = () => fail(tx.error)
    }
  })`)
  await inBase(`tx.objectStore('notes').put(each)`)
  // Время (Р-150): два блока у одного дела, повтор и «Книга», где ничего не закончено.
  const spent = state === 'week' || state === 'month'
    ? [[`${ID}D0`, 640, old], [`${ID}D0`, 65, '2026-10-08'], [`${ID}D1`, 45, old], [`${ID}R:5`, 25, '2026-10-05'], [`${ID}R:6`, 25, '2026-10-06'], [`${ID}N5`, 90, '2026-10-11']]
    : []
  await putSpent(spent)
  await go('/help')
  await go(route)
  if (state === 'put') await press('.move-next .preset', 'На неделю')
  const folds = (open) => run(`[...document.querySelectorAll('.fold__btn[aria-expanded="${!open}"]')]
    .filter((el) => el.textContent.startsWith('Сделано дел:') || el.textContent.endsWith('без движения')).forEach((el) => el.click())`)
  await folds(true)
  await quiet()
  const text = await run(`document.querySelector('#root').innerText.replace(/\\u00A0/g, ' ')`)
  const next = ['Дальше: Договориться', 'На неделю', 'осталось 1']
  const times = ['время 12 ч 30 мин по 2 делам из 4 · записано мыслей 1', 'время 50 мин по 2 делам из 10', 'время 1 ч 30 мин по 1 делу']
  const expected = {
    week: [...times, 'Полить цветы ×7', 'и ещё', 'За неделю ничего не сделано', 'Ещё 2 без движения', 'сделано 2, осталось 1', 'Сделано дел: ', ...next],
    full: ['Сайт', 'Сделано 3: ', ...next],
    put: ['В плане 15.10–18.10', 'Отменить'],
    old: ['Сделано 4: ', 'За неделю ничего не сделано', 'сделано 2'],
    month: [...times, 'Полить цветы ×7', 'сделано 2', 'Сделано дел: ', 'последний раз'],
  }
  for (const part of expected[state]) if (!shown(text, part)) problem(`нет «${part}»`)
  const extra = { old: ['Дальше:', 'На неделю', 'осталось'], month: ['Дальше:', 'осталось', 'ничего не сделано'] }[state] ?? []
  for (const part of extra) if (shown(text, part)) problem(`лишнее «${part}»`)
  await pass(name, 'open')
  // Экран длинный, и на снимке целиком блоков не разглядеть — они отдельной картинкой.
  for (const size of WIDTHS.filter(({ width }) => [320, 360, 1280].includes(width))) {
    await resize(size)
    await quiet()
    const clip = JSON.parse(await run(`(() => {
      const blocks = [...document.querySelectorAll('.moves, .loose-done')].map((el) => el.closest('section.block:not(.fold--sub)').getBoundingClientRect())
      const top = Math.min(...blocks.map((each) => each.top)) + scrollY - 8
      return JSON.stringify({ x: 0, y: top, width: ${size.width}, height: Math.max(...blocks.map((each) => each.bottom)) + scrollY - top, scale: 1 })
    })()`))
    const { data } = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip })
    writeFileSync(join(OUT, `${name}-block-${size.width}.png`), Buffer.from(data, 'base64'))
    shots += 1
  }
  await touchable(name, '.move-row, .move-next button')
  await folds(false)
  for (const size of WIDTHS) {
    place = `${name}, ${size.width} px`
    await resize(size)
    await quiet()
    const over = (await overlaps('.move-row', '.move-row__main, .shelf__go')) || (await overlaps('.move-next', '.move-next__text, .preset, .goal-reply'))
    if (over) problem(`налезает или вылезло — ${over}`)
    const broken = await run(`[...document.querySelectorAll('.move-next .preset')].filter((el) => el.offsetHeight > 50).length`)
    if (broken > 0) problem(`«На неделю» в две строки — ${broken}`)
    const torn = await tornNumbers('.move-row__text.muted')
    if (torn) problem(`число оторвано от слова — ${torn}`)
    const tall = await run(`document.querySelector('.moves')?.closest('section')?.offsetHeight ?? 0`)
    // Телефон — от 360 px, как у полок.
    if (size.mobile && size.width >= 360 && size.width < 768 && !(tall > 0 && tall <= size.height * 2)) problem(`«Замыслы» — ${tall} px, больше двух экранов по ${size.height}`)
  }
  await putSpent(spent, true)
  await inBase(`tx.objectStore('notes').delete(each.id)`)
  await go('/help')
}

/**
 * «Впереди» (Р-121): неделя с делами, повторами, делом на период, свободными
 * днями и днём дальше недели; у свободного дня раскрыто «+». Прочие блоки
 * свёрнуты — снимок про этот. Второй ежедневный — с оценкой, а сегодняшний
 * пункт недельного перенесён на его же понедельник: там две строки (Р-130).
 * У дела, повтора и ежедневного — час напоминания (Р-154).
 * Сверх общего замера — высота под палец.
 */
async function aheadScreen({ name, route, ahead }) {
  place = name
  await resize(WIDTHS[1])
  const task = (id, text, plannedFor, more = {}) => ({
    id, updatedAt: '2026-10-15T08:00:00.000Z', text, kind: 'task', capturedOn: '2026-10-15', plannedFor, status: 'open', ...more,
  })
  const notes = [
    task('01SHOTSA1', 'Забрать документы из многофункционального центра', '2026-10-16', { estMin: 90, remindAt: '09:30' }),
    task('01SHOTSA2', 'Купить корм', '2026-10-16'),
    task('01SHOTSA3', 'Собрать отчёт за квартал', '2026-10-19', { estMin: 135 }),
    task('01SHOTSA4', 'Подготовить поездку', '2026-10-19', { plannedTo: '2026-10-21', estMin: 300 }),
    task('01SHOTSA5', 'Продлить страховку', '2026-11-05', { estMin: 30 }),
    task('01SHOTSA6', 'Почта', null, { estMin: 45, remindAt: '20:00', repeat: { from: '2026-10-16', every: 'days', step: 1 } }),
    task('01SHOTSA7', 'Планёрка', null, { remindAt: '11:15', repeat: { from: '2026-10-16', every: 'week', weekdays: [2] } }),
    task('01SHOTSWEEKLY:2026-10-15', 'Полить цветы', '2026-10-19', { refs: ['repeat:01SHOTSWEEKLY'] }),
    ...(ahead === 'week' ? [] : [1, 2, 3].map((number) =>
      task(`01SHOTSB${number}`, `Покормить кошку · ${number} из 3`, null, { estMin: 5, repeat: { from: '2026-10-16', until: '2026-10-31', every: 'days', step: 1 } }))),
    ...(ahead === 'free' ? [
      task('01SHOTSDAILY', 'Зарядка и растяжка перед завтраком', null, { repeat: { from: '2026-10-01', until: '2026-11-30', every: 'days', step: 1 } }),
      task('01SHOTSA6', 'Почта', null, { repeat: { from: '2026-10-16', until: '2026-11-30', every: 'days', step: 1 } }),
    ] : []),
  ]
  await run(`new Promise((done, fail) => {
    const request = indexedDB.open('deluvremya-demo')
    request.onerror = () => fail(request.error)
    request.onsuccess = () => {
      const tx = request.result.transaction('notes', 'readwrite')
      for (const each of ${JSON.stringify(notes)}) tx.objectStore('notes').put(each)
      tx.oncomplete = () => { request.result.close(); done(true) }
      tx.onerror = () => fail(tx.error)
    }
  })`)
  await go('/help')
  await go(route)
  if (ahead !== 'week') return futureScreen({ name, route, ahead })
  await run(`[...document.querySelectorAll('.fold__btn')].forEach((el) => {
    if ((el.textContent.trim() === 'Впереди') !== (el.getAttribute('aria-expanded') === 'true')) el.click()
  })`)
  await quiet()
  // Второй день — суббота, дел на неё нет.
  await run(`document.querySelectorAll('.ahead__day')[1]?.querySelector('.icon-btn')?.click()`)
  await quiet()
  const block = `document.querySelector('.ahead__day')?.closest('section')`
  const text = await run(`(${block}?.innerText ?? '').replace(/\\u00A0/g, ' ')`)
  for (const part of ['Каждый день:', '45 мин, без оценки — 1', 'Полить цветы', 'дело на период', 'свободно', '5 ноября 2026', 'напомнить в 09:30', 'напомнить в 11:15', 'в 20:00']) {
    if (!text.includes(part)) problem(`нет «${part}»`)
  }
  // Понедельник — четвёртый день: перенесённый пункт повтора и свой, оба.
  const monday = await run(`document.querySelectorAll('.ahead__day')[3]?.innerText ?? ''`)
  if (monday.split('Полить цветы').length !== 3) problem('в понедельнике «Полить цветы» не двумя строками')
  await pass(name, 'open')
  await touchable(name, '.ahead__day button, .ahead__day a, .ahead__day input, .ahead__daily a')
}

/**
 * Будущий день на «Сегодня» (Р-155) — на записях `aheadScreen`. `day` — понедельник: дела,
 * дело на период, повторы и ежедневные, корм три раза в день; `card` — он же с карточкой
 * дела; `free` — день, когда всё кончилось. Высота под палец — и у стрелок шапки.
 */
async function futureScreen({ name, route, ahead }) {
  const text = async () => run(`document.querySelector('#root').innerText.replace(/\\u00A0/g, ' ')`)
  const expected = {
    day: ['19 октября 2026, пн · через 4 дня', 'К сегодня', 'на период', 'Почта', 'напомнить в 20:00', 'Покормить кошку · 1 из 3', 'Покормить кошку · 3 из 3', '19.10–21.10'],
    card: ['На завтра', 'Убрать из плана', 'Удалить'],
    free: ['2 декабря 2026, ср · через 48 дней', 'К сегодня', 'Свободно'],
  }[ahead]
  if (ahead === 'card') await press('.plan-item__text', 'Собрать отчёт за квартал')
  const seen = await text()
  for (const part of expected) if (!seen.includes(part)) problem(`нет «${part}»`)
  for (const part of ['Учёт времени', 'С прошлых дней', 'Дальше по замыслам', 'Впереди']) if (seen.includes(part)) problem(`лишнее «${part}»`)
  await pass(name, 'open')
  await touchable(name, '.day-nav button, .day-nav input, .day-nav__back, .plan-future .plan-item__row button, .plan-future .plan-item__text, .ahead__add input, .ahead__add button')
  const narrow = await run(`[...document.querySelectorAll('.day-nav .icon-btn')].filter((el) => el.offsetWidth < ${TOUCH}).length`)
  if (narrow > 0) problem(`стрелка уже ${TOUCH} px — ${narrow}`)
}

/** Воскресенье той же недели: обзор ждёт, и вывод уже есть. */
const SHIFTS_NOW = '2026-10-18T19:00:00+03:00'

/**
 * Учёт для «Что изменилось» (Р-122): июль и сентябрь — полные, август пуст;
 * на неделе снимка — новая категория и самая длинная из настоящих, с нормой
 * и временем в две цифры часов: на ней и меряются таблицы.
 */
async function addShiftTime() {
  const updatedAt = '2026-10-15T08:00:00.000Z'
  const long = {
    id: '01SHOTSSTUDY', updatedAt, order: 90, kind: 'useful', group: 'Развитие',
    name: 'Профессиональная переподготовка', norm: { minDays: 5, minMinutes: 750, since: '2026-07-01' },
  }
  const games = { id: '01SHOTSGAMES', updatedAt, order: 91, kind: 'neutral', group: 'Отдых', name: 'Настолки' }
  const time = []
  const fill = (from, to, categoryId, minutes) => {
    for (let day = new Date(`${from}T00:00:00Z`); day <= new Date(`${to}T00:00:00Z`); day.setUTCDate(day.getUTCDate() + 1)) {
      const date = day.toISOString().slice(0, 10)
      time.push({ id: `01SHOTS${categoryId.slice(-5)}${date}`, updatedAt, date, categoryId, minutes })
    }
  }
  fill('2026-07-01', '2026-07-31', long.id, 95)
  fill('2026-09-01', '2026-09-30', long.id, 215)
  fill('2026-10-05', '2026-10-11', long.id, 185)
  fill('2026-10-12', '2026-10-18', long.id, 95)
  fill('2026-09-05', '2026-09-08', games.id, 150)
  fill('2026-10-16', '2026-10-17', games.id, 105)
  await run(`new Promise((done, fail) => {
    const request = indexedDB.open('deluvremya-demo')
    request.onerror = () => fail(request.error)
    request.onsuccess = () => {
      const tx = request.result.transaction(['categories', 'time'], 'readwrite')
      for (const each of ${JSON.stringify([long, games])}) tx.objectStore('categories').put(each)
      for (const each of ${JSON.stringify(time)}) tx.objectStore('time').put(each)
      tx.oncomplete = () => { request.result.close(); done(true) }
      tx.onerror = () => fail(tx.error)
    }
  })`)
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `Date.now = () => ${Date.parse(SHIFTS_NOW)};
    globalThis.Date = new Proxy(Date, {
      construct: (target, args) => (args.length === 0 ? new target(${Date.parse(SHIFTS_NOW)}) : new target(...args)),
    })` })
  await send('Page.reload')
  await sleep(1000)
  await quiet()
}

/** Есть ли слова на экране: заголовки блоков стили рисуют прописными, и регистр не в счёт. */
function shown(text, part) {
  return text.toLowerCase().includes(part.toLowerCase())
}

/** Экран с выводом: слова на месте, таблицы раскрыты — их ширина и меряется. */
async function shiftsScreen({ name, route, shifts }) {
  place = name
  await resize(WIDTHS[1])
  await go('/help')
  await go(route)
  for (const title of ['Таблица', 'Неделя']) {
    await run(`[...document.querySelectorAll('.fold__btn[aria-expanded="false"]')]
      .find((el) => el.textContent.trim() === '${title}')?.click()`)
    await quiet()
  }
  const text = await run(`document.querySelector('#root').innerText.replace(/\\u00A0/g, ' ')`)
  for (const part of shifts) if (!shown(text, part)) problem(`нет «${part}»`)
  // Уже всего таблицам на 320 px — и глазам нужна она.
  await pass(name, 'open', [320])
}

/**
 * Неделя-замер (Р-123): понедельник кладётся прямо в настройки демо-базы, у
 * неполной недели — один свой блок. На «Учёте» раскрыт её блок. Сверх общего
 * замера — высота под палец.
 */
async function measureScreen({ name, route, measure, expect }) {
  place = name
  await resize(WIDTHS[1])
  const block = {
    id: '01SHOTSMEASURE', updatedAt: '2026-10-15T08:00:00.000Z', date: '2026-08-12', categoryId: '01SHOTSSTUDY', minutes: 45,
  }
  await run(`new Promise((done, fail) => {
    const request = indexedDB.open('deluvremya-demo')
    request.onerror = () => fail(request.error)
    request.onsuccess = () => {
      const tx = request.result.transaction(['settings', 'time'], 'readwrite')
      tx.objectStore('settings').put({ key: 'measureWeek', value: { from: ${JSON.stringify(measure)}, last: null } })
      tx.objectStore('time').put(${JSON.stringify(block)})
      tx.oncomplete = () => { request.result.close(); done(true) }
      tx.onerror = () => fail(tx.error)
    }
  })`)
  await go('/help')
  await go(route)
  await run(`[...document.querySelectorAll('.fold__btn[aria-expanded="false"]')]
    .find((el) => el.textContent.trim() === 'Неделя-замер')?.click()`)
  await quiet()
  const text = await run(`document.querySelector('#root').innerText.replace(/\\u00A0/g, ' ')`)
  for (const part of expect) if (!shown(text, part)) problem(`нет «${part}»`)
  await pass(name, 'open', [320])
  const own = route === '/time' ? 'section:has([name=measure-remind])' : 'section:has(> .lead)'
  await touchable(name, `${own} .btn, ${own} .work-toggle, ${own} .feed__row`)
}

/** Телефон — уже стольких пикселей; у́же стольких малые столбики года не бывают. */
const PHONE = 600
const MIN_BARS = 64

/**
 * «Итоги года», когда часов сотни: самая длинная категория — каждый день с января
 * по сентябрь, в июне тринадцать особых дней. Раскрыты все блоки. Сверх общего
 * замера, на телефоне: «особых» — под днями с учётом, столбики — у каждой строки
 * и не у́же положенного.
 */
async function yearScreen({ name, route, yearly }) {
  place = name
  await resize(WIDTHS[1])
  const updatedAt = '2026-10-15T08:00:00.000Z'
  const time = []
  for (const day = new Date('2026-01-01T00:00:00Z'); day < new Date('2026-10-01T00:00:00Z'); day.setUTCDate(day.getUTCDate() + 1)) {
    const date = day.toISOString().slice(0, 10)
    time.push({ id: `01SHOTSYEAR${date}`, updatedAt, date, categoryId: '01SHOTSSTUDY', minutes: date.startsWith('2026-04') ? 409 : 397 })
  }
  // Ровно 204 ч 58 мин в апреле: и часы, и минуты — в самую длинную надпись.
  time.find(({ date }) => date === '2026-04-30').minutes += 28
  const special = { id: '01SHOTSTRIP', updatedAt, from: '2026-06-01', to: '2026-06-13', title: 'Поездка' }
  await run(`new Promise((done, fail) => {
    const request = indexedDB.open('deluvremya-demo')
    request.onerror = () => fail(request.error)
    request.onsuccess = () => {
      const tx = request.result.transaction(['time', 'specials'], 'readwrite')
      for (const each of ${JSON.stringify(time)}) tx.objectStore('time').put(each)
      tx.objectStore('specials').put(${JSON.stringify(special)})
      tx.oncomplete = () => { request.result.close(); done(true) }
      tx.onerror = () => fail(tx.error)
    }
  })`)
  await go('/help')
  await go(route)
  await checkOpened(route)
  await unfoldAll()
  const text = await run(`document.querySelector('#root').innerText.replace(/\\s+/g, ' ')`)
  for (const part of yearly) if (!shown(text, part)) problem(`нет «${part}»`)
  await pass(name, 'all', [320, 390, 1280])
  for (const size of WIDTHS.filter(({ width }) => width < PHONE)) {
    place = `${name}, ${size.width} px`
    await resize(size)
    await quiet()
    const seen = JSON.parse(await run(`JSON.stringify((() => {
      const rows = [...document.querySelectorAll('tr:has(.minibars-cell)')]
      const cell = [...document.querySelectorAll('table.stats td')].find((el) => el.innerText.includes('особых'))
      return {
        bars: rows.length,
        narrow: rows.filter((row) => !(row.querySelector('.minibars')?.getBoundingClientRect().width >= ${MIN_BARS})).length,
        special: cell?.innerText.split('\\n').map((line) => line.trim()) ?? [],
      }
    })())`))
    if (seen.bars === 0 || seen.narrow > 0) problem(`строк со столбиками ${seen.bars}, без них или уже ${MIN_BARS} px — ${seen.narrow}`)
    if (seen.special.join('|') !== '17 из 17|особых 13') problem(`особые дни не второй строкой: «${seen.special.join('|')}»`)
  }
}

async function go(route) {
  await run(`location.hash = ${JSON.stringify(route)}`)
  await quiet()
}

/** Адрес замысла демо — из ссылки на него. */
async function findGoal() {
  place = 'адрес замысла'
  for (const route of GOAL_LINKS_ON) {
    await go(route)
    const href = await run(`document.querySelector('a[href^="#/goal/"]')?.getAttribute('href') ?? null`)
    if (href) return href.slice(1)
  }
  throw new Error(`ссылки на замысел нет ни на одном из экранов: ${GOAL_LINKS_ON.join(', ')}`)
}

/** Открылся ли именно этот экран: незнакомый адрес приложение уводит на главный. */
async function checkOpened(route) {
  const seen = JSON.parse(
    await run(`JSON.stringify({
      hash: location.hash,
      title: document.querySelector('h1')?.innerText.trim() ?? '',
      text: document.querySelector('#root').innerText,
    })`),
  )
  if (seen.hash !== `#${route}`) problem(`экран не открылся: вместо него ${seen.hash}`)
  else if (seen.title === '') problem('экран не открылся: заголовка нет')
  else if (/База не открылась|не прочитались|не найден/.test(seen.text)) problem(`экран открылся с ошибкой: ${seen.title}`)
}

/** Раскрывает все блоки. Внутри раскрытого бывает свёрнутый — поэтому кругами. */
async function unfoldAll() {
  for (let round = 0; round < 6; round++) {
    const closed = await run(`(() => {
      const buttons = [...document.querySelectorAll('.fold__btn[aria-expanded="false"]')]
      buttons.forEach((el) => el.click())
      return buttons.length
    })()`)
    if (closed === 0) return
    await quiet()
  }
  problem('не все блоки раскрылись')
}

/**
 * Замер на странице. Край — ширина, которую задали окну, а не `innerWidth`:
 * на телефоне вылезшая вёрстка раздвигает и его. Из вложенных нарушителей
 * остаётся самый глубокий — его текст и говорит, что вылезло; у таблицы —
 * она сама, шапкой.
 */
const measure = (width) => `(() => {
  const EDGE = ${JSON.stringify(EDGE)}
  const LABEL = ${JSON.stringify(LABEL)}
  const width = ${width}
  const found = []
  const words = (el) => {
    const text = (el.innerText ?? el.textContent ?? '').replace(/\\s+/g, ' ').trim()
      || el.getAttribute('aria-label') || el.getAttribute('name') || ''
    const name = el.tagName.toLowerCase() + [...el.classList].map((each) => '.' + each).join('')
    return text ? text.slice(0, 60) : name
  }
  // Прокрутка вбок внутри блока — намеренная, это не нарушение.
  const scrolls = (el) => ['auto', 'scroll'].includes(getComputedStyle(el).overflowX)
  const insideScroll = (el) => {
    for (let up = el.parentElement; up && up !== document.body; up = up.parentElement) if (scrolls(up)) return true
    return false
  }
  const ownText = (el) => [...el.childNodes].some((node) => node.nodeType === 3 && node.data.trim() !== '')

  const scroll = Math.ceil(document.documentElement.scrollWidth - width)
  if (scroll > 0) found.push({ kind: ${JSON.stringify(SCROLL)}, text: 'страница', px: scroll })

  const outside = new Map()
  for (const el of document.querySelectorAll('#root *')) {
    const rect = el.getBoundingClientRect()
    if (rect.width <= 1 || rect.height <= 1) continue
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue

    const out = Math.max(-rect.left, rect.right - width)
    if (out > 0.5 && !insideScroll(el)) outside.set(el, Math.ceil(out))

    // Кнопки, чипы, ссылки, подписи — и любой блок со своим текстом. У строчных clientWidth — ноль.
    if (el.clientWidth > 0 && el.scrollWidth > el.clientWidth && !scrolls(el)
      && (el.matches('button, a, label, legend, .chip, .btn, .tab') || ownText(el))) {
      found.push({ kind: LABEL, text: words(el), px: el.scrollWidth - el.clientWidth })
    }
  }
  // Вылезла таблица — это одно нарушение, а не по строке на каждую её ячейку.
  const tableOf = (el) => {
    const table = el.parentElement.closest('table')
    return table && outside.has(table) ? table : null
  }
  const parents = new Set([...outside.keys()].filter((el) => !tableOf(el)).map((el) => el.parentElement))
  for (const [el, px] of outside) if (!parents.has(el) && !tableOf(el)) found.push({ kind: EDGE, text: words(el), px })
  return JSON.stringify(found)
})()`

/** Снимок всей страницы: окно поднимается до её высоты, и шапка с вкладками встают по краям. */
async function shoot(size, file) {
  let height = size.height
  // Вторым кругом — на случай, если от высокого окна страница стала выше.
  for (let round = 0; round < 2; round++) {
    const full = await run('document.documentElement.scrollHeight')
    if (full <= height) break
    height = full
    await resize({ ...size, height })
    await quiet()
  }
  await run('window.scrollTo(0, 0)')
  // Вёрстка вылезла вбок — телефон растягивает окно под неё и вширь, и ввысь:
  // нижняя панель уезжает вниз во столько же раз, и снимок тянется до неё.
  const wide = await run('document.documentElement.scrollWidth')
  height = Math.ceil(height * Math.max(1, wide / size.width))
  const { data } = await send('Page.captureScreenshot', {
    format: 'png',
    captureBeyondViewport: true,
    clip: { x: 0, y: 0, width: size.width, height, scale: 1 },
  })
  writeFileSync(join(OUT, file), Buffer.from(data, 'base64'))
}

/** Найденное: экран, вид, ширина, что не так, текст, на сколько. */
const violations = []
let shots = 0

/** Замер экрана на всех ширинах и снимки там, где они нужны; `also` — ширины снимков сверх обычных. */
async function pass(name, view, also = []) {
  for (const size of WIDTHS) {
    place = `${name}, ${view}, ${size.width} px`
    await resize(size)
    await quiet()
    for (const each of JSON.parse(await run(measure(size.width)))) {
      violations.push({ name, view, width: size.width, ...each })
    }
    if (size.shot.includes(view) || also.includes(size.width)) {
      await shoot(size, `${name}-${view}-${size.width}.png`)
      shots += 1
    }
  }
}

/**
 * Сначала все экраны как открылись, потом — раскрытые: что раскрыто, помнит
 * устройство, и блок, общий для двух экранов, раскрылся бы на втором сам.
 */
async function scenario(url) {
  await send('Runtime.enable')
  await send('Page.enable')
  await send('Network.enable')
  await send('Emulation.setTimezoneOverride', { timezoneId: TIMEZONE })
  await send('Emulation.setLocaleOverride', { locale: 'ru-RU' })
  await send('Emulation.setScrollbarsHidden', { hidden: true })
  await send('Emulation.setEmulatedMedia', {
    features: [
      { name: 'prefers-color-scheme', value: 'light' },
      { name: 'prefers-reduced-motion', value: 'reduce' },
    ],
  })
  await send('Page.addScriptToEvaluateOnNewDocument', { source: FROZEN_CLOCK })
  await resize(WIDTHS[1])

  for (const each of chosen) {
    if (each.remindOnly) await remindOnlyScreen(url, each)
    else if (each.bell) await bellScreen(url, each.name)
    else if (each.tellAi) await tellAiScreen(url, each)
  }
  await resize(WIDTHS[1])

  await enterDemo(url)
  await addRepeats()
  const goal = chosen.some(({ route, goalState, listState, place }) => route === null && !goalState && !listState && !place) ? await findGoal() : null

  for (const view of VIEWS) {
    for (const { name, route, bell, tellAi, fold, work, done, draft, held, heldMain, edited, card, past, stuck, planGoal, previous, remind, timed, steps, goalState, listState, place: placed, batch, shelves, donePeriod, ahead, shifts, yearly, measure } of chosen) {
      if (bell || tellAi || work || done || draft || held || heldMain || edited || card || past || stuck || planGoal || previous || remind || timed || steps || goalState || listState || placed || batch || shelves || donePeriod || ahead || shifts || yearly ||measure !== undefined || (fold && view === 'all')) continue
      place = `${name}, ${view}`
      await resize(WIDTHS[1])
      await go(route ?? goal)
      await checkOpened(route ?? goal)
      if (fold) {
        await run(`[...document.querySelectorAll('.fold__btn[aria-expanded="false"]')]
          .find((el) => el.textContent.trim() === ${JSON.stringify(fold)}).click()`)
        await quiet()
      }
      if (view === 'all') {
        if (!(await run(`document.querySelector('.fold__btn') !== null`))) continue
        await unfoldAll()
      }
      await pass(name, view)
    }
  }

  for (const each of chosen) if (each.work) await workScreen(each)
  const marks = chosen.filter(({ done }) => done)
  if (marks.length > 0) await addPreviousTime()
  for (const each of marks) await (each.long === undefined ? doneScreen(each) : longScreen(each))
  for (const each of chosen) if (each.draft) await draftScreen(each)
  for (const each of chosen) if (each.held) await heldScreen(each)
  for (const each of chosen) if (each.heldMain) await heldMainScreen(each)
  for (const each of chosen) if (each.edited) await editedScreen(each)
  for (const each of chosen) if (each.card) await cardScreen(each)
  for (const each of chosen) if (each.past) await pastScreen(each)
  for (const each of chosen) if (each.stuck) await stuckScreen(each)
  for (const each of chosen) if (each.planGoal) await planGoalScreen(each)
  for (const each of chosen) if (each.previous) await previousScreen(each)
  for (const each of chosen) if (each.remind) await remindScreen(each)
  for (const each of chosen) if (each.timed) await timedScreen(each)
  for (const each of chosen) if (each.steps) await stepsScreen(each)
  for (const each of chosen) if (each.goalState) await goalScreen(each)
  for (const each of chosen) if (each.listState) await listScreen(each)
  for (const each of chosen) if (each.place) await placeScreen(each)
  for (const each of chosen) if (each.batch) await batchScreen(each)
  for (const each of chosen) if (each.shelves) await shelvesScreen(each)
  for (const each of chosen) if (each.donePeriod) await donePeriodScreen(each)
  for (const each of chosen) if (each.ahead) await aheadScreen(each)
  const shifted = chosen.filter(({ shifts }) => shifts)
  const measured = chosen.filter(({ measure }) => measure !== undefined)
  const years = chosen.filter(({ yearly }) => yearly)
  if (shifted.length + measured.length + years.length > 0) await addShiftTime()
  for (const each of shifted) await shiftsScreen(each)
  for (const each of measured) await measureScreen(each)
  for (const each of years) await yearScreen(each)
}

// ─── Прогон ────────────────────────────────────────────────────────────────

let server
let browser
let profile

try {
  // Прошлые снимки этих экранов убираются: старая картинка хуже отсутствующей.
  mkdirSync(OUT, { recursive: true })
  const stale = new Set(chosen.flatMap(({ name }) => VIEWS.flatMap((view) => WIDTHS.map(({ width }) => `${name}-${view}-${width}.png`))))
  for (const file of readdirSync(OUT)) if (stale.has(file)) rmSync(join(OUT, file))

  const { started, url } = await startServer()
  server = started
  origin = new URL(url).origin
  profile = mkdtempSync(join(tmpdir(), 'deluvremya-shots-'))
  browser = spawn(
    findBrowser(),
    [
      '--headless=new',
      `--remote-debugging-port=${DEBUG_PORT}`,
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--disable-gpu',
      '--lang=ru',
      'about:blank',
    ],
    // Язык полей даты и времени на Linux браузер берёт из окружения, а не из ключа.
    { stdio: 'ignore', env: { ...process.env, LANGUAGE: 'ru' } },
  )
  await connect(await pageSocket())
  await scenario(url)
} catch (failure) {
  problem(failure instanceof Error ? failure.message : String(failure))
} finally {
  socket?.close()
  browser?.kill()
  await server?.close()
}

// Браузер отпускает профиль не мгновенно; не удалилось — это папка во временных.
await sleep(500)
if (profile) {
  try {
    rmSync(profile, { recursive: true, force: true })
  } catch {
    // Останется до следующей уборки временных файлов.
  }
}

// ─── Итог ──────────────────────────────────────────────────────────────────

const covers = (known, { name, view, width, kind, text }) =>
  known.name === name && known.view === view && known.widths.includes(width) && known.kind === kind && known.text === text

const show = ({ name, view, width, kind, text, px }) => `  ${name}, ${view}, ${width} px: ${kind} — «${text}», на ${px} px`

const known = violations.filter((each) => KNOWN.some((entry) => covers(entry, each)))
const fresh = violations.filter((each) => !known.includes(each))
// Известное, которого больше нет: строку в KNOWN пора убрать. Кода выхода не меняет.
const gone = KNOWN.filter(({ name }) => chosen.some((each) => each.name === name)).flatMap((entry) =>
  entry.widths
    .filter((width) => !violations.some((each) => covers({ ...entry, widths: [width] }, each)))
    .map((width) => `  ${entry.name}, ${entry.view}, ${width} px: ${entry.kind} — «${entry.text}»`),
)

console.log(`\nСнимков ${shots} — в shots/, экранов ${chosen.length}, ширины замера: ${WIDTHS.map(({ width }) => width).join(', ')} px`)
if (known.length > 0) console.log(`\nИзвестные нарушения (${known.length}):\n${known.map(show).join('\n')}`)
if (gone.length > 0 && problems.length === 0) {
  console.log(`\nИсправлено — убрать из KNOWN (${gone.length}):\n${gone.join('\n')}`)
}
if (fresh.length > 0) console.log(`\nНовые нарушения (${fresh.length}):\n${fresh.map(show).join('\n')}`)
if (problems.length > 0) console.log(`\nОшибки (${problems.length}):\n${problems.map((text) => `  ${text}`).join('\n')}`)

const bad = fresh.length > 0 || problems.length > 0
console.log(
  bad
    ? `\nСнимки не прошли: новых нарушений ${fresh.length}, ошибок ${problems.length}`
    : `\nСнимки прошли: новых нарушений нет, ошибок нет, известных ${known.length}`,
)
process.exit(bad ? 1 : 0)
