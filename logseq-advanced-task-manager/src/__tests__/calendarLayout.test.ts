import { describe, expect, it } from 'vitest'
import {
  type CalendarItem,
  getMonthWeekStarts,
  layoutDayColumn,
  layoutWeekRow,
  minutesToOffset,
  offsetToMinutes,
  startOfWeekDay,
} from '../model/calendarLayout'
import { fromDayNumber, toDayNumber } from '../model/scheduleSpan'

/** Sunday. */
const WEEK = toDayNumber(new Date(2026, 11, 6))

const days = (id: string, start: number, end = start): CalendarItem => ({
  id,
  span: { kind: 'allDay', startDay: WEEK + start, endDay: WEEK + end, startMinutes: null, endMinutes: null },
})
const timed = (id: string, start: number, end: number, day = 0): CalendarItem => ({
  id,
  span: { kind: 'timed', anchor: 'range', day: WEEK + day, startMinutes: start * 60, endMinutes: end * 60 },
})

const tracksOf = (items: CalendarItem[], opts?: Parameters<typeof layoutWeekRow>[2]) =>
  Object.fromEntries(layoutWeekRow(items, WEEK, opts).segments.map((s) => [s.id, s.track]))

describe('weeks', () => {
  it('start on the configured weekday', () => {
    expect(startOfWeekDay(WEEK, 0)).toBe(WEEK)
    expect(startOfWeekDay(WEEK, 1)).toBe(WEEK - 6)
    expect(startOfWeekDay(WEEK + 3, 6)).toBe(WEEK - 1)
  })

  it('cover the month, without rows of only other months', () => {
    const dates = (year: number, month: number, startOfWeek: number) =>
      getMonthWeekStarts(year, month, startOfWeek).map((d) => fromDayNumber(d).getDate())
    expect(dates(2026, 11, 1)).toEqual([30, 7, 14, 21, 28])
    expect(dates(2026, 7, 0)).toEqual([26, 2, 9, 16, 23, 30])
    // February 2026 starts on a Sunday and has exactly four weeks.
    expect(dates(2026, 1, 0)).toEqual([1, 8, 15, 22])
  })
})

describe('layoutWeekRow', () => {
  it('cuts a span into one bar per week it is in', () => {
    const item = days('a', 5, 15)
    const row = (week: number) => layoutWeekRow([item], WEEK + week * 7).segments
    expect(row(0)).toEqual([{ id: 'a', startCol: 5, endCol: 6, track: 0, continuesBefore: false, continuesAfter: true }])
    expect(row(1)).toEqual([{ id: 'a', startCol: 0, endCol: 6, track: 0, continuesBefore: true, continuesAfter: true }])
    expect(row(2)).toEqual([{ id: 'a', startCol: 0, endCol: 1, track: 0, continuesBefore: true, continuesAfter: false }])
    expect(row(3)).toEqual([])
  })

  it('puts bars over days above single days, and those above timed items in time order', () => {
    expect(tracksOf([timed('late', 15, 16, 1), timed('early', 9, 10, 1), days('day', 1), days('bar', 0, 2)])).toEqual({
      bar: 0,
      day: 1,
      early: 2,
      late: 3,
    })
  })

  it('shows a block over midnight as a bar on both days', () => {
    expect(layoutWeekRow([timed('night', 22, 30, 2)], WEEK).segments).toMatchObject([{ startCol: 2, endCol: 3 }])
    // By day before time of day.
    expect(tracksOf([timed('second', 20, 30, 1), timed('first', 22, 30)])).toEqual({ first: 0, second: 1 })
  })

  it('reuses a line that is free on the days needed', () => {
    expect(tracksOf([days('a', 0, 1), days('b', 1, 3), days('c', 2, 4), days('d', 0)])).toEqual({ a: 0, b: 1, c: 0, d: 1 })
  })

  it('counts the items without a line on each of their days', () => {
    const layout = layoutWeekRow([days('a', 0, 6), days('b', 1, 3), days('c', 2, 4), days('d', 3)], WEEK, { maxTracks: 2 })
    expect(layout.segments.map((s) => s.id)).toEqual(['a', 'b'])
    expect(layout.trackCount).toBe(2)
    expect(layout.overflow).toEqual([0, 0, 1, 2, 1, 0, 0])
  })

  it('lays out a single day and ignores unscheduled items', () => {
    const items: CalendarItem[] = [
      days('a', 0, 6),
      { id: 'm', span: { kind: 'milestone', milestone: 'deadline', day: WEEK + 2 } },
      { id: 'u', span: { kind: 'unscheduled' } },
    ]
    const { segments, overflow } = layoutWeekRow(items, WEEK + 2, { dayCount: 1 })
    expect(segments).toEqual([
      { id: 'a', startCol: 0, endCol: 0, track: 0, continuesBefore: true, continuesAfter: true },
      { id: 'm', startCol: 0, endCol: 0, track: 1, continuesBefore: false, continuesAfter: false },
    ])
    expect(overflow).toEqual([0])
  })
})

