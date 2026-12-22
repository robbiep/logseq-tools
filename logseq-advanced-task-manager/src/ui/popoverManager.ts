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
  /** The option picker's edit menu (U-29), a child of an open `picker`. */
  optionEdit: 'optionEdit',
  hub: 'hub',
  hubSub: 'hubSub',
  /** The Task/Project header's Tasks/Subtasks `Display` popover (RED-5, `ui/entityTasksSection.ts`). */
  tasksDisplay: 'tasksDisplay',
  /** The Task/Project header's `(i)` Page Info popover (RED-1, `ui/pageInfoPopover.ts`). */
  pageInfo: 'pageInfo',
  /** The Comments popover of task rows and project rows/cards (T-21183.5, `ui/commentsPopover.ts`). */
  comments: 'comments',
} as const

export interface PopoverFilterOptions {
  /** Keys to leave out (neither counted by `hasAnyActivePopover` nor closed). */
  excludeKeys?: readonly string[]
}

/** Upper bound on `closeAllPopovers` passes when close callbacks open new popovers. */
const MAX_CLOSE_ALL_PASSES = 10

const activePopovers = new Map<string, () => void>()
/** Parent key of each key last registered with `parent` (read only for open keys). */
const parentKeys = new Map<string, string>()
/** Open keys registered with `closeOnOtherOpen`: closed when a popover opens under another key. */
const closeOnOtherOpenKeys = new Set<string>()
/** Where each open popover registered with `anchor` was opened from (`closePopoversAnchoredIn`). */
const anchors = new Map<string, { el: Element; mount: Element | null }>()

/** The control a property picker was opened from; matched by `ui/pickerToggle.ts` (T-21158). */
export interface PopoverTrigger {
  id: string
  /** Its tagged control (`<attr>=<value>`), if it has one. */
  control: string | null
  surface: Element
  surfaceKind: string
  mount: Element | null
}
/** Triggers of the open popovers that have one (`setPopoverTrigger`). */
const triggers = new Map<string, PopoverTrigger>()

/** Drops every trace of `key` from the registry (its `close` has not run yet). */
function forget(key: string): void {
  activePopovers.delete(key)
  closeOnOtherOpenKeys.delete(key)
  anchors.delete(key)
  triggers.delete(key)
}

/**
 * Registers `close` as the open popover for `key`, first closing a different popover already
 * registered there. Returns a disposer that removes the registration only while `close` is still
 * the one registered under `key` (call it from the popover's own `close`).
 *
 * `parent`: the key of the popover this one belongs to (e.g. the option edit menu in a
 * `picker`). While a child is open its parent leaves `Esc` and outside clicks to it
 * (`hasOpenChildPopover`), and a modal's `Esc` closes only the child (`closeTopPopovers`).
 *
 * `closeOnOtherOpen`: a passive popover (the header's Page Info, RED-1) that closes as soon as a
 * popover registers under any other key, even one opened from the keyboard (no outside click).
 * A child registered with `parent: key` does not close it.
 *
 * `anchor`: the element the popover was opened from, so a host hiding part of the page can close
 * it with `closePopoversAnchoredIn`. Pass it for anything opened from a detail header or rail:
 * without it the popover stays open when that surface hides or unmounts.
 */
export function registerActivePopover(
  key: string,
  close: () => void,
  opts: { parent?: string; closeOnOtherOpen?: boolean; anchor?: Element } = {}
): () => void {
  const previous = activePopovers.get(key)
  if (previous && previous !== close) {
    forget(key)
    previous()
  }
  for (const other of Array.from(closeOnOtherOpenKeys)) {
    if (other !== key && other !== opts.parent) closePopover(other)
  }
  activePopovers.set(key, close)
  if (opts.parent) parentKeys.set(key, opts.parent)
  else parentKeys.delete(key)
  if (opts.closeOnOtherOpen) closeOnOtherOpenKeys.add(key)
  else closeOnOtherOpenKeys.delete(key)
  if (opts.anchor) anchors.set(key, { el: opts.anchor, mount: opts.anchor.closest('[data-latm-mount]') })
  else anchors.delete(key)
  return () => {
    // Also runs after `closePopover` / `closeAllPopovers` already dropped the entry; a newer
    // registration under the same key keeps both its entry and its flag.
    const current = activePopovers.get(key)
    if (current !== undefined && current !== close) return
    forget(key)
  }
}

/** Closes the popover registered under `key`, if any. */
export function closePopover(key: string): void {
  const close = activePopovers.get(key)
  if (!close) return
  forget(key)
  close()
}

/**
 * Closes the popovers opened from inside `root`, a plugin mount about to be hidden or emptied.
 * An anchor's mount counts too: a re-render may have replaced the anchor while its popover stayed
 * open. Popovers of other mounts (e.g. a Right Sidebar item's) are left alone.
 */
export function closePopoversAnchoredIn(root: Element): void {
  for (const [key, { el, mount }] of Array.from(anchors)) {
    if (root.contains(el) || (mount && root.contains(mount))) closePopover(key)
  }
}

/**
 * Whether a popover opened from inside `root` is open, e.g. from a Task pill in a comment. As in
 * `closePopoversAnchoredIn`, also when its anchor was redrawn since.
 */
export function hasPopoverAnchoredIn(root: Element): boolean {
  for (const { el, mount } of anchors.values()) {
    if (root.contains(el) || (mount && root.contains(mount))) return true
  }
  return false
}

/** Records `trigger` for the popover(s) currently open with `anchor` as their anchor, if any. */
export function setPopoverTrigger(anchor: Element, trigger: PopoverTrigger): void {
  for (const [key, { el }] of anchors) if (el === anchor) triggers.set(key, trigger)
}

export function getPopoverTrigger(key: string): PopoverTrigger | null {
  return triggers.get(key) ?? null
}

export function listPopoverTriggers(): Array<[key: string, trigger: PopoverTrigger]> {
  return Array.from(triggers)
}

export function isPopoverOpen(key: string): boolean {
  return activePopovers.has(key)
}

/** Whether a popover registered with `parent: key` is open. */
export function hasOpenChildPopover(key: string): boolean {
  for (const open of activePopovers.keys()) if (parentKeys.get(open) === key) return true
  return false
}

/**
 * `Esc` for a container holding popovers (a modal): closes the open child popovers (those whose
 * parent is open) and keeps their parents; with none, closes every popover.
 */
export function closeTopPopovers(): void {
  const children = Array.from(activePopovers.keys()).filter((k) => {
    const parent = parentKeys.get(k)
    return parent !== undefined && activePopovers.has(parent)
  })
  if (children.length === 0) {
    closeAllPopovers()
    return
  }
  for (const key of children) closePopover(key)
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
      forget(key)
      try {
        close()
      } catch (err) {
        console.error(`[logseq-advanced-task-manager] failed closing popover "${key}":`, err)
      }
    }
  }
}
