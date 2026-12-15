/**
 * U-38: shows only the conversion items that apply to the page in Logseq's own page `...` menu.
 *
 * `logseq.App.registerPageMenuItem` has no per-page visibility: Logseq OG renders every plugin
 * item (an `a.menu-link` whose text is the label) on every page. So this module
 * remembers which page a menu is about to open for (capture-phase `pointerdown`/`contextmenu`:
 * inside a Right Sidebar `.sidebar-item` it is that item's page, anywhere else the main route's
 * page) and hides the invalid items when the menu appears.
 *
 * | Page                                                         | Shown                               |
 * | ------------------------------------------------------------ | ----------------------------------- |
 * | Task                                                         | Convert to Project, Convert to Page |
 * | Project                                                      | Convert to Task, Convert to Page    |
 * | Regular page                                                 | Convert to Task, Convert to Project |
 * | Reserved (`isReservedPageName`), Logseq view name, journal, whiteboard | none                      |
 *
 * Journals and whiteboards are only known after an async `getPage`; until it resolves such a
 * page is treated as regular. Where the page can't be determined (no page route, or a zoomed-in
 * block whose route holds a block UUID) nothing is hidden. The handlers (`ui/conversion.ts`
 * `convertFromPageMenu`) refuse ineligible conversions anyway: hiding is cosmetic.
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

/**
 * Lowercased names of Logseq's built-in views and sidebar sections. They aren't pages in OG,
 * but a page by that name can exist (e.g. created by a link); the menu offers no conversion on
 * one. Unlike `isReservedPageName`, the conversion itself still accepts these names.
 */
export const LOGSEQ_VIEW_NAMES: ReadonlySet<string> = new Set([
  'journals',
  'journal',
  'favorites',
  'cards',
  'flashcards',
  'recent',
  'all pages',
  'all-pages',
  'graph view',
  'whiteboards',
  'settings',
  'plugins',
  'search',
  'help',
])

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
  if (isReservedPageName(pageName) || LOGSEQ_VIEW_NAMES.has(pageName.trim().toLowerCase())) return 'none'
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

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Page name of a Right Sidebar item's header (same lookup as `PageViewsManager`). */
function sidebarItemPageName(itemEl: Element): string | null {
  const title = itemEl.querySelector(
    '.sidebar-item-header a.page-ref[data-ref], .sidebar-item-header .page-title'
  )
  const name = (title?.getAttribute('data-ref') || title?.textContent || '').trim()
  return name || null
}

/**
 * Logseq's menu items. Matched anywhere but in the editor autocomplete and search palette, whose
 * rows also use `a.menu-link`: OG's page menu has no stable container class to scope to (a
 * `.dropdown-wrapper` / `.menu-links-wrapper` scope hid nothing in a live Logseq).
 */
const MENU_LINK_SELECTOR = 'a.menu-link'
const NOT_A_MENU_SELECTOR = '#ui__ac, .autocomplete, .cp__palette, .search-results-wrap'

/**
 * Whether `node` is an element. Not `instanceof Element`: the plugin runs in an iframe and
 * watches the host (parent) document, whose nodes come from the parent window's `Element`, so
 * `instanceof` against the iframe's realm is always false.
 */
function isElement(node: unknown): node is Element {
  return typeof node === 'object' && node !== null && (node as Node).nodeType === 1
}

/** Whether a mutation batch added a menu item (or something holding one). */
function addsMenu(mutations: MutationRecord[]): boolean {
  return mutations.some((m) =>
    Array.from(m.addedNodes).some(
      (n) => isElement(n) && (n.matches(MENU_LINK_SELECTOR) || n.querySelector(MENU_LINK_SELECTOR) !== null)
    )
  )
}

const HIDDEN_CLASS = 'latm-page-menu-hidden'

export class PageMenuFilter {
  private targetPage: string | null = null
  private readonly meta = new Map<string, PageMenuPageMeta | null>()
  private observer: MutationObserver | null = null
  /** Bumped by `reset`: a `getPage` answer from before a graph switch is dropped. */
  private generation = 0

  constructor(
    private readonly doc: Document,
    private readonly loadMeta: (pageName: string) => Promise<PageMenuPageMeta | null>
  ) {}

  public start(): void {
    this.doc.addEventListener('pointerdown', this.onTrigger, true)
    this.doc.addEventListener('contextmenu', this.onTrigger, true)
    const Mo = this.doc.defaultView?.MutationObserver ?? globalThis.MutationObserver
    if (Mo && this.doc.body) {
      // Only reacts when a menu item is added: typing and other edits cost one cheap scan of
      // the added nodes, never a document-wide query.
      this.observer = new Mo((mutations) => {
        if (addsMenu(mutations)) this.apply()
      })
      this.observer.observe(this.doc.body, { childList: true, subtree: true })
    }
  }

  /** Forgets cached journal/whiteboard flags and the remembered page (graph switch). */
  public reset(): void {
    this.generation++
    this.meta.clear()
    this.targetPage = null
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
    let name = item ? sidebarItemPageName(item) : pageNameFromRouteHash(this.doc.defaultView?.location.hash)
    // A zoomed-in block routes to `#/page/<block uuid>`: the page is unknown, hide nothing.
    if (name && UUID_RE.test(name)) name = null
    this.targetPage = name
    const lower = name?.toLowerCase()
    if (!name || !lower || this.meta.has(lower) || classifyPageForMenu(name) !== 'regular') return
    this.meta.set(lower, null)
    const generation = this.generation
    this.loadMeta(name)
      .then((m) => {
        if (generation !== this.generation) return
        this.meta.set(lower, m)
        this.apply()
      })
      .catch(() => {
        if (generation === this.generation) this.meta.delete(lower)
      })
  }

  private readonly onTrigger = (e: Event): void => {
    this.noteTrigger(isElement(e.target) ? e.target : null)
  }

  /** Hides or shows the conversion items in open dropdown menus for the remembered page. */
  public apply(): void {
    const links = Array.from(this.doc.querySelectorAll(MENU_LINK_SELECTOR)).filter(
      (link) => !link.closest(NOT_A_MENU_SELECTOR)
    )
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
