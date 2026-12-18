/**
 * The Default-width properties region of a Task / Project detail header (RED-3): a two-cell grid
 * row (`.latm-header-props[data-latm-header-props="collapsed" | "expanded"]`,
 * `grid-template-columns: minmax(0, 1fr) auto; align-items: start`).
 *
 * - **Right cell** (`.latm-header-props-toggle-cell`), the same in both states: the compact
 *   Properties table toggle (`createPropsTableToggle`): a `table` icon and the number of custom
 *   properties holding a value (`countPopulatedCustomProperties`), highlighted while expanded.
 *   A click flips the entity's persisted `propsExpanded` (RED-2,
 *   `EntityMutations.updateEntityPropsExpanded`: one Block 1 `latm` write, no `edited::` stamp);
 *   its optimistic store update re-renders the header in the new state.
 * - **Left cell** (`.latm-header-props-main`):
 *   - collapsed (`!entity.propsExpanded`, the default): the caller's single-line built-in pills
 *     row (`renderPills`, `.latm-meta-bar.latm-meta-bar-single`: never wraps; custom properties
 *     are not shown as pills, only counted on the toggle);
 *   - expanded: the unified single-column Properties table (`renderEntityPropertiesTable`) with
 *     the built-in AND custom properties. Its `+ N empty` / `Hide N empty` state is session-only
 *     and lives in the caller's per-view state (`propsShowEmpty`), so re-renders keep it.
 *
 * The Right Sidebar / narrow (`▸ Properties`, RED-4) and Wide (right rail, RED-6) layouts are
 * not handled here.
 */

import { countPopulatedCustomProperties } from '../model/customProperties'
import type { ProjectRecord, TaskRecord } from '../model/types'
import { reportFailure } from '../reportFailure'
import type { UiContext } from './context'
import { renderEntityPropertiesTable } from './entityPropertiesTable'
import { latestEntity } from './entityPropertyDialogs'
import { createUiIcon } from './icons'
import { stopEvents } from './popoverPosition'

type Entity = TaskRecord | ProjectRecord

/** Label column width of the expanded Default-width table (spec: 124px). */
export const HEADER_PROPS_TABLE_LABEL_WIDTH = '124px'

/** Toggle tooltip while collapsed / expanded (spec copy). */
export const PROPS_TOGGLE_EXPAND_TITLE = 'Expand all properties into Notion table'
export const PROPS_TOGGLE_COLLAPSE_TITLE = 'Collapse properties back to pills'

/** Per-view session state the region reads and writes (Task / Project view state). */
export interface HeaderPropertiesViewState {
  /** Whether the expanded table shows empty custom properties (session-only, per view). */
  propsShowEmpty?: boolean
}

export interface HeaderPropertiesRegionOptions {
  /** Builds the collapsed single-line built-in pills row; called only while collapsed. */
  renderPills: () => HTMLElement
  viewState: HeaderPropertiesViewState
}

/**
 * Entities whose toggle had keyboard focus when it was used, so the re-rendered header can give
 * the new toggle focus back (the old button is dropped with the rest of the header).
 */
const pendingToggleFocus = new WeakMap<Document, string>()

const focusKey = (entity: Entity) => `${entity.entityType}:${entity.lowerName}`

/** The Properties table toggle (see the module comment). */
export function createPropsTableToggle(ctx: UiContext, entity: Entity): HTMLButtonElement {
  const { doc, store } = ctx
  const expanded = entity.propsExpanded
  const count = countPopulatedCustomProperties(store.settings.customProperties, entity)

  const btn = doc.createElement('button')
  btn.type = 'button'
  btn.className = `latm-props-toggle${expanded ? ' latm-props-toggle-active' : ''} forbid-edit`
  btn.setAttribute('data-latm-props-toggle', expanded ? 'expanded' : 'collapsed')
  btn.setAttribute('aria-expanded', String(expanded))
  btn.title = expanded ? PROPS_TOGGLE_COLLAPSE_TITLE : PROPS_TOGGLE_EXPAND_TITLE
  btn.setAttribute(
    'aria-label',
    `${expanded ? 'Collapse properties' : 'Show all properties'} (${count} custom ${count === 1 ? 'property' : 'properties'} set)`
  )
  const badge = doc.createElement('span')
  badge.className = 'latm-props-toggle-count'
  badge.setAttribute('data-latm-props-toggle-count', String(count))
  badge.textContent = String(count)
  btn.append(createUiIcon(doc, 'table', 13), badge)

  stopEvents(btn, ['mousedown', 'mouseup'])
  btn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    const current = latestEntity(ctx, entity)
    const key = focusKey(current)
    if (doc.activeElement === btn) pendingToggleFocus.set(doc, key)
    const write = ctx.mutations.updateEntityPropsExpanded(current, !current.propsExpanded)
    // The optimistic store update re-renders the header (consuming the entry) before the write
    // settles. A no-op toggle re-renders nothing, so drop any entry left once it settles: a stale
    // one would pull focus to the toggle on some later, unrelated re-render.
    const clearStale = () => {
      if (pendingToggleFocus.get(doc) === key) pendingToggleFocus.delete(doc)
    }
    write.then(clearStale, clearStale)
    reportFailure(ctx, write, 'Could not save the Properties toggle')
  })

  if (pendingToggleFocus.get(doc) === focusKey(entity)) {
    pendingToggleFocus.delete(doc)
    // The header is built detached; focus once it is in the document.
    queueMicrotask(() => {
      if (btn.isConnected) btn.focus()
    })
  }
  return btn
}

/** Renders `entity`'s Default-width properties region (see the module comment). */
export function renderHeaderPropertiesRegion(
  ctx: UiContext,
  entity: Entity,
  opts: HeaderPropertiesRegionOptions
): HTMLDivElement {
  const { doc } = ctx
  const expanded = entity.propsExpanded
  const region = doc.createElement('div')
  region.className = 'latm-header-props forbid-edit'
  region.setAttribute('data-latm-header-props', expanded ? 'expanded' : 'collapsed')

  const main = doc.createElement('div')
  main.className = 'latm-header-props-main'
  main.appendChild(
    expanded
      ? renderEntityPropertiesTable(ctx, entity, {
          labelWidth: HEADER_PROPS_TABLE_LABEL_WIDTH,
          showEmpty: opts.viewState.propsShowEmpty === true,
          onToggleShowEmpty: (showEmpty) => {
            opts.viewState.propsShowEmpty = showEmpty
          },
        })
      : opts.renderPills()
  )

  const toggleCell = doc.createElement('div')
  toggleCell.className = 'latm-header-props-toggle-cell'
  toggleCell.appendChild(createPropsTableToggle(ctx, entity))

  region.append(main, toggleCell)
  return region
}
