import type { PageEntity } from '@logseq/libs/dist/LSPlugin'
import {
  COMMENTS_MARKER_KEY,
  findCommentsContainers,
  isCommentsContainerContent,
  primaryContainerUuid,
  NO_COMMENTS,
  readComments,
  summarizeComments,
  type CommentRecord,
  type CommentsContainer,
  type CommentsSummary,
} from '../model/comments'
import { normalizeLogseqStartOfWeek } from '../model/dates'
import {
  createEmptyGraphState,
  extractGraphStateFromSettings,
  maxNextEntityId,
  mergeGraphStateForWrite,
  sanitizeGraphState,
  withHubViewState,
  withoutHubViewState,
} from '../model/graphState'
import { hasUnclosedBracket, logseqLinkTargets, parseEntityPageName } from '../model/naming'
import { parseBlock1Meta } from '../model/latmBlock1'
import { meaningfulContentSignature, type SignatureBlock } from '../model/contentSignature'
import {
  isPropertiesBlock,
  parseBlock1PropertyFields,
  parseProjectProperties,
  parseTaskProperties,
} from '../model/properties'
import {
  chooseCanonicalEntity,
  detectTicketConflicts,
  isPageBlocksEmpty,
  type BlockLike,
  type TicketConflict,
} from '../model/reconcile'
import type {
  EntityRecord,
  EntityType,
  GraphState,
  HubViewState,
  PluginSettings,
  ProjectRecord,
  TaskRecord,
} from '../model/types'
import {
  buildMergedSettings,
  DEFAULT_SETTINGS,
  getDefaultStatusName,
} from '../model/workflows'
import {
  GraphStatePersistence,
  type ReadGraphStateResult,
  type ReadGraphStateStatus,
} from './graphState'
import { isGraphChangedError } from './graphChanged'
import {
  findOrphanEntityPages,
  findReindexedPage,
  hasPageProperties,
  isOrphanPage,
  readEmptyPageCause,
} from './pageEmptiness'
import { findPagesWithoutFileProperties } from './pageFile'
import { normalizeUuid, pageTreeId, sameUuid } from './uuid'

type StoreListener = () => void

/** A cached entity whose page was found renamed (`TaskManagerStore.setPageMovedListener`). */
export interface EntityPageMove {
  entityType: EntityType
  ticketId: string
  from: string
  to: string
}

/**
 * What a store notification changed (S6.7), exposed as `store.lastChange` for the
 * `version` it was delivered at. Mounted views use it to patch the edited row in place instead
 * of re-rendering: Tasks lists any `task-updated` change, the Projects pane and entity pages only
 * a comment being added or removed (`isCommentsOnlyChange`).
 *
 * - `task-updated`: exactly one existing Task record was replaced (same `lowerName`) since
 *   the previous notification. `prev` is the record as of that previous notification, so a
 *   view rendered at `version - 1` can compare against it.
 * - `project-updated`: the same for one existing Project record.
 * - `full`: everything else (several entities, creates, deletes, renames, graph state,
 *   settings, hydration, graph switches, or any plain `notify()`).
 *
 * Changes noted between two notifications merge: two updates of the same entity stay one
 * update (first `prev`, last `next`); any other combination becomes `full`. A
 * `batch()` delivers what it accumulated, so a batch that touched one task stays
 * `task-updated` and a multi-entity batch is `full`.
 */
export type StoreChange =
  | { kind: 'full'; version: number }
  | {
      kind: 'task-updated'
      version: number
      lowerName: string
      prev: TaskRecord
      next: TaskRecord
    }
  | {
      kind: 'project-updated'
      version: number
      lowerName: string
      prev: ProjectRecord
      next: ProjectRecord
    }

export type TaskUpdatedChange = Extract<StoreChange, { kind: 'task-updated' }>
export type EntityUpdatedChange = Exclude<StoreChange, { kind: 'full' }>

type PendingStoreChange =
  | { kind: 'full' }
  | { kind: 'task-updated'; lowerName: string; prev: TaskRecord; next: TaskRecord }
  | { kind: 'project-updated'; lowerName: string; prev: ProjectRecord; next: ProjectRecord }

const FULL_CHANGE: PendingStoreChange = { kind: 'full' }

/** Entities whose loaded comments are kept in memory (`TaskManagerStore.loadComments`). */
const MAX_CACHED_COMMENT_PAGES = 50

/**
 * What the startup query reads of each comments container: its own block, the page it sits on, and
 * its children as bare ids, so no comment body is loaded. DataScript follows these links entity by
 * entity; the equivalent joins would scan every block. (A pull returns at most 1000 children; the
 * count is exact once the page is read.)
 */
const COMMENT_CONTAINER_PULL =
  '(pull ?c [:block/uuid :block/content {:block/parent [:block/name]} {:block/_parent [:db/id]}])'

/** Containers via the page Logseq indexes the marker property under (`:block/refs`). */
const COMMENT_CONTAINERS_QUERY = `
  [:find ${COMMENT_CONTAINER_PULL}
   :where
   [?ref :block/name "${COMMENTS_MARKER_KEY}"]
   [?c :block/refs ?ref]]
`

/** The same without that index, for graphs with `:property-pages/enabled? false`; a full scan. */
const COMMENT_CONTAINERS_SCAN_QUERY = `
  [:find ${COMMENT_CONTAINER_PULL}
   :where
   [?c :block/properties ?props]
   [(get ?props :${COMMENTS_MARKER_KEY}) ?marker]]
`

/** A page's loaded comments and the primary container they were read from. */
interface LoadedComments {
  comments: CommentRecord[]
  containerUuid: string | null
  /** When a local write left these comments, until a read of the page confirms it. */
  writtenAt?: number
}

/** A page's comments and the `commentsRevision` they are from. */
export interface CommentsRead {
  comments: readonly CommentRecord[]
  /** `null` when the page could not be read (yet), so `comments` says nothing about it. */
  revision: number | null
}

const NOTHING_READ: CommentsRead = { comments: [], revision: null }

/** A pulled container as Logseq's plugin API returns it (keywords become plain names). */
interface PulledCommentContainer {
  uuid?: unknown
  content?: string
  parent?: { name?: string } | null
  _parent?: unknown[]
}

function toLoadedComments(containers: ReadonlyArray<CommentsContainer>): LoadedComments {
  return {
    comments: readComments(containers),
    containerUuid: summarizeComments(containers).commentsBlockUuid,
  }
}

interface PreBlockRow {
  pageLower: string
  content: string
}

export interface HydrateResult {
  ok: boolean
  graphUrl: string | null
  totalPages: number
  taskCount: number
  projectCount: number
  preBlockCount: number
  preBlocksOk: boolean
  changed: boolean
  graphStateFound: boolean
  graphStateStatus: ReadGraphStateStatus
  tasksPageExists: boolean
}

/**
 * Whether a read and a locally written record describe the same entity state (`null` = no
 * page). Ignores what a read legitimately fills in or reformats without contradicting the
 * write: the raw Block 1 text (Logseq may normalize it) and the page uuid. Order and status
 * history are compared as parsed from Block 1's `latm` comment.
 */
function sameEntityState(a: EntityRecord | null, b: EntityRecord | null): boolean {
  if (a === null || b === null) return a === b
  const comparable = (r: EntityRecord): string => {
    const fields: Record<string, unknown> = { ...r }
    for (const key of ['rawBlock1Content', 'hasPropertiesBlock', 'uuid']) {
      delete fields[key]
    }
    return JSON.stringify(Object.keys(fields).sort().map((key) => [key, fields[key]]))
  }
  return comparable(a) === comparable(b)
}

/**
 * Whether `change` is only a comment being added, edited or deleted: nothing else differs but the
 * comments summary and the `edited::` stamp that goes with it.
 */
export function isCommentsOnlyChange({ prev, next }: EntityUpdatedChange): boolean {
  const { commentCount, commentsBlockUuid, editedAt } = next
  return (
    prev.uuid?.toLowerCase() === next.uuid?.toLowerCase() &&
    sameEntityState({ ...prev, commentCount, commentsBlockUuid, editedAt }, next)
  )
}

/** Whether both maps hold the same records, a re-indexed page's new uuid aside (nothing shows it). */
function areRecordMapsEqual<T extends EntityRecord>(
  a: Map<string, T>,
  b: Map<string, T>
): boolean {
  if (a.size !== b.size) return false
  for (const [key, valA] of a.entries()) {
    const valB = b.get(key)
    if (!valB) return false
    if (JSON.stringify({ ...valA, uuid: valB.uuid }) !== JSON.stringify(valB)) return false
  }
  return true
}

/** Logseq's own page properties of `page`: the raw text values where it has them. */
function reportedProperties(page: PageEntity): Record<string, unknown> | null {
  const { propertiesTextValues } = page as unknown as { propertiesTextValues?: Record<string, unknown> }
  return propertiesTextValues ?? (page.properties as Record<string, unknown> | undefined) ?? null
}

function hasReportedProperties(page: PageEntity): boolean {
  return hasPageProperties(page.properties) || hasPageProperties(reportedProperties(page))
}

/** `page` without the properties Logseq reports for it (`findPagesWithoutFileProperties`). */
function withoutProperties<T extends PageEntity>(page: T): T {
  return { ...page, properties: undefined, propertiesTextValues: undefined }
}

/**
 * Whether `record` is a bare stub: a Task/Project-named page with no Block 1 content and no
 * properties, such as the empty page Logseq OG creates when a stale name is visited (DT-4).
 * Plugin-created entities always have a properties Block 1.
 */
export function isBareStubRecord(record: EntityRecord): boolean {
  return !record.hasPropertiesBlock && !record.rawBlock1Content?.trim()
}

/**
 * Whether `record` is only the empty page Logseq OG made for a link it cut short
 * (`logseqLinkTargets`) to another of the `sameTicket` entities. Never cached: it would show as a
 * second page with the ticket ID. Logseq keeps that page after the entity is renamed, when only its
 * unclosed bracket still tells what it is.
 */
function isCutShortLinkStub(record: EntityRecord, sameTicket: readonly EntityRecord[]): boolean {
  if (!isBareStubRecord(record)) return false
  const unclosed = hasUnclosedBracket(record.lowerName)
  return sameTicket.some(
    (e) =>
      e.lowerName !== record.lowerName &&
      ((unclosed && !isBareStubRecord(e)) ||
        logseqLinkTargets(e.lowerName).some((name) => name.trim() === record.lowerName))
  )
}

