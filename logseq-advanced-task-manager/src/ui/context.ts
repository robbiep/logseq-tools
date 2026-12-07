import type { EntityMutations } from '../data/mutations'
import type { LiveTicketConflict } from '../data/reconcile'
import type { TaskManagerStore } from '../data/store'
import type { TodoSyncManager } from '../data/todoSync'
import type { PageSearchResult } from '../model/pageIndex'
import type {
  GraphState,
  HubPane,
  LegacyTodoItem,
  ProjectRecord,
  TaskRecord,
} from '../model/types'
import type { StatusFilterChanges } from '../model/views'

export interface UiContext {
  doc: Document
  store: TaskManagerStore
  mutations: EntityMutations
  todoSync: TodoSyncManager
  searchPages?: (query: string) => Promise<PageSearchResult[]>
  openPage: (pageName: string, shiftKey?: boolean) => void
  openTasksHub?: (pane?: HubPane, shiftKey?: boolean) => void
  /**
   * Opens the main Tasks Hub on an unsaved temporary view filtered to one Status/Priority value
   * (F1.6: clicking a Status/Priority pill on a Task/Project page).
   */
  openHubTempView?: (req: import('./tasksHub').HubTempViewRequest) => void
  showToast: (msg: string, status?: 'success' | 'info' | 'warning' | 'error') => void
  copyToClipboard: (text: string) => Promise<void>
  isRawPropsShownForPage: (pageLower: string) => boolean
  toggleRawPropsForPage: (pageLower: string) => void
  openCreateTaskModal: (defaults?: {
    project?: string | null
    status?: string
    priority?: import('../model/types').Priority | null
    parentTask?: string | null
  }) => void
  openCreateProjectModal: (
    opts?:
      | ((proj: ProjectRecord) => void)
      | { status?: string; onCreated?: (proj: ProjectRecord) => void }
  ) => void
  openPromoteModalForBlock: (blockUuid: string, initialContent?: string) => Promise<void>
  openPromoteModalForItem: (item: LegacyTodoItem) => void
  openConfirmDeleteTask: (task: TaskRecord) => void
  openConfirmDeleteProject: (project: ProjectRecord) => void
  openSettingsDrawer: () => void
  /** Applies status renames/deletes to the filters mounted Hubs are currently showing. */
  rewriteLiveHubStatusFilters?: (
    taskChanges: StatusFilterChanges,
    projectChanges: StatusFilterChanges
  ) => void
  saveGraphState?: (
    patch: Partial<GraphState>,
    opts?: { persist?: boolean; notify?: boolean }
  ) => void
  openTicketConflictModal: (conflict: LiveTicketConflict) => void
  ensureHydrated?: (
    reason: 'hub-mount' | 'entity-page-mount',
    opts?: { forceIfEmpty?: boolean }
  ) => void
}
