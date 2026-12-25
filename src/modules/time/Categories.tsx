import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { db } from '../../app/core.ts'
import { ulid } from '../../shared/core/id.ts'
import type { Edited } from '../../shared/core/edited.ts'
import type { Category, Preset } from '../../app/model.ts'
import { EditedNote } from '../../shared/ui/EditedNote.tsx'
import { Fold } from '../../shared/ui/Fold.tsx'
import { differs } from '../../shared/ui/leave.ts'
import { useUnsaved } from '../../shared/ui/useUnsaved.ts'
import type { TimeBlock } from '../../app/model.ts'
import {
  activeCategories,
  archivedCategories,
  blocksUsing,
  CATEGORY_PARAM,
  createCategory,
  createPreset,
  MINUTES_PER_DAY,
  nameProblem,
  presetProblem,
  presetsOf,
  removeCategoryPlan,
  restoreCategory,
  type CategoryKind,
  type RemovePlan,
} from './categories.ts'
import {
  byGroup,
  groupKey,
  groupNames,
  hasGroups,
  moveGroup,
  moveInGroup,
  renameGroup,
  setGroup,
  ungroup,
  type Group,
} from './groups.ts'
import {
  deleteConfirm,
  GROUP_EMPTY,
  KIND_LABELS,
  moveLine,
  NAME_PROBLEMS,
  NO_GROUP,
  NORM_PROBLEMS,
  normSinceText,
  normText,
  PRESET_PROBLEMS,
  presetLabel,
} from './labels.ts'
import { normInput, normSince, readNorm, withNorm, type NormInput } from './period.ts'
import { useFollowing } from '../../ui/following.ts'
import { useToday } from '../../shared/ui/useToday.ts'
import { useBlocks } from './useBlocks.ts'
import { useCatalog } from './useCatalog.ts'
import { Card, useCards, useTyped, type Cards } from '../../ui/card.ts'
import { quoted } from '../../ui/screenNames.ts'
import { useScreenNames } from '../../ui/useScreenNames.ts'

const KINDS: readonly CategoryKind[] = ['useful', 'neutral', 'idle']

/** Запись в базу с текстом ошибки наружу. */
type Save = (write: () => Promise<unknown>) => Promise<void>

function describe(error: unknown): string {
  return error instanceof Error ? error.message : 'Неизвестная ошибка'
}

/** Якорь карточки категории — к ней прокручивает `?c=<id>`. */
function categoryAnchor(id: string): string {
  return `category-${id}`
}

/**
 * Кнопка в одно касание (Р-134): правит категорию, какая лежит сейчас, а не ту,
 * что на экране. Удалённую в другом окне не возвращает.
 */
const change = (id: string, patch: Partial<Category>) =>
  db.update('categories', id, (fresh) => ({ ...fresh, ...patch }))

/** То же для порядка и групп: они живут в нескольких категориях сразу. */
const rearrange = (plan: (fresh: Category[]) => Category[]) => db.updateMany('categories', plan)

/** Блоки — первыми: прерванная посередине запись оставит живую категорию без блоков, а не блоки без категории. */
async function writeRemoval(plan: RemovePlan): Promise<void> {
  await db.putMany('time', plan.blocks)
  await db.putMany('presets', plan.presets)
  await db.putMany('categories', plan.categories)
}

/**
 * Категории и кнопки: порядок, название, признак, кнопки категории,
 * архив, удаление.
 *
 * Архив — для категории, которой больше не размечают, но чьи блоки
 * остаются под своим именем: она пропадает из кнопок и выбора, а в итогах
 * остаётся. Удаление — пустой сразу, с блоками только переносом их
 * в другую категорию (Р-22).
 */