export class TaskManagerStore {
  public tasksByLower = new Map<string, TaskRecord>()
  public projectsByLower = new Map<string, ProjectRecord>()
  public entitiesByTicketId = new Map<string, EntityRecord>()
  private entitiesByTicketIdAll = new Map<string, EntityRecord[]>()
  /** Lower-cased page uuid → `lowerName` of the cached entity (see `getEntityByUuid`). */
  private lowerNameByUuid = new Map<string, string>()
  /**
   * T-21294: page uuids (lower-cased) Logseq replaced, old → new. Logseq OG gives a page a new uuid
   * whenever it re-parses, from disk, that page's file or any file linking to it, so records,
   * mounted views and open pickers routinely hold an outdated one. `reindexRoots` maps every
   * later uuid of a page to its first known one (`pageLockKey`). Cleared on graph change.
   */
  private reindexedUuids = new Map<string, string>()
  private reindexRoots = new Map<string, string>()
  /**
   * Lower-cased names of pages whose entity was moved to a different ticket ID (duplicate-ID
   * reassignment, `markTicketReassigned`). `getLiveEntity` never guesses another holder of the
   * old ticket ID for these: after `Tasks/(T-1) Foo` became `Tasks/(T-9) Foo`, the old name must
   * not resolve to the remaining `Tasks/(T-1) Bar`. Cleared on graph change, and per name once a
   * real (non-stub) entity is cached under it again.
   */
  private reassignedNames = new Set<string>()
  /**
   * What each Task/Project converted this session (U-22) became, by lower-cased old name, so the
   * old name redirects like a pre-rename one (`host/staleEntityRedirect.ts`). `pageName` is the
   * name at conversion; `uuid` finds the page if it was renamed or converted since.
   */
  private convertedPages = new Map<string, { pageName: string; uuid?: string }>()
  private pageMovedListener: ((move: EntityPageMove) => void) | null = null
  private reindexedPageReader: ((pageName: string) => Promise<boolean>) | null = null
  private openPageNames: (() => ReadonlySet<string>) | null = null
  private labelsCache = new Set<string>()
  /**
   * Stale-read guard (B2.4). Every in-memory entity write that does not come from a Logseq
   * read (`upsertLocalEntity`, `upsertLocalEntities`, `removeLocalEntity`,
   * `renameLocalEntity`: mutation results) is recorded here as unconfirmed, keyed by lower-case
   * page name: the record as written (`null` for a removal or a rename's old name) and when.
   * A read can be older than such a write: it was in flight when the write landed (a startup
   * settle hydration, the `DB.onChanged` refresh of a just-created task), or Logseq still
   * served the pre-write page to a read issued after it. So for `localWriteConfirmMs` after a
   * local write, `refreshPages` / `hydrate` do not apply a read that disagrees with it
   * (`sameEntityState`): the local state stays and the page is re-read once the window ends
   * (`scheduleUnconfirmedRecheck`), when a disagreeing read (a genuine external edit) applies
   * normally. A read that agrees confirms and clears the entry. The comments summary only counts
   * while a comment write itself is unconfirmed (`LoadedComments.writtenAt`): any other write says
   * nothing about the page's comments, so a comment changed elsewhere shows at once. Cleared by
   * `resetForGraphChange()`.
   */
  private unconfirmedWrites = new Map<
    string,
    { record: EntityRecord | null; pageName: string; at: number }
  >()
  /** How long a local write overrides disagreeing reads; see `unconfirmedWrites`. */
  public localWriteConfirmMs = 5000
  private recheckPageNames = new Map<string, string>()
  /**
   * U-7: meaningful-content signature (`meaningfulContentSignature`) of each entity page, by
   * lower name, as last read by `refreshPages` / `primeContentBaseline`.
   */
  private contentSignatures = new Map<string, string>()
  /**
   * U-7: the signature each page's current `edited::` stamp accounts for: set when a page is
   * first opened (`primeContentBaseline`), when `edited::` is stamped, and when content changes
   * without a user edit (own writes, undo/redo; `acceptContentSignature`). A settled hand edit
   * whose signature still equals it was blank-only and is not stamped. In memory only: a page
   * without one is treated as meaningfully changed (stamped, as before U-7).
   */
  private stampedContentSignatures = new Map<string, string>()
  /**
   * Loaded comments by lower-cased page uuid (which a rename keeps), least recently used first,
   * at most `MAX_CACHED_COMMENT_PAGES`. Only pages in here have their comments kept current by
   * `refreshPages`; every other record just carries its `CommentsSummary`.
   */
  private commentCache = new Map<string, LoadedComments>()
  private commentLoads = new Map<string, Promise<CommentsRead>>()
  /**
   * Orders page reads and comment writes, which can finish in another order than they started: a
   * read takes the next number before it asks Logseq (`beginCommentsRead`), a local write when it
   * landed. `commentsAsOf` holds, by lower-cased page uuid, the number of what is in memory; a read
   * with a lower one saw older comments and must not replace them (`claimComments`).
   */
  private commentClock = 0
  private commentsAsOf = new Map<string, number>()
  /** The number of the last hydration's own read, which counts for every page. */
  private commentsHydratedAt = 0
  /** Pages whose `primeContentBaseline` read is in flight (one read per page at a time). */
  private primingContentBaselines = new Set<string>()
  private recheckTimer: ReturnType<typeof setTimeout> | null = null
  private recheckDueAt = 0
  /**
   * An entity's `labels` changed since the last `rebuildLabels()`. Entity upserts/removes
   * that keep every label as it was (status, priority, dates, custom order, ...) leave it
   * false, so they never pay for the O(N) label scan; `allLabels` rebuilds lazily on read.
   */
  private labelsDirty = false
  /** Every label in use (entity labels plus configured `labelColors`), rebuilt lazily. */
  public get allLabels(): Set<string> {
    if (this.labelsDirty) this.rebuildLabels()
    return this.labelsCache
  }
  public set allLabels(labels: Set<string>) {
    this.labelsCache = labels
    this.labelsDirty = false
  }
  public dateFormat = 'MMM do, yyyy'
  public startOfWeek = 0
  public settings: PluginSettings = DEFAULT_SETTINGS
  public version = 0
  /** What the notification that produced `version` changed; see `StoreChange`. */
  public lastChange: StoreChange = { kind: 'full', version: 0 }
  public hasHydratedGraph = false
  public lastHydratedGraphUrl: string | null = null
  /** Display name of the graph last hydrated (for user-facing messages); null until hydrated. */
  public lastHydratedGraphName: string | null = null
  public isInitialLoading = false

  private listeners = new Set<StoreListener>()
  /** Changes noted since the last delivered notification (`null` = none yet). */
  private pendingChange: PendingStoreChange | null = null
  private hydrating: Promise<HydrateResult> | null = null
  private rehydrateRequested = false
  private rawLocalSettings: Record<string, unknown> = {}
  private graphState: GraphState | null = null
  private graphStateLoadedFromPage = false
  /**
   * True once this graph's on-disk `[[Tasks]]` metadata is known: either a
   * `latm-state` comment was read (`found`), or a hydration with graph pages
   * confirmed it is absent (`no-page` / `empty-page` / `no-metadata`). Stays false
   * while hydrating and after `error` / `unavailable` reads. Until then
   * `updateGraphState()` only updates memory, so pre-hydration defaults can never
   * clobber an existing metadata block. Reset on graph change.
   */
  private graphStateSettled = false
  private epoch = 0
  /** Nesting depth of active `batch()` calls in the current graph epoch (0 = not batching). */
  private batchDepth = 0
  /** A `notify()` was deferred by an active batch; the outermost batch flushes it. */
  private batchDirty = false
  /** An in-memory durable (`latm-state`) change made before settling that still needs persisting. */
  private pendingGraphStatePersist = false
  /** An in-memory `hubViewState` change made before settling that still needs persisting. */
  private pendingHubViewPersist = false
  private lastDedupeKey = ''
  private lastDedupeAt = 0
  private graphPersistence = new GraphStatePersistence()

  public get hasLoadedGraphStateFromPage(): boolean {
    return this.graphStateLoadedFromPage
  }

  /**
   * Monotonic counter bumped by `resetForGraphChange()`. Multi-step writes capture it up
   * front and stop (see `EntityMutations`) once it moves on: after a graph switch every
   * Logseq API call targets the NEW graph, so the rest of the old operation must not run.
   */
  public get graphEpoch(): number {
    return this.epoch
  }

  /** Whether `[[Tasks]]` graph state has settled, i.e. writes to `[[Tasks]]` are allowed. */
  public get hasSettledGraphState(): boolean {
    return this.graphStateSettled
  }

  /**
   * Marks on-disk graph state as settled. When metadata was found on disk it wins
   * and any pre-settle in-memory change is dropped (the caller has already applied
   * the disk state), except higher `nextTaskId` / `nextProjectId` counters, which the
   * caller keeps and re-persists (`withPreservedIdCounters`). When it was confirmed
   * absent, a pending pre-settle change is flushed so the user's early edit is not lost.
   */
  private settleGraphState(foundOnDisk: boolean): void {
    this.graphStateSettled = true
    const state = this.graphState
    const flushDurable = !foundOnDisk && this.pendingGraphStatePersist && state !== null
    const flushHubView = !foundOnDisk && this.pendingHubViewPersist && Boolean(state?.hubViewState)
    this.pendingGraphStatePersist = false
    this.pendingHubViewPersist = false
    if (!state || !(flushDurable || flushHubView)) return
    this.graphStateLoadedFromPage = true
    if (flushDurable) this.persistGraphState(state)
    if (flushHubView) this.persistHubViewState(state.hubViewState)
  }

  /**
   * `disk` with `nextTaskId` / `nextProjectId` raised to the in-memory values when those are
   * higher (DT-3). Every other field of `disk` wins as usual, but the ID counters only ever
   * move forward: a pre-settle bump (a create that ran before `[[Tasks]]` was read) must not
   * be lowered by the older disk value, or the next create could reuse that ID. `raised`
   * tells the caller to persist the result so disk catches up.
   */
  private withPreservedIdCounters(disk: GraphState): { state: GraphState; raised: boolean } {
    const local = this.graphState
    if (!local) return { state: disk, raised: false }
    const nextTaskId = maxNextEntityId(disk.nextTaskId, local.nextTaskId)
    const nextProjectId = maxNextEntityId(disk.nextProjectId, local.nextProjectId)
    if (nextTaskId === disk.nextTaskId && nextProjectId === disk.nextProjectId) {
      return { state: disk, raised: false }
    }
    return {
      state: {
        ...disk,
        ...(nextTaskId !== undefined ? { nextTaskId } : {}),
        ...(nextProjectId !== undefined ? { nextProjectId } : {}),
      },
      raised: true,
    }
  }

  /**
   * The `nextTaskId` / `nextProjectId` floor stored on `[[Tasks]]`, read directly for an ID
   * allocation that runs before graph state has settled (DT-3): until then `settings` lacks
   * the on-disk counter, so a create could reuse the ID of a deleted entity. `undefined` when
   * `[[Tasks]]` holds no counter. Throws when `[[Tasks]]` cannot be read (`error` /
   * `unavailable`), since allocating without the floor could reuse an ID. Never writes, and
   * never advances the persistence merge base (`updateBase: false`): `graphState` is still empty
   * defaults here, so a base equal to disk would let a later settle write those defaults over
   * `[[Tasks]]` (M-02).
   */
  public async readDiskNextEntityId(entityType: EntityType): Promise<number | undefined> {
    const res = await this.graphPersistence.readFromTasksPage(this.settings.defaultHubGroupBy, {
      updateBase: false,
    })
    if (res.status === 'error' || res.status === 'unavailable') {
      throw new Error('Could not read [[Tasks]] to pick a free ID. Try again in a moment.')
    }
    const state = res.found ? res.state : null
    return entityType === 'task' ? state?.nextTaskId : state?.nextProjectId
  }

  /**
   * Schedules the debounced write of the `latm-hub-view` block (never `latm-state`).
   * Hub tab/pane/layout/filter clicks only change this, so they never rewrite the
   * durable `latm-state` block.
   */
  private persistHubViewState(hubViewState: HubViewState | undefined): void {
    if (!hubViewState) return
    this.graphPersistence.scheduleHubViewWrite(hubViewState, this.settings.defaultHubGroupBy)
  }

  /**
   * Writes any debounced `[[Tasks]]` change now and waits for queued writes (called
   * from `logseq.beforeunload`, so quitting right after a Hub click keeps it).
   */
  public async flushPendingWrites(): Promise<void> {
    await this.graphPersistence.flushPendingHubViewWrite()
  }

  /**
   * Queues a read-and-merge write of the durable part of `state` to `latm-state`. When
   * the merge picked up changes synced from another machine, they are adopted in memory
   * (and the UI is notified) without another write; the written state already
   * contains them.
   */
  private persistGraphState(state: GraphState): void {
    const epoch = this.epoch
    void this.graphPersistence.writeToTasksPage(state, {
      defaultHubGroupBy: this.settings.defaultHubGroupBy,
      onMerged: (merged) => this.adoptMergedGraphState(epoch, state, merged),
    })
  }

  /**
   * Adopts the state a write actually stored. If memory moved on since `sent` was
   * queued (a newer local edit whose own write is still pending), that edit is
   * rebased onto `merged` with the same 3-way merge instead of being overwritten.
   */
  private adoptMergedGraphState(epoch: number, sent: GraphState, merged: GraphState): void {
    if (epoch !== this.epoch) return
    const current = this.graphState
    const defaultHubGroupBy = this.settings.defaultHubGroupBy
    // `merged` is durable-only: rebase durable fields, keep the in-memory Hub view.
    const sentDurable = withoutHubViewState(sent)
    const currentDurable = current ? withoutHubViewState(current) : null
    const nextDurable =
      currentDurable && JSON.stringify(currentDurable) !== JSON.stringify(sentDurable)
        ? mergeGraphStateForWrite(sentDurable, merged, currentDurable, defaultHubGroupBy)
        : merged
    const next = sanitizeGraphState(
      withHubViewState(nextDurable, current?.hubViewState),
      defaultHubGroupBy
    )
    if (current && JSON.stringify(current) === JSON.stringify(next)) return
    this.graphState = next
    this.settings = buildMergedSettings(this.rawLocalSettings, next)
    this.rebuildLabels()
    this.notify()
  }

  private deduplicateGraphStateIfNeeded(state: GraphState, duplicateCount: number): void {
    const key = `${duplicateCount}:${JSON.stringify(state)}`
    const now = Date.now()
    if (this.lastDedupeKey === key && now - this.lastDedupeAt < 10_000) {
      return
    }
    this.lastDedupeKey = key
    this.lastDedupeAt = now
    this.persistGraphState(state)
  }

