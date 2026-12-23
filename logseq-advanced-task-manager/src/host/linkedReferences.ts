/**
 * Leaves child Tasks out of the Linked References of a Project or Task page, and corrects the count
 * in its header (T-21261). Which children, and why, is decided by `model/linkedReferences.ts`.
 *
 * Logseq OG renders the section as
 *
 *   .references.page-linked
 *     .foldable-title: h2 "N Linked References", filter button
 *     .references-blocks (only while unfolded)
 *       per page: .lazy-visibility > ... > .references-blocks-item: header `a.page-ref`, then
 *         per block: .lazy-visibility > ... > .ls-block
 *
 * and fills each `.lazy-visibility` only once it is scrolled into view. So the count comes from the
 * store and Logseq's own number, never from the elements on the page.
 *
 * React owns all of these: they are only hidden by a class, and the corrected count is an element of
 * the plugin beside Logseq's. Logseq folds the section on a `mousedown` that reaches
 * `.foldable-title`, which one on the plugin's count does too.
 */
import type { TaskManagerStore } from '../data/store'
import {
  adjustReferenceCount,
  type ExcludedChild,
  findExcludedChildren,
  formatReferenceCount,
  parseReferenceCount,
} from '../model/linkedReferences'
import type { EntityRecord } from '../model/types'
import type { UiContext } from '../ui/context'
import { REFERENCE_PROPS_HIDDEN_CLASS } from './referenceProps'

/** On a page's group, or on the whole section when nothing is left in it. */
export const HIDDEN_REFERENCES_CLASS = 'latm-references-hidden'
/** On Logseq's count while the plugin's is shown. */
const HIDDEN_COUNT_CLASS = 'latm-reference-count-hidden'
const COUNT_MOUNT_SELECTOR = '[data-latm-mount="reference-count"]'

const SECTION_SELECTOR = '.references.page-linked'
/** Sections that aren't the viewed page's own. */
const NOT_PAGE_SECTION_SELECTOR =
  '[data-latm-mount], .ls-block, .embed-page, .embed-block, .custom-query'
/** Page links in a group that are not its header. */
const NOT_HEADER_SELECTOR = '.ls-block, .breadcrumb, .block-parents, [data-latm-mount]'
/** A block of a group: rendered, or the placeholder it is rendered in later. */
const BLOCK_SLOT_SELECTOR = '.lazy-visibility, .ls-block'

/**
 * Hides and shows groups and sections and updates the counts. Synchronous (no IPC), for use before
 * paint, and a no-op when nothing changed. Run it after `syncReferenceEntityProps`, whose class
 * tells Block 1 from other blocks. `getPageLowerAt` gives the lower-cased Task/Project page whose
 * view contains an element, or `null` (Hub, journals, regular pages): there nothing is changed.
 */
export function syncLinkedReferences(
  ctx: UiContext,
  getPageLowerAt: (el: Element) => string | null
): void {
  const { doc, store } = ctx
  const hidden = new Set<Element>()
  const counts = new Set<Element>()

  doc.querySelectorAll<HTMLElement>(SECTION_SELECTOR).forEach((section) => {
    if (section.closest(NOT_PAGE_SECTION_SELECTOR)) return
    const viewed = store.getLiveEntity(getPageLowerAt(section))
    if (!viewed) return
    const excluded = getExcludedChildren(store, viewed)
    if (excluded.size === 0) return

    const nativeEl = findNativeCount(section)
    const nativeText = nativeEl?.textContent ?? ''
    const native = parseReferenceCount(nativeText)
    const isFiltered = native !== null && native.filtered !== null

    let visible = 0
    section.querySelectorAll('.references-blocks-item').forEach((groupEl) => {
      // The references of a block opened inside this section.
      if (groupEl.closest('.ls-block')) return
      const child = excluded.get(findGroupPage(store, groupEl) ?? '')
      if (child && (child.matchesFilter || !isFiltered) && hasOnlyBlock1(groupEl)) {
        const lazyEl = groupEl.closest('.lazy-visibility')
        hidden.add(lazyEl && section.contains(lazyEl) ? lazyEl : groupEl)
      } else {
        visible++
      }
    })

    if (!nativeEl || !native) return
    const count = adjustReferenceCount(native, excluded, visible)
    // Like Logseq, which shows no section without references. With a filter it stays, to change it.
    if (count.total === 0 && !isFiltered) hidden.add(section)
    counts.add(syncCount(doc, nativeEl, formatReferenceCount(nativeText, count)))
  })

  doc.querySelectorAll(`.${HIDDEN_REFERENCES_CLASS}`).forEach((el) => {
    if (!hidden.has(el)) el.classList.remove(HIDDEN_REFERENCES_CLASS)
  })
  hidden.forEach((el) => el.classList.add(HIDDEN_REFERENCES_CLASS))
  removeCounts(doc, counts)
}

