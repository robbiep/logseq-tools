import { sanitizeCustomPropertyDefs } from './customProperties'
import { DEFAULT_NOTIFICATION_SETTINGS, parseNotificationSettings } from './notifications'
import { DEFAULT_NEW_TASK_SHORTCUT, normalizeNewTaskShortcut } from './shortcut'
import {
  ALL_STATUS_GROUP_TAB,
  type EntityType,
  type GraphState,
  type HubGroupBy,
  type PluginSettings,
  type Priority,
  type ProjectStatusCategory,
  type StatusCategory,
  type StatusDefinition,
  type StatusGroupDefinition,
  type StatusGroupId,
  type StatusGroupTab,
  type StatusIconId,
  type StatusIconMeta,
  type TaskStatusCategory,
} from './types'
import {
  sanitizeHubViewState,
  sanitizeProjectSavedViews,
  sanitizeSavedViews,
  sanitizeViewSortsMap,
} from './views'

/**
 * Fixed higher-level status groups (users cannot create, rename, or delete groups).
 * Ordered for Hub tabs: Active | Backlog | Closed (+ All).
 */
export const FIXED_STATUS_GROUPS: readonly StatusGroupDefinition[] = [
  { id: 'active', name: 'Active', isClosed: false },
  { id: 'backlog', name: 'Backlog', isClosed: false },
  { id: 'closed', name: 'Closed', isClosed: true },
]

/**
 * Lifecycle order for Settings drag-and-drop buckets: Backlog -> Active -> Closed.
 */
export const SETTINGS_STATUS_GROUP_ORDER: readonly StatusGroupDefinition[] = [
  { id: 'backlog', name: 'Backlog', isClosed: false },
  { id: 'active', name: 'Active', isClosed: false },
  { id: 'closed', name: 'Closed', isClosed: true },
]

export const DEFAULT_TASK_STATUS_GROUPS: StatusGroupDefinition[] = FIXED_STATUS_GROUPS.map((g) => ({
  ...g,
}))

export const DEFAULT_PROJECT_STATUS_GROUPS: StatusGroupDefinition[] = FIXED_STATUS_GROUPS.map(
  (g) => ({ ...g })
)

export const STATUS_ICON_CATALOG: readonly StatusIconMeta[] = [
  // Status & Progress
  {
    id: 'circle-dashed',
    label: 'Backlog (Dashed Circle)',
    section: 'Status & Progress',
    keywords: ['backlog', 'dashed', 'dotted', 'unplanned', 'idea'],
  },
  {
    id: 'circle',
    label: 'Open Circle',
    section: 'Status & Progress',
    keywords: ['todo', 'open', 'planned', 'unstarted', 'empty'],
  },
  {
    id: 'circle-dot',
    label: 'Ready (Dot Circle)',
    section: 'Status & Progress',
    keywords: ['ready', 'queued', 'dot', 'selected', 'next'],
  },
  {
    id: 'circle-half',
    label: 'In Progress (Half Circle)',
    section: 'Status & Progress',
    keywords: ['progress', 'active', 'started', 'doing', 'working'],
  },
  {
    id: 'circle-three-quarters',
    label: 'Almost Done (75%)',
    section: 'Status & Progress',
    keywords: ['progress', 'almost', 'nearly', 'review', 'finishing'],
  },
  {
    id: 'pause-circle',
    label: 'Paused / Waiting',
    section: 'Status & Progress',
    keywords: ['waiting', 'paused', 'hold', 'blocked', 'pause'],
  },
  {
    id: 'check-circle',
    label: 'Completed (Filled Check)',
    section: 'Status & Progress',
    keywords: ['done', 'complete', 'completed', 'finished', 'closed', 'check'],
  },
  {
    id: 'check-circle-outline',
    label: 'Check Circle Outline',
    section: 'Status & Progress',
    keywords: ['done', 'complete', 'verified', 'check', 'ok'],
  },
  {
    id: 'x-circle',
    label: 'Canceled (X Circle)',
    section: 'Status & Progress',
    keywords: ['canceled', 'cancelled', 'closed', 'dropped', 'close', 'x'],
  },
  {
    id: 'minus-circle',
    label: 'Blocked (Minus Circle)',
    section: 'Status & Progress',
    keywords: ['blocked', 'minus', 'stopped', 'remove', 'skip'],
  },
  {
    id: 'clock',
    label: 'Clock / Waiting',
    section: 'Status & Progress',
    keywords: ['clock', 'time', 'waiting', 'scheduled', 'later', 'pending'],
  },
  {
    id: 'hourglass',
    label: 'Hourglass / Pending',
    section: 'Status & Progress',
    keywords: ['hourglass', 'pending', 'waiting', 'delay'],
  },

  // Workflow
  {
    id: 'play',
    label: 'Play / Started',
    section: 'Workflow',
    keywords: ['play', 'start', 'active', 'running', 'go'],
  },
  {
    id: 'loader',
    label: 'Spinner / Working',
    section: 'Workflow',
    keywords: ['loader', 'spinner', 'working', 'progress', 'building'],
  },
  {
    id: 'eye',
    label: 'Eye / In Review',
    section: 'Workflow',
    keywords: ['eye', 'review', 'watching', 'inspect', 'pr'],
  },
  {
    id: 'search',
    label: 'Search / Research',
    section: 'Workflow',
    keywords: ['search', 'research', 'investigate', 'explore', 'discovery'],
  },
  {
    id: 'sparkles',
    label: 'Sparkles / Triage',
    section: 'Workflow',
    keywords: ['sparkles', 'new', 'triage', 'idea', 'magic'],
  },
  {
    id: 'rocket',
    label: 'Rocket / Shipped',
    section: 'Workflow',
    keywords: ['rocket', 'launch', 'shipped', 'deploy', 'release'],
  },
  {
    id: 'flame',
    label: 'Flame / Hot',
    section: 'Workflow',
    keywords: ['flame', 'fire', 'hot', 'urgent', 'sprint'],
  },
  {
    id: 'zap',
    label: 'Zap / Quick Win',
    section: 'Workflow',
    keywords: ['zap', 'lightning', 'fast', 'quick', 'energy'],
  },
  {
    id: 'wrench',
    label: 'Wrench / Fixing',
    section: 'Workflow',
    keywords: ['wrench', 'fix', 'bug', 'maintenance', 'build'],
  },
  {
    id: 'code',
    label: 'Code / Dev',
    section: 'Workflow',
    keywords: ['code', 'dev', 'development', 'implement', 'engineering'],
  },
  {
    id: 'flask',
    label: 'Flask / Testing',
    section: 'Workflow',
    keywords: ['flask', 'test', 'qa', 'experiment', 'lab'],
  },
  {
    id: 'archive',
    label: 'Archive',
    section: 'Workflow',
    keywords: ['archive', 'box', 'stored', 'closed', 'icebox'],
  },

  // Signals
  {
    id: 'flag',
    label: 'Flag / Milestone',
    section: 'Signals',
    keywords: ['flag', 'milestone', 'goal', 'target', 'marked'],
  },
  {
    id: 'star',
    label: 'Star / Priority',
    section: 'Signals',
    keywords: ['star', 'favorite', 'highlight', 'important'],
  },
  {
    id: 'bookmark',
    label: 'Bookmark / Saved',
    section: 'Signals',
    keywords: ['bookmark', 'saved', 'later', 'backlog'],
  },
  {
    id: 'alert-triangle',
    label: 'Warning / At Risk',
    section: 'Signals',
    keywords: ['warning', 'alert', 'risk', 'caution', 'attention'],
  },
  {
    id: 'alert-octagon',
    label: 'Critical / Blocker',
    section: 'Signals',
    keywords: ['critical', 'blocker', 'stop', 'error', 'alert'],
  },
  {
    id: 'ban',
    label: "Ban / Won't Do",
    section: 'Signals',
    keywords: ['ban', 'wont', 'reject', 'declined', 'canceled', 'duplicate'],
  },
  {
    id: 'thumbs-up',
    label: 'Approved',
    section: 'Signals',
    keywords: ['thumbs', 'approved', 'ready', 'accepted', 'done'],
  },
  {
    id: 'inbox',
    label: 'Inbox / Triage',
    section: 'Signals',
    keywords: ['inbox', 'triage', 'incoming', 'backlog'],
  },
]

