import type { PageSearchResult } from '../model/pageIndex'
import { parseEntityPageName } from '../model/naming'
import type { EntityRecord, ParsedEntityName, PluginSettings, ProjectRecord } from '../model/types'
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
  /** The cached entity of the page with this uuid, whatever it is named now. */
  getEntityByUuid: (uuid: string) => EntityRecord | null
  /** Every cached entity with this ticket ID (more than one = a ticket conflict). */
  getEntitiesByTicketId: (ticketId: string) => EntityRecord[]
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
  /** Lower-cased name of the page the pill shows: the live entity's, else the anchor's. */
  pageLower: string
  /** Case-preserved page name; `pageLower` is for lookups only and must not be displayed. */
  originalName: string
  /** Page uuid of the entity last rendered, so the pill follows it across renames. */
  uuid: string | null
  renderKey: string
}

/** What a pill's anchor names, and the live entity it stands for (`null` = not cached). */
interface PillTarget {
  parsed: ParsedEntityName
  entity: EntityRecord | null
}

/**
 * Renders `[[Tasks/(T-N) ...]]` / `[[Projects/(P-N) ...]]` page refs as pills.
 *
 * DT-2: a pill shows and opens the entity as cached NOW, never the name in its anchor. After a
 * rename Logseq may keep the old anchor (linked references reuse it, updating it in place or
 * not at all), and the hidden anchor's old name would otherwise be shown, and opening it would
 * make Logseq create the old page again. `resolveTarget` follows the entity by page uuid, then by
 * ticket ID (single match of the same type only), and every refresh re-reads the anchor.
 */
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

        const existing = this.mounted.get(anchorEl)
        const target = this.resolveTarget(anchorEl, existing)
        if (!target) return
        if (existing) {
          this.updatePill(existing, target)
          return
        }
        this.mountPill(anchorEl, target)
      })
    }
  }

  public refreshAll(): void {
    this.cleanupOrphans()
    for (const entry of this.mounted.values()) {
      const target = this.resolveTarget(entry.anchorEl, entry)
      if (target) this.updatePill(entry, target)
    }
  }

  /**
   * The entity `anchorEl` stands for: the page it names if cached, else (a stale anchor after a
   * rename) the entity this pill showed before (by uuid), else the one cached entity of the same
   * type with the anchor's ticket ID. A conflict (several) or none leaves the anchor's own name.
   */
  private resolveTarget(anchorEl: HTMLElement, prev?: MountedPill): PillTarget | null {
    const parsed = parseEntityPageName(this.getRefName(anchorEl))
    if (!parsed) return null
    const sameTicket = (e: EntityRecord | null): EntityRecord | null =>
      e && e.entityType === parsed.entityType && e.ticketId === parsed.ticketId ? e : null
    const byName = this.api.getEntity(parsed.lowerName)
    if (byName) return { parsed, entity: byName }
    const byUuid = prev?.uuid ? sameTicket(this.api.getEntityByUuid(prev.uuid)) : null
    if (byUuid) return { parsed, entity: byUuid }
    const byTicket = this.api
      .getEntitiesByTicketId(parsed.ticketId)
      .filter((e) => e.entityType === parsed.entityType)
    if (byTicket.length === 1) return { parsed, entity: byTicket[0] }
    // Not cached (any more): keep the casing last shown for this same page.
    const lastShown =
      prev?.pageLower === parsed.lowerName ? parseEntityPageName(prev.originalName) : null
    return { parsed: lastShown ?? parsed, entity: null }
  }

  private updatePill(entry: MountedPill, target: PillTarget): void {
    const pageLower = target.entity?.lowerName ?? target.parsed.lowerName
    const nextKey = this.computeRenderKey(pageLower, target)
    entry.uuid = target.entity?.uuid ?? entry.uuid
    if (entry.pageLower === pageLower && entry.renderKey === nextKey) return
    entry.pageLower = pageLower
    entry.originalName = target.entity?.originalName ?? target.parsed.originalName
    entry.renderKey = nextKey
    entry.pillEl.setAttribute('data-latm-page', pageLower)
    this.renderPill(entry.pillEl, pageLower, target)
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

  private computeRenderKey(pageLower: string, { parsed, entity }: PillTarget): string {
    const settings = this.api.getSettings()
    const entityType = entity?.entityType ?? parsed.entityType
    const ticketId = entity?.ticketId ?? parsed.ticketId
    const title = entity?.title ?? parsed.title
    const statusDef = resolveStatusDefinition(entityType, entity?.status ?? '', settings)
    const hasRename = this.api.renameEntity ? '1' : '0'
    return `${pageLower}|${entityType}|${ticketId}|${title}|${statusDef.name}|${statusDef.category}|${statusDef.group}|${statusDef.icon}|${statusDef.color}|${hasRename}`
  }

  private mountPill(anchorEl: HTMLElement, target: PillTarget): void {
    const pageRefWrap = anchorEl.closest('.page-reference') as HTMLElement | null
    const hiddenContainerEl = pageRefWrap ?? anchorEl
    hiddenContainerEl.classList.add('latm-native-ref-hidden')

    const pageLower = target.entity?.lowerName ?? target.parsed.lowerName
    const pillEl = this.doc.createElement('span')
    pillEl.className = 'latm-pill forbid-edit'
    pillEl.setAttribute('data-latm-mount', 'inline-pill')
    pillEl.setAttribute('data-latm-page', pageLower)

    const renderKey = this.computeRenderKey(pageLower, target)
    this.renderPill(pillEl, pageLower, target)

    hiddenContainerEl.insertAdjacentElement('afterend', pillEl)

    this.mounted.set(anchorEl, {
      anchorEl,
      hiddenContainerEl,
      pillEl,
      pageLower,
      originalName: target.entity?.originalName ?? target.parsed.originalName,
      uuid: target.entity?.uuid ?? null,
      renderKey,
    })
  }

  private renderPill(pillEl: HTMLSpanElement, pageLower: string, target: PillTarget): void {
    const { parsed, entity } = target
    renderEntityPillContent(pillEl, {
      doc: this.doc,
      entity,
      fallback: {
        entityType: parsed.entityType,
        ticketId: parsed.ticketId,
        title: parsed.title,
        originalName: parsed.originalName || pageLower,
        lowerName: pageLower,
      },
      settings: this.api.getSettings(),
      onUpdateStatus: (t, nextStatus) => this.api.updateStatus(t, nextStatus),
      onRename: this.api.renameEntity
        ? (t, newTitle) => this.api.renameEntity!(t, newTitle)
        : undefined,
      searchPages: this.api.searchPages,
      // Opens the entity's page as cached at click time: a name captured at render time may
      // predate a rename, and opening it would recreate the old page (DT-2).
      onOpenPage: (pageName, shiftKey) =>
        this.api.openPage(this.livePageName(pillEl, pageName), shiftKey),
      onBeforeModalOrPopover: () => this.hideTooltip(),
      onHoverStart: () => this.scheduleTooltip(pillEl, pageLower),
      onHoverEnd: () => this.hideTooltip(),
    })
  }

  /**
   * `pageName` (the pill's own page, as rendered) re-resolved to its entity's current name.
   * Names of other pages (links inside a title) are returned unchanged.
   */
  private livePageName(pillEl: HTMLSpanElement, pageName: string): string {
    const entry = [...this.mounted.values()].find((e) => e.pillEl === pillEl)
    if (!entry || pageName.toLowerCase() !== entry.pageLower) return pageName
    const target = this.resolveTarget(entry.anchorEl, entry)
    return target?.entity?.originalName ?? pageName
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
