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
 *
 * It also closes every popover on a press of Logseq's Right Sidebar `...` button, which the
 * popovers' own outside-`mousedown` handlers never see (`isSidebarMenuPress`).
 */
import { asHostElement } from './dom'

/** Keys used by the plugin's popover modules. */
export const POPOVER_KEYS = {
  status: 'status',
  icon: 'icon',
  rename: 'rename',
  pageAutocomplete: 'pageAutocomplete',
  date: 'date',
  /** The date picker's time list (T-21309, `ui/timeField.ts`), a child of an open `date`. */
  dateTime: 'dateTime',
  picker: 'picker',
  /** The option picker's edit menu (U-29), a child of an open `picker`. */
  optionEdit: 'optionEdit',
  /** The option picker's `Clear` confirmation (T-21280), a child of an open `picker`. */
  pickerClearConfirm: 'pickerClearConfirm',
  hub: 'hub',
  hubSub: 'hubSub',
  /** The Task/Project header's Tasks/Subtasks `Display` popover (RED-5, `ui/entityTasksSection.ts`). */
  tasksDisplay: 'tasksDisplay',
  /** Its `Filter` popover (T-21283). */
  tasksFilter: 'tasksFilter',
  /** The Task/Project header's `(i)` Page Info popover (RED-1, `ui/pageInfoPopover.ts`). */
  pageInfo: 'pageInfo',
  /** The Comments popover of task rows and project rows/cards (T-21183.5, `ui/commentsPopover.ts`). */
  comments: 'comments',
  /** The Calendar's list of one day's items (T-21311, `ui/calendarView.ts`). */
  calendarDay: 'calendarDay',
} as const

export interface PopoverFilterOptions {
  /** Keys to leave out (neither counted by `hasAnyActivePopover` nor closed). */
  excludeKeys?: readonly string[]
}

/** Upper bound on `closeAllPopovers` passes when close callbacks open new popovers. */
const MAX_CLOSE_ALL_PASSES = 10

const activePopovers = new Map<string, () => void>()
/** Parent key of each key last registered as a child (read only for open keys). */
const parentKeys = new Map<string, string>()
/** Open keys registered with `closeOnOtherOpen`: closed when a popover opens under another key. */
const closeOnOtherOpenKeys = new Set<string>()
/**
 * What an anchor belongs to that outlives its re-renders. A comment's Task/Project pill counts: it is
 * redrawn in place, and the comment around it can change while the rest of the mount stays.
 */
const ANCHOR_MOUNT_SELECTOR = '[data-latm-mount], [data-latm-comment-pill]'
/** Where each open popover registered with `anchor` was opened from (`closePopoversAnchoredIn`). */
const anchors = new Map<string, { el: Element; mount: Element | null }>()

/** The control a property picker was opened from; matched by `ui/pickerToggle.ts` (T-21158). */
export interface PopoverTrigger {
  id: string
  /** Its tagged control (`<attr>=<value>`), if it has one. */
  control: string | null
  /** Selector of the anchor when it isn't that control itself (`ANCHOR_PARTS`, or a menu's button). */
  anchorPart: string | null
  surface: Element
  surfaceKind: string
  mount: Element | null
}
/** Triggers of the open popovers that have one (`setPopoverTrigger`). */
const triggers = new Map<string, PopoverTrigger>()

/** Per open key: removes its `pointerdown` listener (`listenForSidebarMenu`). */
const sidebarMenuListeners = new Map<string, () => void>()

const RIGHT_SIDEBAR_SELECTOR = '#right-sidebar, .cp__right-sidebar'
const DOTS_ICON_SELECTOR = '.ls-icon-dots'

/**
 * Whether `e` is on the `...` button of a Right Sidebar item (its icon or the padding around it).
 * That button is a Radix dropdown trigger: it opens on `pointerdown` and cancels it, so the browser
 * fires no `mousedown`. Logseq's main-window `...` opens on `click` and needs none of this.
 */
