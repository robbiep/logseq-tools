import { stringifyForHtmlComment } from './commentJson'
import { cloneCustomPropertyDef, cloneCustomPropertyFilters } from './customProperties'
import type { EntityType, GraphState, HubViewState, PluginSettings, StatusGroupTab } from './types'
import {
  cloneHubViewState,
  removeProjectFromFilterList,
  DEFAULT_VIEW_SORT,
  normalizeSortDirection,
  normalizeTaskSortBy,
  sanitizeViewSortConfig,
  sanitizeViewSortsMap,
} from './views'
import {
  DEFAULT_PROJECT_STATUSES,
  DEFAULT_TASK_STATUSES,
  maxNextEntityId,
  parseSettings,
  sanitizeNextEntityId,
} from './workflows'

export const GRAPH_STATE_VERSION = 1
export const GRAPH_STATE_COMMENT_PREFIX = 'latm-state:'
export const GRAPH_STATE_LINE_RE = /^\s*<!--\s*latm-state:\s*(\{.*\})\s*-->\s*$/
export const GRAPH_STATE_ANY_LINE_RE = /^\s*<!--\s*latm-state:.*-->\s*$/

export {
  DEFAULT_VIEW_SORT,
  normalizeSortDirection,
  normalizeTaskSortBy,
  sanitizeViewSortConfig,
  sanitizeViewSortsMap,
}
export { maxNextEntityId, sanitizeNextEntityId }

/** Spread helper: the defined `nextTaskId` / `nextProjectId` fields only. */
function counterFields(nextTaskId: number | undefined, nextProjectId: number | undefined): Pick<GraphState, 'nextTaskId' | 'nextProjectId'> {
  return {
    ...(nextTaskId !== undefined ? { nextTaskId } : {}),
    ...(nextProjectId !== undefined ? { nextProjectId } : {}),
  }
}

export function presetViewSortKey(tab: StatusGroupTab): string {
  return `preset:${tab}`
}

export function projectViewSortKey(ticketId: string): string {
  return `project:${ticketId.trim().toUpperCase()}`
}

export function taskViewSortKey(ticketId: string): string {
  return `task:${ticketId.trim().toUpperCase()}`
}

export function createEmptyGraphState(): GraphState {
  return {
    taskStatuses: DEFAULT_TASK_STATUSES.map((s) => ({ ...s })),
    projectStatuses: DEFAULT_PROJECT_STATUSES.map((s) => ({ ...s })),
    labelColors: {},
    savedViews: [],
    projectSavedViews: [],
    viewSorts: {},
    customProperties: [],
  }
}

export function extractGraphStateFromSettings(settings: PluginSettings): GraphState {
  return {
    taskStatuses: settings.taskStatuses.map((s) => ({ ...s })),
    projectStatuses: settings.projectStatuses.map((s) => ({ ...s })),
    labelColors: { ...settings.labelColors },
    savedViews: settings.savedViews.map((v) => ({
      ...v,
      filter: {
        ...v.filter,
        statuses: [...v.filter.statuses],
        statusGroups: [...v.filter.statusGroups],
        priorities: [...v.filter.priorities],
        labels: [...v.filter.labels],
        projects: [...v.filter.projects],
        dueStates: [...v.filter.dueStates],
        ...(v.filter.customFilters ? { customFilters: cloneCustomPropertyFilters(v.filter.customFilters) } : {}),
      },
    })),
    projectSavedViews: settings.projectSavedViews.map((v) => ({
      ...v,
      filter: {
        ...v.filter,
        statuses: [...v.filter.statuses],
        statusGroups: [...v.filter.statusGroups],
        priorities: [...v.filter.priorities],
        labels: [...v.filter.labels],
        targetDueStates: [...v.filter.targetDueStates],
        ...(v.filter.customFilters ? { customFilters: cloneCustomPropertyFilters(v.filter.customFilters) } : {}),
      },
    })),
    viewSorts: sanitizeViewSortsMap(settings.viewSorts),
    customProperties: settings.customProperties.map(cloneCustomPropertyDef),
    ...(settings.hubViewState ? { hubViewState: cloneHubViewState(settings.hubViewState) } : {}),
    ...counterFields(
      sanitizeNextEntityId(settings.nextTaskId),
      sanitizeNextEntityId(settings.nextProjectId)
    ),
  }
}

