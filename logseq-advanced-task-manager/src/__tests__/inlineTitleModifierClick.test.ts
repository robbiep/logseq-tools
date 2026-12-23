import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import type { UiContext } from '../ui/context'
import {
  createInlineTitleArea,
  getTitleModifierOpenTarget,
  installOpenModifierTracker,
  OPEN_MODIFIER_HELD_CLASS,
} from '../ui/inlineTitleCell'
import { STYLES } from '../styles'
import { SelectionController } from '../ui/selectionController'
import { createMockUiContext } from './helpers/factories'

/** U-74: Cmd/Ctrl+Click and Shift+Click on an inline title area open the entity's page. */

type Mods = { shiftKey?: boolean; metaKey?: boolean; ctrlKey?: boolean }

const click = (el: Element, mods: Mods = {}) => {
  const ev = new MouseEvent('click', { bubbles: true, cancelable: true, ...mods })
  el.dispatchEvent(ev)
  return ev
}
const mousedown = (el: Element, mods: Mods = {}) => {
  const ev = new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, ...mods })
  el.dispatchEvent(ev)
  return ev
}

describe('getTitleModifierOpenTarget', () => {
  it('maps modifiers to an open target, with Shift winning', () => {
    const none = { shiftKey: false, metaKey: false, ctrlKey: false }
    expect(getTitleModifierOpenTarget(none)).toBeNull()
    expect(getTitleModifierOpenTarget({ ...none, metaKey: true })).toBe('main')
    expect(getTitleModifierOpenTarget({ ...none, ctrlKey: true })).toBe('main')
    expect(getTitleModifierOpenTarget({ ...none, shiftKey: true })).toBe('sidebar')
    expect(getTitleModifierOpenTarget({ ...none, shiftKey: true, metaKey: true })).toBe('sidebar')
    expect(getTitleModifierOpenTarget({ ...none, shiftKey: true, ctrlKey: true })).toBe('sidebar')
  })
})

