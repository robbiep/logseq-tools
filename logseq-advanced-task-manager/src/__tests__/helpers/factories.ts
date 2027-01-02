/**
 * Typed test factories for entity records, the data layer (store / mutations / todo sync), and a
 * complete `UiContext`.
 *
 * The data-layer factories wrap REAL `TaskManagerStore`, `EntityMutations`, and `TodoSyncManager`
 * instances (so they always satisfy the production types without casts) and turn every public
 * method into a Vitest spy:
 * - Store: pure in-memory methods call through to the real implementation; anything that would
 *   talk to Logseq (`hydrate`, `refreshPages`, `refreshUserConfigs`,
 *   `refreshGraphStateFromTasksPage`, and `updateGraphState`'s `[[Tasks]]` persistence) is a
 *   no-op unless `io: 'logseq'` is passed (pair that with `installFakeLogseq`).
 * - Mutations / todo sync: Logseq-writing methods are stubbed with inert, correctly-shaped
 *   results and never mutate the store; pure helpers call through.
 *
 * Read spy state with `vi.mocked(store.getTask)`; override per test with the `overrides`
 * argument or `vi.mocked(...).mockImplementation(...)`.
 */
import { vi } from 'vitest'
import { EntityMutations } from '../../data/mutations'
import { type HydrateResult, TaskManagerStore } from '../../data/store'
import { TodoSyncManager } from '../../data/todoSync'
import { formatEntityPageMarkdown } from '../../model/markdownExport'
import { formatEntityPageName, formatTicketId, parseEntityPageName } from '../../model/naming'
import type { StatusTransition } from '../../model/statusHistory'
import type {
  EntityRecord,
  EntityType,
  GraphState,
  PluginSettings,
  ProjectRecord,
  TaskRecord,
} from '../../model/types'
import { DEFAULT_SETTINGS, getDefaultStatusName } from '../../model/workflows'
import type { UiContext } from '../../ui/context'

// ---------------------------------------------------------------------------
// Entity records
// ---------------------------------------------------------------------------

/**
 * Builds a `TaskRecord`. `originalName`/`lowerName`/`ticketId` are derived from `numericId`
 * (default 1) and `title` unless overridden; `status` defaults to the default task status.
 */
export function createTaskRecord(overrides: Partial<TaskRecord> = {}): TaskRecord {
  const numericId = overrides.numericId ?? 1
  const title = overrides.title ?? `Task ${numericId}`
  const originalName = overrides.originalName ?? formatEntityPageName('task', numericId, title)
  return {
    entityType: 'task',
    originalName,
    lowerName: originalName.toLowerCase(),
    ticketId: formatTicketId('task', numericId),
    numericId,
    title,
    status: getDefaultStatusName('task', DEFAULT_SETTINGS),
    project: null,
    priority: null,
    scheduled: null,
    due: null,
    parentTask: null,
    labels: [],
    order: null,
    rawBlock1Content: null,
    hasPropertiesBlock: true,
    statusHistory: [],
    propsExpanded: false,
    tasksExpanded: false,
    customProperties: {},
    commentCount: 0,
    commentsBlockUuid: null,
    ...overrides,
  }
}

/** Builds a `ProjectRecord`; same derivation rules as `createTaskRecord`. */
export function createProjectRecord(overrides: Partial<ProjectRecord> = {}): ProjectRecord {
  const numericId = overrides.numericId ?? 1
  const title = overrides.title ?? `Project ${numericId}`
  const originalName = overrides.originalName ?? formatEntityPageName('project', numericId, title)
  return {
    entityType: 'project',
    originalName,
    lowerName: originalName.toLowerCase(),
    ticketId: formatTicketId('project', numericId),
    numericId,
    title,
    status: getDefaultStatusName('project', DEFAULT_SETTINGS),
    priority: null,
    startDate: null,
    targetDate: null,
    labels: [],
    order: null,
    rawBlock1Content: null,
    hasPropertiesBlock: true,
    statusHistory: [],
    propsExpanded: false,
    tasksExpanded: false,
    customProperties: {},
    commentCount: 0,
    commentsBlockUuid: null,
    ...overrides,
  }
}

// ---------------------------------------------------------------------------
// Spy plumbing
// ---------------------------------------------------------------------------

type AnyFn = (...args: never[]) => unknown
type MethodKeys<T> = { [K in keyof T]: T[K] extends AnyFn ? K : never }[keyof T]
type MethodOverrides<T> = { [K in MethodKeys<T>]?: T[K] }

