import { logseqLinkTargets } from '../model/naming'

/**
 * Datalog clause binding `?p` to the pages Logseq OG indexes a `[[pageName]]` link under
 * (`logseqLinkTargets`: brackets in a name can make it index the link under a shorter one). Rows
 * can include links to another page, so callers check each block's content for the link itself.
 *
 * Names are embedded as EDN string literals (JSON escapes are valid EDN): Logseq OG runs string
 * `:in` inputs through `cljs.reader/read-string`, so `tasks/(t-1) ...` is read as a symbol and the
 * query throws "Invalid symbol: tasks/.".
 */
export function linkTargetClause(pageName: string): string {
  const clauses = logseqLinkTargets(pageName.trim().toLowerCase()).map(
    (name) => `[?p :block/name ${JSON.stringify(name)}]`
  )
  return clauses.length === 1 ? clauses[0] : `(or ${clauses.join(' ')})`
}
