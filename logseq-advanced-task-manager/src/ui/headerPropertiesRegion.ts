/**
 * The properties region of a Task / Project detail header. Default width (RED-3): a two-cell grid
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
 * **Compact form (RED-4)**, whenever the entity mount is below 350px wide, in the main view or the
 * Right Sidebar alike (`ENTITY_COMPACT_HEADER_QUERY` / `ENTITY_COMPACT_HEADER_RULES` in
 * `styles.ts`; the sidebar is responsive, never compact by itself): the same region DOM is
 * restyled, so crossing the breakpoint never re-renders. A full-width `▸ Properties (N)` /
 * `▾ Properties (N)` arrow toggle (`.latm-props-section-toggle`, the region's first child, hidden
 * at Default width; `N` counts every populated built-in and custom property, RED-9) replaces the pills row and the table toggle (both hidden). Collapsed, every
 * property (built-in and custom) is hidden behind it; expanded, the left cell's unified table
 * shows below it with a narrower label column (`--latm-header-props-label-width`: 124px at
 * Default, 96px compact). Both toggles flip the same persisted `propsExpanded`.
 *
 * **Side panel toggle (RED-6, main view only):** when the view state has `onToggleSidePanel`, the
 * right cell also holds the side panel button (`createSidePanelToggle`), right of the table toggle.
 * CSS shows it only while the page is at least 860px wide (`ENTITY_WIDE_RULES` in `styles.ts`).
 * With the side panel open, the whole region is hidden by CSS and the right rail
 * (`ui/entityRail.ts`) shows the always visible Properties table instead; the region stays
 * rendered, so opening/closing the panel or crossing 860px never re-renders.
 */

import { countPopulatedCustomProperties, countPopulatedEntityProperties } from '../model/customProperties'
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

/**
 * The expanded table's label column width as set on the table: read from the region's
 * `--latm-header-props-label-width` (124px at Default, 96px in the compact form, `styles.ts`), so
 * the breakpoint is CSS-only. Falls back to the Default width.
 */
export const HEADER_PROPS_TABLE_LABEL_WIDTH_VALUE = `var(--latm-header-props-label-width, ${HEADER_PROPS_TABLE_LABEL_WIDTH})`

/** Compact `▸ Properties` section toggle: its label and tooltips. */
export const PROPS_SECTION_LABEL = 'Properties'
export const PROPS_SECTION_EXPAND_TITLE = 'Show all properties'
export const PROPS_SECTION_COLLAPSE_TITLE = 'Hide all properties'

/** Toggle tooltip while collapsed / expanded (spec copy). */
export const PROPS_TOGGLE_EXPAND_TITLE = 'Expand all properties into Notion table'
export const PROPS_TOGGLE_COLLAPSE_TITLE = 'Collapse properties back to pills'

/** Per-view session state the region reads and writes (Task / Project view state). */
export interface HeaderPropertiesViewState {
  /** Whether the expanded table shows empty custom properties (session-only, per view). */
  propsShowEmpty?: boolean
  /** Main view only (RED-6): toggles the side panel; adds the side panel button when set. */
  onToggleSidePanel?: () => void
}

export interface HeaderPropertiesRegionOptions {
  /** Builds the collapsed single-line built-in pills row; called only while collapsed. */
  renderPills: () => HTMLElement
  viewState: HeaderPropertiesViewState
}

/** Which of the region's two `propsExpanded` toggles a button is. */
type PropsToggleKind = 'table' | 'section'

/**
 * The entity and toggle that had keyboard focus when it was used, so the re-rendered header can
 * give the matching new toggle focus back (the old button is dropped with the rest of the header).
 */
const pendingToggleFocus = new WeakMap<Document, string>()

/** The toggles one re-render pass built for a claimed focus entry (see `bindPropsExpandedToggle`). */
interface FocusCandidates {
  key: string
  buttons: HTMLButtonElement[]
}
const focusCandidates = new WeakMap<Document, FocusCandidates>()

const focusKey = (entity: Entity, kind: PropsToggleKind) => `${kind}:${entity.entityType}:${entity.lowerName}`

/**
 * Makes `btn` flip the entity's persisted `propsExpanded` on click (RED-2,
 * `EntityMutations.updateEntityPropsExpanded`: one Block 1 `latm` write, no `edited::` stamp), and
 * takes focus back if this toggle had it when the previous header was clicked.
 */