describe('layoutDayColumn', () => {
  const columnsOf = (items: CalendarItem[]) =>
    Object.fromEntries(layoutDayColumn(items, WEEK, { hourHeight: 60 }).map((b) => [b.id, [b.colIndex, b.colCount]]))

  it('converts between times and offsets', () => {
    expect(minutesToOffset(90, 48)).toBe(72)
    expect(offsetToMinutes(72, 48)).toBe(90)
    expect(offsetToMinutes(-5, 48)).toBe(0)
    expect(offsetToMinutes(99999, 48)).toBe(1440)
  })

  it('places the timed items of that day only', () => {
    expect(layoutDayColumn([timed('a', 9, 10.5), timed('b', 9, 10, 1), days('c', 0)], WEEK, { hourHeight: 48 })).toEqual([
      { id: 'a', top: 432, height: 72, colIndex: 0, colCount: 1, continuesBefore: false, continuesAfter: false },
    ])
  })

  it('splits a block over midnight between its days, each sharing its column there', () => {
    const items = [timed('night', 22, 30), timed('early', 5, 7, 1)]
    const on = (day: number) => layoutDayColumn(items, WEEK + day, { hourHeight: 60 })
    expect(on(0)).toEqual([
      { id: 'night', top: 1320, height: 120, colIndex: 0, colCount: 1, continuesBefore: false, continuesAfter: true },
    ])
    expect(on(1)).toEqual([
      { id: 'night', top: 0, height: 360, colIndex: 0, colCount: 2, continuesBefore: true, continuesAfter: false },
      { id: 'early', top: 300, height: 120, colIndex: 1, colCount: 2, continuesBefore: false, continuesAfter: false },
    ])
    expect(on(2)).toEqual([])
  })

  it('gives overlapping blocks columns of their own, but not ones that only touch', () => {
    expect(columnsOf([timed('a', 9, 10), timed('b', 10, 11), timed('c', 13, 15), timed('d', 14, 16)])).toEqual({
      a: [0, 1],
      b: [0, 1],
      c: [0, 2],
      d: [1, 2],
    })
  })

  it('shares one column count in a chain of overlaps and reuses freed columns', () => {
    expect(columnsOf([timed('a', 9, 11), timed('b', 10, 13), timed('c', 11, 12), timed('d', 12.5, 14)])).toEqual({
      a: [0, 2],
      b: [1, 2],
      c: [0, 2],
      d: [0, 2],
    })
  })

  it('puts the longer of two blocks that start together first', () => {
    expect(columnsOf([timed('short', 9, 10), timed('long', 9, 12)])).toEqual({ long: [0, 2], short: [1, 2] })
  })

  it('keeps blocks readable, clear of each other and within the day', () => {
    const [a, b] = layoutDayColumn([timed('a', 9, 9 + 5 / 60), timed('b', 9 + 10 / 60, 10)], WEEK, { hourHeight: 60 })
    expect(a).toMatchObject({ height: 15, colIndex: 0, colCount: 2 })
    expect(b).toMatchObject({ colIndex: 1, colCount: 2 })
    const [late] = layoutDayColumn([timed('late', 24 - 5 / 60, 24)], WEEK, { hourHeight: 60 })
    expect(late.top + late.height).toBe(24 * 60)
  })
})