export function Categories() {
  const catalog = useCatalog()
  const time = useBlocks()
  const names = useScreenNames()
  const [open, setOpen] = useState<string | null>(null)
  /** Набранное в раскрытой карточке (Р-132); «Новая категория» и имя группы — не в счёт. */
  const { cards, typed } = useTyped(useCards(() => setOpen(null)))
  /**
   * Где стоит раскрытая карточка (Р-134). Пока в ней набрано, она остаётся там
   * же: удаление, архив или другая группа из соседнего окна унесли бы её вместе
   * с набранным.
   */
  const [place, setPlace] = useState<Category | null>(null)
  const opened = catalog.categories.find((each) => each.id === open) ?? null
  if (!typed && place !== opened) setPlace(opened)
  const [error, setError] = useState('')
  const [params, setParams] = useSearchParams()

  // Долгий тап по строке кнопок: `?c=<id>` раскрывает карточку категории.
  // Параметр снимается, как `open` в «Заметках»: «назад» и перезагрузка его
  // не повторяют. Неизвестный id ничего не раскроет — экран как обычно.
  const wanted = params.get(CATEGORY_PARAM)
  const [scrollTo, setScrollTo] = useState<string | null>(null)
  useEffect(() => {
    if (!wanted) return
    setOpen(wanted)
    setScrollTo(wanted)
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        next.delete(CATEGORY_PARAM)
        return next
      },
      { replace: true },
    )
  }, [wanted, setParams])

  const loaded = catalog.status === 'ready' && time.status === 'ready'
  useEffect(() => {
    if (scrollTo === null || !loaded) return
    const target = scrollTo
    setScrollTo(null)
    requestAnimationFrame(() => document.getElementById(categoryAnchor(target))?.scrollIntoView({ block: 'start' }))
  }, [scrollTo, loaded])

  const save: Save = async (write) => {
    setError('')
    try {
      await write()
    } catch (failure) {
      setError(describe(failure))
    }
  }

  const laid =
    typed && place !== null
      ? catalog.categories.map((each) =>
          each.id === place.id
            ? { ...each, group: place.group, archived: place.archived, deleted: place.deleted }
            : each,
        )
      : catalog.categories
  const active = activeCategories(laid)
  const archived = archivedCategories(laid)
  // По группам (Р-81), если они есть; иначе — одним списком без заголовка, как
  // прежде. Список тот же: первая группа карточку на месте не пересоздаёт.
  const grouped = hasGroups(laid)
  const groups = byGroup(active, laid, (category) => category.id)
  const named = groups.filter((group) => group.key !== null).length

  const row = (category: Category, index: number, list: readonly Category[], blocks: TimeBlock[]) => (
    <CategoryRow
      key={category.id}
      // Сама запись, а не её копия с удержанным местом: по ней карточка узнаёт о правке.
      category={catalog.categories.find((each) => each.id === category.id) ?? category}
      categories={catalog.categories}
      presets={catalog.presets}
      blocks={blocks}
      open={open === category.id}
      first={index === 0}
      last={index === list.length - 1}
      cards={cards}
      onToggle={() => cards.ask(() => setOpen(open === category.id ? null : category.id))}
      save={save}
    />
  )

  /** Первая группа меняет раскладку экрана целиком, и раскрытая карточка создаётся заново. */
  function restore(category: Category) {
    const go = () =>
      void save(() =>
        rearrange((fresh) =>
          fresh
            .filter((each) => each.id === category.id && each.archived)
            .map((each) => restoreCategory(fresh, each)),
        ),
      )
    if (!grouped && category.group) cards.ask(go)
    else go()
  }

  return (
    <>
      <header className="screen-head">
        <Link className="back" to="/time">
          ← {names.time}
        </Link>
        <h1>Категории</h1>
        <p className="muted">
          Порядок здесь — порядок кнопок на экране дня. Группа ставится в карточке категории: кнопки и итоги
          встают по группам. Признак категории нужен только обзору недели:
          на экране дня он ничего не красит. Норма недели «не меньше» видна на экране {quoted(names.time)},
          «не больше» — только в обзоре недели.
        </p>
      </header>

      {catalog.status === 'failed' && <p className="error">Категории не прочитались: {catalog.error}</p>}
      {time.status === 'failed' && <p className="error">Блоки времени не прочитались: {time.error}</p>}
      {error && <p className="error">Не записалось: {error}</p>}

      {/* Без блоков не посчитать, что удаление перенесёт: ждём и их. */}
      {catalog.status === 'ready' && time.status === 'ready' && (
        <>
          {groups.map((group, index) => (
            <section className="block" key={group.key ?? ''}>
              {grouped && (
                <GroupHead group={group} first={index === 0} last={index >= named - 1} cards={cards} save={save} />
              )}
              <ul className="plain">
                {group.items.map((category, at) => row(category, at, group.items, time.blocks))}
              </ul>
            </section>
          ))}

          <NewCategory categories={catalog.categories} save={save} />

          {archived.length > 0 && (
            <Fold id="time:categories:archive" title="Архив" summary={archived.length} folded>
              <ul className="plain">
                {archived.map((category) => (
                  <li key={category.id} className="cat">
                    <div className="cat__head">
                      <span className="cat__name">{category.name}</span>
                      <button type="button" className="link-btn" onClick={() => restore(category)}>
                        Вернуть
                      </button>
                    </div>
                    {/* Из архива удаляется так же, как рабочая: возвращать ради этого незачем. */}
                    <RemoveCategory
                      category={category}
                      categories={catalog.categories}
                      presets={catalog.presets}
                      blocks={time.blocks}
                      save={save}
                    />
                  </li>
                ))}
              </ul>
            </Fold>
          )}
        </>
      )}
    </>
  )
}

