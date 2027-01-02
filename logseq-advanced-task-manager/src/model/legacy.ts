import { formatEntityDateLink, parseOrgScheduleTimestamp, type EntityDateTime } from './dates'
import { extractEntityLinksFromText } from './naming'
import type { PluginSettings, Priority } from './types'
import { getDefaultStatusName, getPrimaryStatusForCategory, markerToTaskCategory } from './workflows'

export const LEGACY_MARKERS = [
  'TODO',
  'DOING',
  'LATER',
  'NOW',
  'WAITING',
  'DONE',
  'CANCELED',
  'CANCELLED',
] as const

export const OPEN_LEGACY_MARKERS = ['TODO', 'DOING', 'LATER', 'NOW', 'WAITING'] as const

const LEADING_MARKER_RE = /^(TODO|DOING|LATER|NOW|WAITING|DONE|CANCELED|CANCELLED)\b\s*/i
const PRIORITY_COOKIE_RE = /\[#([ABC])\]\s*/i
const SCHEDULED_LINE_RE = /^\s*SCHEDULED:\s*(<[^>]+>)\s*$/i
const DEADLINE_LINE_RE = /^\s*DEADLINE:\s*(<[^>]+>)\s*$/i

/** A block's `SCHEDULED:` / `DEADLINE:` dates, not yet assigned to any entity type's properties. */
export interface BlockSchedule {
  scheduled: EntityDateTime | null
  deadline: EntityDateTime | null
  /** The given lines without the ones the dates were read from. */
  otherLines: string[]
}

/**
 * Read the `SCHEDULED:` / `DEADLINE:` lines of a block. Entity-neutral: the caller decides which
 * properties the dates become (a Task's `scheduled` / `due`; a Project's would be `start-date` /
 * `target-date`) and formats them with `formatEntityDateLink`. A line without a valid date is kept
 * in `otherLines`.
 */
export function parseBlockSchedule(lines: string[]): BlockSchedule {
  const result: BlockSchedule = { scheduled: null, deadline: null, otherLines: [] }
  for (const line of lines) {
    const scheduledStamp = line.match(SCHEDULED_LINE_RE)?.[1]
    const stamp = scheduledStamp ?? line.match(DEADLINE_LINE_RE)?.[1]
    const value = stamp ? parseOrgScheduleTimestamp(stamp) : null
    if (!value) result.otherLines.push(line)
    else if (scheduledStamp) result.scheduled = value
    else result.deadline = value
  }
  return result
}

/** What the Promote to Task dialog is pre-filled with; dates are Block 1 values (`[[<date>]] HH:mm`). */
export interface ParsedPromotionData {
  title: string
  marker: string | null
  status: string
  priority: Priority | null
  scheduled: string | null
  due: string | null
  remainingBodyLines: string[]
}

export function parseBlockForPromotion(
  content: string,
  settings: PluginSettings,
  dateFormat = 'MMM do, yyyy'
): ParsedPromotionData {
  const lines = (content ?? '').split(/\r?\n/)
  let firstLine = lines[0] ?? ''
  let marker: string | null = null
  let priority: Priority | null = null

  const markerMatch = firstLine.match(LEADING_MARKER_RE)
  if (markerMatch) {
    marker = markerMatch[1].toUpperCase()
    firstLine = firstLine.slice(markerMatch[0].length)
  }

  const prioMatch = firstLine.match(PRIORITY_COOKIE_RE)
  if (prioMatch) {
    const code = prioMatch[1].toUpperCase()
    if (code === 'A') priority = 'High'
    else if (code === 'B') priority = 'Medium'
    else if (code === 'C') priority = 'Low'
    firstLine = firstLine.replace(PRIORITY_COOKIE_RE, '')
  }

  const schedule = parseBlockSchedule(lines.slice(1))
  // Skip Logseq internal logbook / property lines if empty noise, keep regular body lines
  const remainingBodyLines = schedule.otherLines.filter(
    (line) => line.trim() && !/^[a-zA-Z0-9_-]+::\s*/.test(line.trim())
  )

  const status = marker
    ? getPrimaryStatusForCategory(markerToTaskCategory(marker), settings)
    : getDefaultStatusName('task', settings)

  return {
    title: firstLine.trim(),
    marker,
    status,
    priority,
    scheduled: schedule.scheduled && formatEntityDateLink(schedule.scheduled, dateFormat),
    due: schedule.deadline && formatEntityDateLink(schedule.deadline, dateFormat),
    remainingBodyLines,
  }
}

export function isUnpromotedLegacyTodo(content: string | null | undefined): boolean {
  if (!content) return false
  const markerMatch = content.trimStart().match(LEADING_MARKER_RE)
  if (!markerMatch) return false
  const marker = markerMatch[1].toUpperCase()
  if (!(OPEN_LEGACY_MARKERS as readonly string[]).includes(marker)) return false
  const entityLinks = extractEntityLinksFromText(content)
  if (entityLinks.some((e) => e.entityType === 'task')) return false
  return true
}

export interface LinkedTodoInfo {
  marker: string
  taskLowerName: string
  taskOriginalName: string
}

export function parseLinkedTodoBlock(content: string | null | undefined): LinkedTodoInfo | null {
  if (!content) return null
  const markerMatch = content.trimStart().match(LEADING_MARKER_RE)
  if (!markerMatch) return null
  const taskLinks = extractEntityLinksFromText(content).filter((e) => e.entityType === 'task')
  if (taskLinks.length !== 1) return null
  return {
    marker: markerMatch[1].toUpperCase(),
    taskLowerName: taskLinks[0].lowerName,
    taskOriginalName: taskLinks[0].originalName,
  }
}

export function replaceLeadingMarker(content: string, newMarker: string): string {
  const cleanMarker = newMarker.trim().toUpperCase()
  const match = content.match(/^(\s*)(TODO|DOING|LATER|NOW|WAITING|DONE|CANCELED|CANCELLED)\b(.*)$/is)
  if (!match) return content
  return `${match[1]}${cleanMarker}${match[3]}`
}
