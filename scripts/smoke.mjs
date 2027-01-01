/**
 * Прогон собранного приложения в настоящем браузере.
 *
 * Зачем он есть. Тестов React-экранов в проекте нет и не будет: сломанный
 * экран виден в тот же день, а тесты экранов — самый хрупкий их вид. Но
 * «виден в тот же день» — это день, потраченный на выяснение, вместо минуты
 * до пуша. Этот скрипт закрывает разрыв: он не проверяет вёрстку и не
 * заменяет тесты расчёта, он отвечает на один вопрос — открывается ли
 * приложение и не падает ли оно на обычном пути.
 *
 * Почему не Playwright. Ради одного сценария он тянет свой Chromium
 * и сотню мегабайт в devDependencies. Здесь — уже установленный браузер
 * и протокол отладки поверх WebSocket, встроенного в Node 22+.
 * Ни одной зависимости.
 *
 * Данные не трогает: браузер запускается с пустым временным профилем,
 * и IndexedDB у него свой. На базу в твоём обычном браузере он повлиять
 * не может.
 *
 * Запуск: `npm run smoke`. Собирает сам, поэтому проверяет ровно тот код,
 * который лежит в `src/` сейчас. Падает с ненулевым кодом, если браузер
 * сообщил об ошибке или проверка не сошлась.
 *
 * Сценарии идут частями — несколько браузеров разом (`smoke-parts.mjs`), у
 * каждой части своя база. Состав частей — `PARTS` внизу файла; новый сценарий
 * вписать туда, иначе прогон упадёт. Одна часть: `npm run smoke -- plan`.
 *
 * Обвязка — из «Дневников» как есть (Р-11); сценарий — этого проекта.
 */

import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { build, preview } from 'vite'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { reportPart, runSteps, splitRun } from './smoke-parts.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

/**
 * Копия настоящих данных для прогона экранов:
 * `npm run smoke -- --data <файл>`. Путь — от того места, где набрали
 * команду. Нет ключа — обычный сценарий.
 */
const DATA_AT = process.argv.indexOf('--data')
// Процесс части ключей не видит — путь ему передаётся переменной.
const DATA =
  DATA_AT === -1
    ? (process.env.SMOKE_DATA ?? null)
    : resolve(process.env.INIT_CWD ?? process.cwd(), process.argv[DATA_AT + 1] ?? '')

/**
 * Начала первых строк двух последних записей «Что нового» — из исходника:
 * проверка «копия без прочитанного видит только последнюю» не устаревает
 * с каждой новой записью.
 */
const [PREVIOUS_CHANGE, LATEST_CHANGE] = (() => {
  const source = readFileSync(join(ROOT, 'src/changes.ts'), 'utf8')
  const firsts = source
    .split('lines: [')
    .slice(1)
    .map((block) => /'([^']+)'/.exec(block)?.[1] ?? '')
  return firsts.slice(-2).map((text) => text.slice(0, 40))
})()

/** Адрес собранного приложения. Заполняется, когда поднимется сервер. */
let APP = ''

/**
 * Где искать браузер. Годится любой на Chromium: Chrome, Edge, Chromium.
 * Свой путь задаётся переменной CHROME_PATH.
 */
const BROWSERS = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
]

const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

/** Отладочный вывод: `SMOKE_DEBUG=1 npm run smoke`. Без переменной молчит. */
const debug = (text) => {
  if (process.env.SMOKE_DEBUG) console.log(`[debug] ${text}`)
}

// ─── Запуск ────────────────────────────────────────────────────────────────

function findBrowser() {
  const found = BROWSERS.find((path) => path && existsSync(path))
  if (!found) {
    throw new Error(
      'Браузер на Chromium не найден. Укажите путь в переменной CHROME_PATH.',
    )
  }
  return found
}

/**
 * Поднимает просмотр собранного приложения.
 *
 * Через API Vite, а не отдельным процессом `npm run preview`: на Windows
 * Node не запускает `.cmd` без оболочки, а с оболочкой ругается на
 * аргументы. Заодно адрес берётся у самого сервера — вместе с `base`
 * из vite.config.ts, и держать его копию здесь не нужно.
 */
async function startServer() {
  // Порт — любой свободный: части идут разом, и рядом может идти другой прогон.
  const server = await preview({ root: ROOT, preview: { port: 0 } })
  const url = server.resolvedUrls?.local?.[0]
  if (!url) {
    await server.close()
    throw new Error('Сервер просмотра не назвал адрес')
  }

  APP = url
  return server
}

/** Адрес вкладки в протоколе отладки. Порт браузер выбирает сам и пишет в профиль. */
async function pageSocket() {
  for (let i = 0; i < 120; i++) {
    try {
      const port = readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]
      const tabs = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json())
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

/** Ошибки, о которых сообщил сам браузер. Любая из них валит прогон. */
const problems = []

/** Проверки сценария: что должно было оказаться на экране. */
const checks = []

function check(what, passed, seen = '') {
  checks.push({ what, passed, seen })
}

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

    // Запрос страницы к GitHub — отвечает подставной репозиторий прогона.
    if (message.method === 'Fetch.requestPaused') {
      void onGitHub(message.params)
      return
    }

    if (message.method === 'Runtime.exceptionThrown') {
      const details = message.params.exceptionDetails
      problems.push(details.exception?.description ?? details.text)
    }

    if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
      problems.push(message.params.args.map((arg) => arg.value ?? arg.description).join(' '))
    }
  }

  return new Promise((done, fail) => {
    socket.onopen = done
    socket.onerror = fail
  })
}

function send(method, params = {}) {
  const id = ++seq
  return new Promise((done) => {
    waiting.set(id, (message) => done(message.result))
    socket.send(JSON.stringify({ id, method, params }))
  })
}

/**
 * Выполняет выражение на странице.
 *
 * Исключение здесь — тоже ошибка прогона: если сценарий не нашёл кнопку,
 * значит экран не тот, каким его считали.
 */
async function run(expression) {
  const result = await send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  })
  if (result.exceptionDetails) {
    problems.push(result.exceptionDetails.exception?.description ?? 'ошибка в сценарии')
    return null
  }
  return result.result.value
}

/**
 * Помощники, доступные внутри каждого шага сценария.
 *
 * `set` пишет в поле так, как это делает человек: React слушает не
 * присваивание `value`, а событие с нативного сеттера. `blur` через
 * focusout по той же причине — обычный blur не всплывает, и onBlur
 * его не увидит.
 */
const HELPERS = `
  const set = (el, value) => {
    const setter = Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value').set
    setter.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }
  const blur = (el) => {
    el.blur()
    el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
  }
  const byText = (tag, label) =>
    [...document.querySelectorAll(tag)].find((el) => el.textContent.trim() === label)
  const startsWith = (tag, prefix) =>
    [...document.querySelectorAll(tag)].find((el) => el.textContent.trim().startsWith(prefix))
  // Кнопка учёта: на ней одни минуты, название категории — в aria-label.
  const preset = (label) =>
    [...document.querySelectorAll('button.preset')].find((el) => el.getAttribute('aria-label') === label)
`

const act = (body) => run(`(() => {${HELPERS}\n${body}\n})()`)

/** Текст всего экрана. По нему и делаются проверки. */
const screen = () => run('document.querySelector("#root")?.innerText ?? ""')

/**
 * Есть ли на экране такой текст.
 *
 * Сравнение без учёта регистра и неразрывных пробелов. Заголовки блоков
 * рисуются капителью средствами CSS, и `innerText` отдаёт их прописными;
 * суммы пишутся с неразрывным пробелом между разрядами. Ни то ни другое
 * к смыслу проверки отношения не имеет, а ловушка тут злая: проверка вида
 * «этого текста больше нет» проходит ложно просто потому, что регистр
 * оказался другим.
 */
function has(text, needle) {
  const flat = (value) => value.replace(/\u00A0/g, ' ').toLowerCase()
  return flat(text).includes(flat(needle))
}

/** Переход по хеш-роутингу с ожиданием перерисовки. */
async function go(hash) {
  await run(`location.hash = ${JSON.stringify(hash)}`)
  await sleep(700)
}

/** Пункт меню «⋯» в шапке «Сегодня» (Р-156). */
async function menu(name) {
  await act(`document.querySelector('.topbar__more')?.click()`)
  await waitFor(`document.querySelector('.topbar__item')`, 5000)
  await act(`;[...document.querySelectorAll('.topbar__item')].find((el) => el.textContent.trim().startsWith(${JSON.stringify(name)}))?.click()`)
}

/** Разворачивает блок по заголовку, если он свёрнут. */
async function unfold(title) {
  await act(`
    const button = [...document.querySelectorAll('.fold__btn')]
      .find((el) => el.textContent.trim() === ${JSON.stringify(title)})
    if (button?.getAttribute('aria-expanded') === 'false') button.click()
  `)
  await sleep(400)
}

/** Сколько ждать появления проверяемого, мс. Дольше — проверка сама скажет, что не дождалась. */
const WAIT_LIMIT = 15000

/** Условие на странице: на экране есть такой текст (сравнение — как у `has`). */
const hasOnPage = (needle) =>
  `(document.querySelector('#root')?.innerText ?? '').replace(/ /g, ' ').toLowerCase()` +
  `.includes(${JSON.stringify(needle.replace(/ /g, ' ').toLowerCase())})`

/**
 * Вычисляет выражение на странице, не считая сбой ошибкой прогона: пока
 * страница загружается заново, у неё на миг нет контекста, и это ожидаемо.
 */
async function probe(expression) {
  try {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true })
    return result?.exceptionDetails ? null : (result?.result?.value ?? null)
  } catch {
    return null
  }
}

/**
 * Ждёт, пока выражение на странице станет истинным, но не дольше предела.
 * Возвращает, дождались ли: проверка после него сама сообщит о неудаче
 * с причиной, а прогон не повиснет и не упадёт на ровном месте.
 */
async function waitFor(expression, limit = WAIT_LIMIT) {
  const until = Date.now() + limit
  while (Date.now() < until) {
    if (await probe(`Boolean(${expression})`)) return true
    await sleep(100)
  }
  return false
}

/**
 * Ждёт, пока заново загруженная страница нарисует экран.
 *
 * Фиксированная пауза падала на медленных серверах: приветствие приходило
 * позже неё. Теперь ждём новую страницу (метка старой пропала), непустой
 * экран и — если известно, что именно проверят, — само это. Когда
 * проверяется отсутствие чего-то, ждать нечего, и тогда экран должен
 * постоять неизменным: иначе «приветствия нет» прошло бы, не дав ему
 * появиться.
 *
 * @param ready Выражение на странице — что должно появиться. Без него — тишина экрана.
 */
async function settle(ready) {
  if (!(await waitFor('!window.__smokeOld && document.querySelector("#root")?.innerText'))) return false
  if (ready) return waitFor(ready)

  const quiet = 600
  let last = null
  let since = Date.now()
  const until = Date.now() + WAIT_LIMIT
  while (Date.now() < until) {
    const text = await probe('document.querySelector("#root")?.innerText ?? ""')
    if (text !== last) {
      last = text
      since = Date.now()
    } else if (Date.now() - since >= quiet) {
      return true
    }
    await sleep(100)
  }
  return false
}

/** Загружает страницу заново и ждёт её экран; `ready` — как у `settle`. */
async function reload(ready) {
  await probe('window.__smokeOld = true')
  await send('Page.reload')
  await settle(ready)
}

/**
 * Полная загрузка страницы по адресу — как её открывает Android из
 * «Поделиться» или ярлыка. Адрес должен отличаться от текущего не только
 * хешем: иначе браузер сменит хеш без загрузки, и приём проверен не будет.
 * `ready` — как у `settle`.
 */
async function open(url, ready) {
  await probe('window.__smokeOld = true')
  await send('Page.navigate', { url })
  await settle(ready)
}

/** Сеть вкл/выкл — для проверки работы из кеша service worker. */
async function offline(on) {
  await send('Network.enable')
  await send('Network.emulateNetworkConditions', {
    offline: on,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1,
  })
}

/** Значение поля захвата во входящих. Null — поля на экране нет. */
const captureField = () => run(`document.querySelector('textarea[name=text]')?.value ?? null`)

// ─── Подставной GitHub ─────────────────────────────────────────────────────

/**
 * Репозиторий данных в памяти прогона (Этап 2). Запросы страницы
 * к api.github.com перехватываются протоколом отладки и обслуживаются
 * здесь: сеть не нужна, настоящий репозиторий не трогается.
 *
 * Отвечает теми кодами, что GitHub: 409 «Git Repository is empty» у пустого
 * репозитория — ровно на нём споткнулась первая интеграция «Дневников»,
 * 422 на сдвиг ветки не с головы, 401 на чужой токен. Отпечаток файла —
 * настоящий git blob sha: по нему приложение решает, что скачивать
 * и что отправлять.
 */
const GOOD_TOKEN = 'github_pat_smoke'
const REPO = 'me/deluvremya-data'
const TOKEN_EXPIRES = '2027-09-01 12:00:00 +0300'

const github = {
  /** Голова ветки main. Null — в репозитории ни одного коммита. */
  head: null,
  /** sha коммита → { tree, parent, message } */
  commits: new Map(),
  /** sha дерева → Map путь → sha файла */
  trees: new Map(),
  /** sha файла → содержимое */
  blobs: new Map(),
  /** Токен не принимается — 401 на всё. */
  reject: false,
  /** Связи нет — запрос обрывается, как без сети. */
  down: false,
  seq: 0,
}

function blobSha(content) {
  const body = Buffer.from(content, 'utf8')
  return createHash('sha1').update(Buffer.concat([Buffer.from(`blob ${body.length}\0`), body])).digest('hex')
}

function nextSha(kind) {
  github.seq += 1
  return createHash('sha1').update(`${kind}:${github.seq}`).digest('hex')
}

function putBlob(content) {
  const sha = blobSha(content)
  github.blobs.set(sha, content)
  return sha
}

function putTree(files) {
  const sha = nextSha('tree')
  github.trees.set(sha, files)
  return sha
}

function putCommit(tree, parent, message) {
  const sha = nextSha('commit')
  github.commits.set(sha, { tree, parent, message })
  return sha
}

/** Файлы дерева — по sha дерева или коммита: GitHub принимает оба. */
function filesAt(sha) {
  return github.trees.get(sha) ?? github.trees.get(github.commits.get(sha)?.tree) ?? new Map()
}

/** Файлы на голове ветки: путь → содержимое. */
function repoFiles() {
  return Object.fromEntries([...filesAt(github.head)].map(([path, sha]) => [path, github.blobs.get(sha)]))
}

/** Записи файла на голове ветки. Нет файла — пусто, не JSON — null. */
function repoRecords(path) {
  try {
    return JSON.parse(repoFiles()[path] ?? '[]')
  } catch {
    return null
  }
}

function commitCount() {
  let count = 0
  for (let sha = github.head; sha; sha = github.commits.get(sha)?.parent ?? null) count += 1
  return count
}

/** Коммит «с другого устройства» — прямо в ветку, мимо приложения. */
function commitFromOtherDevice(changes) {
  const files = new Map(filesAt(github.head))
  for (const [path, records] of Object.entries(changes)) {
    files.set(path, putBlob(`${JSON.stringify(records, null, 2)}\n`))
  }
  github.head = putCommit(putTree(files), github.head, 'Другое устройство')
}

/** Ответ на запрос приложения: { status, body }. */
function answer(request, text) {
  const auth = Object.entries(request.headers).find(([name]) => name.toLowerCase() === 'authorization')?.[1]
  if (github.reject || auth !== `Bearer ${GOOD_TOKEN}`) return { status: 401, body: { message: 'Bad credentials' } }

  const method = request.method
  const path = new URL(request.url).pathname.replace(/^\/repos\/[^/]+\/[^/]+/, '')
  const data = text ? JSON.parse(text) : {}
  let match

  if (method === 'GET' && path === '') {
    return {
      status: 200,
      body: { full_name: REPO, private: true, default_branch: 'main', permissions: { push: true } },
    }
  }

  if (method === 'GET' && path === '/git/ref/heads/main') {
    return github.head
      ? { status: 200, body: { object: { sha: github.head } } }
      : { status: 409, body: { message: 'Git Repository is empty.' } }
  }

  if (method === 'PUT' && path.startsWith('/contents/')) {
    if (github.head) return { status: 422, body: { message: 'Invalid request. "sha" wasn\'t supplied.' } }
    const file = decodeURIComponent(path.slice('/contents/'.length))
    const content = Buffer.from(data.content, 'base64').toString('utf8')
    github.head = putCommit(putTree(new Map([[file, putBlob(content)]])), null, data.message)
    return { status: 201, body: { commit: { sha: github.head } } }
  }

  if (method === 'GET' && (match = /^\/git\/trees\/(\w+)$/.exec(path))) {
    const files = filesAt(match[1])
    // Как у GitHub: с recursive=1 в дереве и каталоги — приложение их отбрасывает.
    const dirs = [...new Set([...files.keys()].filter((each) => each.includes('/')).map((each) => each.split('/')[0]))]
    return {
      status: 200,
      body: {
        tree: [
          ...dirs.map((dir) => ({ path: dir, sha: nextSha('dir'), type: 'tree' })),
          ...[...files].map(([file, sha]) => ({ path: file, sha, type: 'blob' })),
        ],
        truncated: false,
      },
    }
  }

  if (method === 'GET' && (match = /^\/git\/blobs\/(\w+)$/.exec(path))) {
    const content = github.blobs.get(match[1])
    return content === undefined
      ? { status: 404, body: { message: 'Not Found' } }
      : { status: 200, body: { content: Buffer.from(content, 'utf8').toString('base64'), encoding: 'base64' } }
  }

  if (method === 'POST' && path === '/git/trees') {
    const files = new Map(filesAt(data.base_tree))
    for (const entry of data.tree) files.set(entry.path, putBlob(entry.content))
    return { status: 201, body: { sha: putTree(files) } }
  }

  if (method === 'POST' && path === '/git/commits') {
    return { status: 201, body: { sha: putCommit(data.tree, data.parents[0] ?? null, data.message) } }
  }

  if (method === 'PATCH' && path === '/git/refs/heads/main') {
    const commit = github.commits.get(data.sha)
    if (!commit || commit.parent !== github.head) {
      return { status: 422, body: { message: 'Update is not a fast forward' } }
    }
    github.head = data.sha
    return { status: 200, body: { object: { sha: data.sha } } }
  }

  return { status: 404, body: { message: `Подставной GitHub не знает ${method} ${path}` } }
}

const CORS = [
  { name: 'Access-Control-Allow-Origin', value: '*' },
  { name: 'Access-Control-Expose-Headers', value: 'github-authentication-token-expiration' },
]

/**
 * Перехваченный запрос. Отвечает всегда: запрос без ответа повис бы,
 * и прогон ждал бы его молча.
 */
/** Сколько запросов к GitHub перехвачено: демо не должно сделать ни одного (Я-44 «FamilyCore»). */
let githubHits = 0

async function onGitHub({ requestId, request }) {
  githubHits++
  debug(`перехвачен ${request.method} ${request.url}`)
  if (github.down) {
    await send('Fetch.failRequest', { requestId, errorReason: 'InternetDisconnected' })
    return
  }

  if (request.method === 'OPTIONS') {
    await send('Fetch.fulfillRequest', {
      requestId,
      responseCode: 204,
      responseHeaders: [
        ...CORS,
        { name: 'Access-Control-Allow-Methods', value: 'GET, POST, PATCH, PUT' },
        { name: 'Access-Control-Allow-Headers', value: 'Authorization, Content-Type, Accept, X-GitHub-Api-Version' },
      ],
    })
    return
  }

  let reply
  let text = ''
  try {
    text =
      request.postData ??
      (request.postDataEntries ?? []).map((entry) => Buffer.from(entry.bytes ?? '', 'base64').toString('utf8')).join('')
    reply = answer(request, text)
  } catch (failure) {
    reply = { status: 500, body: { message: `Подставной GitHub упал: ${failure}` } }
  }
  debug(`github ${request.method} ${request.url} → ${reply.status}; тело ${text.length}, hasPostData ${request.hasPostData}`)

  await send('Fetch.fulfillRequest', {
    requestId,
    responseCode: reply.status,
    responseHeaders: [
      ...CORS,
      { name: 'Content-Type', value: 'application/json; charset=utf-8' },
      { name: 'github-authentication-token-expiration', value: TOKEN_EXPIRES },
    ],
    body: Buffer.from(JSON.stringify(reply.body), 'utf8').toString('base64'),
  })
}

/** Месяц `ГГГГ-ММ` по часам этого компьютера — как `today()` в приложении. */
function localMonth() {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
}

// ─── Сценарий ──────────────────────────────────────────────────────────────

/**
 * Обычный путь человека на каркасе Этапа 0: поставить, записать мысль,
 * поделиться ссылкой, открыть ярлык, забрать копию, вернуть её, открыть
 * без сети.
 */
async function scenario() {
  await send('Runtime.enable')
  await send('Page.enable')
  // Скачанное — во временный профиль, который удаляется после прогона.
  // Без этого безголовый Chrome клал выгрузку в «Загрузки» человека.
  await send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: profile })

  // ─ Манифест и base (Р-06). Главный тихий риск каркаса: сборка зелёная,
  // страница белая. Проверяется собранное, а не исходник.
  const base = new URL(APP).pathname
  check('приложение отдаётся по /DeluVremya/', base === '/DeluVremya/', APP)

  const manifest = await fetch(new URL('manifest.webmanifest', APP)).then((r) => r.json())
  const shortcutIcons = (manifest.shortcuts ?? []).flatMap((each) => each.icons ?? [])
  const paths = [
    manifest.id,
    manifest.start_url,
    manifest.scope,
    manifest.share_target?.action,
    ...manifest.icons.map((icon) => icon.src),
    ...(manifest.shortcuts ?? []).map((each) => each.url),
    ...shortcutIcons.map((icon) => icon.src),
  ]
  const outside = paths.filter((path) => typeof path !== 'string' || !path.startsWith(base))
  check(
    'в манифесте id, start_url, scope, иконки, share и ярлыки — под /DeluVremya/',
    outside.length === 0,
    outside.join(', '),
  )

  const icons = [...new Set([...manifest.icons, ...shortcutIcons].map((icon) => icon.src))]
  const served = await Promise.all(
    icons.map((src) => fetch(new URL(src, APP)).then((r) => `${src} ${r.status}`)),
  )
  check('иконки манифеста отдаются', served.every((each) => each.endsWith(' 200')), served.join('; '))

  const share = manifest.share_target
  check(
    'share_target — GET на корень с title, text, url — Р-16',
    share?.method === 'GET' &&
      share.action === base &&
      share.params?.title === 'title' &&
      share.params?.text === 'text' &&
      share.params?.url === 'url',
    JSON.stringify(share),
  )
  check(
    'ярлыки «Записать», «План дня», «Учесть время» — Р-09',
    (manifest.shortcuts ?? []).map((each) => each.name).join(', ') === 'Записать, План дня, Учесть время',
    (manifest.shortcuts ?? []).map((each) => `${each.name} ${each.url}`).join('; '),
  )

  // ─ Первый запуск: приветствие; «Понятно» убирает его насовсем.
  await open(APP, hasOnPage('С чего начать'))
  const start = await screen()
  check('главный экран открылся', has(start, 'Сегодня'), start.replace(/\s+/g, ' ').slice(0, 80))
  check(
    'на пустой базе — приветствие с установкой',
    has(start, 'С чего начать') && has(start, 'Установка'),
    start.replace(/\s+/g, ' ').slice(0, 160),
  )
  check(
    'приветствие зовёт в справку и не обещает обзор «следующими обновлениями» — Р-64',
    has(start, 'справка') && !has(start, 'появится следующими'),
    line(start, 'Обзор недели'),
  )
  check(
    'на пустой базе без токена — предложение демо — Я-45 «FamilyCore»',
    has(start, 'Посмотреть на демо-данных?') && has(start, 'Открыть демо'),
    line(start, 'демо'),
  )
  const bare = await run(`[...document.querySelectorAll('.goal-step, .plan-sources')].length + ' ' + document.querySelectorAll('.quick input').length`)
  check('на пустой базе — ни «Дальше по замыслам», ни чипов, только «Записать» — Р-140', bare === '0 1', bare)
  await act(`byText('button', 'Понятно')?.click()`)
  await sleep(400)
  await reload()
  check('«Понятно» убирает приветствие и после перезапуска', !has(await screen(), 'С чего начать'))
  await act(`byText('button', 'Нет, начну своё')?.click()`)
  await sleep(400)
  await reload()
  check('«Нет, начну своё» — предложение демо больше не показывается — Я-45 «FamilyCore»', !has(await screen(), 'Посмотреть на демо-данных?'))

  // ─ Входящие руками: одно поле и кнопка (Р-09).
  await go('/inbox')
  await act(`
    set(document.querySelector('textarea[name=text]'), 'Купить фильтр для воды');
    byText('button', 'Записать')?.click();
  `)
  await sleep(700)
  const typed = await screen()
  check(
    'запись одним полем и кнопкой, вид не тронут — дело — Р-09, Р-13',
    has(typed, 'Записано: дело') && has(typed, 'Купить фильтр для воды') && has(typed, '1 запись'),
    `${line(typed, 'Записано')}; ${line(typed, 'запис')}`,
  )

  // ─ «Поделиться» (Р-16): Android открывает корень с параметрами.
  const title = 'Статья про сон'
  const link = 'https://example.com/son?a=1&b=2'
  await open(`${APP}?title=${encodeURIComponent(title)}&text=${encodeURIComponent(link)}`, `document.querySelector('textarea[name=text]')?.value`)
  const landed = await run(`({
    hash: location.hash,
    search: location.search,
    value: document.querySelector('textarea[name=text]')?.value ?? null,
  })`)
  check(
    'поделились — открылись входящие, заголовок и ссылка подставлены — Р-16',
    landed?.value === `${title}\n${link}` && String(landed?.hash).startsWith('#/inbox'),
    JSON.stringify(landed),
  )
  check('строка адреса очищена от ?title и ?text', landed?.search === '', `search «${landed?.search}»`)

  await act(`byText('button', 'Записать')?.click()`)
  await sleep(700)
  const afterShare = await screen()
  const hashAfter = await run('location.hash')
  check(
    'расшаренное записалось, ?shared из адреса ушёл',
    has(afterShare, 'example.com/son') && has(afterShare, '2 записи') && hashAfter === '#/inbox',
    `${line(afterShare, 'записи')}; хеш ${hashAfter}`,
  )
  await reload()
  const refilled = await captureField()
  check('после перезагрузки поле пустое — второй раз не принято', refilled === '', `в поле «${refilled}»`)

  // ─ Ярлыки: адрес с ?go=, а не с # (Р-16).
  await open(`${APP}?go=inbox`, `document.activeElement?.getAttribute('name') === 'text'`)
  const inboxHash = await run('location.hash')
  const focused = await run(`document.activeElement?.getAttribute('name') ?? ''`)
  check(
    'ярлык «Записать» открывает заметки с курсором в поле, ?write из адреса ушёл',
    inboxHash === '#/inbox' && focused === 'text',
    `хеш ${inboxHash}; в фокусе «${focused}»`,
  )
  await open(`${APP}?go=time`, hasOnPage('Окно дня'))
  const timeHash = await run('location.hash')
  check(
    'ярлык «Учесть время» открывает экран времени — Р-16',
    timeHash === '#/time' && has(await screen(), 'Окно дня'),
    `хеш ${timeHash}`,
  )
  await open(`${APP}?go=nowhere`, hasOnPage('Сегодня'))
  const unknownHash = await run('location.hash')
  check(
    'ярлык на незнакомый экран открывает главный, а не пустоту',
    unknownHash === '#/' && has(await screen(), 'Сегодня'),
    `хеш ${unknownHash}`,
  )

  // ─ Категории (Этап 1, п. 1): стартовый набор заводится сам и правится.
  await go('/time/categories')
  const starter = await screen()
  check(
    'стартовые категории заведены сами, с кнопками',
    has(starter, 'Чтение') && has(starter, 'Прочее') && has(starter, '+30'),
    starter.replace(/\s+/g, ' ').slice(0, 160),
  )

  await act(`
    set(document.querySelector('input[name=category]'), 'Покер');
    byText('button', 'Добавить')?.click();
  `)
  await sleep(700)
  const added = await screen()
  check(
    'новая категория встаёт в конец списка',
    has(added, 'Покер') && added.indexOf('Покер') > added.indexOf('Прочее'),
    line(added, 'Покер'),
  )

  await act(`
    set(document.querySelector('input[name=category]'), ' покер ');
    byText('button', 'Добавить')?.click();
  `)
  await sleep(500)
  check('двойник названия не заводится', has(await screen(), 'Такая категория уже есть'))

  await act(`byText('button', 'Покер')?.click()`)
  await sleep(400)
  await act(`
    set(document.querySelector('input[name=minutes]'), '45');
    byText('button', 'Добавить кнопку')?.click();
  `)
  await sleep(700)
  await act(`document.querySelector('[aria-label="Покер — выше"]')?.click()`)
  await sleep(700)
  const moved = await screen()
  check(
    'у категории своя кнопка, сдвиг вверх меняет порядок',
    has(moved, '+45') && moved.indexOf('Покер') < moved.indexOf('Прочее'),
    line(moved, 'Покер'),
  )

  await act(`byText('button', 'В архив')?.click()`)
  await sleep(700)
  const archived = await screen()
  check(
    'категория уходит в архив, из списка пропадает',
    !has(archived, 'Покер') && has(archived, 'Архив'),
    line(archived, 'Архив'),
  )

  // Для фоновой ниже: своя, а не из набора — её удаляют переносом.
  await act(`
    set(document.querySelector('input[name=category]'), 'Подкаст');
    byText('button', 'Добавить')?.click();
  `)
  await sleep(700)

  // ─ Кнопки строкой на категорию: название раз, на кнопках минуты; сверх двух — по «ещё».
  await act(`byText('button', 'Чтение')?.click()`)
  await sleep(400)
  await act(`
    set(document.querySelector('input[name=minutes]'), '90');
    byText('button', 'Добавить кнопку')?.click();
  `)
  await sleep(700)
  await go('/time')
  const readingPresets = async () =>
    JSON.parse(
      await run(`JSON.stringify([...document.querySelectorAll('button.preset')]
        .map((el) => el.getAttribute('aria-label') ?? '').filter((label) => label.startsWith('Чтение ')))`),
    ).join(', ')
  const readingLine = await run(`[...document.querySelectorAll('.preset-line')]
    .find((el) => el.querySelector('.preset-line__name > span')?.textContent === 'Чтение')?.innerText ?? ''`)
  const foldedLine = await readingPresets()
  await act(`document.querySelector('[aria-label="Чтение: ещё 1"]')?.click()`)
  await sleep(400)
  const openLine = await readingPresets()
  await act(`document.querySelector('[aria-label="Чтение: свернуть"]')?.click()`)
  await sleep(400)
  const refoldedLine = await readingPresets()
  check(
    'кнопки строкой на категорию: на кнопках минуты, сверх двух — по «ещё», повторно сворачивается',
    foldedLine === 'Чтение +30, Чтение +60' &&
      openLine === 'Чтение +30, Чтение +60, Чтение +90' &&
      refoldedLine === foldedLine &&
      has(readingLine, '+30') &&
      !has(readingLine, 'Чтение +'),
    `${foldedLine} → ${openLine} → ${refoldedLine}; строка: ${readingLine.replace(/\s+/g, ' ')}`,
  )
  // Третья кнопка — только для этой проверки: дальше прогон идёт по стартовому набору.
  await go('/time/categories')
  await act(`byText('button', 'Чтение')?.click()`)
  await sleep(400)
  await act(`document.querySelector('[aria-label="Убрать кнопку +90"]')?.click()`)
  await sleep(700)

  // ─ Долгий тап по строке категории — её правка; блок не пишется (#25).
  const editingName = () => run(`document.querySelector('input[name=name]')?.value ?? ''`)
  await go('/time')
  await act(`preset('Чтение +30')?.dispatchEvent(
    new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 }))`)
  await sleep(700)
  const menuHash = await run('location.hash')
  const menuName = await editingName()
  await go('/time')
  await act(`preset('Прогулка +30')?.dispatchEvent(
    new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, isPrimary: true, pointerType: 'touch' }))`)
  await sleep(900)
  await act(`
    const el = preset('Прогулка +30');
    el?.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, pointerId: 1, isPrimary: true, pointerType: 'touch' }));
    el?.click();
  `)
  await sleep(700)
  const holdName = await editingName()
  await go('/time')
  const afterLong = await screen()
  check(
    'долгий тап и правая кнопка по строке категории открывают её карточку, блок не пишется',
    menuHash.startsWith('#/time/categories') &&
      menuName === 'Чтение' &&
      holdName === 'Прогулка' &&
      has(afterLong, 'За день ничего не учтено'),
    `${menuHash} «${menuName}», удержание «${holdName}»; ${line(afterLong, 'учтено')}`,
  )
  await go('/time/categories?c=nope')
  const unknownCategory = await screen()
  check(
    'неизвестная категория в адресе — экран категорий как обычно',
    has(unknownCategory, 'Чтение') && (await editingName()) === '',
    line(unknownCategory, 'Чтение'),
  )

  // ─ Учёт времени (Этап 1, пп. 2 и 5): тап — блок, итог сразу, «Отменить».
  await go('/time')
  await act(`preset('Чтение +30')?.click()`)
  await sleep(700)
  await act(`preset('Чтение +30')?.click()`)
  await sleep(700)
  const tapped = await screen()
  check(
    'два тапа по «Чтение +30» — час чтения, итог сразу — Р-20',
    has(tapped, 'Учтено 1 ч · 2 блока') && has(tapped, 'Отменить'),
    line(tapped, 'Учтено'),
  )

  await act(`byText('button', 'Отменить')?.click()`)
  await sleep(700)
  const undone = await screen()
  check(
    '«Отменить» снимает последний блок',
    has(undone, 'Учтено 30 мин · 1 блок') && !has(undone, 'Отменить'),
    line(undone, 'Учтено'),
  )
  // До начала окна дня неучтённого нет, и строки о нём тоже.
  const beforeWindow = new Date().getHours() < 8
  check(
    'неучтённое — от прошедшей части окна дня — Р-21',
    has(undone, 'Окно дня') && (beforeWindow || has(undone, 'из прошедших')),
    line(undone, 'Неучтено'),
  )

  // ─ «Убрать» — сразу, со строкой «Убрано · Отменить» (Р-109).
  await act(`document.querySelector('[aria-label^="Убрать: Чтение"]')?.click()`)
  await sleep(700)
  const removedBlock = await screen()
  await act(`byText('button', 'Отменить')?.click()`)
  await sleep(700)
  const restoredBlock = await screen()
  check(
    '«Убрать» в строке блока — сразу, «Убрано» и «Отменить»; «Отменить» возвращает блок — Р-109',
    has(removedBlock, 'За день ничего не учтено') &&
      has(removedBlock, 'Убрано: Чтение · 30 мин') &&
      has(removedBlock, 'Отменить') &&
      has(restoredBlock, 'Учтено 30 мин · 1 блок') &&
      !has(restoredBlock, 'Убрано'),
    `${line(removedBlock, 'Убрано')} → ${line(restoredBlock, 'Учтено')}`,
  )

  // В форме блока — та же строка; блок возвращается с заметкой.
  const blockForm = `document.querySelector('.tblock')?.closest('li')?.querySelector('form')`
  await act(`document.querySelector('.tblock__main')?.click()`)
  await sleep(400)
  await act(`
    set(${blockForm}?.querySelector('textarea[name=block-note]'), 'до главы');
    ${blockForm}?.querySelector('button[type=submit]')?.click();
  `)
  await sleep(700)
  await act(`document.querySelector('.tblock__main')?.click()`)
  await sleep(400)
  await act(`${blockForm}?.querySelector('.btn--danger')?.click()`)
  await sleep(700)
  const removedInForm = await screen()
  await act(`byText('button', 'Отменить')?.click()`)
  await sleep(700)
  const restoredInForm = await screen()
  check(
    '«Убрать» в форме блока — та же строка; «Отменить» возвращает блок с заметкой — Р-109',
    has(removedInForm, 'Убрано: Чтение · 30 мин') &&
      has(removedInForm, 'За день ничего не учтено') &&
      has(restoredInForm, 'Учтено 30 мин · 1 блок') &&
      has(restoredInForm, 'до главы'),
    `${line(removedInForm, 'Убрано')} → ${line(restoredInForm, 'Учтено')}`,
  )

  // Отменяется только последнее: после «Убрать» тап по кнопке сменяет строку.
  await act(`document.querySelector('[aria-label^="Убрать: Чтение"]')?.click()`)
  await sleep(700)
  await act(`preset('Чтение +60')?.click()`)
  await sleep(700)
  const afterNext = await screen()
  await act(`byText('button', 'Отменить')?.click()`)
  await sleep(700)
  const lastUndone = await screen()
  check(
    'после «Убрать» новый блок сменяет строку отклика: «Отменить» — про последнее действие — Р-109',
    has(afterNext, 'Записано: Чтение, 1 ч') &&
      !has(afterNext, 'Убрано') &&
      has(lastUndone, 'За день ничего не учтено') &&
      !has(lastUndone, 'Отменить'),
    `${line(afterNext, 'Записано')} → ${line(lastUndone, 'За день')}`,
  )

  // ─ «Очистить день»: все блоки дня одной записью, после подтверждения.
  await act(`preset('Чтение +30')?.click()`)
  await sleep(700)
  await act(`preset('Чтение +60')?.click()`)
  await sleep(700)
  await act(`window.confirm = (text) => { window.__asked = text; return false }; byText('button', 'Очистить день')?.click()`)
  await sleep(500)
  const clearAsked = await run(`window.__asked ?? ''`)
  const kept = await screen()
  await act(`window.confirm = () => true; byText('button', 'Очистить день')?.click()`)
  await sleep(700)
  const clearedDay = await screen()
  check(
    '«Очистить день»: подтверждение называет число блоков, «Отмена» не трогает, «Да» убирает все',
    has(clearAsked, 'Убрать 2 блока за') &&
      has(kept, 'Учтено 1 ч 30 мин · 2 блока') &&
      has(clearedDay, 'За день ничего не учтено') &&
      !has(clearedDay, 'Очистить день'),
    `${clearAsked} | ${line(kept, 'Учтено')} → ${line(clearedDay, 'За день')}`,
  )

  await go('/')
  await act(`preset('Прогулка +30')?.click()`)
  await sleep(700)
  const today = await screen()
  check(
    'кнопки и итог — и на «Сегодня»',
    has(today, 'Учтено 30 мин · 1 блок') && has(today, 'Записано: Прогулка'),
    line(today, 'Учтено'),
  )

  // ─ Таймер (Этап 1, п. 3): настройка устройства, блок — днём начала (Р-18, Р-19).
  await go('/time')
  await act(`byText('button', 'Старт')?.click()`)
  await sleep(700)
  const started = await screen()
  check('таймер запускается и виден идущим', has(started, 'Идёт: Зарядка'), line(started, 'Идёт'))

  await go('/')
  await reload(hasOnPage('Идёт: Зарядка'))
  check('идущий таймер виден на «Сегодня» и переживает перезапуск — Р-18', has(await screen(), 'Идёт: Зарядка'))

  await go('/time')
  await act(`byText('button', 'Стоп')?.click()`)
  await sleep(500)
  // Прогон идёт секунды: минут ноль, и запись отвергается с причиной.
  await act(`byText('button', 'Записать')?.click()`)
  await sleep(500)
  check('меньше минуты не записывается, причина названа', has(await screen(), 'от одной до'))
  // Два касания подряд, до перерисовки: блок должен остаться один (Р-114).
  await act(`
    set(document.querySelector('input[name=timer-minutes]'), '25');
    const write = byText('button', 'Записать');
    write?.click();
    write?.click();
  `)
  await sleep(700)
  const stopped = await screen()
  check(
    'остановленный таймер — блок с поправленными минутами',
    has(stopped, 'Записано: Зарядка, 25 мин') && has(stopped, 'Учтено 55 мин · 2 блока') && !has(stopped, 'Идёт:'),
    line(stopped, 'Учтено'),
  )

  // ─ Задним числом: минуты по своей истории, «вчера», дата названа.
  await unfold('Задним числом')
  const suggested = await run(`document.querySelector('input[name=block-minutes]')?.value ?? null`)
  check('ввод задним числом подставляет минуты по своей истории', suggested === '25', `в поле «${suggested}»`)
  await act(`byText('button', 'вчера')?.click()`)
  await sleep(300)
  await act(`
    document.querySelector('input[name=block-minutes]').closest('form').querySelector('button[type=submit]').click();
  `)
  await sleep(700)
  const retro = await screen()
  check(
    'блок на вчера записан, дата названа, в сегодняшний итог не лёг',
    has(retro, 'Записано на') && has(retro, 'Учтено 55 мин · 2 блока'),
    line(retro, 'Записано на'),
  )

  // ─ Правка блока из списка дня (Р-20).
  await act(`startsWith('button', 'Прогулка ·')?.click()`)
  await sleep(400)
  await act(`
    const input = [...document.querySelectorAll('input[name=block-minutes]')].find((el) => el.value === '30');
    set(input, '40');
    byText('button', 'Сохранить')?.click();
  `)
  await sleep(700)
  const edited = await screen()
  check('блок правится тапом по нему в списке дня', has(edited, 'Учтено 1 ч 5 мин · 2 блока'), line(edited, 'Учтено'))

  // ─ Фоновая активность (Этап 1, п. 4): поле блока, сумму не удваивает.
  // Выбор в списке React слушает событием change, а не input.
  const pick = (name, value) => `
    const field = document.querySelector('select[name=${name}]');
    set(field, ${JSON.stringify(value)});
    field.dispatchEvent(new Event('change', { bubbles: true }));
  `
  await act(pick('block-category', 'cat:чтение'))
  await sleep(300)
  await act(`
    ${pick('block-bg', 'cat:подкаст')}
    set(document.querySelector('input[name=block-minutes]'), '60');
  `)
  await sleep(300)
  await act(`
    document.querySelector('select[name=block-bg]').closest('form').querySelector('button[type=submit]').click();
  `)
  await sleep(700)
  const background = await screen()
  check(
    'фоновая — отдельной строкой, в сумму дня не входит — п. 4',
    has(background, 'Учтено 2 ч 5 мин · 3 блока') && has(background, 'Фоном, в сумму не входит: Подкаст 1 ч'),
    line(background, 'Фоном, в сумму'),
  )
  check('в списке дня у блока видна фоновая', has(background, 'Чтение · 1 ч · фоном Подкаст'), line(background, 'фоном Подкаст'))

  // ─ Удаление категории (Р-22): пустая — после подтверждения, с блоками —
  // только переносом. Подтверждение в безголовом браузере некому нажать.
  await go('/time/categories')
  await act(`
    set(document.querySelector('input[name=category]'), 'Лишняя');
    byText('button', 'Добавить')?.click();
  `)
  await sleep(700)
  await act(`byText('button', 'Лишняя')?.click()`)
  await sleep(400)
  await act(`window.confirm = () => true; byText('button', 'Удалить')?.click()`)
  await sleep(700)
  const emptied = await screen()
  check('пустая категория удаляется — и из списка, и не в архив', !has(emptied, 'Лишняя'), line(emptied, 'Лишняя'))

  await act(`byText('button', 'Подкаст')?.click()`)
  await sleep(400)
  await act(`byText('button', 'Удалить')?.click()`)
  await sleep(400)
  const asked = await screen()
  check(
    'категорию с блоками удалить можно только переносом',
    has(asked, 'записано 1 блок') && has(asked, 'Перенести и удалить'),
    line(asked, 'записано'),
  )
  await act(pick('move-target', 'cat:прочее'))
  await sleep(300)
  await act(`byText('button', 'Перенести и удалить')?.click()`)
  await sleep(700)
  check('категория с блоками удалена после переноса', !has(await screen(), 'Подкаст'))

  // Архивную — прямо из архива, возвращать ради этого незачем.
  await unfold('Архив')
  await act(`window.confirm = () => true; document.querySelector('[aria-label="Удалить категорию «Покер»"]')?.click()`)
  await sleep(700)
  check('архивная категория удаляется прямо из архива', !has(await screen(), 'Покер'))
  await go('/time')
  const transferred = await screen()
  check(
    'блоки перешли в выбранную — и фоновая тоже',
    has(transferred, 'Чтение · 1 ч · фоном Прочее') && has(transferred, 'Фоном, в сумму не входит: Прочее 1 ч'),
    line(transferred, 'фоном Прочее'),
  )

  // ─ Прошлый день (Р-25): листается стрелкой, день — в адресе, кнопки
  // пишут в показанный день. Вчера лежит блок «задним числом» выше.
  const timerFold = () =>
    run(`[...document.querySelectorAll('.fold__btn')].some((el) => el.textContent.trim() === 'Таймер')`)
  await act(`document.querySelector('[aria-label="Предыдущий день"]')?.click()`)
  await sleep(700)
  const yesterday = await screen()
  const yesterdayHash = await run('location.hash')
  const yesterdayTimer = await timerFold()
  check(
    '«‹» — вчерашний день: его блоки, подпись над кнопками, без таймера — Р-25',
    /day=\d{4}-\d{2}-\d{2}/.test(String(yesterdayHash)) &&
      has(yesterday, 'Учтено 25 мин · 1 блок') &&
      has(yesterday, 'Кнопки записывают на') &&
      yesterdayTimer === false,
    `${yesterdayHash}; ${line(yesterday, 'Учтено')}; таймер ${yesterdayTimer ? 'есть' : 'нет'}`,
  )

  await act(`preset('Чтение +30')?.click()`)
  await sleep(700)
  await reload(hasOnPage('Кнопки записывают на'))
  const reloaded = await screen()
  check(
    'тап на вчерашнем пишет во вчера, перезагрузка остаётся на нём',
    has(reloaded, 'Учтено 55 мин · 2 блока') && has(reloaded, 'Кнопки записывают на'),
    line(reloaded, 'Учтено'),
  )

  await act(`document.querySelector('[aria-label="Следующий день"]')?.click()`)
  await sleep(700)
  const back = await screen()
  check(
    '«›» — снова сегодня, вчерашний тап сюда не лёг',
    has(back, 'Учтено 2 ч 5 мин · 3 блока') && (await timerFold()) === true && (await run('location.hash')) === '#/time',
    line(back, 'Учтено'),
  )

  await go('/time?day=2099-01-01')
  check('будущий день в адресе — сегодня', has(await screen(), 'Учтено 2 ч 5 мин · 3 блока'))

  // ─ Заметка блока: пишется в правке, видна в списке дня.
  await act(`startsWith('button', 'Прогулка ·')?.click()`)
  await sleep(400)
  await act(`
    const form = [...document.querySelectorAll('input[name=block-minutes]')].find((el) => el.value === '40').closest('form');
    set(form.querySelector('textarea[name=block-note]'), 'по набережной');
    form.querySelector('button[type=submit]').click();
  `)
  await sleep(700)
  const noted = await screen()
  check(
    'заметка блока пишется в правке и видна в списке дня',
    has(noted, 'по набережной') && has(noted, 'Учтено 2 ч 5 мин · 3 блока'),
    line(noted, 'набережной'),
  )

  // ─ Настройки: разделы свёрнуты оглавлением, у свёрнутой копии — итог.
  // Вход — меню «⋯» в шапке «Сегодня».
  await go('/')
  await menu('Настройки')
  await sleep(700)
  const settings = await screen()
  check(
    'настройки открываются из меню «⋯», разделы свёрнуты',
    has(settings, 'О приложении') && has(settings, 'Экспорт и импорт') && !has(settings, 'Версия схемы'),
    settings.replace(/\s+/g, ' ').slice(0, 160),
  )
  check('у свёрнутого «Экспорт и импорт» видно, что копии нет', has(settings, 'копии нет'))

  await unfold('О приложении')
  const about = await screen()
  check(
    'в «О приложении» — схема, сборка и что лежит в базе',
    has(about, 'Версия схемы') && has(about, 'Сборка') && has(about, 'Заметки и план'),
    line(about, 'Заметки и план'),
  )
  check(
    'в «О приложении» — как установить',
    has(about, 'Установка') && (has(about, 'Установить') || has(about, 'меню браузера')),
    about.replace(/\s+/g, ' ').slice(0, 200),
  )

  // ─ Напоминания (Р-24, Р-51). Фоновую проверку браузер вне установленного
  // приложения не даёт; «Проверить сейчас» — тот же расчёт, что у service
  // worker. За сегодня блоки есть — о дне напоминать не о чем. В воскресенье
  // и понедельник обзор недели ещё не проведён — о нём напоминание есть.
  // Звонок (Р-118) прогон не включает: он позвал бы настоящий сервер.
  const granted = await grantNotifications()
  await unfold('Напоминания')
  await act(`byText('button', 'Проверить сейчас')?.click()`)
  await sleep(1500)
  const reminders = await screen()
  check(
    reviewCallDay()
      ? 'напоминания: «Проверить сейчас» доходит; сегодня зовёт обзор недели — показано — Р-51'
      : 'напоминания: «Проверить сейчас» доходит, за учтённый день напоминать не о чем — Р-24',
    granted &&
      (reviewCallDay()
        ? has(reminders, 'Уведомление показано')
        : has(reminders, 'Напоминать не о чем — пришло пустое уведомление')),
    line(reminders, reviewCallDay() ? 'Уведомление' : 'Напомина'),
  )

  // ─ Названия экранов (Р-26): по умолчанию «Учёт», своё — из настроек,
  // сразу во вкладке и в заголовке, без перезапуска.
  const tabs = () => run(`[...document.querySelectorAll('.tab')].map((el) => el.textContent.trim()).join(', ')`)
  const defaults = await tabs()
  check('вкладки по умолчанию — «Сегодня», «Учёт», «Заметки» — Р-32', defaults === 'Сегодня, Учёт, Заметки', defaults)
  await unfold('Названия экранов')
  await act(`
    set(document.querySelector('input[name=screen-time]'), 'Хронометраж');
    byText('button', 'Сохранить')?.click();
  `)
  await sleep(700)
  const renamed = await tabs()
  await go('/time')
  const renamedHead = await run(`document.querySelector('h1')?.textContent ?? ''`)
  check(
    'своё название — сразу во вкладке и в заголовке экрана',
    renamed === 'Сегодня, Хронометраж, Заметки' && renamedHead === 'Хронометраж',
    `${renamed}; заголовок «${renamedHead}»`,
  )
  await go('/settings')
  await act(`byText('button', 'Вернуть по умолчанию')?.click()`)
  await sleep(700)
  const restored = await tabs()
  check('«Вернуть по умолчанию» возвращает названия', restored === defaults, restored)

  // ─ Копия файлом: туда и обратно.
  await unfold('Экспорт и импорт')
  await act(`byText('button', 'Сохранить в файл')?.click()`)
  await sleep(1500)
  check('копия сохраняется в файл', has(await screen(), 'Файл сохранён'))

  const saved = readdirSync(profile).find((name) => /^deluvremya-\d{4}-\d{2}-\d{2}\.json$/.test(name))
  let snapshot = null
  try {
    snapshot = saved ? JSON.parse(readFileSync(join(profile, saved), 'utf8')) : null
  } catch {
    snapshot = null
  }
  check(
    'в файле копии — схема и обе записи, токена нет',
    snapshot?.schemaVersion === 4 &&
      Array.isArray(snapshot?.data?.sleep) &&
      Array.isArray(snapshot?.data?.work) &&
      snapshot?.data?.notes?.length === 2 &&
      !JSON.stringify(snapshot).includes('syncToken'),
    saved ?? `файла нет: ${readdirSync(profile).filter((name) => name.endsWith('.json')).join(', ')}`,
  )

  // Запись с другого устройства, без даты: её загрузка — тем же путём, что
  // у человека, «Восстановить из копии». Схема 1 — нарочно: копия, снятая
  // до особых дней, принимается (шаг на версию 2 только добавляет, Р-91).
  const restore = join(profile, 'restore.json')
  writeFileSync(
    restore,
    JSON.stringify({
      schemaVersion: 1,
      exportedAt: '2026-01-15T10:00:00.000Z',
      data: {
        notes: [
          {
            id: 'from-file',
            updatedAt: '2026-01-15T10:00:00.000Z',
            text: 'Мысль с другого устройства',
            kind: 'thought',
            capturedOn: null,
            plannedFor: null,
            status: 'open',
          },
        ],
      },
    }),
  )
  const { root } = await send('DOM.getDocument')
  const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: 'input[type=file]' })
  await send('DOM.setFileInputFiles', { nodeId, files: [restore] })
  await sleep(1000)
  check('копия восстанавливается из файла', has(await screen(), 'Загружено записей: 1'))

  // ─ Импорт записей (Этап 1, п. 6): свой формат, сводка до записи,
  // только добавляет. Новая категория, повтор уже загруженного, кривая дата.
  await unfold('Импорт записей')
  const importFile = JSON.stringify({
    format: 'deluvremya-import',
    version: 1,
    time: [
      { date: '2026-02-03', category: 'Бег', minutes: 30 },
      { date: '2026-02-03', category: 'чтение', minutes: 45, background: 'Прогулка' },
      { date: '2026-02-03', category: 'Чтение', minutes: 45 },
      { date: '03.02.2026', category: 'Чтение', minutes: 20 },
    ],
  })
  await act(`
    set(document.querySelector('.import__text'), ${JSON.stringify(importFile)});
    byText('button', 'Разобрать')?.click();
  `)
  await sleep(700)
  const planned = await screen()
  check(
    'импорт: до записи — что добавится, что уже есть, что не разобрано',
    has(planned, 'Добавится: 2 блока времени, 1 категория') &&
      has(planned, 'пропущено, не перезаписано: 1') &&
      has(planned, 'Не разобрано — в базу не попадёт: 1') &&
      has(planned, 'не ГГГГ-ММ-ДД'),
    `${line(planned, 'Добавится')}; ${line(planned, 'Не разобрано')}`,
  )
  await act(`startsWith('button', 'Загрузить')?.click()`)
  await sleep(1000)
  check('импорт пишет по кнопке', has(await screen(), 'Загружено записей: 3'))
  // К дню месяцы назад — полем даты, а не сотней тапов «‹» (Р-27).
  await go('/time')
  await act(`set(document.querySelector('input[name=day]'), '2026-02-03')`)
  await sleep(700)
  const imported = await screen()
  const pickedHash = await run('location.hash')
  check(
    'импортированный день открывается полем даты, фоновая — отдельно — Р-27',
    pickedHash === '#/time?day=2026-02-03' &&
      has(imported, 'Учтено 1 ч 15 мин · 2 блока') &&
      has(imported, 'Фоном, в сумму не входит: Прогулка 45 мин'),
    `${pickedHash}; ${line(imported, 'Учтено')}`,
  )
  await go('/settings')

  await go('/inbox')
  const merged = await screen()
  check(
    'восстановленная запись без даты видна в неразобранном — Р-08',
    has(merged, 'Мысль с другого устройства') && has(merged, 'без даты') && has(merged, '3 записи'),
    line(merged, 'записи'),
  )

  // Остальные сценарии отсюда не вызываются: их ведут части — `PARTS` внизу файла.
}

/** Соседа больше нет; service worker и работа без сети. Идёт после «Рядом» и демо. */
async function offlineScenario() {
  await neighbour(null)
  await reload(hasOnPage('Итоги и история'))
  check('соседа нет — нет и блока «Рядом» — Р-127', !(await run(`document.querySelector('.nearby') !== null`)))

  // ─ Service worker: без него нет ни офлайна, ни автообновления.
  const worker = await run(`Promise.race([
    navigator.serviceWorker.ready.then((r) => r.active?.state ?? 'нет'),
    new Promise((done) => setTimeout(() => done('не дождался'), 5000)),
  ])`)
  check('service worker встал и активен', worker === 'activated', `состояние ${worker}`)

  // ─ Без сети. Проверяется и то, что страницу отдал работник: иначе при
  // непойманном офлайне проверка прошла бы на обычной загрузке из сети.
  await offline(true)
  await open(`${APP}?go=inbox`, hasOnPage('Купить фильтр для воды'))
  const cached = await screen()
  const controlled = await run('navigator.serviceWorker.controller !== null')
  check(
    'без сети приложение открывается из кеша, записи на месте',
    has(cached, 'Заметки') && has(cached, 'Купить фильтр для воды') && controlled === true,
    `работник ${controlled ? 'управляет' : 'не управляет'} страницей`,
  )

  await open(`${APP}?text=${encodeURIComponent('без сети')}`, `document.querySelector('textarea[name=text]')?.value`)
  const offlineShare = await captureField()
  check('«Поделиться» без сети тоже доезжает — Р-16', offlineShare === 'без сети', `в поле «${offlineShare}»`)
  await offline(false)
}

/**
 * Лента, выгрузка, справка (Этап 6): лента со «Сегодня» (Р-62), «Без даты»
 * внизу (Р-59), поиск датой словами (Р-61) и строка дня учёта (Р-58), чип
 * обзоров с наблюдением (Р-60), карточка на «Заметках» по `?open=` и строка
 * сделанного без перехода (Р-59); markdown — файлом (Р-63); «Что нового»
 * на копии без прочитанного (Р-65); отчёт об ошибке без текста из
 * «Поделиться» (Р-66); справка с числами из констант (Р-64).
 *
 * Идёт после всех сценариев с данными: в ленте уже есть и запись без даты,
 * и февраль импорта, и проведённый обзор с наблюдением.
 */
async function stageSixScenario() {
  const rows = () => run(`[...document.querySelectorAll('.feed__row')].map((el) => el.innerText.replace(/\\s+/g, ' ')).join(' | ')`)

  // ─ Вход — ссылкой внизу «Сегодня»; без даты — внизу ленты, не наверху.
  await go('/')
  await act(`document.querySelector('a.link-card[href="#/feed"]')?.click()`)
  await sleep(1000)
  const feedHash = await run('location.hash')
  const feed = await screen()
  // В длинной ленте старые месяцы свёрнуты (Р-82) — последний раскрывается, чтобы его прочитать.
  await act(
    `const last = [...document.querySelectorAll('.month-group')].at(-1)?.querySelector('.fold__btn[aria-expanded="false"]'); last?.click()`,
  )
  await sleep(400)
  const lastGroup = await run(`[...document.querySelectorAll('.month-group')].at(-1)?.innerText ?? ''`)
  check(
    'лента открывается ссылкой внизу «Сегодня»; без даты — последней группой — Р-59, Р-62',
    feedHash === '#/feed' &&
      /\d+ запис/.test(feed) &&
      has(lastGroup, 'Без даты') &&
      has(lastGroup, 'Мысль с другого устройства'),
    `${feedHash}; ${lastGroup.replace(/\s+/g, ' ').slice(0, 80)}`,
  )

  // ─ Поиск датой словами и категорией: день импорта — одной строкой, тап — в этот день.
  await act(`set(document.querySelector('input[name=search]'), 'февраль 2026 бег')`)
  await sleep(500)
  const found = await screen()
  const foundRows = await rows()
  await act(`document.querySelector('a.feed__row')?.click()`)
  await sleep(1000)
  const dayHash = await run('location.hash')
  check(
    'поиск «февраль 2026 бег» находит день учёта строкой с итогом; тап — этот день — Р-58, Р-61',
    has(found, 'Февраль 2026') && has(foundRows, 'Учтено') && has(foundRows, 'Бег') && dayHash === '#/time?day=2026-02-03',
    `${foundRows.slice(0, 120)}; ${dayHash}`,
  )

  // ─ Чип обзоров: строка обзора с наблюдением недели, ведёт в обзор.
  await go('/feed')
  await act(`byText('button', 'Обзоры недели')?.click()`)
  await sleep(500)
  const reviewRows = await rows()
  const reviewLink = await run(`document.querySelector('a.feed__row')?.getAttribute('href') ?? ''`)
  check(
    'чип «Обзоры недели» — только обзоры, с наблюдением недели и переходом в обзор — Р-60',
    has(reviewRows, 'Обзор недели') &&
      has(reviewRows, 'Наблюдение прогона') &&
      !has(reviewRows, 'Купить фильтр') &&
      reviewLink.includes('/review?week='),
    `${reviewRows.slice(0, 120)}; ${reviewLink}`,
  )

  // ─ Сделанное видно, но без перехода; неразобранное — карточкой на «Заметках».
  await act(`byText('button', 'Всё')?.click()`)
  await sleep(400)
  const doneStill = await run(
    `[...document.querySelectorAll('div.feed__row')].some((el) => /сделано/.test(el.innerText))`,
  )
  /** Тап по найденному в Ленте: куда пришли и что раскрыто. */
  const fromFeed = async (query) => {
    await act(`set(document.querySelector('input[name=search]'), ${JSON.stringify(query)})`)
    await sleep(500)
    await act(`document.querySelector('a.feed__row')?.click()`)
    await sleep(1200)
    return { hash: String(await run('location.hash')), card: await run(`document.querySelector('textarea[name=note-text]')?.value ?? ''`) }
  }
  const unsorted = await fromFeed('статья про сон')
  await go('/feed')
  const ofGoal = await fromFeed('фильтр для воды')
  check(
    'сделанное — строкой без перехода; неразобранное — карточкой на «Заметках», дело замысла — на его экране; ?open из адреса ушёл — Р-59, Р-144',
    doneStill === true && unsorted.hash === '#/inbox' && unsorted.card.startsWith('Статья про сон') &&
      /^#\/goal\/[^?]+$/.test(ofGoal.hash) && ofGoal.card === 'Купить фильтр для воды',
    `сделанное без перехода: ${doneStill}; ${JSON.stringify([unsorted, ofGoal])}`,
  )

  // ─ Markdown файлом: шапка, раздел на вид, февраль, без даты, наблюдение.
  await go('/settings')
  await unfold('Экспорт и импорт')
  await unfold('Markdown для чтения')
  await act(`byText('button', 'Сохранить markdown')?.click()`)
  await sleep(1500)
  const mdNote = await screen()
  const mdName = readdirSync(profile).find((name) => /^deluvremya-\d{4}-\d{2}-\d{2}\.md$/.test(name))
  const md = mdName ? readFileSync(join(profile, mdName), 'utf8') : ''
  const order = ['## Заметки и план', '## Учёт времени', '## Обзоры недели'].map((head) => md.indexOf(head))
  check(
    'markdown — файлом: раздел на вид по порядку, месяцы, «Без даты», наблюдение недели — Р-63',
    has(mdNote, 'Markdown сохранён') &&
      md.startsWith('# Делу Время') &&
      order.every((place, index) => place > 0 && (index === 0 || place > (order[index - 1] ?? 0))) &&
      md.includes('### Февраль 2026') &&
      md.includes('### Без даты') &&
      md.includes('Купить фильтр для воды') &&
      md.includes('Наблюдение прогона'),
    mdName ? `${mdName}; ${md.length} знаков; разделы ${order.join(', ')}` : 'файла нет',
  )

  // ─ «Что нового»: копия, обновившаяся с версии без окна, — ключа нет, база не пуста.
  await run(`new Promise((done, fail) => {
    const request = indexedDB.open('deluvremya')
    request.onerror = () => fail(request.error)
    request.onsuccess = () => {
      const tx = request.result.transaction('settings', 'readwrite')
      tx.objectStore('settings').delete('seenChanges')
      tx.oncomplete = () => { request.result.close(); done(true) }
      tx.onerror = () => fail(tx.error)
    }
  })`)
  await go('/')
  await reload(hasOnPage('Что нового'))
  const news = await screen()
  await act(`byText('button', 'Понятно')?.click()`)
  await sleep(500)
  await reload()
  const newsAfter = await screen()
  check(
    '«Что нового» — последняя запись на копии без прочитанного; «Понятно» убирает и после перезапуска — Р-65',
    has(news, 'Что нового') &&
      has(news, LATEST_CHANGE) &&
      !has(news, PREVIOUS_CHANGE) &&
      !has(newsAfter, LATEST_CHANGE),
    line(news, 'Что нового'),
  )

  // ─ Отчёт об ошибке: ошибка страницы — в журнал с экраном, без текста из «Поделиться».
  // Событие, а не настоящее исключение: исключение валит прогон само по себе.
  await go(`/inbox?shared=${encodeURIComponent('личное из поделиться')}`)
  await act(`window.dispatchEvent(new ErrorEvent('error', { error: new Error('проверка журнала'), message: 'проверка журнала' }))`)
  await sleep(700)
  // Поделённое не записано: уход с экрана спросил бы о нём (Р-132).
  await act(`set(document.querySelector('textarea[name=text]'), '')`)
  await sleep(300)
  await go('/settings')
  await unfold('О приложении')
  await unfold('Сообщить об ошибке')
  const report = await run(`document.querySelector('pre.report')?.innerText ?? ''`)
  await act(`byText('button', 'Очистить журнал ошибок')?.click()`)
  await sleep(700)
  const cleared = await run(`document.querySelector('pre.report')?.innerText ?? ''`)
  check(
    'отчёт об ошибке: ошибка с экраном, без текста из «Поделиться»; журнал очищается — Р-66',
    has(report, 'Error: проверка журнала') &&
      has(report, ' · #/inbox · ') &&
      // Текст в адресе закодирован: ищется не он, а сам параметр.
      !has(report, 'shared') &&
      has(report, 'Схема данных: 4') &&
      has(cleared, 'Ошибок приложение не записало'),
    line(report, 'проверка журнала') || report.slice(0, 120),
  )

  // ─ Справка: из меню «⋯» на «Сегодня», вопросы свёрнуты, числа — из констант.
  await go('/')
  await menu('Справка')
  await sleep(700)
  const helpHash = await run('location.hash')
  const folded = await screen()
  await unfold('План дня')
  await unfold('Обзор недели')
  const help = await screen()
  check(
    'справка — из меню «⋯» на «Сегодня», вопросы свёрнуты, окно дня и разбор обзора — числами из констант — Р-64',
    helpHash === '#/help' &&
      has(folded, 'Что где') &&
      !has(folded, 'Галочка — сделано') &&
      has(help, 'с 8 до 24') &&
      has(help, 'не больше 5') &&
      has(help, '4 недели и 13 недель назад'),
    `${helpHash}; ${line(help, 'окна дня')}`,
  )
}

/** День со сдвигом от сегодняшнего, `ГГГГ-ММ-ДД`, по часам этого компьютера — как `today()`. */
function localDay(offset = 0) {
  const date = new Date()
  date.setDate(date.getDate() + offset)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

/**
 * План дня (Этап 4) на «Сегодня»: пункт полем, оценка и реализм (Р-35),
 * дело из неразобранного одним тапом, главное — одно (Р-40), галочка,
 * перенос на завтра и «Впереди» (Р-37), «В план» и «Отменить» на «Заметках»,
 * сделанное вне плана, хвост прошлых дней из копии (Р-34).
 *
 * Идёт после синхронизации: та считает файлы заметок. «Купить фильтр для
 * воды» в конце снова лежит в неразобранном — его ищет проверка без сети.
 */
async function planScenario() {
  await go('/')
  const block = (title) =>
    run(`[...document.querySelectorAll('h2')].find((el) => el.textContent.trim() === ${JSON.stringify(title)})?.closest('section')?.innerText ?? ''`)
  const fold = (title) =>
    run(`[...document.querySelectorAll('.fold__btn')].find((el) => el.textContent.trim() === ${JSON.stringify(title)})?.closest('section')?.innerText ?? ''`)
  const mainSlot = () => run(`document.querySelector('.plan__main')?.innerText ?? ''`)
  const openItem = (text) => act(`startsWith('button.plan-item__text', ${JSON.stringify(text)})?.click()`)
  const press = (label) => act(`document.querySelector(${JSON.stringify(`[aria-label="${label}"]`)})?.click()`)

  // ─ Пункт полем: без оценки реализм не считает и говорит об этом.
  await act(`
    set(document.querySelector('input[name=plan-text]'), 'Позвонить в сервис');
    byText('button', 'Добавить')?.click();
  `)
  await sleep(700)
  const added = await block('План')
  check(
    'пункт в план — одним полем; без оценки реализм так и говорит — Р-35',
    has(added, 'Позвонить в сервис') && has(added, 'у пункта нет оценки'),
    line(added, 'Влезает'),
  )

  // ─ Оценка кнопкой в карточке; кривая — причина с пределами.
  await openItem('Позвонить в сервис')
  await sleep(400)
  await act(`byText('.plan-card button', '30 мин')?.click()`)
  await sleep(700)
  await act(`
    set(document.querySelector('input[name=plan-estimate]'), '0');
    byText('.plan-card button', 'Поставить')?.click();
  `)
  await sleep(400)
  const estimated = await block('План')
  check(
    'оценка — кнопкой в карточке, кривая — причиной с пределами; реализм считает',
    has(estimated, 'Намечено 30 мин по 1 пункту') && has(estimated, 'от 1 до 1440'),
    `${line(estimated, 'Намечено')}; ${line(estimated, 'Оценка —')}`,
  )
  // Отвергнутая оценка осталась в поле: с ней строка не закрылась бы без вопроса (Р-132).
  await act(`set(document.querySelector('input[name=plan-estimate]'), '')`)
  await sleep(300)
  await openItem('Позвонить в сервис')
  await sleep(300)

  // ─ Дело из неразобранного — одним тапом «+».
  await act(`startsWith('.plan-sources .chip', 'Из неразобранного · ')?.click()`)
  await sleep(400)
  await press('В план на сегодня: Починить полку')
  await sleep(700)
  const picked = await block('План')
  check(
    'дело из неразобранного — в план одним тапом; пункт без оценки назван числом',
    has(picked, 'Починить полку') && has(picked, 'Намечено 30 мин по 1 пункту из 2'),
    line(picked, 'Намечено'),
  )

  // ─ Не влезает: оценка больше всего окна дня — при любом часе прогона.
  await openItem('Починить полку')
  await sleep(400)
  await act(`
    set(document.querySelector('input[name=plan-estimate]'), '1020');
    byText('.plan-card button', 'Поставить')?.click();
  `)
  await sleep(700)
  const over = await block('План')
  const warned = await run(`document.querySelector('.plan__realism--over') !== null`)
  check(
    'план больше остатка дня — «не влезает» с числом и основанием — Р-35',
    has(over, 'Намечено 17 ч 30 мин по 2 пунктам') && has(over, 'не влезает на') && warned === true,
    line(over, 'Намечено'),
  )
  await openItem('Починить полку')
  await sleep(300)

  // ─ Главное — одно: звезда у другого пункта переносит слот.
  await press('Сделать главным: Позвонить в сервис')
  await sleep(700)
  const firstMain = await mainSlot()
  await press('Сделать главным: Починить полку')
  await sleep(700)
  const secondMain = await mainSlot()
  check(
    'главное — один слот: звезда у другого пункта его переносит — Р-40',
    has(firstMain, 'Позвонить в сервис') && has(secondMain, 'Починить полку') && !has(secondMain, 'Позвонить'),
    `${firstMain.replace(/\s+/g, ' ')} → ${secondMain.replace(/\s+/g, ' ')}`,
  )

  // ─ Галочка: сделанное — зачёркнутым внизу, из суммы уходит.
  await press('Сделано: Позвонить в сервис')
  await sleep(700)
  const doneRow = await run(`document.querySelector('.plan-item--done')?.innerText ?? ''`)
  const afterDone = await block('План')
  check(
    'галочка — сделано: пункт зачёркнут, из суммы оценок ушёл',
    has(doneRow, 'Позвонить в сервис') && has(afterDone, 'Намечено 17 ч по 1 пункту'),
    line(afterDone, 'Намечено'),
  )

  // ─ На завтра: пункт уходит во «Впереди», главное снимается (Р-34).
  await openItem('Починить полку')
  await sleep(400)
  await act(`byText('.plan-card button', 'На завтра')?.click()`)
  await sleep(700)
  await unfold('Впереди')
  const later = await fold('Впереди')
  const noMain = await mainSlot()
  check(
    '«На завтра» — пункт во «Впереди», главное снято — Р-34, Р-37',
    has(later, 'завтра') && has(later, 'Починить полку') && has(noMain, 'не выбрано'),
    `${later.replace(/\s+/g, ' ').slice(0, 80)}; ${noMain.replace(/\s+/g, ' ')}`,
  )

  // ─ «Заметки»: поставленное названо числом; «В план» и «Отменить».
  await go('/inbox')
  const waiting = await screen()
  await act(`startsWith('.note__main', 'Статья про сон')?.click()`)
  await sleep(400)
  await act(`byText('.note__card button', 'На сегодня')?.click()`)
  await sleep(900)
  const put = await screen()
  await act(`byText('button', 'Отменить')?.click()`)
  await sleep(900)
  const back = await screen()
  check(
    '«Заметки»: поставленное названо числом; «В план» из карточки и «Отменить»',
    has(waiting, 'Ещё 1 запись в плане — экран «Сегодня»') &&
      has(put, 'Поставлено на сегодня') &&
      has(put, 'Ещё 2 записи в плане') &&
      has(back, 'Ещё 1 запись в плане') &&
      has(back, 'Статья про сон'),
    `${line(waiting, 'Ещё')}; ${line(put, 'Поставлено')}; ${line(back, 'Ещё')}`,
  )

  // ─ Сделанное в «Заметках» видно на «Сегодня»; галочка там же его снимает.
  await act(`startsWith('.note__main', 'Статья про сон')?.click()`)
  await sleep(400)
  await act(`byText('.note__card button', 'Сделано')?.click()`)
  await sleep(700)
  await go('/')
  await unfold('Сделано вне плана')
  const offPlan = await fold('Сделано вне плана')
  await press('Не сделано: Статья про сон')
  await sleep(700)
  await go('/inbox')
  const reopened = await screen()
  check(
    'сделанное вне плана — на «Сегодня»; галочка там возвращает его в неразобранное',
    has(offPlan, 'Статья про сон') && has(offPlan, 'не было в плане') && has(reopened, 'Статья про сон'),
    offPlan.replace(/\s+/g, ' ').slice(0, 100),
  )

  // ─ Хвост прошлых дней: пункты приходят копией, как с другого устройства.
  const restore = join(profile, 'restore-plan.json')
  const item = (id, text, plannedFor) => ({
    id,
    updatedAt: '2026-01-15T10:00:00.000Z',
    text,
    kind: 'task',
    capturedOn: plannedFor,
    plannedFor,
    status: 'open',
  })
  writeFileSync(
    restore,
    JSON.stringify({
      schemaVersion: 1,
      exportedAt: '2026-01-15T10:00:00.000Z',
      data: {
        notes: [
          item('plan-old', 'Позавчерашний пункт', localDay(-2)),
          item('plan-y1', 'Вчерашний пункт', localDay(-1)),
          item('plan-y2', 'Ещё вчерашний пункт', localDay(-1)),
        ],
      },
    }),
  )
  await go('/settings')
  await unfold('Экспорт и импорт')
  const { root } = await send('DOM.getDocument')
  const { nodeId } = await send('DOM.querySelector', {
    nodeId: root.nodeId,
    selector: 'input[type=file][accept*="text/plain"]',
  })
  await send('DOM.setFileInputFiles', { nodeId, files: [restore] })
  await sleep(1000)
  check('пункты прошлых дней приходят копией', has(await screen(), 'Загружено записей: 3'))

  await go('/')
  const tail = await block('С прошлых дней')
  check(
    'невыполненное прошлых дней ждёт решения вверху «Сегодня» — Р-34',
    has(tail, '3 пункта ждут решения') && has(tail, 'Вчерашний пункт') && has(tail, 'вчера'),
    line(tail, 'ждут'),
  )
  await press('Убрать из плана: Позавчерашний пункт')
  await sleep(700)
  const fewer = await block('С прошлых дней')
  await act(`byText('button', 'Всё — на сегодня')?.click()`)
  await sleep(700)
  const carried = await screen()
  const plan = await block('План')
  await go('/inbox')
  const returned = await screen()
  check(
    'хвост: «Убрать из плана» и «Всё — на сегодня» — пункты там, куда решено',
    has(fewer, '2 пункта ждут решения') &&
      !has(carried, 'С прошлых дней') &&
      has(plan, 'Вчерашний пункт') &&
      has(plan, 'Ещё вчерашний пункт') &&
      has(returned, 'Позавчерашний пункт'),
    `${line(fewer, 'ждут')}; в плане: ${has(plan, 'Ещё вчерашний пункт') ? 'да' : 'нет'}`,
  )

  await templatesScenario()
  await spanScenario()
  await repeatScenario()
  await aheadScenario()
  await doneToTimeScenario()
  await planGoalScenario()
  await goalStepsScenario()
}

/**
 * Вход к замыслам с «Сегодня» (Р-140): «Дальше по замыслам» — три строки из пяти
 * замыслов, «В план» двойным касанием — одно дело, строка под пальцем на месте,
 * «Отменить»; «+» из чипов; «Записать», «Это мысль», «Отменить»; «Дальше»
 * с просроченным на экране замысла. Записи свои; замысел прежних сценариев уже
 * с делом в плане — он ниже своих.
 */
async function goalStepsScenario() {
  const { value, press, label, type, submit, stored } = leaving
  const updatedAt = new Date().toISOString()
  const today = localDay()
  const note = (id, text, more = {}) => ({
    id: `steps-${id}`, updatedAt, text, kind: 'task', capturedOn: today, plannedFor: null, status: 'open', ...more,
  })
  const goal = (id, text) => note(id, text, { kind: 'goal' })
  const of = (id, own, text, more = {}) => note(id, text, { refs: [`note:steps-${own}`], ...more })
  await leaving.put({
    notes: [
      goal('a', 'Шаг А'), of('a1', 'a', 'Шаг А: первое'),
      goal('b', 'Шаг Б'), of('b1', 'b', 'Шаг Б: первое'), of('b2', 'b', 'Шаг Б: второе'),
      goal('c', 'Шаг В'), of('c1', 'c', 'Шаг В: первое'),
      goal('d', 'Шаг Г'), of('d1', 'd', 'Шаг Г: первое'),
      goal('late', 'Шаг Д'), of('l1', 'late', 'Шаг Д: вчерашнее', { plannedFor: localDay(-1) }),
    ],
  })
  const rows = async () =>
    (await run(`[...document.querySelectorAll('.goal-step')].map((el) => el.innerText.replace(/\\s+/g, ' ').trim()).join('|')`)) ?? ''
  const chips = () => run(`[...document.querySelectorAll('.plan-sources .chip')].map((el) => el.textContent.trim()).join('|')`)
  const day = async (id) => (await stored('notes', `steps-${id}`)).plannedFor

  // ─ Три строки, у каждой дело и замысел; «Все» — со счётом; блок — под планом, над учётом.
  await go('/')
  await waitFor(`document.querySelectorAll('.goal-step').length === 3`, 5000)
  const before = await rows()
  const all = await run(`(() => { const link = document.querySelector('.goal-steps__all'); return link ? link.textContent.trim() + ' ' + link.getAttribute('href') : '' })()`)
  const placed = await run(`(() => {
    const at = (el) => el ? el.getBoundingClientRect().top : NaN
    return at(document.querySelector('.goal-step')) > at(document.querySelector('.plan__add')) &&
      at(document.querySelector('.goal-step')) < at(document.querySelector('.quick'))
  })()`)
  check(
    '«Дальше по замыслам»: три замысла из шести, просроченного нет, «Все» — на «Заметки» — Р-140',
    before === 'Шаг А: первое Шаг А В план|Шаг Б: первое Шаг Б В план|Шаг В: первое Шаг В В план' &&
      all === 'Все · 6 #/inbox' && placed === true,
    `${before}; «${all}»`,
  )

  // ─ «В план» двойным касанием: план над блоком вырос, а под пальцем — та же строка.
  const spot = JSON.parse(await run(`(() => {
    const button = document.querySelectorAll('.goal-step')[1].querySelector('button')
    button.scrollIntoView({ block: 'center' })
    const rect = button.getBoundingClientRect()
    button.click()
    return JSON.stringify({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, top: button.closest('li').getBoundingClientRect().top })
  })()`))
  await sleep(200)
  await run(`document.elementFromPoint(${spot.x}, ${spot.y})?.closest('button')?.click()`)
  await sleep(800)
  const put = await rows()
  const top = await run(`document.querySelectorAll('.goal-step')[1].getBoundingClientRect().top`)
  const putDays = [await day('a1'), await day('b1'), await day('b2'), await day('c1')]
  check(
    '«В план» из блока, хоть двойным касанием: в плане одно дело, строка на месте и под пальцем — Р-140',
    put === 'Шаг А: первое Шаг А В план|Шаг Б: первое Шаг Б В плане на сегодня Отменить|Шаг В: первое Шаг В В план' &&
      putDays.join() === `,${today},,` && Math.abs(top - spot.top) < 3,
    `${put}; дни ${putDays.join()}; сдвиг строки ${Math.round(top - spot.top)} px`,
  )

  await label('Отменить: Шаг Б: первое')
  await sleep(700)
  check('«Отменить» в блоке возвращает дело, строки те же — Р-140', (await rows()) === before && (await day('b1')) === null, await rows())

  // ─ Чипы: открыт один, «+» — на сегодня; дело замысла во втором списке не стоит.
  const chipsBefore = await chips()
  const openChip = async (title) => {
    await act(`startsWith('.plan-sources .chip', ${JSON.stringify(title)})?.click()`)
    await sleep(400)
  }
  const list = () => run(`document.querySelector('.plan-sources')?.innerText.replace(/\\s+/g, ' ') ?? ''`)
  await openChip('Из неразобранного')
  const unsorted = await list()
  await openChip('Из замыслов')
  const fromGoals = await list()
  await act(`document.querySelector('.plan-sources [aria-label="В план на сегодня: Шаг Б: второе"]')?.click()`)
  await sleep(800)
  const chipsAfter = await chips()
  const count = (text) => Number(/Из замыслов · (\d+)/.exec(text)?.[1])
  const picked = await day('b2')
  await openChip('Из замыслов')
  const closed = await run(`document.querySelectorAll('.plan-sources li').length`)
  check(
    'чипы под полем плана: открыт один, «+» ставит на сегодня, счёт меньше, второй тап убирает — Р-140',
    !has(unsorted, 'Шаг') && has(fromGoals, 'Шаг Б: второе записано сегодня') && picked === today &&
      count(chipsBefore) - count(chipsAfter) === 1 && closed === 0,
    `${chipsBefore} → ${chipsAfter}; ${picked}; осталось строк ${closed}`,
  )

  // ─ «Записать»: дело, «Это мысль» двойным касанием — мысль, а не удалённое; «Отменить».
  const QUICK = 'input[name=quick-text]'
  const reply = () => run(`document.querySelector('.quick .added')?.innerText.replace(/\\s+/g, ' ').trim() ?? ''`)
  const lying = async (text) =>
    JSON.parse(await run(`new Promise((done, fail) => {
      const request = indexedDB.open('deluvremya')
      request.onerror = () => fail(request.error)
      request.onsuccess = () => {
        const found = request.result.transaction('notes').objectStore('notes').getAll()
        found.onsuccess = () => { request.result.close(); done(JSON.stringify(found.result.find((each) => each.text === ${JSON.stringify(text)}) ?? {})) }
        found.onerror = () => fail(found.error)
      }
    })`))
  await type(QUICK, 'Шаг: мысль на ходу')
  await submit(QUICK)
  const asTask = await reply()
  const emptied = await value(QUICK)
  const thinkAt = JSON.parse(await run(`(() => {
    const button = document.querySelector('.quick .added button')
    button.scrollIntoView({ block: 'center' })
    const rect = button.getBoundingClientRect()
    button.click()
    return JSON.stringify({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 })
  })()`))
  await sleep(200)
  await run(`document.elementFromPoint(${thinkAt.x}, ${thinkAt.y})?.closest('button')?.click()`)
  await sleep(800)
  const asThought = await reply()
  const thought = await lying('Шаг: мысль на ходу')
  await press('.quick button', 'Отменить')
  await sleep(500)
  const gone = await lying('Шаг: мысль на ходу')
  check(
    '«Записать» на «Сегодня»: дело, «Это мысль» — мысль, хоть двойным касанием; «Отменить» убирает — Р-140',
    asTask === 'Записано: дело — в неразобранном Это мысль Отменить' && emptied === '' &&
      asThought === 'Записано: мысль — в неразобранном Отменить' && thought.kind === 'thought' && !thought.deleted &&
      gone.deleted === true && (await reply()) === '',
    `«${asTask}» → «${asThought}»; ${thought.kind}; удалена ${gone.deleted}`,
  )

  // ─ Поставили записанное в план — «Отменить» под полем уже ни к чему.
  await type(QUICK, 'Шаг: дело на ходу')
  await submit(QUICK)
  await openChip('Из неразобранного')
  await act(`document.querySelector('.plan-sources [aria-label="В план на сегодня: Шаг: дело на ходу"]')?.click()`)
  await sleep(800)
  const stale = await reply()
  check(
    'записанное поставили в план — отклик с «Отменить» уходит, дело остаётся — Р-140',
    stale === '' && (await lying('Шаг: дело на ходу')).plannedFor === today,
    `отклик «${stale}»`,
  )

  // ─ Экран замысла: в плане только просроченное — с кнопками дня; «Отменить» возвращает его день.
  await go('/goal/steps-late')
  const late = await run(`document.querySelector('.goal-next')?.innerText.replace(/\\s+/g, ' ') ?? ''`)
  await press('.goal-next button', 'На сегодня')
  await sleep(500)
  const moved = await day('l1')
  await sleep(300)
  await press('.goal-reply button', 'Отменить')
  await sleep(500)
  check(
    '«Дальше» с одним просроченным: «На сегодня» и «Другой день»; «Отменить» возвращает прежний день — Р-140',
    has(late, 'В плане на вчера') && has(late, 'На сегодня') && has(late, 'Другой день') && moved === today &&
      (await day('l1')) === localDay(-1),
    `«${late}»; ${moved} → ${await day('l1')}`,
  )
}

/**
 * Списки (Р-141): завести с «Сегодня», добавить строкой, «Отменить», «Одним пунктом»,
 * отметить — двойное касание соседа не трогает, — тридцать строк разом; в неразобранном
 * пунктов нет, а без списка они снова там. Записи свои.
 */
async function listScenario() {
  const { value, hash, press, type, submit, back, asked, stay, stored } = leaving
  const FIELD = 'textarea[name=list-text]'
  const NAME = 'input[name=list-name]'
  const flat = (selector) => run(`document.querySelector(${JSON.stringify(selector)})?.innerText.replace(/\\s+/g, ' ').trim() ?? ''`)
  const open = () => run(`[...document.querySelectorAll('.plan-item:not(.plan-item--done) .plan-item__text')].map((el) => el.textContent.trim()).join('|')`)
  const ticked = () => run(`[...document.querySelectorAll('.plan-item--done .plan-item__text')].map((el) => el.textContent.trim()).join('|')`)
  const chips = () => run(`[...document.querySelectorAll('.list-chips .chip')].map((el) => el.textContent.trim()).join('|')`)
  const left = () => flat('.screen-head p:last-child')

  // ─ Завести: набранное название без вопроса не пропадает, «Создать» ведёт на экран списка.
  await go('/')
  const none = await chips()
  await press('.list-chips .chip', 'Новый список')
  await type(NAME, 'Покупки')
  await back()
  const question = await asked()
  await stay()
  const kept = await value(NAME)
  await submit(NAME)
  const at = await hash()
  const id = decodeURIComponent(at.replace('#/list/', ''))
  const record = await stored('notes', id)
  check(
    '«Новый список»: с набранным «Назад» спрашивает, «Создать» открывает пустой список — Р-141',
    none === 'Новый список' && question && kept === 'Покупки' && at.startsWith('#/list/') && (await flat('h1')) === 'Покупки' &&
      (await left()) === 'пунктов пока нет' && record.list === true && record.status === 'dropped',
    `чипы «${none}»; вопрос ${question}; ${at}; «${await left()}»; ${record.status}`,
  )

  // ─ Строка — по пунктам, запятая между цифрами не делит; повтор не встаёт; «Отменить» — только своё.
  await type(FIELD, 'лампочка, батарейки, краска, молоко 1,5 л')
  const preview = await flat('.list-add__preview')
  await submit(FIELD)
  const four = await open()
  const added = await flat('.goal-reply')
  await type(FIELD, 'Батарейки, соль')
  const again = await flat('.list-add__preview')
  await submit(FIELD)
  const five = await open()
  await press('.goal-reply button', 'Отменить')
  await sleep(600)
  const undone = await open()
  check(
    'строка в списке: видно, что получится, пункты по порядку, повтор не встаёт, «Отменить» убирает только своё — Р-141',
    has(preview, 'Добавится 4: лампочка · батарейки · краска · молоко 1,5 л') && four === 'лампочка|батарейки|краска|молоко 1,5 л' &&
      has(added, 'Добавлено 4') && has(again, 'Добавится 1: соль') && has(again, 'Уже есть: Батарейки') &&
      five === `${four}|соль` && undone === four,
    `«${preview}»; ${four}; «${added}»; «${again}»; ${five} → ${undone}`,
  )

  await type(FIELD, 'Краска белая, 1 л')
  await press('.list-add button', 'Одним пунктом')
  await submit(FIELD)
  check('«Одним пунктом» — запятая остаётся внутри — Р-141', (await open()) === `${four}|Краска белая, 1 л`, await open())

  // ─ Галочка двойным касанием: на место отмеченного встал сосед — его не трогает.
  const tick = async (text) => {
    const spot = JSON.parse(await run(`(() => {
      const button = document.querySelector(${JSON.stringify(`[aria-label="Сделано: ${text}"]`)})
      button.scrollIntoView({ block: 'center' })
      const rect = button.getBoundingClientRect()
      const at = { clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2, bubbles: true }
      button.dispatchEvent(new MouseEvent('click', at))
      return JSON.stringify(at)
    })()`))
    await sleep(250)
    await run(`document.elementFromPoint(${spot.clientX}, ${spot.clientY})?.closest('button')?.dispatchEvent(new MouseEvent('click', ${JSON.stringify(spot)}))`)
    await sleep(700)
  }
  await tick('лампочка')
  const done = [await open(), await ticked(), await left()]
  await run(`document.querySelector('[aria-label="Не сделано: лампочка"]').click()`)
  await sleep(700)
  check(
    'галочка, хоть двойным касанием, — один пункт в «Сделано», снятая возвращает на место — Р-141',
    done.join(' / ') === 'батарейки|краска|молоко 1,5 л|Краска белая, 1 л / лампочка / осталось 4' &&
      (await open()) === `${four}|Краска белая, 1 л` && (await ticked()) === '',
    `${done.join(' / ')} → ${await open()}`,
  )

  // ─ В неразобранном пунктов нет, список — на своей полке; чип — с числом; то же название — тот же список.
  await go('/inbox')
  const shelfOf = (title) => run(`[...document.querySelectorAll('.shelf')].find((el) => el.querySelector('.fold__btn')?.textContent.trim() === ${JSON.stringify(title)})?.innerText.replace(/\\s+/g, ' ') ?? ''`)
  const [goalsShelf, listsShelf] = [await shelfOf('Замыслы'), await shelfOf('Списки')]
  const inbox = await run(`[...document.querySelectorAll('section.block')].find((el) => el.querySelector(':scope > h2')?.textContent.trim() === 'Неразобранное')?.innerText ?? ''`)
  await run(`document.querySelector('[aria-label="Новый список"]')?.click()`)
  await sleep(300)
  const canAdd = await run(`document.activeElement?.name === 'list-name'`)
  await go('/')
  const chip = await chips()
  await press('.list-chips .chip', 'Новый список')
  await type(NAME, ' покупки')
  await submit(NAME)
  check(
    'на «Заметках» список — на своей полке: три пункта и «ещё 2», в неразобранном их нет; чип «Покупки · 5»; «покупки» открывает прежний — Р-141, Р-144',
    has(inbox, 'Неразобранное') && !has(inbox, 'батарейки') && !has(goalsShelf, 'Покупки') && /Покупки Осталось 5: .+, .+, .+ и ещё 2/.test(listsShelf) &&
      canAdd && chip === 'Покупки · 5|Новый список' && (await hash()) === at,
    `«${listsShelf}»; форма нового ${canAdd}; чипы «${chip}»; ${await hash()}`,
  )

  // ─ Тридцать строк — одним действием, запятая в строке остаётся.
  const lines = Array.from({ length: 30 }, (_, i) => `позиция ${i + 1}, шт.`)
  await type(FIELD, lines.join('\n'))
  const many = await flat('.list-add__preview')
  await submit(FIELD)
  const all = (await open()).split('|')
  check(
    'вставленные 30 строк — 30 пунктов по порядку, внизу — Р-141',
    has(many, 'Добавится 30:') && has(many, 'и ещё 20') && all.length === 35 && all.slice(5).join('|') === lines.join('|') &&
      (await left()) === 'осталось 35',
    `${many.slice(0, 60)}; пунктов ${all.length}; ${await left()}`,
  )

  // ─ Списка больше нет: адрес так и говорит, пункты — снова в неразобранном.
  await leaving.put({ notes: [{ ...(await stored('notes', id)), deleted: true, updatedAt: new Date().toISOString() }] })
  await go(at.slice(1))
  const lost = await screen()
  await go('/inbox')
  const returned = await screen()
  check(
    'удалённый список: «Список не найден», его пункты снова в неразобранном — Р-141',
    has(lost, 'Список не найден') && has(returned, 'батарейки') && has(returned, 'позиция 30, шт.') && !has(returned, 'Покупки'),
    lost.replace(/\s+/g, ' ').slice(0, 80),
  )
}

/**
 * Весь список (Р-142): «Убрать сделанное» и «Отменить», «Весь список — в план» и переход
 * из плана обратно, занятое и новое название, удаление с пунктами и возврат из «Недавно
 * удалённого». Записи свои; идёт после `listScenario`: тот считает чипы с пустого места.
 */
async function listAllScenario() {
  const { hash, press, type, submit, stored } = leaving
  const at = '/list/all-0'
  const updatedAt = new Date().toISOString()
  const note = (id, text, more = {}) => ({
    id: `all-${id}`, updatedAt, text, kind: 'task', capturedOn: localDay(), plannedFor: null, status: 'open', refs: ['list:all-0'], ...more,
  })
  const list = (id, text) => note(id, text, { kind: 'goal', list: true, status: 'dropped', refs: undefined })
  const bought = { status: 'done', doneOn: localDay() }
  await leaving.put({
    notes: [
      list('0', 'Магазин'),list('other', 'Дача'), note('goal', 'Всё: мастерская', { kind: 'goal', refs: undefined }),
      note('1', 'Всё: соль'), note('2', 'Всё: краска', { refs: ['list:all-0', 'note:all-goal'] }),
      note('3', 'Всё: кисть', { plannedFor: localDay(1) }), note('4', 'Всё: хлеб', bought), note('5', 'Всё: губки', bought),
    ],
  })
  const flat = (selector) => run(`document.querySelector(${JSON.stringify(selector)})?.innerText.replace(/\\s+/g, ' ').trim() ?? ''`)
  const rows = (done) => run(`[...document.querySelectorAll('.plan-item${done ? '--done' : ':not(.plan-item--done)'} .plan-item__text')].map((el) => el.textContent.trim()).sort().join('|')`)
  const byName = (text) => `[...document.querySelectorAll('button')].find((el) => el.textContent.trim() === ${JSON.stringify(text)})`
  const button = (text) => run(`Boolean(${byName(text)})`)
  const status = async (id) => {
    const { status, deleted, refs } = await stored('notes', `all-${id}`)
    return `${status}${deleted ? ' удалено' : ''} ${(refs ?? []).join(',')}`
  }

  // ─ «Убрать сделанное» двойным касанием: блока нет, записи целы; «Отменить» возвращает.
  await go(at)
  const before = await rows(true)
  const spot = JSON.parse(await run(`(() => {
    const button = ${byName('Убрать сделанное')}
    button.scrollIntoView({ block: 'center' })
    const rect = button.getBoundingClientRect()
    button.click()
    return JSON.stringify({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 })
  })()`))
  await sleep(200)
  await run(`document.elementFromPoint(${spot.x}, ${spot.y})?.closest('button')?.click()`)
  await sleep(800)
  const empty = [await rows(true), await rows(false), await flat('.list-all .added'), await button('Убрать сделанное'), await status('4')]
  await press('.list-all .added button', 'Отменить')
  await sleep(600)
  const back = await rows(true)
  await press('button', 'Убрать сделанное')
  await sleep(600)
  check(
    '«Убрать сделанное», хоть двойным касанием: сделанного в списке нет, записи целы, «Отменить» возвращает — Р-142',
    before === 'Всё: губки|Всё: хлеб' && empty.join(' / ') === ' / Всё: кисть|Всё: краска|Всё: соль / Убрано 2 Отменить / false / done was:all-0' &&
      back === before && (await rows(true)) === '',
    `${before} → ${empty.join(' / ')} → ${back}`,
  )

  // ─ «Весь список — в план»: одно дело на сегодня, под ним — сколько осталось, тап ведёт в список.
  await press('button', 'Весь список — в план')
  await sleep(600)
  const stands = [has(await flat('.list-all'), 'в плане на сегодня'), await button('Весь список — в план'), await rows(false)]
  await go('/')
  const row = () => run(`(${planRow('Магазин')})?.innerText.replace(/\\s+/g, ' ').trim() ?? ''`)
  const planned = await row()
  await act(`const found = ${planRow('Магазин')}; found?.querySelector('.plan-item__goal a')?.click()`)
  await sleep(500)
  const opened = await hash()
  check(
    '«Весь список — в план»: одно дело с «осталось 3», тап открывает список; в самом списке его нет — Р-142',
    stands.join(' / ') === 'true / false / Всё: кисть|Всё: краска|Всё: соль' && has(planned, 'осталось 3') && opened === `#${at}`,
    `${stands.join(' / ')}; «${planned}»; ${opened}`,
  )

  // ─ «Править»: занятое название не пишется, новое — пишется; дело в плане — под прежним именем, со ссылкой.
  await press('button', 'Править')
  await type('input[name=list-title]', ' дача')
  await submit('input[name=list-title]')
  const taken = [has(await flat('.list-edit'), 'Такой список уже есть'), (await stored('notes', 'all-0')).text]
  await type('input[name=list-title]', 'Рынок')
  await submit('input[name=list-title]')
  const renamed = await flat('h1')
  await go('/')
  const kept = await row()
  check(
    'название занято — «Такой список уже есть», не пишется; переименован — дело в плане прежнее, переход цел — Р-142',
    taken.join() === 'true,Магазин' && renamed === 'Рынок' && has(kept, 'осталось 3'),
    `${taken.join()}; «${renamed}»; «${kept}»`,
  )

  // ─ «Удалить список» с пунктами: вопрос с числом; у замысла, в плане и сделанное целы; вернули — всё на месте.
  await go(at)
  await press('button', 'Править')
  await press('button', 'Удалить список')
  const question = await flat('.list-ask')
  await sleep(300)
  await press('.list-ask button', 'Удалить и пункты')
  await sleep(900)
  // Дело замысла осталось у него — итог сказан здесь же, на «Сегодня» не уводит (Р-144).
  const left = [await hash(), await flat('.screen-head')]
  await go('/')
  const plain = await row()
  const states = [await status('0'),await status('1'), await status('2'), await status('3'), await status('4')]
  await go('/settings')
  await unfold('Недавно удалённое')
  const deletedRow = await flat('.deleted__row')
  await press('.deleted__row button', 'Вернуть все 2')
  await sleep(700)
  await go(at)
  const returned = [await flat('h1'), await rows(false), await rows(true)]
  check(
    '«Удалить и пункты»: нужное вне списка и сделанное целы, дело в плане — обычное; «Вернуть» — список с пунктами — Р-142',
    has(question, 'В нём 3 открытых пункта') && has(question, 'Из них 2') && has(question, '«Оставить пункты»: у замысла — 1, в плане — 1, в «Неразобранном» — 1.') &&
      left[0] === `#${at}` && has(left[1], 'Список «Рынок» удалён') && has(left[1], 'у замысла — 1, в плане — 1, удалено — 1') && plain !== '' && !has(plain, 'осталось') && has(deletedRow, 'Список: Рынок') &&
      states.join(' / ') === 'dropped удалено  / open удалено list:all-0 / open list:all-0,note:all-goal / open list:all-0 / done was:all-0' &&
      returned.join(' / ') === 'Рынок / Всё: кисть|Всё: краска|Всё: соль / ',
    `«${question}»; ${left.join(' ')}; «${plain}»; ${states.join(' / ')}; «${deletedRow}»; ${returned.join(' / ')}`,
  )
}

/**
 * Сделанное названиями (Р-145): «Замыслы», «Списки» и «Без замысла» в обзоре недели и итогах
 * месяца; «На неделю» и «Отменить»; старая неделя — без «Дальше»; удаление списка с пунктом
 * в плане — «Оставить пункты» (Р-148), а где все лягут в неразобранное — как раньше, сразу
 * «Сегодня». Записи свои; прочие замыслы ему не мешают.
 */
async function donePeriodScenario() {
  const { hash, press, label, stored } = leaving
  const updatedAt = new Date().toISOString()
  const note = (id, text, more = {}) => ({
    id: `done-${id}`, updatedAt, text, kind: 'task', capturedOn: localDay(-60), plannedFor: null, status: 'open', ...more,
  })
  const done = { status: 'done', doneOn: localDay() }
  await leaving.put({
    notes: [
      note('goal', 'Итог: мастерская', { kind: 'goal' }), note('still', 'Итог: стоит', { kind: 'goal' }),
      note('list', 'Итог: покупки', { kind: 'goal', list: true, status: 'dropped' }),
      note('1', 'Итог: шкаф', { ...done, refs: ['note:done-goal'] }), note('2', 'Итог: краска', { ...done, refs: ['note:done-goal', 'list:done-list'] }),
      note('3', 'Итог: кисть', { ...done, refs: ['was:done-list'] }), note('4', 'Итог: валик', { refs: ['list:done-list'] }),
      note('next', 'Итог: балкон', { refs: ['note:done-goal'] }), note('loose', 'Итог: посылка', done),
    ],
  })
  const block = async (title) => (await run(`[...document.querySelectorAll('h2')].find((el) => el.textContent.trim() === ${JSON.stringify(title)})
    ?.closest('section')?.innerText ?? ''`)).replace(/\s+/g, ' ')
  const unfoldBy = async (start) => {
    await act(`startsWith('.fold__btn[aria-expanded="false"]', ${JSON.stringify(start)})?.click()`)
    await sleep(400)
  }
  const blocks = async () => {
    await unfoldBy('Ещё')
    await unfoldBy('Сделано дел:')
    return [await block('Замыслы'), await block('Списки'), await block('Без замысла')]
  }

  await go(`/review?week=${localDay()}`)
  const week = await blocks()
  await go(`/month?m=${localDay().slice(0, 7)}`)
  const month = await blocks()
  check(
    'сделанное названиями: у замысла, в списках и без замысла — в неделе и в месяце; «дальше», «осталось» и стоящие — только в неделе — Р-145',
    [week, month].every(([goals, , loose]) => has(goals, 'Сделано 2: Итог: ') && has(goals, 'Итог: краска') && has(loose, 'Итог: посылка') && !has(loose, 'Итог: шкаф') && !has(loose, 'Итог: кисть')) &&
      has(week[0], 'Дальше: Итог: балкон') && /Итог: стоит За неделю ничего не сделано · последнее движение/.test(week[0]) && has(week[1], 'Итог: покупки сделано 2, осталось 1') &&
      !has(month[0], 'Дальше') && !has(month[0], 'Итог: стоит') && has(month[1], 'Итог: покупки сделано 2') && !has(month[1], 'осталось'),
    `${week.join(' / ').slice(0, 400)}; месяц: ${month.join(' / ').slice(0, 300)}`,
  )

  // ─ Время замысла (Р-150): два блока сделанного дела — сегодня, блок открытого — неделю назад; кнопка категории — мимо.
  const spent = (id, day, minutes, more = {}) => ({
    id: `done-time-${id}`, updatedAt, date: localDay(day), categoryId: 'done-cat', minutes, refs: [`note:done-${id.split('-')[0]}`], ...more,
  })
  const time = [spent('1-a', 0, 30), spent('1-b', 0, 45), spent('next-c', -7, 20), spent('free-d', 0, 600, { refs: undefined })]
  await leaving.put({ categories: [{ id: 'done-cat', updatedAt, name: 'Итог-занятие', order: 951, kind: 'neutral' }], time })
  await go('/help')
  await go(`/review?week=${localDay()}`)
  const weekTime = await block('Замыслы')
  await go(`/review?week=${localDay(-7)}`)
  const pastTime = await block('Замыслы')
  await go(`/month?m=${localDay().slice(0, 7)}`)
  const monthTime = await block('Замыслы')
  await go('/goal/done-goal')
  const goalLine = (await run(`document.querySelector('.screen-head .goal__title ~ .muted')?.textContent ?? ''`)).replace(/\s+/g, ' ')
  const sameMonth = localDay(-7).slice(0, 7) === localDay().slice(0, 7)
  check(
    'время замысла: в неделе — блоки её дней, прошлой недели — в прошлой, хоть дело не сделано; в месяце и на экране замысла; кнопки — мимо — Р-150',
    /Итог: мастерская Сделано 2: [^·]*время 1 ч 15 мин по 1 делу из 2 /.test(weekTime) && /Итог: мастерская время 20 мин по 1 делу /.test(pastTime) &&
      has(monthTime, sameMonth ? 'время 1 ч 35 мин по 2 делам из 3' : 'время 1 ч 15 мин по 1 делу из 2') &&
      goalLine === '3 дела, сделано 2 · время 1 ч 35 мин по 2 делам из 3' && has(weekTime, 'Кнопки категорий'),
    `неделя: ${weekTime.slice(0, 160)}; прошлая: ${pastTime.slice(0, 120)}; месяц: ${monthTime.slice(0, 160)}; замысел: «${goalLine}»`,
  )
  await leaving.put({ time: time.map((each) => ({ ...each, deleted: true })) })
  await go('/help')

  // ─ «На неделю», хоть двойным касанием, — период до воскресенья, в воскресенье — следующая неделя; «Отменить» возвращает.
  const sunday = new Date().getDay() === 0
  const [from, to] = sunday ? [1, 7] : [0, 7 - new Date().getDay()]
  await go(`/review?week=${localDay()}`)
  await label('На неделю: Итог: балкон')
  await label('Отменить: Итог: балкон')
  await sleep(700)
  const put = await stored('notes', 'done-next')
  const reply = await block('Замыслы')
  await go('/')
  const planned = await run(`(${planRow('Итог: балкон')})?.innerText ?? ''`)
  await go(`/review?week=${localDay()}`)
  const again = await block('Замыслы')
  await go('/help')
  await leaving.put({ notes: [note('next', 'Итог: балкон', { refs: ['note:done-goal'] })] })
  await go(`/review?week=${localDay(-7)}`)
  await label('На неделю: Итог: балкон')
  await sleep(700)
  await label('Отменить: Итог: балкон')
  await sleep(700)
  const undone = await stored('notes', 'done-next')
  const back = await block('Замыслы')
  check(
    '«На неделю»: дело в плане до воскресенья, с подписью периода и на «Сегодня»; «Отменить» возвращает — Р-145',
    put.plannedFor === localDay(from) && put.plannedTo === localDay(to) && /В плане \d\d\.\d\d–\d\d\.\d\d Отменить/.test(reply) &&
      (sunday ? planned === '' : /\d\d\.\d\d–\d\d\.\d\d/.test(planned)) && has(again, 'в плане на ') &&
      undone.plannedFor === null && !('plannedTo' in undone) && has(back, 'Дальше: Итог: балкон'),
    `${put.plannedFor}–${put.plannedTo}; «${planned.replace(/\s+/g, ' ')}»; потом ${undone.plannedFor}`,
  )

  await go(`/review?week=${localDay(-21)}`)
  const old = await blocks()
  check(
    'обзор старой недели — без «Дальше» и «На неделю», замысел без движения назван — Р-145',
    has(old[0], 'Итог: стоит') && !has(old[0], 'Дальше') && !has(old[0], 'На неделю') && old[1] === '',
    old.join(' / ').slice(0, 200),
  )

  // ─ Пункт в плане, замыслов нет — «Оставить пункты» и счёт до и после, список на своём месте (Р-148).
  await leaving.put({
    notes: [
      note('list2', 'Итог: рынок', { kind: 'goal', list: true, status: 'dropped' }),
      note('5', 'Итог: соль', { refs: ['list:done-list2'], plannedFor: localDay(1) }), note('6', 'Итог: хлеб', { refs: ['list:done-list2'] }),
    ],
  })
  await go('/list/done-list2')
  await press('button', 'Править')
  await press('button', 'Удалить список')
  await sleep(300)
  const asks = (await run(`document.querySelector('.list-ask')?.innerText ?? ''`)).replace(/\s+/g, ' ')
  await press('.list-ask button', 'Оставить пункты')
  await sleep(900)
  const gone = (await run(`document.querySelector('.screen-head')?.innerText ?? ''`)).replace(/\s+/g, ' ')
  check(
    'удаление списка с пунктом в плане: «Оставить пункты», сколько где — до и после — Р-148',
    has(asks, '«Оставить пункты»: в плане — 1, в «Неразобранном» — 1.') && !has(asks, 'Пункты — в неразобранное') &&
      has(gone, 'Открытые пункты: в плане — 1, в «Неразобранном» — 1.') && (await stored('notes', 'done-5')).plannedFor === localDay(1),
    `«${asks}»; «${gone}»`,
  )

  // ─ Ни замысла, ни плана у открытого пункта — вопрос и уход прежние.
  await go('/list/done-list')
  await press('button', 'Править')
  await press('button', 'Удалить список')
  await sleep(300)
  const question = await run(`document.querySelector('.list-ask')?.innerText ?? ''`)
  await press('.list-ask button', 'Пункты — в неразобранное')
  await sleep(900)
  const at = await hash()
  check(
    'удаление списка, где все пункты лягут в неразобранное: прежние слова и сразу «Сегодня» — Р-142',
    has(question, 'Пункты — в неразобранное') && !has(question, 'Оставить пункты') && at === '#/' && (await stored('notes', 'done-list')).deleted === true,
    `«${question.replace(/\s+/g, ' ')}»; ${at}`,
  )
}

/**
 * Замысел и список у дела (Р-143): «Куда» при записи — в список строкой, к замыслу вместе
 * с днём; оба поля в карточке и обе ссылки в строке; «+» из «Из списков»; «Убрать из
 * плана»; смена списка на его экране и на «Заметках» с «Отменить». Записи свои.
 */
async function placeScenario() {
  const { value, press, label, type, submit, stored } = leaving
  const updatedAt = new Date().toISOString()
  const note = (id, text, more = {}) => ({
    id: `place-${id}`, updatedAt, text, kind: 'task', capturedOn: localDay(), plannedFor: null, status: 'open', ...more,
  })
  await leaving.put({
    notes: [
      note('L', 'Лавка', { kind: 'goal', list: true, status: 'dropped' }),
      note('G', 'Куда: мастерская', { kind: 'goal' }),
      note('free', 'Куда: ничьё'),
    ],
  })
  const FIELD = 'textarea[name=text]'
  const PLACE = 'select[name=capture-place]'
  const flat = (selector) => run(`document.querySelector(${JSON.stringify(selector)})?.innerText.replace(/\\s+/g, ' ').trim() ?? ''`)
  const choose = async (selector, title) => {
    await act(`
      const select = document.querySelector(${JSON.stringify(selector)});
      const option = [...select.options].find((each) => each.textContent.trim() === ${JSON.stringify(title)});
      set(select, option.value);
      select.dispatchEvent(new Event('change', { bubbles: true }));
    `)
    await sleep(700)
  }
  const texts = () => run(`[...document.querySelectorAll('.plan-item:not(.plan-item--done) button.plan-item__text')].map((el) => el.textContent.trim()).join('|')`)
  const links = (text) =>
    run(`[...((${planRow(text)})?.querySelectorAll('.plan-item__under a') ?? [])].map((el) => el.textContent + ' ' + el.getAttribute('href')).join('|')`)
  const tap = async (text) => {
    await waitFor(planRow(text), 5000)
    await act(`const row = ${planRow(text)}; row?.querySelector('button.plan-item__text')?.click()`)
    await sleep(400)
  }
  const refs = async (id) => ((await stored('notes', id)).refs ?? []).slice().sort().join()
  const dayChips = () => run(`document.querySelector('[aria-label="В план при записи"]') !== null`)
  const groups = () => run(`[...document.querySelectorAll('${PLACE} optgroup')].map((el) => el.label).join('|')`)

  // ─ «Куда»: у дела — замыслы и списки, у мысли — замыслы, у замысла поля нет.
  await go('/inbox')
  await waitFor(`document.querySelector('${PLACE}')`, 5000)
  const kinds = [await groups()]
  for (const kind of ['Мысль', 'Замысел', 'Дело']) {
    await press('[aria-label="Вид записи"] button', kind)
    kinds.push(`${(await run(`document.querySelector('${PLACE}') !== null`)) ? 'есть' : 'нет'} ${await groups()}`)
  }
  check(
    '«Куда»: у дела — замыслы и списки, у мысли — только замыслы, у замысла поля нет — Р-143',
    kinds.join(' / ') === 'Замыслы|Списки / есть Замыслы / нет  / есть Замыслы|Списки',
    kinds.join(' / '),
  )

  // ─ В список: строка делится, чипов дня нет; двойное касание «Записать» пишет один раз и ничего не выбирает.
  await type(FIELD, 'хлеб, молоко 1,5 л, соль')
  const unsplit = await run(`document.querySelector('.list-add__preview') === null`)
  await choose(PLACE, 'Лавка')
  const preview = await flat('.list-add__preview')
  const noDays = !(await dayChips())
  const spot = JSON.parse(await run(`(() => {
    const button = document.querySelector('form.form button[type=submit]')
    button.scrollIntoView({ block: 'center' })
    const rect = button.getBoundingClientRect()
    button.click()
    return JSON.stringify({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 })
  })()`))
  await sleep(200)
  await run(`document.elementFromPoint(${spot.x}, ${spot.y})?.closest('button')?.click()`)
  await sleep(900)
  const reply = await flat('.added')
  const after = [await value(FIELD), await value(PLACE), await dayChips(), await run(`document.querySelectorAll('form.form .chip--on').length`)]
  check(
    'запись в список с «Заметок»: видно, что получится, дня нет; отклик с числом, «Куда» и вид — с чистого — Р-143',
    unsplit && has(preview, 'Добавится 3: хлеб · молоко 1,5 л · соль') && has(preview, 'Одним пунктом') && noDays &&
      reply === 'Записано 3 в список «Лавка» Отменить' && after.join('|') === '||true|1',
    `«${preview}»; дня нет ${noDays}; «${reply}»; ${after.join('|')}`,
  )

  await type(FIELD, 'Хлеб, мёд')
  await choose(PLACE, 'Лавка')
  await submit(FIELD)
  const again = await flat('.added')
  await go('/list/place-L')
  const four = await texts()
  await go('/inbox')
  await type(FIELD, 'сыр, лук')
  await choose(PLACE, 'Лавка')
  await submit(FIELD)
  await press('.added button', 'Отменить')
  await sleep(600)
  await go('/list/place-L')
  const undone = await texts()
  check(
    'уже открытое в списке второй раз не встаёт и названо; «Отменить» убирает только своё — Р-143',
    again === 'Записано 1 в список «Лавка» Уже есть: Хлеб Отменить' && four === 'хлеб|молоко 1,5 л|соль|мёд' && undone === four,
    `«${again}»; ${four} → ${undone}`,
  )

  // ─ К замыслу вместе с днём; потом в плане — и список: оба поля, обе ссылки.
  await go('/inbox')
  await type(FIELD, 'Куда: краска')
  await choose(PLACE, 'Куда: мастерская')
  await press('[aria-label="В план при записи"] button', 'На сегодня')
  await submit(FIELD)
  const saved = await screen()
  await go('/')
  await tap('Куда: краска')
  const fields = [await value('select[name=plan-goal]'), await value('select[name=plan-list]')]
  await choose('select[name=plan-list]', 'Лавка')
  const both = await links('Куда: краска')
  const paint = await run(`new Promise((done) => {
    const request = indexedDB.open('deluvremya')
    request.onsuccess = () => {
      const found = request.result.transaction('notes').objectStore('notes').getAll()
      found.onsuccess = () => { request.result.close(); done(found.result.find((each) => each.text === 'Куда: краска')?.id ?? '') }
    }
  })`)
  check(
    'к замыслу и сразу на сегодня; в карточке плана — «Замысел» и «Список», в строке — две ссылки — Р-143',
    has(saved, 'Записано: дело к замыслу «Куда: мастерская»') && has(saved, 'Поставлено на сегодня') && fields.join('|') === 'place-G|' &&
      both === 'Куда: мастерская #/goal/place-G|в списке «Лавка» #/list/place-L' && (await refs(paint)) === 'list:place-L,note:place-G',
    `${line(saved, 'Записано')}; поля ${fields.join('|')}; «${both}»; ${await refs(paint)}`,
  )

  // ─ «Из списков»: «+» — на сегодня, счёт меньше на одно. «Убрать из плана» — дело снова у замысла и в списке.
  const count = async () => Number(/Из списков · (\d+)/.exec(await flat('.plan-sources .chips'))?.[1])
  const order = await run(`[...document.querySelectorAll('.plan-sources .chip')].map((el) => el.textContent.split(' · ')[0]).join('|')`)
  const before = await count()
  await act(`startsWith('.plan-sources .chip', 'Из списков')?.click()`)
  await sleep(400)
  await label('В план на сегодня: соль')
  await sleep(500)
  const less = await count()
  const salt = await run(`Boolean(${planRow('соль')}?.querySelector('.check-btn'))`)
  await label('Перенести: Куда: краска')
  await act(`const back = ${planRow('Куда: краска')}; [...back.querySelectorAll('.plan-move button')].find((el) => el.textContent.trim() === 'Убрать из плана')?.click()`)
  await sleep(700)
  const more = await count()
  check(
    'чип «Из списков» — между замыслами и неразобранным: «+» ставит на сегодня; «Убрать из плана» возвращает в список — Р-143',
    order === 'Из замыслов|Из списков|Из неразобранного' && before - less === 1 && salt && more - less === 1 && (await stored('notes', paint)).plannedFor === null,
    `${order}; ${before} → ${less} → ${more}; соль в плане ${salt}`,
  )

  // ─ На экране замысла — только список, на экране списка — только замысел; отметил там — отмечено здесь.
  await go('/goal/place-G')
  const atGoal = await flat('.goal-next .plan-item__under')
  await go('/list/place-L')
  const atList = await links('Куда: краска')
  await label('Сделано: Куда: краска')
  await sleep(600)
  await go('/goal/place-G')
  const doneThere = await run(`document.querySelector('.plan-item--done button.plan-item__text')?.textContent ?? ''`)
  check(
    'дело видно в обоих местах, своё место в строке не названо; отметили в списке — сделано и у замысла — Р-143',
    atGoal === 'в списке «Лавка»' && atList === 'Куда: мастерская #/goal/place-G' && doneThere === 'Куда: краска',
    `у замысла «${atGoal}»; в списке «${atList}»; сделано «${doneThere}»`,
  )

  // ─ Сняли список: у дела в плане и у сделанного — отклик на месте строки, «Отменить» возвращает.
  await go('/list/place-L')
  const left = []
  for (const text of ['соль', 'Куда: краска']) {
    await tap(text)
    await choose('select[name=plan-list]', '— без списка —')
    left.push(await flat('.plan-item .goal-reply'), await run(`Boolean(${planRow(text)})`))
    await press('.plan-item .goal-reply button', 'Отменить')
    await sleep(600)
    left.push(await run(`Boolean(${planRow(text)})`))
  }
  check(
    '«без списка» на его экране: пункт ушёл, на месте — «Убрано из списка», «Отменить» возвращает; у сделанного тоже — Р-143',
    left.join('|') === 'Убрано из списка Отменить|false|true|Убрано из списка Отменить|false|true' &&
      (await refs(paint)) === 'list:place-L,note:place-G',
    `${left.join('|')}; ${await refs(paint)}`,
  )

  // ─ На «Заметках» дело, поставленное в список, уходит — и сказано куда.
  await go('/inbox')
  await act(`startsWith('.note__main', 'Куда: ничьё')?.click()`)
  await sleep(400)
  await choose('select[name=note-list]', 'Лавка')
  const inList = [await flat('.added'), await run(`[...document.querySelectorAll('.note__main')].some((el) => el.textContent.trim() === 'Куда: ничьё')`), await refs('place-free')]
  await press('.added button', 'Отменить')
  await sleep(600)
  const backHere = await run(`[...document.querySelectorAll('.note__main')].some((el) => el.textContent.trim() === 'Куда: ничьё')`)
  check(
    'список в карточке на «Заметках»: дело ушло из неразобранного, сказано куда, «Отменить» возвращает — Р-143',
    inList.join('|') === 'Теперь в списке «Лавка» Отменить|false|list:place-L' && backHere && (await refs('place-free')) === '',
    `${inList.join('|')}; вернулось ${backHere}`,
  )
}

/** Замысел в раскрытой карточке пункта плана — выбором по названию; '— без замысла —' снимает. */
async function pickPlanGoal(title) {
  await act(`
    const select = document.querySelector('select[name=plan-goal]');
    const option = [...select.options].find((each) => each.textContent.trim() === ${JSON.stringify(title)});
    set(select, option.value);
    select.dispatchEvent(new Event('change', { bubbles: true }));
  `)
  await sleep(700)
}

/** Строка пункта плана по его тексту — выражением на странице. */
const planRow = (text) =>
  `[...document.querySelectorAll('li.plan-item')].find((el) => el.querySelector('button.plan-item__text')?.textContent.trim() === ${JSON.stringify(text)})`

/**
 * Замысел из плана (Р-138): выбор в карточке пункта пишется сразу и набранного
 * не трогает, в строке — ссылка на экран замысла, с набранным она спрашивает;
 * у сделанного вне плана достигнутый замысел стоит в выборе, смена меняет счёт;
 * у пункта повтора меняется он один. Записи — свои, замысел — из начала части.
 */
async function planGoalScenario() {
  const { value, hash, type, asked, stay, stored } = leaving
  const updatedAt = new Date().toISOString()
  const today = localDay()
  const GOAL = 'Выучить испанский'
  const note = (id, text, more = {}) => ({
    id: `plan-goal-${id}`, updatedAt, text, kind: 'task', capturedOn: today, plannedFor: null, status: 'open', ...more,
  })
  const [task, done, daily] = ['Замысел: глаголы', 'Замысел: словарь куплен', 'Замысел: карточки слов']
  const dailyItem = `plan-goal-daily:${today}`
  await leaving.put({
    notes: [
      note('reached', 'Замысел: достигнутый', { kind: 'goal', status: 'done', doneOn: localDay(-1) }),
      note('task', task, { plannedFor: today }),
      note('done', done, { status: 'done', doneOn: today, refs: ['note:plan-goal-reached'] }),
      note('daily', daily, { repeat: { from: today, every: 'days', step: 1 } }),
      { ...note('daily', daily, { plannedFor: today, refs: ['repeat:plan-goal-daily'] }), id: dailyItem },
    ],
  })
  const tap = async (text) => {
    await waitFor(planRow(text), 5000)
    await act(`const row = ${planRow(text)}; row?.querySelector('button.plan-item__text')?.click()`)
    await sleep(400)
  }
  const link = (text) =>
    run(`(() => { const found = ${planRow(text)}?.querySelector('.plan-item__goal a'); return found ? found.textContent + ' ' + found.getAttribute('href') : '' })()`)
  const follow = async (text) => {
    await act(`const row = ${planRow(text)}; row?.querySelector('.plan-item__goal a')?.click()`)
    await sleep(700)
  }
  const goalMeta = () => run(`document.querySelector('.screen-head .goal__title ~ .muted')?.textContent ?? ''`)
  const TEXT = 'textarea[name=plan-note-text]'
  const ESTIMATE = 'input[name=plan-estimate]'
  const SELECT = 'select[name=plan-goal]'

  // ─ Набрано и текстом, и оценкой: выбор пишется сразу, карточка на месте, вопроса нет.
  await go('/')
  await tap(task)
  const before = [await value(SELECT), await link(task)]
  await type(TEXT, `${task}, набрано`)
  await type(ESTIMATE, '7')
  await pickPlanGoal(GOAL)
  const kept = [await value(TEXT), await value(ESTIMATE)]
  const calm = await leaving.quiet()
  const goalId = await value(SELECT)
  const linked = await link(task)
  const written = await stored('notes', 'plan-goal-task')
  check(
    'замысел в карточке пункта плана: записан сразу, набранное на месте, без вопроса; в строке — ссылкой — Р-138',
    before.join('|') === '|' && kept.join('|') === `${task}, набрано|7` && calm && Boolean(goalId) &&
      written.refs?.join() === `note:${goalId}` && written.text === task && linked === `${GOAL} #/goal/${goalId}`,
    `в поле «${kept.join('», «')}»; refs ${written.refs}; строка «${linked}»`,
  )

  // ─ Ссылка с набранным спрашивает, без него — ведёт на экран замысла, дело там.
  await follow(task)
  const question = await asked()
  await stay()
  const stayed = [await hash(), await value(TEXT)]
  await type(TEXT, task)
  await type(ESTIMATE, '')
  await follow(task)
  const opened = await screen()
  const openedAt = await hash()
  const openedMeta = await goalMeta()
  check(
    'ссылка на замысел из строки плана: набрано — вопрос; нет — экран замысла, дело в нём — Р-138',
    question && stayed.join('|') === `#/|${task}, набрано` && openedAt === `#/goal/${goalId}` && has(opened, task) &&
      has(openedMeta, '2 дела, сделано 0'),
    `вопрос ${question}; ${stayed.join(', ')}; ${openedAt}; ${openedMeta}`,
  )

  // ─ Сделанное вне плана: достигнутый замысел стоит в выборе, смена — в счёте нового.
  await go('/')
  await unfold('Сделано вне плана')
  await tap(done)
  const reached = [await value(SELECT), await link(done)]
  const near = await run(`${planRow(done)}?.querySelector('.plan-item__under')?.innerText ?? ''`)
  await pickPlanGoal(GOAL)
  const moved = await stored('notes', 'plan-goal-done')
  await follow(done)
  const doneMeta = await goalMeta()
  check(
    'сделанное: достигнутый замысел стоит в выборе и рядом с подписью; сменили — новый считает его в «сделано» — Р-138',
    reached.join('|') === 'plan-goal-reached|Замысел: достигнутый #/goal/plan-goal-reached' && has(near, 'не было в плане') &&
      moved.refs?.join() === `note:${goalId}` && moved.status === 'done' && has(doneMeta, '3 дела, сделано 1'),
    `«${reached.join('», «')}»; под текстом «${near.replace(/\s+/g, ' ')}»; ${moved.refs}; ${doneMeta}`,
  )

  // ─ Пункт повтора: меняется он один.
  await go('/')
  await tap(daily)
  await pickPlanGoal(GOAL)
  const item = await stored('notes', dailyItem)
  const pattern = await stored('notes', 'plan-goal-daily')
  await pickPlanGoal('— без замысла —')
  const cleared = await stored('notes', dailyItem)
  check(
    'пункт повтора: замысел меняется и снимается у него одного, повтор прежний — Р-138',
    item.refs?.join() === `repeat:plan-goal-daily,note:${goalId}` && pattern.refs === undefined &&
      cleared.refs?.join() === 'repeat:plan-goal-daily' && (await link(daily)) === '',
    `пункт ${item.refs}; повтор ${pattern.refs}; снят — ${cleared.refs}`,
  )
}

/**
 * Сделанный пункт — в учёт одним касанием (Р-119): в первый раз — выбор
 * категории и минут, двойное касание — один блок; блок виден в «Блоках дня»
 * с названием дела; такое же дело — уже с категорией и минутами; снятая
 * галочка блок оставляет; «Отменить» его убирает; дело из хвоста не теряет
 * строку. У второго такого же дела в карточке — подсказка у оценки (Р-151).
 * Пункты и блок за собой убирает: счёт времени и плана — прежний.
 */
async function doneToTimeScenario() {
  const first = 'Пробежка у озера'
  const second = 'пробежка  у озера'
  const late = 'Полить кактус'
  // Строка пункта — по тексту; в плане бывают и чужие.
  const item = (text) =>
    `[...document.querySelectorAll('li.plan-item')].find((el) => el.querySelector('button.plan-item__text')?.textContent.trim() === ${JSON.stringify(text)})`
  const offer = (text) => run(`${item(text)}?.querySelector('.done-time')?.innerText ?? ''`)
  const tick = async (text) => {
    await act(`const row = ${item(text)}; row?.querySelector('.check-btn')?.click()`)
    await sleep(700)
  }
  const add = async (text) => {
    await act(`
      set(document.querySelector('input[name=plan-text]'), ${JSON.stringify(text)});
      byText('button', 'Добавить')?.click();
    `)
    await sleep(700)
  }
  const remove = async (text) => {
    await act(`const row = ${item(text)}; row?.querySelector('button.plan-item__text')?.click()`)
    await sleep(400)
    await act(`
      window.confirm = () => true;
      const card = ${item(text)}?.querySelector('.plan-card');
      [...(card?.querySelectorAll('button') ?? [])].find((el) => el.textContent.trim() === 'Удалить')?.click();
    `)
    await sleep(700)
  }
  const press = async (label) => {
    await act(`startsWith('.done-time button', ${JSON.stringify(label)})?.click()`)
    await sleep(700)
  }
  const total = () => run(`document.querySelector('.day-sum .lead')?.textContent ?? ''`)
  const flat = (text) => text.replace(/\s+/g, ' ')

  // Карточка пункта: подсказка у оценки (Р-151), сама оценка в строке и нажатая кнопка. Закрывает за собой.
  const estimating = async (text) => {
    const toggle = async () => {
      await act(`const row = ${item(text)}; row?.querySelector('button.plan-item__text')?.click()`)
      await sleep(700)
    }
    await toggle()
    const seen = JSON.parse(await run(`(() => {
      const row = ${item(text)}
      return JSON.stringify({
        card: Boolean(row?.querySelector('.plan-card [aria-label="Оценка"]')),
        hint: row?.querySelector('.previous-time')?.textContent ?? '',
        estimate: row?.querySelector('.plan-item__est')?.textContent ?? '',
        pressed: row?.querySelectorAll('.plan-card .chip[aria-pressed="true"]').length ?? -1,
      })
    })()`))
    await toggle()
    return seen
  }

  await go('/')
  const before = await total()
  await add(first)
  const unknown = await estimating(first)
  await tick(first)
  await waitFor(`document.querySelector('.done-time select')`, 5000)
  const untouched = await total()
  const category = await run(`(() => {
    const select = document.querySelector('.done-time select')
    const option = [...(select?.options ?? [])].find((each) => each.textContent.trim() === 'Прогулка')
    if (!option) return ''
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, option.value)
    select.dispatchEvent(new Event('change', { bubbles: true }))
    return option.textContent.trim()
  })()`)
  await sleep(400)
  const chosen = await offer(first)
  check(
    'галочка у дела: в первый раз — выбор категории и её кнопки, само ничего не пишется — Р-119',
    category === 'Прогулка' && has(chosen, 'Записать в «Прогулка»') && has(chosen, '+30') && has(chosen, 'Не надо') && untouched === before,
    `${flat(chosen).slice(-80)}; итог дня «${before}» → «${untouched}»`,
  )

  // Двойное касание: второе приходит, пока первое пишется; ещё одно — сразу
  // после записи, уже по «Отменить»: его строка тоже не слушает.
  await act(`const pill = startsWith('.done-time button.preset', '+30'); pill?.click(); pill?.click()`)
  await waitFor(`document.querySelector('.done-time__row')`, 5000)
  await act(`byText('.done-time button', 'Отменить')?.click()`)
  await sleep(700)
  const recorded = await offer(first)
  await go('/time')
  await unfold('Блоки дня')
  const blocks = await run(`[...document.querySelectorAll('.tblock__note')].filter((el) => el.textContent === ${JSON.stringify(first)}).length`)
  check(
    'одно касание — «Записано» и «Отменить»; двойное — один блок, в «Блоках дня» — с названием дела — Р-119',
    has(recorded, 'Записано: Прогулка, 30 мин') && has(recorded, 'Отменить') && blocks === 1,
    `${flat(recorded)}; блоков с названием: ${blocks}`,
  )

  // ─ Такое же дело: категория и минуты уже стоят, время за день названо.
  await go('/')
  const left = await run(`document.querySelectorAll('.done-time').length`)
  await add(second)
  const hinted = await estimating(second)
  const [, month, date] = localDay().split('-')
  check(
    'второе такое же дело — у оценки «в прошлый раз» с минутами и днём, сама оценка не ставится; у нового дела строки нет — Р-151',
    unknown.card && unknown.hint === '' &&
      hinted.card && has(hinted.hint, `в прошлый раз — 30 мин, ${date}.${month}`) && hinted.estimate === '' && hinted.pressed === 0,
    `новое: ${JSON.stringify(unknown)}; второе: ${JSON.stringify(hinted)}`,
  )
  await tick(second)
  const again = await offer(second)
  await press('Не надо')
  const closed = await run(`document.querySelectorAll('.done-time').length`)
  check(
    'такое же дело — категория и минуты из прошлого раза; «Не надо» и уход с экрана убирают строку — Р-119',
    left === 0 && has(again, 'Записать 30 мин в «Прогулка»') && has(again, 'За сегодня уже') && closed === 0,
    flat(again),
  )

  // ─ Галочку сняли — блок остался; поставили снова — второго не предлагает; «Отменить» его убирает.
  await tick(first)
  const kept = await offer(first)
  await tick(first)
  const marked = await offer(first)
  await press('Отменить')
  const undone = await offer(first)
  const after = await total()
  check(
    'снятая галочка блок оставляет и говорит о нём; повторная второго не пишет; «Отменить» убирает — Р-119',
    has(kept, 'В учёте осталось 30 мин') &&
      has(kept, 'Убрать') &&
      has(marked, 'Записано: Прогулка, 30 мин') &&
      has(undone, 'в какую категорию') &&
      after === before,
    `${flat(kept)} → ${flat(marked)}; итог дня «${after}»`,
  )
  await remove(first)
  await remove(second)

  // ─ Дело из «С прошлых дней»: «Сделано» в карточке уводит его в свёрнутый блок — строка видна.
  await run(`new Promise((done, fail) => {
    const request = indexedDB.open('deluvremya')
    request.onerror = () => fail(request.error)
    request.onsuccess = () => {
      const tx = request.result.transaction('notes', 'readwrite')
      tx.objectStore('notes').put(${JSON.stringify({
        id: 'smoke-late',
        updatedAt: '2026-01-15T10:00:00.000Z',
        text: late,
        kind: 'task',
        capturedOn: localDay(-1),
        plannedFor: localDay(-1),
        status: 'open',
      })})
      tx.oncomplete = () => { request.result.close(); done(true) }
      tx.onerror = () => fail(tx.error)
    }
  })`)
  await go('/inbox')
  await go('/')
  await act(`
    const button = [...document.querySelectorAll('.fold__btn')].find((el) => el.textContent.trim() === 'Сделано вне плана');
    if (button?.getAttribute('aria-expanded') === 'true') button.click();
  `)
  await act(`const row = ${item(late)}; row?.querySelector('button.plan-item__text')?.click()`)
  await sleep(400)
  await act(`byText('.plan-card button', 'Сделано')?.click()`)
  await sleep(700)
  const lateOffer = await offer(late)
  check(
    'дело из «С прошлых дней»: «Сделано» в карточке — строка под ним в «Сделано вне плана» — Р-119',
    has(lateOffer, 'в какую категорию'),
    flat(lateOffer).slice(0, 80),
  )
  await remove(late)
}

/**
 * Таймер у дела (Р-149): «Начать» у главного и в карточке, строка над планом,
 * «Готово», «Пауза», «Отменить», «Начать» поверх идущего, галочка и удаление при
 * идущем таймере, поле минут. Минуты — сдвигом `startedAt` в настройке, а не
 * ожиданием. Записи — свои.
 */
async function timedThingScenario() {
  const { value, press, type, submit, back, asked, stay, stored } = leaving
  const updatedAt = new Date().toISOString()
  const [today, yesterday] = [localDay(), localDay(-1)]
  const [MAIN, MAIL, REPAIR, CALL] = ['Прогон: дописать отчёт', 'Прогон: разобрать почту', 'Прогон: ремонт', 'Прогон: позвонить']
  const note = (id, text, more = {}) => ({
    id: `timed-${id}`, updatedAt, text, kind: 'task', capturedOn: today, plannedFor: today, status: 'open', ...more,
  })
  await leaving.put({
    categories: [{ id: 'timed-cat', updatedAt, name: 'Прогон-работа', order: 950, kind: 'neutral' }],
    time: [{ id: 'timed-past', updatedAt, date: yesterday, categoryId: 'timed-cat', minutes: 45, note: MAIN }],
    notes: [
      note('main', MAIN, { main: true }),
      note('mail', MAIL),
      note('repair', REPAIR, { plannedTo: localDay(1) }),
      note('call', CALL),
    ],
  })

  const base = (body) => run(`new Promise((done, fail) => {
    const request = indexedDB.open('deluvremya')
    request.onerror = () => fail(request.error)
    request.onsuccess = () => {
      const tx = request.result.transaction(['settings', 'time', 'notes'], 'readwrite')
      const settings = tx.objectStore('settings')
      let result = null
      ${body}
      tx.oncomplete = () => { request.result.close(); done(JSON.stringify(result)) }
      tx.onerror = () => fail(tx.error)
    }
  })`).then((text) => JSON.parse(text ?? 'null'))
  const setting = () => base(`settings.get('timer').onsuccess = (event) => { result = event.target.result?.value ?? null }`)
  const blocks = () =>
    base(`tx.objectStore('time').getAll().onsuccess = (event) => {
      result = event.target.result.filter((each) => !each.deleted && each.id !== 'timed-past' && each.categoryId === 'timed-cat')
    }`)
  const seen = () => run(`document.dispatchEvent(new Event('visibilitychange'))`)
  /** Таймер идёт столько минут. `quiet` — экран об этом не узнаёт, как о соседнем окне. */
  const goes = async (minutes, quiet = false) => {
    const startedAt = new Date(Date.now() - minutes * 60_000).toISOString()
    await base(`settings.get('timer').onsuccess = (event) => {
      const { key, value } = event.target.result
      settings.put({ key, value: { ...value, startedAt: ${JSON.stringify(startedAt)} } })
    }`)
    if (!quiet) await seen()
    return startedAt
  }
  const LINE = `(document.querySelector('.timed')?.innerText ?? '').replace(/\\s+/g, ' ')`
  const lineHas = (text) => waitFor(`${LINE}.includes(${JSON.stringify(text)})`, 5000)
  const timedLine = () => run(LINE)
  const row = (text) =>
    `[...document.querySelectorAll('li.plan-item')].find((el) => el.querySelector('button.plan-item__text')?.textContent.trim() === ${JSON.stringify(text)})`
  const inRow = async (text, label) => {
    // Кнопки не слушают касаний полсекунды после записи.
    await sleep(600)
    await act(`const row = ${row(text)}; [...(row?.querySelectorAll('.timed-start button') ?? [])].find((el) => el.textContent.trim() === ${JSON.stringify(label)})?.click()`)
    await sleep(400)
  }
  const tap = async (label) => {
    await sleep(600)
    await press('.timed button', label)
  }
  const openCard = async (text) => {
    await waitFor(row(text), 5000)
    await act(`const row = ${row(text)}; row?.querySelector('button.plan-item__text')?.click()`)
    await waitFor(`${row(text)}?.querySelector('.plan-card')`, 5000)
  }
  const pick = async (text) => {
    await act(`
      const select = ${row(text)}?.querySelector('select[name=timed-category]');
      if (select) { set(select, 'timed-cat'); select.dispatchEvent(new Event('change', { bubbles: true })) }
    `)
    await sleep(200)
  }

  // ─ Главное: одно касание, перезагрузка, имя на «Учёте».
  await go('/')
  await waitFor(`${row(MAIN)}?.querySelector('.timed-start button')`, 5000)
  const closed = await run(`document.querySelectorAll('.timed-start').length`)
  await inRow(MAIN, 'Начать')
  const at = await lineHas(`Идёт: ${MAIN} · 0 мин`)
  const begun = await setting()
  const startedAt = await goes(3)
  await reload(hasOnPage(`Идёт: ${MAIN}`))
  await lineHas('3 мин')
  const again = await timedLine()
  const second = await run(`[...document.querySelectorAll('a')].some((el) => el.textContent.trim() === 'Остановить →')`)
  const button = await run(`Boolean(${row(MAIN)}?.querySelector('.timed-start'))`)
  check(
    '«Начать» у главного — с одного касания по прошлому разу; у прочих строк кнопки нет; перезагрузка — то же дело и начало, вторая строка «Идёт» не стоит — Р-149',
    closed === 1 && at && begun?.categoryId === 'timed-cat' && begun.thing?.refs.join() === 'note:timed-main' &&
      has(again, `Идёт: ${MAIN} · 3 мин`) && !second && !button,
    `кнопок ${closed}; ${JSON.stringify(begun)}; «${again}»; вторая строка ${second}`,
  )
  await go('/time')
  await unfold('Таймер')
  await waitFor(hasOnPage(`Идёт: ${MAIN} — Прогон-работа`), 5000)
  const panel = await screen()
  check(
    'на «Учёте» таймер назван делом и категорией, сказано, что «Стоп» дело не отметит — Р-149',
    has(panel, `Идёт: ${MAIN} — Прогон-работа`) && has(panel, '«Стоп» — та же «Пауза»'),
    line(panel, 'Идёт'),
  )

  // ─ «Готово» двойным касанием: один блок, дело сделано; «Отменить» возвращает всё.
  await go('/')
  await lineHas('Идёт:')
  await act(`const done = byText('.timed button', 'Готово'); done?.click(); done?.click()`)
  await lineHas('Записано: Прогон-работа, 3 мин')
  await act(`byText('.timed button', 'Отменить')?.click()`)
  await sleep(300)
  const doneLine = await timedLine()
  const [written, finished, off] = [await blocks(), await stored('notes', 'timed-main'), await setting()]
  const under = await run(`document.querySelectorAll('.done-time').length`)
  check(
    '«Готово»: один блок с делом, дело сделано сегодня, таймер стоит, отклик один — Р-149',
    has(doneLine, 'Записано: Прогон-работа, 3 мин') && has(doneLine, 'Отменить') && written.length === 1 && written[0].note === MAIN &&
      written[0].refs?.join() === 'note:timed-main' && written[0].date === today && finished.status === 'done' &&
      finished.doneOn === today && off === null && under === 0,
    `«${doneLine}»; блоков ${written.length}: ${JSON.stringify(written[0])}; ${finished.status}; таймер ${off}; строк под делом ${under}`,
  )
  await tap('Отменить')
  await lineHas('Идёт:')
  const [undoneBlocks, reopened, resumed] = [await blocks(), await stored('notes', 'timed-main'), await setting()]
  check(
    '«Отменить»: блока нет, дело открыто и снова главное, таймер идёт с прежнего начала — Р-149',
    undoneBlocks.length === 0 && reopened.status === 'open' && reopened.main === true && reopened.doneOn === undefined &&
      resumed?.startedAt === startedAt && resumed.thing?.text === MAIN,
    `блоков ${undoneBlocks.length}; ${reopened.status}; ${JSON.stringify(resumed)}`,
  )

  // ─ В карточке набрано: «Готово» сначала спрашивает.
  await openCard(MAIN)
  await type('textarea[name=plan-note-text]', `${MAIN}, набрано`)
  await tap('Готово')
  const question = await asked()
  await stay()
  const kept = await value('textarea[name=plan-note-text]')
  const waiting = (await stored('notes', 'timed-main')).status
  await type('textarea[name=plan-note-text]', MAIN)
  check('«Готово» при набранном в карточке этого дела — вопрос; «Остаться» — ничего не записано — Р-149', question && kept === `${MAIN}, набрано` && waiting === 'open', `вопрос ${question}; «${kept}»; ${waiting}`)

  // ─ Галочка при идущем таймере: строка на месте, предложения под делом нет; «Готово» — только время.
  await act(`const row = ${row(MAIN)}; row?.querySelector('.check-btn')?.click()`)
  await waitFor(`${row(MAIN)}?.classList.contains('plan-item--done')`, 5000)
  await sleep(500)
  const ticked = await timedLine()
  const offered = await run(`document.querySelectorAll('.done-time').length`)
  const tickedAt = (await stored('notes', 'timed-main')).updatedAt
  await goes(2)
  await tap('Готово')
  await lineHas('Записано:')
  const afterTick = await blocks()
  check(
    'галочка у идущего дела: таймер идёт, под делом предложения нет; «Готово» пишет время, а дело не трогает — Р-149',
    has(ticked, `Идёт: ${MAIN}`) && offered === 0 && afterTick.length === 1 && afterTick[0].minutes === 2 &&
      (await stored('notes', 'timed-main')).updatedAt === tickedAt,
    `«${ticked}»; предложений ${offered}; блоков ${afterTick.length}`,
  )

  // ─ Из карточки, категория — выбором; «Пауза» дело оставляет, «Отменить» возвращает таймер.
  await openCard(MAIL)
  await inRow(MAIL, 'Начать')
  const choosing = await setting()
  await pick(MAIL)
  await inRow(MAIL, 'Начать')
  await lineHas(`Идёт: ${MAIL}`)
  const mailAt = await goes(3)
  await lineHas('3 мин')
  await tap('Пауза')
  await lineHas('Записано: Прогон-работа, 3 мин')
  const paused = [(await blocks()).length, (await stored('notes', 'timed-mail')).status, await setting()]
  await tap('Отменить')
  await lineHas(`Идёт: ${MAIL}`)
  const back2 = [(await blocks()).length, (await setting())?.startedAt]
  check(
    'из карточки: без прошлого раза — сначала категория; «Пауза» — время записано, дело открыто; «Отменить» — таймер с прежнего начала — Р-149',
    choosing === null && paused[0] === 2 && paused[1] === 'open' && paused[2] === null && back2[0] === 1 && back2[1] === mailAt,
    `до выбора ${choosing}; ${JSON.stringify(paused)}; ${JSON.stringify(back2)}`,
  )

  // ─ «Начать» поверх идущего: вопрос; «Отмена» — ничего; «Записать и начать это» — прежнее в учёт.
  await openCard(REPAIR)
  await inRow(REPAIR, 'Начать')
  const asks = await run(`(${row(REPAIR)}?.querySelector('.timed-start')?.innerText ?? '').replace(/\\s+/g, ' ')`)
  await inRow(REPAIR, 'Отмена')
  const same = (await setting())?.startedAt === mailAt && (await blocks()).length === 1
  await inRow(REPAIR, 'Начать')
  await pick(REPAIR)
  await inRow(REPAIR, 'Записать и начать это')
  await lineHas(`Идёт: ${REPAIR}`)
  const switched = [await blocks(), await setting(), await timedLine()]
  const mailBlock = switched[0].find((each) => each.note === MAIL)
  check(
    '«Начать» поверх идущего: вопрос на месте кнопки; «Отмена» — прежний идёт; «Записать и начать это» — прежнее время в учёте, идёт дело на несколько дней — Р-149',
    has(asks, `Идёт «${MAIL}» · 3 мин`) && has(asks, 'Записать и начать это') && same && mailBlock?.minutes === 3 &&
      switched[1]?.thing?.text === REPAIR && has(switched[2], 'Записано: Прогон-работа, 3 мин') && !has(switched[2], 'Отменить'),
    `«${asks}»; прежний ${same}; ${JSON.stringify(mailBlock)}; «${switched[2]}»`,
  )

  // ─ Другое окно успело раньше: записи нет, показано, что есть.
  const before = (await blocks()).length
  const other = await goes(2, true)
  await tap('Пауза')
  await lineHas('Таймер уже остановлен или идёт другой')
  const stale = [(await blocks()).length, await timedLine(), (await setting())?.startedAt === other]
  check(
    'таймер тем временем стал другим: «Пауза» ничего не пишет и говорит об этом — Р-149',
    stale[0] === before && has(stale[1], 'Таймер уже остановлен или идёт другой') && has(stale[1], `Идёт: ${REPAIR}`) && stale[2],
    JSON.stringify(stale),
  )

  // ─ Идёт дольше четырёх часов: сначала поле; набранное держат «Назад» и полночь.
  const FIELD = 'input[name=timed-minutes]'
  const longDay = await goes(300)
  await lineHas('5 ч')
  await tap('Пауза')
  const suggested = await value(FIELD)
  await type(FIELD, '50')
  await back()
  const leaveAsked = await asked()
  await stay()
  await run(`(() => {
    const Real = (window.__realDate ??= Date)
    window.Date = class extends Real {
      constructor(...args) { if (args.length === 0) super(Real.now() + 86400000); else super(...args) }
      static now() { return Real.now() + 86400000 }
    }
    document.dispatchEvent(new Event('visibilitychange'))
  })()`)
  await sleep(700)
  const midnight = await value(FIELD)
  await run(`(() => { window.Date = window.__realDate; document.dispatchEvent(new Event('visibilitychange')) })()`)
  await sleep(700)
  await submit(FIELD)
  const long = (await blocks()).find((each) => each.minutes === 50)
  const longDate = await run(`(() => { const day = new Date(${JSON.stringify(longDay)}); return [day.getFullYear(), String(day.getMonth() + 1).padStart(2, '0'), String(day.getDate()).padStart(2, '0')].join('-') })()`)
  check(
    'идёт дольше четырёх часов: до записи — поле с минутами; «Назад» спрашивает, полночь набранного не сносит, блок — днём начала — Р-149',
    suggested === '300' && leaveAsked && midnight === '50' && long?.note === REPAIR && long.date === longDate && (await setting()) === null,
    `в поле «${suggested}» → «${midnight}»; вопрос ${leaveAsked}; ${JSON.stringify(long)}`,
  )

  // ─ Дело удалили при идущем таймере: строка на месте, время записано, дело не вернулось.
  await openCard(CALL)
  await inRow(CALL, 'Начать')
  await pick(CALL)
  await inRow(CALL, 'Начать')
  await lineHas(`Идёт: ${CALL}`)
  await goes(2)
  await base(`tx.objectStore('notes').get('timed-call').onsuccess = (event) => {
    tx.objectStore('notes').put({ ...event.target.result, deleted: true, updatedAt: new Date().toISOString() })
  }`)
  await reload(hasOnPage(`Идёт: ${CALL}`))
  await lineHas('2 мин')
  await tap('Готово')
  await lineHas('Записано:')
  const [goneLine, goneNote, goneBlock] = [await timedLine(), await stored('notes', 'timed-call'), (await blocks()).find((each) => each.note === CALL)]
  check(
    'удалённое дело: строка таймера на месте; «Готово» пишет время, дело не воскрешает и говорит об этом — Р-149',
    has(goneLine, 'Дело не отмечено: его удалили') && goneNote.deleted === true && goneNote.status === 'open' && goneBlock?.minutes === 2,
    `«${goneLine}»; ${JSON.stringify(goneBlock)}`,
  )

  // ─ Меньше минуты: «Готово» отмечает, блока нет, и это сказано.
  const count = (await blocks()).length
  await openCard(MAIL)
  await inRow(MAIL, 'Начать')
  await lineHas(`Идёт: ${MAIL}`)
  await tap('Готово')
  await lineHas('Меньше минуты')
  const short = [await timedLine(), (await stored('notes', 'timed-mail')).status, (await blocks()).length === count]
  check('меньше минуты: «Готово» отмечает дело, блока нет, и это сказано — Р-149', has(short[0], 'в учёт не записано') && short[1] === 'done' && short[2], JSON.stringify(short))

  // ─ Блоков у дела два: под снятой галочкой — сумма, снимается последний; остался один — слова прежние (Р-150), убранный — строкой выше (Р-152).
  await leaving.put({ time: [{ id: 'timed-old', updatedAt, date: yesterday, categoryId: 'timed-cat', minutes: 40, note: MAIN, refs: ['note:timed-main'] }] })
  await go('/help')
  await go('/')
  await waitFor(row(MAIN), 5000)
  // Все строки, а не первая: рядом «Начать» главного, и строки однажды копились.
  const underMain = () => run(`[...(${row(MAIN)}?.querySelectorAll('.done-time') ?? [])].map((el) => el.innerText.replace(/\\s+/g, ' ')).join(' | ')`)
  const toggled = async () => {
    await sleep(600)
    await act(`const row = ${row(MAIN)}; row?.querySelector('.check-btn')?.click()`)
    await sleep(700)
    return underMain()
  }
  const [unticked, tickedAgain, untickedAgain] = [await toggled(), await toggled(), await toggled()]
  const ofMain = async () => (await blocks()).filter((each) => each.note === MAIN)
  const inUnder = async (label) => {
    await sleep(600)
    await act(`startsWith('.done-time button', ${JSON.stringify(label)})?.click()`)
    await sleep(700)
    return underMain()
  }
  const whole = await ofMain()
  // Двойное касание: второе — сразу, как на месте «Убрать» встало «Отменить» (Р-152).
  await sleep(600)
  const hit = await run(`new Promise((done) => {
    const find = (label) => [...document.querySelectorAll('.done-time button')].find((el) => el.textContent.trim() === label)
    const remove = find('Убрать')
    remove?.click()
    remove?.click()
    const until = performance.now() + 3000
    const look = () => {
      const undo = find('Отменить')
      if (undo) undo.click()
      if (undo || performance.now() > until) done(Boolean(undo))
      else setTimeout(look, 10)
    }
    look()
  })`)
  await sleep(700)
  const one = await underMain()
  const rest = await ofMain()
  check(
    'у дела два блока: без галочки — сумма, «Убрать» и «Отменить» — про последний, и это сказано; остался один — как раньше, над ним «Убрано · Отменить», двойное касание его не нажимает — Р-150, Р-152',
    unticked === 'В учёте осталось 42 мин, 2 блока. «Убрать» снимет только последний, 2 мин Убрать' && untickedAgain === unticked &&
      has(tickedAgain,'Записано: Прогон-работа, 2 мин — всего 2 блока, «Отменить» снимет только последний') &&
      hit === true && one === 'Убрано: Прогон-работа · 2 мин Отменить В учёте осталось 40 мин Убрать' && rest.length === 1 && rest[0].id === 'timed-old',
    `«${unticked}»; «${tickedAgain}»; «${one}»; второе касание ${hit}; блоков ${rest.length}`,
  )

  // ─ Галочку поставили и сняли — «Отменить» ещё есть, и возвращает ту самую запись.
  await toggled()
  const stillThere = await toggled()
  const restoredLine = await inUnder('Отменить')
  const restored = await ofMain()
  const bare = (list) => JSON.stringify(list.map(({ updatedAt: _, ...each }) => Object.entries(each).sort()).sort())
  check(
    '«Убрать», потом «Отменить»: снова два блока, запись та же — день, минуты, категория, заметка, связь — Р-152',
    stillThere === one && restoredLine === unticked && restored.length === 2 && bare(restored) === bare(whole),
    `«${stillThere}» → «${restoredLine}»; ${bare(whole)} → ${bare(restored)}`,
  )

  // ─ Убрали оба: «Отменить» — про последнее. Записали новое время — прежнее убранное не всплывает.
  await inUnder('Убрать')
  const both = await inUnder('Убрать')
  const lastBack = await inUnder('Отменить')
  const backIds = (await ofMain()).map((each) => each.id).join()
  await inUnder('Убрать')
  await toggled()
  const rewritten = await inUnder('Записать')
  const afterNew = await toggled()
  const fresh = await ofMain()
  check(
    'убрали оба блока — «Отменить» возвращает последний убранный; записали новое время — старое «Убрано» больше не всплывает — Р-152',
    both === 'Убрано: Прогон-работа · 40 мин Отменить' && lastBack === 'В учёте осталось 40 мин Убрать' && backIds === 'timed-old' &&
      has(rewritten, 'Записано: Прогон-работа') && fresh.length === 1 && fresh[0].id !== 'timed-old' &&
      afterNew === `В учёте осталось ${fresh[0].minutes} мин Убрать`,
    `«${both}» → «${lastBack}» (${backIds}); «${rewritten}» → «${afterNew}»; блоков ${fresh.length}`,
  )
}

/**
 * Повтор дела (Р-107): «Повторять» в карточке дела на «Заметках» — дело
 * уходит из неразобранного в «Повторы» с правилом словами; на «Сегодня» —
 * его пункт; удалённый пункт после нового открытия плана не возвращается;
 * «Остановить повтор» убирает блок. Повтор заводится свой и в конце
 * останавливается: дальше его никто не видит.
 */
async function repeatScenario() {
  const text = 'Полить цветы'
  const today = localDay()
  const short = `${today.slice(8, 10)}.${today.slice(5, 7)}`
  const section = (selector, title) =>
    run(`[...document.querySelectorAll(${JSON.stringify(selector)})].find((el) => el.textContent.trim() === ${JSON.stringify(title)})?.closest('section')?.innerText ?? ''`)
  const item = `[...document.querySelectorAll('li.plan-item')].find((el) => el.querySelector('button.plan-item__text')?.textContent.trim() === ${JSON.stringify(text)})`

  await go('/inbox')
  await act(`
    set(document.querySelector('textarea[name=text]'), ${JSON.stringify(text)});
    byText('button', 'Записать')?.click();
  `)
  await sleep(700)
  await act(`startsWith('.note__main', ${JSON.stringify(text)})?.click()`)
  await sleep(400)
  await act(`byText('.note__card button', 'Повторять')?.click()`)
  await sleep(400)
  const buttons = await run(`[...document.querySelectorAll('.note__card [aria-label="Как часто"] button')].map((el) => el.textContent.trim()).join('|')`)
  await act(`byText('.note__card button', 'Каждые N дней')?.click()`)
  await sleep(300)
  const stepField = `document.querySelector('.note__card input[name=repeat-step]')`
  const firstStep = await run(`${stepField}?.value ?? ''`)
  await act(`set(${stepField}, '1')`)
  await sleep(300)
  const typedOne = await run(`document.querySelector('.note__card [aria-label="Как часто"] [aria-pressed=true]')?.textContent.trim() + ' ' + ${stepField}?.value`)
  await act(`byText('.note__card button', 'Каждый день')?.click()`)
  await sleep(300)
  const noStep = await run(`${stepField} === null`)
  check(
    'правило повтора: «Каждый день» — первой и без шага; «Каждые N дней» — с шага 2, набранная единица кнопку не меняет — Р-146',
    buttons === 'Каждый день|По дням недели|Каждые N дней|Каждый месяц' && firstStep === '2' && typedOne === 'Каждые N дней 1' && noStep,
    `${buttons}; шаг ${firstStep}; набрали 1 — «${typedOne}»; без поля ${noStep}`,
  )
  await act(`byText('.note__card button[type=submit]', 'Повторять')?.click()`)
  await sleep(700)
  await unfold('Повторы')
  const unsorted = await section('h2', 'Неразобранное')
  const repeats = await section('.fold__btn', 'Повторы')
  check(
    '«Повторять» в карточке дела: из неразобранного — в «Повторы», правило словами — Р-107',
    !has(unsorted, text) && has(repeats, text) && has(repeats, `каждый день, с ${short}`),
    repeats.replace(/\s+/g, ' ').slice(0, 100),
  )

  await go('/')
  await waitFor(`${item}`, 5000)
  const planned = await run(`${item}?.innerText ?? ''`)
  await act(`const row = ${item}; row?.querySelector('button.plan-item__text')?.click()`)
  await sleep(400)
  const origin = await run(`${item}?.querySelector('.plan-card')?.innerText ?? ''`)
  check(
    'открыт план дня — пункт повтора в нём; в карточке — откуда он и где правится — Р-107',
    has(planned, text) && has(origin, 'Повтор: каждый день') && has(origin, 'Править повтор'),
    `${planned.replace(/\s+/g, ' ')}; ${line(origin, 'Повтор:')}`,
  )

  await act(`
    window.confirm = () => true;
    const card = ${item}?.querySelector('.plan-card');
    [...(card?.querySelectorAll('button') ?? [])].find((el) => el.textContent.trim() === 'Удалить')?.click();
  `)
  await sleep(700)
  await go('/inbox')
  await go('/')
  await sleep(700)
  const gone = await run(`Boolean(${item})`)
  check('удалённый пункт повтора после нового открытия плана не возвращается — Р-107', gone === false)

  await go('/inbox')
  await unfold('Повторы')
  await act(`startsWith('.note__main', ${JSON.stringify(text)})?.click()`)
  await sleep(400)
  await act(`
    window.confirm = () => true;
    byText('.note__card button', 'Остановить повтор')?.click();
  `)
  await sleep(700)
  const stopped = await screen()
  check('«Остановить повтор» — повтора и блока «Повторы» больше нет — Р-107', !has(stopped, text) && !has(stopped, 'Повторы'))
  await repeatBatchScenario()
}

/**
 * Повтор пачкой (Р-146): две строки, у первой «×3», «Каждый день» и последний день —
 * четыре повтора; второй раз они не встают; «Сегодня» ставит четыре пункта; «Отменить»
 * убирает и повторы, и пункты. «Сегодня» — во вложенном окне: уйди с «Заметок» сама
 * страница, «Отменить» бы пропал.
 */
async function repeatBatchScenario() {
  const { press, type, submit, value } = leaving
  const FIELD = 'textarea[name=text]'
  const lines = 'Прогон: покормить кошку ×3\n\nПрогон: убрать туалет'
  const four = ['Прогон: покормить кошку · 1 из 3', 'Прогон: покормить кошку · 2 из 3', 'Прогон: покормить кошку · 3 из 3', 'Прогон: убрать туалет']
  const flat = (selector) => run(`document.querySelector(${JSON.stringify(selector)})?.innerText.replace(/\\s+/g, ' ').trim() ?? ''`)
  const fill = async () => {
    await type(FIELD, lines)
    await press('[aria-label="В план при записи"] button', 'Повторять')
    await press('[aria-label="Как часто"] button', 'Каждый день')
    await type('input[name=repeat-until]', localDay(6))
  }
  const batch = async () =>
    JSON.parse(await run(`new Promise((done) => {
      const request = indexedDB.open('deluvremya')
      request.onsuccess = () => {
        const found = request.result.transaction('notes').objectStore('notes').getAll()
        found.onsuccess = () => {
          request.result.close()
          done(JSON.stringify(found.result.filter((each) => each.text.startsWith('Прогон: ') && !each.deleted)))
        }
      }
    })`))
  const rows = (root) =>
    `[...${root}.querySelectorAll('button.plan-item__text')].map((el) => el.textContent.trim()).filter((each) => each.startsWith('Прогон: ')).join('|')`

  await go('/inbox')
  await fill()
  const preview = await flat('.list-add__preview')
  await press('.list-add__preview button', 'Одним делом')
  const whole = await flat('.list-add__preview')
  await press('.list-add__preview button', 'По отдельности')
  await submit(FIELD)
  const reply = await flat('.added')
  const patterns = await batch()
  const rule = JSON.stringify({ from: localDay(), every: 'days', until: localDay(6), step: 1 })
  check(
    'повторы пачкой: видно, что встанет; каждая строка — свой повтор, «×3» — три, правило общее; поле — с чистого — Р-146',
    preview === 'Встанет повторов — 4: Прогон: покормить кошку — 3 раза в день · Прогон: убрать туалет Одним делом' &&
      whole === 'Встанет одним повтором По отдельности' && reply === 'Поставлено повторов — 4 Отменить' && (await value(FIELD)) === '' &&
      patterns.map((each) => each.text).join('|') === four.join('|') && patterns.every((each) => JSON.stringify(each.repeat) === rule),
    `«${preview}»; «${whole}»; «${reply}»; ${patterns.map((each) => each.text).join('|')}; ${JSON.stringify(patterns[0]?.repeat)}`,
  )

  await act(`
    const frame = document.createElement('iframe');
    frame.id = 'smoke-today';
    frame.src = location.pathname + '?smoke=today#/';
    document.body.append(frame);
  `)
  const inside = `(document.querySelector('#smoke-today')?.contentDocument ?? document.createElement('div'))`
  await waitFor(`${rows(inside)} === ${JSON.stringify(four.join('|'))}`)
  const planned = await run(rows(inside))
  await run(`document.querySelector('#smoke-today').remove()`)
  await sleep(500)
  const withItems = (await batch()).length
  await press('.added button', 'Отменить')
  await sleep(700)
  const left = (await batch()).length
  const replyGone = await flat('.added')
  await go('/')
  await sleep(700)
  const empty = await run(rows('document'))
  check(
    'пачка на «Сегодня» — четыре пункта по порядку; «Отменить» убирает все повторы и их пункты — Р-146',
    planned === four.join('|') && withItems === 8 && left === 0 && replyGone === '' && empty === '',
    `${planned}; записей ${withItems} → ${left}; на «Сегодня» после — «${empty}»`,
  )

  // ─ Второй раз та же пачка не встаёт: причина один раз, текст цел.
  await go('/inbox')
  await fill()
  await submit(FIELD)
  await fill()
  await submit(FIELD)
  const form = await flat('form.form')
  const kept = await value(FIELD)
  const same = (await batch()).length
  const reason = 'Уже есть: Прогон: покормить кошку — 3 раза в день, Прогон: убрать туалет'
  // И с первым днём «завтра» — тоже: повтор уже стоит во все эти дни (Р-148).
  await type('input[name=repeat-from]', localDay(1))
  await submit(FIELD)
  const later = [await value('input[name=repeat-from]'), has(await flat('form.form'), reason), (await batch()).length].join()
  check('та же пачка с первым днём «завтра» не встаёт — Р-148', later === `${localDay(1)},true,4`, later)
  await type('input[name=repeat-from]', localDay())
  await type(FIELD, 'Прогон: убрать туалет\nПрогон: вода')
  await submit(FIELD)
  const partly = await flat('.added')
  check(
    'такие же повторы второй раз не встают: сказано один раз, текст цел; новое рядом с ними — встаёт — Р-146',
    form.split(reason).length === 2 && kept === lines && same === 4 && partly === 'Поставлено повторов — 1 Уже есть: Прогон: убрать туалет Отменить',
    `причина раз — ${form.split(reason).length - 1}; повторов ${same}; «${partly}»`,
  )
  // Своё — убрать: дальше его никто не видит.
  const rest = (await batch()).map((each) => ({ ...each, deleted: true, updatedAt: new Date().toISOString() }))
  await leaving.put({ notes: rest })
}

/**
 * Планы от ИИ (Р-147): ссылка под формой записи на «Заметках» — набранное спрашивает
 * до ухода, тап раскрывает «Импорт записей» и прокручивает к нему, на узком телефоне
 * ничего не вылезает. Дело на сегодня, ежедневный повтор трижды в день и прошедший день:
 * сводка называет каждое, «Сегодня» ставит пункты, второй раз тот же ответ — «уже есть».
 */
async function tellAiScenario() {
  const { hash, press, type, asked, stay, leave, value } = leaving
  const FIELD = 'textarea[name=text]'
  const short = (day) => `${day.slice(8)}.${day.slice(5, 7)}`
  const wide = () => run(`(() => {
    const out = [...document.querySelectorAll('.tell-ai, .import *')].filter((el) => el.checkVisibility() && el.getBoundingClientRect().right > innerWidth + 0.5)
    return document.documentElement.scrollWidth - document.documentElement.clientWidth + out.length
  })()`)
  const tap = async () => {
    await act(`document.querySelector('.tell-ai')?.click()`)
    await sleep(500)
  }

  await send('Emulation.setDeviceMetricsOverride', { width: NARROW_WIDTH, height: 640, deviceScaleFactor: 1, mobile: true })
  await go('/settings')
  await go('/inbox')
  const link = await run(`(() => {
    const el = document.querySelector('.tell-ai')
    return el && el.getBoundingClientRect().height >= 44 ? el.innerText.trim() : ''
  })()`)
  const linkWide = await wide()
  await type(FIELD, 'Прогон ИИ: набранное')
  await tap()
  const question = await asked()
  await stay()
  const kept = await value(FIELD)
  await tap()
  await asked()
  await leave()
  // Раздел раскрыт, и его заголовок — в окне; поле ответа — тоже.
  const inView = (selector) => `(() => {
    const el = ${selector}
    if (!el) return false
    const { top, bottom } = el.getBoundingClientRect()
    return top >= 0 && bottom <= innerHeight
  })()`
  const HEAD = `[...document.querySelectorAll('.fold__btn[aria-expanded="true"]')].find((el) => el.textContent.trim() === 'Импорт записей')`
  const shownHead = await waitFor(inView(HEAD), 5000)
  await sleep(500)
  const stays = await run(`${inView(HEAD)} && ${inView(`document.querySelector('.import__text')`)}`)
  const place = await hash()
  check(
    '«Рассказать ИИ» под формой: набранное спрашивает, раздел раскрыт и на виду, на 320 px не вылезает — Р-147',
    link === 'Рассказать ИИ — встанет в план' && linkWide === 0 && question && kept === 'Прогон ИИ: набранное' && shownHead && stays && place === '#/settings',
    `«${link}», вылезло ${linkWide}; вопрос ${question}, осталось «${kept}»; на виду ${shownHead}, ${stays}; ${place}`,
  )
  await act(`const head = ${HEAD}; head?.click()`)
  await sleep(400)
  check('раскрытый ссылкой раздел сворачивается — Р-147', !(await run(`Boolean(document.querySelector('.import'))`)))
  await unfold('Импорт записей')

  const file = JSON.stringify({
    format: 'deluvremya-import',
    version: 1,
    notes: [
      { text: 'Прогон ИИ: к врачу в десять', day: localDay(), estimate: 40 },
      { text: 'Прогон ИИ: кошка', repeat: { every: 'days', until: localDay(6) }, times: 3 },
      { text: 'Прогон ИИ: вчерашнее', day: localDay(-1) },
    ],
  })
  const examine = async () => {
    await act(`
      set(document.querySelector('.import__text'), ${JSON.stringify(file)});
      byText('button', 'Разобрать')?.click();
    `)
    await sleep(700)
    return screen()
  }
  const plan = await examine()
  const planWide = await wide()
  check(
    'сводка: каждое дело с днём и повтор — строкой, прошедший день — с причиной, на 320 px не вылезает — Р-147',
    has(plan, 'Добавится: 1 дело в план, 3 повтора') &&
      has(plan, `«Прогон ИИ: к врачу в десять»: ${short(localDay())}`) &&
      has(plan, `«Прогон ИИ: кошка» 3 раза в день: каждый день, ${short(localDay())}–${short(localDay(6))}`) &&
      has(plan, `«Прогон ИИ: вчерашнее»: день ${localDay(-1)} уже прошёл`) &&
      planWide === 0,
    `${line(plan, 'Добавится')}; ${line(plan, 'кошка')}; ${line(plan, 'вчерашнее')}; вылезло ${planWide}`,
  )
  await act(`startsWith('button', 'Загрузить')?.click()`)
  await sleep(1000)

  await go('/')
  const items = `[...document.querySelectorAll('button.plan-item__text')].map((el) => el.textContent.trim()).filter((each) => each.startsWith('Прогон ИИ: ')).sort().join('|')`
  const four = ['к врачу в десять', 'кошка · 1 из 3', 'кошка · 2 из 3', 'кошка · 3 из 3'].map((each) => `Прогон ИИ: ${each}`).join('|')
  await waitFor(`${items} === ${JSON.stringify(four)}`, 5000)
  const planned = await run(items)
  check('загруженное — на «Сегодня»: дело и три пункта повтора — Р-147', planned === four, planned)

  await go('/settings')
  await unfold('Импорт записей')
  const again = await examine()
  check(
    'тот же ответ второй раз ничего не прибавляет — Р-147',
    has(again, 'Добавлять нечего') && has(again, 'Уже есть — пропущено, не перезаписано: 4'),
    line(again, 'Уже есть'),
  )
  await press('.import__plan button', 'Отмена')
  await send('Emulation.clearDeviceMetricsOverride')
}

/**
 * «Впереди» — неделя по дням (Р-121): семь дней, повтор — в своём дне,
 * ежедневный — одной строкой сверху и не в счёте дней (Р-130), «+» ставит дело на день, минуя
 * неразобранное; пункты повторов в базу не пишутся, тап по повтору ведёт
 * в «Повторы». Повторы идут с завтра: в сегодняшний план не встают. Всё своё
 * в конце убирает.
 */
async function aheadScenario() {
  const weekly = 'Бассейн по расписанию'
  const daily = 'Растяжка по утрам'
  const added = 'Забрать посылку'
  const tomorrow = localDay(1)
  // Третий день впереди: номер дня недели, с понедельника.
  const target = new Date()
  target.setDate(target.getDate() + 3)
  const repeat = (id, text, rule) => ({
    id, updatedAt: '2026-01-15T10:00:00.000Z', text, kind: 'task', capturedOn: localDay(), plannedFor: null, status: 'open', repeat: rule,
  })
  const records = [
    { ...repeat('smoke-weekly', weekly, { from: tomorrow, every: 'week', weekdays: [target.getDay() || 7] }), estMin: 60 },
    { ...repeat('smoke-daily', daily, { from: tomorrow, every: 'days', step: 1 }), estMin: 15 },
  ]
  await run(`new Promise((done, fail) => {
    const request = indexedDB.open('deluvremya')
    request.onerror = () => fail(request.error)
    request.onsuccess = () => {
      const tx = request.result.transaction('notes', 'readwrite')
      for (const each of ${JSON.stringify(records)}) tx.objectStore('notes').put(each)
      tx.oncomplete = () => { request.result.close(); done(true) }
      tx.onerror = () => fail(tx.error)
    }
  })`)
  await go('/inbox')
  await go('/')
  await unfold('Впереди')

  const flat = (text) => text.replace(/\s+/g, ' ')
  const days = async () => JSON.parse(await run(`JSON.stringify([...document.querySelectorAll('.ahead__day')].map((el) => el.innerText))`))
  const top = await run(`document.querySelector('.ahead__daily')?.innerText ?? ''`)
  const before = await days()
  check(
    '«Впереди»: семь дней; повтор — в своём дне и один раз, ежедневный — строкой сверху со своим временем — Р-121, Р-130',
    before.length === 7 &&
      before.every((text, index) => has(text, weekly) === (index === 2) && !has(text, daily)) &&
      has(flat(top), 'Каждый день:') &&
      has(top, daily) &&
      has(flat(top), '· 15 мин'),
    `дней ${before.length}; ${flat(top)}`,
  )
  check(
    '«Впереди»: ежедневный в счёт дня не входит — в третьем дне одно дело, четвёртый свободен — Р-130',
    has(before[2] ?? '', '1 дело · 1 ч') && !has(before[2] ?? '', 'без оценки') && has(before[3] ?? '', 'свободно'),
    `${flat(before[2] ?? '')}; ${flat(before[3] ?? '')}`,
  )

  // ─ «+» у четвёртого дня: дело сразу на нём, в неразобранном его нет.
  await act(`document.querySelectorAll('.ahead__day')[3]?.querySelector('.icon-btn')?.click()`)
  await sleep(400)
  await act(`
    set(document.querySelector('input[name=ahead-text]'), ${JSON.stringify(added)});
    byText('.ahead__add button', 'Добавить')?.click();
  `)
  await sleep(700)
  const after = await days()
  const stored = JSON.parse(await run(`new Promise((done, fail) => {
    const request = indexedDB.open('deluvremya')
    request.onerror = () => fail(request.error)
    request.onsuccess = () => {
      const all = request.result.transaction('notes').objectStore('notes').getAll()
      all.onsuccess = () => {
        request.result.close()
        done(JSON.stringify({
          day: all.result.find((each) => each.text === ${JSON.stringify(added)})?.plannedFor ?? null,
          items: all.result.filter((each) => /^smoke-(weekly|daily):/.test(each.id)).length,
        }))
      }
      all.onerror = () => fail(all.error)
    }
  })`))
  check(
    '«+» у дня впереди ставит дело сразу на него; пунктов повторов в базе нет — Р-121',
    has(after[3] ?? '', added) && stored.day === localDay(4) && stored.items === 0,
    `${flat(after[3] ?? '')}; день ${stored.day}; пунктов повторов ${stored.items}`,
  )

  const card = `[...document.querySelectorAll('li.plan-item')].find((el) => el.querySelector('button.plan-item__text')?.textContent.trim() === ${JSON.stringify(added)})`
  await act(`const row = ${card}; row?.querySelector('button.plan-item__text')?.click()`)
  await sleep(400)
  await act(`
    window.confirm = () => true;
    const card = ${card}?.querySelector('.plan-card');
    [...(card?.querySelectorAll('button') ?? [])].find((el) => el.textContent.trim() === 'Удалить')?.click();
  `)
  await sleep(700)

  // ─ Тап по повтору — к нему самому: карточка раскрыта. Заодно оба останавливаются.
  const stop = async () => {
    const seen = await run(`document.querySelector('textarea[name=repeat-text]')?.value ?? ''`)
    await act(`
      window.confirm = () => true;
      byText('.note__card button', 'Остановить повтор')?.click();
    `)
    await sleep(700)
    return seen
  }
  await act(`document.querySelector('a.ahead__repeat')?.click()`)
  await sleep(1000)
  const weeklySeen = await stop()
  await go('/')
  await act(`document.querySelector('.ahead__daily a')?.click()`)
  await sleep(1000)
  const dailySeen = await stop()
  await go('/')
  const left = await run(`document.querySelectorAll('a.ahead__repeat, .ahead__daily').length`)
  check(
    'тап по повтору во «Впереди» открывает его в «Повторах»; остановленный из «Впереди» уходит — Р-121',
    weeklySeen === weekly && dailySeen === daily && left === 0,
    `${weeklySeen}; ${dailySeen}; строк повторов осталось ${left}`,
  )
}

/**
 * Будущий день на «Сегодня» (Р-155): стрелки вперёд и обратно, день целиком — с ежедневными,
 * делом на период и тремя кормами, — «Назад», перезагрузка, выбор даты, «Свободно» и поле,
 * перенос карточкой, повтор — к правилу, вход из «Впереди», чужой адрес. Показ в базу
 * не пишет. Полночь — в `midnightScenario`. Своё в конце убирает.
 */
async function futureDayScenario() {
  const { type, submit, press, label, stored } = leaving
  const updatedAt = '2026-01-15T10:00:00.000Z'
  const task = (id, text, plannedFor, more = {}) => ({
    id, updatedAt, text, kind: 'task', capturedOn: localDay(), plannedFor, status: 'open', ...more,
  })
  const [from, day, until] = [localDay(1), localDay(3), localDay(4)]
  const daily = { from, until, every: 'days', step: 1 }
  const records = [
    task('future-daily', 'Листание: растяжка', null, { estMin: 15, remindAt: '08:05', repeat: daily }),
    ...[1, 2, 3].map((number) => task(`future-cat${number}`, `Листание: кошка · ${number} из 3`, null, { repeat: daily })),
    task('future-own', 'Листание: забрать очки', day, { estMin: 30 }),
    task('future-span', 'Листание: собрать чемодан', from, { plannedTo: day }),
    task('future-late', 'Листание: просрочено', localDay(-2)),
  ]
  await leaving.put({ notes: records })
  const text = () => screen()
  const hash = () => run('location.hash')
  const at = (offset) => `#/?day=${localDay(offset)}`
  const backOff = () => run(`document.querySelector('[aria-label="Предыдущий день"]').disabled`)
  /** Сколько записей базы — пункты своих повторов на дни вперёд. */
  const written = () => run(`new Promise((done, fail) => {
    const request = indexedDB.open('deluvremya')
    request.onerror = () => fail(request.error)
    request.onsuccess = () => {
      const all = request.result.transaction('notes').objectStore('notes').getAllKeys()
      all.onsuccess = () => {
        request.result.close()
        done(all.result.filter((id) => /^future-(daily|cat\\d):/.test(id)).length)
      }
    }
  })`)

  await go('/')
  const first = [await backOff(), has(await text(), 'К сегодня')]
  for (let step = 0; step < 3; step++) await label('Следующий день')
  await waitFor(hasOnPage('забрать очки'), 5000)
  const seen = await text()
  const rows = ['растяжка', 'кошка · 1 из 3', 'кошка · 2 из 3', 'кошка · 3 из 3', 'забрать очки', 'собрать чемодан']
  check(
    'листание вперёд: будущий день целиком — ежедневные, три раза в день, дело на период, сумма и час; «Назад» на сегодняшнем не работает — Р-155',
    first[0] === true && !first[1] && (await hash()) === at(3) && has(seen, 'через 3 дня') && rows.every((row) => has(seen, row)) &&
      has(seen, '5 дел · 45 мин, без оценки — 3 · 1 дело на период') && has(seen, 'напомнить в 08:05') && !(await backOff()),
    `${await hash()}; ${rows.filter((row) => !has(seen, row)).join(', ') || 'всё на месте'}; ${line(seen, 'дел ·')}`,
  )
  const today = await run(`document.querySelectorAll('[name=plan-text], .fold__btn, .preset, .timed, .stuck, .check-btn').length`)
  check(
    'на будущем дне нет того, что про сегодня: учёта, хвоста, «Впереди», галочек; пунктов повторов в базе нет — Р-155',
    today === 0 && !has(seen, 'С прошлых дней') && !has(seen, 'просрочено') && has(seen, 'К сегодня') && (await written()) === 0,
    `лишнего ${today}; пунктов повторов ${await written()}`,
  )

  await run('history.back()')
  await sleep(700)
  const back = [await hash(), has(await text(), 'через 2 дня')]
  await reload(hasOnPage('через 2 дня'))
  const reloaded = [await hash(), has(await text(), 'кошка · 3 из 3'), has(await text(), 'забрать очки')]
  await label('Предыдущий день')
  const near = has(await text(), '· завтра')
  await label('Предыдущий день')
  const home = [await hash(), await backOff(), has(await text(), 'С прошлых дней')]
  check(
    '«Назад» возвращает на прежний день, перезагрузка его держит, «‹» доводит до сегодня — Р-155',
    back[0] === at(2) && back[1] && reloaded[0] === at(2) && reloaded[1] && !reloaded[2] && near &&
      home[0] === '#/' && home[1] === true && home[2],
    JSON.stringify([back, reloaded, near, home]),
  )

  // ─ Выбор даты, пустой день, дело на нём и перенос его карточкой.
  await type('input[name=plan-date]', localDay(40))
  await waitFor(hasOnPage('Свободно'), 5000)
  const free = [await hash(), has(await text(), 'Свободно'), await run(`document.activeElement?.name ?? ''`)]
  await type('input[name=ahead-text]', 'Листание: записаться')
  await submit('input[name=ahead-text]')
  const put = [has(await text(), 'записаться'), has(await text(), 'Свободно')]
  await press('button.plan-item__text', 'Листание: записаться')
  const card = await run(`document.querySelector('.plan-card textarea[name=plan-note-text]')?.value ?? null`)
  await type('.plan-card input[name=plan-day]', localDay(41))
  await sleep(700)
  const left = has(await text(), 'Свободно')
  await label('Следующий день')
  await sleep(300)
  const moved = has(await text(), 'записаться')
  check(
    'выбор даты; пустой день — «Свободно» и поле без клавиатуры; дело встаёт на него и переносится своей карточкой — Р-155',
    free[0] === at(40) && free[1] && free[2] !== 'ahead-text' && put[0] && !put[1] && card === 'Листание: записаться' && left && moved,
    JSON.stringify([free, put, card, left, moved]),
  )

  await press('button', 'К сегодня')
  const returned = [await hash(), await run(`document.querySelector('[name=plan-text]') !== null`)]
  const wrong = []
  for (const each of [localDay(-1), '2027-02-31', 'завтра', localDay()]) {
    await go(`/?day=${encodeURIComponent(each)}`)
    wrong.push((await backOff()) === true && !has(await text(), 'К сегодня') && (await run(`document.querySelector('[name=plan-text]') !== null`)))
  }
  check(
    '«К сегодня» возвращает; прошлый, неверный и сегодняшний день в адресе — показано сегодня — Р-155',
    returned[0] === '#/' && returned[1] === true && wrong.every(Boolean),
    JSON.stringify([returned, wrong]),
  )

  // ─ «Впереди»: название дня — на этот день; строка «Каждый день» с этим не спорит. Повтор — к правилу.
  await go('/')
  await unfold('Впереди')
  await run(`window.scrollTo(0, document.documentElement.scrollHeight)`)
  await act(`document.querySelectorAll('.ahead__day')[2]?.querySelector('h3 a')?.click()`)
  await waitFor(hasOnPage('забрать очки'), 5000)
  const byAhead = [await hash(), await run('window.scrollY')]
  await act(`const link = [...document.querySelectorAll('a.ahead__repeat')].find((el) => el.textContent.includes('растяжка')); link?.click()`)
  await sleep(1000)
  const rule = await run(`document.querySelector('textarea[name=repeat-text]')?.value ?? ''`)
  check(
    '«Впереди»: название дня ведёт на этот день, с начала экрана; повтор на нём — к своему правилу — Р-155',
    byAhead[0] === at(3) && byAhead[1] === 0 && rule === 'Листание: растяжка' && (await stored('notes', `future-daily:${day}`)).id === undefined,
    JSON.stringify([byAhead, rule]),
  )

  await run(`new Promise((done) => {
    const request = indexedDB.open('deluvremya')
    request.onsuccess = () => {
      const tx = request.result.transaction('notes', 'readwrite')
      const all = tx.objectStore('notes').getAll()
      all.onsuccess = () => {
        for (const each of all.result) if (each.text.startsWith('Листание: ')) tx.objectStore('notes').delete(each.id)
      }
      tx.oncomplete = () => { request.result.close(); done(true) }
    }
  })`)
  await go('/')
  await reload(hasOnPage('План'))
}

/**
 * Дело на период (Р-101): «По какой день» в карточке дела на «Заметках» —
 * конец раньше начала даёт ошибку и в план не ставит, верный — период
 * в строке плана; в карточке пункта плана срок виден и правится, день
 * не позже начала не пишется. Дело заводится своё и в конце удаляется:
 * шаблоны и счёт плана дальше его не видят.
 */
async function spanScenario() {
  const text = 'Покрасить забор'
  const short = (day) => `${day.slice(8, 10)}.${day.slice(5, 7)}`
  const today = localDay()
  const tomorrow = localDay(1)
  const unsorted = () =>
    run(`[...document.querySelectorAll('h2')].find((el) => el.textContent.trim() === 'Неразобранное')?.closest('section')?.innerText ?? ''`)
  // Строка пункта в плане «Сегодня» — по тексту; из неё — подпись и поле карточки.
  const item = `[...document.querySelectorAll('li.plan-item')].find((el) => el.querySelector('button.plan-item__text')?.textContent.trim() === ${JSON.stringify(text)})`
  const itemMeta = () => run(`${item}?.querySelector(':scope > .note__meta')?.textContent ?? ''`)
  const cardTo = () => run(`${item}?.querySelector('.plan-card input[name=plan-to]')?.value ?? null`)
  const cardError = () => run(`${item}?.querySelector('.plan-card p.error')?.textContent ?? ''`)
  const setCardTo = (day) => act(`set(${item}?.querySelector('.plan-card input[name=plan-to]'), ${JSON.stringify(day)})`)

  await go('/inbox')
  await act(`
    set(document.querySelector('textarea[name=text]'), ${JSON.stringify(text)});
    byText('button', 'Записать')?.click();
  `)
  await sleep(700)
  await act(`startsWith('.note__main', ${JSON.stringify(text)})?.click()`)
  await sleep(400)

  // ─ Конец раньше начала: по завтра, а начать — послезавтра.
  await act(`set(document.querySelector('.note__card input[name=plan-to]'), ${JSON.stringify(tomorrow)})`)
  await sleep(300)
  await act(`set(document.querySelector('.note__card input[name=plan-day]'), ${JSON.stringify(localDay(2))})`)
  await sleep(700)
  const refused = await screen()
  const stayed = await unsorted()
  check(
    '«По какой день» в карточке дела: конец раньше начала — ошибка словами, в план не ставится — Р-101',
    has(refused, '«По какой день» — позже дня начала') && !has(refused, 'Поставлено на') && has(stayed, text),
    `${line(refused, 'По какой день»')}; ${line(refused, 'Поставлено')}; в неразобранном: ${has(stayed, text) ? 'да' : 'нет'}`,
  )

  // ─ Верный срок: с сегодня по завтра — период в строке плана.
  await act(`byText('.note__card button', 'На сегодня')?.click()`)
  await sleep(700)
  const planned = await screen()
  await go('/')
  const fromNote = await itemMeta()
  check(
    '«По какой день» в карточке дела и «На сегодня»: дело в плане, срок — в его строке — Р-101',
    has(planned, 'Поставлено на сегодня') && !has(planned, 'позже дня начала') && fromNote === `${short(today)}–${short(tomorrow)}`,
    `${line(planned, 'Поставлено')}; в строке плана «${fromNote}»`,
  )

  // ─ Карточка пункта плана: срок виден в поле; день не позже начала не пишется, позже — пишется.
  // С «const», а не со скобки: строка «[…» склеилась бы с концом помощников.
  await act(`const row = ${item}; row?.querySelector('button.plan-item__text')?.click()`)
  await sleep(400)
  const shownTo = await cardTo()
  await setCardTo(localDay(-1))
  await sleep(700)
  const kept = await itemMeta()
  const keptTo = await cardTo()
  const keptError = await cardError()
  await setCardTo(localDay(3))
  await sleep(700)
  const moved = await itemMeta()
  const movedError = await cardError()
  check(
    '«По какой день» в карточке пункта плана: срок в поле; раньше начала — не пишется, позже — новый период в строке — Р-101',
    shownTo === tomorrow &&
      kept === `${short(today)}–${short(tomorrow)}` &&
      keptTo === tomorrow &&
      moved === `${short(today)}–${short(localDay(3))}`,
    `в поле «${shownTo}»; после дня раньше начала — «${kept}», поле «${keptTo}»; после третьего дня — «${moved}»`,
  )
  check(
    '«По какой день» в карточке пункта плана: раньше начала — ошибка словами, верный день её убирает — Р-101',
    keptError === '«По какой день» — позже дня начала' && movedError === '',
    `после дня раньше начала — «${keptError}»; после третьего дня — «${movedError}»`,
  )

  await act(`
    window.confirm = () => true;
    const card = ${item}?.querySelector('.plan-card');
    [...(card?.querySelectorAll('button') ?? [])].find((el) => el.textContent.trim() === 'Удалить')?.click();
  `)
  await sleep(700)
}

/**
 * Шаблоны дня (Р-39): завести из плана, применить к тому же дню без дублей,
 * дописать пункт с главным на экране шаблонов, применить снова — встаёт
 * только новый, главное — из шаблона, раз у дня его нет; «Отменить»;
 * занятое название. На входе в плане три пункта: два вчерашних и звонок.
 */
async function templatesScenario() {
  await go('/')
  await unfold('Шаблоны')
  await act(`
    set(document.querySelector('input[name=template-new]'), 'Рабочий');
    byText('button', 'Сохранить план как шаблон')?.click();
  `)
  await sleep(700)
  const saved = await screen()
  await act(`byText('.chips button', 'Рабочий')?.click()`)
  await sleep(700)
  const again = await screen()
  const rows = await run(
    `[...document.querySelectorAll('button.plan-item__text')].filter((el) => el.textContent.trim() === 'Вчерашний пункт').length`,
  )
  check(
    'шаблон — из плана дня; к тому же дню второй раз не встаёт — Р-39',
    has(saved, 'Шаблон «Рабочий» сохранён — 3 пункта') && has(again, '«Рабочий»: добавлено 0 из 3, уже было 3') && rows === 1,
    `${line(saved, 'сохранён')}; ${line(again, 'добавлено')}; строк «Вчерашний пункт»: ${rows}`,
  )

  // ─ Экран шаблонов: новый пункт с оценкой и главным; кривая оценка — причиной.
  await go('/templates')
  await act(`startsWith('button.cat__name', 'Рабочий')?.click()`)
  await sleep(400)
  await act(`byText('button', '+ пункт')?.click()`)
  await sleep(300)
  const last = (name) => `[...document.querySelectorAll('input[name=${name}]')].at(-1)`
  await act(`
    set(${last('template-item')}, 'Зарядка');
    set(${last('template-estimate')}, '0');
    byText('button', 'Сохранить')?.click();
  `)
  await sleep(500)
  const badEstimate = await screen()
  // Звезда и «Сохранить» — разными шагами: после клика React перерисовывает
  // в микрозадаче, и второй клик того же шага сохранил бы черновик до звезды.
  // После ввода в поле — сразу, поэтому ввод и клик в одном шаге годятся.
  await act(`
    set(${last('template-estimate')}, '20');
    [...document.querySelectorAll('.tpl-item .star-btn')].at(-1)?.click();
  `)
  await sleep(300)
  await act(`byText('button', 'Сохранить')?.click()`)
  await sleep(700)
  const edited = await screen()
  // Правка после сохранения собрана заново из шаблона: звезда — сохранённая.
  const starred = await run(`[...document.querySelectorAll('.tpl-item .star-btn')].at(-1)?.getAttribute('aria-pressed') ?? ''`)
  check(
    'экран шаблонов: пункт с оценкой и главным; кривая оценка — причиной с названием пункта',
    has(badEstimate, '«Зарядка»: оценка — целое число минут') &&
      has(edited, '4 пункта · 50 мин') &&
      has(edited, 'Сохранено') &&
      starred === 'true',
    `${line(badEstimate, 'Зарядка')}; ${line(edited, 'пункта')}; главное у «Зарядка»: ${starred}`,
  )

  // ─ Снова на «Сегодня»: встаёт только новое, главное — из шаблона.
  await go('/')
  await act(`byText('.chips button', 'Рабочий')?.click()`)
  await sleep(700)
  const more = await screen()
  const main = await run(`document.querySelector('.plan__main')?.innerText ?? ''`)
  check(
    'применение ставит только новое; главное из шаблона — раз у дня его нет — Р-39',
    has(more, '«Рабочий»: добавлено 1 из 4, уже было 3') && has(main, 'Зарядка'),
    `${line(more, 'добавлено')}; ${main.replace(/\s+/g, ' ')}`,
  )

  await act(`byText('button', 'Отменить')?.click()`)
  await sleep(700)
  const undone = await run(`document.querySelector('.plan__main')?.innerText ?? ''`)
  await act(`
    set(document.querySelector('input[name=template-new]'), 'рабочий');
    byText('button', 'Сохранить план как шаблон')?.click();
  `)
  await sleep(500)
  const taken = await screen()
  check(
    '«Отменить» снимает поставленное шаблоном; занятое название — с причиной',
    !has(undone, 'Зарядка') && has(undone, 'не выбрано') && has(taken, 'Шаблон с таким названием уже есть'),
    `${undone.replace(/\s+/g, ' ')}; ${line(taken, 'Шаблон с')}`,
  )
  // Отвергнутое название осталось в поле — уход с экрана спросил бы о нём (Р-132).
  await act(`set(document.querySelector('input[name=template-new]'), '')`)
  await sleep(300)
}

/** Зовёт ли сегодня обзор недели (Р-41, Р-51): воскресенье и понедельник, по часам этого компьютера. */
function reviewCallDay() {
  const day = new Date().getDay()
  return day === 0 || day === 1
}

/**
 * Обзор недели (Этап 5): карточка на «Сегодня» только в дни зова (Р-41),
 * пороги (Р-48), норма в карточке категории и блок «Неделя» на учёте (Р-45),
 * время и план против факта идущей недели (Р-43, Р-44), висяк —
 * «Когда-нибудь» и обратно (Р-46), возврат мысли месячной давности (Р-49),
 * наблюдение и «Обзор проведён» (Р-42), после — об обзоре напоминать не о чем
 * (Р-51). Своё — дело и мысль нужной давности — заводится импортом: сценарий
 * не зависит от дня недели, в который идёт прогон.
 */
async function reviewScenario() {
  const section = (title) =>
    run(`[...document.querySelectorAll('h2')].find((el) => el.textContent.trim() === ${JSON.stringify(title)})?.closest('section')?.innerText ?? ''`)
  const flat = (text) => text.replace(/ /g, ' ')

  // ─ Карточка на «Сегодня» — только в воскресенье и понедельник; ссылка — всегда.
  await go('/')
  const home = await screen()
  const reviewLink = await run(`document.querySelector('a.link-card[href="#/review"]') !== null`)
  const calling = reviewCallDay()
  check(
    calling
      ? 'в воскресенье и понедельник «Сегодня» зовёт к обзору, ссылка — внизу — Р-41'
      : 'не в день обзора карточки на «Сегодня» нет, ссылка — внизу — Р-41',
    (calling ? has(home, 'Обзор недели ждёт') : !has(home, 'Обзор недели ждёт')) && reviewLink === true,
    line(home, 'Обзор недели'),
  )

  // ─ Своё: дело двухмесячной давности и мысль из той же недели месяц назад.
  const monday = -((new Date().getDay() + 6) % 7)
  const file = JSON.stringify({
    format: 'deluvremya-import',
    version: 1,
    notes: [
      { text: 'Разобрать антресоль', date: localDay(-60) },
      // Среда недели, которая была четыре недели назад.
      { text: 'Мысль месячной давности', kind: 'thought', date: localDay(monday - 28 + 2) },
    ],
  })
  await go('/settings')
  await unfold('Экспорт и импорт')
  await unfold('Импорт записей')
  await act(`
    set(document.querySelector('.import__text'), ${JSON.stringify(file)});
    byText('button', 'Разобрать')?.click();
  `)
  await sleep(700)
  await act(`startsWith('button', 'Загрузить')?.click()`)
  await sleep(1000)
  const imported = await screen()

  // ─ Пороги (Р-48): кривой — причиной с пределами, свой — в итоге раздела.
  await unfold('Обзор недели')
  const staleField = `document.querySelector('input[name=review-stale]')`
  await act(`set(${staleField}, '0'); ${staleField}.form.querySelector('button[type=submit]').click();`)
  await sleep(500)
  const badThreshold = await screen()
  await act(`set(${staleField}, '45'); ${staleField}.form.querySelector('button[type=submit]').click();`)
  await sleep(700)
  const savedThreshold = await screen()
  check(
    'пороги обзора: кривой — причиной с пределами, свой — в итоге раздела — Р-48',
    has(imported, 'Загружено записей: 2') &&
      has(badThreshold, 'Порог — целым числом дней, от 1 до 365') &&
      has(savedThreshold, 'висяки — 45 дней, замыслы — 28 дней'),
    `${line(imported, 'Загружено')}; ${line(badThreshold, 'Порог')}; ${line(savedThreshold, 'висяки')}`,
  )

  // ─ Норма в карточке категории (Р-45): кривая — причиной; «не меньше» — блоком «Неделя».
  await go('/time/categories')
  const firstCat = await run(`document.querySelector('button.cat__name')?.textContent.trim() ?? ''`)
  await act(`document.querySelector('button.cat__name')?.click()`)
  await sleep(400)
  const daysField = `document.querySelector('input[name=norm-minDays]')`
  await act(`set(${daysField}, '8'); byText('button', 'Сохранить норму')?.click();`)
  await sleep(500)
  const badNorm = await screen()
  await act(`set(${daysField}, '1'); byText('button', 'Сохранить норму')?.click();`)
  await sleep(700)
  const savedNorm = await screen()
  await go('/time')
  await unfold('Неделя')
  const week = await run(
    `[...document.querySelectorAll('.fold__btn')].find((el) => el.textContent.trim() === 'Неделя')?.closest('section')?.innerText ?? ''`,
  )
  check(
    'норма недели — в карточке категории, кривая — причиной; «не меньше» — блоком «Неделя» на учёте — Р-45',
    firstCat !== '' &&
      has(badNorm, 'Дней — целым числом, от одного до 7') &&
      has(savedNorm, 'Норма недели: не меньше 1 дня') &&
      has(week, firstCat) &&
      has(week, 'из 1 дня'),
    `${line(badNorm, 'Дней —')}; ${line(savedNorm, 'Норма недели')}; ${line(week, 'из 1 дня')}`,
  )

  // ─ Идущая неделя: время, план против факта, нормы (Р-43, Р-44, Р-45).
  await go(`/review?week=${localDay()}`)
  const time = await section('Время недели')
  const plan = await section('План против факта')
  const norms = await section('Нормы')
  check(
    'обзор идущей недели: время с основанием, план против факта с правилом счёта — Р-43, Р-44',
    has(time, 'Учтено') && has(time, 'учёт был в') && /сделано \d+ из \d+/i.test(flat(plan)) && has(plan, 'удалённые не считаются'),
    `${line(time, 'Учтено')}; ${line(plan, 'Сделано')}`,
  )
  check('нормы в обзоре — правило с основанием — Р-45', has(norms, firstCat) && has(norms, 'из 1 дня'), line(norms, 'из 1 дня'))
  // Норма заведена сегодня: полных недель с её дня в счёт ещё нет.
  check(
    'история нормы — с дня заведения; пока недель мало — с какого дня норма и сколько набралось — Р-53, Р-56',
    has(norms, 'история — с 3 полных недель, пока 0') &&
      has(norms, 'норма с ') &&
      has(savedNorm, 'Норма недели: не меньше 1 дня, с '),
    `${line(norms, 'история')}; ${line(savedNorm, 'Норма недели')}`,
  )

  // ─ Висяк (Р-46): старше порога — в разборе; «Когда-нибудь» с «Отменить».
  const staleBlock = await section('Висяки и замыслы')
  await act(`document.querySelector('[aria-label="Когда-нибудь: Разобрать антресоль"]')?.click()`)
  await sleep(700)
  const later = await section('Висяки и замыслы')
  check(
    'висяк старше порога — в разборе; «Когда-нибудь» уводит его с «Отменить» — Р-46',
    has(staleBlock, 'Разобрать антресоль') &&
      has(staleBlock, 'Висят 45 дней и дольше') &&
      has(later, 'Отложено в «Когда-нибудь»') &&
      !has(later, 'Разобрать антресоль'),
    `${line(staleBlock, 'Висят')}; ${line(later, 'Отложено')}`,
  )

  // ─ Возврат (Р-49): мысль той же недели четыре недели назад.
  const recall = await section('Возврат')
  check(
    'возврат — мысль той же недели четыре недели назад — Р-49',
    has(recall, '4 недели назад') && has(recall, 'Мысль месячной давности'),
    line(recall, 'назад'),
  )

  // ─ Отложенное — на «Заметках» блоком «Когда-нибудь»; «Вернуть» — обратно.
  await go('/inbox')
  await unfold('Когда-нибудь')
  const someday = await run(
    `[...document.querySelectorAll('.fold__btn')].find((el) => el.textContent.trim() === 'Когда-нибудь')?.closest('section')?.innerText ?? ''`,
  )
  await act(`document.querySelector('[aria-label="Вернуть в неразобранное: Разобрать антресоль"]')?.click()`)
  await sleep(700)
  const unsorted = await section('Неразобранное')
  check(
    'отложенное — блоком «Когда-нибудь» на «Заметках»; «Вернуть» — в неразобранное — Р-46',
    has(someday, 'Разобрать антресоль') && has(unsorted, 'Разобрать антресоль'),
    `${someday.replace(/\s+/g, ' ').slice(0, 80)}`,
  )

  // ─ Неделя к обзору: наблюдение и «Обзор проведён» (Р-41, Р-42, Р-49).
  await go('/review')
  await act(`
    set(document.querySelector('textarea[name=observation]'), 'Наблюдение прогона');
    byText('button', 'Обзор проведён')?.click();
  `)
  await sleep(1000)
  const finished = await screen()
  await go('/')
  const after = await screen()
  await go('/inbox')
  const inbox = await screen()
  check(
    '«Обзор проведён» — запись обзора, наблюдение — в обзоре, но не в неразобранном «Заметок»; карточка на «Сегодня» уходит — Р-42, Р-49, Р-106',
    has(finished, 'Обзор записан · занял') &&
      /обзор проведён \d/i.test(flat(finished)) &&
      has(finished, 'Наблюдение прогона') &&
      !has(after, 'Обзор недели ждёт') &&
      has(inbox, 'Неразобранное') &&
      !has(inbox, 'Наблюдение прогона'),
    `${line(finished, 'Обзор записан')}; ${line(finished, 'Обзор проведён')}`,
  )

  // ─ После обзора напоминать о нём не о чем — в любой день (Р-51).
  await go('/settings')
  await unfold('Напоминания')
  await act(`byText('button', 'Проверить сейчас')?.click()`)
  await sleep(1500)
  const quiet = await screen()
  check(
    'после обзора «Проверить сейчас»: напоминать не о чем и в день зова — Р-51',
    has(quiet, 'Напоминать не о чем — пришло пустое уведомление'),
    line(quiet, 'Напомина'),
  )
}

/** Понедельник этой недели. */
function thisMonday() {
  return localDay(-((new Date().getDay() + 6) % 7))
}

/** Кладёт память «Вопроса недели» прямо в настройки; экран прочтёт её, когда откроется заново. */
function stuckMemory(value) {
  return run(`new Promise((done, fail) => {
    const request = indexedDB.open('deluvremya')
    request.onerror = () => fail(request.error)
    request.onsuccess = () => {
      const tx = request.result.transaction('settings', 'readwrite')
      tx.objectStore('settings').put({ key: 'stuckQuestion', value: ${JSON.stringify(value)} })
      tx.oncomplete = () => { request.result.close(); done(true) }
      tx.onerror = () => fail(tx.error)
    }
  })`)
}

/**
 * «Вопрос недели» (Р-128): самое давнее дело — вопросом на «Сегодня»,
 * «Когда-нибудь» и «Отменить», «Пусть лежит» — и до конца недели тихо;
 * после правки записи в плане «Отменить» нет; «Удалить» — без окна «точно?»
 * и возвращается; замысел — «Открыть замысел» тоже ответ. Идёт после обзора:
 * он проведён, и вопрос не молчит ни в какой день недели. Свои записи — прямо
 * в базу, старше всего остального, и в конце убираются; вопрос этой недели
 * остаётся отвеченным — дальше он никому не мешает.
 */
async function stuckScenario() {
  const TASK = 'Отдать старый велосипед'
  const GOAL = 'Собрать домашний архив'
  const own = [
    { id: '01SMOKESTUCKTASK', text: TASK, kind: 'task', capturedOn: localDay(-800) },
    { id: '01SMOKESTUCKGOAL', text: `${GOAL}\nЧтобы фотографии не терялись`, kind: 'goal', capturedOn: localDay(-900) },
  ].map((note) => ({ ...note, updatedAt: '2024-01-15T10:00:00.000Z', plannedFor: null, status: 'open' }))
  const inBase = (body) => run(`new Promise((done, fail) => {
    const request = indexedDB.open('deluvremya')
    request.onerror = () => fail(request.error)
    request.onsuccess = () => {
      const tx = request.result.transaction(['notes', 'dirty'], 'readwrite')
      ${body}
      tx.oncomplete = () => { request.result.close(); done(true) }
      tx.onerror = () => fail(tx.error)
    }
  })`)
  const write = (note) => inBase(`tx.objectStore('notes').put(${JSON.stringify(note)})`)
  const card = () => run(`document.querySelector('.stuck')?.innerText ?? ''`)
  const reopen = async () => {
    await go('/settings')
    await go('/')
    await waitFor(hasOnPage('Итоги и история'))
    await sleep(500)
  }
  // Полсекунды после ответа касаний не слушают: второе касание двойного — не «Отменить».
  const press = async (label) => {
    await act(`
      const button = [...document.querySelectorAll('.stuck button, .stuck a')].find((el) => el.textContent.trim() === ${JSON.stringify(label)});
      button?.click();
    `)
    await sleep(900)
  }

  const [task, goal] = own
  await write(task)
  await stuckMemory(null)
  await reopen()
  const asked = await card()
  const place = await run(`(() => {
    const at = (el) => el?.getBoundingClientRect().top ?? NaN
    return at(document.querySelector('.stuck')) > at(document.querySelector('.plan__add'))
      && at(document.querySelector('.stuck')) < at([...document.querySelectorAll('.fold__btn')].find((el) => el.textContent.trim() === 'Учёт'))
  })()`)
  check(
    '«Вопрос недели» — под планом: самое давнее дело, сколько лежит и четыре ответа — Р-128',
    has(asked, 'Вопрос недели') &&
      has(asked, 'Лежит 2 года') &&
      has(asked, TASK) &&
      ['На сегодня', 'Когда-нибудь', 'Удалить', 'Пусть лежит'].every((label) => has(asked, label)) &&
      place === true,
    asked.replace(/\s+/g, ' '),
  )

  await press('Когда-нибудь')
  const later = await card()
  await press('Отменить')
  const back = await card()
  check(
    'вопрос недели: «Когда-нибудь» — строкой с «Отменить»; «Отменить» возвращает и дело, и вопрос — Р-128',
    has(later, 'Отложено в «Когда-нибудь»') && has(later, 'Отменить') && !has(later, TASK) && has(back, TASK) && has(back, 'Лежит 2 года'),
    `«${later.replace(/\s+/g, ' ')}» → «${back.replace(/\s+/g, ' ')}»`,
  )

  // Двойное касание: второе приходится на вставшую на место кнопок «Отменить».
  await act(`
    const button = [...document.querySelectorAll('.stuck button')].find((el) => el.textContent.trim() === 'Удалить');
    window.confirm = () => { throw new Error('окна «точно?» быть не должно') };
    button?.click();
  `)
  await waitFor(`[...document.querySelectorAll('.stuck button')].some((el) => el.textContent.trim() === 'Отменить')`)
  await act(`
    const button = [...document.querySelectorAll('.stuck button')].find((el) => el.textContent.trim() === 'Отменить');
    button?.click();
  `)
  await sleep(900)
  const removed = await card()
  await press('Отменить')
  const restored = await card()
  check(
    'вопрос недели: «Удалить» — без окна «точно?», второе касание двойного не отменяет, «Отменить» возвращает — Р-128',
    has(removed, 'Удалено') && has(removed, 'Отменить') && has(restored, TASK),
    `«${removed.replace(/\s+/g, ' ')}» → «${restored.replace(/\s+/g, ' ')}»`,
  )

  await press('Пусть лежит')
  const left = await card()
  await reopen()
  const quiet = await card()
  check(
    'вопрос недели: «Пусть лежит» — и при повторном открытии до следующей недели тихо — Р-128',
    has(left, 'Оставлено как есть') && has(left, 'Отменить') && quiet === '',
    `«${left.replace(/\s+/g, ' ')}» → «${quiet}»`,
  )

  // ─ Дело поставлено на сегодня и тут же отмечено в плане: «Отменить» стёрло бы отметку.
  await stuckMemory(null)
  await reopen()
  await press('На сегодня')
  const planned = await card()
  await act(`
    const row = [...document.querySelectorAll('li.plan-item')].find((el) => el.querySelector('.plan-item__text')?.textContent.trim() === ${JSON.stringify(TASK)});
    row?.querySelector('.check-btn')?.click();
  `)
  await sleep(900)
  const marked = await card()
  check(
    'вопрос недели: дело после ответа отметили в плане — «Отменить» пропадает — Р-128',
    has(planned, 'Поставлено на сегодня') && has(planned, 'Отменить') && has(marked, 'Поставлено на сегодня') && !has(marked, 'Отменить'),
    `«${planned.replace(/\s+/g, ' ')}» → «${marked.replace(/\s+/g, ' ')}»`,
  )

  // ─ Замысел: название — первой строкой; «Открыть замысел» — тоже ответ.
  await write(goal)
  await stuckMemory({ week: 'позавчера', id: 7 })
  await reopen()
  const still = await card()
  await press('Открыть замысел')
  const hash = await run('location.hash')
  await go('/')
  await sleep(500)
  const opened = await card()
  check(
    'вопрос недели о замысле: последнее движение, без «Когда-нибудь» и «Удалить»; открыл — ответил; кривая настройка — как пустая — Р-128',
    has(still, 'последнее движение — ') &&
      has(still, GOAL) &&
      !has(still, 'Чтобы фотографии') &&
      has(still, 'Достигнут') &&
      has(still, 'Пусть лежит') &&
      !has(still, 'Когда-нибудь') &&
      !has(still, 'Удалить') &&
      hash === `#/goal/${goal.id}` &&
      opened === '',
    `«${still.replace(/\s+/g, ' ')}»; ${hash}; «${opened}»`,
  )

  await inBase(
    own.map(({ id }) => `tx.objectStore('notes').delete('${id}'); tx.objectStore('dirty').delete(['notes', '${id}']);`).join('\n'),
  )
  await reload(hasOnPage('Итоги и история'))
}

/**
 * «Мысль из прошлого» на «Сегодня» (Р-126): своя мысль ровно трёхмесячной
 * давности раньше месячной, «Ещё» — следующая, тап — карточка, возврат на
 * «Сегодня» — мысль та же. Мысли заводятся импортом и в конце удаляются.
 * Рядом в часть дней недели стоит «Мысль месячной давности» обзора: число
 * в «Ещё» и место месячной не проверяются.
 */
async function pastScenario() {
  const block = () =>
    run(`[...document.querySelectorAll('.fold__btn')].find((el) => el.textContent.trim() === 'Мысль из прошлого')?.closest('section')?.innerText ?? ''`)
  const MONTH = 'Месяц назад записал прогон'
  const QUARTER = 'Три месяца назад записал прогон'

  await go('/settings')
  await unfold('Экспорт и импорт')
  await unfold('Импорт записей')
  await act(`
    set(document.querySelector('.import__text'), ${JSON.stringify(
      JSON.stringify({
        format: 'deluvremya-import',
        version: 1,
        notes: [
          { text: MONTH, kind: 'thought', date: localDay(-28) },
          { text: QUARTER, kind: 'thought', date: localDay(-91) },
        ],
      }),
    )});
    byText('button', 'Разобрать')?.click();
  `)
  await sleep(700)
  await act(`startsWith('button', 'Загрузить')?.click()`)
  await sleep(1000)

  await go('/')
  await waitFor(hasOnPage(QUARTER))
  const first = await block()
  const place = await run(`(() => {
    const titles = [...document.querySelectorAll('.fold__btn')].map((el) => el.textContent.trim())
    return titles.indexOf('Мысль из прошлого') > titles.indexOf('Впереди') && titles.indexOf('Мысль из прошлого') < titles.indexOf('Учёт')
  })()`)
  check(
    '«Мысль из прошлого» — под планом, над учётом: самая давняя из сегодняшних, с датой и «Ещё» — Р-126',
    has(first, QUARTER) && has(first, '· 3 месяца назад') && has(first, '3 месяца назад · ') && has(first, 'Ещё · 1 из ') && place === true,
    first.replace(/\s+/g, ' ').slice(0, 160),
  )

  // Соседних мыслей может быть больше — до месячной доходим «Ещё».
  for (let step = 0; step < 5 && !has(await block(), MONTH); step++) {
    await act(`startsWith('button', 'Ещё · ')?.click()`)
    await sleep(300)
  }
  const month = await block()
  await act(`document.querySelector('a.past--link')?.click()`)
  await sleep(1000)
  const hash = await run('location.hash')
  const card = await run(`document.querySelector('.note__card textarea[name=note-text]')?.value ?? ''`)
  await go('/')
  const back = await block()
  check(
    '«Ещё» — мысль ровно четырёхнедельной давности; тап — её карточка на «Заметках»; вернулись — мысль та же — Р-126',
    has(month, MONTH) &&
      has(month, 'Месяц назад · ') &&
      String(hash).startsWith('#/inbox') &&
      card === MONTH &&
      has(back, MONTH),
    `${month.replace(/\s+/g, ' ').slice(0, 120)}; ${hash}; карточка «${card}»`,
  )

  // ─ Удалили — на «Сегодня» их нет.
  await go('/inbox')
  for (const text of [MONTH, QUARTER]) {
    await act(`startsWith('.note__main', ${JSON.stringify(text)})?.click()`)
    await sleep(400)
    await act(`window.confirm = () => true; byText('button', 'Удалить')?.click()`)
    await sleep(700)
  }
  await go('/')
  const cleaned = await screen()
  check(
    'удалённая мысль на «Сегодня» не возвращается — Р-126',
    !has(cleaned, MONTH) && !has(cleaned, QUARTER),
    line(cleaned, 'записал прогон'),
  )
}

/**
 * Итоги месяца и года (Этап 8): вход со «Сегодня» и месяц по умолчанию
 * (Р-54), стык месяцев в сумме и в сравнении с прошлым (Р-55), карточка
 * «… закончился» в обзоре недели, закрывшей месяц (Р-54), двенадцать
 * столбцов года со ссылками на месяцы (Р-57). Свои блоки — импортом
 * в 2024 год, куда остальной сценарий не попадает: 31 июля, 1 и 31 августа.
 */
async function monthScenario() {
  const section = (title) =>
    run(`[...document.querySelectorAll('h2')].find((el) => el.textContent.trim() === ${JSON.stringify(title)})?.closest('section')?.innerText ?? ''`)

  // ─ Вход — ссылкой внизу «Сегодня»; без адреса — в первые семь дней прошлый месяц.
  await go('/')
  const home = await screen()
  const monthLink = await run(`document.querySelector('a.link-card[href="#/month"]') !== null`)
  await go('/month')
  const now = new Date()
  const shown = now.getDate() <= 7 ? new Date(now.getFullYear(), now.getMonth() - 1, 1) : now
  const byDefault = `${MONTH_WORDS[shown.getMonth()]} ${shown.getFullYear()}`
  const opened = await screen()
  check(
    'итоги месяца — ссылкой внизу «Сегодня»; без адреса — месяц по умолчанию — Р-54',
    monthLink === true && has(opened, 'Итоги месяца') && has(opened, byDefault),
    `${line(home, 'Итоги месяца')}; ${line(opened, byDefault)}`,
  )

  // ─ Своё: стык июля и августа 2024 года.
  const file = JSON.stringify({
    format: 'deluvremya-import',
    version: 1,
    time: [
      { date: '2024-07-31', category: 'Стык', minutes: 50 },
      { date: '2024-08-01', category: 'Стык', minutes: 70 },
      { date: '2024-08-31', category: 'Стык', minutes: 15 },
    ],
  })
  await go('/settings')
  await unfold('Экспорт и импорт')
  await unfold('Импорт записей')
  await act(`
    set(document.querySelector('.import__text'), ${JSON.stringify(file)});
    byText('button', 'Разобрать')?.click();
  `)
  await sleep(700)
  await act(`startsWith('button', 'Загрузить')?.click()`)
  await sleep(1000)
  const imported = await screen()

  // ─ Август: 1-е и 31-е — в сумме, 31 июля — нет; июль — вторым столбцом со своим основанием (Р-55).
  await go('/month?m=2024-08')
  const august = await section('Время месяца')
  check(
    'стык месяцев: 1-е и 31-е — в августе, 31 июля — в июле, рядом со своим основанием — Р-55',
    has(imported, 'Загружено') &&
      has(august, 'Учтено 1 ч 25 мин · 2 блока · учёт был в 2 днях из 31') &&
      has(august, 'Июль: учтено 50 мин · 1 блок · учёт был в 1 дне из 31'),
    `${line(imported, 'Загружено')}; ${line(august, 'Учтено')}; ${line(august, 'Июль:')}`,
  )

  // ─ График дней: тридцать один столбец со ссылками на дни, у 1-го и 31-го — столбец, наибольший подписан (Р-92).
  const dayBars = await run(`JSON.stringify({
    columns: document.querySelectorAll('svg.chart__svg .chart__col').length,
    links: document.querySelectorAll('svg.chart__svg a.chart__col').length,
    bars: document.querySelectorAll('svg.chart__svg .chart__bar').length,
    first: document.querySelector('svg.chart__svg a[href="#/time?day=2024-08-01"] .chart__bar') !== null,
    last: document.querySelector('svg.chart__svg a[href="#/time?day=2024-08-31"] .chart__bar') !== null,
    peak: document.querySelector('svg.chart__svg .chart__value')?.textContent ?? '',
  })`)
  const days = JSON.parse(dayBars ?? '{}')
  check(
    'итоги месяца: график дней — тридцать один столбец со ссылками на дни, столбцы у 1-го и 31-го, наибольший подписан — Р-92',
    days.columns === 31 && days.links === 31 && days.bars === 2 && days.first && days.last && days.peak === '1 ч 10 мин',
    dayBars,
  )

  // ─ Под итогом — три блока (Р-95, вместо столбиков по неделям Р-93): «По дням» и «Доли»
  //   открыты, «Таблица» свёрнута; в таблице — категория с прошлым месяцем, без столбиков.
  const monthFolds = await run(`JSON.stringify([...([...document.querySelectorAll('h2')]
    .find((el) => el.textContent.trim() === 'Время месяца')?.closest('section')?.querySelectorAll('.fold__btn') ?? [])]
    .map((el) => [el.textContent.trim(), el.getAttribute('aria-expanded')]))`)
  await unfold('Таблица')
  const tableProbe = await run(`(() => {
    const block = [...document.querySelectorAll('.fold__btn')].find((el) => el.textContent.trim() === 'Таблица')?.closest('section')
    const rows = [...(block?.querySelectorAll('table.stats tbody tr') ?? [])]
    return JSON.stringify({
      columns: block?.querySelectorAll('table.stats thead th').length ?? 0,
      own: rows.find((row) => row.querySelector('td')?.textContent.trim() === 'Стык')?.innerText.replace(/\\s+/g, ' ').trim() ?? '',
      bars: document.querySelectorAll('svg.minibars').length,
    })
  })()`)
  const table = JSON.parse(tableProbe ?? '{}')
  check(
    'итоги месяца: блоки «По дням» и «Доли» открыты, «Таблица» свёрнута; в таблице — прошлый месяц, без столбиков по неделям — Р-95',
    monthFolds === JSON.stringify([['По дням', 'true'], ['Доли', 'true'], ['Таблица', 'false']]) &&
      table.columns === 3 &&
      has(table.own, '1 ч 25 мин') &&
      has(table.own, '50 мин') &&
      table.bars === 0,
    `${monthFolds}; ${tableProbe}`,
  )

  // ─ Что свёрнуто, помнит устройство: раскрытая «Таблица» остаётся раскрытой и после перезагрузки.
  await sleep(500)
  const tableButton = `[...document.querySelectorAll('.fold__btn')].find((el) => el.textContent.trim() === 'Таблица')`
  await reload(tableButton)
  await sleep(700)
  const kept = await run(`${tableButton}?.getAttribute('aria-expanded') ?? 'нет'`)
  check('итоги месяца: раскрытая «Таблица» остаётся раскрытой и после перезагрузки — Р-95', kept === 'true', `Таблица раскрыта: ${kept}`)

  // ─ Тап по столбцу дня — этот день в учёте.
  await act(`
    document.querySelector('svg.chart__svg a[href="#/time?day=2024-08-01"]')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  `)
  await sleep(900)
  const dayHash = await run('location.hash')
  const dayScreen = await screen()
  check(
    'тап по столбцу месяца открывает этот день в учёте — Р-92',
    dayHash === '#/time?day=2024-08-01' && has(dayScreen, 'Учтено 1 ч 10 мин'),
    `${dayHash}; ${line(dayScreen, 'Учтено')}`,
  )

  // ─ Неделя, закрывшая июль: карточка в обзоре ведёт к итогам июля; другая неделя — без неё (Р-54).
  await go('/review?week=2024-08-05')
  const plainWeek = await screen()

  // ─ Прошлая неделя вторым столбцом (Р-105): у недели 5 августа своих блоков нет,
  //   у прошлой — 31 июля и 1 августа из Стыка, со своим основанием.
  const weekTime = await section('Время недели')
  const weekProbe = await run(`(() => {
    const block = [...document.querySelectorAll('h2')].find((el) => el.textContent.trim() === 'Время недели')?.closest('section')
    const row = [...(block?.querySelectorAll('table.stats tbody tr') ?? [])]
      .find((each) => each.querySelector('td')?.textContent.trim() === 'Стык')
    return JSON.stringify({
      head: [...(block?.querySelectorAll('table.stats thead th') ?? [])].map((el) => el.textContent.trim()),
      own: [...(row?.querySelectorAll('td') ?? [])].map((el) => el.textContent.trim()),
    })
  })()`)
  const previousWeek = JSON.parse(weekProbe ?? '{}')
  check(
    'обзор недели: прошлая неделя — вторым столбцом и строкой со своим основанием — Р-105',
    has(weekTime, 'Ничего не учтено') &&
      has(weekTime, 'Прошлая неделя: учтено 2 ч · 2 блока · учёт был в 2 днях из 7') &&
      JSON.stringify(previousWeek.head) === JSON.stringify(['', 'Неделя', 'Прошлая неделя']) &&
      JSON.stringify(previousWeek.own) === JSON.stringify(['Стык', '—', '2 ч']),
    `${line(weekTime, 'Прошлая неделя:')}; ${weekProbe}`,
  )

  await go('/review?week=2024-07-29')
  const closing = await screen()
  await act(`byText('a', 'Итоги месяца')?.click()`)
  await sleep(700)
  const july = await screen()
  check(
    'обзор недели, закрывшей месяц, — карточка «Июль закончился» ведёт к итогам июля; другая неделя — без неё — Р-54',
    !has(plainWeek, 'закончился') && has(closing, 'Июль закончился') && has(july, 'Июль 2024') && has(july, 'Учтено 50 мин'),
    `${line(closing, 'закончился')}; ${line(july, 'Учтено')}`,
  )

  // ─ Год: двенадцать столбцов со ссылками на месяцы, наибольший подписан (Р-57).
  // С итогов июля — переходом, а не кликом прошлого шага: иначе без карточки
  // «Июль закончился» падали бы и проверки года, скрывая свою поломку.
  await go('/month?m=2024-07')
  await act(`startsWith('a', 'Итоги года')?.click()`)
  await sleep(1000)
  const year = await screen()
  const bars = await run(`JSON.stringify({
    columns: document.querySelectorAll('svg.chart__svg .chart__col').length,
    links: document.querySelectorAll('svg.chart__svg a.chart__col').length,
    august: document.querySelector('svg.chart__svg a[href="#/month?m=2024-08"] .chart__bar') !== null,
    peak: document.querySelector('svg.chart__svg .chart__value')?.textContent ?? '',
  })`)
  const chart = JSON.parse(bars ?? '{}')
  check(
    'итоги года: двенадцать столбцов со ссылками на месяцы, у августа — столбец, наибольший подписан — Р-57',
    has(year, 'Итоги года') &&
      has(year, 'Учтено 2 ч 15 мин · 3 блока') &&
      chart.columns === 12 &&
      chart.links === 12 &&
      chart.august === true &&
      chart.peak === '1 ч 25 мин',
    `${line(year, 'Учтено')}; ${bars}`,
  )

  // ─ Год: категории с малыми столбиками по месяцам (Р-57) — в свёрнутом «По месяцам», над ним «Доли» (Р-95).
  const yearFolds = await run(`JSON.stringify([...([...document.querySelectorAll('h2')]
    .find((el) => el.textContent.trim() === 'Время года')?.closest('section')?.querySelectorAll('.fold__btn') ?? [])]
    .map((el) => [el.textContent.trim(), el.getAttribute('aria-expanded')]))`)
  const foldedBars = await run(`document.querySelectorAll('svg.minibars').length`)
  await unfold('По месяцам')
  const openBars = await run(`(() => {
    const block = [...document.querySelectorAll('.fold__btn')].find((el) => el.textContent.trim() === 'По месяцам')?.closest('section')
    const own = [...(block?.querySelectorAll('table.stats tbody tr') ?? [])].find((row) => row.querySelector('td')?.textContent.trim() === 'Стык')
    return own?.querySelectorAll('svg.minibars').length ?? 0
  })()`)
  check(
    'итоги года: «Доли» открыты, категории со столбиками по месяцам — в свёрнутом «По месяцам» — Р-95, Р-57',
    yearFolds === JSON.stringify([['Месяцы таблицей', 'false'], ['Доли', 'true'], ['По месяцам', 'false']]) &&
      foldedBars === 0 &&
      openBars === 1,
    `${yearFolds}; столбиков свёрнутым ${foldedBars}, у «Стыка» раскрытым ${openBars}`,
  )

  // ─ Тап по столбцу — итоги этого месяца.
  await act(`
    document.querySelector('svg.chart__svg a[href="#/month?m=2024-08"]')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  `)
  await sleep(900)
  const tapped = await screen()
  check('тап по столбцу года открывает итоги месяца — Р-57', has(tapped, 'Август 2024') && has(tapped, 'Учтено 1 ч 25 мин'), line(tapped, 'Учтено'))

  // ─ Окно шириной с телефон (Р-95): у месяца (с раскрытой «Таблицей»), года (с раскрытым
  //   «По месяцам») и обзора недели страница не шире окна; «Доли» открыты под временем
  //   периода, тап по группе раскрывает её категории — доля от всего учтённого.
  await phone(true)
  for (const [route, owner] of [
    ['/month?m=2024-08', 'Время месяца'],
    ['/year?y=2024', 'Время года'],
    ['/review?week=2024-07-29', 'Время недели'],
  ]) {
    const seen = await sharesOnPhone(route)
    check(
      `${route} в окне ${PHONE_WIDTH} px: не шире окна; «Доли» открыты, тап по группе — её категории — Р-95`,
      seen.view > 0 &&
        seen.view <= PHONE_WIDTH &&
        seen.wide <= seen.view &&
        seen.owner === owner &&
        seen.open === 'true' &&
        JSON.stringify(seen.groups) === JSON.stringify(['Без группы 100 %']) &&
        seen.expanded === 'true' &&
        has(seen.sub, 'Стык 100 %'),
      JSON.stringify(seen),
    )
  }
  await wholeShares()
  await phone(false)
}

/**
 * «Что изменилось» (Р-122): фразы в обзоре недели с учётом за обе недели —
 * те же числа, что в таблице; после пустой недели — сравнение с последней
 * полной, даты названы и над таблицей; пустая и первая недели и неполный
 * месяц — почему вывода нет; на 320 px с длинным названием ничего не уезжает.
 * Свой учёт — марта 2022 года, прямо в базу страницы, и в конце убирается:
 * остальной сценарий его не видит.
 */
async function shiftsScenario() {
  const updatedAt = '2022-04-04T08:00:00.000Z'
  const long = { id: 'smoke-long', updatedAt, name: 'Профессиональная переподготовка', order: 900, kind: 'useful' }
  const games = { id: 'smoke-games', updatedAt, name: 'Настолки прогона', order: 901, kind: 'neutral' }
  const time = []
  const fill = (month, from, to, categoryId, minutes) => {
    for (let day = from; day <= to; day++) {
      const date = `2022-${month}-${String(day).padStart(2, '0')}`
      time.push({ id: `smoke-${categoryId}-${date}`, updatedAt, date, categoryId, minutes })
    }
  }
  // Недели: 7–13 — полная, 14–20 — полная, 21–27 — пустая, 28 марта – 3 апреля — полная.
  fill('03', 7, 13, long.id, 100)
  fill('03', 14, 19, long.id, 205)
  fill('03', 14, 15, games.id, 90)
  fill('03', 28, 31, long.id, 60)
  fill('04', 1, 3, long.id, 60)
  const store = (put) => run(`new Promise((done, fail) => {
    const request = indexedDB.open('deluvremya')
    request.onerror = () => fail(request.error)
    request.onsuccess = () => {
      const tx = request.result.transaction(['categories', 'time'], 'readwrite')
      const apply = (name, list) => list.forEach((each) => ${put ? 'tx.objectStore(name).put(each)' : 'tx.objectStore(name).delete(each.id)'})
      apply('categories', ${JSON.stringify([long, games])})
      apply('time', ${JSON.stringify(time)})
      tx.oncomplete = () => { request.result.close(); done(true) }
      tx.onerror = () => fail(tx.error)
    }
  })`)
  const seen = async (route) => {
    await go(route)
    return JSON.parse(await run(`JSON.stringify((() => {
      const block = (title) => [...document.querySelectorAll('h2')].find((el) => el.textContent.trim() === title)?.closest('section')
      const text = (el) => el?.innerText.replace(/\\s+/g, ' ').trim() ?? ''
      const own = block('Что изменилось')
      const time = block('Время недели') ?? block('Время месяца')
      return {
        first: document.querySelector('h2')?.textContent.trim() ?? '',
        phrases: [...(own?.querySelectorAll('li') ?? [])].map(text),
        text: text(own),
        rows: [...(time?.querySelectorAll('table.stats tbody tr') ?? [])].map(text),
        time: text(time),
        wide: document.documentElement.scrollWidth,
        view: document.documentElement.clientWidth,
      }
    })())`))
  }

  await store(true)
  // Записанное мимо приложения экран увидит, только открывшись заново.
  await go('/inbox')
  await send('Emulation.setDeviceMetricsOverride', { width: 320, height: 800, deviceScaleFactor: 1, mobile: false })
  await send('Emulation.setScrollbarsHidden', { hidden: true })

  const near = await seen('/review?week=2022-03-14')
  check(
    'обзор недели: «Что изменилось» — первым, фразами; числа — те же, что в таблице; на 320 px не шире окна — Р-122',
    near.first === 'Что изменилось' &&
      JSON.stringify(near.phrases) ===
        JSON.stringify(['Профессиональная переподготовка — 20 ч 30 мин, было 11 ч 40 мин', 'Настолки прогона — 3 ч, раньше не было']) &&
      has(near.text, 'По сравнению с прошлой неделей, 7–13 марта: учёт в 6 днях из 7 против 7 из 7') &&
      near.rows.includes('Профессиональная переподготовка 20 ч 30 мин 11 ч 40 мин') &&
      near.rows.includes('Настолки прогона 3 ч —') &&
      !has(near.time, 'в таблице — прошлая неделя') &&
      near.view === 320 &&
      near.wide <= near.view,
    JSON.stringify(near),
  )

  const far = await seen('/review?week=2022-03-28')
  check(
    'прошлая неделя без учёта — сравнение с последней полной: даты — под фразами и над таблицей — Р-122',
    far.phrases[0] === 'Профессиональная переподготовка — 7 ч, было 20 ч 30 мин' &&
      has(far.text, 'Прошлая неделя без учёта — сравнение с 14–20 марта: учёт в 7 днях из 7 против 6 из 7') &&
      has(far.time, '«Что изменилось» — против 14–20 марта, в таблице — прошлая неделя'),
    `${far.text}; ${far.time.slice(0, 200)}`,
  )

  const empty = await seen('/review?week=2022-03-21')
  const alone = await seen('/review?week=2022-03-07')
  const month = await seen('/month?m=2022-04')
  check(
    'вывода нет — сказано почему: пустая неделя, первая полная, неполный месяц — Р-122',
    has(empty.text, 'Для вывода мало: учёт в 0 днях из 7') &&
      has(alone.text, 'Сравнить пока не с чем: полных недель учёта — одна') &&
      month.first === 'Что изменилось' &&
      has(month.text, 'Для вывода мало: учёт в 3 днях из 30') &&
      month.wide <= month.view,
    `${empty.text}; ${alone.text}; ${month.text}`,
  )

  await send('Emulation.setScrollbarsHidden', { hidden: false })
  await send('Emulation.clearDeviceMetricsOverride')
  await store(false)
  await go('/')
}

/**
 * Неделя-замер (Р-123): блок внизу «Учёта» — начать, увидеть дату, отменить;
 * в понедельник замер идёт сразу, и вместо «Отменить» — «Закончить раньше».
 * Дальше понедельник кладётся прямо в настройки: идущий замер — строкой на
 * «Сегодня», закончившийся две недели назад — карточкой, «Понятно» убирает её
 * насовсем, а кривая настройка экран не роняет.
 */
async function measureScenario() {
  const isMonday = new Date().getDay() === 1
  const monday = -((new Date().getDay() + 6) % 7)
  const [, month, date] = localDay(monday + (isMonday ? 0 : 7)).split('-').map(Number)
  const months = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря']
  const start = `${date} ${months[month - 1]}`
  const block = () =>
    run(`[...document.querySelectorAll('.fold__btn')].find((el) => el.textContent.trim() === 'Неделя-замер')?.closest('section')?.innerText ?? ''`)
  const press = async (label) => {
    await act(`window.confirm = () => true; byText('button', ${JSON.stringify(label)})?.click()`)
    await sleep(700)
  }
  const store = (value) => run(`new Promise((done, fail) => {
    const request = indexedDB.open('deluvremya')
    request.onerror = () => fail(request.error)
    request.onsuccess = () => {
      const tx = request.result.transaction('settings', 'readwrite')
      tx.objectStore('settings').put({ key: 'measureWeek', value: ${JSON.stringify(value)} })
      tx.oncomplete = () => { request.result.close(); done(true) }
      tx.onerror = () => fail(tx.error)
    }
  })`)

  await go('/time')
  const folded = await block()
  await unfold('Неделя-замер')
  const before = await block()
  await press('Начать замер')
  const started = await block()
  await press(isMonday ? 'Закончить раньше' : 'Отменить')
  const cancelled = await block()
  check(
    'неделя-замер: свёрнута внизу «Учёта»; начать — дата названа, отменить — снова можно начать — Р-123',
    folded !== '' &&
      !has(folded, 'Начать замер') &&
      has(before, isMonday ? `Начнётся сегодня, ${start}` : `Начнётся в понедельник, ${start}`) &&
      has(started, isMonday ? 'Неделя-замер: день 1 из 7' : `Замер начнётся в понедельник, ${start}`) &&
      !has(started, 'Начать замер') &&
      has(cancelled, 'Начать замер') &&
      has(cancelled, isMonday ? 'Замер закончен' : 'Замер отменён'),
    `«${line(before, 'Начнётся')}» → «${line(started, isMonday ? 'день' : 'Замер начнётся')}» → «${line(cancelled, 'Замер')}»`,
  )

  await store({ from: localDay(monday), last: null })
  await go('/')
  const running = await screen()
  await store({ from: localDay(monday - 21), last: null })
  await go('/time')
  await go('/')
  const over = await screen()
  await press('Понятно')
  const closed = await screen()
  await go('/time')
  await go('/')
  const later = await screen()
  await store({ from: 'позавчера', last: 7 })
  await go('/time')
  const crooked = await block()
  check(
    'замер на «Сегодня»: идёт — строкой, закончился — карточкой до «Понятно»; кривая настройка — замера нет — Р-123',
    has(running, `Неделя-замер: день ${1 - monday} из 7 · записано дней — `) &&
      !has(running, 'Понятно') &&
      /Замер готов: учёт в|Запис.+: для вывода мало/i.test(over.replace(/ /g, ' ')) &&
      !has(over, 'Неделя-замер: день') &&
      !has(closed, 'Неделя-замер') &&
      !has(later, 'Неделя-замер') &&
      has(crooked, 'Начать замер'),
    `«${line(running, 'Неделя-замер')}»; «${line(over, 'для вывода мало') || line(over, 'Замер готов')}»`,
  )
  await store(null)
  await go('/')
}

/**
 * Подставной «Звонок»: сервер и служба пушей отвечают прямо на странице, как
 * `FAKE_BELL` в `shots.mjs`. Настоящего сервера прогон не зовёт.
 */
const FAKE_BELL = `(() => {
  const real = window.fetch
  window.fetch = (input, init) =>
    String(input).startsWith('https://zvonok.') ? Promise.resolve(Response.json({ key: 'QUJD' })) : real(input, init)
  PushManager.prototype.getSubscription = async () => null
  PushManager.prototype.subscribe = async () => ({
    endpoint: 'https://push.invalid/smoke', options: {}, unsubscribe: async () => true,
  })
})()`

/**
 * Отметка «Напоминать только в дни замера» (Р-123): напоминания выключены или
 * тема о дне снята — строки в «Настройках» нет; включены (подставным звонком) —
 * есть под свёрнутым разделом, «Напоминать как обычно» снимает отметку и на
 * «Учёте», «Отменить» возвращает. То же — в карточке итога и под отменённым
 * замером. За собой выключает напоминания и убирает отметку.
 */
async function remindOnlyScenario() {
  const isMonday = new Date().getDay() === 1
  const settings = (values) => run(`new Promise((done, fail) => {
    const request = indexedDB.open('deluvremya')
    request.onerror = () => fail(request.error)
    request.onsuccess = () => {
      const tx = request.result.transaction('settings', 'readwrite')
      for (const [key, value] of ${JSON.stringify(Object.entries(values))}) tx.objectStore('settings').put({ key, value })
      tx.oncomplete = () => { request.result.close(); done(true) }
      tx.onerror = () => fail(tx.error)
    }
  })`)
  const note = async () => ((await run(`document.querySelector('.remind-only')?.innerText ?? ''`)) ?? '').replace(/\s+/g, ' ').trim()
  const press = async (label) => {
    await act(`byText('.remind-only button', ${JSON.stringify(label)})?.click()`)
    // Дольше паузы, в которую второе касание не слушают.
    await sleep(900)
  }
  /** Экран — заново: включены ли напоминания, строка читает при открытии. */
  const enter = async (route) => {
    await go('/help')
    await go(route)
  }
  const marked = async () => {
    await enter('/time')
    await unfold('Неделя-замер')
    return run(`document.querySelector('input[name=measure-remind]')?.checked ?? null`)
  }
  const silent = 'О пустом дне сейчас молчит: стоит «Напоминать только в дни замера»'
  const removed = 'Отметка снята: напоминает как обычно'

  await settings({ measureWeek: null, measureRemindOnly: true })
  await enter('/settings')
  await waitFor(hasOnPage('Напоминания'))
  const off = await note()
  check('отметка «только в дни замера» стоит, напоминания выключены — строки в «Настройках» нет', off === '', off)

  const { identifier } = await send('Page.addScriptToEvaluateOnNewDocument', { source: FAKE_BELL })
  await reload(hasOnPage('Напоминания'))
  await run('navigator.serviceWorker.ready.then(() => true)')
  await enter('/settings')
  await unfold('Напоминания')
  await act(`byText('button', 'Включить напоминания')?.click()`)
  const enabled = await waitFor(hasOnPage('Напоминать в'))
  await act(`byText('.fold__btn', 'Напоминания')?.click()`)
  await enter('/settings')
  await waitFor(`document.querySelector('.remind-only')`, 5000)
  const shown = await note()
  const under = await run(`(() => {
    const section = document.querySelector('.remind-only')?.previousElementSibling?.querySelector('.fold__btn')
    return [section?.textContent.trim(), section?.getAttribute('aria-expanded')].join(' ')
  })()`)
  check(
    'напоминания включены — строка с кнопкой под свёрнутыми «Напоминаниями»',
    enabled && shown === `${silent} Напоминать как обычно` && under === 'Напоминания false',
    `«${shown}»; над ней — ${under}`,
  )

  await press('Напоминать как обычно')
  const after = await note()
  await press('Отменить')
  const back = await note()
  await press('Напоминать как обычно')
  const mark = await marked()
  await enter('/settings')
  await sleep(500)
  const gone = await note()
  check(
    '«Напоминать как обычно» снимает отметку и на «Учёте», «Отменить» возвращает; отметки нет — нет и строки',
    after === `${removed} Отменить` && back.startsWith(silent) && mark === false && gone === '',
    `«${after}» → «${back}»; отметка на «Учёте» ${mark}; потом «${gone}»`,
  )

  await settings({ measureRemindOnly: true, reminderOff: ['t1'] })
  await enter('/settings')
  await sleep(500)
  const topicOff = await note()
  await settings({ reminderOff: [] })
  check('тема «Не учтённый день» снята — строки нет', topicOff === '', topicOff)

  // Закончился три недели назад — карточка на «Сегодня»; объявлен и отменён — блок на «Учёте».
  await settings({ measureWeek: { from: localDay(-((new Date().getDay() + 6) % 7) - 21), last: null } })
  await enter('/')
  await waitFor(`document.querySelector('.remind-only')`, 5000)
  const card = await note()
  await settings({ measureWeek: null })
  await marked()
  await act(`byText('button', 'Начать замер')?.click()`)
  await sleep(700)
  await act(`window.confirm = () => true; byText('button', ${JSON.stringify(isMonday ? 'Закончить раньше' : 'Отменить')})?.click()`)
  await waitFor(`document.querySelector('.remind-only')`, 5000)
  const cancelled = await note()
  await press('Напоминать как обычно')
  const cleared = await note()
  const box = await run(`document.querySelector('input[name=measure-remind]')?.checked ?? null`)
  check(
    'та же строка с кнопкой — в карточке итога на «Сегодня» и под отменённым замером',
    card.startsWith(silent) && cancelled.startsWith(silent) && cleared.startsWith(removed) && box === false,
    `карточка: «${card}»; отменён: «${cancelled}» → «${cleared}»`,
  )

  await enter('/settings')
  await unfold('Напоминания')
  await act(`byText('button', 'Выключить')?.click()`)
  const disabled = await waitFor(hasOnPage('Включить напоминания'))
  await send('Page.removeScriptToEvaluateOnNewDocument', { identifier })
  await settings({ measureWeek: null, measureRemindOnly: false })
  await go('/')
  await reload(hasOnPage('Итоги и история'))
  check('подставной звонок выключен: дальше прогон — без него', disabled)
}

/**
 * Час напоминания (Р-154): дело на завтра и повтор — час выбран в карточке, виден
 * в строке; напоминания выключены — сказано рядом, ссылка раскрывает их раздел.
 * Включены (подставным звонком) — в плане для сервера звонок в этот час под условной
 * темой, выключатель у дел один и гасит все. «Убрать час» — нет ни часа, ни звонка.
 * Своё за собой убирает.
 */
async function remindScenario() {
  const text = 'Прогон: позвонить в сервис'
  const daily = 'Прогон: покормить кошку'
  const tomorrow = localDay(1)
  const records = [
    { id: 'smoke-remind', updatedAt: '2026-01-15T10:00:00.000Z', text, kind: 'task', capturedOn: localDay(), plannedFor: tomorrow, status: 'open' },
    {
      id: 'smoke-remind-daily', updatedAt: '2026-01-15T10:00:00.000Z', text: daily, kind: 'task', capturedOn: localDay(),
      plannedFor: null, status: 'open', repeat: { from: tomorrow, every: 'days', step: 1 },
    },
  ]
  const inBase = (store, mode, body) => run(`new Promise((done, fail) => {
    const request = indexedDB.open('deluvremya')
    request.onerror = () => fail(request.error)
    request.onsuccess = () => {
      const tx = request.result.transaction(${JSON.stringify(store)}, ${JSON.stringify(mode)})
      let found = null
      ${body}
      tx.oncomplete = () => { request.result.close(); done(JSON.stringify(found)) }
      tx.onerror = () => fail(tx.error)
    }
  })`)
  const stored = async (id) =>
    JSON.parse(await inBase('notes', 'readonly', `tx.objectStore('notes').get('${id}').onsuccess = (event) => { found = event.target.result }`))
  /** Звонки о делах в плане для сервера: «t3 2026-12-24 15:05». */
  const alarms = async () => {
    // План следует за правкой с паузой в секунду.
    await sleep(2000)
    const plan = JSON.parse(
      await inBase('settings', 'readonly', `tx.objectStore('settings').get('reminderBellPlan').onsuccess = (event) => { found = event.target.result?.value ?? null }`),
    )
    return (plan?.alarms ?? [])
      .filter(({ topic }) => /^t[3-6]$/.test(topic))
      .map(({ topic, at }) => `${topic} ${new Date(at).toLocaleString('sv').slice(0, 16)}`)
  }
  const row = `[...document.querySelectorAll('li.plan-item')].find((el) => el.querySelector('button.plan-item__text')?.textContent.trim() === ${JSON.stringify(text)})`
  const rowText = async () => ((await run(`${row}?.innerText ?? ''`)) ?? '').replace(/\s+/g, ' ').trim()
  const openCard = async () => {
    await go('/help')
    await go('/')
    await unfold('Впереди')
    await act(`const row = ${row}; row?.querySelector('button.plan-item__text')?.click()`)
    await waitFor(`document.querySelector('input[name=plan-remind]')`, 5000)
  }
  const said = async () => ((await run(`document.querySelector('.remind-off')?.innerText ?? ''`)) ?? '').replace(/\s+/g, ' ').trim()

  await inBase('notes', 'readwrite', `for (const each of ${JSON.stringify(records)}) tx.objectStore('notes').put(each)`)
  await openCard()
  const before = await run(`[document.querySelector('input[name=plan-remind]')?.value, document.querySelector('.remind-clear') === null].join('|')`)
  await act(`set(document.querySelector('input[name=plan-remind]'), '15:05')`)
  await waitFor(`document.querySelector('.remind-off')`, 5000)
  const picked = await stored('smoke-remind')
  const shown = await rowText()
  const off = await said()
  check(
    'час у дела: не выбран — поле пустое; выбран — записан и виден в строке «Впереди» — Р-154',
    before === '|true' && picked.remindAt === '15:05' && has(shown, 'напомнить в 15:05'),
    `до — «${before}»; записано ${picked.remindAt}; строка «${shown.slice(0, 80)}»`,
  )
  await act(`document.querySelector('.remind-off a')?.click()`)
  const arrived = await waitFor(hasOnPage('Включить напоминания'))
  check(
    'напоминания выключены — сказано рядом с часом, ссылка раскрывает «Напоминания» в «Настройках» — Р-154',
    has(off, 'Напоминания на этом устройстве выключены') && arrived,
    `«${off}»; раздел раскрыт ${arrived}`,
  )

  // ─ Повтор: час в его карточке — и во «Впереди».
  await go('/inbox')
  await unfold('Повторы')
  await act(`startsWith('.note__main', ${JSON.stringify(daily)})?.click()`)
  await waitFor(`document.querySelector('input[name=repeat-remind]')`, 5000)
  await act(`set(document.querySelector('input[name=repeat-remind]'), '09:40')`)
  await waitFor(hasOnPage('напомнить в 09:40'), 5000)
  const pattern = await stored('smoke-remind-daily')
  await go('/')
  await unfold('Впереди')
  const top = ((await run(`document.querySelector('.ahead__daily')?.innerText ?? ''`)) ?? '').replace(/\s+/g, ' ')
  check(
    'час у повтора: выбран в его карточке, виден в строке повтора и во «Впереди» — Р-154',
    pattern.remindAt === '09:40' && has(top, `${daily} в 09:40`),
    `записано ${pattern.remindAt}; «${top}»`,
  )

  // ─ Со звонком: план для сервера.
  const { identifier } = await send('Page.addScriptToEvaluateOnNewDocument', { source: FAKE_BELL })
  await reload(hasOnPage('Итоги и история'))
  await run('navigator.serviceWorker.ready.then(() => true)')
  await go('/settings')
  await unfold('Напоминания')
  await act(`byText('button', 'Включить напоминания')?.click()`)
  await waitFor(hasOnPage('Дела с часом'))
  const switches = await run(`[...document.querySelectorAll('label.check')].filter((el) => el.textContent.trim() === 'Дела с часом').length`)
  const planned = await alarms()
  check(
    'напоминания включены — в плане звонков дело и повтор в свой час, под условными темами; выключатель один — Р-154',
    planned.some((each) => each.endsWith(`${tomorrow} 15:05`)) && planned.some((each) => each.endsWith(`${tomorrow} 09:40`)) &&
      planned.length <= 12 && switches === 1,
    `звонков ${planned.length}: ${planned.slice(0, 3).join(', ')}; выключателей ${switches}`,
  )
  await openCard()
  await sleep(500)
  const quiet = await said()
  await go('/settings')
  await unfold('Напоминания')
  await waitFor(hasOnPage('Дела с часом'))
  await act(`byText('label.check', 'Дела с часом')?.querySelector('input')?.click()`)
  const muted = await alarms()
  await openCard()
  await waitFor(`document.querySelector('.remind-off')`, 5000)
  const mutedText = await said()
  check(
    'включены — в карточке ни слова; снят выключатель дел — звонков о делах нет, и карточка это говорит — Р-154',
    quiet === '' && muted.length === 0 && has(mutedText, 'Напоминания о делах на этом устройстве выключены'),
    `«${quiet}» → звонков ${muted.length}, «${mutedText}»`,
  )

  await act(`document.querySelector('.remind-clear')?.click()`)
  await waitFor(`document.querySelector('.remind-clear') === null`, 5000)
  const cleared = await stored('smoke-remind')
  const bare = await rowText()
  check(
    '«Убрать час» — у дела его нет, в строке тоже — Р-154',
    !('remindAt' in cleared) && !has(bare, 'напомнить в 15:05'),
    `строка «${bare.slice(0, 60)}»`,
  )

  await go('/settings')
  await unfold('Напоминания')
  await act(`byText('button', 'Выключить')?.click()`)
  await waitFor(hasOnPage('Включить напоминания'))
  await act(`byText('.fold__btn', 'Напоминания')?.click()`)
  await send('Page.removeScriptToEvaluateOnNewDocument', { identifier })
  await inBase('notes', 'readwrite', `for (const { id } of ${JSON.stringify(records)}) tx.objectStore('notes').delete(id)`)
  await inBase('settings', 'readwrite', `tx.objectStore('settings').put({ key: 'reminderOff', value: [] })`)
  await go('/')
  await reload(hasOnPage('Итоги и история'))
}

/**
 * Распорядок и отметка прошедших дней для долей «от всего» (Р-98): кладутся
 * прямо в базу страницы, как прогон кладёт и настройки, — сценарий идёт
 * раньше распорядка из «Настроек» и убирает их за собой. Задним числом
 * из «Настроек» — `routineSinceScenario` (Р-99).
 * Распорядок — с 10 августа 2024, 8–24; отметка 1 августа — 7–24.
 */
const WHOLE_SLEEP = [
  { id: 'routine:2024-08-10', updatedAt: '2024-08-10T08:00:00.000Z', since: '2024-08-10', wake: '08:00', bed: '00:00' },
  { id: 'sleep:2024-08-01', updatedAt: '2024-08-01T08:00:00.000Z', day: '2024-08-01', wake: '07:00', bed: '00:00' },
]

/** Пишет в хранилище `sleep` базы страницы или удаляет оттуда: `put` — записи, иначе — id. */
function sleepStore(put, list) {
  return run(`new Promise((done, fail) => {
    const request = indexedDB.open('deluvremya')
    request.onerror = () => fail(request.error)
    request.onsuccess = () => {
      const tx = request.result.transaction('sleep', 'readwrite')
      for (const each of ${JSON.stringify(list)}) ${put ? `tx.objectStore('sleep').put(each)` : `tx.objectStore('sleep').delete(each)`}
      tx.oncomplete = () => { request.result.close(); done(true) }
      tx.onerror = () => fail(tx.error)
    }
  })`)
}

/** Блок «Доли»: итог у заголовка, нажатый режим, основание, строки — и ширина страницы. */
async function sharesProbe() {
  return JSON.parse(
    (await run(`JSON.stringify((() => {
      const fold = [...document.querySelectorAll('.fold__btn')].find((el) => el.textContent.trim() === 'Доли')
      const block = fold?.closest('section')
      const text = (el) => el.innerText.replace(/\\s+/g, ' ').trim()
      return {
        head: block?.querySelector('.fold__summary')?.textContent.trim() ?? '',
        mode: [...(block?.querySelectorAll('.chip[aria-pressed=true]') ?? [])].map((el) => el.textContent.trim()).join(),
        basis: block?.querySelector('.share-basis')?.textContent.trim() ?? '',
        rows: [...(block?.querySelectorAll('.share--group, .share--rest') ?? [])].map(text),
        note: [...(block?.querySelectorAll('p.muted') ?? [])].map(text).join(' | '),
        wide: document.documentElement.scrollWidth,
        view: document.documentElement.clientWidth,
      }
    })())`)) ?? '{}',
  )
}

/** Тап по режиму «Долей». */
async function sharesMode(label) {
  await act(`
    const block = [...document.querySelectorAll('.fold__btn')].find((el) => el.textContent.trim() === 'Доли')?.closest('section')
    ;[...(block?.querySelectorAll('.chip') ?? [])].find((el) => el.textContent.trim() === ${JSON.stringify(label)})?.click()
  `)
  await sleep(400)
}

/**
 * Доли «от всего» (Р-98) в окне шириной с телефон: без распорядка режим не
 * считается; с распорядком и отметкой — группы, «Неучтено» и «Сон» в обзоре
 * недели, итогах месяца и года, основание под переключателем, страница не
 * шире окна; выбор помнит устройство. В конце режимы — обратно «от
 * учтённого», подложенные записи — убраны: дальше сценарий ждёт пустой `sleep`.
 */
async function wholeShares() {
  const fits = (seen) => seen.view > 0 && seen.view <= PHONE_WIDTH && seen.wide <= seen.view

  // ─ Без распорядка: вместо долей — просьба задать его.
  await go('/review?week=2024-07-29')
  await sharesMode('от всего')
  const none = await sharesProbe()
  check(
    'доли «от всего» без распорядка — не считаются: «Задайте распорядок» — Р-98',
    none.mode === 'от всего' && has(none.note, 'Задайте распорядок') && none.rows.length === 0 && fits(none),
    JSON.stringify(none),
  )

  await sleepStore(true, WHOLE_SLEEP)

  // ─ Неделя 29 июля — 4 августа: в счёте только 1 августа (отметка 7–24, учтено 1 ч 10 мин из Стыка).
  //   Неучтено 17 ч − 70 мин = 950 мин — 66 %; сон 7 ч — 29 %; Стык 70 мин — 5 %.
  await go('/month?m=2024-08')
  await go('/review?week=2024-07-29')
  const week = await sharesProbe()
  check(
    `обзор недели в окне ${PHONE_WIDTH} px: доли «от всего» — группа, «Неучтено», «Сон»; основание; не шире окна — Р-98`,
    week.mode === 'от всего' &&
      week.head === '· от 1 суток' &&
      week.basis === '1 сутки — 24 ч; сон: отмечено 1, по распорядку 0; не в счёт: до распорядка — 6 дней' &&
      JSON.stringify(week.rows) === JSON.stringify(['Без группы 5 %', 'Неучтено 66 %', 'Сон 29 %']) &&
      fits(week),
    JSON.stringify(week),
  )

  // ─ Август: 1-е по отметке, 10–31 по распорядку — 23 суток; 2–9 — до распорядка.
  //   Неучтено 22 055 мин — 67 %, сон 10 980 мин — 33 %, Стык 85 мин — <1 %.
  await go('/month?m=2024-08')
  const accounted = await sharesProbe()
  await sharesMode('от всего')
  const month = await sharesProbe()
  check(
    `итоги месяца в окне ${PHONE_WIDTH} px: «от учтённого» — как было, «от всего» — 23 суток, «Неучтено» и «Сон» — Р-98`,
    accounted.mode === 'от учтённого' &&
      JSON.stringify(accounted.rows) === JSON.stringify(['Без группы 100 %']) &&
      month.mode === 'от всего' &&
      month.head === '· от 23 суток' &&
      month.basis === '23 суток — 552 ч; сон: отмечено 1, по распорядку 22; не в счёт: до распорядка — 8 дней' &&
      JSON.stringify(month.rows) === JSON.stringify(['Без группы <1 %', 'Неучтено 67 %', 'Сон 33 %']) &&
      fits(month),
    `${JSON.stringify(accounted)}; ${JSON.stringify(month)}`,
  )

  // ─ Выбор помнит устройство: после перезагрузки месяц — снова «от всего».
  await sleep(500)
  await reload(`document.querySelector('.share--rest') !== null`)
  await sleep(500)
  const kept = await sharesProbe()
  check('доли: выбранный режим «от всего» остаётся и после перезагрузки — Р-98', kept.mode === 'от всего', JSON.stringify(kept))

  // ─ Год 2024: 1 августа и 10 августа — 31 декабря — 145 суток; сегодня не в году.
  await go('/year?y=2024')
  await sharesMode('от всего')
  const year = await sharesProbe()
  check(
    `итоги года в окне ${PHONE_WIDTH} px: доли «от всего» — 145 суток, «Неучтено» и «Сон» — Р-98`,
    year.head === '· от 145 суток' &&
      has(year.basis, 'сон: отмечено 1, по распорядку 144') &&
      year.rows.length === 3 &&
      has(year.rows[1] ?? '', 'Неучтено') &&
      year.rows[2] === 'Сон 33 %' &&
      fits(year),
    JSON.stringify(year),
  )

  // ─ Обратно: режимы — «от учтённого», подложенное — убрано.
  for (const route of ['/year?y=2024', '/month?m=2024-08', '/review?week=2024-07-29']) {
    await go(route)
    await sharesMode('от учтённого')
  }
  await sleepStore(false, WHOLE_SLEEP.map((each) => each.id))
}

/** Ширина окна телефона, на которой итоги не должны прокручиваться вбок (Р-95). */
const PHONE_WIDTH = 360

/** Окно шириной с телефон и без полос прокрутки — или обратно обычное. */
async function phone(on) {
  if (on) {
    await send('Emulation.setDeviceMetricsOverride', { width: PHONE_WIDTH, height: 800, deviceScaleFactor: 1, mobile: false })
    await send('Emulation.setScrollbarsHidden', { hidden: true })
  } else {
    await send('Emulation.setScrollbarsHidden', { hidden: false })
    await send('Emulation.clearDeviceMetricsOverride')
  }
  await sleep(400)
}

/**
 * Блок «Доли» экрана: открыт ли, в каком блоке экрана, строки групп; затем
 * тап по первой группе — раскрылась ли и что под ней; и ширина страницы
 * против ширины окна.
 */
async function sharesOnPhone(route) {
  await go(route)
  const before = await run(`JSON.stringify((() => {
    const fold = [...document.querySelectorAll('.fold__btn')].find((el) => el.textContent.trim() === 'Доли')
    const block = fold?.closest('section')
    return {
      open: fold?.getAttribute('aria-expanded') ?? 'нет',
      owner: block?.parentElement?.closest('section')?.querySelector('h2')?.textContent.trim() ?? '',
      groups: [...(block?.querySelectorAll('button.share--group') ?? [])].map((el) => el.innerText.replace(/\\s+/g, ' ').trim()),
    }
  })())`)
  await act(`document.querySelector('button.share--group')?.click()`)
  await sleep(400)
  const after = await run(`JSON.stringify({
    expanded: document.querySelector('button.share--group')?.getAttribute('aria-expanded') ?? 'нет',
    sub: document.querySelector('.shares--sub')?.innerText.replace(/\\s+/g, ' ').trim() ?? '',
    wide: document.documentElement.scrollWidth,
    view: document.documentElement.clientWidth,
  })`)
  return { ...JSON.parse(before ?? '{}'), ...JSON.parse(after ?? '{}') }
}

/** Месяц словом, как его ищут: «сентябрь». По часам этого компьютера — как `today()`. */
const MONTH_WORDS = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь']

/**
 * Заметки (Этап 3): вид при записи, замысел и его дело (Р-31), поиск
 * и отбор, карточка — «Сделано», «Отменить», смена вида, «Удалить» (Р-30).
 * На входе в неразобранном три записи: фильтр, ссылка про сон и мысль
 * без даты с другого устройства.
 */
async function notesScenario() {
  await go('/inbox')
  const field = `document.querySelector('textarea[name=text]')`
  const pressed = () =>
    run(`[...document.querySelectorAll('form [aria-pressed=true]')].map((el) => el.textContent.trim()).join(', ')`)
  const openCard = (text) => act(`startsWith('.note__main', ${JSON.stringify(text)})?.click()`)
  const search = (query) => act(`set(document.querySelector('input[name=search]'), ${JSON.stringify(query)})`)

  // ─ Вид при записи — тапом и не обязателен; после записи снова «Дело» (Р-13).
  await act(`byText('button', 'Мысль')?.click()`)
  await sleep(300)
  await act(`
    set(${field}, 'Думается лучше на ходу');
    byText('button', 'Записать')?.click();
  `)
  await sleep(700)
  const thought = await screen()
  const kindAfter = await pressed()
  check(
    'мысль записывается тапом по виду; после записи вид снова «Дело» — Р-13',
    has(thought, 'Записано: мысль') && has(thought, 'мысль · записано сегодня') && kindAfter === 'Дело',
    `${line(thought, 'Записано')}; выбран «${kindAfter}»`,
  )

  // ─ Полки (Р-144): без замыслов и списков — тоже; «Новый» ставит курсор и вид.
  const shelves = await screen()
  await act(`document.querySelector('[aria-label="Новый замысел"]')?.click()`)
  await sleep(300)
  const newGoal = `${await run('document.activeElement?.name')} ${await pressed()}`
  await act(`
    set(${field}, 'Выучить испанский');
    byText('button', 'Записать')?.click();
  `)
  await sleep(700)
  const goal = await screen()
  check(
    'замысел — на своей полке, в неразобранное не попадает; «Новый» — курсор в поле и вид «Замысел» — Р-31, Р-144',
    has(shelves, 'Замыслов пока нет') && has(shelves, 'Списков пока нет') && newGoal === 'text Замысел' &&
      has(goal, 'Выучить испанский') && has(goal, 'Дел пока нет') && has(goal, '4 записи'),
    `«${newGoal}»; ${line(goal, 'Дел пока')}; ${line(goal, 'записи')}`,
  )

  // ─ Дело ставят к замыслу в карточке: из неразобранного уходит на его полку, «Отменить» возвращает.
  const toGoal = async () => {
    await openCard('Купить фильтр для воды')
    await sleep(400)
    await act(`
      const select = document.querySelector('select[name=note-goal]');
      const option = [...select.options].find((each) => each.textContent.trim() === 'Выучить испанский');
      set(select, option.value);
      select.dispatchEvent(new Event('change', { bubbles: true }));
    `)
    await sleep(900)
    return screen()
  }
  await toGoal()
  await act(`byText('.note .goal-reply button', 'Отменить')?.click()`)
  await sleep(900)
  const unlinked = await screen()
  const linked = await toGoal()
  check(
    'дело к замыслу в карточке: ушло на его полку, сказано куда, «Отменить» возвращает — Р-31, Р-144',
    has(unlinked, '4 записи') && has(unlinked, 'Дел пока нет') && has(linked, 'Теперь в замысле «Выучить испанский»') &&
      has(linked, 'Дальше: Купить фильтр для воды') && has(linked, '3 записи'),
    `${line(unlinked, 'записи')} → ${line(linked, 'записи')}; ${line(linked, 'Теперь')}; ${line(linked, 'Дальше')}`,
  )

  // ─ Поиск: слова в любом порядке, название замысла, месяц словом; ушедшее — своей группой.
  await search('ходу думается')
  await sleep(500)
  const byWords = await screen()
  check(
    'поиск: слова в любом порядке; скрытое названо числом, и на полках тоже',
    has(byWords, 'Показано 1 из 3') && has(byWords, 'Думается лучше') && !has(byWords, 'Статья') && has(byWords, '0 из 1'),
    line(byWords, 'Показано'),
  )
  await search(`испанский фильтр ${MONTH_WORDS[new Date().getMonth()]}`)
  await sleep(500)
  const byGoal = await screen()
  await act(`startsWith('a.shelf__row', 'Купить фильтр для воды')?.click()`)
  await sleep(1200)
  const landed = JSON.parse(
    await run(`JSON.stringify((() => {
      const open = document.querySelector('.goal-next')
      const box = open?.getBoundingClientRect()
      return {
        hash: location.hash,
        text: document.querySelector('textarea[name=note-text]')?.value ?? null,
        seen: box !== undefined && box.top < innerHeight && box.bottom > 0,
      }
    })())`),
  )
  check(
    'дело замысла находится по его названию и месяцу словом; тап — экран замысла с раскрытой карточкой — Р-144',
    has(byGoal, 'При замыслах и в списках') && has(byGoal, 'в замысле «Выучить испанский»') &&
      /^#\/goal\/[^?]+$/.test(landed.hash) && landed.text === 'Купить фильтр для воды' && landed.seen,
    `${line(byGoal, 'в замысле')}; ${JSON.stringify(landed)}`,
  )
  await go('/inbox')
  // Прежний адрес карточки ведёт туда же.
  const filterId = await run(`new Promise((done) => {
    const request = indexedDB.open('deluvremya')
    request.onsuccess = () => {
      const all = request.result.transaction('notes').objectStore('notes').getAll()
      all.onsuccess = () => { request.result.close(); done(all.result.find((each) => each.text === 'Купить фильтр для воды')?.id) }
    }
  })`)
  await go(`/inbox?open=${encodeURIComponent(filterId)}`)
  await sleep(700)
  const oldAddress = `${(await run('location.hash')) === landed.hash} ${await run(`document.querySelector('textarea[name=note-text]')?.value`)}`
  check(
    'прежний адрес карточки `?open=` ведёт на экран замысла, где дело лежит, — Р-144',
    oldAddress === 'true Купить фильтр для воды',
    oldAddress,
  )
  await go('/inbox')

  // ─ Отбор по виду.
  await act(`startsWith('button', 'Мысли')?.click()`)
  await sleep(500)
  const thoughts = await screen()
  check(
    'чип «Мысли» — только мысли, остальное названо числом',
    has(thoughts, 'Показано 2 из 3') && has(thoughts, 'Думается лучше на ходу') && !has(thoughts, 'example.com/son'),
    line(thoughts, 'Показано'),
  )
  await act(`startsWith('button', 'Все')?.click()`)
  await sleep(300)

  // ─ «В план» — прямо из строки: на сегодня, на её месте отклик с «Отменить» (Р-144).
  // Ждём сам отклик и счёт, а не паузу: медленной машине её не хватало, и следом падала соседняя проверка.
  const shows = (...texts) => waitFor(texts.map(hasOnPage).join(' && '), 5000)
  const undoRow = async (reply) => {
    // Полсекунды после записи касаний не слушают (`useSettled`): «Отменить» раньше не сработает.
    await sleep(600)
    await act(`byText('.note .goal-reply button', 'Отменить')?.click()`)
    await waitFor(`!${hasOnPage(reply)} && ${hasOnPage('Статья про сон')} && ${hasOnPage('3 записи')}`, 5000)
  }
  await act(`document.querySelector('.note [aria-label="В план на сегодня: Статья про сон"]')?.click()`)
  await shows('Поставлено на сегодня', '2 записи')
  const toPlan = await screen()
  await undoRow('Поставлено на сегодня')
  const offPlan = await screen()
  check(
    '«В план» из строки неразобранного — на сегодня; «Отменить» возвращает — Р-144',
    has(toPlan, 'Поставлено на сегодня') && has(toPlan, '2 записи') && !has(offPlan, 'Поставлено') && has(offPlan, '3 записи'),
    `${line(toPlan, 'Поставлено')}; ${line(toPlan, 'записи')} → ${line(offPlan, 'записи')}`,
  )

  // ─ «Сделано» в карточке и «Отменить».
  await openCard('Статья про сон')
  await sleep(400)
  await act(`byText('.note__card button', 'Сделано')?.click()`)
  await shows('Сделано — убрано из неразобранного', '2 записи')
  const finished = await screen()
  await undoRow('Сделано — убрано из неразобранного')
  const undone = await screen()
  check(
    '«Сделано» убирает дело из неразобранного, «Отменить» возвращает на место — Р-30',
    has(finished, 'Сделано — убрано из неразобранного') && has(finished, '2 записи') && has(undone, 'Статья про сон') && has(undone, '3 записи'),
    `${line(finished, 'убрано')}; ${line(finished, 'записи')} → ${line(undone, 'записи')}`,
  )

  // ─ Вид меняется потом, в карточке; удаление — после подтверждения.
  await openCard('Думается лучше на ходу')
  await sleep(400)
  // С «const», а не со скобки: строка «[…» склеилась бы с концом помощников.
  await act(`
    const chip = [...document.querySelectorAll('.note__card button[aria-pressed]')]
      .find((el) => el.textContent.trim() === 'Замысел');
    chip?.click();
  `)
  await sleep(700)
  const goalsBlock = await run(
    `[...document.querySelectorAll('.fold__btn')].find((el) => el.textContent.trim() === 'Замыслы')?.closest('section')?.innerText ?? ''`,
  )
  const regrouped = await screen()
  check(
    'вид меняется потом, в карточке: мысль стала замыслом и ушла на полку',
    has(goalsBlock, 'Думается лучше на ходу') && has(regrouped, '2 записи') && has(regrouped, 'Теперь замысел'),
    `${line(regrouped, 'записи')}; в замыслах: ${goalsBlock.replace(/\s+/g, ' ').slice(0, 80)}`,
  )

  // ─ Замысел с делом удаляют на его экране, в «Править»: сказано, сколько вернётся, — и вернулось (Р-144).
  const ORPHAN = 'Дело без замысла'
  await act(`startsWith('a.shelf__row', 'Думается лучше на ходу')?.click()`)
  await sleep(700)
  const byShelf = await run('location.hash')
  await act(`
    set(document.querySelector('input[name=goal-task]'), ${JSON.stringify(ORPHAN)});
    document.querySelector('input[name=goal-task]')?.closest('form')?.querySelector('[type=submit]')?.click();
  `)
  await sleep(900)
  await act(`byText('button', 'Править')?.click()`)
  await sleep(400)
  await act(`window.confirm = (text) => { window.__asked = text; return true }; byText('.goal-form button', 'Удалить')?.click()`)
  await sleep(1200)
  const removed = await screen()
  const asked = await run('window.__asked ?? ""')
  check(
    'тап по полке — сразу экран замысла; «Удалить» там предупреждает, сколько вернётся, и дело снова в неразобранном — Р-144',
    String(byShelf).startsWith('#/goal/') && has(asked, 'В «Неразобранное» вернётся: 1 дело.') &&
      (await run('location.hash')) === '#/inbox' && !has(removed, 'Думается лучше на ходу') && has(removed, ORPHAN) &&
      has(removed, '3 записи') && has(removed, 'Выучить испанский'),
    `${byShelf}; «${asked}»; ${line(removed, 'записи')}`,
  )
  await openCard(ORPHAN)
  await sleep(400)
  await act(`byText('.note__card button', 'Удалить')?.click()`)
  await sleep(700)
  check('«Удалить» в карточке после подтверждения убирает запись', !has(await screen(), ORPHAN), line(await screen(), 'записи'))

  await goalScenario()
  await notesImportScenario()
}

/**
 * Экран замысла (Р-103, Р-139): вход с полки, «Написать, зачем», «Новое дело»
 * и «Добавить мысль», «Сделать следующим», «На сегодня», галочка туда и обратно,
 * «Сделать делом», «Прикрепить» и «Открепить» с «Отменить», карточки на месте,
 * «Достигнут» с незакрытыми, «не найден».
 * На входе — замысел «Выучить испанский» с делом «Купить фильтр для воды»;
 * добавленное в конце удаляется, прикреплённое — откреплено, текст замысла — возвращается.
 */
async function goalScenario() {
  const { value, hash, press, label, type, submit, stored } = leaving
  const FILTER = 'Купить фильтр для воды'
  const CARD = 'textarea[name=note-text]'
  /** Что в «Дальше»; блока или дела нет — пусто. */
  const goalNext = () => run(`document.querySelector('.goal-next__text')?.textContent.trim() ?? ''`)
  /** Первые строки записей экрана сверху вниз, без «Дальше». */
  const titles = async () =>
    JSON.parse(
      (await run(`JSON.stringify([...document.querySelectorAll('button.plan-item__text')].map((el) => el.textContent.split('\\n')[0].trim()))`)) ??
        '[]',
    )
  const tapGoal = async (text) => {
    await act(`startsWith('button.plan-item__text, button.goal-next__text', ${JSON.stringify(text)})?.click()`)
    await sleep(400)
  }
  const goalMeta = () => run(`document.querySelector('.screen-head .goal__title ~ .muted')?.textContent ?? ''`)
  const blockText = (name) =>
    run(`[...document.querySelectorAll('.fold__btn')].find((el) => el.textContent.trim() === ${JSON.stringify(name)})?.closest('section')?.innerText ?? ''`)
  /** Живые записи с этим текстом — из базы: id у них свои. */
  const named = async (text) =>
    JSON.parse(await run(`new Promise((done, fail) => {
      const request = indexedDB.open('deluvremya')
      request.onerror = () => fail(request.error)
      request.onsuccess = () => {
        const found = request.result.transaction('notes').objectStore('notes').getAll()
        found.onsuccess = () => {
          request.result.close()
          done(JSON.stringify(found.result.filter((each) => !each.deleted && each.text === ${JSON.stringify(text)})))
        }
        found.onerror = () => fail(found.error)
      }
    })`))
  await go('/inbox')
  await act(`startsWith('a.shelf__row', 'Выучить испанский')?.click()`)
  await sleep(700)
  const goalHash = await run('location.hash')
  const opened = await screen()
  check(
    'тап по замыслу на полке ведёт на его экран: название, счёт, его дело — «Дальше» — Р-103, Р-139, Р-144',
    String(goalHash).startsWith('#/goal/') && has(opened, '1 дело, сделано 0') && (await goalNext()) === FILTER,
    `${goalHash}; ${line(opened, 'дело,')}; дальше «${await goalNext()}»`,
  )

  // ─ Видение — остальной текст после первой строки. «Написать, зачем» ставит курсор на новую строку.
  const editText = (text) => act(`
    set(document.querySelector('textarea[name=goal-text]'), ${JSON.stringify(text)});
    byText('button', 'Сохранить текст')?.click();
  `)
  await press('button', 'Написать, зачем')
  const cursor = await run(`(() => {
    const field = document.activeElement
    return field?.name === 'goal-text' && field.value === 'Выучить испанский\\n' && field.selectionStart === field.value.length
  })()`)
  const calm = await run(`window.history.state?.leaveGuard === undefined`)
  await editText('Выучить испанский\nЧитать книги без словаря')
  await sleep(700)
  const title = await run(`document.querySelector('.goal__title')?.textContent ?? ''`)
  const vision = await run(`document.querySelector('.goal__vision')?.textContent ?? ''`)
  const why = await run(`document.querySelector('.goal__why') !== null`)
  check(
    '«Написать, зачем» раскрывает «Править» с курсором; первая строка — название крупно, остальное — видение — Р-139',
    cursor === true && calm === true && title === 'Выучить испанский' && vision === 'Читать книги без словаря' && why === false,
    `курсор ${cursor}, не набрано ${calm}; «${title}» / «${vision}»; ссылка осталась ${why}`,
  )
  await editText('Выучить испанский')
  await sleep(700)
  await press('button', 'Править')

  // ─ «Новое дело» и «Добавить мысль» — сразу к замыслу, видно сразу.
  const BOOK = 'Купить учебник'
  const FILM = 'Сериалы с субтитрами'
  await press('button', 'Добавить мысль')
  await type('textarea[name=goal-thought]', FILM)
  await submit('textarea[name=goal-thought]')
  await type('input[name=goal-task]', BOOK)
  await submit('input[name=goal-task]')
  const added = await screen()
  check(
    'добавленные дело и мысль — на экране замысла, дело последним в «Делах», и в его счёте — Р-139',
    has(added, FILM) && has(added, 'осталось 1') && (await titles()).at(0) === BOOK && (await goalNext()) === FILTER &&
      has(added, '2 дела, сделано 0 · мыслей 1') && (await value('input[name=goal-task]')) === '',
    `${line(added, 'дела,')}; дела и прочее: ${(await titles()).join(', ')}`,
  )

  // ─ «Сделать следующим» в карточке на месте: выбор — у замысла, набранное переезжает вместе с карточкой.
  const goalId = decodeURIComponent(String(goalHash).slice('#/goal/'.length))
  const [book] = await named(BOOK)
  const [filter] = await named(FILTER)
  await tapGoal(BOOK)
  await type(CARD, `${BOOK}, набрано`)
  await press('button', 'Сделать следующим')
  await sleep(400)
  const chosen = [await goalNext(), await value(CARD), (await stored('notes', goalId)).refs?.join()]
  const stillHere = await hash()
  await type(CARD, BOOK)
  check(
    '«Сделать следующим»: дело стало «дальше», карточка осталась раскрытой с набранным, адрес прежний — Р-139',
    chosen.join('|') === `${BOOK}|${BOOK}, набрано|next:${book.id}` && stillHere === goalHash,
    `${chosen.join('|')}; ${stillHere}`,
  )
  await tapGoal(BOOK)

  // ─ «На сегодня»: дело в плане, «дальше» — следующее; «Отменить» — опять выбранное.
  await press('.goal-next button', 'На сегодня')
  await sleep(700)
  const toPlan = await screen()
  const plannedBook = await stored('notes', book.id)
  const afterPlan = await goalNext()
  await press('.goal-reply button', 'Отменить')
  await sleep(700)
  const unplanned = await stored('notes', book.id)
  check(
    '«На сегодня»: «В плане на сегодня», «дальше» — следующее; «Отменить» — снова выбранное — Р-139',
    has(toPlan, 'В плане на сегодня') && has(toPlan, 'в плане на ') && plannedBook.plannedFor === localDay() && afterPlan === FILTER &&
      unplanned.plannedFor === null && (await goalNext()) === BOOK,
    `${line(toPlan, 'В плане')}; дальше «${afterPlan}» → «${await goalNext()}»; ${plannedBook.plannedFor} → ${unplanned.plannedFor}`,
  )

  // ─ Галочка: дело — в «Сделано» с днём, снятая — снова в «Делах».
  await label(`Сделано: ${FILTER}`)
  await sleep(700)
  const marked = await stored('notes', filter.id)
  const markedMeta = await goalMeta()
  const inDone = await blockText('Сделано')
  await label(`Не сделано: ${FILTER}`)
  await sleep(900)
  const unmarked = await stored('notes', filter.id)
  check(
    'галочка на экране замысла: дело в «Сделано» с днём и в счёте; снята — снова в «Делах» — Р-139',
    marked.status === 'done' && marked.doneOn === localDay() && has(inDone, FILTER) && has(inDone, 'сегодня') &&
      has(markedMeta, '2 дела, сделано 1') && unmarked.status === 'open' && !('doneOn' in unmarked) &&
      (await titles()).includes(FILTER) && (await blockText('Сделано')) === '',
    `${marked.status} ${marked.doneOn}; «${inDone.replace(/\s+/g, ' ')}»; ${markedMeta}; потом ${unmarked.status}`,
  )

  // ─ «Сделать делом» и «Отменить»; мысль открывает карточку здесь же.
  const [film] = await named(FILM)
  await label(`Сделать делом: ${FILM}`)
  await sleep(700)
  const turned = await stored('notes', film.id)
  const turnedMeta = await goalMeta()
  await press('.goal-reply button', 'Отменить')
  await sleep(900)
  const thoughtAgain = await stored('notes', film.id)
  await tapGoal(FILM)
  const filmCard = [await value(CARD), await hash()]
  await tapGoal(FILM)
  check(
    '«Сделать делом»: мысль в «Делах», «Отменить» возвращает; тап раскрывает карточку здесь же — Р-139',
    turned.kind === 'task' && turned.refs?.join() === `note:${goalId}` && has(turnedMeta, '3 дела, сделано 0') &&
      thoughtAgain.kind === 'thought' && filmCard.join('|') === `${FILM}|${goalHash}`,
    `${turned.kind} → ${thoughtAgain.kind}; ${turnedMeta}; ${filmCard.join('|')}`,
  )

  // ─ «Достигнут» с незакрытыми делами: сказано числом, «Отменить» — снова в работе.
  await press('button', 'Достигнут')
  await sleep(700)
  const reached = await screen()
  const reachedNext = await goalNext()
  await press('.goal-reply button', 'Отменить')
  await sleep(700)
  check(
    '«Достигнут»: сколько дел и мыслей осталось и что они в «Неразобранном», «Дальше» нет; «Отменить» возвращает — Р-139, Р-144',
    has(reached, 'дел осталось 2, мыслей 1 — они в «Неразобранном»') && reachedNext === '' && (await goalNext()) === BOOK,
    `${line(reached, 'дел осталось')}; дальше «${reachedNext}» → «${await goalNext()}»`,
  )

  // ─ «Прикрепить» уже записанное и «Открепить» с «Отменить» (#66, #79). Берётся
  //   дело «Статья про сон» из «Поделиться»; в конце оно снова без замысла.
  const shared = 'Статья про сон'
  const detach = async () => {
    await act(`startsWith('button.plan-item__text', ${JSON.stringify(shared)})?.click()`)
    await sleep(400)
    await press('button', 'Открепить')
  }
  const detachedRow = () =>
    run(`[...document.querySelectorAll('.goal-reply')].find((el) => el.textContent.includes('Откреплено'))?.innerText ?? ''`)

  await act(`byText('button', 'Прикрепить')?.click()`)
  await sleep(400)
  await act(`set(document.querySelector('input[name=attach-search]'), 'сон')`)
  await sleep(400)
  await act(`
    const pick = [...document.querySelectorAll('button.feed__pick')]
      .find((el) => el.querySelector('.feed__title')?.textContent.trim() === ${JSON.stringify(shared)});
    pick?.click();
  `)
  await sleep(700)
  const attached = await screen()
  const attachedTitles = await titles()
  const attachedMeta = await goalMeta()
  check(
    '«Прикрепить» на экране замысла: выбранное поиском дело — в «Делах» и в счёте замысла — #66',
    has(attached, 'Прикреплено: дело') && attachedTitles.includes(shared) && has(attachedMeta, '3 дела, сделано 0 · мыслей 1'),
    `${line(attached, 'Прикреплено')}; строки: ${attachedTitles.join(', ')}; ${attachedMeta}`,
  )

  await detach()
  await sleep(700)
  const detachedTitles = await titles()
  const detachedLine = await detachedRow()
  const detachedMeta = await goalMeta()
  check(
    '«Открепить» в карточке: дело ушло из списка и счёта, на его месте «Откреплено» и «Отменить» — #66, #79',
    !detachedTitles.includes(shared) &&
      has(detachedLine, 'Откреплено') &&
      has(detachedLine, 'Отменить') &&
      has(detachedMeta, '2 дела, сделано 0 · мыслей 1'),
    `строки: ${detachedTitles.join(', ')}; отклик «${detachedLine.replace(/\s+/g, ' ')}»; ${detachedMeta}`,
  )

  await press('.goal-reply button', 'Отменить')
  await sleep(700)
  const returnedTitles = await titles()
  const returnedLine = await detachedRow()
  const returnedMeta = await goalMeta()
  check(
    '«Отменить» после «Открепить» возвращает дело в список и счёт замысла — #79',
    returnedTitles.includes(shared) && returnedLine === '' && has(returnedMeta, '3 дела, сделано 0 · мыслей 1'),
    `строки:${returnedTitles.join(', ')}; ${returnedMeta}`,
  )

  // Обратно без замысла: дальше сценарий ждёт у него два дела.
  await detach()
  await sleep(700)

  // ─ Блок «Замыслы» за неделю и за месяц (Р-104): записанное сегодня — движение, тап — экран замысла.
  const goalsBlock = () =>
    run(`[...document.querySelectorAll('h2')].find((el) => el.textContent.trim() === 'Замыслы')?.closest('section')?.innerText ?? ''`)
  const goalsLink = () =>
    run(`[...document.querySelectorAll('h2')].find((el) => el.textContent.trim() === 'Замыслы')
      ?.closest('section')?.querySelector('a[href=${JSON.stringify(goalHash)}]') != null`)
  await go(`/review?week=${localDay()}`)
  const weekGoals = await goalsBlock()
  const weekLink = await goalsLink()
  await go(`/month?m=${localDay().slice(0, 7)}`)
  const monthGoals = await goalsBlock()
  const monthLink = await goalsLink()
  check(
    'блок «Замыслы» в обзоре недели и итогах месяца: записано дел и мыслей, тап — экран замысла — Р-104',
    /Выучить испанский записано дел \d+ · мыслей 1/.test(weekGoals.replace(/\s+/g, ' ')) &&
      /Выучить испанский записано дел \d+ · мыслей 1/.test(monthGoals.replace(/\s+/g, ' ')) &&
      has(weekGoals, 'по дню записи') &&
      weekLink === true &&
      monthLink === true,
    `${line(weekGoals, 'записано дел')}; ${line(monthGoals, 'записано дел')}`,
  )

  await go('/goal/нет-такого')
  const missing = await screen()
  check('незнакомый замысел — «Замысел не найден» и ссылка на «Заметки»', has(missing, 'Замысел не найден'), missing.slice(0, 80))

  // ─ «Удалить» в карточке: выбранное «дальше» удалено — снова по порядку.
  await run(`location.hash = ${JSON.stringify(goalHash)}`)
  await sleep(700)
  await act('window.confirm = () => true')
  for (const text of [FILM, BOOK]) {
    await tapGoal(text)
    await press('button', 'Удалить')
    await sleep(700)
  }
  const nextAfter = await goalNext()
  check(
    'выбранное дело удалили в его карточке — «дальше» снова по порядку, пустых блоков нет — Р-139',
    nextAfter === FILTER && (await titles()).length === 0 && (await run(`document.querySelector('.goal-head, .fold__btn') === null`)),
    `дальше «${nextAfter}»; строки: ${(await titles()).join(', ')}`,
  )
  await go('/inbox')
  const cleaned = await screen()
  check(
    'добавленное с экрана замысла удаляется, как любая запись',
    !has(cleaned, 'Сериалы с субтитрами') && !has(cleaned, 'Купить учебник'),
    line(cleaned, 'записи'),
  )
}

/**
 * Импорт заметок (Этап 3, п. 5): свой раздел формата, дата необязательна,
 * месяц без числа — в отчёт, совпавшее с записанным — пропускается.
 * Загруженное встаёт по дню записи, а не по id: у него id — момент импорта.
 */
async function notesImportScenario() {
  const now = new Date()
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  await go('/settings')
  await unfold('Экспорт и импорт')
  await unfold('Импорт записей')
  const file = JSON.stringify({
    format: 'deluvremya-import',
    version: 1,
    notes: [
      { text: 'Старая мысль из блокнота', kind: 'thought' },
      { text: 'Починить полку', date: '2026-03-12' },
      { text: 'Купить фильтр для воды', date: today },
      { text: 'Только месяц', date: '2026-03' },
    ],
  })
  await act(`
    set(document.querySelector('.import__text'), ${JSON.stringify(file)});
    byText('button', 'Разобрать')?.click();
  `)
  await sleep(700)
  const planned = await screen()
  check(
    'импорт заметок: без даты принимается, совпавшее пропускается, месяц без числа — в отчёт — Р-08',
    // Причина целиком: слова «только месяц» есть и в тексте самой записи.
    has(planned, 'Добавится: 2 заметки') &&
      has(planned, 'пропущено, не перезаписано: 1') &&
      has(planned, 'только месяц; не пиши её'),
    `${line(planned, 'Добавится')}; ${line(planned, 'Только месяц')}`,
  )
  await act(`startsWith('button', 'Загрузить')?.click()`)
  await sleep(1000)
  check('импорт заметок пишет по кнопке', has(await screen(), 'Загружено записей: 2'))

  await go('/inbox')
  const listed = await screen()
  const at = (text) => listed.indexOf(text)
  const order = ['Купить фильтр для воды', 'Март 2026', 'Починить полку', 'Без даты', 'Старая мысль из блокнота'].map(at)
  check(
    'загруженное — по дню записи, а не по id: март ниже сегодняшних, без даты — в конце',
    order.every((place, index) => place !== -1 && (index === 0 || place > (order[index - 1] ?? -1))),
    order.join(' < '),
  )

  // Проход синхронизации идёт через пять секунд после последней записи.
  // Без паузы он срабатывает сразу после ввода токена в сценарии
  // синхронизации и опережает кнопку «Синхронизировать», которую тот
  // проверяет. Пусть отработает здесь, пока синхронизация выключена.
  await sleep(6000)
}

/**
 * Синхронизация (Этап 2) на подставном GitHub: включить, завести пустой
 * репозиторий, отправить; тихий повтор; коммит другого устройства с
 * одноимённой категорией (Р-29); отказ токена; обрыв связи и очередь.
 * В конце синхронизация выключается — дальше сценарий прежний.
 */
async function syncScenario() {
  await send('Fetch.enable', { patterns: [{ urlPattern: 'https://api.github.com/*' }] })
  const syncNow = async (wait = 2500) => {
    await act(`byText('button', 'Синхронизировать')?.click()`)
    await sleep(wait)
    return screen()
  }

  await go('/settings')
  await unfold('Синхронизация')
  const off = await screen()
  check(
    'синхронизация по умолчанию выключена — данные только в браузере',
    has(off, 'данные живут только в этом браузере'),
    line(off, 'выключен'),
  )

  await act(`document.querySelector('.check input')?.click()`)
  await sleep(500)
  await act(`
    set(document.querySelector('input[placeholder="владелец/репозиторий"]'), ${JSON.stringify(REPO)});
    const token = document.querySelector('input[type=password]');
    set(token, ${JSON.stringify(GOOD_TOKEN)});
    blur(token);
  `)
  await sleep(500)
  await act(`byText('button', 'Проверить доступ')?.click()`)
  await sleep(1500)
  const access = await screen()
  check(
    '«Проверить доступ»: репозиторий найден, приватный, права токена не обещаются (Я-28); срок токена — из ответа',
    has(access, `Репозиторий ${REPO} найден, приватный.`) &&
      has(access, 'Права токена GitHub не сообщает') &&
      !has(access, 'запись разрешена') &&
      has(access, 'Токен действует до') &&
      has(access, 'Сохранён') &&
      has(access, 'Один для всех приложений семьи на этом устройстве'),
    `${line(access, 'Репозиторий')}; ${line(access, 'Токен действует')}`,
  )

  // ─ Первый проход: пустой репозиторий заводится сам, дальше — один коммит.
  // Синхронизацию включили без перезапуска: проход на старте видел её
  // выключенной. Первое нажатие обязано пойти в сеть, а не ответить
  // «не заполнены» — ровно так ошибка в `syncNow` и была поймана.
  const first = await syncNow(3000)
  debug(`экран после первого прохода:\n${first}`)
  const paths = Object.keys(repoFiles()).sort()
  const month = localMonth()
  check(
    'пустой репозиторий заведён сам, всё ушло одним коммитом — Р-32',
    commitCount() === 2 && has(first, 'отправлено файлов') && has(first, 'Всё отправлено'),
    `коммитов ${commitCount()}; ${line(first, 'отправлено файлов')}`,
  )
  const expected = ['meta.json', 'categories.json', 'presets.json', 'templates.json', 'reviews.json',
    'specials.json', 'sleep.json', 'work-kinds.json', 'partners.json', 'time/2026-02.json', `time/${month}.json`, `notes/${month}.json`, 'notes/undated.json']
  check(
    'раскладка по месяцам, годовых файлов нет — Р-28',
    expected.every((path) => paths.includes(path)) && !paths.some((path) => /^(time|notes)\/\d{4}\.json$/.test(path)),
    paths.join(', '),
  )
  check(
    'README положен приложением в пустой репозиторий — Р-69',
    (repoFiles()['README.md'] ?? '').startsWith('# Данные приложения «Делу Время»') &&
      (repoFiles()['README.md'] ?? '').includes('`time/ГГГГ-ММ.json`'),
    (repoFiles()['README.md'] ?? 'README нет').slice(0, 60),
  )
  // Срез итогов едет тем же коммитом (Р-87; Я-16 «FamilyCore»). Форму
  // проверяет `checkSummary` в тестах; здесь — что проход его кладёт.
  let slice = null
  try {
    slice = JSON.parse(repoFiles()['summary.json'] ?? 'null')
  } catch {
    slice = null
  }
  const sliceKeys = (slice?.periods?.[1]?.metrics ?? []).map?.((metric) => metric.key) ?? []
  check(
    'срез итогов summary.json — в том же коммите, на сегодня, четыре отрезка — Р-87',
    slice?.format === 1 &&
      slice.computedOn === localDay() &&
      slice.periods?.length === 4 &&
      sliceKeys.includes('time.total') &&
      sliceKeys.includes('plan.planned'),
    slice ? `format ${slice.format}, день ${slice.computedOn}, ключи ${sliceKeys.join(' ')}` : 'summary.json нет или не JSON',
  )
  const noteTexts = paths
    .filter((path) => path.startsWith('notes/'))
    .flatMap((path) => repoRecords(path) ?? [])
    .map((note) => note.text)
    .filter((text) => typeof text === 'string' && text.length > 0)
  const leaked = noteTexts.filter((text) => (repoFiles()['summary.json'] ?? '').includes(text))
  check(
    'в срезе нет текстов заметок и пунктов — Я-14 «FamilyCore»',
    noteTexts.length > 0 && leaked.length === 0,
    `заметок с текстом ${noteTexts.length}; в срезе ${leaked.length ? leaked.join(', ') : 'ни одного'}`,
  )
  check(
    'импортированный февраль — в своём файле целиком',
    repoRecords('time/2026-02.json')?.length === 2,
    `в time/2026-02.json записей ${repoRecords('time/2026-02.json')?.length}`,
  )

  const quiet = await syncNow()
  check('повтор без правок — ни одного коммита', commitCount() === 2 && has(quiet, 'Всё и так совпадает'), `коммитов ${commitCount()}`)

  // ─ Другое устройство: своя «Бег» с другим id и блок в ней (Р-29).
  const later = new Date(Date.now() + 60_000).toISOString()
  commitFromOtherDevice({
    'categories.json': [
      ...repoRecords('categories.json'),
      { id: 'phone-run', updatedAt: later, name: 'Бег', order: 99, kind: 'useful' },
    ],
    'time/2026-02.json': [
      ...repoRecords('time/2026-02.json'),
      { id: 'phone-block', updatedAt: later, date: '2026-02-03', categoryId: 'phone-run', minutes: 15 },
    ],
  })
  // README, переписанный человеком, — его: приложение кладёт свой, только если файла нет (Р-69).
  const ownReadme = '# Мои данные\n\nНаписано руками.\n'
  github.head = putCommit(
    putTree(new Map([...filesAt(github.head), ['README.md', putBlob(ownReadme)]])),
    github.head,
    'README руками',
  )
  const pulled = await syncNow()
  check('коммит другого устройства влит', has(pulled, 'получено записей 2'), line(pulled, 'получено'))
  check(
    'README человека проход не трогает — Р-69',
    repoFiles()['README.md'] === ownReadme,
    (repoFiles()['README.md'] ?? 'README нет').slice(0, 40),
  )

  // Слияние ждёт секунду тишины, его запись уезжает сама через пять.
  await sleep(8000)
  const tomb = repoRecords('categories.json')?.find((each) => each.id === 'phone-run')
  const block = repoRecords('time/2026-02.json')?.find((each) => each.id === 'phone-block')
  check(
    'одноимённая слита и уехала обратно: надгробие с movedTo, блок у оставшейся — Р-29',
    tomb?.deleted === true && tomb?.movedTo === 'cat:бег' && block?.categoryId === 'cat:бег',
    JSON.stringify({ tomb, block }),
  )
  await go('/time/categories')
  const runs = await run(`[...document.querySelectorAll('button')].filter((el) => el.textContent.trim() === 'Бег').length`)
  check('в списке категорий одна «Бег»', runs === 1, `кнопок «Бег»: ${runs}`)
  await go('/time?day=2026-02-03')
  const day = await screen()
  check('блок другого устройства — в своём дне', has(day, 'Учтено 1 ч 30 мин · 3 блока'), line(day, 'Учтено'))

  // ─ Токен не принят: причина словами, точка на меню красная.
  github.reject = true
  await go('/settings')
  const rejected = await syncNow()
  await go('/')
  const red = await run(`document.querySelector('.gear .dot--error') !== null`)
  check(
    'токен не принят — причина словами и красная точка на меню',
    has(rejected, 'Токен не принят') && red === true,
    `${line(rejected, 'Токен не принят')}; точка ${red ? 'есть' : 'нет'}`,
  )
  github.reject = false

  // ─ Связи нет: запись ждёт в очереди и доезжает, когда связь вернулась.
  github.down = true
  const before = repoRecords(`time/${month}.json`)?.length ?? 0
  await go('/time')
  await act(`preset('Прогулка +30')?.click()`)
  await sleep(6500)
  await go('/')
  const queued = await run(`document.querySelector('.gear .dot') !== null`)
  await go('/settings')
  const waiting = await screen()
  check(
    'без связи правка ждёт в очереди, точка горит',
    queued === true && has(waiting, 'Ждут отправки: 1'),
    `${line(waiting, 'Ждут отправки')}; точка ${queued ? 'есть' : 'нет'}`,
  )

  github.down = false
  const sent = await syncNow()
  const after = repoRecords(`time/${month}.json`)?.length ?? 0
  await go('/')
  const dark = await run(`document.querySelector('.gear .dot') === null`)
  check(
    'связь вернулась — очередь доехала, точка погасла',
    after === before + 1 && has(sent, 'Всё отправлено') && dark === true,
    `в time/${month}.json было ${before}, стало ${after}; ${line(sent, 'отправлен')}`,
  )

  await go('/settings')
  await act(`document.querySelector('.check input')?.click()`)
  await sleep(500)
  await send('Fetch.disable')
}

/**
 * Разрешение на уведомления для адреса приложения. Без него проверка
 * напоминания упирается в вопрос о разрешении, на который в безголовом
 * браузере некому ответить. Понадобится с напоминаниями (Р-14).
 *
 * Выдаётся из сессии самой вкладки. Через отдельное соединение с браузером
 * не работает, и молча: без контекста ответ «ok», а вкладка по-прежнему
 * видит «не спрашивали»; с контекстом вкладки браузер отвечает, что такого
 * контекста не знает. Проверено в «Дневниках» на Chrome из прогона.
 */
async function grantNotifications() {
  const reply = await send('Browser.grantPermissions', {
    origin: new URL(APP).origin,
    permissions: ['notifications'],
  })
  // Ответ с ошибкой приходит без `result` — `send` отдаёт undefined.
  return reply !== undefined
}

/** Строка экрана с образцом внутри. Для внятного отчёта о непрошедшем. */
function line(text, part) {
  const flat = (value) => value.replace(/\u00A0/g, ' ')
  return flat(text)
    .split('\n')
    .find((each) => each.toLowerCase().includes(part.toLowerCase())) ?? ''
}

// ─── Копия настоящих данных ────────────────────────────────────────────────

/** Разворачивает все свёрнутые блоки, вложенные тоже: они появляются после внешних. */
/**
 * Доведение до ума (Р-68…Р-81): проверки по пунктам Плана, дописываются
 * порциями вместе с экранами.
 */
async function polishScenario() {
  // ─ Стрелки «в начало» и «в конец» (Р-70): видны, пока листают, потом гаснут.
  await go('/help')
  await unfoldAll()
  await run('window.scrollTo(0, 600)')
  await sleep(400)
  const awake = await run(`JSON.stringify({
    shown: document.querySelector('.scroll-btns') !== null,
    idle: document.querySelector('.scroll-btns')?.classList.contains('scroll-btns--idle') ?? null,
    up: document.querySelector('.scroll-btn[aria-label="В начало"]') !== null,
  })`)
  await sleep(3000)
  const idle = await run(`document.querySelector('.scroll-btns')?.classList.contains('scroll-btns--idle') ?? null`)
  const seen = JSON.parse(awake)
  check(
    'стрелки прокрутки: при прокрутке видна «В начало», через пару секунд гаснут — Р-70',
    seen.shown && seen.idle === false && seen.up && idle === true,
    `${awake}; потом idle ${idle}`,
  )
  await run('window.scrollTo(0, 0)')

  // ─ Итоги и история (Р-71): карточки, каждая на свой экран; итоги года — тоже;
  //   продуктивность (Р-112) — последней.
  await go('/')
  const cards = await run(
    `JSON.stringify([...document.querySelectorAll('a.link-card')].map((a) => a.getAttribute('href')))`,
  )
  check(
    'внизу «Сегодня» — карточки обзора, месяца, года, ленты и продуктивности — Р-71, Р-112',
    cards === JSON.stringify(['#/review', '#/month', '#/year', '#/feed', '#/productivity']),
    cards,
  )
  await act(`document.querySelector('a.link-card[href="#/year"]')?.click()`)
  await sleep(800)
  const yearHash = await run('location.hash')
  const year = await screen()
  check(
    'карточка «Итоги года» открывает итоги года — Р-71',
    yearHash === '#/year' && has(year, 'Итоги года'),
    `${yearHash}; ${line(year, 'Итоги года')}`,
  )

  // ─ Реализм (Р-72): плашкой над пунктами плана, а не серой строкой под ними.
  const planText = () =>
    run(
      `[...document.querySelectorAll('section')].find((el) => el.querySelector(':scope > h2')?.textContent.trim() === 'План')?.innerText ?? ''`,
    )
  const press = (label) => act(`document.querySelector(${JSON.stringify(`[aria-label="${label}"]`)})?.click()`)
  await go('/')
  await act(`
    set(document.querySelector('input[name=plan-text]'), 'Пункт доведения');
    document.querySelector('.plan__add button[type=submit]')?.click();
  `)
  await sleep(700)
  const placed = await run(`(() => {
    const realism = document.querySelector('.plan__realism')
    const add = document.querySelector('.plan__add')
    return realism !== null && add !== null &&
      Boolean(realism.compareDocumentPosition(add) & Node.DOCUMENT_POSITION_FOLLOWING) &&
      !realism.classList.contains('muted')
  })()`)
  check('реализм — плашкой над пунктами плана — Р-72', placed === true, `плашка ${placed ? 'над пунктами' : 'не там'}`)

  // ─ Перенос (Р-80): ↷ в строке → «На завтра» — пункт ушёл из плана во «Впереди».
  await press('Перенести: Пункт доведения')
  await sleep(400)
  const strip = await planText()
  // Шаг — с `const`: начатый со скобки склеивается с помощниками (Журнал, Этап 3).
  await act(
    `const later = [...document.querySelectorAll('.plan-move button')].find((el) => el.textContent.trim() === 'На завтра'); later?.click()`,
  )
  await sleep(700)
  const moved = await planText()
  await unfold('Впереди')
  const ahead = await run(
    `[...document.querySelectorAll('.fold__btn')].find((el) => el.textContent.trim() === 'Впереди')?.closest('section')?.innerText ?? ''`,
  )
  check(
    '↷ у пункта плана: «На завтра» — пункт ушёл из плана во «Впереди» — Р-80',
    has(strip, 'На завтра') && has(strip, 'Убрать из плана') && !has(moved, 'Пункт доведения') && has(ahead, 'Пункт доведения'),
    `${line(strip, 'На завтра')}; впереди: ${line(ahead, 'Пункт доведения')}`,
  )

  // ─ В план при записи (Р-73): чипы только у дела; «На сегодня» — дело сразу в плане.
  await go('/inbox')
  await act(`
    set(document.querySelector('textarea[name=text]'), 'Дело сразу в план');
    [...document.querySelectorAll('[aria-label="В план при записи"] button')].find((el) => el.textContent.trim() === 'На сегодня')?.click();
  `)
  await sleep(400)
  await act(`byText('button', 'Записать')?.click()`)
  await sleep(700)
  const captured = await screen()
  await act(`byText('button', 'Мысль')?.click()`)
  await sleep(400)
  const asThought = await run(`document.querySelector('[aria-label="В план при записи"]') === null`)
  await go('/')
  const inPlan = await planText()
  check(
    'дело при записи — «На сегодня»: сразу в плане, с «Отменить»; у мысли чипов нет — Р-73',
    has(captured, 'Поставлено на сегодня') && has(inPlan, 'Дело сразу в план') && asThought === true,
    `${line(captured, 'Поставлено')}; мысль без чипов: ${asThought}`,
  )

  // ─ Повтор при записи (Р-108): кривое правило не пишется, текст остаётся;
  //   верное — дело сразу в «Повторах», не в неразобранном.
  await go('/inbox')
  const chip = (name) =>
    `[...document.querySelectorAll('[aria-label="В план при записи"] button')].find((el) => el.textContent.trim() === ${JSON.stringify(name)})?.click()`
  await act(`
    set(document.querySelector('textarea[name=text]'), 'Повтор с записи');
    ${chip('Повторять')};
  `)
  await sleep(400)
  // Единственный выбранный день недели снят — правило кривое.
  await act(`document.querySelector('[aria-label="Дни недели"] button[aria-pressed=true]')?.click()`)
  await sleep(300)
  await act(`byText('button', 'Записать')?.click()`)
  await sleep(500)
  const badRule = await screen()
  const kept = await run(`document.querySelector('textarea[name=text]')?.value ?? ''`)
  await act(`document.querySelector('[aria-label="Дни недели"] button')?.click()`)
  await sleep(300)
  await act(`byText('button', 'Записать')?.click()`)
  await sleep(700)
  const repeatedNow = await screen()
  const unsortedNow = await run(
    `[...document.querySelectorAll('section')].find((el) => el.querySelector(':scope > h2')?.textContent.trim() === 'Неразобранное')?.innerText ?? ''`,
  )
  check(
    'дело при записи — «Повторять»: кривое правило не пишется, верное — сразу в «Повторах», с «Отменить» — Р-108',
    has(badRule, 'Не выбран ни один день недели') &&
      kept === 'Повтор с записи' &&
      has(repeatedNow, 'в блоке «Повторы»') &&
      !has(unsortedNow, 'Повтор с записи'),
    `${line(badRule, 'Не выбран')}; текст: ${kept}; ${line(repeatedNow, 'в блоке «Повторы»')}`,
  )
  await act(
    `const undoRepeat = [...document.querySelectorAll('p.added')].find((el) => el.textContent.includes('в блоке «Повторы»'))?.querySelector('button'); undoRepeat?.click()`,
  )
  await sleep(700)
  const undone = await screen()
  check(
    '«Отменить» после повтора при записи убирает повтор целиком — Р-108',
    !has(undone, 'в блоке «Повторы»') && !has(undone, 'Повтор с записи'),
    line(undone, 'Повтор'),
  )

  // ─ Группы категорий (Р-81): новая установка — со стартовыми группами; новая
  //   группа — из карточки; итог дня — строкой группы.
  await go('/time/categories')
  const groupsScreen = await screen()
  await act(`byText('button.cat__name', 'Чтение')?.click()`)
  await sleep(400)
  await act(`
    set(document.querySelector('input[name=new-group]'), 'Книги');
    byText('button', 'В новую группу')?.click();
  `)
  await sleep(700)
  const regrouped = await screen()
  await go('/time')
  await act(`preset('Чтение +30')?.click()`)
  await sleep(700)
  const dayGroups = await run(
    `[...document.querySelectorAll('.stats__group')].map((el) => el.innerText.replace(/\\s+/g, ' ')).join(' | ')`,
  )
  check(
    'группы: стартовые на новой установке, новая — из карточки; итог дня — строкой группы — Р-81',
    has(groupsScreen, 'Развитие') &&
      has(groupsScreen, 'Без группы') &&
      has(regrouped, 'Книги') &&
      has(dayGroups, 'Книги'),
    `${line(regrouped, 'Книги')}; итог: ${dayGroups}`,
  )

  // ─ Месяцы длинного списка (Р-78, Р-82): свежий развёрнут, старые свёрнуты;
  //   поиск раскрывает всё; запись из ленты раскрывает свой месяц.
  const pile = JSON.stringify({
    format: 'deluvremya-import',
    version: 1,
    notes: [
      ...Array.from({ length: 23 }, (_, index) => ({ text: `Складка ${index + 1}`, date: localDay(index < 12 ? -40 : -75) })),
      { text: 'Складка давняя', date: localDay(-75) },
    ],
  })
  await go('/settings')
  await unfold('Экспорт и импорт')
  await unfold('Импорт записей')
  await act(`
    set(document.querySelector('.import__text'), ${JSON.stringify(pile)});
    byText('button', 'Разобрать')?.click();
  `)
  await sleep(700)
  await act(`startsWith('button', 'Загрузить')?.click()`)
  await sleep(1000)
  const monthsState = async () =>
    JSON.parse(
      await run(
        `JSON.stringify([...document.querySelectorAll('.month-group')].map((el) => el.querySelector('.fold__btn')?.getAttribute('aria-expanded') ?? 'plain'))`,
      ),
    )
  await go('/inbox')
  const inboxFolds = await monthsState()
  await act(`set(document.querySelector('input[name=search]'), 'Складка')`)
  await sleep(500)
  const searched = await monthsState()
  const found = await screen()
  await go('/feed')
  const feedFolds = await monthsState()
  check(
    'длинный список: свежий месяц развёрнут, старые свёрнуты; поиск раскрывает всё — Р-78, Р-82',
    inboxFolds[0] === 'true' &&
      inboxFolds.slice(1).includes('false') &&
      searched.every((state) => state === 'plain') &&
      has(found, 'Складка давняя') &&
      feedFolds[0] === 'true' &&
      feedFolds.slice(1).includes('false'),
    `заметки ${inboxFolds.join(',')}; поиск ${searched.join(',')}; лента ${feedFolds.join(',')}`,
  )
  await act(`set(document.querySelector('input[name=search]'), 'давняя')`)
  await sleep(500)
  await act(`document.querySelector('a.feed__row')?.click()`)
  await sleep(1200)
  const revealedHash = await run('location.hash')
  const revealed = await screen()
  check(
    'запись из ленты раскрывает свой свёрнутый месяц на «Заметках» — Р-78',
    revealedHash === '#/inbox' && has(revealed, 'Складка давняя'),
    `${revealedHash}; ${line(revealed, 'Складка давняя')}`,
  )

  // ─ Любая неделя и месяц (Р-77): неделя — полем даты, месяц и год — списком.
  // Выбор в списке React слушает событием change, а не input.
  const choose = (name, value) => `
    const field = document.querySelector('select[name=${name}]');
    set(field, ${JSON.stringify(value)});
    field.dispatchEvent(new Event('change', { bubbles: true }));
  `
  await go('/review')
  await act(`set(document.querySelector('input[name=week]'), '2026-08-12')`)
  await sleep(700)
  const weekHash = await run('location.hash')
  await go('/month')
  await act(choose('month', '2026-02'))
  await sleep(700)
  const monthHash = await run('location.hash')
  const monthScreen = await screen()
  await go('/year')
  const years = await run(`[...document.querySelectorAll('select[name=year] option')].map((el) => el.value).join(',')`)
  check(
    'любая неделя — полем даты, её понедельник в адресе; месяц и год — списком — Р-77',
    weekHash === '#/review?week=2026-08-10' &&
      monthHash === '#/month?m=2026-02' &&
      has(monthScreen, 'Учтено') &&
      years.split(',').includes('2024'),
    `${weekHash}; ${monthHash}; годы ${years}`,
  )

  // ─ Markdown на выбор (Р-79): без раздела обзоров, за февраль — в шапке сказано.
  for (const name of readdirSync(profile)) {
    if (/^deluvremya-.*\.md$/.test(name)) rmSync(join(profile, name))
  }
  await go('/settings')
  await unfold('Экспорт и импорт')
  await unfold('Markdown для чтения')
  await act(
    `const chip = [...document.querySelectorAll('[aria-label="Разделы markdown"] button')].find((el) => el.textContent.trim() === 'Обзоры недели'); chip?.click()`,
  )
  await sleep(300)
  await act(choose('md-period', 'm:2026-02'))
  await sleep(300)
  await act(`byText('button', 'Сохранить markdown')?.click()`)
  await sleep(1500)
  const chosenName = readdirSync(profile).find((name) => /^deluvremya-.*\.md$/.test(name))
  const chosen = chosenName ? readFileSync(join(profile, chosenName), 'utf8') : ''
  check(
    'markdown на выбор: без обзоров, за февраль — шапка называет разделы и период — Р-79',
    chosen.includes('Разделы: Заметки и план, Учёт времени, Особые дни, Продуктивность.') &&
      chosen.includes('Период: февраль 2026.') &&
      chosen.includes('## Учёт времени') &&
      !chosen.includes('## Обзоры недели'),
    chosenName ? `${chosenName}; ${chosen.length} знаков` : 'файла нет',
  )

  // ─ Порядок пунктов плана (Р-75): «↑ Выше» в карточке ставит пункт выше соседа.
  await go('/')
  await act(`
    set(document.querySelector('input[name=plan-text]'), 'Порядок один');
    document.querySelector('.plan__add button[type=submit]')?.click();
  `)
  await sleep(700)
  await act(`
    set(document.querySelector('input[name=plan-text]'), 'Порядок два');
    document.querySelector('.plan__add button[type=submit]')?.click();
  `)
  await sleep(700)
  await act(`startsWith('button.plan-item__text', 'Порядок два')?.click()`)
  await sleep(400)
  await act(`byText('button', '↑ Выше')?.click()`)
  await sleep(700)
  const ordered = await planText()
  check(
    '«↑ Выше» в карточке пункта ставит его выше соседа — Р-75',
    ordered.indexOf('Порядок два') !== -1 && ordered.indexOf('Порядок два') < ordered.indexOf('Порядок один'),
    `два на ${ordered.indexOf('Порядок два')}, один на ${ordered.indexOf('Порядок один')}`,
  )
}

/**
 * Строка соседа в общей базе `nearby` (Я-58 «FamilyCore»): кладёт её другое
 * приложение семьи, здесь — прогон. `null` — убрать. Открывается, как
 * `openShared` ядра: без номера версии, хранилище — только свежей базе.
 */
async function neighbour(value) {
  await run(`new Promise((done, fail) => {
    const request = indexedDB.open('nearby')
    request.onupgradeneeded = () => request.result.createObjectStore('apps', { keyPath: 'key' })
    request.onerror = () => fail(request.error)
    request.onsuccess = () => {
      const tx = request.result.transaction('apps', 'readwrite')
      const value = ${JSON.stringify(value)}
      if (value) tx.objectStore('apps').put({ key: 'zloty', value })
      else tx.objectStore('apps').delete('zloty')
      tx.oncomplete = () => { request.result.close(); done(true) }
      tx.onerror = () => fail(tx.error)
    }
  })`)
}

/**
 * «Рядом» (Р-127, Я-58 «FamilyCore»): повод соседа — строкой под учётом, над
 * «Итогами и историей»; ведёт на его экран; на узком телефоне не вылезает
 * и под палец; выключатель в «Настройках» прячет блок и помнится. Соседа
 * за собой не убирает — см. вызов.
 */
async function nearbyScenario() {
  const today = localDay()
  await neighbour({
    name: 'Злотые',
    path: '/Zloty/',
    computedOn: today,
    attention: [{ label: 'Регулярные не внесены', count: 1, day: today, link: '/entries' }],
  })
  await send('Emulation.setDeviceMetricsOverride', { width: NARROW_WIDTH, height: 700, deviceScaleFactor: 1, mobile: false })
  await send('Emulation.setScrollbarsHidden', { hidden: true })
  await go('/')
  await reload(`document.querySelector('.nearby__row')`)
  const seen = JSON.parse(
    (await run(`JSON.stringify((() => {
      const rows = [...document.querySelectorAll('.nearby__row')]
      const box = rows[0]?.getBoundingClientRect()
      return {
        rows: rows.map((el) => el.innerText.replace(/\\s+/g, ' ').trim()),
        href: rows[0]?.getAttribute('href') ?? '',
        // Блоки экрана сверху вниз — по первому заголовку; вложенные не в счёт.
        titles: [...document.querySelectorAll('section.block')]
          .filter((el) => !el.parentElement.closest('section.block'))
          .map((el) => (el.querySelector('.fold__btn') ?? el.querySelector('h2'))?.textContent.trim() ?? ''),
        height: box ? Math.round(box.height) : 0,
        inside: Boolean(box) && box.left >= 0 && box.right <= innerWidth,
        wide: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      }
    })())`)) ?? '{}',
  )
  check(
    '«Рядом»: повод соседа одной строкой, ведёт на его экран — Р-127',
    seen.rows?.length === 1 && has(seen.rows[0], 'Злотые: регулярные не внесены · 1') && seen.href === '/Zloty/#/entries',
    `${seen.rows?.join(' | ')}; ${seen.href}`,
  )
  const place = seen.titles?.indexOf('Рядом') ?? -1
  check(
    '«Рядом» — сразу под учётом; «Записать» — под ним, перед «Итогами и историей» — Р-127, Р-140',
    place > 0 && seen.titles.slice(place - 1).join('|') === 'Учёт|Рядом|Записать|Итоги и история',
    seen.titles?.join(' · '),
  )
  check(
    `«Рядом» на ${NARROW_WIDTH} px: прокрутки вбок нет, строка под палец — Р-127`,
    seen.wide === 0 && seen.inside && seen.height >= 44,
    `вбок ${seen.wide} px, высота ${seen.height} px`,
  )
  await send('Emulation.setScrollbarsHidden', { hidden: false })
  await send('Emulation.clearDeviceMetricsOverride')

  const box = `[...document.querySelectorAll('label.check')].find((el) => el.textContent.includes('соседних приложениях'))?.querySelector('input')`
  const toggle = async () => {
    await go('/settings')
    await unfold('Рядом')
    await waitFor(box, 5000)
    await run(`${box}?.click()`)
    await sleep(400)
  }
  const onToday = () => run(`document.querySelector('.nearby') !== null`)
  await go('/settings')
  const sections = await run(`JSON.stringify([...document.querySelectorAll('.fold__btn')].map((el) => [el.textContent.trim(), el.getAttribute('aria-expanded')]))`)
  const list = JSON.parse(sections ?? '[]')
  const own = list.findIndex(([title]) => title === 'Рядом')
  check(
    '«Настройки»: «Рядом» свёрнут, сразу за «Напоминаниями» — Р-127',
    own > 0 && list[own][1] === 'false' && list[own - 1][0] === 'Напоминания',
    list.map(([title]) => title).join(' · '),
  )
  await toggle()
  await go('/')
  await reload(hasOnPage('Итоги и история'))
  // Соседи читаются после первой отрисовки: без паузы «блока нет» прошло бы зря.
  await sleep(700)
  const off = await onToday()
  await go('/settings')
  await reload(box)
  const offAfter = await run(`${box}?.checked ?? null`)
  await toggle()
  await go('/')
  const on = await waitFor(`document.querySelector('.nearby')`, 5000)
  check(
    'выключатель «Рядом» прячет блок и помнится после перезапуска; включили — блок снова на месте — Р-127',
    off === false && offAfter === false && on,
    `выключен: блок ${off}, галочка после перезапуска ${offAfter}; включён: ${on}`,
  )
}

/**
 * Демо-данные (Я-44, Я-45 «FamilyCore»): вход из настроек на устройстве
 * с настоящими записями и токеном; в демо — полоса, выдуманный план,
 * своих записей не видно, синхронизации нет и в сеть не идёт ни один
 * запрос; «Выйти» спрашивает, отказ оставляет в демо; выход возвращает
 * свои записи и стирает демо-базу.
 */
async function demoScenario() {
  const bar = 'Демо: данные выдуманные'
  await go('/')
  const own = await screen()
  check('до демо — свой план на месте', has(own, 'Порядок один') && !has(own, bar), line(own, 'Порядок'))

  await go('/settings')
  await unfold('Демо-данные')
  // Счёт — с нажатия: перезагрузка в демо тоже не должна звать сеть.
  const hitsBefore = githubHits
  await probe('window.__smokeOld = true')
  await act(`window.confirm = (text) => { localStorage.setItem('smokeEnterAsked', text); return true }; byText('button', 'Открыть демо')?.click()`)
  await settle(hasOnPage(bar))
  check('«Открыть демо» в настройках спрашивает — Я-46 «FamilyCore»', String(await run(`localStorage.getItem('smokeEnterAsked')`)).includes('сотрётся при выходе'))
  await go('/')
  const inDemo = await screen()
  check(
    'демо: полоса и выдуманный план вместо своего — Я-44 «FamilyCore»',
    has(inDemo, bar) && has(inDemo, 'Дописать отчёт по проекту') && !has(inDemo, 'Порядок один'),
    line(inDemo, 'Демо'),
  )
  // Сосед в общей базе лежит — его положил `nearbyScenario`.
  check('в демо «Рядом» нет, хоть сосед и зовёт — Р-127', !(await run(`document.querySelector('.nearby') !== null`)))

  await headlineScenario()

  // «Спросить ИИ» — на выдуманных данных: и в сеть не ходит, это ловит проверка ниже.
  await askScenario()

  // Запись в демо — и пауза дольше тихого окна синхронизации.
  await go('/inbox')
  check(
    'в демо импорта нет — нет и «Рассказать ИИ» — Р-147',
    await run(`document.querySelector('textarea[name=text]') !== null && document.querySelector('.tell-ai') === null`),
  )
  await act(`
    set(document.querySelector('textarea[name=text]'), 'Запись в демо');
    byText('button', 'Записать')?.click();
  `)
  await sleep(4000)
  check('в демо ни одного запроса к GitHub — Я-44 «FamilyCore»', githubHits === hitsBefore, `запросов ${githubHits - hitsBefore}`)

  await go('/settings')
  const settings = await screen()
  check(
    'в демо «Синхронизации» и «Рядом» в настройках нет, «Демо-данные» — с выходом',
    !has(settings, 'Синхронизация') && !has(settings, 'Рядом') && has(settings, 'Выйти из демо'),
    line(settings, 'демо'),
  )

  await act(`window.confirm = () => false; document.querySelector('.demo-bar__leave')?.click()`)
  await sleep(700)
  check('«Выйти» с отказом — демо остаётся — Я-45 «FamilyCore»', has(await screen(), bar))

  await probe('window.__smokeOld = true')
  await act(`window.confirm = (text) => { localStorage.setItem('smokeAsked', text); return true }; document.querySelector('.demo-bar__leave')?.click()`)
  await settle()
  await go('/')
  const back = await screen()
  const asked = await probe(`localStorage.getItem('smokeAsked')`)
  const bases = await run(`indexedDB.databases().then((list) => list.map((each) => each.name).join(', '))`)
  check(
    'выход: спросил, свой план вернулся, демо-база стёрта — Я-44, Я-45 «FamilyCore»',
    has(asked ?? '', 'сотрётся') &&
      has(back, 'Порядок один') &&
      !has(back, bar) &&
      !has(back, 'Дописать отчёт по проекту') &&
      !String(bases).includes('deluvremya-demo'),
    `${asked}; базы: ${bases}`,
  )
  await go('/inbox')
  check('запись, сделанная в демо, в свои не попала', !has(await screen(), 'Запись в демо'))
}

/**
 * «Заголовок» (Р-156): главное дело — крупной фразой, «Готово» пишет то же, что
 * галочка в плане, и под делом встаёт запись времени; «Отменить» возвращает, двойной тап
 * не отменяет, перезагрузка фразу не меняет, галочка в плане — меняет. Идёт в демо: там
 * есть главное дело; после сценария оно снова открыто.
 */
async function headlineScenario() {
  const MAIN = 'Дописать отчёт по проекту'
  const lead = () => run(`document.querySelector('.headline__lead')?.textContent ?? ''`)
  const first = () => run(`document.querySelector('.headline [data-fact]')?.innerText.replace(/\\s+/g, ' ') ?? ''`)
  const ticked = () => run(`document.querySelector('.plan__main .check-btn')?.getAttribute('aria-pressed') ?? ''`)
  const press = (name) => `;[...document.querySelectorAll('.headline button')].find((el) => el.textContent.trim() === '${name}')?.click()`

  await go('/')
  await waitFor(`document.querySelector('.headline__lead')`, 5000)
  const seen = await lead()
  await reload()
  await waitFor(`document.querySelector('.headline__lead')`, 5000)
  const again = await lead()
  check('«Заголовок»: главное дело — крупной фразой, перезагрузка её не меняет — Р-156', seen === `Главное: ${MAIN}` && again === seen, `«${seen}», «${again}»`)

  // Двойной тап: второй приходится на «Отменить», вставшее на место кнопки.
  await act(press('Готово'))
  await sleep(150)
  await act(press('Отменить'))
  await sleep(700)
  const [done, mark] = [await first(), await ticked()]
  const time = await run(`document.querySelector('.plan__main')?.innerText.replace(/\\s+/g, ' ') ?? ''`)
  check(
    '«Готово» в «Заголовке» — галочка в плане стоит, под делом запись времени; двойной тап не отменяет — Р-156, Р-119',
    has(done, 'Готово') && has(done, 'Отменить') && mark === 'true' && /учёт|время/i.test(time),
    `«${done}»; галочка ${mark}; «${time}»`,
  )
  await act(press('Отменить'))
  await sleep(700)
  const [back, unmark] = [await first(), await ticked()]
  check('«Отменить» возвращает и дело, и кнопку', has(back, MAIN) && has(back, 'Готово') && unmark === 'false', `«${back}»; галочка ${unmark}`)

  await act(`document.querySelector('.plan__main .check-btn')?.click()`)
  await sleep(700)
  const other = await lead()
  await act(`document.querySelector('.plan__main .check-btn')?.click()`)
  await sleep(700)
  const returned = await lead()
  check('сделано галочкой в плане — фраза уже о другом; сняли — на месте', other !== seen && returned !== '', `«${other}», потом «${returned}»`)
}

/** Узкий телефон: на нём шапка главного должна уместиться в строку (Р-113). */
const NARROW_WIDTH = 320

/**
 * «Спросить ИИ» (Р-113, Я-50 «FamilyCore»): первым в меню «⋯» главного (Р-156);
 * на узком телефоне меню и название в одну строку, вбок не прокручивается. Тап — `#/ai`: оба вопроса, чипы периода
 * и пять чипов разделов; «Собираю записи…» сменяется размером текста,
 * «Скопировать» активна. Второй вопрос ставит свой период и разделы (Р-127).
 * Идёт в демо: данные выдуманные, но есть.
 */
async function askScenario() {
  await send('Emulation.setDeviceMetricsOverride', { width: NARROW_WIDTH, height: 700, deviceScaleFactor: 1, mobile: false })
  await send('Emulation.setScrollbarsHidden', { hidden: true })
  await sleep(400)
  await go('/')
  const head = JSON.parse(
    (await run(`JSON.stringify((() => {
      const box = (el) => el.getBoundingClientRect()
      const title = document.querySelector('.topbar h1')
      const more = document.querySelector('.topbar__more')
      if (!title || !more) return {}
      return {
        // Название и меню — в одну строку, меню — целиком на экране и под палец.
        row: box(more).top < box(title).bottom && box(more).bottom > box(title).top,
        inside: box(title).left >= 0 && box(more).right <= innerWidth,
        tall: box(more).height >= 44 && box(more).width >= 44,
        wide: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      }
    })())`)) ?? '{}',
  )
  await act(`document.querySelector('.topbar__more')?.click()`)
  const items = await run(`[...document.querySelectorAll('.topbar__item')].map((el) => el.textContent.trim()).join(', ')`)
  await run(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
  await sleep(200)
  const shut = await run(`document.querySelector('.topbar__list') === null`)
  check(
    `меню «⋯» в шапке главного — «Спросить ИИ», справка и настройки; Escape закрывает; на ${NARROW_WIDTH} px в одну строку с названием — Р-113, Р-156`,
    items === 'Спросить ИИ, Справка, Настройки' && shut && head.row && head.inside && head.tall && head.wide === 0,
    `${items}; закрылось ${shut}; ${JSON.stringify(head)}`,
  )

  await menu('Спросить ИИ')
  await waitFor(`!(document.querySelector('#root')?.innerText ?? '').includes('Собираю записи')`)
  await sleep(300)
  const ask = await screen()
  const where = await run('location.hash')
  const chips = await run(`JSON.stringify(Object.fromEntries(['Вопрос', 'Период', 'Разделы'].map((label) => [
    label,
    [...(document.querySelector('[aria-label="' + label + '"]')?.querySelectorAll('.chip') ?? [])].map((el) => el.textContent.trim()),
  ])))`)
  const groups = JSON.parse(chips ?? '{}')
  const copy = await run(`(() => {
    const button = [...document.querySelectorAll('button')].find((el) => el.textContent.trim() === 'Скопировать')
    return button ? !button.disabled : null
  })()`)
  const askWide = await run('document.documentElement.scrollWidth - document.documentElement.clientWidth')
  check(
    '«Спросить ИИ»: #/ai, два вопроса и свой, период и пять разделов чипами — Р-113',
    where === '#/ai' &&
      has(ask, 'Спросить ИИ') &&
      JSON.stringify(groups.Вопрос) ===
        JSON.stringify(['Итог периода: куда ушло время', 'Задуманное и сделанное', 'Свой вопрос']) &&
      JSON.stringify(groups.Период) === JSON.stringify(['7 дней', 'Месяц', 'Квартал']) &&
      JSON.stringify(groups.Разделы) ===
        JSON.stringify(['Заметки и план', 'Учёт времени', 'Обзоры недели', 'Особые дни', 'Продуктивность']),
    `${where}; ${chips}`,
  )
  check(
    '«Спросить ИИ»: записи собраны — размер текста вместо «Собираю записи…», «Скопировать» активна — Р-113',
    !has(ask, 'Собираю записи') && /\d[^\n]*знак/.test(ask) && copy === true,
    `${line(ask, 'знак')}; кнопка ${copy}`,
  )
  check('«Спросить ИИ»: прокрутки вбок нет', askWide === 0, `${askWide} px`)

  // Период и разделы ставятся под вопрос (Р-127).
  const pressed = async () =>
    JSON.parse(
      (await run(`JSON.stringify([...document.querySelectorAll('[aria-label="Период"] .chip--on, [aria-label="Разделы"] .chip--on')]
        .map((el) => el.textContent.trim()))`)) ?? '[]',
    )
  const first = await pressed()
  await act(`byText('button.chip', 'Задуманное и сделанное')?.click()`)
  await sleep(400)
  const second = await pressed()
  check(
    '«Спросить ИИ»: итог — неделя и все разделы, «Задуманное и сделанное» — «Месяц» и три из пяти — Р-127',
    JSON.stringify(first) ===
      JSON.stringify(['7 дней', 'Заметки и план', 'Учёт времени', 'Обзоры недели', 'Особые дни', 'Продуктивность']) &&
      JSON.stringify(second) === JSON.stringify(['Месяц', 'Заметки и план', 'Учёт времени', 'Обзоры недели']),
    `${first.join(', ')} → ${second.join(', ')}`,
  )

  await send('Emulation.setScrollbarsHidden', { hidden: false })
  await send('Emulation.clearDeviceMetricsOverride')
  await sleep(400)
}

/**
 * Продуктивность (Р-112): вид работы с «Прогнозом и фактом», напарник,
 * записи — моя с прогнозом до начала и законченные; темп последних против
 * предыдущих; выключенная методика прячет поле и итоги, включённая снова —
 * всё на месте; прокрутки вбок нет.
 */
async function productivityScenario() {
  const wide = () => run('document.documentElement.scrollWidth - document.documentElement.clientWidth')

  await go('/productivity')
  const empty = await screen()
  check(
    'продуктивность без видов работ зовёт завести вид — Р-112',
    has(empty, 'Сначала заведите вид работы') && !(await run(`document.querySelector('input[name=work-amount]') !== null`)),
    line(empty, 'Сначала'),
  )

  await go('/productivity/kinds')
  await act(`byText('button', 'Добавить вид')?.click()`)
  await sleep(400)
  await act(`
    set(document.querySelector('input[name=kind-name]'), 'Статья');
    set(document.querySelector('input[name=kind-unit]'), 'знаков');
    document.querySelector('input[name=kind-method-forecast]')?.click();
  `)
  await sleep(200)
  await act(`document.querySelector('form.form button[type=submit]')?.click()`)
  await sleep(700)
  await act(`set(document.querySelector('input[name=partner-new]'), 'Аня')`)
  await sleep(200)
  await act(`document.querySelector('.work-add button[type=submit]')?.click()`)
  await sleep(700)
  const kindsScreen = await screen()
  check(
    'вид работы и напарник заведены: у вида — единица и методика, напарник — только имя — Р-112',
    has(kindsScreen, 'Добавлено: «Статья»') && has(kindsScreen, 'Прогноз и факт') && has(kindsScreen, 'Добавлен напарник: Аня'),
    `${line(kindsScreen, 'Добавлено')} | ${line(kindsScreen, 'напарник')}`,
  )
  const kindsWide = await wide()

  await go('/productivity')
  const unit = await run(`document.querySelector('input[name=work-amount]')?.closest('label')?.innerText ?? ''`)
  const who = await run(`document.querySelector('select[name=work-who]')?.selectedOptions[0]?.textContent ?? ''`)
  // Прогноз до начала: объём и минуты пустые — запись «не закончена».
  await act(`set(document.querySelector('input[name=work-forecast]'), '50')`)
  await sleep(200)
  await act(`byText('button', 'Записать')?.click()`)
  await sleep(700)
  const planned = await screen()
  check(
    'запись: единица от вида, «кто» по умолчанию — я; прогноз до начала — запись не закончена — Р-112',
    has(unit, 'Объём, знаков') && who === 'я' && has(planned, 'Записано: Статья: не закончено'),
    `«${unit}»; кто «${who}»; ${line(planned, 'Записано')}`,
  )

  // Шесть законченных: пять последних по 2 мин на знак против одной прежней по 4.
  const entries = [
    [10, 40, 40],
    [10, 20, 20],
    [10, 20, 20],
    [10, 20, 20],
    [10, 20, 20],
    [10, 20, 20],
  ]
  for (const [amount, minutes, forecast] of entries) {
    await act(`
      set(document.querySelector('input[name=work-forecast]'), '${forecast}');
      set(document.querySelector('input[name=work-amount]'), '${amount}');
      set(document.querySelector('input[name=work-minutes]'), '${minutes}');
    `)
    await sleep(200)
    await act(`byText('button', 'Записать')?.click()`)
    await sleep(600)
  }
  // Запись напарника.
  await act(`
    const field = document.querySelector('select[name=work-who]');
    const option = [...field.options].find((each) => each.textContent === 'Аня');
    set(field, option?.value ?? '');
    field.dispatchEvent(new Event('change', { bubbles: true }));
  `)
  await sleep(200)
  await act(`
    set(document.querySelector('input[name=work-amount]'), '10');
    set(document.querySelector('input[name=work-minutes]'), '30');
  `)
  await sleep(200)
  await act(`byText('button', 'Записать')?.click()`)
  await sleep(700)
  await unfold('Темп')
  const pace = await screen()
  check(
    'темп по виду и человеку: последние против предыдущих, прогноз и факт, незаконченное — числом — Р-112',
    has(pace, '2 мин / знаков по 5 последним против 4 мин / знаков по 1 предыдущей — быстрее на 50 %') &&
      has(pace, 'Прогноз и факт: факт совпал с прогнозом') &&
      has(pace, 'не закончено 1') &&
      has(pace, 'Аня') &&
      has(pace, '3 мин / знаков по 1 записи'),
    `${line(pace, 'против')} | ${line(pace, 'Прогноз и факт:')}`,
  )
  const paceWide = await wide()

  // Выключить методику: поле и итоги прячутся; включить — всё на месте.
  const toggleForecast = async () => {
    await go('/productivity/kinds')
    await act(`document.querySelector('button.work-entry')?.click()`)
    await sleep(400)
    await act(`document.querySelector('input[name=kind-method-forecast]')?.click()`)
    await sleep(200)
    await act(`document.querySelector('form.form button[type=submit]')?.click()`)
    await sleep(700)
    await go('/productivity')
  }
  await toggleForecast()
  const off = await screen()
  const offField = await run(`document.querySelector('input[name=work-forecast]') !== null`)
  await toggleForecast()
  const on = await screen()
  check(
    'выключенная методика прячет поле и итоги, данные не стираются: включили — расхождение снова — Р-112',
    !offField && !has(off, 'Прогноз и факт:') && has(on, 'Прогноз и факт: факт совпал с прогнозом'),
    `поле ${offField}; ${line(on, 'Прогноз и факт:')}`,
  )
  check('продуктивность: прокрутки вбок нет', kindsWide === 0 && paceWide === 0, `виды ${kindsWide}, темп ${paceWide}`)

  await workLinksScenario()
  await sameWorkScenario()
}

/**
 * Продуктивность, план и учёт (Р-124): объём — прогноз, «В план на сегодня» —
 * дело с оценкой, двойное касание — одно; «Отменить» его убирает; законченная
 * запись — в учёт: категория спрашивается один раз на вид работы, правка
 * второй блок не ставит. Дело и блоки за собой убирает. Идёт следом за
 * `productivityScenario`: темп пяти последних «Статей» — 2 мин на знак.
 */
async function workLinksScenario() {
  const flat = (text) => text.replace(/\s+/g, ' ')
  const forecast = async () => flat(await run(`document.querySelector('.work-forecast')?.innerText ?? ''`))
  const offer = async () => flat(await run(`document.querySelector('.done-time')?.innerText ?? ''`))
  const type = async (amount, minutes = '') => {
    await act(`
      set(document.querySelector('input[name=work-amount]'), ${JSON.stringify(amount)});
      set(document.querySelector('input[name=work-minutes]'), ${JSON.stringify(minutes)});
    `)
    await sleep(300)
  }
  const save = async () => {
    await act(`byText('button', 'Записать')?.click()`)
    await sleep(900)
  }
  /** Живые записи хранилища с таким текстом: дела — по тексту, блоки — по заметке. */
  const stored = (store, field, text) =>
    run(`new Promise((done, fail) => {
      const request = indexedDB.open('deluvremya')
      request.onerror = () => fail(request.error)
      request.onsuccess = () => {
        const all = request.result.transaction(${JSON.stringify(store)}).objectStore(${JSON.stringify(store)}).getAll()
        all.onsuccess = () => {
          request.result.close()
          done(all.result.filter((each) => !each.deleted && each[${JSON.stringify(field)}] === ${JSON.stringify(text)}).length)
        }
        all.onerror = () => fail(all.error)
      }
    })`)

  await go('/productivity')
  const count = () => run(`document.querySelectorAll('.work-entry').length`)
  const before = await count()
  await type('42')
  const line42 = await forecast()
  await type('42', '10')
  const withMinutes = await forecast()
  await type('42')
  // Двойное касание, а следом — ещё одно, уже по «Отменить»: его строка сразу не слушает.
  await act(`const button = byText('.work-forecast button', 'В план на сегодня'); button?.click(); button?.click()`)
  await waitFor(`document.querySelector('.work-forecast .link-btn')`, 5000)
  await act(`byText('.work-forecast button', 'Отменить')?.click()`)
  await sleep(700)
  const planned = await forecast()
  const deals = await stored('notes', 'text', 'Статья, 42 знаков')
  check(
    'объём — прогноз с основанием, ввели минуты — его нет; «В план» дважды касанием — одно дело — Р-124',
    has(line42, 'Около 1 ч 25 мин — по 5 последним') &&
      withMinutes === '' &&
      has(planned, 'В плане на сегодня: Статья, 42 знаков') &&
      has(planned, 'Отменить') &&
      deals === 1 &&
      (await count()) === before,
    `${line42}; с минутами «${withMinutes}»; ${planned}; дел ${deals}`,
  )

  // Объём набран ради прогноза: уйти с ним — вопрос (Р-132).
  await type('')
  await go('/')
  const item = `[...document.querySelectorAll('li.plan-item')].find((el) => el.querySelector('button.plan-item__text')?.textContent.trim() === 'Статья, 42 знаков')`
  await waitFor(item, 5000)
  const onToday = flat(await run(`${item}?.innerText ?? ''`))
  check('дело из прогноза — на «Сегодня», с его оценкой — Р-124', has(onToday, '1 ч 25 мин'), onToday)
  await act(`const row = ${item}; row?.querySelector('button.plan-item__text')?.click()`)
  await sleep(400)
  await act(`
    window.confirm = () => true;
    [...(${item}?.querySelectorAll('.plan-card button') ?? [])].find((el) => el.textContent.trim() === 'Удалить')?.click();
  `)
  await sleep(700)

  // «Отменить» — дела нет; день в будущем — отказ.
  await go('/productivity')
  await type('43')
  await act(`byText('.work-forecast button', 'В план на сегодня')?.click()`)
  await waitFor(`document.querySelector('.work-forecast .link-btn')`, 5000)
  await sleep(700)
  await act(`byText('.work-forecast button', 'Отменить')?.click()`)
  await sleep(700)
  const undone = await forecast()
  const left = (await stored('notes', 'text', 'Статья, 42 знаков')) + (await stored('notes', 'text', 'Статья, 43 знаков'))
  await act(`set(document.querySelector('input[name=work-date]'), ${JSON.stringify(localDay(1))})`)
  await sleep(200)
  await save()
  const refused = await run(`document.querySelector('form.form .error')?.innerText ?? ''`)
  await act(`set(document.querySelector('input[name=work-date]'), ${JSON.stringify(localDay(0))})`)
  check(
    '«Отменить» убирает дело, кнопка снова на месте; работа из будущего не записывается — Р-124',
    has(undone, 'В план на сегодня') && !has(undone, 'Отменить') && left === 0 && has(refused, 'день в будущем не записывается'),
    `${undone}; осталось дел ${left}; ${refused}`,
  )

  // Закончил: в первый раз — категория, во второй она уже известна.
  await type('44', '90')
  await save()
  const pickCategory = async () => {
    await waitFor(`document.querySelector('.done-time select')`, 5000)
    const text = await offer()
    await run(`(() => {
      const select = document.querySelector('.done-time select')
      const option = [...(select?.options ?? [])].find((each) => each.textContent.trim() === 'Прогулка')
      if (!option) return
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, option.value)
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })()`)
    await sleep(400)
    return text
  }
  const first = await pickCategory()
  const untouched = await stored('time', 'note', 'Статья, 44 знаков')
  await act(`startsWith('.done-time button.preset', 'Записать 1 ч 30 мин')?.click()`)
  await waitFor(`document.querySelector('.done-time__row')`, 5000)
  const recorded = await offer()
  await sleep(700)
  // Правка той же записи: предложение — под ней, и блок уже есть.
  const resave = async (amount = '44 знаков') => {
    await act(`const row = [...document.querySelectorAll('button.work-entry')].find((el) => el.textContent.includes('${amount}')); row?.click()`)
    await sleep(400)
    await act(`byText('button', 'Сохранить')?.click()`)
    await sleep(900)
    return has(await screen(), `Сохранено: Статья: ${amount}`)
  }
  const resaved = await resave()
  const edited = await offer()
  const blocks = await stored('time', 'note', 'Статья, 44 знаков')
  check(
    'законченная запись — в учёт: само не пишется, касание — один блок; правка второго не ставит — Р-124',
    has(first, 'Записать и в учёт: Статья, 44 знаков') &&
      has(first, 'в какую категорию') &&
      untouched === 0 &&
      has(recorded, 'Записано: Прогулка') &&
      resaved &&
      has(edited, 'Записано: Прогулка') &&
      blocks === 1,
    `${first.slice(0, 80)} → ${recorded} → правка ${resaved}: ${edited}; блоков ${blocks}`,
  )

  await type('45', '95')
  await save()
  const second = await offer()
  check(
    'второй раз тот же вид работы — категория уже известна — Р-124',
    has(second, 'Записать 1 ч 35 мин в «Прогулка»') && !has(second, 'в какую категорию'),
    second,
  )

  // Уборка: блок — «Отменить» под исправленной записью.
  await resave()
  await act(`byText('.done-time button', 'Отменить')?.click()`)
  await sleep(700)
  const cleaned = await stored('time', 'note', 'Статья, 44 знаков')
  check('«Отменить» под записью убирает блок — Р-124', cleaned === 0, `блоков ${cleaned}`)

  // Запись за вчера: время за тот день уже есть — и надпись про тот день, а не про сегодня.
  const saveYesterday = async (amount, minutes) => {
    await act(`set(document.querySelector('input[name=work-date]'), ${JSON.stringify(localDay(-1))})`)
    await sleep(200)
    await type(amount, minutes)
    await save()
  }
  // Прежний блок убран — категория снова выбирается.
  await saveYesterday('46', '20')
  await pickCategory()
  await act(`startsWith('.done-time button.preset', 'Записать 20 мин')?.click()`)
  await waitFor(`document.querySelector('.done-time__row')`, 5000)
  await sleep(700)
  await saveYesterday('47', '25')
  const past = await offer()
  await resave('46 знаков')
  await act(`byText('.done-time button', 'Отменить')?.click()`)
  await sleep(700)
  const pastLeft = await stored('time', 'note', 'Статья, 46 знаков')
  check(
    'время уже есть у записи за вчера — «За этот день уже», а не «За сегодня» — Р-125',
    has(past, 'За этот день уже') && !has(past, 'За сегодня') && pastLeft === 0,
    `${past}; осталось блоков ${pastLeft}`,
  )
}

/**
 * Одна работа — один блок учёта (Р-129), в обоих порядках. Сначала план:
 * запись о работе спрашивает «Та же работа?», «Та же» исправляет минуты
 * блока, «Отменить» возвращает прежние; снятая у дела галочка и «Убрать»
 * отвязывают дело, а блок остаётся. Сначала «Продуктивность»: дело
 * спрашивает о том же, минуты записи не меняются. Последним — вчерашний блок
 * того же вида с другим объёмом: помнится только категория (Р-153). Идёт следом
 * за `workLinksScenario`; дела и блоки за собой убирает.
 */
async function sameWorkScenario() {
  const flat = (text) => text.replace(/\s+/g, ' ')
  const offer = async () => flat(await run(`document.querySelector('.done-time')?.innerText ?? ''`))
  const press = async (label) => {
    // Двойное касание: второе не должно ни писать ещё раз, ни попасть в соседнюю кнопку.
    await act(`const button = startsWith('.done-time button', ${JSON.stringify(label)}); button?.click(); button?.click()`)
    await sleep(900)
  }
  const type = async (amount, minutes = '') => {
    await act(`
      set(document.querySelector('input[name=work-amount]'), ${JSON.stringify(amount)});
      set(document.querySelector('input[name=work-minutes]'), ${JSON.stringify(minutes)});
    `)
    await sleep(300)
  }
  const saveWork = async (amount, minutes) => {
    await go('/productivity')
    await type(amount, minutes)
    await act(`byText('button', 'Записать')?.click()`)
    await waitFor(`document.querySelector('.done-time')`, 5000)
    await sleep(700)
    return offer()
  }
  const planWork = async (amount) => {
    await go('/productivity')
    await type(amount)
    await act(`byText('.work-forecast button', 'В план на сегодня')?.click()`)
    await waitFor(`document.querySelector('.work-forecast .link-btn')`, 5000)
    // Объём набран ради прогноза: уйти с ним — вопрос (Р-132).
    await type('')
    await go('/')
    await waitFor(item(amount), 5000)
  }
  const item = (amount) =>
    `[...document.querySelectorAll('li.plan-item')].find((el) => el.querySelector('button.plan-item__text')?.textContent.replace(/\\s/g, ' ').trim() === 'Статья, ${amount} знаков')`
  const tick = async (amount) => {
    await act(`const row = ${item(amount)}; row?.querySelector('.check-btn')?.click()`)
    await sleep(900)
    return offer()
  }
  const removeDeal = async (amount) => {
    await act(`const row = ${item(amount)}; row?.querySelector('button.plan-item__text')?.click()`)
    await sleep(400)
    await act(`
      window.confirm = () => true;
      [...(${item(amount)}?.querySelectorAll('.plan-card button') ?? [])].find((el) => el.textContent.trim() === 'Удалить')?.click();
    `)
    await sleep(700)
  }
  /** Живые блоки «Статьи» за сегодня: заметка, минуты и чьи они — «note», «work». */
  const blocks = async () =>
    JSON.parse(
      (await run(`new Promise((done, fail) => {
        const request = indexedDB.open('deluvremya')
        request.onerror = () => fail(request.error)
        request.onsuccess = () => {
          const all = request.result.transaction('time').objectStore('time').getAll()
          all.onsuccess = () => {
            request.result.close()
            done(JSON.stringify(all.result
              .filter((each) => !each.deleted && each.date === ${JSON.stringify(localDay(0))} && (each.note ?? '').startsWith('Статья, '))
              .map((each) => ({
                note: each.note.replace(/\\s/g, ' '),
                minutes: each.minutes,
                of: (each.refs ?? []).map((ref) => ref.split(':')[0]).filter((kind) => kind !== 'workKind').sort().join('+'),
              }))))
          }
          all.onerror = () => fail(all.error)
        }
      })`)) ?? '[]',
    )
  const show = (list) => list.map(({ note, minutes, of }) => `${note} ${minutes} мин (${of})`).join('; ') || 'блоков нет'
  const only = (list, minutes, of) => list.length === 1 && list[0].minutes === minutes && list[0].of === of

  // ─ Сначала план: оценка в учёте, потом — запись о работе с точными минутами.
  await planWork('50')
  await tick('50')
  await waitFor(`document.querySelector('.done-time select')`, 5000)
  await run(`(() => {
    const select = document.querySelector('.done-time select')
    const option = [...(select?.options ?? [])].find((each) => each.textContent.trim() === 'Прогулка')
    if (!option) return
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, option.value)
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })()`)
  await sleep(400)
  await press('Записать')
  const estimated = await blocks()
  const estimate = estimated[0]?.minutes ?? 0
  const asked = await saveWork('52', '90')
  const untouched = await blocks()
  check(
    'дело плана уже в учёте, внесли ту же работу — «Та же работа?», само ничего не меняется, объём другой — Р-129',
    only(estimated, estimate, 'note') &&
      estimate !== 90 &&
      only(untouched, estimate, 'note') &&
      has(asked, 'Из плана уже записано: Статья, 50 знаков') &&
      has(asked, 'Та же работа?') &&
      has(asked, 'Та же — исправить на 1 ч 30 мин') &&
      has(asked, 'Другая — записать 1 ч 30 мин') &&
      has(asked, 'Не надо') &&
      !has(asked, 'в прошлый раз'),
    `${asked}; ${show(untouched)}`,
  )

  await press('Та же')
  const same = await blocks()
  const joinedLine = await offer()
  await press('Отменить')
  const undone = await blocks()
  const askedAgain = await offer()
  await press('Та же')
  const again = await blocks()
  check(
    '«Та же» — блок один, минуты из записи; «Отменить» возвращает прежние, а не удаляет — Р-129',
    only(same, 90, 'note+work') &&
      has(joinedLine, 'вместе с делом из плана') &&
      only(undone, estimate, 'note') &&
      has(askedAgain, 'Та же работа?') &&
      only(again, 90, 'note+work'),
    `${show(same)} → ${show(undone)} → ${show(again)}; ${joinedLine}`,
  )

  // ─ Галочку сняли: «Убрать» отвязывает дело, время остаётся у записи о работе.
  await go('/')
  const kept = await tick('50')
  await press('Убрать')
  const released = await blocks()
  const unlinked = await offer()
  await press('Отменить')
  const relinked = await blocks()
  await press('Убрать')
  await go('/time')
  await unfold('Блоки дня')
  const inDay = await run(`[...document.querySelectorAll('.tblock__note')].filter((el) => el.textContent.startsWith('Статья, ')).length`)
  const left = await blocks()
  check(
    'снята галочка у дела: «Убрать» оставляет общий блок в дне, «Отменить» возвращает связь — Р-129',
    has(kept, 'это время и записи о работе') &&
      only(released, 90, 'work') &&
      has(unlinked, 'время осталось у записи о работе') &&
      only(relinked, 90, 'note+work') &&
      only(left, 90, 'work') &&
      inDay === 1,
    `${kept} → ${unlinked}; ${show(released)} → ${show(relinked)} → ${show(left)}; в «Блоках дня» ${inDay}`,
  )
  await go('/')
  await removeDeal('50')

  // ─ Сначала «Продуктивность»: дело узнаёт её блок, минуты остаются точными.
  const known = await saveWork('53', '80')
  await press('Записать')
  await planWork('54')
  const underDeal = await tick('54')
  await press('Та же')
  const second = (await blocks()).filter(({ note }) => note !== 'Статья, 50 знаков')
  check(
    'сначала запись о работе, потом галочка: тот же вопрос под делом, «Та же» — блок один, минуты записи — Р-129',
    has(known, 'Записать 1 ч 20 мин в «Прогулка»') &&
      has(underDeal, 'Из «Продуктивности» уже записано: Статья, 53 знаков — 1 ч 20 мин') &&
      !has(underDeal, 'исправить') &&
      only(second, 80, 'note+work'),
    `${underDeal}; ${show(second)}`,
  )

  // ─ «Отменить» у дела снимает только его ссылку; «Другая» — второй блок.
  await press('Отменить')
  const without = (await blocks()).filter(({ note }) => note !== 'Статья, 50 знаков')
  await press('Другая')
  const both = (await blocks()).filter(({ note }) => note !== 'Статья, 50 знаков')
  await press('Отменить')
  const dropped = (await blocks()).filter(({ note }) => note !== 'Статья, 50 знаков')
  check(
    '«Отменить» у дела оставляет блок записи; «Другая» пишет второй, и он убирается целиком — Р-129',
    only(without, 80, 'work') && both.length === 2 && both.some(({ of }) => of === 'note') && only(dropped, 80, 'work'),
    `${show(without)} → ${show(both)} → ${show(dropped)}`,
  )
  await removeDeal('54')

  // Уборка: у обоих блоков осталась одна ссылка — «Отменить» под записью их убирает.
  await go('/productivity')
  for (const amount of ['52', '53']) {
    await act(`const row = [...document.querySelectorAll('button.work-entry')].find((el) => el.textContent.replace(/\\s/g, ' ').includes('${amount} знаков')); row?.click()`)
    await sleep(400)
    await act(`byText('button', 'Сохранить')?.click()`)
    await sleep(900)
    await press('Отменить')
  }
  const cleaned = await blocks()
  check('ссылка одна — «Отменить» под записью убирает блок целиком — Р-129', cleaned.length === 0, show(cleaned))

  // ─ Вчера — та же «Статья», но другой объём: категория помнится, чужое время — нигде (Р-153).
  await planWork('55')
  const memory = JSON.parse(await run(`new Promise((done, fail) => {
    const request = indexedDB.open('deluvremya')
    request.onerror = () => fail(request.error)
    request.onsuccess = () => {
      const tx = request.result.transaction(['notes', 'categories'])
      const found = {}
      tx.objectStore('notes').getAll().onsuccess = ({ target }) => {
        const deal = target.result.find((each) => !each.deleted && each.text.replace(/\\s/g, ' ') === 'Статья, 55 знаков')
        found.kind = (deal?.refs ?? []).find((ref) => ref.startsWith('workKind:'))
      }
      tx.objectStore('categories').getAll().onsuccess = ({ target }) => {
        found.category = target.result.find((each) => !each.deleted && each.name === 'Прогулка')?.id
      }
      tx.oncomplete = () => { request.result.close(); done(JSON.stringify(found)) }
      tx.onerror = () => fail(tx.error)
    }
  })`))
  const yesterday = {
    id: 'same-past', updatedAt: '2026-01-15T10:00:00.000Z', date: localDay(-1), categoryId: memory.category, minutes: 7,
    note: 'Статья, 900 знаков', refs: ['note:same-past-deal', memory.kind],
  }
  await leaving.put({ time: [yesterday] })
  await go('/')
  await waitFor(item('55'), 5000)
  const toggleCard = async () => {
    await act(`const row = ${item('55')}; row?.querySelector('button.plan-item__text')?.click()`)
    await sleep(700)
  }
  await toggleCard()
  const card = JSON.parse(await run(`JSON.stringify({
    open: Boolean(${item('55')}?.querySelector('.plan-card [aria-label="Оценка"]')),
    hint: ${item('55')}?.querySelector('.previous-time')?.textContent ?? '',
  })`))
  await toggleCard()
  const otherAmount = await tick('55')
  check(
    'вчера тот же вид работы, но другой объём: в карточке «в прошлый раз» нет, после галочки категория известна, а кнопки прошлого раза нет — Р-153',
    memory.kind !== undefined && memory.category !== undefined && card.open && card.hint === '' &&
      /Записать .+ в «Прогулка»/.test(otherAmount) && !has(otherAmount, 'в прошлый раз') && !has(otherAmount, 'в какую категорию'),
    `карточка ${JSON.stringify(card)}; ${otherAmount}`,
  )

  // Оценку стёрли — чужих минут не подставляет: категория стоит, минуты — её кнопками; снятый выбор сам не возвращается.
  await tick('55')
  await toggleCard()
  await act(`byText('.plan-card button', 'Без оценки')?.click()`)
  await sleep(700)
  await toggleCard()
  await tick('55')
  const choice = async () =>
    JSON.parse(await run(`(() => {
      const select = document.querySelector('.done-time select')
      return JSON.stringify({
        category: select?.selectedOptions[0]?.textContent.trim() ?? '',
        presets: [...document.querySelectorAll('.done-time .preset')].map((el) => el.textContent.replace(/\\s/g, ' ').trim()),
      })
    })()`))
  const ready = await choice()
  await run(`(() => {
    const select = document.querySelector('.done-time select')
    if (!select) return
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, '')
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })()`)
  await sleep(400)
  const cleared = await choice()
  check(
    'оценки нет, прошлый раз — другого объёма: категория подставлена, минуты — её кнопками, а не чужие; «не выбрана» остаётся — Р-153',
    ready.category === 'Прогулка' && ready.presets.includes('+30') && !ready.presets.some((text) => has(text, '7 мин')) &&
      cleared.category === 'не выбрана' && cleared.presets.length === 0,
    `${JSON.stringify(ready)} → ${JSON.stringify(cleared)}`,
  )
  await removeDeal('55')
  await leaving.put({ time: [{ ...yesterday, deleted: true }] })
}

/**
 * Особые дни на экране (Р-91): кнопка «Особый день» на «Учёте» и форма
 * с показанным днём по умолчанию; пересечение и «по» раньше «с» не
 * сохраняются — с причиной; плашка в дни периода на «Учёте» и на
 * «Сегодня»; тап по плашке — правка и «Убрать». В конце период убран:
 * сценарии после этого видят «Сегодня» без плашки.
 */
async function specialsScenario() {
  const today = localDay(0)
  const plate = () => run(`document.querySelector('.special')?.innerText.replace(/\\s+/g, ' ') ?? ''`)
  const fields = () =>
    run(`['special-from', 'special-to'].map((name) => document.querySelector('input[name=' + name + ']')?.value ?? '-').join(' ')`)

  await go('/time')
  await act(`byText('button', 'Особый день')?.click()`)
  await sleep(400)
  const defaults = await fields()
  await act(`
    set(document.querySelector('input[name=special-title]'), 'Сплав по реке');
    set(document.querySelector('input[name=special-to]'), ${JSON.stringify(localDay(1))});
  `)
  await sleep(200)
  await act(`byText('button', 'Отметить')?.click()`)
  await sleep(700)
  const marked = await plate()
  const markedScreen = await screen()
  check(
    'особый день: кнопка на «Учёте», форма с показанным днём; после записи — плашка с названием и датами — Р-91',
    defaults === `${today} ${today}` &&
      has(marked, 'Сплав по реке') &&
      has(marked, '2 дня') &&
      !(await act(`return Boolean(byText('button', 'Особый день'))`)) &&
      has(markedScreen, 'Отмечено: «Сплав по реке»'),
    `поля ${defaults}; плашка «${marked}»`,
  )

  await go(`/time?day=${localDay(-3)}`)
  await act(`byText('button', 'Особый день')?.click()`)
  await sleep(400)
  await act(`set(document.querySelector('input[name=special-to]'), ${JSON.stringify(today)})`)
  await sleep(200)
  await act(`byText('button', 'Отметить')?.click()`)
  await sleep(500)
  const overlap = await run(`document.querySelector('.special-day .error')?.innerText ?? ''`)
  await act(`set(document.querySelector('input[name=special-to]'), ${JSON.stringify(localDay(-4))})`)
  await sleep(200)
  await act(`byText('button', 'Отметить')?.click()`)
  await sleep(500)
  const order = await run(`document.querySelector('.special-day .error')?.innerText ?? ''`)
  await act(`byText('button', 'Отмена')?.click()`)
  await sleep(400)
  check(
    'пересечение и «по» раньше «с» не сохраняются: причина словами, другой период назван — Р-91',
    has(overlap, 'Задевает другой период: «Сплав по реке»') && has(order, 'раньше') && (await plate()) === '',
    `${overlap} | ${order}`,
  )

  await go('/')
  const todayPlate = await run(`document.querySelector('.special')?.getAttribute('href') ?? ''`)
  const todayText = await plate()
  check(
    'на «Сегодня» — та же плашка, тап ведёт на «Учёт»; кнопки отметки нет — Р-91',
    has(todayText, 'Сплав по реке') &&
      todayPlate === '#/time' &&
      !(await act(`return Boolean(byText('button', 'Особый день'))`)),
    `${todayText}; ${todayPlate}`,
  )

  await go('/time')
  await act(`document.querySelector('button.special')?.click()`)
  await sleep(400)
  const editing = await fields()
  await act(`byText('button', 'Убрать')?.click()`)
  await sleep(700)
  const removedScreen = await screen()
  const removedPlate = await plate()
  // «Отменить» возвращает период (Р-109); затем он убирается снова — сценарий
  // кончается без периода.
  await act(`byText('button', 'Отменить')?.click()`)
  await sleep(700)
  const restoredPlate = await plate()
  check(
    'после «Убрать» у особого дня — «Отменить», оно возвращает период — Р-109',
    has(removedScreen, 'Отменить') && has(restoredPlate, 'Сплав по реке'),
    `«${restoredPlate}»`,
  )
  await act(`document.querySelector('button.special')?.click()`)
  await sleep(400)
  await act(`byText('button', 'Убрать')?.click()`)
  await sleep(700)
  await go('/')
  const todayAfter = await plate()
  check(
    'тап по плашке — правка с датами периода; «Убрать» снимает плашку на «Учёте» и «Сегодня» — Р-91',
    editing === `${today} ${localDay(1)}` &&
      has(removedScreen, 'Убрано: «Сплав по реке»') &&
      removedPlate === '' &&
      todayAfter === '',
    `поля ${editing}; после — «${removedPlate}», «${todayAfter}»`,
  )
}

/**
 * «По дням недели» без особых дней (Р-110, Р-111): свои блоки — импортом
 * в 2023 год, куда остальной сценарий не попадает: «Бассейн» по вторникам
 * всех восьми недель окна обзора недели 20 марта, «Сплав» — в два из них.
 * Без особых дней — «8 из 8 вт»; период 6–19 марта задевает два вторника —
 * «6 из 6 вт», окно то же, особые дни названы числом. В конце период убран.
 */
async function weekdaysScenario() {
  const week = '/review?week=2023-03-20'
  const tuesdays = ['2023-01-31', '2023-02-07', '2023-02-14', '2023-02-21', '2023-02-28', '2023-03-07', '2023-03-14', '2023-03-21']
  const block = () =>
    run(`[...document.querySelectorAll('h2')].find((el) => el.textContent.trim() === 'По дням недели')?.closest('section')?.innerText ?? ''`)

  const file = JSON.stringify({
    format: 'deluvremya-import',
    version: 1,
    time: [
      ...tuesdays.map((date) => ({ date, category: 'Бассейн', minutes: 60 })),
      { date: '2023-03-07', category: 'Сплав', minutes: 300 },
      { date: '2023-03-14', category: 'Сплав', minutes: 300 },
    ],
  })
  await go('/settings')
  await unfold('Экспорт и импорт')
  await unfold('Импорт записей')
  await act(`
    set(document.querySelector('.import__text'), ${JSON.stringify(file)});
    byText('button', 'Разобрать')?.click();
  `)
  await sleep(700)
  await act(`startsWith('button', 'Загрузить')?.click()`)
  await sleep(1000)
  const imported = await screen()

  await go(week)
  const plain = await block()

  // ─ Особый период 6–19 марта: два вторника окна внутри.
  await go('/time?day=2023-03-06')
  await act(`byText('button', 'Особый день')?.click()`)
  await sleep(400)
  await act(`
    set(document.querySelector('input[name=special-title]'), 'Поход в горы');
    set(document.querySelector('input[name=special-to]'), '2023-03-19');
  `)
  await sleep(200)
  await act(`byText('button', 'Отметить')?.click()`)
  await sleep(700)

  await go(week)
  const special = await block()
  check(
    '«По дням недели»: дни особого периода не считаются — ни дни учёта, ни категории; окно то же, особые дни названы числом — Р-111',
    has(imported, 'Загружено') &&
      has(plain, 'вт: Бассейн — в среднем 1 ч, 8 из 8 вт') &&
      !has(plain, 'особые дни не считаются —') &&
      has(special, 'вт: Бассейн — в среднем 1 ч, 6 из 6 вт') &&
      has(special, 'особые дни не считаются — 14') &&
      has(special, 'Фоновое и особые дни не считаются') &&
      !has(special, 'Сплав'),
    `до «${line(plain, 'вт:')}»; с периодом «${line(special, 'вт:')}», «${line(special, 'особые дни')}»`,
  )

  // Период убирается: сценарии после этого его не видят.
  await go('/time?day=2023-03-06')
  await act(`document.querySelector('button.special')?.click()`)
  await sleep(400)
  await act(`byText('button', 'Убрать')?.click()`)
  await sleep(700)
}

/**
 * Черновик дня (Р-120): свои блоки — импортом в 2022 год, куда остальной
 * сценарий не попадает: неделя 10–16 мая, черновик — у 17-го. Работа в шести
 * днях из семи, готовка в пяти, поход в трёх — его черновик не предлагает.
 * «Записать все» двойным касанием пишет два блока, «Отменить» снимает оба;
 * поправленный рукой блок из доли черновика уходит, и «Отменить» его не
 * снимает (Р-125) — у 17-го и 18-го. У 12-го дней для учёбы мало — вместо
 * черновика строка «пока N», у 2 июня — причина: учёт только по черновику.
 */
async function draftScenario() {
  const day = (n) => `2022-05-${n}`
  const file = JSON.stringify({
    format: 'deluvremya-import',
    version: 1,
    time: [
      ...[10, 11, 12, 13, 14, 15].map((n) => ({ date: day(n), category: 'Смена', minutes: 420 })),
      ...[12, 13, 14, 15, 16].map((n) => ({ date: day(n), category: 'Готовка', minutes: 40 })),
      ...[10, 11, 12].map((n) => ({ date: day(n), category: 'Поход', minutes: 60 })),
    ],
  })
  await go('/settings')
  await unfold('Экспорт и импорт')
  await unfold('Импорт записей')
  await act(`
    set(document.querySelector('.import__text'), ${JSON.stringify(file)});
    byText('button', 'Разобрать')?.click();
  `)
  await sleep(700)
  await act(`startsWith('button', 'Загрузить')?.click()`)
  await sleep(1000)

  const rows = () =>
    run(`[...document.querySelectorAll('.draft button')].map((el) => el.innerText.replace(/\\s+/g, ' ').trim()).join(' | ')`)
  const lead = () => run(`document.querySelector('.day-sum .lead')?.innerText ?? ''`)

  await go(`/time?day=${day(12)}`)
  const waiting = await screen()
  await go(`/time?day=${day(17)}`)
  const offered = await rows()
  const before = await lead()
  check(
    'черновик дня: обычные занятия с минутами и основанием, редкого нет; дней мало — «пока N» — Р-120',
    has(waiting, 'Черновик появится после 3 дней учёта, пока 2') &&
      offered === 'Смена 7 ч — в 6 из 7 дней | Готовка 40 мин — в 5 из 7 дней | Записать все: 2 занятия, 7 ч 40 мин' &&
      has(before, 'За день ничего не учтено'),
    `«${line(waiting, 'Черновик появится')}»; ${offered}; «${before}»`,
  )

  await act(`const all = startsWith('.draft button', 'Записать все'); all?.click(); all?.click()`)
  await sleep(1000)
  const written = await lead()
  const writtenScreen = await screen()
  const left = await rows()
  await act(`byText('.draft__done button', 'Отменить')?.click()`)
  await sleep(1000)
  const undone = await lead()
  const again = await rows()
  check(
    '«Записать все»: двойное касание — один раз, доля черновика в итоге дня; «Отменить» снимает всё записанное — Р-120',
    has(written, 'Учтено 7 ч 40 мин · 2 блока, из них по черновику — 7 ч 40 мин') &&
      has(writtenScreen, 'Записано по черновику: 2 занятия, 7 ч 40 мин') &&
      left === '' &&
      has(undone, 'За день ничего не учтено') &&
      again === offered,
    `«${written}» → «${undone}»; ${again}`,
  )

  // Одна строка — один блок; правка формой снимает метку.
  await act(`startsWith('.draft__row', 'Готовка')?.click()`)
  await sleep(1000)
  const one = await lead()
  await unfold('Блоки дня')
  await act(`document.querySelector('.tblock__main')?.click()`)
  await sleep(400)
  await act(`
    const field = [...document.querySelectorAll('input[name=block-minutes]')].at(-1);
    set(field, '50');
    field.closest('form').querySelector('button[type=submit]').click();
  `)
  await sleep(1000)
  const edited = await lead()
  const doneLine = () => run(`document.querySelector('.draft__done')?.innerText.replace(/\\s+/g, ' ').trim() ?? ''`)
  const nothingToUndo = await doneLine()
  check(
    'касание строки пишет один блок; поправлен рукой — больше не из черновика, и «Отменить» нет — Р-120, Р-125',
    has(one, 'Учтено 40 мин · 1 блок, из них по черновику — 40 мин') &&
      has(edited, 'Учтено 50 мин · 1 блок') &&
      !has(edited, 'по черновику') &&
      nothingToUndo === '',
    `«${one}» → «${edited}»; «${nothingToUndo}»`,
  )

  // Записан весь список, поправлен один: «Отменить» — только про второй.
  await go(`/time?day=${day(18)}`)
  await act(`startsWith('.draft button', 'Записать все')?.click()`)
  await sleep(1000)
  const both = await doneLine()
  await unfold('Блоки дня')
  await act(`startsWith('.tblock__main', 'Готовка')?.click()`)
  await sleep(400)
  await act(`
    const field = [...document.querySelectorAll('input[name=block-minutes]')].at(-1);
    set(field, '55');
    field.closest('form').querySelector('button[type=submit]').click();
  `)
  await sleep(1000)
  const rest = await doneLine()
  await act(`byText('.draft__done button', 'Отменить')?.click()`)
  await sleep(1000)
  const kept = await lead()
  check(
    '«Отменить» не уносит поправленное рукой, и строка над ним считает только то, что уйдёт — Р-125',
    has(both, 'Записано по черновику: 2 занятия, 7 ч 40 мин') &&
      has(rest, 'Записано: Смена, 7 ч') &&
      has(kept, 'Учтено 55 мин · 1 блок') &&
      (await doneLine()) === '',
    `«${both}» → «${rest}» → «${kept}»`,
  )

  // 25-е записано целиком по черновику; за две недели до 2 июня другого учёта нет.
  await go(`/time?day=${day(25)}`)
  await act(`startsWith('.draft button', 'Записать все')?.click()`)
  await sleep(1000)
  await go('/time?day=2022-06-02')
  const reason = await screen()
  check(
    'последние дни записаны только по черновику — названа причина, а не «пока 0» — Р-125',
    has(reason, 'учится он на том, что записано не из него') && !has(reason, 'учёта, пока'),
    `«${line(reason, 'не из него')}»`,
  )
}

/**
 * Распорядок (Р-94): блок в «Настройках», подъём и отбой с отбоем после
 * полуночи; окно на «Учёте» сегодня — новое, у вчерашнего дня — прежнее.
 * Идёт последним из сценариев с окном дня: дальше окно — уже из распорядка.
 */
async function routineScenario() {
  const fields = () =>
    run(`['routine-wake', 'routine-bed'].map((name) => document.querySelector('input[name=' + name + ']')?.value ?? '-').join(' ')`)
  const note = () => run(`[...document.querySelectorAll('p.muted')].map((el) => el.innerText).find((text) => text.startsWith('Окно дня')) ?? ''`)

  const since = () => run(`document.querySelector('input[name=routine-since]')?.value ?? '-'`)

  await go('/settings')
  const folded = await screen()
  await unfold('Распорядок')
  const defaults = await fields()
  const defaultSince = await since()
  await act(`
    set(document.querySelector('input[name=routine-wake]'), '07:30');
    set(document.querySelector('input[name=routine-bed]'), '00:30');
  `)
  await sleep(200)
  // «Сохранить» в «Настройках» не один — жмётся кнопка своей формы.
  const submit = `document.querySelector('[name=routine-wake]')?.closest('form')?.querySelector('button[type=submit]')?.click()`

  // Будущий день — отказ, ничего не пишется (Р-99); обратно — сегодня.
  await act(`set(document.querySelector('input[name=routine-since]'), ${JSON.stringify(localDay(1))})`)
  await sleep(200)
  await act(submit)
  await sleep(700)
  const refused = await screen()
  await act(`set(document.querySelector('input[name=routine-since]'), ${JSON.stringify(localDay())})`)
  await sleep(200)

  await act(submit)
  await sleep(700)
  const saved = await screen()
  check(
    'распорядок: блок в «Настройках», по умолчанию 8:00 и 0:00 с сегодня; будущий день — отказ; сохранение — с сегодня, отбой после полуночи — Р-94, Р-99',
    has(folded, 'Распорядок') &&
      has(folded, 'не задан — окно по умолчанию') &&
      defaults === '08:00 00:00' &&
      defaultSince === localDay() &&
      has(refused, 'День ещё не наступил') &&
      !has(refused, 'Сохранено') &&
      has(saved, 'Сохранено: с ') &&
      has(saved, 'окно дня — с 7:30 до 0:30 следующих суток. Дни раньше остаются со своим') &&
      has(saved, 'подъём 7:30, отбой 0:30') &&
      has(saved, 'Сегодня окно с 7:30 до 0:30 следующих суток'),
    `поля ${defaults}, с ${defaultSince}; отказ «${line(refused, 'не наступил')}»; ${line(saved, 'Сохранено')}`,
  )

  // Правка в тот же день — та же запись: в «О приложении» одна строка.
  await act(`set(document.querySelector('input[name=routine-bed]'), '23:45')`)
  await sleep(200)
  await act(submit)
  await sleep(700)
  await go('/time')
  const todayNote = await note()
  await go(`/time?day=${localDay(-1)}`)
  const yesterdayNote = await note()
  await go('/settings')
  await unfold('О приложении')
  const about = await screen()
  check(
    'окно на «Учёте»: сегодня — из распорядка, вчера — прежнее; правка в тот же день — одна запись — Р-94',
    has(todayNote, 'с 7:30 до 23:45') &&
      has(yesterdayNote, 'с 8 до 24') &&
      /^Распорядок и сон\s+1\s*$/.test(line(about, 'Распорядок и сон')),
    `сегодня «${todayNote}»; вчера «${yesterdayNote}»; ${line(about, 'Распорядок и сон')}`,
  )
}

/**
 * Отметка дня (Р-96): строка «Подъём · отбой» под итогом дня. Вчера — без
 * распорядка, окно по умолчанию; отметка меняет «неучтено», «Как обычно»
 * возвращает. Сегодня — распорядок из `routineScenario`: то же время
 * отметку не пишет. Идёт после него.
 */
async function markScenario() {
  const sleepLine = () => run(`document.querySelector('.day-sleep')?.innerText.trim() ?? ''`)
  const usual = () => run(`document.querySelector('.day-sleep--usual') !== null`)
  const fields = () =>
    run(`['mark-wake', 'mark-bed'].map((name) => document.querySelector('input[name=' + name + ']')?.value ?? '-').join(' ')`)
  const unaccounted = async () => line(await screen(), 'Неучтено')
  const tap = `document.querySelector('.day-sleep button')?.click()`
  const submit = `document.querySelector('[name=mark-wake]')?.closest('form')?.querySelector('button[type=submit]')?.click()`

  await go(`/time?day=${localDay(-1)}`)
  const before = await sleepLine()
  const beforeUsual = await usual()
  const beforeLeft = await unaccounted()
  await act(tap)
  await sleep(400)
  const opened = await fields()
  await act(`
    set(document.querySelector('input[name=mark-wake]'), '10:00');
    set(document.querySelector('input[name=mark-bed]'), '00:00');
  `)
  await sleep(200)
  await act(submit)
  await sleep(700)
  const marked = await sleepLine()
  const markedUsual = await usual()
  const markedLeft = await unaccounted()
  check(
    'отметка вчерашнего дня: строка под итогом, серым по умолчанию; «Сохранить» — обычным цветом, «неучтено» от нового окна — Р-96',
    before === 'Подъём 8:00 · отбой 0:00 · окно по умолчанию' &&
      beforeUsual === true &&
      has(beforeLeft, 'из прошедших 16 ч') &&
      opened === '08:00 00:00' &&
      marked === 'Подъём 10:00 · отбой 0:00' &&
      markedUsual === false &&
      has(markedLeft, 'из прошедших 14 ч'),
    `«${before}» → «${marked}»; поля ${opened}; «${beforeLeft}» → «${markedLeft}»`,
  )

  await act(tap)
  await sleep(400)
  await act(`byText('button', 'Как обычно')?.click()`)
  await sleep(700)
  const back = await sleepLine()
  const backLeft = await unaccounted()
  check(
    '«Как обычно» снимает отметку: день снова по умолчанию, «неучтено» — как было — Р-96',
    back === before && backLeft === beforeLeft,
    `«${back}»; «${backLeft}»`,
  )

  // Сегодня: время распорядка — отметка не пишется, строка остаётся «по распорядку».
  await go('/')
  const today = await sleepLine()
  await act(tap)
  await sleep(400)
  const todayFields = await fields()
  await act(submit)
  await sleep(700)
  const todayAfter = await sleepLine()
  const todayUsual = await usual()
  check(
    'на «Сегодня» — строка распорядка; сохранить его же время — отметки нет — Р-96',
    today === 'Подъём 7:30 · отбой 23:45 · по распорядку' &&
      todayFields === '07:30 23:45' &&
      todayAfter === today &&
      todayUsual === true,
    `«${today}» → «${todayAfter}»; поля ${todayFields}`,
  )
}

/**
 * Распорядок задним числом (Р-99): «С какого дня» — 1 июля 2024; неделя
 * 29 июля — 4 августа, где «от всего» было «Суток в счёте нет», считается
 * по нему — 7 суток. Сегодняшний распорядок из `routineScenario` позже —
 * строка после сохранения говорит, что новый действует до него. Идёт после
 * `markScenario`: прошлая дата сдвигает окно вчерашнего дня, на которое
 * опирается проверка отметок.
 */
async function routineSinceScenario() {
  const week = '/review?week=2024-07-29'

  await go(week)
  await sharesMode('от всего')
  const before = await sharesProbe()

  await go('/settings')
  await unfold('Распорядок')
  await act(`
    set(document.querySelector('input[name=routine-wake]'), '09:00');
    set(document.querySelector('input[name=routine-bed]'), '23:00');
    set(document.querySelector('input[name=routine-since]'), '2024-07-01');
  `)
  await sleep(200)
  await act(`document.querySelector('[name=routine-wake]')?.closest('form')?.querySelector('button[type=submit]')?.click()`)
  await sleep(700)
  const saved = await screen()

  await go(week)
  const after = await sharesProbe()
  check(
    'распорядок с прошлой даты: «Сохранено» с днём и до следующего распорядка; в «Долях» «от всего» неделя — 7 суток в счёте — Р-99',
    has(before.basis, 'Суток в счёте нет') &&
      has(before.basis, 'до распорядка — 7 дней') &&
      has(saved, 'Сохранено: с 1 июля 2024 окно дня — с 9 до 23. Действует с 1 июля 2024 до ') &&
      has(saved, '; дальше — распорядок с ') &&
      after.mode === 'от всего' &&
      after.head === '· от 7 суток' &&
      after.basis === '7 суток — 168 ч; сон: отмечено 0, по распорядку 7' &&
      after.rows.length === 3 &&
      has(after.rows[1] ?? '', 'Неучтено') &&
      has(after.rows[2] ?? '', 'Сон'),
    `до «${before.basis}»; ${line(saved, 'Сохранено')}; после ${JSON.stringify(after)}`,
  )
  await sharesMode('от учтённого')
}

/** Приёмы сценариев ухода с набранным (Р-132): `leaveScenario` и `leaveMoreScenario`. */
const leaving = (() => {
  const DIALOG = `document.querySelector('dialog.leave[open]')`
  const AWAY = '#/help'
  const value = (field) => run(`document.querySelector(${JSON.stringify(field)})?.value ?? null`)
  const hash = () => run('location.hash')
  const press = async (selector, label) => {
    await act(`byText(${JSON.stringify(selector)}, ${JSON.stringify(label)})?.click()`)
    await sleep(400)
  }
  const label = async (name) => {
    await act(`document.querySelector(${JSON.stringify(`[aria-label="${name}"]`)})?.click()`)
    await sleep(400)
  }
  const type = async (field, text) => {
    await waitFor(`document.querySelector(${JSON.stringify(field)})`, 5000)
    await act(`set(document.querySelector(${JSON.stringify(field)}), ${JSON.stringify(text)})`)
    await sleep(300)
  }
  const submit = async (field) => {
    await act(`document.querySelector(${JSON.stringify(field)})?.closest('form')?.querySelector('[type=submit]')?.click()`)
    await sleep(900)
  }
  const back = () => run('history.back()')
  const asked = () => waitFor(DIALOG, 3000)
  /** Вопроса нет: ждать нечего, экран должен постоять. */
  const quiet = async () => {
    await sleep(500)
    return (await run(`${DIALOG} === null`)) === true
  }
  const answer = async (text) => {
    await press('dialog.leave button', text)
    await waitFor(`!${DIALOG}`, 3000)
    await sleep(400)
  }
  const stay = () => answer('Остаться')
  const leave = () => answer('Уйти без сохранения')

  /** Свои записи — прямо в базу: `{ хранилище: [запись, …] }`; экран читает их заново. */
  const put = async (stores) => {
    await run(`new Promise((done, fail) => {
      const stores = ${JSON.stringify(stores)}
      const request = indexedDB.open('deluvremya')
      request.onerror = () => fail(request.error)
      request.onsuccess = () => {
        const tx = request.result.transaction(Object.keys(stores), 'readwrite')
        for (const [name, rows] of Object.entries(stores)) for (const row of rows) tx.objectStore(name).put(row)
        tx.oncomplete = () => { request.result.close(); done(true) }
        tx.onerror = () => fail(tx.error)
      }
    })`)
    await reload()
  }
  const stored = async (store, id) =>
    JSON.parse(await run(`new Promise((done, fail) => {
      const request = indexedDB.open('deluvremya')
      request.onerror = () => fail(request.error)
      request.onsuccess = () => {
        const found = request.result.transaction(${JSON.stringify(store)}).objectStore(${JSON.stringify(store)}).get(${JSON.stringify(id)})
        found.onsuccess = () => { request.result.close(); done(JSON.stringify(found.result ?? {})) }
        found.onerror = () => fail(found.error)
      }
    })`))

  /** Каждая форма: открыть, набрать, «Назад» — вопрос; «Остаться», записать, «Назад» — ушли молча. */
  const checkForms = async (forms) => {
    for (const form of forms) {
      await go(AWAY.slice(1))
      await go(form.at)
      await form.open()
      await type(form.field, form.text)
      await back()
      const question = await asked()
      await stay()
      const kept = await value(form.field)
      const place = await hash()
      await (form.save ?? (() => submit(form.field)))()
      await sleep(900)
      await back()
      const left = await waitFor(`location.hash === ${JSON.stringify(AWAY)}`, 5000)
      const silent = await quiet()
      check(
        `${form.name}: «Назад» спрашивает, «Остаться» — всё на месте, после записи уходит без вопроса — Р-132`,
        question && kept === form.text && place === `#${form.at}` && left && silent,
        `вопрос ${question}; в поле «${kept}»; адрес ${place}; после записи ушли ${left}, без вопроса ${silent}`,
      )
    }
  }

  return { AWAY, value, hash, press, label, type, submit, back, asked, quiet, stay, leave, put, stored, checkForms }
})()

/**
 * Набранное не пропадает молча (Р-132): у каждой формы «Назад» спрашивает,
 * «Остаться» оставляет набранное и адрес, после записи вопроса нет. Новая форма
 * с набором — новая строка в `checkForms`: другого сторожа у забытого `useUnsaved` нет.
 * Дальше — карточки в списках, «Поделиться» и свёртка блока. Записи — свои.
 * Здесь — «Сегодня», «Заметки» и замысел; остальные экраны — `leaveMoreScenario`.
 */
async function leaveScenario() {
  const { value, hash, press, label, type, submit, back, asked, quiet, stay, leave } = leaving
  const at = new Date().toISOString()
  const note = (id, text, more = {}) => ({
    id: `leave-${id}`, updatedAt: at, text, kind: 'task', capturedOn: localDay(), plannedFor: null, status: 'open', ...more,
  })
  const records = [
    note('note', 'Уход: заметка'),
    note('near', 'Уход: соседка'),
    note('rule', 'Уход: правило'),
    note('item', 'Уход: пункт', { plannedFor: localDay(), order: 1 }),
    note('beside', 'Уход: сосед', { plannedFor: localDay(), order: 2 }),
    note('goal', 'Уход: замысел', { kind: 'goal' }),
    note('repeat', 'Уход: повтор', { repeat: { from: localDay(1), every: 'days', step: 2 } }),
    note('list', 'Уход: список', { kind: 'goal', list: true, status: 'dropped' }),
    note('listed', 'Уход: в списке', { refs: ['list:leave-list'] }),
  ]
  await leaving.put({ notes: records })

  const row = (text) =>
    `[...document.querySelectorAll('button.plan-item__text, button.note__main')].find((el) => el.textContent.trim() === ${JSON.stringify(text)})`
  const tap = async (text) => {
    await waitFor(row(text), 5000)
    await act(`const found = ${row(text)}; found?.click()`)
    await sleep(400)
  }
  const stored = (id) => leaving.stored('notes', `leave-${id}`)

  // ─ Каждая форма: открыть, набрать, «Назад».
  const saveText = (selector) => () => press(selector, 'Сохранить текст')
  await leaving.checkForms([
    { name: 'запись', at: '/inbox', open: async () => {}, field: 'textarea[name=text]', text: 'Уход: мысль' },
    {
      name: 'карточка записи', at: '/inbox', open: () => tap('Уход: заметка'),
      field: 'textarea[name=note-text]', text: 'Уход: заметка дополнена', save: saveText('.note__card button'),
    },
    { name: '«Добавить в план»', at: '/', open: async () => {}, field: 'input[name=plan-text]', text: 'Уход: добавлено' },
    { name: '«Записать» на «Сегодня»', at: '/', open: async () => {}, field: 'input[name=quick-text]', text: 'Уход: на ходу' },
    {
      name: 'дело на день во «Впереди»', at: '/',
      open: async () => {
        await unfold('Впереди')
        await act(`document.querySelectorAll('.ahead__day')[1]?.querySelector('.icon-btn')?.click()`)
      },
      field: 'input[name=ahead-text]', text: 'Уход: на день',
    },
    {
      name: 'дело на будущем дне', at: `/?day=${localDay(40)}`, open: async () => {},
      field: 'input[name=ahead-text]', text: 'Уход: на будущем дне',
    },
    {
      name: 'название шаблона', at: '/', open: () => unfold('Шаблоны'),
      field: 'input[name=template-new]', text: 'Уход: шаблон',
    },
    {
      name: 'карточка пункта', at: '/', open: () => tap('Уход: пункт'),
      field: 'textarea[name=plan-note-text]', text: 'Уход: пункт дополнен', save: saveText('.plan-card button'),
    },
    {
      name: 'правило повтора', at: '/inbox',
      open: async () => {
        await unfold('Повторы')
        await tap('Уход: повтор')
        await press('.note__card button', 'Изменить')
      },
      field: 'input[name=repeat-step]', text: '3',
    },
    {
      name: 'карточка повтора', at: '/inbox',
      open: async () => {
        await unfold('Повторы')
        await tap('Уход: повтор')
      },
      field: 'textarea[name=repeat-text]', text: 'Уход: повтор дополнен', save: saveText('.note__card button'),
    },
    {
      name: 'мысль к замыслу', at: '/goal/leave-goal', open: () => press('button', 'Добавить мысль'),
      field: 'textarea[name=goal-thought]', text: 'Уход: к замыслу',
    },
    {
      name: '«Новое дело» замысла', at: '/goal/leave-goal', open: async () => {},
      field: 'input[name=goal-task]', text: 'Уход: дело замысла',
    },
    {
      name: 'правка замысла', at: '/goal/leave-goal', open: () => press('button', 'Править'),
      field: 'textarea[name=goal-text]', text: 'Уход: замысел дополнен', save: saveText('button'),
    },
    {
      name: 'поле списка', at: '/list/leave-list', open: async () => {},
      field: 'textarea[name=list-text]', text: 'Уход: соль, Уход: хлеб',
    },
    {
      name: 'название списка', at: '/list/leave-list', open: () => press('button', 'Править'),
      field: 'input[name=list-title]', text: 'Уход: список переименован',
    },
    {
      name: 'карточка пункта списка', at: '/list/leave-list', open: () => tap('Уход: в списке'),
      field: 'textarea[name=note-text]', text: 'Уход: в списке дополнено', save: saveText('.note__card button'),
    },
  ])

  // ─ Отвергнутая оценка остаётся в поле — и считается набранной.
  await go('/')
  await tap('Уход: пункт дополнен')
  await type('input[name=plan-estimate]', '0')
  await submit('input[name=plan-estimate]')
  await back()
  const refusedAsked = await asked()
  await stay()
  const refusedKept = await value('input[name=plan-estimate]')
  await type('input[name=plan-estimate]', '')
  check('отвергнутая оценка — тоже набранное: «Назад» спрашивает — Р-132', refusedAsked && refusedKept === '0', `в поле «${refusedKept}»`)

  // ─ Соседняя строка: «Остаться» — карточка на месте, «Уйти» — открыта соседняя.
  await type('textarea[name=plan-note-text]', 'набрано в пункте')
  await tap('Уход: сосед')
  const nearAsked = await asked()
  await stay()
  const nearKept = await value('textarea[name=plan-note-text]')
  await tap('Уход: сосед')
  await asked()
  await leave()
  const nearOpened = await value('textarea[name=plan-note-text]')
  check(
    'соседняя строка при набранной карточке: вопрос; «Остаться» — текст на месте, «Уйти» — открыта соседняя — Р-132',
    nearAsked && nearKept === 'набрано в пункте' && nearOpened === 'Уход: сосед',
    `«${nearKept}» → «${nearOpened}»`,
  )

  // ─ ☆: спросить до записи.
  await type('textarea[name=plan-note-text]', 'набрано у соседа')
  await label('Сделать главным: Уход: сосед')
  const starAsked = await asked()
  const starEarly = (await stored('beside')).main === true
  await stay()
  const starKept = await value('textarea[name=plan-note-text]')
  await label('Сделать главным: Уход: сосед')
  await asked()
  await leave()
  await sleep(500)
  const starred = await stored('beside')
  check(
    '☆ при набранном тексте: вопрос до записи; «Уйти» — главное выбрано, текст прежний — Р-132',
    starAsked && !starEarly && starKept === 'набрано у соседа' && starred.main === true && starred.text === 'Уход: сосед',
    `записано до ответа: ${starEarly}; после — главное ${starred.main}, «${starred.text}»`,
  )

  // ─ Галочка и ↷: своя набранная карточка — вопрос, чужая — нет.
  await tap('Уход: сосед')
  await type('textarea[name=plan-note-text]', 'набрано у соседа')
  await label('Сделано: Уход: добавлено')
  const strangerSilent = await quiet()
  await label('Сделано: Уход: сосед')
  const doneAsked = await asked()
  await stay()
  await label('Перенести: Уход: сосед')
  await press('.plan-move button', 'На завтра')
  const moveAsked = await asked()
  await stay()
  const untouched = await stored('beside')
  check(
    'галочка и перенос спрашивают у своей набранной карточки, у чужой строки — нет; до ответа не записано — Р-132',
    strangerSilent && doneAsked && moveAsked && untouched.status === 'open' && untouched.plannedFor === localDay(),
    `чужая без вопроса ${strangerSilent}; галочка ${doneAsked}; перенос ${moveAsked}; ${untouched.status}, ${untouched.plannedFor}`,
  )
  await type('textarea[name=plan-note-text]', 'Уход: сосед')

  // ─ «Впереди»: «+» у другого дня и свёртка блока заголовком.
  await unfold('Впереди')
  const plus = (index) => act(`document.querySelectorAll('.ahead__day')[${index}]?.querySelector('.icon-btn')?.click()`)
  const head = (title) => press('.fold__btn', title)
  await plus(2)
  await type('input[name=ahead-text]', 'набрано на день')
  await plus(3)
  const plusAsked = await asked()
  await stay()
  await head('Впереди')
  const aheadAsked = await asked()
  await stay()
  const aheadKept = await value('input[name=ahead-text]')
  await type('input[name=ahead-text]', '')
  await tap('Уход: на день')
  await act(`set(document.querySelector('.ahead__day textarea[name=plan-note-text]'), 'набрано впереди')`)
  await sleep(300)
  await head('Впереди')
  const cardAsked = await asked()
  await leave()
  check(
    '«Впереди»: «+» у другого дня и заголовок блока спрашивают — о поле и о карточке внутри — Р-132',
    plusAsked && aheadAsked && aheadKept === 'набрано на день' && cardAsked,
    `«+» ${plusAsked}; заголовок ${aheadAsked}, в поле «${aheadKept}»; о карточке ${cardAsked}`,
  )

  await go('/goal/leave-goal')
  await press('button', 'Править')
  await type('textarea[name=goal-text]', 'набрано в замысле')
  await press('button', 'Править')
  const goalAsked = await asked()
  await stay()
  const goalKept = await value('textarea[name=goal-text]')
  check('«Править» замысла с набранным: закрыть — вопрос — Р-132', goalAsked && goalKept === 'набрано в замысле', `в поле «${goalKept}»`)

  // ─ Карточка дела на экране замысла: уносящее её — вопрос до записи; правка замысла рядом ей не помеха.
  const goalTask = 'Уход: дело замысла'
  const goalTap = async () => {
    await act(`startsWith('button.plan-item__text, button.goal-next__text', ${JSON.stringify(goalTask)})?.click()`)
    await sleep(400)
  }
  await goalTap()
  const goalCalm = (await quiet()) && (await value('textarea[name=note-text]')) === goalTask
  await type('textarea[name=goal-text]', 'Уход: замысел дополнен')
  await type('textarea[name=note-text]', 'набрано в деле')
  const goalAsks = []
  const goalAsk = async (what, action) => {
    await action()
    const question = await asked()
    if (question) await stay()
    if (!question || (await value('textarea[name=note-text]')) !== 'набрано в деле') goalAsks.push(what)
  }
  await goalAsk('На сегодня', () => press('.goal-next button', 'На сегодня'))
  await goalAsk('Сделано', () => press('.note__card button', 'Сделано'))
  await goalAsk('Мысль', () => press('.note__card button', 'Мысль'))
  await goalAsk('Открепить', () => press('.note__card button', 'Открепить'))
  await goalAsk('без замысла', () => act(`
    const select = document.querySelector('select[name=note-goal]');
    set(select, '');
    select.dispatchEvent(new Event('change', { bubbles: true }));
  `))
  await goalAsk('закрыть', goalTap)
  const goalFirst = () => run(`document.querySelector('.goal-next__text')?.textContent ?? ''`)
  const goalUntouched = (await goalFirst()) === goalTask
  await press('.note__card button', 'Открепить')
  await asked()
  await leave()
  await sleep(600)
  const goalLeft = await screen()
  check(
    'карточка на экране замысла: «На сегодня», «Сделано», вид, замысел, «Открепить» и закрытие спрашивают до записи; «Уйти» — «Откреплено» — Р-132, Р-139',
    goalCalm && goalAsks.length === 0 && goalUntouched && has(goalLeft, 'Откреплено') && (await goalFirst()) === '',
    goalAsks.length === 0 ? `чистая без вопроса ${goalCalm}; ${line(goalLeft, 'Откреплено')}` : `без вопроса или без текста: ${goalAsks.join(', ')}`,
  )

  // ─ «Заметки»: мысль наверху не мешает чистым карточкам; набранная карточка — спрашивает.
  await go('/inbox')
  await type('textarea[name=text]', 'мысль наверху')
  await tap('Уход: соседка')
  const cleanSilent = await quiet()
  const cleanOpened = await value('textarea[name=note-text]')
  check(
    'набрана мысль, раскрыли чистую карточку — вопроса нет — Р-132',
    cleanSilent && cleanOpened === 'Уход: соседка',
    `без вопроса ${cleanSilent}; открыта «${cleanOpened}»`,
  )
  await type('textarea[name=text]', '')

  await type('textarea[name=note-text]', 'набрано в заметке')
  const noteAsks = []
  const noteAsk = async (what, act) => {
    await act()
    const question = await asked()
    if (question) await stay()
    if (!question || (await value('textarea[name=note-text]')) !== 'набрано в заметке') noteAsks.push(what)
  }
  await noteAsk('На сегодня', () => press('.note__card button', 'На сегодня'))
  await noteAsk('Сделано', () => press('.note__card button', 'Сделано'))
  await noteAsk('Замысел', () => press('.note__card button', 'Замысел'))
  await noteAsk('поиск', () => type('input[name=search]', 'уход'))
  await noteAsk('отбор', () => act(`startsWith('[aria-label="Отбор по виду"] button', 'Дела')?.click()`))
  const near = await stored('near')
  const search = await value('input[name=search]')
  check(
    '«Заметки»: «На сегодня», «Сделано», вид «Замысел», поиск и отбор спрашивают; до ответа ничего не записано — Р-132',
    noteAsks.length === 0 && near.plannedFor === null && near.status === 'open' && near.kind === 'task' && search === '',
    noteAsks.length === 0 ? `${near.kind}, ${near.status}, в поиске «${search}»` : `без вопроса или без текста: ${noteAsks.join(', ')}`,
  )
  // Вид «Мысль» карточку не переносит — набранный текст остаётся, и спрашивать не о чем.
  await press('.note__card button', 'Мысль')
  const kindSilent = await quiet()
  const kindKept = await value('textarea[name=note-text]')
  check('вид «Мысль» — касанием и без вопроса, набранный текст на месте — Р-30, Р-132', kindSilent && kindKept === 'набрано в заметке', `«${kindKept}»`)
  await type('textarea[name=note-text]', 'Уход: соседка')

  // ─ «Повторять»: само правило о себе не спрашивает, набранный рядом текст — спрашивает.
  await tap('Уход: правило')
  await press('.note__card button', 'Повторять')
  await press('.note__card button', 'Каждые N дней')
  await type('input[name=repeat-step]', '5')
  await type('textarea[name=note-text]', 'набрано у правила')
  await submit('input[name=repeat-step]')
  const ruleAsked = await asked()
  await stay()
  const ruleEarly = (await stored('rule')).repeat !== undefined
  await type('textarea[name=note-text]', 'Уход: правило')
  await submit('input[name=repeat-step]')
  const ruleSilent = await quiet()
  const rule = await stored('rule')
  check(
    '«Повторять»: набран ещё и текст — вопрос до записи; одно правило уходит без вопроса — Р-132',
    ruleAsked && !ruleEarly && ruleSilent && rule.repeat?.step === 5,
    `вопрос ${ruleAsked}; без текста без вопроса ${ruleSilent}; шаг ${rule.repeat?.step}`,
  )

  // ─ «Поделиться»: записали, ушли вкладкой, «Назад» — поле пустое.
  await go('/help')
  await go(`/inbox?shared=${encodeURIComponent('Уход: поделились')}`)
  await submit('textarea[name=text]')
  await sleep(600)
  await act(`document.querySelector('nav a[href="#/"]')?.click()`)
  await waitFor(`location.hash === '#/'`, 5000)
  await sleep(500)
  await back()
  await waitFor(`location.hash.startsWith('#/inbox')`, 5000)
  await sleep(500)
  const afterTab = `${await hash()} «${await captureField()}»`
  check(
    'записали пришедшее из «Поделиться», ушли вкладкой, «Назад» — поле пустое, вопроса нет — Р-132',
    (await quiet()) && afterTab === '#/inbox «»',
    afterTab,
  )

  // ─ «Поделиться» открыло приложение: до него в истории ничего, «Назад» некуда — форма закрывается.
  const url = `${APP}?text=${encodeURIComponent('Уход: не записано')}`
  await send('Page.navigate', { url: 'about:blank' })
  await waitFor(`location.href === 'about:blank'`, 5000)
  await send('Page.resetNavigationHistory')
  await probe(`location.replace(${JSON.stringify(url)})`)
  const arrived = await waitFor(`document.querySelector('textarea[name=text]')?.value === 'Уход: не записано'`)
  await sleep(500)
  await back()
  const sharedAsked = await asked()
  await probe('window.__smokeOld = true')
  await act(`byText('dialog.leave button', 'Уйти без сохранения')?.click()`)
  const reopened = await settle(`document.querySelector('textarea[name=text]')`)
  const sharedAfter = `${await hash()} «${await captureField()}»`
  const sharedSilent = await quiet()
  check(
    '«Поделиться» → «Назад» → «Уйти»: поле пустое, второй раз не спрашивает — Р-132',
    arrived && sharedAsked && reopened && sharedAfter === '#/inbox «»' && sharedSilent,
    `вопрос ${sharedAsked}; ${sharedAfter}; потом без вопроса ${sharedSilent}`,
  )
}

/**
 * То же, что `leaveScenario`, — «Учёт», «Продуктивность», обзор, шаблоны
 * и «Настройки» (Р-132): формы по одной, потом то, что закрывает карточку или
 * создаёт её заново, и случаи, где вопроса быть не должно. Записи — свои.
 */
async function leaveMoreScenario() {
  const { value, hash, press, label, type, submit, back, asked, quiet, stay, leave, stored } = leaving
  const updatedAt = new Date().toISOString()
  const [yesterday, special] = [localDay(-1), localDay(-9)]
  const category = (id, name, order) => ({ id: `leave-${id}`, updatedAt, name, order, kind: 'neutral', group: 'Уход' })
  const block = (id, more) => ({ id: `leave-${id}`, updatedAt, date: yesterday, categoryId: 'leave-quiz', minutes: 30, ...more })
  const template = (id, name, order) => ({ id: `leave-${id}`, updatedAt, name, order, items: [{ title: `${name}, пункт`, estMin: 20 }] })
  const entry = (id, amount) => ({ id: `leave-${id}`, updatedAt, date: yesterday, kindId: 'leave-kind', amount, minutes: 20 })
  await leaving.put({
    categories: [category('poker', 'Уход: покер', 900), category('quiz', 'Уход: викторина', 901)],
    presets: [
      { id: 'leave-short', updatedAt, categoryId: 'leave-poker', minutes: 10, order: 0 },
      { id: 'leave-long', updatedAt, categoryId: 'leave-poker', minutes: 90, order: 1 },
    ],
    time: [block('first', { note: 'Уход: первый' }), block('second', { minutes: 35, note: 'Уход: второй' })],
    templates: [template('one', 'Уход: первый шаблон', 900), template('two', 'Уход: второй шаблон', 901)],
    specials: [{ id: 'leave-special', updatedAt, from: special, to: special, title: 'Уход: поездка' }],
    workKinds: [{ id: 'leave-kind', updatedAt, name: 'Уход: вид', unit: 'знаков', order: 0 }],
    partners: [{ id: 'leave-partner', updatedAt, name: 'Уход: напарник' }],
    work: [entry('entry', 11), entry('entry-near', 12)],
  })

  /** Первое нажимаемое, чей текст начинается так. */
  const tap = async (selector, text) => {
    await waitFor(`[...document.querySelectorAll(${JSON.stringify(selector)})].some((el) => el.textContent.trim().startsWith(${JSON.stringify(text)}))`, 5000)
    await act(`startsWith(${JSON.stringify(selector)}, ${JSON.stringify(text)})?.click()`)
    await sleep(400)
  }
  const choose = async (field, option) => {
    await act(`
      const select = document.querySelector(${JSON.stringify(field)});
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, ${JSON.stringify(option)});
      select.dispatchEvent(new Event('change', { bubbles: true }));
    `)
    await sleep(300)
  }
  const openCategory = (name) => () => tap('button.cat__name', name)
  const PAST = `/time?day=${yesterday}`
  const openBlock = async (text) => {
    await unfold('Блоки дня')
    await act(`
      const note = [...document.querySelectorAll('.tblock__note')].find((el) => el.textContent.trim() === ${JSON.stringify(text)});
      note?.closest('li').querySelector('.tblock__main').click();
    `)
    await sleep(400)
  }
  const openSleep = async () => {
    await waitFor(`document.querySelector('.day-sleep button')`, 5000)
    await act(`document.querySelector('.day-sleep button')?.click()`)
    await sleep(400)
  }

  await leaving.checkForms([
    { name: 'наблюдение недели', at: '/review', open: async () => {}, field: 'textarea[name=observation]', text: 'Уход: наблюдение' },
    {
      name: 'шаблон дня', at: '/templates', open: () => tap('button.cat__name', 'Уход: первый'),
      field: 'input[name=template-item]', text: 'Уход: пункт иначе',
    },
    { name: 'новая запись о работе', at: '/productivity', open: async () => {}, field: 'input[name=work-amount]', text: '7' },
    {
      name: 'правка записи о работе', at: '/productivity', open: () => tap('button.work-entry', 'Уход: вид: 11'),
      field: 'li input[name=work-minutes]', text: '33',
    },
    {
      name: 'вид работы', at: '/productivity/kinds', open: () => tap('button.work-entry', 'Уход: вид'),
      field: 'input[name=kind-unit]', text: 'листов',
    },
    {
      name: 'напарник', at: '/productivity/kinds', open: () => tap('button.work-entry', 'Уход: напарник'),
      field: 'input[name=partner-name]', text: 'Уход: напарница',
    },
    { name: 'новый напарник', at: '/productivity/kinds', open: async () => {}, field: 'input[name=partner-new]', text: 'Уход: второй' },
    { name: 'подъём и отбой дня', at: PAST, open: openSleep, field: 'input[name=mark-wake]', text: '09:15' },
    { name: 'блок задним числом', at: '/time', open: () => unfold('Задним числом'), field: 'textarea[name=block-note]', text: 'Уход: заметка' },
    {
      name: 'правка блока', at: PAST, open: () => openBlock('Уход: первый'),
      field: 'li textarea[name=block-note]', text: 'Уход: первый, дополнен',
    },
    {
      name: 'минуты остановки', at: '/time',
      open: async () => {
        await unfold('Таймер')
        await press('button', 'Старт')
        await waitFor(`[...document.querySelectorAll('button')].some((el) => el.textContent.trim() === 'Стоп')`, 5000)
        await press('button', 'Стоп')
      },
      field: 'input[name=timer-minutes]', text: '12',
    },
    {
      name: 'особый день', at: `/time?day=${localDay(-20)}`, open: () => press('button', 'Особый день'),
      field: 'input[name=special-title]', text: 'Уход: поход',
    },
    {
      name: 'название категории', at: '/time/categories', open: openCategory('Уход: покер'),
      field: 'input[name=name]', text: 'Уход: покер по пятницам',
    },
    {
      name: 'минуты новой кнопки', at: '/time/categories', open: openCategory('Уход: викторина'),
      field: 'input[name=minutes]', text: '17',
    },
    {
      // «1.5» хранится как «1,5»: после записи форма сравнивает с записанным.
      name: 'норма недели', at: '/time/categories', open: openCategory('Уход: викторина'),
      field: 'input[name=norm-minHours]', text: '1.5',
    },
    { name: 'новая категория', at: '/time/categories', open: async () => {}, field: 'input[name=category]', text: 'Уход: новая' },
    {
      name: 'новая группа', at: '/time/categories', open: openCategory('Уход: новая'),
      field: 'input[name=new-group]', text: 'Уход, вторая',
    },
    {
      name: 'имя группы', at: '/time/categories',
      open: async () => {
        await act(`
          const head = [...document.querySelectorAll('.cat-group__name')].find((el) => el.textContent.trim() === 'Уход, вторая');
          head?.closest('section').querySelector('.link-btn').click();
        `)
        await sleep(400)
      },
      field: 'input[name=group-name]', text: 'Уход, третья',
    },
    {
      name: 'распорядок', at: '/settings', open: () => unfold('Распорядок'),
      field: 'input[name=routine-wake]', text: '07:45',
    },
    {
      // Набранное «014» записывается как «14» — и в поле тоже.
      name: 'пороги обзора', at: '/settings', open: () => unfold('Обзор недели'),
      field: 'input[name=review-stale]', text: '014',
    },
    {
      name: 'названия экранов', at: '/settings', open: () => unfold('Названия экранов'),
      field: 'input[name=screen-inbox]', text: 'Уход',
    },
  ])

  // ─ Набрали и вернули как было — терять нечего.
  await go('/productivity/kinds')
  await tap('button.work-entry', 'Уход: вид')
  const toggle = async () => {
    for (const name of ['forecast', 'difficulty']) await act(`document.querySelector('input[name=kind-method-${name}]')?.click()`)
    await sleep(300)
  }
  await toggle()
  await submit('input[name=kind-unit]')
  await go(leaving.AWAY.slice(1))
  await go('/productivity/kinds')
  await tap('button.work-entry', 'Уход: вид')
  const methodsOn = await run(`document.querySelectorAll('.work-methods input:checked').length`)
  await act(`document.querySelector('.work-methods input:checked')?.click()`)
  await sleep(300)
  await act(`document.querySelector('.work-methods input:not(:checked)')?.click()`)
  await sleep(300)
  await back()
  const methodsLeft = await waitFor(`location.hash === ${JSON.stringify(leaving.AWAY)}`, 5000)
  const methodsSilent = await quiet()
  check(
    'вид работы: методику сняли и вернули — вопроса нет — Р-132',
    methodsOn === 2 && methodsLeft && methodsSilent,
    `включено ${methodsOn}; ушли ${methodsLeft}, без вопроса ${methodsSilent}`,
  )

  // ─ Подставленные минуты помнятся: кнопка учёта рядом меняет медиану, форму не трогали.
  await go('/time')
  await unfold('Задним числом')
  await choose('select[name=block-category]', 'leave-poker')
  const suggested = await value('input[name=block-minutes]')
  await act(`preset('Уход: покер по пятницам +90')?.click()`)
  await sleep(900)
  const recorded = await run(`document.querySelector('.added')?.innerText ?? ''`)
  await back()
  const presetLeft = await waitFor(`location.hash === ${JSON.stringify(leaving.AWAY)}`, 5000)
  const presetSilent = await quiet()
  check(
    'кнопка учёта при нетронутой форме «задним числом» — «Назад» без вопроса — Р-132',
    suggested === '10' && has(recorded, 'Уход: покер по пятницам') && presetLeft && presetSilent,
    `подставлено ${suggested}; «${recorded}»; ушли ${presetLeft}, без вопроса ${presetSilent}`,
  )

  // ─ Блок свёрнут заголовком — форма убирается вместе с ним.
  await go('/time')
  await unfold('Задним числом')
  await type('textarea[name=block-note]', 'набрано задним числом')
  await press('.fold__btn', 'Задним числом')
  const foldAsked = await asked()
  await stay()
  const foldKept = await value('textarea[name=block-note]')
  await type('textarea[name=block-note]', '')
  check(
    '«Задним числом» с заметкой: заголовок блока спрашивает — Р-132',
    foldAsked && foldKept === 'набрано задним числом',
    `вопрос ${foldAsked}; в поле «${foldKept}»`,
  )

  // ─ Наблюдение: другая неделя — вопрос; ушли — в чужую неделю текст не лёг.
  await go('/review')
  await type('textarea[name=observation]', 'набрано о неделе')
  await label('Предыдущая неделя')
  const weekAsked = await asked()
  await stay()
  const weekKept = `${await hash()} «${await value('textarea[name=observation]')}»`
  await label('Предыдущая неделя')
  await asked()
  await leave()
  const weekLeft = `${(await hash()).startsWith('#/review?week=')} «${await value('textarea[name=observation]')}»`
  check(
    'наблюдение и ‹: «Остаться» — текст на месте, «Уйти» — прошлая неделя с пустым полем — Р-132',
    weekAsked && weekKept === '#/review «набрано о неделе»' && weekLeft === 'true «»',
    `${weekKept} → ${weekLeft}`,
  )

  // ─ Карточки: всё, что закрывает набранную или создаёт её заново, спрашивает — до записи.
  /** Прогоняет действия при набранном поле; вернёт те, что не спросили или потеряли набранное. */
  const silentOf = async (field, text, actions) => {
    const bad = []
    for (const [what, action] of actions) {
      await action()
      const question = await asked()
      if (question) await stay()
      if (!question || (await value(field)) !== text) bad.push(what)
    }
    return bad
  }

  await go('/time/categories')
  await tap('button.cat__name', 'Уход: викторина')
  await type('input[name=norm-minDays]', '3')
  const normBad = await silentOf('input[name=norm-minDays]', '3', [
    ['соседняя категория', () => tap('button.cat__name', 'Уход: покер')],
    ['своя строка', () => tap('button.cat__name', 'Уход: викторина')],
    ['«Без группы»', () => press('.cat__body .chip', 'Без группы')],
    ['«В архив»', () => press('.cat__body button', 'В архив')],
    [
      '«Убрать группу»',
      () => act(`
        const head = [...document.querySelectorAll('.cat-group__name')].find((el) => el.textContent.trim() === 'Уход');
        [...head.closest('section').querySelectorAll('.link-btn')].find((el) => el.textContent.trim() === 'Убрать группу').click();
      `),
    ],
  ])
  const quiz = await stored('categories', 'leave-quiz')
  check(
    'набрана норма: соседняя и своя строка, другая группа, «В архив» и «Убрать группу» спрашивают, до ответа не записано — Р-132',
    normBad.length === 0 && quiz.group === 'Уход' && !quiz.archived,
    normBad.length === 0 ? `группа «${quiz.group}», в архиве ${Boolean(quiz.archived)}` : `без вопроса или без текста: ${normBad.join(', ')}`,
  )
  await tap('button.cat__name', 'Уход: покер')
  await asked()
  await leave()
  const nextOpened = await value('input[name=name]')
  await tap('button.cat__name', 'Уход: викторина')
  const normAfter = await value('input[name=norm-minDays]')
  const nextSilent = await quiet()
  check(
    '«Уйти» — открыта соседняя; вернулись — брошенная норма не всплыла, чистая карточка не спрашивает — Р-132',
    nextOpened === 'Уход: покер по пятницам' && normAfter === '' && nextSilent,
    `открыта «${nextOpened}»; норма «${normAfter}»`,
  )

  await type('input[name=name]', 'Уход: набрано имя')
  await press('.cat__body .chip', 'Уход, третья')
  const groupAsked = await asked()
  await stay()
  const groupKept = await value('input[name=name]')
  await press('.cat__body .chip', 'Уход, третья')
  await asked()
  await leave()
  await sleep(500)
  const moved = await stored('categories', 'leave-quiz')
  // Имя новой группы карточка отправляет сама — о нём одном не спрашивают.
  await tap('button.cat__name', 'Уход: викторина')
  await type('input[name=new-group]', 'Уход, четвёртая')
  await submit('input[name=new-group]')
  const freshSilent = await quiet()
  const fresh = await stored('categories', 'leave-quiz')
  check(
    'набрано имя, выбрали группу: вопрос, «Уйти» — категория в группе под прежним именем; одно имя новой группы — без вопроса — Р-132',
    groupAsked &&
      groupKept === 'Уход: набрано имя' &&
      moved.group === 'Уход, третья' &&
      moved.name === 'Уход: викторина' &&
      freshSilent &&
      fresh.group === 'Уход, четвёртая',
    `«${groupKept}» → «${moved.name}» в «${moved.group}» → «${fresh.group}», без вопроса ${freshSilent}`,
  )

  await go('/templates')
  await tap('button.cat__name', 'Уход: первый шаблон')
  await type('input[name=template-name]', 'набрано в шаблоне')
  const templateBad = await silentOf('input[name=template-name]', 'набрано в шаблоне', [
    ['соседний шаблон', () => tap('button.cat__name', 'Уход: второй шаблон')],
    ['↓', () => label('Уход: первый шаблон — ниже')],
    ['↑ соседнего', () => label('Уход: второй шаблон — выше')],
  ])
  await type('input[name=template-name]', 'Уход: первый шаблон')

  await go(PAST)
  await openBlock('Уход: второй')
  await type('li textarea[name=block-note]', 'набрано в блоке')
  const blockBad = await silentOf('li textarea[name=block-note]', 'набрано в блоке', [
    ['соседний блок', () => openBlock('Уход: первый, дополнен')],
    ['свой блок', () => openBlock('Уход: второй')],
  ])
  await type('li textarea[name=block-note]', 'Уход: второй')
  await openSleep()
  await type('input[name=mark-wake]', '09:30')
  const sleepBad = await silentOf('input[name=mark-wake]', '09:30', [['строка подъёма и отбоя', openSleep]])
  await type('input[name=mark-wake]', '09:15')

  await go(`/time?day=${special}`)
  await tap('button.special', 'Уход: поездка')
  await type('input[name=special-title]', 'набрано в периоде')
  const specialBad = await silentOf('input[name=special-title]', 'набрано в периоде', [
    ['плашка особого дня', () => tap('button.special', 'Уход: поездка')],
  ])
  await type('input[name=special-title]', 'Уход: поездка')

  await go('/productivity')
  await tap('button.work-entry', 'Уход: вид: 11')
  await type('li input[name=work-amount]', '99')
  const workBad = await silentOf('li input[name=work-amount]', '99', [
    ['соседняя запись о работе', () => tap('button.work-entry', 'Уход: вид: 12')],
  ])
  await type('li input[name=work-amount]', '11')
  const rowsBad = [...templateBad, ...blockBad, ...sleepBad, ...specialBad, ...workBad]
  await go('/')
  const rowsSilent = await quiet()
  check(
    'шаблон, блок дня, подъём и отбой, особый день, запись о работе: своя и соседняя строка, ↑ и ↓ спрашивают; вернули как было — нет — Р-132',
    rowsBad.length === 0 && rowsSilent && (await hash()) === '#/',
    rowsBad.length === 0 ? `потом без вопроса ${rowsSilent}` : `без вопроса или без текста: ${rowsBad.join(', ')}`,
  )

  // ─ «Стоп», минуты не тронули — таймер идёт дальше, вопроса нет.
  await go('/time')
  await unfold('Таймер')
  await press('button', 'Старт')
  await waitFor(`[...document.querySelectorAll('button')].some((el) => el.textContent.trim() === 'Стоп')`, 5000)
  await press('button', 'Стоп')
  const offered = await value('input[name=timer-minutes]')
  await back()
  const timerLeft = await waitFor(`location.hash === '#/'`, 5000)
  const timerSilent = await quiet()
  const running = await run(`[...document.querySelectorAll('a')].some((el) => el.textContent.trim() === 'Остановить →')`)
  check(
    '«Стоп» без правки минут: «Назад» без вопроса, таймер идёт дальше — Р-132',
    offered !== null && timerLeft && timerSilent && running,
    `минуты «${offered}»; ушли ${timerLeft}, без вопроса ${timerSilent}; таймер идёт ${running}`,
  )
}

/**
 * Полночь ждёт набранного (Р-133): часы страницы переводятся на сутки вперёд, и
 * экран узнаёт о новом дне, как после возврата из фона. «Учёт» — блок, особый
 * день, минуты остановки, — блок учёта на «Сегодня» (Р-136), «Распорядок»
 * и «Отменить» у «Вопроса недели». Идёт последним: блок и распорядок пишет с завтрашней отметкой правки.
 */
async function midnightScenario() {
  const { value, press, type, submit, asked, quiet, stay, leave, stored } = leaving
  const HELD = 'Наступил новый день — экран перейдёт на него после записи.'
  const [day, next, after] = [localDay(), localDay(1), localDay(2)]
  const updatedAt = new Date().toISOString()
  const monday = -((new Date().getDay() + 6) % 7)
  const STUCK = 'Полночь: разобрать кладовку'
  await leaving.put({
    notes: [{ id: 'midnight-stuck', updatedAt, text: STUCK, kind: 'task', capturedOn: localDay(-800), plannedFor: null, status: 'open' }],
    // Обзор проведён — иначе в воскресенье и понедельник «Вопрос недели» молчит.
    reviews: [monday, monday - 7].map((offset) => ({
      id: `review:${localDay(offset)}`, updatedAt, weekStart: localDay(offset), doneAt: updatedAt,
    })),
  })

  /** Сутки вперёд; ноль — настоящие часы. */
  const clock = async (days) => {
    await run(`(() => {
      const Real = (window.__realDate ??= Date)
      const shift = ${days} * 24 * 60 * 60 * 1000
      window.Date = shift === 0 ? Real : class extends Real {
        constructor(...args) {
          if (args.length === 0) super(Real.now() + shift)
          else super(...args)
        }
        static now() { return Real.now() + shift }
      }
      document.dispatchEvent(new Event('visibilitychange'))
    })()`)
    await sleep(700)
  }
  const NOTE = 'textarea[name=block-note]'
  const DAY = 'input[name=day]'
  const head = () => run(`document.querySelector('.day-head, .screen-head').innerText`)
  /** Какой день на «Учёте» и как он подписан. */
  const shown = async () => {
    const text = await head()
    return { day: await value(DAY), today: has(text, '· сегодня'), held: has(text, HELD) }
  }
  const isNow = (seen, on) => seen.day === on && seen.today && !seen.held
  const isHeld = (seen) => seen.day === day && !seen.today && seen.held
  const blocks = async () =>
    JSON.parse(await run(`new Promise((done, fail) => {
      const request = indexedDB.open('deluvremya')
      request.onerror = () => fail(request.error)
      request.onsuccess = () => {
        const found = request.result.transaction('time').objectStore('time').getAll()
        found.onsuccess = () => { request.result.close(); done(JSON.stringify(found.result)) }
        found.onerror = () => fail(found.error)
      }
    })`))

  // ─ Ничего не набрано — новый день сразу.
  await go('/time')
  await unfold('Задним числом')
  const before = await shown()
  await clock(1)
  const clean = await shown()
  check('полночь, ничего не набрано: «Учёт» сразу на новом дне — Р-133', isNow(before, day) && isNow(clean, next), JSON.stringify([before, clean]))
  await clock(0)

  // ─ Набран блок: две полуночи подряд день прежний, записан — в него, экран на новом.
  await type(NOTE, 'Полночь: блок')
  await clock(1)
  const first = await shown()
  await clock(2)
  const second = await shown()
  const kept = await value(NOTE)
  const timerThere = await run(`[...document.querySelectorAll('.fold__btn')].some((el) => el.textContent.trim() === 'Таймер')`)
  await clock(1)
  await submit(NOTE)
  const written = await shown()
  const block = (await blocks()).find((each) => each.note === 'Полночь: блок')
  const emptied = await value(NOTE)
  check(
    'полночь при набранном блоке: всё на месте, день прежний и без «сегодня»; записали — блок в прежнем дне, экран на новом — Р-133',
    isHeld(first) && isHeld(second) && kept === 'Полночь: блок' && timerThere === true && block?.date === day && isNow(written, next) && emptied === '',
    `${JSON.stringify([first, second, written])}; в поле «${kept}» → «${emptied}»; блок ${block?.date}; таймер ${timerThere}`,
  )
  await clock(0)

  // ─ Особый день: держит, пока форму не закрыли.
  await press('button', 'Особый день')
  await type('input[name=special-title]', 'Полночь: поход')
  await clock(1)
  const trip = [await shown(), await value('input[name=special-title]'), await value('input[name=special-from]')]
  await press('.special-day button', 'Отмена')
  await sleep(400)
  const closed = await shown()
  check(
    'полночь при набранном особом дне: форма на месте; «Отмена» — новый день — Р-133',
    isHeld(trip[0]) && trip[1] === 'Полночь: поход' && trip[2] === day && isNow(closed, next),
    JSON.stringify([...trip, closed]),
  )
  await clock(0)

  // ─ Минуты остановки таймера.
  await unfold('Таймер')
  await press('button', 'Старт')
  await waitFor(`[...document.querySelectorAll('button')].some((el) => el.textContent.trim() === 'Стоп')`, 5000)
  await press('button', 'Стоп')
  await type('input[name=timer-minutes]', '173')
  await clock(1)
  const stopping = [await shown(), await value('input[name=timer-minutes]')]
  await submit('input[name=timer-minutes]')
  const stopped = await shown()
  const timed = (await blocks()).find((each) => each.minutes === 173)
  check(
    'полночь при набранных минутах остановки: форма на месте; записали — блок в день начала, экран на новом — Р-133',
    isHeld(stopping[0]) && stopping[1] === '173' && timed?.date === day && isNow(stopped, next),
    `${JSON.stringify([...stopping, stopped])}; блок ${timed?.date}`,
  )
  await clock(0)

  // ─ Уйти на новый день, бросив набранное: «К сегодняшнему дню» спрашивает.
  await type(NOTE, 'Полночь: передумали')
  await clock(1)
  await press('button', 'К сегодняшнему дню')
  const leaveAsked = await asked()
  await stay()
  const stayed = [await shown(), await value(NOTE)]
  await press('button', 'К сегодняшнему дню')
  await asked()
  await leave()
  const gone = [await shown(), await value(NOTE)]
  const goneSilent = await quiet()
  check(
    '«К сегодняшнему дню» с удержанного дня: вопрос; «Остаться» — текст на месте, «Уйти» — новый день с пустой формой — Р-133',
    leaveAsked && isHeld(stayed[0]) && stayed[1] === 'Полночь: передумали' && isNow(gone[0], next) && gone[1] === '' && goneSilent,
    JSON.stringify([leaveAsked, ...stayed, ...gone]),
  )
  await clock(0)

  // ─ «Сегодня»: держится один блок учёта (Р-136); шапка, план и вопрос недели — уже на новом дне.
  const BED = 'input[name=mark-bed]'
  const PLAN = '[name=plan-text]'
  const LINE = '.day-sleep .plain-btn'
  await go('/')
  await waitFor(`document.querySelector(${JSON.stringify(LINE)})`, 5000)
  const longDay = (date) =>
    run(`new Date(${JSON.stringify(date)} + 'T12:00').toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })`)
  const [dayText, nextText] = [await longDay(day), await longDay(next)]
  /** Что где стоит: дата экрана, строки блока учёта, отбой в форме (null — закрыта). */
  const main = async () => {
    const block = await run(`document.querySelector(${JSON.stringify(LINE)}).closest('section').innerText`)
    return {
      head: has(await head(), nextText) ? 'новый' : has(await head(), dayText) ? 'прежний' : 'иной',
      held: has(block, HELD),
      writing: has(block, `Кнопки записывают на ${dayText}`),
      bed: await value(BED),
    }
  }
  const isFree = (seen) => seen.head === 'новый' && !seen.held && !seen.writing
  const isKept = (seen, bed) => seen.head === 'новый' && seen.held && seen.writing && seen.bed === bed
  const openMark = async () => {
    await run(`document.querySelector(${JSON.stringify(LINE)}).click()`)
    await sleep(400)
  }

  // Набран отбой — в блоке прежний день; записан — в него, блок на новом.
  const evening = await main()
  await openMark()
  await type(BED, '23:47')
  await clock(1)
  const waiting = await main()
  // Кнопка категории пишет туда же, куда сказано в подписи; форму не трогает.
  const known = new Set((await blocks()).map((each) => each.id))
  await run(`document.querySelector(${JSON.stringify(LINE)}).closest('section').querySelector('button.preset').click()`)
  await sleep(700)
  const tapped= (await blocks()).find((each) => !known.has(each.id))
  await submit(BED)
  const marked = await main()
  const [mark, nextMark] = [await stored('sleep', `sleep:${day}`), await stored('sleep', `sleep:${next}`)]
  check(
    'полночь на «Сегодня» при набранном отбое: дата экрана новая, в блоке учёта прежний день, строка о нём и набранное; кнопка и «Сохранить» пишут в прежний, блок — на новом — Р-136',
    evening.head === 'прежний' && !evening.held && isKept(waiting, '23:47') && tapped?.date === day &&
      mark.bed === '23:47' && nextMark.id === undefined && isFree(marked) && marked.bed === null,
    `${JSON.stringify([evening, waiting, marked])}; кнопка на ${tapped?.date}; отбой ${mark.bed}, на новом дне ${nextMark.bed}`,
  )
  await clock(0)

  // Стёрли набранное или закрыли форму — блок сам на новом дне.
  await openMark()
  await type(BED, '23:15')
  await clock(1)
  const typedBack = await main()
  await type(BED, '23:47')
  const erased = await main()
  await clock(0)
  await openMark()
  await type(BED, '23:15')
  await clock(1)
  await openMark()
  const closeAsked = await asked()
  await leave()
  const shut = await main()
  check(
    'полночь на «Сегодня»: вернули отбой как был или закрыли форму («Уйти») — блок сразу на новом дне — Р-136',
    typedBack.held && isFree(erased) && closeAsked && isFree(shut) && (await stored('sleep', `sleep:${day}`)).bed === '23:47',
    JSON.stringify([typedBack, erased, closeAsked, shut]),
  )
  await clock(0)

  // Соседи друг друга не держат: набранный пункт плана — блок учёта на новом дне; набранный отбой — план на новом.
  await type(PLAN, 'Полночь: новый пункт')
  await clock(1)
  const nearPlan = [await main(), await value(PLAN)]
  await clock(0)
  await openMark()
  await type(BED, '23:15')
  await clock(1)
  const nearSleep = await main()
  await submit(PLAN)
  const planned = JSON.parse(await run(`new Promise((done) => {
    const request = indexedDB.open('deluvremya')
    request.onsuccess = () => {
      const found = request.result.transaction('notes').objectStore('notes').getAll()
      found.onsuccess = () => {
        request.result.close()
        done(JSON.stringify(found.result.find((each) => each.text === 'Полночь: новый пункт') ?? {}))
      }
    }
  })`))
  const afterPlan = await main()
  await type(BED, '23:47')
  check(
    'полночь на «Сегодня»: набранный пункт плана блок учёта не держит, набранный отбой — план: пункт лёг в новый день — Р-136',
    isFree(nearPlan[0]) && nearPlan[1] === 'Полночь: новый пункт' && isKept(nearSleep, '23:15') &&
      planned.plannedFor === next && isKept(afterPlan, '23:15') && isFree(await main()),
    `${JSON.stringify([...nearPlan, nearSleep, afterPlan])}; пункт на ${planned.plannedFor}`,
  )
  await clock(0)

  // ─ Будущий день (Р-155): наступил — показано сегодня; набрано на нём — ждёт, записали — сегодня.
  const AHEAD = 'input[name=ahead-text]'
  const ahead = async () => ({
    head: has(await head(), nextText) ? 'новый' : 'иной',
    future: has(await head(), 'К сегодня'),
    held: has(await head(), HELD),
    plan: await run(`document.querySelector(${JSON.stringify(PLAN)}) !== null`),
  })
  await go(`/?day=${next}`)
  const coming = await ahead()
  await clock(1)
  const came = await ahead()
  await clock(0)
  await type(AHEAD, 'Полночь: на завтра')
  await clock(1)
  const waits = [await ahead(), await value(AHEAD)]
  await submit(AHEAD)
  const added = await ahead()
  const inPlan = has(await screen(), 'Полночь: на завтра')
  // Две полуночи без набранного: показанный день прошёл — вместо него сегодняшний.
  await clock(2)
  const past = await ahead()
  check(
    'полночь на открытом будущем дне: он стал сегодняшним; набрано — ждёт записи, дело легло в него; прошлого нет — Р-155',
    coming.future && !coming.plan && came.head === 'новый' && !came.future && came.plan &&
      waits[0].future && waits[0].held && waits[1] === 'Полночь: на завтра' &&
      !added.future && added.plan && inPlan && past.head === 'иной' && !past.future && past.plan,
    JSON.stringify([coming, came, ...waits, added, inPlan, past]),
  )
  await clock(0)

  // ─ «Распорядок»: держится форма и «С какого дня»; набранное в соседнем блоке не держит.
  const WAKE = 'input[name=routine-wake]'
  const SINCE = 'input[name=routine-since]'
  const OTHER = 'input[name=screen-inbox]'
  await go('/settings')
  await unfold('Распорядок')
  await type(WAKE, '06:35')
  await clock(1)
  const routine = [await value(WAKE), await value(SINCE)]
  await submit(WAKE)
  const saved = [await value(WAKE), await value(SINCE)]
  await unfold('Названия экранов')
  const named = await value(OTHER)
  await type(OTHER, 'Полночь')
  await clock(2)
  const beside = [await value(OTHER), await value(SINCE)]
  await type(OTHER, named)
  check(
    '«Распорядок» и полночь: набранное время и «С какого дня» на месте; записали — форма на новом дне с записанным; название экрана рядом её не держит — Р-133',
    routine.join() === `06:35,${day}` && saved.join() === `06:35,${next}` && beside.join() === `Полночь,${after}`,
    `${routine.join(' с ')} → ${saved.join(' с ')} → рядом «${beside.join('», с ')}»`,
  )
  await clock(0)

  // ─ «Вопрос недели»: «Отменить» уносит пункт из плана — сначала вопрос.
  await stuckMemory(null)
  await reload(hasOnPage('Настройки'))
  await go('/')
  await waitFor(`document.querySelector('.stuck')`, 5000)
  await press('.stuck button', 'На сегодня')
  await waitFor(`[...document.querySelectorAll('.stuck button')].some((el) => el.textContent.trim() === 'Отменить')`, 5000)
  await sleep(700)
  await press('button.plan-item__text', STUCK)
  await type('textarea[name=plan-note-text]', 'Полночь: набрано в пункте')
  await press('.stuck button', 'Отменить')
  const undoAsked = await asked()
  await stay()
  const undoKept = [await value('textarea[name=plan-note-text]'), (await stored('notes', 'midnight-stuck')).plannedFor]
  await press('.stuck button', 'Отменить')
  await asked()
  await leave()
  await sleep(700)
  const undone = await stored('notes', 'midnight-stuck')
  const again = await run(`document.querySelector('.stuck')?.innerText ?? ''`)
  check(
    '«Отменить» у вопроса недели при набранном пункте: вопрос; «Остаться» — ничего не поменялось, «Уйти» — отменено — Р-132',
    undoAsked && undoKept[0] === 'Полночь: набрано в пункте' && undoKept[1] === day && undone.plannedFor === null && has(again, 'На сегодня'),
    `вопрос ${undoAsked}; «${undoKept[0]}», в плане на ${undoKept[1]} → ${undone.plannedFor}; «${again.replace(/\s+/g, ' ')}»`,
  )
}

/**
 * Вторая вкладка того же браузера: база и канал между окнами — настоящие.
 * Отдаёт `there(шаги)` — те же шаги, но в ней: помощники говорят с той
 * вкладкой, чей сокет сейчас стоит.
 */
async function secondTab(ready) {
  const port = readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]
  const tab = await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(APP)}`, { method: 'PUT' }).then((r) => r.json())
  const here = socket
  await connect(tab.webSocketDebuggerUrl)
  const other = socket
  await send('Runtime.enable')
  await settle(ready)
  socket = here
  return async (steps) => {
    socket = other
    try {
      return await steps()
    } finally {
      socket = here
      // Соседнее окно перечитывает базу по сообщению — дать ему дойти.
      await sleep(500)
    }
  }
}

/**
 * Одна запись в двух окнах (Р-134): форма пишет только изменённое, удалённое не
 * возвращает, набранное чужая правка не стирает. Здесь — первая вкладка, там —
 * вторая. Новая форма правки — новая проверка здесь. Записи — свои.
 */
async function windowsScenario() {
  const { value, press, type, submit, back, quiet, stored } = leaving
  const updatedAt = new Date().toISOString()
  const [yesterday, trip, tripEnd, marked] = [localDay(-1), localDay(-9), localDay(-8), localDay(-3)]
  const block = (id, more = {}) => ({
    id: `windows-${id}`, updatedAt, date: yesterday, categoryId: 'windows-cat', minutes: 30, note: `Окна: ${id}`, ...more,
  })
  await leaving.put({
    categories: [
      { id: 'windows-cat', updatedAt, name: 'Окна: категория', order: 900, kind: 'neutral' },
      { id: 'windows-free', updatedAt, name: 'Окна: пустая', order: 901, kind: 'neutral' },
    ],
    time: [block('блок'), block('снятый'), block('догадка', { refs: [`draft:${yesterday}`] })],
    specials: [{ id: 'windows-trip', updatedAt, from: trip, to: trip, title: 'Окна: поездка' }],
    sleep: [{ id: `sleep:${marked}`, updatedAt, day: marked, wake: '07:10', bed: '23:10' }],
    workKinds: [{ id: 'windows-kind', updatedAt, name: 'Окна: вид', unit: 'знаков', order: 0 }],
    partners: [{ id: 'windows-partner', updatedAt, name: 'Окна: напарник' }],
    work: [{ id: 'windows-work', updatedAt, date: yesterday, kindId: 'windows-kind', amount: 11, minutes: 20 }],
  })
  const there = await secondTab(hasOnPage('Сегодня'))

  const tap = async (selector, text) => {
    await waitFor(`[...document.querySelectorAll(${JSON.stringify(selector)})].some((el) => el.textContent.trim().startsWith(${JSON.stringify(text)}))`, 5000)
    await act(`startsWith(${JSON.stringify(selector)}, ${JSON.stringify(text)})?.click()`)
    await sleep(400)
  }
  /** Экран — в обеих вкладках. */
  const both = async (route, open = async () => {}) => {
    await go(route)
    await open()
    await there(async () => {
      await go(route)
      await open()
    })
  }
  const inBlock = async (note, selector) => {
    await unfold('Блоки дня')
    await act(`
      const found = [...document.querySelectorAll('.tblock__note')].find((el) => el.textContent.trim() === ${JSON.stringify(note)});
      found?.closest('li').querySelector(${JSON.stringify(selector)}).click();
    `)
    await sleep(400)
  }
  const openBlock = (note) => inBlock(note, '.tblock__main')
  /** Ответ формы: «Записано. Пока форма была открыта…» или вопрос об удалённом. */
  const told = () => run(`document.querySelector('[role=alert]')?.innerText.replace(/\\s+/g, ' ') ?? ''`)
  const GONE = 'эту запись удалили'
  const NOTE = 'li textarea[name=block-note]'
  const MINUTES = 'li input[name=block-minutes]'
  const DAY = `/time?day=${yesterday}`

  // ─ Блок: там минуты, здесь заметка.
  await both(DAY, () => openBlock('Окна: блок'))
  await there(async () => {
    await type(MINUTES, '45')
    await submit(MINUTES)
  })
  await type(NOTE, 'Окна: блок, дописан')
  await submit(NOTE)
  const merged = await stored('time', 'windows-блок')
  const mergedClosed = await run(`document.querySelector(${JSON.stringify(NOTE)}) === null`)
  check(
    'блок: там поправили минуты, здесь — заметку; записано и то и другое, форма закрылась — Р-134',
    merged.minutes === 45 && merged.note === 'Окна: блок, дописан' && mergedClosed === true,
    `${merged.minutes} мин, «${merged.note}»`,
  )

  // ─ Одно поле и там и тут: остаётся набранное, форма говорит; вернули прежнее — пишется и оно.
  await both(DAY, () => openBlock('Окна: блок, дописан'))
  await there(async () => {
    await type(MINUTES, '50')
    await submit(MINUTES)
  })
  await type(MINUTES, '60')
  await submit(MINUTES)
  const overText = await told()
  const overMinutes = (await stored('time', 'windows-блок')).minutes
  await type(MINUTES, '45')
  await submit(MINUTES)
  const returned = (await stored('time', 'windows-блок')).minutes
  check(
    'блок: минуты поправили и там и тут — остались здешние, сказано; вернули прежние — записались — Р-134',
    has(overText, 'Записано.') && has(overText, 'минуты') && overMinutes === 60 && returned === 45,
    `«${overText}»; ${overMinutes} → ${returned}`,
  )

  // ─ После ответа форма о несохранённом молчит.
  await go(leaving.AWAY.slice(1))
  await both(DAY, () => openBlock('Окна: блок, дописан'))
  await there(async () => {
    await type(MINUTES, '55')
    await submit(MINUTES)
  })
  await type(MINUTES, '65')
  await submit(MINUTES)
  const stillTold = await told()
  await back()
  const left = await waitFor(`location.hash === ${JSON.stringify(leaving.AWAY)}`, 5000)
  const silent = await quiet()
  check('ответ на экране, а набранное записано: «Назад» без вопроса — Р-134', has(stillTold, 'минуты') && left && silent, `«${stillTold}»; ушли ${left}, без вопроса ${silent}`)

  // ─ Сохранили без правки — запись прежняя, догадка черновика — тоже.
  const guess = await stored('time', 'windows-догадка')
  await go(DAY)
  await openBlock('Окна: догадка')
  await submit(NOTE)
  const same = await stored('time', 'windows-догадка')
  check('блок черновика сохранили без правки — запись та же, время правки прежнее — Р-134', JSON.stringify(same) === JSON.stringify(guess), JSON.stringify(same))

  // ─ Удалили там: не воскрес, набранное на месте, вопрос; «Вернуть» — с правкой, «Оставить» — нет.
  await both(DAY, () => openBlock('Окна: снятый'))
  await there(() => inBlock('Окна: снятый', '.tblock .link-btn'))
  await type(NOTE, 'Окна: снятый, дописан')
  await submit(NOTE)
  const goneText = await told()
  const goneKept = await value(NOTE)
  const goneRecord = await stored('time', 'windows-снятый')
  await press('[role=alert] button', 'Вернуть с моей правкой')
  await sleep(500)
  const revived = await stored('time', 'windows-снятый')
  await there(() => inBlock('Окна: снятый, дописан', '.tblock .link-btn'))
  const rowGone = await run(`![...document.querySelectorAll('.tblock__note')].some((el) => el.textContent.startsWith('Окна: снятый'))`)
  check(
    'блок удалили там: «Сохранить» не воскрешает и спрашивает, набранное на месте; «Вернуть» — вернулся с правкой — Р-134',
    has(goneText, GONE) && goneKept === 'Окна: снятый, дописан' && goneRecord.deleted === true &&
      !revived.deleted && revived.note === 'Окна: снятый, дописан' && rowGone === true,
    `«${goneText}»; удалён ${goneRecord.deleted} → ${revived.deleted ?? false}, «${revived.note}»`,
  )

  // ─ Особый период: там название, здесь конец; удалили там — второй такой же не заводится.
  const openTrip = () => tap('button.special', 'Окна:')
  await both(`/time?day=${trip}`, openTrip)
  await there(async () => {
    await type('input[name=special-title]', 'Окна: поход')
    await submit('input[name=special-title]')
  })
  await type('input[name=special-to]', tripEnd)
  await submit('input[name=special-to]')
  const tripMerged = await stored('specials', 'windows-trip')
  await openTrip()
  await there(async () => {
    await openTrip()
    await press('.special-day button', 'Убрать')
  })
  await type('input[name=special-title]', 'Окна: набрано')
  await submit('input[name=special-title]')
  const tripText = await told()
  const tripKept = await value('input[name=special-title]')
  await press('[role=alert] button', 'Оставить удалённой')
  const tripGone = await stored('specials', 'windows-trip')
  const free = await waitFor(`[...document.querySelectorAll('.special-day button')].some((el) => el.textContent.trim() === 'Особый день')`, 3000)
  check(
    'особый период: там название, здесь конец — верно оба; удалили там — вопрос, период не вернулся и второй не завёлся — Р-134',
    tripMerged.title === 'Окна: поход' && tripMerged.from === trip && tripMerged.to === tripEnd &&
      has(tripText, GONE) && tripKept === 'Окна: набрано' && tripGone.deleted === true && free,
    `«${tripMerged.title}» по ${tripMerged.to}; «${tripText}»; день свободен ${free}`,
  )

  // ─ Запись о работе: там минуты, здесь объём; удалили там.
  await both('/productivity', () => tap('button.work-entry', 'Окна: вид: 11'))
  await there(async () => {
    await type('li input[name=work-minutes]', '33')
    await submit('li input[name=work-minutes]')
  })
  await type('li input[name=work-amount]', '12')
  await submit('li input[name=work-amount]')
  const workMerged = await stored('work', 'windows-work')
  await tap('button.work-entry', 'Окна: вид: 12')
  await there(async () => {
    await tap('button.work-entry', 'Окна: вид: 12')
    await press('li button', 'Убрать')
  })
  await type('li input[name=work-minutes]', '44')
  await submit('li input[name=work-minutes]')
  const workText = await told()
  const workKept = await value('li input[name=work-minutes]')
  const workGone = await stored('work', 'windows-work')
  await press('[role=alert] button', 'Оставить удалённой')
  check(
    'запись о работе: там минуты, здесь объём — верно оба; удалили там — вопрос, набранное на месте, запись не вернулась — Р-134',
    workMerged.amount === 12 && workMerged.minutes === 33 && has(workText, GONE) && workKept === '44' && workGone.deleted === true,
    `${workMerged.amount} за ${workMerged.minutes}; «${workText}»; в поле «${workKept}»`,
  )

  // ─ Вид работы и напарник.
  await both('/productivity/kinds', () => tap('button.work-entry', 'Окна: вид'))
  await there(async () => {
    await type('input[name=kind-unit]', 'листов')
    await submit('input[name=kind-unit]')
  })
  await type('input[name=kind-name]', 'Окна: вид иначе')
  await submit('input[name=kind-name]')
  const kindMerged = await stored('workKinds', 'windows-kind')
  await tap('button.work-entry', 'Окна: напарник')
  const renamePartner = async (name) => {
    await tap('button.work-entry', 'Окна: напарн')
    await type('input[name=partner-name]', name)
    await submit('input[name=partner-name]')
  }
  await there(() => renamePartner('Окна: напарница'))
  const followed = await value('input[name=partner-name]')
  await submit('input[name=partner-name]')
  const partner = await stored('partners', 'windows-partner')
  check(
    'вид работы: там единица, здесь название — верно оба; имя напарника не тронули — в поле новое, «Сохранить» его не возвращает — Р-134',
    kindMerged.unit === 'листов' && kindMerged.name === 'Окна: вид иначе' && followed === 'Окна: напарница' && partner.name === 'Окна: напарница',
    `«${kindMerged.name}», ${kindMerged.unit}; в поле «${followed}», записан «${partner.name}»`,
  )

  // ─ Категория: там норма, здесь название; нетронутая норма идёт за записью.
  await both('/time/categories', () => tap('button.cat__name', 'Окна: категория'))
  await type('input[name=name]', 'Окна: имя')
  await there(async () => {
    await type('input[name=norm-minHours]', '2')
    await submit('input[name=norm-minHours]')
  })
  const normShown = await value('input[name=norm-minHours]')
  // Другая группа из соседнего окна карточку с набранным не уносит.
  await there(async () => {
    await type('input[name=new-group]', 'Окна, группа')
    await submit('input[name=new-group]')
  })
  const nameKept = await value('input[name=name]')
  await submit('input[name=name]')
  const category = await stored('categories', 'windows-cat')
  check(
    'категория: там норма и группа, здесь название — верно всё, набранное на месте, нетронутая норма — новая — Р-134',
    normShown === '2' && nameKept === 'Окна: имя' && category.name === 'Окна: имя' && category.norm?.minMinutes === 120 && category.group === 'Окна, группа',
    `норма в поле «${normShown}»; «${category.name}», ${category.norm?.minMinutes} мин, «${category.group}»`,
  )
  await go('/')
  await go('/time/categories')
  await tap('button.cat__name', 'Окна: пустая')
  await type('input[name=name]', 'Окна: набрано')
  await there(async () => {
    await run('window.confirm = () => true')
    await tap('button.cat__name', 'Окна: пустая')
    await act(`document.querySelector('[aria-label="Удалить категорию «Окна: пустая»"]')?.click()`)
    await sleep(700)
  })
  await submit('input[name=name]')
  const categoryText = await told()
  const categoryKept = await value('input[name=name]')
  const categoryGone = await stored('categories', 'windows-free')
  await press('[role=alert] button', 'Оставить удалённой')
  const categoryRow = await waitFor(`document.querySelector('input[name=name]') === null`, 3000)
  check(
    'категорию удалили там: название не записано, набранное на месте, вопрос; «Оставить удалённой» — строки нет — Р-134',
    has(categoryText, GONE) && categoryKept === 'Окна: набрано' && categoryGone.deleted === true && categoryRow,
    `«${categoryText}»; в поле «${categoryKept}»; удалена ${categoryGone.deleted}`,
  )

  // ─ Сон дня: нетронутая форма идёт за записью, набранное остаётся.
  const WAKE = 'input[name=mark-wake]'
  const BED = 'input[name=mark-bed]'
  const openSleep = () => tap('.day-sleep button', 'Подъём')
  const wakeThere = (time) => there(async () => {
    await openSleep()
    await type(WAKE, time)
    await submit(WAKE)
  })
  await go(`/time?day=${marked}`)
  await openSleep()
  await there(() => go(`/time?day=${marked}`))
  await wakeThere('08:20')
  const wakeFollowed = await value(WAKE)
  await type(BED, '23:50')
  await wakeThere('09:05')
  const sleepKept = [await value(WAKE), await value(BED)]
  await submit(BED)
  const sleepText = await told()
  const mark = await stored('sleep', `sleep:${marked}`)
  check(
    'подъём и отбой дня: не тронуто — время из другого окна; набрано, а там поправили — набранное на месте, записано парой, сказано — Р-134',
    wakeFollowed === '08:20' && sleepKept.join() === '08:20,23:50' && has(sleepText, 'подъём') && mark.wake === '08:20' && mark.bed === '23:50',
    `${wakeFollowed}; ${sleepKept.join('–')}; «${sleepText}»; ${mark.wake}–${mark.bed}`,
  )

  // ─ Распорядок: то же, форма остаётся на экране.
  const ROUTINE = 'input[name=routine-wake]'
  const routineThere = (time) => there(async () => {
    await type(ROUTINE, time)
    await submit(ROUTINE)
  })
  await both('/settings', () => unfold('Распорядок'))
  await routineThere('06:10')
  const routineFollowed = await value(ROUTINE)
  await type('input[name=routine-bed]', '23:40')
  await routineThere('06:20')
  const routineKept = await value('input[name=routine-bed]')
  await submit(ROUTINE)
  const routineText = await told()
  const routine = await stored('sleep', `routine:${localDay()}`)
  const routineSeen = await there(async () => {
    await sleep(500)
    return [await value(ROUTINE), await value('input[name=routine-bed]')]
  })
  check(
    'распорядок: не тронут — действующий; набрано — остаётся и пишется парой, сказано; в другом окне — новый — Р-134',
    routineFollowed === '06:10' && routineKept === '23:40' && has(routineText, 'подъём') &&
      routine.wake === '06:10' && routine.bed === '23:40' && routineSeen.join() === '06:10,23:40',
    `${routineFollowed}; отбой ${routineKept}; «${routineText}»; ${routine.wake}–${routine.bed}; там ${routineSeen.join('–')}`,
  )
}

/**
 * То же для карточек заметок (Р-135): заметка, пункт плана, повтор, замысел,
 * шаблон дня. Нетронутая показывает правку из второй вкладки, набранная —
 * остаётся и стоит на месте. Новая карточка — новая проверка здесь. Записи — свои.
 */
async function cardWindowsScenario() {
  const { value, hash, press, label, type, submit, back, quiet, stored } = leaving
  const updatedAt = new Date().toISOString()
  const [day, next] = [localDay(), localDay(1)]
  const note = (id, more = {}) => ({
    id: `cards-${id}`, updatedAt, text: `Карточки: ${id}`, kind: 'task', capturedOn: day, plannedFor: null, status: 'open', ...more,
  })
  const TODAY_ITEM = `cards-повтор:${day}`
  await leaving.put({
    notes: [
      note('живая'), note('срок'), note('спор'), note('удалённая'),
      note('пункт', { plannedFor: day, order: 1 }),
      note('звезда', { plannedFor: day, order: 2 }),
      note('связь', { plannedFor: day, order: 3, refs: ['note:cards-замысел'] }),
      note('замысел', { kind: 'goal' }),
      note('другой замысел', { kind: 'goal' }),
      note('первое', { capturedOn: localDay(-3), refs: ['note:cards-замысел'] }),
      note('второе', { capturedOn: localDay(-2), refs: ['note:cards-замысел'] }),
      note('повтор', { repeat: { from: day, every: 'days', step: 1 } }),
      { ...note('повтор', { plannedFor: day, refs: ['repeat:cards-повтор'] }), id: TODAY_ITEM },
    ],
    templates: [{
      id: 'cards-шаблон', updatedAt, name: 'Карточки: шаблон', order: 900,
      items: [{ title: 'Зарядка', estMin: 15 }, { title: 'Почта' }],
    }],
  })
  const there = await secondTab(hasOnPage('Сегодня'))
  await there(() => run('window.confirm = () => true'))

  const tap = async (text) => {
    const row = `[...document.querySelectorAll('button.plan-item__text, button.note__main, button.cat__name, button.goal-next__text')].find((el) => el.textContent.trim() === ${JSON.stringify(text)})`
    await waitFor(row, 5000)
    await act(`const found = ${row}; found?.click()`)
    await sleep(400)
  }
  const told = () => run(`document.querySelector('[role=alert]')?.innerText.replace(/\\s+/g, ' ') ?? ''`)
  const onScreen = (text) => run(hasOnPage(text))
  const GONE = 'эту запись удалили'
  const saveText = async () => {
    await press('button', 'Сохранить текст')
    await sleep(600)
  }
  const thereOn = (route, steps) => there(async () => {
    await go(route)
    await steps()
    await sleep(600)
  })
  const NOTE = 'textarea[name=note-text]'
  const PLAN = 'textarea[name=plan-note-text]'
  const REPEAT = 'textarea[name=repeat-text]'
  const GOAL = 'textarea[name=goal-text]'

  // ─ Не тронули: на экране новый текст, «Назад» молчит.
  await go(leaving.AWAY.slice(1))
  await go('/inbox')
  await tap('Карточки: живая')
  await thereOn('/inbox', async () => {
    await tap('Карточки: живая')
    await type(NOTE, 'Карточки: живая, оттуда')
    await saveText()
  })
  const followed = await value(NOTE)
  const noButton = await run(`![...document.querySelectorAll('.note__card button')].some((el) => el.textContent.trim() === 'Сохранить текст')`)
  await back()
  const left = await waitFor(`location.hash === ${JSON.stringify(leaving.AWAY)}`, 5000)
  const silent = await quiet()
  check(
    'заметка: там поправили текст, здесь не тронуто — на экране новый, записывать нечего, «Назад» без вопроса — Р-135',
    followed === 'Карточки: живая, оттуда' && noButton === true && left && silent,
    `в поле «${followed}»; ушли ${left}, без вопроса ${silent}`,
  )

  // ─ Там день, здесь текст: карточка стоит на месте, верно и то и другое.
  await go('/inbox')
  await tap('Карточки: срок')
  await thereOn('/inbox', async () => {
    await tap('Карточки: срок')
    await press('.note__card button', 'На завтра')
  })
  const stands = await value(NOTE)
  await type(NOTE, 'Карточки: срок, дополнен')
  await press('.note__card button', 'Мысль')
  const kindKept = await value(NOTE)
  await press('.note__card button', 'Дело')
  await saveText()
  const planned = await stored('notes', 'cards-срок')
  check(
    'заметка: там поставили день, здесь — текст и вид касанием; карточка на месте, в базе всё — Р-135',
    stands === 'Карточки: срок' && kindKept === 'Карточки: срок, дополнен' &&
      planned.text === 'Карточки: срок, дополнен' && planned.plannedFor === next && planned.kind === 'task',
    `в поле «${stands}» → «${kindKept}»; «${planned.text}» на ${planned.plannedFor}`,
  )

  // ─ Текст и там и тут: остаётся здешний, сказано.
  await go('/')
  await go('/inbox')
  await tap('Карточки: спор')
  await type(NOTE, 'Карточки: спор, здесь')
  await thereOn('/inbox', async () => {
    await tap('Карточки: спор')
    await type(NOTE, 'Карточки: спор, там')
    await saveText()
  })
  const disputeKept = await value(NOTE)
  await saveText()
  const disputeText = await told()
  const dispute = await stored('notes', 'cards-спор')
  await press('[role=alert] button', 'Понятно')
  check(
    'заметка: текст поправили и там и тут — набранное на месте, записано здешнее, сказано — Р-135',
    disputeKept === 'Карточки: спор, здесь' && dispute.text === 'Карточки: спор, здесь' && has(disputeText, 'Осталось ваше') && (await told()) === '',
    `«${disputeText}»; «${dispute.text}»`,
  )

  // ─ Удалили там.
  await tap('Карточки: удалённая')
  await type(NOTE, 'Карточки: удалённая, набрано')
  await thereOn('/inbox', async () => {
    await tap('Карточки: удалённая')
    await press('.note__card button', 'Удалить')
  })
  await saveText()
  const goneText = await told()
  const goneKept = await value(NOTE)
  const gone = await stored('notes', 'cards-удалённая')
  await press('[role=alert] button', 'Вернуть с моей правкой')
  await sleep(600)
  const revived = await stored('notes', 'cards-удалённая')
  await type(NOTE, 'Карточки: удалённая, снова')
  await thereOn('/inbox', async () => {
    await tap('Карточки: удалённая, набрано')
    await press('.note__card button', 'Удалить')
  })
  await saveText()
  await press('[role=alert] button', 'Оставить удалённой')
  const rowGone = !(await onScreen('Карточки: удалённая')) && (await value(NOTE)) === null
  const still = await stored('notes', 'cards-удалённая')
  check(
    'заметку удалили там: не воскресла, набранное на месте, вопрос; «Вернуть» — с правкой, «Оставить» — строки нет — Р-135',
    has(goneText, GONE) && goneKept === 'Карточки: удалённая, набрано' && gone.deleted === true &&
      !revived.deleted && revived.text === 'Карточки: удалённая, набрано' && rowGone && still.deleted === true,
    `«${goneText}»; в поле «${goneKept}»; удалена ${gone.deleted} → ${revived.deleted ?? false} → ${still.deleted}, строки нет ${rowGone}`,
  )

  // ─ Пункт плана: главный здесь набран, там его перенесли и оценили, главным сделали другой.
  await go('/')
  await label('Сделать главным: Карточки: пункт')
  await sleep(500)
  await tap('Карточки: пункт')
  await type(PLAN, 'Карточки: пункт, набрано')
  await thereOn('/', async () => {
    await label('Сделать главным: Карточки: звезда')
    await sleep(500)
    await tap('Карточки: пункт')
    await press('.plan-card .chip', '1 ч')
    await press('.plan-card button', 'На завтра')
  })
  const itemKept = await value(PLAN)
  await saveText()
  const item = await stored('notes', 'cards-пункт')
  const itemStays = await value(PLAN)
  await tap('Карточки: пункт, набрано')
  const itemLeft = await run(`![...document.querySelectorAll('.plan__main button.plan-item__text')].some((el) => el.textContent.startsWith('Карточки: пункт'))`)
  check(
    'пункт плана: там перенесли, оценили и сменили главное, здесь набран текст — карточка на месте, в базе всё; закрыли — ушёл в свой день — Р-135',
    itemKept === 'Карточки: пункт, набрано' && itemStays === itemKept && item.text === itemKept &&
      item.plannedFor === next && item.estMin === 60 && !item.main && itemLeft === true,
    `в поле «${itemKept}»; «${item.text}» на ${item.plannedFor}, ${item.estMin} мин, главное ${item.main ?? false}; ушёл ${itemLeft}`,
  )

  // ─ Замысел пункта сменили там: строка и поле — новые, набранное здесь цело.
  await tap('Карточки: связь')
  await type(PLAN, 'Карточки: связь, набрано')
  const goalSeen = async () => [
    await value('select[name=plan-goal]'),
    await run(`${planRow('Карточки: связь')}?.querySelector('.plan-item__goal')?.textContent ?? ''`),
  ]
  const goalBefore = await goalSeen()
  await thereOn('/', async () => {
    await tap('Карточки: связь')
    await pickPlanGoal('Карточки: другой замысел')
  })
  const goalAfter = await goalSeen()
  const linkKept = await value(PLAN)
  await type(PLAN, 'Карточки: связь')
  check(
    'пункт плана: замысел сменили там — в строке и в поле новый, набранный текст цел — Р-135, Р-138',
    goalBefore.join('|') === 'cards-замысел|Карточки: замысел' &&
      goalAfter.join('|') === 'cards-другой замысел|Карточки: другой замысел' && linkKept === 'Карточки: связь, набрано',
    `${goalBefore.join(', ')} → ${goalAfter.join(', ')}; в поле «${linkKept}»`,
  )

  // ─ Повтор: там оценка, здесь текст и правило — и у повтора, и у сегодняшнего пункта.
  const openRepeat = (text) => async () => {
    await unfold('Повторы')
    await tap(text)
  }
  await go('/inbox')
  await openRepeat('Карточки: повтор')()
  await press('.note__card button', 'Изменить')
  await type('input[name=repeat-until]', localDay(40))
  await type(REPEAT, 'Карточки: повтор, здесь')
  await thereOn('/inbox', async () => {
    await openRepeat('Карточки: повтор')()
    await press('.note__card .chip', '30 мин')
  })
  await saveText()
  await submit('input[name=repeat-until]')
  const pattern = await stored('notes', 'cards-повтор')
  const patternItem = await stored('notes', TODAY_ITEM)
  check(
    'повтор: там оценка, здесь текст и правило — верно всё, у сегодняшнего пункта тоже — Р-135',
    pattern.text === 'Карточки: повтор, здесь' && pattern.estMin === 30 && pattern.repeat.until === localDay(40) &&
      patternItem.text === 'Карточки: повтор, здесь' && patternItem.estMin === 30,
    `«${pattern.text}», ${pattern.estMin} мин, до ${pattern.repeat?.until}; пункт «${patternItem.text}», ${patternItem.estMin} мин`,
  )
  await type(REPEAT, 'Карточки: повтор, набрано')
  // Там его карточка всё ещё открыта.
  await thereOn('/inbox', () => press('.note__card button', 'Остановить повтор'))
  await saveText()
  const stopText = await told()
  const stopKept = await value(REPEAT)
  const stopped = [await stored('notes', 'cards-повтор'), await stored('notes', TODAY_ITEM)]
  await press('[role=alert] button', 'Вернуть с моей правкой')
  await sleep(600)
  const returned = [await stored('notes', 'cards-повтор'), await stored('notes', TODAY_ITEM)]
  check(
    'повтор остановили там: ни он, ни пункт не вернулись, набранное на месте, вопрос; «Вернуть» — оба, с правкой — Р-135',
    has(stopText, GONE) && stopKept === 'Карточки: повтор, набрано' && stopped.every((each) => each.deleted === true) &&
      returned.every((each) => !each.deleted && each.text === 'Карточки: повтор, набрано'),
    `«${stopText}»; удалены ${stopped.map((each) => each.deleted)}; потом «${returned.map((each) => each.text).join('», «')}»`,
  )

  // ─ Замысел: нетронутый идёт за записью; удалили там — экран с набранным остаётся.
  await go('/goal/cards-замысел')
  // Дело здесь набрано, а там его поставили в план и выбрали «дальше» другое: карточка на месте.
  await tap('Карточки: первое')
  await type(NOTE, 'Карточки: первое, набрано')
  await thereOn('/goal/cards-замысел', async () => {
    await tap('Карточки: второе')
    await press('button', 'Сделать следующим')
    await tap('Карточки: первое')
    await press('.note__card button', 'На завтра')
  })
  const goalTaskKept = [await value(NOTE), await run(`document.querySelector('.goal-next__text')?.textContent ?? ''`)]
  await saveText()
  const goalTask = await stored('notes', 'cards-первое')
  await tap('Карточки: первое, набрано')
  await sleep(300)
  const goalTaskRow = await run(`${planRow('Карточки: первое, набрано')}?.innerText.replace(/\\s+/g, ' ') ?? ''`)
  check(
    'дело на экране замысла: там поставили в план и выбрали «дальше» другое, здесь набран текст — карточка на месте, в базе всё — Р-135, Р-139',
    goalTaskKept.join('|') === 'Карточки: первое, набрано|Карточки: второе' && goalTask.text === 'Карточки: первое, набрано' &&
      goalTask.plannedFor === next && has(goalTaskRow, 'в плане на'),
    `${goalTaskKept.join('|')}; «${goalTask.text}» на ${goalTask.plannedFor}; строка «${goalTaskRow}»`,
  )

  await press('button', 'Править')
  await thereOn('/goal/cards-замысел', async () => {
    await press('button', 'Править')
    await type(GOAL, 'Карточки: замысел, оттуда')
    await saveText()
  })
  const goalFollowed = await value(GOAL)
  await type(GOAL, 'Карточки: замысел, набрано')
  // «Править» там уже раскрыто: экран тот же.
  await thereOn('/goal/cards-замысел', () => press('.goal-form button', 'Удалить'))
  await saveText()
  const goalText = await told()
  const goalKept = await value(GOAL)
  const goalGone = await stored('notes', 'cards-замысел')
  await press('[role=alert] button', 'Оставить удалённой')
  const goalClosed = await waitFor(hasOnPage('Замысел не найден'), 3000)
  check(
    'замысел: не тронут — текст оттуда; удалили там — не воскрес, набранное на месте, вопрос — Р-135',
    goalFollowed === 'Карточки: замысел, оттуда' && has(goalText, GONE) && goalKept === 'Карточки: замысел, набрано' &&
      goalGone.deleted === true && goalClosed,
    `«${goalFollowed}»; «${goalText}»; в поле «${goalKept}»; ${await hash()}`,
  )

  // ─ Шаблон: набрано здесь, там переименовали; потом список и там и тут; потом удалили там.
  const NAME = 'input[name=template-name]'
  const ITEM = 'input[name=template-item]'
  await go('/templates')
  await tap('Карточки: шаблон')
  await thereOn('/templates', async () => {
    await tap('Карточки: шаблон')
    await type(NAME, 'Карточки: будни')
    await submit(NAME)
  })
  const nameFollowed = await value(NAME)
  await type(ITEM, 'Растяжка')
  await there(async () => {
    await type(NAME, 'Карточки: рабочий')
    await submit(NAME)
  })
  const itemsKept = await value(ITEM)
  await submit(NAME)
  const merged = await stored('templates', 'cards-шаблон')
  const nameAfter = await value(NAME)
  const savedLine = await onScreen('Сохранено')
  check(
    'шаблон: не тронут — имя оттуда; набран пункт, там переименовали — набранное на месте, после «Сохранить» имя новое и пункты мои — Р-135',
    nameFollowed === 'Карточки: будни' && itemsKept === 'Растяжка' && merged.name === 'Карточки: рабочий' &&
      merged.items.map((each) => each.title).join() === 'Растяжка,Почта' && nameAfter === merged.name && savedLine === true,
    `«${nameFollowed}»; «${merged.name}»: ${merged.items.map((each) => each.title).join(', ')}; в поле «${nameAfter}»`,
  )
  await type(ITEM, 'Пробежка')
  await there(async () => {
    await type(ITEM, 'Бассейн')
    await submit(NAME)
  })
  await submit(NAME)
  const listText = await told()
  const list = await stored('templates', 'cards-шаблон')
  await press('[role=alert] button', 'Понятно')
  await type(ITEM, 'Лыжи')
  await there(async () => {
    await press('.cat__body button', 'Удалить шаблон')
    await sleep(500)
  })
  await submit(NAME)
  const templateText = await told()
  const templateKept = await value(ITEM)
  const templateGone = await stored('templates', 'cards-шаблон')
  await press('[role=alert] button', 'Оставить удалённой')
  const templateRow = await waitFor(`document.querySelector(${JSON.stringify(NAME)}) === null`, 3000)
  check(
    'шаблон: список и там и тут — остался здешний, сказано; удалили там — не воскрес, набранное на месте, вопрос — Р-135',
    has(listText, 'пункты') && list.items[0].title === 'Пробежка' && has(templateText, GONE) && templateKept === 'Лыжи' &&
      templateGone.deleted === true && templateRow,
    `«${listText}»; ${list.items[0].title}; «${templateText}»; в поле «${templateKept}»`,
  )
}

async function unfoldAll() {
  for (let round = 0; round < 3; round++) {
    await act(`document.querySelectorAll('.fold__btn[aria-expanded="false"]').forEach((el) => el.click())`)
    await sleep(400)
  }
}

/**
 * Экраны на копии настоящих данных. Копия загружается тем же путём, что
 * у человека, — «Восстановить из копии», — и каждый экран открывается со
 * всеми развёрнутыми блоками: ошибка на кривой записи прячется именно
 * в свёрнутом. Условие прохода прежнее — ни одной ошибки в консоли.
 *
 * Данные остаются во временном профиле браузера и удаляются вместе с ним.
 */
async function dataScreens(file) {
  await send('Runtime.enable')
  await send('Page.enable')
  await send('DOM.enable')

  await open(APP, hasOnPage('Сегодня'))

  await go('/settings')
  await unfold('Экспорт и импорт')
  // Поле копии: у него в списке типов есть text/plain.
  const field = await send('Runtime.evaluate', {
    expression: `document.querySelector('input[type=file][accept*="text/plain"]')`,
  })
  const objectId = field?.result?.objectId
  check('поле «Восстановить из копии» найдено', Boolean(objectId))
  if (!objectId) return

  await send('DOM.setFileInputFiles', { files: [file], objectId })
  await sleep(3000)
  const restored = await screen()
  const loaded = /Загружено записей: (\d+)/.exec(restored.replace(/ /g, ' '))
  check('копия загрузилась через «Восстановить из копии»', loaded !== null, loaded?.[0] ?? restored.slice(0, 160))

  // Итоги месяца и года — с Этапа 8: на настоящих данных у них больше всего чисел (Р-68).
  const routes = [
    '/', '/time', '/inbox', '/time/categories', '/templates', '/review', '/month', '/year', '/feed', '/help', '/settings',
  ]

  for (const route of routes) {
    await go(route)
    await unfoldAll()
    const text = await screen()
    check(
      `${route} — открылся на настоящих данных, всё развёрнуто`,
      text.trim().length > 0 && !has(text, 'База не открылась') && !has(text, 'не прочитались'),
      text.replace(/\s+/g, ' ').slice(0, 80),
    )
  }
}

// ─── Начало части ──────────────────────────────────────────────────────────

/**
 * Записи, которые части оставили бы прежние сценарии, — той же формы, что в
 * базе. Каждый набор — то, что лежит в базе после: `day` — `scenario`,
 * `notes` — `notesScenario` и `syncScenario`, `plan` — `planScenario`, `review` — `reviewScenario`;
 * `polish` — ещё и учёт 2024 года. Удалённое — тоже: оно не должно всплывать.
 */
function seedRecords(name) {
  const at = new Date().toISOString()
  const [today, yesterday] = [localDay(), localDay(-1)]
  const note = (id, text, kind, capturedOn, more = {}) =>
    ({ id, updatedAt: at, text, kind, capturedOn, plannedFor: null, status: 'open', ...more })
  const block = (id, date, categoryId, minutes, more = {}) => ({ id: `seed-${id}`, updatedAt: at, date, categoryId, minutes, ...more })
  const goal = '01JABCDEFGHJKMNPQRSTVWX001'
  const filter = note('01JABCDEFGHJKMNPQRSTVWX002', 'Купить фильтр для воды', 'task', today)

  const day = {
    categories: [
      { id: 'cat:бег', updatedAt: at, name: 'Бег', order: 5, kind: 'neutral' },
      { id: 'cat:подкаст', updatedAt: at, name: 'Подкаст', order: 6, kind: 'neutral', deleted: true, movedTo: 'cat:прочее' },
    ],
    time: [
      block('walk', today, 'cat:прогулка', 40, { note: 'по набережной' }),
      block('timer', today, 'cat:зарядка', 25),
      block('read', today, 'cat:чтение', 60, { bgCategoryId: 'cat:прочее' }),
      block('retro', yesterday, 'cat:зарядка', 25),
      block('past', yesterday, 'cat:чтение', 30),
      block('gone', today, 'cat:чтение', 90, { deleted: true }),
      block('run', '2026-02-03', 'cat:бег', 30),
      block('book', '2026-02-03', 'cat:чтение', 45, { bgCategoryId: 'cat:прогулка' }),
    ],
    notes: [
      filter,
      note('01JABCDEFGHJKMNPQRSTVWX003', 'Статья про сон\nhttps://example.com/son?a=1&b=2', 'task', today),
      note('from-file', 'Мысль с другого устройства', 'thought', null),
    ],
  }
  const shelf = note('01JABCDEFGHJKMNPQRSTVWX005', 'Починить полку', 'task', '2026-03-12')
  const notes = {
    ...day,
    time: [...day.time, block('offline', today, 'cat:прогулка', 30), block('phone', '2026-02-03', 'cat:бег', 15)],
    notes: [
      { ...filter, refs: [`note:${goal}`] },
      ...day.notes.slice(1),
      note(goal, 'Выучить испанский', 'goal', today),
      note('01JABCDEFGHJKMNPQRSTVWX004', 'Старая мысль из блокнота', 'thought', null),
      shelf,
    ],
  }
  const plan = {
    ...notes,
    notes: [
      ...notes.notes.filter((each) => each !== shelf),
      { ...shelf, plannedFor: localDay(1), estMin: 1020 },
      note('01JABCDEFGHJKMNPQRSTVWX006', 'Позвонить в сервис', 'task', today, { plannedFor: today, status: 'done', doneOn: today, estMin: 30 }),
      note('plan-old', 'Позавчерашний пункт', 'task', localDay(-2)),
      note('plan-y1', 'Вчерашний пункт', 'task', yesterday, { plannedFor: today }),
      note('plan-y2', 'Ещё вчерашний пункт', 'task', yesterday, { plannedFor: today }),
      note('smoke-late', 'Полить кактус', 'task', yesterday, { plannedFor: yesterday, status: 'done', doneOn: today }),
    ],
  }
  const monday = -((new Date().getDay() + 6) % 7)
  // К обзору — прошлая неделя, в воскресенье — текущая (`dueWeek` приложения).
  const week = localDay(monday === -6 ? monday : monday - 7)
  const review = {
    ...plan,
    notes: [
      ...plan.notes,
      note('01JABCDEFGHJKMNPQRSTVWX007', 'Наблюдение прогона', 'thought', today),
      note('01JABCDEFGHJKMNPQRSTVWX008', 'Разобрать антресоль', 'task', localDay(-60)),
      note('01JABCDEFGHJKMNPQRSTVWX009', 'Мысль месячной давности', 'thought', localDay(monday - 28 + 2)),
    ],
    reviews: [{ id: `review:${week}`, updatedAt: at, weekStart: week, doneAt: at, refs: ['note:01JABCDEFGHJKMNPQRSTVWX007'] }],
  }
  const polish = { ...review, time: [...review.time, block('old', '2024-08-01', 'cat:чтение', 70)] }
  return { day, notes, plan, review, polish }[name]
}

/**
 * Начало части: пустая база наполняется набором `seedRecords` — через
 * «Восстановить из копии», как у человека, — и ставятся настройки, которые
 * к этому месту оставлял прежний прогон одной цепочкой: приветствие закрыто,
 * на «Вопрос недели» отвечено, уведомления разрешены; после заметок — ещё
 * и токен вписан, а синхронизация выключена.
 */
async function seed(name) {
  await send('Runtime.enable')
  await send('Page.enable')
  await send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: profile })
  await open(APP, hasOnPage('С чего начать'))
  await grantNotifications()

  const file = join(profile, 'seed.json')
  writeFileSync(file, JSON.stringify({ schemaVersion: 4, exportedAt: new Date().toISOString(), data: seedRecords(name) }))
  await go('/settings')
  // Ждать экран, а не паузу: части начинают разом, и машина в этот миг занята.
  const copyField = `document.querySelector('input[type=file][accept*="text/plain"]')`
  await waitFor(`[...document.querySelectorAll('.fold__btn')].some((el) => el.textContent.trim() === 'Экспорт и импорт')`)
  await unfold('Экспорт и импорт')
  await waitFor(copyField)
  const field = await send('Runtime.evaluate', { expression: copyField })
  await send('DOM.setFileInputFiles', { files: [file], objectId: field.result.objectId })
  if (!(await waitFor(hasOnPage('Загружено записей:')))) throw new Error(`начало части: набор «${name}» не загрузился`)

  const synced = name !== 'day'
  const settings = [['demoOffered', true], ['welcomeDone', true], ...(synced ? [['syncEnabled', false]] : [])]
  const family = synced ? { token: [['token', GOOD_TOKEN], ['expires', TOKEN_EXPIRES]], repos: [['deluvremya', REPO]] } : {}
  await run(`(async () => {
    const put = (name, stores) => new Promise((done, fail) => {
      const request = indexedDB.open(name)
      request.onerror = () => fail(request.error)
      request.onsuccess = () => {
        const tx = request.result.transaction(Object.keys(stores), 'readwrite')
        for (const [store, rows] of Object.entries(stores)) for (const [key, value] of rows) tx.objectStore(store).put({ key, value })
        tx.oncomplete = () => { request.result.close(); done(true) }
        tx.onerror = () => fail(tx.error)
      }
    })
    await put('deluvremya', { settings: ${JSON.stringify(settings)} })
    const family = ${JSON.stringify(family)}
    if (Object.keys(family).length > 0) {
      // Общую базу заводит приложение: открытая раньше него вышла бы пустой.
      for (let i = 0; !(await indexedDB.databases()).some((each) => each.name === 'family'); i++) {
        if (i === 100) throw new Error('начало части: приложение не завело базу family')
        await new Promise((done) => setTimeout(done, 100))
      }
      await put('family', family)
    }
  })()`)
  if (synced) await stuckAnswered()
  await reload()
}

const seedDay = () => seed('day')
const seedNotes = () => seed('notes')
const seedPlan = () => seed('plan')
const seedReview = () => seed('review')
const seedPolish = () => seed('polish')

/**
 * Импорт заметок принёс дело с мартовской датой: «Вопрос недели» (Р-128) спросил бы
 * о нём посреди чужих сценариев. На эту неделю он уже отвечен; своё — в `stuckScenario`.
 */
const stuckAnswered = () => stuckMemory({ week: thisMonday(), id: 'прогон', answered: true, asked: [] })

// ─── Прогон ────────────────────────────────────────────────────────────────

/**
 * Части прогона: идут разом, у каждой свой браузер и пустая база, внутри —
 * шаги подряд. Каждый `…Scenario` — ровно в одной части; забытый роняет прогон.
 * Куда вписать новый — `WHERE_NEW` ниже, его печатает и упавший прогон.
 */
const PARTS = {
  // Пустая база: установка, входящие, учёт, настройки, копия и импорт.
  base: [scenario, weekdaysScenario],
  // Синхронизация отправляет то, что завели заметки.
  notes: [seedDay, notesScenario, stuckAnswered, syncScenario],
  plan: [seedNotes, planScenario],
  // Обзор оставляет наблюдение — его ищет лента в `stageSixScenario`.
  review: [seedPlan, reviewScenario, stuckScenario, pastScenario, stageSixScenario, specialsScenario],
  // Распорядок последним: он меняет окно дня; прошлой дате нужен 2024 год из `monthScenario`.
  month: [
    seedReview,
    monthScenario,
    shiftsScenario,
    measureScenario,
    draftScenario,
    routineScenario,
    markScenario,
    routineSinceScenario,
  ],
  // Замер в «Настройках» и на «Учёте» и списки кладут всё своё сами; здесь — потому что часть короче прочих.
  work: [seedReview, productivityScenario, remindOnlyScenario, remindScenario, listScenario, listAllScenario, placeScenario, donePeriodScenario],
  // Уход с набранным (Р-132): свои записи и чистая история вкладки — отдельно от прочих.
  leave: [seedNotes, leaveScenario, tellAiScenario],
  // Остальные экраны — второй частью: вместе с первой не уложились бы в предел времени.
  leaveMore: [seedNotes, leaveMoreScenario, midnightScenario],
  // Одна запись в двух окнах (Р-134, Р-135): вторая вкладка — только в этих двух частях.
  windows: [seedNotes, windowsScenario],
  cards: [seedNotes, cardWindowsScenario],
  // Таймер у дела (Р-149): часы страницы и настройку таймера двигает сам — отдельно от прочих.
  // Листание дней (Р-155) — здесь же: кладёт своё и убирает, а часть короткая.
  timed: [seedNotes, futureDayScenario, timedThingScenario],
  // Соседа кладёт «Рядом», «Порядок один» — доведение: демо проверяет, что в нём их нет.
  polish: [seedPolish, polishScenario, nearbyScenario, demoScenario, offlineScenario],
}

const WHERE_NEW = `
Новый сценарий — функция «…Scenario» и её имя в PARTS внизу scripts/smoke.mjs:
  · нужны записи другого сценария — в конец его части (или вызвать из него самого);
  · своих данных хватает — в самую короткую часть: время частей — в итоге прогона.
Части не видят записей друг друга; что лежит в базе в начале части — seedRecords там же.`

// Прогон на копии настоящих данных (`--data`) — отдельной частью, и только она. Имя функции —
// не на «Scenario»: обычный прогон её не ведёт, и забытой она не считается.
if (DATA !== null) {
  process.env.SMOKE_DATA = DATA
  process.argv.splice(2, Infinity, 'data')
  PARTS.data = [() => dataScreens(DATA)]
}

if (!process.env.SMOKE_PART_CHILD) process.on('exit', (code) => code && console.error(WHERE_NEW))

// Собираем сами, а не полагаемся на dist от прошлого раза. Прогон,
// который молча проверяет вчерашнюю сборку, хуже отсутствующего:
// он показывает зелёное на сломанном коде.
const steps = await splitRun(import.meta.url, PARTS, () => build({ root: ROOT, logLevel: 'warn' }))

let server
let browser
let profile

process.on('exit', () => browser?.kill())

try {
  if (DATA !== null && !existsSync(DATA)) throw new Error(`Файла копии нет: ${DATA}`)
  server = await startServer()
  profile = mkdtempSync(join(tmpdir(), 'deluvremya-smoke-'))
  browser = spawn(
    findBrowser(),
    [
      '--headless=new',
      '--remote-debugging-port=0',
      // Пустой временный профиль: своей базы у прогона нет и быть не должно.
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--disable-gpu',
      'about:blank',
    ],
    { stdio: 'ignore' },
  )

  await connect(await pageSocket())
  await runSteps(steps, checks)
} catch (failure) {
  problems.push(failure instanceof Error ? failure.message : String(failure))
} finally {
  socket?.close()
  browser?.kill()
  await server?.close()
}

// Браузер отпускает профиль не мгновенно, и на Windows удаление сразу
// после kill падает с EPERM. Не удалось — не беда: это папка во временных.
await sleep(500)
if (profile) {
  try {
    rmSync(profile, { recursive: true, force: true })
  } catch {
    // Останется до следующей уборки временных файлов.
  }
}

const failed = checks.filter((each) => !each.passed)

for (const each of checks) {
  console.log(`${each.passed ? '  ok' : 'НЕТ '} ${each.what}${each.seen ? ` — ${each.seen}` : ''}`)
}

if (problems.length > 0) {
  console.log('\nБраузер сообщил об ошибках:')
  for (const problem of problems) console.log(`  ${problem}`)
}

const bad = failed.length > 0 || problems.length > 0
console.log(
  bad
    ? `\nЧасть не прошла: проверок ${checks.length}, не сошлось ${failed.length}, ошибок ${problems.length}`
    : `\nЧасть прошла: ${checks.length} проверок, ошибок нет`,
)

// Список проверок длинный, и его начало теряется в обрезанном выводе.
// Несошедшееся повторяется в самом конце, где его видно сразу.
if (bad) {
  console.log('\nНе сошлось:')
  for (const each of failed) {
    console.log(`  ${each.what}${each.seen ? ` — ${each.seen}` : ''}`)
  }
  for (const problem of problems) console.log(`  ошибка браузера: ${problem}`)
}

await reportPart(checks, problems)
process.exit(bad ? 1 : 0)
