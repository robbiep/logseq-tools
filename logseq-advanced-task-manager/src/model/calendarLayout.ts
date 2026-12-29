import { getMonthCalendarGrid } from './dates'
import { packIntervals } from './intervalPacking'
import { MINUTES_PER_DAY, type ScheduledSpan, type ScheduleSpan, spanDays, toDayNumber, weekdayOf } from './scheduleSpan'

/**
 * Positions of the Calendar's items (T-21310): the week rows of Month view, which are also the
 * All-day strip of Day and Week view, and the hour columns of Day and Week view.
 *
 * Pure: no `@logseq/libs` or DOM imports.
 */

export interface CalendarItem {
  id: string
  span: ScheduleSpan
}

type ShownItem = { id: string; span: ScheduledSpan }

const isShown = (item: CalendarItem): item is ShownItem => item.span.kind !== 'unscheduled'

/** First day of the week `day` is in. `startOfWeek`: 0 (Sunday) to 6, as `store.startOfWeek`. */
export function startOfWeekDay(day: number, startOfWeek = 0): number {
  return day - ((((weekdayOf(day) - startOfWeek) % 7) + 7) % 7)
}

/** The first day of each week row of a month; 4 to 6 rows, only those with a day of that month. */
export function getMonthWeekStarts(year: number, monthIdx: number, startOfWeek = 0): number[] {
  const grid = getMonthCalendarGrid(year, monthIdx, startOfWeek)
  const starts: number[] = []
  for (let i = 0; i < grid.length; i += 7) {
    if (grid.slice(i, i + 7).some((cell) => cell.inCurrentMonth)) starts.push(toDayNumber(grid[i].date))
  }
  return starts
}

/** One item's bar (or single-line entry) in one row of days. Columns are 0-based and included. */
export interface WeekSegment {
  id: string
  startCol: number
  endCol: number
  /** 0-based line within the row, from the top. */
  track: number
  /** The item started before this row / goes on after it. */
  continuesBefore: boolean
  continuesAfter: boolean
}

export interface WeekRowLayout {
  segments: WeekSegment[]
  /** Lines used by `segments`. */
  trackCount: number
  /** Per column, how many of its items have no line: the N of its `+N more`. */
  overflow: number[]
}

/** Bars over several days first, then single whole days, then timed blocks. */
function rowRank(span: ScheduledSpan): number {
  const { startDay, endDay } = spanDays(span)
  if (endDay > startDay) return 0
  return span.kind === 'timed' ? 2 : 1
}

function compareInRow(a: ShownItem, b: ShownItem): number {
  const rank = rowRank(a.span) - rowRank(b.span)
  if (rank !== 0) return rank
  const daysA = spanDays(a.span)
  const daysB = spanDays(b.span)
  const byDays = daysA.startDay - daysB.startDay || daysB.endDay - daysA.endDay
  if (byDays !== 0 || a.span.kind !== 'timed' || b.span.kind !== 'timed') return byDays
  return a.span.startMinutes - b.span.startMinutes || a.span.endMinutes - b.span.endMinutes
}

/**
 * Lays out the items of `dayCount` days from `firstDay` as one row: a week of Month view, or the
 * All-day strip (pass it the items that are not `timed`). Items that compare equal keep their order.
 *
 * At most `maxTracks` lines are used. An item that gets none is left out on all its days of the row
 * and counted in `overflow`; the `+N more` line comes on top of `maxTracks`.
 */
export function layoutWeekRow(
  items: readonly CalendarItem[],
  firstDay: number,
  opts: { dayCount?: number; maxTracks?: number } = {}
): WeekRowLayout {
  const { dayCount = 7, maxTracks = Infinity } = opts
  const endDay = firstDay + dayCount - 1
  const inRow = items
    .filter(isShown)
    .filter(({ span }) => spanDays(span).startDay <= endDay && spanDays(span).endDay >= firstDay)
    .sort(compareInRow)
  const bars = inRow.map(({ id, span }) => {
    const days = spanDays(span)
    return {
      id,
      startCol: Math.max(days.startDay, firstDay) - firstDay,
      endCol: Math.min(days.endDay, endDay) - firstDay,
      continuesBefore: days.startDay < firstDay,
      continuesAfter: days.endDay > endDay,
    }
  })
  const { tracks, trackCount } = packIntervals(bars.map((bar) => ({ start: bar.startCol, end: bar.endCol + 1 })))

  const segments: WeekSegment[] = []
  const overflow = new Array<number>(dayCount).fill(0)
  bars.forEach((bar, i) => {
    const track = tracks[i]
    if (track < maxTracks) {
      segments.push({ ...bar, track })
    } else {
      for (let col = bar.startCol; col <= bar.endCol; col++) overflow[col]++
    }
  })
  return { segments, trackCount: Math.min(trackCount, maxTracks), overflow }
}

/** One timed block, or its part, in a day's hour column. */
export interface DayBlock {
  id: string
  /** Distance from `00:00` and length, in the unit of `hourHeight`. */
  top: number
  height: number
  /** The block's place among the `colCount` equally wide sub-columns its group of overlapping blocks shares. */
  colIndex: number
  colCount: number
  /** The block started the day before / goes on after midnight. */
  continuesBefore: boolean
  continuesAfter: boolean
}

export function minutesToOffset(minutes: number, hourHeight: number): number {
  return (minutes / 60) * hourHeight
}

/** The time of day at `offset` below `00:00`, kept within the day. Not rounded: see `snapMinutes`. */
export function offsetToMinutes(offset: number, hourHeight: number): number {
  return Math.min(MINUTES_PER_DAY, Math.max(0, (offset / hourHeight) * 60))
}

/**
 * Lays out the timed items of `day`; others are ignored. One that goes over midnight has a part on each
 * of its days. Blocks shorter than `minBlockMinutes` are
 * drawn, and kept clear of each other, as if they were that long.
 */
export function layoutDayColumn(
  items: readonly CalendarItem[],
  day: number,
  opts: { hourHeight: number; minBlockMinutes?: number }
): DayBlock[] {
  const { hourHeight, minBlockMinutes = 15 } = opts
  const blocks = items
    .flatMap(({ id, span }) => {
      if (span.kind !== 'timed') return []
      const { startDay, endDay } = spanDays(span)
      if (day < startDay || day > endDay) return []
      const before = (day - startDay) * MINUTES_PER_DAY
      const start = Math.min(Math.max(0, span.startMinutes - before), MINUTES_PER_DAY - minBlockMinutes)
      const end = Math.min(span.endMinutes - before, MINUTES_PER_DAY)
      return [
        {
          id,
          start,
          end: Math.max(end, start + minBlockMinutes),
          continuesBefore: day > startDay,
          continuesAfter: day < endDay,
        },
      ]
    })
    .sort((a, b) => a.start - b.start || b.end - a.end)

  const out: DayBlock[] = []
  for (let from = 0; from < blocks.length; ) {
    // A group: blocks linked by overlaps, even if its first and last don't overlap each other.
    let to = from + 1
    let groupEnd = blocks[from].end
    while (to < blocks.length && blocks[to].start < groupEnd) {
      groupEnd = Math.max(groupEnd, blocks[to].end)
      to++
    }
    const group = blocks.slice(from, to)
    const { tracks: columns, trackCount: colCount } = packIntervals(group)
    group.forEach(({ start, end, ...block }, i) => {
      out.push({
        ...block,
        top: minutesToOffset(start, hourHeight),
        height: minutesToOffset(end - start, hourHeight),
        colIndex: columns[i],
        colCount,
      })
    })
    from = to
  }
  return out
}
