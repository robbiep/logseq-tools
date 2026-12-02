/**
 * Per-entity status transition history (pure helpers, no @logseq/libs or DOM).
 *
 * Each Task/Project page stores its own history in one dedicated top-level block holding a
 * single-line HTML comment (the owning page identifies the entity, so no ticket ID is stored):
 *
 *   <!-- latm-status-history: {"v":1,"entries":[{"at":"2026-11-27 09:00","from":null,"to":"Todo"}]} -->
 *
 * `at` uses the same plaintext `<preferredDateFormat> HH:mm` timestamp as `created::`
 * / `edited::` / `status-changed::`. Status names are stored as plain text (never
 * `[[wiki-links]]`), and `stringifyForHtmlComment` escapes `[[`, `]]` and `-->` inside
 * the JSON strings.
 */

import { stringifyForHtmlComment } from './commentJson'

export const STATUS_HISTORY_VERSION = 1
export const STATUS_HISTORY_COMMENT_PREFIX = 'latm-status-history:'
export const STATUS_HISTORY_LINE_RE = /^\s*<!--\s*latm-status-history:\s*(\{.*\})\s*-->\s*$/
/** Upper bound per entity so a long-lived entity can't grow its block without limit. */
export const MAX_STATUS_HISTORY_ENTRIES = 200

export interface StatusTransition {
  /** Plaintext timestamp of the change. */
  at: string
  /** Previous status, or `null` for the initial status set at creation. */
  from: string | null
  to: string
}

/** Cache key for a ticket ID (`t-12` and `T-12` share one entry). */
export function normalizeTicketKey(ticketId: string): string {
  return ticketId.trim().toUpperCase()
}

function stripLinkSyntax(raw: string): string {
  return raw.replace(/\[\[|\]\]/g, '').trim()
}

function sanitizeTransition(raw: unknown): StatusTransition | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const src = raw as Record<string, unknown>
  const at = typeof src.at === 'string' ? src.at.trim() : ''
  const to = typeof src.to === 'string' ? stripLinkSyntax(src.to) : ''
  if (!at || !to) return null
  const from =
    typeof src.from === 'string' && stripLinkSyntax(src.from) ? stripLinkSyntax(src.from) : null
  return { at, from, to }
}

export function sanitizeStatusHistoryEntries(raw: unknown): StatusTransition[] {
  if (!Array.isArray(raw)) return []
  const out: StatusTransition[] = []
  for (const item of raw) {
    const clean = sanitizeTransition(item)
    if (clean) out.push(clean)
  }
  return out.slice(-MAX_STATUS_HISTORY_ENTRIES)
}

function transitionKey(t: StatusTransition): string {
  return `${t.at}\u0000${t.from ?? ''}\u0000${t.to}`
}

/**
 * Union several entry lists (e.g. duplicate blocks after a sync conflict),
 * dropping exact duplicates and keeping first-seen order per source.
 */
export function mergeStatusHistoryEntries(
  lists: ReadonlyArray<ReadonlyArray<StatusTransition>>
): StatusTransition[] {
  if (lists.length === 1) return lists[0].slice(-MAX_STATUS_HISTORY_ENTRIES)
  const seen = new Set<string>()
  const out: StatusTransition[] = []
  for (const list of lists) {
    for (const t of list) {
      const key = transitionKey(t)
      if (seen.has(key)) continue
      seen.add(key)
      out.push(t)
    }
  }
  return out.slice(-MAX_STATUS_HISTORY_ENTRIES)
}

export function appendStatusTransition(
  entries: ReadonlyArray<StatusTransition>,
  transition: StatusTransition
): StatusTransition[] {
  const clean = sanitizeTransition(transition)
  if (!clean) return entries.slice()
  return [...entries, clean].slice(-MAX_STATUS_HISTORY_ENTRIES)
}

export function serializePageStatusHistoryComment(entries: ReadonlyArray<StatusTransition>): string {
  const payload = {
    v: STATUS_HISTORY_VERSION,
    entries: sanitizeStatusHistoryEntries(entries),
  }
  const safeJson = stringifyForHtmlComment(payload)
  return `<!-- ${STATUS_HISTORY_COMMENT_PREFIX} ${safeJson} -->`
}

/**
 * Parses the first valid `latm-status-history` comment line in `content`. Tolerates (and
 * ignores) the legacy `"id"` field of the old `[[Tasks]]`-based format. Returns `null` when no
 * line parses to a payload with an `entries` array.
 */
export function parsePageStatusHistoryComment(
  content: string | null | undefined
): StatusTransition[] | null {
  if (!content || typeof content !== 'string') return null
  for (const line of content.split(/\r?\n/)) {
    const match = line.match(STATUS_HISTORY_LINE_RE)
    if (!match) continue
    try {
      const parsed = JSON.parse(match[1]) as unknown
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue
      const rawEntries = (parsed as Record<string, unknown>).entries
      if (!Array.isArray(rawEntries)) continue
      return sanitizeStatusHistoryEntries(rawEntries)
    } catch {
      continue
    }
  }
  return null
}

/**
 * True when a block holds nothing but `latm-status-history` comment line(s), i.e. it is a
 * plugin-owned history block rather than a user note.
 */
export function isStatusHistoryBlockContent(content: string | null | undefined): boolean {
  if (!content || typeof content !== 'string') return false
  const lines = content.split(/\r?\n/).filter((l) => l.trim())
  if (lines.length === 0) return false
  return lines.every((l) => STATUS_HISTORY_LINE_RE.test(l)) && parsePageStatusHistoryComment(content) !== null
}

export interface ExtractedPageStatusHistory {
  entries: StatusTransition[]
  /** Every block UUID holding a history comment on this page (first is canonical). */
  blockUuids: string[]
  canonicalBlockUuid: string | null
}

export interface BlockLike {
  uuid?: unknown
  content?: unknown
  children?: unknown
}

/**
 * Collects a Task/Project page's status history from its block tree (recursively), merging
 * entries across duplicate history blocks (e.g. after a sync conflict).
 */
export function extractPageStatusHistoryFromBlocks(
  blocks: ReadonlyArray<BlockLike>
): ExtractedPageStatusHistory {
  const lists: StatusTransition[][] = []
  const blockUuids: string[] = []

  const visit = (list: ReadonlyArray<BlockLike>): void => {
    for (const blk of list) {
      const content = typeof blk.content === 'string' ? blk.content : null
      if (isStatusHistoryBlockContent(content)) {
        lists.push(parsePageStatusHistoryComment(content) ?? [])
        if (typeof blk.uuid === 'string' && blk.uuid) blockUuids.push(blk.uuid)
      }
      if (Array.isArray(blk.children) && blk.children.length > 0) {
        visit(blk.children as BlockLike[])
      }
    }
  }
  visit(blocks)

  return {
    entries: lists.length > 0 ? mergeStatusHistoryEntries(lists) : [],
    blockUuids,
    canonicalBlockUuid: blockUuids[0] ?? null,
  }
}

export function statusHistoriesEqual(
  a: ReadonlyArray<StatusTransition> | undefined,
  b: ReadonlyArray<StatusTransition> | undefined
): boolean {
  const left = a ?? []
  const right = b ?? []
  if (left.length !== right.length) return false
  for (let i = 0; i < left.length; i++) {
    if (transitionKey(left[i]) !== transitionKey(right[i])) return false
  }
  return true
}
