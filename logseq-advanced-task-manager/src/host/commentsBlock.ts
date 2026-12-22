/**
 * The native `## Comments` block (`model/comments.ts`) in the outliner of a Task/Project page
 * (T-21183.4). The Comments section shows its content, so the block is hidden there, by CSS only:
 * React owns the element. It stays visible in embeds and queries; for Linked References see `referenceComments.ts`.
 *
 * Checked against Logseq OG 1.0.1: arrow keys, block selection and Backspace look for the next
 * block among the displayed ones (`offsetParent`), so they pass over the hidden block. What they
 * don't cover is handled by `guardHiddenCommentsBlock`.
 */
import { COMMENTS_MARKER_KEY } from '../model/comments'
import { asHostElement } from '../ui/dom'
import { FOREIGN_BLOCK_SCOPE, iterateTopLevelBlocks } from './descriptionPlaceholder'

export const HIDDEN_COMMENTS_BLOCK_CLASS = 'latm-hidden-comments-block'

const MARKER_ROW_RE = new RegExp(`^${COMMENTS_MARKER_KEY}\\s*:\\s*true$`, 'i')

/** Whether `blockEl` is one of the page's own top-level blocks. */
function isTopLevelBlock(blockEl: HTMLElement): boolean {
  return !blockEl.closest(FOREIGN_BLOCK_SCOPE) && !blockEl.parentElement?.closest('.ls-block')
}

/**
 * The comments containers rendered in `rootEl`'s outliner: the one the record names, and any whose
 * rendered properties include the marker. The latter finds a container the store hasn't read yet
 * (a first comment) and extra ones left by a sync conflict, whose comments the section shows too.
 */
export function findCommentsBlocks(
  rootEl: HTMLElement,
  commentsBlockUuid: string | null
): Set<HTMLElement> {
  const found = new Set<HTMLElement>()
  const blocksRoot = rootEl.querySelector<HTMLElement>('.page-blocks-inner')
  if (!blocksRoot) return found
  const add = (blockEl: HTMLElement | null) => {
    if (blockEl && blocksRoot.contains(blockEl) && isTopLevelBlock(blockEl)) found.add(blockEl)
  }
  if (commentsBlockUuid) {
    blocksRoot
      .querySelectorAll<HTMLElement>(`.ls-block[blockid="${commentsBlockUuid.replace(/["\\]/g, '\\$&')}"]`)
      .forEach(add)
  }
  blocksRoot.querySelectorAll<HTMLElement>('.block-properties > *').forEach((row) => {
    if (MARKER_ROW_RE.test((row.textContent ?? '').trim())) add(row.closest<HTMLElement>('.ls-block'))
  })
  return found
}

/** Hides exactly `blocks` in `rootEl`, touching only the classes that change. */
export function hideCommentsBlocks(rootEl: HTMLElement, blocks: ReadonlySet<HTMLElement>): void {
  rootEl.querySelectorAll<HTMLElement>(`.${HIDDEN_COMMENTS_BLOCK_CLASS}`).forEach((el) => {
    if (!blocks.has(el)) el.classList.remove(HIDDEN_COMMENTS_BLOCK_CLASS)
  })
  for (const el of blocks) {
    if (!el.classList.contains(HIDDEN_COMMENTS_BLOCK_CLASS)) el.classList.add(HIDDEN_COMMENTS_BLOCK_CLASS)
  }
}

export interface CommentsBlockGuard {
  /** Moves the caret out of a hidden comments block; call it whenever the outliner changed. */
  check: () => void
  destroy: () => void
}

/**
 * Keeps editing in `rootEl`'s outliner out of its hidden comments blocks:
 * - An editor that opens in one anyway could never take focus, so keys would go nowhere: it moves
 *   to the next displayed block in the direction the caret came from, or back.
 * - `Delete` at the end of the note above would append the block (heading, marker) to that note, and
 *   `Tab` in the note below, or with that note selected, would nest it as a comment: Logseq picks
 *   both neighbors from its database, hidden or not. Neither key does anything there.
 *
 * `exitEditing` is called when no block is left to move to.
 */
