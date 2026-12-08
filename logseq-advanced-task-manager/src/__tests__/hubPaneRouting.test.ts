import { afterEach, describe, expect, it, vi } from 'vitest'
import { PageViewsManager } from '../host/pageViews'
import type { HubViewState } from '../model/types'
import { createMockStore, createMockUiContext } from './helpers/factories'

/** Persisted Hub state: last on `activePane`, with distinct per-pane views to check they survive. */
function persisted(activePane: 'tasks' | 'projects'): HubViewState {
  return {
    activePane,
    tasks: {
      preset: 'active',
      activeViewId: null,
      viewMode: 'table',
      showSubtasks: true,
      showClosedSubtasks: false,
      filter: {
        search: '', statuses: [], statusGroups: [], priorities: [], labels: [], projects: [],
        dueStates: [], showCompleted: false, groupBy: 'project', sortBy: 'custom', sortDir: 'asc',
      },
    },
    projects: {
      preset: 'active',
      activeViewId: null,
      viewMode: 'grid',
      filter: {
        search: '', statuses: [], statusGroups: [], priorities: [], labels: [],
        targetDueStates: [], groupBy: 'none', sortBy: 'default', sortDir: 'asc',
      },
    },
  } as HubViewState
}

/**
 * `loaded: false` mimics plugin startup: the manager is built before `[[Tasks]]` graph state
 * (and its `hubViewState`) has loaded; `finishLoad` then lands it, like hydration does.
 */
function setup(activePane: 'tasks' | 'projects', loaded: boolean) {
  const store = createMockStore(loaded ? { settings: { hubViewState: persisted(activePane) } } : {})
  const loadedSpy = vi.spyOn(store, 'hasLoadedGraphStateFromPage', 'get').mockReturnValue(loaded)
  const manager = new PageViewsManager(createMockUiContext({ store }))
  const finishLoad = () => {
    store.updateGraphState({ hubViewState: persisted(activePane) }, { persist: false })
    loadedSpy.mockReturnValue(true)
  }
  const hub = () =>
    (manager as unknown as { hubState: { activePane: string; taskViewMode: string; projectViewMode: string } })
      .hubState
  const hydrate = () =>
    (manager as unknown as { hydrateHubViewStateIfNeeded: () => boolean }).hydrateHubViewStateIfNeeded()
  return { store, manager, hub, hydrate, finishLoad }
}

describe('PageViewsManager Hub pane routing (U-4)', () => {
  let manager: PageViewsManager | null = null
  afterEach(() => {
    manager?.destroy()
    manager = null
  })

  it.each(['tasks', 'projects'] as const)(
    'setHubPane(%s) after hydration keeps both panes’ persisted views',
    (pane) => {
      const s = setup(pane === 'tasks' ? 'projects' : 'tasks', true)
      manager = s.manager
      s.manager.setHubPane(pane)
      expect(s.hub().activePane).toBe(pane)
      expect(s.hub().taskViewMode).toBe('table')
      expect(s.hub().projectViewMode).toBe('grid')
      expect(s.store.settings.hubViewState?.activePane).toBe(pane)
    }
  )

  it.each(['tasks', 'projects'] as const)(
    'a pre-hydration setHubPane(%s) wins over the persisted activePane',
    (pane) => {
      const s = setup(pane === 'tasks' ? 'projects' : 'tasks', false)
      manager = s.manager
      s.manager.setHubPane(pane)
      s.finishLoad()
      expect(s.hydrate()).toBe(true)
      expect(s.hub().activePane).toBe(pane)
      expect(s.hub().taskViewMode).toBe('table')
      expect(s.hub().projectViewMode).toBe('grid')
      expect(s.store.settings.hubViewState?.activePane).toBe(pane)
    }
  )

  it.each(['tasks', 'projects'] as const)(
    'without a requested pane, hydration restores the last pane (%s) for [[Tasks Hub]]',
    (last) => {
      const s = setup(last, false)
      manager = s.manager
      s.finishLoad()
      s.hydrate()
      expect(s.hub().activePane).toBe(last)
    }
  )
})