export function clearLinkedReferences(doc: Document): void {
  doc
    .querySelectorAll(`.${HIDDEN_REFERENCES_CLASS}`)
    .forEach((el) => el.classList.remove(HIDDEN_REFERENCES_CLASS))
  removeCounts(doc, new Set())
}

/** Per store, the result for each viewed page at one `store.version`: this runs on every DOM change. */
const excludedCache = new WeakMap<
  TaskManagerStore,
  { version: number; byPage: Map<string, Map<string, ExcludedChild>> }
>()

function getExcludedChildren(
  store: TaskManagerStore,
  viewed: EntityRecord
): Map<string, ExcludedChild> {
  let cache = excludedCache.get(store)
  if (cache?.version !== store.version) {
    cache = { version: store.version, byPage: new Map() }
    excludedCache.set(store, cache)
  }
  let excluded = cache.byPage.get(viewed.lowerName)
  if (!excluded) {
    excluded = findExcludedChildren(
      viewed,
      store.tasksByLower.values(),
      (name) => store.getLiveEntity(name)?.lowerName ?? null
    )
    cache.byPage.set(viewed.lowerName, excluded)
  }
  return excluded
}

function findNativeCount(section: Element): HTMLElement | null {
  const el = section.querySelector<HTMLElement>('.foldable-title h2:not([data-latm-mount])')
  return el?.closest('.references-blocks') ? null : el
}

/** The Task/Project page of a group (its header link may still have a pre-rename name). */
function findGroupPage(store: TaskManagerStore, groupEl: Element): string | null {
  const header = Array.from(groupEl.querySelectorAll('a.page-ref[data-ref]')).find(
    (el) => !el.closest(NOT_HEADER_SELECTOR)
  )
  return store.getLiveEntity(header?.getAttribute('data-ref'))?.lowerName ?? null
}

/**
 * Whether Block 1 is the only referencing block in an excluded child's group. Its block may not be
 * rendered yet: a single placeholder is Block 1, since Logseq lists that one for sure.
 */
function hasOnlyBlock1(groupEl: Element): boolean {
  const slots = Array.from(groupEl.querySelectorAll(BLOCK_SLOT_SELECTOR)).filter((el) => {
    const outer = el.parentElement?.closest(BLOCK_SLOT_SELECTOR)
    return !outer || !groupEl.contains(outer)
  })
  if (slots.length !== 1) return false
  const blockEl = slots[0].matches('.ls-block') ? slots[0] : slots[0].querySelector('.ls-block')
  return !blockEl || blockEl.classList.contains(REFERENCE_PROPS_HIDDEN_CLASS)
}

/** Shows `text` in place of Logseq's count and returns the element that shows it. */
function syncCount(doc: Document, nativeEl: HTMLElement, text: string): Element {
  let el = nativeEl.nextElementSibling
  if (!el?.matches(COUNT_MOUNT_SELECTOR)) {
    el = doc.createElement('h2')
    el.className = 'font-medium'
    el.setAttribute('data-latm-mount', 'reference-count')
    nativeEl.insertAdjacentElement('afterend', el)
  }
  if (el.textContent !== text) el.textContent = text
  nativeEl.classList.add(HIDDEN_COUNT_CLASS)
  return el
}

/** Removes every count but `kept` and shows Logseq's again. */
function removeCounts(doc: Document, kept: ReadonlySet<Element>): void {
  doc.querySelectorAll(COUNT_MOUNT_SELECTOR).forEach((el) => {
    if (!kept.has(el)) el.remove()
  })
  doc.querySelectorAll(`.${HIDDEN_COUNT_CLASS}`).forEach((el) => {
    if (!el.nextElementSibling?.matches(COUNT_MOUNT_SELECTOR)) el.classList.remove(HIDDEN_COUNT_CLASS)
  })
}
