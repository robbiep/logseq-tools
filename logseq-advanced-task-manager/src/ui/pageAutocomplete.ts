import { parseEntityPageName } from '../model/naming'
import {
  detectPageLinkTrigger,
  formatPageLinkInsertion,
  type PageLinkTrigger,
  type PageSearchEntityDisplay,
  type PageSearchResult,
} from '../model/pageIndex'
import type { EntityRecord, PluginSettings } from '../model/types'
import { isStatusClosed, resolveStatusDefinition } from '../model/workflows'
import { createStatusIcon, createUiIcon } from './icons'
import { onWindowResize } from './popoverFollow'
import { keepInViewport, positionAnchoredElement, toAnchorRect, visibleAnchorRect } from './popoverPosition'
import { closePopover, isPopoverOpen, POPOVER_KEYS, registerActivePopover } from './popoverManager'
import { KEYBOARD_NAV_ATTR, onRealMouseMove } from './listNavigation'

const DROPDOWN_MIN_WIDTH_PX = 420
const DROPDOWN_MAX_WIDTH_PX = 560
/** Space kept between the dropdown and each side of the viewport. */
const DROPDOWN_VIEWPORT_MARGIN_PX = 12

/**
 * Width of the floating dropdown (T-21259): its input's width, kept within the min / max above,
 * but never wider than the viewport minus its margins.
 */
export function pageAutocompleteWidth(anchorWidth: number, viewportWidth: number): number {
  const width = Math.max(DROPDOWN_MIN_WIDTH_PX, Math.min(DROPDOWN_MAX_WIDTH_PX, anchorWidth))
  return Math.max(0, Math.min(width, viewportWidth - 2 * DROPDOWN_VIEWPORT_MARGIN_PX))
}

export interface PageAutocompleteOptions {
  doc: Document
  input: HTMLInputElement | HTMLTextAreaElement
  anchorEl?: HTMLElement
  searchPages: (query: string) => Promise<PageSearchResult[]>
  /** After a result was put into the input: its new text and the chosen result. */
  onApplied?: (nextValue: string, chosen: PageSearchResult) => void
  /**
   * `'wikilink'` (default): suggest only inside an unclosed `[[...` and insert `[[Page]]`.
   * `'whole-value'`: the whole input is the page query (no `[[` needed) and choosing a
   * result replaces it with the bare page name; used by single-page fields (custom `Page link` properties).
   */
  mode?: 'wikilink' | 'whole-value'
  /**
   * `'whole-value'` only: also suggest while the input is empty (`searchPages('')`, e.g. the
   * most recently modified file-backed pages, see `rankPageMatches`) under a "Recently updated"
   * header. Nothing is preselected
   * then, so `Enter` stays with the input until an arrow key picks a suggestion (U-66: like
   * every picker, a typed query highlights its first result and the arrows wrap).
   */
  suggestWhenEmpty?: boolean
  /** Whether a typed query highlights its first result (default: always). */
  highlightFirst?: (query: string) => boolean
  /**
   * Render the results inside this element (e.g. below the search field of a picker popover,
   * like the project picker) instead of as a floating dropdown: same items, keyboard handling
   * and "Create page:" entry, but not positioned, not registered as its own popover and not
   * closed by outside clicks (the host popover owns that).
   */
  inlineContainer?: HTMLElement
}

export interface EntitySearchDisplayApi {
  getEntity: (pageName: string) => EntityRecord | null
  getSettings: () => PluginSettings
}

/**
 * U-36: attaches `entity` display data to every existing (non-"Create page:") result whose name
 * parses as a Task/Project page, like the Cmd+K rendering in `host/searchResults.ts`: ticket and
 * title from the cached entity (falling back to the parsed name) and its resolved status. Other
 * results are returned unchanged; `name` is never touched, so selection still inserts the full
 * canonical page name.
 */
export function annotateEntitySearchResults(
  results: PageSearchResult[],
  api: EntitySearchDisplayApi
): PageSearchResult[] {
  let settings: PluginSettings | null = null
  return results.map((result) => {
    if (result.isNew) return result
    const parsed = parseEntityPageName(result.name)
    if (!parsed) return result
    settings ??= api.getSettings()
    const entity = api.getEntity(parsed.lowerName)
    const entityType = entity?.entityType ?? parsed.entityType
    const statusDef = resolveStatusDefinition(entityType, entity?.status ?? '', settings)
    const display: PageSearchEntityDisplay = {
      entityType,
      ticketId: entity?.ticketId ?? parsed.ticketId,
      title: entity?.title || parsed.title || parsed.originalName,
      statusName: statusDef.name,
      statusIcon: statusDef.icon,
      statusColor: statusDef.color,
      closed: isStatusClosed(entityType, statusDef, settings),
    }
    return { ...result, entity: display }
  })
}

