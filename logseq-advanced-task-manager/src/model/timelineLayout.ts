import { type CalendarItem, startOfWeekDay } from './calendarLayout'
import { formatLogseqDate } from './dates'
import { packIntervals } from './intervalPacking'
import {
  fromDayNumber,
  MINUTES_PER_DAY,
  type ScheduledSpan,
  spanDays,
  toDayNumber,
  weekdayOf,
} from './scheduleSpan'
import type { TimelineZoom } from './types'

/**
 * Positions on the Timeline's horizontal canvas (T-21310): dates to offsets and back, header ticks,
 * weekends, and the sub-rows of a swimlane.
 *
 * Pure: no `@logseq/libs` or DOM imports.
 */

/** Width of a day at each zoom level, in px. */
export const TIMELINE_DAY_WIDTH: Readonly<Record<TimelineZoom, number>> = { day: 160, week: 40, month: 8 }

/** Both days included. */
export interface DayRange {
  startDay: number
  endDay: number
}

export interface TimelineScale {
  zoom: TimelineZoom
  /** The day at offset 0 (`toDayNumber`). */
  originDay: number
  dayWidth: number
}

export function createTimelineScale(
  zoom: TimelineZoom,
  originDay: number,
  dayWidth = TIMELINE_DAY_WIDTH[zoom]
): TimelineScale {
  return { zoom, originDay, dayWidth }
}

/** Offset of a day's start, or of `minutes` into it. */
export function dayToOffset(scale: TimelineScale, day: number, minutes = 0): number {
  return (day - scale.originDay + minutes / MINUTES_PER_DAY) * scale.dayWidth
}

/** The day at `offset` and the minutes into it, rounded to whole minutes. */
export function offsetToDay(scale: TimelineScale, offset: number): { day: number; minutes: number } {
  const total = Math.round((offset / scale.dayWidth) * MINUTES_PER_DAY)
  const days = Math.floor(total / MINUTES_PER_DAY)
  return { day: scale.originDay + days, minutes: total - days * MINUTES_PER_DAY }
}

/** Days (included) that are at least partly in a viewport scrolled to `scrollLeft`. */
export function visibleDays(
  scale: TimelineScale,
  scrollLeft: number,
  viewportWidth: number
): DayRange {
  const startDay = scale.originDay + Math.floor(scrollLeft / scale.dayWidth)
  const endDay = scale.originDay + Math.ceil((scrollLeft + viewportWidth) / scale.dayWidth) - 1
  return { startDay, endDay: Math.max(startDay, endDay) }
}

export interface TimelineBar {
  left: number
  width: number
}

/**
 * Where `span` is drawn. Times count at Day zoom only; at Week and Month zoom, where a few hours
 * would be too narrow to read, every day an item touches is whole.
 */
export function timelineBar(scale: TimelineScale, span: ScheduledSpan): TimelineBar {
  const { startDay, endDay } = spanDays(span)
  let left = dayToOffset(scale, startDay)
  let right = dayToOffset(scale, endDay + 1)
  if (scale.zoom === 'day' && span.kind !== 'milestone') {
    left = dayToOffset(scale, startDay, span.startMinutes ?? 0)
    // An end at `00:00` counts `endDay` as a whole day (see `ScheduleSpan`), like no time at all.
    // A block's end counts from its start day, also after midnight.
    if (span.endMinutes) right = dayToOffset(scale, span.kind === 'timed' ? startDay : endDay, span.endMinutes)
  }
  return { left, width: right - left }
}

/** In px. Offsets are fractions, so bars that only touch can come out overlapping by a rounding error. */
const ROUNDING_TOLERANCE = 1e-3

export interface TimelineLaneItem extends CalendarItem {
  /**
   * The side without a date. The bar is `contentWidth` wide, and goes on at least `openLength` past its
   * days there, whatever `minWidth` is.
   */
  open?: { side: 'start' | 'end'; contentWidth: number } | null
}

export interface TimelineItemLayout extends TimelineBar {
  id: string
  /** 0-based sub-row within the swimlane. */
  track: number
}

/**
 * Lays out one swimlane: items that don't overlap share a sub-row. Unscheduled items are left out.
 * Bars narrower than `minWidth` get that width, and bars in a sub-row are at least `gap` apart.
 */
