/**
 * Custom properties for Tasks and Projects (F1.2). Pure helpers: no @logseq/libs or DOM.
 *
 * Definitions (`CustomPropertyDef`) are graph-scoped and stored in `[[Tasks]]` `latm-state`
 * (`customProperties`). Values are ordinary native Block 1 properties, `<key>:: <value>`, so
 * they stay 100% portable Logseq OG Markdown:
 *
 * | type           | Markdown value               | read as (`readCustomPropertyValue`) |
 * | -------------- | ---------------------------- | ----------------------------------- |
 * | `text`         | `client:: Acme Corp`         | `'Acme Corp'`                       |
 * | `number`       | `budget:: 1200.5`            | `1200.5`                            |
 * | `select`       | `size:: Large`               | `'Large'`                           |
 * | `multi-select` | `areas:: Backend, UI`        | `['Backend', 'UI']`                 |
 * | `date`         | `review:: [[Dec 4th, 2026]]` | `'Dec 4th, 2026'` (journal date)    |
 * | `checkbox`     | `billable:: true`            | `true` (`false` / `yes` / `no` too) |
 * | `page-link`    | `owner:: [[Jane Doe]]`       | `'Jane Doe'`                        |
 * | `page-link` +`multiple` | `owners:: [[Jane]], [[Ann]]` | `['Jane', 'Ann']`        |
 * | `link`         | `docs:: [Spec](https://x.io)` | `{ url, title }` (`linkValue.ts`)  |
 *
 * Entity records keep the RAW values of every non-reserved Block 1 property
 * (`record.customProperties`, from `parseCustomPropertyRawValues`), independent of the
 * definitions, which are only applied when a value is read, filtered or sorted. Adding,
 * changing or deleting a definition therefore never needs a re-read, and deleting one never
 * touches Markdown: its lines stay as ordinary properties, and re-adding the key brings the
 * values back. Filters and sorts that name a key with no (applicable) definition are ignored.
 */

import { COMMENTS_MARKER_KEY } from './comments'
import { formatJournalDateLink, formatShortDateDisplay, parsePlaintextDate, startOfLocalDay } from './dates'
import { formatLinkMarkdown, linkDisplayText, parseLinkValue } from './linkValue'
import {
  camelToKebabKey,
  formatPageDisplayName,
  NATURAL_COLLATOR,
  replaceTopLevelWikiLinks,
  stripWikiLink,
  toWikiLink,
} from './naming'
import type {
  CustomPropertyAppliesTo,
  CustomPropertyDef,
  CustomPropertyFilters,
  CustomPropertyPageFilter,
  CustomPropertyOption,
  CustomPropertySortBy,
  CustomPropertyType,
  CustomPropertyValue,
  EntityType,
  ProjectRecord,
  TaskRecord,
} from './types'

export const CUSTOM_PROPERTY_TYPES: ReadonlyArray<{ type: CustomPropertyType; label: string }> = [
  { type: 'text', label: 'Text' },
  { type: 'number', label: 'Number' },
  { type: 'select', label: 'Select' },
  { type: 'multi-select', label: 'Multi-select' },
  { type: 'date', label: 'Date' },
  { type: 'checkbox', label: 'Checkbox' },
  { type: 'page-link', label: 'Page' },
  { type: 'link', label: 'URL' },
]

const VALID_TYPES = new Set<string>(CUSTOM_PROPERTY_TYPES.map((t) => t.type))

/** Block 1 property keys the plugin itself owns (Tasks and Projects). */
export const BUILT_IN_ENTITY_PROPERTY_KEYS: readonly string[] = [
  'status',
  'project',
  'priority',
  'scheduled',
  'due',
  'parent-task',
  'labels',
  'start-date',
  'target-date',
  'created',
  'edited',
  'status-changed',
  // Clone source (U-19): written once when a Task/Project is cloned, never copied by a clone.
  'clones',
]

/**
 * Keys a custom property can never use: the plugin's own properties, the identity properties
 * the plugin forbids (identity lives in the page name), and Logseq OG built-in properties
 * with special behavior.
 */
export const RESERVED_PROPERTY_KEYS: ReadonlySet<string> = new Set([
  ...BUILT_IN_ENTITY_PROPERTY_KEYS,
  'task-type',
  'task-id',
  'title',
  'id',
  'alias',
  'tags',
  'template',
  'template-including-parent',
  'collapsed',
  'icon',
  'public',
  'filters',
  'exclude-from-graph-view',
  'heading',
  'background-color',
  // Marks the comments container block (`model/comments.ts`), never a page property.
  COMMENTS_MARKER_KEY,
])

export const MAX_CUSTOM_PROPERTY_KEY_CHARS = 40
export const MAX_CUSTOM_PROPERTY_LABEL_CHARS = 60
export const MAX_CUSTOM_PROPERTY_OPTIONS = 50

const KEY_RE = /^[a-z][a-z0-9-]*$/
const COLOR_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i

export function isReservedPropertyKey(key: string): boolean {
  return RESERVED_PROPERTY_KEYS.has(key.trim().toLowerCase())
}

/**
 * Normalizes user input to a Markdown property key: lower case, whitespace and `_` → `-`,
 * repeated/edge dashes removed. Returns `null` unless the result starts with a letter and
 * holds only `a-z`, `0-9` and `-` (at most `MAX_CUSTOM_PROPERTY_KEY_CHARS`). Does not check
 * reserved keys (see `validateCustomPropertyKey`).
 */
export function normalizeCustomPropertyKey(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const key = raw
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
  if (!key || key.length > MAX_CUSTOM_PROPERTY_KEY_CHARS || !KEY_RE.test(key)) return null
  return key
}

export interface CustomPropertyKeyValidation {
  key: string | null
  error: string | null
}

/** Validates a new definition's key: well-formed, not reserved, not already defined. */
export function validateCustomPropertyKey(
  raw: string,
  existing: ReadonlyArray<Pick<CustomPropertyDef, 'key'>>
): CustomPropertyKeyValidation {
  if (!raw.trim()) return { key: null, error: 'Enter a property key.' }
  const key = normalizeCustomPropertyKey(raw)
  if (!key) {
    return {
      key: null,
      error: `Keys start with a letter and use only letters, numbers and dashes (max ${MAX_CUSTOM_PROPERTY_KEY_CHARS}).`,
    }
  }
  if (isReservedPropertyKey(key)) return { key: null, error: `"${key}" is a reserved property.` }
  if (existing.some((d) => d.key === key)) return { key: null, error: `"${key}" is already defined.` }
  return { key, error: null }
}

