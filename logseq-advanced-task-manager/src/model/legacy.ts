import { formatJournalDateLink, parseOrgScheduleLineDate } from './dates'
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

  const remainingBodyLines: string[] = []
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i]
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
    // Skip Logseq internal logbook / property lines if empty noise, keep regular body lines
    if (line.trim() && !/^[a-zA-Z0-9_-]+::\s*/.test(line.trim())) {
      remainingBodyLines.push(line)
    }
  }

  const status = marker
    ? getPrimaryStatusForCategory(markerToTaskCategory(marker), settings)
    : getDefaultStatusName('task', settings)

  return {
    title: firstLine.trim(),
    marker,
    status,
    priority,
    scheduled,
    due,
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
