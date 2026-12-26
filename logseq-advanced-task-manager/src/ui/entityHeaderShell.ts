/**
 * What the Task and Project detail headers (`taskHeader.ts`, `projectHeader.ts`) share: the
 * controller registry, the `.latm-entity-header` card with its identity (breadcrumb) row, the
 * inline title editor and the built-in property pills. Each header adds its own properties region
 * and Tasks/Subtasks section to the card.
 */

import { TASKS_HUB_PAGE_NAME } from '../hubPage'
import { isDateOverdue } from '../model/dates'
import {
  formatRenameNotification,
  hasUnclosedWikiLink,
  sanitizeTitleForPageName,
  UNCLOSED_WIKILINK_CANCEL_MESSAGE,
  UNCLOSED_WIKILINK_WARNING_MESSAGE,
} from '../model/naming'
import type { ProjectRecord, TaskRecord } from '../model/types'
import { getLabelColor, isStatusClosed, PRIORITY_COLORS, resolveStatusDefinition } from '../model/workflows'
import { showErrorMessageToast } from '../reportFailure'
import type { UiContext } from './context'
import {
  applyDateRangeTitle,
  bindDateRangeHalves,
  createDateRangeContent,
  dateRangeFieldsFor,
  dateSideFromEvent,
  entityDateRangeValues,
  isDateRangeEmpty,
} from './dateRange'
import { flushPendingKeyboardGrabFocus } from './dragReorder'
import { closeEntityContextMenuIn, createCopyReferenceButton, createEntityMenuButton } from './entityContextMenu'
import { capturePropsTableFocus } from './entityPropertiesTable'
import {
  latestEntity,
  openEntityDatesDialog,
  openEntityLabelsDialog,
  openEntityPriorityDialog,
  openEntityStatusDialog,
} from './entityPropertyDialogs'
import {
  captureEntityTasksSectionState,
  closeTasksSectionPopoverIn,
  restoreEntityTasksSectionState,
} from './entityTasksSection'
import { clearGroupedListResources } from './groupedList'
import { createHeaderLabelsPill, markHeaderDatesFit, markHeaderTextFit } from './headerLabelsFit'
import { createPriorityIcon, createStatusIcon } from './icons'
import { onDiscardInput } from './inputDiscard'
import { createMetaPill } from './metaPill'
import { PageAutocompleteController } from './pageAutocomplete'
import { closePageInfoPopoverIn, createPageInfoButton } from './pageInfoPopover'
import { stopEvents } from './popoverPosition'
import { destroyPropsTableFitsIn } from './propsRowFit'
import { appendRichTitle } from './richTitle'
import { bindTextSelectionGuard } from './textSelectionGuard'
import { beginTitleEdit } from './titleEditGuard'

type Entity = TaskRecord | ProjectRecord

/** Anything a rendered header holds outside its DOM (listeners, observers). */
export interface EntityHeaderController {
  destroy(): void
}

/** Per rendered header container: its live controllers, torn down together. */
const headerControllers = new WeakMap<HTMLElement, EntityHeaderController[]>()

/**
 * Releases everything the header rendered into `container` holds (controllers, the Properties
 * table's fit observer) and closes the popovers opened from it. Hosts must call it before
 * unmounting the container; a re-render keeps an open Filter / Display popover instead, which the new
 * render re-anchors.
 */
export function clearEntityHeaderControllers(container: HTMLElement): void {
  closeTasksSectionPopoverIn(container)
  releaseEntityHeader(container)
}

function releaseEntityHeader(container: HTMLElement): void {
  closeEntityContextMenuIn(container)
  closePageInfoPopoverIn(container)
  destroyPropsTableFitsIn(container)
  const existing = headerControllers.get(container)
  if (existing) {
    headerControllers.delete(container)
    for (const ctrl of existing) ctrl.destroy()
  }
}

export interface EntityHeaderShell {
  /** The header card, holding the identity and title rows; the caller appends its sections. */
  card: HTMLElement
  /** This render's controllers: whatever is added is destroyed with the header. */
  controllers: EntityHeaderController[]
  /** Whether this render is still the container's current one. */
  isCurrent(): boolean
  /** Puts the finished card into the container and restores the previous render's focus/scroll. */
  mount(): void
}

/**
 * Starts a header render into `container`: releases and empties the previous one, then builds the
 * card with its identity and title rows. `createAncestors` builds the crumbs between the Hub crumb
 * and the current ticket (Tasks).
 */
