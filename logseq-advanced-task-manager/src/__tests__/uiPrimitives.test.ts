import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { asHostElement, isHostElement } from '../ui/dom'
import { closeActiveIconPicker, openIconPicker } from '../ui/iconPicker'
import { closeActiveModal, openConfirmDeleteModal } from '../ui/modals'
import { STYLES } from '../styles'
import { createBasePopover } from '../ui/pickers'
import {
  closeAllPopovers,
  closePopover,
  closeTopPopovers,
  hasAnyActivePopover,
  hasOpenChildPopover,
  isPopoverOpen,
  POPOVER_KEYS,
  registerActivePopover,
} from '../ui/popoverManager'
import {
  bindSelectionController,
  destroySelectionController,
  SelectionController,
  type SelectionControllerOptions,
} from '../ui/selectionController'
import { createMockUiContext } from './helpers/factories'

const ANCHOR = { top: 10, left: 10, bottom: 30, right: 60, width: 50, height: 20 }

afterEach(() => {
  closeAllPopovers()
  closeActiveModal()
  document.body.innerHTML = ''
})

describe('dom.ts cross-realm helpers', () => {
  it('accepts element-like objects from another realm by nodeType + duck typing', () => {
    const foreign = { nodeType: 1, closest: () => null, matches: () => false }
    expect(foreign instanceof Element).toBe(false)
    expect(isHostElement(foreign)).toBe(true)
    expect(asHostElement(foreign as unknown as Node)).toBe(foreign)
    expect(isHostElement(document.createElement('div'))).toBe(true)
  })

  it('rejects non-elements and element-like objects missing closest/matches', () => {
    expect(isHostElement(null)).toBe(false)
    expect(isHostElement(undefined)).toBe(false)
    expect(isHostElement('div')).toBe(false)
    expect(isHostElement({ nodeType: 1, closest: () => null })).toBe(false)
    expect(isHostElement({ nodeType: 1, matches: () => false })).toBe(false)
    expect(isHostElement({ nodeType: 3, closest: () => null, matches: () => false })).toBe(false)
    expect(asHostElement(null)).toBeNull()
    expect(asHostElement(undefined)).toBeNull()
  })

  it('falls back to parentElement for text nodes', () => {
    const span = document.createElement('span')
    span.textContent = 'hello'
    expect(asHostElement(span.firstChild)).toBe(span)

    const foreignParent = { nodeType: 1, closest: () => null, matches: () => false }
    const foreignText = { nodeType: 3, parentElement: foreignParent }
    expect(asHostElement(foreignText as unknown as Node)).toBe(foreignParent)
    expect(asHostElement({ nodeType: 3, parentElement: null } as unknown as Node)).toBeNull()
    expect(asHostElement(document.createTextNode('detached'))).toBeNull()
  })
})

