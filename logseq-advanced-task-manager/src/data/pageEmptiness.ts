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
 * - `getPageBlocksTree` throwing (or returning a non-array) is treated as unknown, never as empty.
 * - `getPageBlocksTree` returning `null`/`undefined` (a virtual stub with no `.md` file yet, or a
 *   page Logseq has not loaded) is confirmed empty only by Datalog: same `:block/uuid` identity
 *   check as below, and the page must have zero `:block/page` blocks (not merely blank ones).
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
