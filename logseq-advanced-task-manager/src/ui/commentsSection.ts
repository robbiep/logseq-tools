import { readCommentsCollapsed, saveCommentsCollapsed } from '../data/commentsCollapse'
import type { EntityRecord } from '../model/types'
import { createCommentThread, type CommentThread } from './commentThread'
import type { UiContext } from './context'
import { createFoldableSection } from './foldableSection'

export interface CommentsSection {
  /** Brings the count (and, once the graph is known, the saved collapsed state) up to date. */
  update: (entity: EntityRecord) => void
  destroy: () => void
}

/**
 * The collapsible "Comments" section of a Task/Project page (T-21183.4), above Status Change
 * History. Expanded unless the user collapsed it (`data/commentsCollapse.ts`). The thread is
 * created, and so the comments loaded, when the section first shows expanded and it is known whether
 * the user collapsed it; collapsing only hides it, so a half-written comment is still there when it is
 * expanded again.
 */
export function createCommentsSection(
  container: HTMLElement,
  ctx: UiContext,
  initial: EntityRecord
): CommentsSection {
  const { doc, store } = ctx
  let entity = initial
  let collapsed = false
  let thread: CommentThread | null = null
  /** A page can be shown before its graph is known: until then nothing is read or saved. */
  let restored = false
  let toggled = false

  const section = createFoldableSection(doc, {
    title: 'Comments',
    classPrefix: 'latm-comments',
    count: entity.commentCount,
    collapsed,
    onToggle: () => {
      toggled = true
      collapsed = !collapsed
      save()
      draw()
    },
  })
  const body = doc.createElement('div')
  body.className = 'latm-comments-body'
  section.column.appendChild(body)
  /** Shown until the thread is created. */
  const waiting = doc.createElement('div')
  waiting.className = 'latm-comment-status'
  waiting.setAttribute('role', 'status')
  waiting.textContent = 'Loading comments…'
  body.appendChild(waiting)

  const save = () => {
    const graphUrl = store.lastHydratedGraphUrl
    if (graphUrl) saveCommentsCollapsed(doc, graphUrl, entity.ticketId, collapsed)
  }

  const draw = () => {
    section.setCollapsed(collapsed)
    body.hidden = collapsed
    if (collapsed) thread?.closePopovers()
    // A graph Logseq gives no URL for has no saved state to wait for.
    const settled = restored || toggled || store.hasHydratedGraph
    if (collapsed || thread || !settled) return
    thread = createCommentThread(ctx, entity)
    waiting.replaceWith(thread.el)
  }

  const restore = () => {
    const graphUrl = store.lastHydratedGraphUrl
    if (restored || !graphUrl) return
    restored = true
    if (toggled) save()
    else collapsed = readCommentsCollapsed(doc, graphUrl, entity.ticketId)
  }

  restore()
  draw()
  container.appendChild(section.card)

  return {
    update: (next) => {
      entity = next
      section.setCount(entity.commentCount)
      if (restored) return
      restore()
      draw()
    },
    destroy: () => {
      thread?.destroy()
      thread = null
      section.card.remove()
    },
  }
}
