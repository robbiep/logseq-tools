// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { renderProjectHeader, type ProjectViewState } from '../ui/projectHeader'
import { createMockUiContext, createProjectRecord } from './helpers/factories'

describe('project page task list toggle (U-2-1)', () => {
  it('collapses the toolbar and list together and re-expands them', () => {
    const ctx = createMockUiContext()
    const project = createProjectRecord()
    const container = document.createElement('div')
    document.body.appendChild(container)
    const state: ProjectViewState = {
      search: '',
      groupBy: 'status',
      sortBy: 'custom',
      sortDir: 'asc',
      showCompleted: false,
      collapsedGroups: new Set(),
      expandedSubtasks: new Set(),
    }
    renderProjectHeader(container, ctx, project, state)
    const toggle = () =>
      container.querySelector<HTMLElement>('[data-latm-project-tasks-toggle="true"]')!
    expect(toggle().getAttribute('aria-expanded')).toBe('true')
    expect(toggle().textContent).toBe('Hide Tasks')
    expect(container.querySelector('.latm-search-input')).not.toBeNull()
    expect(container.querySelector('[data-latm-grouped-list="true"]')).not.toBeNull()

    toggle().click()
    expect(state.tasksCollapsed).toBe(true)
    expect(toggle().getAttribute('aria-expanded')).toBe('false')
    expect(toggle().textContent).toBe('View Tasks')
    expect(container.querySelector('.latm-toolbar')).toBeNull()
    expect(container.querySelector('[data-latm-grouped-list="true"]')).toBeNull()

    toggle().click()
    expect(container.querySelector('.latm-search-input')).not.toBeNull()
    expect(container.querySelector('[data-latm-grouped-list="true"]')).not.toBeNull()
    container.remove()
  })
})
