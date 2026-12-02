/**
 * Detects whether the user is typing in a Logseq block right now, so background writes
 * (`TicketReconciler` link repair, `DbChangeProcessor`'s Block 1 `edited::` / `status-changed::`
 * stamps and status history) can wait until editing ends instead of rewriting the block under
 * the live textarea or recording half-typed values.
 *
 * Two signals, checked in order:
 * 1. Host DOM: `hostDoc.activeElement` is a `<textarea>` inside `.editor-wrapper`; its block uuid
 *    is the nearest `[blockid]` ancestor's `blockid`. A textarea in `.editor-wrapper` with no
 *    `[blockid]` ancestor is treated as editing an unknown block (conservatively "editing").
 * 2. `logseq.Editor.checkEditing()`: the editing block's uuid string, or `false`. Failures (API
 *    unavailable, IPC error) count as "not editing".
 *
 * DOM checks are cross-realm safe: the plugin runs in an iframe while `hostDoc` is the parent
 * document, so they compare `tagName` and duck-type `closest` / `getAttribute` instead of using
 * `instanceof Element`.
 */

interface ClosestCapable {
  tagName?: unknown
  closest?: (selector: string) => { getAttribute?: (name: string) => string | null } | null
}

/**
 * The block being edited according to the host DOM: `undefined` when no editor textarea has
 * focus, `null` when one has focus but its block uuid can't be read, else the uuid.
 */
function domEditingBlockUuid(hostDoc: Document | null): string | null | undefined {
  const active = hostDoc?.activeElement as ClosestCapable | null | undefined
  if (!active || active.tagName !== 'TEXTAREA' || typeof active.closest !== 'function') {
    return undefined
  }
  if (!active.closest('.editor-wrapper')) return undefined
  const blockEl = active.closest('[blockid]')
  const blockId = typeof blockEl?.getAttribute === 'function' ? blockEl.getAttribute('blockid') : null
  return blockId || null
}

async function apiEditingBlockUuid(): Promise<string | null> {
  try {
    const editing = await logseq.Editor.checkEditing()
    return typeof editing === 'string' && editing ? editing : null
  } catch {
    return null
  }
}

/**
 * `true` when any of `blockUuids` is being edited, or when an editor textarea has focus but its
 * block can't be identified. An empty list is never "editing" unless that unknown-block case
 * applies.
 */
export async function isAnyBlockActivelyEditing(
  blockUuids: ReadonlyArray<string>,
  hostDoc: Document | null
): Promise<boolean> {
  const wanted = new Set(blockUuids.map((uuid) => uuid.toLowerCase()))
  const domUuid = domEditingBlockUuid(hostDoc)
  if (domUuid === null) return true
  if (domUuid !== undefined && wanted.has(domUuid.toLowerCase())) return true
  if (wanted.size === 0) return false
  const apiUuid = await apiEditingBlockUuid()
  return apiUuid !== null && wanted.has(apiUuid.toLowerCase())
}

/** `true` when `blockUuid` is being edited (or an unidentifiable editor textarea has focus). */
export function isBlockActivelyEditing(
  blockUuid: string,
  hostDoc: Document | null
): Promise<boolean> {
  return isAnyBlockActivelyEditing([blockUuid], hostDoc)
}
