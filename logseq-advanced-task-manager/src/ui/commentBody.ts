/**
 * Renders a comment's Markdown body (T-21183.2) from the tree `model/commentMarkdown.ts` parses.
 *
 * Bodies are untrusted (shared graphs): every element comes from the fixed set below and every
 * piece of the body is set as text or as a `title`, never as HTML. The only `href`s are the
 * parser's allowlisted URLs.
 *
 * `InlinePillsManager` skips plugin UI, so Task/Project links are drawn as pills here. The body
 * doesn't watch the store: whoever shows it calls `refreshCommentBodyPills` on store changes.
 */
import {
  blockRefPreview,
  parseCommentMarkdown,
  type CommentInline,
  type CommentInlineStyle,
  type CommentMarkdownBlock,
} from '../model/commentMarkdown'
import { parseEntityPageName } from '../model/naming'
import type { EntityRecord } from '../model/types'
import { reportFailure, showFailureToast } from '../reportFailure'
import type { UiContext } from './context'
import { entityPillRenderKey, renderEntityPillContent } from './entityPill'

const STYLE_TAGS: Record<CommentInlineStyle, string> = {
  bold: 'strong',
  italic: 'em',
  strikethrough: 'del',
  highlight: 'mark',
}

/** What each pill was drawn from, so a refresh can tell whether it changed. */
const pillStates = new WeakMap<HTMLElement, { pageName: string; renderKey: string }>()

/**
 * With `singleLine`, paragraphs, quotes and code blocks follow each other as inline content, with
 * spaces for the line breaks, and the whole text is the tooltip: the line may be cut short.
 */
export function renderCommentBody(
  ctx: UiContext,
  body: string,
  opts: { singleLine?: boolean } = {}
): HTMLElement {
  const root = ctx.doc.createElement('div')
  root.className = 'latm-comment-body'
  const blocks = parseCommentMarkdown(body)
  if (opts.singleLine) {
    root.append(...renderBlocksInline(ctx, blocks))
    root.querySelectorAll('br').forEach((br) => br.replaceWith(' '))
    root.title = body
  } else {
    root.append(...blocks.map((block) => renderBlock(ctx, block)))
  }
  return root
}

function renderBlocksInline(ctx: UiContext, blocks: readonly CommentMarkdownBlock[]): Node[] {
  const { doc } = ctx
  return blocks.flatMap((block, i) => {
    const nodes: Node[] = i > 0 ? [doc.createTextNode(' ')] : []
    if (block.type === 'paragraph') return [...nodes, ...renderInlines(ctx, block.children)]
    const el = doc.createElement(block.type === 'quote' ? 'q' : 'code')
    if (block.type === 'quote') el.append(...renderBlocksInline(ctx, block.children))
    else el.textContent = block.code.replace(/\s+/g, ' ').trim()
    return [...nodes, el]
  })
}

/**
 * Redraws the Task/Project pills in `root` whose entity changed (status, title, status settings).
 * Everything else, including unchanged pills, keeps its elements.
 */
export function refreshCommentBodyPills(ctx: UiContext, root: HTMLElement): void {
  root.querySelectorAll<HTMLSpanElement>('[data-latm-comment-pill]').forEach((pill) => {
    const state = pillStates.get(pill)
    if (state) drawEntityPill(ctx, pill, state.pageName)
  })
}

function renderBlock(ctx: UiContext, block: CommentMarkdownBlock): HTMLElement {
  const { doc } = ctx
  switch (block.type) {
    case 'code-block': {
      const pre = doc.createElement('pre')
      pre.className = 'latm-comment-code-block'
      const code = doc.createElement('code')
      code.textContent = block.code
      pre.appendChild(code)
      return pre
    }
    case 'quote': {
      const quote = doc.createElement('blockquote')
      quote.className = 'latm-comment-quote'
      quote.append(...block.children.map((child) => renderBlock(ctx, child)))
      return quote
    }
    case 'paragraph': {
      const paragraph = doc.createElement('p')
      paragraph.append(...renderInlines(ctx, block.children))
      return paragraph
    }
  }
}

function renderInlines(ctx: UiContext, inlines: readonly CommentInline[]): Node[] {
  return inlines.map((inline) => renderInline(ctx, inline))
}

function renderInline(ctx: UiContext, inline: CommentInline): Node {
  const { doc } = ctx
  switch (inline.type) {
    case 'text':
      return doc.createTextNode(inline.text)
    case 'break':
      return doc.createElement('br')
    case 'code': {
      const code = doc.createElement('code')
      code.textContent = inline.code
      return code
    }
    case 'page':
      return renderPageLink(ctx, inline)
    case 'block-ref':
      return renderBlockRef(ctx, inline)
    case 'url': {
      // Opened by the host like Logseq's own external links (Electron: in the default browser).
      const a = doc.createElement('a')
      a.className = 'latm-comment-link forbid-edit'
      a.href = inline.href
      a.target = '_blank'
      a.rel = 'noopener noreferrer'
      a.title = inline.href
      a.append(...renderInlines(ctx, inline.children))
      a.addEventListener('mousedown', (e) => e.stopPropagation())
      a.addEventListener('click', (e) => e.stopPropagation())
      return a
    }
    default: {
      const el = doc.createElement(STYLE_TAGS[inline.type])
      el.append(...renderInlines(ctx, inline.children))
      return el
    }
  }
}