function CategoryRow({
  category,
  categories,
  presets,
  blocks,
  open,
  first,
  last,
  cards,
  onToggle,
  save,
}: {
  category: Category
  categories: Category[]
  presets: Preset[]
  blocks: TimeBlock[]
  open: boolean
  first: boolean
  last: boolean
  /** Счёт набранного у списка, который держит открытую карточку (Р-132). */
  cards: Cards
  onToggle: () => void
  save: Save
}) {
  const own = presetsOf(presets, category.id)

  function move(step: -1 | 1) {
    void save(() => rearrange((fresh) => moveInGroup(fresh, category.id, step)))
  }

  return (
    <li className="cat" id={categoryAnchor(category.id)}>
      <div className="cat__head">
        <button type="button" className="plain-btn cat__name" aria-expanded={open} onClick={onToggle}>
          {category.name}
        </button>
        <span className="muted cat__presets">{own.map((each) => presetLabel(each.minutes)).join(' ')}</span>
        <button
          type="button"
          className="icon-btn"
          aria-label={`${category.name} — выше`}
          disabled={first}
          onClick={() => move(-1)}
        >
          ↑
        </button>
        <button
          type="button"
          className="icon-btn"
          aria-label={`${category.name} — ниже`}
          disabled={last}
          onClick={() => move(1)}
        >
          ↓
        </button>
      </div>

      {open && (
        <Card cards={cards}>
          <CategoryCard
            category={category}
            categories={categories}
            presets={presets}
            blocks={blocks}
            own={own}
            cards={cards}
            save={save}
          />
        </Card>
      )}
    </li>
  )
}

