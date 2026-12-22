import { createUiIcon } from '../ui/icons'

const MOUNT_SELECTOR = '[data-latm-mount="topbar-tasks"]'

/**
 * Tasks Hub icon button in Logseq's top navbar, reachable while the left sidebar is collapsed.
 *
 * Mounted in the DOM rather than with `registerUIItem('toolbar')`, whose items users can unpin
 * (hidden in the plugins menu) and which has no unregister call.
 */
export class TopbarShortcutManager {
  private doc: Document
  private onOpenTasksHub: (shiftKey?: boolean) => void

  constructor(doc: Document, onOpenTasksHub: (shiftKey?: boolean) => void) {
    this.doc = doc
    this.onOpenTasksHub = onOpenTasksHub
  }

  /** Idempotent: called on every host DOM scan, so it restores the button if Logseq drops it. */
  public ensureInjected(): void {
    if (this.doc.querySelector(MOUNT_SELECTOR)) return
    const controls = this.doc.querySelector('.cp__header > .r')
    if (!controls) return

    // `button icon` are the classes of Logseq OG's own header buttons (Home, Search), so the host
    // CSS supplies size, hover, theme colors and the Electron no-drag region.
    const button = this.doc.createElement('button')
    button.type = 'button'
    button.className = 'button icon latm-topbar-item'
    button.setAttribute('data-latm-mount', 'topbar-tasks')
    button.setAttribute('aria-label', 'Open Tasks Hub')
    button.title = 'Open Tasks Hub (Shift+Click for Right Sidebar)'
    button.appendChild(createUiIcon(this.doc, 'inbox', 20))

    // Don't leave focus on the button after a mouse click (Enter would reopen the Hub).
    button.addEventListener('mousedown', (e) => e.preventDefault())
    // Enter / Space reach this too: browsers turn them into a click on a native button.
    button.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      this.onOpenTasksHub(e.shiftKey)
    })

    // First, so it keeps its place when Logseq adds or removes its conditional Home button.
    controls.prepend(button)
  }

  public destroy(): void {
    this.doc.querySelectorAll(MOUNT_SELECTOR).forEach((el) => el.remove())
  }
}
