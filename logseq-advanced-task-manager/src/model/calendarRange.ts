import { startOfWeekDay } from './calendarLayout'
import { formatLogseqDate, getMonthTitle, pad2 } from './dates'
import {
  fromDayNumber,
  MINUTES_PER_DAY,
  type SchedulePair,
  type ScheduleSpan,
  spanDays,
  toDayNumber,
} from './scheduleSpan'
import type { ViewSubModes } from './types'

/**
 * Which days the Calendar shows, and the texts naming them and its items' times (T-21311). Days are
 * `toDayNumber` counts; `anchor` is the day a range was navigated to and is always inside it.
 *
 * Pure: no `@logseq/libs` or DOM imports.
 */

export type CalendarMode = NonNullable<ViewSubModes['calendarMode']>

/** Where the hours start out scrolled to, unless something earlier or the current time says otherwise. */
export const DAY_START_MINUTES = 7 * 60 + 30

/** `anchor` moved by one day, week or month; a month without that day gives its last one. */
export function stepCalendarAnchor(anchor: number, mode: CalendarMode, direction: 1 | -1): number {
  if (mode === 'day') return anchor + direction
  if (mode === 'week') return anchor + direction * 7
  const date = fromDayNumber(anchor)
  const lastDay = new Date(date.getFullYear(), date.getMonth() + direction + 1, 0)
  return toDayNumber(
    new Date(lastDay.getFullYear(), lastDay.getMonth(), Math.min(date.getDate(), lastDay.getDate()))
  )
}

/** The days of Day or Week view around `anchor`. */
export function visibleDays(
  mode: Exclude<CalendarMode, 'month'>,
  anchor: number,
  startOfWeek = 0
): { firstDay: number; dayCount: number } {
  return mode === 'day'
    ? { firstDay: anchor, dayCount: 1 }
    : { firstDay: startOfWeekDay(anchor, startOfWeek), dayCount: 7 }
}

/** `Mon, Dec 28, 2026`. */
export function calendarDayTitle(day: number): string {
  return formatLogseqDate(fromDayNumber(day), 'E, MMM d, yyyy')
}

/** The range shown: `Mon, Dec 28, 2026`, `Dec 28, 2026 – Jan 3, 2027` or `December 2026`. */
export function calendarTitle(mode: CalendarMode, anchor: number, startOfWeek = 0): string {
  if (mode === 'day') return calendarDayTitle(anchor)
  if (mode === 'month') {
    const date = fromDayNumber(anchor)
    return getMonthTitle(date.getFullYear(), date.getMonth())
  }
  const { firstDay, dayCount } = visibleDays(mode, anchor, startOfWeek)
  return dayRangeTitle(firstDay, firstDay + dayCount - 1)
}

/** `Dec 28, 2026 – Jan 3, 2027`, without repeating the year or month; a single day as `calendarDayTitle`. */
export function dayRangeTitle(firstDay: number, lastDay: number): string {
  if (firstDay === lastDay) return calendarDayTitle(firstDay)
  const first = fromDayNumber(firstDay)
  const last = fromDayNumber(lastDay)
  const sameYear = first.getFullYear() === last.getFullYear()
  const sameMonth = sameYear && first.getMonth() === last.getMonth()
  const from = formatLogseqDate(first, sameYear ? 'MMM d' : 'MMM d, yyyy')
  return `${from} – ${formatLogseqDate(last, sameMonth ? 'd, yyyy' : 'MMM d, yyyy')}`
}

/** `HH:mm`; the end of a day is `00:00`. */
export function formatMinutes(minutes: number): string {
  const inDay = minutes % MINUTES_PER_DAY
  return `${pad2(Math.floor(inDay / 60))}:${pad2(inDay % 60)}`
}

/**
 * The stored times a timed item is labeled with: `09:00–10:30`, or the only one it has. Read from the
 * dates, as a block can be drawn longer than its times or end at a time that is only a default. `''`
 * for other items.
 */
export function timedItemLabel({ first, second }: SchedulePair, span: ScheduleSpan): string {
  if (span.kind !== 'timed') return ''
  const start = first?.minutes ?? null
  const end = second?.minutes ?? null
  if (span.anchor === 'deadline') return end === null ? '' : formatMinutes(end)
  if (start === null) return ''
  // An end on an earlier day is no end of this block.
  const hasEnd = span.anchor === 'range' && end !== null && second!.day >= first!.day
  return hasEnd ? `${formatMinutes(start)}–${formatMinutes(end)}` : formatMinutes(start)
}

/**
 * The time of day the hours are first scrolled to: an hour before now while today is shown, else the
 * first item starting on the hours of the shown days, else 0:00 for one that only ends there, else the
 * start of a usual day.
 */
export function initialScrollMinutes(
  spans: readonly ScheduleSpan[],
  range: { firstDay: number; dayCount: number },
  now: Date = new Date()
): number {
  const isShown = (day: number) => day >= range.firstDay && day < range.firstDay + range.dayCount
  if (isShown(toDayNumber(now))) return Math.max(DAY_START_MINUTES, (now.getHours() - 1) * 60)
  const timed = spans.filter((span) => span.kind === 'timed')
  const starts = timed.flatMap((span) => (isShown(span.day) ? [span.startMinutes] : []))
  if (starts.length > 0) return Math.min(...starts)
  return timed.some((span) => isShown(spanDays(span).endDay)) ? 0 : DAY_START_MINUTES
}
