import { stringifyForHtmlComment } from './commentJson'
import { extractAllCommentsFromBlocks, type AllExtractedBlockGraphStates } from './graphState'
import type { HubGroupBy, HubViewState } from './types'
import { cloneHubViewState, sanitizeHubViewState } from './views'

/**
 * `<!-- latm-hub-view: {"v":1,"activePane":...,"tasks":{...},"projects":{...}} -->`
 *
 * The Tasks Hub's last pane/tab/layout/filter/grouping/sort, persisted on `[[Tasks]]`
 * in its own single-line comment block, separate from the durable `latm-state` block
 * (workflows, saved views, label colors, manual sorts). Hub clicks are high-churn, so
 * this block is written debounced and last-writer-wins, and never rewrites
 * `latm-state` (fewer Git/Logseq Sync conflicts on the durable block).
 *
 * Pure: no `@logseq/libs` or DOM imports.
 */
export const HUB_VIEW_STATE_VERSION = 1
export const HUB_VIEW_STATE_COMMENT_PREFIX = 'latm-hub-view:'
export const HUB_VIEW_STATE_LINE_RE = /^\s*<!--\s*latm-hub-view:\s*(\{.*\})\s*-->\s*$/
export const HUB_VIEW_STATE_ANY_LINE_RE = /^\s*<!--\s*latm-hub-view:.*-->\s*$/

export function serializeHubViewStateComment(
  state: HubViewState,
  defaultHubGroupBy: HubGroupBy = 'project'
): string {
  const clean = sanitizeHubViewState(state, defaultHubGroupBy) ?? cloneHubViewState(state)
  const safeJson = stringifyForHtmlComment({ v: HUB_VIEW_STATE_VERSION, ...clean })
  return `<!-- ${HUB_VIEW_STATE_COMMENT_PREFIX} ${safeJson} -->`
}

/** Parses the first `latm-hub-view` line in `content` (same contract as `parseGraphStateComment`). */
export function parseHubViewStateComment(content: string): {
  found: boolean
  rawComment: string | null
  rawJson: string | null
  parsed: Record<string, unknown> | null
} {
  if (!content) {
    return { found: false, rawComment: null, rawJson: null, parsed: null }
  }
  for (const line of content.split(/\r?\n/)) {
    const match = line.match(HUB_VIEW_STATE_LINE_RE)
    if (!match) continue
    const rawJson = match[1]
    try {
      const parsed = JSON.parse(rawJson) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return { found: true, rawComment: line.trim(), rawJson, parsed: parsed as Record<string, unknown> }
      }
    } catch {
      return { found: false, rawComment: line.trim(), rawJson, parsed: null }
    }
  }
  return { found: false, rawComment: null, rawJson: null, parsed: null }
}

/** Every `latm-hub-view` comment in a block tree (mirrors `extractAllGraphStatesFromBlocks`). */
export function extractAllHubViewStatesFromBlocks(
  blocks: ReadonlyArray<{ uuid?: string; content?: string; children?: unknown[] }>
): AllExtractedBlockGraphStates {
  return extractAllCommentsFromBlocks(blocks, HUB_VIEW_STATE_ANY_LINE_RE, parseHubViewStateComment)
}

/**
 * The Hub view state stored by the first valid `latm-hub-view` comment (duplicates are
 * consolidated into the first on the next write; there is nothing to merge for
 * last-writer-wins view state), or undefined when there is none.
 */
export function hubViewStateFromExtracted(
  extracted: AllExtractedBlockGraphStates,
  defaultHubGroupBy: HubGroupBy
): HubViewState | undefined {
  for (const match of extracted.matches) {
    const state = sanitizeHubViewState(match.parsed, defaultHubGroupBy)
    if (state) return state
  }
  return undefined
}

/** Replaces the first `latm-hub-view` line of a block (dropping extra ones), or appends it. */
export function replaceHubViewStateInBlockContent(existingContent: string, commentLine: string): string {
  const cleanComment = commentLine.trim()
  if (!existingContent.trim()) {
    return cleanComment
  }
  let replaced = false
  const nextLines: string[] = []
  for (const line of existingContent.split(/\r?\n/)) {
    if (HUB_VIEW_STATE_ANY_LINE_RE.test(line)) {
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

/** Removes every `latm-hub-view` line from a block, returning '' when nothing else remains. */
export function removeHubViewStateFromBlockContent(existingContent: string): string {
  if (!existingContent.trim()) return ''
  const remaining = existingContent.split(/\r?\n/).filter((line) => !HUB_VIEW_STATE_ANY_LINE_RE.test(line))
  const joined = remaining.join('\n')
  return joined.trim() ? joined : ''
}