/** Карточка категории: живёт, пока раскрыта, — закрыли, и набранное в ней не всплывёт (Р-132). */
function CategoryCard({
  category,
  categories,
  presets,
  blocks,
  own,
  cards,
  save,
}: {
  category: Category
  categories: Category[]
  presets: Preset[]
  blocks: TimeBlock[]
  /** Кнопки этой категории. */
  own: Preset[]
  cards: Cards
  save: Save
}) {
  // Не тронули — в поле нынешнее имя, и писать нечего (Р-134).
  const name = useFollowing(category, (each) => each.name, !category.deleted)
  const [renamed, setRenamed] = useState<Edited<Category> | null>(null)
  const [minutes, setMinutes] = useState('')
  const [problem, setProblem] = useState('')
  useUnsaved(name.dirty || differs('', minutes))

  function rename(revive = false) {
    setRenamed(null)
    const found = nameProblem(categories, name.draft, category.id)
    if (found) {
      setProblem(NAME_PROBLEMS[found])
      return
    }
    setProblem('')
    void save(async () => {
      const saved = await db.putEdited(
        'categories',
        name.opened,
        { ...name.opened, name: name.draft.trim() },
        { untouched: { ...name.opened, name: name.start.trim() }, revive },
      )
      if (saved.kind !== 'gone') name.written(saved.record, name.draft)
      setRenamed(saved)
    })
  }

  function addPreset() {
    const value = Number(minutes)
    const found = presetProblem(presets, category.id, value)
    if (found) {
      setProblem(PRESET_PROBLEMS[found])
      return
    }
    setProblem('')
    void save(async () => {
      await db.put('presets', createPreset(category.id, value))
      setMinutes('')
    })
  }

  return (
    <div className="cat__body">
      <form
        className="row"
        onSubmit={(event) => {
          event.preventDefault()
          rename()
        }}
      >
        <input name="name" aria-label="Название" value={name.draft} onChange={(event) => name.set(event.target.value)} />
        <button type="submit" className="btn">
          Переименовать
        </button>
      </form>
      <EditedNote
        result={renamed}
        names={{ name: 'название' }}
        onRevive={() => rename(true)}
        onClose={() => {
          setRenamed(null)
          if (renamed?.kind === 'gone') name.reset()
        }}
      />

      <GroupPicker category={category} categories={categories} cards={cards} save={save} />

      <label className="field">
        <span>Для обзора недели</span>
        <select
          name="kind"
          value={category.kind}
          onChange={(event) =>
            void save(() => change(category.id, { kind: event.target.value as CategoryKind }))
          }
        >
          {KINDS.map((kind) => (
            <option key={kind} value={kind}>
              {KIND_LABELS[kind]}
            </option>
          ))}
        </select>
      </label>

      <NormForm category={category} save={save} />

      {own.length > 0 && (
        <div className="chips">
          {own.map((each) => (
            <button
              key={each.id}
              type="button"
              className="chip"
              aria-label={`Убрать кнопку ${presetLabel(each.minutes)}`}
              onClick={() => void save(() => db.remove('presets', each.id))}
            >
              {presetLabel(each.minutes)} ✕
            </button>
          ))}
        </div>
      )}

      {/* noValidate: пределы минут проверяет `presetProblem` и называет
          причину; браузер перехватил бы её своей подсказкой. */}
      <form
        className="row"
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          addPreset()
        }}
      >
        <input
          name="minutes"
          type="number"
          inputMode="numeric"
          min={1}
          max={MINUTES_PER_DAY}
          placeholder="минут"
          aria-label="Минут на новой кнопке"
          value={minutes}
          onChange={(event) => setMinutes(event.target.value)}
        />
        <button type="submit" className="btn" disabled={!minutes}>
          Добавить кнопку
        </button>
      </form>

      {problem && <p className="error">{problem}</p>}

      <div className="row row--wrap">
        <button
          type="button"
          className="btn"
          onClick={() => cards.ask(() => void save(() => change(category.id, { archived: true })))}
        >
          В архив
        </button>
      </div>

      <RemoveCategory category={category} categories={categories} presets={presets} blocks={blocks} save={save} />
    </div>
  )
}

/**
 * Удаление категории (Р-22): пустой — после подтверждения, с блоками —
 * только переносом их в другую рабочую. Одно и то же для рабочей
 * и архивной.
 */
