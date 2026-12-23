/**
 * Comment bodies as a small syntax tree (T-21183.2; pure, no @logseq/libs or DOM), rendered by
 * `ui/commentBody.ts`.
 *
 * Supported, following Logseq OG where it differs from CommonMark:
 * - blocks: fenced code (fence rules shared with `model/comments.ts`; text on a fence line other
 *   than a language is kept as prose, see `fenceLineText`), `>` quotes (a quote runs to
 *   the next blank line, so lines after it belong to it), paragraphs whose line breaks are kept;
 * - inline: `**bold**` / `__bold__`, `*italic*` / `_italic_`, `~~strikethrough~~`,
 *   `==highlight==`, `` `code` ``, backslash escapes;
 * - links: `[[Page]]`, `[label]([[Page]])`, `#tag`, `#[[Multi Word Tag]]`, `((block-uuid))`,
 *   `[label](((block-uuid)))`, `[label](url)`, `<url>` and bare URLs.
 *
 * Anything else, including HTML, headings and list markers, stays text as typed. A URL becomes a
 * link only with an explicit `http:`, `https:` or `mailto:` scheme, or when it starts with `www.`
 * (opened as `https://`, shown as typed; not in `<url>`). Backslashes in a bare URL are part of it:
 * unescaping `https://a.dev\@evil.dev` would change its host. Other link targets (`javascript:`,
 * `data:`, relative paths, `google.com`) leave their Markdown source as text, so the reader sees
 * where it pointed.
 *
 * `parseTextUrls` finds the URLs of a plain text value (`text` custom properties) by the same rules,
 * leaving all other syntax as typed.
 *
 * Bodies can come from other people through a shared graph, so parsing never fails, takes about
 * linear time, and limits how deep nodes nest (`MAX_OPEN_DELIMITERS`, `MAX_QUOTE_DEPTH`).
 */
import { findCodeFences, parseCommentContent } from './comments'
import { getLinkHref } from './linkValue'
import { formatPageDisplayName, wikiLinkEnd } from './naming'

export type CommentInlineStyle = 'bold' | 'italic' | 'strikethrough' | 'highlight'

export type CommentInline =
  | { type: 'text'; text: string }
  | { type: 'break' }
  | { type: 'code'; code: string }
  | { type: CommentInlineStyle; children: CommentInline[] }
  /** A `[[Page]]` link or tag. `label` is only set for `[label]([[Page]])`. */
  | { type: 'page'; name: string; isTag: boolean; label: CommentInline[] | null }
  | { type: 'block-ref'; uuid: string; label: CommentInline[] | null }
  /** `href` is a normalized URL that is safe to open. */
  | { type: 'url'; href: string; children: CommentInline[] }

export type CommentMarkdownBlock =
  | { type: 'paragraph'; children: CommentInline[] }
  | { type: 'code-block'; code: string }
  | { type: 'quote'; children: CommentMarkdownBlock[] }

/** Unclosed emphasis markers remembered at once; further ones are text. */
const MAX_OPEN_DELIMITERS = 100
const MAX_QUOTE_DEPTH = 10
const MAX_LINK_TARGET_LENGTH = 4096

const QUOTE_PREFIX_RE = /^\s*>\s?/
const EXPLICIT_SAFE_SCHEME_RE = /^(?:https?|mailto):/i
const BARE_URL_START_RE = /(?:https?:\/\/|mailto:(?=[^\s@]{1,256}@))/iy
/** What may be the host and port of a bare `www.` URL; `WWW_URL_RE` decides. */
const BARE_WWW_HOST_RE = /www\.[\p{L}\p{M}\p{N}._-]*(?::\d+)?/iuy
/**
 * `www.` and at least two more host labels (`www.foo` has no domain). Only a port, path, query or
 * fragment may follow: in `www.google.com@evil.dev` the host would be `evil.dev`.
 */
