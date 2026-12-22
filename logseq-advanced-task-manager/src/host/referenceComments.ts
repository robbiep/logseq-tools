/**
 * Task/Project comments in Linked References (T-21253): a comment that links to the open page is
 * listed there by Logseq as a raw block (`created::` / `edited::` lines, below a "Comments"
 * breadcrumb). This shows it as the plugin's single-line comment instead, with edit and delete but
 * no way to add one, and puts the comments of each page in a container titled "Comments".
 *
 * Logseq OG (1.0.1) renders the references of a page or block as
 *
 *   .references-blocks
 *     group: header `a.page-ref` (the referencing page)
 *       div: .breadcrumb.block-parents (the blocks' ancestors), then their `.ls-block`s
 *
 * and each block's own row as `.block-main-container` > `.block-content-wrapper`, or
 * `.editor-wrapper` while Logseq edits it. The row is mounted next to those, which are only hidden
 * by a class: React owns them. The bullet and any blocks nested in the comment stay native.
 *
 * What is a comment is decided by the store's comments of the group's page, never by how the block
 * looks. `sync` runs in the DOM observer's callback (before paint) when references changed, with its
 * scans, and on every store change, so it only touches the rows that need it.
 */
import { sameUuid } from '../data/uuid'
import type { CommentRecord } from '../model/comments'
import type { EntityRecord } from '../model/types'
import { createCommentRow, type CommentRow } from '../ui/commentThread'
import type { UiContext } from '../ui/context'
import { stopEvents, stopTypingEvents } from '../ui/popoverPosition'

/** On the `.block-main-container` of a comment shown as a single line: hides Logseq's content. */
export const REFERENCE_COMMENT_CLASS = 'latm-ref-comment-block'
/**
 * On the element around a page's comments when all blocks in it are shown as single lines: draws the
 * container and hides Logseq's breadcrumb, which the title replaces.
 */
export const REFERENCE_COMMENTS_BOX_CLASS = 'latm-ref-comments-box'

const ROOT_SELECTOR = '.references-blocks'
/** Not Linked References: Unlinked References, plugin UI, and queries or embeds inside a reference. */
const EXCLUDED_SELECTOR =
  '.page-unlinked, [data-latm-mount], .embed-page, .embed-block, .custom-query'

/** How long an open edit waits for its block when Logseq takes the block's element away. */
const DETACHED_EDIT_MS = 2000

interface MountedComment {
  blockEl: HTMLElement
  mountEl: HTMLElement
  row: CommentRow
  /** The comment's page as last seen in the store: it may be renamed or re-indexed meanwhile. */
  entity: EntityRecord
  /** `store.version` the row was last drawn at. */
  drawnVersion: number
  /** When `blockEl` was first found removed from the page, for an open edit. */
  detachedAt: number | null
}

/** A block in Linked References and the Task/Project page it is on. */
interface ReferenceBlock {
  blockEl: HTMLElement
  uuid: string
  entity: EntityRecord
  breadcrumb: Element | null
}

/** A page's comments and the `store.commentsRevision` they are from. */
interface LoadedPage {
  comments: readonly CommentRecord[]
  revision: number
  /** `store.version` when reading them again failed: the next version tries once more. */
  failedAt?: number
}

export class ReferenceCommentsManager {
  private mounted = new Map<HTMLElement, MountedComment>()
  /**
   * The comments of the pages listed now, by page uuid. The store caches a limited number of pages,
   * so with more of them listed, relying on it alone would read the others again on every change.
   */
  private loaded = new Map<string, LoadedPage>()
  private loading = new Set<string>()
  /** Logseq editors already closed for an open edit: Logseq takes a moment to remove them. */
  private closedEditors = new WeakSet<Element>()
  private detachedTimer: ReturnType<typeof setTimeout> | null = null
  private destroyed = false

  constructor(private readonly ctx: UiContext) {}

  public sync(): void {
    if (this.destroyed) return
    this.dropDetached()

    const shown = new Set<HTMLElement>()
    const breadcrumbs = new Map<Element, boolean>()
    const pages = new Set<string | undefined>()
    for (const block of this.findBlocks()) {
      pages.add(block.entity.uuid?.toLowerCase())
      const isShown = this.syncBlock(block)
      if (isShown) shown.add(block.blockEl)
      if (block.breadcrumb) {
        breadcrumbs.set(block.breadcrumb, isShown && (breadcrumbs.get(block.breadcrumb) ?? true))
      }
    }

    for (const entry of [...this.mounted.values()]) {
      if (!shown.has(entry.blockEl) && entry.detachedAt === null) this.unmount(entry)
    }
    for (const key of this.loaded.keys()) {
      if (!pages.has(key)) this.loaded.delete(key)
    }
    const boxes = new Set<Element>()
    for (const [breadcrumb, allShown] of breadcrumbs) {
      if (allShown && breadcrumb.parentElement) boxes.add(breadcrumb.parentElement)
    }
    this.syncBoxes(boxes)
  }