export function createEntityHeaderShell(
  ctx: UiContext,
  container: HTMLElement,
  entity: Entity,
  createAncestors?: () => (EntityHeaderController & { el: HTMLElement }) | null
): EntityHeaderShell {
  const { doc } = ctx
  const tasksSectionSnapshot = captureEntityTasksSectionState(container, entity)
  const restorePropsFocus = capturePropsTableFocus(container)
  // E.g. Enter renamed the entity: its title input is still focused when the new header renders.
  const titleHadFocus = container.querySelector('.latm-title-row')?.contains(container.ownerDocument.activeElement)
  releaseEntityHeader(container)
  container
    .querySelectorAll('[data-latm-grouped-list="true"]')
    .forEach((el) => clearGroupedListResources(el as HTMLElement))
  const controllers: EntityHeaderController[] = []
  headerControllers.set(container, controllers)
  container.textContent = ''

  const card = doc.createElement('div')
  card.className = 'latm-entity-header forbid-edit'
  // U-71: Shift+Click on links, controls and rows never highlights text.
  controllers.push({ destroy: bindTextSelectionGuard(card) })
  const ancestors = createAncestors?.() ?? null
  if (ancestors) controllers.push(ancestors)
  card.append(createIdentityRow(ctx, entity, ancestors?.el ?? null), createTitleRow(ctx, entity, controllers))

  return {
    card,
    controllers,
    isCurrent: () => headerControllers.get(container) === controllers,
    mount: () => {
      container.appendChild(card)
      restoreEntityTasksSectionState(container, tasksSectionSnapshot)
      restorePropsFocus()
      if (titleHadFocus) card.querySelector<HTMLElement>('.latm-entity-title')?.focus({ preventScroll: true })
      flushPendingKeyboardGrabFocus(container)
    },
  }
}

/** `Tasks|Projects / [ancestors /] <ticket> [copy]`, then Page Info `(i)` and the `•••` menu. */
function createIdentityRow(ctx: UiContext, entity: Entity, ancestorsEl: HTMLElement | null): HTMLElement {
  const { doc } = ctx
  const pane = entity.entityType === 'task' ? 'tasks' : 'projects'
  const row = doc.createElement('div')
  row.className = 'latm-identity-row'

  const hubCrumb = doc.createElement('button')
  hubCrumb.type = 'button'
  hubCrumb.className = 'latm-breadcrumb-btn forbid-edit'
  hubCrumb.textContent = pane === 'tasks' ? 'Tasks' : 'Projects'
  hubCrumb.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    if (ctx.openTasksHub) ctx.openTasksHub(pane, e.shiftKey)
    else ctx.openPage(TASKS_HUB_PAGE_NAME, e.shiftKey)
  })
  row.appendChild(hubCrumb)
  if (ancestorsEl) row.appendChild(ancestorsEl)

  // The current entity is a plain ticket pill: the H1 below is its title's only full display.
  const sep = doc.createElement('span')
  sep.className = 'latm-breadcrumb-sep'
  sep.textContent = '/'
  const current = doc.createElement('span')
  current.className = 'latm-breadcrumb-current'
  const ticketPill = doc.createElement('span')
  ticketPill.className = 'latm-ticket-pill'
  ticketPill.textContent = entity.ticketId
  // Inside the current crumb, so the ancestor fitting (`taskBreadcrumb.ts`) counts its width.
  current.append(ticketPill, createCopyReferenceButton(ctx, entity))

  const spacer = doc.createElement('div')
  spacer.className = 'latm-identity-spacer'

  // Page Info is hidden by CSS in the Wide layout, whose right rail shows the same Details.
  row.append(sep, current, spacer, createPageInfoButton(ctx, entity), createEntityMenuButton(ctx, entity))
  return row
}

/**
 * The title's edit field: a textarea that wraps like the `<h1>` and is always as tall as its text.
 * CSS does the sizing (`.latm-entity-title-editor`): the wrapper's `::after` repeats the text from
 * `data-latm-title-text` in the same grid cell, so typing, pane resizes and font changes all
 * reflow it without measuring. Call `sync` after setting `input.value` from code.
 *
 * Titles are page names, so line breaks (paste, drop, macOS `Ctrl+O`) become a single space.
 */
function createTitleField(
  doc: Document,
  value: string
): { el: HTMLElement; input: HTMLTextAreaElement; sync: () => void } {
  const el = doc.createElement('div')
  el.className = 'latm-entity-title-editor'
  const input = doc.createElement('textarea')
  input.className = 'latm-entity-title-input forbid-edit'
  input.rows = 1
  input.value = value
  el.appendChild(input)

  const flatten = (text: string) => text.replace(/\s*[\r\n]\s*/g, ' ')
  const sync = () => {
    if (/[\r\n]/.test(input.value)) {
      // Setting the value moves the caret to the end: put it back after the same text.
      const caret = flatten(input.value.slice(0, input.selectionStart)).length
      input.value = flatten(input.value)
      input.setSelectionRange(caret, caret)
    }
    el.setAttribute('data-latm-title-text', input.value)
  }
  input.addEventListener('input', sync)
  sync()
  return { el, input, sync }
}

