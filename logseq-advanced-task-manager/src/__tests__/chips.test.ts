// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createRemovableChip } from '../ui/chips'

describe('createRemovableChip', () => {
  it('orders leading, truncatable text, trailing and × so only the text shrinks (U-59)', () => {
    const leading = document.createElement('span')
    const trailing = document.createElement('span')
    const onRemove = vi.fn()
    const name = 'A very long page name that should truncate inside the chip'
    const chip = createRemovableChip(document, { text: name, removeLabel: `Remove ${name}`, onRemove, leading, trailing })

    const [first, text, third, rm] = Array.from(chip.children) as HTMLElement[]
    expect(first).toBe(leading)
    expect(text.className).toBe('latm-cprop-option-text')
    expect(text.textContent).toBe(name)
    expect(text.title).toBe(name)
    expect(third).toBe(trailing)
    expect(rm.className).toContain('latm-cprop-option-remove')
    expect(rm.getAttribute('aria-label')).toBe(`Remove ${name}`)

    rm.click()
    expect(onRemove).toHaveBeenCalledOnce()
  })
})
