import { cloneEntityListView, createDefaultEntityListView, sanitizeEntityListView, type EntityListView } from '../model/entityListView'
import type { EntityType, FilterState } from '../model/types'
import { getHostStorage, localEntityKey, MAX_FLAGGED } from './localEntityFlag'

/**
 * Each Project / Task page's list filters and display options (T-21283, `model/entityListView.ts`),
 * in the host's `localStorage`: on this computer only, writing no Markdown and adding nothing to
 * `Cmd+Z`.
 *
 * Stored as `[key, view]` pairs per graph and ticket ID (which a rename keeps), the most recently
 * used last and at most `MAX_FLAGGED`. Pages that show the default view are not stored. The content
 * is untrusted: every view is sanitized when read.
 */
const STORAGE_KEY = 'latm-entity-list-views'

type Entry = [key: string, view: unknown]

/** Read every time, never cached: another Logseq window may have changed it. */
function readEntries(storage: Storage): Entry[] {
  try {
    const parsed: unknown = JSON.parse(storage.getItem(STORAGE_KEY) ?? '[]')
    if (!Array.isArray(parsed)) return []
    return parsed.filter((e): e is Entry => Array.isArray(e) && e.length === 2 && typeof e[0] === 'string')
  } catch {
    return []
  }
}

function writeEntries(storage: Storage, entries: Entry[]): void {
  try {
    if (entries.length === 0) storage.removeItem(STORAGE_KEY)
    else storage.setItem(STORAGE_KEY, JSON.stringify(entries.slice(-MAX_FLAGGED)))
  } catch (err) {
    console.warn('[logseq-advanced-task-manager] could not save the task list view:', err)
  }
}

const isDefault = (view: EntityListView, entityType: EntityType) =>
  JSON.stringify(sanitizeEntityListView(view, entityType)) === JSON.stringify(createDefaultEntityListView(entityType))

export function readEntityListView(
  doc: Document,
  graphUrl: string,
  ticketId: string,
  entityType: EntityType
): EntityListView {
  const storage = getHostStorage(doc)
  if (!storage) return createDefaultEntityListView(entityType)
  const entries = readEntries(storage)
  const key = localEntityKey(graphUrl, ticketId)
  const entry = entries.find(([k]) => k === key)
  if (!entry) return createDefaultEntityListView(entityType)
  // Opening the page counts as a use.
  if (entries.at(-1) !== entry) writeEntries(storage, [...entries.filter((e) => e !== entry), entry])
  return sanitizeEntityListView(entry[1], entityType)
}

export function saveEntityListView(
  doc: Document,
  graphUrl: string,
  ticketId: string,
  entityType: EntityType,
  view: EntityListView
): void {
  const storage = getHostStorage(doc)
  if (!storage) return
  const key = localEntityKey(graphUrl, ticketId)
  const others = readEntries(storage).filter(([k]) => k !== key)
  writeEntries(storage, isDefault(view, entityType) ? others : [...others, [key, cloneEntityListView(view)]])
}

/**
 * Applies `rewrite` (which returns its filter itself when unchanged) to every saved view of the
 * graph: a status, label, custom property or option it filters on was renamed or deleted.
 */
export function rewriteEntityListViewFilters(
  doc: Document,
  graphUrl: string,
  rewrite: (filter: FilterState) => FilterState
): void {
  const storage = getHostStorage(doc)
  if (!storage) return
  let changed = false
  const next = readEntries(storage).map((entry): Entry => {
    const [key, raw] = entry
    const ticketId = key.split(' ', 1)[0]
    if (key !== localEntityKey(graphUrl, ticketId)) return entry
    const view = sanitizeEntityListView(raw, ticketId.startsWith('P-') ? 'project' : 'task')
    const filter = rewrite(view.filter)
    if (filter === view.filter) return entry
    changed = true
    return [key, { ...view, filter }]
  })
  if (changed) writeEntries(storage, next)
}
