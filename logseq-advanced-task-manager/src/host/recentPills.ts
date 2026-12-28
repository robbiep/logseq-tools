import { parseEntityPageName } from '../model/naming'
import type { EntityRecord, PluginSettings } from '../model/types'
import { entityPillRenderKey, renderReadOnlyEntityPill } from '../ui/entityPill'

export interface RecentPillsHostApi {
  /** The cached entity of exactly this page name (`store.getEntityByPageName`). */
  getEntity: (pageName: string) => EntityRecord | null
  /** The live entity a name that is not cached stands for, e.g. just renamed (`store.getLiveEntity`). */
  getLiveEntity: (pageName: string) => EntityRecord | null
  getSettings: () => PluginSettings
}

interface MountedRecentPill {
  pillEl: HTMLSpanElement
  renderKey: string
}

/** Logseq OG's page name in a Recents row: `li.recent-item > a > span.page-icon + span.page-title`. */
const RECENT_TITLE_SELECTOR = '#left-sidebar .recent-item .page-title'

/**
 * Shows Tasks and Projects in the left sidebar's Recents as display-only pills (T-21320).
 *
 * The pill replaces only the page name and sits inside Logseq's own row link without handling any
 * events, so click, `Shift+Click`, right-click and drag stay Logseq's. That also keeps the order of
 * Recents: Logseq does not move a page to the top when it is opened from there, which it would if
 * the plugin opened the page.
 */
export class RecentPillsManager {
  private doc: Document
  private api: RecentPillsHostApi
  /** Keyed by the native `.page-title` each pill stands in for. */
  private mounted = new Map<HTMLElement, MountedRecentPill>()

  constructor(doc: Document, api: RecentPillsHostApi) {
    this.doc = doc
    this.api = api
  }

  /** Adds, updates and removes pills to match Recents and the store; no DOM change when they do. */
  public scan(): void {
    for (const [titleEl, { pillEl }] of this.mounted) {
      if (!titleEl.isConnected || pillEl.previousElementSibling !== titleEl) this.unmount(titleEl)
    }
    this.doc.querySelectorAll<HTMLElement>(RECENT_TITLE_SELECTOR).forEach((el) => this.sync(el))
  }

  public destroy(): void {
    for (const titleEl of [...this.mounted.keys()]) this.unmount(titleEl)
  }

  private sync(titleEl: HTMLElement): void {
    const parsed = parseEntityPageName((titleEl.textContent ?? '').trim())
    if (!parsed) {
      this.unmount(titleEl)
      return
    }
    // The exact page first, even without properties: it is the one a click opens.
    const entity =
      this.api.getEntity(parsed.lowerName) ?? this.api.getLiveEntity(parsed.lowerName)
    const settings = this.api.getSettings()
    const renderKey = entityPillRenderKey(entity, parsed, settings, false)

    let entry = this.mounted.get(titleEl)
    if (entry?.renderKey === renderKey) return
    if (!entry) {
      const pillEl = this.doc.createElement('span')
      pillEl.className = 'latm-pill latm-recent-pill'
      pillEl.setAttribute('data-latm-mount', 'recent-pill')
      entry = { pillEl, renderKey }
      this.mounted.set(titleEl, entry)
      titleEl.classList.add('latm-native-ref-hidden')
      titleEl.insertAdjacentElement('afterend', pillEl)
    }
    entry.renderKey = renderKey
    renderReadOnlyEntityPill(entry.pillEl, { doc: this.doc, entity, fallback: parsed, settings })
  }

  private unmount(titleEl: HTMLElement): void {
    const entry = this.mounted.get(titleEl)
    if (!entry) return
    titleEl.classList.remove('latm-native-ref-hidden')
    entry.pillEl.remove()
    this.mounted.delete(titleEl)
  }
}