describe('popoverManager', () => {
  it('replacing a keyed popover closes the previous one; the stale disposer is a no-op', () => {
    const closeA = vi.fn()
    const closeB = vi.fn()
    const disposeA = registerActivePopover('k', closeA)
    expect(isPopoverOpen('k')).toBe(true)

    registerActivePopover('k', closeB)
    expect(closeA).toHaveBeenCalledTimes(1)
    expect(closeB).not.toHaveBeenCalled()

    disposeA()
    expect(isPopoverOpen('k')).toBe(true)

    closePopover('k')
    expect(closeB).toHaveBeenCalledTimes(1)
    expect(isPopoverOpen('k')).toBe(false)
    closePopover('k')
    expect(closeB).toHaveBeenCalledTimes(1)
  })

  it('re-registering the same close callback does not close it', () => {
    const close = vi.fn()
    registerActivePopover('k', close)
    registerActivePopover('k', close)
    expect(close).not.toHaveBeenCalled()
    expect(isPopoverOpen('k')).toBe(true)
  })

  it('a popover opened from inside a base popover is its child', () => {
    const { pop } = createBasePopover(document, ANCHOR, 'Host', '', { key: 'host' })
    const anchor = pop.appendChild(document.createElement('button'))
    const closeChild = vi.fn()
    registerActivePopover('child', closeChild, { anchor })
    expect(hasOpenChildPopover('host')).toBe(true)
    closeTopPopovers()
    expect(closeChild).toHaveBeenCalledTimes(1)
    expect(isPopoverOpen('host')).toBe(true)
    closePopover('host')
  })

  it('child popovers: tracked per parent, and closeTopPopovers closes only them', () => {
    const closeParent = vi.fn(() => closePopover('parent'))
    const closeChild = vi.fn()
    registerActivePopover('parent', closeParent)
    expect(hasOpenChildPopover('parent')).toBe(false)
    registerActivePopover('child', closeChild, { parent: 'parent' })
    expect(hasOpenChildPopover('parent')).toBe(true)

    closeTopPopovers()
    expect(closeChild).toHaveBeenCalledTimes(1)
    expect(closeParent).not.toHaveBeenCalled()
    expect(hasOpenChildPopover('parent')).toBe(false)

    closeTopPopovers()
    expect(closeParent).toHaveBeenCalled()
    expect(isPopoverOpen('parent')).toBe(false)
  })

  it('hasAnyActivePopover honors excludeKeys', () => {
    expect(hasAnyActivePopover()).toBe(false)
    registerActivePopover(POPOVER_KEYS.hub, vi.fn())
    expect(hasAnyActivePopover()).toBe(true)
    expect(hasAnyActivePopover({ excludeKeys: [POPOVER_KEYS.hub] })).toBe(false)
    registerActivePopover(POPOVER_KEYS.icon, vi.fn())
    expect(hasAnyActivePopover({ excludeKeys: [POPOVER_KEYS.hub] })).toBe(true)
  })

  it('closeAllPopovers is idempotent, honors excludeKeys, and survives re-entrant callbacks', () => {
    const order: string[] = []
    const disposers: Record<string, () => void> = {}
    const closeA = vi.fn(() => {
      order.push('a')
      disposers.a()
      // Re-entrant: closes another key and calls closeAll again from inside a close.
      closePopover('b')
      closeAllPopovers()
    })
    const closeB = vi.fn(() => {
      order.push('b')
      disposers.b()
    })
    const closeKept = vi.fn()
    disposers.a = registerActivePopover('a', closeA)
    disposers.b = registerActivePopover('b', closeB)
    registerActivePopover('kept', closeKept)

    closeAllPopovers({ excludeKeys: ['kept'] })
    expect(closeA).toHaveBeenCalledTimes(1)
    expect(closeB).toHaveBeenCalledTimes(1)
    expect(order).toEqual(['a', 'b'])
    // The nested unfiltered closeAll closed `kept` as well.
    expect(closeKept).toHaveBeenCalledTimes(1)
    expect(hasAnyActivePopover()).toBe(false)

    closeAllPopovers()
    expect(closeA).toHaveBeenCalledTimes(1)
    expect(closeB).toHaveBeenCalledTimes(1)
  })

  it('closeAllPopovers closes popovers opened by a close callback and keeps going after a throw', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const reopened = vi.fn()
    registerActivePopover('throws', () => {
      throw new Error('boom')
    })
    registerActivePopover('reopens', () => {
      registerActivePopover('late', reopened)
    })
    closeAllPopovers()
    expect(reopened).toHaveBeenCalledTimes(1)
    expect(hasAnyActivePopover()).toBe(false)
    expect(consoleError).toHaveBeenCalledTimes(1)
    consoleError.mockRestore()
  })

  it('real popover modules register under their key and close through the registry', () => {
    openIconPicker(document, ANCHOR, { currentIcon: 'circle', currentColor: '#3b82f6', onChange: vi.fn() })
    expect(document.querySelector('[data-latm-mount="icon-picker"]')).toBeTruthy()
    expect(isPopoverOpen(POPOVER_KEYS.icon)).toBe(true)

    closeAllPopovers()
    expect(document.querySelector('[data-latm-mount="icon-picker"]')).toBeNull()
    expect(isPopoverOpen(POPOVER_KEYS.icon)).toBe(false)

    openIconPicker(document, ANCHOR, { currentIcon: 'circle', currentColor: '#3b82f6', onChange: vi.fn() })
    closeActiveIconPicker()
    expect(isPopoverOpen(POPOVER_KEYS.icon)).toBe(false)
  })

  it('modal Escape closes any registered popover (e.g. the icon picker) before the modal', () => {
    const ctx = createMockUiContext()
    openConfirmDeleteModal(ctx, {
      title: 'Delete?',
      message: 'Sure?',
      confirmLabel: 'Delete',
      onConfirm: async () => {},
    })
    expect(document.querySelector('[data-latm-mount="modal"]')).toBeTruthy()
    const closeForeign = vi.fn()
    registerActivePopover(POPOVER_KEYS.icon, closeForeign)

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    expect(closeForeign).toHaveBeenCalledTimes(1)
    expect(document.querySelector('[data-latm-mount="modal"]')).toBeTruthy()

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    expect(document.querySelector('[data-latm-mount="modal"]')).toBeNull()
  })
})

