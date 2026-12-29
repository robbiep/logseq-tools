import { describe, expect, it } from 'vitest'
import { timelineWindow } from '../model/timelineRange'

const visible = (startDay: number, days = 20) => ({ startDay, endDay: startDay + days - 1 })

describe('timelineWindow', () => {
  it('goes on for as long on both sides of what is shown, longer at Month zoom', () => {
    expect(timelineWindow('week', visible(1000, 21))).toEqual({ startDay: 827, endDay: 1193 })
    const month = timelineWindow('month', visible(1000, 21))
    expect(1010 - month.startDay).toBe(month.endDay - 1010)
    expect(month.endDay - month.startDay).toBeGreaterThan(365 * 3)
  })

  it('stays as it is until less than a viewport is left at one of its ends', () => {
    const current = timelineWindow('week', visible(1000))
    expect(timelineWindow('week', visible(current.startDay + 20), current)).toBe(current)
    expect(timelineWindow('week', visible(current.endDay - 39), current)).toBe(current)
    for (const next of [visible(current.startDay + 19), visible(current.endDay - 38), visible(5000)]) {
      const moved = timelineWindow('week', next, current)
      expect(moved.startDay).toBeLessThan(next.startDay - 20)
      expect(moved.endDay).toBeGreaterThan(next.endDay + 20)
    }
  })

  it('settles in a viewport wider than the canvas', () => {
    const wide = visible(1000, 600)
    const current = timelineWindow('week', wide)
    const again = timelineWindow('week', wide, current)
    expect(again).toEqual(current)
  })
})
