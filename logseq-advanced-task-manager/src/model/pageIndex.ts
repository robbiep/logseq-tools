import { COMMENTS_MARKER_KEY } from './comments'
import { isLogseqReservedPageName } from './logseqPageNames'
import { normalizePropertyObject } from './properties'
import type { CustomPropertyPageFilter, EntityType, StatusIconId } from './types'

export interface RawPageEntity {
  originalName?: string
  name?: string
  'journal?'?: boolean
  properties?: Record<string, unknown>
  updatedAt?: number
  /** Logseq OG sets `file` (`:block/file`) only once a page has a Markdown file on disk. */
  file?: unknown
}

export interface PageCandidate {
  name: string
  lowerName: string
  aliases: string[]
  isJournal: boolean
  updatedAt: number
  /**
   * The user created or wrote to the page (U-42): it has a file on disk, or at least one block
   * (a page created with "New page"/"Create page:" has an empty first block before its file is
   * saved). Pages Logseq only created implicitly (built-ins such as `card`/`favorites`,
   * property-name and property-value pages, link targets) have neither, and their `updatedAt`
   * moves when they are referenced, not edited.
   */
  hasContent: boolean
  /** Page properties with kebab-case keys (Logseq reports camelCase), for Page link filters. */
  properties: Record<string, unknown>
}

export interface PageSearchOptions {
  /** Page link property page filter (`CustomPropertyPageFilter`). */
  pageFilter?: CustomPropertyPageFilter
  /**
   * Max results (default 12). An empty query lists recently created/modified pages: only
   * `PageCandidate.hasContent` pages that aren't Logseq-reserved (`isLogseqReservedPageName`)
   * or the plugin's own pages (`isReservedPageName`), newest Logseq
   * `updatedAt` first (U-42).
   */
  limit?: number
}

/**
 * U-36: how a `Tasks/(T-N) …` / `Projects/(P-N) …` result is shown in the plugin's page
 * autocomplete (ticket pill, display-only status icon, title without the namespace). Attached by
 * `annotateEntitySearchResults` (`ui/pageAutocomplete.ts`) where `searchPages` is wired; the
 * result's `name` stays the full canonical page name that selection inserts.
 */
export interface PageSearchEntityDisplay {
  entityType: EntityType
  ticketId: string
  title: string
  statusName: string
  statusIcon: StatusIconId
  statusColor: string
  /** The status is a closed (done/canceled) one: the row is dimmed and struck through. */
  closed: boolean
}

export interface PageSearchResult {
  name: string
  matchedAlias?: string
  isJournal?: boolean
  isNew?: boolean
  /** Present on existing Task/Project pages (U-36); never on "Create page:" entries. */
  entity?: PageSearchEntityDisplay
}

export interface PageLinkTrigger {
  start: number
  end: number
  query: string
}

export type TitleSegment =
  | { type: 'text'; text: string }
  | { type: 'page-link'; pageName: string; raw: string }

/**
 * Detect whether the caret at `cursorPos` inside `value` is inside an unclosed
 * `[[...` page link on the current line.
 */
export function detectPageLinkTrigger(
  value: string,
  cursorPos: number
): PageLinkTrigger | null {
  if (cursorPos < 0 || cursorPos > value.length) return null

  const lineStart = value.lastIndexOf('\n', Math.max(0, cursorPos - 1)) + 1
  const beforeCursor = value.slice(lineStart, cursorPos)

  const openRel = beforeCursor.lastIndexOf('[[')
  if (openRel === -1) return null

  const afterOpen = beforeCursor.slice(openRel + 2)
  if (afterOpen.includes(']]') || afterOpen.includes('[[')) {
    return null
  }

  const start = lineStart + openRel
  const end = value.slice(cursorPos, cursorPos + 2) === ']]' ? cursorPos + 2 : cursorPos

  return {
    start,
    end,
    query: afterOpen,
  }
}

/**
 * Format a selected page name for insertion as a wiki-link.
 */
