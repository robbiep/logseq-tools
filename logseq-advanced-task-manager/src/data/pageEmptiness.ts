import type { PageEntity } from '@logseq/libs/dist/LSPlugin'
import { type BlockLike, isPageBlocksEmpty } from '../model/reconcile'

/**
 * The page name is embedded as an escaped EDN string literal (JSON string escapes are valid EDN)
 * rather than passed as a `:in` input, so the query does not depend on how the host parses
 * string inputs.
 */
function pageUuidQuery(lowerName: string): string {
  return `
[:find ?uuid-str
 :where
 [?p :block/name ${JSON.stringify(lowerName)}]
 [?p :block/uuid ?uuid]
 [(str ?uuid) ?uuid-str]]
`
}

/** Every page entity named `lowerName`, as `(str ?p)`; finds pages that have no `:block/uuid`. */
function pageExistsQuery(lowerName: string): string {
  return `
[:find ?id-str
 :where
 [?p :block/name ${JSON.stringify(lowerName)}]
 [(str ?p) ?id-str]]
`
}

function pageContentQuery(lowerName: string): string {
  return `
[:find ?content
 :where
 [?p :block/name ${JSON.stringify(lowerName)}]
 [?b :block/page ?p]
 [?b :block/content ?content]]
`
}

/** Any `:block/file` linked to the page: a page backed by a `.md` file on disk. */
function pageFileQuery(lowerName: string): string {
  return `
[:find ?f
 :where
 [?p :block/name ${JSON.stringify(lowerName)}]
 [?p :block/file ?f]]
`
}

/** Every block entity on the page (as `(str ?b)`), whether or not it has `:block/content`. */
function pageBlockEntitiesQuery(lowerName: string): string {
  return `
[:find ?b-str
 :where
 [?p :block/name ${JSON.stringify(lowerName)}]
 [?b :block/page ?p]
 [(str ?b) ?b-str]]
`
}

/**
 * Whether a Logseq page entity still reports page-level properties (`page.properties`, which
 * Logseq OG derives from the parsed Block 1). Used to tell a transiently unreadable Block 1 from
 * a page that really has none.
 */
export function hasPageProperties(properties: unknown): boolean {
  if (!properties || typeof properties !== 'object') return false
  return Object.values(properties as Record<string, unknown>).some((value) =>
    Array.isArray(value) ? value.length > 0 : value !== null && value !== undefined && value !== ''
  )
}

const LOG_PREFIX = '[logseq-advanced-task-manager]'

function rowStrings(rows: unknown): string[] | null {
  if (!Array.isArray(rows)) return null
  const out: string[] = []
  for (const row of rows) {
    const value: unknown = Array.isArray(row) ? row[0] : row
    if (typeof value !== 'string') return null
    out.push(value)
  }
  return out
}

/**
 * Fail-safe emptiness check to run before any destructive `deletePage` of a page believed to be
 * an empty stub. Resolves `true` only when the page is confirmed to hold no non-whitespace block
 * content; any doubt resolves `false` so the caller keeps the page.
 *
 * - A page whose entity still reports page-level properties (`getPage(...).properties`) is never
 *   empty: while Logseq OG re-parses a file (Cmd+R reload, file sync, initial indexing) its block
 *   tree can transiently read as missing or blank although the page still has its Block 1.
 * - `getPageBlocksTree` throwing (or returning a non-array) is treated as unknown, never as empty.
 * - `getPageBlocksTree` returning `null`/`undefined` (a virtual stub with no `.md` file yet, or a
 *   page Logseq has not loaded) is confirmed empty only by Datalog: same `:block/uuid` identity
 *   check as below, the page must have no `:block/file` (a file-backed page whose blocks are not
 *   parsed yet would otherwise look empty, and deleting it removes the `.md` file), and it must
 *   have zero `:block/page` block entities (not merely blank ones).
 * - A tree with any non-blank block (at any depth) is not empty.
 * - An empty or all-blank tree may be stale, so it is cross-checked with Datalog: the page must
 *   resolve by `:block/name` (`pageLowerName`) to the same `:block/uuid` (`pageUuid`), and none of
 *   its `:block/page` blocks may have non-whitespace `:block/content`. A failing, unavailable, or
 *   malformed query, or an identity mismatch, resolves `false`.
 * - A page Logseq returned without a uuid (`pageUuid` empty) is addressed by name instead: its
 *   name must resolve to exactly one page entity that still has no `:block/uuid`.
 */
