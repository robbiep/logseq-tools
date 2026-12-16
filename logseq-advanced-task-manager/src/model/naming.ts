import type { EntityType, ParsedEntityName } from './types'

const TASK_NAME_STRICT_RE = /^Tasks\/\((T-(\d+))\)\s+(.+)$/i
const TASK_NAME_RELAXED_RE = /^Tasks\/\((T-(\d+))\)\s*(.*)$/i
const PROJECT_NAME_STRICT_RE = /^Projects\/\((P-(\d+))\)\s+(.+)$/i
const PROJECT_NAME_RELAXED_RE = /^Projects\/\((P-(\d+))\)\s*(.*)$/i

const UNSAFE_TITLE_CHARS_RE = /[/\\:?*"<>|[\]#\r\n\t]+/g
const UNSAFE_WIKILINK_INNER_CHARS_RE = /[\\:?*"<>|[\]#\r\n\t]+/g

export interface WikiLinkMatch {
  full: string
  inner: string
  start: number
  end: number
}

/**
 * Scan `content` for balanced top-level `[[...]]` wiki-links, supporting nested
 * `[[Page]]` links inside outer page names (e.g. `[[Tasks/(T-42) Call [[Alice]]]]`).
 */
export function findTopLevelWikiLinks(content: string): WikiLinkMatch[] {
  const matches: WikiLinkMatch[] = []
  if (!content) return matches

  let i = 0
  while (i < content.length - 1) {
    if (content[i] === '[' && content[i + 1] === '[') {
      const start = i
      let depth = 1
      let j = i + 2
      while (j < content.length && depth > 0) {
        if (content[j] === '[' && content[j + 1] === '[') {
          depth++
          j += 2
        } else if (content[j] === ']' && content[j + 1] === ']') {
          depth--
          j += 2
        } else {
          j++
        }
      }
      if (depth === 0) {
        matches.push({
          full: content.slice(start, j),
          inner: content.slice(start + 2, j - 2),
          start,
          end: j,
        })
        i = j
        continue
      }
      // Unclosed `[[`: advance past it so later valid links still match
      i = start + 2
      continue
    }
    i++
  }

  return matches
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

export function sanitizeTitleForPageName(raw: string): { sanitized: string; changed: boolean } {
  const normalizedInput = (raw ?? '').trim()
  if (!normalizedInput) {
    return { sanitized: '', changed: false }
  }

  const links = findTopLevelWikiLinks(normalizedInput)
  let built = ''
  let cursor = 0

  for (const link of links) {
    if (link.start > cursor) {
      built += normalizedInput.slice(cursor, link.start).replace(UNSAFE_TITLE_CHARS_RE, ' ')
    }
    const cleanInner = link.inner
      .replace(UNSAFE_WIKILINK_INNER_CHARS_RE, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/\.+$/g, '')
      .trim()
    built += cleanInner ? `[[${cleanInner}]]` : ' '
    cursor = link.end
  }

  if (cursor < normalizedInput.length) {
    built += normalizedInput.slice(cursor).replace(UNSAFE_TITLE_CHARS_RE, ' ')
  }

  let sanitized = built.replace(/\s+/g, ' ').trim()
  sanitized = sanitized.replace(/\.+$/g, '').trim()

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