export function formatPageLinkInsertion(pageName: string): string {
  const clean = pageName.trim()
  return clean ? `[[${clean}]]` : ''
}

/**
 * Parse a Task/Project display title into plain text and balanced `[[Page]]` link segments.
 */
export function parseTitleSegments(title: string): TitleSegment[] {
  if (!title) return []
  const segments: TitleSegment[] = []
  let textStart = 0
  let i = 0

  while (i < title.length) {
    if (title[i] === '[' && title[i + 1] === '[') {
      let depth = 1
      let j = i + 2
      while (j < title.length && depth > 0) {
        if (title[j] === '[' && title[j + 1] === '[') {
          depth++
          j += 2
        } else if (title[j] === ']' && title[j + 1] === ']') {
          depth--
          j += 2
        } else {
          j++
        }
      }
      if (depth === 0) {
        const inner = title.slice(i + 2, j - 2).trim()
        if (inner) {
          if (i > textStart) {
            segments.push({ type: 'text', text: title.slice(textStart, i) })
          }
          segments.push({
            type: 'page-link',
            pageName: inner,
            raw: title.slice(i, j),
          })
          textStart = j
          i = j
          continue
        }
      }
    }
    i++
  }

  if (textStart < title.length) {
    segments.push({ type: 'text', text: title.slice(textStart) })
  }

  return segments
}

/**
 * Every page property key used in the graph (kebab-case, sorted), e.g. for Settings pickers.
 * Without the plugin's internal comments marker.
 */
export function collectPagePropertyKeys(candidates: readonly PageCandidate[]): string[] {
  const keys = new Set<string>()
  for (const c of candidates) for (const k of Object.keys(c.properties)) keys.add(k)
  keys.delete(COMMENTS_MARKER_KEY)
  return Array.from(keys).sort()
}

function extractAliases(properties?: Record<string, unknown>): string[] {
  if (!properties) return []
  const raw = properties.alias
  if (Array.isArray(raw)) {
    return raw.map((x) => String(x).trim()).filter(Boolean)
  }
  if (typeof raw === 'string') {
    return raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  }
  return []
}

/**
 * Normalize Logseq PageEntity objects into deduplicated searchable candidates.
 * `pagesWithBlocks`: lower-case names of pages that own at least one block (`hasContent`).
 * Leaves out the page Logseq creates for the plugin's internal comments marker property.
 */
export function normalizePageEntities(
  pages: RawPageEntity[] | null | undefined,
  pagesWithBlocks?: ReadonlySet<string>
): PageCandidate[] {
  if (!Array.isArray(pages)) return []
  const seen = new Set<string>()
  const out: PageCandidate[] = []

  for (const page of pages) {
    if (!page) continue
    const name = String(page.originalName || page.name || '').trim()
    if (!name) continue
    const lowerName = name.toLowerCase()
    if (seen.has(lowerName) || lowerName === COMMENTS_MARKER_KEY) continue
    seen.add(lowerName)

    out.push({
      name,
      lowerName,
      aliases: extractAliases(page.properties),
      isJournal: Boolean(page['journal?']),
      updatedAt: typeof page.updatedAt === 'number' ? page.updatedAt : 0,
      hasContent:
        page.file != null ||
        Boolean(
          pagesWithBlocks &&
            (pagesWithBlocks.has(lowerName) ||
              pagesWithBlocks.has(String(page.name ?? '').toLowerCase()))
        ),
      properties: normalizePropertyObject(page.properties),
    })
  }

  return out
}

function isSubsequence(needle: string, haystack: string): boolean {
  if (!needle) return true
  let ni = 0
  for (let hi = 0; hi < haystack.length && ni < needle.length; hi++) {
    if (haystack[hi] === needle[ni]) ni++
  }
  return ni === needle.length
}

