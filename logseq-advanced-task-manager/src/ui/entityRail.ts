/**
 * The Wide layout's sticky right rail of a Task / Project detail page (RED-6).
 *
 * `PageViewsManager` mounts it in the MAIN view only, as a sibling
 * `<aside data-latm-mount="entity-rail" class="forbid-edit latm-entity-rail">` appended directly
 * inside Logseq's `.page` (never wrapping or moving `.page-blocks-inner`, `.references` or any
 * other React-owned node), and renders it on the same `store.version` cadence as the header.
 * CSS (`ENTITY_WIDE_QUERY` / `ENTITY_WIDE_RULES` in `styles.ts`) shows it only while the side panel
 * is open (`.latm-entity-side-panel` on `.page`, off by default) AND the page container is at
 * least 860px wide, as the second column of `.latm-entity-page`'s grid, pushed down by
 * `--latm-rail-offset` (40px) so its top lines up with the Tasks/Subtasks row; otherwise it is
 * `display: none` and the header's own Default / compact properties region shows, so toggling or
 * crossing the breakpoint never re-renders.
 *
 * Contents:
 * - **Properties** (`[data-latm-rail-section="properties"]`): its heading row carries the side
 *   panel's close button (`createSidePanelToggle(..., 'close', viewState.onToggleSidePanel)`),
 *   then the always-visible unified Properties
 *   table (`renderEntityPropertiesTable`, RED-2: built-ins in order, custom properties, the
 *   `+ N empty` / `Hide N empty` toggle) with a 96px label column. The empty toggle's state is the
 *   caller's per-view `propsShowEmpty` (shared with the header's expanded table).
 * - **Details** (`[data-latm-rail-section="details"]`): `Created`, `Edited`, `Last changed` and,
 *   only for a clone, `Clones` (`createEntityDetailRows`, shared with the `(i)` Page Info popover).
 *
 * The rail holds no timers or popovers of its own (dialogs it opens register themselves in
 * `popoverManager.ts`). Its only resource is the Properties table's responsive fit observer
 * (RED-8): each render drops the previous table's first, and hosts call
 * `destroyPropsTableFitsIn` on the mount before removing it.
 */

import type { ProjectRecord, TaskRecord } from '../model/types'
import type { UiContext } from './context'
import { renderEntityPropertiesTable } from './entityPropertiesTable'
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
  // The table being replaced stops re-fitting (RED-8).
  destroyPropsTableFitsIn(container)

  const props = doc.createElement('section')
  props.className = 'latm-rail-section'
  props.setAttribute('data-latm-rail-section', 'properties')
  const headingRow = doc.createElement('div')
  headingRow.className = 'latm-rail-heading-row'
  headingRow.appendChild(createHeading(doc, 'Properties'))
  if (viewState.onToggleSidePanel) {
    headingRow.appendChild(createSidePanelToggle(doc, 'close', viewState.onToggleSidePanel))
  }
  props.append(
    headingRow,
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
  details.append(createHeading(doc, 'Details'), ...createEntityDetailRows(ctx, entity, { omitClonesWhenNone: true }))

  container.replaceChildren(props, details)
}

function createHeading(doc: Document, text: string): HTMLElement {
  const heading = doc.createElement('div')
  heading.className = 'latm-rail-heading'
  heading.textContent = text
  return heading
}
