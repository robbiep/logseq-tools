import { pickCustomPropertyRawValues } from './customProperties'
import { unwrapEntityDate } from './dates'
import { isLatmBlock1Line, parseBlock1Meta, serializeBlock1MetaComment, type Block1Meta } from './latmBlock1'
import { camelToKebabKey, replaceTopLevelWikiLinks, stripWikiLink, toWikiLink } from './naming'
import type { EntityRecord, Priority } from './types'

/** One `key:: value` line (trimmed). */
export const PROP_LINE_RE = /^([A-Za-z0-9_-]+)::\s*(.*)$/

export function isPropertyLine(line: string): boolean {
  const trimmed = line.trim()
  if (!trimmed) return false
  return PROP_LINE_RE.test(trimmed)
}

/**
 * True when `content` is a Block 1 properties block: at least one `key:: value` line, and
 * otherwise only property lines plus the `<!-- latm: ... -->` metadata comment
 * (`model/latmBlock1.ts`). The comment normally is the single last line; a comment above
 * hand-edited property lines, or a duplicate one (e.g. a sync-conflict merge), still counts, so
 * the next write repairs it (`patchPropertiesContent`) instead of prepending a second
 * properties block.
 */
export function isPropertiesBlock(content: string | null | undefined): boolean {
  if (!content || typeof content !== 'string') return false
  const nonEmptyLines = content
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
  let propLines = 0
  for (const line of nonEmptyLines) {
    if (PROP_LINE_RE.test(line)) propLines++
    else if (!isLatmBlock1Line(line)) return false
  }
  return propLines > 0
}

export interface RawPropertyEntry {
  key: string
  value: string
}

export function parseRawProperties(content: string | null | undefined): Record<string, string> {
  const result: Record<string, string> = {}
  if (!content || typeof content !== 'string') return result
  for (const rawLine of content.split(/\r?\n/)) {
    const trimmed = rawLine.trim()
    if (!trimmed) continue
    const match = trimmed.match(PROP_LINE_RE)
    if (!match) continue
    const key = match[1].trim().toLowerCase()
    const val = match[2].trim()
    if (val) {
      result[key] = val
    }
  }
  return result
}

function normalizePriority(raw: string | undefined): Priority | null {
  if (!raw) return null
  const lower = stripWikiLink(raw).toLowerCase()
  if (lower === 'urgent') return 'Urgent'
  if (lower === 'high') return 'High'
  if (lower === 'medium') return 'Medium'
  if (lower === 'low') return 'Low'
  return null
}

