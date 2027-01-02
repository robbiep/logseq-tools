import type { BlockEntity, IBatchBlock, PageEntity } from '@logseq/libs/dist/LSPlugin'
import {
  COMMENTS_CONTAINER_CONTENT,
  editedCommentContent,
  findCommentsContainers,
  isCommentsContainerContent,
  newCommentContent,
  NO_COMMENTS,
  normalizeCommentBody,
  summarizeComments,
  toCommentRecord,
  type CommentBlockNode,
  type CommentRecord,
  type CommentsContainer,
  type CommentsSummary,
} from '../model/comments'
import {
  formatEntityDateLink,
  formatTimestamp,
  formatTimestampWithSeconds,
  parseEntityDateTime,
  unwrapEntityDate,
} from '../model/dates'
import {
  customPropertyKeyRenameMaps,
  describePageFilterMismatch,
  findCustomPropertyDef,
  getCustomPropertyDefsFor,
  getUnmappedCustomPropertyKeys,
  isReservedPropertyKey,
  matchesPageFilter,
  pageFilterPagePropertyLine,
  readCustomPropertyOptionValues,
  BUILT_IN_ENTITY_PROPERTY_KEYS,
  serializeCustomPropertyValue,
  splitPageLinkValue,
  unmappedTextPropertyDef,
  type CustomPropertyKeyRename,
} from '../model/customProperties'
import {
  conversionPropertyUpdates,
  mapStatusForConversion,
  type ConversionTarget,
} from '../model/convertEntity'
import { buildDeleteCleanupGraphStatePatch, type DeletedEntityRef } from '../model/graphState'
import { getDescendantTasks, wouldCreateCycle } from '../model/hierarchy'
import { formatEntityPageMarkdown, type EntityMarkdownOptions } from '../model/markdownExport'
import { applyOptionChangeToList, type OptionChange } from '../model/optionEdits'
import type { TaskLinkUpdate } from '../model/taskLinks'
import {
  computeNextNumericId,
  findTopLevelWikiLinks,
  formatEntityPageName,
  formatTicketId,
  hasEntityPageName,
  logseqLinkTargets,
  parseEntityPageName,
  replaceTopLevelWikiLinks,
  replaceWikiLinkTarget,
  sanitizeTitleForPageName,
  stripWikiLink,
  toWikiLink,
} from '../model/naming'
import {
  block1RecordFields,
  isPropertiesBlock,
  isPropertyLine,
  parseProjectProperties,
  parseRawProperties,
  parseTaskProperties,
  normalizePropertyObject,
  patchPropertiesContent,
  replacePageLinkListTarget,
  replacePropertyLinkTarget,
  serializeProperties,
} from '../model/properties'
import type {
  CustomPropertyPageFilter,
  CustomPropertyValue,
  EntityRecord,
  EntityType,
  ParsedEntityName,
  PluginSettings,
  Priority,
  ProjectRecord,
  TaskRecord,
} from '../model/types'
import { EMPTY_BLOCK1_META, parseBlock1Meta, type Block1Meta } from '../model/latmBlock1'
import {
  appendStatusTransition,
  mergeStatusHistoryEntries,
  normalizeTicketKey,
  type StatusTransition,
} from '../model/statusHistory'
import { getDefaultStatusName, resolveStatusDefinition } from '../model/workflows'
import { isReservedPageName, TASKS_HUB_PAGE_NAME } from '../hubPage'
import { pageNameFromRouteHash } from '../routeHash'
import { moveCommentsToPage } from './blockMove'
import { GraphChangedError, isGraphChangedError } from './graphChanged'
import { linkTargetClause } from './linkQuery'
import {
  findReindexedPage,
  hasPageProperties,
  isOrphanPage,
  isPageConfirmedEmpty,
} from './pageEmptiness'
import { readPageFileContent, readPageFileTimes } from './pageFile'
import { normalizeUuid, pageTreeId, sameUuid } from './uuid'
import { isBareStubRecord, type EntityPageMove, type TaskManagerStore } from './store'
import type { TodoSyncManager } from './todoSync'

/**
 * Computes Block 1's next `latm` metadata (`model/latmBlock1.ts`) from the metadata currently
 * on disk, so it lands in the same `updateBlock` as the property changes (B2.6).
 */
type Block1MetaUpdate = (current: Block1Meta) => Block1Meta

/** What kind of page Logseq manages `page` as, when it is neither a note nor an entity. */
function specialPageKind(page: PageEntity): 'journal page' | 'whiteboard' | null {
  if (page['journal?']) return 'journal page'
  return page.type === 'whiteboard' ? 'whiteboard' : null
}

/** What a page rename or Block 1 write needs to know: an entity record, or any regular page. */
type PageIdentity = Pick<EntityRecord, 'uuid' | 'originalName' | 'lowerName'>

/** Block 1 property changes, or a function computing them from the properties on disk. */
type Block1Updates =
  | Record<string, string | null | undefined>
  | ((raw: Record<string, string>) => Record<string, string | null | undefined>)

/** The `edited::` stamp of a comment write, and Block 1 as written with it. */
interface CommentStamp {
  at: string
  block1: string
}

/** Metadata update appending one status transition to the history. */
function appendTransitionMeta(transition: StatusTransition): Block1MetaUpdate {
  return (current) => ({ ...current, history: appendStatusTransition(current.history, transition) })
}

/**
 * Metadata update for a field patch: appends `from → to` at `at` when the patch changes the
 * status (`to` given and different) and is stamped; otherwise `undefined` (comment kept as is).
 */
function statusChangeMeta(
  from: string,
  to: string | undefined,
  at: string | null
): Block1MetaUpdate | undefined {
  return to !== undefined && to !== from && at ? appendTransitionMeta({ at, from, to }) : undefined
}

export interface CreateTaskInput {
  title: string
  status?: string
  project?: string | null
  priority?: Priority | null
  scheduled?: string | null
  due?: string | null
  parentTask?: string | null
  labels?: string[]
  /**
   * Extra Block 1 property lines written as-is (raw values, keyed as read from Markdown), e.g.
   * every other property of the page being cloned (F1.8). The plugin's own keys and
   * `id`/`alias`/identity keys are dropped (`pickDuplicableProperties`).
   */
  extraProperties?: Record<string, string>
  /** Note blocks (with children) inserted below Block 1 instead of the blank note block (F1.8). */
  bodyBlocks?: IBatchBlock[]
  /**
   * Clone (U-19): page name of the Task this one is cloned from, written as
   * `clones:: [[<page>]]` (resolved through `resolveEntityRef`, like `parent-task::`).
   */
  clones?: string | null
  bodyLines?: string[]
  /**
   * Internal (promotion with children to move): skip the blank editable note block that a
   * body-less new page otherwise gets below its (hidden) Block 1.
   */
  skipInitialBlankBlock?: boolean
}

export interface CreateProjectInput {
  title: string
  status?: string
  priority?: Priority | null
  startDate?: string | null
  targetDate?: string | null
  labels?: string[]
  /** As in `CreateTaskInput.extraProperties`. */
  extraProperties?: Record<string, string>
  /** As in `CreateTaskInput.bodyBlocks`. */
  bodyBlocks?: IBatchBlock[]
  /** As in `CreateTaskInput.clones`, for the source Project. */
  clones?: string | null
}

/** Result of a graph-wide option rewrite (U-29): pages written, and pages whose write failed. */
export interface OptionRewriteResult {
  updatedCount: number
  failedPages: string[]
}

/** Progress of one bulk operation, emitted on start, after each item, and once when done. */
export interface BulkProgressEvent {
  /** Unique per bulk operation; several can run at once (e.g. quick label toggles). */
  id: number
  total: number
  completed: number
  done: boolean
}

export type BulkProgressListener = (event: BulkProgressEvent) => void

/** A main-view route captured before a page delete, for `withRoutePreserved`. */
interface RouteSnapshot {
  /** Page shown in the main view (empty when none, e.g. the journals home). */
  pageName: string
  /** Zoomed-in block uuid when the main view shows a block instead of a page. */
  blockUuid: string
  /** Host URL hash, used when neither a page nor a block is shown. */
  hash: string
}

/**
 * How long an expired own-write suppression entry is kept so backlogged `DbChangeProcessor`
 * checks of changes received inside its window still see it.
 */
const SUPPRESSION_RETENTION_MS = 10 * 60_000

/** Logseq's host window (plugins run in an iframe), or `null` when inaccessible. */
function getHostWindow(): Window | null {
  try {
    return (window.top || window.parent || window) as Window
  } catch {
    return null
  }
}

/** Lower-case `:block/name` prefix of every page of `entityType`, as matched by Datalog. */
export const LIVE_ENTITY_NAME_PREFIX: Record<EntityType, string> = {
  task: 'tasks/(t-',
  project: 'projects/(p-',
}

/**
 * Every `Tasks/(T-…` / `Projects/(P-…` page name currently in Logseq's DB, read live for ID
 * allocation (DT-3). A Datalog prefix query on `:block/name` (lower-cased names, which
 * `parseEntityPageName` accepts) is tried first; if Datalog is unavailable or fails it falls
 * back to the O(N) `getAllPages()`. Returns `null` when neither could be read.
 */
async function readLiveEntityPageNames(entityType: EntityType): Promise<string[] | null> {
  const prefix = LIVE_ENTITY_NAME_PREFIX[entityType]
  try {
    const rows = (await logseq.DB.datascriptQuery(`
      [:find ?name
       :where
       [?p :block/name ?name]
       [(clojure.string/starts-with? ?name ${JSON.stringify(prefix)})]]
    `)) as unknown
    if (Array.isArray(rows)) {
      const names: string[] = []
      for (const row of rows) {
        const name: unknown = Array.isArray(row) ? row[0] : row
        if (typeof name === 'string') names.push(name)
      }
      return names
    }
  } catch (err) {
    console.warn('[logseq-advanced-task-manager] live entity name query failed:', err)
  }
  try {
    const pages = await logseq.Editor.getAllPages()
    if (!Array.isArray(pages)) return null
    const names: string[] = []
    for (const p of pages) {
      const name = p.originalName || p.name
      if (name && name.toLowerCase().startsWith(prefix)) names.push(name)
    }
    return names
  } catch (err) {
    console.warn('[logseq-advanced-task-manager] getAllPages() failed:', err)
    return null
  }
}

/** Result of `EntityMutations.convertEntity`. */
export interface ConvertEntityResult {
  newPageName: string
  /** The new ticket ID, or `null` for a regular page. */
  ticketId: string | null
  /** Pages (the converted one or its tasks) that could not be updated after the rename landed. */
  failedPages: string[]
}

type TaskFieldsPatch = Partial<{
  status: string
  project: string | null
  priority: Priority | null
  scheduled: string | null
  due: string | null
  parentTask: string | null
  labels: string[]
  /** Custom property values by key (F1.2); `null` removes the line. See `CustomPropertiesPatch`. */
  customProperties: CustomPropertiesPatch
}>

type ProjectFieldsPatch = Partial<{
  status: string
  priority: Priority | null
  startDate: string | null
  targetDate: string | null
  labels: string[]
  /** Custom property values by key (F1.2); `null` removes the line. See `CustomPropertiesPatch`. */
  customProperties: CustomPropertiesPatch
}>

/**
 * Custom property values to write (F1.2), keyed by definition key. Each value is formatted
 * for its definition's type (`serializeCustomPropertyValue`) and written as a native Block 1
 * `<key>:: <value>` line in the same single `updateBlock` as `edited::`; `null` (or a value
 * that formats to nothing) removes the line. A key without a definition for the entity type
 * is rejected.
 */
export type CustomPropertiesPatch = Record<string, CustomPropertyValue>

/**
 * The detail page's section toggles persisted as booleans in Block 1's `latm` comment
 * (`EntityMutations.updateEntityBlock1Toggle`): the Properties table and the
 * Tasks / Subtasks section.
 */
type Block1ToggleField = 'propsExpanded' | 'tasksExpanded'
const BLOCK1_TOGGLE_FIELDS: readonly Block1ToggleField[] = ['propsExpanded', 'tasksExpanded']

/** `created::` / `edited::` filled in by the plugin when the file's time can't be determined. */
const UNKNOWN_TIMESTAMP = 'UNKNOWN'

/**
 * Whether the entity's Block 1 holds a `created::`. Without a properties block, `createdAt` can
 * still be an old page property that Logseq kept after it was removed from the file.
 */
function hasStoredCreated(entity: EntityRecord): boolean {
  return isPropertiesBlock(entity.rawBlock1Content) && Boolean(entity.createdAt)
}

type RegeneratedFields = Pick<
  EntityRecord,
  'status' | 'priority' | 'labels' | 'createdAt' | 'editedAt' | 'statusChangedAt' | 'order'
>

/**
 * Every field the record must show once a page that had no properties block got `block1` (all of the
 * entity type's own fields, not only the shared ones in the type; `block1RecordFields` has the
 * rest). `live` can still hold old page properties that Logseq kept after they were removed from
 * the file, or lack those of a block that has just turned up. A field that changed since `before`
 * (the record when the write started) is newer than `block1` and stays as it is.
 */
function regeneratedFields(
  before: EntityRecord,
  live: EntityRecord,
  block1: string,
  settings: PluginSettings
): Partial<RegeneratedFields> {
  const fields = live.entityType === 'task' ? parseTaskProperties(block1) : parseProjectProperties(block1)
  // A rank that isn't the one in its Block 1 is optimistic: its own write is still queued.
  const orderPending = live.order !== parseBlock1Meta(live.rawBlock1Content).order
  const written = {
    ...fields,
    status: fields.status ?? getDefaultStatusName(live.entityType, settings),
    order: orderPending ? live.order : parseBlock1Meta(block1).order,
  }
  const valueOf = (entity: EntityRecord, key: string) =>
    JSON.stringify((entity as unknown as Record<string, unknown>)[key])
  return Object.fromEntries(
    Object.entries(written).filter(([key]) => valueOf(live, key) === valueOf(before, key))
  )
}

/**
 * What a property edit wrote besides the edit itself (`EntityMutations.withMissingProperties`),
 * read from the Block 1 it wrote: the `created::` / `status::` that `live`'s own Block 1 did not
 * hold yet, or every field when it had no properties block at all.
 */
function filledInFields(
  before: EntityRecord,
  live: EntityRecord,
  writtenBlock1: string,
  settings: PluginSettings
): Partial<RegeneratedFields> {
  if (!isPropertiesBlock(live.rawBlock1Content)) return regeneratedFields(before, live, writtenBlock1, settings)
  const { created, status } = parseRawProperties(writtenBlock1)
  return {
    ...(hasStoredCreated(live) ? {} : { createdAt: created ?? null }),
    ...(status && !parseRawProperties(live.rawBlock1Content).status ? { status } : {}),
  }
}

/**
 * Graph-switch safety: every multi-step write captures `store.graphEpoch` when it starts and
 * calls `assertGraph(epoch)` after each `await` and before each write, throwing
 * `GraphChangedError` once the user has switched graphs (the Logseq API would otherwise run
 * the remaining steps against the NEW graph). Existing entity pages are addressed only by
 * their cached page uuid, never by name: Logseq's `prependBlockInPage(name)` /
 * `appendBlockInPage(name)` create a missing page, which is how a bulk edit interrupted by a
 * graph switch used to recreate the old graph's tasks in the new one.
 */
/** How long a plugin rename's old name stays marked as its own move (`noteOwnPageMove`). */
const OWN_PAGE_MOVE_TTL_MS = 10_000
/**
 * How long a renamed-away name stays "recent" (`wasRecentlyRenamedFrom`). Logseq re-creates a
 * uuid-less page at it while re-parsing stale property text, within seconds of the rename.
 */
const RECENT_RENAME_SOURCE_TTL_MS = 60_000

/**
 * Whether the EDN of a block's `:block/properties-text-values` (`{:owner "[[A]], [[B]]"}`) links
 * `targetLower`: a `[[...]]` target, or a whole comma-separated item of a quoted value, equal to
 * it ignoring case. Exact matches only, so renaming `Core` never matches `[[Core V2]]`.
 */
