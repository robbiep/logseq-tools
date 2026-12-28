import {
  computeSavedViewsOverflowLayout,
  formatSavedViewTabLabel,
  moveSavedView,
  type SavedViewDrop,
} from '../model/views'
import { createUiIcon } from './icons'
import {
  type AnchorRect,
  positionAnchoredElement,
  stopEvents,
  toAnchorRect,
  visibleAnchorRect,
} from './popoverPosition'
import { bindSavedViewsReorder } from './savedViewsReorder'

export interface SavedViewsBarItem {
  id: string
  name: string
}

export interface OpenHubPopoverFn {
  (
    doc: Document,
    anchorEl: HTMLElement,
    anchorRect: AnchorRect,
    className: string,
    buildContent: (pop: HTMLDivElement, close: () => void) => void,
    anchorSelector?: string
  ): void
}

export interface OpenHubSubPopoverFn {
  (
    doc: Document,
    anchorEl: HTMLElement,
    anchorRect: AnchorRect,
    className: string,
    buildContent: (pop: HTMLDivElement, close: () => void) => void
  ): void
}

export interface CreateSavedViewsBarOptions<TView extends SavedViewsBarItem> {
  doc: Document
  views: readonly TView[]
  activeViewId: string | null
  isActiveViewDirty: boolean
  getViewCount: (view: TView) => number
  describeCurrentState: () => string
  hasDuplicateName: (candidateName: string, excludeId?: string) => boolean
  onSelectView: (view: TView) => void
  onCreateView: (trimmedName: string) => void
  onRenameView: (view: TView, trimmedName: string) => void
  onDuplicateView: (view: TView) => TView | null | undefined
  onDeleteView: (view: TView) => void
  /** A view was dragged, on the tabs or in the picker, next to another one. */
  onReorderView: (movedId: string, drop: SavedViewDrop) => void
  openPopover: OpenHubPopoverFn
  openSubPopover: OpenHubSubPopoverFn
  closePopover: () => void
  closeSubPopover: () => void
}

export interface SavedViewsBarHandle {
  el: HTMLDivElement
  syncLayout: () => void
  destroy: () => void
  getActiveTabEl: () => HTMLButtonElement | null
  /**
   * Re-reads every tab's count (`getViewCount`) and updates changed ones in place, then
   * re-fits the bar (used by the Tasks Hub's in-place patch, S6.7).
   */
  updateCounts: () => void
  openCreateViewPopover: (anchorEl: HTMLElement) => void
}

function estimateTabNaturalWidth(name: string, countText: string): number {
  const displayLabel = formatSavedViewTabLabel(name)
  return Math.round(44 + displayLabel.length * 7.2 + countText.length * 7)
}

function estimateMoreButtonWidth(hiddenCount: number): number {
  const text = `${hiddenCount} more...`
  return Math.round(22 + text.length * 6.8)
}

function measureWidth(el: HTMLElement): number {
  if (el.offsetWidth > 0) return el.offsetWidth
  const rect = el.getBoundingClientRect?.()
  return rect && rect.width > 0 ? Math.ceil(rect.width) : 0
}