export function sanitizeGraphState(raw: unknown, defaultHubGroupBy: PluginSettings['defaultHubGroupBy'] = 'project'): GraphState {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const parsed = parseSettings({
    taskStatuses: src.taskStatuses,
    projectStatuses: src.projectStatuses,
    labelColors: src.labelColors,
    savedViews: src.savedViews,
    projectSavedViews: src.projectSavedViews,
    viewSorts: src.viewSorts,
    customProperties: src.customProperties,
    hubViewState: src.hubViewState,
    nextTaskId: src.nextTaskId,
    nextProjectId: src.nextProjectId,
    defaultHubGroupBy,
  })
  return extractGraphStateFromSettings(parsed)
}

/**
 * The durable part of `state`: everything persisted in `latm-state`, i.e. `state`
 * without the ephemeral `hubViewState` (persisted separately in `latm-hub-view`).
 */
export function withoutHubViewState(state: GraphState): GraphState {
  if (!('hubViewState' in state)) return state
  const { hubViewState: _omit, ...durable } = state
  return durable
}

/** `durable` with `hubViewState` set (or removed when `hubViewState` is undefined). */
export function withHubViewState(durable: GraphState, hubViewState: HubViewState | undefined): GraphState {
  const clean = withoutHubViewState(durable)
  return hubViewState ? { ...clean, hubViewState } : clean
}

/**
 * Serializes the durable graph state as the `latm-state` comment. `hubViewState` is
 * intentionally omitted (it has its own `latm-hub-view` block).
 */
export function serializeGraphStateComment(state: GraphState): string {
  const clean = sanitizeGraphState(state)
  const payload = {
    v: GRAPH_STATE_VERSION,
    taskStatuses: clean.taskStatuses,
    projectStatuses: clean.projectStatuses,
    labelColors: clean.labelColors,
    savedViews: clean.savedViews,
    projectSavedViews: clean.projectSavedViews,
    viewSorts: sanitizeViewSortsMap(clean.viewSorts),
    // Omitted while empty, so graphs that never define one keep their comment unchanged.
    ...(clean.customProperties.length > 0 ? { customProperties: clean.customProperties } : {}),
    // `hubViewState` is never written here: it lives in its own debounced
    // `<!-- latm-hub-view: ... -->` block (see `model/hubViewState.ts`).
    ...counterFields(clean.nextTaskId, clean.nextProjectId),
  }
  const safeJson = stringifyForHtmlComment(payload)
  return `<!-- ${GRAPH_STATE_COMMENT_PREFIX} ${safeJson} -->`
}

export function parseGraphStateComment(content: string): {
  found: boolean
  rawComment: string | null
  rawJson: string | null
  parsed: Record<string, unknown> | null
} {
  if (!content) {
    return { found: false, rawComment: null, rawJson: null, parsed: null }
  }
  const lines = content.split(/\r?\n/)
  for (const line of lines) {
    const match = line.match(GRAPH_STATE_LINE_RE)
    if (!match) continue
    const rawJson = match[1]
    try {
      const parsed = JSON.parse(rawJson)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return {
          found: true,
          rawComment: line.trim(),
          rawJson,
          parsed: parsed as Record<string, unknown>,
        }
      }
    } catch {
      return { found: false, rawComment: line.trim(), rawJson, parsed: null }
    }
  }
  return { found: false, rawComment: null, rawJson: null, parsed: null }
}

export interface ExtractedBlockGraphState {
  found: boolean
  blockUuid: string | null
  lineIndex: number
  rawComment: string | null
  parsed: Record<string, unknown> | null
}

export interface AllExtractedBlockGraphStates {
  matches: ExtractedBlockGraphState[]
  commentBlockUuids: string[]
  totalCommentLines: number
}

type CommentBlock = { uuid?: string; content?: string; children?: unknown[] }

type CommentLineParser = (line: string) => {
  found: boolean
  rawComment: string | null
  parsed: Record<string, unknown> | null
}

