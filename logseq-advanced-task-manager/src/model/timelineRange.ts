import type { DayRange } from './timelineLayout'
import type { TimelineZoom } from './types'

/**
 * Which days the Timeline has on its canvas (T-21312). The canvas is limited, so that it stays quick to
 * draw, and moves along as the user gets near one of its ends: scrolling never stops at a last day.
 *
 * Pure: no `@logseq/libs` or DOM imports.
 */

/** Days on each side of the middle: half a year, or two years at Month zoom. */
const REACH_DAYS: Readonly<Record<TimelineZoom, number>> = { day: 183, week: 183, month: 731 }

/**
 * The days to have on the canvas while `visible` is shown: `current` as long as it goes on for another
 * viewport on both sides, else as many days around the middle of `visible`.
 */
export function timelineWindow(zoom: TimelineZoom, visible: DayRange, current: DayRange | null = null): DayRange {
  const reach = REACH_DAYS[zoom]
  if (current) {
    // Less in a viewport so wide that a new canvas would not have that either.
    const room = Math.min(visible.endDay - visible.startDay + 1, Math.floor(reach / 2))
    if (visible.startDay - current.startDay >= room && current.endDay - visible.endDay >= room) return current
  }
  const middle = Math.floor((visible.startDay + visible.endDay) / 2)
  return { startDay: middle - reach, endDay: middle + reach }
}