/**
 * The title row: the title as an `<h1>` button (click, or Enter / Space while focused), swapped
 * for a wrapping, auto-growing textarea with `[[Page]]` autocomplete while it is edited.
 */
function createTitleRow(ctx: UiContext, entity: Entity, controllers: EntityHeaderController[]): HTMLElement {
  const { doc } = ctx
  const titleRow = doc.createElement('div')
  titleRow.className = 'latm-title-row'

  /** Shows the title; keeps keyboard focus on it when the input being replaced had it. */
  const showTitle = () => {
    const hadFocus = titleRow.contains(doc.activeElement)
    titleRow.textContent = ''
    const h1 = doc.createElement('h1')
    h1.className = 'latm-entity-title forbid-edit'
    h1.tabIndex = 0
    h1.setAttribute('role', 'button')
    h1.title = `Click to rename ${entity.entityType}`
    const { title } = latestEntity(ctx, entity)
    if (title) appendRichTitle(doc, h1, title, ctx.openPage)
    else h1.textContent = entity.entityType === 'task' ? '(Untitled Task)' : '(Untitled Project)'

    const onPageLink = (e: Event) =>
      Boolean((e.target as HTMLElement | null)?.closest?.('.latm-title-page-link'))
    h1.addEventListener('mousedown', (e) => {
      if (onPageLink(e)) return
      e.preventDefault()
      e.stopPropagation()
    })
    h1.addEventListener('click', (e) => {
      if (onPageLink(e)) return
      e.preventDefault()
      e.stopPropagation()
      startEdit()
    })
    h1.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
      // Also keeps the key from being typed into the input that takes focus.
      e.preventDefault()
      e.stopPropagation()
      startEdit()
    })
    titleRow.appendChild(h1)
    if (hadFocus) h1.focus({ preventScroll: true })
  }

  const startEdit = () => {
    // `entity` may predate a rename: edit the title as cached now.
    const initialTitle = latestEntity(ctx, entity).title
    titleRow.textContent = ''
    // Before the autocomplete: its `input` listener must read the title without line breaks.
    const { el: field, input, sync } = createTitleField(doc, initialTitle)
    stopEvents(input, ['mousedown', 'mouseup', 'click'])

    const titleAc = ctx.searchPages
      ? new PageAutocompleteController({ doc, input, searchPages: ctx.searchPages, onApplied: sync })
      : null
    if (titleAc) controllers.push(titleAc)
    /** Drops the autocomplete, registry entry included, so repeated edits don't pile them up. */
    const releaseAutocomplete = () => {
      if (!titleAc) return
      titleAc.destroy()
      const index = controllers.indexOf(titleAc)
      if (index >= 0) controllers.splice(index, 1)
    }

    let finished = false
    const endEdit = beginTitleEdit(input)
    /** Ends the edit without renaming. */
    const discard = () => {
      finished = true
      endEdit()
      releaseAutocomplete()
    }
    const cancel = () => {
      if (finished) return
      discard()
      showTitle()
    }
    const commit = async (source: 'enter' | 'blur') => {
      if (finished) return
      if (hasUnclosedWikiLink(input.value)) {
        if (source === 'enter') {
          // Explicit commit: keep the edit open so the user can close the link.
          ctx.showToast(UNCLOSED_WIKILINK_WARNING_MESSAGE, 'warning')
          return
        }
        // Blur: never strip the `[[` and rename silently; discard the edit instead.
        discard()
        ctx.showToast(UNCLOSED_WIKILINK_CANCEL_MESSAGE, 'warning')
        showTitle()
        return
      }
      finished = true
      releaseAutocomplete()
      const { sanitized } = sanitizeTitleForPageName(input.value)
      if (!sanitized) {
        ctx.showToast('Title cannot be empty.', 'warning')
        showTitle()
        endEdit()
        return
      }
      // Renamed elsewhere while this edit was open: an untouched input must not rename it back.
      const current = latestEntity(ctx, entity)
      if (sanitized === initialTitle || sanitized === current.title) {
        showTitle()
        endEdit()
        return
      }
      try {
        const res = await ctx.mutations.renameEntity(current.originalName, input.value)
        if (res.renamed) {
          ctx.showToast(formatRenameNotification(current.ticketId, current.title, sanitized), 'success')
          // No navigation here: in the main view Logseq's `renamePage` already moved the route to
          // the new name, and in the Right Sidebar the main route is deliberately kept. The store
          // notify re-renders this header in place under the new name (`PageViewsManager`).
        }
      } catch (err) {
        showErrorMessageToast(ctx, err)
        showTitle()
      } finally {
        // End the edit only once the rename settles: renders held back while it was open then run
        // once with the renamed record instead of redrawing the old title mid-rename.
        endEdit()
        // Nothing re-rendered the header (e.g. `{ renamed: false }` with no store change): the
        // input would stay open after its edit ended, so show the title again.
        if (input.isConnected) showTitle()
      }
    }

    input.addEventListener('keydown', (e) => {
      e.stopPropagation()
      if (titleAc?.handleKeyDown(e)) return
      if (e.key === 'Enter') {
        e.preventDefault()
        void commit('enter')
      } else if (e.key === 'Escape') {
        e.preventDefault()
        cancel()
      }
    })
    onDiscardInput(input, cancel)
    input.addEventListener('blur', () => {
      // Already committed or cancelled: a blur from the input being swapped out is ignored.
      if (finished) return
      // Detached by a re-render: drop the partial title instead of committing it.
      if (!input.isConnected) {
        discard()
        return
      }
      void commit('blur')
    })

    titleRow.appendChild(field)
    input.focus()
    input.select()
  }

  showTitle()
  return titleRow
}

