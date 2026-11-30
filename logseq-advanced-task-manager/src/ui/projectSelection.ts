import type { ProjectRecord } from '../model/types'
import { reportFailure } from '../reportFailure'
import type { UiContext } from './context'
import { openDatePicker } from './datePicker'
import { createUiIcon } from './icons'
import { openConfirmDeleteModal } from './modals'
import { openLabelsPicker, openPriorityPicker } from './pickers'
import { stopEvents, toAnchorRect } from './popoverPosition'
import { openStatusPopover } from './statusPopover'

/**
 * Checkbox multi-select + floating Bulk Action Bar for the Projects pane of the Tasks Hub.
 * Mirrors the Tasks pane behavior in `groupedList.ts` (click / Shift+Click range / drag-select
 * over checkboxes, group select-all, row-click-to-select while selecting, Escape and outside-click
 * dismissal), but selection spans every Projects layout (list, table, card grid) and group.
 */

const OVERLAY_CONTEXT_SELECTOR =
  '[data-latm-mount="modal"], [data-latm-mount="hub-popover"], [data-latm-mount="status-popover"], [data-latm-mount="date-popover"], [data-latm-mount="picker-popover"], .latm-popover, .latm-modal-backdrop, .latm-drawer-backdrop, .latm-settings-drawer, .latm-autocomplete-menu'
const SELECTION_CONTEXT_SELECTOR = `[data-latm-bulk-bar="true"], ${OVERLAY_CONTEXT_SELECTOR}`
const PROJECT_ITEM_SELECTOR = '.latm-proj-row, .latm-proj-list-row, .latm-proj-card'
const SELECTED_CLASS = 'latm-proj-item-selected'

const selectionControllers = new WeakMap<HTMLElement, ProjectSelectionController>()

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

interface RenderedItem {
  lowerName: string
  originalName: string
  itemEl: HTMLElement
  checkboxEl: HTMLInputElement
}

interface RenderedGroup {
  lowerNames: string[]
  checkboxEl: HTMLInputElement
}

function asHostElement(target: EventTarget | null): Element | null {
  if (!target || typeof target !== 'object') return null
  const node = target as Node
  if (node.nodeType === 1 && typeof (node as Element).closest === 'function') {
    return node as Element
  }
  const parent = (node as { parentElement?: Element | null }).parentElement
  if (parent && parent.nodeType === 1 && typeof parent.closest === 'function') {
    return parent
  }
  return null
}

