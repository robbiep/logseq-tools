import {
  cloneCustomPropertyFilters,
  customPropertySortBy,
  parseCustomPropertySortBy,
  renameCustomPropertyKeysInFilter,
  renameCustomPropertySortBy,
  sameCustomPropertyFilters,
  type CustomPropertyKeyRenames,
  sanitizeCustomPropertyFilters,
} from './customProperties'
import {
  ALL_STATUS_GROUP_TAB,
  type CustomPropertyFilters,
  type DueFilter,
  type EntityType,
  type FilterState,
  type HubGroupBy,
  type HubViewState,
  type PluginSettings,
  type Priority,
  type ProjectFilterState,
  type ProjectGroupBy,
  type ProjectSavedView,
  type ProjectSortBy,
  type ProjectViewMode,
  type SavedView,
  type SortDirection,
  type StatusGroupId,
  type StatusGroupTab,
  type TaskSortBy,
  type TaskViewMode,
  type ViewSortConfig,
  type ViewSubModes,
} from './types'

const VALID_GROUP_BY = new Set<HubGroupBy>(['project', 'status', 'statusGroup', 'priority', 'none'])
const VALID_PROJECT_GROUP_BY = new Set<ProjectGroupBy>(['status', 'statusGroup', 'priority', 'none'])

export function normalizeProjectGroupBy(raw: unknown): ProjectGroupBy {
  return typeof raw === 'string' && VALID_PROJECT_GROUP_BY.has(raw as ProjectGroupBy)
    ? (raw as ProjectGroupBy)
    : 'none'
}
const VALID_SORT_BY = new Set<TaskSortBy>([
  'custom',
  'id',
  'status',
  'priority',
  'due',
  'scheduled',
  'created',
  'edited',
  'statusChanged',
  'name',
])
const VALID_STATUS_GROUPS = new Set<StatusGroupId>(['backlog', 'active', 'closed'])
const VALID_PRIORITIES = new Set<Priority | 'None'>(['Urgent', 'High', 'Medium', 'Low', 'None'])
const VALID_DUE_FILTERS = new Set<DueFilter>(['overdue', 'today', 'upcoming', 'none'])

export const DEFAULT_VIEW_SORT: ViewSortConfig = {
  sortBy: 'custom',
  sortDir: 'asc',
}

/** `prop:<key>` keeps its (normalized) key; whether `<key>` is defined is checked when sorting. */
export function normalizeTaskSortBy(raw: unknown): TaskSortBy {
  if (typeof raw !== 'string') return 'custom'
  const propKey = parseCustomPropertySortBy(raw)
  if (propKey) return customPropertySortBy(propKey)
  const clean = raw.trim().toLowerCase()
  if (clean === 'statuschanged') return 'statusChanged'
  if (VALID_SORT_BY.has(clean as TaskSortBy)) {
    return clean as TaskSortBy
  }
  return 'custom'
}

export function normalizeSortDirection(raw: unknown): SortDirection {
  if (typeof raw === 'string' && raw.trim().toLowerCase() === 'desc') {
    return 'desc'
  }
  return 'asc'
}

/**
 * Sanitizes one `viewSorts` entry to `{ sortBy, sortDir }`; any other key is dropped. Manual
 * order itself is never stored here (it lives in each task page's Block 1 `latm` comment).
 */
export function sanitizeViewSortConfig(raw: unknown): ViewSortConfig {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  return {
    sortBy: normalizeTaskSortBy(src.sortBy),
    sortDir: normalizeSortDirection(src.sortDir),
  }
}

export function isDefaultViewSortConfig(cfg: ViewSortConfig): boolean {
  return cfg.sortBy === 'custom' && cfg.sortDir === 'asc'
}

export function sanitizeViewSortsMap(raw: unknown): Record<string, ViewSortConfig> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: Record<string, ViewSortConfig> = {}
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    const cleanKey = key.trim()
    if (!cleanKey) continue
    if (!cleanKey.startsWith('preset:') && !cleanKey.startsWith('project:') && !cleanKey.startsWith('task:')) continue
    const cfg = sanitizeViewSortConfig(val)
    if (isDefaultViewSortConfig(cfg)) continue
    out[cleanKey] = cfg
  }
  return out
}

function normalizeViewPreset(tabId: unknown): StatusGroupTab {
  if (typeof tabId !== 'string') return 'active'
  const clean = tabId.trim().toLowerCase()
  if (clean === ALL_STATUS_GROUP_TAB) return ALL_STATUS_GROUP_TAB
  if (clean === 'active' || clean === 'backlog' || clean === 'closed') return clean
  return 'active'
}

function normalizeGroupByValue(val: unknown, fallback: HubGroupBy): HubGroupBy {
  if (typeof val === 'string' && VALID_GROUP_BY.has(val as HubGroupBy)) {
    return val as HubGroupBy
  }
  return fallback
}

function sanitizeStringList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const trimmed = item.trim()
    if (!trimmed) continue
    const lower = trimmed.toLowerCase()
    if (seen.has(lower)) continue
    seen.add(lower)
    out.push(trimmed)
  }
  return out
}

/** Sentinel `filter.projects` entry matching tasks with no `project::`. */
export const UNASSIGNED_PROJECT_FILTER = '__unassigned__'

const PROJECT_TICKET_ID_RE = /^P-(\d+)$/i

/**
 * Normalize one Task-filter `projects` entry to its immutable key.
 *
 * Filters reference projects only by ticket ID (`'P-3'`, case-insensitive,
 * returned uppercased) so saved views and the persisted Hub filter keep matching
 * after a project is renamed, plus the `'__unassigned__'` sentinel. Returns `null`
 * for anything else (including empty input), so callers drop it.
 */
