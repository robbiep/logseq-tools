import { describe, expect, it } from 'vitest'
import { fitLabelPills, MIN_VISIBLE_CHARS } from '../ui/labelFit'

// 10px per character; cell 100px wide, 4px gaps, 10px of pill padding + border.
const measure = (text: string) => Array.from(text).length * 10
const metrics = { available: 100, gap: 4, pillChrome: 10 }
const fit = (labels: string[]) => fitLabelPills(labels, measure, metrics)

describe('fitLabelPills (U-48)', () => {
  it('shows nothing for no labels', () => {
    expect(fit([])).toEqual({ shown: 0, truncated: false })
  })

  it('shows every pill whole when they all fit', () => {
    // 30 + 4 + 30 + 4 + 30 = 98 ≤ 100
    expect(fit(['ab', 'cd', 'ef'])).toEqual({ shown: 3, truncated: false })
  })

  it('renders the first pill whole, then cuts the second short and counts the rest', () => {
    // 150px cell: Short = 60; room for #2 = 150 - 60 - 4 - (4 + "+1" 20) = 62 ≥ "Lon…" 50,
    // but < "Long label name" 160 → `(Short) (Long l…) (+1)`.
    expect(fitLabelPills(['Short', 'Long label name', 'QA'], measure, { ...metrics, available: 150 })).toEqual({
      shown: 2,
      truncated: true,
    })
  })

  it(`hides the next pill when fewer than ${MIN_VISIBLE_CHARS} characters would show`, () => {
    // Short = 60; room for #2 = 100 - 60 - 4 - 24 = 12 < "Lon…" 50
    expect(fit(['Short', 'Long label name', 'QA'])).toEqual({ shown: 1, truncated: false })
  })

  it('keeps the first pill (cut short) even when it alone is wider than the cell', () => {
    expect(fit(['an-extremely-long-label', 'b'])).toEqual({ shown: 1, truncated: true })
  })

  it('reserves room for the +N badge before placing a pill', () => {
    // "abcdef" (70) fits whole after "a" (20 + 4); with a "+1" badge (4 + 20) reserved it is cut short.
    expect(fit(['a', 'abcdef'])).toEqual({ shown: 2, truncated: false })
    expect(fit(['a', 'abcdef', 'x'])).toEqual({ shown: 2, truncated: true })
  })

  it('shows a short label (≤ 3 chars) only when it fits whole', () => {
    // room for #2 = 100 - 70 - 4 - 24 = 2 < "abc" 40
    expect(fit(['abcdef', 'abc', 'x'])).toEqual({ shown: 1, truncated: false })
  })
})
