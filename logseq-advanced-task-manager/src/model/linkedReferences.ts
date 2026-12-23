/**
 * Which child Tasks to leave out of a Project's or Task's Linked References, and the count without
 * them (T-21261). A child is already listed in the page's Tasks / Subtasks section, so the reference
 * its Block 1 makes with `project::` / `parent-task::` only repeats it.
 *
 * Logseq OG counts one reference per block that links to the page. Its total is only corrected here,
 * never recomputed, so a Block 1 may be subtracted only if Logseq counts it too: links are read from
 * Block 1's text by Logseq's own rules (`graph_parser/block.cljs`, `graph_parser/text.cljs`).
 */
import { isLatmBlock1Line } from './latmBlock1'
import { replaceTopLevelWikiLinks } from './naming'
import { PROP_LINE_RE } from './properties'
import type { EntityRecord, TaskRecord } from './types'

/** Logseq reads plain comma-separated values of these as page links. */
const COMMA_LINKED_KEYS: ReadonlySet<string> = new Set(['tags', 'alias', 'aliases'])

/** Logseq built-ins whose value never links to a page. */
const UNLINKED_KEYS: ReadonlySet<string> = new Set([
  'title',
  'icon',
  'template',
  'template-including-parent',
  'public',
  'filters',
  'exclude-from-graph-view',
  'macro',
  'filetags',
  'id',
  'heading',
  'collapsed',
  'background-color',
])

/** A line of Block 1 and the pages it links to (lower-case); `key` is `null` for other text. */
interface Block1Line {
  key: string | null
  links: Set<string>
}

/** A page name as Logseq stores it in `:block/name`. */
function normalizeName(raw: string): string {
  return raw.trim().replace(/^\/+|\/+$/g, '').normalize('NFC').toLowerCase()
}

/** Adds the page `name` and, like Logseq, the namespace pages above it (`Projects` for `Projects/x`). */
function addLink(links: Set<string>, name: string): void {
  const full = normalizeName(name)
  if (!full) return
  links.add(full)
  // With a link inside the name, Logseq takes the namespace of that inner page instead.
  const parts = normalizeName(name.match(/\[\[([^[\]]+)\]\]/)?.[1] ?? name).split('/')
  if (parts.length < 2) return
  for (let i = 1; i <= parts.length; i++) links.add(parts.slice(0, i).join('/'))
}

function readLinks(key: string | null, value: string): Set<string> {
  const links = new Set<string>()
  if (key !== null && (UNLINKED_KEYS.has(key) || /^".*"$/.test(value))) return links
  const rest = replaceTopLevelWikiLinks(
    value,
    (link) => {
      addLink(links, link.inner)
      return ','
    },
    { includeHash: true }
  )
  for (const [, tag] of rest.matchAll(/(?:^|[\s,])#([^\s#,]+)/g)) addLink(links, tag)
  if (key !== null && COMMA_LINKED_KEYS.has(key)) {
    for (const part of rest.split(/[,，]/)) addLink(links, part.trim().replace(/^#/, ''))
  }
  return links
}

function readBlock1Lines(content: string): Block1Line[] {
  const lines: Block1Line[] = []
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || isLatmBlock1Line(line)) continue
    const match = line.match(PROP_LINE_RE)
    const key = match ? match[1].toLowerCase().replace(/_/g, '-') : null
    lines.push({ key, links: readLinks(key, match ? match[2].trim() : line) })
  }
  return lines
}

// ---------------------------------------------------------------------------
// Logseq's Linked References filter (`filters::` of the page)
// ---------------------------------------------------------------------------

/** Lower-case page names a reference must all link to, and must not link to. */
export interface ReferenceFilters {
  include: string[]
  exclude: string[]
}

/** Reads `filters:: {"page a" true, "page b" false}` (an EDN map) from the page's Block 1. */
export function parseReferenceFilters(content: string | null | undefined): ReferenceFilters {
  const filters: ReferenceFilters = { include: [], exclude: [] }
  for (const raw of (content ?? '').split(/\r?\n/)) {
    const match = raw.trim().match(PROP_LINE_RE)
    if (match?.[1].toLowerCase() !== 'filters') continue
    for (const [, name, on] of match[2].matchAll(/"((?:[^"\\]|\\.)*)"\s+(true|false)/g)) {
      const list = on === 'true' ? filters.include : filters.exclude
      list.push(normalizeName(name.replace(/\\(.)/g, '$1')))
    }
  }
  return filters
}

/** Whether Logseq's filter keeps a Block 1: it also matches the block's own page and property names. */
function matchesFilters(
  lines: readonly Block1Line[],
  pageLower: string,
  { include, exclude }: ReferenceFilters
): boolean {
  if (include.length === 0 && exclude.length === 0) return true
  const refs = new Set([pageLower])
  for (const { key, links } of lines) {
    if (key !== null && !UNLINKED_KEYS.has(key) && !COMMA_LINKED_KEYS.has(key)) refs.add(key)
    for (const link of links) refs.add(link)
  }
  return include.every((name) => refs.has(name)) && !exclude.some((name) => refs.has(name))
}

