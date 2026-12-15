import { createUiIcon } from '../ui/icons'

export class SidebarShortcutManager {
  private doc: Document
  private onOpenTasksHub: (shiftKey?: boolean) => void
  private itemEl: HTMLAnchorElement | null = null

  constructor(doc: Document, onOpenTasksHub: (shiftKey?: boolean) => void) {
    this.doc = doc
    this.onOpenTasksHub = onOpenTasksHub
  }

  public ensureInjected(): void {
    const existing = this.doc.querySelector('[data-latm-mount="sidebar-tasks"]')
    const existingItem = existing?.querySelector<HTMLAnchorElement>('.latm-sidebar-item') ?? null
    if (existing && existing.isConnected && existingItem) {
      this.itemEl = existingItem
      return
    }

    const navContainer =
      this.doc.querySelector('#left-sidebar .nav-header') ??
      this.doc.querySelector('.left-sidebar-inner .nav-header') ??
      this.doc.querySelector('#left-sidebar .left-sidebar-inner')

    if (!navContainer) return

    // Mirror Logseq OG's native nav markup (`.nav-header > div > a.item.group.flex
    // .items-center.text-sm.font-medium.rounded-md > span.ui__icon + span.flex-1`)
    // so the host's own left-sidebar CSS drives padding, icon size/gap,
    // typography and hover/active (`.active`) colors in every theme. Our CSS
    // only sizes the inline SVG to match the native icon glyph.
    const wrapper = this.doc.createElement('div')
    wrapper.className = 'latm-sidebar-nav tasks-nav'
    wrapper.setAttribute('data-latm-mount', 'sidebar-tasks')

    const item = this.doc.createElement('a')
    item.className = 'item group flex items-center text-sm font-medium rounded-md latm-sidebar-item'
    item.setAttribute('role', 'button')
    item.tabIndex = 0
    item.title = 'Open Tasks Hub (Shift+Click for Right Sidebar)'

    const icon = this.doc.createElement('span')
    icon.className = 'ui__icon latm-sidebar-icon'
    icon.appendChild(createUiIcon(this.doc, 'inbox', 16))
    item.appendChild(icon)
    const label = this.doc.createElement('span')
    label.className = 'flex-1'
    label.textContent = 'Tasks'
    item.appendChild(label)
    wrapper.appendChild(item)

    item.addEventListener('mousedown', (e) => {
      e.preventDefault()
      e.stopPropagation()
    })
    item.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      this.onOpenTasksHub(e.shiftKey)
    })

    item.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return
      e.preventDefault()
      this.onOpenTasksHub(e.shiftKey)
    })

    navContainer.appendChild(wrapper)
    this.itemEl = item
  }

  public setActive(isActive: boolean): void {
    if (!this.itemEl || !this.itemEl.isConnected) return
    // `active` is the class Logseq's own nav items use for the current route.
    this.itemEl.classList.toggle('active', isActive)
    this.itemEl.classList.toggle('latm-sidebar-item-active', isActive)
  }

  public destroy(): void {
    this.doc.querySelectorAll('[data-latm-mount="sidebar-tasks"]').forEach((el) => el.remove())
    this.itemEl = null
  }
}