function isSidebarMenuPress(e: Event): boolean {
  const target = asHostElement(e.target)
  if (!target?.closest(RIGHT_SIDEBAR_SELECTOR) || target.closest('[data-latm-mount]')) return false
  const control = target.closest('button, a, [role="button"]') ?? target
  return control.matches(DOTS_ICON_SELECTOR) || control.querySelector(DOTS_ICON_SELECTOR) !== null
}

/**
 * While `key` is open, closes every popover (parents and children) on a sidebar `...` press. The
 * event is left alone, so Logseq's menu still opens.
 */
function listenForSidebarMenu(key: string, doc: Document | undefined): void {
  sidebarMenuListeners.get(key)?.()
  sidebarMenuListeners.delete(key)
  if (!doc) return
  const onPointerDown = (e: Event) => {
    if (isSidebarMenuPress(e)) closeAllPopovers()
  }
  doc.addEventListener('pointerdown', onPointerDown, true)
  sidebarMenuListeners.set(key, () => doc.removeEventListener('pointerdown', onPointerDown, true))
}

/** On a base popover: its registry key. */
export const POPOVER_KEY_ATTR = 'data-latm-popover-key'

/** The key of the base popover `el` is in, if any. */
export function popoverKeyAround(el: Element | undefined): string | null {
  return el?.closest(`[${POPOVER_KEY_ATTR}]`)?.getAttribute(POPOVER_KEY_ATTR) ?? null
}

/** Drops every trace of `key` from the registry (its `close` has not run yet). */
function forget(key: string): void {
  activePopovers.delete(key)
  closeOnOtherOpenKeys.delete(key)
  anchors.delete(key)
  triggers.delete(key)
  listenForSidebarMenu(key, undefined)
}

/**
 * Registers `close` as the open popover for `key`, first closing a different popover already
 * registered there. Returns a disposer that removes the registration only while `close` is still
 * the one registered under `key` (call it from the popover's own `close`).
 *
 * `parent`: the key of the popover this one belongs to (e.g. the option edit menu in a
 * `picker`); by default the base popover `anchor` is in (e.g. a Task pill in a comment). While a
 * child is open its parent leaves `Esc` and outside clicks to it (`hasOpenChildPopover`), and a
 * modal's `Esc` closes only the child (`closeTopPopovers`).
 *
 * `closeOnOtherOpen`: a passive popover (the header's Page Info, RED-1) that closes as soon as a
 * popover registers under any other key, even one opened from the keyboard (no outside click).
 * A child registered with `parent: key` does not close it.
 *
 * `anchor`: the element the popover was opened from, so a host hiding part of the page can close
 * it with `closePopoversAnchoredIn`. Pass it for anything opened from a detail header or rail:
 * without it the popover stays open when that surface hides or unmounts.
 *
 * `doc`: the document the popover is in (default: `anchor`'s). Pass it or `anchor`: without either,
 * a press on Logseq's Right Sidebar `...` button does not close the popover.
 */
export function registerActivePopover(
  key: string,
  close: () => void,
  opts: { parent?: string; closeOnOtherOpen?: boolean; anchor?: Element; doc?: Document } = {}
): () => void {
  const previous = activePopovers.get(key)
  if (previous && previous !== close) {
    forget(key)
    previous()
  }
  const parent = opts.parent ?? popoverKeyAround(opts.anchor)
  for (const other of Array.from(closeOnOtherOpenKeys)) {
    if (other !== key && other !== parent) closePopover(other)
  }
  activePopovers.set(key, close)
  if (parent && parent !== key) parentKeys.set(key, parent)
  else parentKeys.delete(key)
  if (opts.closeOnOtherOpen) closeOnOtherOpenKeys.add(key)
  else closeOnOtherOpenKeys.delete(key)
  if (opts.anchor) anchors.set(key, { el: opts.anchor, mount: opts.anchor.closest(ANCHOR_MOUNT_SELECTOR) })
  else anchors.delete(key)
  listenForSidebarMenu(key, opts.doc ?? opts.anchor?.ownerDocument)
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

/** Whether a child of the popover `key` is open (`registerActivePopover`'s `parent`). */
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