describe('inline title area modifier-click (U-74)', () => {
  let ctx: UiContext
  let openPage: Mock<UiContext['openPage']>
  let rowEl: HTMLElement

  beforeEach(() => {
    openPage = vi.fn<UiContext['openPage']>()
    ctx = createMockUiContext({ openPage })
    rowEl = document.createElement('div')
    document.body.appendChild(rowEl)
  })

  afterEach(() => {
    document.body.innerHTML = ''
  })

  const mount = (opts: { title?: string; readOnly?: boolean } = {}) => {
    const area = createInlineTitleArea({
      doc: document,
      ctx,
      entityType: 'task',
      ticketId: 'T-5',
      originalName: 'Tasks/(T-5) Original',
      title: opts.title ?? 'Original',
      titleClassName: 'latm-row-title',
      rowEl,
      readOnly: opts.readOnly,
    })
    rowEl.appendChild(area)
    const titleEl = area.querySelector('.latm-row-title') as HTMLElement
    const input = () => area.querySelector('[data-latm-row-title-input="T-5"]') as HTMLInputElement | null
    return { area, titleEl, input }
  }

  it.each([
    ['Cmd', { metaKey: true }, false],
    ['Ctrl', { ctrlKey: true }, false],
    ['Shift', { shiftKey: true }, true],
    ['Cmd+Shift', { metaKey: true, shiftKey: true }, true],
    ['Ctrl+Shift', { ctrlKey: true, shiftKey: true }, true],
  ] as const)('%s+Click opens the page without entering edit mode', (_label, mods, sidebar) => {
    const { titleEl, input } = mount()
    const ev = click(titleEl, mods)
    expect(openPage).toHaveBeenCalledExactlyOnceWith('Tasks/(T-5) Original', sidebar)
    expect(ev.defaultPrevented).toBe(true)
    expect(input()).toBeNull()
    expect(rowEl.classList.contains('latm-row-editing')).toBe(false)
  })

  it('opens from the trailing whitespace of the area itself', () => {
    const { area } = mount()
    click(area, { metaKey: true })
    expect(openPage).toHaveBeenCalledExactlyOnceWith('Tasks/(T-5) Original', false)
  })

  it('plain click still enters inline rename mode', () => {
    const { titleEl, input } = mount()
    click(titleEl)
    expect(openPage).not.toHaveBeenCalled()
    expect(input()).not.toBeNull()
  })

  it('modifier mousedown on the title blocks text highlighting; plain mousedown does not', () => {
    const { titleEl } = mount()
    expect(mousedown(titleEl, { shiftKey: true }).defaultPrevented).toBe(true)
    expect(mousedown(titleEl, { metaKey: true }).defaultPrevented).toBe(true)
    expect(mousedown(titleEl).defaultPrevented).toBe(false)
  })

  it('read-only rows open on modifier-click but plain click stays non-editable', () => {
    const { titleEl, input } = mount({ readOnly: true })
    click(titleEl)
    expect(input()).toBeNull()
    expect(openPage).not.toHaveBeenCalled()

    click(titleEl, { shiftKey: true })
    expect(openPage).toHaveBeenLastCalledWith('Tasks/(T-5) Original', true)
    click(titleEl, { metaKey: true })
    expect(openPage).toHaveBeenLastCalledWith('Tasks/(T-5) Original', false)
    expect(input()).toBeNull()
  })

  it('inline [[Page]] links keep opening their linked page', () => {
    const { area } = mount({ title: 'Call [[Alice]] today' })
    const link = area.querySelector('[data-latm-page-link="Alice"]') as HTMLElement
    click(link, { metaKey: true })
    expect(openPage).toHaveBeenLastCalledWith('Alice', false)
    click(link, { shiftKey: true })
    expect(openPage).toHaveBeenLastCalledWith('Alice', true)
    expect(openPage).toHaveBeenCalledTimes(2)
  })

  it('the Open button keeps its behavior (Shift+Click opens the sidebar)', () => {
    const { area } = mount()
    const openBtn = area.querySelector('[data-latm-row-open="T-5"]') as HTMLElement
    click(openBtn)
    expect(openPage).toHaveBeenLastCalledWith('Tasks/(T-5) Original', false)
    click(openBtn, { shiftKey: true })
    expect(openPage).toHaveBeenLastCalledWith('Tasks/(T-5) Original', true)
    expect(openPage).toHaveBeenCalledTimes(2)
  })

  it('does not hijack Shift+Click inside the active rename input', () => {
    const { titleEl, input } = mount()
    click(titleEl)
    const el = input()
    expect(el).not.toBeNull()
    expect(mousedown(el!, { shiftKey: true }).defaultPrevented).toBe(false)
    click(el!, { shiftKey: true })
    expect(openPage).not.toHaveBeenCalled()
    expect(input()).toBe(el)
  })

  it.each([
    ['Cmd', { metaKey: true }, false],
    ['Shift', { shiftKey: true }, true],
  ] as const)(
    '%s+Click on another title commits a rename open in this row before opening',
    (_label, mods, sidebar) => {
      const renameSpy = vi
        .spyOn(ctx.mutations, 'renameEntity')
        .mockResolvedValue({ renamed: true, titleChanged: true, newPageName: 'Tasks/(T-5) Renamed' })
      const { titleEl, input } = mount()
      click(titleEl)
      const el = input()!
      el.value = 'Renamed'

      const rowB = document.createElement('div')
      document.body.appendChild(rowB)
      const areaB = createInlineTitleArea({
        doc: document,
        ctx,
        entityType: 'task',
        ticketId: 'T-6',
        originalName: 'Tasks/(T-6) Other',
        title: 'Other',
        titleClassName: 'latm-row-title',
        rowEl: rowB,
      })
      rowB.appendChild(areaB)
      const titleB = areaB.querySelector('.latm-row-title') as HTMLElement

      expect(document.activeElement).toBe(el)
      expect(mousedown(titleB, mods).defaultPrevented).toBe(true)
      expect(document.activeElement).not.toBe(el)
      expect(renameSpy).toHaveBeenCalledExactlyOnceWith('Tasks/(T-5) Original', 'Renamed')
      click(titleB, mods)
      expect(openPage).toHaveBeenCalledExactlyOnceWith('Tasks/(T-6) Other', sidebar)
    }
  )

  it('bulk row selection keeps precedence over modifier-click navigation', () => {
    const root = document.createElement('div')
    document.body.appendChild(root)
    const rows = ['T-5', 'T-6'].map((key) => {
      const row = document.createElement('div')
      row.className = 'row'
      const chk = document.createElement('input')
      chk.type = 'checkbox'
      chk.className = 'latm-row-select'
      row.appendChild(chk)
      root.appendChild(row)
      return { key, row, chk }
    })
    rowEl = rows[0].row
    const { titleEl } = mount()

    const selected = new Set<string>(['T-6'])
    const anchor = { current: 'T-6' as string | null }
    const ctrl = new SelectionController({
      doc: document,
      rootEl: root,
      selected,
      anchor,
      selectedClass: 'is-selected',
      itemSelector: '.row',
      rowClickSelect: true,
      rowClickIgnoreSelector: '.latm-row-select',
      dismissOnOutsideClick: false,
      sweepHitTest: 'rows',
      onChange: () => {},
    })
    ctrl.beginRender()
    for (const r of rows) ctrl.registerItem(r.key, r.row, r.chk)
    ctrl.endRender()

    click(titleEl, { shiftKey: true })
    expect(openPage).not.toHaveBeenCalled()
    expect([...selected].sort()).toEqual(['T-5', 'T-6'])

    click(titleEl, { metaKey: true })
    expect(openPage).not.toHaveBeenCalled()
    ctrl.destroy()
  })
})