export function clearProjectSelectionResources(hubContainer: HTMLElement): void {
  const ctrl = selectionControllers.get(hubContainer)
  if (!ctrl) return
  selectionControllers.delete(hubContainer)
  ctrl.destroy()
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
  const win = (doc.defaultView || window) as Window
  clearProjectSelectionResources(opts.hubContainer)

  let items: RenderedItem[] = []
  let groups: RenderedGroup[] = []
  let bulkBarHost: HTMLElement | null = null
  const cleanups: Array<() => void> = []

  const getSelectedNames = (): string[] =>
    items.filter((it) => selected.has(it.lowerName)).map((it) => it.originalName)

  const clearSelection = () => {
    selected.clear()
    anchor.current = null
    syncDom()
  }

  const selectRange = (fromLower: string, toLower: string) => {
    const fromIdx = items.findIndex((it) => it.lowerName === fromLower)
    const toIdx = items.findIndex((it) => it.lowerName === toLower)
    if (fromIdx === -1 || toIdx === -1) return
    for (let i = Math.min(fromIdx, toIdx); i <= Math.max(fromIdx, toIdx); i++) {
      selected.add(items[i].lowerName)
    }
  }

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
        onClick(btn)
      })
      bar.appendChild(btn)
    }

    const addDateAction = (
      actionKey: string,
      label: string,
      iconName: Parameters<typeof createUiIcon>[1],
      field: 'startDate' | 'targetDate'
    ) =>
      addActionBtn(actionKey, label, iconName, (btn) => {
        openDatePicker(doc, toAnchorRect(btn), {
          currentRaw: firstProject?.[field] ?? null,
          dateFormat: store.dateFormat,
          startOfWeek: store.startOfWeek,
          onSelect: (formatted) => {
            reportFailure(
              ctx,
              mutations.bulkUpdateProjectFields(selectedNames, { [field]: formatted })
            )
          },
          onClear: () => {
            reportFailure(ctx, mutations.bulkUpdateProjectFields(selectedNames, { [field]: null }))
          },
        })
      })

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

    addDateAction('start', 'Start', 'clock', 'startDate')
    addDateAction('target', 'Target', 'calendar', 'targetDate')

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

  const syncDom = () => {
    const hasSelection = selected.size > 0
    rootEl.classList.toggle('latm-has-selection', hasSelection)
    rootEl.classList.toggle('latm-selection-row-click', hasSelection)
    for (const it of items) {
      const isSel = selected.has(it.lowerName)
      it.checkboxEl.checked = isSel
      it.itemEl.classList.toggle(SELECTED_CLASS, isSel)
    }
    for (const grp of groups) {
      const total = grp.lowerNames.length
      const selCount = grp.lowerNames.filter((lower) => selected.has(lower)).length
      grp.checkboxEl.disabled = total === 0
      grp.checkboxEl.checked = total > 0 && selCount === total
      grp.checkboxEl.indeterminate = selCount > 0 && selCount < total
    }
    syncBulkBar()
  }

  // Escape clears the selection (even while a bulk-action popover is open).
  const keyTargets: Array<Window | Document> = [win]
  if (typeof window !== 'undefined' && window !== win) keyTargets.push(window)
  if (!doc.defaultView) keyTargets.push(doc)
  const onEscape = (e: KeyboardEvent) => {
    if (selected.size === 0) return
    if (e.key !== 'Escape' && e.key !== 'Esc' && e.code !== 'Escape') return
    const hasOpenOverlay = Boolean(doc.querySelector(OVERLAY_CONTEXT_SELECTOR))
    const activeEl = asHostElement(doc.activeElement)
    const inTextInput = Boolean(
      activeEl && activeEl.matches('input:not([type="checkbox"]), textarea, select')
    )
    if (!hasOpenOverlay && !inTextInput) {
      e.preventDefault()
      e.stopPropagation()
    }
    clearSelection()
  }
  for (const target of keyTargets) {
    target.addEventListener('keydown', onEscape as EventListener, true)
  }
  cleanups.push(() => {
    for (const target of keyTargets) {
      target.removeEventListener('keydown', onEscape as EventListener, true)
    }
  })

  // Clicking outside the project rows/cards (and outside bulk-action dialogs) dismisses selection.
  const pointerTarget: Window | Document = doc.defaultView || doc
  const onOutsidePointerDown = (e: Event) => {
    if (selected.size === 0) return
    const targetEl = asHostElement(e.target)
    const inItems = Boolean(
      targetEl &&
      rootEl.contains(targetEl) &&
      targetEl.closest(`${PROJECT_ITEM_SELECTOR}, .latm-group-select`)
    )
    const inContextDialog = Boolean(targetEl?.closest(SELECTION_CONTEXT_SELECTOR))
    if (inItems || inContextDialog) return
    clearSelection()
  }
  pointerTarget.addEventListener('pointerdown', onOutsidePointerDown, true)
  pointerTarget.addEventListener('mousedown', onOutsidePointerDown, true)
  cleanups.push(() => {
    pointerTarget.removeEventListener('pointerdown', onOutsidePointerDown, true)
    pointerTarget.removeEventListener('mousedown', onOutsidePointerDown, true)
  })

  let activeDragCleanup: (() => void) | null = null
  cleanups.push(() => activeDragCleanup?.())

  const controller: ProjectSelectionController = {
    beginRender(host) {
      activeDragCleanup?.()
      items = []
      groups = []
      bulkBarHost = host
    },

    registerItem(proj, itemEl) {
      const lowerName = proj.lowerName
      const chk = doc.createElement('input')
      chk.type = 'checkbox'
      chk.className = 'latm-row-select forbid-edit'
      chk.setAttribute('data-latm-project-select', proj.ticketId)
      chk.title = `Select ${proj.ticketId}`
      chk.setAttribute('aria-label', `Select ${proj.ticketId} ${proj.title}`)
      items.push({ lowerName, originalName: proj.originalName, itemEl, checkboxEl: chk })

      // While a selection is active, clicking anywhere on a row/card adds it to the selection
      // instead of triggering the clicked control (status, priority, title edit, open, ...).
      itemEl.addEventListener(
        'click',
        (e) => {
          if (selected.size === 0) return
          if (asHostElement(e.target)?.closest('.latm-row-select')) return
          e.preventDefault()
          e.stopPropagation()
          if (e.shiftKey && anchor.current) {
            selectRange(anchor.current, lowerName)
          } else {
            selected.add(lowerName)
            anchor.current = lowerName
          }
          syncDom()
        },
        true
      )

      let skipClick = false
      chk.addEventListener('mousedown', (downEv) => {
        if (downEv.button !== 0) return
        downEv.preventDefault()
        downEv.stopPropagation()
        skipClick = true
        if (downEv.shiftKey && anchor.current) {
          selectRange(anchor.current, lowerName)
          syncDom()
          return
        }
        const startIdx = items.findIndex((it) => it.lowerName === lowerName)
        const willSelect = !selected.has(lowerName)
        const baseSelected = new Set(selected)
        if (willSelect) selected.add(lowerName)
        else selected.delete(lowerName)
        anchor.current = lowerName
        syncDom()

        // Drag across checkboxes to extend (or clear) the selection. Cards in the grid layout
        // wrap, so hit-test against each item's full rect rather than only its bottom edge.
        const onMove = (moveEv: MouseEvent) => {
          if (startIdx === -1) return
          const hoverIdx = items.findIndex((it) => {
            const r = it.itemEl.getBoundingClientRect()
            return (
              moveEv.clientY >= r.top &&
              moveEv.clientY <= r.bottom &&
              moveEv.clientX >= r.left &&
              moveEv.clientX <= r.right
            )
          })
          if (hoverIdx === -1) return
          selected.clear()
          for (const key of baseSelected) selected.add(key)
          for (let i = Math.min(startIdx, hoverIdx); i <= Math.max(startIdx, hoverIdx); i++) {
            if (willSelect) selected.add(items[i].lowerName)
            else selected.delete(items[i].lowerName)
          }
          syncDom()
        }
        const cleanupDrag = () => {
          win.removeEventListener('mousemove', onMove, true)
          win.removeEventListener('mouseup', cleanupDrag, true)
          if (activeDragCleanup === cleanupDrag) activeDragCleanup = null
        }
        activeDragCleanup?.()
        activeDragCleanup = cleanupDrag
        win.addEventListener('mousemove', onMove, true)
        win.addEventListener('mouseup', cleanupDrag, true)
      })
      chk.addEventListener('click', (e) => {
        e.stopPropagation()
        if (skipClick) {
          skipClick = false
          e.preventDefault()
          return
        }
        if (e.shiftKey && anchor.current) {
          selectRange(anchor.current, lowerName)
        } else {
          if (selected.has(lowerName)) selected.delete(lowerName)
          else selected.add(lowerName)
          anchor.current = lowerName
        }
        syncDom()
      })
      return chk
    },

    registerGroup(groupKey, groupLabel, projects) {
      const lowerNames = projects.map((p) => p.lowerName)
      const chk = doc.createElement('input')
      chk.type = 'checkbox'
      chk.className = 'latm-row-select latm-group-select forbid-edit'
      chk.setAttribute('data-latm-project-group-select', groupKey)
      chk.title = `Select all projects in ${groupLabel}`
      chk.setAttribute('aria-label', `Select all projects in ${groupLabel}`)
      groups.push({ lowerNames, checkboxEl: chk })

      let skipClick = false
      const toggle = () => {
        if (lowerNames.length === 0) return
        if (lowerNames.every((lower) => selected.has(lower))) {
          for (const lower of lowerNames) selected.delete(lower)
        } else {
          for (const lower of lowerNames) selected.add(lower)
          anchor.current = lowerNames[0]
        }
        syncDom()
      }
      chk.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return
        e.preventDefault()
        e.stopPropagation()
        skipClick = true
        toggle()
      })
      chk.addEventListener('click', (e) => {
        e.stopPropagation()
        if (skipClick) {
          skipClick = false
          e.preventDefault()
          return
        }
        toggle()
      })
      return chk
    },

    endRender() {
      // Collapsed groups don't render their rows, so their selections are dropped (as on Tasks).
      const renderedLowers = new Set(items.map((it) => it.lowerName))
      for (const lower of Array.from(selected)) {
        if (!renderedLowers.has(lower)) selected.delete(lower)
      }
      if (anchor.current && !renderedLowers.has(anchor.current)) anchor.current = null
      syncDom()
    },

    clear: clearSelection,

    destroy() {
      for (const fn of cleanups.splice(0)) {
        try {
          fn()
        } catch {
          // Ignore cleanup error
        }
      }
    },
  }

  selectionControllers.set(opts.hubContainer, controller)
  return controller
}
