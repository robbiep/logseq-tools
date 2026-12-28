import type { ProjectRecord } from '../model/types'
import { reportFailure } from '../reportFailure'
import { createBulkSelectAllButton } from './bulkSelectAll'
import type { UiContext } from './context'
import { openDateRangePicker } from './datePicker'
import { dateMovedToDay, dateRangeFieldsFor } from './dateRange'
import { createUiIcon } from './icons'
import { openConfirmDeleteModal } from './modals'
import { openLabelsPicker, openPriorityPicker } from './pickers'
import { labelEditHandlers } from './optionEditActions'
import { labelColorSaver } from './labelColorPalette'
import { togglePicker } from './pickerToggle'
import { stopEvents, toAnchorRect } from './popoverPosition'
import {
  bindSelectionController,
  destroySelectionController,
  SelectionController,
} from './selectionController'
import { openStatusPopover } from './statusPopover'

/**
 * Checkbox multi-select + floating Bulk Action Bar for the Projects pane of the Tasks Hub.
 * The selection mechanics (click / Shift+Click range / drag-select over checkboxes, group
 * select-all, row-click-to-select while selecting, Escape and outside-click dismissal) come from
 * the shared `SelectionController`, as on the Tasks pane (`groupedList.ts`); selection here spans
 * every Projects layout (list, table, card grid) and group, keyed by project lower name.
 */

const PROJECT_ITEM_SELECTOR = '.latm-proj-row, .latm-proj-list-row, .latm-proj-card'
const SELECTED_CLASS = 'latm-proj-item-selected'

export interface ProjectSelectionController {
  /** Start a new body render: forget previous rows/groups and mount the bulk bar host. */
  beginRender(bulkBarHost: HTMLElement): void
  /** Create and wire a selection checkbox for a rendered project row/card. */
  registerItem(proj: ProjectRecord, itemEl: HTMLElement): HTMLInputElement
  /** Create and wire a group select-all checkbox for the given projects. */
  registerGroup(groupKey: string, groupLabel: string, projects: ProjectRecord[]): HTMLInputElement
  /** Finish a body render: drop selections that are no longer visible and sync the DOM. */
  endRender(): void
  clear(): void
  destroy(): void
}

export function clearProjectSelectionResources(hubContainer: HTMLElement): void {
  destroySelectionController(hubContainer)
}