function scoreCandidate(
  candidate: PageCandidate,
  lowerQuery: string
): { score: number; matchedAlias?: string } | null {
  const { lowerName, aliases } = candidate

  if (lowerName === lowerQuery) {
    return { score: 1000 }
  }
  if (lowerName.startsWith(lowerQuery)) {
    return { score: 850 - Math.min(100, lowerName.length - lowerQuery.length) }
  }
  const segmentIdx = Math.max(
    lowerName.indexOf(`/${lowerQuery}`),
    lowerName.indexOf(` ${lowerQuery}`),
    lowerName.indexOf(`-${lowerQuery}`),
    lowerName.indexOf(`_${lowerQuery}`)
  )
  if (segmentIdx !== -1) {
    return { score: 700 - Math.min(80, segmentIdx) }
  }

  const subIdx = lowerName.indexOf(lowerQuery)
  if (subIdx !== -1) {
    return { score: 550 - Math.min(100, subIdx) }
  }

  for (const alias of aliases) {
    const lowerAlias = alias.toLowerCase()
    if (lowerAlias === lowerQuery) return { score: 650, matchedAlias: alias }
    if (lowerAlias.startsWith(lowerQuery)) return { score: 500, matchedAlias: alias }
    if (lowerAlias.includes(lowerQuery)) return { score: 400, matchedAlias: alias }
  }

  if (lowerQuery.length >= 2 && isSubsequence(lowerQuery, lowerName)) {
    return { score: 200 - Math.min(100, lowerName.length) }
  }

  return null
}

/**
 * Rank page candidates against a query string and include a "New page" entry
 * when no exact match exists. With `include`, only matching candidates are suggested; a
 * name that is an existing page `include` rejects still gets the "New page" entry, so choosing
 * it can report why it can't be used (Page link filters, `EntityMutations.prepareNodePage`).
 */
export function rankPageMatches(
  allCandidates: PageCandidate[],
  query: string,
  limit = 12,
  include?: (candidate: PageCandidate) => boolean,
  /** Empty query only: also leave these out of recents (the plugin's own pages, `PageIndex`). */
  excludeFromRecents?: (candidate: PageCandidate) => boolean
): PageSearchResult[] {
  const candidates = include ? allCandidates.filter(include) : allCandidates
  const trimmed = query.trim()
  const lowerQuery = trimmed.toLowerCase()

  if (!lowerQuery) {
    // Recents (U-42): only pages the user created or wrote to, never Logseq's reserved pages.
    // Property and link-only pages have no file or blocks, and assigning a property value bumps
    // their `updatedAt`, so without this they crowd out real edits. Journals interleave by recency.
    const recent = candidates.filter(
      (c) => c.hasContent && !isLogseqReservedPageName(c.lowerName) && !excludeFromRecents?.(c)
    )
    const sorted = recent.sort((a, b) => {
      if (b.updatedAt !== a.updatedAt) return b.updatedAt - a.updatedAt
      return a.name.localeCompare(b.name)
    })
    return sorted.slice(0, limit).map((c) => ({
      name: c.name,
      isJournal: c.isJournal,
    }))
  }

  interface ScoredEntry {
    candidate: PageCandidate
    score: number
    matchedAlias?: string
  }

  const scored: ScoredEntry[] = []
  let hasExact = false

  for (const candidate of candidates) {
    if (candidate.lowerName === lowerQuery) hasExact = true
    const match = scoreCandidate(candidate, lowerQuery)
    if (match) {
      scored.push({
        candidate,
        score: match.score,
        matchedAlias: match.matchedAlias,
      })
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score
    if (a.candidate.isJournal !== b.candidate.isJournal) {
      return a.candidate.isJournal ? 1 : -1
    }
    if (b.candidate.updatedAt !== a.candidate.updatedAt) {
      return b.candidate.updatedAt - a.candidate.updatedAt
    }
    return a.candidate.name.localeCompare(b.candidate.name)
  })

  const results: PageSearchResult[] = scored.slice(0, limit).map((entry) => ({
    name: entry.candidate.name,
    matchedAlias: entry.matchedAlias,
    isJournal: entry.candidate.isJournal,
  }))

  if (trimmed && !hasExact && lowerQuery !== COMMENTS_MARKER_KEY) {
    results.push({
      name: trimmed,
      isNew: true,
    })
  }

  return results
}