const VALID_STATUS_ICON_IDS = new Set<string>(STATUS_ICON_CATALOG.map((i) => i.id))

export const STATUS_COLOR_PALETTE: readonly string[] = [
  '#64748b',
  '#94a3b8',
  '#3b82f6',
  '#06b6d4',
  '#14b8a6',
  '#22c55e',
  '#eab308',
  '#f59e0b',
  '#f97316',
  '#ef4444',
  '#ec4899',
  '#8b5cf6',
]

export function defaultIconForCategory(category: StatusCategory): StatusIconId {
  switch (category) {
    case 'backlog':
      return 'circle-dashed'
    case 'unstarted':
    case 'planned':
      return 'circle'
    case 'started':
    case 'active':
      return 'circle-half'
    case 'blocked':
    case 'paused':
      return 'pause-circle'
    case 'completed':
      return 'check-circle'
    case 'canceled':
      return 'x-circle'
  }
}

export function defaultIconForGroup(group: StatusGroupId): StatusIconId {
  if (group === 'backlog') return 'circle-dashed'
  if (group === 'closed') return 'check-circle'
  return 'circle-half'
}

export function defaultColorForGroup(group: StatusGroupId): string {
  if (group === 'backlog') return '#64748b'
  if (group === 'closed') return '#22c55e'
  return '#3b82f6'
}

export function isStatusIconId(val: unknown): val is StatusIconId {
  return typeof val === 'string' && VALID_STATUS_ICON_IDS.has(val)
}

export function resolveStatusIconId(
  rawIcon: unknown,
  category: StatusCategory
): StatusIconId {
  if (isStatusIconId(rawIcon)) return rawIcon
  return defaultIconForCategory(category)
}

export const DEFAULT_TASK_STATUSES: StatusDefinition[] = [
  {
    name: 'Backlog',
    category: 'backlog',
    group: 'backlog',
    icon: 'circle-dashed',
    color: '#64748b',
  },
  {
    name: 'TODO',
    category: 'unstarted',
    group: 'active',
    icon: 'circle',
    color: '#94a3b8',
  },
  {
    name: 'In Progress',
    category: 'started',
    group: 'active',
    icon: 'circle-half',
    color: '#3b82f6',
  },
  {
    name: 'In Review',
    category: 'started',
    group: 'active',
    icon: 'eye',
    color: '#8b5cf6',
  },
  {
    name: 'Complete',
    category: 'completed',
    group: 'closed',
    icon: 'check-circle',
    color: '#22c55e',
  },
  {
    name: 'Canceled',
    category: 'canceled',
    group: 'closed',
    icon: 'x-circle',
    color: '#94a3b8',
  },
  {
    name: 'Duplicate',
    category: 'canceled',
    group: 'closed',
    icon: 'ban',
    color: '#64748b',
  },
]