export function normalizeProjectFilterEntry(raw: string): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (trimmed.toLowerCase() === UNASSIGNED_PROJECT_FILTER) return UNASSIGNED_PROJECT_FILTER
  const idMatch = trimmed.match(PROJECT_TICKET_ID_RE)
  if (idMatch) {
    const n = Number.parseInt(idMatch[1], 10)
    if (Number.isFinite(n) && n > 0) return `P-${n}`
  }
  return null
}

/**
 * Removes every entry of a task `filter.projects` list that refers to a (deleted) project,
 * matching its ticket ID case-insensitively. Returns the same array instance when nothing matched.
 */
export function removeProjectFromFilterList(projects: string[], ticketId: string): string[] {
  const ticketUpper = ticketId.trim().toUpperCase()
  const next = projects.filter((entry) => entry.trim().toUpperCase() !== ticketUpper)
  return next.length === projects.length ? projects : next
}

/** Normalize (see `normalizeProjectFilterEntry`) and case-insensitively dedupe a `projects` list. */
export function sanitizeProjectFilterList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const key = normalizeProjectFilterEntry(item)
    if (!key) continue
    const dedupeKey = key.toLowerCase()
    if (seen.has(dedupeKey)) continue
    seen.add(dedupeKey)
    out.push(key)
  }
  return out
}

/** `{ customFilters }` when any filter is set, else `{}` (the field is omitted while empty). */
function customFiltersField(filters: CustomPropertyFilters | undefined): { customFilters?: CustomPropertyFilters } {
  return filters ? { customFilters: filters } : {}
}

export function sanitizeFilterState(raw: unknown, defaultGroupBy: HubGroupBy): FilterState {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const statusGroups = sanitizeStringList(src.statusGroups).filter((g): g is StatusGroupId =>
    VALID_STATUS_GROUPS.has(g as StatusGroupId)
  )
  const priorities = sanitizeStringList(src.priorities).filter((p): p is Priority | 'None' =>
    VALID_PRIORITIES.has(p as Priority | 'None')
  )
  const dueStates = sanitizeStringList(src.dueStates).filter((d): d is DueFilter =>
    VALID_DUE_FILTERS.has(d as DueFilter)
  )

  return {
    search: typeof src.search === 'string' ? src.search : '',
    groupBy: normalizeGroupByValue(src.groupBy, defaultGroupBy),
    sortBy: normalizeTaskSortBy(src.sortBy),
    sortDir: normalizeSortDirection(src.sortDir),
    showCompleted: src.showCompleted === true,
    statuses: sanitizeStringList(src.statuses),
    statusGroups,
    priorities,
    labels: sanitizeStringList(src.labels),
    projects: sanitizeProjectFilterList(src.projects),
    dueStates,
    ...customFiltersField(sanitizeCustomPropertyFilters(src.customFilters)),
  }
}

export function cloneFilterState(filter: FilterState): FilterState {
  return {
    search: filter.search,
    groupBy: filter.groupBy,
    sortBy: normalizeTaskSortBy(filter.sortBy),
    sortDir: normalizeSortDirection(filter.sortDir),
    showCompleted: filter.showCompleted,
    statuses: [...filter.statuses],
    statusGroups: [...filter.statusGroups],
    priorities: [...filter.priorities],
    labels: [...filter.labels],
    projects: [...filter.projects],
    dueStates: [...filter.dueStates],
    ...customFiltersField(cloneCustomPropertyFilters(filter.customFilters)),
  }
}

export function hasDuplicateSavedViewName(
  views: ReadonlyArray<{ id: string; name: string }>,
  candidateName: string,
  excludeId?: string
): boolean {
  const target = candidateName.trim().toLowerCase()
  if (!target) return false
  return views.some((v) => v.id !== excludeId && v.name.trim().toLowerCase() === target)
}

export function createSavedViewId(existingViews: readonly SavedView[]): string {
  const existingIds = new Set(existingViews.map((v) => v.id))
  const stamp = Date.now().toString(36)
  let seq = existingViews.length + 1
  let candidate = `view-${stamp}-${seq}`
  while (existingIds.has(candidate)) {
    seq++
    candidate = `view-${stamp}-${seq}`
  }
  return candidate
}

export interface ViewStateSnapshot extends ViewSubModes {
  preset: StatusGroupTab
  viewMode?: TaskViewMode
  filter: FilterState
  showSubtasks: boolean
  showClosedSubtasks?: boolean
}

export function normalizeTaskViewMode(raw: unknown): TaskViewMode {
  return raw === 'table' || raw === 'calendar' || raw === 'timeline' ? raw : 'list'
}

export const DEFAULT_VIEW_SUB_MODES: Readonly<Record<EntityType, Readonly<Required<ViewSubModes>>>> = {
  task: { calendarMode: 'week', timelineZoom: 'week' },
  project: { calendarMode: 'month', timelineZoom: 'month' },
}

type RawViewSubModes = { calendarMode?: unknown; timelineZoom?: unknown }

const isSubMode = (raw: unknown): raw is 'day' | 'week' | 'month' =>
  raw === 'day' || raw === 'week' || raw === 'month'

/** The sub-modes in effect: a missing or unknown one is the default of `entityType`'s lists. */
export function resolveViewSubModes(raw: RawViewSubModes, entityType: EntityType): Required<ViewSubModes> {
  const defaults = DEFAULT_VIEW_SUB_MODES[entityType]
  return {
    calendarMode: isSubMode(raw.calendarMode) ? raw.calendarMode : defaults.calendarMode,
    timelineZoom: isSubMode(raw.timelineZoom) ? raw.timelineZoom : defaults.timelineZoom,
  }
}

/** The sub-modes as stored: only those that differ from the default. */
export function normalizeViewSubModes(raw: RawViewSubModes, entityType: EntityType): ViewSubModes {
  const defaults = DEFAULT_VIEW_SUB_MODES[entityType]
  const { calendarMode, timelineZoom } = resolveViewSubModes(raw, entityType)
  return {
    ...(calendarMode !== defaults.calendarMode ? { calendarMode } : {}),
    ...(timelineZoom !== defaults.timelineZoom ? { timelineZoom } : {}),
  }
}

