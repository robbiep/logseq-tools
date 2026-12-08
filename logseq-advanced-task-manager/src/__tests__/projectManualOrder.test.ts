import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDefaultFilterState, createDefaultProjectFilterState } from '../model/query'
import type { ProjectRecord } from '../model/types'
import { DEFAULT_SETTINGS } from '../model/workflows'
import type { UiContext } from '../ui/context'
import { clearKeyboardGrab } from '../ui/dragReorder'
import { closeActiveModal } from '../ui/modals'
import { closeActiveHubPopover, renderTasksHub, type TasksHubState } from '../ui/tasksHub'
import { createMockStore, createMockUiContext, createProjectRecord } from './helpers/factories'

/** F1.4: drag-and-drop manual ordering on the Tasks Hub Projects pane. */

const ROW_H = 30
const CARD_W = 200

function pointer(type: string, x: number, y: number): Event {
  const Ctor = (globalThis as { PointerEvent?: typeof MouseEvent }).PointerEvent ?? MouseEvent
  return new Ctor(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 })
}

describe('F1.4 Projects pane manual order', () => {
  let container: HTMLDivElement
  let ctx: UiContext
  let state: TasksHubState
  let unsubscribe: () => void

  const rerender = () => renderTasksHub(container, ctx, state)
  const tickets = () =>
    Array.from(container.querySelectorAll('[data-latm-project-ticket]')).map((el) =>
      el.getAttribute('data-latm-project-ticket')
    )
  const orderCalls = () =>
    vi.mocked(ctx.mutations.updateProjectOrders).mock.calls.map(([u]) => u.map((x) => x.ticketId))

  /** Lays items out by index among their siblings: stacked rows, or cards in one grid row. */
  const stubLayout = (grid: boolean) => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const i = Array.from(this.parentElement?.children ?? []).indexOf(this)
      const [left, top, width, height] = grid ? [i * CARD_W, 0, CARD_W, 100] : [0, i * ROW_H, 500, ROW_H]
      return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }
    })
  }

  const drag = (fromId: string, x: number, y: number) => {
    container
      .querySelector(`[data-latm-project-drag-handle="${fromId}"]`)!
      .dispatchEvent(pointer('pointerdown', 1, 1))
    document.dispatchEvent(pointer('pointermove', x, y))
    document.dispatchEvent(pointer('pointerup', x, y))
  }

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    const projects = [1, 2, 3, 4].map((id) =>
      createProjectRecord({ numericId: id, title: `Project ${id}`, status: 'Active' })
    )
    ctx = createMockUiContext({ store: createMockStore({ projects }) })
    // Like the real optimistic path: ranks land in memory synchronously and notify.
    vi.mocked(ctx.mutations.updateProjectOrders).mockImplementation(async (updates) => {
      ctx.store.upsertLocalEntities(
        updates.map((u) => ({ ...ctx.store.getEntitiesByTicketId(u.ticketId)[0], order: u.order }) as ProjectRecord)
      )
    })
    unsubscribe = ctx.store.subscribe(rerender)
    state = {
      activePane: 'projects',
      preset: 'active',
      activeViewId: null,
      activeProjectViewId: null,
      searchExpanded: false,
      viewsScrollLeft: 0,
      projectPreset: 'all',
      projectViewMode: 'list',
      projectFilter: createDefaultProjectFilterState(),
      showCompletedProjects: false,
      showSubtasks: true,
      filter: createDefaultFilterState(DEFAULT_SETTINGS),
      legacySearch: '',
      legacyMarkerFilter: null,
      legacyItems: null,
      legacyLoading: false,
      collapsedGroups: new Set(),
      expandedSubtasks: new Set(),
      legacyCount: 0,
    }
  })

  afterEach(() => {
    unsubscribe()
    clearKeyboardGrab(document, 'project')
    closeActiveHubPopover()
    closeActiveModal()
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  it('drags a project to a new slot, writing only Block 1 ranks', () => {
    stubLayout(false)
    rerender()
    drag('P-4', 50, ROW_H + 5) // top half of P-2's row
    expect(orderCalls()).toEqual([['P-1', 'P-4']])
    expect(tickets()).toEqual(['P-1', 'P-4', 'P-2', 'P-3'])
    expect(ctx.store.updateGraphState).not.toHaveBeenCalled()
    expect(document.querySelector('[data-latm-mount="drag-drop-indicator"]')).toBeNull()
  })

  it('writes nothing for a drop onto its own slot', () => {
    stubLayout(false)
    rerender()
    drag('P-2', 50, ROW_H + 20) // bottom half of its own row
    expect(orderCalls()).toEqual([[]])
    expect(tickets()).toEqual(['P-1', 'P-2', 'P-3', 'P-4'])
  })

  it('uses the horizontal midpoint between cards in the grid', () => {
    state.projectViewMode = 'grid'
    stubLayout(true)
    rerender()
    drag('P-3', CARD_W - 10, 50) // right half of P-1's card
    expect(tickets()).toEqual(['P-1', 'P-3', 'P-2', 'P-4'])
  })

  it('moves every selected project together, in display order', () => {
    stubLayout(false)
    rerender()
    ;(container.querySelector('[data-latm-project-select="P-1"]') as HTMLInputElement).click()
    ;(container.querySelector('[data-latm-project-select="P-3"]') as HTMLInputElement).click()
    drag('P-3', 50, 4 * ROW_H - 5) // past P-4's midpoint
    expect(tickets()).toEqual(['P-2', 'P-4', 'P-1', 'P-3'])
  })

  it('asks to remove a field sort first, then switches to Manual and selects the project', () => {
    state.projectFilter = { ...createDefaultProjectFilterState(), sortBy: 'name', sortDir: 'desc' }
    stubLayout(false)
    rerender()
    drag('P-1', 50, 5)
    const modal = document.querySelector('[data-latm-modal="remove-sort"]') as HTMLElement
    expect(modal.textContent).toContain('Name ↓')
    Array.from(modal.querySelectorAll('button'))
      .find((b) => /remove/i.test(b.textContent ?? ''))!
      .click()
    expect(state.projectFilter.sortBy).toBe('default')
    expect(state.selectedProjects?.has('projects/(p-1) project 1')).toBe(true)
    expect(tickets()).toEqual(['P-1', 'P-2', 'P-3', 'P-4'])
    expect(ctx.mutations.updateProjectOrders).not.toHaveBeenCalled()
  })

  it('lifts a ghost of the dragged project and cancels on Escape (F1.7 engine)', () => {
    stubLayout(false)
    rerender()
    const item = container.querySelector('[data-latm-project-ticket="P-2"]') as HTMLElement
    container
      .querySelector('[data-latm-project-drag-handle="P-2"]')!
      .dispatchEvent(pointer('pointerdown', 1, 1))
    document.dispatchEvent(pointer('pointermove', 50, 3 * ROW_H + 20))
    const overlay = document.querySelector('[data-latm-mount="drag-overlay"]') as HTMLElement
    expect(overlay.querySelectorAll('.latm-drag-ghost')).toHaveLength(1)
    expect(overlay.querySelector('[data-latm-project-ticket]')).toBeNull()
    expect(item.classList.contains('latm-drag-source')).toBe(true)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(item.classList.contains('latm-drag-source')).toBe(false)
    expect(document.querySelector('[data-latm-mount="drag-drop-indicator"]')).toBeNull()
    expect(ctx.mutations.updateProjectOrders).not.toHaveBeenCalled()
  })

  it('reorders with the keyboard: Space grabs, arrows move one slot and keep focus, Space drops', () => {
    stubLayout(false)
    rerender()
    const handle = () =>
      container.querySelector('[data-latm-project-drag-handle="P-2"]') as HTMLButtonElement
    const press = (key: string) =>
      handle().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
    handle().focus()
    press(' ')
    expect(handle().getAttribute('aria-pressed')).toBe('true')
    press('ArrowDown')
    expect(tickets()).toEqual(['P-1', 'P-3', 'P-2', 'P-4'])
    expect(document.activeElement).toBe(handle())
    expect(handle().getAttribute('aria-pressed')).toBe('true')
    press('ArrowLeft')
    expect(tickets()).toEqual(['P-1', 'P-2', 'P-3', 'P-4'])
    expect(document.activeElement).toBe(handle())
    press(' ')
    expect(handle().getAttribute('aria-pressed')).toBe('false')
    expect(ctx.store.updateGraphState).not.toHaveBeenCalled()
  })

  it('asks to remove a field sort before a keyboard move, ending the grab', () => {
    state.projectFilter = { ...createDefaultProjectFilterState(), sortBy: 'name', sortDir: 'asc' }
    stubLayout(false)
    rerender()
    const handle = container.querySelector('[data-latm-project-drag-handle="P-1"]') as HTMLButtonElement
    handle.focus()
    handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    expect(document.querySelector('[data-latm-modal="remove-sort"]')).toBeTruthy()
    expect(handle.getAttribute('aria-pressed')).toBe('false')
    expect(ctx.mutations.updateProjectOrders).not.toHaveBeenCalled()
  })
})
