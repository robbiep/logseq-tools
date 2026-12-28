/** `end` is exclusive, so intervals that only touch don't overlap. */
export interface Interval {
  start: number
  end: number
}

/**
 * Puts each interval on the first track (0-based) where it overlaps nothing placed before it. The
 * order of `intervals` is the priority: earlier ones get the lower tracks. Returns the tracks in the
 * same order.
 */
export function packIntervals(intervals: readonly Interval[]): number[] {
  const tracks: Array<{ end: number; items: Interval[] }> = []
  return intervals.map((interval) => {
    const overlaps = (other: Interval) => other.start < interval.end && interval.start < other.end
    let index = tracks.findIndex((t) => interval.start >= t.end || !t.items.some(overlaps))
    if (index === -1) index = tracks.push({ end: -Infinity, items: [] }) - 1
    const track = tracks[index]
    track.items.push(interval)
    track.end = Math.max(track.end, interval.end)
    return index
  })
}