export const DEFAULT_PROJECT_STATUSES: StatusDefinition[] = [
  {
    name: 'Backlog',
    category: 'backlog',
    group: 'backlog',
    icon: 'circle-dashed',
    color: '#64748b',
  },
  {
    name: 'Planned',
    category: 'planned',
    group: 'active',
    icon: 'circle',
    color: '#94a3b8',
  },
  {
    name: 'Active',
    category: 'active',
    group: 'active',
    icon: 'circle-half',
    color: '#3b82f6',
  },
  {
    name: 'On Hold',
    category: 'paused',
    group: 'active',
    icon: 'pause-circle',
    color: '#f59e0b',
  },
  {
    name: 'Complete',
    category: 'completed',
    group: 'closed',
    icon: 'check-circle',
    color: '#22c55e',
  },
  {
    name: 'Canceled',
    category: 'canceled',
    group: 'closed',
    icon: 'x-circle',
    color: '#94a3b8',
  },
]

export const TASK_STATUS_CATEGORIES: readonly TaskStatusCategory[] = [
  'backlog',
  'unstarted',
  'started',
  'blocked',
  'completed',
  'canceled',
]

export const PROJECT_STATUS_CATEGORIES: readonly ProjectStatusCategory[] = [
  'backlog',
  'planned',
  'active',
  'paused',
  'completed',
  'canceled',
]

export const DEFAULT_SETTINGS: PluginSettings = {
  taskStatusGroups: DEFAULT_TASK_STATUS_GROUPS,
  projectStatusGroups: DEFAULT_PROJECT_STATUS_GROUPS,
  taskStatuses: DEFAULT_TASK_STATUSES,
  projectStatuses: DEFAULT_PROJECT_STATUSES,
  labelColors: {},
  hideRawPropertiesOnEntityPages: true,
  defaultHubGroupBy: 'project',
  showCompletedByDefault: false,
  enableLinkedTodoSync: true,
  newTaskShortcut: DEFAULT_NEW_TASK_SHORTCUT,
  ...DEFAULT_NOTIFICATION_SETTINGS,
  savedViews: [],
  projectSavedViews: [],
  customProperties: [],
  viewSorts: {},
}

export const PRIORITY_ORDER: readonly Priority[] = ['Urgent', 'High', 'Medium', 'Low']

export const PRIORITY_COLORS: Record<Priority | 'None', string> = {
  Urgent: '#ef4444',
  High: '#f97316',
  Medium: '#eab308',
  Low: '#3b82f6',
  None: '#94a3b8',
}

export const LABEL_COLOR_PALETTE: readonly string[] = [
  '#3b82f6',
  '#8b5cf6',
  '#ec4899',
  '#ef4444',
  '#f97316',
  '#eab308',
  '#22c55e',
  '#14b8a6',
  '#06b6d4',
  '#6366f1',
]

/**
 * Lower-cased label -> `labelColors` key index, cached per map object. Graph-state maps are
 * replaced, never mutated in place (`sanitizeLabelColors`, `setLabelColorOverride`), so the
 * identity of the map is a sound cache key.
 */
const labelColorKeyIndex = new WeakMap<Record<string, string>, Map<string, string>>()

/**
 * The `labelColors` key that overrides `label`, or `null`. Labels are case-insensitive (they are
 * Logseq page names): an exact-case key wins, then any key equal ignoring case, so an override
 * saved as `Urgent` also colors `urgent`. Own, non-empty string values only.
 */
export function findLabelColorKey(
  label: string,
  customMap: Record<string, string>
): string | null {
  const has = (k: string) =>
    Object.prototype.hasOwnProperty.call(customMap, k) &&
    typeof customMap[k] === 'string' &&
    customMap[k] !== ''
  if (has(label)) return label
  let index = labelColorKeyIndex.get(customMap)
  if (!index) {
    index = new Map()
    for (const k of Object.keys(customMap)) {
      const lower = k.toLowerCase()
      // Keep the first key per spelling; an exact lower-case key wins over other spellings.
      if (has(k) && (!index.has(lower) || k === lower)) index.set(lower, k)
    }
    labelColorKeyIndex.set(customMap, index)
  }
  return index.get(label.toLowerCase()) ?? null
}

/** Whether `label` has a user-picked color in `customMap` (see `findLabelColorKey`). */
export function hasLabelColorOverride(label: string, customMap: Record<string, string>): boolean {
  return findLabelColorKey(label, customMap) !== null
}

/** A label's color: its `labelColors` override, else `getDefaultLabelColor`. */
export function getLabelColor(label: string, customMap: Record<string, string>): string {
  const key = findLabelColorKey(label, customMap)
  if (key !== null) return customMap[key]
  return getDefaultLabelColor(label)
}

/** Deterministic color derived from the label name (case-insensitive); used when not overridden. */
export function getDefaultLabelColor(label: string): string {
  let hash = 0
  const lower = label.toLowerCase()
  for (let i = 0; i < lower.length; i++) {
    hash = (hash * 31 + lower.charCodeAt(i)) >>> 0
  }
  return LABEL_COLOR_PALETTE[hash % LABEL_COLOR_PALETTE.length]
}

export function inferDefaultGroupId(category: StatusCategory): StatusGroupId {
  if (category === 'completed' || category === 'canceled') return 'closed'
  if (category === 'backlog') return 'backlog'
  return 'active'
}

export function normalizeStatusGroupId(
  rawGroup: unknown,
  category: StatusCategory
): StatusGroupId {
  if (typeof rawGroup === 'string') {
    const clean = rawGroup.trim().toLowerCase()
    if (clean === 'backlog') return 'backlog'
    if (clean === 'active') return 'active'
    if (clean === 'closed') return 'closed'
  }
  return inferDefaultGroupId(category)
}

const CANCEL_LIKE_ICONS = new Set<StatusIconId>(['x-circle', 'ban'])

