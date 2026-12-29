/**
 * The bulk action bar of selected tasks (`groupedList.ts`) and projects (`projectSelection.ts`):
 * count, **Select all**, one button per property, Clone, Delete and clear.
 *
 * The bar is always one line (T-21324). When its host is too narrow it collapses in the steps of
 * `BULK_BAR_STEP`, only as far as needed, and expands again when room returns. The widths come from
 * the DOM, so the CSS stays the one source of truth. In the last step the property and Clone buttons
 * move into a `...` menu, a small form of the drag handle menu.
 *
 * Callers rebuild the bar on every selection change with `renderBulkBar` and drop it with
 * `clearBulkBar`, also when their selection controller is destroyed.
 */
import { createBulkSelectAllButton } from './bulkSelectAll'
import { isPointerClick } from './dom'
import { observeElementResize, px } from './fitDom'
import { createUiIcon, type UiIconName } from './icons'
import { onLabelFontsLoaded } from './labelFit'
import { togglePicker } from './pickerToggle'
import { closePopoverMenuIn, openPopoverMenu, type PopoverMenuItem } from './popoverMenu'
import { stopEvents } from './popoverPosition'
import { BULK_MENU_MOUNT, type SelectionController } from './selectionController'

/** How far the bar is collapsed; each step includes the ones before it. */
export const BULK_BAR_STEP = {
  full: 0,
  /** Property buttons show only their icon. */
  propertyIcons: 1,
  /** **Select all** is hidden. */
  noSelectAll: 2,
  /** Only the count, `...`, the Delete icon and clear are left. */
  minimal: 3,
} as const

/** The first step whose width fits `room`, else the last one. Asks for no width past that step. */
export function pickBulkBarStep(widthOf: (step: number) => number, room: number): number {
  let step: number = BULK_BAR_STEP.full
  while (step < BULK_BAR_STEP.minimal && widthOf(step) > room) step++
  return step
}

export interface BulkBarProperty {
  /** `data-latm-bulk-action` value. */
  key: string
  label: string
  icon: UiIconName
  /** Opens the property's picker at `anchor`: its button, or the `...` one in the last step. */
  open: (anchor: HTMLElement) => void
}

export interface BulkBarOptions {
  entityType: 'task' | 'project'
  /** Number of selected items. */
  count: number
  selection: SelectionController
  properties: readonly BulkBarProperty[]
  onClone: () => void
  onDelete: () => void
}

/** Teardown of the bar in each host. */
const mountedBars = new WeakMap<HTMLElement, () => void>()

/** Empties and hides `host`, and stops fitting its bar. */
export function clearBulkBar(host: HTMLElement): void {
  mountedBars.get(host)?.()
  mountedBars.delete(host)
  host.textContent = ''
  host.style.display = 'none'
}

