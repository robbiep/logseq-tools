import { parseEntityDateTime, parseTimeOfDay } from './dates'

/**
 * Where a Task (`scheduled` → `due`) or Project (`start-date` → `target-date`) sits in time, shared by
 * the Calendar and Timeline views (T-21310).
 *
 * Days are whole numbers (`toDayNumber`) and times are minutes on the clock as written, never
 * timestamps: durations and positions stay right on days that daylight saving makes 23 or 25 hours long.
 *
 * Pure: no `@logseq/libs` or DOM imports.
 */

export const MINUTES_PER_DAY = 24 * 60
/** Length of a block with a start time and no end. */
export const DEFAULT_BLOCK_MINUTES = 60
/** Length of a deadline's block, and of one whose end is missing its time or not after its start. */
export const SHORT_BLOCK_MINUTES = 30

const MS_PER_DAY = 86_400_000

/** The local calendar day of `date` as a day count, consecutive days being 1 apart. */
export function toDayNumber(date: Date): number {
  return Math.round(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / MS_PER_DAY)
}

/** Local midnight of a `toDayNumber` day. */
export function fromDayNumber(day: number): Date {
  const utc = new Date(day * MS_PER_DAY)
  return new Date(utc.getUTCFullYear(), utc.getUTCMonth(), utc.getUTCDate())
}

/** 0 (Sunday) to 6, of a `toDayNumber` day. */
export function weekdayOf(day: number): number {
  // Day 0 is Thursday, Jan 1st, 1970.
  return (((day + 4) % 7) + 7) % 7
}

/** One stored date. `minutes` is the time of day, `null` when date-only. */
export interface ScheduleSide {
  day: number
  minutes: number | null
}

/** Both dates of an entity: `first` is `scheduled` / `start-date`, `second` is `due` / `target-date`. */
export interface SchedulePair {
  first: ScheduleSide | null
  second: ScheduleSide | null
  /**
   * The date that has text which is not a date (`end of Q1`), when the other one is set. It is `null`
   * above; the patches of `schedulePlan.ts` leave it alone.
   */
  unreadable?: 'first' | 'second'
}

export type ScheduleSpan =
  | { kind: 'unscheduled' }
  /**
   * A block on the hours, shorter than 24 hours. `anchor` says which times are real: `range` both dates,
   * `start` only the start (the end is a default), `deadline` only the end (the block is the time just
   * before it). `endMinutes` counts from `day` too: a `range` that goes on after midnight has more than
   * `MINUTES_PER_DAY`.
   */
  | {
      kind: 'timed'
      anchor: 'range' | 'start' | 'deadline'
      day: number
      startMinutes: number
      endMinutes: number
    }
  /**
   * Whole days, `endDay` included. The times are the stored ones of a span of 24 hours or more; an end at
   * `00:00` leaves `endDay` whole.
   */
  | {
      kind: 'allDay'
      startDay: number
      endDay: number
      startMinutes: number | null
      endMinutes: number | null
    }
  /** A single date-only date: `start` without an end, or `deadline` without a start. */
  | { kind: 'milestone'; milestone: 'start' | 'deadline'; day: number }

export type ScheduledSpan = Exclude<ScheduleSpan, { kind: 'unscheduled' }>

function readSide(raw: string | null | undefined, today: Date, dateFormat?: string): ScheduleSide | null {
  const parsed = parseEntityDateTime(raw, today, dateFormat)
  if (!parsed) return null
  // The written time, not the clock of `date` (see `EntityDateTime.time`).
  const time = parseTimeOfDay(parsed.time)
  return { day: toDayNumber(parsed.date), minutes: time ? time.hours * 60 + time.minutes : null }
}

/** Reads both dates as a record holds them; one that is not a date is placed as if not set. */
export function readSchedulePair(
  first: string | null | undefined,
  second: string | null | undefined,
  today: Date = new Date(),
  dateFormat?: string
): SchedulePair {
  const pair: SchedulePair = {
    first: readSide(first, today, dateFormat),
    second: readSide(second, today, dateFormat),
  }
  if (pair.second && !pair.first && first?.trim()) pair.unreadable = 'first'
  if (pair.first && !pair.second && second?.trim()) pair.unreadable = 'second'
  return pair
}

/**
 * The last day of a range of whole days. One from a time to `00:00` ends as that day begins, so it
 * doesn't cover it.
 */
function lastDay(first: ScheduleSide, second: ScheduleSide): number {
  const endsAtMidnight = second.minutes === 0 && first.minutes !== null && second.day > first.day
  return endsAtMidnight ? second.day - 1 : second.day
}

/** A block of `length` minutes, or a short one within the day when that is not a length. */
function rangeBlock(day: number, startMinutes: number, length: number): ScheduleSpan {
  const endMinutes =
    length > 0 ? startMinutes + length : Math.min(startMinutes + SHORT_BLOCK_MINUTES, MINUTES_PER_DAY)
  return { kind: 'timed', anchor: 'range', day, startMinutes, endMinutes }
}

function deadlineBlock({ day }: ScheduleSide, minutes: number): ScheduleSpan {
  const startMinutes = Math.max(0, minutes - SHORT_BLOCK_MINUTES)
  return {
    kind: 'timed',
    anchor: 'deadline',
    day,
    startMinutes,
    endMinutes: Math.max(minutes, startMinutes + SHORT_BLOCK_MINUTES),
  }
}

/**
 * Where to show an entity with these dates. A range with both times is a block when it is shorter than
 * 24 hours, also over midnight, and whole days from there on. A range written backwards by hand is shown from its first
 * date: a short block when that has a time, else that one day.
 */
export function classifySchedule({ first, second }: SchedulePair): ScheduleSpan {
  if (!first && !second) return { kind: 'unscheduled' }
  if (!first) {
    const deadline = second!
    return deadline.minutes === null
      ? { kind: 'milestone', milestone: 'deadline', day: deadline.day }
      : deadlineBlock(deadline, deadline.minutes)
  }
  const { day, minutes } = first
  if (!second) {
    if (minutes === null) return { kind: 'milestone', milestone: 'start', day }
    const endMinutes = Math.min(minutes + DEFAULT_BLOCK_MINUTES, MINUTES_PER_DAY)
    return { kind: 'timed', anchor: 'start', day, startMinutes: minutes, endMinutes }
  }

  if (minutes !== null && second.minutes !== null) {
    const length = (second.day - day) * MINUTES_PER_DAY + second.minutes - minutes
    if (length < MINUTES_PER_DAY) return rangeBlock(day, minutes, length)
  }
  // Without one of the times, a range over days covers its last day.
  if (second.day > day) {
    const endDay = lastDay(first, second)
    return { kind: 'allDay', startDay: day, endDay, startMinutes: minutes, endMinutes: second.minutes }
  }
  if (minutes !== null) return rangeBlock(day, minutes, 0)
  if (second.day === day && second.minutes !== null) return deadlineBlock(second, second.minutes)
  return { kind: 'allDay', startDay: day, endDay: day, startMinutes: null, endMinutes: null }
}

/** First and last day (included) `span` is shown on. */
export function spanDays(span: ScheduledSpan): { startDay: number; endDay: number } {
  if (span.kind === 'allDay') return { startDay: span.startDay, endDay: span.endDay }
  const isOverMidnight = span.kind === 'timed' && span.endMinutes > MINUTES_PER_DAY
  return { startDay: span.day, endDay: isOverMidnight ? span.day + 1 : span.day }
}
