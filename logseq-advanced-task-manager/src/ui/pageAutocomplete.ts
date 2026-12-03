import {
  detectPageLinkTrigger,
  formatPageLinkInsertion,
  type PageLinkTrigger,
  type PageSearchResult,
} from '../model/pageIndex'
import { positionAnchoredElement, toAnchorRect } from './popoverPosition'
import { closePopover, isPopoverOpen, POPOVER_KEYS, registerActivePopover } from './popoverManager'

export interface PageAutocompleteOptions {
  doc: Document
  input: HTMLInputElement | HTMLTextAreaElement
  anchorEl?: HTMLElement
  searchPages: (query: string) => Promise<PageSearchResult[]>
  onApplied?: (nextValue: string) => void
}

const IGNORED_KEYUP_KEYS = new Set(['Escape', 'ArrowUp', 'ArrowDown', 'Enter', 'Tab'])

/** True while any controller's dropdown is shown (it is registered only while rendered). */
export function hasActivePageAutocomplete(): boolean {
  return isPopoverOpen(POPOVER_KEYS.pageAutocomplete)
}

export function closeActivePageAutocomplete(): void {
  closePopover(POPOVER_KEYS.pageAutocomplete)
}

export class PageAutocompleteController {
  private doc: Document
  private input: HTMLInputElement | HTMLTextAreaElement
  private anchorEl: HTMLElement
  private searchPages: (query: string) => Promise<PageSearchResult[]>
  private onApplied?: (nextValue: string) => void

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

  constructor(opts: PageAutocompleteOptions) {
    this.doc = opts.doc
    this.input = opts.input
    this.anchorEl = opts.anchorEl ?? opts.input
    this.searchPages = opts.searchPages
    this.onApplied = opts.onApplied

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
      if (!target) return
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
      this.selectedIndex = (this.selectedIndex - 1 + this.results.length) % this.results.length
      this.updateSelectedDom()
      return true
    }

    if (e.key === 'Enter' || e.key === 'Tab') {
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
    const cursorPos = this.input.selectionStart ?? this.input.value.length
    const trigger = detectPageLinkTrigger(this.input.value, cursorPos)
    if (!trigger) {
      this.close()
      return
    }

    this.activeTrigger = trigger
    const seq = ++this.requestSeq

    let matches: PageSearchResult[] = []
    try {
      matches = await this.searchPages(trigger.query)
    } catch {
      matches = []
    }

    if (this.destroyed || seq !== this.requestSeq) return

    const latestCursor = this.input.selectionStart ?? this.input.value.length
    const latestTrigger = detectPageLinkTrigger(this.input.value, latestCursor)
    if (!latestTrigger) {
      this.close()
      return
    }
    this.activeTrigger = latestTrigger
    this.results = matches
    this.selectedIndex = 0

    if (matches.length === 0) {
      this.close()
      return
    }

    this.renderDropdown(latestTrigger)
  }

  private renderDropdown(trigger: PageLinkTrigger): void {
    // One dropdown at a time: registering closes another controller's open dropdown.
    this.unregisterPopover = registerActivePopover(POPOVER_KEYS.pageAutocomplete, this.closeBound)

    if (!this.dropdownEl) {
      this.dropdownEl = this.doc.createElement('div')
      this.dropdownEl.className = 'latm-page-ac forbid-edit'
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
      this.doc.body.appendChild(this.dropdownEl)
    }

    this.dropdownEl.textContent = ''

    const header = this.doc.createElement('div')
    header.className = 'latm-page-ac-header'
    header.textContent = 'Link to Page'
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

      btn.addEventListener('mouseenter', () => {
        this.selectedIndex = idx
        this.updateSelectedDom(false)
      })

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
    this.positionDropdown()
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
    const width = Math.max(280, Math.min(420, (anchorRect.right ?? anchorRect.left) - anchorRect.left))
    this.dropdownEl.style.width = `${width}px`
    this.dropdownEl.style.visibility = 'hidden'
    this.dropdownEl.style.left = '0px'
    this.dropdownEl.style.top = '0px'
    positionAnchoredElement(this.doc, this.dropdownEl, anchorRect, 12)
    this.dropdownEl.style.visibility = 'visible'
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
    const chosen = this.results[this.selectedIndex] || this.results[0]
    if (!chosen) return

    const { start, end } = this.activeTrigger
    const insertion = formatPageLinkInsertion(chosen.name)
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
    this.onApplied?.(nextValue)
  }

  public close(): void {
    this.activeTrigger = null
    this.results = []
    this.selectedIndex = 0
    if (this.dropdownEl) {
      this.dropdownEl.remove()
      this.dropdownEl = null
    }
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
