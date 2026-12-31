import { useEffect } from 'react'
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom'
import { config } from './app/config.ts'
import { db, sync } from './app/core.ts'
import { reminders } from './notify.ts'
import { CoreProvider } from './shared/ui/core.tsx'
import { Layout, type Tab } from './shared/ui/Layout.tsx'
import { TaskRemindsContext } from './ui/reminds.ts'
import { useScreenNames } from './ui/useScreenNames.ts'
import { taskReminds } from './screens/taskReminds.ts'
import { Today } from './screens/Today.tsx'
import { Ask } from './screens/Ask.tsx'
import { Feed } from './screens/Feed.tsx'
import { Goal } from './screens/Goal.tsx'
import { Help } from './screens/Help.tsx'
import { Inbox } from './screens/Inbox.tsx'
import { List } from './screens/List.tsx'
import { Month } from './screens/Month.tsx'
import { Review } from './screens/Review.tsx'
import { Settings } from './screens/Settings.tsx'
import { Time } from './screens/Time.tsx'
import { Work } from './screens/Work.tsx'
import { Year } from './screens/Year.tsx'
import { Templates } from './modules/notes/Templates.tsx'
import { Categories } from './modules/time/Categories.tsx'
import { watchMeasure } from './modules/time/measureStore.ts'
import { watchCategoryMerges } from './modules/time/useCatalog.ts'
import { WorkKinds } from './modules/productivity/WorkKinds.tsx'

/**
 * Роутинг через хеш: на GitHub Pages обычные пути дают 404 при обновлении
 * страницы — сервер ищет файл, которого нет. Всё после # до сервера не доходит.
 *
 * Синхронизация запускается здесь, один раз на приложение: проход идёт
 * по таймеру и по событиям и не зависит от того, какой экран открыт.
 * Не настроена — проход ничего не делает и в сеть не ходит.
 *
 * Слияние одноимённых категорий (Р-29) — тоже здесь и тоже одно: оно
 * пишет в базу, и каждый открытый экран писал бы то же самое.
 *
 * План звонков (Р-118) — тоже: он следует за любой правкой. Напоминания
 * не включены в выбранный час — в сеть не ходит; в демо звонка нет.
 *
 * Общий интерфейс ядра — нижняя панель, «Настройки синхронизации», «Что
 * нового» — берёт базу и синхронизацию из `CoreProvider` (Я-03 «FamilyCore»).
 */
export function App() {
  useEffect(() => sync?.startAutoSync(), [])
  useEffect(() => watchCategoryMerges(), [])
  useEffect(() => reminders.bell?.start(), [])
  // Замер — настройка, а не запись (Р-123): сам план звонков о нём не узнал бы.
  useEffect(() => watchMeasure(() => void reminders.bell?.replan().catch(() => undefined)), [])

  return (
    <CoreProvider value={{ config, db, sync }}>
      <HashRouter>
        <Routes>
          <Route path="/" element={<Shell />}>
            <Route index element={<Today />} />
            <Route path="inbox" element={<Inbox />} />
            {/* Экран замысла (Р-103): не вкладка — список замыслов блоком на «Заметках». */}
            <Route path="goal/:id" element={<Goal />} />
            {/* Экран списка (Р-141): вход — «Списки» на «Сегодня». */}
            <Route path="list/:id" element={<List />} />
            <Route path="settings" element={<Settings />} />
            {/* Цель ярлыка «Учесть время» (`?go=time`, Р-16): адрес не меняется. */}
            <Route path="time" element={<Time />} />
            <Route path="time/categories" element={<Categories />} />
            <Route path="templates" element={<Templates />} />
            {/* Обзор недели (Р-41): неделя — в `?week=`, без него — неделя к обзору. */}
            <Route path="review" element={<Review />} />
            {/* Итоги месяца (Р-54): месяц — в `?m=ГГГГ-ММ`, без него — месяц по умолчанию. */}
            <Route path="month" element={<Month />} />
            {/* Итоги года (Р-57): год — в `?y=ГГГГ`. */}
            <Route path="year" element={<Year />} />
            {/* Лента (Р-62): не вкладка — её открывают не каждый день. */}
            <Route path="feed" element={<Feed />} />
            {/* Продуктивность (Р-112): не вкладка — карточкой в «Итогах и истории». */}
            <Route path="productivity" element={<Work />} />
            <Route path="productivity/kinds" element={<WorkKinds />} />
            {/* Справка (Р-64): вход — «?» рядом с шестерёнкой на главном. */}
            <Route path="help" element={<Help />} />
            {/* «Спросить ИИ» (Р-113): не вкладка — вход значком в шапке главного (Я-50 «FamilyCore»). */}
            <Route path="ai" element={<Ask />} />
            {/* Незнакомый адрес — на главный. Так и ярлык на экран, которого
                ещё нет, открывает приложение, а не пустоту. */}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </HashRouter>
    </CoreProvider>
  )
}

/**
 * Нижняя панель ядра со своими вкладками. Подписи — из настроек устройства
 * (Р-26), адреса — постоянные: ярлыки и ссылки от названий не зависят.
 * Придёт ли напоминание о деле, карточки узнают из `TaskRemindsContext` (Р-154).
 */
function Shell() {
  const names = useScreenNames()
  const tabs: readonly Tab[] = [
    { to: '/', name: names.today, end: true },
    { to: '/time', name: names.time, end: false },
    { to: '/inbox', name: names.inbox, end: false },
  ]
  return (
    <TaskRemindsContext value={taskReminds}>
      <Layout tabs={tabs} />
    </TaskRemindsContext>
  )
}
