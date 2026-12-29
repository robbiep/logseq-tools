import { describe, expect, it } from 'vitest'
import {
  classifySchedule,
  fromDayNumber,
  readSchedulePair,
  toDayNumber,
  weekdayOf,
  type ScheduleSpan,
} from '../model/scheduleSpan'

const TODAY = new Date(2026, 11, 28, 12)
const D28 = toDayNumber(TODAY)

const classify = (first: string | null, second: string | null) =>
  classifySchedule(readSchedulePair(first, second, TODAY))

const block = (anchor: string, startMinutes: number, endMinutes: number, day = D28) =>
  ({ kind: 'timed', anchor, day, startMinutes, endMinutes }) as ScheduleSpan

const allDay = (startDay: number, endDay: number, startMinutes: number | null = null, endMinutes: number | null = null) =>
  ({ kind: 'allDay', startDay, endDay, startMinutes, endMinutes }) as ScheduleSpan

const h = (hours: number, minutes = 0) => hours * 60 + minutes

describe('day numbers', () => {
  it('count every calendar day once, daylight saving changes included', () => {
    const start = toDayNumber(new Date(2026, 0, 1))
    for (let i = 0; i < 800; i++) {
      const date = new Date(2026, 0, 1 + i)
      expect(toDayNumber(date)).toBe(start + i)
      expect(fromDayNumber(start + i)).toEqual(date)
      expect(weekdayOf(start + i)).toBe(date.getDay())
    }
  })

  it('ignores the time of day and handles days before 1970', () => {
    expect(toDayNumber(new Date(2026, 11, 28, 23, 59))).toBe(D28)
    const old = new Date(1969, 11, 28)
    expect(fromDayNumber(toDayNumber(old))).toEqual(old)
    expect(weekdayOf(toDayNumber(old))).toBe(old.getDay())
  })
})

describe('classifySchedule', () => {
  it('has nothing to show without a readable date', () => {
    expect(classify(null, null)).toEqual({ kind: 'unscheduled' })
    expect(classify('', 'whenever')).toEqual({ kind: 'unscheduled' })
  })

  it('reads the stored form and the hydrated form alike', () => {
    expect(classify('[[Dec 28th, 2026]] 09:00', '[[Dec 28th, 2026]] 10:30')).toEqual(block('range', h(9), h(10, 30)))
    expect(classify('Dec 28th, 2026 09:00', 'Dec 28th, 2026 10:30')).toEqual(block('range', h(9), h(10, 30)))
  })

  it.each([
    ['a short range as written', 'Dec 28 09:00', 'Dec 28 09:10', block('range', h(9), h(9, 10))],
    ['an end without a time', 'Dec 28 09:00', 'Dec 28', block('range', h(9), h(9, 30))],
    ['an end at the start', 'Dec 28 09:00', 'Dec 28 09:00', block('range', h(9), h(9, 30))],
    ['an end before the start', 'Dec 28 09:00', 'Dec 28 08:00', block('range', h(9), h(9, 30))],
    ['a start without a time', 'Dec 28', 'Dec 28 14:00', block('deadline', h(13, 30), h(14))],
    ['an end at midnight', 'Dec 28 22:00', 'Dec 29 00:00', block('range', h(22), h(24))],
    ['a range over midnight', 'Dec 28 14:00', 'Dec 29 11:00', block('range', h(14), h(35))],
    ['a range just under 24 hours', 'Dec 28 14:00', 'Dec 29 13:59', block('range', h(14), h(37, 59))],
    ['only a start', 'Dec 28 09:15', null, block('start', h(9, 15), h(10, 15))],
    ['only a start, late', 'Dec 28 23:30', null, block('start', h(23, 30), h(24))],
    ['only a deadline', null, 'Dec 28 14:00', block('deadline', h(13, 30), h(14))],
    ['only a deadline, at midnight', null, 'Dec 28 00:00', block('deadline', 0, 30)],
  ])('shows a timed block for %s', (_name, first, second, expected) => {
    expect(classify(first, second)).toEqual(expected)
  })

  it.each([
    ['one day', 'Dec 28', 'Dec 28', allDay(D28, D28)],
    ['several days', 'Dec 28', 'Jan 2 2027', allDay(D28, D28 + 5)],
    ['a timed range of 24 hours', 'Dec 28 14:00', 'Dec 29 14:00', allDay(D28, D28 + 1, h(14), h(14))],
    ['a day from midnight to midnight', 'Dec 28 00:00', 'Dec 29 00:00', allDay(D28, D28, 0, 0)],
    ['a timed start and a date-only end', 'Dec 28 23:00', 'Dec 29', allDay(D28, D28 + 1, h(23))],
    ['a timed range to midnight', 'Dec 28 14:00', 'Dec 30 00:00', allDay(D28, D28 + 1, h(14), 0)],
    ['a date-only start and a timed end', 'Dec 28', 'Dec 30 00:00', allDay(D28, D28 + 2, null, 0)],
  ])('shows whole days for %s', (_name, first, second, expected) => {
    expect(classify(first, second)).toEqual(expected)
  })

  it('shows a single date-only date as a milestone', () => {
    expect(classify('Dec 28', null)).toEqual({ kind: 'milestone', milestone: 'start', day: D28 })
    expect(classify(null, 'Dec 28')).toEqual({ kind: 'milestone', milestone: 'deadline', day: D28 })
  })

  it('shows a range written backwards over days from its first date', () => {
    expect(classify('Dec 28', 'Dec 20')).toEqual(allDay(D28, D28))
    expect(classify('Dec 28', 'Dec 20 10:00')).toEqual(allDay(D28, D28))
    expect(classify('Dec 28 09:00', 'Dec 20')).toEqual(block('range', h(9), h(9, 30)))
  })
})
