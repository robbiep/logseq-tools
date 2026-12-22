/**
 * The side panel (sticky right rail) of a Task / Project detail page's Wide layout.
 *
 * `PageViewsManager` mounts it in the MAIN view only, as a sibling
 * `<aside data-latm-mount="entity-rail" class="forbid-edit latm-entity-rail">` appended directly
 * inside Logseq's `.page` (never wrapping or moving a React-owned node), and renders it on the
 * header's `store.version` cadence while it shows: panel open (`.latm-entity-side-panel`, off by
 * default) AND container at least 860px wide (`.latm-entity-wide`). Otherwise it is `display: none`
 * and kept empty (`PageViewsManager.syncEntityRail`), and the header's own properties region shows.
 * Layout: `ENTITY_WIDE_RULES` in `styles.ts`.
 *
 * Contents, in one body (`[data-latm-rail-body]`) that carries the rail's left divider:
 * - **Properties** (`[data-latm-rail-section="properties"]`): the heading row, level with the header
 *   card's identity row, with the actions (`[data-latm-rail-actions]`: the `...` menu, whose header
 *   twin CSS hides meanwhile, and the panel's close button) on its right; then the unified
 *   Properties table. Its empty-rows toggle is the caller's per-view `propsShowEmpty`, shared with
 *   the header's expanded table.
 * - **Details** (`[data-latm-rail-section="details"]`): `Created`, `Edited`, `Last changed` and, for
 *   a clone, `Clones` (shared with the `(i)` Page Info popover).
 *
 * The rail's resources are the Properties table's fit observer, the text selection guard on the mount
 * and an open `...` menu anchored to its button: each render drops them first, and hosts call
 * `releaseEntityRail` on the mount before hiding or removing it.
 */

import type { ProjectRecord, TaskRecord } from '../model/types'
import type { UiContext } from './context'
import { closeEntityContextMenuIn, createEntityMenuButton } from './entityContextMenu'
import { capturePropsTableFocus, renderEntityPropertiesTable } from './entityPropertiesTable'
import { createSidePanelToggle, type HeaderPropertiesViewState } from './headerPropertiesRegion'
import { createEntityDetailRows } from './pageInfoPopover'
import { destroyPropsTableFitsIn } from './propsRowFit'
import { bindTextSelectionGuard } from './textSelectionGuard'

/** Per rendered rail mount: the cleanup of its text selection guard. */
const selectionGuards = new WeakMap<HTMLElement, () => void>()

/** Renders `entity`'s rail into `container` (the `entity-rail` mount), replacing its contents. */
export function renderEntityRail(
  container: HTMLElement,
  ctx: UiContext,
  entity: TaskRecord | ProjectRecord,
  viewState: HeaderPropertiesViewState
): void {
  const { doc } = ctx
  const restorePropsFocus = capturePropsTableFocus(container)
  releaseEntityRail(container)
  // U-71: on the mount, not the body, so the space around the body is guarded too.
  selectionGuards.set(container, bindTextSelectionGuard(container))

  const actions = doc.createElement('div')
  actions.className = 'latm-rail-actions'
  actions.setAttribute('data-latm-rail-actions', '')
  actions.appendChild(createEntityMenuButton(ctx, entity))
  if (viewState.onToggleSidePanel) {
    actions.appendChild(createSidePanelToggle(doc, 'close', viewState.onToggleSidePanel))
  }

  const propsHead = doc.createElement('div')
  propsHead.className = 'latm-rail-props-head'
  propsHead.append(createHeading(doc, 'Properties'), actions)

  const props = doc.createElement('section')
  props.className = 'latm-rail-section'
  props.setAttribute('data-latm-rail-section', 'properties')
  props.append(
    propsHead,
    renderEntityPropertiesTable(ctx, entity, {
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

  const body = doc.createElement('div')
  body.className = 'latm-rail-body'
  body.setAttribute('data-latm-rail-body', '')
  body.append(props, details)

  container.replaceChildren(body)
  restorePropsFocus()
}

/**
 * Releases what a rendered rail holds: closes a `...` menu opened from its actions row, stops its
 * Properties table's fit observer and unbinds its text selection guard. Call before re-rendering,
 * hiding or removing `container`.
 */
export function releaseEntityRail(container: HTMLElement): void {
  closeEntityContextMenuIn(container)
  destroyPropsTableFitsIn(container)
  selectionGuards.get(container)?.()
  selectionGuards.delete(container)
}

function createHeading(doc: Document, text: string): HTMLElement {
  const heading = doc.createElement('div')
  heading.className = 'latm-rail-heading'
  heading.textContent = text
  return heading
}