/** An option value as written to Markdown: commas and line breaks collapsed, `[[...]]` stripped, trimmed (`null` when nothing is left). */
export function sanitizeCustomPropertyOptionValue(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  // Commas separate multi-select values; line breaks would end the property line.
  const value = stripWikiLink(raw.replace(/[\r\n,]+/g, ' ').replace(/\s+/g, ' ').trim())
  return value || null
}

/**
 * Returns `defs` with the color of option `value` (case-insensitive) of the select /
 * multi-select property `key` set to `color` (normalized `#rrggbb`), as new objects. Returns
 * `defs` itself when nothing changes: unknown property or option (values typed by hand are not
 * options, so they keep their derived color), invalid color, or same color.
 */
export function setCustomPropertyOptionColor(
  defs: readonly CustomPropertyDef[],
  key: string,
  value: string,
  color: string
): readonly CustomPropertyDef[] {
  const hex = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim())?.[1].toLowerCase()
  if (!hex) return defs
  const normalized = hex.length === 3 ? `#${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}` : `#${hex}`
  const lower = value.toLowerCase()
  const di = defs.findIndex((d) => d.key === key)
  const def = defs[di]
  const oi = def?.options?.findIndex((o) => o.value.toLowerCase() === lower) ?? -1
  if (!def?.options || oi < 0 || def.options[oi].color?.toLowerCase() === normalized) return defs
  const options = def.options.map((o, i) => (i === oi ? { ...o, color: normalized } : o))
  return defs.map((d, i) => (i === di ? { ...d, options } : d))
}

/** Sanitizes select options: trimmed, comma-free, case-insensitively unique, capped. */
export function sanitizeCustomPropertyOptions(raw: unknown): CustomPropertyOption[] {
  if (!Array.isArray(raw)) return []
  const out: CustomPropertyOption[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    const src = typeof item === 'string' ? { value: item } : item
    if (!src || typeof src !== 'object' || Array.isArray(src)) continue
    const rec = src as Record<string, unknown>
    const value = sanitizeCustomPropertyOptionValue(rec.value)
    if (!value || seen.has(value.toLowerCase())) continue
    seen.add(value.toLowerCase())
    const color = typeof rec.color === 'string' && COLOR_RE.test(rec.color.trim()) ? rec.color.trim() : null
    out.push(color ? { value, color } : { value })
    if (out.length >= MAX_CUSTOM_PROPERTY_OPTIONS) break
  }
  return out
}

/**
 * Adds `raw` as a new option of the select / multi-select property `key` (U-18-2: creating an
 * option from the property's dialog). `raw` is sanitized like every option (trimmed, commas and
 * line breaks collapsed, wiki-link brackets stripped). Returns:
 * - `{ defs, value }` with new objects and the option appended (no color) when it was added;
 * - `{ defs }` itself and the configured spelling as `value` when an option already equals it
 *   ignoring case (nothing to add, select that one instead);
 * - `null` when it cannot be added: unknown or non-select property, a value that sanitizes to
 *   nothing, or `MAX_CUSTOM_PROPERTY_OPTIONS` options already.
 */
export function addCustomPropertyOption(
  defs: readonly CustomPropertyDef[],
  key: string,
  raw: string
): { defs: readonly CustomPropertyDef[]; value: string } | null {
  const di = defs.findIndex((d) => d.key === key)
  const def = defs[di]
  if (!def || !hasOptions(def.type)) return null
  const value = sanitizeCustomPropertyOptionValue(raw)
  if (!value) return null
  const options = def.options ?? []
  const lower = value.toLowerCase()
  const existing = options.find((o) => o.value.toLowerCase() === lower)
  if (existing) return { defs, value: existing.value }
  if (options.length >= MAX_CUSTOM_PROPERTY_OPTIONS) return null
  const next = { ...def, options: [...options.map((o) => ({ ...o })), { value }] }
  return { defs: defs.map((d, i) => (i === di ? next : d)), value }
}

function normalizeAppliesTo(raw: unknown): CustomPropertyAppliesTo {
  return raw === 'task' || raw === 'project' ? raw : 'both'
}

export function hasOptions(type: CustomPropertyType): boolean {
  return type === 'select' || type === 'multi-select'
}

/**
 * Sanitizes the `customProperties` definition list (untrusted `latm-state` JSON): drops
 * entries with an invalid or reserved key, keeps the first of duplicate keys, falls back to
 * the key for a blank label, to `text` for an unknown type and to `both` for `appliesTo`, and
 * keeps `options` only on select types.
 */
export function sanitizeCustomPropertyDefs(raw: unknown): CustomPropertyDef[] {
  if (!Array.isArray(raw)) return []
  const out: CustomPropertyDef[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const rec = item as Record<string, unknown>
    const key = normalizeCustomPropertyKey(rec.key)
    if (!key || rec.key !== key || isReservedPropertyKey(key) || seen.has(key)) continue
    seen.add(key)
    const label =
      typeof rec.label === 'string' && rec.label.trim()
        ? rec.label.trim().slice(0, MAX_CUSTOM_PROPERTY_LABEL_CHARS)
        : key
    const type: CustomPropertyType =
      typeof rec.type === 'string' && VALID_TYPES.has(rec.type) ? (rec.type as CustomPropertyType) : 'text'
    const def: CustomPropertyDef = { key, label, type, appliesTo: normalizeAppliesTo(rec.appliesTo) }
    if (hasOptions(type)) def.options = sanitizeCustomPropertyOptions(rec.options)
    if (type === 'page-link') {
      // `nodeFilter` is the pre-U-28 key; still read so older graphs load without migration.
      const pageFilter = sanitizeCustomPropertyPageFilter(rec.pageFilter ?? rec.nodeFilter)
      if (pageFilter) def.pageFilter = pageFilter
      if (rec.multiple === true) def.multiple = true
    }
    // Only the non-default is stored, so definitions saved before T-21318 stay as they are.
    if (rec.hideWhenEmpty === false) def.hideWhenEmpty = false
    out.push(def)
  }
  return out
}

