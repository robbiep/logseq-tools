import { describe, expect, it } from 'vitest'
import {
  type MoveTarget,
  moveTargetAt,
  planScheduleMove,
  planScheduleResize,
  planSlotRange,
  resizeTargetAt,
  type ResizeTarget,
  snapMinutes,
  toProjectSchedulePatch,
  toTaskSchedulePatch,
} from '../model/schedulePlan'
import { readSchedulePair, type SchedulePair, toDayNumber } from '../model/scheduleSpan'

const FORMAT = 'yyyy-MM-dd'
const TODAY = new Date(2026, 11, 28)
const dec = (day: number) => toDayNumber(new Date(2026, 11, day))
const h = (hours: number, minutes = 0) => hours * 60 + minutes

/** `28 09:00` → `2026-12-28 09:00`; other text stays as it is. */
const full = (short: string | null) => short && (/^\d/.test(short) ? `2026-12-${short}` : short)
type Dates = [first: string | null, second: string | null]

function shorten(plan: ReturnType<typeof planScheduleMove>, original: SchedulePair): Dates | null {
  if (!plan) return null
  const { scheduled = null, due = null } = toTaskSchedulePatch(plan, original, FORMAT)
  const short = (raw: string | null) => raw && raw.replace(/\[\[2026-12-(\d\d)\]\]/, '$1')
  return [short(scheduled), short(due)]
}
const read = ([first, second]: Dates) => readSchedulePair(full(first), full(second), TODAY, FORMAT)
const move = (dates: Dates, target: MoveTarget) => shorten(planScheduleMove(read(dates), target), read(dates))
const resize = (dates: Dates, edge: 'start' | 'end', target: ResizeTarget) =>
  shorten(planScheduleResize(read(dates), edge, target), read(dates))

const hours = (day: number, minutes: number): MoveTarget => ({ grid: 'hours', day: dec(day), minutes })
const strip = (day: number): MoveTarget => ({ grid: 'allDay', day: dec(day) })
const cell = (day: number) => ({ grid: 'days', day: dec(day) }) as const

describe('patches', () => {
  it('hold the dates in the stored form, and nothing for one that is not set', () => {
    const plan = readSchedulePair('Dec 28 9am', null, TODAY)
    expect(toTaskSchedulePatch(plan, plan)).toEqual({ scheduled: '[[Dec 28th, 2026]] 09:00' })
    expect(toProjectSchedulePatch(plan, plan, 'dd-MM-yyyy')).toEqual({ startDate: '[[28-12-2026]] 09:00' })
  })

  it('leave a date that cannot be read as it is', () => {
    expect(move(['28', 'end of Q1'], cell(30))).toEqual(['30', null])
    expect(move(['28', 'end of Q1'], hours(28, h(9)))).toEqual(['28 09:00', null])
    expect(move(['soon', '28 14:00'], strip(30))).toEqual([null, '30'])
    expect(resize(['28 09:00', 'end of Q1'], 'start', { grid: 'hours', minutes: h(8) })).toEqual(['28 08:00', null])
  })

  it('replace it when the item has no other date and gets both', () => {
    expect(move(['soon', null], hours(28, h(9)))).toEqual(['28 09:00', '28 10:00'])
  })

  it('snaps to the nearest quarter of an hour', () => {
    expect([0, 7, 8, 22, 23].map((m) => snapMinutes(m))).toEqual([0, 0, 15, 15, 30])
  })
})