function parseLabelsValue(raw: unknown): string[] {
  if (!raw) return []
  if (Array.isArray(raw)) {
    return Array.from(
      new Set(
        raw
          .map((item) => stripWikiLink(String(item)).replace(/^#/, '').trim())
          .filter(Boolean)
      )
    )
  }
  const str = String(raw)
  return Array.from(
    new Set(
      str
        .split(',')
        .map((part) => stripWikiLink(part).replace(/^#/, '').trim())
        .filter(Boolean)
    )
  )
}

function parsePageLinkValue(raw: unknown): string | null {
  if (!raw) return null
  if (Array.isArray(raw)) {
    for (const item of raw) {
      const cleaned = stripWikiLink(String(item))
      if (cleaned) return cleaned
    }
    return null
  }
  const cleaned = stripWikiLink(String(raw))
  return cleaned || null
}

/**
 * A built-in date (`scheduled`, `due`, `start-date`, `target-date`) as `<date>` or `<date> HH:mm`
 * (`unwrapEntityDate`): the time sits after the journal link, so it is not a plain page link value.
 */
function parseDateValue(raw: unknown): string | null {
  for (const item of Array.isArray(raw) ? raw : [raw]) {
    const cleaned = item ? unwrapEntityDate(String(item)) : ''
    if (cleaned) return cleaned
  }
  return null
}

/** Logseq page properties (camelCase keys, as the plugin API reports them) with kebab-case keys. */
export function normalizePropertyObject(
  rawObj: Record<string, unknown> | undefined | null
): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  if (!rawObj || typeof rawObj !== 'object') return out
  for (const [k, v] of Object.entries(rawObj)) {
    out[camelToKebabKey(k)] = v
  }
  return out
}

export interface ParsedTaskFields {
  status: string | null
  project: string | null
  priority: Priority | null
  scheduled: string | null
  due: string | null
  parentTask: string | null
  labels: string[]
  createdAt: string | null
  editedAt: string | null
  statusChangedAt: string | null
}

export function parseTaskProperties(
  block1Content: string | null | undefined,
  fallbackProps?: Record<string, unknown> | null
): ParsedTaskFields {
  const fromContent = isPropertiesBlock(block1Content) ? parseRawProperties(block1Content) : {}
  const fallback = normalizePropertyObject(fallbackProps)
  const getVal = (key: string): unknown =>
    fromContent[key] !== undefined ? fromContent[key] : fallback[key]

  const statusRaw = getVal('status')
  const status = statusRaw ? stripWikiLink(String(statusRaw)) || null : null

  return {
    status,
    project: parsePageLinkValue(getVal('project')),
    priority: normalizePriority(getVal('priority') ? String(getVal('priority')) : undefined),
    scheduled: parseDateValue(getVal('scheduled')),
    due: parseDateValue(getVal('due')),
    parentTask: parsePageLinkValue(getVal('parent-task')),
    labels: parseLabelsValue(getVal('labels')),
    createdAt: parsePageLinkValue(getVal('created')),
    editedAt: parsePageLinkValue(getVal('edited')),
    statusChangedAt: parsePageLinkValue(getVal('status-changed')),
  }
}

/**
 * Raw values of every non-reserved Block 1 property (custom properties, F1.2), keyed by
 * lower-case key. Read from `block1Content` when it is a properties block; when Block 1 was
 * not read (`null`), from Logseq's page properties (`fallbackProps`, camelCase keys
 * normalized to kebab-case, list values joined with `, `).
 */
export function parseCustomPropertyRawValues(
  block1Content: string | null | undefined,
  fallbackProps?: Record<string, unknown> | null
): Record<string, string> {
  return parseBlock1PropertyFields(block1Content, fallbackProps).customProperties
}

/**
 * The record fields read from Block 1's property lines with ONE parse (hydration runs this per
 * entity): `customProperties` (see `parseCustomPropertyRawValues`) and `clones`, the page a
 * cloned Task/Project was cloned from (U-19, `clones:: [[<source page>]]` as a bare page name,
 * first link; `null` when absent). Same sources as `parseCustomPropertyRawValues`: Block 1 when
 * read (a prose Block 1 has neither), else Logseq's page properties.
 */
export function parseBlock1PropertyFields(
  block1Content: string | null | undefined,
  fallbackProps?: Record<string, unknown> | null
): { customProperties: Record<string, string>; clones: string | null } {
  if (typeof block1Content === 'string') {
    const raw = isPropertiesBlock(block1Content) ? parseRawProperties(block1Content) : {}
    return { customProperties: pickCustomPropertyRawValues(raw), clones: parsePageLinkValue(raw['clones']) }
  }
  const props = normalizePropertyObject(fallbackProps)
  const raw: Record<string, string> = {}
  for (const [key, value] of Object.entries(props)) {
    if (value === null || value === undefined) continue
    raw[key] = Array.isArray(value) ? value.map((v) => String(v)).join(', ') : String(value)
  }
  return { customProperties: pickCustomPropertyRawValues(raw), clones: parsePageLinkValue(props['clones']) }
}

export interface ParsedProjectFields {
  status: string | null
  priority: Priority | null
  startDate: string | null
  targetDate: string | null
  labels: string[]
  createdAt: string | null
  editedAt: string | null
  statusChangedAt: string | null
}

export function parseProjectProperties(
  block1Content: string | null | undefined,
  fallbackProps?: Record<string, unknown> | null
): ParsedProjectFields {
  const fromContent = isPropertiesBlock(block1Content) ? parseRawProperties(block1Content) : {}
  const fallback = normalizePropertyObject(fallbackProps)
  const getVal = (key: string): unknown =>
    fromContent[key] !== undefined ? fromContent[key] : fallback[key]

  const statusRaw = getVal('status')
  const status = statusRaw ? stripWikiLink(String(statusRaw)) || null : null

  return {
    status,
    priority: normalizePriority(getVal('priority') ? String(getVal('priority')) : undefined),
    startDate: parseDateValue(getVal('start-date')),
    targetDate: parseDateValue(getVal('target-date')),
    labels: parseLabelsValue(getVal('labels')),
    createdAt: parsePageLinkValue(getVal('created')),
    editedAt: parsePageLinkValue(getVal('edited')),
    statusChangedAt: parsePageLinkValue(getVal('status-changed')),
  }
}

/**
 * Non-destructively patch a Block 1 properties block.
 * Preserves any unrelated user-authored properties in original order,
 * updates existing keys in place, removes keys set to null/undefined/'',
 * and appends new non-empty keys.
 *
 * The `<!-- latm: ... -->` metadata comment (`model/latmBlock1.ts`) is always re-emitted as
 * the LAST line, because Logseq ignores property lines below it: new keys go above it, and
 * property lines a hand edit left below it move above it. `meta` replaces the stored metadata
 * (`null` drops the comment); when omitted, the existing comment line is kept verbatim. Extra
 * `latm` comment lines are dropped (the first one wins, as in `parseBlock1Meta`).
 *
 * `renameKeys` (`old -> new`, lower-case) renames property lines in place, keeping their value
 * and position (custom property key renames). A rename whose target key is already on the page
 * (and not itself renamed away) is skipped, so no value is ever overwritten; `updates` apply to
 * the keys as they are after renaming.
 */
export function patchPropertiesContent(
  existingContent: string | null | undefined,
  updates: Record<string, string | null | undefined>,
  meta?: Readonly<Block1Meta> | null,
  renameKeys?: ReadonlyMap<string, string>
): string {
  const normalizedUpdates = new Map<string, string | null>()
  for (const [k, v] of Object.entries(updates)) {
    const key = k.trim().toLowerCase()
    if (!key) continue
    const cleanVal = v === null || v === undefined ? '' : String(v).trim()
    normalizedUpdates.set(key, cleanVal ? cleanVal : null)
  }

  const lines = (existingContent ?? '').split(/\r?\n/)
  const renames = new Map<string, string>()
  if (renameKeys && renameKeys.size > 0) {
    const present = new Set<string>()
    for (const line of lines) {
      const m = line.trim().match(PROP_LINE_RE)
      if (m) present.add(m[1].trim().toLowerCase())
    }
    for (const [from, to] of renameKeys) {
      if (!present.has(from) || from === to) continue
      if (present.has(to) && !renameKeys.has(to)) continue
      renames.set(from, to)
    }
  }
  const outLines: string[] = []
  const handledKeys = new Set<string>()
  let existingComment: string | null = null

  for (const rawLine of lines) {
    const trimmed = rawLine.trim()
    if (!trimmed) continue
    if (isLatmBlock1Line(trimmed)) {
      if (existingComment === null) existingComment = trimmed
      continue
    }
    const match = trimmed.match(PROP_LINE_RE)
    if (!match) {
      outLines.push(rawLine)
      continue
    }
    const renamedTo = renames.get(match[1].trim().toLowerCase())
    const rawKey = renamedTo ?? match[1].trim()
    const keyLower = rawKey.toLowerCase()
    if (renamedTo && !normalizedUpdates.has(keyLower)) {
      outLines.push(`${rawKey}:: ${match[2].trim()}`)
      continue
    }
    if (normalizedUpdates.has(keyLower)) {
      handledKeys.add(keyLower)
      const nextVal = normalizedUpdates.get(keyLower)
      if (nextVal !== null && nextVal !== undefined) {
        outLines.push(`${rawKey}:: ${nextVal}`)
      }
      // If null, omit the line cleanly
    } else {
      outLines.push(trimmed)
    }
  }

  for (const [keyLower, nextVal] of normalizedUpdates.entries()) {
    if (!handledKeys.has(keyLower) && nextVal !== null) {
      outLines.push(`${keyLower}:: ${nextVal}`)
    }
  }

  const comment = meta === undefined ? existingComment : meta ? serializeBlock1MetaComment(meta) : null
  // A comment with no property line above it would not be a properties block at all.
  if (comment && outLines.length > 0) outLines.push(comment)

  return outLines.join('\n')
}

export function serializeProperties(
  entries: Record<string, string | null | undefined>,
  meta?: Readonly<Block1Meta> | null
): string {
  return patchPropertiesContent('', entries, meta)
}

export function replacePropertyLinkTarget(
  content: string,
  propertyKey: string,
  oldPageName: string,
  newPageName: string
): { content: string; changed: boolean } {
  const targetKeyLower = propertyKey.trim().toLowerCase()
  const oldLower = stripWikiLink(oldPageName).toLowerCase()
  const newLink = toWikiLink(newPageName)
  if (!oldLower || !newLink) return { content, changed: false }

  let changed = false
  const lines = content.split(/\r?\n/)
  const nextLines = lines.map((line) => {
    const match = line.trim().match(PROP_LINE_RE)
    if (!match) return line
    const key = match[1].trim()
    if (key.toLowerCase() !== targetKeyLower) return line
    const currentVal = stripWikiLink(match[2])
    if (currentVal.toLowerCase() === oldLower) {
      changed = true
      return `${key}:: ${newLink}`
    }
    return line
  })

  return {
    content: changed ? nextLines.join('\n') : content,
    changed,
  }
}

/**
 * Re-points the links of a page-link (`Page link`) property from `oldPageName` to `newPageName`
 * (DT-5), on the `propertyKey::` line of Block 1 content. Handles single and multi-link values
 * (`[[A]], [[B]]`, `#[[A]]`): only a `[[...]]` whose target equals `oldPageName` (ignoring case)
 * is rewritten, in place, so the other links, their order and separators are kept. A bare value
 * that is entirely `oldPageName` (a hand-written single Page link) becomes `[[newPageName]]`; bare
 * names inside a comma list are left alone, since a title may itself contain a comma.
 */
export function replacePageLinkListTarget(
  content: string,
  propertyKey: string,
  oldPageName: string,
  newPageName: string
): { content: string; changed: boolean } {
  const targetKeyLower = propertyKey.trim().toLowerCase()
  const oldLower = stripWikiLink(oldPageName).toLowerCase()
  const newName = stripWikiLink(newPageName)
  if (!oldLower || !newName) return { content, changed: false }

  let changed = false
  const nextLines = content.split(/\r?\n/).map((line) => {
    const match = line.trim().match(PROP_LINE_RE)
    if (!match || match[1].trim().toLowerCase() !== targetKeyLower) return line
    const value = match[2]
    // Balanced scan: a title may itself contain `[[Page]]` links (M-15).
    let nextValue = replaceTopLevelWikiLinks(value, (link) =>
      link.inner.trim().toLowerCase() === oldLower ? `[[${newName}]]` : link.full
    )
    if (nextValue === value && value.trim().replace(/^#/, '').toLowerCase() === oldLower) {
      nextValue = `[[${newName}]]`
    }
    if (nextValue === value) return line
    changed = true
    return `${match[1].trim()}:: ${nextValue.trim()}`
  })

  return { content: changed ? nextLines.join('\n') : content, changed }
}

/**
 * The entity-record fields derived from Block 1's content. Spread into a record whenever its
 * Block 1 is (re)written or re-read, so the content, its properties-block flag, the status
 * history and Properties / Tasks section toggles (RED-2 `propsExpanded`, RED-12 `tasksExpanded`)
 * from its `latm` comment, the custom
 * property values and the `clones::` source never disagree.
 */
export function block1RecordFields(
  content: string
): Pick<
  EntityRecord,
  | 'rawBlock1Content'
  | 'hasPropertiesBlock'
  | 'statusHistory'
  | 'propsExpanded'
  | 'tasksExpanded'
  | 'customProperties'
  | 'clones'
> {
  const meta = parseBlock1Meta(content)
  return {
    rawBlock1Content: content,
    hasPropertiesBlock: isPropertiesBlock(content),
    statusHistory: meta.history,
    propsExpanded: meta.propsExpanded === true,
    tasksExpanded: meta.tasksExpanded === true,
    ...parseBlock1PropertyFields(content),
  }
}
