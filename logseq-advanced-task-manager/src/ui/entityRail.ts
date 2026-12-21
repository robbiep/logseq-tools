/**
 * The Wide layout's sticky right rail of a Task / Project detail page.
 *
 * `PageViewsManager` mounts it in the MAIN view only, as a sibling
 * `<aside data-latm-mount="entity-rail" class="forbid-edit latm-entity-rail">` appended directly
 * inside Logseq's `.page` (never wrapping or moving `.page-blocks-inner`, `.references` or any
 * other React-owned node), and renders it on the same `store.version` cadence as the header while it shows.
 * CSS (`ENTITY_WIDE_RULES` in `styles.ts`, gated on `.latm-entity-wide` toggled by
 * `PageViewsManager`'s `ResizeObserver` on `#main-content-container`) shows it only while the side
 * panel is open (`.latm-entity-side-panel` on `.page`, off by default) AND the page container is at
 * least 860px wide, as the second column of `.latm-entity-page`'s grid, starting at the
 * top (`--latm-rail-offset: 0px`, sticky at `top: 0`) with its body pushed down by the
 * header card's border + top padding so the Properties/actions row lines up with the identity
 * row; otherwise it is
 * `display: none` and the header's own Default / compact properties region shows, and
 * the mount is kept empty (`PageViewsManager.syncEntityRail`).
 *
 * Contents:
 * - **Actions** (`[data-latm-rail-actions]`): right-aligned on the Properties
 *   heading's row (`.latm-rail-props-head`), level with the left header card's identity row,
 *   holding the entity's `...` actions menu button
 *   (`createEntityMenuButton`, the same detail-page context menu as the header's, whose button
 *   CSS hides while the split view shows) and the side panel's close button
 *   (`createSidePanelToggle(..., 'close', viewState.onToggleSidePanel)`).
 * - **Body** (`[data-latm-rail-body]`): the rail's only child, holding the sections
 *   below behind the rail's left divider, which starts at the Properties row.
 * - **Properties** (`[data-latm-rail-section="properties"]`): the heading + actions row, then the
 *   always-visible unified Properties
 *   table (`renderEntityPropertiesTable`: built-ins in order, custom properties, the
 *   `+ N empty` / `Hide N empty` toggle) with a 96px label column. The empty toggle's state is the
 *   caller's per-view `propsShowEmpty` (shared with the header's expanded table).
 * - **Details** (`[data-latm-rail-section="details"]`): `Created`, `Edited`, `Last changed` and,
 *   only for a clone, `Clones` (`createEntityDetailRows`, shared with the `(i)` Page Info popover).
 *
 * The rail holds no timers of its own (dialogs it opens register themselves in
 * `popoverManager.ts`). Its resources are the Properties table's responsive fit observer
 * and an open `...` menu anchored to its button: each render drops both first, and hosts
 * call `releaseEntityRail` on the mount before hiding (panel close) or removing it.
 */

import type { ProjectRecord, TaskRecord } from '../model/types'
import type { UiContext } from './context'
import { closeEntityContextMenuIn, createEntityMenuButton } from './entityContextMenu'
import { capturePropsTableFocus, renderEntityPropertiesTable } from './entityPropertiesTable'
import { createSidePanelToggle, type HeaderPropertiesViewState } from './headerPropertiesRegion'
import { createEntityDetailRows } from './pageInfoPopover'
import { destroyPropsTableFitsIn } from './propsRowFit'

/** Label column width of the rail's Properties table (spec: 96px). */
export const ENTITY_RAIL_LABEL_WIDTH = '96px'

/** Renders `entity`'s rail into `container` (the `entity-rail` mount), replacing its contents. */
export function renderEntityRail(
  container: HTMLElement,
  ctx: UiContext,
  entity: TaskRecord | ProjectRecord,
  viewState: HeaderPropertiesViewState
): void {
  const { doc } = ctx
  const restorePropsFocus = capturePropsTableFocus(container)
  // The menu and table being replaced: the menu closes, the table stops re-fitting.
  releaseEntityRail(container)

  const actions = doc.createElement('div')
  actions.className = 'latm-rail-actions'
  actions.setAttribute('data-latm-rail-actions', '')
  actions.appendChild(createEntityMenuButton(ctx, entity))
  if (viewState.onToggleSidePanel) {
    actions.appendChild(createSidePanelToggle(doc, 'close', viewState.onToggleSidePanel))
  }

  // The Properties heading and the actions share one row (heading left, actions right), level
  // with the left header card's identity row.
  const propsHead = doc.createElement('div')
  propsHead.className = 'latm-rail-props-head'
  propsHead.append(createHeading(doc, 'Properties'), actions)

  const props = doc.createElement('section')
  props.className = 'latm-rail-section'
  props.setAttribute('data-latm-rail-section', 'properties')
  props.append(
    propsHead,
    renderEntityPropertiesTable(ctx, entity, {
      labelWidth: ENTITY_RAIL_LABEL_WIDTH,
      showEmpty: viewState.propsShowEmpty === true,
      onToggleShowEmpty: (showEmpty) => {
        viewState.propsShowEmpty = showEmpty
      },
    })
  )

  const details = doc.createElement('section')
  details.className = 'latm-rail-section latm-rail-details'
  details.setAttribute('data-latm-rail-section', 'details')
  details.append(createHeading(doc, 'Details'), ...createEntityDetailRows(ctx, entity))

  // The sections sit in a body that carries the rail's left divider, which starts at the
  // Properties row.
  const body = doc.createElement('div')
  body.className = 'latm-rail-body'
  body.setAttribute('data-latm-rail-body', '')
  body.append(props, details)

  container.replaceChildren(body)
  restorePropsFocus()
}

/**
 * Releases what a rendered rail holds: closes a `...` menu opened from its actions row and stops
 * its Properties table's fit observer. Call before re-rendering, hiding or removing `container`.
 */
export function releaseEntityRail(container: HTMLElement): void {
  closeEntityContextMenuIn(container)
  destroyPropsTableFitsIn(container)
}

function createHeading(doc: Document, text: string): HTMLElement {
  const heading = doc.createElement('div')
  heading.className = 'latm-rail-heading'
  heading.textContent = text
  return heading
}