/** A copy of `view` with its sub-modes as stored (`normalizeViewSubModes`). */
export function withNormalizedSubModes<T extends ViewSubModes>(view: T, entityType: EntityType): T {
  const next = { ...view }
  delete next.calendarMode
  delete next.timelineZoom
  return Object.assign(next, normalizeViewSubModes(view, entityType))
}

function sameViewSubModes(a: ViewSubModes, b: ViewSubModes, entityType: EntityType): boolean {
  const left = resolveViewSubModes(a, entityType)
  const right = resolveViewSubModes(b, entityType)
  return left.calendarMode === right.calendarMode && left.timelineZoom === right.timelineZoom
}

export function isDateLayout(viewMode: ProjectViewMode): viewMode is 'calendar' | 'timeline' {
  return viewMode === 'calendar' || viewMode === 'timeline'
}

/**
 * The layout that draws `viewMode` as rows or cards. Calendar and Timeline are drawn as List where
 * they are not available, without changing the stored `viewMode`.
 */
export function toRowLayout<T extends ProjectViewMode>(viewMode: T): Exclude<T, 'calendar' | 'timeline'> | 'list' {
  return isDateLayout(viewMode) ? 'list' : (viewMode as Exclude<T, 'calendar' | 'timeline'>)
}

/** The layout `viewMode` is drawn as in a list that has the Calendar, or not (`hasCalendar`). */
export function toShownLayout<T extends ProjectViewMode>(
  viewMode: T,
  hasCalendar: boolean
): Exclude<T, 'calendar' | 'timeline'> | 'list' | 'calendar' {
  return hasCalendar && viewMode === 'calendar' ? 'calendar' : toRowLayout(viewMode)
}

export function createSavedViewFromState(
  name: string,
  snapshot: ViewStateSnapshot,
  existingViews: readonly SavedView[],
  id?: string
): SavedView {
  return {
    id: id && id.trim() ? id.trim() : createSavedViewId(existingViews),
    name: name.trim(),
    preset: normalizeViewPreset(snapshot.preset),
    viewMode: normalizeTaskViewMode(snapshot.viewMode),
    ...normalizeViewSubModes(snapshot, 'task'),
    filter: cloneFilterState(snapshot.filter),
    showSubtasks: snapshot.showSubtasks,
    showClosedSubtasks: snapshot.showClosedSubtasks === true,
  }
}

export function applySavedViewToState(
  view: SavedView,
  _settings: PluginSettings
): ViewStateSnapshot {
  return {
    preset: normalizeViewPreset(view.preset),
    viewMode: normalizeTaskViewMode(view.viewMode),
    ...normalizeViewSubModes(view, 'task'),
    filter: cloneFilterState(view.filter),
    showSubtasks: view.showSubtasks,
    showClosedSubtasks: view.showClosedSubtasks === true,
  }
}

function sameStringSet(a: readonly string[], b: readonly string[], caseInsensitive: boolean): boolean {
  const norm = (list: readonly string[]) => {
    const out = new Set<string>()
    for (const item of list) {
      out.add(caseInsensitive ? item.toLowerCase() : item)
    }
    return out
  }
  const setA = norm(a)
  const setB = norm(b)
  if (setA.size !== setB.size) return false
  for (const val of setA) {
    if (!setB.has(val)) return false
  }
  return true
}

export function isSavedViewModified(
  view: SavedView,
  current: ViewStateSnapshot,
  _settings: PluginSettings
): boolean {
  if (normalizeViewPreset(view.preset) !== normalizeViewPreset(current.preset)) return true
  if (normalizeTaskViewMode(view.viewMode) !== normalizeTaskViewMode(current.viewMode)) return true
  if (!sameViewSubModes(view, current, 'task')) return true
  if (view.showSubtasks !== current.showSubtasks) return true
  if ((view.showClosedSubtasks === true) !== (current.showClosedSubtasks === true)) return true
  if (view.filter.search.trim() !== current.filter.search.trim()) return true
  if (view.filter.groupBy !== current.filter.groupBy) return true
  const viewSortBy = normalizeTaskSortBy(view.filter.sortBy)
  const curSortBy = normalizeTaskSortBy(current.filter.sortBy)
  if (viewSortBy !== curSortBy) return true
  if (
    viewSortBy !== 'custom' &&
    normalizeSortDirection(view.filter.sortDir) !== normalizeSortDirection(current.filter.sortDir)
  ) {
    return true
  }
  if (view.filter.showCompleted !== current.filter.showCompleted) return true
  if (!sameStringSet(view.filter.statuses, current.filter.statuses, true)) return true
  if (!sameStringSet(view.filter.statusGroups, current.filter.statusGroups, true)) return true
  if (!sameStringSet(view.filter.priorities, current.filter.priorities, false)) return true
  if (!sameStringSet(view.filter.labels, current.filter.labels, true)) return true
  if (!sameStringSet(view.filter.projects, current.filter.projects, true)) return true
  if (!sameStringSet(view.filter.dueStates, current.filter.dueStates, false)) return true
  if (!sameCustomPropertyFilters(view.filter.customFilters, current.filter.customFilters)) return true
  return false
}

