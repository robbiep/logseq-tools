import { matchesShortcut } from '../model/shortcut'
import { asHostElement } from './dom'
import { hasOpenLogseqDialog } from './hubSearchEscape'
import { isMacPlatform } from './hubSearchShortcut'
import { keepPopoverInputs } from './inputDiscard'
import { dismissPageAutocomplete } from './pageAutocomplete'
import { closeAllPopovers } from './popoverManager'
import { cancelScheduleDrag } from './scheduleDrag'
import { escapeKeyTargets, OVERLAY_CONTEXT_SELECTOR } from './selectionController'

/**
 * The configurable New Task shortcut (`newTaskShortcut`, T-21306), which works anywhere in Logseq.
 *
 * It is not a Logseq key binding: those can't be changed once registered, and never see a press in
 * the plugin's own fields and dialogs. This listener runs first (window, capture phase) and reads
 * the setting on every press, so a change applies at once.
 */

/** On the Settings field that records a new shortcut: it gets every press, the current one too. */
export const SHORTCUT_RECORDER_ATTR = 'data-latm-shortcut-recorder'

const SIDEBAR_ITEM_SELECTOR = '#right-sidebar .sidebar-item'

export interface NewTaskShortcut {
  /** Call on every route change: the user is in the main view again, wherever they clicked. */
  routeChanged: () => void
  destroy: () => void
}

/** Binds the shortcut for the plugin's lifetime. */
export function installNewTaskShortcut(
  doc: Document,
  opts: {
    getShortcut: () => string
    /** Opens the dialog for the view the user is in: a Right Sidebar item, or the main view (`null`). */
    open: (sidebarItem: HTMLElement | null) => void
  }
): NewTaskShortcut {
  // Most of a view isn't focusable, so go by where the user last clicked or focused.
  let lastSidebarItem: HTMLElement | null = null
  const onInteract = (e: Event) => {
    const el = asHostElement(e.target)
    // Popovers and dialogs render on <body>: they belong to the view they were opened from.
    if (!el || el.closest(OVERLAY_CONTEXT_SELECTOR)) return
    lastSidebarItem = el.closest<HTMLElement>(SIDEBAR_ITEM_SELECTOR)
  }

  const onKeyDown = (e: Event) => {
    const key = e as KeyboardEvent
    if (key.isComposing || !matchesShortcut(key, opts.getShortcut(), isMacPlatform(doc))) return
    if (asHostElement(key.target)?.closest(`[${SHORTCUT_RECORDER_ATTR}]`)) return
    // Logseq's search, settings and menus would cover the dialog or keep its focus.
    if (hasOpenLogseqDialog(doc)) return
    key.preventDefault()
    key.stopImmediatePropagation()
    // Held down; the dialog is already open (its draft stays); or the bulk progress warning, which
    // lies over every dialog, is shown.
    if (key.repeat || doc.querySelector('.latm-modal-create-task, [data-latm-mount="bulk-progress"]')) return
    // Releasing the button would open another dialog, or write, behind this one.
    cancelScheduleDrag(doc)
    // Popovers would lie over the dialog.
    keepPopoverInputs(doc)
    dismissPageAutocomplete()
    closeAllPopovers()
    opts.open(lastSidebarItem?.isConnected ? lastSidebarItem : null)
  }

  const keyTargets = escapeKeyTargets(doc)
  const interactTarget = doc.defaultView ?? doc
  for (const target of keyTargets) target.addEventListener('keydown', onKeyDown, true)
  interactTarget.addEventListener('pointerdown', onInteract, true)
  interactTarget.addEventListener('focusin', onInteract, true)
  return {
    routeChanged: () => {
      lastSidebarItem = null
    },
    destroy: () => {
      for (const target of keyTargets) target.removeEventListener('keydown', onKeyDown, true)
      interactTarget.removeEventListener('pointerdown', onInteract, true)
      interactTarget.removeEventListener('focusin', onInteract, true)
    },
  }
}
