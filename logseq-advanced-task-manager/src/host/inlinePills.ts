import { isBareStubRecord } from '../data/store'
import { sameUuid } from '../data/uuid'
import type { PageSearchResult } from '../model/pageIndex'
import { parseEntityPageName } from '../model/naming'
import type { EntityRecord, ParsedEntityName, PluginSettings, ProjectRecord } from '../model/types'
import { buildEntityTooltipRows, entityPillRenderKey, renderEntityPillContent } from '../ui/entityPill'
import { closeActiveRenamePopover } from '../ui/renamePopover'
import { closeActiveStatusPopover } from '../ui/statusPopover'
import { HIDDEN_COMMENTS_BLOCK_CLASS } from './commentsBlock'
import { HIDDEN_REFERENCES_CLASS } from './linkedReferences'
import { REFERENCE_COMMENT_CLASS } from './referenceComments'
import { REFERENCE_PROPS_HIDDEN_CLASS } from './referenceProps'

export interface InlinePillsHostApi {
  /** The cached entity of exactly this page name (`store.getEntityByPageName`). */
  getEntity: (pageName: string) => EntityRecord | null
  /**
   * The live entity a (possibly stale, pre-rename) page name stands for (`store.getLiveEntity`):
   * by ticket ID when the name is not cached or cached only as a bare stub (DT-4 / B2.3).
   * Consulted only after the exact page and the pill's own page uuid (M-22).
   */
  getLiveEntity?: (pageName: string) => EntityRecord | null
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

        // A mounted anchor carries `.latm-native-ref-hidden` itself, so it is checked before
        // `shouldSkipAnchor`: Logseq may change its `data-ref` in place, or move it into the
        // editor, and the pill must follow or go (M-22).
        const existing = this.mounted.get(anchorEl)
        if (existing) {
          const target = this.shouldSkipAnchor(anchorEl, true)
            ? null
            : this.resolveTarget(anchorEl, existing)
          if (target) this.updatePill(existing, target)
          else this.unmountPill(existing)
          return
        }
        if (this.shouldSkipAnchor(anchorEl)) return

        const target = this.resolveTarget(anchorEl)
        if (!target) return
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
   * The entity `anchorEl` stands for, in this order (M-22):
   * 1. the page it names, when cached with Block 1 properties (not a bare stub);
   * 2. the page this pill showed before, by uuid, whatever it is named now (a stale anchor after
   *    a rename) — even a bare stub, so a property-less notes page sharing a ticket ID with
   *    another page in a conflict keeps showing itself;
   * 3. the live entity the name resolves to (`getLiveEntity`: a stale or recreated old name);
   * 4. the one cached entity of the same type with the anchor's ticket ID;
   * 5. the exact page even as a bare stub.
   * A conflict (several) or none leaves the anchor's own name.
   */
  private resolveTarget(anchorEl: HTMLElement, prev?: MountedPill): PillTarget | null {
    const parsed = parseEntityPageName(this.getRefName(anchorEl))
    if (!parsed) return null
    const sameTicket = (e: EntityRecord | null | undefined): EntityRecord | null =>
      e && e.entityType === parsed.entityType && e.ticketId === parsed.ticketId ? e : null
    const exact = sameTicket(this.api.getEntity(parsed.lowerName))
    if (exact && !isBareStubRecord(exact)) return { parsed, entity: exact }
    const byUuid = prev?.uuid ? sameTicket(this.api.getEntityByUuid(prev.uuid)) : null
    if (byUuid) return { parsed, entity: byUuid }
    const live = sameTicket(this.api.getLiveEntity?.(parsed.lowerName))
    if (live) return { parsed, entity: live }
    const byTicket = this.api
      .getEntitiesByTicketId(parsed.ticketId)
      .filter((e) => e.entityType === parsed.entityType)
    if (byTicket.length === 1) return { parsed, entity: byTicket[0] }
    if (exact) return { parsed, entity: exact }
    // Not cached (any more): keep the casing last shown for this same page.
    const lastShown =
      prev?.pageLower === parsed.lowerName ? parseEntityPageName(prev.originalName) : null
    return { parsed: lastShown ?? parsed, entity: null }
  }

  /** Removes a mounted pill and shows its native page ref again. */
  private unmountPill(entry: MountedPill): void {
    entry.hiddenContainerEl.classList.remove('latm-native-ref-hidden')
    entry.pillEl.remove()
    this.mounted.delete(entry.anchorEl)
  }