export function sanitizeSavedViews(raw: unknown, defaultGroupBy: HubGroupBy): SavedView[] {
  if (!Array.isArray(raw)) return []

  const out: SavedView[] = []
  const seenNames = new Set<string>()
  const seenIds = new Set<string>()

  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const rec = item as Record<string, unknown>
    const name = typeof rec.name === 'string' ? rec.name.trim() : ''
    if (!name) continue

    const nameKey = name.toLowerCase()
    if (seenNames.has(nameKey)) continue

    let id = typeof rec.id === 'string' ? rec.id.trim() : ''
    if (!id || seenIds.has(id)) {
      id = createSavedViewId(out)
    }

    seenNames.add(nameKey)
    seenIds.add(id)
    out.push({
      id,
      name,
      preset: normalizeViewPreset(rec.preset),
      viewMode: normalizeTaskViewMode(rec.viewMode),
      ...normalizeViewSubModes(rec, 'task'),
      filter: sanitizeFilterState(rec.filter, defaultGroupBy),
      showSubtasks: rec.showSubtasks !== false,
      showClosedSubtasks: rec.showClosedSubtasks === true,
    })
  }

  return out
}

export function upsertSavedView(views: readonly SavedView[], next: SavedView): SavedView[] {
  const idx = views.findIndex((v) => v.id === next.id)
  const cloned: SavedView = {
    ...withNormalizedSubModes(next, 'task'),
    viewMode: normalizeTaskViewMode(next.viewMode),
    filter: cloneFilterState(next.filter),
  }
  if (idx >= 0) {
    const copy = [...views]
    copy[idx] = cloned
    return copy
  }
  return [...views, cloned]
}

export function renameSavedView(
  views: readonly SavedView[],
  id: string,
  nextName: string
): SavedView[] {
  const trimmed = nextName.trim()
  if (!trimmed) return [...views]
  return views.map((v) => (v.id === id ? { ...v, name: trimmed } : v))
}

export function deleteSavedView(views: readonly SavedView[], id: string): SavedView[] {
  return views.filter((v) => v.id !== id)
}

export function createDuplicateSavedViewName(
  views: ReadonlyArray<{ id: string; name: string }>,
  sourceName: string
): string {
  const trimmed = sourceName.trim() || 'View'
  const match = trimmed.match(/^(.*?)\s+\((\d{1,3})\)$/)
  const base = match && match[1].trim() ? match[1].trim() : trimmed
  let num = match ? Math.max(1, Number(match[2]) + 1) : 1
  let candidate = `${base} (${num})`
  while (hasDuplicateSavedViewName(views, candidate)) {
    num++
    candidate = `${base} (${num})`
  }
  return candidate
}

function insertDuplicateAfter<T extends { id: string; name: string }>(
  views: readonly T[],
  id: string,
  cloneWith: (src: T, nextName: string) => T
): { views: T[]; duplicated: T | null } {
  const idx = views.findIndex((v) => v.id === id)
  if (idx < 0) return { views: [...views], duplicated: null }
  const src = views[idx]
  const nextName = createDuplicateSavedViewName(views, src.name)
  const duplicated = cloneWith(src, nextName)
  const next = [...views]
  next.splice(idx + 1, 0, duplicated)
  return { views: next, duplicated }
}

export function duplicateSavedView(
  views: readonly SavedView[],
  id: string
): { views: SavedView[]; duplicated: SavedView | null } {
  return insertDuplicateAfter(views, id, (src, nextName) => ({
    ...src,
    id: createSavedViewId(views),
    name: nextName,
    viewMode: normalizeTaskViewMode(src.viewMode),
    filter: cloneFilterState(src.filter),
  }))
}

/**
 * Applies a status rename/delete to a status filter selection, dropping deleted and blank
 * names and de-duplicating case-insensitively.
 */
export function rewriteStatusFilterList(
  statuses: readonly string[],
  renamedMap: ReadonlyMap<string, string>,
  deletedLower: ReadonlySet<string>
): { updated: string[]; changed: boolean } {
  if (!statuses || statuses.length === 0) {
    return { updated: [], changed: false }
  }
  const updated: string[] = []
  const seen = new Set<string>()
  let changed = false

  for (const rawStatus of statuses) {
    const lower = rawStatus.trim().toLowerCase()
    if (!lower) {
      changed = true
      continue
    }
    if (deletedLower.has(lower)) {
      changed = true
      continue
    }
    const renamed = renamedMap.get(lower)
    const finalName = renamed ?? rawStatus
    if (renamed && renamed !== rawStatus) {
      changed = true
    }
    const finalLower = finalName.trim().toLowerCase()
    if (seen.has(finalLower)) {
      changed = true
      continue
    }
    seen.add(finalLower)
    updated.push(finalName)
  }

  return { updated, changed }
}

export function rewriteSavedViewsForStatusChanges(
  views: readonly SavedView[],
  renamedMap: ReadonlyMap<string, string>,
  deletedLower: ReadonlySet<string>
): { views: SavedView[]; changed: boolean } {
  if (renamedMap.size === 0 && deletedLower.size === 0) {
    return { views: [...views], changed: false }
  }

  let changed = false
  const nextViews = views.map((view) => {
    const { updated, changed: viewChanged } = rewriteStatusFilterList(
      view.filter.statuses,
      renamedMap,
      deletedLower
    )
    if (!viewChanged) return view
    changed = true
    return {
      ...view,
      filter: {
        ...view.filter,
        statuses: updated,
      },
    }
  })

  return { views: nextViews, changed }
}

// =============================================================================
// Notion-Style Saved Views Overflow & Fixed-Length Label Truncation
// =============================================================================

export const MAX_SAVED_VIEW_LABEL_CHARS = 20
export const MAX_TABLE_BADGE_CHARS = 20

/**
 * Truncates long saved view names at a fixed character length so short names
 * (<= maxChars) are never truncated and long names always stay compact.
 */
export function formatSavedViewTabLabel(
  name: string,
  maxChars = MAX_SAVED_VIEW_LABEL_CHARS
): string {
  const trimmed = name.trim()
  if (trimmed.length <= maxChars) return trimmed
  if (maxChars <= 1) return '…'
  return `${trimmed.slice(0, maxChars - 1).trimEnd()}…`
}

