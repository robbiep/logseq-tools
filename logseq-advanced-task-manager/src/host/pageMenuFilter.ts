/**
 * U-38: shows only the conversion items that apply to the page in Logseq's own page `...` menu.
 *
 * `logseq.App.registerPageMenuItem` has no per-page visibility: Logseq OG renders every plugin
 * item (an `a.menu-link` whose text is the label) on every page. So this module remembers which
 * page a menu is about to open for (capture-phase `pointerdown`/`contextmenu`: inside a Right
 * Sidebar `.sidebar-item` it is that item's page, anywhere else the main route's page) and hides
 * the invalid items when the menu's DOM appears.
 *
 * | Page                                        | Shown                               |
 * | ------------------------------------------- | ----------------------------------- |
 * | Task                                        | Convert to Project, Convert to Page |
 * | Project                                     | Convert to Task, Convert to Page    |
 * | Regular page                                | Convert to Task, Convert to Project |
 * | Reserved (`isReservedPageName`: plugin pages and Logseq built-ins such as Contents, card, Journals, Favorites), journal, whiteboard | none |
 *
 * Journals and whiteboards are only known after an async `getPage`; until it resolves such a
 * page is treated as regular. Where the page can't be determined at all nothing is hidden. The
 * handlers (`ui/conversion.ts` `convertFromPageMenu`) refuse ineligible conversions anyway.
 */

import { isReservedPageName } from '../hubPage'
import { parseEntityPageName } from '../model/naming'
import { pageNameFromRouteHash } from '../routeHash'

export type PageMenuTarget = 'task' | 'project' | 'page'

/** Labels registered with `registerPageMenuItem`, in menu order. */
export const PAGE_MENU_CONVERSIONS: ReadonlyArray<readonly [label: string, target: PageMenuTarget]> = [
  ['Convert to Task', 'task'],
  ['Convert to Project', 'project'],
  ['Convert to Page', 'page'],
]

export type PageMenuPageKind = 'task' | 'project' | 'regular' | 'none'

/** Facts about a page that only an async `getPage` can give. */
export interface PageMenuPageMeta {
  journal: boolean
  whiteboard: boolean
}

/**
 * Kind of a page for the menu. Entity names are judged by name (a Task/Project page can be
 * opened before its record hydrates); `meta` (if known) marks journals and whiteboards.
 */
export function classifyPageForMenu(pageName: string, meta?: PageMenuPageMeta | null): PageMenuPageKind {
  const parsed = parseEntityPageName(pageName)
  if (parsed) return parsed.entityType
  if (isReservedPageName(pageName)) return 'none'
  if (meta?.journal || meta?.whiteboard) return 'none'
  return 'regular'
}

/** The conversion targets offered on a page of `kind`. */
export function allowedPageMenuTargets(kind: PageMenuPageKind): ReadonlySet<PageMenuTarget> {
  switch (kind) {
    case 'task':
      return new Set(['project', 'page'])
    case 'project':
      return new Set(['task', 'page'])
    case 'regular':
      return new Set(['task', 'project'])
    case 'none':
      return new Set()
  }
}

/** Page name of a Right Sidebar item's header (same lookup as `PageViewsManager`). */
function sidebarItemPageName(itemEl: Element): string | null {
  const title = itemEl.querySelector(
    '.sidebar-item-header a.page-ref[data-ref], .sidebar-item-header .page-title'
  )
  const name = (title?.getAttribute('data-ref') || title?.textContent || '').trim()
  return name || null
}

const HIDDEN_CLASS = 'latm-page-menu-hidden'

export class PageMenuFilter {
  private targetPage: string | null = null
  private readonly meta = new Map<string, PageMenuPageMeta | null>()
  private observer: MutationObserver | null = null

  constructor(
    private readonly doc: Document,
    private readonly loadMeta: (pageName: string) => Promise<PageMenuPageMeta | null>
  ) {}

  public start(): void {
    this.doc.addEventListener('pointerdown', this.onTrigger, true)
    this.doc.addEventListener('contextmenu', this.onTrigger, true)
    const Mo = this.doc.defaultView?.MutationObserver ?? globalThis.MutationObserver
    if (Mo && this.doc.body) {
      this.observer = new Mo(() => this.apply())
      this.observer.observe(this.doc.body, { childList: true, subtree: true })
    }
  }

  public destroy(): void {
    this.doc.removeEventListener('pointerdown', this.onTrigger, true)
    this.doc.removeEventListener('contextmenu', this.onTrigger, true)
    this.observer?.disconnect()
    this.observer = null
  }

  /** Remembers the page a menu opened from `target` would be about. */
  public noteTrigger(target: Element | null): void {
    // A click inside an open menu (choosing an item) must not move the target.
    if (target?.closest('.menu-link')) return
    const item = target?.closest('#right-sidebar .sidebar-item')
    const name = item ? sidebarItemPageName(item) : pageNameFromRouteHash(this.doc.defaultView?.location.hash)
    this.targetPage = name
    const lower = name?.toLowerCase()
    if (!name || !lower || this.meta.has(lower) || classifyPageForMenu(name) !== 'regular') return
    this.meta.set(lower, null)
    this.loadMeta(name)
      .then((m) => {
        this.meta.set(lower, m)
        this.apply()
      })
      .catch(() => this.meta.delete(lower))
  }

  private readonly onTrigger = (e: Event): void => {
    this.noteTrigger(e.target instanceof Element ? e.target : null)
  }

  /** Hides or shows every conversion item in the open menus for the remembered page. */
  public apply(): void {
    const links = this.doc.querySelectorAll('a.menu-link')
    if (links.length === 0) return
    const name = this.targetPage
    const allowed = name ? allowedPageMenuTargets(classifyPageForMenu(name, this.meta.get(name.toLowerCase()))) : null
    links.forEach((link) => {
      const label = link.textContent?.trim()
      const entry = PAGE_MENU_CONVERSIONS.find(([l]) => l === label)
      if (!entry) return
      const hide = allowed !== null && !allowed.has(entry[1])
      const el = link as HTMLElement
      if (el.classList.contains(HIDDEN_CLASS) === hide) return
      el.classList.toggle(HIDDEN_CLASS, hide)
      el.style.display = hide ? 'none' : ''
    })
  }
}
