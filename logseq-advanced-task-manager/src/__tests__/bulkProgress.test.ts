// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BulkProgressDialog } from '../ui/bulkProgress'
import { closeActivePicker, openLabelsPicker } from '../ui/pickers'

const ANCHOR = { top: 0, left: 0, bottom: 10, right: 10, width: 10, height: 10 }

describe('bulk progress dialog over an open picker', () => {
  let dialog: BulkProgressDialog
  const dismissBtn = () => document.querySelector<HTMLElement>('[data-latm-bulk-progress-dismiss]')
  const searchInput = () => document.querySelector<HTMLInputElement>('.latm-popover-search')

  beforeEach(async () => {
    vi.useFakeTimers()
    document.body.innerHTML = ''
    dialog = new BulkProgressDialog(document)
    openLabelsPicker(document, ANCHOR, { selectedLabels: [], availableLabels: ['Bug'], labelColors: {}, onChange() {} })
    dialog.handle({ id: 1, total: 2, completed: 0, done: false })
    await vi.runAllTimersAsync()
    expect(document.activeElement).toBe(dismissBtn())
  })
  afterEach(() => {
    dialog.destroy()
    closeActivePicker()
    vi.useRealTimers()
  })

  it('gives focus back to the search field when it finishes', () => {
    dialog.handle({ id: 1, total: 2, completed: 2, done: true })
    expect(dismissBtn()).toBeNull()
    expect(document.activeElement).toBe(searchInput())
  })

  it('Dismiss keeps the picker open and focused', () => {
    dismissBtn()!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    dismissBtn()!.click()
    expect(dismissBtn()).toBeNull()
    expect(searchInput()).not.toBeNull()
    expect(document.activeElement).toBe(searchInput())
  })
})