function renderPageLink(ctx: UiContext, link: Extract<CommentInline, { type: 'page' }>): HTMLElement {
  if (parseEntityPageName(link.name)) {
    // Like Logseq notes with inline pills, `[label]([[Tasks/(T-1) ...]])` shows the pill, not the label.
    const pill = ctx.doc.createElement('span')
    pill.className = 'latm-pill forbid-edit'
    pill.setAttribute('data-latm-comment-pill', '')
    drawEntityPill(ctx, pill, link.name)
    return pill
  }
  const a = ctx.doc.createElement('a')
  a.className = 'latm-comment-link forbid-edit'
  a.title = `Open [[${link.name}]] (Shift+Click for right sidebar)`
  if (link.label) a.append(...renderInlines(ctx, link.label))
  else a.textContent = link.isTag ? `#${link.name}` : link.name
  makeInternalLink(a, (shiftKey) => ctx.openPage(link.name, shiftKey))
  return a
}

/** Draws `pill` for the entity `pageName` stands for now, unless it already shows just that. */
function drawEntityPill(ctx: UiContext, pill: HTMLSpanElement, pageName: string): void {
  const { store } = ctx
  const parsed = parseEntityPageName(pageName)
  if (!parsed) return
  // Resolves names from before a rename; links in comments may keep the old one.
  const entity = store.getLiveEntity(pageName)
  const renderKey = entityPillRenderKey(entity, parsed, store.settings, Boolean(ctx.renameEntity))
  if (pillStates.get(pill)?.renderKey === renderKey) return
  pillStates.set(pill, { pageName, renderKey })

  // A popover can stay open across a rename: act on the entity as cached then. Never on another
  // page that holds the same ticket ID, which `getLiveEntity` finds once this one is gone.
  const current = (rendered: EntityRecord) => store.getSamePageEntity(rendered) ?? rendered
  const { renameEntity } = ctx
  renderEntityPillContent(pill, {
    doc: ctx.doc,
    entity,
    fallback: parsed,
    getSettings: () => store.settings,
    onUpdateStatus: (rendered, status) => {
      const { entityType, originalName } = current(rendered)
      reportFailure(
        ctx,
        entityType === 'task'
          ? ctx.mutations.updateTaskFields(originalName, { status })
          : ctx.mutations.updateProjectFields(originalName, { status })
      )
    },
    onRename: renameEntity && ((rendered, title) => renameEntity(current(rendered), title)),
    // The rename rewrites the link in this comment, which redraws it and closes the popover.
    onRenameFailedAfterClose: (err) => showFailureToast(ctx, err, `Could not rename ${parsed.ticketId}`),
    searchPages: ctx.searchPages,
    onOpenPage: (name, shiftKey) => ctx.openPage(store.resolveEntityPageName(name), shiftKey),
  })
}

/**
 * Shows the reference as typed until its block is found, then as a link with the block's text.
 * Stays plain text when the block is missing or can't be read, so a click can't make Logseq
 * create a page for it.
 */
function renderBlockRef(ctx: UiContext, ref: Extract<CommentInline, { type: 'block-ref' }>): HTMLElement {
  const { doc, store, openBlock } = ctx
  const el = doc.createElement('span')
  el.className = 'latm-comment-block-ref'
  if (ref.label) el.append(...renderInlines(ctx, ref.label))
  else el.textContent = `((${ref.uuid}))`

  const showPlain = (reason: string) => {
    el.classList.add('latm-comment-block-ref-missing')
    el.title = reason
  }
  const showBlock = (content: string | null) => {
    if (content === null) {
      showPlain('Block not found')
      return
    }
    const preview = blockRefPreview(content) || 'Empty block'
    if (!ref.label) el.textContent = preview
    el.title = preview
    if (!openBlock) return
    el.classList.add('forbid-edit')
    el.title += '\nClick to open the block (Shift+Click for right sidebar)'
    makeInternalLink(el, (shiftKey) => openBlock(ref.uuid, shiftKey))
  }
  const showFailed = () => showPlain('Could not load this block')
  if (!ctx.getBlockContent) {
    showFailed()
    return el
  }
  // An answer that comes after a graph switch is about the wrong graph.
  const epoch = store.graphEpoch
  const ifCurrent = (draw: () => void) => {
    if (store.graphEpoch === epoch) draw()
  }
  ctx
    .getBlockContent(ref.uuid)
    .then((content) => ifCurrent(() => showBlock(content)))
    .catch(() => ifCurrent(showFailed))
  return el
}

/** Makes `el` a link opened by click or Enter. No `href`: the host has nothing to navigate to. */
function makeInternalLink(el: HTMLElement, open: (shiftKey: boolean) => void): void {
  el.setAttribute('role', 'link')
  el.tabIndex = 0
  const onOpen = (e: MouseEvent | KeyboardEvent) => {
    e.preventDefault()
    e.stopPropagation()
    open(e.shiftKey)
  }
  el.addEventListener('mousedown', (e) => {
    // Shift+Click would otherwise extend the host's text selection.
    e.preventDefault()
    e.stopPropagation()
  })
  el.addEventListener('click', onOpen)
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') onOpen(e)
  })
}
