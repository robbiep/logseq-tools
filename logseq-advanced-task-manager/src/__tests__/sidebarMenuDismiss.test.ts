// @vitest-environment jsdom
/**
 * T-21254: Logseq's Right Sidebar `...` button dismisses open popovers (`ui/popoverManager.ts`).
 * It is a Radix dropdown trigger: its `pointerdown` opens the menu and is canceled, so the browser
 * sends no `mousedown`. `pressSidebarMenu` reproduces exactly that.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { createDefaultFilterState, createDefaultProjectFilterState } from '../model/query'
import type { CustomPropertyDef, TaskRecord } from '../model/types'
import { openCommentsPopover } from '../ui/commentsPopover'
import type { UiContext } from '../ui/context'
import { openCustomPropertyEditor } from '../ui/customPropertyFields'
import { openDatePicker } from '../ui/datePicker'
import { renderEntityPills } from '../ui/entityHeaderShell'
import { openIconPicker } from '../ui/iconPicker'
import { PageAutocompleteController } from '../ui/pageAutocomplete'
import { togglePageInfoPopover } from '../ui/pageInfoPopover'
import { closeAllPopovers, hasAnyActivePopover, isPopoverOpen, POPOVER_KEYS } from '../ui/popoverManager'
import { openLabelsPicker } from '../ui/pickers'
import { openRenamePopover } from '../ui/renamePopover'
import { openStatusPopover } from '../ui/statusPopover'
import { renderTasksHub } from '../ui/tasksHub'
import { createMockStore, createMockUiContext, createTaskRecord } from './helpers/factories'

const ANCHOR = { top: 10, left: 10, bottom: 30, right: 60, width: 50, height: 20 }
const OWNER: CustomPropertyDef = { key: 'owner', label: 'Owner', type: 'text', appliesTo: 'both' }

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))
const popovers = () => document.querySelectorAll('.latm-popover')
const q = (selector: string) => {
  const el = document.querySelector<HTMLElement>(selector)
  if (!el) throw new Error(`missing ${selector}`)
  return el
}

/** A mouse press; like a browser, sends no `mousedown` / `mouseup` once `pointerdown` is canceled. */
function press(el: HTMLElement): void {
  const fire = (type: string) => el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }))
  if (fire('pointerdown')) {
    fire('mousedown')
    fire('mouseup')
  }
  fire('click')
}

let ctx: UiContext
let task: TaskRecord
let main: HTMLElement
let sidebarContent: HTMLElement
let onMenuOpen: Mock<() => void>

beforeEach(() => {
  document.body.innerHTML = `
    <div id="main"><button id="main-dots"><span class="ui__icon ti ls-icon-dots"></span></button></div>
    <div id="right-sidebar"><div class="sidebar-item">
      <div class="sidebar-item-header">
        <button id="collapse">Page</button>
        <button id="sidebar-dots" aria-haspopup="menu"><span class="ui__icon ti ls-icon-dots"></span></button>
      </div>
      <div class="sidebar-item-content" data-latm-mount="test"></div>
    </div></div>`
  main = q('#main')
  sidebarContent = q('.sidebar-item-content')
  onMenuOpen = vi.fn<() => void>()
  q('#sidebar-dots').addEventListener('pointerdown', (e) => {
    onMenuOpen()
    e.preventDefault()
  })
  task = createTaskRecord({ numericId: 1, title: 'Alpha', labels: ['ui'] })
  ctx = createMockUiContext({
    store: createMockStore({ tasks: [task], settings: { customProperties: [OWNER] } }),
  })
})

afterEach(() => {
  closeAllPopovers()
  document.body.innerHTML = ''
})

const addAnchor = (root: HTMLElement) => root.appendChild(document.createElement('button'))

function renderHub(): void {
  renderTasksHub(sidebarContent, ctx, {
    activePane: 'tasks',
    preset: 'all',
    projectPreset: 'all',
    projectViewMode: 'list',
    projectFilter: createDefaultProjectFilterState(),
    showCompletedProjects: true,
    showSubtasks: true,
    filter: createDefaultFilterState(ctx.store.settings),
    legacySearch: '',
    legacyMarkerFilter: null,
    legacyItems: null,
    legacyLoading: false,
    collapsedGroups: new Set(),
    expandedSubtasks: new Set(),
    legacyCount: 0,
  })
}

const openLabels = () =>
  openLabelsPicker(document, ANCHOR, {
    selectedLabels: ['ui'],
    availableLabels: ['ui', 'bug'],
    labelColors: {},
    onChange: vi.fn(),
    onLabelColorChange: vi.fn(),
  })

