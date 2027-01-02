import type { EntityMutations } from '../data/mutations'
import type { LiveTicketConflict } from '../data/reconcile'
import type { TaskManagerStore } from '../data/store'
import type { TodoSyncManager } from '../data/todoSync'
import type { PageSearchOptions, PageSearchResult } from '../model/pageIndex'
import type {
  EntityRecord,
  FilterState,
  GraphState,
  HubPane,
  LegacyTodoItem,
  ProjectFilterState,
  ProjectCreationDefaults,
  ProjectRecord,
  TaskCreationDefaults,
  TaskRecord,
} from '../model/types'
import type { StatusFilterChanges } from '../model/views'
import type { Box } from './popoverPosition'

/** Lets what opened a create dialog show the new entity's dates next to it until it is closed (`scheduleDrag.ts`). */
export interface CreateDialogHooks {
  /** Where the dates are shown now, which the dialog leaves uncovered if it can (`modalPlacement.ts`). */
  slot?: () => Box | null
  /** The dates were changed in the dialog; raw values as in the defaults. */
  onDatesChange?: (dates: { first: string | null; second: string | null }) => void
  /** Closed, with or without creating anything. */
  onClose?: () => void
}

export interface CopyToClipboardOptions {
  /** Overrides the default `Copied <text>` success toast (used for multi-line payloads). */
  successMessage?: string
  /** Overrides the default `Could not copy to clipboard: <text>` warning toast. */
  errorMessage?: string
}

export interface UiContext {
  doc: Document
  store: TaskManagerStore
  mutations: EntityMutations
  todoSync: TodoSyncManager
  /** Page suggestions; `opts.pageFilter` limits them to the pages a Page link property allows. */
  searchPages?: (query: string, opts?: PageSearchOptions) => Promise<PageSearchResult[]>
  /** Every page property key in the graph (Settings: Node filter property picker). */
  listPagePropertyKeys?: () => Promise<string[]>
  openPage: (pageName: string, shiftKey?: boolean) => void
  /** Opens a block zoomed in (in the Right Sidebar with `shiftKey`), or warns when it is gone. */
  openBlock?: (blockUuid: string, shiftKey?: boolean) => void
  /** A block's current content, or `null` when the graph has no such block. */
  getBlockContent?: (blockUuid: string) => Promise<string | null>
  /** Renames a Task/Project from a pill's rename popover, with the usual toast. */
  renameEntity?: (entity: EntityRecord, newTitle: string) => Promise<void>
  openTasksHub?: (pane?: HubPane, shiftKey?: boolean) => void
  /**
   * Opens the main Tasks Hub on an unsaved temporary view filtered to one property value
   * (F1.6: the filter button of a Task/Project page property dialog).
   */
  openHubTempView?: (req: import('./tasksHub').HubTempViewRequest) => void
  showToast: (msg: string, status?: 'success' | 'info' | 'warning' | 'error') => void
  copyToClipboard: (text: string, opts?: CopyToClipboardOptions) => Promise<void>
  isRawPropsShownForPage: (pageLower: string) => boolean
  toggleRawPropsForPage: (pageLower: string) => void
  openCreateTaskModal: (defaults?: TaskCreationDefaults & CreateDialogHooks) => void
  openCreateProjectModal: (
    opts?:
      | ((proj: ProjectRecord) => void)
      | (ProjectCreationDefaults & CreateDialogHooks & { onCreated?: (proj: ProjectRecord) => void })
  ) => void
  openPromoteModalForBlock: (blockUuid: string, initialContent?: string) => Promise<void>
  openPromoteModalForItem: (item: LegacyTodoItem) => void
  /**
   * Delete confirmation modals. Confirming opens the Tasks Hub (the deleted page was open),
   * unless `keepRoute`: deleted from a list (U-21), so the open page stays.
   */
  openConfirmDeleteTask: (task: TaskRecord, opts?: { keepRoute?: boolean }) => void
  openConfirmDeleteProject: (project: ProjectRecord, opts?: { keepRoute?: boolean }) => void
  openSettingsDrawer: () => void
  /** Applies status renames/deletes to the filters mounted Hubs are currently showing. */
  rewriteLiveHubStatusFilters?: (
    taskChanges: StatusFilterChanges,
    projectChanges: StatusFilterChanges
  ) => void
  /** Applies custom property key renames to the filters/sorts mounted Hubs are showing. */
  rewriteLiveHubCustomPropertyKeys?: (
    taskRenames: ReadonlyMap<string, string>,
    projectRenames: ReadonlyMap<string, string>
  ) => void
  /**
   * Rewrites the filters mounted Hubs are showing (`task` / `project` return their filter itself
   * when unchanged), e.g. a label / custom option rename or delete (U-29).
   */
  rewriteLiveHubFilters?: (
    task: (filter: FilterState) => FilterState,
    project: (filter: ProjectFilterState) => ProjectFilterState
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
  /** A Task/Project view was mounted from the store: read its page again (T-21294). */
  onEntityPageOpened?: (pageName: string) => void
}
