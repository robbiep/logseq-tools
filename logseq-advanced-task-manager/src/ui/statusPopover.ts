import type { EntityType, StatusDefinition, StatusGroupDefinition } from '../model/types'
import { orderStatusesByGroup } from '../model/workflows'
import { createStatusIcon, createUiIcon } from './icons'
import { createPropertyActionBar, type PropertyDialogActions } from './propertyActions'
import { positionAnchoredElement, stopEvents, type AnchorRect } from './popoverPosition'
import { closePopover, isPopoverOpen, POPOVER_KEYS, registerActivePopover } from './popoverManager'

export interface StatusPopoverOptions {
  entityType: EntityType
  statuses: StatusDefinition[]
  statusGroups?: StatusGroupDefinition[]
  currentStatus: string
  onSelect: (statusName: string) => void
  onClose?: () => void
  /** Filter/open buttons for the current status (F1.6). */
  actions?: PropertyDialogActions | null
}

export function hasActiveStatusPopover(): boolean {
  return isPopoverOpen(POPOVER_KEYS.status)
}

export function closeActiveStatusPopover(): void {
  closePopover(POPOVER_KEYS.status)
}

export function openStatusPopover(
  doc: Document,
  anchor: AnchorRect,
  opts: StatusPopoverOptions
): () => void {
  closeActiveStatusPopover()

  const pop = doc.createElement('div')
  pop.className = 'latm-popover latm-status-popover forbid-edit'
  pop.setAttribute('data-latm-mount', 'status-popover')
  pop.setAttribute('role', 'listbox')
  pop.setAttribute(
    'aria-label',
    opts.entityType === 'task' ? 'Select task status' : 'Select project status'
  )
  pop.tabIndex = -1

  stopEvents(pop, ['mousedown', 'mouseup', 'click'])

  const currentDef = opts.statuses.find(
    (st) => st.name.toLowerCase() === opts.currentStatus.toLowerCase()
  )
  const currentLabel = doc.createElement('span')
  currentLabel.className = 'latm-popover-item-label'
  currentLabel.textContent = currentDef?.name ?? opts.currentStatus
  const actionBar = createPropertyActionBar(doc, 'Status', opts.actions, () => close(), [
    ...(currentDef ? [createStatusIcon(doc, currentDef.icon, currentDef.color, 14)] : []),
    currentLabel,
  ])
  if (actionBar) pop.appendChild(actionBar)

  const list = doc.createElement('div')
  list.className = 'latm-popover-list'
  pop.appendChild(list)

  const orderedStatuses: StatusDefinition[] = []
  const itemEls: HTMLButtonElement[] = []

  let activeIdx = 0

  const updateActiveVisual = () => {
    itemEls.forEach((btn, i) => {
      if (i === activeIdx) {
        btn.classList.add('latm-popover-item-active')
      } else {
        btn.classList.remove('latm-popover-item-active')
      }
    })
  }

  let closed = false
  let unregisterPopover = (): void => {}
  const close = () => {
    if (closed) return
    closed = true
    doc.removeEventListener('mousedown', onOutside, true)
    doc.removeEventListener('keydown', onKeyDown, true)
    pop.remove()
    unregisterPopover()
    opts.onClose?.()
  }

  const sequentialStatuses = orderStatusesByGroup(opts.statuses)
  for (const st of sequentialStatuses) {
    const idx = orderedStatuses.length
    orderedStatuses.push(st)
    const isCurrent = st.name.toLowerCase() === opts.currentStatus.toLowerCase()
    if (isCurrent) activeIdx = idx

    const btn = doc.createElement('button')
    btn.type = 'button'
    btn.className = 'latm-popover-item forbid-edit'
    btn.setAttribute('role', 'option')
    btn.setAttribute('aria-selected', isCurrent ? 'true' : 'false')
    btn.dataset.statusName = st.name
    if (isCurrent) btn.classList.add('latm-popover-item-selected')

    const icon = createStatusIcon(doc, st.icon, st.color, 14)
    const label = doc.createElement('span')
    label.className = 'latm-popover-item-label'
    label.textContent = st.name

    btn.append(icon, label)

    if (isCurrent) {
      const checkWrap = doc.createElement('span')
      checkWrap.className = 'latm-popover-item-check'
      checkWrap.appendChild(createUiIcon(doc, 'check', 13))
      btn.appendChild(checkWrap)
    }

    btn.addEventListener('mouseenter', () => {
      activeIdx = idx
      updateActiveVisual()
    })

    btn.addEventListener('mousedown', (e) => {
      e.preventDefault()
      e.stopPropagation()
    })

    btn.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      close()
      opts.onSelect(st.name)
    })

    itemEls.push(btn)
    list.appendChild(btn)
  }

  updateActiveVisual()

  const onOutside = (e: MouseEvent) => {
    if (!pop.contains(e.target as Node)) {
      close()
    }
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (closed) return
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      close()
      return
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      e.stopPropagation()
      if (itemEls.length > 0) {
        activeIdx = (activeIdx + 1) % itemEls.length
        updateActiveVisual()
      }
      return
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      e.stopPropagation()
      if (itemEls.length > 0) {
        activeIdx = (activeIdx - 1 + itemEls.length) % itemEls.length
        updateActiveVisual()
      }
      return
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      e.stopPropagation()
      const chosen = orderedStatuses[activeIdx]
      if (chosen) {
        close()
        opts.onSelect(chosen.name)
      }
    }
  }

  pop.style.visibility = 'hidden'
  pop.style.left = '0px'
  pop.style.top = '0px'
  doc.body.appendChild(pop)
  positionAnchoredElement(doc, pop, anchor)
  pop.style.visibility = 'visible'

  unregisterPopover = registerActivePopover(POPOVER_KEYS.status, close)
  doc.addEventListener('keydown', onKeyDown, true)
  setTimeout(() => {
    if (!closed) {
      doc.addEventListener('mousedown', onOutside, true)
      try {
        pop.focus({ preventScroll: true })
      } catch {
        // Ignore cross-realm focus errors
      }
    }
  }, 0)

  return close
}
