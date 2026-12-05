import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { PageIndex } from '../data/pageIndex'
import {
  hasUnclosedWikiLink,
  UNCLOSED_WIKILINK_CANCEL_MESSAGE,
  UNCLOSED_WIKILINK_WARNING_MESSAGE,
} from '../model/naming'
import type { UiContext } from '../ui/context'
import { createInlineTitleArea } from '../ui/inlineTitleCell'
import { closeActivePageAutocomplete } from '../ui/pageAutocomplete'
import { createMockMutations, createMockStore, createMockUiContext } from './helpers/factories'

describe('hasUnclosedWikiLink', () => {
  it('detects unmatched [[ openers', () => {
    expect(hasUnclosedWikiLink('Original [[some words')).toBe(true)
    expect(hasUnclosedWikiLink('[[')).toBe(true)
    expect(hasUnclosedWikiLink('[[Done]] then [[open')).toBe(true)
    expect(hasUnclosedWikiLink('[[Outer [[Inner]]')).toBe(true)
  })

  it('accepts balanced, nested, or bracket-free titles', () => {
    expect(hasUnclosedWikiLink('')).toBe(false)
    expect(hasUnclosedWikiLink('Plain title')).toBe(false)
    expect(hasUnclosedWikiLink('Call [[Alice]] today')).toBe(false)
    expect(hasUnclosedWikiLink('[[Outer [[Inner]]]]')).toBe(false)
    // A stray closer alone is not an unclosed link (sanitization handles it)
    expect(hasUnclosedWikiLink('odd ]] text')).toBe(false)
    expect(hasUnclosedWikiLink('single [ bracket')).toBe(false)
  })
})

describe('inline title cell with unclosed [[ (B3.2)', () => {
  let ctx: UiContext
  let renameSpy: Mock<UiContext['mutations']['renameEntity']>
  let toastSpy: Mock<UiContext['showToast']>

  beforeEach(() => {
    const store = createMockStore()
    renameSpy = vi.fn(async (_old: string, raw: string) => ({
      renamed: true,
      titleChanged: false,
      newPageName: `Tasks/(T-5) ${raw}`,
    }))
    toastSpy = vi.fn<UiContext['showToast']>()
    const pageIndex = new PageIndex(async () => [{ originalName: 'Alice' }])
    ctx = createMockUiContext({
      store,
      mutations: createMockMutations({ renameEntity: renameSpy }, { store }),
      searchPages: (q) => pageIndex.search(q),
      showToast: toastSpy,
    })
  })

  afterEach(() => {
    closeActivePageAutocomplete()
    document.body.innerHTML = ''
  })

  const mount = () => {
    const rowEl = document.createElement('div')
    document.body.appendChild(rowEl)
    const area = createInlineTitleArea({
      doc: document,
      ctx,
      entityType: 'task',
      ticketId: 'T-5',
      originalName: 'Tasks/(T-5) Original',
      title: 'Original',
      titleClassName: 'latm-row-title',
      rowEl,
    })
    rowEl.appendChild(area)
    area.click()
    const input = area.querySelector('[data-latm-row-title-input="T-5"]') as HTMLInputElement
    expect(input).not.toBeNull()
    return { area, input }
  }

  it('blur with an unclosed [[ cancels the rename, restores the title, and warns', async () => {
    const { area, input } = mount()
    input.value = 'Original [[some words'
    input.dispatchEvent(new Event('blur'))

    await Promise.resolve()
    expect(renameSpy).not.toHaveBeenCalled()
    expect(toastSpy).toHaveBeenCalledWith(UNCLOSED_WIKILINK_CANCEL_MESSAGE, 'warning')
    expect(area.querySelector('input')).toBeNull()
    expect(area.querySelector('.latm-row-title')?.textContent).toBe('Original')
  })

  it('Enter with an unclosed [[ keeps the edit open and warns; closing the link then commits', async () => {
    const { area, input } = mount()
    input.value = 'Original [[some words'
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))

    expect(renameSpy).not.toHaveBeenCalled()
    expect(toastSpy).toHaveBeenCalledWith(UNCLOSED_WIKILINK_WARNING_MESSAGE, 'warning')
    expect(area.querySelector('[data-latm-row-title-input="T-5"]')).toBe(input)

    input.value = 'Original [[some words]]'
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    await vi.waitFor(() => expect(renameSpy).toHaveBeenCalledTimes(1))
    expect(renameSpy.mock.calls[0][1]).toBe('Original [[some words]]')
  })

  it('clicking an autocomplete suggestion inserts [[Page]] without a premature blur-commit', async () => {
    const { input } = mount()
    input.value = 'Original [[al'
    input.setSelectionRange(input.value.length, input.value.length)
    input.dispatchEvent(new Event('input', { bubbles: true }))

    await vi.waitFor(() => {
      expect(document.querySelector('.latm-page-ac-item')).not.toBeNull()
    })
    const item = document.querySelector('.latm-page-ac-item') as HTMLButtonElement
    const md = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    item.dispatchEvent(md)
    // preventDefault on mousedown keeps focus in the input, so no blur fires
    expect(md.defaultPrevented).toBe(true)
    item.click()

    expect(input.value).toBe('Original [[Alice]]')
    expect(renameSpy).not.toHaveBeenCalled()
    expect(toastSpy).not.toHaveBeenCalled()

    // A later blur commits the balanced title intact
    input.dispatchEvent(new Event('blur'))
    await vi.waitFor(() => expect(renameSpy).toHaveBeenCalledTimes(1))
    expect(renameSpy.mock.calls[0][1]).toBe('Original [[Alice]]')
  })
})
