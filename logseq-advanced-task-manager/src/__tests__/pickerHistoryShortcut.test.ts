// @vitest-environment jsdom
/**
 * RED-CLEAN-4: `Cmd+[` / `Cmd+]` typed in a picker's input reach Logseq's own shortcut handler (on
 * the document), so the page navigates and its unmount closes the picker. Other keys stay inside.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openCustomPropertyEditor } from '../ui/customPropertyFields'
import { openEntityDatesDialog, openEntityLabelsDialog, openTaskProjectDialog } from '../ui/entityPropertyDialogs'
import { closeAllPopovers } from '../ui/popoverManager'
import { createMockStore, createMockUiContext, createTaskRecord } from './helpers/factories'

describe('history shortcuts from picker inputs (RED-CLEAN-4)', () => {
  const task = createTaskRecord({ numericId: 1 })
  const ctx = createMockUiContext({ store: createMockStore({ tasks: [task] }) })
  const hostKeydown = vi.fn()

  beforeEach(() => {
    document.body.innerHTML = '<button id="anchor"></button>'
    hostKeydown.mockClear()
    document.addEventListener('keydown', hostKeydown)
  })
  afterEach(() => {
    closeAllPopovers()
    document.removeEventListener('keydown', hostKeydown)
    document.body.innerHTML = ''
  })

  const press = (key: string, mods: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...mods })
    document.querySelector('.latm-popover input')!.dispatchEvent(event)
    return event
  }
  const anchor = () => document.getElementById('anchor')!

  it.each([
    ['dates', () => openEntityDatesDialog(ctx, task, anchor())],
    ['labels', () => openEntityLabelsDialog(ctx, task, anchor())],
    ['project', () => openTaskProjectDialog(ctx, task, anchor())],
    ['custom text', () => openCustomPropertyEditor(ctx, task, { key: 'area', label: 'Area', type: 'text', appliesTo: 'both' }, anchor())],
  ])('%s', (_name, open) => {
    open()
    expect(press('[', { metaKey: true }).defaultPrevented).toBe(false)
    press(']', { ctrlKey: true })
    expect(hostKeydown).toHaveBeenCalledTimes(2)

    press('[')
    press('a')
    press('k', { metaKey: true })
    expect(hostKeydown).toHaveBeenCalledTimes(2)

    // Never navigate behind an open dialog.
    const backdrop = document.createElement('div')
    backdrop.className = 'latm-modal-backdrop'
    document.body.append(backdrop)
    press('[', { metaKey: true })
    expect(hostKeydown).toHaveBeenCalledTimes(2)
  })
})
