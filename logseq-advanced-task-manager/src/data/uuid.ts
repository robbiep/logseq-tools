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