export function cloneCustomPropertyDef(def: CustomPropertyDef): CustomPropertyDef {
  const out: CustomPropertyDef = { ...def }
  if (def.options) out.options = def.options.map((o) => ({ ...o }))
  if (def.pageFilter) out.pageFilter = { ...def.pageFilter, values: [...def.pageFilter.values] }
  return out
}

// =============================================================================
// Page link (`page-link`) page filters
// =============================================================================

export const MAX_NODE_FILTER_VALUES = 20

/**
 * A tag or property value as typed in Settings or read from a page: `#Tag`, `[[Tag]]`,
 * `#[[Tag]]` and `Tag` all give `Tag`.
 */
export function normalizePageFilterValue(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const value = stripWikiLink(raw.trim().replace(/^#/, '').trim()).replace(/\s+/g, ' ').trim()
  return value || null
}

/**
 * A page property key as typed (any page property, reserved ones such as `tags` or `type`
 * included): lower case, camelCase / spaces / `_` to kebab-case. `null` if not a valid key.
 */
export function normalizePagePropertyKey(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const key = camelToKebabKey(raw.trim().replace(/::$/, ''))
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
  return key && /^[a-z0-9][a-z0-9-]*$/.test(key) && key.length <= 60 ? key : null
}

/**
 * Sanitizes a stored Page link filter: `undefined` unless it has a kind, (for `property`) a key and
 * at least one value. Values are de-duplicated case-insensitively; `is` keeps only the first.
 */
export function sanitizeCustomPropertyPageFilter(raw: unknown): CustomPropertyPageFilter | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const rec = raw as Record<string, unknown>
  const kind = rec.kind === 'tag' || rec.kind === 'property' ? rec.kind : null
  if (!kind) return undefined
  const operator = rec.operator === 'one-of' ? 'one-of' : 'is'
  const values: string[] = []
  for (const v of Array.isArray(rec.values) ? rec.values : []) {
    const value = normalizePageFilterValue(v)
    if (value && !values.some((x) => x.toLowerCase() === value.toLowerCase())) values.push(value)
    if (values.length >= MAX_NODE_FILTER_VALUES) break
  }
  if (values.length === 0) return undefined
  const out: CustomPropertyPageFilter = {
    kind,
    operator,
    values: operator === 'is' ? values.slice(0, 1) : values,
  }
  if (kind === 'property') {
    const property = normalizePagePropertyKey(rec.property)
    if (!property) return undefined
    out.property = property
  }
  return out
}

function pagePropertyValues(raw: unknown): string[] {
  const items = Array.isArray(raw) ? raw : raw === null || raw === undefined ? [] : String(raw).split(',')
  const out: string[] = []
  for (const item of items) {
    const value = normalizePageFilterValue(String(item))
    if (value) out.push(value.toLowerCase())
  }
  return out
}

/**
 * Whether a page (its properties, kebab-case keys as `normalizePageEntities` keeps them)
 * passes `filter`: its `tags` (tag filter) or `filter.property` values include the value
 * (`is`) or any of the values (`one-of`), case-insensitively, `#`/`[[ ]]` ignored.
 */
export function matchesPageFilter(
  filter: CustomPropertyPageFilter | undefined,
  pageProperties: Readonly<Record<string, unknown>> | undefined
): boolean {
  if (!filter) return true
  const key = filter.kind === 'tag' ? 'tags' : filter.property
  if (!key || !pageProperties) return false
  const have = new Set(pagePropertyValues(pageProperties[key]))
  return filter.values.some((v) => have.has(v.toLowerCase()))
}

export function appliesToEntity(def: CustomPropertyDef, entityType: EntityType): boolean {
  return def.appliesTo === 'both' || def.appliesTo === entityType
}

/** The definitions that apply to `entityType`, in display order. */
export function getCustomPropertyDefsFor(
  defs: readonly CustomPropertyDef[] | undefined,
  entityType: EntityType
): CustomPropertyDef[] {
  return (defs ?? []).filter((d) => appliesToEntity(d, entityType))
}

/** The definition for `key` when it applies to `entityType`, else `null`. */
export function findCustomPropertyDef(
  defs: readonly CustomPropertyDef[] | undefined,
  key: string,
  entityType: EntityType
): CustomPropertyDef | null {
  const lower = key.trim().toLowerCase()
  return (defs ?? []).find((d) => d.key === lower && appliesToEntity(d, entityType)) ?? null
}

/**
 * Keys of `values` (a record's raw `customProperties`, in Block 1 order) that no definition
 * applicable to `entityType` maps (U-43): hand-typed lines, leftovers of a deleted definition or
 * of a conversion, or keys defined only for the other entity type. Reserved and empty values
 * are never included. Shown on that page only, as Text (`unmappedTextPropertyDef`).
 */
export function getUnmappedCustomPropertyKeys(
  defs: readonly CustomPropertyDef[] | undefined,
  entityType: EntityType,
  values: Readonly<Record<string, string>>
): string[] {
  return Object.keys(values).filter(
    (key) =>
      !isReservedPropertyKey(key) && values[key].trim() !== '' && !findCustomPropertyDef(defs, key, entityType)
  )
}

/**
 * The ad-hoc Text definition an unmapped Block 1 property (U-43) is shown and edited with. Never
 * stored in `latm-state`: it exists only while rendering/editing that one page. The label is the
 * key as Logseq reads it (lower case).
 */
export function unmappedTextPropertyDef(key: string, entityType: EntityType): CustomPropertyDef {
  return { key: key.trim().toLowerCase(), label: key.trim().toLowerCase(), type: 'text', appliesTo: entityType }
}

/** One custom property row of an entity's unified Properties table (RED-2). */
export interface EntityCustomPropertyRow {
  /** The configured definition, or the ad-hoc Text one of an unmapped key (U-43). */
  def: CustomPropertyDef
  /** An unmapped Block 1 property (no applicable definition, U-43). */
  unmapped: boolean
  /** The raw Block 1 value (`null` when unset). */
  raw: string | null
  /**
   * Holds no value (`isCustomPropertyValueEmpty`): collapsed behind the table's `+ N empty` toggle
   * unless `def.hideWhenEmpty` is `false`.
   */
  empty: boolean
}

/**
 * Whether a custom property value counts as empty in the Properties table (RED-2): unset or
 * blank, a value that shows nothing, or a checkbox that is not checked (unchecked, unset or
 * unreadable). A present but unreadable value (e.g. `budget:: lots`) is not empty: it is shown.
 */
export function isCustomPropertyValueEmpty(
  def: Pick<CustomPropertyDef, 'type' | 'multiple'>,
  raw: string | null | undefined
): boolean {
  if (def.type === 'checkbox') return readCustomPropertyValue(def, raw) !== true
  if (typeof raw !== 'string' || !raw.trim()) return true
  return formatCustomPropertyDisplay(def, raw).trim() === ''
}

/**
 * The custom property rows of `entity` in the unified Properties table (RED-2): every
 * definition that applies to its type (definition order), then its unmapped Block 1 properties
 * as Text (U-43, Block 1 order), each flagged `empty` by `isCustomPropertyValueEmpty`.
 */
export function listEntityCustomPropertyRows(
  defs: readonly CustomPropertyDef[] | undefined,
  entity: { entityType: EntityType; customProperties: Readonly<Record<string, string>> }
): EntityCustomPropertyRow[] {
  const row = (def: CustomPropertyDef, unmapped: boolean): EntityCustomPropertyRow => {
    const raw = entity.customProperties[def.key] ?? null
    return { def, unmapped, raw, empty: isCustomPropertyValueEmpty(def, raw) }
  }
  return [
    ...getCustomPropertyDefsFor(defs, entity.entityType).map((def) => row(def, false)),
    ...getUnmappedCustomPropertyKeys(defs, entity.entityType, entity.customProperties).map((key) =>
      row(unmappedTextPropertyDef(key, entity.entityType), true)
    ),
  ]
}

/**
 * How many of `entity`'s custom property rows (`listEntityCustomPropertyRows`: applicable
 * definitions + unmapped Block 1 properties) hold a value: the count badge of the detail header's
 * Properties table toggle (RED-3). Empty means `isCustomPropertyValueEmpty` (unset / blank, or an
 * unchecked checkbox), the same rule as the table's `+ N empty` toggle.
 */
export function countPopulatedCustomProperties(
  defs: readonly CustomPropertyDef[] | undefined,
  entity: { entityType: EntityType; customProperties: Readonly<Record<string, string>> }
): number {
  return listEntityCustomPropertyRows(defs, entity).filter((row) => !row.empty).length
}

/**
 * How many rows of `entity`'s unified Properties table hold a value: the count on the compact
 * header's `Properties (N)` section toggle (RED-9). Built-ins: `Status` (always set), `Priority`,
 * `Project` and `Parent` (Tasks), `Dates` (one row, set when either date is) and `Labels` (one row, set when
 * any label is); plus `countPopulatedCustomProperties`.
 */
export function countPopulatedEntityProperties(
  defs: readonly CustomPropertyDef[] | undefined,
  entity: TaskRecord | ProjectRecord
): number {
  // Plain truthiness, the same rule the table uses for its built-in rows (`isDateRangeEmpty` etc.).
  const set = (value: string | null | undefined) => (value ? 1 : 0)
  const [first, second] =
    entity.entityType === 'task' ? [entity.scheduled, entity.due] : [entity.startDate, entity.targetDate]
  return (
    1 +
    set(entity.priority) +
    (entity.entityType === 'task' ? set(entity.project) + set(entity.parentTask) : 0) +
    (first || second ? 1 : 0) +
    (entity.labels.length > 0 ? 1 : 0) +
    countPopulatedCustomProperties(defs, entity)
  )
}

// =============================================================================
// Values
// =============================================================================

/**
 * Raw values of every non-reserved property in `props` (already lower-cased keys, as
 * `parseRawProperties` returns them). Empty values are omitted.
 */
export function pickCustomPropertyRawValues(props: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(props)) {
    if (isReservedPropertyKey(key)) continue
    const clean = value.trim()
    if (clean) out[key] = clean
  }
  return out
}