describe('SelectionController', () => {
  let root: HTMLElement
  let rows: Array<{ key: string; rowEl: HTMLElement; chk: HTMLInputElement }>
  let groupChk: HTMLInputElement
  let selected: Set<string>
  let anchor: { current: string | null }
  let onChange: ReturnType<typeof vi.fn<() => void>>
  let ctrl: SelectionController

  const keys = ['a', 'b', 'c', 'd', 'e']

  const create = (overrides: Partial<SelectionControllerOptions> = {}) => {
    ctrl = new SelectionController({
      doc: document,
      rootEl: root,
      selected,
      anchor,
      selectedClass: 'is-selected',
      itemSelector: '.row',
      rowClickSelect: true,
      rowClickIgnoreSelector: '.latm-row-select',
      dismissOnOutsideClick: true,
      sweepHitTest: 'rows',
      onChange,
      ...overrides,
    })
    ctrl.beginRender()
    for (const r of rows) ctrl.registerItem(r.key, r.rowEl, r.chk)
    ctrl.registerGroup(keys, groupChk)
    ctrl.endRender()
    return ctrl
  }

  const shiftClick = (el: HTMLElement) =>
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true }))
  const escape = () => {
    const ev = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    window.dispatchEvent(ev)
    return ev
  }

  beforeEach(() => {
    root = document.createElement('div')
    groupChk = document.createElement('input')
    groupChk.type = 'checkbox'
    groupChk.className = 'latm-row-select latm-group-select'
    root.appendChild(groupChk)
    rows = keys.map((key, i) => {
      const rowEl = document.createElement('div')
      rowEl.className = 'row'
      rowEl.getBoundingClientRect = () =>
        ({ top: i * 20, bottom: i * 20 + 20, left: 0, right: 200, width: 200, height: 20 }) as DOMRect
      const chk = document.createElement('input')
      chk.type = 'checkbox'
      chk.className = 'latm-row-select'
      const btn = document.createElement('button')
      btn.className = 'row-action'
      rowEl.append(chk, btn)
      root.appendChild(rowEl)
      return { key, rowEl, chk }
    })
    document.body.appendChild(root)
    selected = new Set()
    anchor = { current: null }
    onChange = vi.fn<() => void>()
  })

  afterEach(() => {
    ctrl.destroy()
  })

  it("forwards a destroyed controller's clear() to the live controller of the same selection", () => {
    const stale = create()
    rows[0].chk.click()
    rows[1].chk.click()
    // A re-render binds a fresh controller to the same Set; the old one is destroyed.
    const staleOnChange = onChange
    onChange = vi.fn<() => void>()
    stale.destroy()
    const live = create()
    expect(root.classList.contains('latm-has-selection')).toBe(true)
    staleOnChange.mockClear()

    stale.clear()

    expect(selected.size).toBe(0)
    expect(anchor.current).toBeNull()
    expect(root.classList.contains('latm-has-selection')).toBe(false)
    expect(rows[0].chk.checked).toBe(false)
    expect(onChange).toHaveBeenCalled()
    expect(staleOnChange).not.toHaveBeenCalled()
    expect(live).toBe(ctrl)
  })

  it('still clears the Set from a destroyed controller with no live successor', () => {
    const only = create()
    rows[2].chk.click()
    only.destroy()
    only.clear()
    expect(selected.size).toBe(0)
  })

  it('toggles single items and syncs checkbox, item class, root class and onChange', () => {
    create()
    onChange.mockClear()
    rows[1].chk.click()
    expect([...selected]).toEqual(['b'])
    expect(anchor.current).toBe('b')
    expect(rows[1].chk.checked).toBe(true)
    expect(rows[1].rowEl.classList.contains('is-selected')).toBe(true)
    expect(root.classList.contains('latm-has-selection')).toBe(true)
    expect(root.classList.contains('latm-selection-row-click')).toBe(true)
    expect(onChange).toHaveBeenCalled()

    rows[1].chk.click()
    expect(selected.size).toBe(0)
    expect(root.classList.contains('latm-has-selection')).toBe(false)
  })

  it('Shift+Click selects the contiguous range from the anchor in rendered order', () => {
    create()
    rows[3].chk.click()
    shiftClick(rows[1].chk)
    expect(ctrl.getSelectedKeys()).toEqual(['b', 'c', 'd'])
    expect(anchor.current).toBe('d')
  })

  it('selectAll selects every registered item, syncs the checkboxes and keeps the range anchor', () => {
    create()
    expect(ctrl.isAllSelected()).toBe(false)
    rows[2].chk.click()
    ctrl.selectAll()
    expect(ctrl.getSelectedKeys()).toEqual(keys)
    expect(ctrl.isAllSelected()).toBe(true)
    expect(rows.every((r) => r.chk.checked)).toBe(true)
    expect(groupChk.checked).toBe(true)
    expect(anchor.current).toBe('c')

    escape()
    expect(selected.size).toBe(0)
  })

  it('selectAll does nothing without items', () => {
    rows = []
    create()
    onChange.mockClear()
    ctrl.selectAll()
    expect(selected.size).toBe(0)
    expect(ctrl.isAllSelected()).toBe(false)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('group checkbox selects all with an indeterminate state in between, then clears', () => {
    create()
    rows[0].chk.click()
    expect(groupChk.indeterminate).toBe(true)
    groupChk.click()
    expect(selected.size).toBe(keys.length)
    expect(groupChk.checked).toBe(true)
    expect(groupChk.indeterminate).toBe(false)
    expect(anchor.current).toBe('a')
    groupChk.click()
    expect(selected.size).toBe(0)
    expect(groupChk.checked).toBe(false)
  })

  it('clear() and endRender() pruning drop selections and the anchor', () => {
    create()
    groupChk.click()
    ctrl.beginRender()
    for (const r of rows.slice(0, 2)) ctrl.registerItem(r.key, r.rowEl, r.chk)
    ctrl.endRender()
    expect([...selected]).toEqual(['a', 'b'])
    ctrl.clear()
    expect(selected.size).toBe(0)
    expect(anchor.current).toBeNull()
  })

  it('selects rows clicked while selecting, except on ignored targets', () => {
    create()
    const action = vi.fn()
    rows[3].rowEl.querySelector('.row-action')!.addEventListener('click', action)
    ;(rows[3].rowEl.querySelector('.row-action') as HTMLButtonElement).click()
    expect(action).toHaveBeenCalledTimes(1)
    expect(selected.size).toBe(0)

    rows[0].chk.click()
    ;(rows[3].rowEl.querySelector('.row-action') as HTMLButtonElement).click()
    expect(action).toHaveBeenCalledTimes(1)
    expect([...selected].sort()).toEqual(['a', 'd'])
    expect(ctrl.selectForRowClick('e', true)).toBe(true)
    expect(ctrl.getSelectedKeys()).toEqual(['a', 'd', 'e'])
  })

  it('sweeps the selection across rows on checkbox mousedown + mousemove', () => {
    create()
    rows[1].chk.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }))
    expect([...selected]).toEqual(['b'])
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 10, clientY: 65 }))
    expect(ctrl.getSelectedKeys()).toEqual(['b', 'c', 'd'])
    window.dispatchEvent(new MouseEvent('mouseup'))
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 10, clientY: 95 }))
    expect(ctrl.getSelectedKeys()).toEqual(['b', 'c', 'd'])
    // The click that follows the mousedown is swallowed rather than toggling again.
    rows[1].chk.click()
    expect(ctrl.getSelectedKeys()).toEqual(['b', 'c', 'd'])
  })

  it('Escape clears and consumes the event when nothing else is open', () => {
    create()
    rows[0].chk.click()
    const ev = escape()
    expect(selected.size).toBe(0)
    expect(ev.defaultPrevented).toBe(true)
  })

  it('Escape still clears but is not consumed while a popover is open', () => {
    create()
    rows[0].chk.click()
    const closeForeign = vi.fn()
    registerActivePopover(POPOVER_KEYS.date, closeForeign)
    const ev = escape()
    expect(selected.size).toBe(0)
    expect(ev.defaultPrevented).toBe(false)
    // The popover's own Escape handler is left to close it.
    expect(closeForeign).not.toHaveBeenCalled()
  })

  it('Escape still clears but is not consumed while shouldYieldEscape returns true', () => {
    let dragging = true
    create({ shouldYieldEscape: () => dragging })
    rows[0].chk.click()
    expect(escape().defaultPrevented).toBe(false)
    expect(selected.size).toBe(0)
    dragging = false
    rows[0].chk.click()
    expect(escape().defaultPrevented).toBe(true)
  })

  it('dismisses on outside pointer down but not inside items, the bulk bar, or overlays', () => {
    create()
    rows[0].chk.click()
    rows[2].rowEl.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    expect(selected.size).toBe(1)

    const bulkBar = document.createElement('div')
    bulkBar.setAttribute('data-latm-bulk-bar', 'true')
    const popover = document.createElement('div')
    popover.className = 'latm-popover'
    document.body.append(bulkBar, popover)
    bulkBar.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    popover.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    expect(selected.size).toBe(1)

    root.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    expect(selected.size).toBe(0)
  })

  it('does not dismiss on outside clicks when dismissOnOutsideClick is off', () => {
    create({ dismissOnOutsideClick: false, rowClickSelect: false })
    rows[0].chk.click()
    expect(root.classList.contains('latm-selection-row-click')).toBe(false)
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    expect(selected.size).toBe(1)
  })

  it('destroy() removes Escape, outside-click and sweep listeners', () => {
    create()
    rows[0].chk.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }))
    ctrl.destroy()
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 10, clientY: 95 }))
    expect([...selected]).toEqual(['a'])
    escape()
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    expect([...selected]).toEqual(['a'])
    ctrl.destroy()
  })

  it('bindSelectionController destroys the previously bound controller; destroy is owner-keyed', () => {
    const owner = {}
    const first = create()
    const firstDestroy = vi.spyOn(first, 'destroy')
    bindSelectionController(owner, first)
    const second = create()
    bindSelectionController(owner, second)
    expect(firstDestroy).toHaveBeenCalledTimes(1)

    const secondDestroy = vi.spyOn(second, 'destroy')
    destroySelectionController(owner)
    destroySelectionController(owner)
    expect(secondDestroy).toHaveBeenCalledTimes(1)
  })
})

