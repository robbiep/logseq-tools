import type { EntityType, StatusDefinition, StatusGroupDefinition } from '../model/types'
import { groupStatusesByStatusGroup, SETTINGS_STATUS_GROUP_ORDER } from '../model/workflows'
import { createStatusIcon, createUiIcon } from './icons'
import { createPropertyActionBar, type PropertyDialogActions } from './propertyActions'
import { anchorPopover } from './popoverFollow'
import { stopEvents, type AnchorRect } from './popoverPosition'
import { isTriggerPress } from './pickerToggle'
import { closePopover, isPopoverOpen, POPOVER_KEYS, registerActivePopover } from './popoverManager'
import { ListNavigation } from './listNavigation'

/** Statuses the picker shows at most, plus their group headings, before its list scrolls (T-21300). */
export const STATUS_PICKER_VISIBLE_STATUSES = 9
/** Height of those statuses and headings, set on the list; `styles.ts` also caps the list by the window height. */
const ROWS_HEIGHT_VAR = '--latm-status-rows-height'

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

/**
 * Limits `list` to its first `STATUS_PICKER_VISIBLE_STATUSES` statuses and the headings above
 * them. Measured, since headings are shorter than statuses and themes change both; `list` must be
 * in the document, scrolled to the top.
 */
function limitVisibleStatuses(doc: Document, list: HTMLElement, items: HTMLElement[]): void {
  if (items.length <= STATUS_PICKER_VISIBLE_STATUSES) return
  const lastVisible = items[STATUS_PICKER_VISIBLE_STATUSES - 1]
  const height = lastVisible.getBoundingClientRect().bottom - list.getBoundingClientRect().top
  if (!(height > 0)) return
  const style = (doc.defaultView ?? window).getComputedStyle(list)
  list.style.setProperty(ROWS_HEIGHT_VAR, `${height + (parseFloat(style.paddingBottom) || 0)}px`)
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

  const itemEls: HTMLButtonElement[] = []
  // Opens with no row highlighted, not even the current status (U-66); hover moves it too.
  const nav = new ListNavigation({ rows: () => itemEls })
  nav.bindHover(list)

  let closed = false
  let unregisterPopover = (): void => {}
  let stopFollowing = (): void => {}
  const close = () => {
    if (closed) return
    closed = true
    doc.removeEventListener('mousedown', onOutside, true)
    doc.removeEventListener('keydown', onKeyDown, true)
    stopFollowing()
    pop.remove()
    unregisterPopover()
    opts.onClose?.()
  }

  // One labelled group per status group with statuses (T-21293). Headings aren't in `itemEls`, so
  // keyboard and hover navigation skip them; `aria-label` on the group announces its name.
  const sections = groupStatusesByStatusGroup(
    opts.entityType,
    opts.statuses,
    SETTINGS_STATUS_GROUP_ORDER
  )
  for (const { group, statuses } of sections) {
    const groupEl = doc.createElement('div')
    groupEl.className = 'latm-status-popover-group'
    groupEl.setAttribute('role', 'group')
    groupEl.setAttribute('aria-label', group.name)

    const heading = doc.createElement('div')
    heading.className = 'latm-popover-section-label'
    heading.setAttribute('aria-hidden', 'true')
    heading.textContent = group.name
    groupEl.appendChild(heading)

    for (const st of statuses) {
      const isCurrent = st.name.toLowerCase() === opts.currentStatus.toLowerCase()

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
      groupEl.appendChild(btn)
    }
    list.appendChild(groupEl)
  }

  const onOutside = (e: MouseEvent) => {
    if (pop.contains(e.target as Node)) return
    if (isTriggerPress(POPOVER_KEYS.status, e)) return
    close()
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (closed) return
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      close()
      return
    }
    if (nav.handleKeyDown(e)) return
    // Enter with nothing highlighted does nothing, and never reaches the page behind.
    if (e.key === 'Enter') {
      e.preventDefault()
      e.stopPropagation()
    }
  }

  pop.style.visibility = 'hidden'
  pop.style.left = '0px'
  pop.style.top = '0px'
  doc.body.appendChild(pop)
  limitVisibleStatuses(doc, list, itemEls)
  stopFollowing = anchorPopover(doc, pop, anchor, { key: POPOVER_KEYS.status }).destroy
  pop.style.visibility = 'visible'

  unregisterPopover = registerActivePopover(POPOVER_KEYS.status, close, { doc, anchor: anchor.el })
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
