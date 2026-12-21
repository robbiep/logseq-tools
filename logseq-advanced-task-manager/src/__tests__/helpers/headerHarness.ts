import { vi } from 'vitest'
import type { EntityRecord } from '../../model/types'
import type { UiContext } from '../../ui/context'
import type { ProjectViewState } from '../../ui/projectHeader'
import type { TaskViewState } from '../../ui/taskHeader'

export function taskViewState(overrides: Partial<TaskViewState> = {}): TaskViewState {
  return { expandedSubtasks: new Set(), ...overrides }
}

export function projectViewState(overrides: Partial<ProjectViewState> = {}): ProjectViewState {
  return {
    search: '',
    groupBy: 'status',
    sortBy: 'custom',
    sortDir: 'asc',
    showCompleted: false,
    collapsedGroups: new Set(),
    expandedSubtasks: new Set(),
    ...overrides,
  }
}

/** Opens a detail header's `(i)` Page Info popover and returns the popover element. */
export function openPageInfo(container: HTMLElement): HTMLElement {
  ;(container.querySelector('[data-latm-page-info-btn]') as HTMLButtonElement).click()
  return document.querySelector('[data-latm-mount="page-info-popover"]') as HTMLElement
}

/**
 * Wires the Tasks / Subtasks section toggle like the app: `updateEntityTasksExpanded`'s optimistic
 * store update re-renders the header via `render`.
 */
export function wireTasksToggle(ctx: UiContext, render: () => void) {
  const spy = vi.fn(async (entity: EntityRecord, expanded: boolean) => {
    ctx.store.upsertLocalEntity({ ...entity, tasksExpanded: expanded })
    render()
  })
  ctx.mutations.updateEntityTasksExpanded = spy
  return spy
}

/**
 * Returns whether `el` is rendered according to computed styles (neither it nor any ancestor
 * up to `document.documentElement` has `display: none`).
 */
export function isShown(el: Element | null): boolean {
  for (let node = el; node && node !== document.documentElement; node = node.parentElement) {
    if (getComputedStyle(node).display === 'none') return false
  }
  return el !== null
}
