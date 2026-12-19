/**
 * U-94: the `Add description...` placeholder on Task/Project detail views (main view and Right
 * Sidebar items) whose page holds no body content beyond Block 1. Purely visual: nothing here
 * writes the placeholder text to Markdown.
 *
 * Read from the rendered page (never from Markdown), so it follows what Logseq shows as the user
 * types, saves, undoes or deletes. Two empty states:
 * - `block`: exactly one top-level body block, blank and childless (new entity pages start this
 *   way). The block is tagged `DESCRIPTION_EMPTY_BLOCK_CLASS` and CSS draws the text as a
 *   `::before` on its `.block-content` and hides the block's bullet; clicking it is Logseq's own
 *   click-to-edit, so no write happens. Both go as soon as the block is edited (Logseq replaces
 *   `.block-content` with its editor), so the empty editor shows no placeholder.
 * - `no-body`: no body block at all. A `[data-latm-mount="description-placeholder"]` row is
 *   inserted right after `.page-blocks-inner`, text only, no bullet (CSS hides Logseq's `+` add
 *   button next to it, and the text while the row has focus);
 *   activating it asks `EntityMutations.ensureDescriptionBlock` for a blank note block and opens
 *   it in the editor (a blank block never stamps `edited::`, U-7).
 * Anything else (text, media, more than one body block, nested or collapsed children) is `none`.
 */

export const DESCRIPTION_PLACEHOLDER_TEXT = 'Add description...'
export const DESCRIPTION_EMPTY_BLOCK_CLASS = 'latm-description-empty'
export const DESCRIPTION_PLACEHOLDER_MOUNT = 'description-placeholder'

/** Blocks that never belong to the page's own outline. */
const FOREIGN_BLOCK_SCOPE = '[data-latm-mount], .embed-page, .embed-block, .custom-query, .references'

/** Non-text content that makes a block non-blank even with no text. */
const NON_TEXT_CONTENT =
  'img, video, audio, iframe, embed, object, canvas, input, hr, .embed-page, .embed-block, .macro, .block-ref, .page-ref, .tag'

export type DescriptionPlaceholderState =
  | { kind: 'none' }
  | { kind: 'block'; blockEl: HTMLElement }
  | { kind: 'no-body' }

/**
 * The page's own top-level `.ls-block`s under `blocksRoot`, in order, stopping after `limit`
 * (the placeholder needs at most Block 1 plus two body blocks; this runs before every paint).
 */
export function findTopLevelBlocks(blocksRoot: HTMLElement, limit = Infinity): HTMLElement[] {
  const result: HTMLElement[] = []
  const all = blocksRoot.querySelectorAll<HTMLElement>('.ls-block')
  for (let i = 0; i < all.length && result.length < limit; i++) {
    const el = all[i]
    if (el.closest(FOREIGN_BLOCK_SCOPE)) continue
    const parentBlock = el.parentElement?.closest('.ls-block')
    if (parentBlock && blocksRoot.contains(parentBlock)) continue
    result.push(el)
  }
  return result
}

/** The block's own editor textarea while it is being edited (not a child block's). */
function ownEditorTextarea(blockEl: HTMLElement): HTMLTextAreaElement | null {
  for (const ta of Array.from(blockEl.querySelectorAll<HTMLTextAreaElement>('textarea'))) {
    if (ta.closest('.ls-block') === blockEl) return ta
  }
  return null
}

/** The block's own `.block-content` (not a child block's). */
function ownBlockContent(blockEl: HTMLElement): HTMLElement | null {
  for (const el of Array.from(blockEl.querySelectorAll<HTMLElement>('.block-content'))) {
    if (el.closest('.ls-block') === blockEl) return el
  }
  return null
}

/**
 * Whether a rendered block is blank: no text, no media/refs, no children (rendered, or hidden
 * behind a collapsed bullet). A block that is not rendered yet (no content, no editor) is not
 * blank, so a half-rendered page never flashes the placeholder.
 */
export function isDomBlockBlank(blockEl: HTMLElement): boolean {
  if (blockEl.getAttribute('haschild') === 'true') return false
  if (blockEl.getAttribute('data-collapsed') === 'true') return false
  const hasChildBlock = Array.from(blockEl.querySelectorAll('.ls-block')).some(
    (child) => child !== blockEl
  )
  if (hasChildBlock) return false
  const textarea = ownEditorTextarea(blockEl)
  if (textarea) return textarea.value.trim() === ''
  const content = ownBlockContent(blockEl)
  if (!content) return false
  if ((content.textContent ?? '').trim() !== '') return false
  return !content.querySelector(NON_TEXT_CONTENT)
}