  /** Draws the titled container on exactly `boxes`, touching only what changes. */
  private syncBoxes(boxes: ReadonlySet<Element>): void {
    const { doc } = this.ctx
    const titleSelector = ':scope > [data-latm-mount="reference-comments-title"]'
    doc.querySelectorAll(`.${REFERENCE_COMMENTS_BOX_CLASS}`).forEach((el) => {
      if (boxes.has(el)) return
      el.classList.remove(REFERENCE_COMMENTS_BOX_CLASS)
      el.querySelector(titleSelector)?.remove()
    })
    for (const el of boxes) {
      el.classList.add(REFERENCE_COMMENTS_BOX_CLASS)
      if (el.querySelector(titleSelector)) continue
      const title = doc.createElement('div')
      title.className = 'latm-ref-comments-title forbid-edit'
      title.setAttribute('data-latm-mount', 'reference-comments-title')
      title.textContent = 'Comments'
      el.prepend(title)
    }
  }

  /** Another graph is open: nothing shown or read so far belongs to it. */
  public resetForGraphChange(): void {
    if (this.detachedTimer) clearTimeout(this.detachedTimer)
    this.detachedTimer = null
    for (const entry of [...this.mounted.values()]) this.unmount(entry)
    this.syncBoxes(new Set())
    // Whatever Logseq moved out of reach of `unmount`.
    const { doc } = this.ctx
    doc
      .querySelectorAll(`.${REFERENCE_COMMENT_CLASS}`)
      .forEach((el) => el.classList.remove(REFERENCE_COMMENT_CLASS))
    doc.querySelectorAll('[data-latm-mount="reference-comment"]').forEach((el) => el.remove())
    this.loaded.clear()
    this.loading.clear()
  }

  public destroy(): void {
    this.resetForGraphChange()
    this.destroyed = true
  }

  /**
   * The blocks that can be comments: on a Task/Project page that has comments, and below another
   * block. One pass in document order, since a group's header precedes its blocks. The header is the
   * group's first link; a title can contain more.
   */
  private *findBlocks(): Generator<ReferenceBlock> {
    const { doc, store } = this.ctx
    for (const root of doc.querySelectorAll<HTMLElement>(ROOT_SELECTOR)) {
      if (root.closest(EXCLUDED_SELECTOR)) continue
      let entity: EntityRecord | null = null
      let groupEl: Element | null = null
      for (const el of root.querySelectorAll<HTMLElement>('a.page-ref[data-ref], .ls-block[blockid]')) {
        // A block's own references can be open inside it: they are a root of their own.
        if (el.closest(ROOT_SELECTOR) !== root) continue
        const isBlock = el.matches('.ls-block')
        const parentBlock = (isBlock ? el.parentElement : el)?.closest('.ls-block')
        const nested = Boolean(parentBlock && root.contains(parentBlock))
        if (!isBlock) {
          // Links in blocks and in breadcrumbs (a parent block's text) are not group headers.
          if (nested || el.closest('.breadcrumb, [data-latm-mount]')) continue
          const itemEl = el.closest('.references-blocks-item')
          if (itemEl && itemEl === groupEl) continue
          groupEl = itemEl
          entity = store.getLiveEntity(el.getAttribute('data-ref') ?? '')
          continue
        }
        if (!entity || (entity.commentCount === 0 && !this.mounted.has(el))) continue
        if (el.closest(EXCLUDED_SELECTOR)) continue
        const breadcrumb = nested ? null : findBreadcrumb(el, root)
        // Top-level blocks, such as every task's properties on its project's page, never are.
        if (!nested && !breadcrumb) continue
        yield { blockEl: el, uuid: el.getAttribute('blockid')!, entity, breadcrumb }
      }
    }
  }

