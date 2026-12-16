/**
 * Option edits (U-29): what the option picker's edit menu Rename / Delete do for labels and
 * custom `select` / `multi-select` options. Each edit runs, in order:
 * 1. one `[[Tasks]]` graph-state patch (synchronous, so pickers and pills update at once):
 *    labels move/drop their `labelColors` override; options are renamed/removed in the
 *    property definition (keeping position and color); saved views (Task + Project) and the
 *    persisted Hub view have the value renamed/removed in their label / `customFilters` tokens;
 * 2. the same filter rewrite on the live state of every mounted Hub
 *    (`ctx.rewriteLiveHubFilters`), which is never re-read from `hubViewState`;
 * 3. the graph-wide Block 1 rewrite (`EntityMutations.rewriteLabelOnEntities` /
 *    `rewriteCustomOptionOnEntities`: one write per affected page, graph-epoch guarded), then a
 *    toast with the count (or the failed pages).
 * Step 1 lands before step 3 so pickers, pills and Hubs show the edit at once. If step 3 stops
 * early (graph switch) or some pages fail, those pages keep the old value while the state uses
 * the new one; the warning toast lists them, and the old value can still be renamed or deleted
 * there like any hand-typed value.
 * A custom property's last configured option can't be deleted (Settings requires one):
 * `deleteBlockedReason` says so. Hand-typed values that are not configured options are renamed
 * or removed on pages and filters only.
 */
import { findCustomPropertyDef, readCustomPropertyOptionValues, sanitizeCustomPropertyOptionValue } from '../model/customProperties'
import {
  applyOptionChangeToDefs,
  applyOptionChangeToFilter,
  applyOptionChangeToLabelColors,
  customOptionFilterTarget,
  listHasValue,
  rewriteViewStateForOptionChange,
  sanitizeLabelValue,
  type OptionChange,
  type OptionFilterTarget,
} from '../model/optionEdits'
import type { CustomPropertyDef, EntityRecord, GraphState } from '../model/types'
import type { OptionRewriteResult } from '../data/mutations'
import { hasEntityPageName } from '../model/naming'
import { reportFailure } from '../reportFailure'
import type { UiContext } from './context'
import type { OptionUsage } from './optionEditMenu'
import type { OptionEditHandlers } from './pickers'
import { persistGraphStatePatch } from './sortUi'

export type OptionEditContext = Pick<
  UiContext,
  'store' | 'mutations' | 'showToast' | 'saveGraphState' | 'rewriteLiveHubFilters'
>

/** Tasks / Projects for which `holds` is true, counting the records the page rewrite writes. */
function countUsage(ctx: OptionEditContext, holds: (entity: EntityRecord) => boolean): OptionUsage {
  const count = (records: readonly EntityRecord[]) => records.filter((e) => hasEntityPageName(e) && holds(e)).length
  return { tasks: count(ctx.store.getAllTasks()), projects: count(ctx.store.getAllProjects()) }
}

/** Toast for a finished page rewrite: counts, or the pages that failed. */
function reportRewrite(ctx: OptionEditContext, change: OptionChange, res: OptionRewriteResult): void {
  if (res.failedPages.length > 0) {
    const n = res.failedPages.length
    ctx.showToast(
      `Could not update ${n} page${n === 1 ? '' : 's'}: ${res.failedPages.slice(0, 3).join(', ')}${n > 3 ? ', ...' : ''}`,
      'warning'
    )
    return
  }
  const pages = `${res.updatedCount} task${res.updatedCount === 1 ? '' : 's'}/project${res.updatedCount === 1 ? '' : 's'}`
  ctx.showToast(
    change.to === null
      ? `Deleted "${change.from}"${res.updatedCount > 0 ? ` from ${pages}` : ''}`
      : `Renamed "${change.from}" to "${change.to}"${res.updatedCount > 0 ? ` on ${pages}` : ''}`,
    'success'
  )
}

/** Steps 1-2 shared by both kinds: view state + live Hubs (`extra` adds the kind's own fields). */
function applyStateChange(
  ctx: OptionEditContext,
  target: OptionFilterTarget,
  change: OptionChange,
  extra: Partial<GraphState>
): void {
  const patch = { ...extra, ...rewriteViewStateForOptionChange(ctx.store.settings, target, change) }
  // Before saving: the save re-renders mounted Hubs from their own filter state.
  ctx.rewriteLiveHubFilters?.(
    (f) => applyOptionChangeToFilter(f, 'task', target, change),
    (f) => applyOptionChangeToFilter(f, 'project', target, change)
  )
  if (Object.keys(patch).length > 0) persistGraphStatePatch(ctx, patch)
  // Nothing saved: still re-render mounted Hubs, whose live filters may have changed.
  else ctx.store.notify()
}

