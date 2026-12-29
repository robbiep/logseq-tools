/**
 * Action menu popover shared by the per-entity context menu (`entityContextMenu.ts`) and the bulk
 * action bars' `...` menu (`bulkBar.ts`): sections of icon + label entries, submenus that swap the
 * menu's content, arrow-key navigation, and closing on a second click of the trigger.
 *
 * The menu is a `createBasePopover` (registered under `POPOVER_KEYS.picker`), so it is a singleton,
 * is replaced by the dialog it opens, and closes on outside click, `Esc` and unload. Renderers call
 * `closePopoverMenuIn(root)` before discarding a trigger, because a menu must never outlive its
 * anchor (a detached anchor would place the next dialog at 0,0).
 */
import { createCheckboxBox } from './customPropertyFields'
import { createUiIcon } from './icons'
import { createBasePopover } from './pickers'
import { closeAllPopovers, popoverKeyAround } from './popoverManager'
import { toAnchorRect } from './popoverPosition'

/** Set on the trigger while its menu is open (keeps a hover-only handle visible, see `styles.ts`). */
const OPEN_ATTR = 'data-latm-menu-open'

let activeMenu: { anchor: HTMLElement; close: () => void } | null = null

/** Closes the open menu if its trigger is inside `root` (call before re-rendering `root`). */
export function closePopoverMenuIn(root: HTMLElement): void {
  if (activeMenu && root.contains(activeMenu.anchor)) activeMenu.close()
}

export interface PopoverMenuItem {
  /** `data-latm-menu-item` value. */
  id: string
  label: string
  icon: Node
  danger?: boolean
  /** Checkbox custom properties: current state, shown as a box. */
  checked?: boolean
  /** `run` swaps the menu's content instead of closing it (`submenu` shows a right arrow). */
  nav?: 'submenu' | 'back'
  /** `run` opens a modal, which the popover the trigger is in (a Calendar day's list) would cover. */
  opensModal?: boolean
  run: () => void
}

export interface PopoverMenuOptions {
  ariaLabel: string
  /** `data-latm-mount` value. */
  mount: string
  /** The trigger was clicked with the mouse: `Esc` does not focus it, nor does closing by a second click (T-21157). */
  fromPointer?: boolean
  /** Right-click: opens the menu here instead of below the trigger, also when it is open already. */
  at?: { x: number; y: number }
}

export interface PopoverMenu {
  /** Replaces the menu's content with `sections` (divider between each), focusing one entry. */
  showView: (sections: PopoverMenuItem[][], focusIndex?: number) => void
  /** Shows `items` under a back row labeled `label`, which runs `onBack`. */
  showSubmenu: (label: string, items: PopoverMenuItem[], onBack: () => void) => void
}

/**
 * Opens an empty menu at `anchor`, replacing any open popover; the caller fills it with `showView`
 * right away. Called again for the trigger whose menu is open, it closes it and returns `null`.
 */
