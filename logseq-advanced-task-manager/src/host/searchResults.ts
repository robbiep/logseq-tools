import { parseEntityPageName } from '../model/naming'
import type { EntityRecord, PluginSettings } from '../model/types'
import { isStatusClosed, resolveStatusDefinition } from '../model/workflows'
import { createStatusIcon, createUiIcon } from '../ui/icons'

export interface SearchResultsHostApi {
  getEntity: (pageName: string) => EntityRecord | null
  getSettings: () => PluginSettings
}

type SearchMountKind = 'cmdk-page' | 'cmdk-breadcrumb' | 'ac-page'

interface MountedSearchItem {
  kind: SearchMountKind
  nativeLabelEl: HTMLElement
  mountEl: HTMLSpanElement
  nativeIconEl: Element | null
  iconMountEl: HTMLSpanElement | null
  pageLower: string
  renderKey: string
}

function isElement(node: Node | null | undefined): node is Element {
  return Boolean(
    node &&
      node.nodeType === 1 &&
      typeof (node as Element).matches === 'function' &&
      typeof (node as Element).closest === 'function'
  )
}

/**
 * Extracts character ranges [start, end) within `title` that were highlighted
 * by Logseq inside `root` (e.g. `.ui__list-item-highlighted-span` or `.font-bold`),
 * ignoring any highlights inside the `Tasks/(T-N) ` / `Projects/(P-N) ` prefix.
 */
function extractTitleHighlightRanges(
  root: Element,
  rawFullText: string,
  title: string
): Array<[number, number]> {
  if (!title) return []
  const titleStart = rawFullText.length - title.length
  if (titleStart < 0) return []

  const fullContent = root.textContent ?? ''
  const trimmedOffset = fullContent.indexOf(rawFullText)
  let offset = trimmedOffset > 0 ? -trimmedOffset : 0

  const ranges: Array<[number, number]> = []

  const walk = (node: Node, highlighted: boolean) => {
    if (node.nodeType === 3) {
      const len = (node.nodeValue ?? '').length
      const start = offset
      const end = offset + len
      offset = end
      if (highlighted && end > titleStart) {
        const s = Math.max(0, start - titleStart)
        const e = Math.min(title.length, end - titleStart)
        if (e > s) {
          const prev = ranges[ranges.length - 1]
          if (prev && prev[1] === s) {
            prev[1] = e
          } else {
            ranges.push([s, e])
          }
        }
      }
      return
    }
    if (isElement(node)) {
      if (node.hasAttribute('data-latm-mount')) return
      const isHl =
        highlighted ||
        node.classList.contains('ui__list-item-highlighted-span') ||
        node.classList.contains('font-bold') ||
        node.tagName === 'MARK'
      for (let i = 0; i < node.childNodes.length; i++) {
        walk(node.childNodes[i], isHl)
      }
    }
  }

  for (let i = 0; i < root.childNodes.length; i++) {
    walk(root.childNodes[i], false)
  }

  return ranges
}

function serializeRanges(ranges: Array<[number, number]>): string {
  return ranges.map(([s, e]) => `${s}-${e}`).join(',')
}

export class SearchResultsManager {
  private doc: Document
  private api: SearchResultsHostApi
  private mounted = new Map<HTMLElement, MountedSearchItem>()

  constructor(doc: Document, api: SearchResultsHostApi) {
    this.doc = doc
    this.api = api
  }

  public scan(): void {
    this.reconcileMounted()
    this.scanCmdkResults()
    this.scanAutocompleteResults()
  }

  public refreshAll(): void {
    this.reconcileMounted()
  }

  public destroy(): void {
    for (const entry of this.mounted.values()) {
      this.cleanupEntryDOM(entry)
    }
    this.mounted.clear()

    this.doc
      .querySelectorAll(
        '[data-latm-mount="search-result"], [data-latm-mount="search-status-icon"], [data-latm-mount="search-ac-result"], [data-latm-mount="search-breadcrumb"]'
      )
      .forEach((el) => el.remove())

    this.doc
      .querySelectorAll('.cp__cmdk .latm-native-ref-hidden, #ui__ac .latm-native-ref-hidden')
      .forEach((el) => {
        el.classList.remove('latm-native-ref-hidden')
      })
  }