  private updatePill(entry: MountedPill, target: PillTarget): void {
    const pageLower = target.entity?.lowerName ?? target.parsed.lowerName
    const nextKey = this.computeRenderKey(target)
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

  /**
   * Whether `anchorEl` gets no pill: inside plugin UI, a page title, the editor or a native block the
   * plugin hides (a page's comments can hold hundreds of links), or (unless `mounted`, i.e. the
   * anchor already has a pill, which hides it itself) a hidden native ref.
   */
  private shouldSkipAnchor(anchorEl: HTMLElement, mounted = false): boolean {
    const selector =
      '[data-latm-mount], .latm-popover, .latm-page-ac, .latm-modal-backdrop, .latm-drawer, .ls-page-title, .editor-wrapper, textarea, [contenteditable="true"], ' +
      `.${HIDDEN_COMMENTS_BLOCK_CLASS}, .${REFERENCE_COMMENT_CLASS} > .block-content-wrapper, ` +
      `.${REFERENCE_PROPS_HIDDEN_CLASS}, .${HIDDEN_REFERENCES_CLASS}, .latm-hidden-raw-props-block`
    return Boolean(anchorEl.closest(mounted ? selector : `${selector}, .latm-native-ref-hidden`))
  }

  private computeRenderKey({ parsed, entity }: PillTarget): string {
    return entityPillRenderKey(entity, parsed, this.api.getSettings(), Boolean(this.api.renameEntity))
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

    const renderKey = this.computeRenderKey(target)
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
      getSettings: () => this.api.getSettings(),
      // A popover may stay open across a rename: act on the entity as cached now (M-22).
      onUpdateStatus: (t, nextStatus) => this.api.updateStatus(this.liveEntity(pillEl, t), nextStatus),
      onRename: this.api.renameEntity
        ? (t, newTitle) => this.api.renameEntity!(this.liveEntity(pillEl, t), newTitle)
        : undefined,
      searchPages: this.api.searchPages,
      // Opens the entity's page as cached at click time: a name captured at render time may
      // predate a rename, and opening it would recreate the old page (DT-2).
      onOpenPage: (pageName, shiftKey) =>
        this.api.openPage(this.livePageName(pillEl, pageName), shiftKey),
      onBeforeModalOrPopover: () => this.hideTooltip(),
      onHoverStart: () => this.scheduleTooltip(pillEl),
      onHoverEnd: () => this.hideTooltip(),
    })
  }

  /**
   * `pageName` (the pill's own page, as rendered) re-resolved to its entity's current name.
   * Names of other pages (links inside a title) are returned unchanged.
   */
  private livePageName(pillEl: HTMLSpanElement, pageName: string): string {
    const entry = this.entryForPill(pillEl)
    if (!entry || pageName.toLowerCase() !== entry.pageLower) return pageName
    const target = this.resolveTarget(entry.anchorEl, entry)
    return target?.entity?.originalName ?? pageName
  }

  private entryForPill(pillEl: HTMLSpanElement): MountedPill | undefined {
    return [...this.mounted.values()].find((e) => e.pillEl === pillEl)
  }

  /**
   * `rendered` (the entity a pill rendered, captured by its popover) as cached now: the same page
   * by uuid, else what the pill resolves to now when that is the same page or `rendered` has no
   * uuid; else `rendered` itself.
   */
  private liveEntity(pillEl: HTMLSpanElement, rendered: EntityRecord): EntityRecord {
    const byUuid = rendered.uuid ? this.api.getEntityByUuid(rendered.uuid) : null
    if (byUuid) return byUuid
    const entry = this.entryForPill(pillEl)
    const now = entry ? this.resolveTarget(entry.anchorEl, entry)?.entity : null
    if (now && (!rendered.uuid || sameUuid(now.uuid, rendered.uuid))) return now
    return rendered
  }

  private scheduleTooltip(pillEl: HTMLSpanElement): void {
    this.hideTooltip()
    this.tooltipTimer = setTimeout(() => {
      // Resolved like the pill itself (exact page, its uuid, then the live entity), at hover time.
      const entry = this.entryForPill(pillEl)
      const entity = entry ? this.resolveTarget(entry.anchorEl, entry)?.entity : null
      if (!entity || !pillEl.isConnected) return
      this.showTooltip(pillEl, entity)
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
      if (!anchorEl.isConnected || !entry.pillEl.isConnected) this.unmountPill(entry)
    }
  }
}
