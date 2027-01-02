// @vitest-environment jsdom
/** T-21313: the create dialog beside the slot it was opened from. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openCreateTaskModal } from '../ui/createTaskDialog'
import { placeBeside } from '../ui/modalPlacement'
import { closeActiveModal, openCreateProjectModal } from '../ui/modals'
import type { Box } from '../ui/popoverPosition'
import { createMockUiContext } from './helpers/factories'

const slotAt = (left: number, top: number, width = 150, height = 50): Box => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
})
const DIALOG = { width: 680, height: 500 }

describe('placeBeside', () => {
  const place = (slot: Box, vw = 1600, vh = 900) => placeBeside(slot, DIALOG, { vw, vh })

  it('goes to the right of the slot, or to the left without room there', () => {
    expect(place(slotAt(300, 200))).toEqual({ left: 462, top: 200, width: 680 })
    expect(place(slotAt(1000, 200))).toEqual({ left: 308, top: 200, width: 680 })
  })

  it('moves up for a slot near the bottom of the window, and down for one near its top', () => {
    expect(place(slotAt(300, 800))!.top).toBe(390)
    expect(place(slotAt(300, 2))!.top).toBe(10)
  })

  it('gets narrower on the side with more room when it fits on neither', () => {
    expect(place(slotAt(400, 200), 1200)).toEqual({ left: 562, top: 200, width: 628 })
    expect(place(slotAt(600, 200), 1200)).toEqual({ left: 10, top: 200, width: 578 })
  })

  it('goes below or above a slot as wide as the window', () => {
    expect(place(slotAt(0, 100, 1600))).toEqual({ left: 460, top: 162, width: 680 })
    expect(place(slotAt(0, 700, 1600))).toEqual({ left: 460, top: 188, width: 680 })
  })

  it('has no place without room around the slot', () => {
    expect(place(slotAt(0, 400, 1600))).toBeNull()
    expect(place(slotAt(300, 200), 800, 600)).toBeNull()
  })
})

describe('create dialogs', () => {
  const modal = () => document.querySelector<HTMLElement>('.latm-modal')!
  const left = () => modal().style.left
  const mouse = (type: string) =>
    modal().dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }))
  let slot: Box | null
  let vw: number

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    document.body.innerHTML = ''
    slot = slotAt(300, 200)
    vw = 1600
    vi.spyOn(window, 'innerWidth', 'get').mockImplementation(() => vw)
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(900)
    // jsdom has no layout: the dialog is where its styles put it, and in the middle without them.
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      if (!this.matches('.latm-modal')) return new DOMRect(0, 0, 0, 0)
      const { style } = this as HTMLElement
      const width = parseFloat(style.width) || DIALOG.width
      const x = style.left ? parseFloat(style.left) : (vw - width) / 2
      return new DOMRect(x, style.top ? parseFloat(style.top) : 200, width, DIALOG.height)
    })
  })
  afterEach(() => {
    closeActiveModal()
    vi.runOnlyPendingTimers()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  const openTask = (onDatesChange?: () => void) =>
    openCreateTaskModal(createMockUiContext(), { slot: () => slot, onDatesChange })
  const settle = () => Promise.resolve()
  /** Opens the date picker, moves the slot as an edit in it would, and closes the picker. */
  const editDates = (next: Box | null, close: () => void) => {
    document.querySelector<HTMLElement>('.latm-modal [data-latm-prop-row="dates"] button')!.click()
    vi.runOnlyPendingTimers()
    expect(document.querySelector('.latm-date-popover')).not.toBeNull()
    slot = next
    expect(left()).toBe('462px')
    close()
    expect(document.querySelector('.latm-date-popover')).toBeNull()
  }
  const escape = () =>
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))

  it('open beside the slot, and in the middle without one', () => {
    openTask()
    expect(left()).toBe('462px')
    openCreateProjectModal(createMockUiContext(), { slot: () => slot })
    expect(left()).toBe('462px')
    openCreateProjectModal(createMockUiContext())
    expect(left()).toBe('')
  })

  it('follow the size of the window', () => {
    openTask()
    vw = 800
    window.dispatchEvent(new Event('resize'))
    // Below it.
    expect([left(), modal().style.top]).toEqual(['35px', '262px'])
    slot = slotAt(300, 400)
    window.dispatchEvent(new Event('resize'))
    expect(left()).toBe('')
    vw = 1600
    window.dispatchEvent(new Event('resize'))
    expect(left()).toBe('462px')
  })

  it('move off the slot once the date picker is closed, and stay when they are not over it', async () => {
    openTask()
    editDates(slotAt(900, 300), escape)
    await settle()
    expect(left()).toBe('208px')

    closeActiveModal()
    slot = slotAt(300, 200)
    openTask()
    editDates(slotAt(100, 600), escape)
    await settle()
    expect(left()).toBe('462px')
  })

  it('move off the slot of a date picked with Enter, which closes the picker before it is saved', async () => {
    openTask(() => (slot = slotAt(900, 300)))
    editDates(slot, () => {
      const input = document.querySelector<HTMLInputElement>('.latm-dp-input:not(.latm-dp-time-input)')!
      input.value = 'jan 12 2027'
      input.dispatchEvent(new Event('input', { bubbles: true }))
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    })
    await settle()
    expect(left()).toBe('208px')
  })

  it('wait for the release of the press that closed the picker, so that its click still lands', async () => {
    openTask()
    editDates(slotAt(900, 300), () => mouse('mousedown'))
    await settle()
    expect(left()).toBe('462px')
    mouse('mouseup')
    expect(left()).toBe('462px')
    vi.runOnlyPendingTimers()
    expect(left()).toBe('208px')
  })
})
