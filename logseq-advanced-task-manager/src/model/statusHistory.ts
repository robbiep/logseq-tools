/**
 * Per-entity status transition history (pure helpers, no @logseq/libs or DOM).
 *
 * Each Task/Project's history lives in its Block 1 `<!-- latm: {...} -->` comment (`history`
 * key, `model/latmBlock1.ts`), written in the same block update as `status::`, so Logseq's
 * native undo/redo reverts it together with the status.
 *
 * `at` uses the same plaintext `<preferredDateFormat> HH:mm` timestamp as `created::`
 * / `edited::` / `status-changed::`. Status names are stored as plain text (never
 * `[[wiki-links]]`), and `stringifyForHtmlComment` escapes `[[`, `]]` and `-->` inside
 * the JSON strings.
 */

/**
 * Upper bound per entity (newest kept) so Block 1, which anyone opening the page in the editor
 * sees raw, stays compact.
 */
export const MAX_STATUS_HISTORY_ENTRIES = 50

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
