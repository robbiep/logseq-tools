import { COMMENTS_MARKER_KEY } from './comments'
import {
  formatEntityDateLink,
  formatJournalDateLink,
  parseEntityDateTime,
  parseOrgScheduleLineDate,
} from './dates'
import { extractEntityLinksFromText } from './naming'
import { isPropertyLine, parseTaskProperties, PROP_LINE_RE } from './properties'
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
/** A line opening or closing a code block; not a snippet closed on the same line. */
const CODE_FENCE_RE = /^\s*(?:```(?!.*```)|~~~)/
/** Logseq's own per-block state, e.g. `logseq.order-list-type:: number` of a numbered list item. */
const LOGSEQ_INTERNAL_PROP_RE = /^\s*logseq\.[\w.-]+::/i

/**
 * Block properties that are not copied as raw lines to the promoted Task page (T-21336). Every
 * other property is, including ones that `createTask`'s `extraProperties` would drop.
 */
const NOT_INHERITED_PROPERTY_KEYS: ReadonlySet<string> = new Set([
  // Task fields: returned parsed instead, so that the dialog's value is the one saved.
  'status',
  'project',
  'priority',
  'scheduled',
  'due',
  'parent-task',
  'labels',
  // Managed by the plugin.
  'created',
  'edited',
  'status-changed',
  'clones',
  COMMENTS_MARKER_KEY,
  // Identity lives in the page name.
  'title',
  'task-id',
  'task-type',
  // Only meaningful on the block itself.
  'id',
  'collapsed',
  'heading',
  'background-color',
  'template',
  'template-including-parent',
])

export interface ParsedPromotionData {
  title: string
  marker: string | null
  status: string
  priority: Priority | null
  scheduled: string | null
  due: string | null
  /** `project::` / `parent-task::` page names as written; the caller checks that they exist. */
  project: string | null
  parentTask: string | null
  labels: string[]
  /** Every other `key:: value` line to keep as a page property, as written (trimmed). */
  inheritedPropertyLines: string[]
  remainingBodyLines: string[]
}

/**
 * Splits a block's content into the fields of the Task it is promoted to. A usable built-in
 * property (`status::`, `priority::`, `scheduled::`, `due::`) wins over the marker, priority
 * cookie and `SCHEDULED:` / `DEADLINE:` line; an unusable one (unknown status, unparseable date)
 * is ignored.
 */
export function parseBlockForPromotion(
  content: string,
  settings: PluginSettings,
  dateFormat = 'MMM do, yyyy'
): ParsedPromotionData {
  const lines = (content ?? '').split(/\r?\n/)
  // The title is normally the first line, but a block may start with its properties.
  const titleIndex = lines.findIndex((line) => !isPropertyLine(line))
  let firstLine = lines[titleIndex] ?? ''
  let marker: string | null = null
  let priority: Priority | null = null
  let scheduled: string | null = null
  let due: string | null = null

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

  const propertyLines: string[] = []
  const remainingBodyLines: string[] = []
  let inCodeFence = CODE_FENCE_RE.test(firstLine)
  for (let i = 0; i < lines.length; i++) {
    if (i === titleIndex) continue
    const line = lines[i]
    const isFence = CODE_FENCE_RE.test(line)
    if (isFence || inCodeFence) {
      // `key:: value` in a code block is code, not a property.
      if (isFence) inCodeFence = !inCodeFence
      if (line.trim()) remainingBodyLines.push(line)
      continue
    }
    const schedMatch = line.match(SCHEDULED_LINE_RE)
    if (schedMatch) {
      const d = parseOrgScheduleLineDate(schedMatch[1])
      if (d) {
        scheduled = formatJournalDateLink(d, dateFormat)
        continue
      }
    }
    const deadMatch = line.match(DEADLINE_LINE_RE)
    if (deadMatch) {
      const d = parseOrgScheduleLineDate(deadMatch[1])
      if (d) {
        due = formatJournalDateLink(d, dateFormat)
        continue
      }
    }
    if (isPropertyLine(line)) propertyLines.push(line.trim())
    else if (line.trim() && !LOGSEQ_INTERNAL_PROP_RE.test(line)) remainingBodyLines.push(line)
  }

  const props = parseTaskProperties(propertyLines.join('\n'))
  const propStatus = props.status?.toLowerCase()
  const status =
    settings.taskStatuses.find((s) => s.name.toLowerCase() === propStatus)?.name ??
    (marker
      ? getPrimaryStatusForCategory(markerToTaskCategory(marker), settings)
      : getDefaultStatusName('task', settings))
  const dateLink = (raw: string | null): string | null => {
    const parsed = parseEntityDateTime(raw, new Date(), dateFormat)
    return parsed ? formatEntityDateLink(parsed, dateFormat) : null
  }

  return {
    title: firstLine.trim(),
    marker,
    status,
    priority: props.priority ?? priority,
    scheduled: dateLink(props.scheduled) ?? scheduled,
    due: dateLink(props.due) ?? due,
    project: props.project,
    parentTask: props.parentTask,
    labels: props.labels,
    inheritedPropertyLines: propertyLines.filter(
      (line) => !NOT_INHERITED_PROPERTY_KEYS.has(line.match(PROP_LINE_RE)![1].toLowerCase())
    ),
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
