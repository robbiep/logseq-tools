import { journalPageNameForDate } from '../model/dates'
import type { UiContext } from './context'
import { createUiIcon } from './icons'
import type { HubTempViewRequest } from './tasksHub'

/**
 * Optional navigation actions of a property dialog (F1.6), passed by the Task/Project page
 * headers to the shared pickers (status, priority, project, date, labels). Pickers opened
 * elsewhere (Hub rows, bulk bars) pass none and render exactly as before.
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
 * A dialog header row: `actions.title` (else `title`) on the left, the action buttons on the right. Returns null when
 * there is no action, so callers can skip it.
 */
export function createPropertyActionBar(
  doc: Document,
  title: string,
  actions: PropertyDialogActions | null | undefined,
  close: () => void
): HTMLElement | null {
  const buttons = createPropertyActionButtons(doc, actions, close)
  if (!buttons) return null
  const bar = doc.createElement('div')
  bar.className = 'latm-popover-header latm-prop-actions-bar'
  const lbl = doc.createElement('span')
  lbl.className = 'latm-prop-actions-title'
  lbl.textContent = actions?.title ?? title
  bar.append(lbl, buttons)
  return bar
}

/**
 * Builds the dialog actions of a Task/Project page header's properties (F1.6). `pane` is the
 * Hub pane the filter button opens (`tasks` for a Task page, `projects` for a Project page).
 * Each builder returns null when the property has no value to filter on or open.
 */
export function createHeaderPropertyActions(
  ctx: Pick<UiContext, 'openPage' | 'openHubTempView' | 'store'>,
  pane: 'tasks' | 'projects'
) {
  const entities = pane === 'tasks' ? 'tasks' : 'projects'
  const filter = (req: Omit<HubTempViewRequest, 'pane'>) =>
    ctx.openHubTempView ? () => ctx.openHubTempView!({ pane, ...req }) : undefined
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
    /** A date: opens its journal page in the graph's date format; no Hub filter (no date filter). */
    date: (raw: string | null): PropertyDialogActions | null => {
      const page = journalPageNameForDate(raw, ctx.store.dateFormat)
      return page ? { onOpen: open(page), openTitle: openTitle(page) } : null
    },
  }
}
