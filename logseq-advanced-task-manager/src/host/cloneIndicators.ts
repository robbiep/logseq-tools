import { parseEntityPageName } from '../model/naming'
import type { UiContext } from '../ui/context'

/**
 * U-116: explains why a clone is listed in its source's Linked References. The link comes from the
 * clone's `clones:: [[<source>]]` in Block 1, which `referenceProps.ts` hides, so the clone's
 * reference header reads `<source ticket ID> cloned as <clone pill>` on one line.
 *
 * Only the read-only prefix (source ticket pill and text) is added here, right before the header's
 * page link; the clone pill is the one `InlinePillsManager` already shows there. Block 1 is never
 * shown or modified.
 */
const MOUNT_SELECTOR = '[data-latm-mount="clone-indicator"]'

/** Page links in Linked References that are not a group header. */
const NOT_HEADER_SELECTOR =
  '.ls-block, .breadcrumb, .block-parents, .page-unlinked, .embed-page, .custom-query, [data-latm-mount]'

/**
 * Adds, updates and removes the prefixes. Synchronous (no IPC) and a no-op when nothing changed.
 * `getPageLowerAt` gives the lower-cased Task/Project page whose view contains an element, or
 * `null` (Hub, journals, regular pages): there no prefix is shown.
 */
export function syncCloneIndicators(
  ctx: UiContext,
  getPageLowerAt: (el: Element) => string | null
): void {
  const { doc, store } = ctx
  const kept = new Set<Element>()

  doc.querySelectorAll('.references a.page-ref[data-ref]').forEach((anchor) => {
    if (anchor.closest(NOT_HEADER_SELECTOR)) return
    // Both names may predate a rename, so resolve each to its live entity.
    const sourceName = store.getLiveEntity(anchor.getAttribute('data-ref'))?.clones?.trim()
    if (!sourceName) return
    const pageLower = getPageLowerAt(anchor)
    const source = store.getLiveEntity(sourceName) ?? parseEntityPageName(sourceName)
    if (!source || source.lowerName !== pageLower) return

    // The element `InlinePillsManager` hides and puts the pill after.
    const linkEl = anchor.closest('.page-reference') ?? anchor
    const text = `${source.ticketId} cloned as`
    const prev = linkEl.previousElementSibling
    let prefix = prev?.matches(MOUNT_SELECTOR) ? prev : null
    if (!prefix) {
      prefix = doc.createElement('span')
      prefix.className = 'latm-clone-indicator'
      prefix.setAttribute('data-latm-mount', 'clone-indicator')
      linkEl.insertAdjacentElement('beforebegin', prefix)
    }
    if (prefix.textContent !== text) {
      // Not a link: the source is the page being viewed (like the breadcrumb's current crumb).
      const pill = doc.createElement('span')
      pill.className = 'latm-ticket-pill'
      pill.textContent = source.ticketId
      prefix.replaceChildren(pill, ' cloned as')
    }
    kept.add(prefix)
  })

  doc.querySelectorAll(MOUNT_SELECTOR).forEach((el) => {
    if (!kept.has(el)) el.remove()
  })
}

export function clearCloneIndicators(doc: Document): void {
  doc.querySelectorAll(MOUNT_SELECTOR).forEach((el) => el.remove())
}