  private reconcileMounted(): void {
    for (const [nativeEl, entry] of this.mounted.entries()) {
      if (!nativeEl.isConnected || !entry.mountEl.isConnected) {
        this.cleanupEntryDOM(entry)
        this.mounted.delete(nativeEl)
        continue
      }

      if (entry.kind === 'ac-page' && this.hasNonEmptyNewPageBadge(nativeEl)) {
        this.cleanupEntryDOM(entry)
        this.mounted.delete(nativeEl)
        continue
      }

      const rawText = (nativeEl.textContent ?? '').trim()
      const parsed = parseEntityPageName(rawText)
      if (!parsed) {
        this.cleanupEntryDOM(entry)
        this.mounted.delete(nativeEl)
        continue
      }

      const entity = this.api.getEntity(parsed.lowerName)
      const displayTitle = entity?.title || parsed.title || parsed.originalName
      const hlRanges =
        entry.kind === 'cmdk-breadcrumb' || parsed.title.length !== displayTitle.length
          ? []
          : extractTitleHighlightRanges(nativeEl, rawText, parsed.title)
      const nextKey = this.computeRenderKey(
        entry.kind,
        parsed.lowerName,
        entity,
        parsed.entityType,
        parsed.ticketId,
        displayTitle,
        Boolean(entry.iconMountEl),
        hlRanges
      )

      if (entry.pageLower === parsed.lowerName && entry.renderKey === nextKey) {
        continue
      }

      entry.pageLower = parsed.lowerName
      entry.renderKey = nextKey
      this.renderEntry(
        entry,
        parsed.lowerName,
        entity,
        parsed.entityType,
        parsed.ticketId,
        displayTitle,
        hlRanges
      )
    }
  }

  private scanCmdkResults(): void {
    const cmdkRoots = this.doc.querySelectorAll('.cp__cmdk .search-results')
    cmdkRoots.forEach((resultsEl) => {
      // 1. Page / Recent items
      const labelWraps = resultsEl.querySelectorAll('.text-sm.font-medium.text-gray-12')
      labelWraps.forEach((wrap) => {
        if (wrap.closest('[data-latm-mount]')) return
        const row = wrap.closest('.flex.flex-col')
        // Block search items have a breadcrumb header (.text-xs) above the snippet
        if (row && row.querySelector('.text-xs')) return

        const labelSpan = wrap.querySelector(
          ':scope > span:not(.text-xs):not([data-latm-mount])'
        ) as HTMLElement | null
        if (!labelSpan || this.mounted.has(labelSpan)) return

        const rawText = (labelSpan.textContent ?? '').trim()
        const parsed = parseEntityPageName(rawText)
        if (!parsed) return

        const entity = this.api.getEntity(parsed.lowerName)
        const displayTitle = entity?.title || parsed.title || parsed.originalName
        const hlRanges =
          parsed.title.length === displayTitle.length
            ? extractTitleHighlightRanges(labelSpan, rawText, parsed.title)
            : []

        // Locate Logseq's left icon slot (.w-5.h-5) inside the row
        const flexRow = labelSpan.closest('.flex.items-center')
        const iconSlot = flexRow?.firstElementChild as HTMLElement | null
        const hasIconSlot = Boolean(
          iconSlot &&
            iconSlot !== labelSpan.closest('.flex-1') &&
            iconSlot.classList.contains('w-5')
        )
        const nativeIconEl = hasIconSlot
          ? (iconSlot!.querySelector(':scope > svg:not([data-latm-mount])') as Element | null)
          : null

        let iconMountEl: HTMLSpanElement | null = null
        if (hasIconSlot && nativeIconEl) {
          nativeIconEl.classList.add('latm-native-ref-hidden')
          iconMountEl = this.doc.createElement('span')
          iconMountEl.className = 'latm-search-status-icon'
          iconMountEl.setAttribute('data-latm-mount', 'search-status-icon')
          nativeIconEl.insertAdjacentElement('afterend', iconMountEl)
        }

        labelSpan.classList.add('latm-native-ref-hidden')
        const mountEl = this.doc.createElement('span')
        mountEl.className = 'latm-search-result'
        mountEl.setAttribute('data-latm-mount', 'search-result')
        labelSpan.insertAdjacentElement('afterend', mountEl)

        const entry: MountedSearchItem = {
          kind: 'cmdk-page',
          nativeLabelEl: labelSpan,
          mountEl,
          nativeIconEl,
          iconMountEl,
          pageLower: parsed.lowerName,
          renderKey: this.computeRenderKey(
            'cmdk-page',
            parsed.lowerName,
            entity,
            parsed.entityType,
            parsed.ticketId,
            displayTitle,
            Boolean(iconMountEl),
            hlRanges
          ),
        }

        this.renderEntry(
          entry,
          parsed.lowerName,
          entity,
          parsed.entityType,
          parsed.ticketId,
          displayTitle,
          hlRanges
        )
        this.mounted.set(labelSpan, entry)
      })

      // 2. Block search result breadcrumb links (e.g. Tasks/(T-1) Call dad > ...)
      const breadcrumbLinks = resultsEl.querySelectorAll('.text-xs a')
      breadcrumbLinks.forEach((node) => {
        const anchorEl = node as HTMLElement
        if (anchorEl.closest('[data-latm-mount]') || this.mounted.has(anchorEl)) return

        const rawText = (anchorEl.textContent ?? '').trim()
        const parsed = parseEntityPageName(rawText)
        if (!parsed) return

        const entity = this.api.getEntity(parsed.lowerName)
        const displayTitle = entity?.title || parsed.title || parsed.originalName

        anchorEl.classList.add('latm-native-ref-hidden')
        const mountEl = this.doc.createElement('span')
        mountEl.className = 'latm-search-result latm-search-breadcrumb'
        mountEl.setAttribute('data-latm-mount', 'search-breadcrumb')
        mountEl.addEventListener('mouseup', (e) => {
          e.stopPropagation()
          anchorEl.dispatchEvent(
            new MouseEvent('mouseup', {
              bubbles: true,
              cancelable: true,
              shiftKey: e.shiftKey,
            })
          )
        })
        anchorEl.insertAdjacentElement('afterend', mountEl)

        const entry: MountedSearchItem = {
          kind: 'cmdk-breadcrumb',
          nativeLabelEl: anchorEl,
          mountEl,
          nativeIconEl: null,
          iconMountEl: null,
          pageLower: parsed.lowerName,
          renderKey: this.computeRenderKey(
            'cmdk-breadcrumb',
            parsed.lowerName,
            entity,
            parsed.entityType,
            parsed.ticketId,
            displayTitle,
            false,
            []
          ),
        }

        this.renderEntry(
          entry,
          parsed.lowerName,
          entity,
          parsed.entityType,
          parsed.ticketId,
          displayTitle,
          []
        )
        this.mounted.set(anchorEl, entry)
      })
    })
  }