export function syncCategoryForGroup(
  entityType: EntityType,
  currentCategory: StatusCategory | undefined,
  group: StatusGroupId,
  icon?: StatusIconId
): StatusCategory {
  if (group === 'backlog') return 'backlog'
  if (group === 'closed') {
    if (currentCategory === 'canceled' || (icon && CANCEL_LIKE_ICONS.has(icon))) {
      return 'canceled'
    }
    return 'completed'
  }
  // group === 'active'
  if (entityType === 'task') {
    if (
      currentCategory === 'unstarted' ||
      currentCategory === 'started' ||
      currentCategory === 'blocked'
    ) {
      return currentCategory
    }
    if (icon === 'circle' || icon === 'circle-dot') return 'unstarted'
    if (icon === 'pause-circle' || icon === 'clock' || icon === 'hourglass' || icon === 'minus-circle') {
      return 'blocked'
    }
    return 'started'
  }
  if (
    currentCategory === 'planned' ||
    currentCategory === 'active' ||
    currentCategory === 'paused'
  ) {
    return currentCategory
  }
  if (icon === 'circle' || icon === 'circle-dot') return 'planned'
  if (icon === 'pause-circle' || icon === 'clock' || icon === 'hourglass') return 'paused'
  return 'active'
}

export interface StatusValidationResult {
  valid: boolean
  errorsByIndex: Map<number, string>
}

export function validateStatusList(
  statuses: ReadonlyArray<{ name: string }>
): StatusValidationResult {
  const errorsByIndex = new Map<number, string>()
  const firstIndexByLower = new Map<string, number>()

  statuses.forEach((st, idx) => {
    const trimmed = st.name.trim()
    if (!trimmed) {
      errorsByIndex.set(idx, 'Status name cannot be empty.')
      return
    }
    const lower = trimmed.toLowerCase()
    const existingIdx = firstIndexByLower.get(lower)
    if (existingIdx !== undefined) {
      errorsByIndex.set(idx, `Duplicate status "${trimmed}".`)
      if (!errorsByIndex.has(existingIdx)) {
        errorsByIndex.set(existingIdx, `Duplicate status "${trimmed}".`)
      }
    } else {
      firstIndexByLower.set(lower, idx)
    }
  })

  return { valid: errorsByIndex.size === 0, errorsByIndex }
}

export function hasDuplicateStatusName(
  statuses: ReadonlyArray<{ name: string }>,
  candidateName: string,
  excludeIndex?: number
): boolean {
  const target = candidateName.trim().toLowerCase()
  if (!target) return false
  return statuses.some(
    (s, idx) => idx !== excludeIndex && s.name.trim().toLowerCase() === target
  )
}

/**
 * Configured (stored) order: Backlog -> Active -> Closed, each group as the user arranged it.
 * Used for persistence, the Settings editor and every control that picks a status (status popover,
 * dialogs, filters). Lists sorted or grouped by status use `orderStatusesForDisplay`.
 */
export function orderStatusesByGroup(
  statuses: readonly StatusDefinition[]
): StatusDefinition[] {
  const buckets = new Map<StatusGroupId, StatusDefinition[]>([
    ['backlog', []],
    ['active', []],
    ['closed', []],
  ])
  for (const st of statuses) {
    const groupId = normalizeStatusGroupId(st.group, st.category)
    buckets.get(groupId)!.push({ ...st, group: groupId })
  }
  const ordered: StatusDefinition[] = []
  for (const grp of SETTINGS_STATUS_GROUP_ORDER) {
    ordered.push(...(buckets.get(grp.id) ?? []))
  }
  return ordered
}

function sanitizeStatusList(
  entityType: EntityType,
  raw: unknown,
  allowedCategories: readonly string[],
  fallback: StatusDefinition[]
): StatusDefinition[] {
  if (!Array.isArray(raw)) {
    return orderStatusesByGroup(fallback.map((s) => ({ ...s })))
  }

  const valid: StatusDefinition[] = []
  const seen = new Set<string>()
  let hasDefault = false
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    const name = typeof rec.name === 'string' ? rec.name.trim() : ''
    if (!name) continue
    const key = name.toLowerCase()
    if (seen.has(key)) continue

    const rawCat = typeof rec.category === 'string' ? rec.category.trim() : ''
    const fallbackCat: StatusCategory = entityType === 'task' ? 'started' : 'active'
    const baseCat: StatusCategory = allowedCategories.includes(rawCat)
      ? (rawCat as StatusCategory)
      : fallbackCat
    const group = normalizeStatusGroupId(rec.group, baseCat)
    const icon = resolveStatusIconId(rec.icon, baseCat)
    const category = allowedCategories.includes(rawCat)
      ? baseCat
      : syncCategoryForGroup(entityType, undefined, group, icon)
    const color =
      typeof rec.color === 'string' && rec.color.trim()
        ? rec.color.trim()
        : defaultColorForGroup(group)
    const isDefault = rec.isDefault === true && !hasDefault
    if (isDefault) hasDefault = true

    seen.add(key)
    valid.push({
      name,
      category,
      group,
      icon,
      color,
      ...(isDefault ? { isDefault: true } : {}),
    })
  }
  return valid.length > 0
    ? orderStatusesByGroup(valid)
    : orderStatusesByGroup(fallback.map((s) => ({ ...s })))
}

/**
 * Normalizes a user-entered color to lower-case `#rrggbb` (`#rgb` is expanded, the `#` is
 * optional). Returns `null` for anything else, so only plain hex colors are written to
 * `labelColors` from the UI.
 */
export function normalizeHexColor(raw: string): string | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(raw.trim())
  if (!m) return null
  const hex = m[1].toLowerCase()
  return hex.length === 3
    ? `#${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}`
    : `#${hex}`
}

