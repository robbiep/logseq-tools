/**
 * Which Tasks/Projects have their page's Comments section collapsed (T-21183.4). Kept in the
 * host's `localStorage`, so on this computer only: a toggle writes no Markdown and adds nothing to
 * `Cmd+Z`. Sections are expanded by default, so only collapsed ones are stored, per graph and
 * ticket ID (which a rename keeps), the most recently used last and at most `MAX_COLLAPSED`.
 */
const STORAGE_KEY = 'latm-comments-collapsed'
export const MAX_COLLAPSED = 500

/** `null` when the host blocks storage: sections then only keep their state while mounted. */
function getStorage(doc: Document): Storage | null {
  try {
    return doc.defaultView?.localStorage ?? null
  } catch {
    return null
  }
}

/** Read every time, never cached: another Logseq window may have changed it. */
function readKeys(storage: Storage): string[] {
  try {
    const parsed: unknown = JSON.parse(storage.getItem(STORAGE_KEY) ?? '[]')
    return Array.isArray(parsed) ? parsed.filter((key): key is string => typeof key === 'string') : []
  } catch {
    return []
  }
}

function writeKeys(storage: Storage, keys: string[]): void {
  try {
    if (keys.length === 0) storage.removeItem(STORAGE_KEY)
    else storage.setItem(STORAGE_KEY, JSON.stringify(keys.slice(-MAX_COLLAPSED)))
  } catch (err) {
    console.warn('[logseq-advanced-task-manager] could not save the Comments section state:', err)
  }
}

const entityKey = (graphUrl: string, ticketId: string) => `${ticketId} ${graphUrl}`

export function readCommentsCollapsed(doc: Document, graphUrl: string, ticketId: string): boolean {
  const storage = getStorage(doc)
  if (!storage) return false
  const keys = readKeys(storage)
  const key = entityKey(graphUrl, ticketId)
  if (!keys.includes(key)) return false
  // Opening the page counts as a use.
  if (keys.at(-1) !== key) writeKeys(storage, [...keys.filter((k) => k !== key), key])
  return true
}

export function saveCommentsCollapsed(
  doc: Document,
  graphUrl: string,
  ticketId: string,
  collapsed: boolean
): void {
  const storage = getStorage(doc)
  if (!storage) return
  const key = entityKey(graphUrl, ticketId)
  const others = readKeys(storage).filter((k) => k !== key)
  writeKeys(storage, collapsed ? [...others, key] : others)
}