  /** Shows, updates or removes the single line of one block. Returns whether it is shown. */
  private syncBlock({ blockEl, uuid, entity }: ReferenceBlock): boolean {
    const { version } = this.ctx.store
    const containerEl = findBlockContainer(blockEl)
    let entry = this.mounted.get(blockEl)
    const comments = this.getComments(entity)
    if (!containerEl) return false
    if (comments) {
      const comment = comments.find((c) => sameUuid(c.uuid, uuid))
      // Logseq shows another block in this element now: an open edit must not be saved over it.
      if (
        entry &&
        !sameUuid(entry.row.comment.uuid, uuid) &&
        !(comment && isReindexed(entry, entity, comment, comments))
      ) {
        this.unmount(entry)
        entry = undefined
      }
      if (comment) {
        entry ??=
          this.takeDetached(blockEl, entity, comment, comments) ?? this.mount(blockEl, entity, comment)
        entry.entity = entity
        // Pills in the text show other entities, so any store change can concern the row.
        if (entry.drawnVersion !== version || entry.row.comment !== comment) {
          entry.row.update(comment)
          entry.drawnVersion = version
        }
      } else if (!entry?.row.markDeleted()) {
        return false
      }
    }
    // Comments that are being read again: what is on screen stays.
    if (!entry) return false

    if (entry.mountEl.parentElement !== containerEl) containerEl.appendChild(entry.mountEl)
    containerEl.classList.add(REFERENCE_COMMENT_CLASS)
    // Logseq can still open its own editor here (e.g. with the arrow keys): the caret is in it then.
    const nativeEditor = containerEl.querySelector(':scope > .editor-wrapper')
    entry.mountEl.hidden = Boolean(nativeEditor) && !entry.row.isOpen()
    if (nativeEditor && !entry.mountEl.hidden) this.closeNativeEditor(nativeEditor, entry)
    return true
  }

  /** Closes Logseq's editor in a block whose comment is already being edited here. */
  private closeNativeEditor(editor: Element, entry: MountedComment): void {
    if (this.closedEditors.has(editor)) return
    this.closedEditors.add(editor)
    logseq.Editor.exitEditingMode(false)
      .then(() => {
        const active = this.ctx.doc.activeElement
        if (!active || active === this.ctx.doc.body || editor.contains(active)) focusEdit(entry)
      })
      .catch((err: unknown) => {
        console.error('[logseq-advanced-task-manager] could not close the editor of a comment:', err)
      })
  }

  /** The comments of `entity`'s page, or `null` while they are being read. */
  private getComments(entity: EntityRecord): readonly CommentRecord[] | null {
    const { store } = this.ctx
    const key = entity.uuid?.toLowerCase()
    if (!key) return null
    const cached = store.getCachedComments(entity)
    if (cached) {
      this.loaded.set(key, { comments: cached, revision: store.commentsRevision(key) })
      return cached
    }
    const last = this.loaded.get(key)
    const isCurrent =
      last?.failedAt === undefined
        ? last?.revision === store.commentsRevision(key)
        : last.failedAt === store.version
    if (last && isCurrent) return last.comments
    if (this.loading.has(key)) return null

    this.loading.add(key)
    const epoch = store.graphEpoch
    const finish = (read: readonly CommentRecord[]) => {
      if (this.destroyed || epoch !== store.graphEpoch) return
      this.loading.delete(key)
      const revision = store.commentsRevision(key)
      // Other pages read at the same time may already have pushed this one out of the cache.
      const comments = store.getCachedComments(entity) ?? (read.length > 0 ? read : null)
      // None: the read failed or Logseq is still indexing the page. What was known stays until the
      // next store change tries again.
      this.loaded.set(
        key,
        comments
          ? { comments, revision }
          : { comments: last?.comments ?? [], revision, failedAt: store.version }
      )
      this.sync()
    }
    void store
      .loadComments(entity.originalName)
      .catch((err: unknown) => {
        console.error('[logseq-advanced-task-manager] could not load referenced comments:', err)
        return []
      })
      .then(finish)
    return null
  }

  private mount(blockEl: HTMLElement, entity: EntityRecord, comment: CommentRecord): MountedComment {
    const { ctx } = this
    const { store } = ctx
    const mountEl = ctx.doc.createElement('div')
    mountEl.className = 'latm-comment-thread latm-ref-comment forbid-edit'
    mountEl.setAttribute('data-latm-mount', 'reference-comment')
    // A click must not open Logseq's editor, nor typing reach its shortcuts.
    stopEvents(mountEl, ['mousedown', 'mouseup', 'click', 'dblclick', 'copy', 'cut', 'paste'])
    stopTypingEvents(mountEl)

    const row = createCommentRow(ctx, comment, {
      singleLine: true,
      pageName: () => {
        const known = entry.entity
        const live = store.getEntityByUuid(known.uuid) ?? store.getLiveEntity(known.originalName)
        // Re-indexed: the same name with a new uuid. Any other page only shares the ticket ID.
        if (!live || !isSamePage(live, known)) throw new Error('This page no longer exists.')
        return live.originalName
      },
      remove: () => this.unmount(entry),
    })
    const entry: MountedComment = {
      blockEl,
      mountEl,
      row,
      entity,
      drawnVersion: store.version,
      detachedAt: null,
    }
    mountEl.appendChild(row.el)
    this.mounted.set(blockEl, entry)
    return entry
  }

