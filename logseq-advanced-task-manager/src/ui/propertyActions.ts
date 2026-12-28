import type { UiContext } from './context'
import { createUiIcon } from './icons'
import { formatPageDisplayName } from '../model/naming'
import type { CustomPropertyDef } from '../model/types'
import type { HubTempViewRequest } from './tasksHub'

/**
 * Optional navigation actions of a property dialog (F1.6), passed to the shared pickers
 * (status, priority, project, date, labels) by `entityPropertyDialogs.ts` (the single-entity
 * dialogs used by the Task/Project page headers and the Tasks Hub rows, F1.6.1) and by the
 * custom property editors. Pickers opened for several or not-yet-created entities (bulk
 * bars, create modals) pass none and render without buttons.
 *
 * - `onFilter` (filter icon): opens the Tasks/Projects Hub on a temporary view filtered to the value.
 * - `onOpen` (right arrow): opens the value's page (`shiftKey` → Right Sidebar).
 *
 * Omit either to hide its button; with neither, nothing is rendered.
 */
export interface PropertyDialogActions {
  /** Header title of the dialog's action bar (each dialog has a default, e.g. `Status`). */
  title?: string
  onFilter?: () => void
  filterTitle?: string
  onOpen?: (shiftKey: boolean) => void
  openTitle?: string
}

/**
 * The filter + arrow button pair. `close` closes the owning dialog before the action runs.
 * Returns null when `actions` has no action.
 */
export function createPropertyActionButtons(
  doc: Document,
  actions: PropertyDialogActions | null | undefined,
  close: () => void
): HTMLElement | null {
  if (!actions || (!actions.onFilter && !actions.onOpen)) return null
  const group = doc.createElement('span')
  group.className = 'latm-prop-actions'

  const add = (
    kind: 'filter' | 'open',
    title: string,
    run: (shiftKey: boolean) => void
  ) => {
    const btn = doc.createElement('button')
    btn.type = 'button'
    btn.className = 'latm-prop-action-btn forbid-edit'
    btn.setAttribute('data-latm-prop-action', kind)
    btn.title = title
    btn.setAttribute('aria-label', title)
    btn.appendChild(createUiIcon(doc, kind === 'filter' ? 'filter' : 'arrowRight', 12))
    btn.addEventListener('mousedown', (e) => {
      e.preventDefault()
      e.stopPropagation()
    })
    btn.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      close()
      run(e.shiftKey)
    })
    group.appendChild(btn)
  }

  const { onFilter, onOpen } = actions
  if (onFilter) add('filter', actions.filterTitle ?? 'Show in Tasks Hub', () => onFilter())
  if (onOpen) add('open', actions.openTitle ?? 'Open page', onOpen)
  return group
}

/**
 * The `×` that removes a picker's stored value (U-78): a selected option, a date, a time. `attr` is
 * its `data-latm-*` hook.
 */
export function createRemoveButton(
  doc: Document,
  attr: [name: string, value: string],
  label: string,
  onRemove: () => void
): HTMLButtonElement {
  const btn = doc.createElement('button')
  btn.type = 'button'
  btn.className = 'latm-prop-action-btn latm-labels-remove-btn forbid-edit'
  btn.setAttribute(...attr)
  btn.setAttribute('aria-label', label)
  btn.title = label
  btn.appendChild(createUiIcon(doc, 'close', 12))
  btn.addEventListener('click', onRemove)
  return btn
}

/**
 * A dialog's action header: `actions.title` (else `title`), then the action buttons. Returns
 * null when there is no action, so callers can skip it.
 *
 * - Without `current` (dates): one header row, title left, buttons right.
 * - With `current` (single-select dialogs: status, priority, project): the title row, then a
 *   "current value" row (`current` nodes, no checkmark) carrying the buttons, above the dialog's
 *   divider; the option list below still marks the selected option with its check.
 */
