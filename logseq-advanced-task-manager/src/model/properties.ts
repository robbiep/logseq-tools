import { stripWikiLink, toWikiLink } from './naming'
import type { Priority } from './types'

const PROP_LINE_RE = /^([A-Za-z0-9_-]+)::\s*(.*)$/

export function isPropertyLine(line: string): boolean {
  const trimmed = line.trim()
  if (!trimmed) return false
  return PROP_LINE_RE.test(trimmed)
}

export function isPropertiesBlock(content: string | null | undefined): boolean {
  if (!content || typeof content !== 'string') return false
  const nonEmptyLines = content
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
  if (nonEmptyLines.length === 0) return false
  return nonEmptyLines.every((l) => PROP_LINE_RE.test(l))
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

function normalizePropertyObject(
  rawObj: Record<string, unknown> | undefined | null
): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  if (!rawObj || typeof rawObj !== 'object') return out
  for (const [k, v] of Object.entries(rawObj)) {
    const kebab = k
      .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
      .toLowerCase()
    out[kebab] = v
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
    scheduled: parsePageLinkValue(getVal('scheduled')),
    due: parsePageLinkValue(getVal('due')),
    parentTask: parsePageLinkValue(getVal('parent-task')),
    labels: parseLabelsValue(getVal('labels')),
    createdAt: parsePageLinkValue(getVal('created')),
    editedAt: parsePageLinkValue(getVal('edited')),
    statusChangedAt: parsePageLinkValue(getVal('status-changed')),
  }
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
    startDate: parsePageLinkValue(getVal('start-date')),
    targetDate: parsePageLinkValue(getVal('target-date')),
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
 */
export function patchPropertiesContent(
  existingContent: string | null | undefined,
  updates: Record<string, string | null | undefined>
): string {
  const normalizedUpdates = new Map<string, string | null>()
  for (const [k, v] of Object.entries(updates)) {
    const key = k.trim().toLowerCase()
    if (!key) continue
    const cleanVal = v === null || v === undefined ? '' : String(v).trim()
    normalizedUpdates.set(key, cleanVal ? cleanVal : null)
  }

  const lines = (existingContent ?? '').split(/\r?\n/)
  const outLines: string[] = []
  const handledKeys = new Set<string>()

  for (const rawLine of lines) {
    const trimmed = rawLine.trim()
    if (!trimmed) continue
    const match = trimmed.match(PROP_LINE_RE)
    if (!match) {
      outLines.push(rawLine)
      continue
    }
    const rawKey = match[1].trim()
    const keyLower = rawKey.toLowerCase()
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

  return outLines.join('\n')
}

export function serializeProperties(
  entries: Record<string, string | null | undefined>
): string {
  return patchPropertiesContent('', entries)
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
