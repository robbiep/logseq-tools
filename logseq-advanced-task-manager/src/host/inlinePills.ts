import type { PageSearchResult } from '../model/pageIndex'
import { parseEntityPageName } from '../model/naming'
import type { EntityRecord, PluginSettings, ProjectRecord } from '../model/types'
import { resolveStatusDefinition } from '../model/workflows'
import { buildEntityTooltipRows, renderEntityPillContent } from '../ui/entityPill'
import { closeActiveRenamePopover } from '../ui/renamePopover'
import { closeActiveStatusPopover } from '../ui/statusPopover'

export interface InlinePillsHostApi {
  /**
   * The entity a pill's page name refers to. Wired to `store.getLiveEntity`, so a stale pre-rename
   * name still resolves to the live entity by ticket ID (DT-4 / B2.3).
   */
  getEntity: (pageName: string) => EntityRecord | null
  getProject: (pageName: string) => ProjectRecord | null
  getSettings: () => PluginSettings
  /** Graph `preferredDateFormat`, for reading dates shown in the hover tooltip. */
  getDateFormat: () => string
  updateStatus: (entity: EntityRecord, newStatus: string) => Promise<void> | void
  renameEntity?: (entity: EntityRecord, newTitle: string) => Promise<void> | void
  searchPages?: (query: string) => Promise<PageSearchResult[]>
  openPage: (pageName: string, shiftKey: boolean) => void
}

interface MountedPill {
  anchorEl: HTMLElement
  hiddenContainerEl: HTMLElement
  pillEl: HTMLSpanElement
  pageLower: string
  /** Case-preserved page name; `pageLower` is for lookups only and must not be displayed. */
  originalName: string
  renderKey: string
}

export class InlinePillsManager {
  private doc: Document
  private api: InlinePillsHostApi
  private mounted = new Map<HTMLElement, MountedPill>()
  private tooltipEl: HTMLDivElement | null = null
  private tooltipTimer: ReturnType<typeof setTimeout> | null = null

  constructor(doc: Document, api: InlinePillsHostApi) {
    this.doc = doc
    this.api = api
  }

  public scan(): void {
    this.cleanupOrphans()

    const roots = this.getScanRoots()
    const seenAnchors = new Set<HTMLElement>()

    for (const root of roots) {
      const anchors = root.querySelectorAll('a.page-ref[data-ref]')
      anchors.forEach((node) => {
        const anchorEl = node as HTMLElement
        if (seenAnchors.has(anchorEl)) return
        seenAnchors.add(anchorEl)

        if (this.shouldSkipAnchor(anchorEl)) return

        const refName = this.getRefName(anchorEl)
        const parsed = parseEntityPageName(refName)
        if (!parsed) return

        const entity = this.api.getEntity(parsed.lowerName)
        const existing = this.mounted.get(anchorEl)

        if (existing) {
          const nextKey = this.computeRenderKey(
            parsed.lowerName,
            entity,
            parsed.entityType,
            parsed.ticketId,
            parsed.title
          )
          if (existing.pageLower === parsed.lowerName && existing.renderKey === nextKey) {
            return
          }
          existing.pageLower = parsed.lowerName
          existing.originalName = entity?.originalName ?? parsed.originalName
          existing.renderKey = nextKey
          this.renderPill(
            existing.pillEl,
            parsed.lowerName,
            entity,
            parsed.entityType,
            parsed.ticketId,
            parsed.title,
            parsed.originalName
          )
          return
        }

        this.mountPill(
          anchorEl,
          parsed.lowerName,
          entity,
          parsed.entityType,
          parsed.ticketId,
          parsed.title,
          parsed.originalName
        )
      })
    }
  }