function bindPropsExpandedToggle(ctx: UiContext, entity: Entity, btn: HTMLButtonElement, kind: PropsToggleKind): void {
  const { doc } = ctx
  stopEvents(btn, ['mousedown', 'mouseup'])
  btn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    const current = latestEntity(ctx, entity)
    const key = focusKey(current, kind)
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

  const ownKey = focusKey(entity, kind)
  let batch = focusCandidates.get(doc)
  if (pendingToggleFocus.get(doc) === ownKey || batch?.key === ownKey) {
    // Claim the entry now (before the write settles and `clearStale` would drop it). The same
    // entity can be open twice (main view and Right Sidebar; `refreshMounted` re-renders both in
    // one pass) with this toggle hidden in one of them (e.g. `▸ Properties` at Default width), so
    // every matching toggle of the pass is collected and, once the headers are in the document,
    // the first one that is shown takes focus; hidden ones never do.
    pendingToggleFocus.delete(doc)
    if (batch?.key !== ownKey) {
      const created: FocusCandidates = { key: ownKey, buttons: [] }
      batch = created
      focusCandidates.set(doc, created)
      queueMicrotask(() => {
        if (focusCandidates.get(doc) === created) focusCandidates.delete(doc)
        created.buttons.find(isShown)?.focus()
      })
    }
    batch.buttons.push(btn)
  }
}

/** Whether `el` is in the document and not hidden by `display: none` on it or an ancestor. */
function isShown(el: HTMLElement): boolean {
  if (!el.isConnected) return false
  if (typeof el.checkVisibility === 'function') return el.checkVisibility()
  // Fallback for environments without checkVisibility (older engines, jsdom): use the element's
  // own realm (the plugin renders into the host document from its iframe).
  const win = el.ownerDocument.defaultView
  if (!win) return true
  for (let node: Element | null = el; node; node = node.parentElement) {
    if (win.getComputedStyle(node).display === 'none') return false
  }
  return true
}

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

  bindPropsExpandedToggle(ctx, entity, btn, 'table')
  return btn
}

/**
 * The compact form's full-width `▸ Properties (N)` / `▾ Properties (N)` arrow toggle (see the
 * module comment); hidden by CSS at Default width. `N` counts every populated row of the unified
 * table, built-ins included (`countPopulatedEntityProperties`, RED-9), unlike the Default-width
 * table toggle's custom-only badge. Any property edit re-renders the header, so it stays current.
 */
export function createPropsSectionToggle(ctx: UiContext, entity: Entity): HTMLButtonElement {
  const { doc, store } = ctx
  const expanded = entity.propsExpanded
  const count = countPopulatedEntityProperties(store.settings.customProperties, entity)
  const btn = doc.createElement('button')
  btn.type = 'button'
  btn.className = 'latm-props-section-toggle forbid-edit'
  btn.setAttribute('data-latm-props-section-toggle', expanded ? 'expanded' : 'collapsed')
  btn.setAttribute('aria-expanded', String(expanded))
  btn.title = expanded ? PROPS_SECTION_COLLAPSE_TITLE : PROPS_SECTION_EXPAND_TITLE
  const label = doc.createElement('span')
  label.className = 'latm-props-section-label'
  label.textContent = PROPS_SECTION_LABEL
  const countEl = doc.createElement('span')
  countEl.className = 'latm-props-section-count'
  countEl.setAttribute('data-latm-props-section-count', String(count))
  countEl.textContent = `(${count})`
  btn.setAttribute('aria-label', `${PROPS_SECTION_LABEL} (${count} ${count === 1 ? 'property' : 'properties'} set)`)
  btn.append(createUiIcon(doc, expanded ? 'chevronDown' : 'chevronRight', 13), label, countEl)
  bindPropsExpandedToggle(ctx, entity, btn, 'section')
  return btn
}

/** Side panel button tooltips (RED-6). */
export const SIDE_PANEL_OPEN_TITLE = 'Show properties in side panel'
export const SIDE_PANEL_CLOSE_TITLE = 'Hide side panel'

/**
 * The side panel button (RED-6): `open` in the header's table toggle cell (panel closed), `close`
 * in the right rail's Properties heading (panel open). Each is only shown in its own state (CSS),
 * so neither re-renders on a toggle; `onToggle` flips the main view's panel.
 */
export function createSidePanelToggle(
  doc: Document,
  action: 'open' | 'close',
  onToggle: () => void
): HTMLButtonElement {
  const btn = doc.createElement('button')
  btn.type = 'button'
  btn.className = `latm-side-panel-toggle${action === 'close' ? ' latm-side-panel-toggle-active' : ''} forbid-edit`
  btn.setAttribute('data-latm-side-panel-toggle', action)
  btn.setAttribute('aria-expanded', String(action === 'close'))
  btn.title = action === 'open' ? SIDE_PANEL_OPEN_TITLE : SIDE_PANEL_CLOSE_TITLE
  btn.setAttribute('aria-label', btn.title)
  btn.appendChild(createUiIcon(doc, 'openPanel', 14))
  stopEvents(btn, ['mousedown', 'mouseup'])
  btn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    onToggle()
  })
  return btn
}

/** Renders `entity`'s properties region, Default and compact forms (see the module comment). */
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
          labelWidth: HEADER_PROPS_TABLE_LABEL_WIDTH_VALUE,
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
  if (opts.viewState.onToggleSidePanel) {
    toggleCell.appendChild(createSidePanelToggle(doc, 'open', opts.viewState.onToggleSidePanel))
  }

  region.append(createPropsSectionToggle(ctx, entity), main, toggleCell)
  return region
}
