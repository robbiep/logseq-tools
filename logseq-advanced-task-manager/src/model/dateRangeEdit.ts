/**
 * Edits of a built-in date range (Task `scheduled` → `due`, Project `start-date` → `target-date`)
 * with Google Calendar's rules (T-21309), and the 15-minute slots of the time dropdown.
 *
 * Rules (`dateRangePatch`), when both sides are set:
 * - Moving the start moves the end along, keeping the duration. A range that was already inverted
 *   has none to keep.
 * - Adding a time to the start of an all-day range within one day ends it an hour later.
 * - Moving the end only moves the start when the end would come before it: back by as much as the
 *   end moved, else (no duration to keep) to an hour before the end.
 * - Removing a time or a date never changes the other side.
 *
 * All arithmetic is on wall-clock minutes, so daylight saving never changes a duration.
 */
import {
  entityDateOnDay,
  formatEntityDateLink,
  parseEntityDateTime,
  parseTimeOfDay,
  type EntityDateTime,
} from './dates'

/** `first` is `Scheduled` (Tasks) / `Start` (Projects), `second` the delivery date, `Due` / `Target`. */
export type DateSide = 'first' | 'second'

export type DateRangeEdit =
  /** Exactly this value. */
  | { side: DateSide; type: 'set'; value: EntityDateTime }
  /** This day, at the side's own time. */
  | { side: DateSide; type: 'day'; day: Date }
  /** This `HH:mm` on the side's own day, else the other side's, else `fallbackDay`. */
  | { side: DateSide; type: 'time'; time: string; fallbackDay: Date }
  /** All-day: drops the time, keeps the day. */
  | { side: DateSide; type: 'clearTime' }
  | { side: DateSide; type: 'clear' }

/** Stored values of both sides, in any form `parseEntityDateTime` reads. */
export type DateRangeRaws = Record<DateSide, string | null | undefined>
/** New Block 1 values of the sides an edit writes. */
export type DateRangePatch = Partial<Record<DateSide, string | null>>

type Range = Record<DateSide, EntityDateTime | null>

const DAY = 24 * 60
const HOUR = 60
export const TIME_SLOT_MINUTES = 15

/** Minutes since midnight of an `HH:mm` (or any time `parseTimeOfDay` reads). */
export function minutesOfTime(time: string | null | undefined): number | null {
  const parsed = parseTimeOfDay(time)
  return parsed && parsed.hours * 60 + parsed.minutes
}

export function formatMinutes(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
}

/** The day as a count of days, free of daylight saving. */
const dayNumber = (d: Date) => Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000)

/** Wall-clock minutes; an all-day value counts from midnight. */
const wall = (v: EntityDateTime) => dayNumber(v.date) * DAY + (minutesOfTime(v.time) ?? 0)

/** `v` moved by `minutes`; an all-day value only by whole days. */
function moved(v: EntityDateTime, minutes: number): EntityDateTime {
  const total = (minutesOfTime(v.time) ?? 0) + minutes
  const day = new Date(v.date.getFullYear(), v.date.getMonth(), v.date.getDate() + Math.floor(total / DAY))
  return withTime(day, v.time ? formatMinutes(((total % DAY) + DAY) % DAY) : undefined)
}

function withTime(day: Date, time: string | undefined): EntityDateTime {
  return entityDateOnDay(day, time ? { date: day, hasTime: true, time } : null)
}

const sameDay = (a: EntityDateTime, b: EntityDateTime) => dayNumber(a.date) === dayNumber(b.date)

/** The end is before the start; an all-day side covers its whole day. */
function isInverted(first: EntityDateTime, second: EntityDateTime): boolean {
  return first.time && second.time ? wall(second) < wall(first) : dayNumber(second.date) < dayNumber(first.date)
}

/** How far a side moved: to the minute between two times when both sides have one, else in whole days. */
function shiftOf(from: EntityDateTime, to: EntityDateTime, other: EntityDateTime): number {
  return from.time && to.time && other.time ? wall(to) - wall(from) : (dayNumber(to.date) - dayNumber(from.date)) * DAY
}