describe('planScheduleMove', () => {
  it.each<[string, Dates, MoveTarget, Dates]>([
    ['keeps a block\'s duration', ['28 09:00', '28 10:20'], hours(29, h(14, 5)), ['29 14:00', '29 15:20']],
    ['snaps an off-grid start', ['28 09:07', '28 10:07'], hours(28, h(10, 7)), ['28 10:00', '28 11:00']],
    ['keeps an open end open', ['28 09:00', null], hours(28, h(11)), ['28 11:00', null]],
    ['keeps a deadline a deadline', [null, '28 14:00'], hours(29, h(9)), [null, '29 09:30']],
    ['carries over midnight', ['28 09:00', '28 11:00'], hours(28, h(23)), ['28 23:00', '29 01:00']],
    ['keeps a timed range over days', ['28 22:00', '29 02:00'], hours(29, h(20)), ['29 20:00', '30 00:00']],
    ['stays within the day', ['28 09:00', '28 09:15'], hours(28, h(24)), ['28 23:45', '29 00:00']],
    ['shifts a date-only end by days', ['28 09:00', '28'], hours(29, h(10)), ['29 10:00', '29']],
    ['shifts a date-only start by days', ['28', '28 14:00'], hours(30, h(10)), ['30', '30 10:30']],
    ['turns a day into an hour', ['28', '28'], hours(28, h(9)), ['28 09:00', '28 10:00']],
    ['turns a start day into an hour', ['28', null], hours(28, h(9)), ['28 09:00', '28 10:00']],
    ['turns days into an hour', ['28', '30'], hours(28, h(9)), ['28 09:00', '28 10:00']],
    ['keeps a deadline on the day it is dropped on', [null, '28 14:00'], hours(28, h(23, 30)), [null, '28 23:59']],
    ['keeps a deadline day on its day', ['27', '27 14:00'], hours(28, h(24)), ['28', '28 23:59']],
    ['keeps the time of a deadline days later', ['28', '30 14:00'], hours(29, h(9)), ['29 09:00', '31 14:00']],
    ['gives a deadline day a time', [null, '28'], hours(28, h(9)), [null, '28 09:30']],
    ['schedules an undated item for an hour', [null, null], hours(28, h(9)), ['28 09:00', '28 10:00']],
  ])('on hours, %s', (_name, dates, target, expected) => {
    expect(move(dates, target)).toEqual(expected)
  })

  it.each<[string, Dates, Dates | null]>([
    ['removes the times of a block', ['28 09:00', '28 10:00'], ['30', '30']],
    ['keeps one date one date', [null, '28 14:00'], [null, '30']],
    ['keeps the days covered', ['26 14:00', '28 00:00'], ['30', '31']],
    ['schedules an undated item for the day', [null, null], ['30', null]],
    ['removes times without moving', ['30 09:00', null], ['30', null]],
    ['writes nothing for the same day', ['30', '31'], null],
  ])('on the All-day strip, %s', (_name, dates, expected) => {
    expect(move(dates, strip(30))).toEqual(expected)
  })

  it.each<[string, Dates, Dates | null]>([
    ['keeps times', ['28 09:00', '28 10:00'], ['30 09:00', '30 10:00']],
    ['keeps the length in days', ['27', '28'], ['30', '31']],
    ['keeps one date one date', [null, '28'], [null, '30']],
    ['schedules an undated item', [null, null], ['30', null]],
    ['writes nothing for the same day', ['30 09:00', '31'], null],
  ])('on days, %s', (_name, dates, expected) => {
    expect(move(dates, cell(30))).toEqual(expected)
  })

  it('writes nothing for a block dropped where it was, on or off the grid', () => {
    expect(move(['28 09:00', '28 10:00'], hours(28, h(9, 4)))).toBeNull()
    expect(move(['28 09:07', '28 10:00'], hours(28, h(9, 7)))).toBeNull()
  })

  it('repairs a range written backwards to what was shown', () => {
    expect(move(['28 09:00', '28 08:00'], hours(28, h(10)))).toEqual(['28 10:00', '28 10:30'])
    expect(move(['28', '20'], cell(29))).toEqual(['29', '29'])
    expect(move(['28 23:45', '28 08:00'], strip(30))).toEqual(['30', '30'])
    expect(resize(['28 23:45', '28 08:00'], 'start', { grid: 'hours', minutes: h(23) })).toEqual(['28 23:00', '29 00:00'])
  })
})

describe('planScheduleResize', () => {
  const minutes = (value: number): ResizeTarget => ({ grid: 'hours', minutes: value })

  it.each<[string, Dates, 'start' | 'end', number, Dates | null]>([
    ['moves the end only', ['28 09:07', '28 10:00'], 'end', h(11, 5), ['28 09:07', '28 11:00']],
    ['moves the start only', ['28 09:00', '28 10:10'], 'start', h(8, 20), ['28 08:15', '28 10:10']],
    ['keeps a quarter of an hour from the end', ['28 09:00', '28 10:00'], 'end', h(7), ['28 09:00', '28 09:15']],
    ['keeps a quarter of an hour from the start', ['28 09:00', '28 10:00'], 'start', h(12), ['28 09:45', '28 10:00']],
    ['ends at midnight at the latest', ['28 09:00', '28 10:00'], 'end', h(25), ['28 09:00', '29 00:00']],
    ['keeps a block over midnight under 24 hours', ['28 22:00', '29 06:00'], 'end', h(60), ['28 22:00', '29 21:45']],
    ['the same from its start', ['28 22:00', '29 06:00'], 'start', h(0), ['28 06:15', '29 06:00']],
    ['sets the end of an open block', ['28 09:00', null], 'end', h(11), ['28 09:00', '28 11:00']],
    ['sets the start of a deadline', [null, '28 14:00'], 'start', h(12), ['28 12:00', '28 14:00']],
    ['sets both dates as shown from the other edge', ['28 09:00', null], 'start', h(8), ['28 08:00', '28 10:00']],
    ['writes nothing when unmoved', ['28 09:00', null], 'end', h(10), null],
    ['writes nothing when it snaps back', ['28 09:00', null], 'end', h(10, 3), null],
    ['does nothing for all-day items', ['28', '29'], 'end', h(10), null],
  ])('on hours, %s', (_name, dates, edge, target, expected) => {
    expect(resize(dates, edge, minutes(target))).toEqual(expected)
  })

  it.each<[string, Dates, 'start' | 'end', number, Dates | null]>([
    ['moves the end', ['28', '29'], 'end', 31, ['28', '31']],
    ['moves the start', ['28', '29'], 'start', 26, ['26', '29']],
    ['keeps a day from the end', ['28', '30'], 'end', 20, ['28', '28']],
    ['keeps a day from the start', ['28', '30'], 'start', 31, ['30', '30']],
    ['sets the end of a start day', ['28', null], 'end', 30, ['28', '30']],
    ['sets the start of a deadline day', [null, '28'], 'start', 26, ['26', '28']],
    ['keeps times', ['28 14:00', '29 11:00'], 'end', 31, ['28 14:00', '31 11:00']],
    ['never leaves the end before the start', ['28 14:00', '29 11:00'], 'end', 28, ['28 14:00', '28 15:00']],
    ['never leaves the start after the end', ['28 14:00', '29 11:00'], 'start', 29, ['29 10:00', '29 11:00']],
    ['keeps an end at midnight on its day', ['28 22:00', '29 00:00'], 'end', 29, ['28 22:00', '30 00:00']],
    ['writes nothing when unmoved', ['28', null], 'end', 28, null],
    ['does nothing for undated items', [null, null], 'end', 28, null],
  ])('on days, %s', (_name, dates, edge, target, expected) => {
    expect(resize(dates, edge, cell(target))).toEqual(expected)
  })
})

