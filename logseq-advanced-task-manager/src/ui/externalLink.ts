/**
 * The `<a>` of every external URL the plugin renders (comments, `link` and `text` custom
 * properties). It is opened by the host like Logseq's own external links (Electron: in the default
 * browser).
 */
import { stopEvents } from './popoverPosition'

export interface ExternalLinkOptions {
  /** A URL already checked as safe to open (`getLinkHref`, or an `href` from the comment parser). */
  href: string
  className: string
  /** Text, or already rendered nodes. */
  content: string | Node[]
  /** Tooltip (default: `href`). */
  title?: string
}

export function createExternalLink(doc: Document, opts: ExternalLinkOptions): HTMLAnchorElement {
  const a = doc.createElement('a')
  a.className = `${opts.className} forbid-edit`
  a.href = opts.href
  a.target = '_blank'
  a.rel = 'noopener noreferrer'
  a.title = opts.title ?? opts.href
  a.append(...(typeof opts.content === 'string' ? [opts.content] : opts.content))
  // Handlers around it would cancel the navigation, open an editor or start a block edit.
  stopEvents(a, ['mousedown', 'click'])
  return a
}