function splitListValue(raw: string): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const part of raw.split(',')) {
    const value = stripWikiLink(part).replace(/^#/, '').trim()
    if (!value || seen.has(value.toLowerCase())) continue
    seen.add(value.toLowerCase())
    out.push(value)
  }
  return out
}

/**
 * Page names in a Page link value: each balanced top-level `[[Page]]` (commas and nested `[[links]]`
 * inside allowed), then any plain comma-separated names outside links; `#` dropped,
 * case-insensitively unique.
 */
export function splitPageLinkValue(raw: string): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  const add = (name: string) => {
    const clean = name.trim().replace(/^#/, '').trim()
    if (clean && !seen.has(clean.toLowerCase())) {
      seen.add(clean.toLowerCase())
      out.push(clean)
    }
  }
  // Balanced scan: a linked title may itself contain `[[Page]]` links (M-15).
  const rest = replaceTopLevelWikiLinks(
    raw,
    (link) => {
      add(link.inner)
      return ','
    },
    { includeHash: true }
  )
  for (const part of rest.split(',')) add(part)
  return out
}

/**
 * Page names typed into a Page link field. Only link syntax makes a list: when a top-level
 * comma-separated item is just `[[Page]]` link(s) or starts with `#`, the text is read by
 * `splitPageLinkValue`. Anything else is one page name, whose commas and nested `[[links]]` belong
 * to it (`Dec 28th, 2026`, `Page [[Nested Page]]`).
 */