function collectCommentsFromBlocks(
  blocks: ReadonlyArray<CommentBlock>,
  anyLineRe: RegExp,
  parseLine: CommentLineParser,
  matches: ExtractedBlockGraphState[],
  commentBlockUuids: string[],
  seenBlockUuids: Set<string>,
  counter: { totalCommentLines: number }
): void {
  for (const block of blocks) {
    const content = typeof block.content === 'string' ? block.content : ''
    const blockUuid = typeof block.uuid === 'string' && block.uuid ? block.uuid : null
    if (content) {
      const lines = content.split(/\r?\n/)
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i]
        if (anyLineRe.test(line)) {
          counter.totalCommentLines++
          if (blockUuid && !seenBlockUuids.has(blockUuid)) {
            seenBlockUuids.add(blockUuid)
            commentBlockUuids.push(blockUuid)
          }
        }
        const res = parseLine(line)
        if (res.found && res.parsed) {
          matches.push({
            found: true,
            blockUuid,
            lineIndex: i,
            rawComment: res.rawComment,
            parsed: res.parsed,
          })
        }
      }
    }
    if (Array.isArray(block.children) && block.children.length > 0) {
      collectCommentsFromBlocks(
        block.children as ReadonlyArray<CommentBlock>,
        anyLineRe,
        parseLine,
        matches,
        commentBlockUuids,
        seenBlockUuids,
        counter
      )
    }
  }
}

/**
 * Walks a block tree (recursively) collecting every single-line metadata comment
 * matched by `anyLineRe` (counted, with its block uuid recorded once) and every line
 * `parseLine` parses successfully. Shared by the `latm-state` and `latm-hub-view`
 * extractors so both blocks can be read from the same tree in one pass each.
 */
export function extractAllCommentsFromBlocks(
  blocks: ReadonlyArray<CommentBlock>,
  anyLineRe: RegExp,
  parseLine: CommentLineParser
): AllExtractedBlockGraphStates {
  const matches: ExtractedBlockGraphState[] = []
  const commentBlockUuids: string[] = []
  const seenBlockUuids = new Set<string>()
  const counter = { totalCommentLines: 0 }
  collectCommentsFromBlocks(blocks, anyLineRe, parseLine, matches, commentBlockUuids, seenBlockUuids, counter)
  return {
    matches,
    commentBlockUuids,
    totalCommentLines: counter.totalCommentLines,
  }
}

export function extractAllGraphStatesFromBlocks(
  blocks: ReadonlyArray<CommentBlock>
): AllExtractedBlockGraphStates {
  return extractAllCommentsFromBlocks(blocks, GRAPH_STATE_ANY_LINE_RE, parseGraphStateComment)
}

export function extractGraphStateFromBlocks(
  blocks: ReadonlyArray<{ uuid?: string; content?: string; children?: unknown[] }>
): ExtractedBlockGraphState {
  const all = extractAllGraphStatesFromBlocks(blocks)
  if (all.matches.length > 0) {
    return all.matches[0]
  }
  return {
    found: false,
    blockUuid: null,
    lineIndex: -1,
    rawComment: null,
    parsed: null,
  }
}