export function layoutTimelineLane(
  items: readonly TimelineLaneItem[],
  scale: TimelineScale,
  opts: { minWidth?: number; gap?: number; openLength?: number } = {}
): { items: TimelineItemLayout[]; trackCount: number } {
  const { minWidth = 0, gap = 0, openLength = 0 } = opts
  const bars = items
    .flatMap(({ id, span, open }) => {
      if (span.kind === 'unscheduled') return []
      const bar = timelineBar(scale, span)
      const width = open ? Math.max(bar.width + openLength, open.contentWidth) : Math.max(bar.width, minWidth)
      return [{ id, left: open?.side === 'start' ? bar.left + bar.width - width : bar.left, width }]
    })
    .sort((a, b) => a.left - b.left || b.width - a.width)
  const { tracks, trackCount } = packIntervals(
    bars.map(({ left, width }) => ({ start: left, end: left + width + gap - ROUNDING_TOLERANCE }))
  )
  return {
    items: bars.map((bar, i) => ({ ...bar, track: tracks[i] })),
    trackCount,
  }
}

/** One bar over all `items`, from the first start to the last end, with its days; `null` if none has dates. */
export function compositeBar(items: readonly CalendarItem[], scale: TimelineScale): (TimelineBar & DayRange) | null {
  const spans = items.flatMap(({ span }) => (span.kind === 'unscheduled' ? [] : [span]))
  if (spans.length === 0) return null
  const bars = spans.map((span) => timelineBar(scale, span))
  const days = spans.map(spanDays)
  const left = Math.min(...bars.map((bar) => bar.left))
  return {
    left,
    width: Math.max(...bars.map((bar) => bar.left + bar.width)) - left,
    startDay: Math.min(...days.map((d) => d.startDay)),
    endDay: Math.max(...days.map((d) => d.endDay)),
  }
}

/** Days `startDay` to `endDay` (included) of a header cell, cut to the range asked for. */
export interface TimelineTick extends DayRange {
  label: string
}

export interface TimelineHeader {
  /** Months, or years at Month zoom. */
  major: TimelineTick[]
  /** Days, weeks (labelled with their first day, even when that is cut off), or months. */
  minor: TimelineTick[]
  /** Runs of Saturdays and Sundays to shade; none at Month zoom. */
  weekends: DayRange[]
}

const startOfMonth = (day: number) => {
  const date = fromDayNumber(day)
  return toDayNumber(new Date(date.getFullYear(), date.getMonth(), 1))
}
const startOfYear = (day: number) => toDayNumber(new Date(fromDayNumber(day).getFullYear(), 0, 1))

function buildTicks(
  startDay: number,
  endDay: number,
  /** The first day of the cell a day is in. */
  cellStart: (day: number) => number,
  labelPattern: string
): TimelineTick[] {
  const ticks: TimelineTick[] = []
  let current: number | null = null
  for (let day = startDay; day <= endDay; day++) {
    const start = cellStart(day)
    if (start === current) {
      ticks[ticks.length - 1].endDay = day
    } else {
      current = start
      ticks.push({ startDay: day, endDay: day, label: formatLogseqDate(fromDayNumber(start), labelPattern) })
    }
  }
  return ticks
}

/** Header cells and weekends of the days `startDay` to `endDay` (included). */
export function buildTimelineHeader(
  startDay: number,
  endDay: number,
  zoom: TimelineZoom,
  startOfWeek = 0
): TimelineHeader {
  if (zoom === 'month') {
    return {
      major: buildTicks(startDay, endDay, startOfYear, 'yyyy'),
      minor: buildTicks(startDay, endDay, startOfMonth, 'MMM'),
      weekends: [],
    }
  }
  const weekends: TimelineHeader['weekends'] = []
  for (let day = startDay; day <= endDay; day++) {
    if (weekdayOf(day) % 6 !== 0) continue
    const last = weekends.at(-1)
    if (last?.endDay === day - 1) last.endDay = day
    else weekends.push({ startDay: day, endDay: day })
  }
  return {
    major: buildTicks(startDay, endDay, startOfMonth, 'MMMM yyyy'),
    minor:
      zoom === 'day'
        ? buildTicks(startDay, endDay, (day) => day, 'E d')
        : buildTicks(startDay, endDay, (day) => startOfWeekDay(day, startOfWeek), 'd'),
    weekends,
  }
}