/**
 * Returns a new `labelColors` map with `label`'s override set to `color` (normalized by
 * `normalizeHexColor`), or removed when `color` is `null` so the label falls back to
 * `getDefaultLabelColor`. Every key equal to the label ignoring case is dropped first, so a
 * label never keeps two competing overrides; the new key uses the label's spelling as given.
 * Returns `map` itself when nothing changes (blank label, invalid color, same value).
 */
export function setLabelColorOverride(
  map: Record<string, string>,
  label: string,
  color: string | null
): Record<string, string> {
  const name = label.trim()
  if (!name) return map
  const normalized = color === null ? null : normalizeHexColor(color)
  if (color !== null && normalized === null) return map
  const lower = name.toLowerCase()
  const next: Record<string, string> = {}
  for (const [k, v] of Object.entries(map)) {
    if (k.toLowerCase() !== lower) next[k] = v
  }
  if (normalized !== null) next[name] = normalized
  return sameStringRecord(map, next) ? map : next
}

function sameStringRecord(a: Record<string, string>, b: Record<string, string>): boolean {
  const ak = Object.keys(a)
  if (ak.length !== Object.keys(b).length) return false
  return ak.every((k) => Object.prototype.hasOwnProperty.call(b, k) && a[k] === b[k])
}

export function sanitizeLabelColors(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'string' && v.trim()) {
      out[k] = v.trim()
    }
  }
  return out
}

function normalizeGroupBy(val: unknown): HubGroupBy {
  if (
    val === 'project' ||
    val === 'status' ||
    val === 'statusGroup' ||
    val === 'priority' ||
    val === 'none'
  ) {
    return val
  }
  return 'project'
}

/**
 * Sanitizes a persisted `nextTaskId` / `nextProjectId` counter: a finite number `>= 1`,
 * floored. Anything else (absent, `0`, negative, `NaN`, non-numbers) yields `undefined`,
 * which keeps the field out of serialized state.
 */
export function sanitizeNextEntityId(raw: unknown): number | undefined {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return undefined
  const n = Math.floor(raw)
  return n >= 1 ? n : undefined
}

/** Largest defined counter among `values` (sanitized), or `undefined` if none is valid. */
export function maxNextEntityId(...values: unknown[]): number | undefined {
  let best: number | undefined
  for (const v of values) {
    const n = sanitizeNextEntityId(v)
    if (n !== undefined && (best === undefined || n > best)) best = n
  }
  return best
}

export function parseSettings(raw: Record<string, unknown> | undefined | null): PluginSettings {
  const src = raw ?? {}
  const defaultHubGroupBy = normalizeGroupBy(src.defaultHubGroupBy)
  const nextTaskId = sanitizeNextEntityId(src.nextTaskId)
  const nextProjectId = sanitizeNextEntityId(src.nextProjectId)
  return {
    taskStatusGroups: FIXED_STATUS_GROUPS.map((g) => ({ ...g })),
    projectStatusGroups: FIXED_STATUS_GROUPS.map((g) => ({ ...g })),
    taskStatuses: sanitizeStatusList(
      'task',
      src.taskStatuses,
      TASK_STATUS_CATEGORIES,
      DEFAULT_TASK_STATUSES
    ),
    projectStatuses: sanitizeStatusList(
      'project',
      src.projectStatuses,
      PROJECT_STATUS_CATEGORIES,
      DEFAULT_PROJECT_STATUSES
    ),
    labelColors: sanitizeLabelColors(src.labelColors),
    hideRawPropertiesOnEntityPages: src.hideRawPropertiesOnEntityPages !== false,
    defaultHubGroupBy,
    showCompletedByDefault: src.showCompletedByDefault === true,
    enableLinkedTodoSync: src.enableLinkedTodoSync !== false,
    newTaskShortcut: normalizeNewTaskShortcut(src.newTaskShortcut),
    ...parseNotificationSettings(src),
    savedViews: sanitizeSavedViews(src.savedViews, defaultHubGroupBy),
    projectSavedViews: sanitizeProjectSavedViews(src.projectSavedViews),
    viewSorts: sanitizeViewSortsMap(src.viewSorts),
    customProperties: sanitizeCustomPropertyDefs(src.customProperties),
    ...(sanitizeHubViewState(src.hubViewState, defaultHubGroupBy)
      ? { hubViewState: sanitizeHubViewState(src.hubViewState, defaultHubGroupBy) }
      : {}),
    ...(nextTaskId !== undefined ? { nextTaskId } : {}),
    ...(nextProjectId !== undefined ? { nextProjectId } : {}),
  }
}

export function buildMergedSettings(
  localRaw: Record<string, unknown> | undefined | null,
  graphState: Partial<GraphState> | null
): PluginSettings {
  const base = localRaw ?? {}
  const localOnly: Record<string, unknown> = {
    hideRawPropertiesOnEntityPages: base.hideRawPropertiesOnEntityPages,
    defaultHubGroupBy: base.defaultHubGroupBy,
    showCompletedByDefault: base.showCompletedByDefault,
    enableLinkedTodoSync: base.enableLinkedTodoSync,
    newTaskShortcut: base.newTaskShortcut,
    showNotifications: base.showNotifications,
    showErrorNotifications: base.showErrorNotifications,
    showInfoNotifications: base.showInfoNotifications,
  }
  if (!graphState) {
    return parseSettings(localOnly)
  }
  return parseSettings({
    ...localOnly,
    taskStatuses: graphState.taskStatuses,
    projectStatuses: graphState.projectStatuses,
    labelColors: graphState.labelColors,
    savedViews: graphState.savedViews,
    projectSavedViews: graphState.projectSavedViews,
    viewSorts: graphState.viewSorts,
    customProperties: graphState.customProperties,
    hubViewState: graphState.hubViewState,
    nextTaskId: graphState.nextTaskId,
    nextProjectId: graphState.nextProjectId,
  })
}