/**
 * Truncates table column badge labels (such as project names and status names)
 * to at most `maxChars` characters, ending with `...`, so fixed-width columns
 * never wrap or overflow.
 */
export function formatTableBadgeLabel(
  label: string,
  maxChars = MAX_TABLE_BADGE_CHARS
): string {
  const trimmed = label.trim()
  if (trimmed.length <= maxChars) return trimmed
  if (maxChars <= 3) return '...'.slice(0, Math.max(0, maxChars))
  return `${trimmed.slice(0, maxChars - 3).trimEnd()}...`
}

export interface SavedViewsOverflowInput {
  viewIds: readonly string[]
  naturalWidths: readonly number[]
  availableWidth: number
  inlineSaveWidth: number
  compactSaveWidth: number
  moreButtonWidth: number
  gap: number
  activeViewId: string | null
  minVisible?: number
}

export interface SavedViewsOverflowResult {
  visibleIndices: number[]
  hiddenCount: number
  isOverflowing: boolean
  useCompactSave: boolean
}

/**
 * Computes which saved view tabs fit at their full (non-shrunk) widths,
 * collapsing excess views into the "N more..." menu and promoting an active
 * overflowed view to the last visible tab slot.
 */
export function computeSavedViewsOverflowLayout(
  input: SavedViewsOverflowInput
): SavedViewsOverflowResult {
  const k = input.viewIds.length
  if (k === 0) {
    return {
      visibleIndices: [],
      hiddenCount: 0,
      isOverflowing: false,
      useCompactSave: false,
    }
  }

  if (input.availableWidth <= 0) {
    return {
      visibleIndices: input.viewIds.map((_, i) => i),
      hiddenCount: 0,
      isOverflowing: false,
      useCompactSave: false,
    }
  }

  const minVis = Math.max(1, Math.min(input.minVisible ?? 1, k))
  const gap = Math.max(0, input.gap)
  const nat = input.viewIds.map((_, i) => {
    const w = input.naturalWidths[i]
    return Number.isFinite(w) && w > 0 ? w : 0
  })

  const allIndices = input.viewIds.map((_, i) => i)
  const sumAll = allIndices.reduce((acc, i) => acc + nat[i], 0)
  const budgetAllFull = input.availableWidth - input.inlineSaveWidth - k * gap
  const budgetAllCompact = input.availableWidth - input.compactSaveWidth - k * gap

  if (sumAll <= budgetAllFull) {
    return {
      visibleIndices: allIndices,
      hiddenCount: 0,
      isOverflowing: false,
      useCompactSave: false,
    }
  }

  if (sumAll <= budgetAllCompact) {
    return {
      visibleIndices: allIndices,
      hiddenCount: 0,
      isOverflowing: false,
      useCompactSave: true,
    }
  }

  if (k <= minVis) {
    return {
      visibleIndices: allIndices,
      hiddenCount: 0,
      isOverflowing: false,
      useCompactSave: true,
    }
  }

  const activeIndex = input.activeViewId ? input.viewIds.indexOf(input.activeViewId) : -1
  const buildCandidate = (n: number): number[] =>
    activeIndex >= n
      ? [...Array.from({ length: n - 1 }, (_, i) => i), activeIndex]
      : Array.from({ length: n }, (_, i) => i)

  let chosenN = minVis
  for (let n = k - 1; n >= minVis; n--) {
    const candidate = buildCandidate(n)
    const tabsBudget =
      input.availableWidth - input.moreButtonWidth - input.compactSaveWidth - (n + 1) * gap
    const sumNat = candidate.reduce((acc, idx) => acc + nat[idx], 0)
    if (sumNat <= tabsBudget) {
      chosenN = n
      break
    }
  }

  const visibleIndices = buildCandidate(chosenN)
  return {
    visibleIndices,
    hiddenCount: k - chosenN,
    isOverflowing: true,
    useCompactSave: true,
  }
}

export interface SavedViewDrop {
  targetId: string
  position: 'before' | 'after'
}

/**
 * Where dropping `movedId` next to the shown view `targetId` puts it in the saved order, or `null`
 * when that would not visibly move it. `visibleIds` are the views shown, in display order.
 *
 * An overflowed active view shown in the last slot (see `computeSavedViewsOverflowLayout`) is not
 * at its saved position, so a drop beside it is placed next to its shown neighbor instead.
 */
export function planSavedViewDrop(
  viewIds: readonly string[],
  visibleIds: readonly string[],
  movedId: string,
  targetId: string,
  position: 'before' | 'after'
): SavedViewDrop | null {
  const from = visibleIds.indexOf(movedId)
  if (from < 0 || targetId === movedId) return null
  const others = visibleIds.filter((id) => id !== movedId)
  const targetIndex = others.indexOf(targetId)
  if (targetIndex < 0) return null

  const lastId = visibleIds[visibleIds.length - 1]
  const isLastPromoted = viewIds.indexOf(lastId) !== visibleIds.length - 1
  const anchors = isLastPromoted ? others.filter((id) => id !== lastId) : others
  const slot = Math.min(position === 'after' ? targetIndex + 1 : targetIndex, anchors.length)
  if (anchors.length === 0 || slot === from) return null
  return slot === 0
    ? { targetId: anchors[0], position: 'before' }
    : { targetId: anchors[slot - 1], position: 'after' }
}

/** Moves a view next to another one. Returns `views` itself when nothing changes. */
export function moveSavedView<T extends { id: string }>(
  views: readonly T[],
  movedId: string,
  { targetId, position }: SavedViewDrop
): readonly T[] {
  const moved = views.find((v) => v.id === movedId)
  const next = views.filter((v) => v.id !== movedId)
  const targetIndex = next.findIndex((v) => v.id === targetId)
  if (!moved || targetIndex < 0) return views
  next.splice(position === 'after' ? targetIndex + 1 : targetIndex, 0, moved)
  return next.every((v, i) => v === views[i]) ? views : next
}