// ---------------------------------------------------------------------------
// Excluded children
// ---------------------------------------------------------------------------

export interface ExcludedChild {
  /** Whether its Block 1 passes the page's current Linked References filter. */
  matchesFilter: boolean
}

/**
 * The child Tasks (by `lowerName`) whose Block 1 links to `viewed` only as its child: through
 * `project::` on a Project, `parent-task::` on a Task, and nowhere else in Block 1, also not to an
 * alias of the page. `resolveName` gives the lower-case name of the live entity a possibly
 * pre-rename name stands for.
 */
export function findExcludedChildren(
  viewed: EntityRecord,
  tasks: Iterable<TaskRecord>,
  resolveName: (name: string) => string | null
): Map<string, ExcludedChild> {
  const childKey = viewed.entityType === 'project' ? 'project' : 'parent-task'
  const ticketMarker = `(${viewed.ticketId.toLowerCase()})`
  // Resolving parses the name, so only names with this ticket ID are.
  const isViewed = (name: string): boolean =>
    name === viewed.lowerName || (name.includes(ticketMarker) && resolveName(name) === viewed.lowerName)
  const viewedBlock1 = viewed.rawBlock1Content ?? ''
  const aliases = new Set(
    readBlock1Lines(viewedBlock1).flatMap(({ key, links }) => (key === 'alias' ? [...links] : []))
  )
  const filters = parseReferenceFilters(viewedBlock1)

  const excluded = new Map<string, ExcludedChild>()
  for (const task of tasks) {
    const parentName = viewed.entityType === 'project' ? task.project : task.parentTask
    if (!parentName || !task.rawBlock1Content || task.lowerName === viewed.lowerName) continue
    if (!isViewed(parentName.trim().toLowerCase())) continue
    const lines = readBlock1Lines(task.rawBlock1Content)
    let linksAsChild = false
    let linksOtherwise = false
    for (const { key, links } of lines) {
      if (key === childKey) linksAsChild ||= [...links].some(isViewed)
      else linksOtherwise ||= [...links].some((name) => aliases.has(name) || isViewed(name))
    }
    // Without a real link (`project:: Projects/(P-1) x`) Logseq counts no reference.
    if (!linksAsChild || linksOtherwise) continue
    excluded.set(task.lowerName, { matchesFilter: matchesFilters(lines, task.lowerName, filters) })
  }
  return excluded
}

// ---------------------------------------------------------------------------
// Count
// ---------------------------------------------------------------------------

/** The numbers of `N Linked References` or, with a filter, `F of N Linked References`. */
export interface ReferenceCount {
  total: number
  /** `null` when no filter is active. */
  filtered: number | null
}

/** Reads Logseq's header text in any interface language; `null` if it isn't a count. */
export function parseReferenceCount(text: string): ReferenceCount | null {
  const numbers = (text.match(/\d+/g) ?? []).map(Number)
  if (numbers.length === 1) return { total: numbers[0], filtered: null }
  // The order differs by language, but the filtered number is never the larger one.
  if (numbers.length === 2) return { total: Math.max(...numbers), filtered: Math.min(...numbers) }
  return null
}

/**
 * `native` without the excluded Block 1s. Never below `visible`, the number of groups on screen,
 * nor zero: while a change is on its way, the store and Logseq's count can disagree for a moment.
 */
export function adjustReferenceCount(
  native: ReferenceCount,
  excluded: ReadonlyMap<string, ExcludedChild>,
  visible = 0
): ReferenceCount {
  const total = Math.max(native.total - excluded.size, visible, 0)
  if (native.filtered === null) return { total, filtered: null }
  const matching = [...excluded.values()].filter((child) => child.matchesFilter).length
  return { total, filtered: Math.min(Math.max(native.filtered - matching, visible, 0), total) }
}

/** Logseq's header text `nativeText` with the numbers of `count`. */
export function formatReferenceCount(nativeText: string, count: ReferenceCount): string {
  const { total, filtered } = count
  if (/Linked References?/.test(nativeText)) {
    const prefix = filtered === null ? '' : `${filtered} of `
    return `${prefix}${total} Linked Reference${total === 1 ? '' : 's'}`
  }
  // Other languages: keep Logseq's words and the order of its numbers.
  const [first, second] = (nativeText.match(/\d+/g) ?? []).map(Number)
  const totalFirst = filtered === null || first > second
  const next = totalFirst ? [total, filtered] : [filtered, total]
  return nativeText.replace(/\d+/g, () => String(next.shift()))
}