export function getStatusGroupList(
  entityType: EntityType,
  settings: PluginSettings
): StatusGroupDefinition[] {
  return entityType === 'task' ? settings.taskStatusGroups : settings.projectStatusGroups
}

export function getStatusList(entityType: EntityType, settings: PluginSettings): StatusDefinition[] {
  return entityType === 'task' ? settings.taskStatuses : settings.projectStatuses
}

/**
 * The status new items start with: the one flagged Default, else the first `backlog` status in the
 * Backlog group, else the primary Active status.
 */
export function getDefaultStatusNameFromList(
  entityType: EntityType,
  list: readonly StatusDefinition[]
): string {
  const explicit = list.find((s) => s.isDefault === true)
  if (explicit?.name) return explicit.name
  const backlog = list.find((s) => s.category === 'backlog' && s.group === 'backlog')
  return backlog?.name || getPrimaryActiveStatusName(entityType, list)
}

/**
 * The status to use where an Active one is needed, ignoring the Default flag: the first `unstarted`
 * (Tasks) or `planned`, then `active` (Projects) status in the Active group, else any Active status,
 * else the first status.
 */
function getPrimaryActiveStatusName(
  entityType: EntityType,
  list: readonly StatusDefinition[]
): string {
  if (entityType === 'task') {
    const unstarted = list.find((s) => s.category === 'unstarted' && s.group === 'active')
    const anyActive = list.find((s) => s.group === 'active')
    return unstarted?.name ?? anyActive?.name ?? list[0]?.name ?? 'TODO'
  }
  const planned = list.find((s) => s.category === 'planned' && s.group === 'active')
  const active = list.find((s) => s.category === 'active' && s.group === 'active')
  const anyActive = list.find((s) => s.group === 'active')
  return planned?.name ?? active?.name ?? anyActive?.name ?? list[0]?.name ?? 'Planned'
}

export function getDefaultStatusName(entityType: EntityType, settings: PluginSettings): string {
  return getDefaultStatusNameFromList(entityType, getStatusList(entityType, settings))
}

export function setDefaultStatus<T extends StatusDefinition>(
  statuses: readonly T[],
  targetIndex: number
): T[] {
  return statuses.map((st, idx) => {
    const { isDefault: _ignored, ...rest } = st
    if (idx === targetIndex) {
      return { ...rest, isDefault: true } as T
    }
    return rest as T
  })
}

export function resolveStatusDefinition(
  entityType: EntityType,
  statusName: string | null | undefined,
  settings: PluginSettings
): StatusDefinition & { isKnown: boolean } {
  const list = getStatusList(entityType, settings)
  const clean = (statusName ?? '').trim()
  if (clean) {
    const found = list.find((s) => s.name.toLowerCase() === clean.toLowerCase())
    if (found) {
      return {
        ...found,
        group: normalizeStatusGroupId(found.group, found.category),
        icon: resolveStatusIconId(found.icon, found.category),
        isKnown: true,
      }
    }
    const fallbackCat: StatusCategory = entityType === 'task' ? 'unstarted' : 'active'
    return {
      name: clean,
      category: fallbackCat,
      group: 'active',
      icon: defaultIconForCategory(fallbackCat),
      color: '#9ca3af',
      isKnown: false,
    }
  }
  const defName = getDefaultStatusName(entityType, settings)
  const def = list.find((s) => s.name === defName) ?? list[0]
  if (def) {
    return {
      ...def,
      group: normalizeStatusGroupId(def.group, def.category),
      icon: resolveStatusIconId(def.icon, def.category),
      isKnown: true,
    }
  }
  const fallbackCat: StatusCategory = entityType === 'task' ? 'unstarted' : 'active'
  return {
    name: defName,
    category: fallbackCat,
    group: 'active',
    icon: defaultIconForCategory(fallbackCat),
    color: '#94a3b8',
    isKnown: true,
  }
}

export function resolveStatusGroup(
  entityType: EntityType,
  statusDefOrName: StatusDefinition | string | null | undefined,
  settings: PluginSettings
): StatusGroupDefinition {
  const groups = getStatusGroupList(entityType, settings)
  const statusDef =
    typeof statusDefOrName === 'string' || statusDefOrName == null
      ? resolveStatusDefinition(entityType, statusDefOrName, settings)
      : statusDefOrName
  const groupId = normalizeStatusGroupId(statusDef.group, statusDef.category)
  return (
    groups.find((g) => g.id === groupId) ??
    FIXED_STATUS_GROUPS.find((g) => g.id === groupId) ??
    FIXED_STATUS_GROUPS[0]
  )
}

export function isCompletedOrCanceled(category: StatusCategory): boolean {
  return category === 'completed' || category === 'canceled'
}

export function isStatusClosed(
  entityType: EntityType,
  statusDef: StatusDefinition,
  settings: PluginSettings
): boolean {
  const group = resolveStatusGroup(entityType, statusDef, settings)
  return group.isClosed === true || isCompletedOrCanceled(statusDef.category)
}

export function getDefaultStatusGroupTab(
  _entityType: EntityType,
  _settings: PluginSettings
): StatusGroupTab {
  return 'active'
}

export function normalizeStatusGroupTab(
  _entityType: EntityType,
  tabId: string | null | undefined,
  _settings: PluginSettings
): StatusGroupTab {
  if (tabId === ALL_STATUS_GROUP_TAB) return ALL_STATUS_GROUP_TAB
  if (tabId === 'active' || tabId === 'backlog' || tabId === 'closed') return tabId
  return 'active'
}