export function createSavedViewsBar<TView extends SavedViewsBarItem>(
  opts: CreateSavedViewsBarOptions<TView>
): SavedViewsBarHandle {
  const { doc, views } = opts

  const shell = doc.createElement('div')
  shell.className = 'latm-custom-views-shell'

  const tabMap = new Map<string, HTMLButtonElement>()
  const naturalTabWidths = new Map<string, number>()
  const tabCountTexts = new Map<string, string>()
  let activeTabEl: HTMLButtonElement | null = null
  let cachedInlineSaveWidth = 0
  let cachedMoreWidth = 0
  let lastLayoutSig = ''

  const openContextMenu = (
    anchorBtn: HTMLElement,
    anchorRect: AnchorRect,
    view: TView,
    useSubPopover = false,
    parentCallbacks?: {
      onRename: () => void
      onDuplicate: (duplicated: TView | null | undefined) => void
      onDelete: () => void
    }
  ) => {
    let mode: 'menu' | 'rename' = 'menu'

    const renderMenu = (pop: HTMLDivElement, close: () => void) => {
      pop.textContent = ''

      if (mode === 'menu') {
        const list = doc.createElement('div')
        list.className = 'latm-popover-list'

        const renameItem = doc.createElement('button')
        renameItem.type = 'button'
        renameItem.setAttribute('data-latm-ctx-rename-view', view.id)
        renameItem.className = 'latm-popover-item forbid-edit'
        renameItem.appendChild(createUiIcon(doc, 'pencil', 12))
        const rLbl = doc.createElement('span')
        rLbl.textContent = 'Rename'
        renameItem.appendChild(rLbl)
        renameItem.addEventListener('click', () => {
          if (parentCallbacks) {
            close()
            parentCallbacks.onRename()
            return
          }
          mode = 'rename'
          renderMenu(pop, close)
          // Where the tab is now: the window may have been resized since the menu opened.
          positionAnchoredElement(doc, pop, visibleAnchorRect(anchorRect.el) ?? anchorRect)
          const inp = pop.querySelector<HTMLInputElement>(
            `[data-latm-ctx-rename-input="${view.id}"]`
          )
          inp?.focus()
          inp?.select()
        })

        const dupItem = doc.createElement('button')
        dupItem.type = 'button'
        dupItem.setAttribute('data-latm-ctx-duplicate-view', view.id)
        dupItem.className = 'latm-popover-item forbid-edit'
        dupItem.appendChild(createUiIcon(doc, 'copy', 12))
        const dupLbl = doc.createElement('span')
        dupLbl.textContent = 'Duplicate'
        dupItem.appendChild(dupLbl)
        dupItem.addEventListener('click', () => {
          close()
          const duplicated = opts.onDuplicateView(view)
          parentCallbacks?.onDuplicate(duplicated)
        })

        const delItem = doc.createElement('button')
        delItem.type = 'button'
        delItem.setAttribute('data-latm-ctx-delete-view', view.id)
        delItem.className = 'latm-popover-item latm-text-danger forbid-edit'
        delItem.appendChild(createUiIcon(doc, 'trash', 12))
        const dLbl = doc.createElement('span')
        dLbl.textContent = 'Delete'
        delItem.appendChild(dLbl)
        delItem.addEventListener('click', () => {
          close()
          opts.onDeleteView(view)
          parentCallbacks?.onDelete()
        })

        list.append(renameItem, dupItem, delItem)
        pop.appendChild(list)
        return
      }

      const wrap = doc.createElement('div')
      wrap.className = 'latm-view-ctx-rename'

      const input = doc.createElement('input')
      input.type = 'text'
      input.className = 'latm-input forbid-edit'
      input.value = view.name
      input.setAttribute('data-latm-ctx-rename-input', view.id)
      stopEvents(input, ['mousedown', 'mouseup', 'click', 'keydown', 'keyup', 'input'])

      const errEl = doc.createElement('div')
      errEl.className = 'latm-inline-field-error'
      errEl.setAttribute('data-latm-ctx-rename-error', view.id)
      errEl.style.display = 'none'

      const actionsRow = doc.createElement('div')
      actionsRow.className = 'latm-view-save-actions'

      const cancelBtn = doc.createElement('button')
      cancelBtn.type = 'button'
      cancelBtn.className = 'latm-btn latm-btn-sm forbid-edit'
      cancelBtn.textContent = 'Cancel'
      cancelBtn.addEventListener('click', () => close())

      const saveBtn = doc.createElement('button')
      saveBtn.type = 'button'
      saveBtn.setAttribute('data-latm-ctx-confirm-rename', view.id)
      saveBtn.className = 'latm-btn latm-btn-primary latm-btn-sm forbid-edit'
      saveBtn.textContent = 'Save'

      const submit = () => {
        const trimmed = input.value.trim()
        if (!trimmed) {
          errEl.textContent = 'View name cannot be empty.'
          errEl.style.display = 'block'
          input.classList.add('latm-input-error')
          input.focus()
          return
        }
        if (opts.hasDuplicateName(trimmed, view.id)) {
          errEl.textContent = `A view named "${trimmed}" already exists.`
          errEl.style.display = 'block'
          input.classList.add('latm-input-error')
          input.focus()
          return
        }
        close()
        opts.onRenameView(view, trimmed)
      }

      input.addEventListener('input', () => {
        errEl.textContent = ''
        errEl.style.display = 'none'
        input.classList.remove('latm-input-error')
      })
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          submit()
        }
      })
      saveBtn.addEventListener('click', submit)

      actionsRow.append(cancelBtn, saveBtn)
      wrap.append(input, errEl, actionsRow)
      pop.appendChild(wrap)

      setTimeout(() => {
        if (!pop.isConnected) return
        input.focus()
        input.select()
      }, 0)
    }

    if (useSubPopover) {
      opts.openSubPopover(doc, anchorBtn, anchorRect, 'latm-view-context-menu', renderMenu)
    } else {
      opts.openPopover(doc, anchorBtn, anchorRect, 'latm-view-context-menu', renderMenu)
    }
  }

  const openViewsDialog = (
    anchorBtn: HTMLElement,
    dialogOpts: { initialMode: 'list' | 'create'; anchorSelector?: string }
  ) => {
    let showCreateForm = dialogOpts.initialMode === 'create'
    let renamingViewId: string | null = null
    let searchQuery = ''
    let currentViews = [...views]
    let currentActiveViewId = opts.activeViewId

    const renderPopoverBody = (pop: HTMLDivElement, close: () => void) => {
      pop.textContent = ''
      opts.closeSubPopover()

      if (showCreateForm) {
        const hdr = doc.createElement('div')
        hdr.className = 'latm-popover-header latm-popover-header-row'
        const hdrTitle = doc.createElement('span')
        hdrTitle.textContent = 'Saved Views'
        const saveCurrentBtn = doc.createElement('button')
        saveCurrentBtn.type = 'button'
        saveCurrentBtn.setAttribute('data-latm-popover-save-view', 'true')
        saveCurrentBtn.className = 'latm-link-btn forbid-edit'
        saveCurrentBtn.textContent = '+ Save current'
        saveCurrentBtn.addEventListener('click', () => {
          renamingViewId = null
          showCreateForm = true
          renderPopoverBody(pop, close)
          pop.querySelector<HTMLInputElement>('[data-latm-view-name-input="true"]')?.focus()
        })
        hdr.append(hdrTitle, saveCurrentBtn)
        pop.appendChild(hdr)
      } else {
        const searchWrap = doc.createElement('div')
        searchWrap.className = 'latm-popover-search-wrap'
        const searchInput = doc.createElement('input')
        searchInput.type = 'text'
        searchInput.className = 'latm-popover-search forbid-edit'
        searchInput.setAttribute('data-latm-view-search-input', 'true')
        searchInput.placeholder = 'Search for a view...'
        searchInput.value = searchQuery
        stopEvents(searchInput, ['mousedown', 'mouseup', 'click', 'keydown', 'keyup', 'input'])
        searchWrap.appendChild(searchInput)
        pop.appendChild(searchWrap)

        searchInput.addEventListener('input', () => {
          searchQuery = searchInput.value
          renderViewRows()
        })
      }

      const body = doc.createElement('div')
      body.className = 'latm-hub-pop-body'

      if (showCreateForm) {
        const form = doc.createElement('div')
        form.className = 'latm-view-save-form'

        const nameInput = doc.createElement('input')
        nameInput.type = 'text'
        nameInput.className = 'latm-input forbid-edit'
        nameInput.setAttribute('data-latm-view-name-input', 'true')
        nameInput.placeholder = 'View name...'
        stopEvents(nameInput, ['mousedown', 'mouseup', 'click', 'keydown', 'keyup', 'input'])

        const summary = doc.createElement('div')
        summary.className = 'latm-view-save-summary'
        summary.textContent = opts.describeCurrentState()

        const errEl = doc.createElement('div')
        errEl.className = 'latm-inline-field-error'
        errEl.setAttribute('data-latm-view-name-error', 'true')
        errEl.style.display = 'none'

        const btnRow = doc.createElement('div')
        btnRow.className = 'latm-view-save-actions'

        const cancelBtn = doc.createElement('button')
        cancelBtn.type = 'button'
        cancelBtn.className = 'latm-btn latm-btn-sm forbid-edit'
        cancelBtn.textContent = 'Cancel'
        cancelBtn.addEventListener('click', () => {
          if (dialogOpts.initialMode === 'create' && currentViews.length === 0) {
            close()
            return
          }
          showCreateForm = false
          renderPopoverBody(pop, close)
        })

        const confirmBtn = doc.createElement('button')
        confirmBtn.type = 'button'
        confirmBtn.setAttribute('data-latm-confirm-save-view', 'true')
        confirmBtn.className = 'latm-btn latm-btn-primary latm-btn-sm forbid-edit'
        confirmBtn.textContent = 'Save'

        const submitCreate = () => {
          const trimmed = nameInput.value.trim()
          if (!trimmed) {
            errEl.textContent = 'View name cannot be empty.'
            errEl.style.display = 'block'
            nameInput.classList.add('latm-input-error')
            nameInput.focus()
            return
          }
          if (opts.hasDuplicateName(trimmed)) {
            errEl.textContent = `A view named "${trimmed}" already exists.`
            errEl.style.display = 'block'
            nameInput.classList.add('latm-input-error')
            nameInput.focus()
            return
          }
          close()
          opts.onCreateView(trimmed)
        }

        nameInput.addEventListener('input', () => {
          errEl.textContent = ''
          errEl.style.display = 'none'
          nameInput.classList.remove('latm-input-error')
        })
        nameInput.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            submitCreate()
          }
        })
        confirmBtn.addEventListener('click', submitCreate)

        btnRow.append(cancelBtn, confirmBtn)
        form.append(nameInput, summary, errEl, btnRow)
        body.appendChild(form)
      }

      const listContainer = doc.createElement('div')
      listContainer.className = 'latm-hub-pop-checks'
      listContainer.style.maxHeight = '260px'

      // Rows sit in their own element so a drag can auto-scroll `listContainer` around them.
      const rowsEl = doc.createElement('div')
      rowsEl.className = 'latm-view-rows'
      listContainer.appendChild(rowsEl)
      let unbindReorder: (() => void) | null = null

      const renderViewRows = () => {
        unbindReorder?.()
        unbindReorder = null
        rowsEl.textContent = ''
        const q = searchQuery.trim().toLowerCase()
        const filtered = q
          ? currentViews.filter((v) => v.name.toLowerCase().includes(q))
          : currentViews

        if (currentViews.length === 0 && !showCreateForm) {
          const empty = doc.createElement('div')
          empty.className = 'latm-settings-hint'
          empty.textContent = 'No saved views yet. Click "+ New view" to create one.'
          rowsEl.appendChild(empty)
          return
        }

        if (filtered.length === 0 && q) {
          const empty = doc.createElement('div')
          empty.className = 'latm-settings-hint'
          empty.textContent = `No views matching "${searchQuery.trim()}".`
          rowsEl.appendChild(empty)
          return
        }

        for (const view of filtered) {
          const isActive = currentActiveViewId === view.id
          const row = doc.createElement('div')
          row.className = `latm-view-row ${isActive ? 'latm-view-row-active' : ''}`
          row.setAttribute('data-latm-view-row', view.id)

          if (renamingViewId === view.id) {
            const renameWrap = doc.createElement('div')
            renameWrap.style.cssText = 'display:flex;flex-direction:column;gap:4px;width:100%;'

            const inputRow = doc.createElement('div')
            inputRow.style.cssText = 'display:flex;align-items:center;gap:4px;'

            const renameInput = doc.createElement('input')
            renameInput.type = 'text'
            renameInput.className = 'latm-input forbid-edit'
            renameInput.value = view.name
            renameInput.setAttribute('data-latm-rename-view-input', view.id)
            stopEvents(renameInput, ['mousedown', 'mouseup', 'click', 'keydown', 'keyup', 'input'])

            const errEl = doc.createElement('div')
            errEl.className = 'latm-inline-field-error'
            errEl.setAttribute('data-latm-rename-view-error', view.id)
            errEl.style.display = 'none'

            const saveRenameBtn = doc.createElement('button')
            saveRenameBtn.type = 'button'
            saveRenameBtn.className = 'latm-btn latm-btn-primary latm-btn-sm forbid-edit'
            saveRenameBtn.setAttribute('data-latm-confirm-rename-view', view.id)
            saveRenameBtn.textContent = 'Save'

            const cancelRenameBtn = doc.createElement('button')
            cancelRenameBtn.type = 'button'
            cancelRenameBtn.className = 'latm-icon-btn forbid-edit'
            cancelRenameBtn.title = 'Cancel'
            cancelRenameBtn.appendChild(createUiIcon(doc, 'close', 12))
            cancelRenameBtn.addEventListener('click', () => {
              renamingViewId = null
              renderViewRows()
            })

            const submitRename = () => {
              const trimmed = renameInput.value.trim()
              if (!trimmed) {
                errEl.textContent = 'View name cannot be empty.'
                errEl.style.display = 'block'
                renameInput.classList.add('latm-input-error')
                renameInput.focus()
                return
              }
              if (opts.hasDuplicateName(trimmed, view.id)) {
                errEl.textContent = `A view named "${trimmed}" already exists.`
                errEl.style.display = 'block'
                renameInput.classList.add('latm-input-error')
                renameInput.focus()
                return
              }
              currentViews = currentViews.map((v) =>
                v.id === view.id ? { ...v, name: trimmed } : v
              )
              renamingViewId = null
              opts.onRenameView(view, trimmed)
              renderViewRows()
            }

            renameInput.addEventListener('input', () => {
              errEl.textContent = ''
              errEl.style.display = 'none'
              renameInput.classList.remove('latm-input-error')
            })
            renameInput.addEventListener('keydown', (e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                submitRename()
              }
            })
            saveRenameBtn.addEventListener('click', submitRename)

            inputRow.append(renameInput, saveRenameBtn, cancelRenameBtn)
            renameWrap.append(inputRow, errEl)
            row.appendChild(renameWrap)
          } else {
            const selectBtn = doc.createElement('button')
            selectBtn.type = 'button'
            selectBtn.className = 'latm-view-select-btn forbid-edit'
            selectBtn.setAttribute('data-latm-select-view', view.id)

            selectBtn.appendChild(createUiIcon(doc, 'bookmark', 12))

            const nameSpan = doc.createElement('span')
            nameSpan.className = 'latm-truncate'
            nameSpan.textContent = view.name

            const cntSpan = doc.createElement('span')
            cntSpan.className = 'latm-preset-count latm-tabular-nums'
            cntSpan.textContent = String(opts.getViewCount(view))

            selectBtn.append(nameSpan, cntSpan)
            if (isActive) {
              const chk = createUiIcon(doc, 'check', 12)
              chk.classList.add('latm-popover-item-check')
              selectBtn.appendChild(chk)
            }
            selectBtn.addEventListener('click', () => {
              close()
              opts.onSelectView(view)
            })

            const rowActions = doc.createElement('div')
            rowActions.className = 'latm-view-row-actions'

            const menuTrigger = doc.createElement('button')
            menuTrigger.type = 'button'
            menuTrigger.className = 'latm-icon-btn latm-view-row-menu-btn forbid-edit'
            menuTrigger.setAttribute('data-latm-view-row-menu', view.id)
            menuTrigger.title = `Options for ${view.name}`
            menuTrigger.setAttribute('aria-label', `Options for ${view.name}`)
            menuTrigger.appendChild(createUiIcon(doc, 'ellipsis', 12))
            const openRowContextMenu = (anchor: HTMLElement, rect: AnchorRect, targetView: TView) => {
              openContextMenu(anchor, rect, targetView, true, {
                onRename: () => {
                  showCreateForm = false
                  renamingViewId = targetView.id
                  renderViewRows()
                  const inp = listContainer.querySelector<HTMLInputElement>(
                    `[data-latm-rename-view-input="${targetView.id}"]`
                  )
                  inp?.focus()
                  inp?.select()
                },
                onDuplicate: (duplicated) => {
                  if (duplicated) {
                    const idx = currentViews.findIndex((v) => v.id === targetView.id)
                    if (idx >= 0) {
                      currentViews.splice(idx + 1, 0, duplicated)
                    } else {
                      currentViews.push(duplicated)
                    }
                    currentActiveViewId = duplicated.id
                  }
                  renderViewRows()
                },
                onDelete: () => {
                  currentViews = currentViews.filter((v) => v.id !== targetView.id)
                  if (currentActiveViewId === targetView.id) {
                    currentActiveViewId = null
                  }
                  if (currentViews.length === 0 && !showCreateForm) {
                    close()
                  } else {
                    renderViewRows()
                  }
                },
              })
            }

            menuTrigger.addEventListener('click', (e) => {
              e.preventDefault()
              e.stopPropagation()
              openRowContextMenu(menuTrigger, toAnchorRect(menuTrigger), view)
            })

            row.addEventListener('contextmenu', (e) => {
              e.preventDefault()
              e.stopPropagation()
              const rect: AnchorRect =
                e.clientX || e.clientY
                  ? { left: e.clientX, top: e.clientY, right: e.clientX, bottom: e.clientY }
                  : toAnchorRect(menuTrigger)
              openRowContextMenu(row, rect, view)
            })

            rowActions.append(menuTrigger)
            row.append(selectBtn, rowActions)
          }

          rowsEl.appendChild(row)
        }

        // Not while searching (hidden views make the new place ambiguous) or renaming (the
        // re-render after a drop would discard the typed name).
        if (q || renamingViewId !== null) return
        unbindReorder = bindSavedViewsReorder({
          container: rowsEl,
          itemAttr: 'data-latm-view-row',
          axis: 'y',
          viewIds: () => currentViews.map((v) => v.id),
          ignoreSelector: '[data-latm-view-row-menu]',
          inPopover: true,
          onDragStart: opts.closeSubPopover,
          onReorder: (movedId, drop) => {
            currentViews = [...moveSavedView(currentViews, movedId, drop)]
            opts.onReorderView(movedId, drop)
            renderViewRows()
          },
        })
      }

      renderViewRows()
      if (currentViews.length > 0 || !showCreateForm) {
        body.appendChild(listContainer)
      }

      if (!showCreateForm) {
        const divider = doc.createElement('div')
        divider.className = 'latm-popover-divider'
        const newViewBtn = doc.createElement('button')
        newViewBtn.type = 'button'
        newViewBtn.setAttribute('data-latm-popover-save-view', 'true')
        newViewBtn.className = 'latm-popover-item latm-view-footer-btn forbid-edit'
        newViewBtn.appendChild(createUiIcon(doc, 'plus', 13))
        const nvLbl = doc.createElement('span')
        nvLbl.textContent = 'New view'
        newViewBtn.appendChild(nvLbl)
        newViewBtn.addEventListener('click', () => {
          renamingViewId = null
          showCreateForm = true
          renderPopoverBody(pop, close)
          pop.querySelector<HTMLInputElement>('[data-latm-view-name-input="true"]')?.focus()
        })
        body.append(divider, newViewBtn)
      }

      pop.appendChild(body)

      setTimeout(() => {
        if (!pop.isConnected) return
        if (showCreateForm) {
          pop.querySelector<HTMLInputElement>('[data-latm-view-name-input="true"]')?.focus()
        } else {
          pop.querySelector<HTMLInputElement>('[data-latm-view-search-input="true"]')?.focus()
        }
      }, 0)
    }

    opts.openPopover(
      doc,
      anchorBtn,
      toAnchorRect(anchorBtn),
      'latm-hub-views-popover',
      renderPopoverBody,
      dialogOpts.anchorSelector
    )
  }

  for (const view of views) {
    const isViewActive = opts.activeViewId === view.id
    const isViewDirtyInitial = isViewActive && opts.isActiveViewDirty
    const countText = String(opts.getViewCount(view))
    tabCountTexts.set(view.id, countText)

    const btn = doc.createElement('button')
    btn.type = 'button'
    btn.setAttribute('data-latm-saved-view', view.id)
    btn.className = `latm-preset-tab latm-saved-view-tab forbid-edit ${
      isViewActive ? 'latm-preset-tab-active' : ''
    } ${isViewDirtyInitial ? 'latm-view-tab-dirty' : ''}`
    btn.title = isViewActive
      ? `${view.name} (Click to rename or delete)`
      : `${view.name} (Right-click to rename or delete)`
    btn.appendChild(createUiIcon(doc, 'bookmark', 11))

    const lbl = doc.createElement('span')
    lbl.className = 'latm-saved-view-label'
    lbl.textContent = formatSavedViewTabLabel(view.name)

    const dirtyDot = doc.createElement('span')
    dirtyDot.className = 'latm-view-dirty-dot'
    dirtyDot.setAttribute('aria-hidden', 'true')
    dirtyDot.title = 'Modified'

    const cnt = doc.createElement('span')
    cnt.className = 'latm-preset-count latm-tabular-nums'
    cnt.textContent = countText

    btn.append(lbl, dirtyDot, cnt)
    btn.addEventListener('mousedown', (e) => {
      e.preventDefault()
      e.stopPropagation()
    })
    btn.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      if (opts.activeViewId === view.id) {
        openContextMenu(btn, toAnchorRect(btn), view)
        return
      }
      opts.onSelectView(view)
    })
    btn.addEventListener('contextmenu', (e) => {
      e.preventDefault()
      e.stopPropagation()
      const anchorRect: AnchorRect =
        e.clientX || e.clientY
          ? { left: e.clientX, top: e.clientY, right: e.clientX, bottom: e.clientY }
          : toAnchorRect(btn)
      openContextMenu(btn, anchorRect, view)
    })

    if (isViewActive) {
      activeTabEl = btn
    }
    tabMap.set(view.id, btn)
    shell.appendChild(btn)
  }

  const moreBtn = doc.createElement('button')
  moreBtn.type = 'button'
  moreBtn.setAttribute('data-latm-views-more', 'true')
  moreBtn.setAttribute('aria-expanded', 'false')
  moreBtn.className = 'latm-views-more-btn forbid-edit'
  moreBtn.addEventListener('mousedown', (e) => {
    e.preventDefault()
    e.stopPropagation()
  })
  moreBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    openViewsDialog(moreBtn, {
      initialMode: 'list',
      anchorSelector: '[data-latm-views-more="true"]',
    })
  })

  const inlineSaveBtn = doc.createElement('button')
  inlineSaveBtn.type = 'button'
  inlineSaveBtn.setAttribute('data-latm-open-views', 'true')
  inlineSaveBtn.setAttribute('data-latm-inline-save-view', 'true')
  inlineSaveBtn.className = 'latm-save-view-inline-btn forbid-edit'
  inlineSaveBtn.title = 'Save current filter & display settings as a view'
  inlineSaveBtn.setAttribute('aria-label', 'Save View')
  inlineSaveBtn.appendChild(createUiIcon(doc, 'plus', 11))
  const saveViewLbl = doc.createElement('span')
  saveViewLbl.className = 'latm-save-view-label'
  saveViewLbl.textContent = 'Save View'
  inlineSaveBtn.appendChild(saveViewLbl)
  inlineSaveBtn.addEventListener('mousedown', (e) => {
    e.preventDefault()
    e.stopPropagation()
  })
  inlineSaveBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    openViewsDialog(inlineSaveBtn, { initialMode: 'create' })
  })
  shell.appendChild(inlineSaveBtn)

  const syncLayout = () => {
    if (views.length === 0) return

    const availableWidth =
      shell.clientWidth > 0
        ? shell.clientWidth
        : Math.floor(shell.getBoundingClientRect?.().width ?? 0)

    for (const view of views) {
      const btn = tabMap.get(view.id)
      if (!btn) continue
      if (btn.isConnected) {
        const measured = measureWidth(btn)
        if (measured > 0) {
          naturalTabWidths.set(view.id, measured)
        }
      }
    }

    if (
      inlineSaveBtn.isConnected &&
      !inlineSaveBtn.classList.contains('latm-save-view-compact')
    ) {
      const measuredSave = measureWidth(inlineSaveBtn)
      if (measuredSave > 0) {
        cachedInlineSaveWidth = measuredSave
      }
    }

    if (moreBtn.isConnected) {
      const measuredMore = measureWidth(moreBtn)
      if (measuredMore > 0) {
        cachedMoreWidth = measuredMore
      }
    }

    const naturalWidths = views.map((v) => {
      const cached = naturalTabWidths.get(v.id)
      if (cached && cached > 0) return cached
      return estimateTabNaturalWidth(v.name, tabCountTexts.get(v.id) ?? '0')
    })

    const computed = computeSavedViewsOverflowLayout({
      viewIds: views.map((v) => v.id),
      naturalWidths,
      availableWidth,
      inlineSaveWidth: cachedInlineSaveWidth > 0 ? cachedInlineSaveWidth : 88,
      compactSaveWidth: 28,
      moreButtonWidth: cachedMoreWidth > 0 ? cachedMoreWidth : estimateMoreButtonWidth(views.length),
      gap: 12,
      activeViewId: opts.activeViewId,
      minVisible: 1,
    })

    const sig = `${computed.visibleIndices.join(',')}|${computed.hiddenCount}|${computed.useCompactSave}`
    if (sig === lastLayoutSig) return
    lastLayoutSig = sig

    inlineSaveBtn.classList.toggle('latm-save-view-compact', computed.useCompactSave)

    const visibleBtns: HTMLButtonElement[] = []
    computed.visibleIndices.forEach((viewIdx) => {
      const view = views[viewIdx]
      const btn = tabMap.get(view.id)
      if (!btn) return
      visibleBtns.push(btn)
    })

    if (computed.hiddenCount > 0) {
      moreBtn.textContent = `${computed.hiddenCount} more...`
      moreBtn.title = `Show ${computed.hiddenCount} more saved view${computed.hiddenCount === 1 ? '' : 's'}`
    }

    for (const btn of tabMap.values()) btn.remove()
    moreBtn.remove()
    for (const btn of visibleBtns) {
      shell.appendChild(btn)
    }
    if (computed.hiddenCount > 0) {
      shell.appendChild(moreBtn)
    }
    shell.appendChild(inlineSaveBtn)
  }

  const win = doc.defaultView || (typeof window !== 'undefined' ? window : null)
  const onWinResize = () => {
    if (!shell.isConnected) {
      destroy()
      return
    }
    syncLayout()
  }
  win?.addEventListener('resize', onWinResize)

  let ro: ResizeObserver | null = null
  const ResizeObserverCtor =
    (win as (Window & { ResizeObserver?: typeof ResizeObserver }) | null)?.ResizeObserver ??
    (globalThis as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver
  if (typeof ResizeObserverCtor === 'function') {
    ro = new ResizeObserverCtor(() => {
      if (!shell.isConnected) {
        destroy()
        return
      }
      syncLayout()
    })
    ro.observe(shell)
  }

  const unbindTabReorder = bindSavedViewsReorder({
    container: shell,
    itemAttr: 'data-latm-saved-view',
    axis: 'x',
    viewIds: () => views.map((v) => v.id),
    onDragStart: opts.closePopover,
    onReorder: opts.onReorderView,
  })

  let destroyed = false
  const destroy = () => {
    if (destroyed) return
    destroyed = true
    unbindTabReorder()
    win?.removeEventListener('resize', onWinResize)
    if (ro) {
      ro.disconnect()
      ro = null
    }
  }

  return {
    el: shell,
    syncLayout,
    destroy,
    getActiveTabEl: () => activeTabEl,
    updateCounts: () => {
      let changed = false
      for (const view of views) {
        const countText = String(opts.getViewCount(view))
        if (tabCountTexts.get(view.id) === countText) continue
        tabCountTexts.set(view.id, countText)
        const cnt = tabMap.get(view.id)?.querySelector('.latm-preset-count')
        if (cnt) cnt.textContent = countText
        changed = true
      }
      if (changed) syncLayout()
    },
    openCreateViewPopover: (anchorEl: HTMLElement) =>
      openViewsDialog(anchorEl, { initialMode: 'create' }),
  }
}
