/**
 * Per-entity status transition history (pure helpers, no @logseq/libs or DOM).
 *
 * Each Task/Project's history is stored on the [[Tasks]] page as one block holding
 * a single-line HTML comment keyed by its immutable ticket ID:
 *
 *   <!-- latm-status-history: {"v":1,"id":"T-12","entries":[{"at":"2026-11-27 09:00","from":null,"to":"Todo"}]} -->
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

export interface StatusHistoryRecord {
  ticketId: string
  entries: StatusTransition[]
}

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

export function serializeStatusHistoryComment(record: StatusHistoryRecord): string {
  const payload = {
    v: STATUS_HISTORY_VERSION,
    id: normalizeTicketKey(record.ticketId),
    entries: sanitizeStatusHistoryEntries(record.entries),
  }
  const safeJson = stringifyForHtmlComment(payload)
  return `<!-- ${STATUS_HISTORY_COMMENT_PREFIX} ${safeJson} -->`
}

export function parseStatusHistoryComment(content: string | null | undefined): StatusHistoryRecord | null {
  if (!content || typeof content !== 'string') return null
  for (const line of content.split(/\r?\n/)) {
    const match = line.match(STATUS_HISTORY_LINE_RE)
    if (!match) continue
    try {
      const parsed = JSON.parse(match[1]) as Record<string, unknown>
      const id = typeof parsed.id === 'string' ? normalizeTicketKey(parsed.id) : ''
      if (!/^[TP]-\d+$/.test(id)) continue
      return { ticketId: id, entries: sanitizeStatusHistoryEntries(parsed.entries) }
    } catch {
      continue
    }
  }
  return null
}

export interface ExtractedStatusHistories {
  /** Merged entries keyed by upper-case ticket ID. */
  byTicket: Map<string, StatusTransition[]>
  /** Every block UUID holding a history comment, keyed by ticket ID (first is canonical). */
  blockUuidsByTicket: Map<string, string[]>
}

interface BlockLike {
  uuid?: unknown
  content?: unknown
  children?: unknown
}

export function extractStatusHistoriesFromBlocks(
  blocks: ReadonlyArray<BlockLike>
): ExtractedStatusHistories {
  const lists = new Map<string, StatusTransition[][]>()
  const blockUuidsByTicket = new Map<string, string[]>()

  const visit = (list: ReadonlyArray<BlockLike>): void => {
    for (const blk of list) {
      const rec = parseStatusHistoryComment(typeof blk.content === 'string' ? blk.content : null)
      if (rec) {
        const bucket = lists.get(rec.ticketId) ?? []
        bucket.push(rec.entries)
        lists.set(rec.ticketId, bucket)
        if (typeof blk.uuid === 'string' && blk.uuid) {
          const uuids = blockUuidsByTicket.get(rec.ticketId) ?? []
          uuids.push(blk.uuid)
          blockUuidsByTicket.set(rec.ticketId, uuids)
        }
      }
      if (Array.isArray(blk.children) && blk.children.length > 0) {
        visit(blk.children as BlockLike[])
      }
    }
  }
  visit(blocks)

  const byTicket = new Map<string, StatusTransition[]>()
  for (const [id, entryLists] of lists) {
    byTicket.set(id, mergeStatusHistoryEntries(entryLists))
  }
  return { byTicket, blockUuidsByTicket }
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