function propertyTextValuesLink(textValues: string, targetLower: string): boolean {
  // Balanced scan: a linked title may itself contain `[[Page]]` links (M-15).
  for (const m of findTopLevelWikiLinks(textValues)) {
    if (m.inner.trim().toLowerCase() === targetLower) return true
  }
  for (const m of textValues.matchAll(/"((?:[^"\\]|\\.)*)"/g)) {
    const items = replaceTopLevelWikiLinks(m[1], () => ',').split(',')
    if (items.some((item) => item.trim().replace(/^#/, '').toLowerCase() === targetLower)) return true
  }
  return false
}

/**
 * Whether block `content` links `targetLower`: a balanced top-level `[[...]]` link anywhere, or
 * an item of a `key:: value` property line (`splitPageLinkValue`: links, `#tags` and bare
 * comma-separated names), equal to it ignoring case.
 */
function blockContentLinks(content: string, targetLower: string): boolean {
  if (findTopLevelWikiLinks(content).some((m) => m.inner.trim().toLowerCase() === targetLower)) {
    return true
  }
  for (const line of content.split(/\r?\n/)) {
    const match = /^\s*[^\s:]+::\s*(.*)$/.exec(line)
    if (match && splitPageLinkValue(match[1]).some((p) => p.toLowerCase() === targetLower)) return true
  }
  return false
}

export class EntityMutations {
  private store: TaskManagerStore
  private todoSync: TodoSyncManager
  private suppressedEditedPages = new Map<string, number>()
  private bulkProgressListener: BulkProgressListener | null = null
  private entityDeletedListener: ((deleted: DeletedEntityRef) => void) | null = null
  private routeRestoringListener: ((pageName: string) => void) | null = null
  private bulkSeq = 0
  /**
   * Route guard for page deletes (see `withRoutePreserved`): nesting depth, the route captured
   * by the outermost guard, and the lower-case page names deleted while it is active.
   */
  private routeGuard: { depth: number; route: RouteSnapshot | null; deleted: Set<string> } = {
    depth: 0,
    route: null,
    deleted: new Set(),
  }
  /** Tail of the promise chain that serializes ticket-ID allocation + page creation. */
  private creationLock: Promise<void> = Promise.resolve()
  /** Per-ticket-ID (upper-case) tails of the promise chains that serialize `renameEntity`. */
  private renameLocks = new Map<string, Promise<void>>()
  /**
   * Lowercased names an entity was just renamed away from: when (`at`), until when it counts
   * (`until`, ms) and the graph epoch it happened in. Cleared on graph change.
   */
  private recentRenameSources = new Map<string, { at: number; until: number; epoch: number }>()
  /**
   * Lower-cased old names of pages the plugin is renaming, until when and in which graph epoch
   * (`noteOwnPageMove`). Cleared on graph change.
   */
  private ownPageMoves = new Map<string, { until: number; epoch: number }>()
  /**
   * Page names handed out by `allocateUniquePageName` in the current graph epoch. Covers
   * allocations whose page isn't (yet) in the store, e.g. a create that failed after
   * `createPage` landed, so a hydrated allocation (which skips `getAllPages()`) never
   * reuses their ID. Reset lazily when `store.graphEpoch` moves on.
   */
  private allocatedNames: { epoch: number; names: Set<string> } = { epoch: -1, names: new Set() }

  constructor(store: TaskManagerStore, todoSync: TodoSyncManager) {
    this.store = store
    this.todoSync = todoSync
  }

  /** Receives progress for every `bulk*` operation (drives the bulk progress dialog). */
  public setBulkProgressListener(listener: BulkProgressListener | null): void {
    this.bulkProgressListener = listener
  }

  /**
   * Called synchronously after a Task/Project page is deleted, before the store notifies,
   * so UI holding its own copy of graph state (mounted Hubs' live filters, which are never
   * re-read from `hubViewState`) can prune the entity before the re-render.
   */
  public setEntityDeletedListener(listener: ((deleted: DeletedEntityRef) => void) | null): void {
    this.entityDeletedListener = listener
  }

  /**
   * Called just before the main route is put back on page `pageName` after Logseq redirected away
   * from it (page deletes and renames), so views can tell it from the user navigating there.
   */
  public setRouteRestoringListener(listener: ((pageName: string) => void) | null): void {
    this.routeRestoringListener = listener
  }

  /**
   * Whether an entity was renamed away from `pageName` within the last
   * `RECENT_RENAME_SOURCE_TTL_MS`. Logseq can leave a uuid-less page at that old name (stale
   * property text); the reconciler must not take a link to it as a request to rename back (DT-5).
   */
  public wasRecentlyRenamedFrom(pageName: string): boolean {
    return this.renamedFromAt(pageName) !== null
  }

  /**
   * When (ms) an entity of the current graph was renamed away from `pageName`, if that was
   * within `RECENT_RENAME_SOURCE_TTL_MS`; else `null`. Lets the reconciler tell a block the user
   * changed after the rename (a rename back) from one changed before it (M-06).
   */
  public renamedFromAt(pageName: string): number | null {
    const key = pageName.trim().toLowerCase()
    const entry = this.recentRenameSources.get(key)
    if (!entry) return null
    if (entry.until <= Date.now() || entry.epoch !== this.store.graphEpoch) {
      this.recentRenameSources.delete(key)
      return null
    }
    return entry.at
  }

  /**
   * Forgets per-graph rename bookkeeping (recent rename sources, own page moves, `edited::`
   * suppression windows): page names of the previous graph mean nothing in the next one.
   */
  public resetForGraphChange(): void {
    this.recentRenameSources.clear()
    this.ownPageMoves.clear()
    this.suppressedEditedPages.clear()
    this.block1Writes.clear()
    this.block1TogglePending.clear()
    this.block1ToggleConfirmed.clear()
    this.commentLocks.clear()
    this.pendingCommentAdds.clear()
  }

  /**
   * Whether a `renameEntity` of `ticketId` is queued or running. The live `TicketReconciler`
   * ignores the ticket meanwhile: the rename's own `DB.onChanged` events (blocks linking the new
   * name while the store still holds the old one) would read as an external rename or a conflict.
   */
  public isRenaming(ticketId: string): boolean {
    return this.renameLocks.has(normalizeTicketKey(ticketId))
  }

  /**
   * Resolves once every rename of `ticketId` queued so far has settled (at once when none is).
   * The reconciler re-checks links it skipped meanwhile (`isRenaming`) after this.
   */
  public whenRenameSettled(ticketId: string): Promise<void> {
    return this.renameLocks.get(normalizeTicketKey(ticketId)) ?? Promise.resolve()
  }

  /**
   * Runs `fn` after every earlier call queued under `key` in `locks` has settled. A rejection is
   * returned to the caller but never blocks later callers. Not reentrant.
   */
  private runSerialized<T>(
    locks: Map<string, Promise<void>>,
    key: string,
    fn: () => Promise<T>
  ): Promise<T> {
    const run = (locks.get(key) ?? Promise.resolve()).then(fn)
    const tail = run.then(
      () => undefined,
      () => undefined
    )
    locks.set(key, tail)
    void tail.then(() => {
      if (locks.get(key) === tail) locks.delete(key)
    })
    return run
  }

  /**
   * Runs `fn` after every earlier `withRenameLock` call for the same ticket has settled, so two
   * renames of one entity never interleave their `renamePage` / link repair / Block 1 writes.
   * Not reentrant.
   */
  private withRenameLock<T>(ticketId: string, fn: () => Promise<T>): Promise<T> {
    return this.runSerialized(this.renameLocks, normalizeTicketKey(ticketId), fn)
  }

  /**
   * Runs `fn` after every earlier `withCreationLock` call has settled, so ticket-ID
   * allocation and the page create/rename that claims the ID never interleave (two
   * concurrent creates would otherwise both pick the same `T-N`). A rejection (including
   * `GraphChangedError`) is returned to the caller but never blocks later callers.
   * Not reentrant: calling it from inside `fn` deadlocks.
   */
  public withCreationLock<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.creationLock.then(fn)
    this.creationLock = run.then(
      () => undefined,
      () => undefined
    )
    return run
  }

  private assertGraph(epoch: number): void {
    if (this.store.graphEpoch !== epoch) {
      throw new GraphChangedError()
    }
  }

  /** `assertGraph` for right after an operation's main write: that write did land. */
  private assertGraphAfterWrite(epoch: number): void {
    if (this.store.graphEpoch !== epoch) {
      throw new GraphChangedError(
        'The graph changed while this edit was finishing: it was saved, but follow-up updates (e.g. subtasks or linked TODOs) were skipped.',
        { landed: true }
      )
    }
  }

  /** Runs nested steps of a larger operation; their landed writes don't complete it. */
  private async nestedStep(step: Promise<void>): Promise<void> {
    try {
      await step
    } catch (err) {
      if (isGraphChangedError(err) && err.landed) throw new GraphChangedError()
      throw err
    }
  }

  private emitBulkProgress(event: BulkProgressEvent): void {
    try {
      this.bulkProgressListener?.(event)
    } catch (err) {
      console.error('[logseq-advanced-task-manager] bulk progress listener error:', err)
    }
  }

  /**
   * Runs `fn` for each unique, non-empty item in order, reporting progress. When the graph
   * changes mid-way it stops and throws a `GraphChangedError` saying how many items were
   * done, and in which graph; other errors propagate unchanged.
   *
   * The loop runs inside one `store.batch()`, so the whole bulk operation (including
   * cascades, detaches and re-parenting nested in `fn`) re-renders mounted views once at the
   * end, even when it stops early. Progress events still fire per item for the dialog.
   */
  private async runBulk(
    items: string[],
    noun: { one: string; many: string; verb: string },
    fn: (item: string, epoch: number) => Promise<void>
  ): Promise<void> {
    const unique = Array.from(new Set(items.map((n) => n.trim()).filter(Boolean)))
    const epoch = this.store.graphEpoch
    const graphName = this.store.lastHydratedGraphName
    const id = ++this.bulkSeq
    const total = unique.length
    let completed = 0
    this.emitBulkProgress({ id, total, completed, done: false })
    try {
      await this.store.batch(async () => {
        for (const item of unique) {
          try {
            this.assertGraph(epoch)
            await fn(item, epoch)
          } catch (err) {
            if (!isGraphChangedError(err)) throw err
            if (err.landed) {
              completed++
              this.emitBulkProgress({ id, total, completed, done: false })
            }
            const what = total === 1 ? noun.one : noun.many
            const where = graphName ? ` in "${graphName}"` : ''
            throw new GraphChangedError(
              `Bulk update interrupted by graph switch: ${completed} of ${total} ${what} ${noun.verb}${where}.`
            )
          }
          completed++
          this.emitBulkProgress({ id, total, completed, done: false })
        }
      })
    } finally {
      this.emitBulkProgress({ id, total, completed, done: true })
    }
  }

  /**
   * Runs `fn` (which deletes pages) and then puts the user back on the route they were on.
   * Logseq OG's `deletePage` API always redirects to home first (`page-handler/delete!` calls
   * `redirect-to-home!` unconditionally), which would drop the user out of the Tasks Hub.
   * Re-entrant: only the outermost guard captures and restores, so a bulk delete restores
   * once at the end. Not restored when the page the user was on was itself deleted (callers
   * navigate somewhere sensible) or after a graph switch.
   */
  private async withRoutePreserved<T>(fn: () => Promise<T>): Promise<T> {
    const guard = this.routeGuard
    if (guard.depth > 0) {
      guard.depth++
      try {
        return await fn()
      } finally {
        guard.depth--
      }
    }
    const epoch = this.store.graphEpoch
    guard.depth = 1
    guard.deleted = new Set()
    guard.route = await this.captureRoute()
    try {
      return await fn()
    } finally {
      const route = guard.route
      const deleted = guard.deleted
      guard.depth = 0
      guard.route = null
      guard.deleted = new Set()
      if (
        route &&
        deleted.size > 0 &&
        this.store.graphEpoch === epoch &&
        !(route.pageName && deleted.has(route.pageName.toLowerCase()))
      ) {
        try {
          if (!(await this.isOnRoute(route))) this.restoreRoute(route)
        } catch (err) {
          console.warn('[logseq-advanced-task-manager] could not restore route after delete:', err)
        }
      }
    }
  }

  /** Snapshot of the main view's route: its page (or zoomed block) and the host URL hash. */
  private async captureRoute(): Promise<RouteSnapshot> {
    const route: RouteSnapshot = { pageName: '', blockUuid: '', hash: '' }
    try {
      const cur = (await logseq.Editor.getCurrentPage()) as {
        originalName?: unknown
        name?: unknown
        uuid?: unknown
      } | null
      if (typeof cur?.originalName === 'string' && cur.originalName.trim()) {
        route.pageName = cur.originalName.trim()
      } else if (typeof cur?.name === 'string' && cur.name.trim()) {
        route.pageName = cur.name.trim()
      } else if (typeof cur?.uuid === 'string' && cur.uuid.trim()) {
        route.blockUuid = cur.uuid.trim()
      }
    } catch {
      // getCurrentPage unavailable: fall back to the hash
    }
    try {
      route.hash = getHostWindow()?.location?.hash ?? ''
    } catch {
      route.hash = ''
    }
    return route
  }

  private async isOnRoute(route: RouteSnapshot): Promise<boolean> {
    const now = await this.captureRoute()
    if (route.pageName) return now.pageName.toLowerCase() === route.pageName.toLowerCase()
    if (route.blockUuid) return now.blockUuid === route.blockUuid
    return now.hash === route.hash
  }

  /** Navigates back to `route`, replacing the history entry Logseq's redirect added. */
  private restoreRoute(route: RouteSnapshot): void {
    if (route.pageName) {
      this.routeRestoringListener?.(route.pageName)
      logseq.App.replaceState('page', { name: route.pageName })
    } else if (route.blockUuid) {
      logseq.App.replaceState('page', { name: route.blockUuid })
    } else if (!route.hash || route.hash === '#/' || route.hash === '#') {
      logseq.App.replaceState('home')
    } else {
      const win = getHostWindow()
      if (win) win.location.hash = route.hash
    }
  }

  /**
   * Records that the plugin itself is renaming the page `oldName` (`renamePagePreservingRoute`,
   * used by every plugin page rename, each of which repairs its own links). A refresh that sees
   * the move meanwhile still reports it to the page-moved listener, which then skips its repair
   * (`repairReferencesAfterPageMove`): a second concurrent repair would only add duplicate
   * writes and undo entries. Flows outside the rename lock (`resolveByReassigningNewId`) need
   * this; `isRenaming` covers `renameEntity`.
   */
  private noteOwnPageMove(oldName: string): void {
    const now = Date.now()
    for (const [name, entry] of this.ownPageMoves) {
      if (entry.until < now) this.ownPageMoves.delete(name)
    }
    this.ownPageMoves.set(oldName.trim().toLowerCase(), {
      until: now + OWN_PAGE_MOVE_TTL_MS,
      epoch: this.store.graphEpoch,
    })
  }

  private isOwnPageMove(oldName: string): boolean {
    const entry = this.ownPageMoves.get(oldName.trim().toLowerCase())
    return entry !== undefined && entry.until >= Date.now() && entry.epoch === this.store.graphEpoch
  }

  public suppressEditedTouch(pageName: string, ttlMs = 2000): void {
    const clean = pageName.trim().toLowerCase()
    if (!clean) return
    this.suppressedEditedPages.set(clean, Date.now() + ttlMs)
  }

  /**
   * Whether a change to `pageName` that happened at `at` (default: now) falls inside the
   * plugin's own-write window opened by `suppressEditedTouch`. `DbChangeProcessor` passes the
   * time it *received* the change: after a long bulk edit it can work through a backlog
   * seconds later, when the window has closed for the bulk's own writes, which would then be
   * re-stamped as user edits.
   */
  public isEditedTouchSuppressed(pageName: string, at = Date.now()): boolean {
    const clean = pageName.trim().toLowerCase()
    if (!clean) return false
    const expiresAt = this.suppressedEditedPages.get(clean)
    if (!expiresAt) return false
    if (at > expiresAt) {
      // Keep the entry a while for backlogged checks of earlier changes; then forget it.
      if (Date.now() > expiresAt + SUPPRESSION_RETENTION_MS) this.suppressedEditedPages.delete(clean)
      return false
    }
    return true
  }

  /**
   * (Re)opens the own-write windows of `pageName`, right before the plugin writes to it: no
   * `edited::` stamp, and no TODO sync (which only looks at Tasks) for what `DB.onChanged` reports.
   */
  private suppressOwnWriteEcho(pageName: string): void {
    this.suppressEditedTouch(pageName)
    this.todoSync.suppress(`page:${pageName.toLowerCase()}`)
  }

  private formatNowTimestamp(): string {
    return formatTimestamp(new Date(), this.store.dateFormat)
  }

  /** Creates the `[[Tasks Hub]]` page that hosts the Hub UI if it doesn't exist yet. */
  public async ensureTasksHubPage(): Promise<void> {
    const existing = await logseq.Editor.getPage(TASKS_HUB_PAGE_NAME)
    if (!existing) {
      await logseq.Editor.createPage(TASKS_HUB_PAGE_NAME, {}, {
        redirect: false,
        createFirstBlock: false,
      })
    }
  }

  /**
   * Picks the next free `T-N` / `P-N` page name. Call it inside `withCreationLock` together
   * with the write that claims the name, or a concurrent create can pick the same ID.
   *
   * The taken IDs come from the store, this epoch's earlier allocations, and a live read of
   * every `Tasks/(T-` / `Projects/(P-` page in Logseq's DB (`readLiveEntityPageNames`). The
   * live read runs even once the store has hydrated (DT-3): `hasHydratedGraph` turns true
   * after the first page pass, which can predate indexing of some entity pages, and pages
   * made outside the plugin (`Cmd+K`, file sync) only reach the store later, so the store
   * alone could hand out an ID that already exists. The `getPage(candidate)` / ticket-ID
   * loop then also skips exact-title collisions.
   *
   * Scanning starts at the graph-synced `nextTaskId` / `nextProjectId` floor when that is
   * higher, so IDs of deleted entities are never reused. Before `[[Tasks]]` graph state has
   * settled the floor isn't in `settings` yet, so it is read from `[[Tasks]]` directly
   * (`store.readDiskNextEntityId`). Callers advance the floor with
   * `advanceNextEntityIdCounter` once the page claiming the ID exists.
   *
   * Throws when both live reads (Datalog and `getAllPages()`) fail on a graph that hasn't
   * hydrated, and when `[[Tasks]]` can't be read before settling. A live read that succeeds
   * but comes back empty while Logseq is still loading is not detected: as before, the
   * allocation then relies on the store, the floor and the `getPage(candidate)` check.
   */
  public async allocateUniquePageName(
    entityType: EntityType,
    rawTitle: string,
    expectedEpoch?: number
  ): Promise<{
    pageName: string
    ticketId: string
    numericId: number
    sanitizedTitle: string
    titleChanged: boolean
  }> {
    const { sanitized, changed } = sanitizeTitleForPageName(rawTitle)
    if (!sanitized) {
      throw new Error('Title cannot be empty.')
    }

    const epoch = expectedEpoch ?? this.store.graphEpoch
    // Every read below targets whichever graph is open now: never allocate across a switch.
    this.assertGraph(epoch)
    if (this.allocatedNames.epoch !== epoch) {
      this.allocatedNames = { epoch, names: new Set() }
    }
    const allocated = this.allocatedNames.names

    const existingNames = new Set<string>(this.store.getAllEntityPageNames())
    for (const name of allocated) existingNames.add(name)
    const liveNames = await readLiveEntityPageNames(entityType)
    this.assertGraph(epoch)
    if (liveNames) {
      for (const name of liveNames) existingNames.add(name)
    } else if (!this.store.hasHydratedGraph) {
      throw new Error(
        'Could not read existing Tasks/Projects pages to pick a free ID. Try again in a moment.'
      )
    }
    // Ticket IDs held by any known page, whatever its title (names may be lower-cased).
    const takenTicketIds = new Set<string>()
    for (const name of existingNames) {
      const parsed = parseEntityPageName(name)
      if (parsed?.entityType === entityType) takenTicketIds.add(parsed.ticketId)
    }

    // Before settling, `settings` holds only in-memory counter bumps: add the on-disk floor.
    const floor = this.store.hasSettledGraphState
      ? this.persistedNextEntityId(entityType)
      : Math.max(
          (await this.store.readDiskNextEntityId(entityType)) ?? 1,
          this.persistedNextEntityId(entityType) ?? 1
        )
    this.assertGraph(epoch)
    let numericId = Math.max(computeNextNumericId(existingNames, entityType), floor ?? 1)
    while (true) {
      const candidate = formatEntityPageName(entityType, numericId, sanitized)
      const ticketId = formatTicketId(entityType, numericId)
      const conflictByName = await logseq.Editor.getPage(candidate)
      this.assertGraph(epoch)
      const conflictById =
        this.store.entitiesByTicketId.has(ticketId) || takenTicketIds.has(ticketId)
      if (!conflictByName && !conflictById) {
        // Reserved even if the caller's write later fails: it may have landed anyway, and a
        // skipped number is harmless while a reused one is a duplicate ticket ID.
        if (this.store.graphEpoch === epoch) allocated.add(candidate)
        return {
          pageName: candidate,
          ticketId,
          numericId,
          sanitizedTitle: sanitized,
          titleChanged: changed,
        }
      }
      numericId++
    }
  }

  /**
   * The record `entity` is cached as now, or `null` once deleted. Writes capture a record
   * before awaiting Logseq; upserting that snapshot would undo newer edits and, after a
   * rename, bring the old page name back. Looked up by page uuid, which a rename keeps.
   */
  private liveRecord<T extends EntityRecord>(entity: T): T | null {
    let live = this.store.getEntityByUuid(entity.uuid)
    if (!live) {
      const byName = this.store.getEntityByPageName(entity.lowerName)
      // A different page now at the old name (e.g. a stub Logseq re-created) is not this entity.
      live = byName && !(entity.uuid && byName.uuid && !sameUuid(byName.uuid, entity.uuid)) ? byName : null
    }
    return live?.entityType === entity.entityType ? (live as T) : null
  }

  /**
   * The page name to write for a `project::` / `parent-task::` target. A ref held since before
   * a rename (an open modal or picker) resolves to the page that has its ticket ID now, so
   * writing the link doesn't recreate the old page. Anything else is returned as passed.
   */
  private resolveEntityRef(ref: string | null | undefined, type: EntityType): string | null {
    const name = stripWikiLink(ref ?? '').trim()
    return name ? this.store.resolveEntityPageName(name, type) : null
  }

  private resolvePatchRefs(patch: TaskFieldsPatch): TaskFieldsPatch {
    const next = { ...patch }
    if (next.project) next.project = this.resolveEntityRef(next.project, 'project')
    if (next.parentTask) next.parentTask = this.resolveEntityRef(next.parentTask, 'task')
    return next
  }

  private persistedNextEntityId(entityType: EntityType): number | undefined {
    return entityType === 'task' ? this.store.settings.nextTaskId : this.store.settings.nextProjectId
  }

  /**
   * Raises the graph-synced next-ID counter past `numericId` (never lowers it) and queues
   * the `[[Tasks]]` write. Call once a page holding `numericId` exists (create, reassign).
   */
  public advanceNextEntityIdCounter(entityType: EntityType, numericId: number): void {
    const persistedNext = this.persistedNextEntityId(entityType)
    const nextCounter = Math.max(persistedNext ?? 1, numericId + 1)
    if (nextCounter === persistedNext) return
    this.store.updateGraphState(
      entityType === 'task' ? { nextTaskId: nextCounter } : { nextProjectId: nextCounter },
      { persist: true, notify: false }
    )
  }

  /**
   * After a delete or a conversion (U-22): locks the old ID out of reuse, prunes its ticket ID / page name
   * from `viewSorts` and project filters (`buildDeleteCleanupGraphStatePatch`),
   * and lets `entityDeletedListener` prune live UI state. Runs before `removeLocalEntity`,
   * whose notify re-renders mounted views with the pruned state.
   */
  private cleanUpRemovedEntityGraphState(entity: EntityRecord): void {
    const deleted: DeletedEntityRef = {
      entityType: entity.entityType,
      ticketId: entity.ticketId,
      numericId: entity.numericId,
    }
    const { changed, patch } = buildDeleteCleanupGraphStatePatch(this.store.getGraphState(), deleted)
    if (changed) {
      this.store.updateGraphState(patch, { persist: true, notify: false })
    }
    try {
      this.entityDeletedListener?.(deleted)
    } catch (err) {
      console.error('[logseq-advanced-task-manager] entity-deleted listener error:', err)
    }
  }

  /**
   * Convert user or picker input into a built-in date value in the graph's date format:
   * `[[<Journal Date>]]`, or `[[<Journal Date>]] HH:mm` when it names a time.
   * Idempotent: parsing honours that same format, so an already formatted value is
   * returned unchanged. Unrecognized input is passed through trimmed.
   */
  public normalizeDateInput(raw: string | null | undefined): string | null {
    if (!raw || !raw.trim()) return null
    const parsed = parseEntityDateTime(raw, new Date(), this.store.dateFormat)
    return parsed ? formatEntityDateLink(parsed, this.store.dateFormat) : raw.trim()
  }

  public async createTask(
    input: CreateTaskInput
  ): Promise<{ task: TaskRecord; titleChanged: boolean }> {
    // Captured before queueing so a graph switch while waiting aborts before any write.
    const epoch = this.store.graphEpoch
    return this.withCreationLock(() => this.createTaskLocked(input, epoch))
  }

  private async createTaskLocked(
    input: CreateTaskInput,
    epoch: number
  ): Promise<{ task: TaskRecord; titleChanged: boolean }> {
    this.assertGraph(epoch)
    const alloc = await this.allocateUniquePageName('task', input.title)
    this.assertGraph(epoch)
    const status = input.status?.trim() || getDefaultStatusName('task', this.store.settings)
    const scheduled = this.normalizeDateInput(input.scheduled)
    const due = this.normalizeDateInput(input.due)
    const labels = (input.labels ?? []).map((l) => l.trim()).filter(Boolean)
    const nowTs = this.formatNowTimestamp()

    this.suppressOwnWriteEcho(alloc.pageName)
    this.assertGraph(epoch)
    const page = await logseq.Editor.createPage(
      alloc.pageName,
      {},
      { redirect: false, createFirstBlock: true }
    )
    if (!page) {
      throw new Error(`Failed to create task page "${alloc.pageName}".`)
    }

    // Resolved after `createPage`, as close to the write as possible: a rename may have landed.
    const project = this.resolveEntityRef(input.project, 'project')
    const parentTask = this.resolveEntityRef(input.parentTask, 'task')
    const clones = this.resolveEntityRef(input.clones, 'task')
    const propsMap: Record<string, string | null> = {
      ...pickDuplicableProperties(input.extraProperties ?? {}),
      status,
      project: project ? toWikiLink(project) : null,
      priority: input.priority ?? null,
      scheduled,
      due,
      'parent-task': parentTask ? toWikiLink(parentTask) : null,
      labels: labels.length > 0 ? labels.join(', ') : null,
      created: nowTs,
      edited: nowTs,
      'status-changed': nowTs,
      clones: clones ? toWikiLink(clones) : null,
    }
    // The initial transition lives in Block 1's `latm` comment (B2.6): no separate history block.
    const block1Content = serializeProperties(propsMap, {
      order: null,
      history: [{ at: nowTs, from: null, to: status }],
    })

    await this.writeInitialBlock1(page.uuid, block1Content, epoch)

    const bodyText = (input.bodyLines ?? []).join('\n').trim()
    if (input.bodyBlocks && input.bodyBlocks.length > 0) {
      await this.insertBodyBlocks(page.uuid, input.bodyBlocks, epoch)
    } else if (bodyText) {
      this.assertGraph(epoch)
      await logseq.Editor.appendBlockInPage(page.uuid, bodyText)
    } else if (!input.skipInitialBlankBlock) {
      await this.appendInitialBlankNoteBlock(page.uuid, epoch)
    }
    this.assertGraph(epoch)

    const record: TaskRecord = {
      entityType: 'task',
      uuid: page.uuid,
      originalName: alloc.pageName,
      lowerName: alloc.pageName.toLowerCase(),
      ticketId: alloc.ticketId,
      numericId: alloc.numericId,
      title: alloc.sanitizedTitle,
      status,
      project,
      priority: input.priority ?? null,
      scheduled,
      due,
      parentTask,
      labels,
      createdAt: nowTs,
      editedAt: nowTs,
      statusChangedAt: nowTs,
      // New tasks start unranked: they sort after ranked tasks in custom order.
      order: null,
      ...block1RecordFields(block1Content),
      ...NO_COMMENTS,
    }

    this.store.upsertLocalEntity(record)
    this.advanceNextEntityIdCounter('task', alloc.numericId)
    return { task: record, titleChanged: alloc.titleChanged }
  }

  public async createProject(
    input: CreateProjectInput
  ): Promise<{ project: ProjectRecord; titleChanged: boolean }> {
    // Captured before queueing so a graph switch while waiting aborts before any write.
    const epoch = this.store.graphEpoch
    return this.withCreationLock(() => this.createProjectLocked(input, epoch))
  }

  private async createProjectLocked(
    input: CreateProjectInput,
    epoch: number
  ): Promise<{ project: ProjectRecord; titleChanged: boolean }> {
    this.assertGraph(epoch)
    const alloc = await this.allocateUniquePageName('project', input.title)
    this.assertGraph(epoch)
    const status = input.status?.trim() || getDefaultStatusName('project', this.store.settings)
    const startDate = this.normalizeDateInput(input.startDate)
    const targetDate = this.normalizeDateInput(input.targetDate)
    const labels = (input.labels ?? []).map((l) => l.trim()).filter(Boolean)
    const nowTs = this.formatNowTimestamp()
    const clones = this.resolveEntityRef(input.clones, 'project')

    const propsMap: Record<string, string | null> = {
      ...pickDuplicableProperties(input.extraProperties ?? {}),
      status,
      priority: input.priority ?? null,
      'start-date': startDate,
      'target-date': targetDate,
      labels: labels.length > 0 ? labels.join(', ') : null,
      created: nowTs,
      edited: nowTs,
      'status-changed': nowTs,
      clones: clones ? toWikiLink(clones) : null,
    }
    const block1Content = serializeProperties(propsMap, {
      order: null,
      history: [{ at: nowTs, from: null, to: status }],
    })

    this.suppressEditedTouch(alloc.pageName)
    this.assertGraph(epoch)
    const page = await logseq.Editor.createPage(
      alloc.pageName,
      {},
      { redirect: false, createFirstBlock: true }
    )
    if (!page) {
      throw new Error(`Failed to create project page "${alloc.pageName}".`)
    }

    await this.writeInitialBlock1(page.uuid, block1Content, epoch)
    if (input.bodyBlocks && input.bodyBlocks.length > 0) {
      await this.insertBodyBlocks(page.uuid, input.bodyBlocks, epoch)
    } else {
      await this.appendInitialBlankNoteBlock(page.uuid, epoch)
    }
    this.assertGraph(epoch)

    const record: ProjectRecord = {
      entityType: 'project',
      uuid: page.uuid,
      originalName: alloc.pageName,
      lowerName: alloc.pageName.toLowerCase(),
      ticketId: alloc.ticketId,
      numericId: alloc.numericId,
      title: alloc.sanitizedTitle,
      status,
      priority: input.priority ?? null,
      startDate,
      targetDate,
      labels,
      createdAt: nowTs,
      editedAt: nowTs,
      statusChangedAt: nowTs,
      // New projects start unranked: they sort after ranked projects in manual order.
      order: null,
      ...block1RecordFields(block1Content),
      ...NO_COMMENTS,
    }

    this.store.upsertLocalEntity(record)
    this.advanceNextEntityIdCounter('project', alloc.numericId)
    return { project: record, titleChanged: alloc.titleChanged }
  }

  public async updateTaskFields(
    taskPageName: string,
    patch: TaskFieldsPatch,
    opts: { syncTodos?: boolean; touchEdited?: boolean } = {}
  ): Promise<void> {
    await this.applyTaskFields(taskPageName, patch, opts, this.store.graphEpoch)
  }

  /**
   * Writes the `project::` / `parent-task::` of each task in `updates` (at most one entry per task;
   * T-21262, `planTaskLinks`) as given: unlike `updateTaskFields`, a project change does not
   * cascade to subtasks, so an undo can give every task its own previous project back. Tasks are
   * looked up again before their write (renamed ones are found, deleted ones skipped). Several
   * tasks run as one bulk operation: one re-render, with the progress dialog.
   */
  public async updateTaskLinks(updates: readonly TaskLinkUpdate[]): Promise<void> {
    const byTicketId = new Map(updates.map((u) => [u.task.ticketId, u]))
    const write = async (ticketId: string, epoch: number): Promise<void> => {
      const { task, links } = byTicketId.get(ticketId)!
      const live = this.liveRecord(task)
      if (live) await this.applyTaskFields(live.originalName, links, { cascadeProject: false }, epoch)
    }
    const ids = Array.from(byTicketId.keys())
    if (ids.length === 1) await write(ids[0], this.store.graphEpoch)
    else if (ids.length > 1) await this.runBulk(ids, TASKS_UPDATED, write)
  }

  /**
   * Writes global custom-sort ranks into each task's Block 1 `latm` comment
   * (`model/latmBlock1.ts`; keys from `model/fractionalIndex.ts`). A drag writes only the
   * moved task(s), plus any unranked neighbors that `planCustomOrderMove` had to seed;
   * `[[Tasks]]` is never touched.
   *
   * Each task is ONE Block 1 `updateBlock`, so every moved task is one Logseq undo entry: a
   * single-task drop is undone by one `Cmd+Z`, a drop that also seeded neighbors needs one per
   * written task (B2.6, accepted: Logseq offers no way for a plugin to merge entries).
   *
   * Reordering is not an entity edit: `edited::` / `status-changed::` are never stamped,
   * and each page's own-write suppression keeps `DbChangeProcessor` from stamping them
   * when the change echoes back. A `null` order drops the rank. Pages are addressed by cached uuid (`resolveEntityPageUuid`) and the graph is re-checked
   * around every write. A task whose Block 1 is not a properties block cannot hold a rank: its
   * write fails.
   *
   * Optimistic: the new ranks are applied in memory first, synchronously and with one notify
   * (one re-render, so a drop shows its result immediately), then the pages are written one by
   * one without further notifications. If a write fails, the tasks not yet written go back
   * to their previous rank (one more re-render) and the error is rethrown; after a graph
   * switch nothing is reverted (the store already belongs to the new graph).
   */
  public async updateTaskOrders(
    updates: ReadonlyArray<{ ticketId: string; order: string | null }>
  ): Promise<void> {
    await this.updateEntityOrders('task', updates)
  }

  /** Projects pane manual order (F1.4), written exactly like `updateTaskOrders`. */
  public async updateProjectOrders(
    updates: ReadonlyArray<{ ticketId: string; order: string | null }>
  ): Promise<void> {
    await this.updateEntityOrders('project', updates)
  }

  private async updateEntityOrders<T extends TaskRecord | ProjectRecord>(
    entityType: T['entityType'],
    updates: ReadonlyArray<{ ticketId: string; order: string | null }>
  ): Promise<void> {
    const epoch = this.store.graphEpoch
    const targets: Array<{ before: T; order: string | null }> = []
    for (const { ticketId, order } of updates) {
      const existing = this.store
        .getEntitiesByTicketId(ticketId)
        .find((e): e is T => e.entityType === entityType)
      if (existing && existing.order !== order) targets.push({ before: existing, order })
    }
    if (targets.length === 0) return

    // Synchronous (before the first await), so the caller's view re-renders right away.
    this.store.upsertLocalEntities(targets.map(({ before, order }) => ({ ...before, order })))

    let written = 0
    try {
      for (const { before, order } of targets) {
        this.assertGraph(epoch)
        const target = this.liveRecord(before) ?? before
        this.suppressEditedTouch(target.originalName)
        const block1Content = await this.patchExistingBlock1Meta(target, epoch, 'order', (meta) => ({ ...meta, order }))
        written++
        // The write landed in this graph; never mirror it into a newer graph's store.
        this.assertGraphAfterWrite(epoch)
        // Mirror the written Block 1 into the store right away (no notify: the ranks already
        // show) so a later write on this page cannot be overwritten by a deferred sync.
        const latest = this.liveRecord(before)
        if (latest) {
          this.store.upsertLocalEntity(
            { ...latest, ...this.block1FieldsForStore(latest, block1Content) },
            false
          )
        }
      }
    } catch (err) {
      if (this.store.graphEpoch === epoch) {
        const reverted: T[] = []
        for (const { before, order } of targets.slice(written)) {
          const latest = this.liveRecord(before)
          // Only undo our own optimistic rank, never a newer change.
          if (latest && latest.order === order) reverted.push({ ...latest, order: before.order })
        }
        this.store.upsertLocalEntities(reverted)
      }
      throw err
    }
  }

  /**
   * Updates only the `latm` comment of the entity's existing properties Block 1, with one
   * `updateBlock`, and returns the new Block 1 content. Throws, naming `what`, when Block 1 is not
   * a properties block or the page is gone.
   */
  private async patchExistingBlock1Meta(
    entity: EntityRecord,
    epoch: number,
    what: string,
    meta: Block1MetaUpdate
  ): Promise<string> {
    const content = await this.patchPageBlock1(entity, {}, epoch, { onlyExistingPropertiesBlock: true, meta })
    if (content !== null) return content
    // An empty tree is also what a deleted page returns: report that, not a generic failure.
    // By its current uuid: the write may just have found the page re-indexed (T-21294).
    const { uuid, originalName } = this.liveRecord(entity) ?? entity
    const page = await logseq.Editor.getPage(uuid ?? originalName)
    this.assertGraph(epoch)
    if (!page) throw new Error(`Page "${entity.originalName}" no longer exists.`)
    throw new Error(`Could not save the ${what} of "${entity.originalName}".`)
  }

  /**
   * Updates only the `latm` comment of the entity's Block 1, like `patchExistingBlock1Meta`, but
   * when the page has no properties block (T-21159) regenerates it in the same single write:
   * `created::` / `edited::` from the page's file (`UNKNOWN` when they can't be determined, never
   * the current time) and the default `status::`. `regenerated`: the record then needs all its fields
   * from `content` (`regeneratedFields`).
   * Callers MUST hold `withBlock1WriteLock(pageUuid)`.
   */
  private async patchOrRegenerateBlock1Meta(
    pageUuid: string,
    entity: EntityRecord,
    epoch: number,
    meta: Block1MetaUpdate
  ): Promise<{ content: string; regenerated: boolean }> {
    const patched = await this.patchPageBlock1Locked(pageUuid, entity, {}, epoch, {
      onlyExistingPropertiesBlock: true,
      meta,
    })
    if (patched !== null) return { content: patched, regenerated: false }

    // Read before the write changes the file.
    const times = await readPageFileTimes(entity.lowerName)
    this.assertGraph(epoch)
    // Reading the times can take a while: keep the page's own-write window open.
    this.suppressEditedTouch(entity.originalName)
    // The page is read again here, so a properties block that has turned up since is only patched.
    const content = await this.patchPageBlock1Locked(pageUuid, entity, {}, epoch, {
      missingBlockProperties: {
        created: this.formatFileTime(times.created),
        edited: this.formatFileTime(times.edited),
        status: getDefaultStatusName(entity.entityType, this.store.settings),
      },
      meta,
    })
    if (content === null) throw new Error(`Block 1 of "${entity.originalName}" could not be written.`)
    return { content, regenerated: true }
  }

  /** Persists a detail page's Properties toggle. See `updateEntityBlock1Toggle`. */
  public updateEntityPropsExpanded(entity: EntityRecord, expanded: boolean): Promise<void> {
    return this.updateEntityBlock1Toggle(entity, 'propsExpanded', expanded)
  }

  /** Persists a detail page's Tasks / Subtasks section toggle. See `updateEntityBlock1Toggle`. */
  public updateEntityTasksExpanded(entity: EntityRecord, expanded: boolean): Promise<void> {
    return this.updateEntityBlock1Toggle(entity, 'tasksExpanded', expanded)
  }

  /**
   * Persists one of a detail page's section toggles (`Block1ToggleField`) in the entity's Block 1
   * `latm` comment (`true` is written, `false`, the default, drops the key), with exactly ONE
   * `updateBlock`, so Logseq's native `Cmd+Z` reverts it and the
   * undo's page refresh carries the toggle back.
   *
   * Like a manual-order write (`updateEntityOrders`), this is not an entity edit: `edited::` /
   * `status-changed::` are never stamped, the page's own-write suppression keeps
   * `DbChangeProcessor` from stamping them on the echo, the page is addressed by cached uuid and
   * the graph is re-checked around the write. A page without a properties block gets one
   * regenerated in that same write (`patchOrRegenerateBlock1Meta`).
   *
   * Optimistic: the new value shows at once (one notify); on failure, once no newer write of the
   * same toggle is queued behind it, it reverts to the last confirmed (pre-optimistic or
   * last-persisted) value rather than a failed optimistic value, and the error is rethrown. A
   * no-op (the record already holds `expanded` with no write of this toggle pending, or the entity
   * is gone) writes nothing.
   */
  private updateEntityBlock1Toggle(entity: EntityRecord, field: Block1ToggleField, expanded: boolean): Promise<void> {
    const epoch = this.store.graphEpoch
    const existing = this.liveRecord(entity)
    if (!existing) return Promise.resolve()
    const pageKey = this.block1PageKey(existing)
    const fieldKey = `${field}:${pageKey}`
    const pendingCount = this.block1TogglePending.get(fieldKey) ?? 0
    if (pendingCount === 0 && existing[field] === expanded) return Promise.resolve()
    if (!this.block1ToggleConfirmed.has(fieldKey)) {
      this.block1ToggleConfirmed.set(fieldKey, existing[field])
    }

    // Synchronous (before the first await), so the header re-renders right away.
    if (existing[field] !== expanded) this.store.upsertLocalEntity({ ...existing, [field]: expanded })
    this.block1TogglePending.set(fieldKey, pendingCount + 1)

    let cleaned = false
    const cleanup = () => {
      if (cleaned) return
      cleaned = true
      if (this.store.graphEpoch !== epoch) return
      const left = (this.block1TogglePending.get(fieldKey) ?? 1) - 1
      if (left > 0) this.block1TogglePending.set(fieldKey, left)
      else {
        this.block1TogglePending.delete(fieldKey)
        this.block1ToggleConfirmed.delete(fieldKey)
      }
    }

    // Every Block 1 write of one page (toggles, field edits, custom properties, orders, renames)
    // shares `block1Writes` (`withBlock1WriteLock`), so expanding a section and immediately
    // editing a property/status never reads a stale Block 1 or clobbers either change. When a
    // rename of this ticket is in flight, wait for it outside the Block 1 lock (lock order:
    // `renameLocks` → `block1Writes`) so the toggle targets the renamed page. Resolve a missing
    // `uuid` before taking the lock so uuid-less records share the same `pageUuid` queue as
    // `patchPageBlock1`.
    const run = (async () => {
      try {
        if (this.isRenaming(existing.ticketId)) {
          await this.whenRenameSettled(existing.ticketId)
        }
        const lockKey = existing.uuid ?? (await this.resolveEntityPageUuid(existing, epoch))
        await this.withBlock1WriteLock(lockKey, async () => {
          try {
            await this.writeEntityBlock1Toggle(existing, field, expanded, epoch, pageKey, fieldKey)
          } finally {
            cleanup()
          }
        })
      } finally {
        cleanup()
      }
    })()
    return run
  }

  /** Tail of each page's queued Block 1 writes (lower-cased page uuid, else lower name). */
  private readonly block1Writes = new Map<string, Promise<void>>()
  /** Queued/in-flight toggle writes per `<field>:<page key>`. */
  private readonly block1TogglePending = new Map<string, number>()
  /**
   * Last confirmed (pre-optimistic or last-persisted) value per `<field>:<page key>` while at
   * least one toggle write is pending, so rapid double-toggle failures revert to the true
   * confirmed value instead of an earlier failed optimistic value.
   */
  private readonly block1ToggleConfirmed = new Map<string, boolean>()

  private block1PageKey(entity: Pick<EntityRecord, 'uuid' | 'lowerName'>): string {
    return this.store.pageLockKey(entity.uuid ?? entity.lowerName)
  }

  /**
   * Runs `fn` after every earlier Block 1 write queued for `pageKey` has settled, so concurrent
   * Block 1 read-modify-writes on one page never interleave or clobber each other. Not
   * reentrant. Lock order: always
   * acquire `renameLocks` before `block1Writes` (never await a rename while holding this lock).
   */
  private withBlock1WriteLock<T>(pageKey: string, fn: () => Promise<T>): Promise<T> {
    return this.runSerialized(this.block1Writes, this.store.pageLockKey(pageKey), fn)
  }

  /**
   * `block1RecordFields(content)` with any still-pending optimistic section toggle
   * (`propsExpanded` / `tasksExpanded`) preserved from `live`, so an earlier Block 1 write
   * mirroring its result into the store never clobbers a newer queued toggle.
   */
  private block1FieldsForStore(
    live: EntityRecord,
    content: string
  ): ReturnType<typeof block1RecordFields> {
    const fields = block1RecordFields(content)
    const pageKey = this.block1PageKey(live)
    for (const f of BLOCK1_TOGGLE_FIELDS) {
      if (this.block1TogglePending.has(`${f}:${pageKey}`)) fields[f] = live[f]
    }
    return fields
  }

  /**
   * `statusChangeMeta` for `existing`, recording the status the store holds when Block 1 is written
   * as the previous one: the write may first find the page changed outside Logseq (T-21294).
   */
  private entityStatusChangeMeta(
    existing: EntityRecord,
    to: string | undefined,
    at: string | null
  ): Block1MetaUpdate | undefined {
    if (!statusChangeMeta(existing.status, to, at)) return undefined
    return (current) => {
      const from = (this.liveRecord(existing) ?? existing).status
      return statusChangeMeta(from, to, at)?.(current) ?? current
    }
  }

  private async writeEntityBlock1Toggle(
    existing: EntityRecord,
    field: Block1ToggleField,
    expanded: boolean,
    epoch: number,
    pageKey: string,
    fieldKey: string
  ): Promise<void> {
    try {
      this.assertGraph(epoch)
      const target = this.liveRecord(existing)
      if (!target) return
      this.suppressEditedTouch(target.originalName)
      const pageUuid = target.uuid ?? (await this.resolveEntityPageUuid(target, epoch))
      const { content: block1Content, regenerated } = await this.patchOrRegenerateBlock1Meta(
        pageUuid,
        target,
        epoch,
        (meta) => ({ ...meta, [field]: expanded })
      )
      // The write landed in this graph; never mirror it into a newer graph's store.
      this.assertGraphAfterWrite(epoch)
      this.block1ToggleConfirmed.set(fieldKey, expanded)
      const latest = this.liveRecord(target)
      // No notify: the toggle already shows; this only syncs the raw Block 1 fields (a regenerated
      // Block 1 also brings other fields to show). A newer
      // toggle (of this or the other field) still queued or in flight keeps its own optimistic
      // value instead of the one just read back.
      if (latest) {
        if (latest.lowerName !== target.lowerName) this.suppressEditedTouch(latest.originalName)
        const keep: Partial<Record<Block1ToggleField, boolean>> = {}
        for (const f of BLOCK1_TOGGLE_FIELDS) {
          const count = this.block1TogglePending.get(`${f}:${pageKey}`) ?? 0
          const newer = f === field ? count > 1 || latest[f] !== expanded : count > 0
          if (newer) keep[f] = latest[f]
        }
        this.store.upsertLocalEntity(
          {
            ...latest,
            ...(regenerated ? regeneratedFields(target, latest, block1Content, this.store.settings) : {}),
            ...block1RecordFields(block1Content),
            ...keep,
          },
          regenerated
        )
      }
    } catch (err) {
      if (this.store.graphEpoch === epoch) {
        const hasNewerForField = (this.block1TogglePending.get(fieldKey) ?? 1) > 1
        const confirmed = this.block1ToggleConfirmed.get(fieldKey)
        const latest = this.liveRecord(existing)
        // Only undo our own optimistic value when no newer write of this toggle is queued behind
        // us, reverting to the last confirmed value (never a failed optimistic value).
        if (
          !hasNewerForField &&
          latest &&
          latest[field] === expanded &&
          confirmed !== undefined &&
          confirmed !== expanded
        ) {
          this.store.upsertLocalEntity({ ...latest, [field]: confirmed })
        }
      }
      throw err
    }
  }

  private async applyTaskFields(
    taskPageName: string,
    patch: TaskFieldsPatch,
    // `cascadeProject: false`: the caller updates the descendants itself (conversions).
    opts: { syncTodos?: boolean; touchEdited?: boolean; cascadeProject?: boolean },
    epoch: number
  ): Promise<void> {
    this.assertGraph(epoch)
    const existing = this.store.getTask(taskPageName)
    if (!existing) return
    patch = this.resolvePatchRefs(patch)

    if (patch.parentTask !== undefined && patch.parentTask !== null) {
      if (wouldCreateCycle(existing.lowerName, patch.parentTask, this.store.tasksByLower)) {
        throw new Error('Cannot set a task or any of its descendants as its own parent.')
      }
    }

    const propUpdates: Record<string, string | null> = {}
    let hasFieldChange = false

    if (patch.status !== undefined) {
      propUpdates.status = patch.status
      if (patch.status !== existing.status) hasFieldChange = true
    }
    if (patch.project !== undefined) {
      propUpdates.project = patch.project ? toWikiLink(patch.project) : null
      if (stripWikiLink(patch.project ?? '').toLowerCase() !== stripWikiLink(existing.project ?? '').toLowerCase()) {
        hasFieldChange = true
      }
    }
    if (patch.priority !== undefined) {
      propUpdates.priority = patch.priority ?? null
      if ((patch.priority ?? null) !== (existing.priority ?? null)) hasFieldChange = true
    }
    if (patch.scheduled !== undefined) {
      propUpdates.scheduled = patch.scheduled ? this.normalizeDateInput(patch.scheduled) : null
      if (unwrapEntityDate(propUpdates.scheduled) !== unwrapEntityDate(existing.scheduled)) {
        hasFieldChange = true
      }
    }
    if (patch.due !== undefined) {
      propUpdates.due = patch.due ? this.normalizeDateInput(patch.due) : null
      if (unwrapEntityDate(propUpdates.due) !== unwrapEntityDate(existing.due)) {
        hasFieldChange = true
      }
    }
    if (patch.parentTask !== undefined) {
      propUpdates['parent-task'] = patch.parentTask ? toWikiLink(patch.parentTask) : null
      if (stripWikiLink(patch.parentTask ?? '').toLowerCase() !== stripWikiLink(existing.parentTask ?? '').toLowerCase()) {
        hasFieldChange = true
      }
    }
    if (patch.labels !== undefined) {
      const cleanLabels = patch.labels.map((l) => l.trim()).filter(Boolean)
      propUpdates.labels = cleanLabels.length > 0 ? cleanLabels.join(', ') : null
      if (JSON.stringify(cleanLabels) !== JSON.stringify(existing.labels)) {
        hasFieldChange = true
      }
    }
    if (patch.customProperties !== undefined) {
      if (this.collectCustomPropertyUpdates(existing, patch.customProperties, propUpdates)) {
        hasFieldChange = true
      }
    }

    if (!hasFieldChange) return

    // Label colors are derived from the label name (`getLabelColor`) until the user picks one
    // (labels picker color control): a label change never writes `latm-state`,
    // so it stays one Block 1 write.
    const shouldTouchEdited = opts.touchEdited !== false
    const nextEditedAt = shouldTouchEdited ? this.formatNowTimestamp() : existing.editedAt ?? null
    if (shouldTouchEdited && nextEditedAt) {
      propUpdates.edited = nextEditedAt
    }

    const statusChanged = patch.status !== undefined && patch.status !== existing.status
    const nextStatusChangedAt = statusChanged
      ? (shouldTouchEdited && nextEditedAt) || this.formatNowTimestamp()
      : existing.statusChangedAt ?? null
    if (statusChanged && nextStatusChangedAt) {
      propUpdates['status-changed'] = nextStatusChangedAt
    }

    this.suppressOwnWriteEcho(existing.originalName)
    // Linked `TODO` markers live on other pages (the user's own blocks), so they are separate
    // undo entries: written BEFORE Block 1, so the first `Cmd+Z` reverts the status (B2.6).
    if (statusChanged && opts.syncTodos !== false) {
      const def = resolveStatusDefinition('task', patch.status!, this.store.settings)
      await this.todoSync.syncLinkedTodosForTask(existing.originalName, def.category)
      this.assertGraph(epoch)
    }
    // Again right before the write: a target may have been renamed during the `TODO` sync.
    patch = this.resolvePatchRefs(patch)
    if (patch.project) propUpdates.project = toWikiLink(patch.project)
    if (patch.parentTask) propUpdates['parent-task'] = toWikiLink(patch.parentTask)
    // One `updateBlock`: properties, timestamps and the history entry undo/redo together.
    const nextBlock1 = await this.patchPageBlock1(existing, propUpdates, epoch, {
      meta: this.entityStatusChangeMeta(existing, patch.status, nextStatusChangedAt),
      fillMissingOf: existing,
    })
    // The block write landed in this graph; never mirror it into a newer graph's store.
    this.assertGraphAfterWrite(epoch)

    const live = this.liveRecord(existing)
    // Deleted while the write was in flight: nothing to mirror.
    if (!live) return

    // Only what this edit changed, applied to the record as it is now (see `liveRecord`).
    const changes: Partial<TaskRecord> = {
      ...filledInFields(existing, live, nextBlock1, this.store.settings),
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      ...(patch.project !== undefined ? { project: patch.project } : {}),
      ...(patch.priority !== undefined ? { priority: patch.priority } : {}),
      ...(patch.scheduled !== undefined ? { scheduled: propUpdates.scheduled ?? null } : {}),
      ...(patch.due !== undefined ? { due: propUpdates.due ?? null } : {}),
      ...(patch.parentTask !== undefined ? { parentTask: patch.parentTask } : {}),
      ...(patch.labels !== undefined
        ? { labels: patch.labels.map((l) => l.trim()).filter(Boolean) }
        : {}),
      ...(shouldTouchEdited ? { editedAt: nextEditedAt } : {}),
      ...(statusChanged ? { statusChangedAt: nextStatusChangedAt } : {}),
      ...this.block1FieldsForStore(live, nextBlock1),
    }

    const cascadeProject =
      opts.cascadeProject !== false &&
      patch.project !== undefined &&
      patch.project !== existing.project
    const applyLocally = async (): Promise<void> => {
      this.store.upsertLocalEntity({ ...live, ...changes })

      // Cascade project:: update to all descendant subtasks
      if (cascadeProject) {
        // Under both names: mid-rename, subtasks may still point at the old one.
        const descendants = new Set(
          [live.lowerName, existing.lowerName].flatMap((root) =>
            getDescendantTasks(root, this.store.tasksByLower.values())
          )
        )
        for (const desc of descendants) {
          await this.applyTaskFields(
            this.liveRecord(desc)?.originalName ?? desc.originalName,
            { project: patch.project },
            { syncTodos: false, touchEdited: opts.touchEdited },
            epoch
          )
        }
      }
    }
    // A project cascade updates the task and every descendant: notify once for all of them.
    // Without one, keep the single upsert's immediate notify (no batch delaying the render).
    if (cascadeProject) {
      await this.store.batch(applyLocally)
    } else {
      await applyLocally()
    }
  }

  /**
   * Sets one custom property (F1.2) on a Task or Project: one Block 1 write that also stamps
   * `edited::` (see `CustomPropertiesPatch`). A no-op when the value is unchanged.
   */
  public async updateCustomProperty(
    entity: Pick<EntityRecord, 'entityType' | 'originalName'>,
    key: string,
    value: CustomPropertyValue
  ): Promise<void> {
    const patch = { customProperties: { [key]: value } }
    if (entity.entityType === 'task') await this.updateTaskFields(entity.originalName, patch)
    else await this.updateProjectFields(entity.originalName, patch)
  }

  /**
   * Adds the Block 1 lines of a custom property patch to `propUpdates`, returning whether any
   * stored value changes. A key without a definition for the entity's type is written as Text
   * when it is an unmapped property this entity's Block 1 already holds (U-43; see
   * `getUnmappedCustomPropertyKeys`), and clearing one that is already gone is a no-op; any
   * other key without a definition throws.
   */
  private collectCustomPropertyUpdates(
    existing: EntityRecord,
    patch: CustomPropertiesPatch,
    propUpdates: Record<string, string | null>
  ): boolean {
    let changed = false
    for (const [key, value] of Object.entries(patch)) {
      const defs = this.store.settings.customProperties
      let def = findCustomPropertyDef(defs, key, existing.entityType)
      if (!def && !isReservedPropertyKey(key)) {
        const lower = key.trim().toLowerCase()
        if (getUnmappedCustomPropertyKeys(defs, existing.entityType, existing.customProperties).includes(lower)) {
          def = unmappedTextPropertyDef(lower, existing.entityType)
        } else if (value === null) {
          continue
        }
      }
      if (!def) throw new Error(`"${key}" is not a custom property of this ${existing.entityType}.`)
      const raw = serializeCustomPropertyValue(def, value, { dateFormat: this.store.dateFormat })
      propUpdates[def.key] = raw
      if ((raw ?? '') !== (existing.customProperties[def.key] ?? '')) changed = true
    }
    return changed
  }

  public async updateProjectFields(
    projectPageName: string,
    patch: ProjectFieldsPatch,
    opts: { touchEdited?: boolean } = {}
  ): Promise<void> {
    await this.applyProjectFields(projectPageName, patch, opts, this.store.graphEpoch)
  }

  private async applyProjectFields(
    projectPageName: string,
    patch: ProjectFieldsPatch,
    opts: { touchEdited?: boolean },
    epoch: number
  ): Promise<void> {
    this.assertGraph(epoch)
    const existing = this.store.getProject(projectPageName)
    if (!existing) return

    const propUpdates: Record<string, string | null> = {}
    let hasFieldChange = false

    if (patch.status !== undefined) {
      propUpdates.status = patch.status
      if (patch.status !== existing.status) hasFieldChange = true
    }
    if (patch.priority !== undefined) {
      propUpdates.priority = patch.priority ?? null
      if ((patch.priority ?? null) !== (existing.priority ?? null)) hasFieldChange = true
    }
    if (patch.startDate !== undefined) {
      propUpdates['start-date'] = patch.startDate ? this.normalizeDateInput(patch.startDate) : null
      if (unwrapEntityDate(propUpdates['start-date']) !== unwrapEntityDate(existing.startDate)) {
        hasFieldChange = true
      }
    }
    if (patch.targetDate !== undefined) {
      propUpdates['target-date'] = patch.targetDate ? this.normalizeDateInput(patch.targetDate) : null
      if (unwrapEntityDate(propUpdates['target-date']) !== unwrapEntityDate(existing.targetDate)) {
        hasFieldChange = true
      }
    }
    if (patch.labels !== undefined) {
      const cleanLabels = patch.labels.map((l) => l.trim()).filter(Boolean)
      propUpdates.labels = cleanLabels.length > 0 ? cleanLabels.join(', ') : null
      if (JSON.stringify(cleanLabels) !== JSON.stringify(existing.labels)) {
        hasFieldChange = true
      }
    }
    if (patch.customProperties !== undefined) {
      if (this.collectCustomPropertyUpdates(existing, patch.customProperties, propUpdates)) {
        hasFieldChange = true
      }
    }

    if (!hasFieldChange) return

    // Label colors are derived from the label name (`getLabelColor`) until the user picks one
    // (labels picker color control): a label change never writes `latm-state`,
    // so it stays one Block 1 write.
    const shouldTouchEdited = opts.touchEdited !== false
    const nextEditedAt = shouldTouchEdited ? this.formatNowTimestamp() : existing.editedAt ?? null
    if (shouldTouchEdited && nextEditedAt) {
      propUpdates.edited = nextEditedAt
    }

    const statusChanged = patch.status !== undefined && patch.status !== existing.status
    const nextStatusChangedAt = statusChanged
      ? (shouldTouchEdited && nextEditedAt) || this.formatNowTimestamp()
      : existing.statusChangedAt ?? null
    if (statusChanged && nextStatusChangedAt) {
      propUpdates['status-changed'] = nextStatusChangedAt
    }

    this.suppressEditedTouch(existing.originalName)
    // One `updateBlock`: properties, timestamps and the history entry undo/redo together.
    const nextBlock1 = await this.patchPageBlock1(existing, propUpdates, epoch, {
      meta: this.entityStatusChangeMeta(existing, patch.status, nextStatusChangedAt),
      fillMissingOf: existing,
    })
    this.assertGraphAfterWrite(epoch)

    const live = this.liveRecord(existing)
    if (!live) return
    this.store.upsertLocalEntity({
      ...live,
      ...filledInFields(existing, live, nextBlock1, this.store.settings),
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      ...(patch.priority !== undefined ? { priority: patch.priority } : {}),
      ...(patch.startDate !== undefined ? { startDate: propUpdates['start-date'] ?? null } : {}),
      ...(patch.targetDate !== undefined ? { targetDate: propUpdates['target-date'] ?? null } : {}),
      ...(patch.labels !== undefined
        ? { labels: patch.labels.map((l) => l.trim()).filter(Boolean) }
        : {}),
      ...(shouldTouchEdited ? { editedAt: nextEditedAt } : {}),
      ...(statusChanged ? { statusChangedAt: nextStatusChangedAt } : {}),
      ...this.block1FieldsForStore(live, nextBlock1),
    })
  }

  /**
   * Renames a Task/Project page to `newRawTitle` (sanitized; the ticket ID is kept), then repairs
   * child `project::` / `parent-task::` links and stamps `edited::`.
   *
   * Serialized per ticket ID (`withRenameLock`; a queued rename finds the entity by ticket ID
   * once an earlier one moved it, so the last wins) and ignored by the reconciler meanwhile
   * (`isRenaming`). See `clearRenameTarget` and `verifyRenameLanded` for the safety checks; the
   * store moves to the new name right after verification, before any step that can still fail.
   *
   * `expectedUuid` is the page the user chose to rename (e.g. in a popover open for a while). With
   * it only that page is renamed: when it is gone this throws, where the name alone could resolve
   * to another page holding the same ticket ID.
   */
  public async renameEntity(
    oldPageName: string,
    newRawTitle: string,
    opts: { expectedUuid?: string } = {}
  ): Promise<{ newPageName: string; titleChanged: boolean; renamed: boolean }> {
    const epoch = this.store.graphEpoch
    // `getLiveEntity`, not the exact name: a bare stub cached at `oldPageName` (the empty page
    // Logseq creates at a stale name) must never be renamed in place of the real entity (M-13).
    const find = () =>
      opts.expectedUuid
        ? this.store.getEntityByUuid(opts.expectedUuid)
        : this.store.getLiveEntity(oldPageName)
    const initial = find()
    if (!initial) {
      throw new Error(`Entity "${oldPageName}" not found.`)
    }

    const { sanitized, changed } = sanitizeTitleForPageName(newRawTitle)
    if (!sanitized) {
      throw new Error('Title cannot be empty.')
    }

    return this.withRenameLock(initial.ticketId, async () => {
      this.assertGraph(epoch)
      // A queued rename finds the entity by page uuid (a rename keeps it), which also works
      // while another page holds the same ticket ID.
      const byUuid = this.store.getEntityByUuid(initial.uuid)
      const found = (byUuid?.entityType === initial.entityType ? byUuid : null) ?? find()
      if (!found) throw new Error(`Entity "${oldPageName}" not found.`)
      // `verifyRenameLanded` recognizes the page by its uuid.
      const existing = await this.withCurrentPage(found, epoch)
      const newPageName = formatEntityPageName(existing.entityType, existing.numericId, sanitized)
      if (newPageName === existing.originalName) {
        return { newPageName, titleChanged: changed, renamed: false }
      }
      await this.applyRename(existing, newPageName, epoch)
      return { newPageName, titleChanged: changed, renamed: true }
    })
  }

  private async applyRename(
    existing: EntityRecord,
    newPageName: string,
    epoch: number
  ): Promise<void> {
    const caseOnly = newPageName.toLowerCase() === existing.lowerName
    if (!caseOnly) {
      await this.clearRenameTarget(existing, newPageName, epoch)
    }

    await this.renamePageVerified(existing, newPageName, caseOnly, epoch)

    // The page now lives at `newPageName`: move the store record before any later step can fail.
    this.store.renameLocalEntity(existing.originalName, newPageName)

    // Verify & repair property references on child tasks (project:: or parent-task::)
    // in case Logseq OG did not automatically rewrite wiki-links inside page properties.
    const repairedRefs = await this.repairReferencesAfterRename(
      existing.entityType,
      existing.originalName,
      newPageName,
      epoch
    )
    if (!caseOnly) await this.deleteLeftoverPage(existing.originalName, newPageName, epoch)

    const nowTs = this.formatNowTimestamp()
    this.suppressOwnWriteEcho(newPageName)
    // Renaming keeps the page uuid, so the cached record still addresses the page.
    const nextBlock1 = await this.patchPageBlock1(
      { ...existing, originalName: newPageName },
      { edited: nowTs },
      epoch
    )
    this.assertGraphAfterWrite(epoch)

    const renamedEntity = this.store.getEntityByPageName(newPageName)
    if (renamedEntity) {
      // `repairReferencesAfterRename` silently updated other entities (subtasks / linked pages);
      // force a `full` notification when it did so mounted Hubs refresh those rows too.
      if (repairedRefs) {
        await this.store.batch(async () => {
          this.store.upsertLocalEntity({
            ...renamedEntity,
            editedAt: nowTs,
            ...this.block1FieldsForStore(renamedEntity, nextBlock1),
          })
          this.store.notify()
        })
      } else {
        this.store.upsertLocalEntity({
          ...renamedEntity,
          editedAt: nowTs,
          ...this.block1FieldsForStore(renamedEntity, nextBlock1),
        })
      }
    } else if (repairedRefs) {
      this.store.notify()
    }
  }

  /**
   * Moves the page `duplicatePageName`, which shares its ticket ID with another entity, to the next
   * unused ID (the conflict dialog's "Create with a new ID"). Holds the old ticket's rename lock, so
   * the reconciler and other renames keep off it, and the creation lock while claiming the new ID
   * (same order as `convertEntity`). Throws without changing anything unless the rename landed.
   *
   * `rewriteBlockLinks` re-points the `[[from]]` links in blocks that Logseq's rename and the
   * property repair missed. A page that was only a link target so far gets its Block 1, or it would
   * stay an orphan that is never listed (`findOrphanEntityPages`).
   *
   * Once the rename landed only a graph switch throws: a retry would find the old name gone, or give
   * an ID to the empty page left there. A follow-up step that fails is logged, the rest still runs,
   * and `incomplete` is set.
   */
  public async reassignTicketId(
    duplicatePageName: string,
    entityType: EntityType,
    rawTitle: string,
    rewriteBlockLinks: (from: string, to: string) => Promise<unknown>,
    epoch = this.store.graphEpoch
  ): Promise<{ pageName: string; ticketId: string; sanitizedTitle: string; incomplete: boolean }> {
    const parsed = parseEntityPageName(duplicatePageName)
    if (!parsed) throw new Error(`"${duplicatePageName}" is not a Task or Project page.`)
    return this.withRenameLock(parsed.ticketId, async () => {
      this.assertGraph(epoch)
      const { source, alloc } = await this.withCreationLock(async () => {
        this.assertGraph(epoch)
        const page = await logseq.Editor.getPage(duplicatePageName)
        this.assertGraph(epoch)
        if (!page) {
          await this.store.refreshPages([duplicatePageName])
          throw new Error(`"${duplicatePageName}" no longer exists; nothing was changed.`)
        }
        const originalName = page.originalName || page.name || duplicatePageName
        const source = { uuid: page.uuid, originalName, lowerName: originalName.toLowerCase() }
        const alloc = await this.allocateUniquePageName(entityType, rawTitle || 'Untitled', epoch)
        this.suppressOwnWriteEcho(alloc.pageName)
        await this.renamePageVerified(source, alloc.pageName, false, epoch)
        this.advanceNextEntityIdCounter(entityType, alloc.numericId)
        return { source, alloc }
      })

      // The old name now belongs to no page of this entity: it must never resolve to whichever
      // other page still holds the old ticket ID (M-16).
      this.store.removeLocalEntity(source.originalName, false)
      this.store.markTicketReassigned(source.originalName)

      let incomplete = false
      const attempt = async (step: () => Promise<unknown>): Promise<void> => {
        try {
          await step()
        } catch (err) {
          if (isGraphChangedError(err)) throw err
          console.error(`[logseq-advanced-task-manager] could not finish moving to "${alloc.pageName}":`, err)
          incomplete = true
        }
        this.assertGraphAfterWrite(epoch)
      }
      const from = source.originalName
      await attempt(() => this.repairReferencesAfterRename(entityType, from, alloc.pageName, epoch))
      await attempt(() => rewriteBlockLinks(from, alloc.pageName))
      await this.deleteLeftoverPage(from, alloc.pageName, epoch)
      await attempt(async () => {
        if (!source.uuid || !(await isOrphanPage(alloc.pageName))) return
        this.assertGraphAfterWrite(epoch)
        this.suppressOwnWriteEcho(alloc.pageName)
        await this.writeConvertedPageBlock1(
          { ...source, originalName: alloc.pageName, lowerName: alloc.pageName.toLowerCase() },
          entityType,
          epoch
        )
      })
      await attempt(() => this.store.refreshPages([alloc.pageName]))
      // The old record and the repaired links changed without notifying.
      this.store.notify()
      return { ...alloc, incomplete }
    })
  }

  /** Renames `existing`'s page and confirms it landed (`verifyRenameLanded`); changes nothing else. */
  private async renamePageVerified(
    existing: PageIdentity,
    newPageName: string,
    caseOnly: boolean,
    epoch: number
  ): Promise<void> {
    this.suppressEditedTouch(existing.originalName)
    this.suppressEditedTouch(newPageName)
    await this.renamePagePreservingRoute(existing.originalName, newPageName, epoch)
    // `renamePage` ran: the rename itself may well have landed.
    this.assertGraphAfterWrite(epoch)
    await this.verifyRenameLanded(existing, newPageName, caseOnly, epoch)
  }

  /**
   * Converts a Task or Project in place (U-22) into the other entity type or a regular page named
   * by its title (rules: REQUIREMENTS.md 3.4). The page is renamed, never recreated, so its uuid,
   * body and incoming links survive; the old ticket ID is retired like a deleted one.
   *
   * Throws without changing anything until the rename has landed. After that there is no way
   * back: a page that fails to update is reported in `failedPages` and the rest goes on.
   * Serialized with renames of the same ticket; allocation and rename share the creation lock.
   */
  public async convertEntity(
    pageName: string,
    target: ConversionTarget
  ): Promise<ConvertEntityResult> {
    const epoch = this.store.graphEpoch
    const initial = this.store.getLiveEntity(pageName)
    if (!initial) throw new Error(`Entity "${pageName}" not found.`)
    if (initial.entityType === target) throw new Error(`${initial.ticketId} already is a ${target}.`)

    return this.withRenameLock(initial.ticketId, async () => {
      this.assertGraph(epoch)
      // Renamed, or converted by an earlier queued call, since the caller looked it up.
      const live = this.liveRecord(initial)
      if (!live) throw new Error(`${initial.ticketId} no longer exists.`)
      const existing = await this.withCurrentPage(live, epoch)
      return target === 'page'
        ? this.convertEntityToPage(existing, epoch)
        : this.convertEntityType(existing, target, epoch)
    })
  }

  private async convertEntityType(
    existing: EntityRecord,
    target: EntityType,
    epoch: number
  ): Promise<ConvertEntityResult> {
    // Read before the rename, which makes Logseq rewrite their links.
    const dependents =
      existing.entityType === 'project'
        ? this.tasksLinking(existing)
        : getDescendantTasks(existing.lowerName, this.store.tasksByLower.values())
    const { pageName: newPageName, ticketId } = await this.withCreationLock(async () => {
      const alloc = await this.allocateUniquePageName(target, existing.title, epoch)
      this.suppressOwnWriteEcho(alloc.pageName)
      await this.renamePageVerified(existing, alloc.pageName, false, epoch)
      this.advanceNextEntityIdCounter(target, alloc.numericId)
      return alloc
    })

    const status = mapStatusForConversion(existing.status, existing.entityType, this.store.settings)
    const now = this.formatNowTimestamp()
    const appendTransition = statusChangeMeta(existing.status, status, now)

    const failedPages = await this.finishConversion(existing, newPageName, epoch, {
      retired: existing,
      linkType: existing.entityType,
      writeBlock1: (page) =>
        this.patchPageBlock1(
          page,
          (raw) => ({
            ...conversionPropertyUpdates(raw, existing.entityType, status, now),
            ...(appendTransition ? { 'status-changed': now } : {}),
          }),
          epoch,
          // A manual rank only means something among entities of its own type.
          { meta: (current) => ({ ...(appendTransition?.(current) ?? current), order: null }) }
        ),
      dependents: dependents.map((task) => {
        if (target === 'task') {
          return { task, patch: { project: null, ...(task.parentTask ? {} : { parentTask: newPageName }) } }
        }
        const isDirect = (task.parentTask ?? '').toLowerCase() === existing.lowerName
        return { task, patch: { project: newPageName, ...(isDirect ? { parentTask: null } : {}) } }
      }),
    })
    return { newPageName, ticketId, failedPages }
  }

  private async convertEntityToPage(
    existing: EntityRecord,
    epoch: number
  ): Promise<ConvertEntityResult> {
    const newPageName = existing.title.trim()
    if (!newPageName) {
      throw new Error(`${existing.ticketId} has no title to name the page after. Give it one first.`)
    }
    if (isReservedPageName(newPageName) || parseEntityPageName(newPageName)) {
      throw new Error(
        `"${newPageName}" is a page name reserved for Logseq or this plugin. Rename ${existing.ticketId} first.`
      )
    }
    // Checked before `clearRenameTarget`, which would delete today's journal while it is empty. A
    // date in the graph's format is refused without a page too: Logseq would use it as the journal.
    const taken = await logseq.Editor.getPage(newPageName)
    this.assertGraph(epoch)
    const special = this.normalizeDateInput(newPageName) === `[[${newPageName}]]`
      ? 'journal page'
      : taken && specialPageKind(taken)
    if (special) {
      throw new Error(`"${newPageName}" is the name of a ${special}. Rename ${existing.ticketId} first.`)
    }
    const dependents = this.tasksLinking(existing)
    await this.clearRenameTarget(
      existing,
      newPageName,
      epoch,
      `${existing.ticketId} was not converted; rename one of them first.`
    )
    await this.renamePageVerified(existing, newPageName, false, epoch)

    const detach: TaskFieldsPatch =
      existing.entityType === 'task' ? { parentTask: null } : { project: null }
    const failedPages = await this.finishConversion(existing, newPageName, epoch, {
      retired: existing,
      linkType: existing.entityType,
      writeBlock1: (page) =>
        this.patchPageBlock1(page, {}, epoch, { meta: () => EMPTY_BLOCK1_META }),
      dependents: dependents.map((task) => ({ task, patch: detach })),
    })
    return { newPageName, ticketId: null, failedPages }
  }

  /**
   * The reverse (U-22): renames a regular page to the next unused ticket ID, titled with its name.
   * Block 1 keeps its properties; a page that was a Task/Project before gets its status and dates
   * back. Throws and reports `failedPages` like `convertEntity`.
   */
  public async convertPageToEntity(
    pageName: string,
    target: EntityType
  ): Promise<ConvertEntityResult> {
    const epoch = this.store.graphEpoch
    const { source, alloc } = await this.withCreationLock(async () => {
      this.assertGraph(epoch)
      const page = await logseq.Editor.getPage(pageName)
      this.assertGraph(epoch)
      if (!page?.uuid) throw new Error(`Page "${pageName}" no longer exists.`)
      const originalName = page.originalName || page.name
      const refuse = (reason: string) => new Error(`"${originalName}" can't be converted: ${reason}.`)
      if (parseEntityPageName(originalName)) throw refuse('it already is a Task or Project')
      const special = specialPageKind(page)
      if (special) throw refuse(`it is a ${special}`)
      if (isReservedPageName(originalName)) {
        throw refuse('Logseq or this plugin needs the page under that name')
      }
      // Logseq renames these along, to `Tasks/(T-N) <title>/<child>`: each would read as another
      // page with the same ticket ID.
      const children = await logseq.Editor.getPagesFromNamespace(originalName)
      this.assertGraph(epoch)
      if (children?.length) throw refuse(`it has ${children.length} page(s) below it in its namespace`)

      const alloc = await this.allocateUniquePageName(target, originalName, epoch)
      const source = { uuid: page.uuid, originalName, lowerName: originalName.toLowerCase() }
      this.suppressOwnWriteEcho(alloc.pageName)
      await this.renamePageVerified(source, alloc.pageName, false, epoch)
      this.advanceNextEntityIdCounter(target, alloc.numericId)
      return { source, alloc }
    })
    const failedPages = await this.finishConversion(source, alloc.pageName, epoch, {
      retired: null,
      linkType: target,
      writeBlock1: (renamed) => this.writeConvertedPageBlock1(renamed, target, epoch),
      dependents: [],
    })
    return { newPageName: alloc.pageName, ticketId: alloc.ticketId, failedPages }
  }

  /** Gives a just-renamed regular page the Block 1 of a `target` entity, above its content. */
  private async writeConvertedPageBlock1(
    page: PageIdentity,
    target: EntityType,
    epoch: number
  ): Promise<string> {
    const pageUuid = await this.resolveEntityPageUuid(page, epoch)
    const blocks = (await logseq.Editor.getPageBlocksTree(pageUuid)) ?? []
    this.assertGraph(epoch)
    const first = blocks[0]
    const content = first?.content ?? ''
    const hasProperties = isPropertiesBlock(content)
    if (first && content.trim() && !hasProperties) {
      // Logseq OG's rename adds `title:: <new name>` to the first block when its text mentions
      // the old page name, even if that is a note: take it out again.
      const titleLine = `title:: ${page.lowerName}`
      const note = content.split('\n').filter((line) => line.trim().toLowerCase() !== titleLine).join('\n')
      if (note !== content) await logseq.Editor.updateBlock(first.uuid, note)
      this.assertGraph(epoch)
    }

    const raw = hasProperties ? parseRawProperties(content) : {}
    // The rules for a page that was the other type also fit one that was `target` or neither:
    // known statuses are kept, and only the other type's keys are moved or dropped.
    const from: EntityType = target === 'task' ? 'project' : 'task'
    const now = this.formatNowTimestamp()
    const status = mapStatusForConversion(stripWikiLink(raw.status), from, this.store.settings)
    const block1 = await this.patchPageBlock1(
      page,
      {
        ...conversionPropertyUpdates(raw, from, status, now),
        'status-changed': now,
        ...(raw.created ? {} : { created: now }),
      },
      epoch,
      { meta: appendTransitionMeta({ at: now, from: null, to: status }) }
    )
    // Block 1 is hidden on entity pages: leave a bullet to type in.
    if (blocks.length <= 1 && (hasProperties || !content.trim())) {
      await this.appendInitialBlankNoteBlock(pageUuid, epoch)
    }
    return block1
  }

  /** The tasks linking `entity` as their parent task (a Task) or project (a Project). */
  private tasksLinking(entity: EntityRecord): TaskRecord[] {
    const link = entity.entityType === 'task' ? 'parentTask' : 'project'
    return this.store
      .getAllTasks()
      .filter((t) => (t[link] ?? '').toLowerCase() === entity.lowerName)
  }

  /**
   * Everything after a conversion's rename, as one store notification. Returns the pages that
   * failed to update. The new page's own-write windows stay open throughout: the rename alone turns
   * `TODO [[Projects/(P-1) X]]` blocks into linked TODOs of the new task, and that echo must not
   * set its status.
   */
  private async finishConversion(
    source: PageIdentity,
    newPageName: string,
    epoch: number,
    steps: {
      /** The entity that no longer exists, or `null` when a regular page was converted. */
      retired: EntityRecord | null
      /** Which tasks' property may still link the old name: `project` or (task) `parent-task`. */
      linkType: EntityType
      /** Writes the renamed page's Block 1 and returns it. */
      writeBlock1: (page: PageIdentity) => Promise<string>
      dependents: Array<{ task: TaskRecord; patch: TaskFieldsPatch }>
    }
  ): Promise<string[]> {
    const failedPages = new Set<string>()
    const attempt = async (name: string, step: () => Promise<void>): Promise<void> => {
      try {
        await this.nestedStep(step())
      } catch (err) {
        if (isGraphChangedError(err)) throw err
        console.error(`[logseq-advanced-task-manager] conversion could not update "${name}":`, err)
        failedPages.add(name)
      }
      this.assertGraph(epoch)
    }
    await this.store.batch(async () => {
      // As cached now: a comment can have been written while the rename was on its way.
      const retiredComments =
        steps.retired && (this.store.getEntityByUuid(source.uuid) ?? steps.retired)
      if (steps.retired) {
        this.cleanUpRemovedEntityGraphState(steps.retired)
        this.store.removeLocalEntity(source.originalName)
        this.store.markEntityConverted(source.originalName, newPageName, source.uuid)
      }
      this.suppressOwnWriteEcho(newPageName)
      await attempt(newPageName, async () => {
        const page = { uuid: source.uuid, originalName: newPageName, lowerName: newPageName.toLowerCase() }
        const block1 = await steps.writeBlock1(page)
        this.assertGraph(epoch)
        // Comments stay on the page: an entity's are known, a regular page's have to be read.
        let comments: CommentsSummary | null = retiredComments
        if (!comments && source.uuid) {
          const tree = await logseq.Editor.getPageBlocksTree(source.uuid)
          this.assertGraph(epoch)
          // `null` is Logseq still indexing, not a page without comments.
          if (Array.isArray(tree)) {
            const containers = findCommentsContainers(tree)
            comments = summarizeComments(containers)
            this.store.setLocalComments(source.uuid, containers, { confirmed: true })
          }
        }
        this.store.upsertFromBlock1(source.uuid, newPageName, block1, comments ?? NO_COMMENTS)
      })
      // The write failed: show what is on disk.
      if (!this.store.getEntityByPageName(newPageName)) {
        await attempt(newPageName, () => this.store.refreshPages([newPageName]))
      }

      for (const { task, patch } of steps.dependents) {
        const live = this.liveRecord(task)
        if (!live) continue
        const opts = { syncTodos: false, cascadeProject: false }
        await attempt(live.originalName, () =>
          this.applyTaskFields(live.originalName, patch, opts, epoch)
        )
      }

      // What still links the old name: `clones::`, Page link properties and stale property anchors.
      await this.repairReferencesAfterRename(steps.linkType, source.originalName, newPageName, epoch)
      this.suppressOwnWriteEcho(newPageName)
    })
    return [...failedPages]
  }

  /**
   * Makes room for a rename onto `newPageName`: a page already there is deleted only when it is
   * confirmed to be an empty stub (typically auto-created by typing the new link). A non-empty,
   * unreadable or stale-looking page is kept and the rename throws, since Logseq OG's
   * `renamePage` onto an existing page would merge the two.
   */
  private async clearRenameTarget(
    existing: EntityRecord,
    newPageName: string,
    epoch: number,
    collisionAdvice = 'Choose a different title.'
  ): Promise<void> {
    const target = await logseq.Editor.getPage(newPageName)
    this.assertGraph(epoch)
    if (!target) return
    const targetName = target.originalName || target.name || newPageName
    if (
      sameUuid(target.uuid, existing.uuid) ||
      !(await isPageConfirmedEmpty(target.uuid, target.name || targetName))
    ) {
      throw new Error(`A page named "${targetName}" already exists. ${collisionAdvice}`)
    }
    await this.withRoutePreserved(async () => {
      // `deletePage` addresses the page by name, so it must not run once the graph changed.
      this.assertGraph(epoch)
      await logseq.Editor.deletePage(targetName)
      this.routeGuard.deleted.add(targetName.toLowerCase())
    })
    // Only the empty stub was removed; the rename itself has not run yet.
    this.assertGraph(epoch)
    this.store.removeLocalEntity(targetName, false)
  }

  /**
   * `logseq.Editor.deletePage(name)` without leaving the current page: Logseq OG's delete always
   * redirects to the home page (Journals) first, so the route is restored afterwards (unless
   * the user was on the deleted page). For deletes outside this class, e.g. the reconciler's.
   * Throws `GraphChangedError` instead of deleting once `epoch` is no longer current.
   */
  public async deletePageKeepingRoute(name: string, epoch = this.store.graphEpoch): Promise<void> {
    await this.withRoutePreserved(async () => {
      // `deletePage` addresses the page by name, so it must not run once the graph changed.
      this.assertGraph(epoch)
      await logseq.Editor.deletePage(name)
      this.routeGuard.deleted.add(name.toLowerCase())
    })
    this.assertGraphAfterWrite(epoch)
  }

  /**
   * DT-4: deletes the empty page Logseq OG auto-created at a stale pre-rename Task/Project name
   * (visited via Back or an old link before the plugin redirected). Deletes only a page that is
   * confirmed empty (`isPageConfirmedEmpty`), that the store doesn't hold as a real entity (a
   * bare stub record is fine), whose ticket is not being renamed, and whose entity lives on as a
   * different page (`getLiveEntity`); all of it is re-checked right before `deletePage`. Never
   * runs before hydration. Keeps the current route (OG's `deletePage` redirects home). Call it
   * only once the route has moved off `pageName`. Returns whether a page was deleted.
   */
  public async deleteEmptyStalePage(pageName: string): Promise<boolean> {
    const epoch = this.store.graphEpoch
    // Only a hydrated store knows which page is the live entity, and a rename of the ticket in
    // flight may be moving the entity onto this very name (M-20).
    if (!this.store.hasHydratedGraph) return false
    const parsed = parseEntityPageName(pageName)
    if (!parsed || this.isRenaming(parsed.ticketId)) return false
    const isHeldAsEntity = () => {
      const held = this.store.getEntityByPageName(pageName)
      return Boolean(held && !isBareStubRecord(held))
    }
    if (isHeldAsEntity()) return false
    const page = await logseq.Editor.getPage(pageName)
    this.assertGraph(epoch)
    if (!page) return false
    // A stale name: the entity lives on as another page, possibly converted (U-22).
    const live = this.store.getConvertedPage(pageName) ?? this.store.getLiveEntity(pageName)
    if (!live || (page.uuid && sameUuid(page.uuid, live.uuid))) return false
    const name = page.originalName || page.name || pageName
    const deleted = await this.deletePageIfEmpty(page, name, epoch, {
      mayDelete: () => !this.isRenaming(parsed.ticketId) && !isHeldAsEntity(),
    })
    if (deleted) this.store.removeLocalEntity(name)
    return deleted
  }

  /**
   * Deletes the empty page Logseq OG can keep or re-create at `oldName` while an entity is renamed
   * to `newName` (T-21303): it stays in Logseq's cached DB, so it would come back after `Cmd+R`.
   * Run it once the links are repaired. Only a page that is not the renamed one, is confirmed empty
   * (`isPageConfirmedEmpty`) and that no block links to goes: a link still there may be one the user
   * just typed, which the reconciler reads as a rename back (DT-2, M-06).
   *
   * Best effort, as the rename itself has landed: a failure is logged, and the page is not listed
   * anyway (`findOrphanEntityPages`). Only a graph switch throws.
   */
  public async deleteLeftoverPage(oldName: string, newName: string, epoch: number): Promise<void> {
    const oldLower = oldName.trim().toLowerCase()
    if (oldLower === newName.trim().toLowerCase()) return
    try {
      const [page, renamed] = await Promise.all([
        logseq.Editor.getPage(oldName),
        logseq.Editor.getPage(newName),
      ])
      this.assertGraph(epoch)
      if (!page || !renamed || sameUuid(page.uuid, renamed.uuid)) return
      const name = page.originalName || page.name || oldName
      if (name.trim().toLowerCase() !== oldLower) return
      if (await this.isPageLinked(name)) return
      this.assertGraph(epoch)
      const deleted = await this.deletePageIfEmpty(page, name, epoch, { movedTo: newName })
      if (deleted) this.store.removeLocalEntity(name, false)
    } catch (err) {
      if (isGraphChangedError(err)) throw err
      console.warn(`[logseq-advanced-task-manager] could not delete the leftover page "${oldName}":`, err)
    }
  }

  /** Whether any block's text links `pageName`; `true` when Logseq's answer can't be read. */
  private async isPageLinked(pageName: string): Promise<boolean> {
    const rows = (await logseq.DB.datascriptQuery(`
      [:find ?content
       :where
       ${linkTargetClause(pageName)}
       [?b :block/refs ?p]
       [?b :block/content ?content]]
    `)) as unknown
    if (!Array.isArray(rows)) return true
    const lower = pageName.trim().toLowerCase()
    return rows.some((row: unknown) => {
      const content: unknown = Array.isArray(row) ? row[0] : row
      return typeof content !== 'string' || blockContentLinks(content, lower)
    })
  }

  /**
   * Deletes `page` (named `name`) only when it is confirmed empty, keeping the route. As
   * `deletePage` addresses the page by name, everything the checks' awaits may have changed is
   * re-checked right before it: the graph, that `name` is still this page, and `mayDelete`.
   * `movedTo`: where a user still on the deleted page goes instead of home.
   */
  private async deletePageIfEmpty(
    page: PageEntity,
    name: string,
    epoch: number,
    opts: { mayDelete?: () => boolean; movedTo?: string } = {}
  ): Promise<boolean> {
    const mayDelete = opts.mayDelete ?? (() => true)
    if (!(await isPageConfirmedEmpty(page.uuid, page.name || name))) return false
    const deleted = await this.withRoutePreserved(async () => {
      this.assertGraph(epoch)
      if (!mayDelete()) return false
      const again = await logseq.Editor.getPage(name)
      this.assertGraph(epoch)
      if (!again || (page.uuid ? !sameUuid(again.uuid, page.uuid) : Boolean(again.uuid))) return false
      if (!mayDelete()) return false
      const route = this.routeGuard.route
      const shown = route?.pageName || pageNameFromRouteHash(route?.hash ?? '')
      if (opts.movedTo && shown?.trim().toLowerCase() === name.toLowerCase()) {
        this.routeGuard.route = { pageName: opts.movedTo, blockUuid: '', hash: '' }
      }
      await logseq.Editor.deletePage(name)
      this.routeGuard.deleted.add(name.toLowerCase())
      return true
    })
    if (deleted) this.assertGraphAfterWrite(epoch)
    return deleted
  }

  /**
   * Throws unless `renamePage` landed: the page must resolve at `newPageName` (as the same page,
   * when its uuid is known: a uuid-less page there does not count), a case-only rename must show
   * the new casing, and for a non-case-only rename `oldName` must be gone or a confirmed empty
   * page. Logseq OG's `renamePage` can resolve without renaming anything.
   */
  private async verifyRenameLanded(
    existing: PageIdentity,
    newPageName: string,
    caseOnly: boolean,
    epoch: number
  ): Promise<void> {
    const failed = () =>
      new Error(
        `Renaming "${existing.originalName}" to "${newPageName}" did not take effect in Logseq; ` +
          'nothing else was changed. Try again in a moment.'
      )
    const [renamed, old] = await Promise.all([
      logseq.Editor.getPage(newPageName),
      caseOnly ? null : logseq.Editor.getPage(existing.originalName),
    ])
    this.assertGraph(epoch)
    // A uuid-less page at the new name is not the entity's page (M-14).
    if (!renamed || (existing.uuid && !sameUuid(renamed.uuid, existing.uuid))) {
      throw failed()
    }
    // `getPage` matches names ignoring case, so a case-only rename that did nothing still finds
    // the page: its display name must have changed.
    if (caseOnly && (renamed.originalName ?? renamed.name) !== newPageName) throw failed()
    // The entity's own page now answers to the new name, so the rename landed. Anything Logseq
    // (re)creates at the old name meanwhile is another page (often a uuid-less stub that the
    // stale-name guards clean up): failing here would leave the store on the old name while the
    // Markdown links already use the new one, and the next click on a stale pill would recreate
    // the old page as a duplicate.
    if (sameUuid(renamed.uuid, existing.uuid) && !sameUuid(old?.uuid, existing.uuid)) return
    if (old && !(await isPageConfirmedEmpty(old.uuid, old.name || existing.lowerName))) {
      throw failed()
    }
  }

  /**
   * Calls `logseq.Editor.renamePage(oldName, newName)` while preventing Logseq OG's
   * built-in redirect to `newName` when the user is currently on a different page
   * (e.g., Journals, `[[Tasks]]` Hub, or another note).
   */
  public async renamePagePreservingRoute(
    oldName: string,
    newName: string,
    epoch = this.store.graphEpoch
  ): Promise<void> {
    const oldLower = oldName.trim().toLowerCase()
    const newLower = newName.trim().toLowerCase()

    let prevPageName = ''
    let prevBlockUuid = ''
    let prevHash = ''

    try {
      const cur = (await logseq.Editor.getCurrentPage()) as {
        originalName?: string
        name?: string
        uuid?: string
      } | null
      if (typeof cur?.originalName === 'string' && cur.originalName.trim()) {
        prevPageName = cur.originalName.trim()
      } else if (typeof cur?.name === 'string' && cur.name.trim()) {
        prevPageName = cur.name.trim()
      } else if (typeof cur?.uuid === 'string' && cur.uuid.trim()) {
        prevBlockUuid = cur.uuid.trim()
      }
    } catch {
      // Ignore if getCurrentPage unavailable
    }

    const hostWin = (() => {
      try {
        return (window.top || window.parent || window) as Window
      } catch {
        return null
      }
    })()

    try {
      prevHash = hostWin?.location?.hash ?? ''
    } catch {
      prevHash = ''
    }

    // `renamePage` addresses pages by name: never run it against a newer graph.
    this.assertGraph(epoch)
    // The caller repairs links itself: the page-moved listener must not repair them again.
    this.noteOwnPageMove(oldName)
    // A previous route naming ANY name of this entity (the URL can lag behind an earlier rename,
    // and `getCurrentPage` then reads nothing) is the renamed page: restoring it would recreate
    // that old page (DT-2), so Logseq's own redirect to `newName` stands.
    const renamedTicket = parseEntityPageName(oldName)
    const namesRenamedEntity = (name: string | null): boolean => {
      if (!name) return false
      if (name.trim().toLowerCase() === oldLower) return true
      // A cached page is a different page (e.g. the canonical one while
      // `resolveByReassigningNewId` renames its duplicate), not a lagging name of this one. A
      // bare stub there is just the empty page Logseq created at a stale name.
      const cached = this.store.getEntityByPageName(name)
      if (cached && !isBareStubRecord(cached)) return false
      const parsed = parseEntityPageName(name)
      return Boolean(
        renamedTicket &&
          parsed &&
          parsed.entityType === renamedTicket.entityType &&
          parsed.ticketId === renamedTicket.ticketId
      )
    }
    const wasViewingRenamedPage =
      namesRenamedEntity(prevPageName) ||
      (!prevPageName && namesRenamedEntity(pageNameFromRouteHash(prevHash)))
    if (wasViewingRenamedPage) {
      await logseq.Editor.renamePage(oldName, newName)
      return
    }

    let restored = false
    let cleanupTimer: ReturnType<typeof setTimeout> | null = null
    let offRoute: (() => void) | undefined

    const cleanup = () => {
      if (cleanupTimer) {
        clearTimeout(cleanupTimer)
        cleanupTimer = null
      }
      offRoute?.()
      offRoute = undefined
    }

    const restoreRouteOnce = () => {
      if (restored) return
      restored = true
      cleanup()
      // After a graph switch the route belongs to the new graph: restoring would open (and
      // create) the old graph's page there.
      if (this.store.graphEpoch !== epoch) return
      try {
        const prevHashPage = pageNameFromRouteHash(prevHash)
        if (prevPageName) {
          this.routeRestoringListener?.(prevPageName)
          // Another Task/Project page may have been renamed since it was opened.
          logseq.App.replaceState('page', { name: this.store.resolveEntityPageName(prevPageName) })
        } else if (prevHashPage && parseEntityPageName(prevHashPage)) {
          logseq.App.replaceState('page', { name: this.store.resolveEntityPageName(prevHashPage) })
        } else if (prevBlockUuid) {
          logseq.App.replaceState('page', { name: prevBlockUuid })
        } else if (!prevHash || prevHash === '#/' || prevHash === '#') {
          logseq.App.replaceState('home')
        } else if (hostWin) {
          hostWin.location.hash = prevHash
        }
      } catch {
        // Fallback if replaceState is unavailable
      }
    }

    // Exact page match: `Projects/(P-1) Core V2` must not match a rename to `Projects/(P-1) Core`.
    // `onRouteChanged` passes `/page/...` without the `#`.
    const pathMatchesRenamedTarget = (path: string | undefined): boolean => {
      if (!path) return false
      const routeName = pageNameFromRouteHash(path.startsWith('#') ? path : `#${path}`)
      return routeName?.toLowerCase() === newLower
    }

    try {
      if (typeof logseq.App?.onRouteChanged === 'function') {
        offRoute = logseq.App.onRouteChanged(({ path }) => {
          if (pathMatchesRenamedTarget(path)) {
            setTimeout(restoreRouteOnce, 0)
          }
        })
      }
    } catch {
      // Ignore if onRouteChanged unavailable
    }

    try {
      await logseq.Editor.renamePage(oldName, newName)
    } catch (err) {
      cleanup()
      throw err
    }

    // Check immediately in case renamePage redirected synchronously before/without firing onRouteChanged
    try {
      const after = (await logseq.Editor.getCurrentPage()) as {
        originalName?: string
        name?: string
      } | null
      const afterName = (
        typeof after?.originalName === 'string'
          ? after.originalName
          : typeof after?.name === 'string'
            ? after.name
            : ''
      )
        .trim()
        .toLowerCase()
      const afterHash = hostWin?.location?.hash ?? ''
      if (
        afterName === newLower ||
        (afterHash && afterHash !== prevHash && pathMatchesRenamedTarget(afterHash))
      ) {
        restoreRouteOnce()
        return
      }
    } catch {
      // Ignore check error and rely on route listener
    }

    if (!restored && offRoute) {
      cleanupTimer = setTimeout(cleanup, 800)
    }
  }

  /**
   * Re-points links to a renamed Task/Project page, in case Logseq OG did not rewrite the
   * wiki-links inside page properties: `project::` (project renamed) / `parent-task::` (task
   * renamed) on child tasks, every clone's `clones::` (U-19), and every custom `Page link`
   * (`page-link`) property on Tasks and Projects whose raw value links `oldPageName` (DT-5;
   * single or multi-link, see `replacePageLinkListTarget`). A stale link would make Logseq re-create the old page on the
   * next re-parse. Each affected page gets at most ONE Block 1 write (no `edited::` stamp), and
   * only when something on disk actually changed.
   */
  public async repairReferencesAfterRename(
    entityType: EntityType,
    oldPageName: string,
    newPageName: string,
    epoch = this.store.graphEpoch
  ): Promise<boolean> {
    const oldLower = oldPageName.trim().toLowerCase()
    if (oldLower !== newPageName.trim().toLowerCase()) {
      const now = Date.now()
      for (const [name, entry] of this.recentRenameSources) {
        if (entry.until <= now) this.recentRenameSources.delete(name)
      }
      this.recentRenameSources.set(oldLower, {
        at: now,
        until: now + RECENT_RENAME_SOURCE_TTL_MS,
        epoch,
      })
    }
    const linkKey = entityType === 'project' ? 'project' : 'parent-task'
    const targets = new Map<string, { entity: EntityRecord; linkKey: boolean; nodeKeys: string[] }>()
    const target = (entity: EntityRecord) => {
      let t = targets.get(entity.lowerName)
      if (!t) targets.set(entity.lowerName, (t = { entity, linkKey: false, nodeKeys: [] }))
      return t
    }

    for (const task of this.store.getAllTasks()) {
      const ref = entityType === 'project' ? task.project : task.parentTask
      if ((ref ?? '').toLowerCase() === oldLower) target(task).linkKey = true
    }
    const defs = this.store.settings.customProperties
    for (const entity of [...this.store.getAllTasks(), ...this.store.getAllProjects()]) {
      // The old page itself is gone (the store record already moved to `newPageName`).
      if (entity.lowerName === oldLower) continue
      for (const def of getCustomPropertyDefsFor(defs, entity.entityType)) {
        if (def.type !== 'page-link') continue
        const raw = entity.customProperties[def.key]
        // `splitPageLinkValue` also yields bare comma items (`Ann, Tasks/(T-1) Alpha`), which
        // `replacePageLinkListTarget` deliberately leaves alone (not links, so Logseq's rename
        // doesn't touch them either): such a page is collected but gets no write.
        if (raw && splitPageLinkValue(raw).some((p) => p.toLowerCase() === oldLower)) {
          target(entity).nodeKeys.push(def.key)
        }
      }
      // A clone's `clones:: [[<source>]]` (U-19) follows its source's rename like a Page link link.
      if ((entity.clones ?? '').toLowerCase() === oldLower) target(entity).nodeKeys.push('clones')
    }

    // Block 1s written here are re-parsed by that write: `reparseStalePropertyLinks` skips them.
    const writtenUuids = new Set<string>()
    let updatedStoreRecords = false
    for (const { entity, linkKey: hasLinkKey, nodeKeys } of targets.values()) {
      // One unreadable or failing page must not abort the other repairs (or report a rename
      // that landed as failed); only a graph switch stops everything.
      try {
        const repaired = await this.repairBlock1Links(
          entity.originalName,
          hasLinkKey ? linkKey : null,
          nodeKeys,
          oldPageName,
          newPageName,
          epoch
        )
        if (repaired?.written) writtenUuids.add(repaired.uuid.toLowerCase())
        const live = this.liveRecord(entity)
        if (!live) continue
        // Also when Logseq OG's `renamePage` already rewrote Block 1 (`written: false`): the
        // cached custom Page link values and raw Block 1 must follow the content on disk (M-12).
        let next: EntityRecord =
          repaired === null || repaired.content === live.rawBlock1Content
            ? live
            : { ...live, ...this.block1FieldsForStore(live, repaired.content) }
        if (hasLinkKey && live.entityType === 'task') {
          if (entityType === 'project' && (live.project ?? '').toLowerCase() === oldLower) {
            next = { ...(next as TaskRecord), project: newPageName }
          } else if (entityType === 'task' && (live.parentTask ?? '').toLowerCase() === oldLower) {
            next = { ...(next as TaskRecord), parentTask: newPageName }
          }
        }
        if (next !== live) {
          this.store.upsertLocalEntity(next, false)
          updatedStoreRecords = true
        }
      } catch (err) {
        if (isGraphChangedError(err)) throw err
        console.warn(
          `[logseq-advanced-task-manager] could not repair links on "${entity.originalName}":`,
          err
        )
      }
    }
    await this.rewriteBracketedLinks(oldPageName, newPageName, epoch)
    await this.reparseStalePropertyLinks(oldPageName, newPageName, epoch, writtenUuids)
    return updatedStoreRecords
  }

  /** Whether Logseq's editor is open on the block; `updateBlock` would replace the unsaved text there. */
  private async isEditingBlock(uuid: string, epoch: number): Promise<boolean> {
    let editingUuid = ''
    try {
      editingUuid = normalizeUuid(await logseq.Editor.checkEditing())
    } catch {
      // Not editing as far as Logseq can tell.
    }
    this.assertGraph(epoch)
    return editingUuid.toLowerCase() === uuid.toLowerCase()
  }

  /**
   * Re-points the remaining `[[oldPageName]]` links of a renamed page whose name has brackets:
   * Logseq OG indexes those under a shorter name (`logseqLinkTargets`), so its `renamePage` never
   * finds the blocks. Best effort like `reparseStalePropertyLinks`, and like it never touches the
   * block being edited (its pill still resolves by ticket ID). The block can be an entity's Block 1,
   * so each read and write holds the page's `withBlock1WriteLock`.
   */
  private async rewriteBracketedLinks(
    oldPageName: string,
    newPageName: string,
    epoch: number
  ): Promise<void> {
    if (logseqLinkTargets(oldPageName).length === 1) return
    let rows: unknown
    try {
      rows = await logseq.DB.datascriptQuery(`
        [:find ?uuid ?page-name
         :where
         ${linkTargetClause(oldPageName)}
         [?b :block/refs ?p]
         [?b :block/uuid ?uuid]
         [?b :block/page ?pg]
         [?pg :block/name ?page-name]]
      `)
      this.assertGraph(epoch)
    } catch (err) {
      if (isGraphChangedError(err)) throw err
      console.warn('[logseq-advanced-task-manager] bracketed link query failed:', err)
      return
    }
    if (!Array.isArray(rows)) return
    for (const row of rows as unknown[]) {
      if (!Array.isArray(row)) continue
      const uuid = normalizeUuid(row[0])
      const pageName: unknown = row[1]
      if (!uuid || typeof pageName !== 'string') continue
      const entity = this.store.getEntityByPageName(pageName)
      try {
        await this.withBlock1WriteLock(entity ? this.block1PageKey(entity) : pageName, async () => {
          if (await this.isEditingBlock(uuid, epoch)) return
          const block = await logseq.Editor.getBlock(uuid)
          this.assertGraph(epoch)
          if (typeof block?.content !== 'string') return
          const { content, changed } = replaceWikiLinkTarget(block.content, oldPageName, newPageName)
          if (!changed) return
          this.suppressOwnWriteEcho(pageName)
          this.todoSync.suppress(`block:${uuid}`)
          await logseq.Editor.updateBlock(uuid, content)
          this.suppressEditedTouch(pageName)
        })
      } catch (err) {
        if (isGraphChangedError(err)) throw err
        console.warn(`[logseq-advanced-task-manager] could not re-point links in ${uuid}:`, err)
      }
    }
  }

  /**
   * Logseq OG renders a property whose value is a page link (`owner:: [[...]]`, `project::`,
   * any Page link) from the block's `:block/properties-text-values`, which its `renamePage` does not
   * rewrite (it updates `:block/content` and `:block/properties` only). Every properties block
   * that links the renamed page therefore keeps rendering an anchor with the OLD name, in page
   * properties and linked references alike, until the block is re-parsed; following it (or a
   * pill over it) makes Logseq create the old page again. This force-saves each such block with
   * its current content (`updateBlock(..., { 'force?': true })` reaches OG's
   * `save-block-if-changed!`), which re-parses it and rebuilds the text values. The content is
   * unchanged and the `edited::` stamp is suppressed. Best effort: failures are logged.
   * Checked against Logseq OG 1.0.1 (`api/update_block` passes its opts through, and linked
   * references showed the new anchor afterwards). The block being edited is skipped: OG's
   * `update_block` only replaces its editor text there, which would drop unsaved typing (it is
   * re-parsed anyway when the user's edit saves). Each block is re-read right before its
   * re-save and skipped unless its live content links the new name and no longer the old one
   * (re-saving `[[Old]]` would re-create the old page). Block 1s that `repairBlock1Links` just
   * wrote (`skipUuids`) are skipped too. Each re-save may add an undo step.
   */
  private async reparseStalePropertyLinks(
    oldPageName: string,
    newPageName: string,
    epoch: number,
    skipUuids: ReadonlySet<string> = new Set()
  ): Promise<void> {
    const oldLower = stripWikiLink(oldPageName).toLowerCase()
    const newLower = stripWikiLink(newPageName).toLowerCase()
    if (!oldLower || !newLower || oldLower === newLower) return
    let rows: unknown
    try {
      rows = await logseq.DB.datascriptQuery(`
        [:find ?uuid ?content ?tv-str ?page-name
         :where
         ${linkTargetClause(newLower)}
         [?b :block/refs ?p]
         [?b :block/properties-text-values ?tv]
         [(str ?tv) ?tv-str]
         [?b :block/uuid ?uuid]
         [?b :block/content ?content]
         [?b :block/page ?pg]
         [?pg :block/name ?page-name]]
      `)
      this.assertGraph(epoch)
    } catch (err) {
      if (isGraphChangedError(err)) throw err
      console.warn('[logseq-advanced-task-manager] stale property link query failed:', err)
      return
    }
    if (!Array.isArray(rows)) return
    for (const row of rows as unknown[]) {
      if (!Array.isArray(row)) continue
      const [rawUuid, queriedContent, textValues, pageName] = row as unknown[]
      const uuid = normalizeUuid(rawUuid)
      if (!uuid || typeof queriedContent !== 'string' || typeof textValues !== 'string') continue
      if (skipUuids.has(uuid.toLowerCase())) continue
      if (!propertyTextValuesLink(textValues, oldLower)) continue
      try {
        // Re-read per block: earlier re-saves take time, and the user may have started editing
        // this block or changed it meanwhile (the query result is a snapshot).
        if (await this.isEditingBlock(uuid, epoch)) continue
        const block = await logseq.Editor.getBlock(uuid)
        this.assertGraph(epoch)
        const content = block?.content
        if (typeof content !== 'string') continue
        // Re-saving content that still links the old name would re-create the old page; content
        // that no longer links the new name has nothing to refresh (M-04).
        if (blockContentLinks(content, oldLower) || !blockContentLinks(content, newLower)) continue
        if (typeof pageName === 'string') {
          this.suppressOwnWriteEcho(pageName)
        }
        // `TodoSyncManager` checks linked TODO blocks by `block:<uuid>`.
        this.todoSync.suppress(`block:${uuid}`)
        await logseq.Editor.updateBlock(uuid, content, { 'force?': true } as Record<string, unknown>)
        // The re-save's `DB.onChanged` can arrive after a slow write: keep the window open.
        if (typeof pageName === 'string') this.suppressEditedTouch(pageName)
      } catch (err) {
        if (isGraphChangedError(err)) throw err
        console.warn(`[logseq-advanced-task-manager] could not re-parse block ${uuid}:`, err)
      }
    }
  }

  /**
   * Repairs `project::` / `parent-task::` links after a rename made outside the plugin
   * (`TaskManagerStore.setPageMovedListener`). `renameEntity` does its own repair.
   */
  public async repairReferencesAfterPageMove(move: EntityPageMove): Promise<void> {
    if (this.isRenaming(move.ticketId) || this.isOwnPageMove(move.from)) return
    const epoch = this.store.graphEpoch
    // Held as a rename of the ticket (M-08), so a reconcile of the same `DB.onChanged` batch
    // sees `isRenaming` and cannot rename the entity back over a link not repaired yet.
    await this.withRenameLock(move.ticketId, async () => {
      this.assertGraph(epoch)
      await this.repairReferencesAfterRename(move.entityType, move.from, move.to, epoch)
    })
    if (this.store.graphEpoch !== epoch) return
    this.store.notify()
  }

  public async deleteProject(projectPageName: string): Promise<void> {
    await this.applyDeleteProject(projectPageName, this.store.graphEpoch)
  }

  /**
   * Detaches linked tasks, then deletes the project page. Batched: one `notify()` after
   * the final `removeLocalEntity`, which still runs after `cleanUpRemovedEntityGraphState`
   * (and so after `entityDeletedListener` pruned mounted Hubs).
   */
  private applyDeleteProject(projectPageName: string, epoch: number): Promise<void> {
    return this.withRoutePreserved(() =>
      this.store.batch(() => this.applyDeleteProjectUnbatched(projectPageName, epoch))
    )
  }

  private async applyDeleteProjectUnbatched(projectPageName: string, epoch: number): Promise<void> {
    this.assertGraph(epoch)
    const proj = this.store.getProject(projectPageName)
    if (!proj) return

    for (const task of this.tasksLinking(proj)) {
      await this.nestedStep(
        this.applyTaskFields(task.originalName, { project: null }, { syncTodos: false }, epoch)
      )
    }

    this.suppressEditedTouch(proj.originalName)
    // `deletePage` addresses the page by name, so it must not run once the graph changed.
    this.assertGraph(epoch)
    await logseq.Editor.deletePage(proj.originalName)
    this.routeGuard.deleted.add(proj.lowerName)
    this.assertGraphAfterWrite(epoch)
    this.cleanUpRemovedEntityGraphState(proj)
    this.store.removeLocalEntity(proj.originalName)
  }

  public async deleteTask(taskPageName: string): Promise<void> {
    await this.applyDeleteTask(taskPageName, this.store.graphEpoch)
  }

  /**
   * Re-parents direct subtasks to the deleted task's parent, then deletes the task page.
   * Batched like `applyDeleteProject`: one `notify()` after cleanup and removal.
   */
  private applyDeleteTask(taskPageName: string, epoch: number): Promise<void> {
    return this.withRoutePreserved(() =>
      this.store.batch(() => this.applyDeleteTaskUnbatched(taskPageName, epoch))
    )
  }

  private async applyDeleteTaskUnbatched(taskPageName: string, epoch: number): Promise<void> {
    this.assertGraph(epoch)
    const task = this.store.getTask(taskPageName)
    if (!task) return

    for (const sub of this.tasksLinking(task)) {
      await this.nestedStep(
        this.applyTaskFields(
          sub.originalName,
          { parentTask: task.parentTask ?? null },
          { syncTodos: false },
          epoch
        )
      )
    }

    this.suppressEditedTouch(task.originalName)
    this.assertGraph(epoch)
    await logseq.Editor.deletePage(task.originalName)
    this.routeGuard.deleted.add(task.lowerName)
    this.assertGraphAfterWrite(epoch)
    this.cleanUpRemovedEntityGraphState(task)
    this.store.removeLocalEntity(task.originalName)
  }

  /** `patch` is the same for every task, or computed from each task as it is when its turn comes. */
  public async bulkUpdateTaskFields(
    taskPageNames: string[],
    patch: TaskFieldsPatch | ((task: TaskRecord) => TaskFieldsPatch)
  ): Promise<void> {
    await this.runBulk(taskPageNames, TASKS_UPDATED, async (pageName, epoch) => {
      const task = this.store.getTask(pageName)
      if (!task) return
      await this.applyTaskFields(pageName, typeof patch === 'function' ? patch(task) : patch, {}, epoch)
    })
  }

  public async bulkModifyTaskLabels(
    taskPageNames: string[],
    change: { add?: string; remove?: string }
  ): Promise<void> {
    const addClean = change.add?.trim()
    const removeLower = change.remove?.trim().toLowerCase()
    await this.runBulk(taskPageNames, TASKS_UPDATED, async (pageName, epoch) => {
      const task = this.store.getTask(pageName)
      if (!task) return
      const nextLabels = modifyLabels(task.labels, addClean, removeLower)
      if (JSON.stringify(nextLabels) !== JSON.stringify(task.labels)) {
        await this.applyTaskFields(pageName, { labels: nextLabels }, {}, epoch)
      }
    })
  }

  public async bulkDeleteTasks(taskPageNames: string[]): Promise<void> {
    // One route guard for the whole bulk: restore the route once, not after every page.
    await this.withRoutePreserved(() =>
      this.runBulk(taskPageNames, TASKS_DELETED, (pageName, epoch) =>
        this.applyDeleteTask(pageName, epoch)
      )
    )
  }

  /**
   * Clone (F1.8, U-19): creates one new task per selected task via `createTask` titled
   * `Clone of <title>` (`cloneTitle`), with every Block 1 property (plugin fields and any other
   * user property, except `id`, `alias` and the source's own `clones::`), a copy of all note
   * blocks, and `clones:: [[<source page>]]` pointing at the selected task. The clone gets a
   * new ticket ID, the configured default status whatever the source's status is (`status` is
   * left out so `createTask` picks it), fresh `created`/`edited`/`status-changed` stamps and
   * history, and no manual rank (sorts after ranked tasks). Resolves the new records in selection
   * order.
   */
  public async bulkCloneTasks(taskPageNames: string[]): Promise<TaskRecord[]> {
    const created: TaskRecord[] = []
    await this.runBulk(taskPageNames, TASKS_CLONED, async (pageName, epoch) => {
      const task = this.store.getTask(pageName)
      if (!task) return
      const { properties, bodyBlocks } = await this.readPageForCopy(task, epoch)
      const { task: copy } = await this.createTask({
        title: cloneTitle(task.title),
        project: task.project,
        priority: task.priority,
        scheduled: task.scheduled,
        due: task.due,
        parentTask: task.parentTask,
        labels: task.labels,
        extraProperties: properties,
        bodyBlocks,
        clones: task.originalName,
      })
      created.push(copy)
    })
    return created
  }

  public async bulkUpdateProjectFields(
    projectPageNames: string[],
    patch: ProjectFieldsPatch | ((project: ProjectRecord) => ProjectFieldsPatch)
  ): Promise<void> {
    await this.runBulk(projectPageNames, PROJECTS_UPDATED, async (pageName, epoch) => {
      const project = this.store.getProject(pageName)
      if (!project) return
      await this.applyProjectFields(pageName, typeof patch === 'function' ? patch(project) : patch, {}, epoch)
    })
  }

  public async bulkModifyProjectLabels(
    projectPageNames: string[],
    change: { add?: string; remove?: string }
  ): Promise<void> {
    const addClean = change.add?.trim()
    const removeLower = change.remove?.trim().toLowerCase()
    await this.runBulk(projectPageNames, PROJECTS_UPDATED, async (pageName, epoch) => {
      const project = this.store.getProject(pageName)
      if (!project) return
      const nextLabels = modifyLabels(project.labels, addClean, removeLower)
      if (JSON.stringify(nextLabels) !== JSON.stringify(project.labels)) {
        await this.applyProjectFields(pageName, { labels: nextLabels }, {}, epoch)
      }
    })
  }

  /** Clone (F1.8, U-19): like `bulkCloneTasks`, via `createProject`; linked tasks are not copied. */
  public async bulkCloneProjects(projectPageNames: string[]): Promise<ProjectRecord[]> {
    const created: ProjectRecord[] = []
    await this.runBulk(projectPageNames, PROJECTS_CLONED, async (pageName, epoch) => {
      const project = this.store.getProject(pageName)
      if (!project) return
      const { properties, bodyBlocks } = await this.readPageForCopy(project, epoch)
      const { project: copy } = await this.createProject({
        title: cloneTitle(project.title),
        priority: project.priority,
        startDate: project.startDate,
        targetDate: project.targetDate,
        labels: project.labels,
        extraProperties: properties,
        bodyBlocks,
        clones: project.originalName,
      })
      created.push(copy)
    })
    return created
  }

  public async bulkDeleteProjects(projectPageNames: string[]): Promise<void> {
    await this.withRoutePreserved(() =>
      this.runBulk(projectPageNames, PROJECTS_DELETED, (pageName, epoch) =>
        this.applyDeleteProject(pageName, epoch)
      )
    )
  }

  /**
   * Checks the page a Page link property is about to link against the property's page filter:
   * an existing page must match it (otherwise resolves the error message, e.g.
   * `Page [[Ada]] does not match tag #Person`, and nothing is written); a missing page is
   * created with the matching property as its Block 1 (`tags:: #Person`,
   * `quarter:: [[2026-Q4]]`). Resolves `null` when the value can be saved.
   * A missing `Tasks/(T-N) ...` / `Projects/(P-N) ...` name whose ticket ID an entity of that
   * type already holds (a stale or mistyped title) is refused with an error instead (DT-5),
   * for filtered and unfiltered Page links alike: linking it would make a second page with that
   * ticket ID (or read as an inline rename of the entity). Without a filter nothing else is
   * checked or created.
   */
  public async prepareNodePage(
    pageName: string,
    filter: CustomPropertyPageFilter | undefined
  ): Promise<string | null> {
    const name = pageName.trim()
    if (!name) return null
    const parsed = parseEntityPageName(name)
    // Unfiltered Page links are only checked for the ticket ID guard below.
    if (!filter && !parsed) return null
    const epoch = this.store.graphEpoch
    const existing = await logseq.Editor.getPage(name)
    this.assertGraph(epoch)
    if (parsed) {
      // The ticket ID guard runs unless `existing` is the real entity itself: a uuid-less
      // leftover page or a bare stub at a stale `Tasks/(T-1) Old` name is not the ticket's page,
      // and saving a link to it would revive a duplicate (M-11).
      const cached = existing?.uuid ? this.store.getEntityByUuid(existing.uuid) : null
      const existingIsEntity = Boolean(cached && !isBareStubRecord(cached))
      if (!existingIsEntity) {
        const holder = await this.findTicketHolderName(parsed, epoch)
        if (holder) {
          return `${parsed.ticketId} already exists as ${toWikiLink(holder)}. Pick it instead of creating a duplicate page.`
        }
      }
    }
    if (existing) {
      if (!filter) return null
      const props = normalizePropertyObject(existing.properties as Record<string, unknown> | undefined)
      return matchesPageFilter(filter, props) ? null : describePageFilterMismatch(existing.originalName ?? name, filter)
    }
    // Without a filter there is nothing to seed: Logseq creates the page when the link is saved.
    if (!filter) return null
    const line = pageFilterPagePropertyLine(filter)
    this.assertGraph(epoch)
    const page = await logseq.Editor.createPage(name, {}, { redirect: false, createFirstBlock: true })
    this.assertGraphAfterWrite(epoch)
    if (!page) throw new Error(`Failed to create page "${name}".`)
    // A new namespaced page can come back without a uuid: address it by name then.
    if (line) await this.writeInitialBlock1(pageTreeId(page, name), `${line.key}:: ${line.value}`, epoch)
    return null
  }

  /**
   * The name of another page that holds `parsed`'s ticket ID: a real (non-stub) cached entity
   * of that type under a different name, else (nothing cached, e.g. not hydrated yet or a page
   * made with Cmd+K) any live `Tasks/(T-N)` / `Projects/(P-N)` page Logseq has under a different
   * name. `null` when the ticket ID is free.
   */
  private async findTicketHolderName(parsed: ParsedEntityName, epoch: number): Promise<string | null> {
    const holder = this.store
      .getEntitiesByTicketId(parsed.ticketId)
      .find((e) => e.entityType === parsed.entityType && e.lowerName !== parsed.lowerName && !isBareStubRecord(e))
    if (holder) return holder.originalName
    const live = await readLiveEntityPageNames(parsed.entityType)
    this.assertGraph(epoch)
    for (const liveName of live ?? []) {
      const other = parseEntityPageName(liveName)
      if (
        other &&
        other.entityType === parsed.entityType &&
        other.ticketId === parsed.ticketId &&
        other.lowerName !== parsed.lowerName
      ) {
        const cached = this.store.getEntityByPageName(liveName)
        if (cached) return cached.originalName
        // Datalog yields the lower-cased `:block/name`: show the page's own casing.
        const page = await logseq.Editor.getPage(liveName)
        this.assertGraph(epoch)
        return page?.originalName || liveName
      }
    }
    return null
  }

  /**
   * Renames custom property keys (`old -> new`, from Settings) on Task and Project pages only:
   * each affected page gets ONE Block 1 write that renames the `old::` line in place (value and
   * position kept, `edited::` not stamped, like status migrations). Pages other than
   * `Tasks/(T-N)` / `Projects/(P-N)` and the values themselves (e.g. a `[[person]]` page link)
   * are never touched. `appliesTo` limits each rename to the entity types its definition covers.
   * A page that already has the new key keeps both lines and is reported in `conflictPages`.
   */
  public async renameCustomPropertyKeys(
    renames: readonly CustomPropertyKeyRename[]
  ): Promise<{ updatedCount: number; failedPages: string[]; conflictPages: string[] }> {
    const result = { updatedCount: 0, failedPages: [] as string[], conflictPages: [] as string[] }
    if (renames.length === 0) return result
    const epoch = this.store.graphEpoch
    const byType = customPropertyKeyRenameMaps(renames)

    // Snapshot targets first so swaps (a -> b, b -> a) never double-apply.
    const targets: Array<{ entity: EntityRecord; map: Map<string, string> }> = []
    for (const entity of [...this.store.getAllTasks(), ...this.store.getAllProjects()]) {
      const map = byType[entity.entityType]
      if (parseEntityPageName(entity.originalName)?.entityType !== entity.entityType) continue
      if (Object.keys(entity.customProperties).some((k) => map.has(k))) targets.push({ entity, map })
    }

    for (const { entity, map } of targets) {
      try {
        this.suppressOwnWriteEcho(entity.originalName)
        const nextBlock1 = await this.patchPageBlock1(entity, {}, epoch, { renameKeys: map })
        this.assertGraph(epoch)
        const fields = block1RecordFields(nextBlock1)
        const live = this.liveRecord(entity)
        if (live) this.store.upsertLocalEntity({ ...live, ...this.block1FieldsForStore(live, nextBlock1) }, false)
        // An old key still present (and not re-created by a swap) was skipped: the page already
        // had the new key.
        const targetsOfRename = new Set(map.values())
        if (Object.keys(fields.customProperties).some((k) => map.has(k) && !targetsOfRename.has(k))) {
          result.conflictPages.push(entity.originalName)
        }
        if (nextBlock1 !== entity.rawBlock1Content) result.updatedCount++
      } catch (err) {
        if (isGraphChangedError(err)) throw err
        console.error(
          `[logseq-advanced-task-manager] failed to rename custom properties on "${entity.originalName}":`,
          err
        )
        result.failedPages.push(entity.originalName)
      }
    }
    if (result.updatedCount > 0) this.store.notify()
    return result
  }

  /**
   * Option edits (U-29): renames (`change.to`) or removes (`to: null`) one label, matched
   * ignoring case, on every Task and Project page holding it. Each affected page gets ONE
   * Block 1 write of its `labels::` line computed from the record as it is when that page is
   * written (other labels, their order and every other property kept; a label already equal to
   * the new name is not duplicated), with no `edited::` stamp (graph-wide housekeeping, like
   * status migrations). Aborts with a `GraphChangedError` once the graph changes; a page whose
   * write fails is reported in `failedPages` and the rest still run.
   */
  public async rewriteLabelOnEntities(change: OptionChange): Promise<OptionRewriteResult> {
    return this.rewriteEntitiesForOptionChange((entity) => {
      const next = applyOptionChangeToList(entity.labels, change)
      if (next === entity.labels) return null
      return {
        updates: { labels: next.length > 0 ? next.join(', ') : null },
        fields: { labels: [...next] },
      }
    })
  }

  /**
   * Option edits (U-29): renames or removes one value of the `select` / `multi-select` custom
   * property `key` (matched ignoring case, configured option or hand-typed) on every Task and
   * Project page its definition applies to. Same write rules as `rewriteLabelOnEntities`: one
   * Block 1 write per page, other values of a multi-select kept in order, no `edited::` stamp.
   */
  public async rewriteCustomOptionOnEntities(key: string, change: OptionChange): Promise<OptionRewriteResult> {
    // Resolved once per entity type (the definitions don't change during the rewrite's planning).
    const defs = this.store.settings.customProperties
    const defFor = (type: EntityType) => {
      const def = findCustomPropertyDef(defs, key, type)
      return def && (def.type === 'select' || def.type === 'multi-select') ? def : null
    }
    const byType = { task: defFor('task'), project: defFor('project') }
    return this.rewriteEntitiesForOptionChange((entity) => {
      const def = byType[entity.entityType]
      if (!def) return null
      const values = readCustomPropertyOptionValues(def, entity.customProperties[key])
      const next = applyOptionChangeToList(values, change)
      if (next === values) return null
      // `options: undefined`: serialize as typed, so a case-only rename isn't canonicalized back.
      const raw = serializeCustomPropertyValue(
        { ...def, options: undefined },
        def.type === 'multi-select' ? (next.length > 0 ? [...next] : null) : (next[0] ?? null)
      )
      return { updates: { [key]: raw }, fields: {} }
    })
  }

  /**
   * Shared loop of the option rewrites: snapshot the pages `plan` would write now, then plan
   * and write each one again from its record at that point (`null`: nothing to change).
   */
  private async rewriteEntitiesForOptionChange(
    plan: (entity: EntityRecord) => { updates: Block1Updates; fields: Partial<EntityRecord> } | null
  ): Promise<OptionRewriteResult> {
    const result: OptionRewriteResult = { updatedCount: 0, failedPages: [] }
    const names = [...this.store.getAllTasks(), ...this.store.getAllProjects()]
      .filter((e) => hasEntityPageName(e) && plan(e) !== null)
      .map((e) => e.originalName)
    if (names.length === 0) return result
    await this.runBulk(names, ENTITIES_UPDATED, async (pageName, epoch) => {
      // Re-read the record now: an earlier write or the user may have changed it meanwhile.
      const entity = this.store.getEntityByPageName(pageName)
      if (!entity) return
      const planned = plan(entity)
      if (!planned) return
      try {
        this.suppressOwnWriteEcho(entity.originalName)
        const nextBlock1 = await this.patchPageBlock1(entity, planned.updates, epoch)
        this.assertGraph(epoch)
        const live = this.liveRecord(entity)
        if (live) {
          this.store.upsertLocalEntity(
            { ...live, ...planned.fields, ...this.block1FieldsForStore(live, nextBlock1) } as EntityRecord,
            false
          )
        }
        result.updatedCount++
      } catch (err) {
        if (isGraphChangedError(err)) throw err
        console.error(`[logseq-advanced-task-manager] failed to update "${entity.originalName}":`, err)
        result.failedPages.push(entity.originalName)
      }
    })
    if (result.updatedCount > 0) this.store.notify()
    return result
  }

  public async applyStatusMigrations(
    entityType: EntityType,
    statusMap: ReadonlyMap<string, string>,
    opts: { categoryChangedLower?: ReadonlySet<string> } = {}
  ): Promise<{ updatedCount: number; failedPages: string[] }> {
    if (statusMap.size === 0) {
      return { updatedCount: 0, failedPages: [] }
    }

    const failedPages: string[] = []
    let updatedCount = 0
    const epoch = this.store.graphEpoch

    if (entityType === 'task') {
      // Snapshot targets upfront so status swaps (e.g. A -> B and B -> A) never double-update.
      const targets: Array<{ task: TaskRecord; oldLower: string; nextStatus: string }> = []
      for (const task of this.store.getAllTasks()) {
        if (parseEntityPageName(task.originalName)?.entityType !== 'task') continue
        const oldLower = task.status.trim().toLowerCase()
        const nextStatus = statusMap.get(oldLower)
        if (nextStatus && nextStatus !== task.status) {
          targets.push({ task, oldLower, nextStatus })
        }
      }

      for (const { task, oldLower, nextStatus } of targets) {
        try {
          this.suppressOwnWriteEcho(task.originalName)
          const nextBlock1 = await this.patchPageBlock1(task, { status: nextStatus }, epoch)
          this.assertGraph(epoch)
          const live = this.liveRecord(task)
          if (live) {
            this.store.upsertLocalEntity(
              { ...live, status: nextStatus, ...this.block1FieldsForStore(live, nextBlock1) },
              false
            )
          }
          if (live && opts.categoryChangedLower?.has(oldLower)) {
            this.assertGraph(epoch)
            const def = resolveStatusDefinition('task', nextStatus, this.store.settings)
            await this.todoSync.syncLinkedTodosForTask(live.originalName, def.category)
          }
          updatedCount++
        } catch (err) {
          if (isGraphChangedError(err)) throw err
          console.error(
            `[logseq-advanced-task-manager] failed to migrate task status on "${task.originalName}":`,
            err
          )
          failedPages.push(task.originalName)
        }
      }
    } else {
      const targets: Array<{ project: ProjectRecord; nextStatus: string }> = []
      for (const project of this.store.getAllProjects()) {
        if (parseEntityPageName(project.originalName)?.entityType !== 'project') continue
        const oldLower = project.status.trim().toLowerCase()
        const nextStatus = statusMap.get(oldLower)
        if (nextStatus && nextStatus !== project.status) {
          targets.push({ project, nextStatus })
        }
      }

      for (const { project, nextStatus } of targets) {
        try {
          this.suppressEditedTouch(project.originalName)
          const nextBlock1 = await this.patchPageBlock1(project, { status: nextStatus }, epoch)
          this.assertGraph(epoch)
          const live = this.liveRecord(project)
          if (live) {
            this.store.upsertLocalEntity(
              { ...live, status: nextStatus, ...this.block1FieldsForStore(live, nextBlock1) },
              false
            )
          }
          updatedCount++
        } catch (err) {
          if (isGraphChangedError(err)) throw err
          console.error(
            `[logseq-advanced-task-manager] failed to migrate project status on "${project.originalName}":`,
            err
          )
          failedPages.push(project.originalName)
        }
      }
    }

    if (updatedCount > 0) {
      this.store.notify()
    }

    return { updatedCount, failedPages }
  }

  private async writeInitialBlock1(
    pageUuid: string,
    block1Content: string,
    epoch: number
  ): Promise<void> {
    if (!block1Content) return
    const blocks = await logseq.Editor.getPageBlocksTree(pageUuid)
    this.assertGraph(epoch)
    if (blocks && blocks.length > 0) {
      const first = blocks[0]
      if (!first.content?.trim()) {
        await logseq.Editor.updateBlock(first.uuid, block1Content)
        return
      }
      await this.insertBlock1Above(pageUuid, first.uuid, block1Content, pageUuid, epoch)
      return
    }
    // Empty page: here `prependBlockInPage` does land first.
    await logseq.Editor.prependBlockInPage(pageUuid, block1Content)
  }

  /**
   * Appends one empty note block to a just-created entity page, below Block 1. Block 1 (the
   * properties block with its `latm` comment) is hidden on entity pages, so without it a new
   * page would show no editable bullet.
   */
  private async appendInitialBlankNoteBlock(pageUuid: string, epoch: number): Promise<void> {
    this.assertGraph(epoch)
    await logseq.Editor.appendBlockInPage(pageUuid, '')
  }

  /**
   * U-94: the uuid of the block where an entity page's description starts, for the
   * `Add description...` placeholder to open in the editor. Returns the first note block
   * (the block after a properties Block 1) when there is one; on a page holding only Block 1,
   * appends one blank note block first (blank, so it never stamps `edited::`; own-write
   * suppressed as well). The `## Comments` block is not a note: it is never returned, and the new
   * block goes above it. Never writes placeholder text. Throws when the page reads with no
   * blocks at all (a transient read while Logseq re-parses the file), rather than create a
   * block that would become Block 1.
   */
  public async ensureDescriptionBlock(entity: PageIdentity): Promise<string> {
    const epoch = this.store.graphEpoch
    const pageUuid = await this.resolveEntityPageUuid(entity, epoch)
    const tree = await logseq.Editor.getPageBlocksTree(pageUuid)
    this.assertGraph(epoch)
    const blocks = Array.isArray(tree) ? tree : []
    if (blocks.length === 0) throw new Error('The page is still loading. Try again.')
    const notes = (isPropertiesBlock(blocks[0].content ?? '') ? blocks.slice(1) : blocks).filter(
      (block) => !isCommentsContainerContent(block.content)
    )
    if (notes[0]?.uuid) return notes[0].uuid
    this.suppressEditedTouch(entity.originalName)
    const commentsAt = blocks.findIndex((block) => isCommentsContainerContent(block.content))
    const created =
      commentsAt === -1
        ? await logseq.Editor.appendBlockInPage(pageUuid, '')
        : await logseq.Editor.insertBlock(blocks[Math.max(commentsAt - 1, 0)].uuid, '', {
            sibling: true,
            before: commentsAt === 0,
            focus: false,
          })
    this.assertGraphAfterWrite(epoch)
    if (!created?.uuid) throw new Error('Could not add a description block.')
    return created.uuid
  }

  /** Inserts `blocks` (with children) as top-level notes right after a new page's Block 1. */
  private async insertBodyBlocks(pageUuid: string, blocks: IBatchBlock[], epoch: number): Promise<void> {
    this.assertGraph(epoch)
    const tree = await logseq.Editor.getPageBlocksTree(pageUuid)
    this.assertGraph(epoch)
    const block1 = tree?.[0]
    if (!block1?.uuid) throw new Error('New page has no Block 1 to insert notes after.')
    await logseq.Editor.insertBatchBlock(block1.uuid, blocks, { sibling: true })
  }

  // ---------- Comments (`model/comments.ts`) ----------

  /** Tail of each page's queued comment writes, by lower-cased page uuid. */
  private readonly commentLocks = new Map<string, Promise<void>>()
  /** `addComment` calls not settled yet, by page and body. */
  private readonly pendingCommentAdds = new Map<string, Promise<CommentRecord>>()

  /**
   * Adds a comment to the Task/Project page `pageName` (a pre-rename name works too) and resolves
   * it. Creates the page's `## Comments` container with the first comment. A second call with the
   * same body while the first is still running (a double submit) adds nothing and resolves the same
   * comment. Throws for a blank body.
   *
   * Like every comment write, it stamps the entity's `edited::` in a second write (Block 1), so
   * `Cmd+Z` undoes the stamp first, then the comment (then, for a first comment, the container).
   */
  public addComment(pageName: string, body: string): Promise<CommentRecord> {
    const text = normalizeCommentBody(body)
    if (!text) return Promise.reject(new Error('Comment cannot be empty.'))
    const entity = this.store.getLiveEntity(pageName)
    const key = `${entity ? this.block1PageKey(entity) : pageName}\n${text}`
    const pending = this.pendingCommentAdds.get(key)
    if (pending) return pending
    const run = this.withCommentPage(pageName, (live, pageUuid, epoch) =>
      this.addCommentLocked(live, pageUuid, text, epoch)
    ).finally(() => {
      if (this.pendingCommentAdds.get(key) === run) this.pendingCommentAdds.delete(key)
    })
    this.pendingCommentAdds.set(key, run)
    return run
  }

  private async addCommentLocked(
    entity: EntityRecord,
    pageUuid: string,
    body: string,
    epoch: number
  ): Promise<CommentRecord> {
    let blocks = await this.readTopLevelBlocks(pageUuid, epoch)
    let stamp: CommentStamp | null = null
    if (blocks.length === 0) {
      // Also what a deleted or still loading page reads as. Writing Block 1 first throws for those
      // and otherwise gives the page its properties block, which the comments go below.
      stamp = await this.stampCommentWrite(entity, epoch)
      blocks = await this.readTopLevelBlocks(pageUuid, epoch)
      if (blocks.length === 0) throw new Error('The page is still loading. Try again.')
    }

    // `focus: false` everywhere: Logseq otherwise opens the new block in its editor, taking the
    // caret from wherever the user is typing (`insertBatchBlock` always does, so it is not used).
    const containers = findCommentsContainers(blocks)
    const isNewContainer = containers.length === 0
    if (isNewContainer) {
      this.suppressCommentEcho(entity)
      const created = await logseq.Editor.insertBlock(
        blocks[blocks.length - 1].uuid,
        COMMENTS_CONTAINER_CONTENT,
        { sibling: true, before: false, focus: false }
      )
      // Not `assertGraphAfterWrite`: the comment itself isn't saved yet.
      this.assertGraph(epoch)
      if (!created?.uuid) throw new Error('Could not create the comments section.')
      containers.push({ uuid: created.uuid, children: [] })
    }
    // The last one, so the new comment ends the list `readComments` returns.
    const container = containers[containers.length - 1]

    const content = newCommentContent(
      body,
      formatTimestampWithSeconds(new Date(), this.store.dateFormat)
    )
    let commentUuid: string | undefined
    try {
      this.suppressCommentEcho(entity)
      const inserted = await logseq.Editor.insertBlock(container.uuid, content, {
        sibling: false,
        before: false,
        focus: false,
      })
      commentUuid = inserted?.uuid
      if (!commentUuid) throw new Error('Could not save the comment.')
    } catch (err) {
      this.assertGraph(epoch)
      // Never leave an empty section behind.
      if (isNewContainer) {
        this.suppressCommentEcho(entity)
        await logseq.Editor.removeBlock(container.uuid).catch((cleanupErr) => {
          console.warn('[logseq-advanced-task-manager] could not remove empty comments section:', cleanupErr)
        })
      }
      throw err
    }
    this.assertGraphAfterWrite(epoch)
    container.children.push({ uuid: commentUuid, content })
    await this.finishCommentWrite(entity, pageUuid, containers, epoch, stamp)
    return toCommentRecord(commentUuid, content)
  }

  /**
   * Replaces a comment's body and stamps its `edited::`; `created::`, `id::` and every other
   * property of the block are kept. A body that is already the comment's writes nothing. Throws
   * for a blank body and for a comment that is no longer on the page.
   */
  public async editComment(
    pageName: string,
    commentUuid: string,
    body: string
  ): Promise<CommentRecord> {
    const text = normalizeCommentBody(body)
    if (!text) throw new Error('Comment cannot be empty.')
    return this.withCommentPage(pageName, async (entity, pageUuid, epoch) => {
      const { containers, found } = await this.findComment(pageUuid, commentUuid, epoch)
      if (!found) throw new Error('This comment no longer exists.')
      const uuid = found.block.uuid ?? commentUuid
      const current = toCommentRecord(uuid, found.block.content)
      if (current.body === text) return current
      const content = editedCommentContent(
        found.block.content ?? '',
        text,
        formatTimestampWithSeconds(new Date(), this.store.dateFormat)
      )
      this.suppressCommentEcho(entity)
      await logseq.Editor.updateBlock(uuid, content)
      this.assertGraphAfterWrite(epoch)
      found.block.content = content
      await this.finishCommentWrite(entity, pageUuid, containers, epoch)
      return toCommentRecord(uuid, content)
    })
  }

  /**
   * Removes a comment (with any blocks nested in it by hand). The last one goes together with its
   * container, in one `removeBlock`. A comment that is already gone is not an error.
   */
  public deleteComment(pageName: string, commentUuid: string): Promise<void> {
    return this.withCommentPage(pageName, async (entity, pageUuid, epoch) => {
      const { containers, found } = await this.findComment(pageUuid, commentUuid, epoch)
      if (!found) return
      const { container, block } = found
      const isLast = container.children.length === 1
      this.suppressCommentEcho(entity)
      await logseq.Editor.removeBlock(isLast ? container.uuid : (block.uuid ?? commentUuid))
      this.assertGraphAfterWrite(epoch)
      container.children = container.children.filter((child) => child !== block)
      const left = containers.filter((c) => !isLast || c !== container)
      await this.finishCommentWrite(entity, pageUuid, left, epoch)
    })
  }

  /**
   * Moves the comments in `sources`, containers of a duplicate page about to be deleted, into the
   * comments of `entity` (`moveCommentsToPage`: same block uuids and timestamps, one container).
   * Leaves `edited::` to the rename that follows. `epoch`: the graph the merge was started in.
   */
  public mergeComments(
    entity: EntityRecord,
    sources: ReadonlyArray<CommentsContainer>,
    epoch: number = this.store.graphEpoch
  ): Promise<void> {
    const merge = async (live: EntityRecord, pageUuid: string): Promise<void> => {
      const container = await moveCommentsToPage(pageUuid, sources, {
        assertCurrent: () => {
          this.assertGraph(epoch)
          this.suppressCommentEcho(live)
        },
        dateFormat: this.store.dateFormat,
      })
      this.assertGraphAfterWrite(epoch)
      if (!container) return
      this.store.setLocalComments(pageUuid, [container])
      const latest = this.liveRecord(live)
      if (latest) this.store.upsertLocalEntity({ ...latest, ...summarizeComments([container]) })
    }
    // By uuid: the duplicate has the same ticket ID, so the name alone could find that page.
    return this.withCommentPage(entity.originalName, merge, { expectedUuid: entity.uuid, epoch })
  }

  /**
   * Runs a comment write of `pageName`'s entity after every earlier one of the same page, so two
   * writes never both create a container or work from an outdated tree. Waits for a rename in
   * flight first (renames never wait for comments), and hands `fn` the record as it is named by
   * then. `fn` may take the page's `withBlock1WriteLock`; nothing holding that may call this.
   *
   * With `expectedUuid` only that page is written to (see `renameEntity`). `epoch` is the graph a
   * larger operation started in.
   */
  private async withCommentPage<T>(
    pageName: string,
    fn: (entity: EntityRecord, pageUuid: string, epoch: number) => Promise<T>,
    opts: { expectedUuid?: string; epoch?: number } = {}
  ): Promise<T> {
    const epoch = opts.epoch ?? this.store.graphEpoch
    this.assertGraph(epoch)
    const initial = opts.expectedUuid
      ? this.store.getEntityByUuid(opts.expectedUuid)
      : this.store.getLiveEntity(pageName)
    if (!initial) throw new Error(`Entity "${pageName}" not found.`)
    const pageUuid = await this.resolveEntityPageUuid(initial, epoch)
    return this.runSerialized(this.commentLocks, this.store.pageLockKey(pageUuid), async () => {
      if (this.isRenaming(initial.ticketId)) await this.whenRenameSettled(initial.ticketId)
      this.assertGraph(epoch)
      const entity = this.liveRecord(initial)
      if (!entity) throw new Error(`Page "${initial.originalName}" no longer exists.`)
      return fn(entity, pageUuid, epoch)
    })
  }

  /**
   * Keeps `DbChangeProcessor` from handling a comment write as the user's own edit. Call it right
   * before each write, not once per operation: the window is short, and the page may have been
   * renamed while the operation waited.
   */
  private suppressCommentEcho(entity: EntityRecord): void {
    this.suppressOwnWriteEcho((this.liveRecord(entity) ?? entity).originalName)
  }

  private async readTopLevelBlocks(pageUuid: string, epoch: number): Promise<BlockEntity[]> {
    const tree = await logseq.Editor.getPageBlocksTree(pageUuid)
    this.assertGraph(epoch)
    return Array.isArray(tree) ? tree : []
  }

  /**
   * A page's comments containers as on disk, and the comment `uuid` in them. `null`: it was deleted
   * elsewhere, and the store now shows what is on the page.
   */
  private async findComment(
    pageUuid: string,
    uuid: string,
    epoch: number
  ): Promise<{
    containers: CommentsContainer[]
    found: { container: CommentsContainer; block: CommentBlockNode } | null
  }> {
    const readAt = this.store.beginCommentsRead()
    const blocks = await this.readTopLevelBlocks(pageUuid, epoch)
    // Not "gone": Logseq can briefly report no blocks while it re-reads the page's file.
    if (blocks.length === 0) throw new Error('The page is still loading. Try again.')
    const containers = findCommentsContainers(blocks)
    for (const container of containers) {
      const block = container.children.find((child) => sameUuid(child.uuid, uuid))
      if (block) return { containers, found: { container, block } }
    }
    this.store.applyReadComments(pageUuid, containers, readAt)
    return { containers, found: null }
  }

  /**
   * After a comment write landed: stamps the entity's `edited::` and puts the page's comments, as
   * the write left them (`containers`), and their count in the store, with one notification. The
   * comment itself is saved by now, so a failing stamp is only logged: reporting it would make the
   * user submit the comment again. `stamp`: Block 1 was already stamped for this write.
   */
  private async finishCommentWrite(
    entity: EntityRecord,
    pageUuid: string,
    containers: CommentsContainer[],
    epoch: number,
    stamp: CommentStamp | null = null
  ): Promise<void> {
    // The write's `DB.onChanged` can arrive after a slow write: keep the window open.
    this.suppressCommentEcho(entity)
    try {
      stamp ??= await this.stampCommentWrite(entity, epoch)
    } catch (err) {
      this.assertGraphAfterWrite(epoch)
      console.error(
        `[logseq-advanced-task-manager] could not stamp edited:: of "${entity.originalName}" after a comment change:`,
        err
      )
    }
    this.assertGraphAfterWrite(epoch)

    this.store.setLocalComments(pageUuid, containers)
    const live = this.liveRecord(entity)
    if (!live) return
    this.store.upsertLocalEntity({
      ...live,
      ...summarizeComments(containers),
      ...(stamp ? { editedAt: stamp.at, ...this.block1FieldsForStore(live, stamp.block1) } : {}),
    })
  }

  private async stampCommentWrite(entity: EntityRecord, epoch: number): Promise<CommentStamp> {
    const at = this.formatNowTimestamp()
    // Evaluated right before the write, which may have waited for others of the same Block 1.
    const updates = () => {
      this.suppressCommentEcho(entity)
      return { edited: at }
    }
    return { at, block1: await this.patchPageBlock1(entity, updates, epoch) }
  }

  /**
   * Reads an entity page's live block tree and serializes it as Markdown (U-99).
   */
  async exportEntityMarkdown(
    entity: EntityRecord,
    opts: EntityMarkdownOptions = {}
  ): Promise<string> {
    const epoch = this.store.graphEpoch
    const pageUuid = await this.resolveEntityPageUuid(entity, epoch)
    const tree = await logseq.Editor.getPageBlocksTree(pageUuid)
    this.assertGraph(epoch)
    const blocks = Array.isArray(tree) ? tree : []
    return formatEntityPageMarkdown(entity.originalName, blocks, opts)
  }

  /**
   * Reads an entity page for Clone (F1.8): Block 1's raw properties, and its note blocks
   * (everything below Block 1) as an `insertBatchBlock` batch. `id::` lines are dropped so the copies get fresh UUIDs (two
   * blocks with one UUID corrupt the graph); `((refs))` keep pointing at the original blocks.
   * Comments are left out: they are the original's discussion, not part of its notes.
   */
  private async readPageForCopy(
    entity: EntityRecord,
    epoch: number
  ): Promise<{ properties: Record<string, string>; bodyBlocks: IBatchBlock[] }> {
    const pageUuid = await this.resolveEntityPageUuid(entity, epoch)
    const tree = await logseq.Editor.getPageBlocksTree(pageUuid)
    this.assertGraph(epoch)
    const blocks = Array.isArray(tree) ? [...tree] : []
    // Block 1 as read now (the cached copy may predate a hand edit); its `latm` comment is
    // not a property line, so order and history are never copied.
    let block1Content = entity.rawBlock1Content ?? ''
    if (blocks.length > 0 && isPropertiesBlock(blocks[0].content ?? '')) {
      block1Content = blocks.shift()?.content ?? ''
    }
    const properties = parseRawProperties(block1Content)
    const toBatch = (b: BlockEntity): IBatchBlock => {
      const children = (b.children ?? []).filter(
        (c): c is BlockEntity => typeof c === 'object' && c !== null && 'content' in c
      )
      return {
        content: stripBlockIdLines(b.content ?? ''),
        ...(children.length > 0 ? { children: children.map(toBatch) } : {}),
      }
    }
    const batch = blocks.filter((b) => !isCommentsContainerContent(b.content)).map(toBatch)
    // A page holding only the blank starter note copies as a fresh blank note.
    const blankOnly = batch.length === 1 && !batch[0].content.trim() && !batch[0].children
    return { properties, bodyBlocks: blankOnly ? [] : batch }
  }

  /**
   * The uuid an existing entity's page has now: the cached one, or the one Logseq gave the page
   * when it re-indexed it (`findCurrentPageUuid`), or without a cached one a lookup by name. Throws
   * when the page is gone; callers must never fall back to the page name, since Logseq's
   * name-addressed append/prepend APIs would silently create a new page.
   */
  private async resolveEntityPageUuid(entity: PageIdentity, epoch: number): Promise<string> {
    let uuid: string | null | undefined
    if (entity.uuid) {
      uuid = await this.findCurrentPageUuid(entity, entity.uuid, epoch)
    } else {
      uuid = (await logseq.Editor.getPage(entity.originalName))?.uuid
      this.assertGraph(epoch)
    }
    if (!uuid) throw new Error(`Page "${entity.originalName}" no longer exists.`)
    return uuid
  }

  /**
   * T-21294: `uuid` while Logseq still knows the page by it, else the page's new uuid when Logseq
   * re-indexed it (`findReindexedPage`; the store then follows, so the record and open views stay
   * usable), else `null`: the page was deleted, and must never be written to or created again.
   */
  private async findCurrentPageUuid(
    entity: Pick<PageIdentity, 'originalName'>,
    uuid: string,
    epoch: number
  ): Promise<string | null> {
    const known = await logseq.Editor.getPage(uuid)
    this.assertGraph(epoch)
    if (known) return uuid
    const page = await findReindexedPage(uuid, entity.originalName)
    this.assertGraph(epoch)
    if (!page) return null
    // Re-indexed means changed on disk: read the rest too. Held back while a local write is
    // unconfirmed (e.g. this one's optimistic value), so the uuid is then taken over by itself.
    await this.store.refreshPages([entity.originalName])
    this.assertGraph(epoch)
    this.store.adoptPageUuid(entity.originalName, page.uuid)
    return page.uuid
  }

  /** `entity` with the uuid its page has now (`resolveEntityPageUuid`), as cached now. */
  private async withCurrentPage(entity: EntityRecord, epoch: number): Promise<EntityRecord> {
    const uuid = await this.resolveEntityPageUuid(entity, epoch)
    if (sameUuid(uuid, entity.uuid)) return entity
    return this.liveRecord(entity) ?? { ...entity, uuid }
  }

  /**
   * Non-destructively patches an existing entity's Block 1 properties (see AGENTS.md:
   * prose Block 1 is pushed down by prepending a properties block) and returns the new
   * Block 1 content. Addresses the page only by uuid and re-checks the graph before every write.
   *
   * `meta` computes Block 1's next `latm` metadata from what is on disk, written in the SAME
   * `updateBlock` (B2.6); without it the existing comment is kept as is. Either way the comment
   * is re-emitted as Block 1's last line (`patchPropertiesContent`).
   *
   * `fillMissingOf` (property edits; the same entity) adds a missing `created::` and `status::` in
   * that same write.
   */
  private async patchPageBlock1(
    entity: PageIdentity,
    updates: Block1Updates,
    epoch: number,
    opts?: {
      meta?: Block1MetaUpdate
      renameKeys?: ReadonlyMap<string, string>
      fillMissingOf?: EntityRecord
    }
  ): Promise<string>
  /**
   * With `onlyExistingPropertiesBlock`, writes nothing and resolves `null` unless Block 1 is
   * already a properties block (background `edited::` stamps never create or replace Block 1).
   */
  private async patchPageBlock1(
    entity: PageIdentity,
    updates: Block1Updates,
    epoch: number,
    opts: { onlyExistingPropertiesBlock: true; meta?: Block1MetaUpdate }
  ): Promise<string | null>
  private async patchPageBlock1(
    entity: PageIdentity,
    updates: Block1Updates,
    epoch: number,
    opts: {
      onlyExistingPropertiesBlock?: boolean
      meta?: Block1MetaUpdate
      renameKeys?: ReadonlyMap<string, string>
      fillMissingOf?: EntityRecord
    } = {}
  ): Promise<string | null> {
    this.assertGraph(epoch)
    const pageUuid = entity.uuid ?? (await this.resolveEntityPageUuid(entity, epoch))
    return this.withBlock1WriteLock(pageUuid, async () => {
      // Under the lock, so edits of one page still land in the order they were made.
      const next = opts.fillMissingOf
        ? await this.withMissingProperties(opts.fillMissingOf, updates, epoch)
        : updates
      return this.patchPageBlock1Locked(pageUuid, entity, next, epoch, opts)
    })
  }

  /**
   * `updates` plus what Block 1 lacks: a `created::` from the page's file (`UNKNOWN` when that
   * can't be determined, never the current time) and the default `status::`, which is not a status
   * change. Values already in Block 1 always win.
   */
  private async withMissingProperties(
    entity: EntityRecord,
    updates: Block1Updates,
    epoch: number
  ): Promise<Block1Updates> {
    // As it is now: an edit queued before this one may have filled it in.
    let created: string | null = null
    if (!hasStoredCreated(this.liveRecord(entity) ?? entity)) {
      created = this.formatFileTime((await readPageFileTimes(entity.lowerName)).created)
      this.assertGraph(epoch)
      // Reading the time can take a while: keep the page's own-write windows open.
      this.suppressOwnWriteEcho(entity.originalName)
    }
    return (raw) => ({
      ...(created && !raw.created ? { created } : {}),
      ...(raw.status ? {} : { status: getDefaultStatusName(entity.entityType, this.store.settings) }),
      ...(typeof updates === 'function' ? updates(raw) : updates),
    })
  }

  /** A file time as a `created::` / `edited::` value. */
  private formatFileTime(ms: number | null): string {
    return ms === null ? UNKNOWN_TIMESTAMP : formatTimestamp(new Date(ms), this.store.dateFormat)
  }

  /**
   * Inner read-modify-write of `patchPageBlock1`. Callers MUST hold `withBlock1WriteLock(pageUuid)`
   * so no two Block 1 writes for the same page interleave.
   *
   * With `missingBlockProperties`, a page without a properties block gets one with these properties
   * (instead of `updates`), unless its file shows it does have properties that Logseq's block tree
   * is briefly missing.
   */
  private async patchPageBlock1Locked(
    pageUuid: string,
    entity: PageIdentity,
    updates: Block1Updates,
    epoch: number,
    opts: {
      onlyExistingPropertiesBlock?: boolean
      missingBlockProperties?: Record<string, string>
      meta?: Block1MetaUpdate
      renameKeys?: ReadonlyMap<string, string>
    } = {}
  ): Promise<string | null> {
    this.assertGraph(epoch)
    const blocks = await logseq.Editor.getPageBlocksTree(pageUuid)
    this.assertGraph(epoch)

    const first = blocks?.[0]
    const firstContent = first?.content ?? ''
    if (!first) {
      // Also what an outdated uuid reads as, after Logseq re-indexed the page (T-21294).
      const current = await this.findCurrentPageUuid(entity, pageUuid, epoch)
      if (current && !sameUuid(current, pageUuid)) {
        return this.patchPageBlock1Locked(current, entity, updates, epoch, opts)
      }
    }
    if (opts.onlyExistingPropertiesBlock && !isPropertiesBlock(firstContent)) return null

    const regenerate = opts.missingBlockProperties !== undefined && !isPropertiesBlock(firstContent)
    if (regenerate) updates = opts.missingBlockProperties ?? {}

    // Regenerating also checks a prose first block: with Block 1 missing from the tree, the first
    // block is the user's first note.
    if (!first || !firstContent.trim() || regenerate) {
      // An empty tree is also what an unknown uuid returns (e.g. the page was deleted, or
      // Logseq already switched graphs), and while Logseq OG re-parses a page file (e.g. after
      // an app reload, Cmd+R) its tree can briefly read as empty or with a blank Block 1 even
      // though the page still has its properties. Writing then would replace Block 1 with
      // only `updates`, wiping every other property: confirm the page exists and has no
      // page-level properties first.
      const page = await logseq.Editor.getPage(pageUuid)
      this.assertGraph(epoch)
      if (!page) {
        throw new Error(`Page "${entity.originalName}" no longer exists.`)
      }
      if (
        hasPageProperties(page.properties) &&
        !(regenerate && (await this.pageFileLacksProperties(entity)))
      ) {
        throw new Error(
          `Block 1 of "${entity.originalName}" could not be read; its properties were left unchanged. Try again in a moment.`
        )
      }
      this.assertGraph(epoch)
    }

    const nextMeta = (content: string): Block1Meta | undefined =>
      opts.meta ? opts.meta(parseBlock1Meta(content)) : undefined
    const nextUpdates = (content: string) =>
      typeof updates === 'function' ? updates(parseRawProperties(content)) : updates

    if (!first) {
      const next = patchPropertiesContent('', nextUpdates(''), nextMeta(''))
      if (next) {
        await logseq.Editor.prependBlockInPage(pageUuid, next)
      }
      return next
    }

    if (!firstContent.trim() || isPropertiesBlock(firstContent)) {
      const next = patchPropertiesContent(
        firstContent,
        nextUpdates(firstContent),
        nextMeta(firstContent),
        opts.renameKeys
      )
      if (next === firstContent) return next
      await logseq.Editor.updateBlock(first.uuid, next)
      return next
    }

    // First block holds user-authored prose (manually created Task/Project page):
    // prepend a dedicated properties Block 1 above it so zero user text is lost.
    const next = patchPropertiesContent('', nextUpdates(''), nextMeta(''))
    if (next) await this.insertBlock1Above(pageUuid, first.uuid, next, entity.originalName, epoch)
    return next
  }

  /**
   * Whether the page's file is known to start without properties. Logseq OG keeps a page's old
   * `page.properties` when they are removed from its file outside Logseq, so those alone don't
   * prove that the page still has a properties block.
   */
  private async pageFileLacksProperties(entity: PageIdentity): Promise<boolean> {
    const content = await readPageFileContent(entity.originalName.trim().toLowerCase())
    if (content === null) return false
    const firstLine = content.split(/\r?\n/).find((line) => line.trim() !== '') ?? ''
    return !isPropertyLine(firstLine.replace(/^\s*-\s+/, ''))
  }

  /**
   * Inserts `content` as the page's new first block, above `firstUuid` (the current first block).
   * Not `prependBlockInPage(pageUuid)`: Logseq OG treats a uuid argument as a block and appends
   * the new block as the page's LAST child, below existing notes (it only lands first on an empty
   * page). Inserts before the first block instead, then moves it up if it didn't land first.
   */
  private async insertBlock1Above(
    pageUuid: string,
    firstUuid: string,
    content: string,
    pageName: string,
    epoch: number
  ): Promise<void> {
    const inserted = await logseq.Editor.insertBlock(firstUuid, content, { before: true, sibling: true })
    this.assertGraph(epoch)
    if (!inserted?.uuid) throw new Error(`Block 1 of "${pageName}" could not be written.`)
    const after = await logseq.Editor.getPageBlocksTree(pageUuid)
    this.assertGraph(epoch)
    if (after?.[0]?.uuid !== inserted.uuid) {
      await logseq.Editor.moveBlock(inserted.uuid, firstUuid, { before: true, children: false })
      this.assertGraph(epoch)
    }
  }

  /**
   * Stamp `edited::` after a user edit made directly in the page Markdown.
   * When `previousStatus` differs from the current status (the user hand-edited
   * `status::`), also stamp `status-changed::` and record the transition, in the same Block 1
   * write as the stamp (B2.6). Never called for undo/redo transactions (`DbChangeProcessor`).
   * U-7: skipped when the page's meaningful content (`meaningfulContentSignature`, as last read
   * by `store.refreshPages`) still matches what the current stamp accounts for, i.e. the edit
   * only added or removed blank content; a page with no known baseline is stamped.
   */
  public async touchEditedTimeIfNeeded(
    pageName: string,
    opts: { previousStatus?: string | null } = {}
  ): Promise<boolean> {
    if (!this.store.hasHydratedGraph) return false
    if (this.isEditedTouchSuppressed(pageName)) return false
    const existing = this.store.getEntityByPageName(pageName)
    if (!existing) return false

    const nowTs = this.formatNowTimestamp()
    const previousStatus = opts.previousStatus ?? null
    const stampStatus = previousStatus !== null && previousStatus !== existing.status
    // U-7: an edit that only added/removed blank content (an empty newline or block) keeps
    // the existing `edited::` stamp. A status change always stamps.
    if (!stampStatus && !this.store.hasMeaningfulContentChange(existing.lowerName)) return false
    if (existing.editedAt === nowTs && !stampStatus) {
      // Already stamped this minute: the stamp covers this content too.
      this.store.acceptContentSignature(existing.lowerName)
      return false
    }

    const updates: Record<string, string | null> = { edited: nowTs }
    if (stampStatus) updates['status-changed'] = nowTs

    this.suppressOwnWriteEcho(existing.originalName)
    const epoch = this.store.graphEpoch
    let nextBlock1: string | null
    try {
      // Only ever patch a Block 1 that already holds properties: a DB change can arrive while
      // Block 1 reads as blank or missing (Logseq re-parsing the file after an app reload),
      // and stamping then would replace every property with a lone `edited::`.
      nextBlock1 = await this.patchPageBlock1(existing, updates, epoch, {
        onlyExistingPropertiesBlock: true,
        meta: stampStatus
          ? appendTransitionMeta({ at: nowTs, from: previousStatus, to: existing.status })
          : undefined,
      })
      this.assertGraph(epoch)
    } catch (err) {
      // Background housekeeping: a graph switch just drops the stamp.
      if (isGraphChangedError(err)) return false
      throw err
    }
    if (nextBlock1 === null) return false
    this.store.acceptContentSignature(existing.lowerName)
    // Stamp onto the record as it is now: a UI edit (e.g. a status change) that landed while
    // the patch was awaited is newer than `existing` and must not be reverted. Its Block 1 is
    // then newer than `nextBlock1` too, so only the timestamps are taken from this stamp.
    const current = this.liveRecord(existing)
    if (!current) return true
    this.store.upsertLocalEntity({
      ...current,
      editedAt: nowTs,
      ...(stampStatus ? { statusChangedAt: nowTs } : {}),
      ...(current === existing ? this.block1FieldsForStore(current, nextBlock1) : {}),
    })
    return true
  }

  /**
   * Merges `entries` (e.g. a duplicate page's history, `ReconcileManager`) into `entity`'s
   * Block 1 history with one `updateBlock`, without stamping `edited::`.
   */
  public async mergeStatusHistoryIntoBlock1(
    entity: EntityRecord,
    entries: ReadonlyArray<StatusTransition>,
    epoch: number = this.store.graphEpoch
  ): Promise<void> {
    if (entries.length === 0) return
    this.suppressEditedTouch(entity.originalName)
    const nextBlock1 = await this.patchPageBlock1(entity, {}, epoch, {
      onlyExistingPropertiesBlock: true,
      meta: (current) => ({
        ...current,
        // Canonical's own entries first, then the duplicate's extras (as before B2.6).
        history: mergeStatusHistoryEntries([current.history, entries]),
      }),
    })
    this.assertGraphAfterWrite(epoch)
    if (nextBlock1 === null) return
    const latest = this.liveRecord(entity)
    if (latest) this.store.upsertLocalEntity({ ...latest, ...this.block1FieldsForStore(latest, nextBlock1) })
  }

  /**
   * One Block 1 write re-pointing `linkKey::` (`project` / `parent-task`, single link) and the
   * `nodeKeys` Page link properties from `oldPageName` to `newPageName`. Resolves Block 1's content
   * after the repair (`written: false` when nothing needed changing, e.g. Logseq OG's
   * `renamePage` already rewrote it) and its uuid, or `null` when there is no properties block.
   */
  private async repairBlock1Links(
    pageName: string,
    linkKey: string | null,
    nodeKeys: readonly string[],
    oldPageName: string,
    newPageName: string,
    epoch: number
  ): Promise<{ content: string; written: boolean; uuid: string } | null> {
    const blocks = await logseq.Editor.getPageBlocksTree(pageName)
    this.assertGraph(epoch)
    const first = blocks?.[0]
    if (!first || typeof first.content !== 'string' || !isPropertiesBlock(first.content)) {
      return null
    }
    let content = first.content
    if (linkKey) content = replacePropertyLinkTarget(content, linkKey, oldPageName, newPageName).content
    for (const key of nodeKeys) {
      content = replacePageLinkListTarget(content, key, oldPageName, newPageName).content
    }
    if (content === first.content) return { content, written: false, uuid: first.uuid }
    this.suppressOwnWriteEcho(pageName)
    await logseq.Editor.updateBlock(first.uuid, content)
    return { content, written: true, uuid: first.uuid }
  }
}

