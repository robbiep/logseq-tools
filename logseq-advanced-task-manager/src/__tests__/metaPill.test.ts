// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { createHeaderLabelChips, truncateHeaderText } from '../ui/metaPill'

describe('truncateHeaderText', () => {
  it('keeps text of 20 characters or fewer', () => {
    expect(truncateHeaderText('a'.repeat(20))).toBe('a'.repeat(20))
  })
  it('cuts longer text to 20 characters plus an ellipsis', () => {
    expect(truncateHeaderText('Quarterly planning for the platform')).toBe('Quarterly planning f…')
  })
})

describe('createHeaderLabelChips', () => {
  const color = () => '#ff0000'
  it('shows every label when there are three or fewer', () => {
    const chips = createHeaderLabelChips(document, ['a', 'b', 'c'], color)
    expect(chips.map((c) => c.textContent)).toEqual(['a', 'b', 'c'])
  })
  it('shows three labels then an "N more" chip listing the rest', () => {
    const chips = createHeaderLabelChips(document, ['a', 'b', 'c', 'd', 'e'], color)
    expect(chips.map((c) => c.textContent)).toEqual(['a', 'b', 'c', '2 more'])
    expect(chips[3].title).toBe('d, e')
  })
  it('truncates long label names and keeps the full name as tooltip', () => {
    const [chip] = createHeaderLabelChips(document, ['an-extremely-long-label-name'], color)
    expect(chip.textContent).toBe('an-extremely-lo…')
    expect(chip.title).toBe('an-extremely-long-label-name')
  })
})