/** The end that goes with a start moved from `was` to `first`. */
function endForStart(first: EntityDateTime, was: EntityDateTime | null, second: EntityDateTime): EntityDateTime {
  let end = second
  if (was && !isInverted(was, second)) {
    end = moved(second, shiftOf(was, first, second))
    if (first.time && !was.time && !end.time && sameDay(first, end)) return moved(first, HOUR)
  }
  if (!isInverted(first, end)) return end
  return end.time && first.time ? moved(first, HOUR) : withTime(first.date, end.time)
}

/** The start that goes with an end moved from `was` to `second`. */
function startForEnd(second: EntityDateTime, was: EntityDateTime | null, first: EntityDateTime): EntityDateTime {
  if (!isInverted(first, second)) return first
  if (was && !isInverted(first, was)) {
    const start = moved(first, shiftOf(was, second, first))
    if (!isInverted(start, second)) return start
  }
  return first.time && second.time ? moved(second, -HOUR) : withTime(second.date, first.time)
}

function editedValue(edit: DateRangeEdit, current: EntityDateTime | null, other: EntityDateTime | null): EntityDateTime | null {
  switch (edit.type) {
    case 'set':
      return edit.value
    case 'day':
      return entityDateOnDay(edit.day, current)
    case 'time':
      return withTime((current ?? other)?.date ?? edit.fallbackDay, edit.time)
    case 'clearTime':
      return current && withTime(current.date, undefined)
    case 'clear':
      return null
  }
}

/**
 * The Block 1 values to write for `edits`, made one after the other to a range stored as `raws`:
 * the sides edited, plus the other side when the rules in the module header move it. Bulk edits
 * call it per item, so each keeps its own times and duration.
 *
 * Clearing twice changes nothing, so `raws` may already include the clears among `edits`.
 */
export function dateRangePatch(raws: DateRangeRaws, edits: readonly DateRangeEdit[], dateFormat: string): DateRangePatch {
  const parse = (raw: string | null | undefined) => parseEntityDateTime(raw, undefined, dateFormat)
  const range: Range = { first: parse(raws.first), second: parse(raws.second) }
  const changed = new Set<DateSide>()
  for (const edit of edits) {
    const { side } = edit
    const was = range[side]
    const otherSide: DateSide = side === 'first' ? 'second' : 'first'
    const other = range[otherSide]
    const value = editedValue(edit, was, other)
    // No date to take a time from (or one that can't be read): leave it as it is.
    if (edit.type === 'clearTime' && !value) continue
    range[side] = value
    changed.add(side)
    if (!value || !other || edit.type === 'clearTime') continue
    const next = side === 'first' ? endForStart(value, was, other) : startForEnd(value, was, other)
    if (wall(next) === wall(other) && next.time === other.time) continue
    range[otherSide] = next
    changed.add(otherSide)
  }
  const patch: DateRangePatch = {}
  for (const side of changed) {
    const value = range[side]
    patch[side] = value && formatEntityDateLink(value, dateFormat)
  }
  return patch
}

/** `15m`, `45m`, `1h`, `1.25h`, `1.5h`. */
export function formatDurationHint(minutes: number): string {
  return minutes < 60 ? `${minutes}m` : `${Number((minutes / 60).toFixed(2))}h`
}

export interface TimeSlot {
  /** 24h `HH:mm`. */
  time: string
  minutes: number
  /** Time since `durationFrom`, on slots after it. */
  hint: string | null
}

/** The day's 15-minute slots, `00:00` to `23:45`; `durationFrom` (minutes) is the start they end. */
export function timeSlots(durationFrom: number | null = null): TimeSlot[] {
  return Array.from({ length: DAY / TIME_SLOT_MINUTES }, (_, i) => {
    const minutes = i * TIME_SLOT_MINUTES
    const after = durationFrom === null ? 0 : minutes - durationFrom
    return { time: formatMinutes(minutes), minutes, hint: after > 0 ? formatDurationHint(after) : null }
  })
}