  private unmount(entry: MountedComment): void {
    if (this.mounted.get(entry.blockEl) !== entry) return
    this.mounted.delete(entry.blockEl)
    entry.row.destroy()
    entry.mountEl.parentElement?.classList.remove(REFERENCE_COMMENT_CLASS)
    // Logseq may have taken only the row away.
    findBlockContainer(entry.blockEl)?.classList.remove(REFERENCE_COMMENT_CLASS)
    entry.mountEl.remove()
  }

  /** Forgets rows whose block Logseq removed. An open edit is kept a moment, see `takeDetached`. */
  private dropDetached(): void {
    let waiting = false
    for (const entry of [...this.mounted.values()]) {
      if (entry.blockEl.isConnected) {
        entry.detachedAt = null
        continue
      }
      entry.detachedAt ??= Date.now()
      if (!entry.row.isOpen() || Date.now() - entry.detachedAt > DETACHED_EDIT_MS) this.unmount(entry)
      else waiting = true
    }
    // Nothing else may happen on the page until then.
    if (!waiting || this.detachedTimer) return
    this.detachedTimer = setTimeout(() => {
      this.detachedTimer = null
      this.dropDetached()
    }, DETACHED_EDIT_MS + 50)
  }

  /**
   * The open edit of `comment` whose block element Logseq replaced (the references were rendered
   * again), moved to the new element with its text. A re-index also changes the comment's uuid.
   */
  private takeDetached(
    blockEl: HTMLElement,
    entity: EntityRecord,
    comment: CommentRecord,
    comments: readonly CommentRecord[]
  ): MountedComment | undefined {
    const { doc } = this.ctx
    const detached = [...this.mounted.values()].filter((entry) => entry.detachedAt !== null)
    const entry =
      detached.find(({ row }) => sameUuid(row.comment.uuid, comment.uuid)) ??
      detached.find((candidate) => isReindexed(candidate, entity, comment, comments))
    if (!entry) return undefined
    this.mounted.delete(entry.blockEl)
    entry.blockEl = blockEl
    entry.detachedAt = null
    this.mounted.set(blockEl, entry)
    findBlockContainer(blockEl)?.appendChild(entry.mountEl)
    // Removing the element dropped the focus to the page body.
    if (!doc.activeElement || doc.activeElement === doc.body) focusEdit(entry)
    return entry
  }
}

/** The element of a block's own row, without its children. */
function findBlockContainer(blockEl: HTMLElement): HTMLElement | null {
  return blockEl.querySelector<HTMLElement>(':scope > .block-main-container')
}

function focusEdit({ mountEl }: MountedComment): void {
  mountEl.querySelector('textarea')?.focus({ preventScroll: true })
}

/** Whether both records are of one page: a rename keeps its uuid, a re-index its name. */
function isSamePage(a: EntityRecord, b: EntityRecord): boolean {
  return sameUuid(a.uuid, b.uuid) || a.lowerName === b.lowerName
}

/**
 * Whether `comment`, one of `entity`'s `comments`, is the one `entry` shows: a re-index gives it a
 * new uuid but no new text. Comments written by hand can have equal texts and no `created::`, so it
 * must be on the same page and the old uuid must be gone.
 */
function isReindexed(
  { row, entity: page }: MountedComment,
  entity: EntityRecord,
  comment: CommentRecord,
  comments: readonly CommentRecord[]
): boolean {
  const old = row.comment
  return (
    isSamePage(page, entity) &&
    old.createdAt === comment.createdAt &&
    old.body === comment.body &&
    !comments.some((c) => sameUuid(c.uuid, old.uuid))
  )
}

/** The breadcrumb shown above `blockEl`'s list of blocks, if any. */
function findBreadcrumb(blockEl: Element, root: Element): Element | null {
  for (let el = blockEl.parentElement; el && el !== root; el = el.parentElement) {
    const breadcrumb = el.querySelector(':scope > .breadcrumb')
    if (breadcrumb) return breadcrumb
  }
  return null
}
