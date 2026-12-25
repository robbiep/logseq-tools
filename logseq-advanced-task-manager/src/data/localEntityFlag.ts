/**
 * A yes/no view state per Task/Project page, kept in the host's `localStorage`: on this computer
 * only, writing no Markdown and adding nothing to `Cmd+Z`. Used by `commentsCollapse.ts` and
 * `tasksUnfurl.ts`; `entityListViews.ts` keeps larger state the same way.
 *
 * Only pages where the flag is set are stored, per graph and ticket ID (which a rename keeps), the
 * most recently used last and at most `MAX_FLAGGED`.
 */
export const MAX_FLAGGED = 500

export interface LocalEntityFlag {
  read: (doc: Document, graphUrl: string, ticketId: string) => boolean
  save: (doc: Document, graphUrl: string, ticketId: string, value: boolean) => void
}

/** `null` when the host blocks storage: the state then only lasts while the page is mounted. */
export function getHostStorage(doc: Document): Storage | null {
  try {
    return doc.defaultView?.localStorage ?? null
  } catch {
    return null
  }
}

/** The storage key of one page: a ticket ID has no space, so it ends at the first one. */
export const localEntityKey = (graphUrl: string, ticketId: string) => `${ticketId} ${graphUrl}`

/** `label` names the state in the warning logged when it could not be saved. */
export function createLocalEntityFlag(storageKey: string, label: string): LocalEntityFlag {
  /** Read every time, never cached: another Logseq window may have changed it. */
  const readKeys = (storage: Storage): string[] => {
    try {
      const parsed: unknown = JSON.parse(storage.getItem(storageKey) ?? '[]')
      return Array.isArray(parsed) ? parsed.filter((key): key is string => typeof key === 'string') : []
    } catch {
      return []
    }
  }

  const writeKeys = (storage: Storage, keys: string[]): void => {
    try {
      if (keys.length === 0) storage.removeItem(storageKey)
      else storage.setItem(storageKey, JSON.stringify(keys.slice(-MAX_FLAGGED)))
    } catch (err) {
      console.warn(`[logseq-advanced-task-manager] could not save the ${label}:`, err)
    }
  }

  return {
    read: (doc, graphUrl, ticketId) => {
      const storage = getHostStorage(doc)
      if (!storage) return false
      const keys = readKeys(storage)
      const key = localEntityKey(graphUrl, ticketId)
      if (!keys.includes(key)) return false
      // Opening the page counts as a use.
      if (keys.at(-1) !== key) writeKeys(storage, [...keys.filter((k) => k !== key), key])
      return true
    },
    save: (doc, graphUrl, ticketId, value) => {
      const storage = getHostStorage(doc)
      if (!storage) return
      const key = localEntityKey(graphUrl, ticketId)
      const others = readKeys(storage).filter((k) => k !== key)
      writeKeys(storage, value ? [...others, key] : others)
    },
  }
}
