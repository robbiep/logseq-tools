// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import {
  createHeaderLabelChips,
  createLabelsMoreBadge,
  createLabelsMoreButton,
  createRowEmptyLabelsButton,
  createRowLabelPill,
} from '../ui/metaPill'

describe('createHeaderLabelChips (U-69)', () => {
  const color = () => '#ff0000'
  it('shows every label by default, each with its full name as tooltip', () => {
    const chips = createHeaderLabelChips(document, ['a', 'b', 'c', 'd', 'e'], color)
    expect(chips.map((c) => c.textContent)).toEqual(['a', 'b', 'c', 'd', 'e'])
    expect(chips.map((c) => c.title)).toEqual(['a', 'b', 'c', 'd', 'e'])
    expect(chips.filter((c) => c.classList.contains('latm-label-pill-shrink'))).toEqual([chips[4]])
  })
  it('never caps the name length: long names stay whole for CSS to ellipsize', () => {
    const [chip] = createHeaderLabelChips(document, ['an-extremely-long-label-name'], color)
    expect(chip.querySelector('.latm-truncate')?.textContent).toBe('an-extremely-long-label-name')
    expect(chip.title).toBe('an-extremely-long-label-name')
  })
  it('shows `shown` chips then the shared +N badge as a span naming the rest', () => {
    const chips = createHeaderLabelChips(document, ['a', 'b', 'c', 'd', 'e'], color, 2)
    expect(chips.map((c) => c.textContent)).toEqual(['a', 'b', '+3'])
    expect(chips[1].classList.contains('latm-label-pill-shrink')).toBe(true)
    const more = chips[2]
    expect(more.tagName).toBe('SPAN')
    expect(more.className).toBe(createLabelsMoreButton(document, ['x']).className)
    expect(more.title).toBe('c, d, e')
    expect(more.getAttribute('aria-label')).toBe('3 more labels: c, d, e')
    expect(more.getAttribute('data-latm-labels-more')).toBe('3')
  })
})

describe('createLabelsMoreBadge (U-69)', () => {
  it('builds a span badge identical to the button apart from the tag', () => {
    const span = createLabelsMoreBadge(document, 'span', ['Mid', 'QA'])
    const button = createLabelsMoreButton(document, ['Mid', 'QA'])
    expect(span.tagName).toBe('SPAN')
    expect(span.hasAttribute('type')).toBe(false)
    for (const attr of ['class', 'title', 'aria-label', 'data-latm-labels-more']) {
      expect(span.getAttribute(attr)).toBe(button.getAttribute(attr))
    }
    expect(span.textContent).toBe('+2')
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
  it('header size drops the row sizing class', () => {
    const pill = createRowLabelPill(document, 'span', 'bug', '#22c55e', 'header')
    expect(pill.className).toBe('latm-label-chip forbid-edit')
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

describe('createRowEmptyLabelsButton (T-21213)', () => {
  it('renders a hover-reveal icon button with tag icon and accessible label', () => {
    const btn = createRowEmptyLabelsButton(document)
    expect(btn.tagName).toBe('BUTTON')
    expect(btn.type).toBe('button')
    expect(btn.className).toBe('latm-row-icon-btn latm-hover-reveal forbid-edit')
    expect(btn.title).toBe('Add labels')
    expect(btn.getAttribute('aria-label')).toBe('Add labels')
    expect(btn.hasAttribute('data-latm-labels-empty')).toBe(true)
    expect(btn.hasAttribute('data-latm-row-action')).toBe(false)
    expect(btn.querySelector('svg')).not.toBeNull()
  })
})