export function getPrimaryStatusForGroup(
  entityType: EntityType,
  groupId: StatusGroupTab,
  settings: PluginSettings
): string {
  if (groupId === ALL_STATUS_GROUP_TAB) {
    return getDefaultStatusName(entityType, settings)
  }
  const list = getStatusList(entityType, settings)
  const inGroup = list.filter((s) => s.group === groupId)
  if (inGroup.length > 0) {
    if (groupId === 'closed') {
      const completedMatch = inGroup.find((s) => s.category === 'completed')
      if (completedMatch) return completedMatch.name
    }
    const defName = getDefaultStatusName(entityType, settings)
    const defMatch = inGroup.find((s) => s.name.toLowerCase() === defName.toLowerCase())
    if (defMatch) return defMatch.name
    return groupId === 'active' ? getPrimaryActiveStatusName(entityType, list) : inGroup[0].name
  }
  return getDefaultStatusName(entityType, settings)
}

/**
 * The status an item created from a Hub status-group tab is pre-filled with, so that it shows up in
 * that tab. `undefined` (use the default status) on `All`, and on the default tab when the default
 * status already belongs to it.
 */
export function getCreationStatusForTab(
  entityType: EntityType,
  tab: StatusGroupTab,
  settings: PluginSettings
): string | undefined {
  if (tab === ALL_STATUS_GROUP_TAB) return undefined
  if (tab === getDefaultStatusGroupTab(entityType, settings)) {
    const defaultName = getDefaultStatusName(entityType, settings)
    if (resolveStatusDefinition(entityType, defaultName, settings).group === tab) return undefined
  }
  return getPrimaryStatusForGroup(entityType, tab, settings)
}

export function groupStatusesByStatusGroup(
  _entityType: EntityType,
  statuses: readonly StatusDefinition[],
  groups: readonly StatusGroupDefinition[] = FIXED_STATUS_GROUPS
): Array<{ group: StatusGroupDefinition; statuses: StatusDefinition[] }> {
  const byGroupId = new Map<StatusGroupId, StatusDefinition[]>()

  for (const st of statuses) {
    const key = normalizeStatusGroupId(st.group, st.category)
    const arr = byGroupId.get(key) ?? []
    arr.push(st)
    byGroupId.set(key, arr)
  }

  const sections: Array<{ group: StatusGroupDefinition; statuses: StatusDefinition[] }> = []
  for (const group of groups) {
    const items = byGroupId.get(group.id) ?? []
    if (items.length > 0) {
      sections.push({ group, statuses: items })
    }
  }
  return sections
}

/**
 * Display order of tasks and projects sorted or grouped by status (not of status pickers, which
 * keep the configured order of `orderStatusesByGroup`):
 * Backlog and Closed in configured order, Active reversed (furthest along first, e.g.
 * `In Review` above `In Progress`). `groups` sets only the order of the groups themselves.
 */
export function orderStatusesForDisplay(
  entityType: EntityType,
  statuses: readonly StatusDefinition[],
  groups: readonly StatusGroupDefinition[] = SETTINGS_STATUS_GROUP_ORDER
): StatusDefinition[] {
  return groupStatusesByStatusGroup(entityType, statuses, groups).flatMap((section) =>
    section.group.id === 'active' ? [...section.statuses].reverse() : section.statuses
  )
}

export function markerToTaskCategory(marker: string): TaskStatusCategory {
  const upper = marker.trim().toUpperCase()
  if (upper === 'DOING' || upper === 'NOW') return 'started'
  if (upper === 'WAITING') return 'blocked'
  if (upper === 'DONE') return 'completed'
  if (upper === 'CANCELED' || upper === 'CANCELLED') return 'canceled'
  if (upper === 'LATER') return 'backlog'
  return 'unstarted'
}

export function taskCategoryToMarker(category: StatusCategory): string {
  switch (category) {
    case 'backlog':
    case 'unstarted':
      return 'TODO'
    case 'started':
      return 'DOING'
    case 'blocked':
      return 'WAITING'
    case 'completed':
      return 'DONE'
    case 'canceled':
      return 'CANCELED'
    default:
      return 'TODO'
  }
}

export function getPrimaryStatusForCategory(
  category: TaskStatusCategory,
  settings: PluginSettings
): string {
  const explicitDefault = settings.taskStatuses.find(
    (s) => s.isDefault === true && s.category === category
  )
  if (explicitDefault) return explicitDefault.name
  const match = settings.taskStatuses.find((s) => s.category === category)
  if (match) return match.name
  if (category === 'backlog') {
    const inBacklog = settings.taskStatuses.find((s) => s.group === 'backlog')
    if (inBacklog) return inBacklog.name
    const unstarted = settings.taskStatuses.find((s) => s.category === 'unstarted')
    if (unstarted) return unstarted.name
  }
  if (category === 'completed' || category === 'canceled') {
    const inClosed = settings.taskStatuses.find((s) => s.group === 'closed')
    if (inClosed) return inClosed.name
  }
  // Not `getDefaultStatusName`: a `TODO` / `DOING` marker must not map to an unflagged Backlog.
  const flagged = settings.taskStatuses.find((s) => s.isDefault === true)
  return flagged?.name || getPrimaryActiveStatusName('task', settings.taskStatuses)
}

export interface DraftStatusSnapshot extends StatusDefinition {
  draftId: string
  originName: string | null
}

export interface DeletedStatusTarget {
  originName: string
  targetDraftId: string
}

