import type { EntityType, ParsedEntityName } from './types'

const TASK_NAME_STRICT_RE = /^Tasks\/\((T-(\d+))\)\s+(.+)$/i
const TASK_NAME_RELAXED_RE = /^Tasks\/\((T-(\d+))\)\s*(.*)$/i
const PROJECT_NAME_STRICT_RE = /^Projects\/\((P-(\d+))\)\s+(.+)$/i
const PROJECT_NAME_RELAXED_RE = /^Projects\/\((P-(\d+))\)\s*(.*)$/i

/** Forbidden filename characters with a readable substitute (one for one, runs are kept). */
const TITLE_CHAR_SUBSTITUTES: Record<string, string> = {
  '"': "'",
  '/': '-',
  '\\': '-',
  '|': '-',
  ':': '-',
  '<': '(',
  '>': ')',
}
const SUBSTITUTED_TITLE_CHARS_RE = /["/\\|:<>]/g
/** As above, minus `/`: inside `[[...]]` it is the namespace separator. */
const SUBSTITUTED_WIKILINK_INNER_CHARS_RE = /["\\|:<>]/g
/** Unsafe characters without a substitute: replaced with a space. `[` / `]` are kept. */
const UNSAFE_TITLE_CHARS_RE = /[?*#\r\n\t]+/g

export interface WikiLinkMatch {
  full: string
  inner: string
  start: number
  end: number
}

/** End of the link opening at `start`, pairing `[[` with `]]` only (single brackets are text), or -1. */
function plainLinkEnd(content: string, start: number): number {
  let depth = 1
  let j = start + 2
  while (j < content.length) {
    if (content[j] === '[' && content[j + 1] === '[') {
      depth++
      j += 2
    } else if (content[j] === ']' && content[j + 1] === ']') {
      j += 2
      if (--depth === 0) return j
    } else {
      j++
    }
  }
  return -1
}

/** Like `plainLinkEnd` on one line, but single `[` / `]` pair up too: `[[Fix [v2]]]`. */
function bracketedLinkEnd(content: string, start: number): number {
  /** Widths of the open brackets: 2 for `[[`, 1 for `[`. */
  const open = [2]
  let j = start + 2
  while (j < content.length && content[j] !== '\n') {
    if (content[j] === '[') {
      const width = content[j + 1] === '[' ? 2 : 1
      open.push(width)
      j += width
    } else if (content[j] === ']') {
      const width = open[open.length - 1]
      if (width === 1 || content[j + 1] === ']') {
        open.pop()
        j += width
        if (open.length === 0) return j
      } else {
        j++
      }
    } else {
      j++
    }
  }
  return -1
}

/**
 * Where the `[[...]]` link opening at `start` ends (after its `]]`), or -1 when it is never closed.
 * Single brackets are part of a page name, a last `]` included (`[[Tasks/(T-1) Fix [v2]]]`), which
 * Logseq OG itself cuts short (see `logseqLinkTargets`). A `]` after the link that pairs with nothing
 * belongs to it when it is a Task/Project link or holds a nested link (`[[Some page [[link]]]]]`),
 * unless `inBrackets`: the link stands inside a still open `[` (`[see [[Alice]]]`).
 */
export function wikiLinkEnd(content: string, start: number, inBrackets = false): number {
  let end = bracketedLinkEnd(content, start)
  if (end < 0) end = plainLinkEnd(content, start)
  if (end < 0 || inBrackets || content[end] !== ']') return end
  const inner = content.slice(start + 2, end - 2)
  if (!inner.includes('[[') && !parseEntityPageName(inner)) return end
  while (content[end] === ']') end++
  return end
}

/**
 * Scan `content` for balanced top-level `[[...]]` wiki-links, supporting nested
 * `[[Page]]` links inside outer page names (e.g. `[[Tasks/(T-42) Call [[Alice]]]]`) and single
 * brackets in page names (`wikiLinkEnd`).
 */
export function findTopLevelWikiLinks(content: string): WikiLinkMatch[] {
  const matches: WikiLinkMatch[] = []
  if (!content) return matches

  /** Single `[` still open on this line. */
  let openBrackets = 0
  let i = 0
  while (i < content.length - 1) {
    const ch = content[i]
    if (ch === '[' && content[i + 1] === '[') {
      const end = wikiLinkEnd(content, i, openBrackets > 0)
      if (end < 0) {
        // Unclosed `[[`: advance past it so later valid links still match
        i += 2
        continue
      }
      matches.push({
        full: content.slice(i, end),
        inner: content.slice(i + 2, end - 2),
        start: i,
        end,
      })
      i = end
      continue
    }
    if (ch === '[') openBrackets++
    else if (ch === ']') openBrackets = Math.max(0, openBrackets - 1)
    else if (ch === '\n') openBrackets = 0
    i++
  }

  return matches
}

/**
 * Every page Logseq OG may link (and index in `:block/refs`) for `[[pageName]]`: `pageName`, plus the
 * names cut off at an earlier `]]`. Its parser ends a link with brackets in the name too soon:
 * `Fix [v2]` links `Fix [v2`, `[v2] Ask [[Alice]]` links `[v2] Ask [[Alice`. A superset, so callers
 * still check the link in the block's content.
 */
export function logseqLinkTargets(pageName: string): string[] {
  const targets = [pageName]
  const text = `${pageName}]]`
  for (let i = text.indexOf(']]'); i >= 0 && i < pageName.length; i = text.indexOf(']]', i + 1)) {
    targets.push(pageName.slice(0, i))
  }
  return targets
}

/** Whether a `[` in `name` is never closed, as in every name Logseq OG cut short inside brackets. */
export function hasUnclosedBracket(name: string): boolean {
  let open = 0
  for (const ch of name) {
    if (ch === '[') open++
    else if (ch === ']' && open > 0) open--
  }
  return open > 0
}

/**
 * `content` with every balanced top-level `[[...]]` link (see `findTopLevelWikiLinks`, so nested
 * `[[Page]]` links inside a title stay part of their outer link) replaced by `replace(match)`.
 * With `includeHash`, a `#` right before a link is part of the replaced range.
 */
export function replaceTopLevelWikiLinks(
  content: string,
  replace: (match: WikiLinkMatch) => string,
  opts: { includeHash?: boolean } = {}
): string {
  const matches = findTopLevelWikiLinks(content)
  if (matches.length === 0) return content
  let out = ''
  let pos = 0
  for (const m of matches) {
    const start = opts.includeHash && m.start > pos && content[m.start - 1] === '#' ? m.start - 1 : m.start
    out += content.slice(pos, start) + replace(m)
    pos = m.end
  }
  return out + content.slice(pos)
}

/**
 * Whether a cached record's page name parses as its own entity type. Graph-wide rewrites (and
 * their counts) skip records that don't (malformed names).
 */
export function hasEntityPageName(entity: { originalName: string; entityType: EntityType }): boolean {
  return parseEntityPageName(entity.originalName)?.entityType === entity.entityType
}

export function parseEntityPageName(pageName: string | undefined | null): ParsedEntityName | null {
  if (!pageName || typeof pageName !== 'string') return null
  const trimmed = pageName.trim()
  if (!trimmed) return null

  const taskMatch = trimmed.match(TASK_NAME_STRICT_RE) ?? trimmed.match(TASK_NAME_RELAXED_RE)
  if (taskMatch) {
    const numericId = Number.parseInt(taskMatch[2], 10)
    if (!Number.isFinite(numericId) || numericId <= 0) return null
    const ticketId = `T-${numericId}`
    const title = (taskMatch[3] ?? '').trim()
    return {
      entityType: 'task',
      ticketId,
      numericId,
      title,
      originalName: trimmed,
      lowerName: trimmed.toLowerCase(),
    }
  }

  const projectMatch = trimmed.match(PROJECT_NAME_STRICT_RE) ?? trimmed.match(PROJECT_NAME_RELAXED_RE)
  if (projectMatch) {
    const numericId = Number.parseInt(projectMatch[2], 10)
    if (!Number.isFinite(numericId) || numericId <= 0) return null
    const ticketId = `P-${numericId}`
    const title = (projectMatch[3] ?? '').trim()
    return {
      entityType: 'project',
      ticketId,
      numericId,
      title,
      originalName: trimmed,
      lowerName: trimmed.toLowerCase(),
    }
  }

  return null
}

export function formatTicketId(entityType: EntityType, numericId: number): string {
  const prefix = entityType === 'task' ? 'T' : 'P'
  return `${prefix}-${Math.max(1, Math.floor(numericId))}`
}

export function formatRenameNotification(
  ticketId: string,
  oldTitle: string,
  newTitle: string
): string {
  return `Renamed ${ticketId} from "${oldTitle}" to "${newTitle}"`
}

export function formatEntityPageName(
  entityType: EntityType,
  numericId: number,
  title: string
): string {
  const ns = entityType === 'task' ? 'Tasks' : 'Projects'
  const ticketId = formatTicketId(entityType, numericId)
  const cleanTitle = title.trim()
  return cleanTitle ? `${ns}/(${ticketId}) ${cleanTitle}` : `${ns}/(${ticketId})`
}

/**
 * How a linked page name is shown (U-59), like a Task's Project property: a Task/Project page
 * (`Tasks/(T-1) Ship` / `Projects/(P-3) Alpha`) as its ticket ID and title without the namespace
 * or parentheses (`T-1 Ship`, just `T-1` when untitled); any other page name as given.
 */
export function formatPageDisplayName(pageName: string): string {
  const parsed = parseEntityPageName(pageName)
  if (!parsed) return pageName
  return parsed.title ? `${parsed.ticketId} ${parsed.title}` : parsed.ticketId
}

/**
 * True when `raw` contains a `[[` that is never closed by a matching `]]`
 * (e.g. `Call [[Alice` or `[[Outer [[Inner]]`). `sanitizeTitleForPageName`
 * would silently strip such brackets, so title-edit UIs check this first and
 * refuse to rename instead of committing a mangled title.
 */
export function hasUnclosedWikiLink(raw: string): boolean {
  if (!raw) return false
  let depth = 0
  let i = 0
  while (i < raw.length - 1) {
    if (raw[i] === '[' && raw[i + 1] === '[') {
      depth++
      i += 2
    } else if (raw[i] === ']' && raw[i + 1] === ']') {
      if (depth > 0) depth--
      i += 2
    } else {
      i++
    }
  }
  return depth > 0
}

/** Toast shown when a blurred inline title edit is discarded for an unclosed `[[`. */
export const UNCLOSED_WIKILINK_CANCEL_MESSAGE = 'Rename cancelled: unclosed "[[" page link.'
/** Warning shown when Enter/Save is pressed with an unclosed `[[` (edit stays open). */
export const UNCLOSED_WIKILINK_WARNING_MESSAGE =
  'Unclosed "[[" page link: add "]]" or press Escape to cancel.'

function replaceUnsafeTitleChars(text: string, substitutedCharsRe: RegExp): string {
  return text
    .replace(substitutedCharsRe, (ch) => TITLE_CHAR_SUBSTITUTES[ch])
    .replace(UNSAFE_TITLE_CHARS_RE, ' ')
}

/** Collapse whitespace, trim, and drop trailing dots. */
function tidyTitle(text: string): string {
  return text.replace(/\s+/g, ' ').replace(/[\s.]+$/, '').trim()
}

/**
 * `text` (a title, or a link's target) made safe. Links nested in it are kept, their targets made
 * safe the same way at every level, as Logseq links each level on its own:
 * `[[Some page [[link]]]]` links both `Some page [[link]]` and `link`.
 */
function sanitizeTitleText(text: string, substitutedCharsRe: RegExp): string {
  // Outside a link a `[[` is never closed: left in, the page's own link would not close either.
  const clean = (part: string) =>
    replaceUnsafeTitleChars(part, substitutedCharsRe).replace(/\[{2,}/g, ' ')
  let built = ''
  let cursor = 0
  for (const link of findTopLevelWikiLinks(text)) {
    built += clean(text.slice(cursor, link.start))
    const target = sanitizeTitleText(link.inner, SUBSTITUTED_WIKILINK_INNER_CHARS_RE)
    built += /[^[\]]/.test(target) ? `[[${target}]]` : ' '
    cursor = link.end
  }
  return tidyTitle(built + clean(text.slice(cursor)))
}

/** Whether a `[[Tasks/(T-1) <title>]]` link reads back as the whole page name. */
function isLinkableTitle(title: string): boolean {
  const pageName = `Tasks/(T-1) ${title}`
  return findTopLevelWikiLinks(`[[${pageName}]]`)[0]?.inner === pageName
}

/** `title` with every `]]` outside its links replaced by a space, except at the end. */
function dropEarlyLinkEnds(title: string): string {
  let out = ''
  let pos = 0
  for (const link of findTopLevelWikiLinks(title)) {
    out += title.slice(pos, link.start).replace(/\]{2,}/g, ' ') + link.full
    pos = link.end
  }
  return tidyTitle(out + title.slice(pos).replace(/\]{2,}(?!\]*$)/g, ' '))
}

/**
 * Make a typed title safe for a page name (and its filename): forbidden characters become their
 * `TITLE_CHAR_SUBSTITUTES` substitute, other unsafe ones a space; whitespace is collapsed and
 * trailing dots dropped. Balanced `[[...]]` links are kept, nested ones too, including `/` inside them,
 * and so are single `[` / `]`. An unclosed `[[` becomes a space, and so does a `]]` that would end
 * the page's own `[[...]]` link early (`x ]] y`).
 * `changed` is true when the result differs from the trimmed input.
 */
export function sanitizeTitleForPageName(raw: string): { sanitized: string; changed: boolean } {
  const normalizedInput = (raw ?? '').trim()
  if (!normalizedInput) {
    return { sanitized: '', changed: false }
  }

  let sanitized = sanitizeTitleText(normalizedInput, SUBSTITUTED_TITLE_CHARS_RE)
  if (!isLinkableTitle(sanitized)) sanitized = dropEarlyLinkEnds(sanitized)
  // Brackets no reading makes sense of (`[[[A]]]][`).
  if (!isLinkableTitle(sanitized)) sanitized = tidyTitle(sanitized.replace(/\[{2,}|\]{2,}/g, ' '))
  return {
    sanitized,
    changed: sanitized !== normalizedInput,
  }
}

export function computeNextNumericId(
  existingPageNames: Iterable<string>,
  entityType: EntityType
): number {
  let maxId = 0
  for (const name of existingPageNames) {
    const parsed = parseEntityPageName(name)
    if (parsed && parsed.entityType === entityType && parsed.numericId > maxId) {
      maxId = parsed.numericId
    }
  }
  return maxId + 1
}

export function stripWikiLink(raw: string | null | undefined): string {
  if (!raw || typeof raw !== 'string') return ''
  let s = raw.trim()
  if (s.startsWith('#[[') && s.endsWith(']]')) {
    const body = s.slice(1)
    const links = findTopLevelWikiLinks(body)
    if (links.length === 1 && links[0].start === 0 && links[0].end === body.length) {
      s = links[0].inner.trim()
    }
  } else if (s.startsWith('[[') && s.endsWith(']]')) {
    const links = findTopLevelWikiLinks(s)
    if (links.length === 1 && links[0].start === 0 && links[0].end === s.length) {
      s = links[0].inner.trim()
    }
  }
  return s
}

/**
 * Natural, case- and accent-insensitive collation for names, titles and free-form values
 * (equivalent to `a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })`).
 */
export const NATURAL_COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

/**
 * A property key as Logseq's plugin API reports it (camelCase, e.g. `startDate`) in the
 * kebab-case form Markdown uses (`start-date`).
 */
export function camelToKebabKey(key: string): string {
  return key.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase()
}

export function toWikiLink(pageName: string): string {
  const clean = stripWikiLink(pageName)
  return clean ? `[[${clean}]]` : ''
}

export function extractEntityLinksFromText(content: string): ParsedEntityName[] {
  const results: ParsedEntityName[] = []
  const seen = new Set<string>()
  if (!content) return results

  for (const link of findTopLevelWikiLinks(content)) {
    const parsed = parseEntityPageName(link.inner)
    if (parsed && !seen.has(parsed.lowerName)) {
      seen.add(parsed.lowerName)
      results.push(parsed)
    }
  }
  return results
}

export function replaceWikiLinkTarget(
  content: string,
  oldPageName: string,
  newPageName: string
): { content: string; changed: boolean } {
  if (!content) return { content, changed: false }
  const oldLower = stripWikiLink(oldPageName).toLowerCase()
  const newTarget = stripWikiLink(newPageName)
  if (!oldLower || !newTarget) return { content, changed: false }

  const links = findTopLevelWikiLinks(content)
  if (links.length === 0) return { content, changed: false }

  let changed = false
  let out = ''
  let cursor = 0
  for (const link of links) {
    out += content.slice(cursor, link.start)
    if (link.inner.trim().toLowerCase() === oldLower) {
      out += `[[${newTarget}]]`
      changed = true
    } else {
      out += link.full
    }
    cursor = link.end
  }
  out += content.slice(cursor)

  return { content: changed ? out : content, changed }
}