  private scanAutocompleteResults(): void {
    const acRoot = this.doc.querySelector('#ui__ac')
    if (!acRoot) return

    const labelContainers = acRoot.querySelectorAll('a.menu-link .flex.space-x-1')
    labelContainers.forEach((node) => {
      const containerEl = node as HTMLElement
      if (containerEl.closest('[data-latm-mount]') || this.mounted.has(containerEl)) return
      if (this.hasNonEmptyNewPageBadge(containerEl)) return

      const rawText = (containerEl.textContent ?? '').trim()
      const parsed = parseEntityPageName(rawText)
      if (!parsed) return

      const entity = this.api.getEntity(parsed.lowerName)
      const displayTitle = entity?.title || parsed.title || parsed.originalName
      const hlRanges =
        parsed.title.length === displayTitle.length
          ? extractTitleHighlightRanges(containerEl, rawText, parsed.title)
          : []

      containerEl.classList.add('latm-native-ref-hidden')
      const mountEl = this.doc.createElement('span')
      mountEl.className = 'latm-search-result latm-ac-result'
      mountEl.setAttribute('data-latm-mount', 'search-ac-result')
      containerEl.insertAdjacentElement('afterend', mountEl)

      const entry: MountedSearchItem = {
        kind: 'ac-page',
        nativeLabelEl: containerEl,
        mountEl,
        nativeIconEl: null,
        iconMountEl: null,
        pageLower: parsed.lowerName,
        renderKey: this.computeRenderKey(
          'ac-page',
          parsed.lowerName,
          entity,
          parsed.entityType,
          parsed.ticketId,
          displayTitle,
          false,
          hlRanges
        ),
      }

      this.renderEntry(
        entry,
        parsed.lowerName,
        entity,
        parsed.entityType,
        parsed.ticketId,
        displayTitle,
        hlRanges
      )
      this.mounted.set(containerEl, entry)
    })
  }

  private hasNonEmptyNewPageBadge(containerEl: HTMLElement): boolean {
    const firstDiv = containerEl.firstElementChild
    if (!firstDiv || firstDiv.tagName !== 'DIV') return false
    return (firstDiv.textContent ?? '').trim().length > 0
  }

