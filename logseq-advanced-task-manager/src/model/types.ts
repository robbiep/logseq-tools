import type { CommentsSummary } from './comments'
import type { StatusTransition } from './statusHistory'
import type { LinkValue } from './linkValue'
import type { NotificationSettings } from './notifications'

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
  | CustomPropertySortBy

/**
 * Sort by a user-defined custom property (F1.2): `prop:<key>`, `<key>` being a
 * `CustomPropertyDef.key`. See `model/customProperties.ts`.
 */
export type CustomPropertySortBy = `prop:${string}`

export type SortDirection = 'asc' | 'desc'

export interface ViewSortConfig {
  sortBy: TaskSortBy
  sortDir: SortDirection
}

export type HubPane = 'tasks' | 'projects' | 'legacy'

export const ALL_STATUS_GROUP_TAB = 'all' as const

export type StatusGroupTab = StatusGroupId | typeof ALL_STATUS_GROUP_TAB

export type TaskViewMode = 'list' | 'table' | 'calendar' | 'timeline'

export type ProjectViewMode = 'list' | 'table' | 'grid' | 'calendar' | 'timeline'

export type CalendarSubMode = 'day' | 'week' | 'month'

export type TimelineZoom = 'day' | 'week' | 'month'

/**
 * The Calendar sub-view and Timeline zoom of a view, kept whichever layout is active. Stored only
 * when not the default (`DEFAULT_VIEW_SUB_MODES` in `model/views.ts`: week for Tasks, month for Projects).
 */
export interface ViewSubModes {
  calendarMode?: CalendarSubMode
  timelineZoom?: TimelineZoom
}

/** Projects pane sort; `default` (labelled Manual) is manual order, like `TaskSortBy` `custom` (F1.4). */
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
  | CustomPropertySortBy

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
  /** Custom property filters (F1.2); omitted when none. See `CustomPropertyFilters`. */
  customFilters?: CustomPropertyFilters
}

// =============================================================================
// Custom properties (F1.2, `model/customProperties.ts`)
// =============================================================================

export type CustomPropertyType =
  | 'text'
  | 'number'
  | 'select'
  | 'multi-select'
  | 'date'
  | 'checkbox'
  | 'page-link'
  | 'link'

export type CustomPropertyAppliesTo = EntityType | 'both'

export interface CustomPropertyOption {
  /** Exactly what is written to Markdown (case-insensitively unique, no commas). */
  value: string
  /** `#rgb` / `#rrggbb` swatch; omitted = derived from the value like a label color. */
  color?: string
}

/**
 * A user-defined Task/Project property, stored in `latm-state` (`customProperties`). Its
 * values live natively in each entity's Block 1 as `<key>:: <value>` lines.
 */
export interface CustomPropertyDef {
  /** Normalized Markdown property key, derived from the name (renames migrate pages). */
  key: string
  /** Display name. */
  label: string
  type: CustomPropertyType
  appliesTo: CustomPropertyAppliesTo
  /** Choices of `select` / `multi-select` properties (absent for other types). */
  options?: CustomPropertyOption[]
  /** `page-link` only: limits the pages its editor suggests (absent = any page). */
  pageFilter?: CustomPropertyPageFilter
  /** `page-link` only: holds several pages (`key:: [[A]], [[B]]`) instead of one. */
  multiple?: true
  /**
   * `false`: the Properties table shows the property even when it is empty (T-21318). Absent (the
   * default): it is hidden behind `+ N empty` while empty.
   */
  hideWhenEmpty?: false
}

/**
 * Which pages a Page link property suggests: pages tagged with (`kind: 'tag'`, page `tags::`) or
 * whose page property `property` has (`kind: 'property'`) the value (`is`, exactly one value)
 * or any of the values (`one-of`). Tags are stored without `#`; tags/values need not exist yet.
 */
export interface CustomPropertyPageFilter {
  kind: 'tag' | 'property'
  /** Page property key (kebab-case) when `kind` is `property`. */
  property?: string
  operator: 'is' | 'one-of'
  values: string[]
}

/** A custom property value as read from Markdown (`readCustomPropertyValue`). */
export type CustomPropertyValue = string | number | boolean | string[] | LinkValue | null

/**
 * Custom property filters, keyed by property key: each list holds filter tokens OR-ed
 * together (values, or `__empty__` / `__any__` / type-specific tokens); keys are AND-ed.
 */
export type CustomPropertyFilters = Record<string, string[]>

export interface ProjectSavedView extends ViewSubModes {
  id: string
  name: string
  preset: StatusGroupTab
  viewMode: ProjectViewMode
  filter: ProjectFilterState
}

export interface SavedView extends ViewSubModes {
  id: string
  name: string
  preset: StatusGroupTab
  viewMode: TaskViewMode
  filter: FilterState
  showSubtasks: boolean
  /** Show subtasks in the Closed status group (default false). */
  showClosedSubtasks: boolean
}

export interface HubTasksViewState extends ViewSubModes {
  preset: StatusGroupTab
  activeViewId: string | null
  viewMode: TaskViewMode
  showSubtasks: boolean
  showClosedSubtasks: boolean
  filter: FilterState
}