// =============================================================================
// Project Saved Views Pure Helpers
// =============================================================================

const PROJECT_SORT_BY_MAP: Record<string, ProjectSortBy> = {
  default: 'default',
  id: 'id',
  status: 'status',
  priority: 'priority',
  targetdate: 'targetDate',
  startdate: 'startDate',
  created: 'created',
  edited: 'edited',
  statuschanged: 'statusChanged',
  name: 'name',
}

export function normalizeProjectSortBy(raw: unknown): ProjectSortBy {
  if (typeof raw !== 'string') return 'default'
  const propKey = parseCustomPropertySortBy(raw)
  if (propKey) return customPropertySortBy(propKey)
  return PROJECT_SORT_BY_MAP[raw.trim().toLowerCase()] ?? 'default'
}

export function normalizeProjectViewMode(raw: unknown): ProjectViewMode {
  return raw === 'list' || raw === 'grid' || raw === 'calendar' || raw === 'timeline' ? raw : 'table'
}

function sanitizeProjectFilterState(raw: unknown): ProjectFilterState {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const statusGroups = sanitizeStringList(src.statusGroups).filter((g): g is StatusGroupId =>
    VALID_STATUS_GROUPS.has(g as StatusGroupId)
  )
  const priorities = sanitizeStringList(src.priorities).filter((p): p is Priority | 'None' =>
    VALID_PRIORITIES.has(p as Priority | 'None')
  )
  const targetDueStates = sanitizeStringList(src.targetDueStates).filter((d): d is DueFilter =>
    VALID_DUE_FILTERS.has(d as DueFilter)
  )

  return {
    search: typeof src.search === 'string' ? src.search : '',
    groupBy: normalizeProjectGroupBy(src.groupBy),
    sortBy: normalizeProjectSortBy(src.sortBy),
    sortDir: normalizeSortDirection(src.sortDir),
    statuses: sanitizeStringList(src.statuses),
    statusGroups,
    priorities,
    labels: sanitizeStringList(src.labels),
    targetDueStates,
    ...customFiltersField(sanitizeCustomPropertyFilters(src.customFilters)),
  }
}

export function cloneProjectFilterState(filter: ProjectFilterState): ProjectFilterState {
  return {
    search: filter.search,
    groupBy: normalizeProjectGroupBy(filter.groupBy),
    sortBy: normalizeProjectSortBy(filter.sortBy),
    sortDir: normalizeSortDirection(filter.sortDir),
    statuses: [...filter.statuses],
    statusGroups: [...filter.statusGroups],
    priorities: [...filter.priorities],
    labels: [...filter.labels],
    targetDueStates: [...filter.targetDueStates],
    ...customFiltersField(cloneCustomPropertyFilters(filter.customFilters)),
  }
}

export interface ProjectViewStateSnapshot extends ViewSubModes {
  preset: StatusGroupTab
  viewMode: ProjectViewMode
  filter: ProjectFilterState
}

export function hasDuplicateProjectSavedViewName(
  views: readonly ProjectSavedView[],
  candidateName: string,
  excludeId?: string
): boolean {
  return hasDuplicateSavedViewName(views, candidateName, excludeId)
}

export function createProjectSavedViewId(existingViews: readonly ProjectSavedView[]): string {
  const existingIds = new Set(existingViews.map((v) => v.id))
  const stamp = Date.now().toString(36)
  let seq = existingViews.length + 1
  let candidate = `pview-${stamp}-${seq}`
  while (existingIds.has(candidate)) {
    seq++
    candidate = `pview-${stamp}-${seq}`
  }
  return candidate
}

export function createProjectSavedViewFromState(
  name: string,
  snapshot: ProjectViewStateSnapshot,
  existingViews: readonly ProjectSavedView[],
  id?: string
): ProjectSavedView {
  return {
    id: id && id.trim() ? id.trim() : createProjectSavedViewId(existingViews),
    name: name.trim(),
    preset: normalizeViewPreset(snapshot.preset),
    viewMode: normalizeProjectViewMode(snapshot.viewMode),
    ...normalizeViewSubModes(snapshot, 'project'),
    filter: cloneProjectFilterState(snapshot.filter),
  }
}

export function applyProjectSavedViewToState(view: ProjectSavedView): ProjectViewStateSnapshot {
  return {
    preset: normalizeViewPreset(view.preset),
    viewMode: normalizeProjectViewMode(view.viewMode),
    ...normalizeViewSubModes(view, 'project'),
    filter: cloneProjectFilterState(view.filter),
  }
}

export function isProjectSavedViewModified(
  view: ProjectSavedView,
  current: ProjectViewStateSnapshot
): boolean {
  if (normalizeViewPreset(view.preset) !== normalizeViewPreset(current.preset)) return true
  if (normalizeProjectViewMode(view.viewMode) !== normalizeProjectViewMode(current.viewMode)) return true
  if (!sameViewSubModes(view, current, 'project')) return true
  if (view.filter.search.trim() !== current.filter.search.trim()) return true
  if (normalizeProjectGroupBy(view.filter.groupBy) !== normalizeProjectGroupBy(current.filter.groupBy)) {
    return true
  }
  const viewSortBy = normalizeProjectSortBy(view.filter.sortBy)
  const curSortBy = normalizeProjectSortBy(current.filter.sortBy)
  if (viewSortBy !== curSortBy) return true
  if (
    viewSortBy !== 'default' &&
    normalizeSortDirection(view.filter.sortDir) !== normalizeSortDirection(current.filter.sortDir)
  ) {
    return true
  }
  if (!sameStringSet(view.filter.statuses, current.filter.statuses, true)) return true
  if (!sameStringSet(view.filter.statusGroups, current.filter.statusGroups, true)) return true
  if (!sameStringSet(view.filter.priorities, current.filter.priorities, false)) return true
  if (!sameStringSet(view.filter.labels, current.filter.labels, true)) return true
  if (!sameStringSet(view.filter.targetDueStates, current.filter.targetDueStates, false)) return true
  if (!sameCustomPropertyFilters(view.filter.customFilters, current.filter.customFilters)) return true
  return false
}

