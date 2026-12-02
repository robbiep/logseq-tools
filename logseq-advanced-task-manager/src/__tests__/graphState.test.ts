import { afterEach, describe, expect, it, vi } from 'vitest'
import { GraphStatePersistence } from '../data/graphState'
import { TaskManagerStore } from '../data/store'
import { stringifyForHtmlComment } from '../model/commentJson'
import {
  createEmptyGraphState,
  extractAllGraphStatesFromBlocks,
  extractGraphStateFromBlocks,
  mergeGraphStates,
  parseGraphStateComment,
  presetViewSortKey,
  projectViewSortKey,
  removeGraphStateFromBlockContent,
  replaceGraphStateInBlockContent,
  serializeGraphStateComment,
  taskViewSortKey,
} from '../model/graphState'
import { createDefaultFilterState, createDefaultProjectFilterState } from '../model/query'
import { createSavedViewFromState } from '../model/views'
import { DEFAULT_SETTINGS, getDefaultStatusName } from '../model/workflows'

describe('graphState model & hydration', () => {
  afterEach(() => {
    delete (globalThis as { logseq?: unknown }).logseq
    vi.restoreAllMocks()
  })

  it('round-trips graphState through single-line HTML comment without wiki-links and escapes -->', () => {
    const state = createEmptyGraphState()
    state.labelColors = { urgent: '#ef4444' }
    state.taskStatuses = [
      ...state.taskStatuses,
      {
        name: 'Blocked --> Review',
        category: 'blocked',
        group: 'active',
        icon: 'pause-circle',
        color: '#f59e0b',
      },
    ]
    state.savedViews = [
      {
        id: 'v-1',
        name: 'Sprint --> Focus',
        preset: 'active',
        showSubtasks: true,
        filter: {
          ...createDefaultFilterState(DEFAULT_SETTINGS),
          sortBy: 'priority',
          sortDir: 'desc',
        },
        manualOrder: ['T-2', 'T-1'],
      },
    ]
    state.projectSavedViews = [
      {
        id: 'pv-1',
        name: 'Active --> Roadmap',
        preset: 'active',
        viewMode: 'grid',
        filter: {
          ...createDefaultProjectFilterState(),
          sortBy: 'targetDate',
          sortDir: 'asc',
          priorities: ['High'],
        },
      },
    ]
    state.viewSorts = {
      [presetViewSortKey('active')]: {
        sortBy: 'custom',
        sortDir: 'asc',
        manualOrder: ['T-3', 'T-1', '[[T-2]]'],
      },
      [projectViewSortKey('p-5')]: {
        sortBy: 'due',
        sortDir: 'desc',
        manualOrder: [],
      },
      [taskViewSortKey('t-9')]: {
        sortBy: 'custom',
        sortDir: 'asc',
        manualOrder: ['T-12', 'T-11'],
      },
    }

    const comment = serializeGraphStateComment(state)
    expect(comment.startsWith('<!-- latm-state: {')).toBe(true)
    expect(comment.endsWith('} -->')).toBe(true)
    expect(comment).not.toContain('\n')
    expect(comment).not.toContain('[[')
    expect(comment).not.toContain(']]')
    // No unescaped --> inside JSON body
    expect(comment.slice('<!-- latm-state: '.length, -' -->'.length)).not.toContain('-->')

    const parsed = parseGraphStateComment(comment)
    expect(parsed.found).toBe(true)
    expect(parsed.parsed).not.toBeNull()

    const extracted = extractGraphStateFromBlocks([
      { uuid: 'b1', content: 'Some user note' },
      { uuid: 'b2', content: `Header line\n${comment}\nTrailing note` },
    ])
    expect(extracted.found).toBe(true)
    expect(extracted.blockUuid).toBe('b2')
    expect(extracted.lineIndex).toBe(1)
    expect((extracted.parsed?.savedViews as Array<{ name: string }>)[0].name).toBe(
      'Sprint --> Focus'
    )
    expect((extracted.parsed?.projectSavedViews as Array<{ name: string }>)[0].name).toBe(
      'Active --> Roadmap'
    )
    expect(
      (extracted.parsed?.viewSorts as Record<string, { manualOrder: string[] }>)[
        taskViewSortKey('t-9')
      ]?.manualOrder
    ).toEqual(['T-12', 'T-11'])

    const updated = replaceGraphStateInBlockContent(
      `Header line\n${comment}\nTrailing note`,
      '<!-- latm-state: {"v":1} -->'
    )
    expect(updated).toBe('Header line\n<!-- latm-state: {"v":1} -->\nTrailing note')
  })

  it('ignores any legacy graph-state keys in local logseq.settings', () => {
    const store = new TaskManagerStore()
    store.updateSettings({
      hideRawPropertiesOnEntityPages: false,
      defaultHubGroupBy: 'status',
      labelColors: { legacy: '#ec4899' },
      savedViews: [
        {
          id: 'legacy-v',
          name: 'Legacy View',
          preset: 'active',
          showSubtasks: true,
          filter: createDefaultFilterState(DEFAULT_SETTINGS),
        },
      ],
      taskStatuses: [
        {
          name: 'LegacyOnly',
          category: 'unstarted',
          group: 'active',
          icon: 'circle',
          color: '#94a3b8',
        },
      ],
    })

    expect(store.settings.hideRawPropertiesOnEntityPages).toBe(false)
    expect(store.settings.defaultHubGroupBy).toBe('status')
    expect(store.settings.labelColors).toEqual({})
    expect(store.settings.savedViews).toEqual([])
    expect(store.settings.taskStatuses.some((s) => s.name === 'LegacyOnly')).toBe(false)
  })

  it('hydrates [[Tasks]] custom statuses BEFORE building entity records and isolates graph switches', async () => {
    const tasksState = createEmptyGraphState()
    tasksState.taskStatuses = [
      ...tasksState.taskStatuses,
      {
        name: 'Triage',
        category: 'unstarted',
        group: 'active',
        icon: 'sparkles',
        color: '#8b5cf6',
      },
    ]
    // Make 'Triage' the first unstarted active status so getDefaultStatusName picks it if listed first
    tasksState.taskStatuses = [
      {
        name: 'Triage',
        category: 'unstarted',
        group: 'active',
        icon: 'sparkles',
        color: '#8b5cf6',
      },
      ...DEFAULT_SETTINGS.taskStatuses,
    ]
    const comment = serializeGraphStateComment(tasksState)

    let currentGraphUrl = 'graph-a'
    const updateBlockSpy = vi.fn().mockResolvedValue(undefined)
    const appendBlockSpy = vi.fn().mockResolvedValue(undefined)

    ;(globalThis as { logseq?: unknown }).logseq = {
      App: {
        getCurrentGraph: vi.fn(async () => ({ url: currentGraphUrl })),
        getUserConfigs: vi.fn(async () => ({ preferredDateFormat: 'MMM do, yyyy' })),
      },
      DB: {
        datascriptQuery: vi.fn(async (q: string) => {
          if (currentGraphUrl === 'graph-a' && q.includes('tasks/(t-')) {
            // Task has NO status:: property so buildEntityRecord falls back to getDefaultStatusName
            return [['tasks/(t-1) my task', 'priority:: High']]
          }
          return []
        }),
      },
      Editor: {
        getAllPages: vi.fn(async () => {
          if (currentGraphUrl === 'graph-a') {
            return [
              { uuid: 'p-tasks', name: 'tasks', originalName: 'Tasks' },
              { uuid: 'p-t1', name: 'tasks/(t-1) my task', originalName: 'Tasks/(T-1) My task' },
            ]
          }
          return [{ uuid: 'p-tasks-b', name: 'tasks', originalName: 'Tasks' }]
        }),
        getPage: vi.fn(async (name: string) => {
          if (name.toLowerCase() === 'tasks') {
            return { uuid: currentGraphUrl === 'graph-a' ? 'p-tasks' : 'p-tasks-b', name: 'tasks' }
          }
          return null
        }),
        getPageBlocksTree: vi.fn(async (uuid: string) => {
          if (uuid === 'p-tasks') {
            return [{ uuid: 'blk-state', content: comment }]
          }
          return []
        }),
        updateBlock: updateBlockSpy,
        appendBlockInPage: appendBlockSpy,
      },
    }

    const store = new TaskManagerStore()
    const resA = await store.hydrate()
    expect(resA.ok).toBe(true)
    expect(store.settings.taskStatuses.some((s) => s.name === 'Triage')).toBe(true)
    expect(store.getTask('Tasks/(T-1) My task')?.status).toBe('Triage')

    // Switch to Graph B (no comment on [[Tasks]]) -> Graph A's 'Triage' status must NOT leak
    currentGraphUrl = 'graph-b'
    store.resetForGraphChange()
    expect(store.settings.taskStatuses.some((s) => s.name === 'Triage')).toBe(false)
    await store.hydrate()
    expect(store.settings.taskStatuses.some((s) => s.name === 'Triage')).toBe(false)
  })

  it('round-trips isDefault status flag through [[Tasks]] metadata', async () => {
    const state = createEmptyGraphState()
    state.taskStatuses = state.taskStatuses.map((s) =>
      s.name === 'In Progress' ? { ...s, isDefault: true } : s
    )
    state.projectStatuses = state.projectStatuses.map((s) =>
      s.name === 'Planned' ? { ...s, isDefault: true } : s
    )

    const comment = serializeGraphStateComment(state)
    ;(globalThis as { logseq?: unknown }).logseq = {
      App: {
        getCurrentGraph: vi.fn(async () => ({ url: 'graph-default-flag' })),
        getUserConfigs: vi.fn(async () => ({ preferredDateFormat: 'MMM do, yyyy' })),
      },
      DB: {
        datascriptQuery: vi.fn(async (q: string) => {
          if (q.includes('tasks/(t-')) {
            return [['tasks/(t-1) default check', 'priority:: Medium']]
          }
          return []
        }),
      },
      Editor: {
        getAllPages: vi.fn(async () => [
          { uuid: 'p-tasks', name: 'tasks', originalName: 'Tasks' },
          { uuid: 'p-t1', name: 'tasks/(t-1) default check', originalName: 'Tasks/(T-1) Default check' },
        ]),
        getPage: vi.fn(async (name: string) =>
          name.toLowerCase() === 'tasks' ? { uuid: 'p-tasks', name: 'tasks' } : null
        ),
        getPageBlocksTree: vi.fn(async (uuid: string) =>
          uuid === 'p-tasks' ? [{ uuid: 'blk-state', content: comment }] : []
        ),
      },
    }

    const store = new TaskManagerStore()
    await store.hydrate()
    expect(getDefaultStatusName('task', store.settings)).toBe('In Progress')
    expect(getDefaultStatusName('project', store.settings)).toBe('Planned')
    expect(store.getTask('Tasks/(T-1) Default check')?.status).toBe('In Progress')
  })

  it('extracts and losslessly merges multiple latm-state entries regardless of order', () => {
    const viewSdf = createSavedViewFromState(
      'sdfadsf',
      { preset: 'active', filter: createDefaultFilterState(DEFAULT_SETTINGS), showSubtasks: true },
      [],
      'view-sdf'
    )
    const viewCow = createSavedViewFromState(
      'COW',
      { preset: 'backlog', filter: createDefaultFilterState(DEFAULT_SETTINGS), showSubtasks: true },
      [viewSdf],
      'view-cow'
    )
    const viewLookHere = createSavedViewFromState(
      'LOOK HERE',
      { preset: 'active', filter: createDefaultFilterState(DEFAULT_SETTINGS), showSubtasks: true },
      [viewSdf, viewCow],
      'view-look'
    )

    const stateTwo = createEmptyGraphState()
    stateTwo.savedViews = [viewSdf, viewCow]
    stateTwo.labelColors = { alpha: '#3b82f6' }
    stateTwo.viewSorts = {
      [presetViewSortKey('active')]: { sortBy: 'priority', sortDir: 'desc', manualOrder: [] },
    }

    const stateThree = createEmptyGraphState()
    stateThree.savedViews = [viewSdf, viewCow, viewLookHere]
    stateThree.labelColors = { beta: '#22c55e' }
    stateThree.taskStatuses = [
      ...stateThree.taskStatuses,
      {
        name: 'Triage',
        category: 'unstarted',
        group: 'active',
        icon: 'sparkles',
        color: '#8b5cf6',
      },
    ]

    const c2 = serializeGraphStateComment(stateTwo)
    const c3 = serializeGraphStateComment(stateThree)

    const extracted = extractAllGraphStatesFromBlocks([
      { uuid: 'b1', content: c2 },
      { uuid: 'b2', content: `User note\n${c3}` },
    ])
    expect(extracted.matches).toHaveLength(2)
    expect(extracted.commentBlockUuids).toEqual(['b1', 'b2'])
    expect(extracted.totalCommentLines).toBe(2)

    const mergedForward = mergeGraphStates([stateTwo, stateThree])
    expect(mergedForward.savedViews.map((v) => v.name)).toEqual(['sdfadsf', 'COW', 'LOOK HERE'])
    expect(mergedForward.labelColors).toEqual({ alpha: '#3b82f6', beta: '#22c55e' })
    expect(mergedForward.taskStatuses.some((s) => s.name === 'Triage')).toBe(true)
    expect(mergedForward.viewSorts[presetViewSortKey('active')]?.sortBy).toBe('priority')

    const mergedReverse = mergeGraphStates([stateThree, stateTwo])
    expect(mergedReverse.savedViews.map((v) => v.name)).toEqual(['sdfadsf', 'COW', 'LOOK HERE'])
    expect(mergedReverse.labelColors).toEqual({ alpha: '#3b82f6', beta: '#22c55e' })
    expect(mergedReverse.taskStatuses.some((s) => s.name === 'Triage')).toBe(true)

    const dedupedBlock = replaceGraphStateInBlockContent(
      `Intro\n${c2}\n${c3}\nOutro`,
      '<!-- latm-state: {"v":1} -->'
    )
    expect(dedupedBlock).toBe('Intro\n<!-- latm-state: {"v":1} -->\nOutro')

    expect(removeGraphStateFromBlockContent(`Intro\n${c2}\nOutro`)).toBe('Intro\nOutro')
    expect(removeGraphStateFromBlockContent(c2)).toBe('')
  })

  it('auto-merges duplicate latm-state blocks on [[Tasks]], removes empty duplicate, and preserves user notes', async () => {
    const viewSdf = createSavedViewFromState(
      'sdfadsf',
      { preset: 'active', filter: createDefaultFilterState(DEFAULT_SETTINGS), showSubtasks: true },
      [],
      'view-sdf'
    )
    const viewCow = createSavedViewFromState(
      'COW',
      { preset: 'backlog', filter: createDefaultFilterState(DEFAULT_SETTINGS), showSubtasks: true },
      [viewSdf],
      'view-cow'
    )
    const viewLookHere = createSavedViewFromState(
      'LOOK HERE',
      { preset: 'active', filter: createDefaultFilterState(DEFAULT_SETTINGS), showSubtasks: true },
      [viewSdf, viewCow],
      'view-look'
    )

    const older = createEmptyGraphState()
    older.savedViews = [viewSdf, viewCow]
    const newer = createEmptyGraphState()
    newer.savedViews = [viewSdf, viewCow, viewLookHere]

    const olderComment = serializeGraphStateComment(older)
    const newerComment = serializeGraphStateComment(newer)

    const updateBlockSpy = vi.fn().mockResolvedValue(undefined)
    const removeBlockSpy = vi.fn().mockResolvedValue(undefined)

    ;(globalThis as { logseq?: unknown }).logseq = {
      App: {
        getCurrentGraph: vi.fn(async () => ({ url: 'graph-dedupe' })),
        getUserConfigs: vi.fn(async () => ({ preferredDateFormat: 'MMM do, yyyy' })),
      },
      DB: {
        datascriptQuery: vi.fn(async () => []),
      },
      Editor: {
        getAllPages: vi.fn(async () => [{ uuid: 'p-tasks', name: 'tasks', originalName: 'Tasks' }]),
        getPage: vi.fn(async (name: string) =>
          name.toLowerCase() === 'tasks' ? { uuid: 'p-tasks', name: 'tasks' } : null
        ),
        getPageBlocksTree: vi.fn(async () => [
          { uuid: 'blk-1', content: olderComment },
          { uuid: 'blk-2', content: newerComment },
          { uuid: 'blk-3', content: `Keep this note\n${olderComment}` },
        ]),
        updateBlock: updateBlockSpy,
        removeBlock: removeBlockSpy,
      },
    }

    const store = new TaskManagerStore()
    await store.hydrate()
    await new Promise((r) => setTimeout(r, 0))

    expect(store.settings.savedViews.map((v) => v.name)).toEqual(['sdfadsf', 'COW', 'LOOK HERE'])
    expect(updateBlockSpy).toHaveBeenCalledWith(
      'blk-1',
      expect.stringContaining('"LOOK HERE"')
    )
    expect(removeBlockSpy).toHaveBeenCalledWith('blk-2')
    expect(updateBlockSpy).toHaveBeenCalledWith('blk-3', 'Keep this note')
  })

  it('falls back to datascriptQuery when getPageBlocksTree returns []', async () => {
    const viewSdf = createSavedViewFromState(
      'sdfadsf',
      { preset: 'active', filter: createDefaultFilterState(DEFAULT_SETTINGS), showSubtasks: true },
      [],
      'view-sdf'
    )
    const viewLookHere = createSavedViewFromState(
      'LOOK HERE',
      { preset: 'active', filter: createDefaultFilterState(DEFAULT_SETTINGS), showSubtasks: true },
      [viewSdf],
      'view-look'
    )
    const state = createEmptyGraphState()
    state.savedViews = [viewSdf, viewLookHere]
    const comment = serializeGraphStateComment(state)

    ;(globalThis as { logseq?: unknown }).logseq = {
      DB: {
        datascriptQuery: vi.fn(async () => [[{ $uuid$: 'blk-ds' }, comment]]),
      },
      Editor: {
        getPage: vi.fn(async () => ({ uuid: 'p-tasks', name: 'tasks' })),
        getPageBlocksTree: vi.fn(async () => []),
      },
    }

    const persistence = new GraphStatePersistence()
    const readRes = await persistence.readFromTasksPage()
    expect(readRes.found).toBe(true)
    expect(readRes.source).toBe('datascript')
    expect(readRes.state?.savedViews.map((v) => v.name)).toEqual(['sdfadsf', 'LOOK HERE'])
  })

  it('round-trips hubViewState through [[Tasks]] metadata comment and preserves it in mergeGraphStates', () => {
    const state = createEmptyGraphState()
    state.hubViewState = {
      activePane: 'projects',
      tasks: {
        preset: 'backlog',
        activeViewId: null,
        viewMode: 'table',
        showSubtasks: false,
        showClosedSubtasks: true,
        filter: {
          ...createDefaultFilterState(DEFAULT_SETTINGS),
          groupBy: 'priority',
          priorities: ['High'],
        },
      },
      projects: {
        preset: 'backlog',
        activeViewId: null,
        viewMode: 'grid',
        filter: {
          ...createDefaultProjectFilterState(),
          sortBy: 'name',
          sortDir: 'desc',
        },
      },
    }

    const comment = serializeGraphStateComment(state)
    expect(comment).not.toContain('[[')
    expect(comment).not.toContain(']]')

    const parsed = parseGraphStateComment(comment)
    expect(parsed.found).toBe(true)

    const emptyOther = createEmptyGraphState()
    const merged = mergeGraphStates([emptyOther, state])
    expect(merged.hubViewState).toEqual(state.hubViewState)
  })

  it('escapes [[ ]] and --> inside strings and keys while round-tripping losslessly', () => {
    const query = 'see [[Wiki Link]] ]] [[ [[[triple]]] a-->b c:\\[[d]] "[[quoted]]"'
    const state = createEmptyGraphState()
    state.labelColors = { '[[urgent]]-->now': '#ef4444' }
    state.savedViews = [
      createSavedViewFromState(
        '[[Tasks]] --> Review',
        {
          preset: 'active',
          filter: {
            ...createDefaultFilterState(DEFAULT_SETTINGS),
            search: query,
            projects: ['[[Projects/(P-1) Core]]'],
          },
          showSubtasks: true,
        },
        [],
        'v-links'
      ),
    ]
    state.hubViewState = {
      activePane: 'tasks',
      tasks: {
        preset: 'active',
        activeViewId: 'v-links',
        viewMode: 'list',
        showSubtasks: true,
        showClosedSubtasks: false,
        filter: { ...createDefaultFilterState(DEFAULT_SETTINGS), search: query },
      },
      projects: {
        preset: 'active',
        activeViewId: null,
        viewMode: 'table',
        filter: { ...createDefaultProjectFilterState(), statuses: ['[[Blocked]]'] },
      },
    }

    const comment = serializeGraphStateComment(state)
    expect(comment).not.toContain('[[')
    expect(comment).not.toContain(']]')
    expect(comment.match(/-->/g)).toHaveLength(1)
    expect(comment.endsWith(' -->')).toBe(true)

    const parsed = parseGraphStateComment(comment)
    expect(parsed.found).toBe(true)
    expect(parsed.parsed).toMatchObject({
      labelColors: state.labelColors,
      savedViews: [
        {
          name: '[[Tasks]] --> Review',
          filter: { search: query, projects: ['[[Projects/(P-1) Core]]'] },
        },
      ],
      hubViewState: {
        tasks: { filter: { search: query } },
        projects: { filter: { statuses: ['[[Blocked]]'] } },
      },
    })
  })

  it('leaves structural brackets of nested arrays intact so the JSON stays valid', () => {
    const payload = { nested: [['a'], [['[[b]]', 'c]]']]], empty: [[]], '[[key]]': '-->' }
    const json = stringifyForHtmlComment(payload)
    expect(json).toContain('[["a"]')
    expect(json).toContain('"empty":[[]]')
    expect(json).not.toContain('-->')
    for (const literal of json.match(/"(?:\\.|[^"\\])*"/g) ?? []) {
      expect(literal).not.toMatch(/\[\[|\]\]/)
    }
    expect(JSON.parse(json)).toEqual(payload)
  })
})
