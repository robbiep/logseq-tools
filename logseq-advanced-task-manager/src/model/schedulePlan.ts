import { atTimeOfDay, formatEntityDateLink } from './dates'
import {
  classifySchedule,
  DEFAULT_BLOCK_MINUTES,
  fromDayNumber,
  MINUTES_PER_DAY,
  type SchedulePair,
  type ScheduleSide,
  SHORT_BLOCK_MINUTES,
  spanDays,
} from './scheduleSpan'

/**
 * The dates an entity gets when its block or bar is dropped or resized on the Calendar or Timeline
 * (T-21310). Plans return both dates, to be written together in one Block 1 write
 * (`toTaskSchedulePatch`, `toProjectSchedulePatch`), or `null` when there is nothing to write.
 *
 * Pure: no `@logseq/libs` or DOM imports.
 */

/** Grid of the hour columns, and the shortest block a resize leaves. */
export const SNAP_MINUTES = 15

export function snapMinutes(minutes: number, step = SNAP_MINUTES): number {
  return Math.round(minutes / step) * step
}

/**
 * Where the start of the dragged block or bar lands; a caller whose pointer grabbed it further in
 * subtracts that distance first.
 * - `hours`: an hour column of Day or Week view. `minutes` is snapped here.
 * - `allDay`: the All-day strip, which removes times.
 * - `days`: a Month cell or Timeline day, which keeps times.
 */
export type MoveTarget =
  | { grid: 'hours'; day: number; minutes: number }
  | { grid: 'allDay'; day: number }
  | { grid: 'days'; day: number }

/**
 * Where the dragged edge lands. `hours`: minutes into the block's own day, snapped here. `days`: the
 * first (`start`) or last (`end`) day the bar covers.
 */
export type ResizeTarget = { grid: 'hours'; minutes: number } | { grid: 'days'; day: number }

/** The moment `minutes` after (or before) `day`'s midnight, on whichever day that is. */
function timedSide(day: number, minutes: number): ScheduleSide {
  const days = Math.floor(minutes / MINUTES_PER_DAY)
  return { day: day + days, minutes: minutes - days * MINUTES_PER_DAY }
}

const dateOnly = (day: number): ScheduleSide => ({ day, minutes: null })

const shiftDays = (side: ScheduleSide | null, days: number): ScheduleSide | null =>
  side && { ...side, day: side.day + days }

const sameSide = (a: ScheduleSide | null, b: ScheduleSide | null) =>
  a?.day === b?.day && a?.minutes === b?.minutes

const absoluteMinutes = (side: ScheduleSide) => side.day * MINUTES_PER_DAY + (side.minutes ?? 0)

/** `next`, or `null` when it changes nothing. */
const changed = (pair: SchedulePair, next: SchedulePair): SchedulePair | null =>
  sameSide(pair.first, next.first) && sameSide(pair.second, next.second) ? null : next

/** A range written backwards by hand, made the one it is shown as (`classifySchedule`). */
function withoutInversion(pair: SchedulePair): SchedulePair {
  const { first, second } = pair
  if (!first || !second) return pair
  const inverted =
    second.day < first.day ||
    (second.day === first.day &&
      first.minutes !== null &&
      second.minutes !== null &&
      second.minutes < first.minutes)
  if (!inverted) return pair
  return {
    first,
    second:
      first.minutes === null
        ? dateOnly(first.day)
        : timedSide(first.day, Math.min(MINUTES_PER_DAY, first.minutes + SHORT_BLOCK_MINUTES)),
  }
}

/**
 * Moves an entity, keeping its duration and which of its dates are set. Undated entities, and
 * date-only ones dropped on an hour, get a new range instead: one hour, or on a day grid that day as
 * the first date. A date-only deadline dropped on an hour stays a deadline, at the end of its block.
 * A date-only start with a timed end on a later day gets the hour, and the end keeps its time.
 */