export function createPropertyActionBar(
  doc: Document,
  title: string,
  actions: PropertyDialogActions | null | undefined,
  close: () => void,
  current?: Node[]
): HTMLElement | null {
  const buttons = createPropertyActionButtons(doc, actions, close)
  if (!buttons) return null
  const lbl = doc.createElement('span')
  lbl.className = 'latm-prop-actions-title'
  lbl.textContent = actions?.title ?? title

  if (!current) {
    const bar = doc.createElement('div')
    bar.className = 'latm-popover-header latm-prop-actions-bar'
    bar.append(lbl, buttons)
    return bar
  }

  const head = doc.createElement('div')
  head.className = 'latm-prop-select-head'
  const titleRow = doc.createElement('div')
  titleRow.className = 'latm-popover-header latm-prop-select-title'
  titleRow.appendChild(lbl)
  const row = doc.createElement('div')
  row.className = 'latm-prop-current-row'
  row.setAttribute('data-latm-prop-current', '')
  const value = doc.createElement('span')
  value.className = 'latm-prop-current-value'
  value.append(...current)
  row.append(value, buttons)
  head.append(titleRow, row)
  return head
}

/**
 * Builds the dialog actions of one Task's/Project's properties (F1.6; page headers and, via
 * `entityPropertyDialogs.ts`, Tasks Hub rows). `pane` is the
 * Hub pane the filter button opens (`tasks` for a Task page, `projects` for a Project page).
 * Each builder returns null when the property has no value to filter on or open.
 */
export function createHeaderPropertyActions(
  ctx: Pick<UiContext, 'openPage' | 'openHubTempView' | 'store'>,
  pane: 'tasks' | 'projects'
) {
  const entities = pane === 'tasks' ? 'tasks' : 'projects'
  const filter = (req: DistributiveOmit<HubTempViewRequest, 'pane'>) =>
    ctx.openHubTempView
      ? () => ctx.openHubTempView!({ pane, ...req } as HubTempViewRequest)
      : undefined
  const open = (pageName: string) => (shiftKey: boolean) => ctx.openPage(pageName, shiftKey)
  const openTitle = (name: string) => `Open ${name} page (Shift+Click for right sidebar)`
  const valueActions = (
    property: 'status' | 'priority' | 'label',
    value: string | null
  ): PropertyDialogActions | null =>
    value
      ? {
          onFilter: filter({ property, value }),
          filterTitle: `Show all ${entities} with ${property} ${value}`,
          onOpen: open(value),
          openTitle: openTitle(value),
        }
      : null

  return {
    status: (status: string) => valueActions('status', status),
    priority: (priority: string | null) => valueActions('priority', priority),
    label: (label: string) => valueActions('label', label),
    /** A task's project: filter by its ticket ID, open its page (or the raw ref). */
    project: (projectRef: string | null): PropertyDialogActions | null => {
      if (!projectRef) return null
      const proj = ctx.store.getProject(projectRef)
      return {
        onFilter: proj
          ? filter({
              property: 'project',
              value: proj.ticketId,
              display: `${proj.ticketId} ${proj.title}`,
            })
          : undefined,
        filterTitle: proj ? `Show all tasks in ${proj.ticketId} ${proj.title}` : undefined,
        onOpen: open(proj ? proj.originalName : projectRef),
        openTitle: 'Open project page (Shift+Click for right sidebar)',
      }
    },
    /** A task's parent: open its page (or the raw ref); the Hub has no parent filter. */
    parent: (parentRef: string | null): PropertyDialogActions | null =>
      parentRef
        ? {
            onOpen: open(ctx.store.getTask(parentRef)?.originalName ?? parentRef),
            openTitle: 'Open parent task page (Shift+Click for right sidebar)',
          }
        : null,
    /**
     * One value of a custom property (F1.2): the filter (a `customFilters` value token) for
     * text, number, link, select, multi-select and Page link values; the arrow for values that are pages
     * (select / multi-select options, Page link pages). Dates use the date picker's own arrow
     * (`onOpenDatePage`) and checkboxes have no dialog, so both get null.
     */
    custom: (def: CustomPropertyDef, value: string | null): PropertyDialogActions | null => {
      if (!value || def.type === 'date' || def.type === 'checkbox') return null
      const isPage =
        def.type === 'select' || def.type === 'multi-select' || def.type === 'page-link'
      // A Page link to a Task/Project is labelled `T-1 Title` (temporary tab and button title).
      const display = def.type === 'page-link' ? formatPageDisplayName(value) : value
      return {
        onFilter: filter({
          property: 'custom',
          key: def.key,
          propertyLabel: def.label,
          value,
          ...(display !== value ? { display } : {}),
        }),
        filterTitle: `Show all ${entities} with ${def.label} ${display}`,
        onOpen: isPage ? open(value) : undefined,
        openTitle: isPage ? openTitle(display) : undefined,
      }
    },
  }
}

/** `Omit` applied to each member of a union (keeps `HubTempViewRequest`'s discrimination). */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never
