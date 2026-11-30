import { createUiIcon } from '../ui/icons'

export class SidebarShortcutManager {
  private doc: Document
  private onOpenTasksHub: (shiftKey?: boolean) => void
  private itemEl: HTMLButtonElement | null = null

  constructor(doc: Document, onOpenTasksHub: (shiftKey?: boolean) => void) {
    this.doc = doc
    this.onOpenTasksHub = onOpenTasksHub
  }

  public ensureInjected(): void {
    const existing = this.doc.querySelector('[data-latm-mount="sidebar-tasks"]') as HTMLButtonElement | null
    if (existing && existing.isConnected) {
      this.itemEl = existing
      return
    }

    const navContainer =
      this.doc.querySelector('#left-sidebar .nav-header') ??
      this.doc.querySelector('.left-sidebar-inner .nav-header') ??
      this.doc.querySelector('#left-sidebar .left-sidebar-inner')

    if (!navContainer) return

    const item = this.doc.createElement('button')
    item.type = 'button'
    item.className = 'latm-sidebar-item forbid-edit'
    item.setAttribute('data-latm-mount', 'sidebar-tasks')
    item.title = 'Open Tasks Hub (Shift+Click for Right Sidebar)'
    item.style.width = 'calc(100% - 16px)'
    item.style.border = 'none'
    item.style.background = 'transparent'
    item.style.textAlign = 'left'

    item.appendChild(createUiIcon(this.doc, 'inbox', 15))
    const label = this.doc.createElement('span')
    label.textContent = 'Tasks'
    item.appendChild(label)

    item.addEventListener('mousedown', (e) => {
      e.preventDefault()
      e.stopPropagation()
    })
    item.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      this.onOpenTasksHub(e.shiftKey)
    })

    navContainer.appendChild(item)
    this.itemEl = item
  }

  public setActive(isActive: boolean): void {
    if (!this.itemEl || !this.itemEl.isConnected) return
    this.itemEl.classList.toggle('latm-sidebar-item-active', isActive)
  }

  public destroy(): void {
    this.doc.querySelectorAll('[data-latm-mount="sidebar-tasks"]').forEach((el) => el.remove())
    this.itemEl = null
  }
}