export function mergeGraphStates(
  states: ReadonlyArray<GraphState>,
  defaultHubGroupBy: PluginSettings['defaultHubGroupBy'] = 'project'
): GraphState {
  if (states.length === 0) {
    return createEmptyGraphState()
  }
  const sanitized = states.map((s) => sanitizeGraphState(s, defaultHubGroupBy))
  if (sanitized.length === 1) {
    return sanitized[0]
  }

  const defaultState = createEmptyGraphState()
  const defaultTaskStatusesJson = JSON.stringify(defaultState.taskStatuses)
  const defaultProjectStatusesJson = JSON.stringify(defaultState.projectStatuses)

  const [first, ...rest] = sanitized

  const savedViews = [...first.savedViews]
  const seenSavedViewIds = new Set(savedViews.map((v) => v.id))
  const seenSavedViewNames = new Set(savedViews.map((v) => v.name.trim().toLowerCase()))
  for (const state of rest) {
    for (const view of state.savedViews) {
      const nameLower = view.name.trim().toLowerCase()
      if (seenSavedViewIds.has(view.id) || seenSavedViewNames.has(nameLower)) continue
      seenSavedViewIds.add(view.id)
      seenSavedViewNames.add(nameLower)
      savedViews.push(view)
    }
  }

  const projectSavedViews = [...first.projectSavedViews]
  const seenProjectViewIds = new Set(projectSavedViews.map((v) => v.id))
  const seenProjectViewNames = new Set(projectSavedViews.map((v) => v.name.trim().toLowerCase()))
  for (const state of rest) {
    for (const view of state.projectSavedViews) {
      const nameLower = view.name.trim().toLowerCase()
      if (seenProjectViewIds.has(view.id) || seenProjectViewNames.has(nameLower)) continue
      seenProjectViewIds.add(view.id)
      seenProjectViewNames.add(nameLower)
      projectSavedViews.push(view)
    }
  }

  // Custom property definitions: union by key, the first copy of a key wins.
  const customProperties = [...first.customProperties]
  const seenPropertyKeys = new Set(customProperties.map((d) => d.key))
  for (const state of rest) {
    for (const def of state.customProperties) {
      if (seenPropertyKeys.has(def.key)) continue
      seenPropertyKeys.add(def.key)
      customProperties.push(def)
    }
  }

  const labelColors: Record<string, string> = {}
  for (const state of sanitized) {
    for (const [k, v] of Object.entries(state.labelColors)) {
      if (!(k in labelColors)) {
        labelColors[k] = v
      }
    }
  }

  const viewSorts: GraphState['viewSorts'] = {}
  for (const state of sanitized) {
    for (const [k, v] of Object.entries(state.viewSorts)) {
      if (!(k in viewSorts)) {
        viewSorts[k] = v
      }
    }
  }

  let taskStatuses = first.taskStatuses
  if (JSON.stringify(taskStatuses) === defaultTaskStatusesJson) {
    const nonDefault = rest.find(
      (s) => JSON.stringify(s.taskStatuses) !== defaultTaskStatusesJson
    )
    if (nonDefault) {
      taskStatuses = nonDefault.taskStatuses
    }
  }

  let projectStatuses = first.projectStatuses
  if (JSON.stringify(projectStatuses) === defaultProjectStatusesJson) {
    const nonDefault = rest.find(
      (s) => JSON.stringify(s.projectStatuses) !== defaultProjectStatusesJson
    )
    if (nonDefault) {
      projectStatuses = nonDefault.projectStatuses
    }
  }

  return sanitizeGraphState(
    {
      taskStatuses,
      projectStatuses,
      labelColors,
      savedViews,
      projectSavedViews,
      viewSorts,
      customProperties,
      // Counters only ever move forward: take the max across every copy.
      ...counterFields(
        maxNextEntityId(...sanitized.map((s) => s.nextTaskId)),
        maxNextEntityId(...sanitized.map((s) => s.nextProjectId))
      ),
    },
    defaultHubGroupBy
  )
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

function hasOwn(obj: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key)
}

/** 3-way pick for a whole field: an untouched local value defers to disk, a local change wins. */
function mergeScalarForWrite<V>(base: V, disk: V, local: V): V {
  return sameJson(local, base) ? disk : local
}

/**
 * 3-way merge of a record map (`labelColors`, `viewSorts`): starts from disk so keys
 * added/changed only on disk survive, drops keys deleted locally unless disk changed
 * them meanwhile, and applies every key added or changed locally.
 */
function mergeRecordForWrite<V>(
  base: Record<string, V>,
  disk: Record<string, V>,
  local: Record<string, V>
): Record<string, V> {
  const out: Record<string, V> = { ...disk }
  for (const [key, baseValue] of Object.entries(base)) {
    if (!hasOwn(local, key) && hasOwn(out, key) && sameJson(out[key], baseValue)) {
      delete out[key]
    }
  }
  for (const [key, localValue] of Object.entries(local)) {
    if (!hasOwn(base, key) || !sameJson(base[key], localValue)) {
      out[key] = localValue
    }
  }
  return out
}

/**
 * 3-way merge of an id-keyed view list (`savedViews`, `projectSavedViews`), in disk
 * order with local additions appended, or, if the list was reordered locally, in local order
 * with external additions appended (T-21299). Only views in both base and local count as
 * reordered, so a view both added and moved before its first write is still appended:
 * - a view deleted locally (in base, not in local) is dropped;
 * - a view in base keeps local's version if local changed it, otherwise disk's;
 * - a view added only on disk is kept unless its (case-insensitive) name collides
 *   with a view added or renamed locally (sanitization keeps one view per name, and
 *   the local one wins);
 * - a view added locally is appended; a view deleted on disk stays deleted unless
 *   local edited it (an edit beats a remote delete, as for record maps).
 */
