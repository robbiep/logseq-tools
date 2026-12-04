import type { StatusTransition } from './statusHistory'

export type EntityType = 'task' | 'project'

export type TaskStatusCategory =
  | 'backlog'
  | 'unstarted'
  | 'started'
  | 'blocked'
  | 'completed'
  | 'canceled'

export type ProjectStatusCategory =
  | 'backlog'
  | 'planned'
  | 'active'
  | 'paused'
  | 'completed'
  | 'canceled'

export type StatusCategory = TaskStatusCategory | ProjectStatusCategory

export type StatusGroupId = 'backlog' | 'active' | 'closed'

export interface StatusGroupDefinition {
  id: StatusGroupId
  name: string
  isClosed: boolean
}

export type StatusIconId =
  | 'circle-dashed'
  | 'circle'
  | 'circle-dot'
  | 'circle-half'
  | 'circle-three-quarters'
  | 'pause-circle'
  | 'check-circle'
  | 'check-circle-outline'
  | 'x-circle'
  | 'minus-circle'
  | 'clock'
  | 'hourglass'
  | 'play'
  | 'loader'
  | 'eye'
  | 'search'
  | 'sparkles'
  | 'rocket'
  | 'flame'
  | 'zap'
  | 'wrench'
  | 'code'
  | 'flask'
  | 'archive'
  | 'flag'
  | 'star'
  | 'bookmark'
  | 'alert-triangle'
  | 'alert-octagon'
  | 'ban'
  | 'thumbs-up'
  | 'inbox'

export interface StatusIconMeta {
  id: StatusIconId
  label: string
  section: 'Status & Progress' | 'Workflow' | 'Signals'
  keywords: readonly string[]
}

export interface StatusDefinition {
  name: string
  category: StatusCategory
  group: StatusGroupId
  icon: StatusIconId
  color: string
  isDefault?: boolean
}

export type Priority = 'Urgent' | 'High' | 'Medium' | 'Low'

export type HubGroupBy = 'project' | 'status' | 'statusGroup' | 'priority' | 'none'

export type TaskSortBy =
  | 'custom'
  | 'id'
  | 'status'
  | 'priority'
  | 'due'
  | 'scheduled'
  | 'created'
  | 'edited'
  | 'statusChanged'
  | 'name'

export type SortDirection = 'asc' | 'desc'

export interface ViewSortConfig {
  sortBy: TaskSortBy
  sortDir: SortDirection
}

export type HubPane = 'tasks' | 'projects' | 'legacy'

export const ALL_STATUS_GROUP_TAB = 'all' as const

export type StatusGroupTab = StatusGroupId | typeof ALL_STATUS_GROUP_TAB

export type TaskViewMode = 'list' | 'table'

export type ProjectViewMode = 'list' | 'table' | 'grid'

export type ProjectSortBy =
  | 'default'
  | 'id'
  | 'status'
  | 'priority'
  | 'targetDate'
  | 'startDate'
  | 'created'
  | 'edited'
  | 'statusChanged'
  | 'name'

export type DueFilter = 'overdue' | 'today' | 'upcoming' | 'none'

export type ProjectGroupBy = 'status' | 'statusGroup' | 'priority' | 'none'

export interface ProjectFilterState {
  search: string
  groupBy: ProjectGroupBy
  sortBy: ProjectSortBy
  sortDir: SortDirection
  statuses: string[]
  statusGroups: StatusGroupId[]
  priorities: Array<Priority | 'None'>
  labels: string[]
  targetDueStates: DueFilter[]
}

export interface ProjectSavedView {
  id: string
  name: string
  preset: StatusGroupTab
  viewMode: ProjectViewMode
  filter: ProjectFilterState
}

export interface SavedView {
  id: string
  name: string
  preset: StatusGroupTab
  viewMode: TaskViewMode
  filter: FilterState
  showSubtasks: boolean
  /** Show subtasks in the Closed status group (default false). */
  showClosedSubtasks: boolean
}

export interface HubTasksViewState {
  preset: StatusGroupTab
  activeViewId: string | null
  viewMode: TaskViewMode
  showSubtasks: boolean
  showClosedSubtasks: boolean
  filter: FilterState
}

export interface HubProjectsViewState {
  preset: StatusGroupTab
  activeViewId: string | null
  viewMode: ProjectViewMode
  filter: ProjectFilterState
}

export interface HubViewState {
  activePane: 'tasks' | 'projects'
  tasks: HubTasksViewState
  projects: HubProjectsViewState
}

