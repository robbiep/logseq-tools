/**
 * Comment bodies as a small syntax tree (T-21183.2; pure, no @logseq/libs or DOM), rendered by
 * `ui/commentBody.ts`.
 *
 * Supported, following Logseq OG where it differs from CommonMark:
 * - blocks: fenced code (fence rules shared with `model/comments.ts`), `>` quotes (a quote runs to
 *   the next blank line, so lines after it belong to it), paragraphs whose line breaks are kept;
 * - inline: `**bold**` / `__bold__`, `*italic*` / `_italic_`, `~~strikethrough~~`,
 *   `==highlight==`, `` `code` ``, backslash escapes;
 * - links: `[[Page]]`, `[label]([[Page]])`, `#tag`, `#[[Multi Word Tag]]`, `((block-uuid))`,
 *   `[label](((block-uuid)))`, `[label](url)`, `<url>` and bare URLs.
 *
 * Anything else, including HTML, headings and list markers, stays text as typed. A URL becomes a
 * link only with an explicit `http:`, `https:` or `mailto:` scheme; other link targets
 * (`javascript:`, `data:`, relative paths) leave their Markdown source as text, so the reader
 * sees where it pointed.
 *
 * Bodies can come from other people through a shared graph, so parsing never fails, takes about
 * linear time, and limits how deep nodes nest (`MAX_OPEN_DELIMITERS`, `MAX_QUOTE_DEPTH`).
 */