// Releasing a modifier changes neither the text nor the caret: refreshing would reset the
// highlight (e.g. after `Shift+ArrowDown`, U-66).
const IGNORED_KEYUP_KEYS = new Set([
  'Escape', 'ArrowUp', 'ArrowDown', 'Enter', 'Tab', 'Shift', 'Control', 'Alt', 'Meta', 'CapsLock',
])

/** True while any controller's dropdown is shown (it is registered only while rendered). */
export function hasActivePageAutocomplete(): boolean {
  return isPopoverOpen(POPOVER_KEYS.pageAutocomplete)
}

export function closeActivePageAutocomplete(): void {
  closePopover(POPOVER_KEYS.pageAutocomplete)
}

/** Bumped by `dismissPageAutocomplete`: searches started before it show nothing. */
let dismissals = 0

/** Closes the open dropdown and drops running searches, which would otherwise open one later. */
export function dismissPageAutocomplete(): void {
  dismissals++
  closeActivePageAutocomplete()
}

export class PageAutocompleteController {
  private doc: Document
  private input: HTMLInputElement | HTMLTextAreaElement
  private anchorEl: HTMLElement
  private searchPages: (query: string) => Promise<PageSearchResult[]>
  private onApplied?: PageAutocompleteOptions['onApplied']
  private mode: 'wikilink' | 'whole-value'
  private suggestWhenEmpty: boolean
  private highlightFirst: (query: string) => boolean
  private inlineContainer: HTMLElement | null

  private dropdownEl: HTMLDivElement | null = null
  private results: PageSearchResult[] = []
  private selectedIndex = 0
  private activeTrigger: PageLinkTrigger | null = null
  private requestSeq = 0
  private destroyed = false

  private onInputBound: () => void
  private onClickBound: () => void
  private onKeyUpBound: (e: Event) => void
  private onOutsideMouseDownBound: (e: MouseEvent) => void
  /** Stable identity registered with the popover registry while the dropdown is shown. */
  private readonly closeBound = (): void => this.close()
  private unregisterPopover: (() => void) | null = null
  private stopFollowing: (() => void) | null = null

  constructor(opts: PageAutocompleteOptions) {
    this.doc = opts.doc
    this.input = opts.input
    this.anchorEl = opts.anchorEl ?? opts.input
    this.searchPages = opts.searchPages
    this.onApplied = opts.onApplied
    this.mode = opts.mode ?? 'wikilink'
    this.highlightFirst = opts.highlightFirst ?? (() => true)
    this.suggestWhenEmpty = this.mode === 'whole-value' && opts.suggestWhenEmpty === true
    this.inlineContainer = opts.inlineContainer ?? null

    this.onInputBound = () => {
      void this.refresh()
    }
    this.onClickBound = () => {
      void this.refresh()
    }
    this.onKeyUpBound = (e: Event) => {
      const key = (e as KeyboardEvent).key
      if (IGNORED_KEYUP_KEYS.has(key)) return
      void this.refresh()
    }
    this.onOutsideMouseDownBound = (e: MouseEvent) => {
      const target = e.target as Node | null
      if (!target || this.inlineContainer) return
      if (this.dropdownEl?.contains(target) || target === this.input) return
      this.close()
    }

    this.input.addEventListener('input', this.onInputBound)
    this.input.addEventListener('click', this.onClickBound)
    this.input.addEventListener('keyup', this.onKeyUpBound)
    this.doc.addEventListener('mousedown', this.onOutsideMouseDownBound, true)
  }

  public isOpen(): boolean {
    return this.dropdownEl !== null && this.results.length > 0 && this.activeTrigger !== null
  }

