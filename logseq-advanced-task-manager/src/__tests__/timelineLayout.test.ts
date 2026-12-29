import { describe, expect, it } from 'vitest'
import { type ScheduleSpan, toDayNumber } from '../model/scheduleSpan'
import {
  buildTimelineHeader,
  compositeBar,
  createTimelineScale,
  dayToOffset,
  layoutTimelineLane,
  offsetToDay,
  timelineBar,
  visibleDays,
} from '../model/timelineLayout'
import type { TimelineZoom } from '../model/types'

/** Monday, Dec 28th, 2026. */
const DAY = toDayNumber(new Date(2026, 11, 28))
const ZOOMS: TimelineZoom[] = ['day', 'week', 'month']

const days = (start: number, end = start, startMinutes: number | null = null, endMinutes: number | null = null) =>
  ({ kind: 'allDay', startDay: DAY + start, endDay: DAY + end, startMinutes, endMinutes }) as const
const timed = (startMinutes: number, endMinutes: number) =>
  ({ kind: 'timed', anchor: 'range', day: DAY, startMinutes, endMinutes }) as const

describe('timeline coordinates', () => {
  it.each(ZOOMS)('converts dates to offsets and back at %s zoom', (zoom) => {
    const scale = createTimelineScale(zoom, DAY)
    expect(dayToOffset(scale, DAY)).toBe(0)
    for (const [day, minutes] of [[DAY, 0], [DAY + 3, 615], [DAY - 2, 1439], [DAY + 400, 1]]) {
      expect(offsetToDay(scale, dayToOffset(scale, day, minutes))).toEqual({ day, minutes })
    }
  })

  it('finds the days in the viewport', () => {
    const scale = createTimelineScale('week', DAY, 40)
    expect(visibleDays(scale, 0, 80)).toEqual({ startDay: DAY, endDay: DAY + 1 })
    expect(visibleDays(scale, 20, 80)).toEqual({ startDay: DAY, endDay: DAY + 2 })
    expect(visibleDays(scale, -40, 0)).toEqual({ startDay: DAY - 1, endDay: DAY - 1 })
  })
})

describe('timelineBar', () => {
  it('draws times at Day zoom and whole days at the others', () => {
    const at = (zoom: TimelineZoom, span: Parameters<typeof timelineBar>[1]) =>
      timelineBar(createTimelineScale(zoom, DAY, 24), span)
    expect(at('day', timed(9 * 60, 11 * 60))).toEqual({ left: 9, width: 2 })
    expect(at('week', timed(9 * 60, 11 * 60))).toEqual({ left: 0, width: 24 })
    expect(at('day', days(0, 1, 14 * 60, 11 * 60))).toEqual({ left: 14, width: 21 })
    expect(at('month', days(0, 1, 14 * 60, 11 * 60))).toEqual({ left: 0, width: 48 })
  })

  it('includes the last day of a date-only range, and a milestone\'s day', () => {
    const scale = createTimelineScale('day', DAY, 24)
    expect(timelineBar(scale, days(1, 3))).toEqual({ left: 24, width: 72 })
    expect(timelineBar(scale, days(0, 1, 14 * 60, 0))).toEqual({ left: 14, width: 34 })
    expect(timelineBar(scale, timed(18 * 60, 30 * 60))).toEqual({ left: 18, width: 12 })
    expect(timelineBar(scale, { kind: 'milestone', milestone: 'deadline', day: DAY + 1 })).toEqual({ left: 24, width: 24 })
  })
})

