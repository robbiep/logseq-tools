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
 *   inserted right after `.page-blocks-inner`, built from Logseq's block layout classes so its
 *   text lines up with a block's, bullet hidden (CSS hides Logseq's `+` add button next to it);
 *   clicking it or pressing Enter/Space on it (never mere focus) hides its text and asks `EntityMutations.ensureDescriptionBlock` for a blank note block and opens
 *   it in the editor (a blank block never stamps `edited::`, U-7). Until that block shows its
 *   editor, the caller passes `suppressBlock` so the blank-bullet placeholder doesn't flash on it.
 * The page's `## Comments` block (T-21183) is not body content: it never counts here.
 * Anything else (text, media, more than one body block, nested or collapsed children) is `none`.
 */

export const DESCRIPTION_PLACEHOLDER_TEXT = 'Add description...'
export const DESCRIPTION_EMPTY_BLOCK_CLASS = 'latm-description-empty'
export const DESCRIPTION_PLACEHOLDER_MOUNT = 'description-placeholder'
/** On the `no-body` row from the click / Enter that starts the edit: hides its text for good. */
export const DESCRIPTION_ACTIVATING_CLASS = 'latm-description-placeholder-activating'

/** Blocks that never belong to the page's own outline. */
export const FOREIGN_BLOCK_SCOPE = '[data-latm-mount], .embed-page, .embed-block, .custom-query, .references'

/** Non-text content that makes a block non-blank even with no text. */
const NON_TEXT_CONTENT =
  'img, video, audio, iframe, embed, object, canvas, input, textarea, select, table, hr, .embed-page, .embed-block, .macro, .block-ref, .page-ref, .tag'

export type DescriptionPlaceholderState =
  | { kind: 'none' }
  | { kind: 'block'; blockEl: HTMLElement }
  | { kind: 'no-body' }

/**
 * The page's own top-level `.ls-block`s under `blocksRoot`, in document order, yielded lazily so
 * a caller that has seen enough stops before visiting the rest of the page. Never looks inside a
 * block: the hidden `## Comments` block alone can hold hundreds, and this runs on every mutation.
 */
export function* iterateTopLevelBlocks(blocksRoot: HTMLElement): Generator<HTMLElement> {
  if (blocksRoot.closest(FOREIGN_BLOCK_SCOPE)) return
  yield* topLevelBlocksIn(blocksRoot)
}

function* topLevelBlocksIn(parent: Element): Generator<HTMLElement> {
  for (let el = parent.firstElementChild; el; el = el.nextElementSibling) {
    if (el.matches(FOREIGN_BLOCK_SCOPE)) continue
    if (el.matches('.ls-block')) yield el as HTMLElement
    else yield* topLevelBlocksIn(el)
  }
}

/** Whether `el`, a block or something outside any block, is at the top level of `blocksRoot`. */
export function isTopLevelIn(el: Element, blocksRoot: Element): boolean {
  if (el.closest(FOREIGN_BLOCK_SCOPE)) return false
  const parentBlock = el.parentElement?.closest('.ls-block')
  return !parentBlock || !blocksRoot.contains(parentBlock)
}

/**
 * The block's own Logseq editor textarea while it is being edited (not a child block's, and not a
 * `<textarea>` mounted inside `.block-content` by another plugin such as Notion Tables or raw HTML).
 */