export interface GraphState {
  taskStatuses: StatusDefinition[]
  projectStatuses: StatusDefinition[]
  labelColors: Record<string, string>
  savedViews: SavedView[]
  projectSavedViews: ProjectSavedView[]
  viewSorts: Record<string, ViewSortConfig>
  hubViewState?: HubViewState
  /**
   * Durable monotonic floor for the next `T-N` / `P-N` number (Decision B2): allocation
   * never goes below it, so IDs of deleted entities are never reused across machines.
   * Absent until the first create/reassign/delete persists it; merges take the max.
   */
  nextTaskId?: number
  nextProjectId?: number
}

export interface PluginSettings {
  taskStatusGroups: StatusGroupDefinition[]
  projectStatusGroups: StatusGroupDefinition[]
  taskStatuses: StatusDefinition[]
  projectStatuses: StatusDefinition[]
  labelColors: Record<string, string>
  hideRawPropertiesOnEntityPages: boolean
  defaultHubGroupBy: HubGroupBy
  showCompletedByDefault: boolean
  enableLinkedTodoSync: boolean
  savedViews: SavedView[]
  projectSavedViews: ProjectSavedView[]
  viewSorts: Record<string, ViewSortConfig>
  hubViewState?: HubViewState
  /** Graph-synced ID counters from `GraphState` (see there). */
  nextTaskId?: number
  nextProjectId?: number
}

export interface ParsedEntityName {
  entityType: EntityType
  ticketId: string
  numericId: number
  title: string
  originalName: string
  lowerName: string
}

export interface TaskRecord {
  entityType: 'task'
  uuid?: string
  originalName: string
  lowerName: string
  ticketId: string
  numericId: number
  title: string
  status: string
  project: string | null
  priority: Priority | null
  scheduled: string | null
  due: string | null
  parentTask: string | null
  labels: string[]
  createdAt?: string | null
  editedAt?: string | null
  statusChangedAt?: string | null
  /**
   * Global custom-sort rank from Block 1's `<!-- latm: {"order":...} -->` comment
   * (`model/latmBlock1.ts`); a `model/fractionalIndex.ts` key compared by code point.
   * `null` = unranked (sorts after ranked tasks, by ticket number).
   */
  order: string | null
  rawBlock1Content: string | null
  hasPropertiesBlock: boolean
  /**
   * Status transitions from Block 1's `<!-- latm: {"history":[...]} -->` comment, oldest first.
   * Like `rawBlock1Content` / `hasPropertiesBlock`, set together via `block1RecordFields`.
   */
  statusHistory: StatusTransition[]
}

export interface ProjectRecord {
  entityType: 'project'
  uuid?: string
  originalName: string
  lowerName: string
  ticketId: string
  numericId: number
  title: string
  status: string
  priority: Priority | null
  startDate: string | null
  targetDate: string | null
  labels: string[]
  createdAt?: string | null
  editedAt?: string | null
  statusChangedAt?: string | null
  rawBlock1Content: string | null
  hasPropertiesBlock: boolean
  /**
   * Status transitions from Block 1's `<!-- latm: {"history":[...]} -->` comment, oldest first.
   * Like `rawBlock1Content` / `hasPropertiesBlock`, set together via `block1RecordFields`.
   */
  statusHistory: StatusTransition[]
}

export type EntityRecord = TaskRecord | ProjectRecord

export interface FilterState {
  search: string
  groupBy: HubGroupBy
  sortBy: TaskSortBy
  sortDir: SortDirection
  showCompleted: boolean
  statuses: string[]
  statusGroups: StatusGroupId[]
  priorities: Array<Priority | 'None'>
  labels: string[]
  projects: Array<string | '__unassigned__'>
  dueStates: DueFilter[]
}

export interface TaskGroup {
  key: string
  label: string
  kind: 'project' | 'unassigned' | 'status' | 'statusGroup' | 'priority' | 'all'
  project?: ProjectRecord
  statusDef?: StatusDefinition
  statusGroupDef?: StatusGroupDefinition
  priority?: Priority | null
  tasks: TaskRecord[]
}

export interface ProjectGroup {
  key: string
  label: string
  kind: 'status' | 'statusGroup' | 'priority' | 'all'
  statusDef?: StatusDefinition
  statusGroupDef?: StatusGroupDefinition
  priority?: Priority | null
  projects: ProjectRecord[]
}

export interface LegacyTodoItem {
  uuid: string
  marker: string
  content: string
  pageOriginalName: string
  pageLowerName: string
}
