import type { RedirectHubPane } from '../hubPage'
import { createUiIcon, type UiIconName } from '../ui/icons'

const MOUNT_SELECTOR = '[data-latm-mount="sidebar-tasks"]'
const LIST_ID = 'latm-sidebar-list'

/** Destinations in the toggle list, in display order. No `pane`: not available yet (disabled). */
const DESTINATIONS: ReadonlyArray<{ label: string; icon: UiIconName; pane?: RedirectHubPane }> = [
  { label: 'Inbox', icon: 'inbox' },
  { label: 'Tasks', icon: 'tasks', pane: 'tasks' },
  { label: 'Projects', icon: 'projects', pane: 'projects' },
]

/**
 * "Task Manager" item in Logseq's left sidebar. The row opens the Tasks Hub on its last pane; the
 * toggle at its right expands an inline list of destinations (`DESTINATIONS`).
 *
 * The list starts collapsed on plugin load. Its state and the row's highlight live on this
 * instance, so both survive Logseq re-rendering the sidebar.
 */
export class SidebarShortcutManager {
  private doc: Document
  private onOpenTasksHub: (shiftKey?: boolean) => void
  private onOpenPane: (pane: RedirectHubPane, shiftKey: boolean) => void
  private itemEl: HTMLAnchorElement | null = null
  private expanded = false
  private active = false

  constructor(
    doc: Document,
    onOpenTasksHub: (shiftKey?: boolean) => void,
    onOpenPane: (pane: RedirectHubPane, shiftKey: boolean) => void
  ) {
    this.doc = doc
    this.onOpenTasksHub = onOpenTasksHub
    this.onOpenPane = onOpenPane
  }

  public ensureInjected(): void {
    const existing = this.doc.querySelector(MOUNT_SELECTOR)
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

    const wrapper = this.doc.createElement('div')
    wrapper.className = 'latm-sidebar-nav tasks-nav'
    wrapper.setAttribute('data-latm-mount', 'sidebar-tasks')

    const item = this.createNavItem('Task Manager', 'inbox', (shiftKey) => this.onOpenTasksHub(shiftKey))
    item.classList.add('latm-sidebar-item')
    item.title = 'Open Tasks Hub (Shift+Click for Right Sidebar)'

    const list = this.createList()
    // The toggle is a sibling of the row, not a child: a button can't nest inside another one.
    wrapper.append(item, this.createToggle(list), list)

    navContainer.appendChild(wrapper)
    this.itemEl = item
    this.renderActive()
  }

  /**
   * Mirrors Logseq OG's native nav markup (`.nav-header > div > a.item.group.flex
   * .items-center.text-sm.font-medium.rounded-md > span.ui__icon + span.flex-1`), so the host's
   * own left-sidebar CSS drives padding, icon size/gap, typography and hover/active (`.active`)
   * colors in every theme. Without `onOpen` the item is disabled.
   */
  private createNavItem(
    labelText: string,
    iconName: UiIconName,
    onOpen?: (shiftKey: boolean) => void
  ): HTMLAnchorElement {
    const item = this.doc.createElement('a')
    item.className = 'item group flex items-center text-sm font-medium rounded-md'
    item.setAttribute('role', 'button')

    const icon = this.doc.createElement('span')
    icon.className = 'ui__icon latm-sidebar-icon'
    icon.appendChild(createUiIcon(this.doc, iconName, 16))
    const label = this.doc.createElement('span')
    label.className = 'flex-1'
    label.textContent = labelText
    item.append(icon, label)

    item.addEventListener('mousedown', (e) => {
      e.preventDefault()
      e.stopPropagation()
    })
    item.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      onOpen?.(e.shiftKey)
    })

    if (!onOpen) {
      item.setAttribute('aria-disabled', 'true')
      return item
    }

    item.tabIndex = 0
    item.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return
      e.preventDefault()
      onOpen(e.shiftKey)
    })
    return item
  }

  private createList(): HTMLElement {
    const list = this.doc.createElement('div')
    list.id = LIST_ID
    list.className = 'latm-sidebar-list'
    list.setAttribute('role', 'group')
    list.setAttribute('aria-label', 'Task Manager')
    for (const { label, icon, pane } of DESTINATIONS) {
      const item = this.createNavItem(
        label,
        icon,
        pane && ((shiftKey) => this.onOpenPane(pane, shiftKey))
      )
      item.classList.add('latm-sidebar-subitem')
      item.title = pane ? `Open ${label} (Shift+Click for Right Sidebar)` : `${label} (coming soon)`
      list.appendChild(item)
    }
    return list
  }

  private createToggle(list: HTMLElement): HTMLButtonElement {
    const toggle = this.doc.createElement('button')
    toggle.type = 'button'
    toggle.className = 'latm-sidebar-toggle'
    toggle.setAttribute('aria-controls', LIST_ID)
    toggle.setAttribute('aria-label', 'Task Manager list')

    const render = () => {
      list.hidden = !this.expanded
      toggle.setAttribute('aria-expanded', String(this.expanded))
      toggle.title = this.expanded ? 'Collapse' : 'Expand'
      toggle.replaceChildren(
        createUiIcon(this.doc, this.expanded ? 'chevronDown' : 'chevronRight', 14)
      )
    }
    render()

    toggle.addEventListener('mousedown', (e) => {
      e.preventDefault()
      e.stopPropagation()
    })
    // Enter / Space reach this too: the browser turns them into a click on a native button.
    toggle.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      this.expanded = !this.expanded
      render()
    })
    return toggle
  }

  /** Called on route changes only; also remembered for a row that is injected later. */
  public setActive(isActive: boolean): void {
    this.active = isActive
    this.renderActive()
  }

  private renderActive(): void {
    // `active` is the class Logseq's own nav items use for the current route.
    this.itemEl?.classList.toggle('active', this.active)
    this.itemEl?.classList.toggle('latm-sidebar-item-active', this.active)
  }

  public destroy(): void {
    this.doc.querySelectorAll(MOUNT_SELECTOR).forEach((el) => el.remove())
    this.itemEl = null
  }
}
