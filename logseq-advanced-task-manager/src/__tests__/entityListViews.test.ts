// @vitest-environment jsdom
/** T-21283: the saved filters and display options of a Project / Task page's list, and what they show. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readEntityListView, rewriteEntityListViewFilters, saveEntityListView } from '../data/entityListViews'
import { MAX_FLAGGED } from '../data/localEntityFlag'
import {
  createDefaultEntityListView,
  deriveEntityListCreationDefaults,
  sanitizeEntityListView,
  type EntityListView,
} from '../model/entityListView'
import { filterTasksForEntityList, type EntityListFilterOptions } from '../model/query'
import type { FilterState, TaskRecord } from '../model/types'
import { DEFAULT_SETTINGS } from '../model/workflows'
import { createTaskRecord } from './helpers/factories'

const STORAGE_KEY = 'latm-entity-list-views'
const GRAPH = 'logseq_local_/My Graph'

function changedView(filter: Partial<FilterState> = {}, view: Partial<EntityListView> = {}): EntityListView {
  const base = createDefaultEntityListView('project')
  return { ...base, ...view, filter: { ...base.filter, ...filter } }
}

beforeEach(() => window.localStorage.clear())
afterEach(() => {
  vi.restoreAllMocks()
  window.localStorage.clear()
})

describe('entity list view model', () => {
  it('starts with open tasks in manual order, grouped by status on Projects only', () => {
    const project = createDefaultEntityListView('project')
    expect(project).toMatchObject({ taskViewMode: 'list', showSubtasks: true, showClosedSubtasks: false })
    expect(project.filter).toMatchObject({ statusGroups: ['backlog', 'active'], sortBy: 'custom', groupBy: 'status' })
    expect(createDefaultEntityListView('task').filter.groupBy).toBe('none')
  })

  it.each([null, 'x', 5, [], {}, { filter: [] }])('reads the default from %j', (raw) => {
    expect(sanitizeEntityListView(raw, 'task')).toEqual(createDefaultEntityListView('task'))
  })

  it('drops what the page does not offer and keeps the rest', () => {
    const view = sanitizeEntityListView(
      {
        taskViewMode: 'table',
        showSubtasks: false,
        filter: { groupBy: 'project', projects: ['P-1'], search: 'x', showCompleted: false, labels: ['bug'] },
      },
      'project'
    )
    expect(view).toMatchObject({ taskViewMode: 'table', showSubtasks: false })
    expect(view.filter).toMatchObject({
      groupBy: 'status',
      projects: [],
      search: '',
      showCompleted: true,
      labels: ['bug'],
      statusGroups: [],
    })
  })
})

describe('saved entity list views', () => {
  it('are kept per graph and ticket', () => {
    const view = changedView({ priorities: ['High'], sortBy: 'due', sortDir: 'desc' }, { taskViewMode: 'table' })
    saveEntityListView(document, GRAPH, 'P-1', 'project', view)
    expect(readEntityListView(document, GRAPH, 'P-1', 'project')).toEqual(view)
    expect(readEntityListView(document, GRAPH, 'P-2', 'project')).toEqual(createDefaultEntityListView('project'))
    expect(readEntityListView(document, 'other', 'P-1', 'project')).toEqual(createDefaultEntityListView('project'))
  })

  it('are removed once back to the default', () => {
    saveEntityListView(document, GRAPH, 'P-1', 'project', changedView({ priorities: ['High'] }))
    saveEntityListView(document, GRAPH, 'P-1', 'project', createDefaultEntityListView('project'))
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull()
  })

  it('keep the most recently used', () => {
    const view = changedView({ priorities: ['High'] })
    const key = (n: number) => `P-${n} ${GRAPH}`
    const entries = Array.from({ length: MAX_FLAGGED }, (_, i) => [key(i + 1), view])
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(entries))
    readEntityListView(document, GRAPH, 'P-1', 'project')
    saveEntityListView(document, GRAPH, 'P-9999', 'project', view)

    const keys = (JSON.parse(window.localStorage.getItem(STORAGE_KEY)!) as [string, unknown][]).map(([k]) => k)
    expect(keys).toHaveLength(MAX_FLAGGED)
    expect(keys.slice(-2)).toEqual([key(1), key(9999)])
    expect(keys).not.toContain(key(2))
  })

  it.each(['{', '{}', '[1, ["P-1"], null]'])('ignore unreadable storage: %s', (raw) => {
    window.localStorage.setItem(STORAGE_KEY, raw)
    expect(readEntityListView(document, GRAPH, 'P-1', 'project')).toEqual(createDefaultEntityListView('project'))
  })

  it('fall back to the default when storage is blocked', () => {
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(() => saveEntityListView(document, GRAPH, 'P-1', 'project', changedView({ labels: ['a'] }))).not.toThrow()
    expect(readEntityListView(document, GRAPH, 'P-1', 'project')).toEqual(createDefaultEntityListView('project'))
  })

  it('are rewritten in one graph only', () => {
    const view = changedView({ labels: ['old'] })
    saveEntityListView(document, GRAPH, 'P-1', 'project', view)
    saveEntityListView(document, GRAPH, 'P-2', 'project', changedView({ labels: ['kept'] }))
    saveEntityListView(document, 'other', 'P-1', 'project', view)
    rewriteEntityListViewFilters(document, GRAPH, (f) => (f.labels.includes('old') ? { ...f, labels: ['new'] } : f))
    const labels = (graph: string, id: string) => readEntityListView(document, graph, id, 'project').filter.labels
    expect(labels(GRAPH, 'P-1')).toEqual(['new'])
    expect(labels(GRAPH, 'P-2')).toEqual(['kept'])
    expect(labels('other', 'P-1')).toEqual(['old'])
  })
})

describe('filterTasksForEntityList', () => {
  const task = (numericId: number, status: string, parent?: TaskRecord, over: Partial<TaskRecord> = {}) =>
    createTaskRecord({ numericId, status, parentTask: parent?.originalName ?? null, ...over })
  const open = task(1, 'TODO')
  const closedChild = task(2, 'Complete', open)
  const closedGrandchild = task(3, 'Canceled', closedChild)
  const closedRoot = task(4, 'Complete')
  const closedUnderClosed = task(5, 'Complete', closedRoot)
  const all = [open, closedChild, closedGrandchild, closedRoot, closedUnderClosed]
  const run = (filter: Partial<FilterState> = {}, opts: Partial<EntityListFilterOptions> = {}) => {
    const { tasks, primaryLowerNames } = filterTasksForEntityList(all, changedView(filter).filter, DEFAULT_SETTINGS, {
      showSubtasks: true,
      showClosedSubtasks: false,
      isSubtaskList: false,
      ...opts,
    })
    return {
      ids: tasks.map((t) => t.numericId).sort(),
      primary: all.filter((t) => primaryLowerNames.has(t.lowerName)).map((t) => t.numericId),
    }
  }

  it('leaves Closed tasks out until their group is added or the group filter is cleared', () => {
    expect(run().ids).toEqual([1])
    expect(run({ statusGroups: ['closed'] }).ids).toEqual([2, 3, 4, 5])
    expect(run({ statusGroups: [] }).ids).toEqual([1, 2, 3, 4, 5])
  })

  it('lets a chosen status win over the default groups', () => {
    expect(run({ statuses: ['Complete'] }).ids).toEqual([2, 4, 5])
  })

  it('on a Project page, Show Closed adds closed subtasks below matching tasks only', () => {
    expect(run({}, { showClosedSubtasks: true })).toEqual({ ids: [1, 2, 3], primary: [1] })
    expect(run({}, { showClosedSubtasks: true, showSubtasks: false }).ids).toEqual([1])
  })

  it('on a Task page, Show Closed adds every closed subtask as a match', () => {
    const opts = { showClosedSubtasks: true, isSubtaskList: true }
    expect(run({}, opts)).toEqual({ ids: [1, 2, 3, 4, 5], primary: [1, 2, 3, 4, 5] })
    // The other filters still apply.
    expect(run({ statuses: ['Canceled'] }, opts).ids).toEqual([3])
  })
})

describe('deriveEntityListCreationDefaults', () => {
  const derive = (filter: Partial<FilterState>) =>
    deriveEntityListCreationDefaults(changedView(filter).filter, DEFAULT_SETTINGS)

  it('keeps the default task status under the default filter', () => {
    expect(derive({}).status).toBeUndefined()
  })

  it('takes a status from a filter the default status fails, and other filtered values', () => {
    expect(derive({ statusGroups: ['closed'] }).status).toBe('Complete')
    expect(derive({ statuses: ['In Progress'] }).status).toBe('In Progress')
    expect(derive({ statuses: ['Complete', 'In Progress'] }).status).toBe('Complete')
    expect(derive({ priorities: ['High'], labels: ['bug'] })).toMatchObject({ priority: 'High', labels: ['bug'] })
  })
})
