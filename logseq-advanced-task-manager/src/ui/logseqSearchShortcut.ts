import { asHostElement, PLUGIN_UI_SELECTOR } from './dom'
import { hasOpenLogseqDialog } from './hubSearchEscape'
import { isLetterKey, isMacPlatform } from './hubSearchShortcut'
import { discardFocusedInput } from './inputDiscard'
import { closeActiveModal } from './modals'
import { SHORTCUT_RECORDER_ATTR } from './newTaskShortcut'
import { dismissPageAutocomplete } from './pageAutocomplete'
import { closeAllPopovers } from './popoverManager'
import { escapeKeyTargets, hasOpenPluginOverlay } from './selectionController'
import { closeActiveSettingsDrawer } from './settingsDrawer'

/**
 * `Cmd+K` (`Ctrl+K` off macOS) opens Logseq's search from anywhere in the plugin's UI (T-21274).
 *
 * Popovers, dialogs and text fields keep their keys from Logseq, so its own shortcut never sees the
 * press there. This listener runs first (window, capture phase), drops unsaved input, closes whatever
 * is open and calls Logseq's search command itself. Presses that don't involve the plugin's UI are left to Logseq.
 */

/** Logseq's own dialogs and search (also docked in the Right Sidebar) handle their keys. */
const LOGSEQ_DIALOG_SELECTOR = '.ui__modal, .cp__cmdk'

function isSearchShortcut(doc: Document, e: KeyboardEvent): boolean {
  if (e.isComposing || e.shiftKey || e.altKey || !isLetterKey(e, 'k')) return false
  // On macOS, Ctrl+K is the system's "delete to the end of the line" in text fields.
  return isMacPlatform(doc) ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey
}

/** Whether Logseq might not get this press: plugin UI is open, focused, or has rows selected. */
function involvesPluginUi(doc: Document, e: KeyboardEvent): boolean {
  const target = asHostElement(e.target)
  // The Settings field that records a shortcut refuses this one itself; the drawer must stay open.
  if (target?.closest(`${LOGSEQ_DIALOG_SELECTOR}, [${SHORTCUT_RECORDER_ATTR}]`)) return false
  if (hasOpenPluginOverlay(doc)) return true
  if (hasOpenLogseqDialog(doc)) return false
  return Boolean(target?.closest(PLUGIN_UI_SELECTOR) || doc.querySelector('.latm-has-selection'))
}

/** Binds the shortcut for the plugin's lifetime. Returns the disposer. */
export function installLogseqSearchShortcut(
  doc: Document,
  opts: {
    openSearch: () => Promise<unknown>
    /** Hides the bulk progress dialog, which is in none of the registries closed here. */
    dismissBulkProgress: () => void
    onError: (err: unknown) => void
  }
): () => void {
  const closeSteps = [
    // First: closing or blurring a field could save it.
    () => discardFocusedInput(doc),
    dismissPageAutocomplete,
    closeAllPopovers,
    closeActiveModal,
    closeActiveSettingsDrawer,
    opts.dismissBulkProgress,
  ]
  const onKeyDown = (e: Event) => {
    const key = e as KeyboardEvent
    if (!isSearchShortcut(doc, key) || !involvesPluginUi(doc, key)) return
    key.preventDefault()
    key.stopImmediatePropagation()
    // Holding the keys down must not open the search again and again.
    if (key.repeat) return
    for (const close of closeSteps) {
      // Search opens even when something fails to close.
      try {
        close()
      } catch (err) {
        opts.onError(err)
      }
    }
    // The rest of the key press must not reach a field that stays on the page: its `keyup` would
    // reopen the page suggestions.
    const active = asHostElement(doc.activeElement)
    if (active?.closest(PLUGIN_UI_SELECTOR)) active.blur()
    opts.openSearch().catch(opts.onError)
  }
  const targets = escapeKeyTargets(doc)
  for (const target of targets) target.addEventListener('keydown', onKeyDown, true)
  return () => {
    for (const target of targets) target.removeEventListener('keydown', onKeyDown, true)
  }
}