import { findCodeFences, parseCommentContent } from './comments'
import { getLinkHref } from './linkValue'
import { formatPageDisplayName } from './naming'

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
const BARE_URL_RE = /(?:https?:\/\/|mailto:(?=[^\s@]{1,256}@))[^\s<>"`]+/iy
const AUTOLINK_RE = /<([a-z]+:[^\s<>]+)>/iy
/** `(target)` or `(<target>)`, with an optional `"title"`, without the outer parentheses. */
const LINK_TARGET_RE = /^\s*<?([^\s<>]+)>?(?:\s+(?:"[^"]*"|'[^']*'))?\s*$/
const BLOCK_REF_RE = /\(\(([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\)\)/iy
const TAG_RE = /#([^\s#,;!?"'`()[\]{}<>*~=|^\\]+)/y
/** Before `#`: part of a word, URL path or HTML entity, so not a tag. */
const NO_TAG_AFTER_RE = /[a-z0-9&/#]/i
const ESCAPABLE_RE = /[!-/:-@[-`{-~]/
const PUNCTUATION_RE = /[\p{P}\p{S}]/u

/** Parses a comment's body (`CommentRecord.body`). */
export function parseCommentMarkdown(body: string): CommentMarkdownBlock[] {
  return parseBlocks(body.split(/\r\n?|\n/), 0)
}

function parseBlocks(lines: readonly string[], quoteDepth: number): CommentMarkdownBlock[] {
  const blocks: CommentMarkdownBlock[] = []
  const fenceEnds = new Map(findCodeFences(lines).map(({ open, close }) => [open, close]))
  let paragraph: string[] = []
  const endParagraph = () => {
    if (paragraph.length > 0) {
      blocks.push({ type: 'paragraph', children: parseInline(paragraph.join('\n'), true) })
    }
    paragraph = []
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const fenceEnd = fenceEnds.get(i)
    if (fenceEnd !== undefined) {
      endParagraph()
      // Code in an indented fence is indented with it.
      const indent = /^\s*/.exec(line)![0].length
      const code = lines
        .slice(i + 1, fenceEnd)
        .map((codeLine) => codeLine.slice(Math.min(indent, codeLine.length - codeLine.trimStart().length)))
      blocks.push({ type: 'code-block', code: code.join('\n') })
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

function pairBrackets(text: string): BracketPairs {
  const pairs: BracketPairs = { wiki: new Map(), square: new Map(), round: new Map() }
  let wiki: number[] = []
  let square: number[] = []
  let round: number[] = []
  // Where the last `[[` / `]]` ends, so `[[[` holds one of them, not two.
  let wikiTokenEnd = 0
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (char === '\n') {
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
          if (open !== undefined) pairs.wiki.set(open, i + 2)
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
  return pairs
}

/** Parses one paragraph, or with `links: false` a link's label, which can't hold other links. */
function parseInline(text: string, links: boolean): CommentInline[] {
  const pairs = links ? pairBrackets(text) : null
  const items: Item[] = []
  /** Delimiters in `items` that may still open a range, by index. */
  let openers: number[] = []
  /** Backtick run lengths with no closing run on the line ending at the stored position. */
  const unclosedCode = new Map<number, number>()
  let plain = ''
  let i = 0

  const push = (item: Item, end: number) => {
    if (plain) items.push({ type: 'text', text: plain })
    plain = ''
    items.push(item)
    i = end
  }
  const pushText = (end: number) => {
    plain += text.slice(i, end)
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

  const readCodeSpan = (): void => {
    let ticks = 1
    while (text[i + ticks] === '`') ticks++
    const lineEnd = lineEndAt(text, i)
    if (unclosedCode.get(ticks) !== lineEnd) {
      for (let at = i + ticks; at < lineEnd; at++) {
        if (text[at] !== '`') continue
        let run = 1
        while (text[at + run] === '`') run++
        if (run === ticks) {
          const code = text.slice(i + ticks, at)
          // One space on each side separates code that itself starts or ends with a backtick.
          const padded = code.startsWith(' ') && code.endsWith(' ') && code.trim() !== ''
          push({ type: 'code', code: padded ? code.slice(1, -1) : code }, at + ticks)
          return
        }
        at += run - 1
      }
      unclosedCode.set(ticks, lineEnd)
    }
    pushText(i + ticks)
  }

  const readPage = (at: number, end: number, isTag: boolean, label: string | null, tokenEnd = end): boolean => {
    const name = text.slice(at + 2, end - 2).trim()
    if (!name) return false
    push({ type: 'page', name, isTag, label: parseLabel(label) }, tokenEnd)
    return true
  }

  /** `[label](target)`. */
  const readLabelledLink = ({ wiki, square, round }: BracketPairs): boolean => {
    const labelEnd = square.get(i)
    if (labelEnd === undefined || text[labelEnd + 1] !== '(') return false
    const label = text.slice(i + 1, labelEnd)
    const targetAt = labelEnd + 2

    const pageEnd = wiki.get(targetAt)
    if (pageEnd !== undefined && text[pageEnd] === ')') {
      return readPage(targetAt, pageEnd, false, label, pageEnd + 1)
    }
    const ref = matchAt(BLOCK_REF_RE, text, targetAt)
    if (ref && text[targetAt + ref[0].length] === ')') {
      push(
        { type: 'block-ref', uuid: ref[1].toLowerCase(), label: parseLabel(label) },
        targetAt + ref[0].length + 1
      )
      return true
    }

    const targetEnd = round.get(labelEnd + 1)
    if (targetEnd === undefined || targetEnd - targetAt > MAX_LINK_TARGET_LENGTH) return false
    const target = LINK_TARGET_RE.exec(text.slice(targetAt, targetEnd))?.[1]
    if (!target) return false
    const href = safeHref(target)
    if (href) {
      push({ type: 'url', href, children: parseLabel(label) ?? [{ type: 'text', text: target }] }, targetEnd + 1)
    } else {
      pushText(targetEnd + 1)
    }
    return true
  }

  const readBareUrl = (): boolean => {
    if (i > 0 && /[a-z0-9]/i.test(text[i - 1])) return false
    const match = matchAt(BARE_URL_RE, text, i)
    if (!match) return false
    const matchEnd = i + match[0].length
    // A closing bracket is part of the URL only when its opening one is.
    const unclosed: Record<string, number> = { ')': 0, ']': 0 }
    let end = i
    for (; end < matchEnd; end++) {
      const char = text[end]
      if (char === '(') unclosed[')']++
      else if (char === '[') unclosed[']']++
      else if ((char === ')' || char === ']') && --unclosed[char] < 0) break
    }
    end = trimTokenEnd(i, end, `.,;:!?'`)
    const url = text.slice(i, end)
    const href = safeHref(url)
    if (href) push({ type: 'url', href, children: [{ type: 'text', text: url }] }, end)
    else pushText(end)
    return true
  }

  const readTag = ({ wiki }: BracketPairs): boolean => {
    if (i > 0 && NO_TAG_AFTER_RE.test(text[i - 1])) return false
    const pageEnd = wiki.get(i + 1)
    if (pageEnd !== undefined) return readPage(i + 1, pageEnd, true, null)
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
      if (pageEnd !== undefined && readPage(i, pageEnd, false, null)) return true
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
    return /[hm]/i.test(char) && readBareUrl()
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
      items.push({ type: rangeStyle(char, used), children })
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
      plain += text[i + 1]
      i += 2
    } else if (char === '`') {
      readCodeSpan()
    } else if (char === '*' || char === '_' || char === '~' || char === '=') {
      readDelimiter()
    } else if (!pairs || !readLink(pairs)) {
      pushText(i + 1)
    }
  }
  if (plain) items.push({ type: 'text', text: plain })
  return toInlines(items)
}

function parseLabel(label: string | null): CommentInline[] | null {
  return label?.trim() ? parseInline(label.trim(), false) : null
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

/** Unlike `getLinkHref`, never guesses a scheme: `[a](notes.md)` is not `https://notes.md`. */
function safeHref(url: string): string | null {
  return EXPLICIT_SAFE_SCHEME_RE.test(url) ? getLinkHref(url) : null
}

/**
 * One line of plain text standing for a referenced block: its first line without Markdown
 * syntax or properties. Empty when the block has no text.
 */
export function blockRefPreview(content: string): string {
  let block: CommentMarkdownBlock | undefined = parseCommentMarkdown(
    parseCommentContent(content).body.replace(/^#{1,6}\s+/, '')
  )[0]
  while (block?.type === 'quote') block = block.children[0]
  if (!block) return ''
  if (block.type === 'code-block') return block.code.trim().split('\n')[0]
  const lineEnd = block.children.findIndex((inline) => inline.type === 'break')
  return inlineText(lineEnd === -1 ? block.children : block.children.slice(0, lineEnd)).trim()
}

function inlineText(inlines: readonly CommentInline[]): string {
  return inlines
    .map((inline) => {
      switch (inline.type) {
        case 'text':
          return inline.text
        case 'break':
          return ' '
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