function mergeViewListForWrite<V>(
  base: ReadonlyArray<V>,
  disk: ReadonlyArray<V>,
  local: ReadonlyArray<V>,
  idOf: (v: V) => string = (v) => (v as { id: string }).id,
  nameKey: (v: V) => string = (v) => (v as { name: string }).name.trim().toLowerCase()
): V[] {
  const baseById = new Map(base.map((v) => [idOf(v), v]))
  const localById = new Map(local.map((v) => [idOf(v), v]))
  const isLocalChange = (v: V): boolean => {
    const prev = baseById.get(idOf(v))
    return !prev || !sameJson(prev, v)
  }
  const localChangedNames = new Set(local.filter(isLocalChange).map(nameKey))

  const out: V[] = []
  const placed = new Set<string>()
  for (const diskView of disk) {
    const baseView = baseById.get(idOf(diskView))
    const localView = localById.get(idOf(diskView))
    if (baseView) {
      if (!localView) continue // intentionally deleted locally
      out.push(sameJson(localView, baseView) ? diskView : localView)
    } else if (localView) {
      out.push(localView) // same id added on both sides: local wins
    } else {
      if (localChangedNames.has(nameKey(diskView))) continue
      out.push(diskView) // added externally
    }
    placed.add(idOf(diskView))
  }
  for (const localView of local) {
    if (placed.has(idOf(localView)) || !isLocalChange(localView)) continue
    out.push(localView)
    placed.add(idOf(localView))
  }

  const baseOrder = base.map(idOf).filter((id) => localById.has(id))
  const localOrder = local.map(idOf).filter((id) => baseById.has(id))
  if (sameJson(baseOrder, localOrder)) return out
  const localIndex = new Map(local.map((v, i) => [idOf(v), i]))
  const rank = (v: V): number => localIndex.get(idOf(v)) ?? local.length
  return out.sort((a, b) => rank(a) - rank(b))
}

/**
 * Merges the in-memory `local` graph state with what is on `[[Tasks]]` right before
 * a write, so a write never clobbers edits synced from another machine (Git, Logseq
 * Sync, iCloud) that this machine has not re-read yet.
 *
 * `base` is the on-disk state `local` was derived from (the last state read from or
 * written to `[[Tasks]]`); it lets the merge tell intentional local deletions apart
 * from external additions:
 * - `base` equals `disk` (no external change): `local` is returned as is.
 * - `base` is null (nothing known about disk, e.g. a sync file appeared after a
 *   confirmed-missing read): conservative union via `mergeGraphStates([local, disk])`;
 *   local wins on conflicts, disk's views/colors/sorts and non-default statuses survive.
 * - otherwise a field-by-field 3-way merge: whole-value fields (`taskStatuses`,
 *   `projectStatuses`) keep disk unless changed locally; record maps and id-keyed
 *   view lists merge per key/id (see the helpers above).
 *
 * Only durable `latm-state` fields are merged: the result never carries
 * `hubViewState`, which is persisted (last writer wins) in its own `latm-hub-view`
 * block. Callers that keep `hubViewState` in memory re-attach it themselves.
 *
 * In every case `nextTaskId` / `nextProjectId` are the max of disk and local (base is
 * ignored), so an ID counter never moves backward across devices.
 */
export function mergeGraphStateForWrite(
  base: GraphState | null,
  disk: GraphState,
  local: GraphState,
  defaultHubGroupBy: PluginSettings['defaultHubGroupBy'] = 'project'
): GraphState {
  const cleanDisk = withoutHubViewState(sanitizeGraphState(disk, defaultHubGroupBy))
  const cleanLocal = withoutHubViewState(sanitizeGraphState(local, defaultHubGroupBy))
  if (base === null) {
    return mergeGraphStates([cleanLocal, cleanDisk], defaultHubGroupBy)
  }
  const counters = counterFields(
    maxNextEntityId(cleanDisk.nextTaskId, cleanLocal.nextTaskId),
    maxNextEntityId(cleanDisk.nextProjectId, cleanLocal.nextProjectId)
  )
  const cleanBase = withoutHubViewState(sanitizeGraphState(base, defaultHubGroupBy))
  if (sameJson(cleanDisk, cleanBase)) {
    return { ...cleanLocal, ...counters }
  }

  const merged: GraphState = {
    taskStatuses: mergeScalarForWrite(cleanBase.taskStatuses, cleanDisk.taskStatuses, cleanLocal.taskStatuses),
    projectStatuses: mergeScalarForWrite(
      cleanBase.projectStatuses,
      cleanDisk.projectStatuses,
      cleanLocal.projectStatuses
    ),
    labelColors: mergeRecordForWrite(cleanBase.labelColors, cleanDisk.labelColors, cleanLocal.labelColors),
    viewSorts: mergeRecordForWrite(cleanBase.viewSorts, cleanDisk.viewSorts, cleanLocal.viewSorts),
    savedViews: mergeViewListForWrite(cleanBase.savedViews, cleanDisk.savedViews, cleanLocal.savedViews),
    projectSavedViews: mergeViewListForWrite(
      cleanBase.projectSavedViews,
      cleanDisk.projectSavedViews,
      cleanLocal.projectSavedViews
    ),
    // Per key, like saved views per id: local deletions stick, external additions survive.
    customProperties: mergeViewListForWrite(
      cleanBase.customProperties,
      cleanDisk.customProperties,
      cleanLocal.customProperties,
      (d) => d.key,
      (d) => d.key
    ),
    ...counters,
  }
  return sanitizeGraphState(merged, defaultHubGroupBy)
}