export function planScheduleMove(original: SchedulePair, target: MoveTarget): SchedulePair | null {
  const pair = withoutInversion(original)
  const span = classifySchedule(pair)
  const { first, second } = pair

  if (target.grid !== 'hours') {
    if (span.kind === 'unscheduled') return { first: dateOnly(target.day), second: null }
    const { startDay, endDay } = spanDays(span)
    if (target.grid === 'allDay') {
      return changed(original, {
        first: first && dateOnly(target.day),
        second: second && dateOnly(target.day + endDay - startDay),
      })
    }
    const delta = target.day - startDay
    if (delta === 0) return null
    return { first: shiftDays(first, delta), second: shiftDays(second, delta) }
  }

  // At 23:59 at the latest: `00:00` would be a deadline of the next day.
  const deadlineAt = (startMinutes: number): ScheduleSide => ({
    day: target.day,
    minutes: Math.min(MINUTES_PER_DAY - 1, startMinutes + SHORT_BLOCK_MINUTES),
  })
  const start = Math.min(MINUTES_PER_DAY - SNAP_MINUTES, Math.max(0, snapMinutes(target.minutes)))
  if (span.kind === 'timed') {
    if (target.day === span.day && target.minutes === span.startMinutes) return null
    if (span.anchor === 'deadline') {
      return changed(original, { first: shiftDays(first, target.day - span.day), second: deadlineAt(start) })
    }
  }
  if (first && first.minutes !== null) {
    const nextFirst = timedSide(target.day, start)
    const delta = absoluteMinutes(nextFirst) - absoluteMinutes(first)
    const nextSecond =
      second && second.minutes !== null
        ? timedSide(second.day, second.minutes + delta)
        : shiftDays(second, nextFirst.day - first.day)
    return changed(original, { first: nextFirst, second: nextSecond })
  }
  if (span.kind === 'milestone' && span.milestone === 'deadline') {
    return { first: null, second: deadlineAt(start) }
  }
  if (first && second && second.minutes !== null) {
    return { first: timedSide(target.day, start), second: shiftDays(second, target.day - first.day) }
  }
  return {
    first: timedSide(target.day, start),
    second: timedSide(target.day, start + DEFAULT_BLOCK_MINUTES),
  }
}

/**
 * Moves one edge of an entity's block or bar; the other stays where it is shown. An entity with a
 * single date gets both, so the result is always the range on screen. On hours a block stays within
 * its day, or under 24 hours if it already goes over midnight, and at least `SNAP_MINUTES` long; on days a bar covers at least one day and stored times
 * are kept.
 *
 * `null` also for what has no such edge: undated entities, and on hours anything but a timed block.
 */
export function planScheduleResize(
  original: SchedulePair,
  edge: 'start' | 'end',
  target: ResizeTarget
): SchedulePair | null {
  const pair = withoutInversion(original)
  const span = classifySchedule(pair)
  if (span.kind === 'unscheduled') return null

  if (target.grid === 'hours') {
    if (span.kind !== 'timed') return null
    let { startMinutes, endMinutes } = span
    if (target.minutes === (edge === 'start' ? startMinutes : endMinutes)) return null
    const snapped = snapMinutes(target.minutes)
    const isOverMidnight = endMinutes > MINUTES_PER_DAY
    const longest = MINUTES_PER_DAY - SNAP_MINUTES
    if (edge === 'start') {
      const earliest = isOverMidnight ? endMinutes - longest : 0
      startMinutes = Math.max(earliest, Math.min(snapped, endMinutes - SNAP_MINUTES))
    } else {
      const latest = isOverMidnight ? startMinutes + longest : MINUTES_PER_DAY
      endMinutes = Math.min(latest, Math.max(snapped, startMinutes + SNAP_MINUTES))
    }
    if (startMinutes === span.startMinutes && endMinutes === span.endMinutes) return null
    return changed(original, {
      first: timedSide(span.day, startMinutes),
      second: timedSide(span.day, endMinutes),
    })
  }

  const { startDay, endDay } = spanDays(span)
  let first = pair.first ?? dateOnly(startDay)
  let second = pair.second ?? dateOnly(endDay)
  if (edge === 'start') {
    const delta = Math.min(target.day, endDay) - startDay
    if (delta === 0) return null
    first = { ...first, day: first.day + delta }
  } else {
    const delta = Math.max(target.day, startDay) - endDay
    if (delta === 0) return null
    second = { ...second, day: second.day + delta }
  }
  // Shrunk to one day, the kept times can be backwards (`14:00` → `11:00`): the dragged one gives way.
  if (first.minutes !== null && second.minutes !== null && absoluteMinutes(second) <= absoluteMinutes(first)) {
    if (edge === 'start') {
      first = { day: first.day, minutes: Math.max(0, second.minutes - DEFAULT_BLOCK_MINUTES) }
    } else {
      second = timedSide(first.day, Math.min(MINUTES_PER_DAY, first.minutes + DEFAULT_BLOCK_MINUTES))
    }
  }
  return { first, second }
}

/**
 * Where a dragged item's start lands (T-21313) when its pointer goes from `press` to `at`: the point it
 * was grabbed at stays under the pointer. Points are `MoveTarget`s with the pointer's own minutes, not
 * snapped. `press` is `null` for an item that was not on a grid (Unscheduled drawer).
 *
 * Something dropped on the hours from elsewhere starts at the pointer: it has no place there yet. What
 * only moves along the All-day strip, like a range of days with times, keeps its times.
 */