export function parseTypedPageNames(text: string): string[] {
  const clean = text.trim()
  if (!clean) return []
  // Each link becomes one private-use character, so commas inside links don't separate items.
  const items = replaceTopLevelWikiLinks(clean, () => '\uE000').split(',')
  const isList = items.some((item) => /^(?:#|\uE000[\uE000\s]*$)/.test(item.trim()))
  return isList ? splitPageLinkValue(clean) : [clean]
}

const TRUE_RE = /^(?:true|yes|on|1|x|\[x\])$/i
const FALSE_RE = /^(?:false|no|off|0|\[ ?\])$/i

function parseNumber(raw: string): number | null {
  const clean = raw.trim()
  if (!clean) return null
  const n = Number(clean)
  return Number.isFinite(n) ? n : null
}

/** The select / multi-select values a raw Block 1 value holds (`[]` when empty). */
export function readCustomPropertyOptionValues(def: CustomPropertyDef, raw: string | null | undefined): string[] {
  const value = readCustomPropertyValue(def, raw)
  return value === null ? [] : Array.isArray(value) ? value.map(String) : [String(value)]
}

/**
 * Reads a raw Block 1 value as `def.type` (see the table at the top). `null` when empty or
 * unreadable (e.g. a non-numeric `number`); multi-select returns a non-empty list or `null`.
 */
export function readCustomPropertyValue(
  def: Pick<CustomPropertyDef, 'type' | 'multiple'>,
  raw: string | null | undefined
): CustomPropertyValue {
  if (typeof raw !== 'string' || !raw.trim()) return null
  switch (def.type) {
    case 'text':
      return raw.trim()
    case 'number':
      return parseNumber(raw)
    case 'select':
    case 'date':
      return stripWikiLink(raw) || null
    case 'page-link': {
      // A single Page link shows the first page of a hand-written list.
      const pages = splitPageLinkValue(raw)
      if (def.multiple) return pages.length > 0 ? pages : null
      return pages[0] ?? null
    }
    case 'multi-select': {
      const values = splitListValue(raw)
      return values.length > 0 ? values : null
    }
    case 'checkbox':
      if (TRUE_RE.test(raw.trim())) return true
      if (FALSE_RE.test(raw.trim())) return false
      return null
    case 'link':
      return parseLinkValue(raw)
  }
}

/** The text(s) a value is shown, filtered and sorted by (a link: its title, else its URL). */
function valueTexts(value: NonNullable<CustomPropertyValue>): string[] {
  if (Array.isArray(value)) return value
  return [typeof value === 'object' ? linkDisplayText(value) : String(value)]
}

/** The configured spelling of an option (case-insensitive match), else `value` as given. */
function canonicalOption(def: Pick<CustomPropertyDef, 'options'>, value: string): string {
  const lower = value.toLowerCase()
  return def.options?.find((o) => o.value.toLowerCase() === lower)?.value ?? value
}

export interface SerializeCustomPropertyOptions {
  /** Graph `preferredDateFormat` for `date` values. */
  dateFormat?: string
  today?: Date
}

/**
 * Formats a value as a Block 1 Markdown value for `def.type`, or `null` to remove the line.
 * Strings are accepted for every type (e.g. user input): `number` parses them, `date` reads
 * natural language/journal dates via `parsePlaintextDate` and writes a `[[journal]]` link
 * (an unreadable date is `null`, never a stray page link),
 * `checkbox` accepts `true`/`false`-like words, `link` a URL or `[title](url)` (an unsafe or
 * malformed URL is `null`). Line breaks are folded to spaces.
 */
export function serializeCustomPropertyValue(
  def: Pick<CustomPropertyDef, 'type' | 'options' | 'multiple'>,
  value: CustomPropertyValue | undefined,
  opts: SerializeCustomPropertyOptions = {}
): string | null {
  if (value === null || value === undefined) return null
  const oneLine = (s: string) => s.replace(/\s*[\r\n]+\s*/g, ' ').trim()
  switch (def.type) {
    case 'text': {
      const text = oneLine(Array.isArray(value) ? value.join(', ') : String(value))
      return text || null
    }
    case 'number': {
      const n = typeof value === 'number' ? value : parseNumber(String(value))
      return n !== null && Number.isFinite(n) ? String(n) : null
    }
    case 'select': {
      const text = sanitizeCustomPropertyOptionValue(String(Array.isArray(value) ? value[0] ?? '' : value))
      return text ? canonicalOption(def, text) : null
    }
    case 'multi-select': {
      const list = Array.isArray(value) ? value : splitListValue(String(value))
      const out: string[] = []
      const seen = new Set<string>()
      for (const item of list) {
        const clean = sanitizeCustomPropertyOptionValue(String(item))
        if (!clean || seen.has(clean.toLowerCase())) continue
        seen.add(clean.toLowerCase())
        out.push(canonicalOption(def, clean))
      }
      return out.length > 0 ? out.join(', ') : null
    }
    case 'date': {
      const text = oneLine(String(value))
      if (!text) return null
      const parsed = parsePlaintextDate(text, opts.today ?? new Date(), opts.dateFormat)
      return parsed ? formatJournalDateLink(parsed, opts.dateFormat) : null
    }
    case 'checkbox': {
      if (typeof value === 'boolean') return value ? 'true' : 'false'
      const text = String(value).trim()
      if (TRUE_RE.test(text)) return 'true'
      if (FALSE_RE.test(text)) return 'false'
      return null
    }
    case 'page-link': {
      const pages = (Array.isArray(value) ? value.map(String) : splitPageLinkValue(String(value)))
        .map((p) => stripWikiLink(oneLine(p)))
        .filter(Boolean)
      const unique = pages.filter((p, i) => pages.findIndex((q) => q.toLowerCase() === p.toLowerCase()) === i)
      const kept = def.multiple ? unique : unique.slice(0, 1)
      return kept.length > 0 ? kept.map((p) => toWikiLink(p)).join(', ') : null
    }
    case 'link': {
      const link = typeof value === 'object' && !Array.isArray(value) ? value : parseLinkValue(String(value))
      return link && formatLinkMarkdown(link)
    }
  }
}

/**
 * Short human-readable value for headers/chips (`''` when empty). Page link pages that are
 * Tasks/Projects show as `T-1 Title` (`formatPageDisplayName`).
 */
export function formatCustomPropertyDisplay(
  def: Pick<CustomPropertyDef, 'type' | 'multiple'>,
  raw: string | null | undefined,
  opts: SerializeCustomPropertyOptions = {}
): string {
  const value = readCustomPropertyValue(def, raw)
  if (value === null) {
    // Unreadable but present (e.g. `budget:: lots`): show what is there.
    return typeof raw === 'string' ? stripWikiLink(raw) : ''
  }
  if (def.type === 'date') return formatShortDateDisplay(String(value), opts.today, opts.dateFormat)
  if (def.type === 'checkbox') return value === true ? 'Yes' : 'No'
  const texts = valueTexts(value)
  return (def.type === 'page-link' ? texts.map(formatPageDisplayName) : texts).join(', ')
}

// =============================================================================
// Filters
// =============================================================================

/** Filter token: the property has no (readable) value. */
export const CUSTOM_FILTER_EMPTY = '__empty__'
/** Filter token: the property has a value. */
export const CUSTOM_FILTER_ANY = '__any__'
/** `checkbox` filter tokens. */
export const CUSTOM_FILTER_CHECKED = 'true'
export const CUSTOM_FILTER_UNCHECKED = 'false'
/** `date` filter tokens, relative to today. */
export const CUSTOM_FILTER_DATE_PAST = 'past'
export const CUSTOM_FILTER_DATE_TODAY = 'today'
export const CUSTOM_FILTER_DATE_UPCOMING = 'upcoming'

/** Labels of the fixed (non-value) filter tokens, by property type. */
const CHECKBOX_FILTER_LABELS: Readonly<Record<string, string>> = {
  [CUSTOM_FILTER_CHECKED]: 'Checked',
  [CUSTOM_FILTER_UNCHECKED]: 'Unchecked',
}
const DATE_FILTER_LABELS: Readonly<Record<string, string>> = {
  [CUSTOM_FILTER_DATE_PAST]: 'Past',
  [CUSTOM_FILTER_DATE_TODAY]: 'Today',
  [CUSTOM_FILTER_DATE_UPCOMING]: 'Upcoming',
  [CUSTOM_FILTER_ANY]: 'Has date',
  [CUSTOM_FILTER_EMPTY]: 'No date',
}
const VALUE_FILTER_LABELS: Readonly<Record<string, string>> = {
  [CUSTOM_FILTER_ANY]: 'Has value',
  [CUSTOM_FILTER_EMPTY]: 'Empty',
}

function fixedFilterTokenLabels(type: CustomPropertyType): Readonly<Record<string, string>> {
  if (type === 'checkbox') return CHECKBOX_FILTER_LABELS
  if (type === 'date') return DATE_FILTER_LABELS
  return VALUE_FILTER_LABELS
}

/** Choices for fixed tokens, in the order given, labeled from `fixedFilterTokenLabels`. */
function fixedFilterChoices(type: CustomPropertyType, tokens: readonly string[]): CustomFilterChoice[] {
  const labels = fixedFilterTokenLabels(type)
  return tokens.map((token) => ({ token, label: labels[token] }))
}

/** Max distinct values offered as filter choices for free-form types. */
export const MAX_CUSTOM_FILTER_VALUE_CHOICES = 50

/**
 * Sanitizes `filter.customFilters`: valid, non-reserved keys only; each token list trimmed and
 * case-insensitively deduplicated; empty lists dropped. Returns `undefined` when nothing is left
 * (so the field is omitted from saved views and `latm-hub-view`).
 */
export function sanitizeCustomPropertyFilters(raw: unknown): CustomPropertyFilters | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const out: CustomPropertyFilters = {}
  for (const [rawKey, rawTokens] of Object.entries(raw as Record<string, unknown>)) {
    const key = normalizeCustomPropertyKey(rawKey)
    if (!key || key !== rawKey || isReservedPropertyKey(key) || !Array.isArray(rawTokens)) continue
    const tokens: string[] = []
    const seen = new Set<string>()
    for (const t of rawTokens) {
      if (typeof t !== 'string') continue
      const clean = t.trim()
      if (!clean || seen.has(clean.toLowerCase())) continue
      seen.add(clean.toLowerCase())
      tokens.push(clean)
    }
    if (tokens.length > 0) out[key] = tokens
  }
  return Object.keys(out).length > 0 ? out : undefined
}

export function cloneCustomPropertyFilters(
  filters: CustomPropertyFilters | undefined
): CustomPropertyFilters | undefined {
  if (!filters) return undefined
  const out: CustomPropertyFilters = {}
  for (const [key, tokens] of Object.entries(filters)) {
    if (tokens.length > 0) out[key] = [...tokens]
  }
  return Object.keys(out).length > 0 ? out : undefined
}

/** Order-insensitive, case-insensitive equality of two filter maps (saved view dirty check). */
export function sameCustomPropertyFilters(
  a: CustomPropertyFilters | undefined,
  b: CustomPropertyFilters | undefined
): boolean {
  const norm = (f: CustomPropertyFilters | undefined) => {
    const entries: Array<[string, string[]]> = []
    for (const [key, tokens] of Object.entries(f ?? {})) {
      if (tokens.length === 0) continue
      entries.push([key, Array.from(new Set(tokens.map((t) => t.toLowerCase()))).sort()])
    }
    return JSON.stringify(entries.sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0)))
  }
  return norm(a) === norm(b)
}