  private computeRenderKey(
    kind: SearchMountKind,
    pageLower: string,
    entity: EntityRecord | null,
    fallbackType: 'task' | 'project',
    fallbackTicketId: string,
    title: string,
    hasExternalIconSlot: boolean,
    hlRanges: Array<[number, number]>
  ): string {
    const settings = this.api.getSettings()
    const entityType = entity?.entityType ?? fallbackType
    const ticketId = entity?.ticketId ?? fallbackTicketId
    const statusDef = resolveStatusDefinition(entityType, entity?.status ?? '', settings)
    const closed = isStatusClosed(entityType, statusDef, settings)
    return `${kind}|${pageLower}|${entityType}|${ticketId}|${title}|${statusDef.name}|${statusDef.category}|${statusDef.group}|${statusDef.icon}|${closed ? 1 : 0}|${statusDef.color}|${hasExternalIconSlot ? 1 : 0}|${serializeRanges(hlRanges)}`
  }

  private renderEntry(
    entry: MountedSearchItem,
    pageLower: string,
    entity: EntityRecord | null,
    fallbackType: 'task' | 'project',
    fallbackTicketId: string,
    title: string,
    hlRanges: Array<[number, number]>
  ): void {
    const settings = this.api.getSettings()
    const entityType = entity?.entityType ?? fallbackType
    const ticketId = entity?.ticketId ?? fallbackTicketId
    const statusDef = resolveStatusDefinition(entityType, entity?.status ?? '', settings)
    const doneOrCanceled = isStatusClosed(entityType, statusDef, settings)

    if (entry.iconMountEl) {
      entry.iconMountEl.textContent = ''
      entry.iconMountEl.title = statusDef.name
      entry.iconMountEl.appendChild(
        createStatusIcon(this.doc, statusDef.icon, statusDef.color, 15)
      )
    }

    const { mountEl } = entry
    mountEl.textContent = ''
    mountEl.setAttribute('data-latm-page', pageLower)
    mountEl.classList.toggle('latm-search-result-project', entityType === 'project')
    mountEl.classList.toggle('latm-search-result-task', entityType === 'task')
    mountEl.classList.toggle('latm-search-result-completed', doneOrCanceled)

    if (!entry.iconMountEl) {
      const statusWrap = this.doc.createElement('span')
      statusWrap.className = 'latm-search-status-icon'
      statusWrap.title = statusDef.name
      const iconSize = entry.kind === 'cmdk-breadcrumb' ? 12 : 14
      statusWrap.appendChild(
        createStatusIcon(this.doc, statusDef.icon, statusDef.color, iconSize)
      )
      mountEl.appendChild(statusWrap)
    }

    if (entityType === 'project') {
      const projIcon = this.doc.createElement('span')
      projIcon.className = 'latm-pill-project-icon'
      projIcon.appendChild(
        createUiIcon(this.doc, 'project', entry.kind === 'cmdk-breadcrumb' ? 11 : 12)
      )
      mountEl.appendChild(projIcon)
    }

    const ticketSpan = this.doc.createElement('span')
    ticketSpan.className = 'latm-pill-ticket'
    ticketSpan.textContent = ticketId
    mountEl.appendChild(ticketSpan)

    const titleSpan = this.doc.createElement('span')
    titleSpan.className = 'latm-search-title'
    this.appendHighlightedTitle(titleSpan, title, hlRanges, entry.kind === 'ac-page')
    mountEl.appendChild(titleSpan)
  }

  private appendHighlightedTitle(
    container: HTMLElement,
    title: string,
    hlRanges: Array<[number, number]>,
    useBoldClass: boolean
  ): void {
    if (hlRanges.length === 0) {
      container.textContent = title
      return
    }

    let cursor = 0
    for (const [start, end] of hlRanges) {
      if (start > cursor) {
        container.appendChild(this.doc.createTextNode(title.slice(cursor, start)))
      }
      const hl = this.doc.createElement('span')
      hl.className = useBoldClass ? 'font-bold' : 'ui__list-item-highlighted-span'
      hl.textContent = title.slice(start, end)
      container.appendChild(hl)
      cursor = end
    }
    if (cursor < title.length) {
      container.appendChild(this.doc.createTextNode(title.slice(cursor)))
    }
  }

  private cleanupEntryDOM(entry: MountedSearchItem): void {
    entry.nativeLabelEl.classList.remove('latm-native-ref-hidden')
    entry.mountEl.remove()
    if (entry.nativeIconEl) {
      entry.nativeIconEl.classList.remove('latm-native-ref-hidden')
    }
    if (entry.iconMountEl) {
      entry.iconMountEl.remove()
    }
  }
}
