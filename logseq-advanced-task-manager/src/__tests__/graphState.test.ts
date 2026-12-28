import type { BlockEntity } from '@logseq/libs/dist/LSPlugin'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GraphStatePersistence, HUB_VIEW_WRITE_DEBOUNCE_MS } from '../data/graphState'
import { TaskManagerStore } from '../data/store'
import { stringifyForHtmlComment } from '../model/commentJson'
import {
  buildDeleteCleanupGraphStatePatch,
  createEmptyGraphState,
  extractAllGraphStatesFromBlocks,
  extractGraphStateFromBlocks,
  mergeGraphStateForWrite,
  mergeGraphStates,
  parseGraphStateComment,
  presetViewSortKey,
  projectViewSortKey,
  removeGraphStateFromBlockContent,
  replaceGraphStateInBlockContent,
  sanitizeGraphState,
  sanitizeNextEntityId,
  serializeGraphStateComment,
  taskViewSortKey,
} from '../model/graphState'
import {
  extractAllHubViewStatesFromBlocks,
  HUB_VIEW_STATE_LINE_RE,
  parseHubViewStateComment,
  removeHubViewStateFromBlockContent,
  replaceHubViewStateInBlockContent,
  serializeHubViewStateComment,
} from '../model/hubViewState'
import { createDefaultFilterState, createDefaultProjectFilterState } from '../model/query'
import type { HubViewState, Priority, StatusDefinition } from '../model/types'
import {
  createProjectSavedViewFromState,
  createSavedViewFromState,
  sanitizeHubViewState,
} from '../model/views'
import { DEFAULT_SETTINGS, getDefaultStatusName } from '../model/workflows'
import { createFakeLogseq, installFakeLogseq } from './helpers/logseqFake'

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
        viewMode: 'list',
        showSubtasks: true,
        showClosedSubtasks: false,
        filter: {
          ...createDefaultFilterState(DEFAULT_SETTINGS),
          sortBy: 'priority',
          sortDir: 'desc',
        },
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
        sortBy: 'name',
        sortDir: 'asc',
      },
      [projectViewSortKey('p-5')]: {
        sortBy: 'due',
        sortDir: 'desc',
      },
      [taskViewSortKey('t-9')]: {
        sortBy: 'custom',
        sortDir: 'desc',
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
      (extracted.parsed?.viewSorts as Record<string, { sortDir: string }>)[taskViewSortKey('t-9')]
    ).toEqual({ sortBy: 'custom', sortDir: 'desc' })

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

  it('keeps a persisted status order that differs from the defaults', () => {
    const state = createEmptyGraphState()
    const savedOrder = [
      'Backlog',
      'TODO',
      'In Progress',
      'In Review',
      'Canceled',
      'Duplicate',
      'Complete',
    ]
    state.taskStatuses = savedOrder.map(
      (name) => state.taskStatuses.find((s) => s.name === name)!
    )

    const { parsed } = extractGraphStateFromBlocks([
      { uuid: 'blk-state', content: serializeGraphStateComment(state) } as BlockEntity,
    ])
    expect(sanitizeGraphState(parsed).taskStatuses.map((s) => s.name)).toEqual(savedOrder)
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
      [presetViewSortKey('active')]: { sortBy: 'priority', sortDir: 'desc' },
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

  it('keeps hubViewState out of latm-state and round-trips it via latm-hub-view', () => {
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
    expect(comment).not.toContain('hubViewState')
    expect(comment).not.toContain('activePane')

    const parsed = parseGraphStateComment(comment)
    expect(parsed.found).toBe(true)
    expect(parsed.parsed).not.toHaveProperty('hubViewState')

    const hubComment = serializeHubViewStateComment(state.hubViewState)
    expect(hubComment.startsWith('<!-- latm-hub-view: {"v":1,')).toBe(true)
    const hubParsed = parseHubViewStateComment(hubComment)
    expect(hubParsed.found).toBe(true)
    expect(sanitizeHubViewState(hubParsed.parsed, 'project')).toEqual(state.hubViewState)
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
            projects: ['P-1'],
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
          filter: { search: query, projects: ['P-1'] },
        },
      ],
    })

    const hubComment = serializeHubViewStateComment(state.hubViewState)
    expect(hubComment).not.toContain('[[')
    expect(hubComment).not.toContain(']]')
    expect(hubComment.match(/-->/g)).toHaveLength(1)
    expect(hubComment.endsWith(' -->')).toBe(true)
    expect(parseHubViewStateComment(hubComment).parsed).toMatchObject({
      tasks: { filter: { search: query } },
      projects: { filter: { statuses: ['[[Blocked]]'] } },
    })
  })

  it('escapes [[ ]] and --> in latm-hub-view search queries and round-trips losslessly', () => {
    const hub = sanitizeHubViewState(
      { activePane: 'tasks', tasks: { filter: { search: '[[Foo]] --> bar' } } },
      'project'
    )!
    const comment = serializeHubViewStateComment(hub)
    expect(comment).not.toContain('[[')
    expect(comment).not.toContain(']]')
    expect(comment.match(/-->/g)).toHaveLength(1)
    expect(HUB_VIEW_STATE_LINE_RE.test(comment)).toBe(true)
    const parsed = parseHubViewStateComment(`Intro\n${comment}`)
    expect(parsed.found).toBe(true)
    expect(parsed.rawComment).toBe(comment)
    expect(sanitizeHubViewState(parsed.parsed, 'project')).toEqual(hub)
  })

  it('extracts, replaces, and removes latm-hub-view lines without touching latm-state lines', () => {
    const hubA = serializeHubViewStateComment(sanitizeHubViewState({ activePane: 'tasks' }, 'project')!)
    const hubB = serializeHubViewStateComment(sanitizeHubViewState({ activePane: 'projects' }, 'project')!)
    const stateComment = serializeGraphStateComment(createEmptyGraphState())
    const blocks = [
      { uuid: 's', content: stateComment },
      { uuid: 'h1', content: `note\n${hubA}` },
      { uuid: 'parent', content: 'Parent', children: [{ uuid: 'h2', content: hubB }] },
    ]
    const extracted = extractAllHubViewStatesFromBlocks(blocks)
    expect(extracted.matches.map((m) => m.blockUuid)).toEqual(['h1', 'h2'])
    expect(extracted.commentBlockUuids).toEqual(['h1', 'h2'])
    expect(extracted.totalCommentLines).toBe(2)
    expect(extractAllGraphStatesFromBlocks(blocks).matches.map((m) => m.blockUuid)).toEqual(['s'])

    const both = `${stateComment}\n${hubA}`
    expect(replaceHubViewStateInBlockContent(both, hubB)).toBe(`${stateComment}\n${hubB}`)
    expect(replaceHubViewStateInBlockContent('note', hubB)).toBe(`note\n${hubB}`)
    expect(removeHubViewStateFromBlockContent(both)).toBe(stateComment)
    expect(removeHubViewStateFromBlockContent(hubA)).toBe('')
    expect(replaceGraphStateInBlockContent(both, stateComment)).toBe(both)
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

describe('[[Tasks]] write isolation across graph switches and initial load', () => {
  let restore: (() => void) | null = null

  afterEach(() => {
    restore?.()
    restore = null
    vi.restoreAllMocks()
  })

  /** Lets the serialized write queue and the fake's async editor calls drain. */
  const flushWrites = () => new Promise((r) => setTimeout(r, 10))

  function stateWithLabelColors(labelColors: Record<string, string>) {
    const state = createEmptyGraphState()
    state.labelColors = labelColors
    return state
  }

  function deferred<T>() {
    let resolve!: (value: T) => void
    const promise = new Promise<T>((r) => {
      resolve = r
    })
    return { promise, resolve }
  }

  describe('GraphStatePersistence generation guard', () => {
    it('drops an in-flight write from generation N after reset() without creating [[Tasks]]', async () => {
      const fake = createFakeLogseq()
      restore = installFakeLogseq(fake)
      const gate = deferred<null>()
      fake.Editor.getPage.mockImplementationOnce(() => gate.promise)

      const persistence = new GraphStatePersistence()
      const staleState = stateWithLabelColors({ graphA: '#111111' })
      const write = persistence.writeToTasksPage(staleState)
      await Promise.resolve()

      persistence.reset() // graph switch while the write awaits getPage
      gate.resolve(null)
      await write

      expect(fake.Editor.createPage).not.toHaveBeenCalled()
      expect(fake.Editor.appendBlockInPage).not.toHaveBeenCalled()
      expect(fake.inspect.page('Tasks')).toBeNull()
      // Self-write suppression belongs to the new graph and is not re-armed by the stale write.
      expect(persistence.isSelfWrite(serializeGraphStateComment(staleState))).toBe(false)
    })

    it('drops queued writes from generation N after reset() while later writes still land', async () => {
      const fake = createFakeLogseq({ pages: [{ name: 'Tasks', blocks: ['User note'] }] })
      restore = installFakeLogseq(fake)
      const gate = deferred<BlockEntity[]>()
      const realTree = fake.Editor.getPageBlocksTree.getMockImplementation()!
      fake.Editor.getPageBlocksTree.mockImplementationOnce(async (ref) => {
        const tree = await realTree(ref)
        await gate.promise
        return tree
      })

      const persistence = new GraphStatePersistence()
      const inFlight = persistence.writeToTasksPage(stateWithLabelColors({ a1: '#111111' }))
      const queued = persistence.writeToTasksPage(stateWithLabelColors({ a2: '#222222' }))
      await Promise.resolve()

      persistence.reset()
      gate.resolve([])
      await Promise.all([inFlight, queued])

      expect(fake.Editor.updateBlock).not.toHaveBeenCalled()
      expect(fake.Editor.appendBlockInPage).not.toHaveBeenCalled()
      expect(fake.inspect.contents('Tasks')).toEqual(['User note'])

      const fresh = stateWithLabelColors({ b1: '#333333' })
      await persistence.writeToTasksPage(fresh)
      expect(fake.inspect.contents('Tasks')).toEqual([
        'User note',
        serializeGraphStateComment(fresh),
      ])
    })
  })

  describe('TaskManagerStore initial-load write gate', () => {
    const taskPage = { name: 'Tasks/(T-1) Alpha', blocks: ['status:: Todo'] }

    it('keeps pre-hydration updateGraphState in memory and lets existing [[Tasks]] metadata win', async () => {
      const diskComment = serializeGraphStateComment(stateWithLabelColors({ disk: '#111111' }))
      const fake = createFakeLogseq({
        pages: [taskPage, { name: 'Tasks', blocks: [`Intro\n${diskComment}`] }],
      })
      restore = installFakeLogseq(fake)

      const store = new TaskManagerStore()
      store.updateGraphState({ labelColors: { early: '#222222' } })
      expect(store.settings.labelColors).toEqual({ early: '#222222' })
      expect(store.hasSettledGraphState).toBe(false)
      expect(store.hasLoadedGraphStateFromPage).toBe(false)
      await flushWrites()
      expect(fake.Editor.getPage).not.toHaveBeenCalled()

      await store.hydrate()
      await flushWrites()
      expect(store.hasSettledGraphState).toBe(true)
      expect(store.settings.labelColors).toEqual({ disk: '#111111' })
      expect(fake.Editor.updateBlock).not.toHaveBeenCalled()
      expect(fake.Editor.appendBlockInPage).not.toHaveBeenCalled()
      expect(fake.inspect.contents('Tasks')).toEqual([`Intro\n${diskComment}`])

      store.updateGraphState({ labelColors: { disk: '#111111', later: '#333333' } })
      await flushWrites()
      const [content] = fake.inspect.contents('Tasks')
      expect(content.startsWith('Intro\n<!-- latm-state: ')).toBe(true)
      expect(content).toContain('"later":"#333333"')
    })

    it('DT-3: keeps a higher pre-settle ID counter when [[Tasks]] settles with a lower one, and persists it', async () => {
      const disk = { ...stateWithLabelColors({ disk: '#111111' }), nextTaskId: 3, nextProjectId: 7 }
      const fake = createFakeLogseq({
        pages: [taskPage, { name: 'Tasks', blocks: [serializeGraphStateComment(disk)] }],
      })
      restore = installFakeLogseq(fake)

      const store = new TaskManagerStore()
      // A create that ran before [[Tasks]] was read bumped the task counter (project lower).
      store.updateGraphState({ nextTaskId: 10, nextProjectId: 2 }, { persist: true })
      await store.hydrate()
      await flushWrites()

      expect(store.hasSettledGraphState).toBe(true)
      expect(store.settings.nextTaskId).toBe(10)
      expect(store.settings.nextProjectId).toBe(7) // disk higher: disk wins
      expect(store.settings.labelColors).toEqual({ disk: '#111111' }) // other fields: disk wins
      const [content] = fake.inspect.contents('Tasks')
      expect(content).toContain('"nextTaskId":10')
      expect(content).toContain('"nextProjectId":7')
      expect(content).toContain('"disk":"#111111"')
    })

    it('DT-3: does not rewrite [[Tasks]] when the disk ID counters are already ahead', async () => {
      const disk = { ...createEmptyGraphState(), nextTaskId: 12, nextProjectId: 4 }
      const diskComment = serializeGraphStateComment(disk)
      const fake = createFakeLogseq({ pages: [taskPage, { name: 'Tasks', blocks: [diskComment] }] })
      restore = installFakeLogseq(fake)

      const store = new TaskManagerStore()
      store.updateGraphState({ nextTaskId: 5 }, { persist: true })
      await store.hydrate()
      await flushWrites()

      expect(store.settings.nextTaskId).toBe(12)
      expect(store.settings.nextProjectId).toBe(4)
      expect(fake.Editor.updateBlock).not.toHaveBeenCalled()
      expect(fake.inspect.contents('Tasks')).toEqual([diskComment])
    })

    it('DT-3: keeps a pre-settle ID counter when a [[Tasks]] refresh is the first settle', async () => {
      const disk = { ...stateWithLabelColors({ disk: '#111111' }), nextTaskId: 3 }
      const fake = createFakeLogseq({
        pages: [taskPage, { name: 'Tasks', blocks: [serializeGraphStateComment(disk)] }],
      })
      restore = installFakeLogseq(fake)

      const store = new TaskManagerStore()
      store.updateGraphState({ nextTaskId: 10 }, { persist: true })
      // A DB.onChanged on [[Tasks]] arrives before the first hydration.
      await store.refreshGraphStateFromTasksPage()
      await flushWrites()

      expect(store.hasSettledGraphState).toBe(true)
      expect(store.settings.nextTaskId).toBe(10)
      expect(store.settings.labelColors).toEqual({ disk: '#111111' })
      expect(fake.inspect.contents('Tasks')[0]).toContain('"nextTaskId":10')
    })

    it('DT-3: an external [[Tasks]] refresh never lowers an in-memory ID counter', async () => {
      const disk = { ...createEmptyGraphState(), nextTaskId: 4 }
      const fake = createFakeLogseq({
        pages: [taskPage, { name: 'Tasks', blocks: [{ uuid: 'tasks-state', content: serializeGraphStateComment(disk) }] }],
      })
      restore = installFakeLogseq(fake)
      const store = new TaskManagerStore()
      await store.hydrate()
      store.updateGraphState({ nextTaskId: 9 }, { persist: true })
      await flushWrites()

      // Another device rewrites [[Tasks]] with a stale (lower) counter and a new label color.
      const external = { ...createEmptyGraphState(), nextTaskId: 6, labelColors: { ext: '#123456' } }
      await fake.Editor.updateBlock('tasks-state', serializeGraphStateComment(external))
      await store.refreshGraphStateFromTasksPage()
      await flushWrites()

      expect(store.settings.nextTaskId).toBe(9)
      expect(store.settings.labelColors).toEqual({ ext: '#123456' })
      expect(fake.inspect.contents('Tasks')[0]).toContain('"nextTaskId":9')
    })

    it('does not write after an error read, then flushes the pending change once [[Tasks]] is confirmed missing', async () => {
      const fake = createFakeLogseq({ pages: [taskPage] })
      restore = installFakeLogseq(fake)
      fake.Editor.getPage.mockRejectedValueOnce(new Error('db not ready'))
      vi.spyOn(console, 'warn').mockImplementation(() => {})

      const store = new TaskManagerStore()
      const first = await store.hydrate()
      expect(first.graphStateStatus).toBe('error')
      expect(store.hasSettledGraphState).toBe(false)

      store.updateGraphState({ labelColors: { early: '#222222' } })
      await flushWrites()
      expect(fake.Editor.createPage).not.toHaveBeenCalled()
      expect(fake.inspect.page('Tasks')).toBeNull()

      const second = await store.hydrate()
      await flushWrites()
      expect(second.graphStateStatus).toBe('no-page')
      expect(store.hasSettledGraphState).toBe(true)
      expect(store.hasLoadedGraphStateFromPage).toBe(true)
      const contents = fake.inspect.contents('Tasks')
      expect(contents).toHaveLength(1)
      expect(contents[0]).toContain('"early":"#222222"')
    })

    it('persists normally once [[Tasks]] is confirmed missing, and re-gates after resetForGraphChange()', async () => {
      const fake = createFakeLogseq({ pages: [taskPage] })
      restore = installFakeLogseq(fake)

      const store = new TaskManagerStore()
      const res = await store.hydrate()
      expect(res.graphStateStatus).toBe('no-page')
      expect(fake.inspect.page('Tasks')).toBeNull() // settling alone never writes

      store.updateGraphState({ labelColors: { mine: '#444444' } })
      await flushWrites()
      expect(fake.inspect.contents('Tasks')[0]).toContain('"mine":"#444444"')

      store.resetForGraphChange()
      expect(store.hasSettledGraphState).toBe(false)
      fake.Editor.updateBlock.mockClear()
      fake.Editor.appendBlockInPage.mockClear()
      store.updateGraphState({ labelColors: { other: '#555555' } })
      await flushWrites()
      expect(fake.Editor.updateBlock).not.toHaveBeenCalled()
      expect(fake.Editor.appendBlockInPage).not.toHaveBeenCalled()
      expect(fake.inspect.contents('Tasks')[0]).not.toContain('other')
    })
  })
})

describe('mergeGraphStateForWrite (3-way read-and-merge before writing [[Tasks]])', () => {
  function view(id: string, name: string, overrides: { priorities?: Priority[] } = {}) {
    return createSavedViewFromState(
      name,
      {
        preset: 'active',
        filter: { ...createDefaultFilterState(DEFAULT_SETTINGS), priorities: overrides.priorities ?? [] },
        showSubtasks: true,
      },
      [],
      id
    )
  }

  function projectView(id: string, name: string) {
    return createProjectSavedViewFromState(
      name,
      { preset: 'active', viewMode: 'list', filter: createDefaultProjectFilterState() },
      [],
      id
    )
  }

  function stateWith(patch: Partial<ReturnType<typeof createEmptyGraphState>>) {
    return { ...createEmptyGraphState(), ...patch }
  }

  const sortSpec = (sortBy: 'priority' | 'name' | 'due') => ({ sortBy, sortDir: 'asc' as const })

  it('returns local as is when disk still equals base (no external change)', () => {
    const base = stateWith({ savedViews: [view('v-a', 'A')], labelColors: { bug: '#f00' } })
    const local = stateWith({ savedViews: [], labelColors: { ui: '#00f' } })
    expect(mergeGraphStateForWrite(base, base, local)).toEqual(local)
  })

  it('preserves remote additions alongside local additions and updates', () => {
    const base = stateWith({
      savedViews: [view('v-a', 'A')],
      labelColors: { bug: '#ff0000' },
      viewSorts: { [presetViewSortKey('active')]: sortSpec('priority') },
    })
    const disk = stateWith({
      ...base,
      savedViews: [view('v-a', 'A'), view('v-b', 'B')],
      labelColors: { bug: '#ff0000', ops: '#00ff00' },
    })
    const local = stateWith({
      ...base,
      labelColors: { bug: '#ff0000', ui: '#0000ff' },
      viewSorts: { [presetViewSortKey('active')]: sortSpec('name') },
    })

    const merged = mergeGraphStateForWrite(base, disk, local)
    expect(merged.savedViews.map((v) => v.id)).toEqual(['v-a', 'v-b'])
    expect(merged.labelColors).toEqual({ bug: '#ff0000', ops: '#00ff00', ui: '#0000ff' })
    expect(merged.viewSorts[presetViewSortKey('active')].sortBy).toBe('name')
  })

  it('respects intentional local deletions (no resurrection)', () => {
    const base = stateWith({
      savedViews: [view('v-a', 'A')],
      projectSavedViews: [projectView('pv-a', 'PA')],
      labelColors: { bug: '#ff0000' },
      viewSorts: { [projectViewSortKey('P-1')]: sortSpec('due') },
    })
    // Disk also changed something unrelated, so the full 3-way path runs.
    const disk = stateWith({ ...base, labelColors: { bug: '#ff0000', ops: '#00ff00' } })
    const local = stateWith({ labelColors: {} })

    const merged = mergeGraphStateForWrite(base, disk, local)
    expect(merged.savedViews).toEqual([])
    expect(merged.projectSavedViews).toEqual([])
    expect(merged.viewSorts).toEqual({})
    expect(merged.labelColors).toEqual({ ops: '#00ff00' })
  })

  it('keeps a key deleted locally when disk changed it meanwhile', () => {
    const base = stateWith({ labelColors: { bug: '#ff0000' } })
    const disk = stateWith({ labelColors: { bug: '#123456' } })
    const local = stateWith({ labelColors: {} })
    expect(mergeGraphStateForWrite(base, disk, local).labelColors).toEqual({ bug: '#123456' })
  })

  it('merges concurrent edits to different views: local A, disk B', () => {
    const base = stateWith({ savedViews: [view('v-a', 'A'), view('v-b', 'B')] })
    const disk = stateWith({ savedViews: [view('v-a', 'A'), view('v-b', 'B', { priorities: ['High'] })] })
    const local = stateWith({ savedViews: [view('v-a', 'A renamed'), view('v-b', 'B')] })

    const merged = mergeGraphStateForWrite(base, disk, local)
    expect(merged.savedViews.map((v) => [v.id, v.name, v.filter.priorities])).toEqual([
      ['v-a', 'A renamed', []],
      ['v-b', 'B', ['High']],
    ])
  })

  it('keeps a local reorder when disk changed, with views added, edited and deleted on either side', () => {
    const base = stateWith({
      savedViews: [view('v-a', 'A'), view('v-b', 'B'), view('v-c', 'C'), view('v-d', 'D'), view('v-e', 'E')],
      projectSavedViews: [projectView('pv-a', 'PA'), projectView('pv-b', 'PB')],
    })
    // Disk: B edited, D deleted, Remote added.
    const disk = stateWith({
      ...base,
      savedViews: [
        view('v-a', 'A'),
        view('v-b', 'B', { priorities: ['High'] }),
        view('v-remote', 'Remote'),
        view('v-c', 'C'),
        view('v-e', 'E'),
      ],
    })
    // Local: C moved first, A renamed, E deleted, Local added.
    const local = stateWith({
      savedViews: [
        view('v-c', 'C'),
        view('v-a', 'A renamed'),
        view('v-b', 'B'),
        view('v-d', 'D'),
        view('v-local', 'Local'),
      ],
      projectSavedViews: [projectView('pv-b', 'PB'), projectView('pv-a', 'PA')],
    })

    const merged = mergeGraphStateForWrite(base, disk, local)
    expect(merged.savedViews.map((v) => [v.id, v.name, v.filter.priorities])).toEqual([
      ['v-c', 'C', []],
      ['v-a', 'A renamed', []],
      ['v-b', 'B', ['High']],
      ['v-local', 'Local', []],
      ['v-remote', 'Remote', []],
    ])
    expect(merged.projectSavedViews.map((v) => v.id)).toEqual(['pv-b', 'pv-a'])
  })

  it('takes an external reorder when the views were not reordered locally', () => {
    const base = stateWith({ savedViews: [view('v-a', 'A'), view('v-b', 'B')] })
    const disk = stateWith({ savedViews: [view('v-b', 'B'), view('v-a', 'A')] })
    const local = stateWith({ savedViews: [view('v-a', 'A renamed'), view('v-b', 'B')] })
    const merged = mergeGraphStateForWrite(base, disk, local)
    expect(merged.savedViews.map((v) => v.name)).toEqual(['B', 'A renamed'])
  })

  it('drops an externally added view whose name collides with a locally added one, and honors remote deletes', () => {
    const base = stateWith({ savedViews: [view('v-a', 'A'), view('v-gone', 'Gone')] })
    const disk = stateWith({ savedViews: [view('v-a', 'A'), view('v-remote', 'sprint')] })
    const local = stateWith({ savedViews: [view('v-a', 'A'), view('v-gone', 'Gone'), view('v-local', 'Sprint')] })

    const merged = mergeGraphStateForWrite(base, disk, local)
    expect(merged.savedViews.map((v) => v.id)).toEqual(['v-a', 'v-local'])
  })

  it('takes whole-value fields from disk unless changed locally', () => {
    const custom: StatusDefinition[] = [
      ...createEmptyGraphState().taskStatuses,
      { name: 'Review', category: 'started', group: 'active', icon: 'eye', color: '#888888' },
    ]
    const base = createEmptyGraphState()
    const disk = stateWith({ taskStatuses: custom })
    expect(mergeGraphStateForWrite(base, disk, base).taskStatuses.map((s) => s.name)).toContain('Review')

    const localStatuses = createEmptyGraphState().taskStatuses.slice(0, 3)
    const local = stateWith({ taskStatuses: localStatuses })
    expect(mergeGraphStateForWrite(base, disk, local).taskStatuses.map((s) => s.name)).toEqual(
      localStatuses.map((s) => s.name)
    )
  })

  it('unions conservatively with a null base, letting local win conflicts', () => {
    const disk = stateWith({ savedViews: [view('v-b', 'B')], labelColors: { ops: '#00ff00', bug: '#111111' } })
    const local = stateWith({ savedViews: [view('v-a', 'A')], labelColors: { bug: '#ff0000' } })

    const merged = mergeGraphStateForWrite(null, disk, local)
    expect(merged.savedViews.map((v) => v.id)).toEqual(['v-a', 'v-b'])
    expect(merged.labelColors).toEqual({ bug: '#ff0000', ops: '#00ff00' })
  })
})

describe('GraphStatePersistence read-before-write (end to end)', () => {
  let restore: (() => void) | null = null

  afterEach(() => {
    restore?.()
    restore = null
    vi.restoreAllMocks()
  })

  const flushWrites = () => new Promise((r) => setTimeout(r, 10))

  it('keeps an externally synced saved view when a local label color is written, and adopts it in memory', async () => {
    const viewA = createSavedViewFromState(
      'A',
      { preset: 'active', filter: createDefaultFilterState(DEFAULT_SETTINGS), showSubtasks: true },
      [],
      'v-a'
    )
    const viewB = createSavedViewFromState(
      'Synced B',
      { preset: 'backlog', filter: createDefaultFilterState(DEFAULT_SETTINGS), showSubtasks: true },
      [viewA],
      'v-b'
    )
    const initial = { ...createEmptyGraphState(), savedViews: [viewA] }
    const fake = createFakeLogseq({
      pages: [
        { name: 'Tasks/(T-1) Alpha', blocks: ['status:: Todo'] },
        { name: 'Tasks', blocks: [{ uuid: 'tasks-state', content: serializeGraphStateComment(initial) }] },
      ],
    })
    restore = installFakeLogseq(fake)

    const store = new TaskManagerStore()
    await store.hydrate()
    expect(store.settings.savedViews.map((v) => v.id)).toEqual(['v-a'])

    // Another machine syncs a new saved view into pages/Tasks.md; DB.onChanged has not run yet.
    await fake.Editor.updateBlock(
      'tasks-state',
      serializeGraphStateComment({ ...initial, savedViews: [viewA, viewB] })
    )
    fake.Editor.updateBlock.mockClear()
    const listener = vi.fn()
    store.subscribe(listener)

    store.updateGraphState({ labelColors: { newLabel: '#aabbcc' } })
    await flushWrites()

    const [content] = fake.inspect.contents('Tasks')
    const parsed = parseGraphStateComment(content)
    expect(parsed.found).toBe(true)
    expect((parsed.parsed?.savedViews as Array<{ id: string }>).map((v) => v.id)).toEqual(['v-a', 'v-b'])
    expect(parsed.parsed?.labelColors).toEqual({ newLabel: '#aabbcc' })
    expect(fake.Editor.updateBlock).toHaveBeenCalledTimes(1)

    // onMerged: the synced view shows up in memory without a second write.
    expect(store.settings.savedViews.map((v) => v.id)).toEqual(['v-a', 'v-b'])
    expect(store.settings.labelColors).toEqual({ newLabel: '#aabbcc' })
    expect(listener).toHaveBeenCalledTimes(2) // updateGraphState + adopted merge
    await flushWrites()
    expect(fake.Editor.updateBlock).toHaveBeenCalledTimes(1)
  })

  it('does not resurrect a saved view deleted locally after reading [[Tasks]]', async () => {
    const viewA = createSavedViewFromState(
      'A',
      { preset: 'active', filter: createDefaultFilterState(DEFAULT_SETTINGS), showSubtasks: true },
      [],
      'v-a'
    )
    const initial = { ...createEmptyGraphState(), savedViews: [viewA] }
    const fake = createFakeLogseq({
      pages: [
        { name: 'Tasks/(T-1) Alpha', blocks: ['status:: Todo'] },
        { name: 'Tasks', blocks: [{ uuid: 'tasks-state', content: serializeGraphStateComment(initial) }] },
      ],
    })
    restore = installFakeLogseq(fake)

    const store = new TaskManagerStore()
    await store.hydrate()
    store.updateGraphState({ savedViews: [] })
    await flushWrites()

    const parsed = parseGraphStateComment(fake.inspect.contents('Tasks')[0])
    expect(parsed.parsed?.savedViews).toEqual([])
    expect(store.settings.savedViews).toEqual([])
  })

  it('rebases a newer pending local edit onto merged external changes', async () => {
    const initial = createEmptyGraphState()
    const fake = createFakeLogseq({
      pages: [
        { name: 'Tasks/(T-1) Alpha', blocks: ['status:: Todo'] },
        { name: 'Tasks', blocks: [{ uuid: 'tasks-state', content: serializeGraphStateComment(initial) }] },
      ],
    })
    restore = installFakeLogseq(fake)

    const store = new TaskManagerStore()
    await store.hydrate()
    await fake.Editor.updateBlock(
      'tasks-state',
      serializeGraphStateComment({ ...initial, labelColors: { remote: '#111111' } })
    )

    // Two quick local edits: the second is queued behind the first write.
    store.updateGraphState({ labelColors: { first: '#222222' } })
    store.updateGraphState({ labelColors: { first: '#222222', second: '#333333' } })
    await flushWrites()

    const expected = { remote: '#111111', first: '#222222', second: '#333333' }
    const parsed = parseGraphStateComment(fake.inspect.contents('Tasks')[0])
    expect(parsed.parsed?.labelColors).toEqual(expected)
    expect(store.settings.labelColors).toEqual(expected)
  })

  describe('back-to-back queued writes: add then delete', () => {
    const viewOf = (name: string, id: string) =>
      createSavedViewFromState(
        name,
        { preset: 'active', filter: createDefaultFilterState(DEFAULT_SETTINGS), showSubtasks: true },
        [],
        id
      )

    async function setupStore() {
      const initial = createEmptyGraphState()
      const fake = createFakeLogseq({
        pages: [
          { name: 'Tasks/(T-1) Alpha', blocks: ['status:: Todo'] },
          { name: 'Tasks', blocks: [{ uuid: 'tasks-state', content: serializeGraphStateComment(initial) }] },
        ],
      })
      restore = installFakeLogseq(fake)
      const store = new TaskManagerStore()
      await store.hydrate()
      const diskState = () => parseGraphStateComment(fake.inspect.contents('Tasks')[0]).parsed
      return { initial, fake, store, diskState }
    }

    it('does not resurrect a viewSorts key deleted while the write that added it was pending', async () => {
      const { initial, fake, store, diskState } = await setupStore()
      // Another machine syncs a saved view in: the first write merges it in, and the
      // second (queued behind it) must still keep it rather than read it as deleted.
      await fake.Editor.updateBlock(
        'tasks-state',
        serializeGraphStateComment({ ...initial, savedViews: [viewOf('Synced', 'v-remote')] })
      )
      const key = taskViewSortKey('T-5')
      store.updateGraphState({ viewSorts: { [key]: { sortBy: 'priority', sortDir: 'asc' } } })
      store.updateGraphState({ viewSorts: {} })
      await flushWrites()

      expect(diskState()?.viewSorts).toEqual({})
      expect((diskState()?.savedViews as Array<{ id: string }>).map((v) => v.id)).toEqual(['v-remote'])
      expect(store.settings.viewSorts).toEqual({})
      expect(store.settings.savedViews.map((v) => v.id)).toEqual(['v-remote'])
    })

    it('does not resurrect a saved view deleted while the write that created it was pending', async () => {
      const { store, diskState } = await setupStore()
      store.updateGraphState({ savedViews: [viewOf('Quick', 'v-quick')] })
      store.updateGraphState({ savedViews: [] })
      await flushWrites()

      expect(diskState()?.savedViews).toEqual([])
      expect(store.settings.savedViews).toEqual([])
    })

    it('uses the latest landed write as base across three queued writes when one fails', async () => {
      const { fake, store, diskState } = await setupStore()
      const real = fake.Editor.updateBlock.getMockImplementation()!
      let calls = 0
      fake.Editor.updateBlock.mockImplementation(async (...args) => {
        calls++
        if (calls === 2) throw new Error('write failed')
        return real(...args)
      })
      vi.spyOn(console, 'warn').mockImplementation(() => {})

      store.updateGraphState({ savedViews: [viewOf('One', 'v-1')] }) // lands
      store.updateGraphState({ savedViews: [viewOf('One', 'v-1'), viewOf('Two', 'v-2')] }) // fails
      store.updateGraphState({ savedViews: [viewOf('Two', 'v-2')] }) // drops v-1, keeps v-2
      await flushWrites()

      expect((diskState()?.savedViews as Array<{ id: string }>).map((v) => v.id)).toEqual(['v-2'])
    })
  })
})

describe('separate debounced latm-hub-view block on [[Tasks]] (S3.3)', () => {
  let restore: (() => void) | null = null

  afterEach(() => {
    vi.useRealTimers()
    restore?.()
    restore = null
    vi.restoreAllMocks()
  })

  const taskPage = { name: 'Tasks/(T-1) Alpha', blocks: ['status:: Todo'] }

  function hub(activePane: HubViewState['activePane'], viewMode: 'list' | 'table' = 'list'): HubViewState {
    return sanitizeHubViewState({ activePane, tasks: { viewMode } }, 'project')!
  }

  /** A hydrated store on a graph whose [[Tasks]] has a `latm-state` block (uuid `tasks-state`). */
  async function setup(extraTasksBlocks: Array<{ uuid: string; content: string }> = []) {
    const fake = createFakeLogseq({
      pages: [
        taskPage,
        {
          name: 'Tasks',
          blocks: [
            { uuid: 'tasks-state', content: serializeGraphStateComment(createEmptyGraphState()) },
            ...extraTasksBlocks,
          ],
        },
      ],
    })
    restore = installFakeLogseq(fake)
    const store = new TaskManagerStore()
    await store.hydrate()
    fake.Editor.updateBlock.mockClear()
    fake.Editor.appendBlockInPage.mockClear()
    return { fake, store }
  }

  it('coalesces 5 rapid hubViewState updates into 1 latm-hub-view write and 0 latm-state writes', async () => {
    const { fake, store } = await setup()
    vi.useFakeTimers()
    const panes: Array<HubViewState['activePane']> = ['projects', 'tasks', 'projects', 'tasks', 'projects']
    for (const [i, pane] of panes.entries()) {
      store.updateGraphState({ hubViewState: hub(pane, i % 2 ? 'table' : 'list') }, { notify: false })
      await vi.advanceTimersByTimeAsync(20)
    }
    expect(fake.Editor.appendBlockInPage).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(HUB_VIEW_WRITE_DEBOUNCE_MS)

    expect(fake.Editor.updateBlock).not.toHaveBeenCalled() // latm-state untouched
    expect(fake.Editor.appendBlockInPage).toHaveBeenCalledTimes(1)
    const contents = fake.inspect.contents('Tasks')
    expect(contents).toHaveLength(2)
    expect(contents[0]).toBe(serializeGraphStateComment(createEmptyGraphState()))
    expect(contents[1]).toBe(serializeHubViewStateComment(hub('projects', 'list')))
  })

  it('keeps latm-state and latm-hub-view in distinct blocks, each updated only by its own changes', async () => {
    const { fake, store } = await setup()
    store.updateGraphState({ hubViewState: hub('projects') })
    await store.flushPendingWrites()
    const [stateBlock, hubBlock] = fake.inspect.blocks('Tasks')
    expect(stateBlock.uuid).toBe('tasks-state')
    expect(hubBlock.content).toBe(serializeHubViewStateComment(hub('projects')))

    fake.Editor.updateBlock.mockClear()
    fake.Editor.appendBlockInPage.mockClear()
    store.updateGraphState({ labelColors: { ui: '#0000ff' } })
    await store.flushPendingWrites()
    expect(fake.Editor.updateBlock).toHaveBeenCalledTimes(1)
    expect(fake.Editor.updateBlock.mock.calls[0][0]).toBe('tasks-state')
    expect(fake.Editor.appendBlockInPage).not.toHaveBeenCalled()

    fake.Editor.updateBlock.mockClear()
    store.updateGraphState({ hubViewState: hub('tasks', 'table') })
    await store.flushPendingWrites()
    expect(fake.Editor.updateBlock).toHaveBeenCalledTimes(1)
    expect(fake.Editor.updateBlock.mock.calls[0][0]).toBe(hubBlock.uuid)

    const contents = fake.inspect.contents('Tasks')
    expect(contents).toHaveLength(2)
    expect(parseGraphStateComment(contents[0]).parsed).toMatchObject({ labelColors: { ui: '#0000ff' } })
    expect(contents[0]).not.toContain('hubViewState')
    expect(contents[1]).toBe(serializeHubViewStateComment(hub('tasks', 'table')))
    expect(store.settings.hubViewState).toEqual(hub('tasks', 'table'))
  })

  it('treats its own latm-hub-view write as a self-write on refresh (no notify)', async () => {
    const { store } = await setup()
    store.updateGraphState({ hubViewState: hub('projects') }, { notify: false })
    await store.flushPendingWrites()
    const listener = vi.fn()
    store.subscribe(listener)

    expect(await store.refreshGraphStateFromTasksPage()).toBe(false)
    expect(listener).not.toHaveBeenCalled()
  })

  it('adopts an externally synced latm-hub-view change on refresh', async () => {
    const { fake, store } = await setup([
      { uuid: 'tasks-hub', content: serializeHubViewStateComment(hub('tasks')) },
    ])
    expect(store.settings.hubViewState).toEqual(hub('tasks'))
    await fake.Editor.updateBlock('tasks-hub', serializeHubViewStateComment(hub('projects', 'table')))
    const listener = vi.fn()
    store.subscribe(listener)

    expect(await store.refreshGraphStateFromTasksPage()).toBe(true)
    expect(store.settings.hubViewState).toEqual(hub('projects', 'table'))
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('keeps the in-memory Hub view over [[Tasks]] while its debounced write is pending', async () => {
    const { store } = await setup([
      { uuid: 'tasks-hub', content: serializeHubViewStateComment(hub('tasks')) },
    ])
    vi.useFakeTimers()
    store.updateGraphState({ hubViewState: hub('projects') }, { notify: false })
    await store.refreshGraphStateFromTasksPage()
    expect(store.settings.hubViewState).toEqual(hub('projects'))
    await store.flushPendingWrites()
  })

  it('reads the Hub view only from latm-hub-view, and reads a hub-view-only page as found', async () => {
    const stateWithHub = `<!-- latm-state: ${stringifyForHtmlComment({
      v: 1,
      ...createEmptyGraphState(),
      hubViewState: hub('tasks'),
    })} -->`
    const fake = createFakeLogseq({ pages: [{ name: 'Tasks', blocks: [stateWithHub] }] })
    restore = installFakeLogseq(fake)
    const stateOnly = await new GraphStatePersistence().readFromTasksPage()
    expect(stateOnly.found).toBe(true)
    expect(stateOnly.state?.hubViewState).toBeUndefined()

    const fakeHubOnly = createFakeLogseq({
      pages: [{ name: 'Tasks', blocks: [serializeHubViewStateComment(hub('projects'))] }],
    })
    restore()
    restore = installFakeLogseq(fakeHubOnly)
    const hubOnly = await new GraphStatePersistence().readFromTasksPage()
    expect(hubOnly.found).toBe(true)
    expect(hubOnly.rawComment).toBeNull()
    expect(hubOnly.state).toEqual({ ...createEmptyGraphState(), hubViewState: hub('projects') })
  })

  it('consolidates duplicate latm-hub-view blocks into the first on write', async () => {
    const { fake, store } = await setup([
      { uuid: 'hub-1', content: serializeHubViewStateComment(hub('tasks')) },
      { uuid: 'hub-2', content: serializeHubViewStateComment(hub('projects')) },
    ])
    store.updateGraphState({ hubViewState: hub('projects', 'table') }, { notify: false })
    await store.flushPendingWrites()
    expect(fake.inspect.contents('Tasks')).toEqual([
      serializeGraphStateComment(createEmptyGraphState()),
      serializeHubViewStateComment(hub('projects', 'table')),
    ])
  })
})

describe('S3.2 monotonic ID counters (nextTaskId / nextProjectId)', () => {
  const parseState = (comment: string) => sanitizeGraphState(parseGraphStateComment(comment).parsed)

  it('sanitizes counters to floored positive integers', () => {
    expect(sanitizeNextEntityId(7)).toBe(7)
    expect(sanitizeNextEntityId(7.9)).toBe(7)
    expect(sanitizeNextEntityId(1)).toBe(1)
    for (const bad of [0, -1, 0.5, Number.NaN, Number.POSITIVE_INFINITY, '5', null, undefined, {}]) {
      expect(sanitizeNextEntityId(bad)).toBeUndefined()
    }
  })

  it('round-trips counters through the latm-state comment and drops invalid values', () => {
    const state = { ...createEmptyGraphState(), nextTaskId: 16, nextProjectId: 4 }
    const comment = serializeGraphStateComment(state)
    expect(comment).toContain('"nextTaskId":16')
    expect(comment).toContain('"nextProjectId":4')
    const parsed = parseState(comment)
    expect(parsed.nextTaskId).toBe(16)
    expect(parsed.nextProjectId).toBe(4)

    for (const bad of [0, -1, 'NaN', '12', null]) {
      const raw = `<!-- latm-state: ${JSON.stringify({ v: 1, nextTaskId: bad, nextProjectId: bad })} -->`
      const clean = parseState(raw)
      expect(clean).not.toHaveProperty('nextTaskId')
      expect(clean).not.toHaveProperty('nextProjectId')
      expect(serializeGraphStateComment(clean)).not.toContain('next')
    }
    // Absent counters are omitted, not serialized as null/1.
    expect(serializeGraphStateComment(createEmptyGraphState())).not.toContain('next')
  })

  it('mergeGraphStates keeps the max counter across duplicate blocks', () => {
    const a = { ...createEmptyGraphState(), nextTaskId: 10 }
    const b = { ...createEmptyGraphState(), nextTaskId: 4, nextProjectId: 3 }
    const merged = mergeGraphStates([a, b])
    expect(merged.nextTaskId).toBe(10)
    expect(merged.nextProjectId).toBe(3)
    expect(mergeGraphStates([b, a]).nextTaskId).toBe(10)
  })

  it('mergeGraphStateForWrite never moves a counter backward (all base/disk/local cases)', () => {
    const base = { ...createEmptyGraphState(), nextTaskId: 5, nextProjectId: 2 }
    // No external change: local as is, but still never below disk.
    expect(mergeGraphStateForWrite(base, base, { ...base, nextTaskId: 6 }).nextTaskId).toBe(6)
    // Disk advanced past local (another machine created tasks): disk wins.
    const disk = { ...base, nextTaskId: 9, labelColors: { ops: '#111111' } }
    const local = { ...base, nextTaskId: 7, nextProjectId: 3 }
    const merged = mergeGraphStateForWrite(base, disk, local)
    expect(merged.nextTaskId).toBe(9)
    expect(merged.nextProjectId).toBe(3)
    // Local ahead of disk: local wins; base is ignored even when it is higher.
    expect(mergeGraphStateForWrite({ ...base, nextTaskId: 50 }, disk, { ...local, nextTaskId: 12 }).nextTaskId).toBe(12)
    // Cold base.
    expect(mergeGraphStateForWrite(null, disk, local).nextTaskId).toBe(9)
    // Counter only on one side survives.
    const noCounters = createEmptyGraphState()
    expect(mergeGraphStateForWrite(noCounters, { ...noCounters, labelColors: { a: '#000000' } }, local).nextProjectId).toBe(3)
  })
})

describe('S3.2 buildDeleteCleanupGraphStatePatch', () => {
  function stateWithRefs() {
    const state = createEmptyGraphState()
    const filterState = { ...createDefaultFilterState(DEFAULT_SETTINGS), projects: ['P-2', 'P-3'] }
    const view = createSavedViewFromState(
      'Mine',
      { preset: 'active', filter: filterState, showSubtasks: true, viewMode: 'list' },
      []
    )
    state.savedViews = [view]
    state.viewSorts = {
      [presetViewSortKey('active')]: { sortBy: 'priority', sortDir: 'asc' },
      [taskViewSortKey('T-5')]: { sortBy: 'name', sortDir: 'asc' },
      [taskViewSortKey('T-9')]: { sortBy: 'due', sortDir: 'desc' },
      [projectViewSortKey('P-2')]: { sortBy: 'name', sortDir: 'desc' },
      [projectViewSortKey('P-3')]: { sortBy: 'id', sortDir: 'asc' },
    }
    return state
  }

  it('drops a deleted task\'s own viewSorts key and floors nextTaskId', () => {
    const state = stateWithRefs()
    const { changed, patch } = buildDeleteCleanupGraphStatePatch(state, {
      entityType: 'task',
      ticketId: 't-5',
      numericId: 5,
    })
    expect(changed).toBe(true)
    expect(patch.nextTaskId).toBe(6)
    expect(patch).not.toHaveProperty('nextProjectId')
    expect(patch.viewSorts).not.toHaveProperty(taskViewSortKey('T-5'))
    expect(patch.viewSorts?.[presetViewSortKey('active')]).toEqual(state.viewSorts[presetViewSortKey('active')])
    expect(patch.viewSorts?.[taskViewSortKey('T-9')]).toEqual(state.viewSorts[taskViewSortKey('T-9')])
    expect(patch).not.toHaveProperty('savedViews')
    // Input untouched.
    expect(state.viewSorts).toHaveProperty(taskViewSortKey('T-5'))
  })

  it('prunes a deleted project from its viewSorts key and project filters (by ticket ID)', () => {
    const state = stateWithRefs()
    state.savedViews[0].filter.projects = ['P-2', 'P-3']
    state.hubViewState = {
      activePane: 'tasks',
      tasks: {
        preset: 'active',
        activeViewId: null,
        viewMode: 'list',
        showSubtasks: true,
        showClosedSubtasks: false,
        filter: { ...createDefaultFilterState(DEFAULT_SETTINGS), projects: ['p-2', '__unassigned__'] },
      },
      projects: {
        preset: 'active',
        activeViewId: null,
        viewMode: 'list',
        filter: createDefaultProjectFilterState(),
      },
    }
    const { changed, patch } = buildDeleteCleanupGraphStatePatch(state, {
      entityType: 'project',
      ticketId: 'P-2',
      numericId: 2,
    })
    expect(changed).toBe(true)
    expect(patch.nextProjectId).toBe(3)
    expect(patch).not.toHaveProperty('nextTaskId')
    expect(Object.keys(patch.viewSorts ?? {}).sort()).toEqual(
      Object.keys(state.viewSorts).filter((k) => k !== projectViewSortKey('P-2')).sort()
    )
    expect(patch.savedViews?.[0].filter.projects).toEqual(['P-3'])
    expect(patch.hubViewState?.tasks.filter.projects).toEqual(['__unassigned__'])
  })

  it('reports no change when nothing references the entity and the counter is already ahead', () => {
    const state = { ...stateWithRefs(), nextTaskId: 40 }
    const res = buildDeleteCleanupGraphStatePatch(state, {
      entityType: 'task',
      ticketId: 'T-30',
      numericId: 30,
    })
    expect(res).toEqual({ changed: false, patch: {} })
  })

  it('omits hubViewState from the patch when absent', () => {
    const { patch } = buildDeleteCleanupGraphStatePatch(stateWithRefs(), {
      entityType: 'project',
      ticketId: 'P-3',
      numericId: 3,
    })
    expect(patch).not.toHaveProperty('hubViewState')
    expect(patch.nextProjectId).toBe(4)
  })
})

describe('GraphStatePersistence uuid-less [[Tasks]] (M-18)', () => {
  let restore: (() => void) | null = null

  afterEach(() => {
    restore?.()
    restore = null
    vi.restoreAllMocks()
  })

  it('M-18: appends latm-state and latm-hub-view to a uuid-less [[Tasks]] with a prose Block 1', async () => {
    const fake = createFakeLogseq({
      pages: [{ name: 'Tasks', noUuid: true, blocks: ['Notes about my tasks'] }],
    })
    restore = installFakeLogseq(fake)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const persistence = new GraphStatePersistence()

    const written = await persistence.writeToTasksPage({
      ...createEmptyGraphState(),
      labelColors: { urgent: '#ef4444' },
    })
    expect(written).not.toBeNull()
    persistence.scheduleHubViewWrite(sanitizeHubViewState({ activeTab: 'projects' }, 'project')!, 'project', 0)
    await persistence.flushPendingHubViewWrite()

    const contents = fake.inspect.contents('Tasks')
    expect(contents[0]).toBe('Notes about my tasks')
    expect(contents.some((c) => c.includes('latm-state:'))).toBe(true)
    expect(contents.some((c) => c.includes('latm-hub-view:'))).toBe(true)
    expect(fake.Editor.appendBlockInPage.mock.calls.every(([ref]) => ref === 'Tasks')).toBe(true)
    expect(warn).not.toHaveBeenCalled()
  })
})
