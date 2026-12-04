/**
 * Per-task manual ("custom") sort rank stored in a hidden comment block (pure helpers, no
 * @logseq/libs or DOM).
 *
 * Each Task page that has been placed by drag-and-drop owns one dedicated top-level block
 * holding a single-line HTML comment (the owning page identifies the task, so no ticket ID
 * is stored):
 *
 *   <!-- latm-order: {"v":1,"key":"a0V"} -->
 *
 * `key` is a `fractionalIndex.ts` key compared by code point. A task without a (valid) block
 * is unranked. Like `latm-status-history`, the block is plugin metadata: it is hidden on
 * entity pages, never treated as a user note, and never stamps `edited::`. It lives outside
 * Block 1 so reordering never rewrites the user-visible properties.
 */

import { stringifyForHtmlComment } from './commentJson'
import { sanitizeOrderKey } from './fractionalIndex'
import { isStatusHistoryBlockContent } from './statusHistory'

export const ORDER_BLOCK_VERSION = 1
export const ORDER_COMMENT_PREFIX = 'latm-order:'
export const ORDER_LINE_RE = /^\s*<!--\s*latm-order:\s*(\{.*\})\s*-->\s*$/

export function serializeOrderComment(key: string): string {
  return `<!-- ${ORDER_COMMENT_PREFIX} ${stringifyForHtmlComment({ v: ORDER_BLOCK_VERSION, key })} -->`
}

/**
 * Parses the first `latm-order` comment line in `content`. Returns `undefined` when there is
 * none, and `null` when there is one whose key is missing or malformed (unranked).
 */
export function parseOrderComment(content: string | null | undefined): string | null | undefined {
  if (!content || typeof content !== 'string') return undefined
  for (const line of content.split(/\r?\n/)) {
    const match = line.match(ORDER_LINE_RE)
    if (!match) continue
    try {
      const parsed = JSON.parse(match[1]) as unknown
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
      return sanitizeOrderKey((parsed as Record<string, unknown>).key)
    } catch {
      return null
    }
  }
  return undefined
}

/** True when a block holds nothing but `latm-order` comment line(s): plugin metadata, not a note. */
export function isOrderBlockContent(content: unknown): boolean {
  if (!content || typeof content !== 'string') return false
  const lines = content.split(/\r?\n/).filter((l) => l.trim())
  return lines.length > 0 && lines.every((l) => ORDER_LINE_RE.test(l))
}

/**
 * True for the plugin's hidden per-page metadata blocks (`latm-status-history`, `latm-order`).
 * Note moves, duplicate merges and move anchors skip these so user notes never mix with them.
 */
export function isPluginMetadataBlockContent(content: unknown): boolean {
  const text = typeof content === 'string' ? content : null
  return isStatusHistoryBlockContent(text) || isOrderBlockContent(text)
}

export interface ExtractedOrderBlock {
  /** Rank from the first order block (`null` when absent or malformed). */
  order: string | null
  /** Every block UUID holding an order comment on this page (first is canonical). */
  blockUuids: string[]
}

interface BlockLike {
  uuid?: unknown
  content?: unknown
  children?: unknown
}

/**
 * Collects a Task page's order block(s) from its block tree (recursively, so a block that a
 * sync conflict nested elsewhere is still found). The first block's key wins.
 */
export function extractOrderFromBlocks(
  blocks: ReadonlyArray<BlockLike> | null | undefined
): ExtractedOrderBlock {
  let order: string | null = null
  let seen = false
  const blockUuids: string[] = []
  const visit = (list: ReadonlyArray<BlockLike>): void => {
    for (const blk of list) {
      if (isOrderBlockContent(blk.content)) {
        if (!seen) {
          seen = true
          order = parseOrderComment(blk.content as string) ?? null
        }
        if (typeof blk.uuid === 'string' && blk.uuid) blockUuids.push(blk.uuid)
      }
      if (Array.isArray(blk.children) && blk.children.length > 0) {
        visit(blk.children as BlockLike[])
      }
    }
  }
  if (Array.isArray(blocks)) visit(blocks)
  return { order, blockUuids }
}
