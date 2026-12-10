/**
 * Coerces a DataScript `:block/uuid` value to a string. Logseq may return it as a plain string,
 * `{ $uuid$: "..." }`, or `{ uuid: "..." }`. Anything else yields `''` (never
 * `"[object Object]"`), so callers can skip the row.
 */
export function normalizeUuid(raw: unknown): string {
  if (typeof raw === 'string') return raw
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>
    if (typeof obj.$uuid$ === 'string') return obj.$uuid$
    if (typeof obj.uuid === 'string') return obj.uuid
  }
  return ''
}

/** Whether two page/block uuids are both known and equal (case-insensitive). */
export function sameUuid(a: string | null | undefined, b: string | null | undefined): boolean {
  return Boolean(a && b && a.toLowerCase() === b.toLowerCase())
}

/**
 * The id to read a page's block tree by (`getPageBlocksTree`): its uuid, else its name. Logseq OG
 * can hand back a page entity with no `:block/uuid` (its parser and some transactions create
 * pages by `:block/name` alone), and `getPageBlocksTree(undefined)` throws `Expected string, got: nil` from inside Logseq.
 */
export function pageTreeId(
  page: { uuid?: string | null; originalName?: string | null; name?: string | null } | null | undefined,
  fallbackName: string
): string {
  return page?.uuid || page?.originalName || page?.name || fallbackName
}