/** Returns `filters` with `key`'s tokens replaced (`[]` removes the key); never mutates. */
export function setCustomPropertyFilterTokens(
  filters: CustomPropertyFilters | undefined,
  key: string,
  tokens: readonly string[]
): CustomPropertyFilters | undefined {
  const next: CustomPropertyFilters = { ...(filters ?? {}) }
  if (tokens.length > 0) next[key] = [...tokens]
  else delete next[key]
  return Object.keys(next).length > 0 ? next : undefined
}

/** The filters that are in effect for `entityType`: a defined, applicable key with tokens. */
export function getActiveCustomPropertyFilters(
  filters: CustomPropertyFilters | undefined,
  defs: readonly CustomPropertyDef[] | undefined,
  entityType: EntityType
): Array<{ def: CustomPropertyDef; tokens: string[] }> {
  const out: Array<{ def: CustomPropertyDef; tokens: string[] }> = []
  if (!filters) return out
  for (const def of getCustomPropertyDefsFor(defs, entityType)) {
    const tokens = filters[def.key]
    if (tokens && tokens.length > 0) out.push({ def, tokens })
  }
  return out
}

/** Number of active filter tokens (badge counts); orphaned keys are not counted. */
export function countActiveCustomPropertyFilters(
  filters: CustomPropertyFilters | undefined,
  defs: readonly CustomPropertyDef[] | undefined,
  entityType: EntityType
): number {
  return getActiveCustomPropertyFilters(filters, defs, entityType).reduce((n, f) => n + f.tokens.length, 0)
}

function dayDelta(raw: string, today: Date, dateFormat: string | undefined): number | null {
  const parsed = parsePlaintextDate(raw, today, dateFormat)
  if (!parsed) return null
  return startOfLocalDay(parsed).getTime() - startOfLocalDay(today).getTime()
}

/**
 * Whether a raw value matches ANY of `tokens` for `def`. Value tokens compare
 * case-insensitively (`number` numerically, `multi-select` and multiple Page links by any of their
 * values, `link` by its title, else its URL).
 */
