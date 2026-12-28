import { describe, expect, it } from 'vitest'
import { dateRangePatch, formatDurationHint, timeSlots, type DateRangeEdit, type DateSide } from '../model/dateRangeEdit'
import { parseEntityDateTime } from '../model/dates'

const FMT = 'yyyy-MM-dd'
const day = (raw: string) => parseEntityDateTime(raw, undefined, FMT)!.date
const set = (side: DateSide, raw: string): DateRangeEdit => ({ side, type: 'set', value: parseEntityDateTime(raw, undefined, FMT)! })
/** The range after the edits, unwritten sides as they were. */
const after = (first: string | null, second: string | null, ...edits: DateRangeEdit[]) => {
  const strip = (raw: string | null | undefined) => raw && raw.replace(/\[\[|\]\]/g, '')
  const patch = dateRangePatch({ first, second }, edits, FMT)
  return [patch.first === undefined ? first : strip(patch.first), patch.second === undefined ? second : strip(patch.second)]
}

describe('time slots', () => {
  it('cover the day in 15-minute steps', () => {
    const slots = timeSlots()
    expect(slots).toHaveLength(96)
    expect(slots.slice(0, 2).map((s) => s.time)).toEqual(['00:00', '00:15'])
    expect(slots.at(-1)!.time).toBe('23:45')
    expect(slots.every((s) => s.hint === null)).toBe(true)
  })

  it('show the duration only after the start', () => {
    const hints = Object.fromEntries(timeSlots(14 * 60).map((s) => [s.time, s.hint]))
    expect(hints).toMatchObject({ '13:45': null, '14:00': null, '14:15': '15m', '14:30': '30m', '15:00': '1h', '15:30': '1.5h' })
    expect(formatDurationHint(75)).toBe('1.25h')
    // From a start off the grid.
    expect(timeSlots(14 * 60 + 17).find((s) => s.time === '14:30')!.hint).toBe('13m')
  })
})

describe('moving the start', () => {
  it.each([
    // [first, second, new first, expected second]
    ['2026-12-28 09:00', '2026-12-28 10:30', '2026-12-28 13:00', '2026-12-28 14:30'],
    ['2026-12-28 09:00', '2026-12-28 10:30', '2026-12-28 08:00', '2026-12-28 09:30'],
    ['2026-12-28 09:00', '2026-12-28 10:30', '2026-12-28 23:17', '2026-12-29 00:47'],
    ['2026-12-28 09:00', '2026-12-30 11:00', '2027-01-01 09:00', '2027-01-03 11:00'],
    ['2026-12-28', '2026-12-30', '2027-01-04', '2027-01-06'],
    ['2026-12-28', '2026-12-28', '2026-12-28 14:00', '2026-12-28 15:00'],
    ['2026-12-28', '2026-12-28', '2026-12-28 23:30', '2026-12-29 00:30'],
    ['2026-12-28', '2026-12-30', '2026-12-28 14:00', '2026-12-30'],
    ['2026-12-28', '2026-12-28 12:00', '2026-12-28 09:00', '2026-12-28 12:00'],
    ['2026-12-28', '2026-12-28 12:00', '2026-12-28 15:00', '2026-12-28 16:00'],
    // No earlier start, so no duration: only kept from inverting.
    [null, '2026-12-28 12:00', '2026-12-28 09:00', '2026-12-28 12:00'],
    [null, '2026-12-28 12:00', '2026-12-29 09:00', '2026-12-29 10:00'],
    [null, '2026-12-28', '2026-12-30', '2026-12-30'],
    // Already inverted.
    ['2026-12-30', '2026-12-28', '2026-12-31', '2026-12-31'],
    ['2026-12-28', null, '2026-12-30 09:00', null],
  ])('%s to %s: start at %s ends %s', (first, second, next, end) => {
    expect(after(first, second, set('first', next))).toEqual([next, end])
  })

  it('keeps the wall-clock duration across a daylight saving change', () => {
    expect(after('2027-03-12 01:00', '2027-03-12 04:00', set('first', '2027-03-14 01:00'))[1]).toBe('2027-03-14 04:00')
  })
})

describe('moving the end', () => {
  it.each([
    // [first, second, new second, expected first]
    ['2026-12-28 09:00', '2026-12-28 10:30', '2026-12-28 12:00', '2026-12-28 09:00'],
    ['2026-12-28 09:00', '2026-12-28 10:30', '2026-12-28 08:00', '2026-12-28 06:30'],
    ['2026-12-28 09:00', '2026-12-28 10:30', '2026-12-27 10:30', '2026-12-27 09:00'],
    ['2026-12-28', '2026-12-30', '2026-12-26', '2026-12-24'],
    ['2026-12-28 14:00', '2026-12-28', '2026-12-28 10:00', '2026-12-28 09:00'],
    ['2026-12-28 14:00', '2026-12-28 15:00', '2026-12-28', '2026-12-28 14:00'],
    ['2026-12-28 14:00', null, '2026-12-28 10:00', '2026-12-28 09:00'],
    ['2026-12-28 14:00', null, '2026-12-26', '2026-12-26 14:00'],
    ['2026-12-28', null, '2026-12-26 10:00', '2026-12-26'],
  ])('%s to %s: end at %s starts %s', (first, second, next, start) => {
    expect(after(first, second, set('second', next))).toEqual([start, next])
  })
})

describe('other edits', () => {
  it('writes only the sides that change', () => {
    const raws = { first: '2026-12-28 09:00', second: '2026-12-28 10:00' }
    expect(dateRangePatch(raws, [set('second', '2026-12-28 11:00')], FMT)).toEqual({ second: '[[2026-12-28]] 11:00' })
    expect(dateRangePatch(raws, [set('first', '2026-12-28 10:00')], FMT)).toEqual({
      first: '[[2026-12-28]] 10:00',
      second: '[[2026-12-28]] 11:00',
    })
  })

  it('a time goes on the own day, else the day of the other side, else the fallback', () => {
    const edit: DateRangeEdit = { side: 'second', type: 'time', time: '14:17', fallbackDay: day('2026-12-01') }
    expect(after('2026-12-28', '2026-12-30', edit)).toEqual(['2026-12-28', '2026-12-30 14:17'])
    expect(after('2026-12-28', null, edit)).toEqual(['2026-12-28', '2026-12-28 14:17'])
    expect(after(null, null, edit)).toEqual([null, '2026-12-01 14:17'])
  })

  it('removing a time keeps the day and the other side', () => {
    expect(after('2026-12-28 09:00', '2026-12-28 10:00', { side: 'first', type: 'clearTime' })).toEqual(['2026-12-28', '2026-12-28 10:00'])
    expect(dateRangePatch({ first: null, second: 'someday' }, [{ side: 'second', type: 'clearTime' }], FMT)).toEqual({})
  })

  it('a cleared side no longer moves the other', () => {
    expect(
      after('2026-12-28 09:00', '2026-12-30 10:00', { side: 'first', type: 'clear' }, { side: 'second', type: 'day', day: day('2026-12-20') })
    ).toEqual([null, '2026-12-20 10:00'])
  })
})