describe('layoutTimelineLane', () => {
  const lane = (spans: Record<string, ScheduleSpan>, opts?: Parameters<typeof layoutTimelineLane>[2]) => {
    const items = Object.entries(spans).map(([id, span]) => ({ id, span }))
    const { items: out, trackCount } = layoutTimelineLane(items, createTimelineScale('week', DAY, 10), opts)
    return { tracks: Object.fromEntries(out.map((i) => [i.id, i.track])), trackCount }
  }

  it('stacks overlapping items and lets the others share a sub-row', () => {
    expect(lane({ c: days(4, 6), b: days(2, 4), a: days(0, 3), d: days(5, 5), u: { kind: 'unscheduled' } })).toEqual({
      tracks: { a: 0, b: 1, c: 0, d: 1 },
      trackCount: 2,
    })
  })

  it('shares a sub-row between bars that only touch, whatever their offsets round to', () => {
    const scale = createTimelineScale('day', DAY)
    for (let start = 5; start < 24 * 60 - 180; start += 5) {
      const items = [
        { id: 'a', span: timed(start, start + 90) },
        { id: 'b', span: timed(start + 90, start + 155) },
      ]
      expect(layoutTimelineLane(items, scale).trackCount).toBe(1)
    }
  })

  it('has no sub-rows when empty', () => {
    expect(lane({})).toEqual({ tracks: {}, trackCount: 0 })
  })

  it('stacks neighbors that a minimum width or gap makes overlap', () => {
    const neighbors = { a: days(0), b: days(1) }
    expect(lane(neighbors).trackCount).toBe(1)
    expect(lane(neighbors, { minWidth: 15 }).trackCount).toBe(2)
    expect(lane(neighbors, { gap: 1 }).trackCount).toBe(2)
  })

  it('makes an item with one date as wide as its content, from or up to that date', () => {
    const scale = createTimelineScale('week', DAY, 10)
    const bar = (side: 'start' | 'end', contentWidth: number) => {
      const items = [{ id: 'a', span: days(5), open: { side, contentWidth } }]
      const { left, width } = layoutTimelineLane(items, scale, { openLength: 15, minWidth: 100 }).items[0]
      return [left, left + width]
    }
    expect(bar('end', 40)).toEqual([50, 90])
    expect(bar('end', 70)).toEqual([50, 120])
    expect(bar('start', 40)).toEqual([20, 60])
    // Never without room to fade out next to its day.
    expect(bar('end', 5)).toEqual([50, 75])
    expect(bar('start', 5)).toEqual([35, 60])
  })
})

describe('compositeBar', () => {
  it('goes from the first start to the last end', () => {
    const items = [days(4, 6), days(1, 2), days(3, 9), { kind: 'unscheduled' } as const].map((span, i) => ({
      id: String(i),
      span,
    }))
    const scale = createTimelineScale('week', DAY, 10)
    expect(compositeBar(items, scale)).toEqual({ left: 10, width: 90, startDay: DAY + 1, endDay: DAY + 9 })
    expect(compositeBar(items.slice(3), scale)).toBeNull()
  })
})

describe('buildTimelineHeader', () => {
  const summary = (ticks: Array<{ startDay: number; endDay: number; label: string }>) =>
    ticks.map((t) => [t.label, t.startDay - DAY, t.endDay - DAY])

  it('has months over days at Day zoom', () => {
    const header = buildTimelineHeader(DAY + 2, DAY + 5, 'day')
    expect(summary(header.major)).toEqual([['December 2026', 2, 3], ['January 2027', 4, 5]])
    expect(header.minor.map((t) => t.label)).toEqual(['Wed 30', 'Thu 31', 'Fri 1', 'Sat 2'])
  })

  it('has months over weeks at Week zoom, respecting the start of the week', () => {
    const minor = (startOfWeek: number) => summary(buildTimelineHeader(DAY + 1, DAY + 8, 'week', startOfWeek).minor)
    expect(minor(1)).toEqual([['28', 1, 6], ['4', 7, 8]])
    expect(minor(0)).toEqual([['27', 1, 5], ['3', 6, 8]])
  })

  it('has years over months at Month zoom', () => {
    const header = buildTimelineHeader(DAY, DAY + 40, 'month')
    expect(summary(header.major)).toEqual([['2026', 0, 3], ['2027', 4, 40]])
    expect(summary(header.minor)).toEqual([['Dec', 0, 3], ['Jan', 4, 34], ['Feb', 35, 40]])
    expect(header.weekends).toEqual([])
  })

  it('finds weekends, also ones cut by the range', () => {
    const weekends = buildTimelineHeader(DAY - 1, DAY + 12, 'week').weekends
    expect(weekends.map((w) => [w.startDay - DAY, w.endDay - DAY])).toEqual([[-1, -1], [5, 6], [12, 12]])
  })
})