export function matchesCustomPropertyFilter(
  def: CustomPropertyDef,
  raw: string | null | undefined,
  tokens: readonly string[],
  today: Date = new Date(),
  dateFormat?: string
): boolean {
  const value = readCustomPropertyValue(def, raw)
  for (const token of tokens) {
    if (token === CUSTOM_FILTER_EMPTY) {
      if (value === null) return true
      continue
    }
    if (token === CUSTOM_FILTER_ANY) {
      if (value !== null) return true
      continue
    }
    if (value === null && !(def.type === 'checkbox' && token === CUSTOM_FILTER_UNCHECKED)) continue
    switch (def.type) {
      case 'checkbox':
        if (token === CUSTOM_FILTER_CHECKED && value === true) return true
        if (token === CUSTOM_FILTER_UNCHECKED && value !== true) return true
        break
      case 'date': {
        const delta = dayDelta(String(value), today, dateFormat)
        if (delta === null) break
        if (token === CUSTOM_FILTER_DATE_PAST && delta < 0) return true
        if (token === CUSTOM_FILTER_DATE_TODAY && delta === 0) return true
        if (token === CUSTOM_FILTER_DATE_UPCOMING && delta > 0) return true
        break
      }
      case 'number': {
        const n = parseNumber(token)
        if (n !== null && n === value) return true
        break
      }
      default:
        if (value !== null && valueTexts(value).some((v) => v.toLowerCase() === token.toLowerCase())) return true
    }
  }
  return false
}

/**
 * Builds a predicate for every active custom property filter of `entityType` (AND across
 * keys), or `null` when none is active so callers can skip the check.
 */
export function createCustomPropertyFilterPredicate(
  filters: CustomPropertyFilters | undefined,
  defs: readonly CustomPropertyDef[] | undefined,
  entityType: EntityType,
  today: Date,
  dateFormat: string | undefined
): ((entity: { customProperties: Record<string, string> }) => boolean) | null {
  const active = getActiveCustomPropertyFilters(filters, defs, entityType)
  if (active.length === 0) return null
  return (entity) =>
    active.every(({ def, tokens }) =>
      matchesCustomPropertyFilter(def, entity.customProperties[def.key], tokens, today, dateFormat)
    )
}

export interface CustomFilterChoice {
  token: string
  label: string
  /** Swatch for select options. */
  color?: string
}

/**
 * The choices a filter UI offers for `def`: select options (plus values found on entities
 * that are not configured options), checked/unchecked, relative date buckets, or up to
 * `MAX_CUSTOM_FILTER_VALUE_CHOICES` distinct values for free-form types; then "has a value"
 * (except checkbox/select types) and "empty".
 */
export function getCustomPropertyFilterChoices(
  def: CustomPropertyDef,
  entities: Iterable<{ customProperties: Record<string, string> }>
): CustomFilterChoice[] {
  if (def.type === 'checkbox') {
    return fixedFilterChoices(def.type, [CUSTOM_FILTER_CHECKED, CUSTOM_FILTER_UNCHECKED])
  }
  if (def.type === 'date') {
    return fixedFilterChoices(def.type, [
      CUSTOM_FILTER_DATE_PAST,
      CUSTOM_FILTER_DATE_TODAY,
      CUSTOM_FILTER_DATE_UPCOMING,
      CUSTOM_FILTER_ANY,
      CUSTOM_FILTER_EMPTY,
    ])
  }

  const seen = new Map<string, string>()
  for (const entity of entities) {
    const value = readCustomPropertyValue(def, entity.customProperties[def.key])
    if (value === null) continue
    for (const v of valueTexts(value)) {
      if (!seen.has(v.toLowerCase())) seen.set(v.toLowerCase(), v)
    }
  }

  if (hasOptions(def.type)) {
    const choices: CustomFilterChoice[] = (def.options ?? []).map((o) => ({
      token: o.value,
      label: o.value,
      ...(o.color ? { color: o.color } : {}),
    }))
    const configured = new Set(choices.map((c) => c.token.toLowerCase()))
    const extra = [...seen.entries()]
      .filter(([lower]) => !configured.has(lower))
      .map(([, v]) => v)
      .sort((a, b) => NATURAL_COLLATOR.compare(a, b))
    for (const v of extra) choices.push({ token: v, label: v })
    choices.push(...fixedFilterChoices(def.type, [CUSTOM_FILTER_EMPTY]))
    return choices
  }

  const values = [...seen.values()]
  if (def.type === 'number') values.sort((a, b) => Number(a) - Number(b))
  else values.sort((a, b) => NATURAL_COLLATOR.compare(a, b))
  return [
    ...values.slice(0, MAX_CUSTOM_FILTER_VALUE_CHOICES).map((v) => ({ token: v, label: v })),
    ...fixedFilterChoices(def.type, [CUSTOM_FILTER_ANY, CUSTOM_FILTER_EMPTY]),
  ]
}

/**
 * Label of a filter token (chips): the matching choice's label, else the token itself (a Page link
 * page that is a Task/Project as `T-1 Title`).
 */
export function formatCustomFilterTokenLabel(def: CustomPropertyDef, token: string): string {
  const fixed = fixedFilterTokenLabels(def.type)[token]
  if (fixed !== undefined) return fixed
  return def.type === 'page-link' ? formatPageDisplayName(token) : token
}

// =============================================================================
// Sorting
// =============================================================================

export const CUSTOM_PROPERTY_SORT_PREFIX = 'prop:'

/** The `sortBy` value that sorts by `key`. */
export function customPropertySortBy(key: string): CustomPropertySortBy {
  return `${CUSTOM_PROPERTY_SORT_PREFIX}${key}`
}

/**
 * The property key of a `prop:<key>` sort (normalized), else `null`. Accepts any case for the
 * prefix; the key must already be a valid, non-reserved key.
 */
export function parseCustomPropertySortBy(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const clean = raw.trim()
  if (clean.slice(0, CUSTOM_PROPERTY_SORT_PREFIX.length).toLowerCase() !== CUSTOM_PROPERTY_SORT_PREFIX) {
    return null
  }
  const key = normalizeCustomPropertyKey(clean.slice(CUSTOM_PROPERTY_SORT_PREFIX.length))
  return key && !isReservedPropertyKey(key) ? key : null
}

export function isCustomPropertySortBy(raw: unknown): raw is CustomPropertySortBy {
  return parseCustomPropertySortBy(raw) !== null
}

/** Precomputed sort key: `num` first, then `str` (collated); `null` = no value (sorts last). */
export interface CustomPropertySortKey {
  num: number
  str: string
}