export interface HubProjectsViewState extends ViewSubModes {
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
  /** Custom property definitions (F1.2), in display order. */
  customProperties: CustomPropertyDef[]
  hubViewState?: HubViewState
  /**
   * Durable monotonic floor for the next `T-N` / `P-N` number (Decision B2): allocation
   * never goes below it, so IDs of deleted entities are never reused across machines.
   * Absent until the first create/reassign/delete persists it; merges take the max.
   */
  nextTaskId?: number
  nextProjectId?: number
}

/** Machine-local toggles (`NotificationSettings`, U-30) are flattened in alongside the rest. */
export interface PluginSettings extends NotificationSettings {
  taskStatusGroups: StatusGroupDefinition[]
  projectStatusGroups: StatusGroupDefinition[]
  taskStatuses: StatusDefinition[]
  projectStatuses: StatusDefinition[]
  labelColors: Record<string, string>
  hideRawPropertiesOnEntityPages: boolean
  defaultHubGroupBy: HubGroupBy
  showCompletedByDefault: boolean
  enableLinkedTodoSync: boolean
  /** Opens the New Task dialog; canonical form of `model/shortcut.ts`. */
  newTaskShortcut: string
  savedViews: SavedView[]
  projectSavedViews: ProjectSavedView[]
  viewSorts: Record<string, ViewSortConfig>
  /** Graph-synced custom property definitions from `GraphState` (see there). */
  customProperties: CustomPropertyDef[]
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

/** `CommentsSummary`: the page's comment count and container block, never the comments. */
export interface TaskRecord extends CommentsSummary {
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
  /**
   * Whether the detail page's Properties section is expanded (RED-2), from Block 1's
   * `<!-- latm: {"propsExpanded":true} -->` comment; `false` (the default) when absent. Set
   * together with `rawBlock1Content` via `block1RecordFields`.
   */
  propsExpanded: boolean
  /**
   * Whether the detail page's Subtasks section is expanded (RED-12), from Block 1's
   * `<!-- latm: {"tasksExpanded":true} -->` comment; `false` (the default, collapsed) when absent.
   * Set together with `rawBlock1Content` via `block1RecordFields`.
   */
  tasksExpanded: boolean
  /**
   * Raw Block 1 values of every non-reserved property (F1.2), keyed by lower-case key
   * (`parseCustomPropertyRawValues`). Kept independent of the current definitions, which are
   * applied when read (`readCustomPropertyValue`), so a definition change needs no re-read.
   * Set together with `rawBlock1Content` via `block1RecordFields`.
   */
  customProperties: Record<string, string>
  /**
   * Page name of the Task/Project this one was cloned from (U-19, Block 1 `clones::`), or
   * `null`/absent when it is not a clone. Set together with `rawBlock1Content` via
   * `block1RecordFields`.
   */
  clones?: string | null
}

/** `CommentsSummary`: the page's comment count and container block, never the comments. */
export interface ProjectRecord extends CommentsSummary {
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
  /** Global manual-sort rank (F1.4), as `TaskRecord.order`. */
  order: string | null
  rawBlock1Content: string | null
  hasPropertiesBlock: boolean
  /**
   * Status transitions from Block 1's `<!-- latm: {"history":[...]} -->` comment, oldest first.
   * Like `rawBlock1Content` / `hasPropertiesBlock`, set together via `block1RecordFields`.
   */
  statusHistory: StatusTransition[]
  /**
   * Whether the detail page's Properties section is expanded (RED-2), from Block 1's
   * `<!-- latm: {"propsExpanded":true} -->` comment; `false` (the default) when absent. Set
   * together with `rawBlock1Content` via `block1RecordFields`.
   */
  propsExpanded: boolean
  /**
   * Whether the detail page's Tasks section is expanded (RED-12), from Block 1's
   * `<!-- latm: {"tasksExpanded":true} -->` comment; `false` (the default, collapsed) when absent.
   * Set together with `rawBlock1Content` via `block1RecordFields`.
   */
  tasksExpanded: boolean
  /**
   * Raw Block 1 values of every non-reserved property (F1.2), keyed by lower-case key
   * (`parseCustomPropertyRawValues`). Kept independent of the current definitions, which are
   * applied when read (`readCustomPropertyValue`), so a definition change needs no re-read.
   * Set together with `rawBlock1Content` via `block1RecordFields`.
   */
  customProperties: Record<string, string>
  /**
   * Page name of the Task/Project this one was cloned from (U-19, Block 1 `clones::`), or
   * `null`/absent when it is not a clone. Set together with `rawBlock1Content` via
   * `block1RecordFields`.
   */
  clones?: string | null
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
  /** Custom property filters (F1.2); omitted when none. See `CustomPropertyFilters`. */
  customFilters?: CustomPropertyFilters
}

/**
 * Property defaults applied when creating a task from a filtered/grouped view or modal.
 * Every field is optional and matches `Omit<CreateTaskInput, 'title'>`.
 */
export interface TaskCreationDefaults {
  status?: string
  project?: string | null
  priority?: Priority | null
  scheduled?: string | null
  due?: string | null
  parentTask?: string | null
  labels?: string[]
  extraProperties?: Record<string, string>
}

/** What the Create Project dialog is pre-filled with. */
export interface ProjectCreationDefaults {
  status?: string
  priority?: Priority | null
  startDate?: string | null
  targetDate?: string | null
  labels?: string[]
  extraProperties?: Record<string, string>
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