const WWW_URL_RE =
  /^www\.(?:(?!-)[\p{L}\p{M}\p{N}_-]+(?<!-)\.)+(?!-)[\p{L}\p{M}\p{N}-]+(?<!-)\.?(?::\d+)?(?=[/?#]|$)/iu
/** After the host and port: more of a word, host or port, or user info, so not a URL at all. */
const WWW_HOST_GOES_ON_RE = /[\\@]|[.:_-]?[\p{L}\p{M}\p{N}]/uy
const WORD_CHAR_RE = /[\p{L}\p{M}\p{N}]/u
/** Besides a word, before `www.`: a host, path, scheme, query or `<url>`, so not a URL of its own. */
const NO_WWW_AFTER = '_.-/\\@:#&=%+$<'
/** Besides a word, before `#`: a URL path or HTML entity, so not a tag. */
const NO_TAG_AFTER = '&/#'
const BARE_URL_END_RE = /[\s<>"`]/
const AUTOLINK_RE = /<([a-z]+:[^\s<>]+)>/iy
/** `(target)` or `(<target>)`, with an optional `"title"`, without the outer parentheses. */
const LINK_TARGET_RE = /^\s*(?:<([^\s<>]+)>|([^\s<>]+))(?:\s+(?:"[^"]*"|'[^']*'))?\s*$/
const BLOCK_REF_RE = /\(\(([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\)\)/iy
const TAG_RE = /#([^\s#,;!?"'`()[\]{}<>*~=|^\\]+)/y
const ESCAPABLE_RE = /[!-/:-@[-`{-~]/
const ESCAPE_RE = /\\([!-/:-@[-`{-~])/g
const PUNCTUATION_RE = /[\p{P}\p{S}]/u

/** Parses a comment's body (`CommentRecord.body`). */
export function parseCommentMarkdown(body: string): CommentMarkdownBlock[] {
  return parseBlocks(body.split(/\r\n?|\n/), 0)
}

/** A part of a plain text value; `href` is a normalized URL that is safe to open, else `null`. */
export interface TextUrlSegment {
  text: string
  href: string | null
}

/**
 * Splits a plain text value into its URLs and the text around them. URLs are the ones a comment
 * would link (so none in code, page names or tags); everything else stays exactly as typed. A
 * `[label](url)` shows its label as plain text and a `<url>` loses its angle brackets.
 */
export function parseTextUrls(value: string): TextUrlSegment[] {
  return parseInline(value, 'urls').map((inline) => ({
    text: inlineText([inline]),
    href: inline.type === 'url' ? inline.href : null,
  }))
}

function parseBlocks(lines: readonly string[], quoteDepth: number): CommentMarkdownBlock[] {
  const blocks: CommentMarkdownBlock[] = []
  const fenceEnds = new Map(findCodeFences(lines).map(({ open, close }) => [open, close]))
  let paragraph: string[] = []
  const endParagraph = () => {
    if (paragraph.length > 0) {
      blocks.push({ type: 'paragraph', children: parseInline(paragraph.join('\n'), 'full') })
    }
    paragraph = []
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const fenceEnd = fenceEnds.get(i)
    if (fenceEnd !== undefined) {
      const openText = fenceLineText(line, true)
      const closeText = fenceLineText(lines[fenceEnd], false)
      if (openText) paragraph.push(openText)
      // Code in an indented fence is indented with it.
      const indent = /^\s*/.exec(line)![0].length
      const code = lines
        .slice(i + 1, fenceEnd)
        .map((codeLine) => codeLine.slice(Math.min(indent, codeLine.length - codeLine.trimStart().length)))
      // Two lines of ```` ```code``` ```` in a row have nothing between them to show.
      if (code.length > 0 || !(openText || closeText)) {
        endParagraph()
        blocks.push({ type: 'code-block', code: code.join('\n') })
      }
      if (closeText) paragraph.push(closeText)
      i = fenceEnd
    } else if (!line.trim()) {
      endParagraph()
    } else if (quoteDepth < MAX_QUOTE_DEPTH && QUOTE_PREFIX_RE.test(line)) {
      endParagraph()
      const quoted: string[] = []
      for (; i < lines.length && lines[i].trim() && !fenceEnds.has(i); i++) {
        quoted.push(lines[i].replace(QUOTE_PREFIX_RE, ''))
      }
      i--
      blocks.push({ type: 'quote', children: parseBlocks(quoted, quoteDepth + 1) })
    } else {
      paragraph.push(line)
    }
  }
  endParagraph()
  return blocks
}

/**
 * The text on a code fence's delimiter line that must stay visible. Any line starting with a
 * marker is a delimiter for Logseq, also ```` ```npm install``` ```` (kept whole, so it reads as
 * inline code) and ```` ``` see the docs ````. A single word on the opening line is the language.
 */
function fenceLineText(line: string, isOpening: boolean): string {
  const [, marker, rest] = /^\s*(`{3,}|~{3,})(.*)$/.exec(line)!
  if (rest.includes(marker)) return line.trim()
  const text = rest.trim()
  return isOpening && !/\s/.test(text) ? '' : text
}

/** A run of `*`, `_`, `~~` or `==` that may still open a styled range; else it is text. */
interface Delimiter {
  type: 'delimiter'
  char: string
  /** Characters not used by a closed range yet. */
  left: number
  /** Its length as typed. */
  length: number
  canClose: boolean
}

type Item = CommentInline | Delimiter

/** Matching brackets of `text`, each pair on one line: position of the opening → closing one. */
interface BracketPairs {
  /** `[[` → the position after its `]]`; nested links pair up inside their outer one. */
  wiki: Map<number, number>
  square: Map<number, number>
  round: Map<number, number>
}

interface CodeSpan {
  code: string
  end: number
}

/** The inline code of `text` by start position: backtick runs closed by an equal one on the line. */
function findCodeSpans(text: string): Map<number, CodeSpan> {
  const spans = new Map<number, CodeSpan>()
  /** Run lengths with no closing run on the line ending at the stored position. */
  const unclosed = new Map<number, number>()
  const runLength = (at: number) => {
    let length = 1
    while (text[at + length] === '`') length++
    return length
  }
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\\' && ESCAPABLE_RE.test(text[i + 1] ?? '')) {
      i++
      continue
    }
    if (text[i] !== '`') continue
    const ticks = runLength(i)
    const lineEnd = lineEndAt(text, i)
    let close = unclosed.get(ticks) === lineEnd ? lineEnd : i + ticks
    while (close < lineEnd) {
      const run = text[close] === '`' ? runLength(close) : 0
      if (run === ticks) break
      close += run || 1
    }
    if (close < lineEnd) {
      const code = text.slice(i + ticks, close)
      // One space on each side separates code that itself starts or ends with a backtick.
      const padded = code.startsWith(' ') && code.endsWith(' ') && code.trim() !== ''
      spans.set(i, { code: padded ? code.slice(1, -1) : code, end: close + ticks })
      i = close + ticks - 1
    } else {
      unclosed.set(ticks, lineEnd)
      i += ticks - 1
    }
  }
  return spans
}

/** Brackets inside `codeSpans` are code, so they pair with nothing. */
function pairBrackets(text: string, codeSpans: ReadonlyMap<number, CodeSpan>): BracketPairs {
  const pairs: BracketPairs = { wiki: new Map(), square: new Map(), round: new Map() }
  let wiki: number[] = []
  let square: number[] = []
  let round: number[] = []
  // Where the last `[[` / `]]` ends, so `[[[` holds one of them, not two.
  let wikiTokenEnd = 0
  const mayEndInBracket: number[] = []
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    const codeSpan = codeSpans.get(i)
    if (codeSpan) {
      i = codeSpan.end - 1
    } else if (char === '\n') {
      wiki = []
      square = []
      round = []
    } else if (char === '\\') {
      if (text[i + 1] !== '\n') i++
    } else if (char === '(') {
      round.push(i)
    } else if (char === ')') {
      const open = round.pop()
      if (open !== undefined) pairs.round.set(open, i)
    } else if (char === '[' || char === ']') {
      if (i >= wikiTokenEnd && text[i + 1] === char) {
        wikiTokenEnd = i + 2
        if (char === '[') {
          wiki.push(i)
        } else {
          const open = wiki.pop()
          if (open !== undefined) {
            pairs.wiki.set(open, i + 2)
            // Not inside another open bracket: a `]` right after it can be part of its page name.
            if (text[i + 2] === ']' && !(square[0] < open)) mayEndInBracket.push(open)
          }
        }
      }
      if (char === '[') {
        square.push(i)
      } else {
        const open = square.pop()
        if (open !== undefined) pairs.square.set(open, i)
      }
    }
  }
  // Brackets in a page name, a last `]` included, are part of the link (`[[Tasks/(T-1) Fix [v2]]]`).
  for (const open of mayEndInBracket) {
    const end = pairs.wiki.get(open)!
    const full = wikiLinkEnd(text, open)
    if (/^\]+$/.test(text.slice(end, full))) pairs.wiki.set(open, full)
  }
  return pairs
}

/**
 * `full`: all inline syntax. `label`: a link's label, which can't hold other links. `urls`: reads
 * everything like `full`, so the same URLs are found, but yields only `url` and `text` nodes: any
 * other syntax is kept as its source text.
 */
type InlineMode = 'full' | 'label' | 'urls'

function parseInline(text: string, mode: InlineMode): CommentInline[] {
  const urlsOnly = mode === 'urls'
  const codeSpans = findCodeSpans(text)
  const pairs = mode === 'label' ? null : pairBrackets(text, codeSpans)
  const items: Item[] = []
  /** Delimiters in `items` that may still open a range, by index. */
  let openers: number[] = []
  let plain = ''
  let i = 0

  const pushText = (end: number) => {
    plain += text.slice(i, end)
    i = end
  }
  const push = (item: Item, end: number) => {
    if (urlsOnly && item.type !== 'url' && item.type !== 'delimiter') {
      pushText(end)
      return
    }
    if (plain) items.push({ type: 'text', text: plain })
    plain = ''
    items.push(item)
    i = end
  }

  /** `end` moved before trailing characters of `text` that belong to the prose around a token. */
  const trimTokenEnd = (start: number, end: number, punctuation: string): number => {
    for (; end > start; end--) {
      const char = text[end - 1]
      if (punctuation.includes(char)) continue
      // `**https://a.b**`: the markers close the range the token is in.
      const closesRange = openers.some((at) => (items[at] as Delimiter).char === char)
      if (!closesRange) break
    }
    return end
  }

  /** Whether the token at `i` directly follows a word or one of the `others`. */
  const isGluedTo = (others: string): boolean =>
    i > 0 && (WORD_CHAR_RE.test(text[i - 1]) || others.includes(text[i - 1]))

  const readPage = (
    at: number,
    end: number,
    isTag: boolean,
    readLabel: () => CommentInline[] | null = () => null,
    tokenEnd = end
  ): boolean => {
    const name = text.slice(at + 2, end - 2).trim()
    if (!name) return false
    push({ type: 'page', name, isTag, label: readLabel() }, tokenEnd)
    return true
  }

  /** `[label](target)`. */
  const readLabelledLink = ({ wiki, square, round }: BracketPairs): boolean => {
    const labelEnd = square.get(i)
    if (labelEnd === undefined || text[labelEnd + 1] !== '(') return false
    // Read only once the target is valid: labels of failed links can nest.
    const readLabel = () => parseLabel(text.slice(i + 1, labelEnd), urlsOnly)
    const targetAt = labelEnd + 2

    const pageEnd = wiki.get(targetAt)
    if (pageEnd !== undefined && text[pageEnd] === ')') {
      return readPage(targetAt, pageEnd, false, readLabel, pageEnd + 1)
    }
    const ref = matchAt(BLOCK_REF_RE, text, targetAt)
    if (ref && text[targetAt + ref[0].length] === ')') {
      push(
        { type: 'block-ref', uuid: ref[1].toLowerCase(), label: readLabel() },
        targetAt + ref[0].length + 1
      )
      return true
    }

    const targetEnd = round.get(labelEnd + 1)
    if (targetEnd === undefined || targetEnd - targetAt > MAX_LINK_TARGET_LENGTH) return false
    const match = LINK_TARGET_RE.exec(text.slice(targetAt, targetEnd))
    if (!match) return false
    const target = (match[1] ?? match[2]).replace(ESCAPE_RE, '$1')
    const href = safeHref(target)
    if (href) {
      push({ type: 'url', href, children: readLabel() ?? [{ type: 'text', text: target }] }, targetEnd + 1)
    } else {
      pushText(targetEnd + 1)
    }
    return true
  }

  const readBareUrl = (): boolean => {
    if (isGluedTo('')) return false
    const start = matchAt(BARE_URL_START_RE, text, i)
    if (!start) return readBareWwwUrl()
    readBareUrlFrom(i + start[0].length)
    return true
  }

  const readBareWwwUrl = (): boolean => {
    // In `_www.a.dev_` the character before is a marker, not part of a word.
    const afterMarker = !plain && items[items.length - 1]?.type === 'delimiter'
    if (!afterMarker && isGluedTo(NO_WWW_AFTER)) return false
    const host = matchAt(BARE_WWW_HOST_RE, text, i)
    if (!host) return false
    const hostEnd = i + host[0].length
    const end = trimTokenEnd(i, hostEnd, '.-')
    // Checked before reading the path, so a run of invalid hosts is read once.
    const href = matchAt(WWW_HOST_GOES_ON_RE, text, hostEnd) ? null : safeHref(text.slice(i, end))
    if (!href) pushText(end)
    else if (/[/?#]/.test(text[end] ?? '')) readBareUrlFrom(end)
    else pushBareUrl(href, end)
    return true
  }

  const pushBareUrl = (href: string, end: number): void =>
    push({ type: 'url', href, children: [{ type: 'text', text: text.slice(i, end) }] }, end)

  /** Reads the bare URL at `i`, known to reach at least to `end`. */
  const readBareUrlFrom = (end: number): void => {
    // A closing bracket is part of the URL only when its opening one is.
    const unclosed: Record<string, number> = { ')': 0, ']': 0 }
    // Stops where the URL does, so a run of URLs without spaces is read once.
    for (; end < text.length; end++) {
      const char = text[end]
      if (BARE_URL_END_RE.test(char)) break
      if (char === '(') unclosed[')']++
      else if (char === '[') unclosed[']']++
      else if ((char === ')' || char === ']') && --unclosed[char] < 0) break
    }
    end = trimTokenEnd(i, end, `.,;:!?'`)
    const href = safeHref(text.slice(i, end))
    if (href) pushBareUrl(href, end)
    else pushText(end)
  }

  const readTag = ({ wiki }: BracketPairs): boolean => {
    if (isGluedTo(NO_TAG_AFTER)) return false
    const pageEnd = wiki.get(i + 1)
    if (pageEnd !== undefined) return readPage(i + 1, pageEnd, true)
    const match = matchAt(TAG_RE, text, i)
    if (!match) return false
    const end = trimTokenEnd(i + 1, i + match[0].length, '.:')
    if (end === i + 1) return false
    push({ type: 'page', name: text.slice(i + 1, end), isTag: true, label: null }, end)
    return true
  }

  const readLink = (brackets: BracketPairs): boolean => {
    const char = text[i]
    if (char === '[') {
      const pageEnd = brackets.wiki.get(i)
      if (pageEnd !== undefined && readPage(i, pageEnd, false)) return true
      return readLabelledLink(brackets)
    }
    if (char === '#') return readTag(brackets)
    if (char === '(') {
      const ref = matchAt(BLOCK_REF_RE, text, i)
      if (ref) push({ type: 'block-ref', uuid: ref[1].toLowerCase(), label: null }, i + ref[0].length)
      return ref !== null
    }
    if (char === '<') {
      const match = matchAt(AUTOLINK_RE, text, i)
      const href = match && safeHref(match[1])
      if (!match || !href) return false
      push({ type: 'url', href, children: [{ type: 'text', text: match[1] }] }, i + match[0].length)
      return true
    }
    return /[hmw]/i.test(char) && readBareUrl()
  }

  /** CommonMark's delimiter algorithm: closes ranges opened before, then may open one. */
  const readDelimiter = (): void => {
    const char = text[i]
    let length = 1
    while (text[i + length] === char) length++
    const paired = char === '~' || char === '='
    const end = i + length
    if (paired ? length !== 2 : length > 3) {
      pushText(end)
      return
    }
    const { canOpen, canClose } = delimiterRole(char, text[i - 1], text[end])

    let left = length
    while (left > 0 && canClose) {
      let at = openers.length - 1
      for (; at >= 0; at--) {
        const candidate = items[openers[at]] as Delimiter
        if (candidate.char !== char) continue
        // CommonMark's "rule of 3": in `**a*b**` the inner `*` doesn't pair with the last `**`.
        const mismatched =
          (candidate.canClose || canOpen) &&
          (candidate.length + length) % 3 === 0 &&
          length % 3 !== 0
        if (!mismatched) break
      }
      if (at < 0) break
      const opener = items[openers[at]] as Delimiter
      const used = opener.left >= 2 && left >= 2 ? 2 : 1
      if (plain) items.push({ type: 'text', text: plain })
      plain = ''
      const children = toInlines(items.splice(openers[at] + 1))
      opener.left -= used
      left -= used
      openers = openers.slice(0, at + 1)
      if (opener.left === 0) {
        items.pop()
        openers.pop()
      }
      if (urlsOnly) {
        const marker: CommentInline = { type: 'text', text: char.repeat(used) }
        // Not spread into one `push` call: a huge value would overflow the call stack.
        items.push(marker)
        for (const child of children) items.push(child)
        items.push(marker)
      } else {
        items.push({ type: rangeStyle(char, used), children })
      }
    }

    if (left > 0 && canOpen && openers.length < MAX_OPEN_DELIMITERS) {
      push({ type: 'delimiter', char, left, length, canClose }, end)
      openers.push(items.length - 1)
    } else {
      plain += char.repeat(left)
      i = end
    }
  }

  while (i < text.length) {
    const char = text[i]
    if (char === '\n') {
      push({ type: 'break' }, i + 1)
    } else if (char === '\\' && ESCAPABLE_RE.test(text[i + 1] ?? '')) {
      plain += urlsOnly ? text.slice(i, i + 2) : text[i + 1]
      i += 2
    } else if (char === '`') {
      const span = codeSpans.get(i)
      if (span) push({ type: 'code', code: span.code }, span.end)
      else pushText(i + 1)
    } else if (char === '*' || char === '_' || char === '~' || char === '=') {
      readDelimiter()
    } else if (!pairs || !readLink(pairs)) {
      pushText(i + 1)
    }
  }
  if (plain) items.push({ type: 'text', text: plain })
  return toInlines(items)
}

/** A link's label, or with `asText` just its text: escapes resolved, formatting as typed. */
function parseLabel(label: string, asText: boolean): CommentInline[] | null {
  const trimmed = label.trim()
  if (!trimmed) return null
  return asText ? [{ type: 'text', text: trimmed.replace(ESCAPE_RE, '$1') }] : parseInline(trimmed, 'label')
}

/** `items` with leftover delimiters as text and neighboring texts joined. */
function toInlines(items: readonly Item[]): CommentInline[] {
  const inlines: CommentInline[] = []
  for (const item of items) {
    const inline: CommentInline =
      item.type === 'delimiter' ? { type: 'text', text: item.char.repeat(item.left) } : item
    const last = inlines[inlines.length - 1]
    if (inline.type === 'text' && last?.type === 'text') {
      inlines[inlines.length - 1] = { type: 'text', text: last.text + inline.text }
    } else {
      inlines.push(inline)
    }
  }
  return inlines
}

function rangeStyle(char: string, used: number): CommentInlineStyle {
  if (char === '~') return 'strikethrough'
  if (char === '=') return 'highlight'
  return used === 2 ? 'bold' : 'italic'
}

/** Whether a delimiter run between `prev` and `next` may open / close a range (CommonMark). */
function delimiterRole(
  char: string,
  prev: string | undefined,
  next: string | undefined
): { canOpen: boolean; canClose: boolean } {
  const isSpace = (c: string | undefined) => c === undefined || /\s/.test(c)
  const isPunctuation = (c: string | undefined) => c !== undefined && PUNCTUATION_RE.test(c)
  const opens = !isSpace(next) && (!isPunctuation(next) || isSpace(prev) || isPunctuation(prev))
  const closes = !isSpace(prev) && (!isPunctuation(prev) || isSpace(next) || isPunctuation(next))
  if (char !== '_') return { canOpen: opens, canClose: closes }
  // `snake_case_names` stay as they are.
  return {
    canOpen: opens && (!closes || isPunctuation(prev)),
    canClose: closes && (!opens || isPunctuation(next)),
  }
}

function matchAt(stickyRe: RegExp, text: string, at: number): RegExpExecArray | null {
  stickyRe.lastIndex = at
  return stickyRe.exec(text)
}

function lineEndAt(text: string, at: number): number {
  const end = text.indexOf('\n', at)
  return end === -1 ? text.length : end
}

/**
 * Unlike `getLinkHref`, guesses a scheme only for `www.` URLs: `[a](notes.md)` is not
 * `https://notes.md`.
 */
function safeHref(url: string): string | null {
  if (WWW_URL_RE.test(url)) return getLinkHref(`https://${url}`)
  return EXPLICIT_SAFE_SCHEME_RE.test(url) ? getLinkHref(url) : null
}

/**
 * One line of plain text standing for a referenced block: its first line without Markdown
 * syntax or properties. Empty when the block has no text.
 */
export function blockRefPreview(content: string): string {
  // The heading may be in a quote: `> ## Title`.
  let block: CommentMarkdownBlock | undefined = parseCommentMarkdown(
    parseCommentContent(content).body.replace(/^((?:\s*>)*)\s*#{1,6}\s+/, '$1')
  )[0]
  while (block?.type === 'quote') block = block.children[0]
  if (!block) return ''
  if (block.type === 'code-block') return block.code.trim().split('\n')[0]
  return inlineText(block.children).split('\n')[0].trim()
}

function inlineText(inlines: readonly CommentInline[]): string {
  return inlines
    .map((inline) => {
      switch (inline.type) {
        case 'text':
          return inline.text
        case 'break':
          return '\n'
        case 'code':
          return inline.code
        case 'page':
          if (inline.label) return inlineText(inline.label)
          return `${inline.isTag ? '#' : ''}${formatPageDisplayName(inline.name)}`
        case 'block-ref':
          return inline.label ? inlineText(inline.label) : `((${inline.uuid}))`
        default:
          return inlineText(inline.children)
      }
    })
    .join('')
}
