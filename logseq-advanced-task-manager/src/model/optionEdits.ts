/**
 * Option edits (U-29): renaming or deleting one label or one custom `select` / `multi-select`
 * option across the graph, from the option picker's edit menu. Pure helpers only; the Block 1
 * writes live in `EntityMutations.rewriteLabelOnEntities` / `rewriteCustomOptionOnEntities` and
 * the orchestration (graph state + live Hubs + pages) in `ui/optionEditActions.ts`.
 *
 * An `OptionChange` is `{ from, to }` (rename) or `{ from, to: null }` (delete). Values match
 * ignoring case everywhere (labels, options, filter tokens), like the rest of the plugin.
 */
import { CUSTOM_FILTER_ANY, CUSTOM_FILTER_EMPTY, hasOptions, sanitizeCustomPropertyOptionValue } from './customProperties'
import type { CustomPropertyDef, CustomPropertyFilters } from './types'
import { type FilterViewState, mapViewStateFilters } from './views'
import { findLabelColorKey, getDefaultLabelColor, setLabelColorOverride } from './workflows'

/** Rename (`to` set) or delete (`to: null`) of one value. */
export interface OptionChange {
  from: string
  to: string | null
}

/**
 * A label as written to `labels::`: an option value (`sanitizeCustomPropertyOptionValue`:
 * commas and line breaks collapsed, trimmed) with every `[[` / `]]` (no page links) and a
 * leading `#` stripped; `null` when nothing is left.
 */