/** Spies on `target[name]`, optionally replacing its implementation. */
function spyMethod(target: object, name: string, impl?: unknown): void {
  const spy = vi.spyOn(target as Record<string, AnyFn>, name)
  if (impl !== undefined) spy.mockImplementation(impl as AnyFn)
}

function spyAll<T extends object>(
  target: T,
  defaults: MethodOverrides<T>,
  passThrough: ReadonlyArray<MethodKeys<T>>,
  overrides: MethodOverrides<T>
): void {
  const names = new Set<MethodKeys<T>>([
    ...passThrough,
    ...(Object.keys(defaults) as Array<MethodKeys<T>>),
    ...(Object.keys(overrides) as Array<MethodKeys<T>>),
  ])
  for (const name of names) spyMethod(target, String(name), overrides[name] ?? defaults[name])
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

const GRAPH_STATE_KEYS = [
  'taskStatuses',
  'projectStatuses',
  'labelColors',
  'savedViews',
  'projectSavedViews',
  'viewSorts',
  'hubViewState',
  'customProperties',
] as const satisfies ReadonlyArray<keyof GraphState>

export interface MockStoreSeed {
  tasks?: TaskRecord[]
  projects?: ProjectRecord[]
  /**
   * Settings to apply. Machine-local keys go through `updateSettings`; graph-scoped keys
   * (statuses, label colors, saved views, sorts, hub view state) through `updateGraphState`
   * without persisting — mirroring how the real store splits them.
   */
  settings?: Partial<PluginSettings>
  dateFormat?: string
  startOfWeek?: number
  /** Initial `store.version` (applied after seeding). */
  version?: number
  /**
   * Status history assigned to the seeded records' `statusHistory`, keyed by ticket ID.
   */
  statusHistory?: Record<string, StatusTransition[]>
  /** `'stub'` (default): no Logseq I/O. `'logseq'`: every method calls through. */
  io?: 'stub' | 'logseq'
}

export type StoreMethodOverrides = MethodOverrides<TaskManagerStore>

const STORE_PASS_THROUGH = [
  'subscribe',
  'notify',
  'updateSettings',
  'getGraphState',
  'getEntityByPageName',
  'getTask',
  'getProject',
  'getAllTasks',
  'getAllProjects',
  'getAllEntityPageNames',
  'getEntitiesByTicketId',
  'getDuplicateTicketConflicts',
  'setInitialLoading',
  'resetForGraphChange',
  'upsertLocalEntity',
  'removeLocalEntity',
  'renameLocalEntity',
  'batch',
  'getCachedComments',
  'setLocalComments',
] as const satisfies ReadonlyArray<MethodKeys<TaskManagerStore>>

/**
 * Creates a real `TaskManagerStore` seeded with `seed`, with every public method spied.
 * Note: seeding happens before spies are attached, so spy call counts start at zero.
 */
export function createMockStore(
  seed: MockStoreSeed = {},
  overrides: StoreMethodOverrides = {}
): TaskManagerStore {
  const store = new TaskManagerStore()
  const stubIo = (seed.io ?? 'stub') === 'stub'

  const settings = { ...DEFAULT_SETTINGS, ...seed.settings }
  store.updateSettings(settings)
  const graphPatch: Partial<GraphState> = {}
  for (const key of GRAPH_STATE_KEYS) {
    if (seed.settings && key in seed.settings) {
      ;(graphPatch as Record<string, unknown>)[key] = seed.settings[key]
    }
  }
  if (Object.keys(graphPatch).length > 0) {
    store.updateGraphState(graphPatch, { persist: false })
    // Seeded graph state stands in for state loaded from `[[Tasks]]`. The real store only
    // reports that after a hydrate/refresh read settles (see `hasSettledGraphState`), so with
    // `io: 'logseq'` graph-state writes stay memory-only until such a read runs.
    vi.spyOn(store, 'hasLoadedGraphStateFromPage', 'get').mockReturnValue(true)
  }
  // Notifying upserts also rebuild `allLabels`; nobody is subscribed yet, and `version` is
  // reset below.
  // Seeded history stands in for the entities' Block 1 `latm` histories. Assigned onto the
  // seed record itself, so tests that later mutate or compare that object keep its identity.
  const withHistory = <T extends EntityRecord>(entity: T): T => {
    const history = seed.statusHistory?.[entity.ticketId.trim().toUpperCase()]
    if (history) entity.statusHistory = history
    return entity
  }
  for (const task of seed.tasks ?? []) store.upsertLocalEntity(withHistory(task))
  for (const project of seed.projects ?? []) store.upsertLocalEntity(withHistory(project))
  if (seed.dateFormat !== undefined) store.dateFormat = seed.dateFormat
  if (seed.startOfWeek !== undefined) store.startOfWeek = seed.startOfWeek
  store.version = seed.version ?? 0

  const realUpdateGraphState = store.updateGraphState.bind(store)
  const defaults: StoreMethodOverrides = stubIo
    ? {
        updateGraphState: (patch, opts = {}) =>
          realUpdateGraphState(patch, { ...opts, persist: false }),
        hydrate: async (): Promise<HydrateResult> => ({
          ok: true,
          graphUrl: store.lastHydratedGraphUrl,
          totalPages: store.getAllEntityPageNames().length,
          taskCount: store.tasksByLower.size,
          projectCount: store.projectsByLower.size,
          preBlockCount: 0,
          preBlocksOk: true,
          changed: false,
          graphStateFound: false,
          graphStateStatus: 'unavailable',
          tasksPageExists: false,
        }),
        refreshPages: async () => {},
        loadComments: async () => [],
        refreshUserConfigs: async () => {},
        refreshGraphStateFromTasksPage: async () => false,
      }
    : {}
  const passThrough = stubIo
    ? STORE_PASS_THROUGH
    : [
        ...STORE_PASS_THROUGH,
        'updateGraphState' as const,
        'hydrate' as const,
        'refreshPages' as const,
        'loadComments' as const,
        'refreshUserConfigs' as const,
        'refreshGraphStateFromTasksPage' as const,
      ]
  spyAll(store, defaults, passThrough, overrides)
  return store
}

// ---------------------------------------------------------------------------
// Todo sync
// ---------------------------------------------------------------------------

export type TodoSyncMethodOverrides = MethodOverrides<TodoSyncManager>

/** Real `TodoSyncManager` whose Logseq-touching methods are inert spies. */
export function createMockTodoSync(
  overrides: TodoSyncMethodOverrides = {},
  store: TaskManagerStore = createMockStore()
): TodoSyncManager {
  const todoSync = new TodoSyncManager(store)
  spyAll(
    todoSync,
    {
      queryLegacyTodos: async () => [],
      syncLinkedTodosForTask: async () => {},
      handleDbChangedBlocks: async () => {},
    },
    ['suppress', 'isSuppressed'],
    overrides
  )
  return todoSync
}

// ---------------------------------------------------------------------------
// Mutations
// ---------------------------------------------------------------------------

export type MutationMethodOverrides = MethodOverrides<EntityMutations>

function nextNumericId(store: TaskManagerStore, entityType: EntityType): number {
  const records = entityType === 'task' ? store.getAllTasks() : store.getAllProjects()
  return records.reduce((max, r) => Math.max(max, r.numericId), 0) + 1
}

/**
 * Real `EntityMutations` whose Logseq-writing methods are inert spies:
 * - `createTask` / `createProject` resolve a record built from the input (next free ID) but do
 *   NOT add it to the store;
 * - `renameEntity` resolves the renamed page name without touching the store;
 * - `withCreationLock` runs its callback immediately (no serialization);
 * - `applyStatusMigrations` resolves zero updates;
 * - `addComment` / `editComment` resolve a comment with the given body;
 * - `ensureDescriptionBlock` resolves a made-up block uuid;
 * - every other write resolves `undefined` (`touchEditedTimeIfNeeded` resolves `false`).
 */
export function createMockMutations(
  overrides: MutationMethodOverrides = {},
  deps: { store?: TaskManagerStore; todoSync?: TodoSyncManager } = {}
): EntityMutations {
  const store = deps.store ?? createMockStore()
  const todoSync = deps.todoSync ?? createMockTodoSync({}, store)
  const mutations = new EntityMutations(store, todoSync)
  const noop = async () => {}

  spyAll(
    mutations,
    {
      ensureTasksHubPage: noop,
      withCreationLock: (fn) => fn(),
      allocateUniquePageName: async (entityType, rawTitle) => {
        const numericId = nextNumericId(store, entityType)
        const sanitizedTitle = rawTitle.trim()
        return {
          pageName: formatEntityPageName(entityType, numericId, sanitizedTitle),
          ticketId: formatTicketId(entityType, numericId),
          numericId,
          sanitizedTitle,
          titleChanged: false,
        }
      },
      createTask: async (input) => ({
        task: createTaskRecord({
          numericId: nextNumericId(store, 'task'),
          title: input.title.trim(),
          status: input.status ?? getDefaultStatusName('task', store.settings),
          project: input.project ?? null,
          priority: input.priority ?? null,
          scheduled: input.scheduled ?? null,
          due: input.due ?? null,
          parentTask: input.parentTask ?? null,
          labels: input.labels ?? [],
        }),
        titleChanged: false,
      }),
      createProject: async (input) => ({
        project: createProjectRecord({
          numericId: nextNumericId(store, 'project'),
          title: input.title.trim(),
          status: input.status ?? getDefaultStatusName('project', store.settings),
          priority: input.priority ?? null,
          startDate: input.startDate ?? null,
          targetDate: input.targetDate ?? null,
          labels: input.labels ?? [],
        }),
        titleChanged: false,
      }),
      updateTaskFields: noop,
      updateTaskLinks: noop,
      updateTaskOrders: noop,
      updateProjectOrders: noop,
      updateProjectFields: noop,
      updateCustomProperty: noop,
      updateEntityPropsExpanded: noop,
      updateEntityTasksExpanded: noop,
      prepareNodePage: async () => null,
      renameCustomPropertyKeys: async () => ({ updatedCount: 0, failedPages: [], conflictPages: [] }),
      renameEntity: async (oldPageName, newRawTitle) => {
        const parsed = parseEntityPageName(oldPageName)
        if (!parsed) return { newPageName: oldPageName, titleChanged: false, renamed: false }
        const newPageName = formatEntityPageName(
          parsed.entityType,
          parsed.numericId,
          newRawTitle.trim()
        )
        return { newPageName, titleChanged: false, renamed: newPageName !== oldPageName }
      },
      convertEntity: async (name) => ({ newPageName: name, ticketId: null, failedPages: [] }),
      convertPageToEntity: async (name) => ({ newPageName: name, ticketId: null, failedPages: [] }),
      renamePagePreservingRoute: noop,
      repairReferencesAfterRename: async () => false,
      deleteProject: noop,
      deleteTask: noop,
      bulkUpdateTaskFields: noop,
      bulkModifyTaskLabels: noop,
      bulkDeleteTasks: noop,
      bulkCloneTasks: async () => [],
      bulkUpdateProjectFields: noop,
      bulkModifyProjectLabels: noop,
      bulkDeleteProjects: noop,
      bulkCloneProjects: async () => [],
      exportEntityMarkdown: async (entity, opts) =>
        formatEntityPageMarkdown(entity.originalName, [], opts),
      applyStatusMigrations: async () => ({ updatedCount: 0, failedPages: [] }),
      touchEditedTimeIfNeeded: async () => false,
      addComment: async (_pageName, body) => ({ uuid: 'comment-1', body, createdAt: null, editedAt: null }),
      editComment: async (_pageName, uuid, body) => ({ uuid, body, createdAt: null, editedAt: null }),
      deleteComment: noop,
      mergeComments: noop,
      ensureDescriptionBlock: async () => 'description-1',
    },
    ['suppressEditedTouch', 'isEditedTouchSuppressed', 'normalizeDateInput'],
    overrides
  )
  return mutations
}

// ---------------------------------------------------------------------------
// UiContext
// ---------------------------------------------------------------------------

/**
 * Builds a complete `UiContext`. `store`, `todoSync`, and `mutations` default to the mock
 * factories above (sharing one store); every callback is a `vi.fn`. Optional members
 * (`searchPages`, `openTasksHub`, `saveGraphState`, `ensureHydrated`) stay unset unless given,
 * because UI code branches on their presence.
 */
export function createMockUiContext(overrides: Partial<UiContext> = {}): UiContext {
  const store = overrides.store ?? createMockStore()
  const todoSync = overrides.todoSync ?? createMockTodoSync({}, store)
  const mutations = overrides.mutations ?? createMockMutations({}, { store, todoSync })
  return {
    doc: document,
    openPage: vi.fn(),
    showToast: vi.fn(),
    copyToClipboard: vi.fn(async () => {}),
    isRawPropsShownForPage: vi.fn(() => false),
    toggleRawPropsForPage: vi.fn(),
    openCreateTaskModal: vi.fn(),
    openCreateProjectModal: vi.fn(),
    openPromoteModalForBlock: vi.fn(async () => {}),
    openPromoteModalForItem: vi.fn(),
    refreshLegacyTodos: vi.fn(async () => {}),
    openConfirmDeleteTask: vi.fn(),
    openConfirmDeleteProject: vi.fn(),
    openSettingsDrawer: vi.fn(),
    openTicketConflictModal: vi.fn(),
    ...overrides,
    store,
    todoSync,
    mutations,
  }
}