describe('moveTargetAt', () => {
  const at = (dates: Dates, press: MoveTarget | null, to: MoveTarget) => moveTargetAt(read(dates), press, to)

  it('keeps the point a block was grabbed at under the pointer', () => {
    expect(at(['28 09:00', '28 11:00'], hours(28, h(10)), hours(29, h(14, 5)))).toEqual(hours(29, h(13, 5)))
    expect(at(['28 09:07', '28 11:00'], hours(28, 600.4), hours(28, 600.4))).toEqual(hours(28, h(9, 7)))
  })

  it('follows a block held by its part after midnight, onto the next day', () => {
    const block: Dates = ['28 23:00', '29 02:00']
    expect(at(block, hours(29, h(1)), hours(30, h(0, 30)))).toEqual(hours(29, h(22, 30)))
    expect(at(block, hours(29, h(1)), hours(29, h(5)))).toEqual(hours(29, h(3)))
  })

  it('keeps the day a bar was grabbed on under the pointer', () => {
    expect(at(['26', '29'], cell(28), cell(20))).toEqual(cell(18))
    expect(at(['28 23:00', '29 02:00'], hours(29, h(1)), strip(20))).toEqual(strip(19))
  })

  it('keeps times along the All-day strip, and removes those of a block dropped there', () => {
    const range: Dates = ['28 09:00', '30 17:00']
    const drop = (dates: Dates, press: MoveTarget, to: MoveTarget) => move(dates, at(dates, press, to))
    expect(drop(range, strip(29), strip(29))).toBeNull()
    expect(drop(range, strip(29), strip(30))).toEqual(['29 09:00', '31 17:00'])
    expect(drop(['28 09:00', '28 11:00'], hours(28, h(10)), strip(29))).toEqual(['29', '29'])
  })

  it('puts what comes from elsewhere at the pointer', () => {
    expect(at(['26', '29'], strip(28), hours(20, h(9)))).toEqual(hours(20, h(9)))
    expect(at([null, null], null, cell(20))).toEqual(cell(20))
  })
})

describe('resizeTargetAt', () => {
  it('moves the edge by as much as the pointer', () => {
    const block = read(['28 09:00', '28 10:00'])
    expect(resizeTargetAt(block, 'end', hours(28, 597), hours(29, 627))).toEqual({ grid: 'hours', minutes: h(10, 30) })
    expect(resizeTargetAt(block, 'start', hours(28, 543), hours(28, 513))).toEqual({ grid: 'hours', minutes: h(8, 30) })
    expect(resizeTargetAt(read(['26', '29']), 'end', cell(30), cell(28))).toEqual({ grid: 'days', day: dec(27) })
  })

  it('has no place for the edge of a block off the hours', () => {
    expect(resizeTargetAt(read(['28 09:00', '28 10:00']), 'end', hours(28, 597), strip(28))).toBeNull()
  })
})

describe('planSlotRange', () => {
  const slots = (press: MoveTarget, at: MoveTarget | null) => shorten(planSlotRange(press, at), read([null, null]))

  it.each<[string, MoveTarget, MoveTarget | null, Dates]>([
    ['an hour from the quarter clicked', hours(28, h(9, 20)), null, ['28 09:15', '28 10:15']],
    ['at most until midnight', hours(28, h(23, 50)), null, ['28 23:45', '29 00:00']],
    ['every quarter touched', hours(28, h(9, 5)), hours(28, h(9, 31)), ['28 09:00', '28 09:45']],
    ['upwards too', hours(28, h(9, 31)), hours(28, h(9, 5)), ['28 09:00', '28 09:45']],
    ['until the end of the day', hours(28, h(23)), hours(28, h(24)), ['28 23:00', '29 00:00']],
    ['on the day pressed', hours(28, h(9)), hours(30, h(10)), ['28 09:00', '28 10:15']],
    ['one day', cell(28), null, ['28', '28']],
    ['days in either direction', strip(28), strip(26), ['26', '28']],
  ])('selects %s', (_name, press, at, expected) => {
    expect(slots(press, at)).toEqual(expected)
  })
})