export async function isPageConfirmedEmpty(
  pageUuid: string | null | undefined,
  pageLowerName: string
): Promise<boolean> {
  const name = pageLowerName.trim().toLowerCase()
  if (!name) return false

  try {
    const page = await logseq.Editor.getPage(pageUuid || name)
    if (hasPageProperties(page?.properties)) return false
  } catch (err) {
    console.warn(`${LOG_PREFIX} getPage failed; keeping page "${name}":`, err)
    return false
  }

  let blocks: unknown
  try {
    // Never `getPageBlocksTree(undefined)`: Logseq throws `Expected string, got: nil`.
    blocks = await logseq.Editor.getPageBlocksTree(pageUuid || name)
  } catch (err) {
    console.warn(`${LOG_PREFIX} getPageBlocksTree failed; keeping page "${name}":`, err)
    return false
  }
  const treeMissing = blocks == null
  if (!treeMissing && (!Array.isArray(blocks) || !isPageBlocksEmpty(blocks as BlockLike[]))) {
    return false
  }

  try {
    const uuids = rowStrings(await logseq.DB.datascriptQuery(pageUuidQuery(name)))
    if (!uuids) return false
    if (pageUuid) {
      if (uuids.length !== 1 || uuids[0].toLowerCase() !== pageUuid.toLowerCase()) return false
    } else {
      const ids = rowStrings(await logseq.DB.datascriptQuery(pageExistsQuery(name)))
      if (uuids.length !== 0 || !ids || ids.length !== 1) return false
    }
    if (treeMissing) {
      const files = await logseq.DB.datascriptQuery(pageFileQuery(name))
      if (!Array.isArray(files) || files.length !== 0) return false
      const entities = rowStrings(await logseq.DB.datascriptQuery(pageBlockEntitiesQuery(name)))
      if (!entities || entities.length !== 0) return false
    }
    const contents = rowStrings(await logseq.DB.datascriptQuery(pageContentQuery(name)))
    if (!contents) return false
    return treeMissing
      ? contents.length === 0
      : contents.every((content) => content.trim().length === 0)
  } catch (err) {
    console.warn(`${LOG_PREFIX} emptiness query failed; keeping page "${name}":`, err)
    return false
  }
}

/**
 * T-21294: why the page at a cached entity's name reads as empty under a new uuid. `link-stub`: the
 * entity's page was deleted and Logseq made an empty one, without a file, for a remaining link.
 * `emptied-file`: its file is still there with nothing in it. `null`: unknown, e.g. the page is
 * still being indexed (`isPageConfirmedEmpty` could not confirm it).
 */
export async function readEmptyPageCause(
  pageUuid: string,
  pageLowerName: string
): Promise<'link-stub' | 'emptied-file' | null> {
  if (!(await isPageConfirmedEmpty(pageUuid, pageLowerName))) return null
  try {
    const files = await logseq.DB.datascriptQuery(pageFileQuery(pageLowerName))
    if (!Array.isArray(files)) return null
    return files.length === 0 ? 'link-stub' : 'emptied-file'
  } catch (err) {
    console.warn(`${LOG_PREFIX} page file query failed for "${pageLowerName}":`, err)
    return null
  }
}

/**
 * T-21294: the page now at `pageName` when it is the page formerly known by `uuid`, under the new
 * uuid Logseq OG gave it while re-parsing a file from disk; else `null`.
 *
 * Only when Logseq no longer knows `uuid` at all (a renamed page keeps its uuid), and only when the
 * page at the name holds content: after a delete, Logseq creates an empty page there for any
 * remaining link, which must not be taken for the deleted one.
 */
export async function findReindexedPage(
  uuid: string,
  pageName: string
): Promise<PageEntity | null> {
  if (await logseq.Editor.getPage(uuid)) return null
  const page = await logseq.Editor.getPage(pageName)
  if (!page?.uuid) return null
  if (hasPageProperties(page.properties)) return page
  const blocks = (await logseq.Editor.getPageBlocksTree(page.uuid)) as BlockLike[] | null
  return Array.isArray(blocks) && !isPageBlocksEmpty(blocks) ? page : null
}