export function sanitizeProjectSavedViews(raw: unknown): ProjectSavedView[] {
  if (!Array.isArray(raw)) return []

  const out: ProjectSavedView[] = []
  const seenNames = new Set<string>()
  const seenIds = new Set<string>()

  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const rec = item as Record<string, unknown>
    const name = typeof rec.name === 'string' ? rec.name.trim() : ''
    if (!name) continue

    const nameKey = name.toLowerCase()
    if (seenNames.has(nameKey)) continue

    let id = typeof rec.id === 'string' ? rec.id.trim() : ''
    if (!id || seenIds.has(id)) {
      id = createProjectSavedViewId(out)
    }

    seenNames.add(nameKey)
    seenIds.add(id)
    out.push({
      id,
      name,
      preset: normalizeViewPreset(rec.preset),
      viewMode: normalizeProjectViewMode(rec.viewMode),
      ...normalizeViewSubModes(rec, 'project'),
      filter: sanitizeProjectFilterState(rec.filter),
    })
  }

  return out
}

export function upsertProjectSavedView(
  views: readonly ProjectSavedView[],
  next: ProjectSavedView
): ProjectSavedView[] {
  const idx = views.findIndex((v) => v.id === next.id)
  const cloned: ProjectSavedView = {
    ...withNormalizedSubModes(next, 'project'),
    filter: cloneProjectFilterState(next.filter),
  }
  if (idx >= 0) {
    const copy = [...views]
    copy[idx] = cloned
    return copy
  }
  return [...views, cloned]
}

export function renameProjectSavedView(
  views: readonly ProjectSavedView[],
  id: string,
  nextName: string
): ProjectSavedView[] {
  const trimmed = nextName.trim()
  if (!trimmed) return [...views]
  return views.map((v) => (v.id === id ? { ...v, name: trimmed } : v))
}

export function deleteProjectSavedView(
  views: readonly ProjectSavedView[],
  id: string
): ProjectSavedView[] {
  return views.filter((v) => v.id !== id)
}

export function duplicateProjectSavedView(
  views: readonly ProjectSavedView[],
  id: string
): { views: ProjectSavedView[]; duplicated: ProjectSavedView | null } {
  return insertDuplicateAfter(views, id, (src, nextName) => ({
    ...src,
    id: createProjectSavedViewId(views),
    name: nextName,
    filter: cloneProjectFilterState(src.filter),
  }))
}

export function rewriteProjectSavedViewsForStatusChanges(
  views: readonly ProjectSavedView[],
  renamedMap: ReadonlyMap<string, string>,
  deletedLower: ReadonlySet<string>
): { views: ProjectSavedView[]; changed: boolean } {
  if (renamedMap.size === 0 && deletedLower.size === 0) {
    return { views: [...views], changed: false }
  }

  let changed = false
  const nextViews = views.map((view) => {
    const { updated, changed: viewChanged } = rewriteStatusFilterList(
      view.filter.statuses,
      renamedMap,
      deletedLower
    )
    if (!viewChanged) return view
    changed = true
    return {
      ...view,
      filter: {
        ...view.filter,
        statuses: updated,
      },
    }
  })

  return { views: nextViews, changed }
}

// =============================================================================
// Persisted Hub View State (Tasks & Projects across sessions)
// =============================================================================

export function cloneHubViewState(state: HubViewState): HubViewState {
  return {
    activePane: state.activePane === 'projects' ? 'projects' : 'tasks',
    tasks: {
      preset: normalizeViewPreset(state.tasks.preset),
      activeViewId:
        typeof state.tasks.activeViewId === 'string' && state.tasks.activeViewId.trim()
          ? state.tasks.activeViewId.trim()
          : null,
      viewMode: normalizeTaskViewMode(state.tasks.viewMode),
      ...normalizeViewSubModes(state.tasks, 'task'),
      showSubtasks: state.tasks.showSubtasks !== false,
      showClosedSubtasks: state.tasks.showClosedSubtasks === true,
      filter: cloneFilterState(state.tasks.filter),
    },
    projects: {
      preset: normalizeViewPreset(state.projects.preset),
      activeViewId:
        typeof state.projects.activeViewId === 'string' && state.projects.activeViewId.trim()
          ? state.projects.activeViewId.trim()
          : null,
      viewMode: normalizeProjectViewMode(state.projects.viewMode),
      ...normalizeViewSubModes(state.projects, 'project'),
      filter: cloneProjectFilterState(state.projects.filter),
    },
  }
}

export function sanitizeHubViewState(
  raw: unknown,
  defaultGroupBy: HubGroupBy
): HubViewState | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return undefined
  }
  const src = raw as Record<string, unknown>
  const tasksSrc =
    src.tasks && typeof src.tasks === 'object' && !Array.isArray(src.tasks)
      ? (src.tasks as Record<string, unknown>)
      : {}
  const projectsSrc =
    src.projects && typeof src.projects === 'object' && !Array.isArray(src.projects)
      ? (src.projects as Record<string, unknown>)
      : {}

  const activeTaskViewId =
    typeof tasksSrc.activeViewId === 'string' && tasksSrc.activeViewId.trim()
      ? tasksSrc.activeViewId.trim()
      : null
  const activeProjectViewId =
    typeof projectsSrc.activeViewId === 'string' && projectsSrc.activeViewId.trim()
      ? projectsSrc.activeViewId.trim()
      : null

  return {
    activePane: src.activePane === 'projects' ? 'projects' : 'tasks',
    tasks: {
      preset: normalizeViewPreset(tasksSrc.preset),
      activeViewId: activeTaskViewId,
      viewMode: normalizeTaskViewMode(tasksSrc.viewMode),
      ...normalizeViewSubModes(tasksSrc, 'task'),
      showSubtasks: tasksSrc.showSubtasks !== false,
      showClosedSubtasks: tasksSrc.showClosedSubtasks === true,
      filter: sanitizeFilterState(tasksSrc.filter, defaultGroupBy),
    },
    projects: {
      preset: normalizeViewPreset(projectsSrc.preset),
      activeViewId: activeProjectViewId,
      viewMode: normalizeProjectViewMode(projectsSrc.viewMode),
      ...normalizeViewSubModes(projectsSrc, 'project'),
      filter: sanitizeProjectFilterState(projectsSrc.filter),
    },
  }
}

