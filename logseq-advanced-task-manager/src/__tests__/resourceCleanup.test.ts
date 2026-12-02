import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { PageViewsManager } from '../host/pageViews'
import { createDefaultFilterState, createDefaultProjectFilterState } from '../model/query'
import type { HubGroupBy } from '../model/types'
import { DEFAULT_SETTINGS } from '../model/workflows'
import type { UiContext } from '../ui/context'
import { PageAutocompleteController } from '../ui/pageAutocomplete'
import { clearProjectHeaderControllers, renderProjectHeader } from '../ui/projectHeader'
import { clearTaskHeaderControllers, renderTaskHeader } from '../ui/taskHeader'
import {
  clearTasksHubResources,
  closeActiveHubPopover,
  renderTasksHub,
  type TasksHubState,
} from '../ui/tasksHub'
import {
  createMockStore,
  createMockUiContext,
  createProjectRecord,
  createTaskRecord,
} from './helpers/factories'

const task = createTaskRecord({ numericId: 1, title: 'Call dad', status: 'Todo' })
const project = createProjectRecord({ numericId: 5, title: 'Q4 Launch', status: 'Active' })

function createHubState(
  viewMode: 'list' | 'table',
  groupBy: Exclude<HubGroupBy, 'project'>
): TasksHubState {
  return {
    activePane: 'projects',
    preset: 'active',
    activeViewId: null,
    activeProjectViewId: null,
    searchExpanded: false,
    viewsScrollLeft: 0,
    projectPreset: 'all',
    projectViewMode: viewMode,
    projectFilter: { ...createDefaultProjectFilterState(), groupBy },
    showCompletedProjects: false,
    showSubtasks: true,
    filter: createDefaultFilterState(DEFAULT_SETTINGS),
    projectSearch: '',
    legacySearch: '',
    legacyMarkerFilter: null,
    legacyItems: [],
    legacyLoading: false,
    collapsedGroups: new Set(),
    expandedSubtasks: new Set(),
    legacyCount: 0,
  }
}

describe('Autocomplete controller teardown on unmount', () => {
  let container: HTMLDivElement
  let ctx: UiContext
  let destroySpy: MockInstance<PageAutocompleteController['destroy']>

  beforeEach(() => {
    document.body.innerHTML = ''
    container = document.createElement('div')
    document.body.appendChild(container)
    ctx = createMockUiContext({
      store: createMockStore({ tasks: [task], projects: [project], version: 1 }),
      searchPages: vi.fn(async () => []),
    })
    destroySpy = vi.spyOn(PageAutocompleteController.prototype, 'destroy')
  })

  afterEach(() => {
    closeActiveHubPopover()
    destroySpy.mockRestore()
    document.body.innerHTML = ''
  })

  /**
   * Open an inline title editor, which creates a controller with document listeners. Returns a
   * counter of `destroy` calls on that controller only (headers also own subtask list controllers).
   */
  function startTitleEdit(root: ParentNode, selector: string): () => number {
    const title = root.querySelector(selector) as HTMLElement
    expect(title).not.toBeNull()
    title.click()
    const input = root.querySelector('input.latm-entity-title-input, input.latm-row-title-input')
    expect(input).not.toBeNull()
    const destroyCount = () =>
      destroySpy.mock.contexts.filter(
        (ctrl) => (ctrl as PageAutocompleteController)['input'] === input
      ).length
    expect(destroyCount()).toBe(0)
    return destroyCount
  }

  it('clearTaskHeaderControllers destroys the active title editor controller', () => {
    renderTaskHeader(container, ctx, task, {
      subtasksCollapsed: false,
      expandedSubtasks: new Set(),
    })
    const destroyCount = startTitleEdit(container, 'h1')

    clearTaskHeaderControllers(container)
    expect(destroyCount()).toBe(1)

    clearTaskHeaderControllers(container)
    expect(destroyCount()).toBe(1)
  })

  it('clearProjectHeaderControllers destroys the active title editor controller', () => {
    renderProjectHeader(container, ctx, project, {
      search: '',
      groupBy: 'status',
      sortBy: 'custom',
      sortDir: 'asc',
      manualOrder: [],
      showCompleted: false,
      collapsedGroups: new Set(),
      expandedSubtasks: new Set(),
    })
    const destroyCount = startTitleEdit(container, 'h1')

    clearProjectHeaderControllers(container)
    expect(destroyCount()).toBe(1)

    clearProjectHeaderControllers(container)
    expect(destroyCount()).toBe(1)
  })

  describe.each(['list', 'table'] as const)('Tasks Hub projects pane (%s view)', (viewMode) => {
    it.each(['none', 'status'] as const)(
      'clearTasksHubResources runs project cleanups once (groupBy %s)',
      (groupBy) => {
        renderTasksHub(container, ctx, createHubState(viewMode, groupBy))
        const destroyCount = startTitleEdit(container, '.latm-row-title-area')

        clearTasksHubResources(container)
        expect(destroyCount()).toBe(1)

        clearTasksHubResources(container)
        expect(destroyCount()).toBe(1)
      }
    )

    it('runs ungrouped project cleanups when only the projects body re-renders', () => {
      renderTasksHub(container, ctx, createHubState(viewMode, 'none'))
      const destroyCount = startTitleEdit(container, '.latm-row-title-area')

      // Grid registers no cleanups, so nothing else releases the previous list/table ones.
      ;(container.querySelector('[data-latm-proj-view="grid"]') as HTMLButtonElement).click()
      expect(destroyCount()).toBe(1)
    })
  })

  describe('PageViewsManager navigation', () => {
    let currentPage: { originalName: string }
    let manager: PageViewsManager

    beforeEach(() => {
      ;(globalThis as unknown as { logseq: unknown }).logseq = {
        Editor: { getCurrentPage: vi.fn(async () => currentPage), exitEditingMode: vi.fn() },
      }
      document.body.innerHTML = `
        <div id="main-content-container">
          <div class="page"><div><div class="page-blocks-inner"></div></div></div>
        </div>
      `
      manager = new PageViewsManager(ctx)
    })

    afterEach(() => {
      manager.destroy()
      delete (globalThis as unknown as { logseq?: unknown }).logseq
    })

    it.each([task, project])(
      'destroys the $entityType header controller when leaving the page',
      async (entity) => {
        currentPage = { originalName: entity.originalName }
        await manager.sync()
        const destroyCount = startTitleEdit(document, '.latm-entity-header h1')

        currentPage = { originalName: 'Daily Notes' }
        await manager.sync()
        expect(destroyCount()).toBe(1)
      }
    )
  })
})