/**
 * The collapsed header's single-line built-in pills row: `Status → Priority → [projectPill] →
 * Dates → Labels`, never wrapping; `headerLabelsFit.ts` fits it to its width (its observer joins
 * `controllers`). Every pill opens the shared single-entity dialog (`entityPropertyDialogs.ts`).
 */
export function renderEntityPills(
  ctx: UiContext,
  entity: Entity,
  controllers: EntityHeaderController[],
  projectPill?: HTMLElement
): HTMLDivElement {
  const { doc, store } = ctx
  const { settings, dateFormat } = store
  const { entityType } = entity
  const statusDef = resolveStatusDefinition(entityType, entity.status, settings)
  /** The record as cached when a pill is clicked: it may have been renamed or edited since. */
  const latest = () => latestEntity(ctx, entity)
  const metaBar = doc.createElement('div')
  metaBar.className = 'latm-meta-bar-single'
  metaBar.setAttribute('data-latm-header-pills', entityType)

  const statusText = doc.createElement('span')
  statusText.textContent = statusDef.name
  const statusPill = createMetaPill(doc, {
    content: [createStatusIcon(doc, statusDef.icon, statusDef.color, 14), statusText],
    onEdit: (anchor) => openEntityStatusDialog(ctx, latest(), anchor),
  })
  statusPill.setAttribute('data-latm-header-pill', 'status')
  // Last to give way on a short row: then icon only (after Priority).
  markHeaderTextFit(statusPill, statusText, 'Status')

  const priorityText = doc.createElement('span')
  priorityText.textContent = entity.priority ?? 'Priority'
  if (entity.priority) priorityText.style.color = PRIORITY_COLORS[entity.priority]
  const priorityPill = createMetaPill(doc, {
    modifierClass: entity.priority ? '' : 'latm-meta-pill-muted',
    content: [createPriorityIcon(doc, entity.priority, 13), priorityText],
    onEdit: (anchor) => openEntityPriorityDialog(ctx, latest(), anchor),
  })
  priorityPill.setAttribute('data-latm-header-pill', 'priority')
  // Gives way after Project and Dates: then icon only.
  markHeaderTextFit(priorityPill, priorityText, 'Priority')

  // One `<first> → <second>` pill; a click on a side opens the dual picker there.
  const dates = entityDateRangeValues(entity)
  const fields = dateRangeFieldsFor(entityType)
  const overdue = isDateOverdue(dates.second, isStatusClosed(entityType, statusDef, settings), undefined, dateFormat)
  const datesPill = createMetaPill(doc, {
    modifierClass: overdue ? 'latm-meta-pill-overdue' : isDateRangeEmpty(dates) ? 'latm-meta-pill-muted' : '',
    content: createDateRangeContent(doc, { ...dates, dateFormat, fields }),
    onEdit: (anchor, e) => openEntityDatesDialog(ctx, latest(), anchor, dateSideFromEvent(e)),
  })
  datesPill.classList.add('latm-date-range')
  datesPill.setAttribute('data-latm-header-pill', 'dates')
  applyDateRangeTitle(datesPill, fields, dates, dateFormat)
  bindDateRangeHalves(datesPill)
  markHeaderDatesFit(datesPill)

  const { pill: labelsPill, destroy } = createHeaderLabelsPill(doc, {
    labels: entity.labels,
    colorOf: (label) => getLabelColor(label, settings.labelColors),
    onEdit: (anchor) => openEntityLabelsDialog(ctx, latest(), anchor),
  })
  labelsPill.setAttribute('data-latm-header-pill', 'labels')
  controllers.push({ destroy })

  metaBar.append(statusPill, priorityPill, ...(projectPill ? [projectPill] : []), datesPill, labelsPill)
  return metaBar
}