/**
 * Which placeholder `blocksRoot` (a page's `.page-blocks-inner`) needs. The first top-level
 * block is Block 1 when it is a properties block (`hasPropertiesBlock` from the entity record,
 * or Logseq's `.pre-block`); every other top-level block is body. No rendered block at all is
 * `none` (not rendered yet), since entity pages always have Block 1.
 */
export function resolveDescriptionPlaceholder(
  blocksRoot: HTMLElement | null,
  hasPropertiesBlock: boolean
): DescriptionPlaceholderState {
  if (!blocksRoot) return { kind: 'none' }
  const blocks = findTopLevelBlocks(blocksRoot, 3)
  if (blocks.length === 0) return { kind: 'none' }
  const first = blocks[0]
  const body = hasPropertiesBlock || first.classList.contains('pre-block') ? blocks.slice(1) : blocks
  if (body.length === 0) return { kind: 'no-body' }
  if (body.length === 1 && isDomBlockBlank(body[0])) return { kind: 'block', blockEl: body[0] }
  return { kind: 'none' }
}

/** Removes every class this module put under `rootEl` (except the mount row). */
export function clearDescriptionPlaceholderMarks(rootEl: ParentNode): void {
  rootEl.querySelectorAll<HTMLElement>(`.${DESCRIPTION_EMPTY_BLOCK_CLASS}`).forEach((el) => {
    el.classList.remove(DESCRIPTION_EMPTY_BLOCK_CLASS)
  })
}

/** Builds the `no-body` row; `createMount` supplies the plugin's standard mount element. */
export function createDescriptionPlaceholderRow(
  createMount: () => HTMLDivElement,
  onActivate: () => void
): HTMLDivElement {
  const row = createMount()
  row.classList.add('latm-description-placeholder')
  row.setAttribute('role', 'button')
  row.setAttribute('tabindex', '0')
  row.setAttribute('aria-label', DESCRIPTION_PLACEHOLDER_TEXT)
  const doc = row.ownerDocument
  const text = doc.createElement('span')
  text.className = 'latm-description-placeholder-text'
  text.textContent = DESCRIPTION_PLACEHOLDER_TEXT
  row.append(text)
  row.addEventListener('click', onActivate)
  // Keyboard focus starts editing too; a mouse click focuses first, so `onActivate` must be
  // idempotent while its write is in flight.
  row.addEventListener('focus', onActivate)
  row.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      onActivate()
    }
  })
  return row
}

/**
 * Brings the placeholder of one mounted detail view up to date with zero DOM churn when nothing
 * changed. `rowEl` is the view's current `no-body` row (or `undefined`); returns the row to keep
 * (created by `createRow` when needed, removed when not).
 */
export function syncDescriptionPlaceholder(
  containerEl: HTMLElement,
  hasPropertiesBlock: boolean,
  rowEl: HTMLDivElement | undefined,
  createRow: () => HTMLDivElement
): HTMLDivElement | undefined {
  const blocksRoot = containerEl.querySelector<HTMLElement>('.page-blocks-inner')
  const state = resolveDescriptionPlaceholder(blocksRoot, hasPropertiesBlock)

  const target = state.kind === 'block' ? state.blockEl : null
  containerEl.querySelectorAll<HTMLElement>(`.${DESCRIPTION_EMPTY_BLOCK_CLASS}`).forEach((el) => {
    if (el !== target) el.classList.remove(DESCRIPTION_EMPTY_BLOCK_CLASS)
  })
  if (target && !target.classList.contains(DESCRIPTION_EMPTY_BLOCK_CLASS)) {
    target.classList.add(DESCRIPTION_EMPTY_BLOCK_CLASS)
  }

  if (state.kind !== 'no-body' || !blocksRoot?.parentElement) {
    rowEl?.remove()
    return undefined
  }
  const row = rowEl ?? createRow()
  if (blocksRoot.nextElementSibling !== row) {
    blocksRoot.parentElement.insertBefore(row, blocksRoot.nextSibling)
  }
  return row
}