export function sanitizeLabelValue(raw: string): string | null {
  return sanitizeCustomPropertyOptionValue(raw.replace(/\[\[|\]\]/g, ''))?.replace(/^#/, '').trim() || null
}

/** `validateOptionRename`'s result: the value to write (`unchanged`: same spelling), or an error. */
export type OptionRenameResult =
  | { value: string; error: null; unchanged: boolean }
  | { value: null; error: string; unchanged: false }

/**
 * Validates a rename of `from` to the typed `raw` against `known` (every other value the
 * picker lists). `sanitize` turns the input into what would be written. Errors: blank, or
 * equal ignoring case to another known value. Renaming to the same spelling is `unchanged`;
 * a case-only change of `from` itself is allowed.
 */
export function validateOptionRename(
  from: string,
  raw: string,
  known: readonly string[],
  sanitize: (raw: string) => string | null
): OptionRenameResult {
  const value = sanitize(raw)
  if (!value) return { value: null, error: 'Enter a name.', unchanged: false }
  if (value === from) return { value, error: null, unchanged: true }
  const lower = value.toLowerCase()
  const fromLower = from.toLowerCase()
  if (lower !== fromLower && known.some((k) => k.toLowerCase() === lower)) {
    return { value: null, error: `"${value}" already exists.`, unchanged: false }
  }
  return { value, error: null, unchanged: false }
}

/**
 * `values` with `change` applied (matching `from` ignoring case): renamed in place (keeping the
 * position; a second spelling of the new name already in the list is dropped), or removed.
 * Returns `values` itself when it does not hold `from`.
 */
export function applyOptionChangeToList(values: readonly string[], change: OptionChange): readonly string[] {
  if (!listHasValue(values, change.from)) return values
  const fromLower = change.from.toLowerCase()
  const out: string[] = []
  const seen = new Set<string>()
  for (const v of values) {
    const next = v.toLowerCase() === fromLower ? change.to : v
    if (next === null) continue
    const lower = next.toLowerCase()
    if (seen.has(lower)) continue
    seen.add(lower)
    out.push(next)
  }
  return out
}

/** Whether `values` holds `value` ignoring case. */
export function listHasValue(values: readonly string[], value: string): boolean {
  const lower = value.toLowerCase()
  return values.some((v) => v.toLowerCase() === lower)
}

/**
 * `labelColors` after a label rename or delete (U-33). A rename keeps the label's current color:
 * its override, or else its default (name-derived) color, which is saved as an override under
 * the new name unless the new name derives the same color with nothing stale saved there. Either
 * replaces a stale override left at the new name by a label no longer in use (a rename onto a
 * label in use is rejected). A delete drops the override. Returns `map` when unchanged.
 */
export function applyOptionChangeToLabelColors(
  map: Record<string, string>,
  change: OptionChange
): Record<string, string> {
  const fromKey = findLabelColorKey(change.from, map)
  // Drop the old override first (all case variants), then re-add the color under the new name.
  const without = fromKey === null ? map : setLabelColorOverride(map, change.from, null)
  if (change.to === null) return without
  if (fromKey === null) {
    const color = getDefaultLabelColor(change.from)
    const stale = findLabelColorKey(change.to, without) !== null
    if (!stale && getDefaultLabelColor(change.to) === color) return map
    return setLabelColorOverride(without, change.to, color)
  }
  return setLabelColorOverride(without, change.to, map[fromKey])
}

/** Which filter field a change rewrites: labels, or one custom property's tokens. */
export type OptionFilterTarget =
  | { kind: 'label' }
  | { kind: 'custom'; key: string; appliesTo: CustomPropertyDef['appliesTo'] }

/** The filter target of custom property `def` (the panes its definition applies to). */
export function customOptionFilterTarget(def: Pick<CustomPropertyDef, 'key' | 'appliesTo'>): OptionFilterTarget {
  return { kind: 'custom', key: def.key, appliesTo: def.appliesTo }
}

/**
 * One filter (`pane`: a Task or Project filter) with `change` applied to `target`'s field:
 * `labels`, or `customFilters[key]` value tokens (the special `__empty__` / `__any__` tokens are
 * never touched; a key left with no token is dropped, an empty map removed). Returns `filter`
 * itself when unchanged.
 */
export function applyOptionChangeToFilter<F extends { labels: string[]; customFilters?: CustomPropertyFilters }>(
  filter: F,
  pane: 'task' | 'project',
  target: OptionFilterTarget,
  change: OptionChange
): F {
  if (target.kind === 'label') {
    const labels = applyOptionChangeToList(filter.labels, change)
    return labels === filter.labels ? filter : { ...filter, labels: [...labels] }
  }
  if (target.appliesTo !== 'both' && target.appliesTo !== pane) return filter
  if (change.from === CUSTOM_FILTER_EMPTY || change.from === CUSTOM_FILTER_ANY) return filter
  const tokens = filter.customFilters?.[target.key]
  if (!tokens) return filter
  const nextTokens = applyOptionChangeToList(tokens, change)
  if (nextTokens === tokens) return filter
  const customFilters: CustomPropertyFilters = { ...filter.customFilters }
  if (nextTokens.length > 0) customFilters[target.key] = [...nextTokens]
  else delete customFilters[target.key]
  const next = { ...filter }
  if (Object.keys(customFilters).length > 0) next.customFilters = customFilters
  else delete next.customFilters
  return next
}

/**
 * Saved views (Task and Project) and the persisted Hub view with `change` applied to `target`'s
 * filter field. Returns only the fields that changed.
 */
export function rewriteViewStateForOptionChange(
  state: FilterViewState,
  target: OptionFilterTarget,
  change: OptionChange
): ReturnType<typeof mapViewStateFilters> {
  return mapViewStateFilters(
    state,
    (f) => applyOptionChangeToFilter(f, 'task', target, change),
    (f) => applyOptionChangeToFilter(f, 'project', target, change)
  )
}

/**
 * Definitions with `change` applied to the options of select / multi-select property `key`: a
 * rename keeps the option's position and color (U-33: an option without a saved color gets its
 * default name-derived color saved when the new name would derive another one; merging into an existing option equal to the
 * new name ignoring case), a delete removes it. Returns:
 * - `defs` itself when the property has no such option (e.g. a hand-typed value);
 * - `null` for a delete that would leave the property without options (Settings requires one),
 *   unless `allowEmpty` (U-28: undoing the creation of a property's first option).
 */
export function applyOptionChangeToDefs(
  defs: readonly CustomPropertyDef[],
  key: string,
  change: OptionChange,
  { allowEmpty = false }: { allowEmpty?: boolean } = {}
): readonly CustomPropertyDef[] | null {
  const di = defs.findIndex((d) => d.key === key)
  const def = defs[di]
  if (!def || !hasOptions(def.type) || !def.options) return defs
  const fromLower = change.from.toLowerCase()
  const oi = def.options.findIndex((o) => o.value.toLowerCase() === fromLower)
  if (oi < 0) return defs
  let options = def.options.map((o) => ({ ...o }))
  if (change.to === null) {
    if (options.length <= 1 && !allowEmpty) return null
    options.splice(oi, 1)
  } else {
    const toLower = change.to.toLowerCase()
    const dup = options.findIndex((o, i) => i !== oi && o.value.toLowerCase() === toLower)
    const kept = options[oi].color ?? getDefaultLabelColor(change.from)
    const color = options[oi].color ?? (getDefaultLabelColor(change.to) === kept ? undefined : kept)
    options[oi] = { ...options[oi], value: change.to, ...(color ? { color } : {}) }
    if (dup >= 0) options = options.filter((_, i) => i !== dup)
  }
  return defs.map((d, i) => (i === di ? { ...d, options } : d))
}