export function createProjectSelectionController(opts: {
  ctx: UiContext
  /** Hub container owning the controller's lifecycle (see `clearProjectSelectionResources`). */
  hubContainer: HTMLElement
  /** Projects pane body that hosts the rows (gets `latm-has-selection` while selecting). */
  rootEl: HTMLElement
  selected: Set<string>
  anchor: { current: string | null }
}): ProjectSelectionController {
  const { ctx, rootEl, selected, anchor } = opts
  const { doc, store, mutations } = ctx
  clearProjectSelectionResources(opts.hubContainer)

  /** Rendered projects' original names by lower name (reset each render). */
  let originalNames = new Map<string, string>()
  let bulkBarHost: HTMLElement | null = null

  const selection = new SelectionController({
    doc,
    rootEl,
    selected,
    anchor,
    selectedClass: SELECTED_CLASS,
    itemSelector: PROJECT_ITEM_SELECTOR,
    rowClickSelect: true,
    rowClickIgnoreSelector: '.latm-row-select, .latm-drag-handle',
    dismissOnOutsideClick: true,
    // Cards in the grid layout wrap, so sweep-select hit-tests each item's full rect.
    sweepHitTest: 'rects',
    onChange: () => syncBulkBar(),
  })

  const getSelectedNames = (): string[] =>
    selection.getSelectedKeys().map((lower) => originalNames.get(lower) ?? lower)

  const clearSelection = () => selection.clear()

  const syncBulkBar = () => {
    if (!bulkBarHost) return
    bulkBarHost.textContent = ''
    const selectedNames = getSelectedNames()
    if (selectedNames.length === 0) {
      bulkBarHost.style.display = 'none'
      return
    }
    bulkBarHost.style.display = 'flex'
    const settings = store.settings
    const firstProject = store.getProject(selectedNames[0])

    const bar = doc.createElement('div')
    bar.className = 'latm-bulk-bar forbid-edit'
    bar.setAttribute('data-latm-bulk-bar', 'true')
    bar.setAttribute('role', 'toolbar')
    bar.setAttribute('aria-label', 'Bulk edit selected projects')
    stopEvents(bar, ['mousedown', 'mouseup', 'click'])

    const countEl = doc.createElement('span')
    countEl.className = 'latm-bulk-count latm-tabular-nums'
    countEl.textContent = `${selectedNames.length} selected`
    bar.appendChild(countEl)
    bar.appendChild(createBulkSelectAllButton(doc, selection, 'projects'))

    const addSep = () => {
      const sep = doc.createElement('span')
      sep.className = 'latm-bulk-sep'
      bar.appendChild(sep)
    }

    const addActionBtn = (
      actionKey: string,
      label: string,
      iconName: Parameters<typeof createUiIcon>[1],
      onClick: (btn: HTMLButtonElement) => void,
      extraClass?: string
    ) => {
      const btn = doc.createElement('button')
      btn.type = 'button'
      btn.className = `latm-bulk-btn forbid-edit ${extraClass ?? ''}`
      btn.setAttribute('data-latm-bulk-action', actionKey)
      btn.title = label
      btn.appendChild(createUiIcon(doc, iconName, 12))
      const span = doc.createElement('span')
      span.textContent = label
      btn.appendChild(span)
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault()
        e.stopPropagation()
      })
      btn.addEventListener('click', (e) => {
        e.preventDefault()
        e.stopPropagation()
        togglePicker(btn, `bulk:project:${actionKey}`, () => onClick(btn))
      })
      bar.appendChild(btn)
    }

    addSep()

    addActionBtn('status', 'Status', 'status', (btn) => {
      openStatusPopover(doc, toAnchorRect(btn), {
        entityType: 'project',
        statuses: settings.projectStatuses,
        statusGroups: settings.projectStatusGroups,
        currentStatus: firstProject?.status ?? '',
        onSelect: (nextStatus) => {
          reportFailure(
            ctx,
            mutations.bulkUpdateProjectFields(selectedNames, { status: nextStatus })
          )
        },
      })
    })

    addActionBtn('priority', 'Priority', 'flag', (btn) => {
      openPriorityPicker(doc, toAnchorRect(btn), firstProject?.priority ?? null, (prio) => {
        reportFailure(ctx, mutations.bulkUpdateProjectFields(selectedNames, { priority: prio }))
      })
    })

    // U-67: one Dates action, the dual picker on `Target`, seeded from the first selected project.
    addActionBtn('dates', 'Dates', 'calendar', (btn) => {
      const fields = dateRangeFieldsFor('project')
      openDateRangePicker(doc, toAnchorRect(btn), {
        first: { label: fields.firstLabel, currentRaw: firstProject?.startDate ?? null },
        second: { label: fields.secondLabel, currentRaw: firstProject?.targetDate ?? null },
        initialSide: 'second',
        dateFormat: store.dateFormat,
        startOfWeek: store.startOfWeek,
        onSelect: (side, formatted) => {
          reportFailure(ctx, mutations.bulkUpdateProjectFields(selectedNames, { [fields[side]]: formatted }))
        },
        // Every selected item keeps its own time.
        onSelectDay: (side, day) => {
          const field = fields[side]
          reportFailure(
            ctx,
            mutations.bulkUpdateProjectFields(selectedNames, (item) => ({
              [field]: dateMovedToDay(item, field, day, store.dateFormat),
            }))
          )
        },
        onClear: (side) => {
          reportFailure(ctx, mutations.bulkUpdateProjectFields(selectedNames, { [fields[side]]: null }))
        },
      })
    })

    addActionBtn('labels', 'Labels', 'tag', (btn) => {
      const records = selectedNames
        .map((n) => store.getProject(n))
        .filter((p): p is ProjectRecord => Boolean(p))
      // Common labels present on ALL selected projects
      const commonLabels =
        records.length > 0
          ? records[0].labels.filter((lbl) =>
            records.every((p) => p.labels.some((other) => other.toLowerCase() === lbl.toLowerCase()))
          )
          : []
      let prevSelected = new Set(commonLabels.map((l) => l.toLowerCase()))
      openLabelsPicker(doc, toAnchorRect(btn), {
        selectedLabels: commonLabels,
        availableLabels: Array.from(store.allLabels),
        labelColors: settings.labelColors,
        onLabelColorChange: labelColorSaver(ctx),
        // A rename/delete already rewrote every project: only follow it here.
        edit: labelEditHandlers(ctx, {
          onSelectionEdited: (next) => {
            prevSelected = new Set(next.map((l) => l.toLowerCase()))
          },
        }),
        onChange: (nextLabels) => {
          const nextLowerMap = new Map<string, string>()
          for (const l of nextLabels) nextLowerMap.set(l.toLowerCase(), l)
          for (const [lower, orig] of nextLowerMap.entries()) {
            if (!prevSelected.has(lower)) {
              reportFailure(ctx, mutations.bulkModifyProjectLabels(selectedNames, { add: orig }))
            }
          }
          for (const prevLower of prevSelected) {
            if (!nextLowerMap.has(prevLower)) {
              reportFailure(
                ctx,
                mutations.bulkModifyProjectLabels(selectedNames, { remove: prevLower })
              )
            }
          }
          prevSelected = new Set(nextLowerMap.keys())
        },
      })
    })

    addSep()

    addActionBtn('clone', 'Clone', 'copy', () => {
      const count = selectedNames.length
      const plural = count === 1 ? '' : 's'
      reportFailure(
        ctx,
        mutations.bulkCloneProjects(selectedNames).then(() => {
          clearSelection()
          ctx.showToast(`Cloned ${count} project${plural}`, 'info')
        })
      )
    })

    addActionBtn(
      'delete',
      'Delete',
      'trash',
      () => {
        const count = selectedNames.length
        const plural = count === 1 ? '' : 's'
        openConfirmDeleteModal(ctx, {
          title: `Delete ${count} project${plural}?`,
          message: `Are you sure you want to delete ${count} selected project${plural}? Linked tasks will be moved to Unassigned without being deleted.`,
          confirmLabel: `Delete ${count} Project${plural}`,
          onConfirm: async () => {
            await mutations.bulkDeleteProjects(selectedNames)
            clearSelection()
            ctx.showToast(`Deleted ${count} project${plural}`, 'info')
          },
        })
      },
      'latm-bulk-btn-danger'
    )

    const clearBtn = doc.createElement('button')
    clearBtn.type = 'button'
    clearBtn.className = 'latm-icon-btn latm-bulk-clear-btn forbid-edit'
    clearBtn.setAttribute('data-latm-bulk-clear', 'true')
    clearBtn.title = 'Clear selection (Esc)'
    clearBtn.setAttribute('aria-label', 'Clear selection')
    clearBtn.appendChild(createUiIcon(doc, 'close', 12))
    clearBtn.addEventListener('mousedown', (e) => {
      e.preventDefault()
      e.stopPropagation()
    })
    clearBtn.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      clearSelection()
    })
    bar.appendChild(clearBtn)

    bulkBarHost.appendChild(bar)
  }

  const controller: ProjectSelectionController = {
    beginRender(host) {
      selection.beginRender()
      originalNames = new Map()
      bulkBarHost = host
    },

    registerItem(proj, itemEl) {
      const chk = doc.createElement('input')
      chk.type = 'checkbox'
      chk.className = 'latm-row-select forbid-edit'
      chk.setAttribute('data-latm-project-select', proj.ticketId)
      chk.title = `Select ${proj.ticketId}`
      chk.setAttribute('aria-label', `Select ${proj.ticketId} ${proj.title}`)
      originalNames.set(proj.lowerName, proj.originalName)
      // While a selection is active, clicking anywhere on a row/card adds it to the selection
      // instead of triggering the clicked control (status, priority, title edit, open, ...).
      selection.registerItem(proj.lowerName, itemEl, chk)
      return chk
    },

    registerGroup(groupKey, groupLabel, projects) {
      const chk = doc.createElement('input')
      chk.type = 'checkbox'
      chk.className = 'latm-row-select latm-group-select forbid-edit'
      chk.setAttribute('data-latm-project-group-select', groupKey)
      chk.title = `Select all projects in ${groupLabel}`
      chk.setAttribute('aria-label', `Select all projects in ${groupLabel}`)
      selection.registerGroup(
        projects.map((p) => p.lowerName),
        chk
      )
      return chk
    },

    endRender() {
      // Collapsed groups don't render their rows, so their selections are dropped (as on Tasks).
      selection.endRender()
    },

    clear: clearSelection,

    destroy() {
      selection.destroy()
    },
  }

  bindSelectionController(opts.hubContainer, selection)
  return controller
}