export function guardHiddenCommentsBlock(
  rootEl: HTMLElement,
  exitEditing: () => void
): CommentsBlockGuard {
  const hiddenSelector = `.${HIDDEN_COMMENTS_BLOCK_CLASS}`
  /** The displayed block whose editor last had focus. */
  let lastEdited: Element | null = null
  /** Editors already moved away from: Logseq takes a moment to close them. */
  const left = new WeakSet<Element>()

  const ownBlocks = () =>
    Array.from(rootEl.querySelectorAll<HTMLElement>('.page-blocks-inner .ls-block')).filter(
      (el) => !el.closest(FOREIGN_BLOCK_SCOPE)
    )
  const follows = (el: Element, other: Element) =>
    Boolean(other.compareDocumentPosition(el) & 4 /* DOCUMENT_POSITION_FOLLOWING */)

  const check = () => {
    const editor = rootEl.querySelector(`${hiddenSelector} .editor-wrapper`)
    const hidden = editor?.closest(hiddenSelector)
    if (!editor || !hidden || left.has(editor)) return
    left.add(editor)

    const shown = ownBlocks().filter(
      (el) => el.getAttribute('blockid') && !el.closest(`${hiddenSelector}, .latm-hidden-raw-props-block`)
    )
    const above = shown.filter((el) => !follows(el, hidden)).at(-1)
    const below = shown.find((el) => follows(el, hidden))
    const cameFromBelow = Boolean(lastEdited?.isConnected && follows(lastEdited, hidden))
    const target = cameFromBelow ? (above ?? below) : (below ?? above)
    if (!target) {
      exitEditing()
      return
    }
    logseq.Editor.editBlock(
      target.getAttribute('blockid')!,
      // Without a position the caret goes to the end.
      target === below ? { pos: 0 } : undefined
    ).catch((err: unknown) => {
      console.error('[logseq-advanced-task-manager] could not leave the hidden comments block:', err)
    })
  }

  const onFocusIn = (e: Event) => {
    const blockEl = asHostElement(e.target)?.closest('.page-blocks-inner .ls-block')
    if (!blockEl) return
    if (blockEl.closest(hiddenSelector)) check()
    else lastEdited = blockEl
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Delete' && e.key !== 'Tab') return
    if (e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return
    const input = asHostElement(e.target)
    const isTextField = Boolean(input?.closest('input, textarea, select, [contenteditable="true"]'))
    // With blocks selected instead of edited, focus is usually on the body, and Logseq indents the
    // selection below whatever precedes its first block.
    const blockEl = isTextField
      ? input?.closest<HTMLElement>('.page-blocks-inner .ls-block')
      : e.key === 'Tab'
        ? ownBlocks().find((el) => el.classList.contains('selected'))
        : null
    if (!blockEl || !rootEl.contains(blockEl)) return
    if (isTextField && input?.tagName !== 'TEXTAREA') return

    let neighbor: HTMLElement | undefined
    if (e.key === 'Delete') {
      const { selectionStart, selectionEnd, value } = input as HTMLTextAreaElement
      if (selectionStart !== value.length || selectionEnd !== value.length) return
      const blocks = ownBlocks()
      neighbor = blocks[blocks.indexOf(blockEl) + 1]
    } else {
      const blocksRoot = blockEl.closest<HTMLElement>('.page-blocks-inner')!
      const blocks = Array.from(iterateTopLevelBlocks(blocksRoot))
      neighbor = blocks[blocks.indexOf(blockEl) - 1]
    }
    if (!neighbor?.classList.contains(HIDDEN_COMMENTS_BLOCK_CLASS)) return
    e.preventDefault()
    e.stopPropagation()
  }

  rootEl.addEventListener('focusin', onFocusIn)
  // Capture: before Logseq's own handlers, on the editor and on the window. On the document, since
  // keys pressed with blocks selected don't pass through `rootEl`.
  const doc = rootEl.ownerDocument
  doc.addEventListener('keydown', onKeyDown, true)
  return {
    check,
    destroy: () => {
      rootEl.removeEventListener('focusin', onFocusIn)
      doc.removeEventListener('keydown', onKeyDown, true)
    },
  }
}