function RemoveCategory({
  category,
  categories,
  presets,
  blocks,
  save,
}: {
  category: Category
  categories: Category[]
  presets: Preset[]
  blocks: TimeBlock[]
  save: Save
}) {
  /** Выбор, куда перенести блоки перед удалением. Null — не удаляем. */
  const [moving, setMoving] = useState<string | null>(null)
  const used = blocksUsing(blocks, category.id)
  const targets = activeCategories(categories).filter((each) => each.id !== category.id)

  function remove(moveTo: string | null) {
    if (used > 0 && moveTo === null) {
      setMoving('')
      return
    }
    if (used === 0 && !window.confirm(deleteConfirm(category.name))) return
    const plan = removeCategoryPlan(categories, presets, blocks, category.id, moveTo)
    if (plan) void save(() => writeRemoval(plan))
  }

  return (
    <div className="cat__remove">
      <button
        type="button"
        className="btn btn--danger"
        aria-label={`Удалить категорию «${category.name}»`}
        onClick={() => remove(null)}
      >
        Удалить
      </button>

      {moving !== null && (
        <div className="form">
          <p>{moveLine(category.name, used)}</p>
          <select
            name="move-target"
            aria-label="Куда перенести блоки"
            value={moving}
            onChange={(event) => setMoving(event.target.value)}
          >
            <option value="">— выберите категорию —</option>
            {targets.map((each) => (
              <option key={each.id} value={each.id}>
                {each.name}
              </option>
            ))}
          </select>
          <div className="form__actions">
            <button type="button" className="btn" onClick={() => setMoving(null)}>
              Отмена
            </button>
            <button type="button" className="btn btn--danger" disabled={!moving} onClick={() => remove(moving)}>
              Перенести и удалить
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * Норма недели (Р-45): дней с блоком не меньше, часов не меньше, часов не
 * больше. Пустое поле — без этого правила; все пустые — нормы нет.
 * noValidate: пределы проверяет `readNorm` и называет причину. Нетронутая
 * идёт за записью, набранное остаётся (Р-134).
 */
function NormForm({ category, save }: { category: Category; save: Save }) {
  const today = useToday()
  // Записанное пишется иначе, чем набрано: «1.5» — «1,5». Форма остаётся и сравнивает с ним.
  const form = useFollowing(category, (each) => normInput(each.norm), !category.deleted)
  const [problem, setProblem] = useState('')
  const [result, setResult] = useState<Edited<Category> | null>(null)
  useUnsaved(form.dirty)
  const since = category.norm ? normSince(category) : null

  function submit(revive = false) {
    setResult(null)
    const read = readNorm(form.draft)
    if ('problem' in read) {
      setProblem(NORM_PROBLEMS[read.problem])
      return
    }
    setProblem('')
    const clean = readNorm(form.start)
    void save(async () => {
      const saved = await db.putEdited('categories', form.opened, withNorm(form.opened, read.norm, today), {
        untouched: 'problem' in clean ? undefined : withNorm(form.opened, clean.norm, today),
        revive,
      })
      if (saved.kind !== 'gone') form.written(saved.record, form.draft)
      setResult(saved)
    })
  }

  const field = (key: keyof NormInput, label: string, mode: 'numeric' | 'decimal') => (
    <label className="field">
      <span>{label}</span>
      <input
        name={`norm-${key}`}
        inputMode={mode}
        value={form.draft[key]}
        onChange={(event) => form.set({ ...form.draft, [key]: event.target.value })}
      />
    </label>
  )

  return (
    <form
      className="form"
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        submit()
      }}
    >
      <p className="muted">
        {category.norm
          ? `Норма недели: ${normText(category.norm)}${since ? `, ${normSinceText(since)}` : ''}.`
          : 'Нормы недели нет.'}{' '}
        Пустое поле — без этого
        правила.
      </p>
      {field('minDays', 'Дней с блоком — не меньше', 'numeric')}
      {field('minHours', 'Часов — не меньше', 'decimal')}
      {field('maxHours', 'Часов — не больше', 'decimal')}
      {problem && <p className="error">{problem}</p>}
      <EditedNote
        result={result}
        names={{ norm: 'норма недели' }}
        onRevive={() => submit(true)}
        onClose={() => {
          setResult(null)
          if (result?.kind === 'gone') form.reset()
        }}
      />
      <div className="form__actions">
        <button type="submit" className="btn">
          Сохранить норму
        </button>
      </div>
    </form>
  )
}

function NewCategory({ categories, save }: { categories: Category[]; save: Save }) {
  const [name, setName] = useState('')
  const [problem, setProblem] = useState('')
  useUnsaved(differs('', name))

  function add() {
    const found = nameProblem(categories, name)
    if (found) {
      setProblem(NAME_PROBLEMS[found])
      return
    }
    setProblem('')
    void save(async () => {
      await db.put('categories', createCategory(categories, name, 'neutral', ulid()))
      setName('')
    })
  }

  return (
    <form
      className="form block"
      onSubmit={(event) => {
        event.preventDefault()
        add()
      }}
    >
      <label className="field">
        <span>Новая категория</span>
        <input name="category" value={name} onChange={(event) => setName(event.target.value)} />
      </label>
      {problem && <p className="error">{problem}</p>}
      <div className="form__actions">
        <button type="submit" className="btn btn--primary" disabled={!name.trim()}>
          Добавить
        </button>
      </div>
    </form>
  )
}

/**
 * Группа категории (Р-81): чипами из тех, что есть, или новой; «Без группы» —
 * тоже чип. Категория встаёт в конец выбранной группы.
 */
function GroupPicker({
  category,
  categories,
  cards,
  save,
}: {
  category: Category
  categories: Category[]
  cards: Cards
  save: Save
}) {
  const [fresh, setFresh] = useState('')
  useUnsaved(differs('', fresh))
  const current = category.group?.trim() ? groupKey(category.group) : null

  /** Другая группа — другой список: карточка создаётся заново, и набранное в ней — сначала вопрос. */
  function choose(name: string | null, own = false) {
    const go = () => {
      void save(() => rearrange((all) => setGroup(all, category.id, name)))
      if (own) setFresh('')
    }
    if ((name === null ? null : groupKey(name)) === current) go()
    else cards.ask(go, own)
  }

  return (
    <div className="field">
      <span>Группа — где кнопка и строка в итогах</span>
      <div className="chips" role="group" aria-label="Группа">
        {groupNames(categories).map((name) => (
          <button
            key={name}
            type="button"
            className={groupKey(name) === current ? 'chip chip--on' : 'chip'}
            aria-pressed={groupKey(name) === current}
            onClick={() => choose(name)}
          >
            {name}
          </button>
        ))}
        <button
          type="button"
          className={current === null ? 'chip chip--on' : 'chip'}
          aria-pressed={current === null}
          onClick={() => choose(null)}
        >
          {NO_GROUP}
        </button>
      </div>
      <form
        className="row"
        onSubmit={(event) => {
          event.preventDefault()
          if (fresh.trim()) choose(fresh, true)
        }}
      >
        <input
          name="new-group"
          aria-label="Новая группа"
          placeholder="Новая группа"
          value={fresh}
          onChange={(event) => setFresh(event.target.value)}
        />
        <button type="submit" className="btn" disabled={!fresh.trim()}>
          В новую группу
        </button>
      </form>
    </div>
  )
}

/**
 * Заголовок группы на экране категорий (Р-81): порядок групп, переименование,
 * «Убрать группу» — её категории уходят в «Без группы». У «Без группы» —
 * только заголовок: она всегда последняя.
 */
function GroupHead({
  group,
  first,
  last,
  cards,
  save,
}: {
  group: Group<Category>
  first: boolean
  last: boolean
  /** Счёт набранного в карточках: с новым именем группы и без группы они создаются заново (Р-132). */
  cards: Cards
  save: Save
}) {
  const [renaming, setRenaming] = useState(false)
  const [name, setName] = useState(group.name ?? '')
  const [problem, setProblem] = useState('')
  useUnsaved(renaming && differs(group.name, name))
  const key = group.key
  if (key === null) return <h2 className="cat-group__name">{NO_GROUP}</h2>

  function rename(target: string) {
    if (!name.trim()) {
      setProblem(GROUP_EMPTY)
      return
    }
    setProblem('')
    cards.ask(() => {
      setRenaming(false)
      void save(() => rearrange((fresh) => renameGroup(fresh, target, name)))
    })
  }

  return (
    <>
      <div className="cat-group__head">
        <h2 className="cat-group__name">{group.name}</h2>
        <button
          type="button"
          className="icon-btn"
          aria-label={`Группа «${group.name}» — выше`}
          disabled={first}
          onClick={() => void save(() => rearrange((fresh) => moveGroup(fresh, key, -1)))}
        >
          ↑
        </button>
        <button
          type="button"
          className="icon-btn"
          aria-label={`Группа «${group.name}» — ниже`}
          disabled={last}
          onClick={() => void save(() => rearrange((fresh) => moveGroup(fresh, key, 1)))}
        >
          ↓
        </button>
      </div>
      <div className="row row--wrap">
        <button type="button" className="link-btn" aria-expanded={renaming} onClick={() => setRenaming(!renaming)}>
          Переименовать группу
        </button>
        <button
          type="button"
          className="link-btn"
          onClick={() => cards.ask(() => void save(() => rearrange((fresh) => ungroup(fresh, key))))}
        >
          Убрать группу
        </button>
      </div>
      {renaming && (
        <form
          className="row"
          onSubmit={(event) => {
            event.preventDefault()
            rename(key)
          }}
        >
          <input
            name="group-name"
            aria-label="Название группы"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <button type="submit" className="btn">
            Сохранить
          </button>
        </form>
      )}
      {problem && <p className="error">{problem}</p>}
    </>
  )
}