  public refreshAll(): void {
    this.cleanupOrphans()
    for (const entry of this.mounted.values()) {
      const entity = this.api.getEntity(entry.pageLower)
      const sourceName = entity?.originalName ?? entry.originalName
      const parsed = parseEntityPageName(sourceName)
      if (!parsed) continue
      entry.originalName = sourceName
      const nextKey = this.computeRenderKey(
        entry.pageLower,
        entity,
        parsed.entityType,
        parsed.ticketId,
        parsed.title
      )
      if (entry.renderKey === nextKey) continue
      entry.renderKey = nextKey
      this.renderPill(
        entry.pillEl,
        entry.pageLower,
        entity,
        parsed.entityType,
        parsed.ticketId,
        parsed.title,
        parsed.originalName
      )
    }
  }

  public destroy(): void {
    this.hideTooltip()
    closeActiveStatusPopover()
    closeActiveRenamePopover()
    for (const entry of this.mounted.values()) {
      entry.hiddenContainerEl.classList.remove('latm-native-ref-hidden')
      entry.pillEl.remove()
    }
    this.mounted.clear()
    this.doc.querySelectorAll('[data-latm-mount="inline-pill"]').forEach((el) => el.remove())
    this.doc.querySelectorAll('.latm-native-ref-hidden').forEach((el) => {
      el.classList.remove('latm-native-ref-hidden')
    })
  }

  private getScanRoots(): ParentNode[] {
    const main = this.doc.querySelector('#main-content-container')
    const sidebar = this.doc.querySelector('#right-sidebar')
    const roots: ParentNode[] = []
    if (main) roots.push(main)
    if (sidebar) roots.push(sidebar)
    if (roots.length === 0 && this.doc.body) {
      roots.push(this.doc.body)
    }
    return roots
  }

  /**
   * Logseq OG usually lowercases the anchor's `data-ref`, so take the casing from the link text,
   * or else the `.page-reference` wrapper (`[label]([[Page]])` links), when it names the same page.
   */
  private getRefName(anchorEl: HTMLElement): string {
    const dataRef = (anchorEl.getAttribute('data-ref') || '').trim()
    const text = (anchorEl.textContent || '').trim()
    if (!dataRef) return text
    const wrapRef = anchorEl.closest('.page-reference')?.getAttribute('data-ref')?.trim()
    const lower = dataRef.toLowerCase()
    return [text, wrapRef].find((name) => name?.toLowerCase() === lower) ?? dataRef
  }

  private shouldSkipAnchor(anchorEl: HTMLElement): boolean {
    if (
      anchorEl.closest(
        '[data-latm-mount], .latm-native-ref-hidden, .latm-popover, .latm-page-ac, .latm-modal-backdrop, .latm-drawer, .ls-page-title, .editor-wrapper, textarea, [contenteditable="true"]'
      )
    ) {
      return true
    }
    return false
  }

  private computeRenderKey(
    pageLower: string,
    entity: EntityRecord | null,
    fallbackType: 'task' | 'project',
    fallbackTicketId: string,
    fallbackTitle: string
  ): string {
    const settings = this.api.getSettings()
    const entityType = entity?.entityType ?? fallbackType
    const ticketId = entity?.ticketId ?? fallbackTicketId
    const title = entity?.title ?? fallbackTitle
    const statusDef = resolveStatusDefinition(entityType, entity?.status ?? '', settings)
    const hasRename = this.api.renameEntity ? '1' : '0'
    return `${pageLower}|${entityType}|${ticketId}|${title}|${statusDef.name}|${statusDef.category}|${statusDef.group}|${statusDef.icon}|${statusDef.color}|${hasRename}`
  }

  private mountPill(
    anchorEl: HTMLElement,
    pageLower: string,
    entity: EntityRecord | null,
    fallbackType: 'task' | 'project',
    fallbackTicketId: string,
    fallbackTitle: string,
    fallbackOriginalName: string
  ): void {
    const pageRefWrap = anchorEl.closest('.page-reference') as HTMLElement | null
    const hiddenContainerEl = pageRefWrap ?? anchorEl
    hiddenContainerEl.classList.add('latm-native-ref-hidden')

    const pillEl = this.doc.createElement('span')
    pillEl.className = 'latm-pill forbid-edit'
    pillEl.setAttribute('data-latm-mount', 'inline-pill')
    pillEl.setAttribute('data-latm-page', pageLower)

    const renderKey = this.computeRenderKey(
      pageLower,
      entity,
      fallbackType,
      fallbackTicketId,
      fallbackTitle
    )
    this.renderPill(
      pillEl,
      pageLower,
      entity,
      fallbackType,
      fallbackTicketId,
      fallbackTitle,
      fallbackOriginalName
    )

    hiddenContainerEl.insertAdjacentElement('afterend', pillEl)

    this.mounted.set(anchorEl, {
      anchorEl,
      hiddenContainerEl,
      pillEl,
      pageLower,
      originalName: entity?.originalName ?? fallbackOriginalName,
      renderKey,
    })
  }

