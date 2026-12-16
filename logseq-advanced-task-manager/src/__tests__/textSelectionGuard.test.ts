import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { bindHubTextSelectionGuard } from '../ui/textSelectionGuard'

function mouseDown(target: Element, init: MouseEventInit = {}): MouseEvent {
  const ev = new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, ...init })
  target.dispatchEvent(ev)
  return ev
}

describe('bindHubTextSelectionGuard (U-65)', () => {
  let root: HTMLElement
  let title: HTMLElement
  let input: HTMLInputElement
  let cleanup: () => void

  beforeEach(() => {
    root = document.createElement('div')
    root.className = 'latm-hub'
    const row = document.createElement('div')
    title = document.createElement('span')
    title.textContent = 'Row title'
    row.appendChild(title)
    input = document.createElement('input')
    row.appendChild(input)
    root.appendChild(row)
    document.body.appendChild(root)
    cleanup = bindHubTextSelectionGuard(root)
  })

  afterEach(() => {
    cleanup()
    root.remove()
  })

  it('cancels Shift+mousedown on non-input Hub content', () => {
    expect(mouseDown(title, { shiftKey: true }).defaultPrevented).toBe(true)
  })

  it('cancels it even when a row control stops propagation', () => {
    title.addEventListener('mousedown', (e) => e.stopPropagation())
    expect(mouseDown(title, { shiftKey: true }).defaultPrevented).toBe(true)
  })

  it('leaves plain clicks, other buttons and text fields alone', () => {
    expect(mouseDown(title).defaultPrevented).toBe(false)
    expect(mouseDown(title, { shiftKey: true, button: 2 }).defaultPrevented).toBe(false)
    expect(mouseDown(input, { shiftKey: true }).defaultPrevented).toBe(false)
  })

  it('blurs a focused text field so its commit-on-blur still runs', () => {
    input.focus()
    expect(document.activeElement).toBe(input)
    mouseDown(title, { shiftKey: true })
    expect(document.activeElement).not.toBe(input)
  })

  it('stops guarding after cleanup', () => {
    cleanup()
    expect(mouseDown(title, { shiftKey: true }).defaultPrevented).toBe(false)
    cleanup = () => {}
  })
})