function ownEditorTextarea(blockEl: HTMLElement): HTMLTextAreaElement | null {
  for (const ta of Array.from(
    blockEl.querySelectorAll<HTMLTextAreaElement>('.editor-wrapper textarea')
  )) {
    if (ta.closest('.ls-block') === blockEl && !ta.closest('.block-content')) return ta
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
 *
 * Runs before every paint, so it stops as soon as the answer is known: a first body block that
 * is not blank (text, children: its subtree is never walked) or a second body block means `none`.
 * `commentsBlocks` are skipped.
 */
export function resolveDescriptionPlaceholder(
  blocksRoot: HTMLElement | null,
  hasPropertiesBlock: boolean,
  commentsBlocks?: ReadonlySet<HTMLElement>
): DescriptionPlaceholderState {
  if (!blocksRoot) return { kind: 'none' }
  const blocks = iterateTopLevelBlocks(blocksRoot)
  let rendered = false
  const next = (): HTMLElement | null => {
    for (let item = blocks.next(); !item.done; item = blocks.next()) {
      rendered = true
      if (!commentsBlocks?.has(item.value)) return item.value
    }
    return null
  }
  const first = next()
  const firstIsBlock1 = hasPropertiesBlock || first?.classList.contains('pre-block')
  const body = first && firstIsBlock1 ? next() : first
  if (!body) return { kind: rendered ? 'no-body' : 'none' }
  if (!isDomBlockBlank(body)) return { kind: 'none' }
  if (next()) return { kind: 'none' }
  return { kind: 'block', blockEl: body }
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
  // Same layout classes as a Logseq OG block (`block-main-container` > `block-control-wrap` with
  // the fold control and bullet), whose CSS is global in OG, so the text starts exactly where a
  // block's text (and the blank-bullet placeholder) does. The bullet is hidden by CSS. No
  // `.ls-block` / `.block-content*` classes: Logseq's own code and this module look those up.
  const doc = row.ownerDocument
  const el = (tag: string, className: string) => {
    const node = doc.createElement(tag)
    node.className = className
    return node
  }
  const main = el('div', 'block-main-container flex flex-row pr-2')
  const control = el('div', 'block-control-wrap flex flex-row items-center')
  control.setAttribute('aria-hidden', 'true')
  const bulletWrap = el('span', 'bullet-link-wrap')
  const bulletContainer = el('span', 'bullet-container')
  bulletContainer.append(el('span', 'bullet'))
  bulletWrap.append(bulletContainer)
  control.append(el('span', 'block-control'), bulletWrap)
  const body = el('div', 'latm-description-placeholder-body')
  const text = el('span', 'latm-description-placeholder-text')
  text.textContent = DESCRIPTION_PLACEHOLDER_TEXT
  body.append(text)
  main.append(control, body)
  row.append(main)
  // Activates on click and Enter/Space only (`role="button"`), never on focus: tabbing past the
  // row, or focus restored to it by Logseq or the browser, must not write a block or trap focus.
  // `onActivate` must stay idempotent while its write is in flight (double clicks). The text is
  // hidden while pressed (CSS `:active`) and, from activation on, by the activating class, so it
  // never reappears while the block is written and the editor opens (the caller removes the
  // class only if the activation fails).
  const activate = () => {
    row.classList.add(DESCRIPTION_ACTIVATING_CLASS)
    onActivate()
  }
  row.addEventListener('click', activate)
  row.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      activate()
    }
  })
  return row
}

/**
 * Brings the placeholder of one mounted detail view up to date with zero DOM churn when nothing
 * changed. `rowEl` is the view's current `no-body` row (or `undefined`); returns the row to keep
 * (created by `createRow` when needed, removed when not). `suppressBlock` keeps the blank-bullet
 * placeholder off a block about to be edited (the block the row's click just added, rendered
 * before Logseq opens its editor), so it never flashes there.
 */
export function syncDescriptionPlaceholder(
  containerEl: HTMLElement,
  hasPropertiesBlock: boolean,
  rowEl: HTMLDivElement | undefined,
  createRow: () => HTMLDivElement,
  suppressBlock?: (blockEl: HTMLElement) => boolean,
  commentsBlocks?: ReadonlySet<HTMLElement>
): HTMLDivElement | undefined {
  const blocksRoot = containerEl.querySelector<HTMLElement>('.page-blocks-inner')
  const state = resolveDescriptionPlaceholder(blocksRoot, hasPropertiesBlock, commentsBlocks)

  const target =
    state.kind === 'block' && !suppressBlock?.(state.blockEl) ? state.blockEl : null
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