  public handleKeyDown(e: KeyboardEvent): boolean {
    if (!this.isOpen()) return false

    // U-66: `Shift` arrows move the highlight like plain ones; either puts the list in keyboard
    // mode (the row under a resting mouse stops looking hovered) until the mouse moves.
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') this.dropdownEl?.setAttribute(KEYBOARD_NAV_ATTR, '')

    if (e.key === 'ArrowDown') {
      e.preventDefault()
      e.stopPropagation()
      this.selectedIndex = (this.selectedIndex + 1) % this.results.length
      this.updateSelectedDom()
      return true
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault()
      e.stopPropagation()
      this.selectedIndex =
        this.selectedIndex < 0
          ? this.results.length - 1
          : (this.selectedIndex - 1 + this.results.length) % this.results.length
      this.updateSelectedDom()
      return true
    }

    if (e.key === 'Enter' || e.key === 'Tab') {
      // Empty-input suggestions with nothing picked: leave the key to the input.
      if (this.selectedIndex < 0) return false
      e.preventDefault()
      e.stopPropagation()
      this.applySelected()
      return true
    }

    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      this.close()
      return true
    }

    return false
  }

  public async refresh(): Promise<void> {
    if (this.destroyed) return
    // Locked while its text is being saved, but it still gets clicks and arrow keys.
    if (this.input.readOnly) {
      this.close()
      return
    }
    const cursorPos = this.input.selectionStart ?? this.input.value.length
    const trigger = this.detectTrigger(cursorPos)
    if (!trigger) {
      this.close()
      return
    }

    this.activeTrigger = trigger
    const seq = ++this.requestSeq
    const startedAt = dismissals

    let matches: PageSearchResult[] = []
    try {
      matches = await this.searchPages(trigger.query)
    } catch {
      matches = []
    }

    if (this.destroyed || seq !== this.requestSeq || startedAt !== dismissals) return

    const latestCursor = this.input.selectionStart ?? this.input.value.length
    const latestTrigger = this.detectTrigger(latestCursor)
    if (!latestTrigger) {
      this.close()
      return
    }
    this.activeTrigger = latestTrigger
    this.results = matches
    this.selectedIndex = latestTrigger.query && this.highlightFirst(latestTrigger.query) ? 0 : -1

    if (matches.length === 0) {
      this.close()
      return
    }

    this.renderDropdown(latestTrigger)
  }

  /** The query span at the caret: an unclosed `[[...`, or the whole (non-blank) value. */
  private detectTrigger(cursorPos: number): PageLinkTrigger | null {
    if (this.mode === 'wikilink') return detectPageLinkTrigger(this.input.value, cursorPos)
    const value = this.input.value
    if (value.trim()) return { start: 0, end: value.length, query: value.trim() }
    return this.suggestWhenEmpty ? { start: 0, end: value.length, query: '' } : null
  }

  private renderDropdown(trigger: PageLinkTrigger): void {
    // One dropdown at a time: registering closes another controller's open dropdown.
    if (!this.inlineContainer && !this.unregisterPopover) {
      this.unregisterPopover = registerActivePopover(POPOVER_KEYS.pageAutocomplete, this.closeBound, {
        doc: this.doc,
      })
      this.stopFollowing = onWindowResize(this.doc, () => this.followInput())
    }

    if (!this.dropdownEl) {
      this.dropdownEl = this.doc.createElement('div')
      this.dropdownEl.className = this.inlineContainer
        ? 'latm-page-ac latm-page-ac-inline forbid-edit'
        : 'latm-page-ac forbid-edit'
      this.dropdownEl.setAttribute('data-latm-mount', 'page-autocomplete')
      this.dropdownEl.setAttribute('role', 'listbox')
      this.dropdownEl.setAttribute('aria-label', 'Link to Page')
      this.dropdownEl.addEventListener('mousedown', (e) => {
        // Keep focus in the title input so blur does not commit before click completes
        e.preventDefault()
        e.stopPropagation()
      })
      this.dropdownEl.addEventListener('click', (e) => {
        e.stopPropagation()
      })
      // A real mouse move (not rows scrolling under a resting mouse) highlights the row under it.
      const dropdown = this.dropdownEl
      onRealMouseMove(dropdown, (target) => {
        dropdown.removeAttribute(KEYBOARD_NAV_ATTR)
        const row = (target as Element).closest?.('.latm-page-ac-item') as HTMLElement | null
        const idx = row ? Number(row.dataset.acIndex) : -1
        if (idx >= 0 && idx !== this.selectedIndex) {
          this.selectedIndex = idx
          this.updateSelectedDom(false)
        }
      })
      const host = this.inlineContainer ?? this.doc.body
      host.appendChild(this.dropdownEl)
    }

    this.dropdownEl.textContent = ''

    const header = this.doc.createElement('div')
    header.className = 'latm-page-ac-header'
    header.textContent = trigger.query ? 'Link to Page' : 'Recently updated'
    this.dropdownEl.appendChild(header)

    const list = this.doc.createElement('div')
    list.className = 'latm-page-ac-list'

    const queryText = trigger.query.trim()

    this.results.forEach((item, idx) => {
      const btn = this.doc.createElement('button')
      btn.type = 'button'
      btn.className = 'latm-page-ac-item forbid-edit'
      btn.setAttribute('role', 'option')
      btn.dataset.acIndex = String(idx)
      if (idx === this.selectedIndex) {
        btn.classList.add('latm-page-ac-selected')
        btn.setAttribute('aria-selected', 'true')
      }

      const mainCol = this.doc.createElement('div')
      mainCol.className = 'latm-page-ac-main'

      const titleEl = this.doc.createElement('div')
      titleEl.className = 'latm-page-ac-title'

      if (item.isNew) {
        const prefix = this.doc.createElement('span')
        prefix.className = 'latm-page-ac-new-prefix'
        prefix.textContent = 'Create page: '
        titleEl.appendChild(prefix)
        titleEl.appendChild(this.doc.createTextNode(item.name))
      } else if (item.entity) {
        this.appendEntityTitle(titleEl, item.entity, queryText)
      } else {
        this.appendHighlightedText(titleEl, item.name, queryText)
      }
      mainCol.appendChild(titleEl)

      if (item.matchedAlias) {
        const aliasEl = this.doc.createElement('div')
        aliasEl.className = 'latm-page-ac-alias'
        aliasEl.textContent = `Alias: ${item.matchedAlias}`
        mainCol.appendChild(aliasEl)
      }

      btn.appendChild(mainCol)

      if (item.isNew || item.isJournal) {
        const badge = this.doc.createElement('span')
        badge.className = item.isNew
          ? 'latm-page-ac-badge latm-page-ac-badge-new'
          : 'latm-page-ac-badge'
        badge.textContent = item.isNew ? 'New' : 'Journal'
        btn.appendChild(badge)
      }

      btn.addEventListener('mousedown', (e) => {
        e.preventDefault()
        e.stopPropagation()
      })

      btn.addEventListener('click', (e) => {
        e.preventDefault()
        e.stopPropagation()
        this.selectedIndex = idx
        this.applySelected()
      })

      list.appendChild(btn)
    })

    this.dropdownEl.appendChild(list)
    if (!this.inlineContainer) this.positionDropdown()
  }

  /**
   * U-36: a Task/Project result as `[status icon] [project icon] [T-N pill] Title`, without the
   * `Tasks/` / `Projects/` namespace. The status icon is a plain display-only span (no listeners,
   * no status popover): a click on it reaches the row button and selects the result.
   */
  private appendEntityTitle(
    titleEl: HTMLElement,
    entity: PageSearchEntityDisplay,
    query: string
  ): void {
    titleEl.classList.add(
      'latm-page-ac-entity',
      'latm-search-result',
      entity.entityType === 'project' ? 'latm-search-result-project' : 'latm-search-result-task'
    )
    titleEl.classList.toggle('latm-search-result-completed', entity.closed)

    const statusWrap = this.doc.createElement('span')
    statusWrap.className = 'latm-search-status-icon latm-page-ac-status'
    statusWrap.title = entity.statusName
    statusWrap.appendChild(
      createStatusIcon(this.doc, entity.statusIcon, entity.statusColor, 14)
    )
    titleEl.appendChild(statusWrap)

    if (entity.entityType === 'project') {
      const projIcon = this.doc.createElement('span')
      projIcon.className = 'latm-pill-project-icon'
      projIcon.appendChild(createUiIcon(this.doc, 'project', 12))
      titleEl.appendChild(projIcon)
    }

    const ticket = this.doc.createElement('span')
    ticket.className = 'latm-pill-ticket'
    this.appendHighlightedText(ticket, entity.ticketId, query)
    titleEl.appendChild(ticket)

    const title = this.doc.createElement('span')
    title.className = 'latm-search-title'
    this.appendHighlightedText(title, entity.title, query)
    titleEl.appendChild(title)
  }

  private appendHighlightedText(parent: HTMLElement, text: string, query: string): void {
    if (!query) {
      parent.appendChild(this.doc.createTextNode(text))
      return
    }
    const idx = text.toLowerCase().indexOf(query.toLowerCase())
    if (idx === -1) {
      parent.appendChild(this.doc.createTextNode(text))
      return
    }
    if (idx > 0) {
      parent.appendChild(this.doc.createTextNode(text.slice(0, idx)))
    }
    const mark = this.doc.createElement('mark')
    mark.className = 'latm-page-ac-match'
    mark.textContent = text.slice(idx, idx + query.length)
    parent.appendChild(mark)
    if (idx + query.length < text.length) {
      parent.appendChild(this.doc.createTextNode(text.slice(idx + query.length)))
    }
  }

  private positionDropdown(): void {
    if (!this.dropdownEl) return
    const anchorRect = toAnchorRect(this.anchorEl)
    const viewportWidth =
      this.doc.defaultView?.innerWidth || this.doc.documentElement.clientWidth || 1024
    const width = pageAutocompleteWidth(
      (anchorRect.right ?? anchorRect.left) - anchorRect.left,
      viewportWidth
    )
    this.dropdownEl.style.width = `${width}px`
    this.dropdownEl.style.visibility = 'hidden'
    this.dropdownEl.style.left = '0px'
    this.dropdownEl.style.top = '0px'
    positionAnchoredElement(this.doc, this.dropdownEl, anchorRect, DROPDOWN_VIEWPORT_MARGIN_PX)
    this.dropdownEl.style.visibility = 'visible'
  }

  /** The window was resized: back to the input, or just into the window while the input is hidden. */
  private followInput(): void {
    if (visibleAnchorRect(this.anchorEl)) this.positionDropdown()
    else if (this.dropdownEl) keepInViewport(this.doc, this.dropdownEl, DROPDOWN_VIEWPORT_MARGIN_PX)
  }

  private updateSelectedDom(scrollIntoView = true): void {
    if (!this.dropdownEl) return
    const items = this.dropdownEl.querySelectorAll('.latm-page-ac-item')
    items.forEach((el, idx) => {
      const selected = idx === this.selectedIndex
      el.classList.toggle('latm-page-ac-selected', selected)
      if (selected) {
        el.setAttribute('aria-selected', 'true')
        if (scrollIntoView && typeof (el as HTMLElement).scrollIntoView === 'function') {
          ;(el as HTMLElement).scrollIntoView({ block: 'nearest' })
        }
      } else {
        el.removeAttribute('aria-selected')
      }
    })
  }

  private applySelected(): void {
    if (!this.activeTrigger || this.results.length === 0) return
    if (this.selectedIndex < 0) return
    const chosen = this.results[this.selectedIndex] || this.results[0]
    if (!chosen) return

    const { start, end } = this.activeTrigger
    const insertion =
      this.mode === 'whole-value' ? chosen.name.trim() : formatPageLinkInsertion(chosen.name)
    const before = this.input.value.slice(0, start)
    const after = this.input.value.slice(end)
    const nextValue = `${before}${insertion}${after}`
    const nextCursor = before.length + insertion.length

    this.input.value = nextValue
    try {
      this.input.focus()
      this.input.setSelectionRange(nextCursor, nextCursor)
    } catch {
      // Ignore cross-realm focus errors
    }

    this.close()
    this.onApplied?.(nextValue, chosen)
  }

  /** Closes the dropdown and drops a search still running, so its results can't reopen it. */
  public close(): void {
    this.requestSeq++
    this.activeTrigger = null
    this.results = []
    this.selectedIndex = 0
    if (this.dropdownEl) {
      this.dropdownEl.remove()
      this.dropdownEl = null
    }
    this.stopFollowing?.()
    this.stopFollowing = null
    this.unregisterPopover?.()
    this.unregisterPopover = null
  }

  public destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    this.close()
    this.input.removeEventListener('input', this.onInputBound)
    this.input.removeEventListener('click', this.onClickBound)
    this.input.removeEventListener('keyup', this.onKeyUpBound)
    this.doc.removeEventListener('mousedown', this.onOutsideMouseDownBound, true)
  }
}