/** The parts of a `StatusMigrationPlan` that affect status filter selections. */
export interface StatusFilterChanges {
  renamedMap: ReadonlyMap<string, string>
  deletedLower: ReadonlySet<string>
}

/**
 * Applies Task and Project status renames/deletes to the persisted Hub view filters.
 * A pane with no changes is left untouched; `changed: false` returns the input object.
 */
export function rewriteHubViewStateForStatusChanges(
  hubViewState: HubViewState | undefined,
  taskChanges: StatusFilterChanges,
  projectChanges: StatusFilterChanges
): { changed: boolean; hubViewState: HubViewState | undefined } {
  if (!hubViewState) return { changed: false, hubViewState }

  const rewritePane = <P extends { filter: { statuses: string[] } }>(
    pane: P,
    { renamedMap, deletedLower }: StatusFilterChanges
  ): P => {
    if (renamedMap.size === 0 && deletedLower.size === 0) return pane
    const { updated, changed } = rewriteStatusFilterList(
      pane.filter.statuses,
      renamedMap,
      deletedLower
    )
    return changed ? { ...pane, filter: { ...pane.filter, statuses: updated } } : pane
  }

  const tasks = rewritePane(hubViewState.tasks, taskChanges)
  const projects = rewritePane(hubViewState.projects, projectChanges)
  if (tasks === hubViewState.tasks && projects === hubViewState.projects) {
    return { changed: false, hubViewState }
  }
  return { changed: true, hubViewState: { ...hubViewState, tasks, projects } }
}

/** The saved views and persisted Hub view a graph-wide rename / delete rewrites (see `mapViewStateFilters`). */
export interface FilterViewState {
  savedViews: readonly SavedView[]
  projectSavedViews: readonly ProjectSavedView[]
  hubViewState?: HubViewState
}

/**
 * Applies `task` to every Task filter (saved views, Hub tasks pane) and `project` to every
 * Project filter (project saved views, Hub projects pane). Each function returns its filter
 * itself when unchanged; only the fields that changed are returned, as new objects.
 */
export function mapViewStateFilters(
  state: FilterViewState,
  task: (filter: FilterState) => FilterState,
  project: (filter: ProjectFilterState) => ProjectFilterState
): { savedViews?: SavedView[]; projectSavedViews?: ProjectSavedView[]; hubViewState?: HubViewState } {
  const out: ReturnType<typeof mapViewStateFilters> = {}
  const mapViews = <V extends { filter: F }, F>(views: readonly V[], fn: (filter: F) => F): V[] | undefined => {
    let changed = false
    const next = views.map((v) => {
      const filter = fn(v.filter)
      if (filter === v.filter) return v
      changed = true
      return { ...v, filter }
    })
    return changed ? next : undefined
  }
  const savedViews = mapViews(state.savedViews, task)
  if (savedViews) out.savedViews = savedViews
  const projectSavedViews = mapViews(state.projectSavedViews, project)
  if (projectSavedViews) out.projectSavedViews = projectSavedViews
  const hub = state.hubViewState
  if (hub) {
    const tf = task(hub.tasks.filter)
    const pf = project(hub.projects.filter)
    if (tf !== hub.tasks.filter || pf !== hub.projects.filter) {
      out.hubViewState = { ...hub, tasks: { ...hub.tasks, filter: tf }, projects: { ...hub.projects, filter: pf } }
    }
  }
  return out
}

/**
 * Custom property key renames (Settings) applied to the saved filter/sort state that names
 * keys: `customFilters` and `prop:<key>` sorts of saved views, the persisted Hub view, and
 * `viewSorts` (all Task sorts). `taskRenames` / `projectRenames` hold the renames whose
 * definition applies to that entity type. Returns only the fields that changed.
 */
export function rewriteViewStateForCustomPropertyKeyRenames(
  state: FilterViewState & { viewSorts: Readonly<Record<string, ViewSortConfig>> },
  taskRenames: CustomPropertyKeyRenames,
  projectRenames: CustomPropertyKeyRenames
): ReturnType<typeof mapViewStateFilters> & { viewSorts?: Record<string, ViewSortConfig> } {
  const out: ReturnType<typeof rewriteViewStateForCustomPropertyKeyRenames> = mapViewStateFilters(
    state,
    (f) => renameCustomPropertyKeysInFilter(f, taskRenames),
    (f) => renameCustomPropertyKeysInFilter(f, projectRenames)
  )
  let sortsChanged = false
  const viewSorts: Record<string, ViewSortConfig> = {}
  for (const [k, cfg] of Object.entries(state.viewSorts)) {
    const sortBy = renameCustomPropertySortBy(cfg.sortBy, taskRenames)
    if (sortBy !== cfg.sortBy) sortsChanged = true
    viewSorts[k] = sortBy === cfg.sortBy ? cfg : { ...cfg, sortBy }
  }
  if (sortsChanged) out.viewSorts = viewSorts
  return out
}