describe('installOpenModifierTracker (U-74)', () => {
  let teardown: (() => void) | null = null
  const held = () => document.documentElement.classList.contains(OPEN_MODIFIER_HELD_CLASS)
  const key = (type: 'keydown' | 'keyup', k: string, mods: Mods = {}) =>
    document.dispatchEvent(new KeyboardEvent(type, { key: k, bubbles: true, ...mods }))

  beforeEach(() => {
    teardown = installOpenModifierTracker(document)
  })

  afterEach(() => {
    teardown?.()
    teardown = null
  })

  it.each([
    ['Shift', { shiftKey: true }],
    ['Meta', { metaKey: true }],
    ['Control', { ctrlKey: true }],
  ] as const)('toggles the class while %s is held', (k, mods) => {
    expect(held()).toBe(false)
    key('keydown', k, mods)
    expect(held()).toBe(true)
    key('keyup', k)
    expect(held()).toBe(false)
  })

  it('stays on while another modifier is still held', () => {
    key('keydown', 'Shift', { shiftKey: true })
    key('keydown', 'Meta', { shiftKey: true, metaKey: true })
    key('keyup', 'Shift', { metaKey: true })
    expect(held()).toBe(true)
    key('keyup', 'Meta')
    expect(held()).toBe(false)
  })

  it('syncs from mouse moves and clears on window blur', () => {
    document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, ctrlKey: true }))
    expect(held()).toBe(true)
    window.dispatchEvent(new Event('blur'))
    expect(held()).toBe(false)
  })

  it('updates even when a focused input stops key propagation', () => {
    const input = document.createElement('input')
    input.addEventListener('keydown', (e) => e.stopPropagation())
    document.body.appendChild(input)
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift', shiftKey: true, bubbles: true }))
    expect(held()).toBe(true)
  })

  it('teardown removes the class and stops tracking', () => {
    key('keydown', 'Shift', { shiftKey: true })
    teardown?.()
    teardown = null
    expect(held()).toBe(false)
    key('keydown', 'Shift', { shiftKey: true })
    expect(held()).toBe(false)
  })
})

describe('row Open button icon (T-21250)', () => {
  let teardown: (() => void) | null = null
  let styleEl: HTMLStyleElement
  let rowEl: HTMLElement

  const key = (type: 'keydown' | 'keyup', k: string, mods: Mods = {}) =>
    document.dispatchEvent(new KeyboardEvent(type, { key: k, bubbles: true, ...mods }))
  const mousemove = (mods: Mods = {}) =>
    document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, ...mods }))

  const mountRow = (entityType: 'task' | 'project' = 'task') => {
    const area = createInlineTitleArea({
      doc: document,
      ctx: createMockUiContext(),
      entityType,
      ticketId: 'T-5',
      originalName: 'Tasks/(T-5) Original',
      title: 'Original',
      titleClassName: 'latm-row-title',
      rowEl,
    })
    rowEl.replaceChildren(area)
  }
  /** Which of the button's icons are displayed. */
  const shownIcons = () => {
    const shown = (name: string) => {
      const icon = rowEl.querySelector(`[data-latm-row-open] .latm-row-open-icon-${name}`)
      expect(icon).not.toBeNull()
      return getComputedStyle(icon!).display !== 'none'
    }
    return ['main', 'sidebar'].filter(shown)
  }

  beforeEach(() => {
    styleEl = document.createElement('style')
    styleEl.textContent = STYLES
    document.head.appendChild(styleEl)
    rowEl = document.createElement('div')
    document.body.appendChild(rowEl)
    teardown = installOpenModifierTracker(document)
    mountRow()
  })

  afterEach(() => {
    teardown?.()
    teardown = null
    styleEl.remove()
    document.body.innerHTML = ''
  })

  it.each(['task', 'project'] as const)('switches to the sidebar icon while Shift is held (%s)', (type) => {
    mountRow(type)
    expect(shownIcons()).toEqual(['main'])
    key('keydown', 'Shift', { shiftKey: true })
    expect(shownIcons()).toEqual(['sidebar'])
    key('keyup', 'Shift')
    expect(shownIcons()).toEqual(['main'])
  })

  it.each([
    ['Meta', { metaKey: true }],
    ['Control', { ctrlKey: true }],
  ] as const)('keeps the arrow for %s alone and follows Shift when combined', (k, mods) => {
    key('keydown', k, mods)
    expect(shownIcons()).toEqual(['main'])
    key('keydown', 'Shift', { ...mods, shiftKey: true })
    expect(shownIcons()).toEqual(['sidebar'])
    key('keyup', 'Shift', mods)
    expect(shownIcons()).toEqual(['main'])
  })

  it('restores the arrow on window blur and picks up Shift again from the mouse', () => {
    key('keydown', 'Shift', { shiftKey: true })
    window.dispatchEvent(new Event('blur'))
    expect(shownIcons()).toEqual(['main'])
    mousemove({ shiftKey: true })
    expect(shownIcons()).toEqual(['sidebar'])
    mousemove()
    expect(shownIcons()).toEqual(['main'])
  })

  it('a row rendered while Shift is held shows the sidebar icon', () => {
    key('keydown', 'Shift', { shiftKey: true })
    mountRow()
    expect(shownIcons()).toEqual(['sidebar'])
  })

  it('teardown restores the arrow and stops tracking', () => {
    key('keydown', 'Shift', { shiftKey: true })
    teardown?.()
    teardown = null
    expect(shownIcons()).toEqual(['main'])
    key('keydown', 'Shift', { shiftKey: true })
    mousemove({ shiftKey: true })
    expect(shownIcons()).toEqual(['main'])
  })
})