describe('icon picker search field (B3.3)', () => {
  const openPicker = () => {
    openIconPicker(document, ANCHOR, { currentIcon: 'circle', currentColor: '#3b82f6', onChange: vi.fn() })
    return document.querySelector('[data-latm-mount="icon-picker"]') as HTMLElement
  }

  it('renders the search icon and input on one field row, without the shared popover-search class', () => {
    const pop = openPicker()
    const field = pop.querySelector('.latm-icon-picker-search-wrap > .latm-icon-picker-search') as HTMLElement
    expect(field).toBeTruthy()
    expect(field.children).toHaveLength(2)
    expect(field.children[0].tagName.toLowerCase()).toBe('svg')
    const input = field.children[1] as HTMLInputElement
    expect(input.classList.contains('latm-icon-picker-search-input')).toBe(true)
    // `.latm-popover-search` brings its own border/padding/background and would
    // fight the field box's styles.
    expect(input.classList.contains('latm-popover-search')).toBe(false)
    expect(input.getAttribute('aria-label')).toBe('Search icons')
  })

  it('filters the grid while typing, shows the empty state, and restores all icons when cleared', () => {
    const pop = openPicker()
    const input = pop.querySelector('.latm-icon-picker-search-input') as HTMLInputElement
    const cellCount = () => pop.querySelectorAll('[data-latm-icon-opt]').length
    const total = cellCount()
    expect(total).toBeGreaterThan(1)

    input.value = 'flame'
    input.dispatchEvent(new Event('input'))
    expect(cellCount()).toBeGreaterThan(0)
    expect(cellCount()).toBeLessThan(total)
    expect(pop.querySelector('[data-latm-icon-opt="flame"]')).toBeTruthy()

    input.value = 'zzz-no-such-icon'
    input.dispatchEvent(new Event('input'))
    expect(cellCount()).toBe(0)
    expect(pop.querySelector('.latm-icon-picker-empty')?.textContent).toBe('No matching icons')
    // The search field stays mounted in the no-match state.
    expect(pop.querySelector('.latm-icon-picker-search-input')).toBe(input)

    input.value = ''
    input.dispatchEvent(new Event('input'))
    expect(cellCount()).toBe(total)
    expect(pop.querySelector('.latm-icon-picker-empty')).toBeNull()
  })

  it('styles keep the icon from shrinking and override Logseq global input styles', () => {
    expect(STYLES).toMatch(/\.latm-icon-picker-search svg \{[^}]*flex-shrink: 0;/)
    expect(STYLES).toMatch(/\.latm-icon-picker-search:focus-within \{[^}]*border-color:/)
    const inputRule = STYLES.match(/\.latm-icon-picker-search-input \{([^}]*)\}/)?.[1] ?? ''
    expect(inputRule).toMatch(/flex: 1;/)
    expect(inputRule).toMatch(/min-width: 0;/)
    expect(inputRule).toMatch(/border: none !important;/)
    expect(inputRule).toMatch(/box-shadow: none !important;/)
    expect(inputRule).toMatch(/background: transparent !important;/)
    expect(inputRule).toMatch(/padding: 0 !important;/)
  })
})