export function openPopoverMenu(doc: Document, anchor: HTMLElement, opts: PopoverMenuOptions): PopoverMenu | null {
  const wasOpenHere = activeMenu?.anchor === anchor
  // A press on a drag handle fires no `mousedown` (the drag engine cancels its `pointerdown`),
  // so popovers open elsewhere do not see it as an outside click: close them here, except the one
  // the trigger is in (a Calendar day's list).
  const hostKey = popoverKeyAround(anchor)
  closeAllPopovers({ excludeKeys: hostKey ? [hostKey] : [] })
  if (wasOpenHere && !opts.at) {
    if (opts.fromPointer) anchor.blur()
    return null
  }

  const { at } = opts
  const { pop, close, reposition, attachGlobalListeners, onClose } = createBasePopover(
    doc,
    at ? { left: at.x, top: at.y, el: anchor } : toAnchorRect(anchor),
    opts.ariaLabel,
    'latm-context-menu',
    // No second click closes a menu opened at the pointer, so any press outside does.
    { mount: opts.mount, keepOpenOnSelector: at ? undefined : `[${OPEN_ATTR}]` }
  )
  pop.setAttribute('role', 'menu')

  activeMenu = { anchor, close }
  anchor.setAttribute(OPEN_ATTR, 'true')
  if (anchor.hasAttribute('aria-expanded')) anchor.setAttribute('aria-expanded', 'true')
  onClose(() => {
    activeMenu = null
    anchor.removeAttribute(OPEN_ATTR)
    if (anchor.hasAttribute('aria-expanded')) anchor.setAttribute('aria-expanded', 'false')
  })

  /** The focusable entries of the view on screen, in order. */
  let buttons: HTMLButtonElement[] = []
  const createItem = (item: PopoverMenuItem): HTMLButtonElement => {
    const btn = doc.createElement('button')
    btn.type = 'button'
    btn.className = `latm-popover-item${item.danger ? ' latm-text-danger' : ''} forbid-edit`
    btn.setAttribute('data-latm-menu-item', item.id)
    btn.setAttribute('role', item.checked === undefined ? 'menuitem' : 'menuitemcheckbox')
    const label = doc.createElement('span')
    label.className = 'latm-popover-item-label'
    label.textContent = item.label
    btn.append(item.icon, label)
    if (item.checked !== undefined) {
      btn.setAttribute('aria-checked', String(item.checked))
      btn.appendChild(createCheckboxBox(doc, item.checked))
    }
    if (item.nav === 'submenu') {
      btn.setAttribute('aria-haspopup', 'menu')
      btn.appendChild(createUiIcon(doc, 'chevronRight', 14))
    }
    btn.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      if (!item.nav) close()
      if (item.opensModal) closeAllPopovers()
      item.run()
    })
    return btn
  }

  const showView = (sections: PopoverMenuItem[][], focusIndex = 0) => {
    buttons = []
    pop.textContent = ''
    for (const items of sections) {
      const section = doc.createElement('div')
      section.className = 'latm-popover-list latm-context-menu-section'
      section.setAttribute('role', 'group')
      for (const item of items) {
        const btn = createItem(item)
        buttons.push(btn)
        section.appendChild(btn)
      }
      pop.appendChild(section)
    }
    reposition()
    buttons[focusIndex].focus({ preventScroll: true })
  }

  const showSubmenu = (label: string, items: PopoverMenuItem[], onBack: () => void) => {
    const back: PopoverMenuItem = {
      id: 'back',
      label,
      icon: createUiIcon(doc, 'chevronLeft', 14),
      nav: 'back',
      run: onBack,
    }
    showView([[back], items], 1)
    buttons[0].setAttribute('aria-label', 'Back to actions')
  }

  pop.addEventListener('keydown', (e) => {
    // `Enter` / `Space` click the focused item natively; nothing reaches Logseq's shortcuts.
    e.stopPropagation()
    if (e.key === 'Tab') {
      e.preventDefault()
      close()
      anchor.focus({ preventScroll: true })
      return
    }
    const focused = doc.activeElement as HTMLButtonElement
    const at = buttons.indexOf(focused)
    const arrowTarget =
      e.key === 'ArrowRight' && focused.hasAttribute('aria-haspopup')
        ? focused
        : e.key === 'ArrowLeft'
          ? buttons.find((btn) => btn.getAttribute('data-latm-menu-item') === 'back')
          : undefined
    if (arrowTarget) {
      e.preventDefault()
      arrowTarget.click()
      return
    }
    let next: number
    if (e.key === 'ArrowDown') next = (at + 1) % buttons.length
    else if (e.key === 'ArrowUp') next = at <= 0 ? buttons.length - 1 : at - 1
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = buttons.length - 1
    else return
    e.preventDefault()
    buttons[next].focus()
  })

  attachGlobalListeners(() => {
    if (!opts.fromPointer) anchor.focus({ preventScroll: true })
  })
  return { showView, showSubmenu }
}