  private renderPill(
    pillEl: HTMLSpanElement,
    pageLower: string,
    entity: EntityRecord | null,
    fallbackType: 'task' | 'project',
    fallbackTicketId: string,
    fallbackTitle: string,
    fallbackOriginalName: string
  ): void {
    renderEntityPillContent(pillEl, {
      doc: this.doc,
      entity,
      fallback: {
        entityType: fallbackType,
        ticketId: fallbackTicketId,
        title: fallbackTitle,
        originalName: fallbackOriginalName || pageLower,
        lowerName: pageLower,
      },
      settings: this.api.getSettings(),
      onUpdateStatus: (target, nextStatus) => this.api.updateStatus(target, nextStatus),
      onRename: this.api.renameEntity
        ? (target, newTitle) => this.api.renameEntity!(target, newTitle)
        : undefined,
      searchPages: this.api.searchPages,
      onOpenPage: (pageName, shiftKey) => this.api.openPage(pageName, shiftKey),
      onBeforeModalOrPopover: () => this.hideTooltip(),
      onHoverStart: () => this.scheduleTooltip(pillEl, pageLower),
      onHoverEnd: () => this.hideTooltip(),
    })
  }

  private scheduleTooltip(anchorEl: HTMLElement, pageLower: string): void {
    this.hideTooltip()
    this.tooltipTimer = setTimeout(() => {
      const entity = this.api.getEntity(pageLower)
      if (!entity || !anchorEl.isConnected) return
      this.showTooltip(anchorEl, entity)
    }, 350)
  }

  private showTooltip(anchorEl: HTMLElement, entity: EntityRecord): void {
    const tip = this.doc.createElement('div')
    tip.className = 'latm-tooltip forbid-edit'
    tip.setAttribute('data-latm-mount', 'pill-tooltip')

    const rows = buildEntityTooltipRows(
      entity,
      this.api.getProject,
      this.api.getSettings(),
      this.api.getDateFormat()
    )
    for (const [k, v, warn] of rows) {
      const r = this.doc.createElement('div')
      r.className = 'latm-tooltip-row'
      const label = this.doc.createElement('span')
      label.className = 'latm-tooltip-key'
      label.textContent = k
      const val = this.doc.createElement('span')
      val.className = warn ? 'latm-tooltip-val latm-text-danger' : 'latm-tooltip-val'
      val.textContent = v
      r.append(label, val)
      tip.appendChild(r)
    }

    const rect = anchorEl.getBoundingClientRect()
    tip.style.left = `${Math.max(8, rect.left)}px`
    tip.style.top = `${Math.max(8, rect.bottom + 6)}px`
    this.doc.body.appendChild(tip)
    this.tooltipEl = tip
  }

  private hideTooltip(): void {
    if (this.tooltipTimer) {
      clearTimeout(this.tooltipTimer)
      this.tooltipTimer = null
    }
    if (this.tooltipEl) {
      this.tooltipEl.remove()
      this.tooltipEl = null
    }
  }

  private cleanupOrphans(): void {
    for (const [anchorEl, entry] of this.mounted.entries()) {
      if (!anchorEl.isConnected || !entry.pillEl.isConnected) {
        entry.hiddenContainerEl.classList.remove('latm-native-ref-hidden')
        entry.pillEl.remove()
        this.mounted.delete(anchorEl)
      }
    }
  }
}
