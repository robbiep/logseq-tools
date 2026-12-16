// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { createHeaderLabelChips, createLabelsMoreButton, createRowLabelPill, truncateHeaderText } from '../ui/metaPill'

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

describe('createRowLabelPill (U-48)', () => {
  it('matches the header chip look: tinted background, colored text, no dot', () => {
    const [header] = createHeaderLabelChips(document, ['bug'], () => '#22c55e')
    const pill = createRowLabelPill(document, 'button', 'bug', '#22c55e')
    expect(pill.tagName).toBe('BUTTON')
    expect(pill.type).toBe('button')
    expect(pill.classList.contains('latm-label-chip')).toBe(true)
    expect(pill.classList.contains('latm-row-label-chip')).toBe(true)
    expect(pill.style.color).toBe(header.style.color)
    expect(pill.style.backgroundColor).toBe(header.style.backgroundColor)
    expect(pill.querySelector('.latm-dot')).toBeNull()
  })
  it('keeps the full name in a truncating span and the tooltip', () => {
    const name = 'an-extremely-long-label-name'
    const pill = createRowLabelPill(document, 'span', name, '#3b82f6')
    expect(pill.tagName).toBe('SPAN')
    expect(pill.title).toBe(name)
    expect(pill.getAttribute('data-latm-label-pill')).toBe(name)
    expect(pill.querySelector('.latm-truncate')?.textContent).toBe(name)
  })
})

describe('createLabelsMoreButton (U-48, U-53)', () => {
  it('counts the hidden labels and names them in its tooltip and aria-label', () => {
    const more = createLabelsMoreButton(document, ['Mid', 'QA'])
    expect(more.tagName).toBe('BUTTON')
    expect(more.type).toBe('button')
    expect(more.className).toBe('latm-progress-pill latm-labels-more-btn forbid-edit')
    expect(more.textContent).toBe('+2')
    expect(more.title).toBe('Mid, QA')
    expect(more.getAttribute('aria-label')).toBe('2 more labels: Mid, QA')
    expect(more.getAttribute('data-latm-labels-more')).toBe('2')
    expect(more.hasAttribute('data-latm-row-action')).toBe(false)
  })
})