  public subscribe(listener: StoreListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /**
   * Runs `fn` with store notifications deferred: every `notify()` (including those from
   * `upsertLocalEntity` / `removeLocalEntity` / `renameLocalEntity` / `updateGraphState`)
   * made while it runs is collapsed into at most one `notify()` when
   * the outermost batch settles (resolves or rejects), so a multi-entity loop re-renders
   * mounted views once instead of once per entity. Re-entrant: nested batches only flush
   * at depth 0. Explicit (not microtask coalescing) because each loop step awaits Logseq IPC.
   *
   * A graph switch (`resetForGraphChange()`) clears the batch state and notifies at once;
   * a batch started in the old epoch then never decrements the new depth nor flushes a
   * stale `notify()` into the new graph.
   */
  public async batch<T>(fn: () => Promise<T>): Promise<T> {
    const epoch = this.epoch
    this.batchDepth++
    try {
      return await fn()
    } finally {
      if (this.epoch === epoch && this.batchDepth > 0) {
        this.batchDepth--
        if (this.batchDepth === 0) {
          if (this.batchDirty) {
            this.batchDirty = false
            // Delivers what the batch noted (one task's update stays `task-updated`).
            this.deliver()
          }
        }
      }
    }
  }

  /**
   * Bumps `version` and calls listeners; deferred to the outermost `batch()` while batching.
   * A plain `notify()` is always a `full` change (see `StoreChange`).
   */
  public notify(): void {
    this.noteChange(FULL_CHANGE)
    this.deliver()
  }

  /** Records a change for the next delivered notification, merging per `StoreChange`. */
  private noteChange(change: PendingStoreChange): void {
    const pending = this.pendingChange
    if (pending === null) {
      this.pendingChange = change
    } else if (
      pending.kind !== 'full' &&
      change.kind === pending.kind &&
      change.lowerName === pending.lowerName
    ) {
      this.pendingChange = { ...pending, next: change.next } as PendingStoreChange
    } else {
      this.pendingChange = FULL_CHANGE
    }
  }

  /** Notes the replacement of `prev` by `record`: an update when both are the same page. */
  private noteEntityReplaced(prev: EntityRecord | undefined, record: EntityRecord): void {
    const { lowerName, entityType } = record
    const isUpdate = prev?.lowerName === lowerName && prev.entityType === entityType
    this.noteChange(
      isUpdate
        ? ({ kind: `${entityType}-updated`, lowerName, prev, next: record } as PendingStoreChange)
        : FULL_CHANGE
    )
  }

  /** Delivers the noted changes: bumps `version`, sets `lastChange`, calls listeners. */
  private deliver(): void {
    if (this.batchDepth > 0) {
      this.batchDirty = true
      return
    }
    this.version++
    const change = this.pendingChange ?? FULL_CHANGE
    this.pendingChange = null
    this.lastChange = { ...change, version: this.version }
    for (const fn of this.listeners) {
      try {
        fn()
      } catch (err) {
        console.error('[logseq-advanced-task-manager] store listener error:', err)
      }
    }
  }

  public updateSettings(raw: Record<string, unknown> | undefined | null): void {
    const src = raw ?? {}
    this.rawLocalSettings = {
      hideRawPropertiesOnEntityPages: src.hideRawPropertiesOnEntityPages,
      defaultHubGroupBy: src.defaultHubGroupBy,
      showCompletedByDefault: src.showCompletedByDefault,
      enableLinkedTodoSync: src.enableLinkedTodoSync,
      newTaskShortcut: src.newTaskShortcut,
      showNotifications: src.showNotifications,
      showErrorNotifications: src.showErrorNotifications,
      showInfoNotifications: src.showInfoNotifications,
    }
    this.settings = buildMergedSettings(this.rawLocalSettings, this.graphState)
    this.rebuildLabels()
    this.notify()
  }

  public getGraphState(): GraphState {
    return this.graphState
      ? extractGraphStateFromSettings(buildMergedSettings(this.rawLocalSettings, this.graphState))
      : extractGraphStateFromSettings(this.settings)
  }

  /**
   * Applies `patch` in memory and persists it. Durable fields (every key except
   * `hubViewState`) are written to `latm-state` via a read-and-merge write; a changed
   * `hubViewState` is written separately to the debounced `latm-hub-view` block, so a
   * `{ hubViewState }`-only patch never rewrites `latm-state`.
   */
  public updateGraphState(
    patch: Partial<GraphState>,
    opts: { persist?: boolean; notify?: boolean } = {}
  ): void {
    const current = this.getGraphState()
    const next = sanitizeGraphState(
      {
        ...current,
        ...patch,
      },
      this.settings.defaultHubGroupBy
    )
    const touchesDurable = Object.keys(patch).some((key) => key !== 'hubViewState')
    const hubViewChanged =
      'hubViewState' in patch &&
      JSON.stringify(current.hubViewState) !== JSON.stringify(next.hubViewState)
    this.graphState = next
    this.settings = buildMergedSettings(this.rawLocalSettings, next)
    this.rebuildLabels()
    if (!this.graphStateSettled) {
      // On-disk state unknown (still hydrating, or the last read failed): keep the
      // change in memory only; `settleGraphState()` decides whether it is flushed.
      if (opts.persist !== false) {
        if (touchesDurable) this.pendingGraphStatePersist = true
        if (hubViewChanged) this.pendingHubViewPersist = true
      }
    } else {
      this.graphStateLoadedFromPage = true
      if (opts.persist !== false) {
        if (touchesDurable) this.persistGraphState(next)
        if (hubViewChanged) this.persistHubViewState(next.hubViewState)
      }
    }
    if (opts.notify !== false) {
      this.notify()
    }
  }

  /**
   * Re-reads `[[Tasks]]` (after `DB.onChanged`) and adopts external changes. Each of
   * the two blocks is checked for being our own write separately: a self-written
   * `latm-state` keeps the in-memory durable state, a self-written (or still pending)
   * `latm-hub-view` keeps the in-memory Hub view; if both are self-writes nothing
   * happens.
   */
  public async refreshGraphStateFromTasksPage(): Promise<boolean> {
    const epoch = this.epoch
    const defaultHubGroupBy = this.settings.defaultHubGroupBy
    const readRes = await this.graphPersistence.readFromTasksPage(defaultHubGroupBy)
    // A read that spanned a graph switch belongs to the old graph: adopting (and re-persisting)
    // it would write its ID counters and state onto the new graph's `[[Tasks]]` (M-03).
    if (epoch !== this.epoch) return false
    if (!readRes.found || !readRes.state) return false
    const current = this.graphState
    const durableIsSelf =
      current !== null &&
      readRes.rawComment !== null &&
      !readRes.hasDuplicates &&
      this.graphPersistence.isSelfWrite(readRes.rawComment, current)
    const hubViewIsSelf = current !== null && this.isHubViewUnchangedOrPending(readRes, current)
    if (durableIsSelf && hubViewIsSelf) {
      return false
    }
    // Adopting the disk copy never lowers an in-memory ID counter (DT-3).
    const preserved = durableIsSelf
      ? { state: readRes.state, raised: false }
      : this.withPreservedIdCounters(readRes.state)
    const next = sanitizeGraphState(
      withHubViewState(
        durableIsSelf && current ? current : preserved.state,
        hubViewIsSelf && current ? current.hubViewState : readRes.state.hubViewState
      ),
      defaultHubGroupBy
    )
    const prevJson = JSON.stringify(this.getGraphState())
    const nextJson = JSON.stringify(next)
    this.graphState = next
    this.graphStateLoadedFromPage = true
    this.settleGraphState(true)
    // The duplicate repair below writes `next` (counters included) itself.
    if (preserved.raised && !readRes.hasDuplicates) this.persistGraphState(next)
    this.settings = buildMergedSettings(this.rawLocalSettings, next)
    if (readRes.hasDuplicates) {
      this.deduplicateGraphStateIfNeeded(next, readRes.duplicateCount)
    }
    if (readRes.hubViewHasDuplicates) {
      this.persistHubViewState(next.hubViewState)
    }
    if (prevJson === nextJson) {
      return false
    }
    this.rebuildLabels()
    this.notify()
    return true
  }

  /**
   * Whether the Hub view read from `[[Tasks]]` must not replace `current.hubViewState`:
   * a `latm-hub-view` write is still pending (memory is newer), the block is our own
   * write, or (no such block) memory has no Hub view either.
   */
  private isHubViewUnchangedOrPending(readRes: ReadGraphStateResult, current: GraphState): boolean {
    if (this.graphPersistence.hasPendingHubViewWrite()) return true
    if (readRes.rawHubViewComment === null) {
      return JSON.stringify(readRes.state?.hubViewState) === JSON.stringify(current.hubViewState)
    }
    return (
      !readRes.hubViewHasDuplicates &&
      this.graphPersistence.isHubViewSelfWrite(
        readRes.rawHubViewComment,
        current.hubViewState,
        this.settings.defaultHubGroupBy
      )
    )
  }

  public getEntityByPageName(pageName: string | null | undefined): EntityRecord | null {
    if (!pageName) return null
    const lower = pageName.trim().toLowerCase()
    return this.tasksByLower.get(lower) ?? this.projectsByLower.get(lower) ?? null
  }

  /**
   * `getEntityByPageName`, resolving a stale pre-rename name to the live entity by ticket ID
   * (DT-4): `Tasks/(T-1) Alpha` resolves to the live `Tasks/(T-1) Beta`. Applies only to a
   * parseable Task/Project name, and only when exactly one other entity of the same type holds
   * that ticket ID, so duplicate ticket IDs never resolve to an arbitrary page. A name the store
   * holds resolves to itself, unless that record is a bare stub (`isBareStubRecord`: the empty page
   * Logseq creates when an old name is visited) and one real entity holds its ticket ID.
   * A name whose entity was reassigned to a new ticket ID (`markTicketReassigned`) never
   * resolves to another holder of the old ID.
   * Callers that navigate must still confirm the stale page is really gone or empty
   * (`resolveStaleEntityTarget`): during a native rename the route or link can show the new name
   * before the store has moved the record.
   */
  public getLiveEntity(pageName: string | null | undefined): EntityRecord | null {
    const exact = this.getEntityByPageName(pageName)
    const parsed = parseEntityPageName(pageName)
    if (!parsed || (exact && !isBareStubRecord(exact))) return exact
    // The entity under this name moved to another ticket ID: other holders of the old ID are
    // unrelated pages, never its new name (M-16).
    if (this.reassignedNames.has(parsed.lowerName)) return exact
    const others = this.getEntitiesByTicketId(parsed.ticketId).filter(
      (e) => e.entityType === parsed.entityType && e.lowerName !== parsed.lowerName
    )
    const real = others.filter((e) => !isBareStubRecord(e))
    if (real.length === 1) return real[0]
    if (!exact && others.length === 1) return others[0]
    return exact
  }

  /**
   * The cached entity of the page with this uuid, whatever it is named now. A uuid the page had
   * before Logseq re-indexed it (`reindexedUuids`) finds it too, so the record's own `uuid` can differ.
   */
  public getEntityByUuid(uuid: string | null | undefined): EntityRecord | null {
    let key = uuid?.toLowerCase()
    for (const seen = new Set<string>(); key && !seen.has(key); key = this.reindexedUuids.get(key)) {
      const record = this.getEntityByCurrentUuid(key)
      if (record) return record
      seen.add(key)
    }
    return null
  }

  /** `getEntityByUuid` for the uuid Logseq uses now only: what a page read with that uuid is about. */
  private getEntityByCurrentUuid(uuid: string): EntityRecord | null {
    const record = this.getEntityByPageName(this.lowerNameByUuid.get(uuid.toLowerCase()))
    return record && sameUuid(record.uuid, uuid) ? record : null
  }

  /**
   * A key for queuing work on one page that stays the same when Logseq re-indexes it: the page's
   * first known uuid. Anything that never replaced a uuid (a page name) is returned as is.
   */
  public pageLockKey(uuid: string): string {
    const key = uuid.toLowerCase()
    return this.reindexRoots.get(key) ?? key
  }

  /**
   * Points `pageName`'s record at the uuid its page has now, keeping everything else. For a write
   * that just found the page re-indexed while a read of it is held back (`unconfirmedWrites`).
   */
  public adoptPageUuid(pageName: string, uuid: string): void {
    const record = this.getEntityByPageName(pageName)
    if (!record || sameUuid(record.uuid, uuid)) return
    this.applyLocalUpsert({ ...record, uuid })
    this.noteChange(FULL_CHANGE)
  }

  /** `record`, with the uuid that replaced its own if the page was re-indexed since it was read. */
  private withCurrentUuid<T extends EntityRecord>(record: T): T {
    if (!record.uuid || !this.reindexedUuids.has(record.uuid.toLowerCase())) return record
    const current = this.getEntityByUuid(record.uuid)
    return current?.uuid ? { ...record, uuid: current.uuid } : record
  }

  /** Remembers that `prev`'s page now has `record`'s uuid, and keeps its loaded comments. */
  private noteReindexed(prev: EntityRecord | undefined, record: EntityRecord): void {
    const from = prev?.uuid?.toLowerCase()
    const to = record.uuid?.toLowerCase()
    // An empty page at the name is one Logseq made for a link to it, not the entity's page.
    if (!from || !to || from === to || isBareStubRecord(record)) return
    this.reindexedUuids.delete(to)
    this.reindexedUuids.set(from, to)
    const root = this.pageLockKey(from)
    if (root !== to) this.reindexRoots.set(to, root)
    const comments = this.commentCache.get(from)
    if (comments && !this.commentCache.has(to)) this.commentCache.set(to, comments)
  }

  /**
   * The page of `entity`, a record from earlier, as cached now: renamed (same uuid) or re-indexed (same
   * name, new uuid). `null` when it is gone, never another page that holds the same ticket ID.
   */
  public getSamePageEntity(
    entity: Pick<EntityRecord, 'uuid' | 'originalName' | 'lowerName'>
  ): EntityRecord | null {
    const byUuid = this.getEntityByUuid(entity.uuid)
    if (byUuid) return byUuid
    const named = this.getLiveEntity(entity.originalName)
    return named?.lowerName === entity.lowerName ? named : null
  }

  /**
   * Records that the entity cached as `oldName` now lives under a different ticket ID (e.g.
   * duplicate-ID reassignment renamed `Tasks/(T-1) Foo` to `Tasks/(T-9) Foo`), so
   * `getLiveEntity(oldName)` stops resolving to whichever page still holds the old ID.
   */
  public markTicketReassigned(oldName: string): void {
    const parsed = parseEntityPageName(oldName)
    if (parsed) this.reassignedNames.add(parsed.lowerName)
  }

  /** Records that the entity cached as `oldName` was converted into `pageName` (U-22). */
  public markEntityConverted(oldName: string, pageName: string, uuid?: string): void {
    this.markTicketReassigned(oldName)
    this.convertedPages.set(oldName.trim().toLowerCase(), { pageName, uuid })
  }

  /** See `convertedPages`; `null` too once a real entity is cached under `oldName` again. */
  public getConvertedPage(oldName: string): { pageName: string; uuid?: string } | null {
    const held = this.getEntityByPageName(oldName)
    if (held && !isBareStubRecord(held)) return null
    return this.convertedPages.get(oldName.trim().toLowerCase()) ?? null
  }

  /**
   * The page to use for `name`: `name` itself unless it is a Task/Project page name (of
   * `type`, when given) that is not cached (or is cached only as a bare stub); then the live
   * entity `getLiveEntity` resolves it to, i.e. the page it was renamed to. With no such entity,
   * several (a ticket conflict), or a reassigned ticket ID, `name` is returned unchanged. Linking or routing to a stale
   * name makes Logseq create that page again (DT-2), so `project::` / `parent-task::` writes
   * (`resolveEntityRef`) and the rename route restore go through this. UI navigation
   * (`openPage`) uses `getLiveEntity` + `resolveStaleEntityTarget` (DT-4), which also confirm
   * the old page is gone or empty in Logseq before redirecting.
   */
  public resolveEntityPageName(name: string, type?: EntityType): string {
    const parsed = parseEntityPageName(name)
    if (!parsed || (type && parsed.entityType !== type)) return name
    return this.getLiveEntity(name)?.originalName ?? name
  }

  /**
   * Called when a `refreshPages` read shows a cached entity's page under a new name (a native
   * or external rename), after the old record was evicted. Not called for undo/redo reads.
   */
  public setPageMovedListener(listener: ((move: EntityPageMove) => void) | null): void {
    this.pageMovedListener = listener
  }

  /**
   * How `loadComments` reads a page again that it found re-indexed (T-21294), resolving whether that
   * worked: `DbChangeProcessor.refreshExternalPages`, which knows the content did not come from the
   * user. Without one the page is just refreshed.
   */
  public setReindexedPageReader(reader: ((pageName: string) => Promise<boolean>) | null): void {
    this.reindexedPageReader = reader
  }

  /**
   * Whether `read`, about to replace the cached record of its page, is that page read as empty under
   * a new uuid: possibly a different page, made for a link after this one was deleted.
   */
  private isSuddenlyEmpty(read: EntityRecord): boolean {
    const prev = this.getEntityByPageName(read.lowerName)
    return (
      Boolean(prev?.uuid) &&
      !sameUuid(prev?.uuid, read.uuid) &&
      isBareStubRecord(read) &&
      !isBareStubRecord(prev as EntityRecord)
    )
  }

  /**
   * Tells the store which entity pages are on screen (lower-case names), so a contentless page
   * cached because the user opened it (`refreshPages`' `opened`) stays cached until they leave it.
   */
  public setOpenPagesSource(source: (() => ReadonlySet<string>) | null): void {
    this.openPageNames = source
  }

  /**
   * Whether `record` is the contentless page cached as opened that is still on screen. A page whose
   * entity was deleted or moved is not: it is no longer cached, or was cached with content. Under a
   * new uuid it is the same page only if Logseq forgot the old one, i.e. re-indexed it (T-21294).
   */
  private async isOpenDraft(record: EntityRecord): Promise<boolean> {
    const cached = this.getEntityByPageName(record.lowerName)
    if (!cached?.uuid || !isBareStubRecord(cached)) return false
    if (!this.openPageNames?.().has(record.lowerName)) return false
    return sameUuid(cached.uuid, record.uuid) || !(await logseq.Editor.getPage(cached.uuid))
  }

  public getTask(pageName: string | null | undefined): TaskRecord | null {
    if (!pageName) return null
    return this.tasksByLower.get(pageName.trim().toLowerCase()) ?? null
  }

  public getProject(pageName: string | null | undefined): ProjectRecord | null {
    if (!pageName) return null
    return this.projectsByLower.get(pageName.trim().toLowerCase()) ?? null
  }

  public getAllTasks(): TaskRecord[] {
    return Array.from(this.tasksByLower.values())
  }

  public getAllProjects(): ProjectRecord[] {
    return Array.from(this.projectsByLower.values()).sort((a, b) => a.numericId - b.numericId)
  }

  public getAllEntityPageNames(): string[] {
    const names: string[] = []
    for (const t of this.tasksByLower.values()) names.push(t.originalName)
    for (const p of this.projectsByLower.values()) names.push(p.originalName)
    return names
  }

  public getEntitiesByTicketId(ticketId: string): EntityRecord[] {
    if (!ticketId) return []
    return [...(this.entitiesByTicketIdAll.get(ticketId.trim().toUpperCase()) ?? [])]
  }

  public getDuplicateTicketConflicts(): TicketConflict[] {
    return detectTicketConflicts([...this.tasksByLower.values(), ...this.projectsByLower.values()])
  }

  public async refreshUserConfigs(): Promise<void> {
    const epoch = this.epoch
    try {
      const configs = await logseq.App.getUserConfigs()
      // Read from the previous graph's session: the new graph re-reads its own.
      if (epoch !== this.epoch) return
      if (configs?.preferredDateFormat) {
        this.dateFormat = configs.preferredDateFormat
      }
      if (configs && configs.preferredStartOfWeek !== undefined) {
        this.startOfWeek = normalizeLogseqStartOfWeek(configs.preferredStartOfWeek)
      }
    } catch {
      // Keep cached defaults if unavailable
    }
  }

  public setInitialLoading(loading: boolean): void {
    if (this.isInitialLoading === loading) return
    this.isInitialLoading = loading
    this.notify()
  }

  public resetForGraphChange(): void {
    const hadEntities = this.tasksByLower.size > 0 || this.projectsByLower.size > 0
    const hadGraphState = this.graphState !== null
    this.tasksByLower.clear()
    this.projectsByLower.clear()
    this.entitiesByTicketId.clear()
    this.entitiesByTicketIdAll.clear()
    this.lowerNameByUuid.clear()
    this.reindexedUuids.clear()
    this.reindexRoots.clear()
    this.reassignedNames.clear()
    this.convertedPages.clear()
    this.unconfirmedWrites.clear()
    this.cancelUnconfirmedRechecks()
    this.contentSignatures.clear()
    this.stampedContentSignatures.clear()
    this.commentCache.clear()
    this.commentLoads.clear()
    this.commentsAsOf.clear()
    this.hasHydratedGraph = false
    this.lastHydratedGraphUrl = null
    this.lastHydratedGraphName = null
    this.epoch++
    // Abandon any batch of the old graph before notifying, so this reset notification
    // fires now and the aborted batch can never flush into the new graph.
    this.batchDepth = 0
    this.batchDirty = false
    this.pendingChange = null
    this.graphState = null
    this.graphStateLoadedFromPage = false
    this.graphStateSettled = false
    this.pendingGraphStatePersist = false
    this.pendingHubViewPersist = false
    this.lastDedupeKey = ''
    this.lastDedupeAt = 0
    this.graphPersistence.reset()
    this.settings = buildMergedSettings(this.rawLocalSettings, null)
    this.rebuildLabels()
    if (hadEntities || hadGraphState) {
      this.notify()
    }
  }

  public hydrate(): Promise<HydrateResult> {
    if (this.hydrating) {
      this.rehydrateRequested = true
      return this.hydrating
    }
    this.hydrating = this.runHydrateLoop()
    return this.hydrating
  }

  private async runHydrateLoop(): Promise<HydrateResult> {
    let lastResult: HydrateResult = {
      ok: false,
      graphUrl: this.lastHydratedGraphUrl,
      totalPages: 0,
      taskCount: this.tasksByLower.size,
      projectCount: this.projectsByLower.size,
      preBlockCount: 0,
      preBlocksOk: false,
      changed: false,
      graphStateFound: false,
      graphStateStatus: 'unavailable',
      tasksPageExists: false,
    }
    try {
      do {
        this.rehydrateRequested = false
        lastResult = await this.performHydrateOnce()
      } while (this.rehydrateRequested)
      return lastResult
    } finally {
      this.hydrating = null
    }
  }

  private async performHydrateOnce(): Promise<HydrateResult> {
    const hasGraphApi = typeof logseq.App?.getCurrentGraph === 'function'
    let graphUrl: string | null = null
    let graphName: string | null = null
    // Every await below may span a graph switch (`resetForGraphChange`). A pass that did must
    // not apply anything: its reads belong to the old graph, and persisting its ID counters or
    // graph state would write them onto the new graph's `[[Tasks]]` (M-03). The switch also
    // requests a re-hydration, which reads the new graph from scratch.
    const epoch = this.epoch
    const staleResult = (): HydrateResult => ({
      ok: false,
      graphUrl: this.lastHydratedGraphUrl,
      totalPages: 0,
      taskCount: this.tasksByLower.size,
      projectCount: this.projectsByLower.size,
      preBlockCount: 0,
      preBlocksOk: false,
      changed: false,
      graphStateFound: false,
      graphStateStatus: 'unavailable',
      tasksPageExists: false,
    })

    try {
      if (hasGraphApi) {
        const graph = await logseq.App.getCurrentGraph()
        if (epoch !== this.epoch) return staleResult()
        graphUrl = graph?.url || graph?.path || graph?.name || null
        graphName = graph?.name || null
      }

      const prevDateFormat = this.dateFormat
      const prevStartOfWeek = this.startOfWeek
      const prevSettingsJson = JSON.stringify(this.settings)

      await this.refreshUserConfigs()
      if (epoch !== this.epoch) return staleResult()
      const commentsReadAt = this.beginCommentsRead()
      const [pages, preBlocksResult, commentSummaries, tasksGraphState] = await Promise.all([
        logseq.Editor.getAllPages(),
        this.queryPreBlocks(),
        this.queryCommentSummaries(),
        this.graphPersistence.readFromTasksPage(this.settings.defaultHubGroupBy),
      ])
      if (epoch !== this.epoch) return staleResult()

      if (pages == null || (hasGraphApi && graphUrl === null && pages.length === 0)) {
        return {
          ok: false,
          graphUrl,
          totalPages: 0,
          taskCount: this.tasksByLower.size,
          projectCount: this.projectsByLower.size,
          preBlockCount: preBlocksResult.map.size,
          preBlocksOk: preBlocksResult.ok,
          changed: false,
          graphStateFound: tasksGraphState.found,
          graphStateStatus: tasksGraphState.status,
          tasksPageExists: false,
        }
      }

      // Pages Logseq only remembers by name (renamed or deleted ones it kept in its cached DB) are
      // not entities: see `findOrphanEntityPages`. Read before anything is applied below.
      const orphanNames = await findOrphanEntityPages(
        pages.flatMap((p) => {
          const lower = parseEntityPageName(p.originalName || p.name)?.lowerName
          return lower && !preBlocksResult.map.get(lower)?.trim() ? [lower] : []
        })
      )
      if (epoch !== this.epoch) return staleResult()

      // Properties Logseq still reports after they were removed from the page's file. Without the
      // Block 1 query, every page would seem to lack a properties block.
      const removedProperties = await findPagesWithoutFileProperties(
        preBlocksResult.ok
          ? pages.flatMap((p) => {
              const lower = parseEntityPageName(p.originalName || p.name)?.lowerName
              return lower && !preBlocksResult.map.has(lower) && hasReportedProperties(p) ? [lower] : []
            })
          : []
      )
      if (epoch !== this.epoch) return staleResult()

      const tasksPageExists = pages.some(
        (p) => (p.originalName || p.name || '').trim().toLowerCase() === 'tasks'
      )

      if (
        pages.length === 0 &&
        this.tasksByLower.size + this.projectsByLower.size > 0 &&
        graphUrl !== null &&
        graphUrl === this.lastHydratedGraphUrl
      ) {
        return {
          ok: false,
          graphUrl,
          totalPages: 0,
          taskCount: this.tasksByLower.size,
          projectCount: this.projectsByLower.size,
          preBlockCount: preBlocksResult.map.size,
          preBlocksOk: preBlocksResult.ok,
          changed: false,
          graphStateFound: tasksGraphState.found,
          graphStateStatus: tasksGraphState.status,
          tasksPageExists,
        }
      }

      // Apply graph-scoped state from [[Tasks]] BEFORE building entity records so
      // omitted status:: defaults and label colors reflect the graph's workflow.
      let idCountersRaised = false
      if (tasksGraphState.found && tasksGraphState.state) {
        // A debounced Hub view write not yet on disk is newer than what was just read.
        const readState =
          this.graphState && this.graphPersistence.hasPendingHubViewWrite()
            ? sanitizeGraphState(
                withHubViewState(tasksGraphState.state, this.graphState.hubViewState),
                this.settings.defaultHubGroupBy
              )
            : tasksGraphState.state
        // Disk wins, except a higher in-memory ID counter (e.g. bumped pre-settle) is kept.
        const preserved = this.withPreservedIdCounters(readState)
        const diskState = preserved.state
        idCountersRaised = preserved.raised
        this.graphState = diskState
        this.graphStateLoadedFromPage = true
        this.settings = buildMergedSettings(this.rawLocalSettings, diskState)
        if (tasksGraphState.hasDuplicates) {
          this.deduplicateGraphStateIfNeeded(diskState, tasksGraphState.duplicateCount)
        }
        if (tasksGraphState.hubViewHasDuplicates) {
          this.persistHubViewState(diskState.hubViewState)
        }
      } else if (pages.length > 0 && !this.graphStateLoadedFromPage && !this.graphState) {
        const cleanGraphState = createEmptyGraphState()
        this.graphState = cleanGraphState
        this.settings = buildMergedSettings(this.rawLocalSettings, cleanGraphState)
      }

      if (tasksGraphState.found && tasksGraphState.state) {
        this.settleGraphState(true)
        // Memory held a higher ID counter than disk: write it back (the write merges by max).
        // A duplicate-metadata repair above already wrote this state, counters included.
        if (idCountersRaised && !tasksGraphState.hasDuplicates && this.graphState) {
          this.persistGraphState(this.graphState)
        }
      } else if (
        pages.length > 0 &&
        (tasksGraphState.status === 'no-page' ||
          tasksGraphState.status === 'empty-page' ||
          tasksGraphState.status === 'no-metadata')
      ) {
        // Confirmed absent with the graph's pages indexed. `error` / `unavailable`
        // reads, or an empty page list while Logseq is still indexing, stay unsettled.
        this.settleGraphState(false)
      }

      const nextTasks = new Map<string, TaskRecord>()
      const nextProjects = new Map<string, ProjectRecord>()
      const openDrafts: EntityRecord[] = []

      for (const page of pages) {
        const originalName = page.originalName || page.name
        const parsed = parseEntityPageName(originalName)
        if (!parsed) continue

        const block1Content = preBlocksResult.map.get(parsed.lowerName) ?? null
        const comments = commentSummaries
          ? commentSummaries.get(parsed.lowerName)
          : // The query failed: keep what is known instead of dropping every count.
            this.getEntityByPageName(parsed.lowerName)
        const record = this.buildEntityRecord(
          removedProperties.has(parsed.lowerName) ? withoutProperties(page) : page,
          block1Content,
          comments ?? NO_COMMENTS
        )
        if (!record) continue
        // `isBareStubRecord`: page properties count as content even while Block 1 can't be read.
        if (orphanNames.has(record.lowerName) && isBareStubRecord(record)) {
          if (await this.isOpenDraft(record)) openDrafts.push(record)
          if (epoch !== this.epoch) return staleResult()
          continue
        }

        if (record.entityType === 'task') {
          nextTasks.set(record.lowerName, record)
        } else {
          nextProjects.set(record.lowerName, record)
        }
      }

      for (const draft of openDrafts) {
        const map: Map<string, EntityRecord> = draft.entityType === 'task' ? nextTasks : nextProjects
        if (![...map.values()].some((e) => e.ticketId === draft.ticketId)) map.set(draft.lowerName, draft)
      }

      for (const c of detectTicketConflicts([...nextTasks.values(), ...nextProjects.values()])) {
        const sameTicket = [c.canonical, ...c.duplicates]
        for (const record of sameTicket) {
          if (!isCutShortLinkStub(record, sameTicket)) continue
          nextTasks.delete(record.lowerName)
          nextProjects.delete(record.lowerName)
        }
      }

      // A deleted page's empty successor, as in `refreshOnePage`.
      for (const record of [...nextTasks.values(), ...nextProjects.values()]) {
        if (!record.uuid || !this.isSuddenlyEmpty(record)) continue
        const cause = await readEmptyPageCause(record.uuid, record.lowerName)
        if (epoch !== this.epoch) return staleResult()
        if (cause !== 'link-stub') continue
        nextTasks.delete(record.lowerName)
        nextProjects.delete(record.lowerName)
      }

      // Keep the in-memory state of entities written locally that this (possibly older) read
      // disagrees with, e.g. a task created or edited mid-hydration. See `unconfirmedWrites`.
      for (const lower of Array.from(this.unconfirmedWrites.keys())) {
        const read = nextTasks.get(lower) ?? nextProjects.get(lower) ?? null
        if (!this.rejectsReadForUnconfirmedWrite(lower, read)) continue
        nextTasks.delete(lower)
        nextProjects.delete(lower)
        const current = this.tasksByLower.get(lower) ?? this.projectsByLower.get(lower)
        if (current?.entityType === 'task') nextTasks.set(lower, current)
        else if (current) nextProjects.set(lower, current)
      }

      const changed =
        !areRecordMapsEqual(this.tasksByLower, nextTasks) ||
        !areRecordMapsEqual(this.projectsByLower, nextProjects) ||
        this.dateFormat !== prevDateFormat ||
        this.startOfWeek !== prevStartOfWeek ||
        JSON.stringify(this.settings) !== prevSettingsJson

      for (const record of [...nextTasks.values(), ...nextProjects.values()]) {
        const prev = this.getEntityByPageName(record.lowerName)
        if (!prev || sameUuid(prev.uuid, record.uuid)) continue
        this.noteReindexed(prev, record)
        // As in `refreshOnePage`: rendered rows still carry the old uuid.
        this.noteChange(FULL_CHANGE)
      }
      this.tasksByLower = nextTasks
      this.projectsByLower = nextProjects
      this.rebuildTicketIndex()
      this.rebuildLabels()
      const forgotComments = this.forgetUnverifiedComments(commentsReadAt)

      if (pages.length > 0) {
        this.hasHydratedGraph = true
        this.lastHydratedGraphUrl = graphUrl
        this.lastHydratedGraphName = graphName
      }

      // Views showing forgotten comments have to read them again, even if every record is the same.
      if (changed || forgotComments) {
        this.notify()
      }

      return {
        ok: true,
        graphUrl,
        totalPages: pages.length,
        taskCount: nextTasks.size,
        projectCount: nextProjects.size,
        preBlockCount: preBlocksResult.map.size,
        preBlocksOk: preBlocksResult.ok,
        changed,
        graphStateFound: tasksGraphState.found,
        graphStateStatus: tasksGraphState.status,
        tasksPageExists,
      }
    } catch (err) {
      console.error('[logseq-advanced-task-manager] hydrate failed:', err)
      return {
        ok: false,
        graphUrl: this.lastHydratedGraphUrl,
        totalPages: 0,
        taskCount: this.tasksByLower.size,
        projectCount: this.projectsByLower.size,
        preBlockCount: 0,
        preBlocksOk: false,
        changed: false,
        graphStateFound: false,
        graphStateStatus: 'error',
        tasksPageExists: false,
      }
    }
  }

  /**
   * Re-reads `pageNames` into the cache. `fromHistory` names pages changed by an undo/redo,
   * whose renames are never reported to the page-moved listener (it writes). `opened`: the user is
   * opening these pages, so one without any content yet is cached too (its header shows and can
   * fill it in) while it is on screen (`setOpenPagesSource`), unless its ticket ID belongs to
   * another entity.
   */
  public async refreshPages(
    pageNames: string[],
    opts: { fromHistory?: ReadonlySet<string>; opened?: boolean } = {}
  ): Promise<void> {
    const epoch = this.epoch
    const unique = Array.from(new Set(pageNames.map((n) => n.trim()).filter(Boolean)))
    // Matched ignoring case, like `dropUnconfirmedWrites`: a miss would write during an undo.
    const historyLower = new Set(
      Array.from(opts.fromHistory ?? [], (n) => n.trim().toLowerCase())
    )
    let changed = false
    // One unreadable page must not keep the others (e.g. a just-renamed one) stale: each page is
    // read on its own and the first failure is rethrown once the rest are done.
    let firstError: unknown = null

    for (const name of unique) {
      const parsed = parseEntityPageName(name)
      if (!parsed) continue
      // After a graph switch, every read targets the new graph: stop (M-19).
      if (epoch !== this.epoch) return
      try {
        if (await this.refreshOnePage(name, parsed.lowerName, historyLower, epoch, opts.opened)) changed = true
      } catch (err) {
        if (isGraphChangedError(err)) throw err
        firstError ??= err
      }
    }
    if (epoch !== this.epoch) return

    // Upserts/removes above marked labels dirty only if some entity's labels changed, and
    // noted what changed (one task's refresh stays patchable).
    if (changed) this.deliver()
    if (firstError) throw firstError
  }

  /**
   * `refreshPages` for one entity page; resolves whether the cache changed. Applies nothing once
   * `epoch` is no longer current (a read that spanned a graph switch).
   */
  private async refreshOnePage(
    name: string,
    lowerName: string,
    historyLower: ReadonlySet<string>,
    epoch: number,
    opened = false
  ): Promise<boolean> {
    let page = await logseq.Editor.getPage(name)
    if (epoch !== this.epoch) return false
    // A page without a uuid is never a Task/Project of its own (see `buildEntityRecord`): the
    // entity's page is gone from this name just as when it is missing (e.g. renamed externally,
    // with Logseq leaving a uuid-less page behind), so a record cached under it is dropped.
    if (!page?.uuid) {
      if (this.rejectsReadForUnconfirmedWrite(lowerName, null)) return false
      // The page was deleted (or moved) externally.
      return this.applyLocalRemove(name)
    }
    const readAt = this.beginCommentsRead()
    const blocks = await logseq.Editor.getPageBlocksTree(pageTreeId(page, name))
    if (epoch !== this.epoch) return false
    const block1Content = blocks?.[0]?.content ?? null
    // Logseq can still report properties that were removed from the page's file. A `null` tree is
    // Logseq still indexing.
    const propertiesRemoved =
      Array.isArray(blocks) &&
      !isPropertiesBlock(block1Content) &&
      hasReportedProperties(page) &&
      (await findPagesWithoutFileProperties([lowerName])).has(lowerName)
    if (epoch !== this.epoch) return false
    if (propertiesRemoved) page = withoutProperties(page)
    // A `null` tree is Logseq still indexing, not a page without comments.
    const containers = Array.isArray(blocks) ? findCommentsContainers(blocks) : null
    const { commentCount, commentsBlockUuid } = containers
      ? summarizeComments(containers)
      : (this.getEntityByPageName(lowerName) ?? NO_COMMENTS)
    const comments = { commentCount, commentsBlockUuid }
    // Status, timestamps, history and rank all come from Block 1, so a refresh after an
    // undo/redo brings every one of them back in step. Never writes (refreshes can be
    // undo/redo echoes).
    let record = this.buildEntityRecord(page, block1Content, comments)
    if (!record) return false
    if (isCutShortLinkStub(record, this.getEntitiesByTicketId(record.ticketId))) {
      return this.applyLocalRemove(name)
    }
    // Only a leftover name in Logseq's DB (see `findOrphanEntityPages`): treated like a missing page.
    const { entityType, ticketId } = record
    const isDraft = async () =>
      (opened || (await this.isOpenDraft(record as EntityRecord))) &&
      !this.getEntitiesByTicketId(ticketId).some(
        (e) => e.entityType === entityType && e.lowerName !== lowerName
      )
    if (!blocks?.length && isBareStubRecord(record) && !(await isDraft())) {
      if (epoch !== this.epoch) return false
      const orphan = await isOrphanPage(lowerName)
      if (epoch !== this.epoch) return false
      if (orphan) {
        return this.rejectsReadForUnconfirmedWrite(lowerName, null) ? false : this.applyLocalRemove(name)
      }
    }
    if (epoch !== this.epoch) return false
    if (containers && this.rejectsStaleComments(page.uuid, containers, name)) return false
    // A stale read of a page just written locally: keep the local state; a re-read is
    // scheduled. See `unconfirmedWrites`.
    if (this.rejectsReadForUnconfirmedWrite(lowerName, record)) return false
    // With properties removed from its file, the page does have a file: it was emptied, not deleted.
    if (!propertiesRemoved && this.isSuddenlyEmpty(record) && (!Array.isArray(blocks) || isPageBlocksEmpty(blocks as BlockLike[]))) {
      const cause = await readEmptyPageCause(page.uuid, lowerName)
      if (epoch !== this.epoch) return false
      // The entity's page is gone: following its uuid here would let writes create it again.
      if (cause === 'link-stub') return this.applyLocalRemove(name)
      if (cause === null) {
        this.scheduleUnconfirmedRecheck(lowerName, name, Date.now() + this.localWriteConfirmMs)
        return false
      }
    }
    let changed = false
    const moved = await this.evictRenamedEntity(record)
    if (epoch !== this.epoch) return false
    if (moved) changed = true
    // Checked after the last await: comments applied meanwhile from a newer read or write stay.
    const isNewest = containers !== null && this.claimComments(page.uuid, readAt)
    if (!isNewest) record = { ...record, ...(this.knownCommentsSummary(page.uuid) ?? comments) }
    this.contentSignatures.set(record.lowerName, meaningfulContentSignature(blocks))
    const prev = this.getEntityByPageName(record.lowerName)
    if (prev && JSON.stringify({ ...prev, uuid: record.uuid }) === JSON.stringify(record)) {
      // Only the uuid is new (a file linking to the page was re-parsed): nothing to render, so no
      // notification. The next one is `full`, because rendered rows still carry the old uuid.
      if (!sameUuid(prev.uuid, record.uuid)) {
        this.applyLocalUpsert(record)
        this.noteChange(FULL_CHANGE)
      }
    } else {
      // Read result, not a local write: no revision stamp.
      this.noteEntityReplaced(this.applyLocalUpsert(record), record)
      changed = true
    }
    if (isNewest && this.refreshCachedComments(page.uuid, containers)) {
      // An edited body changes no record field, but open comment views still have to update.
      if (!changed) this.noteEntityReplaced(record, record)
      changed = true
    }
    // Only once the moved record is cached under its new name (M-08): the listener's link
    // repair resolves the entity from the store.
    if (moved && !historyLower.has(name.toLowerCase())) this.pageMovedListener?.(moved)
    return changed
  }

  /**
   * Drops the cached entity that `read`'s page was cached as under another name, once Logseq
   * confirms the page no longer answers to that name. Only reads may evict: a local write
   * carrying a pre-rename record must never remove the renamed one.
   */
  private async evictRenamedEntity(read: EntityRecord): Promise<EntityPageMove | null> {
    let prior = read.uuid ? this.getEntityByCurrentUuid(read.uuid) : null
    if (!prior || prior.lowerName === read.lowerName) {
      // The uuid index may already point at the new name: an earlier refresh upserted it while
      // Logseq still answered to the old one. Find the old record by ticket ID instead, or it
      // would stay cached (a false ticket conflict) forever (M-17).
      prior =
        this.getEntitiesByTicketId(read.ticketId).find(
          (e) => e.lowerName !== read.lowerName && sameUuid(e.uuid, read.uuid)
        ) ?? null
    }
    if (!prior) return null
    const epoch = this.epoch
    const stillThere = await logseq.Editor.getPage(prior.originalName)
    if (epoch !== this.epoch || (stillThere && sameUuid(stillThere.uuid, read.uuid))) return null
    // A tombstone, so a late read or hydration of the old name cannot bring it back.
    this.markLocalWrite(prior.lowerName, null, prior.originalName)
    // The page lives on under its new name, and so do its loaded comments.
    if (!this.applyLocalRemove(prior.originalName, { keepComments: true })) return null
    if (prior.ticketId !== read.ticketId) this.markTicketReassigned(prior.originalName)
    return {
      entityType: prior.entityType,
      ticketId: prior.ticketId,
      from: prior.originalName,
      to: read.originalName,
    }
  }

  /**
   * U-7: seed `pageName`'s content baseline from its page tree if it has none yet (an entity
   * page was just opened, so nothing is being edited on it). Never replaces an existing
   * baseline, which may predate a pending blank edit. Read failures are ignored.
   */
  public async primeContentBaseline(pageName: string): Promise<void> {
    const lower = pageName.trim().toLowerCase()
    if (!lower || this.stampedContentSignatures.has(lower) || !parseEntityPageName(pageName)) return
    if (this.primingContentBaselines.has(lower)) return
    this.primingContentBaselines.add(lower)
    const epoch = this.epoch
    try {
      const page = await logseq.Editor.getPage(pageName)
      if (!page) return
      const blocks = (await logseq.Editor.getPageBlocksTree(pageTreeId(page, pageName))) as
        | SignatureBlock[]
        | null
      // A null tree is Logseq still indexing: not a baseline.
      if (!Array.isArray(blocks) || epoch !== this.epoch) return
      if (this.stampedContentSignatures.has(lower)) return
      const signature = meaningfulContentSignature(blocks)
      this.contentSignatures.set(lower, signature)
      this.stampedContentSignatures.set(lower, signature)
    } catch {
      // No baseline: the next edit of this page is stamped as before U-7.
    } finally {
      this.primingContentBaselines.delete(lower)
    }
  }

  /**
   * U-7: whether `pageName`'s content as last read differs from what its `edited::` stamp
   * accounts for. `true` when either side is unknown, so meaningful edits are never missed.
   */
  public hasMeaningfulContentChange(pageName: string): boolean {
    const lower = pageName.trim().toLowerCase()
    const current = this.contentSignatures.get(lower)
    const stamped = this.stampedContentSignatures.get(lower)
    return current === undefined || stamped === undefined || current !== stamped
  }

  /**
   * U-7: mark `pageName`'s content as last read as accounted for (after an `edited::` stamp,
   * or a change that is not a user edit: own writes, undo/redo).
   */
  public acceptContentSignature(pageName: string): void {
    const lower = pageName.trim().toLowerCase()
    const current = this.contentSignatures.get(lower)
    if (current !== undefined) this.stampedContentSignatures.set(lower, current)
  }

  /**
   * U-7: forget the content baselines of `pageNames`, whose content was changed outside Logseq
   * without being read here. They are recorded again when the page is opened.
   */
  public forgetContentBaselines(pageNames: Iterable<string>): void {
    for (const name of pageNames) {
      const lower = name.trim().toLowerCase()
      this.contentSignatures.delete(lower)
      this.stampedContentSignatures.delete(lower)
    }
  }

  public upsertLocalEntity(record: EntityRecord, notifyListeners = true): void {
    record = this.withCurrentUuid(record)
    this.markLocalWrite(record.lowerName, record, record.originalName)
    const prev = this.applyLocalUpsert(record)
    if (notifyListeners) {
      this.noteEntityReplaced(prev, record)
      this.deliver()
    }
  }

  /**
   * Caches `pageName` as its just-written `block1` describes it, with the page's `comments`;
   * ignores regular pages.
   */
  public upsertFromBlock1(
    uuid: string | undefined,
    pageName: string,
    block1: string,
    comments: CommentsSummary
  ): void {
    const page = { uuid, originalName: pageName } as PageEntity
    const record = this.buildEntityRecord(page, block1, comments)
    if (record) this.upsertLocalEntity(record)
  }

  /**
   * `upsertLocalEntity` for several records with at most one synchronous notify (used for
   * optimistic custom-order updates, so a drop re-renders before its page writes start).
   */
  public upsertLocalEntities(records: readonly EntityRecord[], notifyListeners = true): void {
    if (records.length === 0) return
    for (const written of records) {
      const record = this.withCurrentUuid(written)
      this.markLocalWrite(record.lowerName, record, record.originalName)
      const prev = this.applyLocalUpsert(record)
      // One record is a single-task change; several are always `full` (see `StoreChange`).
      if (notifyListeners && records.length === 1) this.noteEntityReplaced(prev, record)
    }
    if (notifyListeners) {
      if (records.length > 1) this.noteChange(FULL_CHANGE)
      this.deliver()
    }
  }

  public removeLocalEntity(pageName: string, notifyListeners = true): boolean {
    this.markLocalWrite(pageName.trim().toLowerCase(), null, pageName.trim())
    const removed = this.applyLocalRemove(pageName)
    if (removed && notifyListeners) this.deliver()
    return removed
  }

  /**
   * Records a local (non-read) write of `lowerName` as unconfirmed (see `unconfirmedWrites`):
   * `record` is the entity as written, `null` when it was removed.
   */
  private markLocalWrite(lowerName: string, record: EntityRecord | null, pageName: string): void {
    this.unconfirmedWrites.set(lowerName, { record, pageName, at: Date.now() })
  }

  /**
   * Whether a read of `lowerName` (`read`, `null` = page not found) must be dropped because
   * it disagrees with an unconfirmed local write still inside `localWriteConfirmMs`; then a
   * re-read is scheduled. A read that agrees confirms the write; once the window is over the
   * write no longer overrides anything.
   */
  private rejectsReadForUnconfirmedWrite(lowerName: string, read: EntityRecord | null): boolean {
    const pending = this.unconfirmedWrites.get(lowerName)
    if (!pending) return false
    const now = Date.now()
    const { record } = pending
    const written =
      record && read && !this.hasUnconfirmedComments(record.uuid)
        ? {
            ...record,
            commentCount: read.commentCount,
            commentsBlockUuid: read.commentsBlockUuid,
          }
        : record
    if (sameEntityState(written, read) || now - pending.at >= this.localWriteConfirmMs) {
      this.unconfirmedWrites.delete(lowerName)
      return false
    }
    this.scheduleUnconfirmedRecheck(lowerName, pending.pageName, pending.at + this.localWriteConfirmMs)
    return true
  }

  /**
   * Forgets the unconfirmed local writes of `pageNames`, so their next read applies as is.
   * For reads that are known to be current rather than possibly stale: a Logseq undo/redo
   * (B2.6) deliberately reverts or reapplies the plugin's own write, and must show at once.
   */
  public dropUnconfirmedWrites(pageNames: Iterable<string>): void {
    for (const name of pageNames) {
      this.unconfirmedWrites.delete(name.trim().toLowerCase())
      const uuid = this.getEntityByPageName(name)?.uuid
      const loaded = uuid ? this.commentCache.get(uuid.toLowerCase()) : undefined
      if (loaded) delete loaded.writtenAt
    }
  }

  /** Cancels the pending re-read of `scheduleUnconfirmedRecheck` (graph switch, unload). */
  public cancelUnconfirmedRechecks(): void {
    if (this.recheckTimer !== null) clearTimeout(this.recheckTimer)
    this.recheckTimer = null
    this.recheckDueAt = 0
    this.recheckPageNames.clear()
  }

  /**
   * Re-reads `pageName` (via `refreshPages`) just after `dueAt`, when its unconfirmed write
   * no longer overrides reads, so a genuine external edit dropped meanwhile still lands.
   * One timer serves every pending page, fired at the latest due time.
   */
  private scheduleUnconfirmedRecheck(lowerName: string, pageName: string, dueAt: number): void {
    this.recheckPageNames.set(lowerName, pageName)
    if (this.recheckTimer !== null && this.recheckDueAt >= dueAt) return
    if (this.recheckTimer !== null) clearTimeout(this.recheckTimer)
    this.recheckDueAt = dueAt
    const epoch = this.epoch
    this.recheckTimer = setTimeout(() => {
      this.recheckTimer = null
      if (this.epoch !== epoch) return
      const names = Array.from(this.recheckPageNames.values())
      this.recheckPageNames.clear()
      this.refreshPages(names).catch((err) => {
        console.error('[logseq-advanced-task-manager] re-read of locally written pages failed:', err)
      })
    }, Math.max(0, dueAt - Date.now()) + 50)
  }

  /**
   * Removes an entity from the maps and ticket index and notes a `full` change, without
   * stamping a local write or delivering. Its loaded comments go too, unless `keepComments`.
   */
  private applyLocalRemove(pageName: string, opts: { keepComments?: boolean } = {}): boolean {
    const lower = pageName.trim().toLowerCase()
    const existing = this.tasksByLower.get(lower) ?? this.projectsByLower.get(lower)
    if (!existing) return false
    this.tasksByLower.delete(lower)
    this.projectsByLower.delete(lower)
    this.releaseUuidIndex(existing.uuid, lower, opts)
    if (!this.removeFromTicketIndex(existing)) this.rebuildTicketIndex()
    if (existing.labels.length > 0) this.labelsDirty = true
    this.noteChange(FULL_CHANGE)
    return true
  }

  /**
   * Puts `record` in the entity maps and updates only its ticket ID's bucket of the ticket
   * index (`O(duplicates)` instead of the `O(N)` `rebuildTicketIndex()`). The bucket keeps
   * the order a full rebuild would give: a replaced record stays in its slot (its map key
   * keeps its position) and a new key goes last. A task ↔ project switch under one page
   * name, or an index that no longer holds the previous record, falls back to the full
   * rebuild. Marks labels dirty only when the record's labels changed. Returns the record
   * it replaced (if any), for change tracking.
   */
  private applyLocalUpsert(record: EntityRecord): EntityRecord | undefined {
    const prevSameType =
      record.entityType === 'task'
        ? this.tasksByLower.get(record.lowerName)
        : this.projectsByLower.get(record.lowerName)
    const prevOtherType =
      record.entityType === 'task'
        ? this.projectsByLower.get(record.lowerName)
        : this.tasksByLower.get(record.lowerName)
    if (record.entityType === 'task') {
      this.projectsByLower.delete(record.lowerName)
      this.tasksByLower.set(record.lowerName, record)
    } else {
      this.tasksByLower.delete(record.lowerName)
      this.projectsByLower.set(record.lowerName, record)
    }
    const prev = prevSameType ?? prevOtherType
    this.noteReindexed(prev, record)
    if (prev?.uuid && !sameUuid(prev.uuid, record.uuid)) this.releaseUuidIndex(prev.uuid, record.lowerName)
    if (record.uuid) this.lowerNameByUuid.set(record.uuid.toLowerCase(), record.lowerName)
    if (!isBareStubRecord(record)) this.reassignedNames.delete(record.lowerName)

    const incremental = prevOtherType
      ? false
      : prevSameType
        ? this.replaceInTicketIndex(prevSameType, record)
        : this.appendToTicketIndex(record)
    if (!incremental) this.rebuildTicketIndex()

    const prevLabels = (prevSameType ?? prevOtherType)?.labels ?? []
    if (!sameLabels(prevLabels, record.labels)) this.labelsDirty = true
    return prevSameType ?? prevOtherType
  }

  /**
   * Drops `uuid`'s `lowerNameByUuid` entry if it still points at `lower` (a record that was just
   * removed or replaced there), re-pointing it to another cached record with the same uuid when
   * one exists (two records can briefly share a uuid, e.g. an unconfirmed local write next to a
   * hydrated read), so `getEntityByUuid` keeps finding the survivor (M-17).
   *
   * With no survivor the page's comments are forgotten as well (unless `keepComments`): nothing
   * follows the page any more, and it can come back under the same uuid with other comments (a
   * Task converted to a regular page and back).
   */
  private releaseUuidIndex(
    uuid: string | null | undefined,
    lower: string,
    opts: { keepComments?: boolean } = {}
  ): void {
    const uuidKey = uuid?.toLowerCase()
    if (!uuidKey || this.lowerNameByUuid.get(uuidKey) !== lower) return
    for (const map of [this.tasksByLower, this.projectsByLower] as Map<string, EntityRecord>[]) {
      for (const [otherLower, record] of map) {
        if (otherLower !== lower && sameUuid(record.uuid, uuidKey)) {
          this.lowerNameByUuid.set(uuidKey, otherLower)
          return
        }
      }
    }
    this.lowerNameByUuid.delete(uuidKey)
    if (opts.keepComments) return
    this.commentCache.delete(uuidKey)
    this.outdateCommentReads(uuidKey)
  }

  /**
   * Swaps `prev` for `next` in their ticket ID's bucket (same slot). With a changed ticket
   * ID, removes `prev` from its bucket and appends `next` to its own. Returns `false` when
   * `prev` is not indexed, so the caller must rebuild instead.
   */
  private replaceInTicketIndex(prev: EntityRecord, next: EntityRecord): boolean {
    if (prev.ticketId !== next.ticketId) {
      return this.removeFromTicketIndex(prev) && this.appendToTicketIndex(next)
    }
    const list = this.entitiesByTicketIdAll.get(next.ticketId)
    const idx = list ? list.indexOf(prev) : -1
    if (!list || idx === -1) return false
    const nextList = [...list]
    nextList[idx] = next
    this.setTicketBucket(next.ticketId, nextList)
    return true
  }

  /** Appends a newly added record to its ticket ID's bucket. */
  private appendToTicketIndex(record: EntityRecord): boolean {
    const list = this.entitiesByTicketIdAll.get(record.ticketId) ?? []
    this.setTicketBucket(record.ticketId, [...list, record])
    return true
  }

  /** Drops `record` from its ticket ID's bucket; `false` when it is not indexed. */
  private removeFromTicketIndex(record: EntityRecord): boolean {
    const list = this.entitiesByTicketIdAll.get(record.ticketId)
    const idx = list ? list.indexOf(record) : -1
    if (!list || idx === -1) return false
    this.setTicketBucket(record.ticketId, list.filter((_, i) => i !== idx))
    return true
  }

  /**
   * Replaces one ticket ID's bucket (never mutated in place: `getEntitiesByTicketId` hands
   * out copies, but callers may still hold an older list) and re-picks its canonical entity.
   */
  private setTicketBucket(ticketId: string, list: EntityRecord[]): void {
    if (list.length === 0) {
      this.entitiesByTicketIdAll.delete(ticketId)
      this.entitiesByTicketId.delete(ticketId)
      return
    }
    this.entitiesByTicketIdAll.set(ticketId, list)
    this.entitiesByTicketId.set(ticketId, chooseCanonicalEntity(list))
  }

  public renameLocalEntity(oldPageName: string, newPageName: string): void {
    const oldLower = oldPageName.trim().toLowerCase()
    const existing = this.tasksByLower.get(oldLower) ?? this.projectsByLower.get(oldLower)
    const parsedNew = parseEntityPageName(newPageName)
    if (!existing || !parsedNew) return

    this.tasksByLower.delete(oldLower)
    this.projectsByLower.delete(oldLower)

    const updated: EntityRecord = {
      ...existing,
      originalName: parsedNew.originalName,
      lowerName: parsedNew.lowerName,
      title: parsedNew.title,
      ticketId: parsedNew.ticketId,
      numericId: parsedNew.numericId,
    }
    this.markLocalWrite(oldLower, null, existing.originalName)
    this.markLocalWrite(updated.lowerName, updated, updated.originalName)
    if (updated.entityType === 'task') {
      this.tasksByLower.set(updated.lowerName, updated)
    } else {
      this.projectsByLower.set(updated.lowerName, updated)
    }
    this.rebuildTicketIndex()
    this.notify()
  }

  /**
   * The cached record for an entity page, or `null` when `page` is not one. A page Logseq returns
   * without a uuid (e.g. what it leaves at a Task's old name after a rename) is never an entity:
   * pages created by the plugin or by typing a link always get one, every write addresses Block 1
   * by uuid, and caching it would add a second record for the ticket ID (a false duplicate that
   * the reconciler and the `edited::` stamper would then act on).
   */
  private buildEntityRecord(
    page: PageEntity,
    block1Content: string | null,
    { commentCount, commentsBlockUuid }: Readonly<CommentsSummary>
  ): EntityRecord | null {
    if (!page.uuid) return null
    const originalName = page.originalName || page.name
    const parsed = parseEntityPageName(originalName)
    if (!parsed) return null

    const fallbackProps = reportedProperties(page)

    const hasFallbackProps = Boolean(
      fallbackProps &&
        Object.entries(fallbackProps).some(
          ([key, val]) =>
            key !== 'id' && val !== undefined && val !== null && String(val).trim() !== ''
        )
    )
    const hasPropertiesBlock =
      block1Content !== null ? isPropertiesBlock(block1Content) : hasFallbackProps
    // Block 1's `latm` comment: `order`, `history`, `propsExpanded`, `tasksExpanded`.
    const meta = parseBlock1Meta(block1Content)
    const { customProperties, clones } = parseBlock1PropertyFields(block1Content, fallbackProps)

    if (parsed.entityType === 'task') {
      const fields = parseTaskProperties(block1Content, fallbackProps)
      return {
        entityType: 'task',
        uuid: page.uuid,
        originalName: parsed.originalName,
        lowerName: parsed.lowerName,
        ticketId: parsed.ticketId,
        numericId: parsed.numericId,
        title: parsed.title,
        status: fields.status ?? getDefaultStatusName('task', this.settings),
        project: fields.project,
        priority: fields.priority,
        scheduled: fields.scheduled,
        due: fields.due,
        parentTask: fields.parentTask,
        labels: fields.labels,
        createdAt: fields.createdAt,
        editedAt: fields.editedAt,
        statusChangedAt: fields.statusChangedAt,
        order: meta.order,
        rawBlock1Content: block1Content,
        hasPropertiesBlock,
        statusHistory: meta.history,
        propsExpanded: meta.propsExpanded === true,
        tasksExpanded: meta.tasksExpanded === true,
        customProperties,
        clones,
        commentCount,
        commentsBlockUuid,
      }
    }

    const fields = parseProjectProperties(block1Content, fallbackProps)
    return {
      entityType: 'project',
      uuid: page.uuid,
      originalName: parsed.originalName,
      lowerName: parsed.lowerName,
      ticketId: parsed.ticketId,
      numericId: parsed.numericId,
      title: parsed.title,
      status: fields.status ?? getDefaultStatusName('project', this.settings),
      priority: fields.priority,
      startDate: fields.startDate,
      targetDate: fields.targetDate,
      labels: fields.labels,
      createdAt: fields.createdAt,
      editedAt: fields.editedAt,
      statusChangedAt: fields.statusChangedAt,
      order: meta.order,
      rawBlock1Content: block1Content,
      hasPropertiesBlock,
      statusHistory: meta.history,
      propsExpanded: meta.propsExpanded === true,
      tasksExpanded: meta.tasksExpanded === true,
      customProperties,
      clones,
      commentCount,
      commentsBlockUuid,
    }
  }

  /**
   * Comment counts and container uuids of every page that has comments, by lower-cased page name,
   * without reading comment bodies or page trees. `null` when they could not be read.
   */
  private async queryCommentSummaries(): Promise<Map<string, CommentsSummary> | null> {
    try {
      // Decided by the config, never by an empty result: without the index, a block that merely
      // links to the marker's page would still be found.
      const rows = await this.pullCommentContainers(
        (await this.arePropertyPagesDisabled())
          ? COMMENT_CONTAINERS_SCAN_QUERY
          : COMMENT_CONTAINERS_QUERY
      )
      const summaries = new Map<string, CommentsSummary>()
      for (const row of rows) {
        // Only a page has a name: a container nested in another block doesn't count, nor does a
        // block that merely links to the marker's page.
        const pageLower = row.parent?.name?.toLowerCase()
        const uuid = normalizeUuid(row.uuid)
        if (!pageLower || !uuid || !isCommentsContainerContent(row.content)) continue
        // Known already: several containers on one page (a sync conflict).
        const known = summaries.get(pageLower)
        summaries.set(pageLower, {
          commentCount: (known?.commentCount ?? 0) + (row._parent?.length ?? 0),
          commentsBlockUuid: primaryContainerUuid([known?.commentsBlockUuid ?? uuid, uuid]),
        })
      }
      return summaries
    } catch (err) {
      console.warn('[logseq-advanced-task-manager] comment count query failed:', err)
      return null
    }
  }

  private async pullCommentContainers(query: string): Promise<PulledCommentContainer[]> {
    const rows = (await logseq.DB.datascriptQuery(query)) as unknown
    if (!Array.isArray(rows)) return []
    return rows
      .map((row: unknown): unknown => (Array.isArray(row) ? row[0] : row))
      .filter((row): row is PulledCommentContainer => typeof row === 'object' && row !== null)
  }

  /**
   * Whether the graph's config stops Logseq from indexing property names as pages. Asked on every
   * hydration, not remembered per graph: a changed setting takes effect with a re-index, which
   * hydrates again without a graph switch. An unreadable config counts as Logseq's default.
   */
  private async arePropertyPagesDisabled(): Promise<boolean> {
    if (typeof logseq.App.getCurrentGraphConfigs !== 'function') return false
    try {
      return (await logseq.App.getCurrentGraphConfigs('property-pages/enabled?')) === false
    } catch (err) {
      console.warn('[logseq-advanced-task-manager] could not read the graph config:', err)
      return false
    }
  }

  // ---------- Comments (loaded on demand) ----------

  /** `entity`'s comments if they are loaded, oldest first; `null` when `loadComments` must run. */
  public getCachedComments(entity: Pick<EntityRecord, 'uuid'>): readonly CommentRecord[] | null {
    return this.commentCache.get(entity.uuid?.toLowerCase() ?? '')?.comments ?? null
  }

  /**
   * A number that moves whenever the page's comments may have changed: it was read again or written,
   * or the graph was hydrated. Comments kept outside the cache are current while it stays the same.
   */
  public commentsRevision(pageUuid: string): number {
    return Math.max(this.commentsAsOf.get(pageUuid.toLowerCase()) ?? 0, this.commentsHydratedAt)
  }

  /**
   * The comments of the Task/Project page `pageName` (a pre-rename name works too), oldest first:
   * from memory, else read from the page once. `refreshPages` then keeps them current (hand edits,
   * sync, undo/redo) and notifies. Resolves `[]` for a page that is not an entity, is still being
   * indexed, or whose graph was closed meanwhile. Rejects when Logseq can't be read.
   */
  public async loadComments(pageName: string): Promise<readonly CommentRecord[]> {
    return (await this.loadCommentsRead(pageName)).comments
  }

  /**
   * `loadComments` for a view that keeps the comments itself: by the time it gets them, the page may
   * have left the cache or changed again, so `commentsRevision` must not be asked for only then.
   */
  public async loadCommentsRead(pageName: string): Promise<CommentsRead> {
    const entity = this.getLiveEntity(pageName)
    if (!entity?.uuid) return NOTHING_READ
    const key = entity.uuid.toLowerCase()
    const cached = this.commentCache.get(key)
    if (cached) {
      this.cacheComments(key, cached)
      return { comments: cached.comments, revision: this.commentsRevision(key) }
    }
    const pending = this.commentLoads.get(key)
    if (pending) return pending
    const load = this.readPageComments(entity.uuid, entity.originalName).finally(() => {
      if (this.commentLoads.get(key) === load) this.commentLoads.delete(key)
    })
    this.commentLoads.set(key, load)
    return load
  }

  private async readPageComments(uuid: string, pageName: string): Promise<CommentsRead> {
    const epoch = this.epoch
    for (;;) {
      const key = uuid.toLowerCase()
      const readAt = this.beginCommentsRead()
      const blocks = await logseq.Editor.getPageBlocksTree(uuid)
      if (epoch !== this.epoch) return NOTHING_READ
      if (!Array.isArray(blocks)) {
        const current = await this.followReindexedPage(uuid, pageName)
        if (!current || epoch !== this.epoch) return NOTHING_READ
        uuid = current
        continue
      }
      this.applyReadComments(uuid, findCommentsContainers(blocks), readAt)
      // What was just read, or what was written or refreshed (e.g. after an undo) meanwhile.
      const loaded = this.commentCache.get(key)
      if (loaded) return { comments: loaded.comments, revision: this.commentsRevision(key) }
      // Forgotten meanwhile (a hydration, a conversion): read again if it still is an entity.
      if (!this.getEntityByCurrentUuid(uuid)) return NOTHING_READ
    }
  }

  /**
   * The uuid that replaced `uuid` when Logseq re-indexed `pageName` (T-21294), once the store has the
   * page as it is now; `null` when it was not re-indexed, is gone or can't be read.
   */
  private async followReindexedPage(uuid: string, pageName: string): Promise<string | null> {
    const epoch = this.epoch
    const page = await findReindexedPage(uuid, pageName)
    if (!page || epoch !== this.epoch) return null
    if (this.reindexedPageReader) {
      if (!(await this.reindexedPageReader(pageName))) return null
    } else {
      await this.refreshPages([pageName])
    }
    if (epoch !== this.epoch) return null
    // Held back while a local write is unconfirmed: that page is read again later.
    this.adoptPageUuid(pageName, page.uuid)
    return page.uuid
  }

  /** Call right before reading a page tree for its comments; pass the result to what applies them. */
  public beginCommentsRead(): number {
    return ++this.commentClock
  }

  /**
   * Shows a page's comments as just read from it: caches them and corrects the record's count (one
   * the startup query got wrong or could not read), notifying only if something changed. The page
   * tree is the truth, so this also replaces an unconfirmed local write. Returns `false` and does
   * nothing when newer comments than those of the read begun at `readAt` were applied meanwhile, or
   * when the page is no longer an entity (nothing would keep its comments current).
   */
  public applyReadComments(
    pageUuid: string,
    containers: ReadonlyArray<CommentsContainer>,
    readAt: number
  ): boolean {
    const record = this.getEntityByCurrentUuid(pageUuid)
    if (!record || !this.claimComments(pageUuid, readAt)) return false
    const key = pageUuid.toLowerCase()
    const previous = this.commentCache.get(key)
    const loaded = toLoadedComments(containers)
    this.cacheComments(key, loaded)

    const summary = summarizeComments(containers)
    if (
      record.commentCount !== summary.commentCount ||
      record.commentsBlockUuid?.toLowerCase() !== summary.commentsBlockUuid?.toLowerCase() ||
      (previous && JSON.stringify(previous.comments) !== JSON.stringify(loaded.comments))
    ) {
      const next = { ...record, ...summary }
      this.noteEntityReplaced(this.applyLocalUpsert(next), next)
      this.deliver()
    }
    return true
  }

  /**
   * Stores a page's comments `containers` as a mutation just left them. The caller updates the
   * entity record (`upsertLocalEntity`), which notifies. `confirmed`: they were read back from the
   * page after the write, so any later read that differs is a newer change and applies at once.
   */
  public setLocalComments(
    pageUuid: string,
    containers: ReadonlyArray<CommentsContainer>,
    opts: { confirmed?: boolean } = {}
  ): void {
    const key = pageUuid.toLowerCase()
    this.outdateCommentReads(key)
    this.cacheComments(key, {
      ...toLoadedComments(containers),
      ...(opts.confirmed ? {} : { writtenAt: Date.now() }),
    })
  }

  /**
   * `rejectsReadForUnconfirmedWrite` for the comments of a page read: an edited body changes no
   * record field (`edited::` only within the same minute), so the records can agree although the
   * read is older than the edit.
   */
  private rejectsStaleComments(
    pageUuid: string,
    containers: ReadonlyArray<CommentsContainer>,
    pageName: string
  ): boolean {
    const cached = this.commentCache.get(pageUuid.toLowerCase())
    if (cached?.writtenAt === undefined) return false
    const dueAt = cached.writtenAt + this.localWriteConfirmMs
    if (
      Date.now() >= dueAt ||
      JSON.stringify(cached.comments) === JSON.stringify(readComments(containers))
    ) {
      delete cached.writtenAt
      return false
    }
    this.scheduleUnconfirmedRecheck(pageName.trim().toLowerCase(), pageName, dueAt)
    return true
  }

  /** Whether a local comment write of this page is not confirmed by a read yet. */
  private hasUnconfirmedComments(pageUuid: string | undefined): boolean {
    return this.commentCache.get(pageUuid?.toLowerCase() ?? '')?.writtenAt !== undefined
  }

  /**
   * Whether a read begun at `readAt` is the newest look at the page's comments so far; it then
   * counts as what is in memory. See `commentClock`.
   */
  private claimComments(pageUuid: string, readAt: number): boolean {
    if (readAt < this.commentsRevision(pageUuid)) return false
    this.commentsAsOf.set(pageUuid.toLowerCase(), readAt)
    return true
  }

  /** Makes every read of the page's comments that has already begun count as outdated. */
  private outdateCommentReads(key: string): void {
    this.commentsAsOf.set(key, ++this.commentClock)
  }

  /** The comments summary in memory for a page, or `null` when it is not cached as an entity. */
  private knownCommentsSummary(pageUuid: string): CommentsSummary | null {
    const loaded = this.commentCache.get(pageUuid.toLowerCase())
    if (loaded) {
      return { commentCount: loaded.comments.length, commentsBlockUuid: loaded.containerUuid }
    }
    const record = this.getEntityByCurrentUuid(pageUuid)
    return (
      record && { commentCount: record.commentCount, commentsBlockUuid: record.commentsBlockUuid }
    )
  }

  /** Caches `loaded` as the most recently used entry and evicts the least recently used ones. */
  private cacheComments(key: string, loaded: LoadedComments): void {
    this.commentCache.delete(key)
    this.commentCache.set(key, loaded)
    for (const oldest of this.commentCache.keys()) {
      if (this.commentCache.size <= MAX_CACHED_COMMENT_PAGES) break
      this.commentCache.delete(oldest)
    }
  }

  /**
   * Replaces a page's cached comments with those in `containers`, from its newest read
   * (`claimComments`). Returns whether they changed; does nothing for a page whose comments aren't
   * loaded or being loaded (a load that began earlier resolves with these).
   */
  private refreshCachedComments(
    pageUuid: string,
    containers: ReadonlyArray<CommentsContainer>
  ): boolean {
    const key = pageUuid.toLowerCase()
    const cached = this.commentCache.get(key)
    if (!cached) {
      // Not shown yet, so nothing changed.
      if (this.commentLoads.has(key)) this.cacheComments(key, toLoadedComments(containers))
      return false
    }
    const loaded = toLoadedComments(containers)
    // Set in place: a background refresh is not a use.
    this.commentCache.set(key, loaded)
    return JSON.stringify(cached.comments) !== JSON.stringify(loaded.comments)
  }

  /**
   * After a hydration, which reads no comment bodies: forgets the loaded comments, since an edit
   * made elsewhere or a re-index (new block uuids) need not show in the counts. Mounted views load
   * theirs again. Only a local write Logseq may not serve yet is kept. Reads begun before the
   * hydration's own (`readAt`) are outdated: they may predate the re-index. Later ones still apply,
   * as they can be newer than its counts. Returns whether any comments were forgotten.
   */
  private forgetUnverifiedComments(readAt: number): boolean {
    this.commentsHydratedAt = readAt
    let forgot = false
    for (const [key, { writtenAt }] of this.commentCache) {
      if (writtenAt !== undefined && Date.now() - writtenAt < this.localWriteConfirmMs) continue
      this.commentCache.delete(key)
      forgot = true
    }
    return forgot
  }

  private async queryPreBlocks(): Promise<{ map: Map<string, string>; ok: boolean }> {
    const map = new Map<string, string>()
    try {
      const rows = (await logseq.DB.datascriptQuery(`
        [:find ?page-name ?content
         :where
         [?b :block/pre-block? true]
         [?b :block/content ?content]
         [?b :block/page ?p]
         [?p :block/name ?page-name]
         [(clojure.string/starts-with? ?page-name "tasks/(t-")]]
      `)) as Array<[string, string]> | null

      const projRows = (await logseq.DB.datascriptQuery(`
        [:find ?page-name ?content
         :where
         [?b :block/pre-block? true]
         [?b :block/content ?content]
         [?b :block/page ?p]
         [?p :block/name ?page-name]
         [(clojure.string/starts-with? ?page-name "projects/(p-")]]
      `)) as Array<[string, string]> | null

      const combined: PreBlockRow[] = [
        ...(rows ?? []).map(([pageLower, content]) => ({ pageLower, content })),
        ...(projRows ?? []).map(([pageLower, content]) => ({ pageLower, content })),
      ]
      for (const row of combined) {
        if (typeof row.pageLower === 'string' && typeof row.content === 'string') {
          map.set(row.pageLower.toLowerCase(), row.content)
        }
      }
      return { map, ok: true }
    } catch (err) {
      console.warn('[logseq-advanced-task-manager] pre-block batch query fallback:', err)
      return { map, ok: false }
    }
  }

  private rebuildTicketIndex(): void {
    const allByTicket = new Map<string, EntityRecord[]>()
    this.lowerNameByUuid = new Map()
    for (const record of [...this.tasksByLower.values(), ...this.projectsByLower.values()]) {
      if (record.uuid) this.lowerNameByUuid.set(record.uuid.toLowerCase(), record.lowerName)
      const list = allByTicket.get(record.ticketId) ?? []
      list.push(record)
      allByTicket.set(record.ticketId, list)
    }

    const canonicalByTicket = new Map<string, EntityRecord>()
    for (const [ticketId, list] of allByTicket.entries()) {
      canonicalByTicket.set(ticketId, chooseCanonicalEntity(list))
    }

    this.entitiesByTicketIdAll = allByTicket
    this.entitiesByTicketId = canonicalByTicket
  }

  private rebuildLabels(): void {
    const labels = new Set<string>(Object.keys(this.settings.labelColors))
    for (const t of this.tasksByLower.values()) {
      for (const l of t.labels) labels.add(l)
    }
    for (const p of this.projectsByLower.values()) {
      for (const l of p.labels) labels.add(l)
    }
    this.allLabels = labels
  }
}

/** Whether two label lists are identical (same labels, same order); a reorder just rebuilds. */
function sameLabels(a: readonly string[], b: readonly string[]): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false
  }
  return true
}