export interface DeletedEntityRef {
  entityType: EntityType
  ticketId: string
  numericId: number
}

/**
 * Builds the `GraphState` patch that cleans up after a Task/Project page was deleted
 * (Decision B2), returning only the fields that actually change:
 * - raises `nextTaskId` / `nextProjectId` to at least `numericId + 1`, so the deleted ID
 *   is never handed out again (also for graphs that predate the counters);
 * - drops `viewSorts['task:T-N']` / `viewSorts['project:P-N']`;
 * - projects: strips the ticket ID from every task
 *   `filter.projects` (`savedViews` and, when present, `hubViewState.tasks`).
 */
export function buildDeleteCleanupGraphStatePatch(
  state: GraphState,
  deleted: DeletedEntityRef
): { changed: boolean; patch: Partial<GraphState> } {
  const patch: Partial<GraphState> = {}
  const ticketUpper = deleted.ticketId.trim().toUpperCase()
  const isTask = deleted.entityType === 'task'

  const counterKey = isTask ? 'nextTaskId' : 'nextProjectId'
  const current = sanitizeNextEntityId(state[counterKey])
  const floor = maxNextEntityId(current, deleted.numericId + 1)
  if (floor !== undefined && floor !== current) {
    patch[counterKey] = floor
  }

  const sortKey = isTask ? taskViewSortKey(ticketUpper) : projectViewSortKey(ticketUpper)
  if (hasOwn(state.viewSorts, sortKey)) {
    const viewSorts: GraphState['viewSorts'] = { ...state.viewSorts }
    delete viewSorts[sortKey]
    patch.viewSorts = viewSorts
  }

  const withoutProject = (projects: string[]) => removeProjectFromFilterList(projects, deleted.ticketId)

  let savedViewsChanged = false
  const savedViews = state.savedViews.map((view) => {
    // Saved views only reference projects (by ticket ID); a deleted task leaves them as is.
    if (isTask) return view
    const projects = withoutProject(view.filter.projects)
    if (projects.length === view.filter.projects.length) return view
    savedViewsChanged = true
    return { ...view, filter: { ...view.filter, projects } }
  })
  if (savedViewsChanged) patch.savedViews = savedViews

  const hub = state.hubViewState
  if (!isTask && hub) {
    const projects = withoutProject(hub.tasks.filter.projects)
    if (projects.length !== hub.tasks.filter.projects.length) {
      patch.hubViewState = {
        ...hub,
        tasks: { ...hub.tasks, filter: { ...hub.tasks.filter, projects } },
      }
    }
  }

  return { changed: Object.keys(patch).length > 0, patch }
}

export function replaceGraphStateInBlockContent(
  existingContent: string,
  commentLine: string
): string {
  const cleanComment = commentLine.trim()
  if (!existingContent.trim()) {
    return cleanComment
  }
  const lines = existingContent.split(/\r?\n/)
  let replaced = false
  const nextLines: string[] = []
  for (const line of lines) {
    if (GRAPH_STATE_ANY_LINE_RE.test(line)) {
      if (!replaced) {
        replaced = true
        nextLines.push(cleanComment)
      }
      continue
    }
    nextLines.push(line)
  }
  if (!replaced) {
    nextLines.push(cleanComment)
  }
  return nextLines.join('\n')
}

export function removeGraphStateFromBlockContent(existingContent: string): string {
  if (!existingContent.trim()) return ''
  const lines = existingContent.split(/\r?\n/)
  const remaining = lines.filter((line) => !GRAPH_STATE_ANY_LINE_RE.test(line))
  const joined = remaining.join('\n')
  return joined.trim() ? joined : ''
}