const TASKS_UPDATED = { one: 'task', many: 'tasks', verb: 'updated' }
const TASKS_DELETED = { one: 'task', many: 'tasks', verb: 'deleted' }
const PROJECTS_UPDATED = { one: 'project', many: 'projects', verb: 'updated' }
const PROJECTS_DELETED = { one: 'project', many: 'projects', verb: 'deleted' }
const ENTITIES_UPDATED = { one: 'task or project', many: 'tasks and projects', verb: 'updated' }
/** Keys never copied from `extraProperties`: plugin-managed fields, identity and per-page keys. */
const NON_DUPLICABLE_PROPERTY_KEYS: ReadonlySet<string> = new Set([
  ...BUILT_IN_ENTITY_PROPERTY_KEYS,
  'task-type',
  'task-id',
  'title',
  'id',
  // An alias names exactly one page; a second page with it would steal or break its links.
  'alias',
])

function pickDuplicableProperties(props: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(props)) {
    if (!NON_DUPLICABLE_PROPERTY_KEYS.has(key.trim().toLowerCase()) && value.trim()) out[key] = value
  }
  return out
}

function stripBlockIdLines(content: string): string {
  return content
    .split(/\r?\n/)
    .filter((line) => !/^\s*id::/i.test(line))
    .join('\n')
}

const TASKS_CLONED = { one: 'task', many: 'tasks', verb: 'cloned' }
const PROJECTS_CLONED = { one: 'project', many: 'projects', verb: 'cloned' }

/** Title of a clone (U-19): `Clone of <original title>`. */
export function cloneTitle(title: string): string {
  return `Clone of ${title}`
}

/** Adds `add` (case-insensitively unique) and removes `removeLower` from a label list. */
function modifyLabels(labels: string[], add?: string, removeLower?: string): string[] {
  let next = [...labels]
  if (add && !next.some((l) => l.toLowerCase() === add.toLowerCase())) {
    next.push(add)
  }
  if (removeLower) {
    next = next.filter((l) => l.toLowerCase() !== removeLower)
  }
  return next
}
