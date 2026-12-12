/**
 * Values of `link` custom properties (U-24): a URL with an optional title, stored in Block 1 as
 * native Logseq Markdown so Logseq renders them as links too:
 *
 * - without a title: the bare URL, `docs:: https://example.com/a`;
 * - with a title: a Markdown link, `docs:: [Design doc](https://example.com/a)`.
 *
 * Lines are hand-editable, so parsing never fails on a non-empty value: text that isn't a link is
 * returned as the `url`, and `getLinkHref` decides whether it may be opened. Only `http(s):` and
 * `mailto:` URLs are ever links; `javascript:`, `data:`, `file:` etc. stay plain text.
 *
 * Pure: no @logseq/libs or DOM.
 */

/** A URL as written in Markdown (possibly not a valid link, see `getLinkHref`) and its title. */
export interface LinkValue {
  url: string
  title: string | null
}

/** `[title](url)`, also `(<url>)` and `(url "tooltip")`; `\[`, `\]` and `\\` escaped in the title. */
const MARKDOWN_LINK_RE = /^\[((?:\\.|[^\\])*?)\]\(\s*<?(\S+?)>?(?:\s+"[^"]*")?\s*\)$/
const AUTOLINK_RE = /^<(\S+)>$/
const SAFE_SCHEME_RE = /^(?:https?|mailto):/i
/** Any other `scheme:`; `host:8080` is a port, not a scheme. */
const OTHER_SCHEME_RE = /^[a-z][a-z0-9+.-]*:(?!\d)/i
const EMAIL_RE = /^[^\s@/:]+@[^\s@/:]+\.[^\s@/:]+$/

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()

/** Reads a raw Block 1 value; `null` only when it is blank. */
export function parseLinkValue(raw: string | null | undefined): LinkValue | null {
  const text = raw?.trim()
  if (!text) return null
  const link = MARKDOWN_LINK_RE.exec(text)
  if (link) return { url: link[2], title: oneLine(link[1].replace(/\\([\\[\]])/g, '$1')) || null }
  return { url: AUTOLINK_RE.exec(text)?.[1] ?? text, title: null }
}

/**
 * `url` with its scheme made explicit (`example.com` → `https://example.com`, `a@b.com` →
 * `mailto:a@b.com`) plus the parsed URL, or `null` when it is not a URL that is safe to open.
 */
function resolveSafeUrl(url: string): { text: string; parsed: URL } | null {
  const input = oneLine(url)
  let text = input
  if (!SAFE_SCHEME_RE.test(input)) {
    if (!input || OTHER_SCHEME_RE.test(input) || /^[/.?#[(]/.test(input)) return null
    text = `${EMAIL_RE.test(input) ? 'mailto:' : 'https://'}${input}`
  }
  let parsed: URL
  try {
    parsed = new URL(text)
  } catch {
    return null
  }
  if (!SAFE_SCHEME_RE.test(parsed.protocol)) return null
  if (parsed.protocol === 'mailto:') return parsed.pathname ? { text, parsed } : null
  // A guessed `https://` needs something that looks like a host, so plain words are refused.
  if (text !== input && !parsed.hostname.includes('.') && parsed.hostname !== 'localhost') return null
  return { text, parsed }
}

/** The `href` to open for `url`, or `null` when it must not be rendered as a link. */
export function getLinkHref(url: string): string | null {
  return resolveSafeUrl(url)?.parsed.href ?? null
}

/** The Block 1 Markdown of a link, or `null` when its URL is blank, malformed or unsafe. */
export function formatLinkMarkdown(link: LinkValue): string | null {
  const url = resolveSafeUrl(link.url)
    // Spaces end a Markdown URL; `[[ ]]` would make Logseq index a page reference.
    ?.text.replace(/\s/g, '%20')
    .replace(/[<>]/g, encodeURIComponent)
    .replace(/\[\[/g, '%5B%5B')
    .replace(/\]\]/g, '%5D%5D')
  if (!url) return null
  const title = oneLine(link.title ?? '')
  if (!title) return url
  // Parentheses in the URL could close the link early.
  const target = url.replace(/\(/g, '%28').replace(/\)/g, '%29')
  return `[${title.replace(/[\\[\]]/g, '\\$&')}](${target})`
}

/** The full text of a link, as filtered and sorted by: its title, else its URL. */
export function linkDisplayText(link: LinkValue): string {
  return link.title ?? link.url
}

/** The text its header pill shows (before truncation): a URL drops `http(s)://` and `www.`. */
export function linkPillText(link: LinkValue): string {
  return link.title ?? link.url.replace(/^https?:\/\/(?:www\.)?(?=.)/i, '')
}
