import type { GraphState, PluginSettings, StatusGroupTab } from './types'
import {
  cloneHubViewState,
  DEFAULT_VIEW_SORT,
  normalizeSortDirection,
  normalizeTaskSortBy,
  sanitizeManualOrder,
  sanitizeProjectSavedViews,
  sanitizeViewSortConfig,
  sanitizeViewSortsMap,
} from './views'
import { DEFAULT_PROJECT_STATUSES, DEFAULT_TASK_STATUSES, parseSettings } from './workflows'

export const GRAPH_STATE_VERSION = 1
export const GRAPH_STATE_COMMENT_PREFIX = 'latm-state:'
export const GRAPH_STATE_LINE_RE = /^\s*<!--\s*latm-state:\s*(\{.*\})\s*-->\s*$/
export const GRAPH_STATE_ANY_LINE_RE = /^\s*<!--\s*latm-state:.*-->\s*$/

export {
  DEFAULT_VIEW_SORT,
  normalizeSortDirection,
  normalizeTaskSortBy,
  sanitizeManualOrder,
  sanitizeViewSortConfig,
  sanitizeViewSortsMap,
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
        statusGroups: [...(v.filter.statusGroups ?? [])],
        categories: [...v.filter.categories],
        priorities: [...v.filter.priorities],
        labels: [...v.filter.labels],
        projects: [...v.filter.projects],
        dueStates: [...v.filter.dueStates],
      },
      manualOrder: [...(v.manualOrder ?? [])],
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
      },
    })),
    viewSorts: sanitizeViewSortsMap(settings.viewSorts),
    ...(settings.hubViewState ? { hubViewState: cloneHubViewState(settings.hubViewState) } : {}),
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
    hubViewState: src.hubViewState,
    defaultHubGroupBy,
  })
  return extractGraphStateFromSettings(parsed)
}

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
    ...(clean.hubViewState ? { hubViewState: clean.hubViewState } : {}),
  }
  const safeJson = JSON.stringify(payload)
    .replace(/-->/g, '--\\u003e')
    .replace(/[\r\n]/g, ' ')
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

function collectGraphStatesFromBlocks(
  blocks: ReadonlyArray<{ uuid?: string; content?: string; children?: unknown[] }>,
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
        if (GRAPH_STATE_ANY_LINE_RE.test(line)) {
          counter.totalCommentLines++
          if (blockUuid && !seenBlockUuids.has(blockUuid)) {
            seenBlockUuids.add(blockUuid)
            commentBlockUuids.push(blockUuid)
          }
        }
        const res = parseGraphStateComment(line)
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
      collectGraphStatesFromBlocks(
        block.children as ReadonlyArray<{ uuid?: string; content?: string; children?: unknown[] }>,
        matches,
        commentBlockUuids,
        seenBlockUuids,
        counter
      )
    }
  }
}

export function extractAllGraphStatesFromBlocks(
  blocks: ReadonlyArray<{ uuid?: string; content?: string; children?: unknown[] }>
): AllExtractedBlockGraphStates {
  const matches: ExtractedBlockGraphState[] = []
  const commentBlockUuids: string[] = []
  const seenBlockUuids = new Set<string>()
  const counter = { totalCommentLines: 0 }
  collectGraphStatesFromBlocks(blocks, matches, commentBlockUuids, seenBlockUuids, counter)
  return {
    matches,
    commentBlockUuids,
    totalCommentLines: counter.totalCommentLines,
  }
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

  const hubViewState = first.hubViewState ?? rest.find((s) => s.hubViewState)?.hubViewState

  return sanitizeGraphState(
    {
      taskStatuses,
      projectStatuses,
      labelColors,
      savedViews,
      projectSavedViews,
      viewSorts,
      ...(hubViewState ? { hubViewState } : {}),
    },
    defaultHubGroupBy
  )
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
