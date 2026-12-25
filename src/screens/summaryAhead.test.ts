import { describe, expect, it } from 'vitest'
import type { Note, NoteRepeat } from '../app/model.ts'
import { occurrence } from '../modules/notes/repeat.ts'
import { LINK_ONLY, summaryAhead } from './summaryAhead.ts'

const AT = '2026-12-20T10:00:00.000Z'
const TODAY = '2026-12-25'
/** Конец строки, который приезжает вставкой из других программ; глазом не виден. */
const LINE_SEPARATOR = String.fromCharCode(0x2028)

function task(id: string, text: string, plannedFor: string | null, extra: Partial<Note> = {}): Note {
  return { id, updatedAt: AT, text, kind: 'task', capturedOn: '2026-12-20', plannedFor, status: 'open', ...extra }
}

function pattern(id: string, text: string, repeat: NoteRepeat, extra: Partial<Note> = {}): Note {
  return task(id, text, null, { repeat, ...extra })
}

const MONTHLY: NoteRepeat = { from: '2026-01-25', every: 'month', monthDay: 25 }

/** «ключ день» каждого плана. */
function plans(notes: Note[], day = TODAY): string[] {
  return summaryAhead(notes, day).map(({ key, when }) => `${key} ${when}`)
}

function names(...texts: string[]): string[] {
  return summaryAhead(
    texts.map((text, index) => task(`t${index}`, text, '2026-12-26')),
    TODAY,
  ).map(({ name }) => name)
}

describe('дела, поставленные рукой', () => {
  it('на завтра — план; на сегодня, на прошлый день и без дня — нет', () => {
    const notes = [
      task('t1', 'Забрать посылку', '2026-12-26'),
      task('t2', 'Сегодняшнее', TODAY),
      task('t3', 'Вчерашнее', '2026-12-24'),
      task('t4', 'Неразобранное', null),
    ]
    expect(summaryAhead(notes, TODAY)).toEqual([
      { key: 'task.t1', name: 'Забрать посылку', when: '2026-12-26', link: '/' },
    ])
  })

  it('сделанное, отменённое, удалённое, с кривой датой — нет', () => {
    const day = '2026-12-26'
    expect(
      plans([
        task('t1', 'Сделано заранее', day, { status: 'done', doneOn: TODAY }),
        task('t2', 'Отменено', day, { status: 'dropped' }),
        task('t3', 'Удалено', day, { deleted: true }),
        task('t4', 'Кривая дата', '2026-13-40'),
      ]),
    ).toEqual([])
  })

  it('мысль и замысел с днём — нет', () => {
    const day = '2026-12-26'
    expect(plans([task('t1', 'Мысль', day, { kind: 'thought' }), task('t2', 'Замысел', day, { kind: 'goal' })])).toEqual([])
  })

  it('период — первым днём; уже идущий — нет', () => {
    expect(
      plans([
        task('t1', 'Ремонт', '2026-12-28', { plannedTo: '2026-12-30' }),
        task('t2', 'Идёт', '2026-12-24', { plannedTo: '2026-12-30' }),
      ]),
    ).toEqual(['task.t1 2026-12-28'])
  })

  it('впереди ничего — пустой список', () => {
    expect(summaryAhead([], TODAY)).toEqual([])
  })
})