/**
 * Sort key of a raw value: numbers and dates (day precision) by value, checkboxes unchecked
 * before checked, select types by option order (values that are not options after them, by
 * name; multi-select by its first value), text and page links by name, links by title or URL.
 */
export function customPropertySortKey(
  def: CustomPropertyDef,
  raw: string | null | undefined,
  today: Date = new Date(),
  dateFormat?: string
): CustomPropertySortKey | null {
  const value = readCustomPropertyValue(def, raw)
  if (value === null) return null
  switch (def.type) {
    case 'number':
      return { num: value as number, str: '' }
    case 'checkbox':
      return { num: value === true ? 1 : 0, str: '' }
    case 'date': {
      const parsed = parsePlaintextDate(String(value), today, dateFormat)
      return parsed ? { num: startOfLocalDay(parsed).getTime(), str: '' } : null
    }
    case 'select':
    case 'multi-select': {
      const first = Array.isArray(value) ? value[0] : String(value)
      const options = def.options ?? []
      const idx = options.findIndex((o) => o.value.toLowerCase() === first.toLowerCase())
      return {
        num: idx >= 0 ? idx : options.length,
        str: Array.isArray(value) ? value.join(', ') : first,
      }
    }
    default:
      return { num: 0, str: valueTexts(value).join(', ') }
  }
}

/** Compares two sort keys, `null` last in both directions. */
export function compareCustomPropertySortKeys(
  a: CustomPropertySortKey | null,
  b: CustomPropertySortKey | null,
  dir: number
): number {
  if (a === null && b === null) return 0
  if (a === null) return 1
  if (b === null) return -1
  if (a.num !== b.num) return dir * (a.num < b.num ? -1 : 1)
  return dir * NATURAL_COLLATOR.compare(a.str, b.str)
}

/** Sort option label: `<label>`, or the key itself when it has no definition. */
export function getCustomPropertySortLabel(
  sortBy: string,
  defs: readonly CustomPropertyDef[] | undefined
): string | null {
  const key = parseCustomPropertySortBy(sortBy)
  if (!key) return null
  return (defs ?? []).find((d) => d.key === key)?.label ?? key
}

// =============================================================================
// Key renames
// =============================================================================

/**
 * Renamed definition keys (`old key -> new key`, both normalized), as Settings saves them when a
 * property's name (and so its derived key) changes. Applied to Task/Project Block 1 lines
 * (`patchPropertiesContent`'s `renameKeys`) and to the filters/sorts below; never to other pages.
 */
export type CustomPropertyKeyRenames = ReadonlyMap<string, string>

/** A key rename as Settings saves it; `appliesTo` is the renamed definition's. */
export interface CustomPropertyKeyRename {
  from: string
  to: string
  appliesTo: CustomPropertyAppliesTo
}

/** The renames (`from -> to`) that apply to each entity type, by the definition's `appliesTo`. */
export function customPropertyKeyRenameMaps(
  renames: readonly CustomPropertyKeyRename[]
): Record<EntityType, Map<string, string>> {
  const mapFor = (entityType: EntityType) =>
    new Map(renames.filter((r) => r.appliesTo === 'both' || r.appliesTo === entityType).map((r) => [r.from, r.to]))
  return { task: mapFor('task'), project: mapFor('project') }
}

/** `filters` with renamed keys moved (a rename onto a key that already has tokens merges them). */
export function renameCustomPropertyFilterKeys(
  filters: CustomPropertyFilters | undefined,
  renames: CustomPropertyKeyRenames
): CustomPropertyFilters | undefined {
  if (!filters || renames.size === 0) return filters
  if (!Object.keys(filters).some((k) => renames.has(k))) return filters
  const out: CustomPropertyFilters = {}
  for (const [key, tokens] of Object.entries(filters)) {
    const next = renames.get(key) ?? key
    out[next] = Array.from(new Set([...(out[next] ?? []), ...tokens]))
  }
  return out
}

/** A `prop:<old>` sort rewritten to `prop:<new>`; any other value is returned unchanged. */
export function renameCustomPropertySortBy<T extends string>(
  sortBy: T,
  renames: CustomPropertyKeyRenames
): T | CustomPropertySortBy {
  const key = parseCustomPropertySortBy(sortBy)
  const next = key ? renames.get(key) : undefined
  return next ? customPropertySortBy(next) : sortBy
}

/**
 * A filter state (Task or Project, live or saved) with `customFilters` and a `prop:<key>`
 * sort following `renames`. Returns the same object when nothing changed.
 */
export function renameCustomPropertyKeysInFilter<
  F extends { customFilters?: CustomPropertyFilters; sortBy: string },
>(filter: F, renames: CustomPropertyKeyRenames): F {
  if (renames.size === 0) return filter
  const customFilters = renameCustomPropertyFilterKeys(filter.customFilters, renames)
  const sortBy = renameCustomPropertySortBy(filter.sortBy, renames)
  if (customFilters === filter.customFilters && sortBy === filter.sortBy) return filter
  const next = { ...filter, sortBy }
  if (customFilters) next.customFilters = customFilters
  else delete next.customFilters
  return next
}

function formatTag(value: string): string {
  return /[\s#,[\]]/.test(value) ? `#[[${value}]]` : `#${value}`
}

/**
 * The page property a page created as a Page link value gets so it matches `filter` (the first
 * value for `one-of`): `tags:: #Person` (`#[[Big Co]]` with spaces) or `quarter:: [[2026-Q4]]`.
 */
export function pageFilterPagePropertyLine(filter: CustomPropertyPageFilter): { key: string; value: string } | null {
  const first = filter.values[0]
  if (!first) return null
  if (filter.kind === 'tag') return { key: 'tags', value: formatTag(first) }
  return filter.property ? { key: filter.property, value: toWikiLink(first) } : null
}

/** "Page [[Page]] does not match tag #Person" (or `any of tags`, or the property form). */
export function describePageFilterMismatch(pageName: string, filter: CustomPropertyPageFilter): string {
  const many = filter.operator === 'one-of' && filter.values.length > 1
  const what =
    filter.kind === 'tag'
      ? `${many ? 'any of tags' : 'tag'} ${filter.values.map(formatTag).join(', ')}`
      : `${many ? 'any of' : 'property'} ${filter.property}:: ${filter.values.join(many ? ' / ' : '')}`
  return `Page ${toWikiLink(pageName)} does not match ${what}`
}
