import { parseEntityPageName } from '../model/naming'
import type { EntityRecord, EntityType } from '../model/types'
import type { DbChangeProcessor } from './dbChangeProcessor'
import { LIVE_ENTITY_NAME_PREFIX } from './mutations'
import { isBareStubRecord, type TaskManagerStore } from './store'
import { sameUuid } from './uuid'

/** A Task/Project page in Logseq's DB: its lower-case `:block/name` and current uuid. */
export interface LiveEntityPage {
  name: string
  uuid: string
}

export interface ExternalSyncOptions {
  store: Pick<
    TaskManagerStore,
    | 'hasHydratedGraph'
    | 'graphEpoch'
    | 'tasksByLower'
    | 'projectsByLower'
    | 'getEntityByPageName'
    | 'getEntityByUuid'
  >
  processor: Pick<DbChangeProcessor, 'refreshExternalPages'>
  /** Whether Logseq's window can be seen. Nothing is read while it can't. */
  isVisible: () => boolean
  /** Whether a Tasks Hub or Task/Project view is open; only then are changes polled for. */
  hasOpenViews: () => boolean
  /** Time between two polls. Default `2500`. */
  pollMs?: number
  /** Least time between two checks asked for by `request()`. Default `1000`. */
  cooldownMs?: number
}

const DEFAULT_POLL_MS = 2500
const DEFAULT_COOLDOWN_MS = 1000
/** How soon a page that seems deleted is looked for again. */
const CONFIRM_MISSING_MS = 1000
/** A poll waits at least this many times as long as the last check took (slow, huge graphs). */
const POLL_COST_FACTOR = 20
const MAX_POLL_MS = 30_000
/** With more changed pages than this, one hydration is cheaper than reading each of them. */
const MAX_SINGLE_PAGE_READS = 100

/** Name and uuid (as a string, not Logseq's `{ $uuid$ }`) of every page of `entityType`. */
function liveEntityPagesQuery(entityType: EntityType): string {
  return `
    [:find ?page-name ?uuid-str
     :where
     [?p :block/name ?page-name]
     [(clojure.string/starts-with? ?page-name ${JSON.stringify(LIVE_ENTITY_NAME_PREFIX[entityType])})]
     [?p :block/uuid ?uuid]
     [(str ?uuid) ?uuid-str]]
  `
}

async function readLiveEntityPages(): Promise<LiveEntityPage[] | null> {
  const results = await Promise.all(
    (['task', 'project'] as const).map((type) =>
      logseq.DB.datascriptQuery(liveEntityPagesQuery(type))
    )
  )
  const pages: LiveEntityPage[] = []
  for (const rows of results as unknown[]) {
    if (!Array.isArray(rows)) return null
    for (const row of rows as unknown[]) {
      if (!Array.isArray(row)) continue
      const [name, uuid] = row as unknown[]
      if (typeof name === 'string' && typeof uuid === 'string') pages.push({ name, uuid })
    }
  }
  return pages
}

/**
 * Brings changes made to Task/Project files outside Logseq (another editor, a sync client) into the
 * store (T-21294).
 *
 * Logseq OG imports such a file into its DB but tells plugins nothing: `DB.onChanged` skips every
 * `:from-disk?` transaction. What it does do is give the page, and each page the file links to, a
 * new uuid (`logseq.graph-parser.extract`). So one cheap query, names and uuids without any content,
 * tells which records are outdated, and only those pages are read again, through
 * `DbChangeProcessor.refreshExternalPages`, which never stamps `edited::`.
 *
 * It looks on `request()` (route changes, window focus; at most once per cooldown) and by polling
 * while a view that shows entities is open. `pageOpened()` reads one page at once.
 */
export class ExternalSyncController {
  private readonly pollMs: number
  private readonly cooldownMs: number
  private pollTimer: ReturnType<typeof setTimeout> | null = null
  private requestTimer: ReturnType<typeof setTimeout> | null = null
  private running = false
  private lastCheckAt = -Infinity
  private lastCheckMs = 0
  private started = false
  /**
   * Pages (lower-case name → uuid, `''` when missing) already read again although the store still
   * differs, e.g. an empty page it doesn't keep. Not read again until that changes.
   */
  private handled = new Map<string, string>()
  /**
   * Cached pages the last check did not find. Editors and sync clients often replace a file by
   * deleting it first, so a page only counts as deleted when the next check misses it too.
   */
  private missing = new Set<string>()

  constructor(private readonly opts: ExternalSyncOptions) {
    this.pollMs = opts.pollMs ?? DEFAULT_POLL_MS
    this.cooldownMs = opts.cooldownMs ?? DEFAULT_COOLDOWN_MS
  }

  public start(): void {
    this.started = true
    this.schedulePoll()
  }