export interface StatusMigrationEntry {
  fromName: string
  toName: string
  kind: 'rename' | 'delete'
  categoryChanged: boolean
}

export interface StatusMigrationPlan {
  statusMap: Map<string, string>
  categoryChangedLower: Set<string>
  renamedMap: Map<string, string>
  deletedLower: Set<string>
  entries: StatusMigrationEntry[]
}

export function getFunnelingOriginNamesForDraft(
  item: Pick<DraftStatusSnapshot, 'draftId' | 'originName'>,
  deletedTargets: ReadonlyMap<string, DeletedStatusTarget>
): Set<string> {
  const names = new Set<string>()
  if (item.originName && item.originName.trim()) {
    names.add(item.originName.trim().toLowerCase())
  }
  for (const [origLower, del] of deletedTargets.entries()) {
    if (del.targetDraftId === item.draftId) {
      names.add(origLower)
    }
  }
  return names
}

export function countEntitiesMatchingStatuses(
  entities: ReadonlyArray<{ status: string }>,
  statusNamesLower: ReadonlySet<string>
): number {
  if (statusNamesLower.size === 0) return 0
  let count = 0
  for (const entity of entities) {
    if (statusNamesLower.has(entity.status.trim().toLowerCase())) {
      count++
    }
  }
  return count
}

export function buildStatusMigrationPlan(
  entityType: EntityType,
  originalStatuses: readonly StatusDefinition[],
  nextDraftStatuses: readonly DraftStatusSnapshot[],
  deletedTargets: ReadonlyMap<string, DeletedStatusTarget>
): StatusMigrationPlan {
  const statusMap = new Map<string, string>()
  const categoryChangedLower = new Set<string>()
  const renamedMap = new Map<string, string>()
  const deletedLower = new Set<string>()
  const entries: StatusMigrationEntry[] = []

  const origByLower = new Map<string, StatusDefinition>()
  for (const orig of originalStatuses) {
    origByLower.set(orig.name.trim().toLowerCase(), orig)
  }

  const draftById = new Map<string, DraftStatusSnapshot>()
  const draftByLower = new Map<string, DraftStatusSnapshot>()
  for (const item of nextDraftStatuses) {
    draftById.set(item.draftId, item)
    const lower = item.name.trim().toLowerCase()
    if (lower && !draftByLower.has(lower)) {
      draftByLower.set(lower, item)
    }
  }

  const fallbackDefaultName = getDefaultStatusNameFromList(entityType, nextDraftStatuses)
  const fallbackDefaultDef =
    nextDraftStatuses.find(
      (s) => s.name.trim().toLowerCase() === fallbackDefaultName.toLowerCase()
    ) ?? nextDraftStatuses[0]

  const handledOrigLower = new Set<string>()

  // Step 1: Renames among surviving statuses tracked by originName
  for (const item of nextDraftStatuses) {
    if (item.originName === null) continue
    const origLower = item.originName.trim().toLowerCase()
    if (!origLower) continue
    handledOrigLower.add(origLower)

    const trimmedName = item.name.trim()
    if (trimmedName && trimmedName !== item.originName) {
      const origDef = origByLower.get(origLower)
      const categoryChanged = origDef ? origDef.category !== item.category : false
      statusMap.set(origLower, trimmedName)
      renamedMap.set(origLower, trimmedName)
      if (categoryChanged) categoryChangedLower.add(origLower)
      entries.push({
        fromName: item.originName,
        toName: trimmedName,
        kind: 'rename',
        categoryChanged,
      })
    }
  }

  // Step 2: Explicit deletions reassigned to a surviving target (or fallback default)
  for (const [origLower, del] of deletedTargets.entries()) {
    if (handledOrigLower.has(origLower)) continue
    handledOrigLower.add(origLower)
    deletedLower.add(origLower)

    const targetDef = draftById.get(del.targetDraftId) ?? fallbackDefaultDef
    const toName = targetDef?.name.trim() || fallbackDefaultName
    const origDef = origByLower.get(origLower)
    const categoryChanged =
      origDef && targetDef ? origDef.category !== targetDef.category : false

    if (categoryChanged) categoryChangedLower.add(origLower)
    statusMap.set(origLower, toName)
    entries.push({
      fromName: del.originName,
      toName,
      kind: 'delete',
      categoryChanged,
    })
  }

  // Step 3: Implicit deletions / replacements (e.g., Reset Defaults)
  for (const orig of originalStatuses) {
    const origLower = orig.name.trim().toLowerCase()
    if (!origLower || handledOrigLower.has(origLower)) continue
    handledOrigLower.add(origLower)

    const matchingSurviving = draftByLower.get(origLower)
    if (matchingSurviving) {
      const nextName = matchingSurviving.name.trim()
      if (nextName && nextName !== orig.name) {
        const categoryChanged = orig.category !== matchingSurviving.category
        statusMap.set(origLower, nextName)
        renamedMap.set(origLower, nextName)
        if (categoryChanged) categoryChangedLower.add(origLower)
        entries.push({
          fromName: orig.name,
          toName: nextName,
          kind: 'rename',
          categoryChanged,
        })
      }
      continue
    }

    deletedLower.add(origLower)
    const toName = fallbackDefaultDef?.name.trim() || fallbackDefaultName
    const categoryChanged = fallbackDefaultDef
      ? orig.category !== fallbackDefaultDef.category
      : false
    if (categoryChanged) categoryChangedLower.add(origLower)
    statusMap.set(origLower, toName)
    entries.push({
      fromName: orig.name,
      toName,
      kind: 'delete',
      categoryChanged,
    })
  }

  return {
    statusMap,
    categoryChangedLower,
    renamedMap,
    deletedLower,
    entries,
  }
}