/** Renames (`to`) or deletes (`to: null`) a label across the graph (see the file header). */
export function applyLabelChange(ctx: OptionEditContext, change: OptionChange): Promise<void> {
  const current = ctx.store.settings.labelColors
  const labelColors = applyOptionChangeToLabelColors(current, change)
  applyStateChange(ctx, { kind: 'label' }, change, labelColors === current ? {} : { labelColors })
  return ctx.mutations.rewriteLabelOnEntities(change).then((res) => reportRewrite(ctx, change, res))
}

/**
 * Renames or deletes an option of custom property `key` across the graph. A delete of the
 * property's last configured option is refused (rejects, nothing changed).
 */
export function applyCustomOptionChange(ctx: OptionEditContext, key: string, change: OptionChange): Promise<void> {
  const defs = ctx.store.settings.customProperties
  const def = defs.find((d) => d.key === key)
  if (!def) return Promise.reject(new Error(`Unknown property "${key}".`))
  const nextDefs = applyOptionChangeToDefs(defs, key, change)
  if (nextDefs === null) return Promise.reject(new Error(LAST_OPTION_MESSAGE))
  applyStateChange(
    ctx,
    customOptionFilterTarget(def),
    change,
    nextDefs === defs ? {} : { customProperties: [...nextDefs] }
  )
  return ctx.mutations.rewriteCustomOptionOnEntities(key, change).then((res) => reportRewrite(ctx, change, res))
}

const LAST_OPTION_MESSAGE = 'A property needs at least one option. Add another option in Settings before deleting this one.'

/** The option picker's `edit` handlers for labels. */
export function labelEditHandlers(
  ctx: OptionEditContext,
  extra: Pick<OptionEditHandlers, 'onSelectionEdited'> = {}
): OptionEditHandlers {
  return {
    sanitize: sanitizeLabelValue,
    rename: (from, to) => reportFailure(ctx, applyLabelChange(ctx, { from, to }), 'Rename failed'),
    usage: (value) => countUsage(ctx, (e) => listHasValue(e.labels, value)),
    remove: (value) => reportFailure(ctx, applyLabelChange(ctx, { from: value, to: null }), 'Delete failed'),
    ...extra,
  }
}

/** The option picker's `edit` handlers for custom property `def`'s options (and hand-typed values). */
export function customOptionEditHandlers(
  ctx: OptionEditContext,
  def: Pick<CustomPropertyDef, 'key'>,
  extra: Pick<OptionEditHandlers, 'onSelectionEdited'> = {}
): OptionEditHandlers {
  const { key } = def
  /** The values `entity` holds for `key` (definitions resolved once per call, per entity type). */
  const valueReader = () => {
    const defs = ctx.store.settings.customProperties
    const defFor = { task: findCustomPropertyDef(defs, key, 'task'), project: findCustomPropertyDef(defs, key, 'project') }
    return (e: EntityRecord): string[] => {
      const d = defFor[e.entityType]
      return d ? readCustomPropertyOptionValues(d, e.customProperties[key]) : []
    }
  }
  return {
    sanitize: sanitizeCustomPropertyOptionValue,
    valuesInUse: () => {
      const read = valueReader()
      return [...ctx.store.getAllTasks(), ...ctx.store.getAllProjects()].flatMap(read)
    },
    rename: (from, to) => reportFailure(ctx, applyCustomOptionChange(ctx, key, { from, to }), 'Rename failed'),
    usage: (value) => {
      const read = valueReader()
      return countUsage(ctx, (e) => listHasValue(read(e), value))
    },
    deleteBlockedReason: (value) =>
      applyOptionChangeToDefs(ctx.store.settings.customProperties, key, { from: value, to: null }) === null
        ? LAST_OPTION_MESSAGE
        : null,
    remove: (value) =>
      reportFailure(ctx, applyCustomOptionChange(ctx, key, { from: value, to: null }), 'Delete failed'),
    ...extra,
  }
}