  /** Checks now, or when the cooldown of the last check ends. */
  public request(): void {
    if (!this.started || this.requestTimer) return
    const wait = Math.max(0, this.lastCheckAt + this.cooldownMs - Date.now())
    this.requestTimer = setTimeout(() => {
      this.requestTimer = null
      void this.check()
    }, wait)
  }

  /** A Task/Project page was just opened, from what the store had: read it again. */
  public pageOpened(pageName: string): void {
    if (!this.started || !this.opts.store.hasHydratedGraph) return
    void this.opts.processor.refreshExternalPages([pageName])
  }

  public resetForGraphChange(): void {
    this.handled.clear()
    this.missing.clear()
    if (this.requestTimer) clearTimeout(this.requestTimer)
    this.requestTimer = null
  }

  public destroy(): void {
    this.started = false
    if (this.pollTimer) clearTimeout(this.pollTimer)
    this.pollTimer = null
    this.resetForGraphChange()
  }

  private schedulePoll(): void {
    if (!this.started) return
    if (this.pollTimer) clearTimeout(this.pollTimer)
    const delay =
      this.missing.size > 0
        ? CONFIRM_MISSING_MS
        : Math.min(Math.max(this.pollMs, this.lastCheckMs * POLL_COST_FACTOR), MAX_POLL_MS)
    this.pollTimer = setTimeout(() => {
      this.pollTimer = null
      if (this.opts.hasOpenViews() || this.missing.size > 0) void this.check()
      else this.schedulePoll()
    }, delay)
  }

  /** Reads what changed outside Logseq into the store. Never rejects. */
  public async check(): Promise<void> {
    const { store, processor, isVisible } = this.opts
    if (this.running) return
    if (!this.started || !store.hasHydratedGraph || !isVisible()) {
      this.schedulePoll()
      return
    }
    this.running = true
    const epoch = store.graphEpoch
    const isStale = () => !this.started || store.graphEpoch !== epoch
    this.lastCheckAt = Date.now()
    try {
      const pages = await readLiveEntityPages()
      this.lastCheckMs = Date.now() - this.lastCheckAt
      if (!pages || isStale()) return
      const outdated = this.findOutdatedPages(pages)
      if (outdated.length === 0) return
      const done = await processor.refreshExternalPages(outdated, {
        hydrate: outdated.length > MAX_SINGLE_PAGE_READS,
      })
      if (!done && !isStale()) {
        for (const name of outdated) this.handled.delete(name.toLowerCase())
      }
    } catch (err) {
      console.warn('[logseq-advanced-task-manager] checking for external changes failed:', err)
    } finally {
      this.running = false
      this.schedulePoll()
    }
  }

  /**
   * Names of the pages to read again: changed or added ones, and missing ones once the next check
   * misses them too, or at once when another page has their ticket ID: the file was renamed, and both
   * records together would show as a duplicate ID.
   */
  private findOutdatedPages(pages: ReadonlyArray<LiveEntityPage>): string[] {
    const { store } = this.opts
    const outdated: string[] = []
    const differing = new Map<string, string>()
    const names = new Set<string>()
    const uuids = new Set<string>()
    for (const { name, uuid } of pages) {
      names.add(name)
      uuids.add(uuid.toLowerCase())
      // By uuid too: a rename in progress has moved the page but not the record yet.
      if (sameUuid(store.getEntityByPageName(name)?.uuid, uuid)) continue
      if (sameUuid(store.getEntityByUuid(uuid)?.uuid, uuid)) continue
      differing.set(name, uuid)
      if (this.handled.get(name) !== uuid) outdated.push(name)
    }
    let liveTicketIds: Set<string> | null = null
    const isRenamed = (ticketId: string): boolean => {
      liveTicketIds ??= new Set(
        pages.flatMap(({ name }) => {
          const known = store.getEntityByPageName(name)
          // An empty page made for a link with this ticket ID is no renamed file. The store may not
          // keep it (`findOrphanEntityPages`): then it was already read by an earlier check.
          const isEmpty = known ? isBareStubRecord(known) : this.handled.has(name)
          return isEmpty ? [] : (parseEntityPageName(name)?.ticketId ?? [])
        })
      )
      return liveTicketIds.has(ticketId)
    }
    const missing = new Set<string>()
    const checkMissing = ({ lowerName, originalName, uuid, ticketId }: EntityRecord) => {
      if (names.has(lowerName) || (uuid && uuids.has(uuid.toLowerCase()))) return
      if (this.handled.get(lowerName) === '') differing.set(lowerName, '')
      else if (!this.missing.has(lowerName) && !isRenamed(ticketId)) missing.add(lowerName)
      else {
        differing.set(lowerName, '')
        outdated.push(originalName)
      }
    }
    for (const task of store.tasksByLower.values()) checkMissing(task)
    for (const project of store.projectsByLower.values()) checkMissing(project)
    this.missing = missing
    this.handled = differing
    return outdated
  }
}
