import { parseEntityPageName } from '../model/naming'

/**
 * U-19: hide a Task/Project page's Block 1 (its native page properties) wherever Logseq shows it
 * as a Linked or Unlinked Reference. The group header (the entity pill) stays, so the reference
 * is still visible and clickable; only the raw `status:: …` / `project:: …` table goes. Regular
 * pages are left alone.
 *
 * DOM-only and synchronous (no IPC), so `HostDomObserver` runs it in its MutationObserver
 * callback, before paint. Logseq OG renders each reference group as a header `a.page-ref`
 * (the referencing page) followed by that page's blocks; Block 1 renders as a `.pre-block` /
 * `.page-properties` block. A block is marked only when the nearest preceding group header names
 * a Task or Project page. The class is removed again once the block no longer qualifies.
 */
export const REFERENCE_PROPS_HIDDEN_CLASS = 'latm-ref-props-hidden'

const REFERENCE_ROOT_SELECTOR = '.references, .page-references'
const BLOCK1_MARKER_SELECTOR = '.pre-block, .page-properties'

export function syncReferenceEntityProps(doc: Document): void {
  const targets = new Set<Element>()

  doc.querySelectorAll(BLOCK1_MARKER_SELECTOR).forEach((marker) => {
    const root = marker.closest(REFERENCE_ROOT_SELECTOR)
    if (!root) return
    if (marker.closest('[data-latm-mount], .embed-page, .custom-query')) return
    const blockEl = marker.closest('.ls-block')
    if (!blockEl || !root.contains(blockEl)) return
    const headerRef = findGroupHeaderRef(blockEl, root)
    if (!headerRef || !parseEntityPageName(headerRef)) return
    targets.add(blockEl)
  })

  doc.querySelectorAll(`.${REFERENCE_PROPS_HIDDEN_CLASS}`).forEach((el) => {
    if (!targets.has(el)) el.classList.remove(REFERENCE_PROPS_HIDDEN_CLASS)
  })
  for (const el of targets) {
    if (!el.classList.contains(REFERENCE_PROPS_HIDDEN_CLASS)) {
      el.classList.add(REFERENCE_PROPS_HIDDEN_CLASS)
    }
  }
}

export function clearReferenceEntityProps(doc: Document): void {
  doc.querySelectorAll(`.${REFERENCE_PROPS_HIDDEN_CLASS}`).forEach((el) => {
    el.classList.remove(REFERENCE_PROPS_HIDDEN_CLASS)
  })
}

/**
 * The page a reference block is grouped under: walking up from the block (stopping at the
 * references root), the first ancestor holding a page link outside any block that precedes the
 * block in document order wins, and the last such link before the block is the group header.
 * Returns its `data-ref` (Logseq lowercases it; the entity-name parser is case-insensitive).
 */
function findGroupHeaderRef(blockEl: Element, root: Element): string | null {
  let ancestor = blockEl.parentElement
  while (ancestor && root.contains(ancestor)) {
    let header: Element | null = null
    ancestor.querySelectorAll('a.page-ref[data-ref]').forEach((anchor) => {
      if (anchor.closest('.ls-block') || anchor.closest('[data-latm-mount]')) return
      // DOCUMENT_POSITION_FOLLOWING (4): `blockEl` comes after the anchor.
      if (anchor.compareDocumentPosition(blockEl) & 4) header = anchor
    })
    if (header) return (header as Element).getAttribute('data-ref')
    if (ancestor === root) break
    ancestor = ancestor.parentElement
  }
  return null
}
