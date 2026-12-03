/**
 * Registry of the plugin's open popovers, one slot per popover kind.
 *
 * Each popover module registers its `close` callback under a fixed key while it is open
 * (see `POPOVER_KEYS`). Opening a popover under a key that is already taken closes the previous
 * one, so every kind stays a singleton. Callers that must react to "any popover" (a modal's
 * `Esc` handler, the selection controllers, `logseq.beforeunload` teardown) use
 * `hasAnyActivePopover()` / `closeAllPopovers()` instead of knowing every module.
 *
 * Registered `close` callbacks are removed from the registry *before* they run, so a callback
 * may safely call back into this module (unregister itself, close another key, or call
 * `closeAllPopovers()` again).
 */

/** Keys used by the plugin's popover modules. */
export const POPOVER_KEYS = {
  status: 'status',
  icon: 'icon',
  rename: 'rename',
  pageAutocomplete: 'pageAutocomplete',
  date: 'date',
  picker: 'picker',
  hub: 'hub',
  hubSub: 'hubSub',
  projectSort: 'projectSort',
} as const

export interface PopoverFilterOptions {
  /** Keys to leave out (neither counted by `hasAnyActivePopover` nor closed). */
  excludeKeys?: readonly string[]
}

/** Upper bound on `closeAllPopovers` passes when close callbacks open new popovers. */
const MAX_CLOSE_ALL_PASSES = 10

const activePopovers = new Map<string, () => void>()

/**
 * Registers `close` as the open popover for `key`, first closing a different popover already
 * registered there. Returns a disposer that removes the registration only while `close` is still
 * the one registered under `key` (call it from the popover's own `close`).
 */
export function registerActivePopover(key: string, close: () => void): () => void {
  const previous = activePopovers.get(key)
  if (previous && previous !== close) {
    activePopovers.delete(key)
    previous()
  }
  activePopovers.set(key, close)
  return () => {
    if (activePopovers.get(key) === close) activePopovers.delete(key)
  }
}

/** Closes the popover registered under `key`, if any. */
export function closePopover(key: string): void {
  const close = activePopovers.get(key)
  if (!close) return
  activePopovers.delete(key)
  close()
}

export function isPopoverOpen(key: string): boolean {
  return activePopovers.has(key)
}

export function hasAnyActivePopover(opts?: PopoverFilterOptions): boolean {
  const exclude = opts?.excludeKeys
  if (!exclude || exclude.length === 0) return activePopovers.size > 0
  for (const key of activePopovers.keys()) {
    if (!exclude.includes(key)) return true
  }
  return false
}

/**
 * Closes every registered popover (except `excludeKeys`). Idempotent and re-entrant safe: a
 * failing `close` is logged and does not stop the others, and popovers opened by a `close`
 * callback are closed in a further pass (bounded).
 */
export function closeAllPopovers(opts?: PopoverFilterOptions): void {
  const exclude = opts?.excludeKeys ?? []
  for (let pass = 0; pass < MAX_CLOSE_ALL_PASSES; pass++) {
    const pending = Array.from(activePopovers.entries()).filter(([key]) => !exclude.includes(key))
    if (pending.length === 0) return
    for (const [key, close] of pending) {
      // An earlier callback in this pass may already have closed or replaced this entry.
      if (activePopovers.get(key) !== close) continue
      activePopovers.delete(key)
      try {
        close()
      } catch (err) {
        console.error(`[logseq-advanced-task-manager] failed closing popover "${key}":`, err)
      }
    }
  }
}
