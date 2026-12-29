import { describe, expect, it } from 'vitest'
import {
  calendarTitle,
  dayRangeTitle,
  formatMinutes,
  initialScrollMinutes,
  stepCalendarAnchor,
  timedItemLabel,
  visibleDays,
} from '../model/calendarRange'
import { classifySchedule, readSchedulePair, toDayNumber } from '../model/scheduleSpan'

const day = (year: number, month: number, date: number) => toDayNumber(new Date(year, month - 1, date))
const MONDAY = day(2026, 12, 28)

describe('stepCalendarAnchor', () => {
  it('moves by a day, a week or a month', () => {
    expect(stepCalendarAnchor(MONDAY, 'day', 1)).toBe(day(2026, 12, 29))
    expect(stepCalendarAnchor(MONDAY, 'week', -1)).toBe(day(2026, 12, 21))
    expect(stepCalendarAnchor(MONDAY, 'month', 1)).toBe(day(2027, 1, 28))
  })

  it('stays in the next month when that is shorter', () => {
    expect(stepCalendarAnchor(day(2027, 1, 31), 'month', 1)).toBe(day(2027, 2, 28))
    expect(stepCalendarAnchor(day(2027, 3, 31), 'month', -1)).toBe(day(2027, 2, 28))
  })
})

describe('visibleDays and calendarTitle', () => {
  it('start the week on the given day', () => {
    expect(visibleDays('week', MONDAY, 1)).toEqual({ firstDay: MONDAY, dayCount: 7 })
    expect(visibleDays('week', MONDAY, 0)).toEqual({ firstDay: MONDAY - 1, dayCount: 7 })
    expect(visibleDays('day', MONDAY, 0)).toEqual({ firstDay: MONDAY, dayCount: 1 })
  })

  it('name the range without repeating a month or year', () => {
    expect(calendarTitle('day', MONDAY)).toBe('Mon, Dec 28, 2026')
    expect(calendarTitle('month', MONDAY)).toBe('December 2026')
    expect(calendarTitle('week', MONDAY, 1)).toBe('Dec 28, 2026 – Jan 3, 2027')
    expect(calendarTitle('week', day(2026, 12, 2), 1)).toBe('Nov 30 – Dec 6, 2026')
    expect(calendarTitle('week', day(2026, 12, 22), 1)).toBe('Dec 21 – 27, 2026')
  })
})

describe('dayRangeTitle', () => {
  it('names any range, and a single day like the Calendar does', () => {
    expect(dayRangeTitle(MONDAY, MONDAY)).toBe('Mon, Dec 28, 2026')
    expect(dayRangeTitle(day(2026, 11, 3), day(2027, 2, 9))).toBe('Nov 3, 2026 – Feb 9, 2027')
    expect(dayRangeTitle(day(2027, 1, 3), day(2027, 1, 9))).toBe('Jan 3 – 9, 2027')
  })
})

describe('timedItemLabel', () => {
  const label = (first: string | null, second: string | null) => {
    const pair = readSchedulePair(first, second, new Date(2026, 11, 28))
    return timedItemLabel(pair, classifySchedule(pair))
  }

  it('shows the stored times, not those a block is drawn with', () => {
    expect(label('Dec 28th, 2026 09:00', 'Dec 28th, 2026 10:30')).toBe('09:00–10:30')
    expect(label('Dec 28th, 2026 09:00', null)).toBe('09:00')
    expect(label(null, 'Dec 28th, 2026 17:00')).toBe('17:00')
    // Drawn from 00:00 to 00:30.
    expect(label(null, 'Dec 28th, 2026 00:00')).toBe('00:00')
    expect(label('Dec 28th, 2026 22:00', 'Dec 29th, 2026 00:00')).toBe('22:00–00:00')
    expect(label('Dec 28th, 2026 22:00', 'Dec 29th, 2026 06:00')).toBe('22:00–06:00')
    expect(label('Dec 28th, 2026 09:00', 'Dec 27th, 2026 10:00')).toBe('09:00')
    expect(label('Dec 28th, 2026', 'Dec 30th, 2026')).toBe('')
  })

  it('formats the end of a day as midnight', () => {
    expect([formatMinutes(0), formatMinutes(545), formatMinutes(1440)]).toEqual(['00:00', '09:05', '00:00'])
  })
})

describe('initialScrollMinutes', () => {
  const block = (blockDay: number, startMinutes: number) =>
    ({ kind: 'timed', anchor: 'range', day: blockDay, startMinutes, endMinutes: startMinutes + 60 }) as const
  const week = { firstDay: MONDAY, dayCount: 7 }

  it('is an hour before now while today is shown, but no earlier than 07:30', () => {
    expect(initialScrollMinutes([], week, new Date(2026, 11, 28, 14, 20))).toBe(13 * 60)
    expect(initialScrollMinutes([block(MONDAY, 360)], week, new Date(2026, 11, 28, 5, 0))).toBe(450)
  })

  it('is the first timed item of other ranges, else 07:30', () => {
    const later = new Date(2027, 5, 1)
    const items = [block(MONDAY + 2, 600), block(MONDAY + 1, 360), block(MONDAY + 7, 60)]
    expect(initialScrollMinutes(items, week, later)).toBe(360)
    expect(initialScrollMinutes([], week, later)).toBe(450)
    // A night that ends on the first day shown is there from 00:00, but gives way to what starts later.
    const night = { ...block(MONDAY - 1, 22 * 60), endMinutes: 30 * 60 }
    expect(initialScrollMinutes([night], week, later)).toBe(0)
    expect(initialScrollMinutes([night, ...items], week, later)).toBe(360)
  })
})
