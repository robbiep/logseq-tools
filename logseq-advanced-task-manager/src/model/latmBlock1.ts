/**
 * Per-entity plugin metadata stored inside Block 1 (pure helpers, no @logseq/libs or DOM).
 *
 * Every Task/Project page keeps its plugin-owned metadata in ONE single-line HTML comment that
 * is always the LAST line of Block 1 (the page-properties pre-block), below the `key:: value`
 * property lines:
 *
 *   status:: In Progress
 *   edited:: Dec 4th, 2026 16:45
 *   <!-- latm: {"v":1,"order":"a0V","history":[{"at":"…","from":"Todo","to":"In Progress"}]} -->
 *
 * Why Block 1: Logseq OG keeps one undo entry per block write, so keeping the status, its
 * timestamps, its history entry and the manual order in one block makes every single-entity
 * change exactly one write, which Logseq's native `Cmd+Z` / `Cmd+Shift+Z` reverts and reapplies
 * atomically (B2.6). Logseq still treats Block 1 as the properties block (`page-property`
 * queries match) as long as the comment is the last line; property lines below it are ignored
 * by Logseq, so the patcher (`model/properties.ts`) always re-emits the comment last.
 *
 * Payload (`"v":1`; empty keys omitted, the whole comment omitted when nothing is stored):
 * - `order`: manual ("custom") sort rank, a `model/fractionalIndex.ts` key (Tasks only).
 * - `history`: status transitions, oldest first, capped at `MAX_STATUS_HISTORY_ENTRIES`
 *   (`model/statusHistory.ts`).
 * - `propsExpanded`: the detail page's Properties toggle (RED-2), emitted as `true` only;
 *   collapsed (the default) is stored by omitting the key. Written alone, like `order`, without
 *   stamping `edited::` / `status-changed::` (`EntityMutations.updateEntityPropsExpanded`).
 * - `tasksExpanded`: the detail page's Tasks (Project) / Subtasks (Task) section toggle (RED-12),
 *   same rules as `propsExpanded`: `true` only, collapsed (the default) omits the key
 *   (`EntityMutations.updateEntityTasksExpanded`).
 *
 * Serialized via `stringifyForHtmlComment` (no wiki-links, `-->` escaped). Block 1 is editable
 * by hand, so its contents are untrusted: malformed JSON parses as empty metadata and is
 * replaced on the next write; it never throws.
 */

import { stringifyForHtmlComment } from './commentJson'
import { sanitizeOrderKey } from './fractionalIndex'
import { sanitizeStatusHistoryEntries, type StatusTransition } from './statusHistory'

export const LATM_BLOCK1_VERSION = 1
export const LATM_BLOCK1_LINE_RE = /^\s*<!--\s*latm:\s*(.*?)\s*-->\s*$/

export interface Block1Meta {
  /** Manual sort rank (`null` = unranked). */
  order: string | null
  /** Status transitions, oldest first. */
  history: StatusTransition[]
  /**
   * Whether the entity page's Properties section is expanded (RED-2). Optional: absent and
   * `false` both mean collapsed, and only `true` is ever serialized.
   */
  propsExpanded?: boolean
  /**
   * Whether the entity page's Tasks / Subtasks section is expanded (RED-12). Optional: absent and
   * `false` both mean collapsed, and only `true` is ever serialized.
   */
  tasksExpanded?: boolean
}

export const EMPTY_BLOCK1_META: Readonly<Block1Meta> = Object.freeze({ order: null, history: [] })

export function isLatmBlock1Line(line: string): boolean {
  return LATM_BLOCK1_LINE_RE.test(line)
}

/** Parses one `latm` comment's JSON payload; malformed input yields empty metadata. */
function parsePayload(json: string): Block1Meta {
  try {
    const parsed = JSON.parse(json) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return emptyMeta()
    const src = parsed as Record<string, unknown>
    const meta: Block1Meta = {
      order: sanitizeOrderKey(src.order),
      history: sanitizeStatusHistoryEntries(src.history),
    }
    // Only a literal `true` counts (hand-edited values such as `"true"` or `1` read as collapsed).
    if (src.propsExpanded === true) meta.propsExpanded = true
    if (src.tasksExpanded === true) meta.tasksExpanded = true
    return meta
  } catch {
    return emptyMeta()
  }
}

function emptyMeta(): Block1Meta {
  return { order: null, history: [] }
}

/**
 * Reads the `latm` metadata from Block 1's content (the first `latm` comment line wins;
 * normally there is exactly one, the last line). Absent or malformed → empty metadata.
 */
export function parseBlock1Meta(content: string | null | undefined): Block1Meta {
  if (!content || typeof content !== 'string' || !content.includes('latm:')) return emptyMeta()
  for (const line of content.split(/\r?\n/)) {
    const match = line.match(LATM_BLOCK1_LINE_RE)
    if (match) return parsePayload(match[1])
  }
  return emptyMeta()
}

/** The `<!-- latm: {...} -->` line for `meta`, or `null` when there is nothing to store. */
export function serializeBlock1MetaComment(meta: Readonly<Block1Meta>): string | null {
  const payload: Record<string, unknown> = { v: LATM_BLOCK1_VERSION }
  const order = sanitizeOrderKey(meta.order)
  if (order) payload.order = order
  const history = sanitizeStatusHistoryEntries(meta.history)
  if (history.length > 0) payload.history = history
  if (meta.propsExpanded === true) payload.propsExpanded = true
  if (meta.tasksExpanded === true) payload.tasksExpanded = true
  if (Object.keys(payload).length === 1) return null
  return `<!-- latm: ${stringifyForHtmlComment(payload)} -->`
}