/** One opener per popover shell or kind. */
const OPENERS: Array<[name: string, open: () => void]> = [
  ['status', () => openStatusPopover(document, ANCHOR, { entityType: 'task', statuses: ctx.store.settings.taskStatuses, currentStatus: 'Todo', onSelect: vi.fn() })],
  ['date', () => openDatePicker(document, ANCHOR, { currentRaw: null, dateFormat: 'yyyy-MM-dd', startOfWeek: 0, onSelect: vi.fn(), onClear: vi.fn() })],
  ['rename', () => openRenamePopover(document, ANCHOR, { entityType: 'task', ticketId: 'T-1', currentTitle: 'Alpha', onSave: vi.fn() })],
  ['icon', () => openIconPicker(document, ANCHOR, { currentIcon: 'circle', currentColor: '#3b82f6', onChange: vi.fn() })],
  ['labels', openLabels],
  ['custom property', () => openCustomPropertyEditor(ctx, task, OWNER, addAnchor(sidebarContent))],
  ['page info', () => togglePageInfoPopover(ctx, task, addAnchor(sidebarContent))],
  ['comments', () => openCommentsPopover(ctx, task, addAnchor(sidebarContent))],
  ['Hub filter', () => { renderHub(); q('[data-latm-open-filter]').click() }],
  ['Hub display', () => { renderHub(); q('[data-latm-open-display]').click() }],
]

describe("Logseq's sidebar ... menu", () => {
  it.each(OPENERS)('dismisses the %s popover and still opens', async (_name, open) => {
    open()
    await tick()
    expect(popovers()).toHaveLength(1)
    press(q('#sidebar-dots .ls-icon-dots'))
    expect(popovers()).toHaveLength(0)
    expect(hasAnyActivePopover()).toBe(false)
    expect(onMenuOpen).toHaveBeenCalledTimes(1)
  })

  it('works on the button around the icon, for a picker opened from the main window', async () => {
    main.appendChild(renderEntityPills(ctx, task, []))
    press(q('#main [data-latm-header-pill="priority"]'))
    await tick()
    expect(isPopoverOpen(POPOVER_KEYS.picker)).toBe(true)
    press(q('#sidebar-dots'))
    expect(popovers()).toHaveLength(0)
    expect(onMenuOpen).toHaveBeenCalledTimes(1)
  })

  it('dismisses an option edit menu together with its picker', async () => {
    openLabels()
    q('[data-latm-option-edit="ui"]').click()
    await tick()
    expect(isPopoverOpen(POPOVER_KEYS.optionEdit)).toBe(true)
    press(q('#sidebar-dots'))
    expect(popovers()).toHaveLength(0)
    expect(hasAnyActivePopover()).toBe(false)
  })

  it('dismisses a Hub sub-popover together with its parent', async () => {
    ctx.store.updateGraphState({
      savedViews: [
        {
          id: 'v-1',
          name: 'Mine',
          preset: 'all',
          viewMode: 'list',
          showSubtasks: true,
          showClosedSubtasks: false,
          filter: createDefaultFilterState(ctx.store.settings),
        },
      ],
    })
    renderHub()
    q('[data-latm-open-views]').click()
    q('[data-latm-view-row-menu="v-1"]').click()
    await tick()
    expect(isPopoverOpen(POPOVER_KEYS.hub)).toBe(true)
    expect(isPopoverOpen(POPOVER_KEYS.hubSub)).toBe(true)
    press(q('#sidebar-dots'))
    expect(popovers()).toHaveLength(0)
    expect(hasAnyActivePopover()).toBe(false)
  })

  it('dismisses a page autocomplete dropdown', async () => {
    const input = sidebarContent.appendChild(document.createElement('input'))
    const autocomplete = new PageAutocompleteController({
      doc: document,
      input,
      searchPages: () => Promise.resolve([{ name: 'Alice' }]),
    })
    try {
      input.value = 'Call [[ali'
      input.setSelectionRange(input.value.length, input.value.length)
      await autocomplete.refresh()
      expect(isPopoverOpen(POPOVER_KEYS.pageAutocomplete)).toBe(true)
      press(q('#sidebar-dots'))
      expect(isPopoverOpen(POPOVER_KEYS.pageAutocomplete)).toBe(false)
      expect(document.querySelector('.latm-page-ac')).toBeNull()
    } finally {
      autocomplete.destroy()
    }
  })

  it('leaves presses inside the popover, on its trigger and elsewhere to the existing handling', async () => {
    sidebarContent.appendChild(renderEntityPills(ctx, task, []))
    const pill = () => q('[data-latm-header-pill="priority"]')
    const open = async () => {
      press(pill())
      await tick()
      expect(popovers()).toHaveLength(1)
    }
    await open()
    press(q('.latm-popover'))
    expect(popovers()).toHaveLength(1)
    press(pill())
    expect(popovers()).toHaveLength(0)
    for (const outside of ['#main-dots', '#collapse', '#main']) {
      await open()
      press(q(outside))
      expect(popovers(), outside).toHaveLength(0)
    }
  })

  it('listens only while a popover is open', async () => {
    const added = vi.spyOn(document, 'addEventListener')
    const removed = vi.spyOn(document, 'removeEventListener')
    const listeners = (spy: typeof added | typeof removed) =>
      spy.mock.calls.filter(([type]) => type === 'pointerdown').map(([, listener]) => listener)
    try {
      const close = openLabels()
      close()
      openLabels()
      openLabels() // Replaces the open one.
      q('[data-latm-option-edit="ui"]').click()
      await tick()
      closeAllPopovers() // What plugin unload runs.
      expect(listeners(added)).toHaveLength(4)
      expect(new Set(listeners(removed))).toEqual(new Set(listeners(added)))
    } finally {
      added.mockRestore()
      removed.mockRestore()
    }
  })
})
