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
  SavedView,
  TaskRecord,
} from '../model/types'

export interface UiContext {
  doc: Document
  store: TaskManagerStore
  mutations: EntityMutations
  todoSync: TodoSyncManager
  searchPages?: (query: string) => Promise<PageSearchResult[]>
  openPage: (pageName: string, shiftKey?: boolean) => void
  openTasksHub?: (pane?: HubPane, shiftKey?: boolean) => void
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
  openLegacyDrawer: () => void
  openSettingsDrawer: () => void
  saveSavedViews?: (views: SavedView[]) => void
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