export function moveTargetAt(original: SchedulePair, press: MoveTarget | null, at: MoveTarget): MoveTarget {
  const span = classifySchedule(withoutInversion(original))
  if (!press || span.kind === 'unscheduled') return at
  // The day of the item that was grabbed, counted from its first.
  const grabbedDay = press.day - spanDays(span).startDay
  if (at.grid !== 'hours') {
    return { grid: press.grid === 'allDay' ? 'days' : at.grid, day: at.day - grabbedDay }
  }
  if (press.grid !== 'hours' || span.kind !== 'timed') return at
  const minutes = Math.round(at.minutes - press.minutes + span.startMinutes)
  // Held by its part after midnight, a block can also come to start on the day it is held on.
  const isNextDay = grabbedDay > 0 && minutes >= MINUTES_PER_DAY
  return {
    grid: 'hours',
    day: at.day - grabbedDay + (isNextDay ? 1 : 0),
    minutes: isNextDay ? minutes - MINUTES_PER_DAY : minutes,
  }
}

/**
 * Where the dragged edge lands when the pointer goes from `press` to `at`; `null` when `at` is not on
 * the grid the edge is on. The edge moves by as much as the pointer, as handles are not exactly on it.
 */
export function resizeTargetAt(
  original: SchedulePair,
  edge: 'start' | 'end',
  press: MoveTarget,
  at: MoveTarget
): ResizeTarget | null {
  const span = classifySchedule(withoutInversion(original))
  if (span.kind === 'unscheduled') return null
  if (press.grid === 'hours') {
    if (at.grid !== 'hours' || span.kind !== 'timed') return null
    const from = edge === 'start' ? span.startMinutes : span.endMinutes
    return { grid: 'hours', minutes: Math.round(from + at.minutes - press.minutes) }
  }
  const { startDay, endDay } = spanDays(span)
  return { grid: 'days', day: (edge === 'start' ? startDay : endDay) + at.day - press.day }
}

/**
 * The range selected on empty slots from `press` to `at`, in either direction: every quarter of an hour
 * or day touched. Hours stay on the day pressed, and are a default block long without `at` (a click).
 */
export function planSlotRange(press: MoveTarget, at: MoveTarget | null): SchedulePair {
  if (press.grid !== 'hours') {
    const other = at?.day ?? press.day
    return { first: dateOnly(Math.min(press.day, other)), second: dateOnly(Math.max(press.day, other)) }
  }
  const slotOf = (minutes: number) =>
    Math.min(MINUTES_PER_DAY - SNAP_MINUTES, Math.max(0, Math.floor(minutes / SNAP_MINUTES) * SNAP_MINUTES))
  const from = slotOf(press.minutes)
  if (at?.grid !== 'hours') {
    return {
      first: timedSide(press.day, from),
      second: timedSide(press.day, Math.min(MINUTES_PER_DAY, from + DEFAULT_BLOCK_MINUTES)),
    }
  }
  const to = slotOf(at.minutes)
  return {
    first: timedSide(press.day, Math.min(from, to)),
    second: timedSide(press.day, Math.max(from, to) + SNAP_MINUTES),
  }
}

/** The Block 1 value of a date (`formatEntityDateLink`). */
function formatSide({ day, minutes }: ScheduleSide, dateFormat?: string): string {
  const date = fromDayNumber(day)
  const value =
    minutes === null
      ? { date, hasTime: false }
      : atTimeOfDay(date, { hours: Math.floor(minutes / 60), minutes: minutes % 60 })
  return formatEntityDateLink(value, dateFormat)
}

/** `side` of a plan as a patch value; `undefined` leaves the property as it is. */
function patchSide(plan: SchedulePair, original: SchedulePair, side: 'first' | 'second', dateFormat?: string) {
  const next = plan[side]
  return next && original.unreadable !== side ? formatSide(next, dateFormat) : undefined
}

/**
 * A plan for `original` as the patch of `EntityMutations.updateTaskFields`. Dates the plan doesn't set
 * are `undefined`, never `null`: a plan removes no date, and one that can't be read keeps its text.
 */
export function toTaskSchedulePatch(
  plan: SchedulePair,
  original: SchedulePair,
  dateFormat?: string
): { scheduled?: string; due?: string } {
  return {
    scheduled: patchSide(plan, original, 'first', dateFormat),
    due: patchSide(plan, original, 'second', dateFormat),
  }
}

/** `toTaskSchedulePatch` for `EntityMutations.updateProjectFields`. */
export function toProjectSchedulePatch(
  plan: SchedulePair,
  original: SchedulePair,
  dateFormat?: string
): { startDate?: string; targetDate?: string } {
  return {
    startDate: patchSide(plan, original, 'first', dateFormat),
    targetDate: patchSide(plan, original, 'second', dateFormat),
  }
}