/** Shows the bar in `host`, replacing the one there. */
export function renderBulkBar(doc: Document, host: HTMLElement, opts: BulkBarOptions): void {
  clearBulkBar(host)
  const { entityType, selection, properties } = opts
  const noun = entityType === 'task' ? 'tasks' : 'projects'

  const bar = doc.createElement('div')
  bar.className = 'latm-bulk-bar forbid-edit'
  bar.setAttribute('data-latm-bulk-bar', 'true')
  bar.setAttribute('role', 'toolbar')
  bar.setAttribute('aria-label', `Bulk edit selected ${noun}`)
  stopEvents(bar, ['mousedown', 'mouseup', 'click'])

  const createSep = () => {
    const sep = doc.createElement('span')
    sep.className = 'latm-bulk-sep'
    return sep
  }
  const onPress = (btn: HTMLButtonElement, run: (e: MouseEvent) => void) => {
    btn.addEventListener('mousedown', (e) => {
      e.preventDefault()
      e.stopPropagation()
    })
    btn.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      run(e)
    })
  }
  /** The label stays the button's name and tooltip while its text is hidden. */
  const createAction = (key: string, label: string, icon: UiIconName, run: (btn: HTMLElement) => void) => {
    const btn = doc.createElement('button')
    btn.type = 'button'
    btn.className = 'latm-bulk-btn forbid-edit'
    btn.setAttribute('data-latm-bulk-action', key)
    btn.title = label
    btn.setAttribute('aria-label', label)
    const text = doc.createElement('span')
    text.textContent = label
    btn.append(createUiIcon(doc, icon, 12), text)
    onPress(btn, () => togglePicker(btn, `bulk:${entityType}:${key}`, () => run(btn)))
    return { btn, text }
  }
  const createIconButton = (label: string, title: string, icon: UiIconName, run: (e: MouseEvent) => void) => {
    const btn = doc.createElement('button')
    btn.type = 'button'
    btn.className = 'latm-icon-btn forbid-edit'
    btn.title = title
    btn.setAttribute('aria-label', label)
    btn.appendChild(createUiIcon(doc, icon, 12))
    onPress(btn, run)
    return btn
  }

  const countEl = doc.createElement('span')
  countEl.className = 'latm-bulk-count latm-tabular-nums'
  countEl.textContent = `${opts.count} selected`
  const selectAll = createBulkSelectAllButton(doc, selection, noun)
  const propertyActions = properties.map((p) => createAction(p.key, p.label, p.icon, p.open))
  const actionsSep = createSep()
  const clone = createAction('clone', 'Clone', 'copy', opts.onClone)

  const more = createIconButton('More actions', 'More actions', 'ellipsis', (e) =>
    openBulkMenu(doc, more, opts, isPointerClick(e))
  )
  more.setAttribute('data-latm-bulk-more', 'true')
  more.setAttribute('aria-haspopup', 'menu')
  more.setAttribute('aria-expanded', 'false')

  const del = createAction('delete', 'Delete', 'trash', opts.onDelete)
  del.btn.classList.add('latm-bulk-btn-danger')

  const clear = createIconButton('Clear selection', 'Clear selection (Esc)', 'close', () => selection.clear())
  clear.classList.add('latm-bulk-clear-btn')
  clear.setAttribute('data-latm-bulk-clear', 'true')

  bar.append(
    countEl,
    selectAll,
    createSep(),
    ...propertyActions.map(({ btn }) => btn),
    actionsSep,
    clone.btn,
    more,
    del.btn,
    clear
  )

  const applyStep = (step: number) => {
    const minimal = step >= BULK_BAR_STEP.minimal
    for (const { btn, text } of propertyActions) {
      btn.hidden = minimal
      text.hidden = step >= BULK_BAR_STEP.propertyIcons
    }
    selectAll.hidden = step >= BULK_BAR_STEP.noSelectAll
    actionsSep.hidden = minimal
    clone.btn.hidden = minimal
    more.hidden = !minimal
    del.text.hidden = minimal
  }

  /**
   * The bar's width per step, each read when first needed: a drag selection rebuilds the bar on
   * every pointer move. Only a font load changes them, since new content means a new bar.
   */
  const widths = new Map<number, number>()
  const widthOf = (step: number): number => {
    let width = widths.get(step)
    if (width === undefined) {
      applyStep(step)
      width = bar.getBoundingClientRect().width
      widths.set(step, width)
    }
    return width
  }
  const fit = () => {
    const style = doc.defaultView?.getComputedStyle(host)
    const room = host.getBoundingClientRect().width - px(style?.paddingLeft) - px(style?.paddingRight)
    // Not laid out (a hidden page): fitted once it is shown.
    if (room <= 0) return
    applyStep(pickBulkBarStep(widthOf, room))
    if (more.hidden) closePopoverMenuIn(more)
  }

  applyStep(BULK_BAR_STEP.full)
  host.style.display = 'flex'
  host.appendChild(bar)
  fit()
  const observer = observeElementResize(host, fit)
  const offFonts = onLabelFontsLoaded(doc, () => {
    widths.clear()
    fit()
  })
  mountedBars.set(host, () => {
    observer?.disconnect()
    offFonts()
    closePopoverMenuIn(bar)
  })
}

/** The `...` menu of the last step: **Edit properties** (what the wider bar offers) and **Clone**. */
function openBulkMenu(doc: Document, anchor: HTMLElement, opts: BulkBarOptions, fromPointer: boolean): void {
  const menu = openPopoverMenu(doc, anchor, {
    ariaLabel: 'Bulk actions',
    mount: BULK_MENU_MOUNT,
    fromPointer,
  })
  if (!menu) return

  const showActions = () =>
    menu.showView([
      [
        {
          id: 'edit-properties',
          label: 'Edit properties',
          icon: createUiIcon(doc, 'pencil', 14),
          nav: 'submenu',
          run: showProperties,
        },
        { id: 'clone', label: 'Clone', icon: createUiIcon(doc, 'copy', 14), run: opts.onClone },
      ],
    ])
  const showProperties = () => {
    const items = opts.properties.map(
      (p): PopoverMenuItem => ({
        id: p.key,
        label: p.label,
        icon: createUiIcon(doc, p.icon, 14),
        run: () => togglePicker(anchor, `bulk:${opts.entityType}:${p.key}`, () => p.open(anchor)),
      })
    )
    menu.showSubmenu('Edit properties', items, showActions)
  }
  showActions()
}