describe('редкие повторы — ближайшим днём', () => {
  it('раз в месяц — один раз, позже сегодня; ссылка — на образец', () => {
    expect(summaryAhead([pattern('p1', 'Показания счётчиков', MONTHLY)], TODAY)).toEqual([
      { key: 'repeat.p1', name: 'Показания счётчиков', when: '2027-01-25', link: '/inbox?open=p1' },
    ])
  })

  it('31-го — в коротком месяце последним днём', () => {
    const rule: NoteRepeat = { from: '2026-01-31', every: 'month', monthDay: 31 }
    expect(plans([pattern('p1', 'Отчёт', rule)], '2027-01-31')).toEqual(['repeat.p1 2027-02-28'])
  })

  it('каждые 28 дней — да; каждые 27, каждую неделю и каждый день — нет', () => {
    const from = '2026-12-01'
    expect(
      plans([
        pattern('p1', 'Полить кактус', { from, every: 'days', step: 28 }),
        pattern('p2', 'Почти месяц', { from, every: 'days', step: 27 }),
        pattern('p3', 'Мусор', { from, every: 'week', weekdays: [2] }),
        pattern('p4', 'Зарядка', { from, every: 'days', step: 1 }),
      ]),
    ).toEqual(['repeat.p1 2026-12-29'])
  })

  it('правило ещё не началось — первым днём', () => {
    expect(plans([pattern('p1', 'Аренда', { from: '2027-03-10', every: 'month', monthDay: 10 })])).toEqual([
      'repeat.p1 2027-03-10',
    ])
  })

  it('пункт ближайшего дня уже сделан — следующий', () => {
    const own = pattern('p1', 'Показания счётчиков', MONTHLY)
    const done: Note = { ...occurrence(own, '2027-01-25'), status: 'done', doneOn: TODAY }
    expect(plans([own, done])).toEqual(['repeat.p1 2027-02-25'])
  })

  it('сегодняшний пункт перенесён рукой вперёд — тот же ключ, день — где стоит', () => {
    const own = pattern('p1', 'Показания счётчиков', MONTHLY)
    const moved: Note = { ...occurrence(own, TODAY), plannedFor: '2026-12-28' }
    expect(plans([own, moved])).toEqual(['repeat.p1 2026-12-28'])
  })

  it('пункт перенесён дальше своего дня — свой день пропускается', () => {
    const own = pattern('p1', 'Показания счётчиков', MONTHLY)
    const moved: Note = { ...occurrence(own, '2027-01-25'), plannedFor: '2027-01-30' }
    expect(plans([own, moved])).toEqual(['repeat.p1 2027-01-30'])
  })

  it('перенесённый дальше следующего дня повтора — ближайшим, один раз', () => {
    const own = pattern('p1', 'Показания счётчиков', MONTHLY)
    const moved: Note = { ...occurrence(own, TODAY), plannedFor: '2027-02-10' }
    expect(plans([own, moved])).toEqual(['repeat.p1 2027-01-25'])
  })

  it('перенесённый пункт частого повтора — нет: он не «поставленное рукой»', () => {
    const own = pattern('p1', 'Мусор', { from: '2026-12-01', every: 'week', weekdays: [5] })
    const moved: Note = { ...occurrence(own, TODAY), plannedFor: '2026-12-28' }
    expect(plans([own, moved])).toEqual([])
  })

  it('«до» прошло, повтор остановлен, правило кривое — нет', () => {
    expect(
      plans([
        pattern('p1', 'Кончился', { ...MONTHLY, until: '2027-01-24' }),
        pattern('p2', 'Остановлен', MONTHLY, { deleted: true }),
        pattern('p3', 'Кривой', { from: '2026-01-25', every: 'month' }),
      ]),
    ).toEqual([])
  })
})

describe('название — первая строка без ссылок', () => {
  it('ссылка вынута вместе со скобками и двоеточием при ней', () => {
    expect(
      names(
        'Статья: https://example.com/a?b=1',
        'https://x.ru/p — прочитать',
        'Досмотреть (https://x.ru/p) вечером',
        'Видео «Https://youtu.be/abc»',
      ).map((name) => name.replace(/\s+/g, ' ')),
    ).toEqual(['Статья', 'прочитать', 'Досмотреть вечером', 'Видео'])
  })

  it('в строке одна ссылка — «Дело со ссылкой»', () => {
    expect(names('https://x.ru/p', '(https://x.ru/p).', 'https://x.ru/p\nПароль от входа')).toEqual([
      LINK_ONLY,
      LINK_ONLY,
      LINK_ONLY,
    ])
  })

  it('вторая строка не уходит — каким бы знаком ни кончалась первая', () => {
    expect(names('Позвонить в банк\nкод 1234', `Оплатить${LINE_SEPARATOR}счёт 5678`, 'Забрать\r\nключ')).toEqual([
      'Позвонить в банк',
      'Оплатить',
      'Забрать',
    ])
  })

  it('без ссылки строка — как написана', () => {
    expect(names('- пункт списка:')).toEqual(['- пункт списка:'])
  })
})

describe('о здоровье — ничего', () => {
  it('дело и повтор с врачом или лекарством — нет; такое слово во второй строке — не мешает', () => {
    expect(
      plans([
        task('t1', 'К стоматологу', '2026-12-26'),
        task('t2', 'Купить лекарства', '2026-12-26'),
        task('t3', 'Забрать посылку\nпо дороге к врачу', '2026-12-26'),
        pattern('p1', 'Записаться к врачу', MONTHLY),
      ]),
    ).toEqual(['task.t3 2026-12-26'])
  })

  it('пункт повтора переименован в приём — нет', () => {
    const own = pattern('p1', 'Звонок', MONTHLY)
    const moved: Note = { ...occurrence(own, TODAY), text: 'Звонок в клинику', plannedFor: '2026-12-28' }
    expect(plans([own, moved])).toEqual([])
  })
})
