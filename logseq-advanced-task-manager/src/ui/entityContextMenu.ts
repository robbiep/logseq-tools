/**
 * Context action menu of one Task or Project (U-21), opened from three places:
 *
 * - a click (no drag) on a row's or card's drag handle, through the drag engine's
 *   `onHandleClick` (`groupedList.ts` for task lists, `projectReorder.ts` for the Projects pane);
 * - the `...` button of the Task / Project page headers (`createEntityMenuButton`);
 * - a right-click on a Calendar item (`calendarView.ts`), which opens it at the pointer.
 *
 * All share the Copy submenu (Markdown, Markdown with properties, page reference), Clone, the
 * conversions (U-22) and Delete. Only lists offer "Edit properties", which swaps the menu's
 * content for the property list (a page header already shows every property as a pill); only page
 * headers offer the raw properties toggle.
 *
 * Every entry delegates to what the rest of the UI uses: the single-entity property dialogs
 * (`entityPropertyDialogs.ts`, `openCustomPropertyEditor`), `toggleRawPropsForPage`, the U-19
 * clone and U-22 conversion mutations and the delete confirmation modals. Entries act on the record as cached when
 * they are chosen, not the one the trigger was rendered with.
 *
 * The menu is a `createBasePopover` (registered under `POPOVER_KEYS.picker`), so it is a
 * singleton, is replaced by the dialog it opens, and closes on outside click, `Esc` and unload.
 * Renderers call `closeEntityContextMenuIn(root)` before discarding a trigger, because a menu
 * must never outlive its anchor (a detached anchor would place the next dialog at 0,0).
 */

import { getCustomPropertyDefsFor, readCustomPropertyValue } from '../model/customProperties'
import type { ConversionTarget } from '../model/convertEntity'
import { toWikiLink } from '../model/naming'
import type { CustomPropertyDef, EntityRecord } from '../model/types'
import { resolveStatusDefinition } from '../model/workflows'
import { reportFailure } from '../reportFailure'
import type { UiContext } from './context'
import { confirmConvertToPage, convertEntity } from './conversion'
import { createCheckboxBox, CUSTOM_PROPERTY_TYPE_ICONS, openCustomPropertyEditor } from './customPropertyFields'
import { isPointerClick } from './dom'
import {
  latestEntity,
  openEntityDatesDialog,
  openEntityLabelsDialog,
  openEntityPriorityDialog,
  openEntityStatusDialog,
  openTaskParentDialog,
  openTaskProjectDialog,
} from './entityPropertyDialogs'
import { createPriorityIcon, createStatusIcon, createUiIcon, type UiIconName } from './icons'
import { createBasePopover } from './pickers'
import { closeAllPopovers, popoverKeyAround } from './popoverManager'
import { toAnchorRect } from './popoverPosition'

export interface EntityContextMenuOptions {
  /**
   * Detail page headers: "Show / Hide raw properties" replaces "Edit properties", and Delete
   * deletes the open page.
   */
  onEntityPage?: boolean
  /** The trigger was clicked with the mouse: `Esc` does not focus it, nor does closing by a second click (T-21157). */
  fromPointer?: boolean
  /** Right-click: opens the menu here instead of below the trigger, also when it is open already. */
  at?: { x: number; y: number }
}

/** Set on the trigger while its menu is open (keeps a hover-only handle visible, see `styles.ts`). */
const OPEN_ATTR = 'data-latm-menu-open'

let activeMenu: { anchor: HTMLElement; close: () => void } | null = null

/** Closes the open menu if its trigger is inside `root` (call before re-rendering `root`). */
export function closeEntityContextMenuIn(root: HTMLElement): void {
  if (activeMenu && root.contains(activeMenu.anchor)) activeMenu.close()
}

interface MenuItem {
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
  run: (entity: EntityRecord) => void
}

/** Every editable built-in property of the entity's type, in the Properties table's order. */
function builtInPropertyItems(ctx: UiContext, entity: EntityRecord, anchor: HTMLElement): MenuItem[] {
  const { doc, store } = ctx
  const statusDef = resolveStatusDefinition(entity.entityType, entity.status, store.settings)
  // U-67: one item for both built-in dates; the dual picker opens on the delivery date.
  const dates: MenuItem = {
    id: 'dates',
    label: 'Dates',
    icon: createUiIcon(doc, 'calendar', 14),
    run: (e) => openEntityDatesDialog(ctx, e, anchor),
  }
  const status: MenuItem = {
    id: 'status',
    label: 'Status',
    icon: createStatusIcon(doc, statusDef.icon, statusDef.color, 14),
    run: (e) => openEntityStatusDialog(ctx, e, anchor),
  }
  const priority: MenuItem = {
    id: 'priority',
    label: 'Priority',
    icon: createPriorityIcon(doc, entity.priority, 14),
    run: (e) => openEntityPriorityDialog(ctx, e, anchor),
  }
  const labels: MenuItem = {
    id: 'labels',
    label: 'Labels',
    icon: createUiIcon(doc, 'tag', 14),
    run: (e) => openEntityLabelsDialog(ctx, e, anchor),
  }
  if (entity.entityType === 'project') {
    return [status, priority, dates, labels]
  }
  const project: MenuItem = {
    id: 'project',
    label: 'Project',
    icon: createUiIcon(doc, 'project', 14),
    run: (e) => {
      if (e.entityType === 'task') openTaskProjectDialog(ctx, e, anchor)
    },
  }
  const parent: MenuItem = {
    id: 'parent',
    label: 'Parent',
    icon: createUiIcon(doc, 'subtask', 14),
    run: (e) => {
      if (e.entityType === 'task') openTaskParentDialog(ctx, e, anchor)
    },
  }
  return [status, priority, project, dates, labels, parent]
}

function customPropertyItem(
  ctx: UiContext,
  entity: EntityRecord,
  def: CustomPropertyDef,
  anchor: HTMLElement
): MenuItem {
  return {
    id: `prop:${def.key}`,
    label: def.label,
    icon: createUiIcon(ctx.doc, CUSTOM_PROPERTY_TYPE_ICONS[def.type], 14),
    checked:
      def.type === 'checkbox'
        ? readCustomPropertyValue(def, entity.customProperties[def.key] ?? null) === true
        : undefined,
    run: (e) => openCustomPropertyEditor(ctx, e, def, anchor),
  }
}

/** Copies one entity's page as Markdown (with or without Block 1 properties) with concise toasts. */
function copyEntityMarkdown(
  ctx: UiContext,
  entity: EntityRecord,
  includeProperties: boolean
): void {
  const label = includeProperties ? 'Markdown with properties' : 'Markdown'
  reportFailure(
    ctx,
    ctx.mutations
      .exportEntityMarkdown(entity, { includeProperties })
      .then((markdown) =>
        // Intentionally override both toasts: unlike short single-line page references, dumping a
        // multi-line Markdown payload into a toast would overflow it.
        ctx.copyToClipboard(markdown, {
          successMessage: `Copied ${entity.ticketId} as ${label}`,
          errorMessage: `Could not copy ${entity.ticketId} as ${label}`,
        })
      ),
    `Could not copy ${label}`
  )
}

/** Clones one entity with the bulk bars' U-19 logic. */
function cloneEntity(ctx: UiContext, entity: EntityRecord): void {
  const cloning: Promise<EntityRecord[]> =
    entity.entityType === 'task'
      ? ctx.mutations.bulkCloneTasks([entity.originalName])
      : ctx.mutations.bulkCloneProjects([entity.originalName])
  reportFailure(
    ctx,
    cloning.then(([copy]) => {
      // Nothing created: the source is gone, or a graph switch stopped it (reported there).
      if (copy) ctx.showToast(`Cloned ${entity.ticketId} as ${copy.ticketId}`, 'info')
    })
  )
}

/**
 * Opens the menu of `rendered` anchored at `anchor`, replacing any open popover. Called again
 * for the trigger whose menu is open, it closes it instead.
 */
export function openEntityContextMenu(
  ctx: UiContext,
  rendered: EntityRecord,
  anchor: HTMLElement,
  opts: EntityContextMenuOptions = {}
): void {
  const { doc, store } = ctx
  const wasOpenHere = activeMenu?.anchor === anchor
  // A press on a drag handle fires no `mousedown` (the drag engine cancels its `pointerdown`),
  // so popovers open elsewhere do not see it as an outside click: close them here, except the one
  // the trigger is in (a Calendar day's list).
  const hostKey = popoverKeyAround(anchor)
  closeAllPopovers({ excludeKeys: hostKey ? [hostKey] : [] })
  if (wasOpenHere && !opts.at) {
    if (opts.fromPointer) anchor.blur()
    return
  }

  const entity = latestEntity(ctx, rendered)
  const { at } = opts
  const { pop, close, reposition, attachGlobalListeners, onClose } = createBasePopover(
    doc,
    at ? { left: at.x, top: at.y, el: anchor } : toAnchorRect(anchor),
    `${entity.ticketId} actions`,
    'latm-context-menu',
    // No second click closes a menu opened at the pointer, so any press outside does.
    { mount: 'entity-context-menu', keepOpenOnSelector: at ? undefined : `[${OPEN_ATTR}]` }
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
  const createItem = (item: MenuItem): HTMLButtonElement => {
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
      item.run(latestEntity(ctx, entity))
    })
    return btn
  }

  /** Replaces the menu's content with `sections` (divider between each), focusing one entry. */
  const showView = (sections: MenuItem[][], focusIndex = 0) => {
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

  /** "Edit properties" submenu: a back row, then every property that applies to the entity. */
  const showProperties = () => {
    const latest = latestEntity(ctx, entity)
    const items = [
      ...builtInPropertyItems(ctx, latest, anchor),
      ...getCustomPropertyDefsFor(store.settings.customProperties, latest.entityType).map((def) =>
        customPropertyItem(ctx, latest, def, anchor)
      ),
    ]
    const back: MenuItem = {
      id: 'back',
      label: 'Edit properties',
      icon: createUiIcon(doc, 'chevronLeft', 14),
      nav: 'back',
      run: () => showActions('edit-properties'),
    }
    showView([[back], items], 1)
    buttons[0].setAttribute('aria-label', 'Back to actions')
  }

  /** "Copy" submenu (U-99): a back row, then Markdown, Markdown with properties, and page reference. */
  const showCopy = () => {
    const back: MenuItem = {
      id: 'back',
      label: 'Copy',
      icon: createUiIcon(doc, 'chevronLeft', 14),
      nav: 'back',
      run: () => showActions('copy'),
    }
    const items: MenuItem[] = [
      {
        id: 'copy-markdown',
        label: 'Copy markdown',
        icon: createUiIcon(doc, 'text', 14),
        run: (e) => copyEntityMarkdown(ctx, e, false),
      },
      {
        id: 'copy-markdown-with-properties',
        label: 'Copy markdown with properties',
        icon: createUiIcon(doc, 'list', 14),
        run: (e) => copyEntityMarkdown(ctx, e, true),
      },
      {
        id: 'copy-reference',
        label: 'Copy page reference',
        icon: createUiIcon(doc, 'link', 14),
        run: (e) => copyPageReference(ctx, e),
      },
    ]
    showView([[back], items], 1)
    buttons[0].setAttribute('aria-label', 'Back to actions')
  }

  const showActions = (focusItemId?: string) => {
    const main: MenuItem[] = []
    if (!opts.onEntityPage) {
      main.push({
        id: 'edit-properties',
        label: 'Edit properties',
        icon: createUiIcon(doc, 'pencil', 14),
        nav: 'submenu',
        run: showProperties,
      })
    } else if (store.settings.hideRawPropertiesOnEntityPages) {
      // With the setting off raw properties always show, so there is nothing to toggle.
      main.push({
        id: 'raw-props',
        label: ctx.isRawPropsShownForPage(entity.lowerName) ? 'Hide raw properties' : 'Show raw properties',
        icon: createUiIcon(doc, 'text', 14),
        run: (e) => ctx.toggleRawPropsForPage(e.lowerName),
      })
    }
    main.push(
      {
        id: 'copy',
        label: 'Copy',
        icon: createUiIcon(doc, 'clipboard', 14),
        nav: 'submenu',
        run: showCopy,
      },
      {
        id: 'clone',
        label: 'Clone',
        icon: createUiIcon(doc, 'copy', 14),
        run: (e) => cloneEntity(ctx, e),
      }
    )
    const convertTo = (target: ConversionTarget, label: string, icon: UiIconName): MenuItem => ({
      id: `convert-${target}`,
      label: `Convert to ${label}`,
      icon: createUiIcon(doc, icon, 14),
      opensModal: target === 'page',
      run: (e) => (target === 'page' ? confirmConvertToPage(ctx, e) : convertEntity(ctx, e, target)),
    })
    const convert = [
      entity.entityType === 'task'
        ? convertTo('project', 'Project', 'project')
        : convertTo('task', 'Task', 'tasks'),
      convertTo('page', 'Page', 'text'),
    ]
    const deleteItem: MenuItem = {
      id: 'delete',
      label: 'Delete',
      icon: createUiIcon(doc, 'trash', 14),
      danger: true,
      opensModal: true,
      run: (e) => {
        // From a list the open page is not the deleted one, so it stays open.
        const deleteOpts = { keepRoute: !opts.onEntityPage }
        if (e.entityType === 'task') ctx.openConfirmDeleteTask(e, deleteOpts)
        else ctx.openConfirmDeleteProject(e, deleteOpts)
      },
    }
    const allItems = [...main, ...convert, deleteItem]
    const focusIndex = focusItemId ? Math.max(0, allItems.findIndex((i) => i.id === focusItemId)) : 0
    showView([main, convert, [deleteItem]], focusIndex)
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
  showActions()
}

/** Copies `[[<page name>]]`; `copyToClipboard` reports success or failure as a toast. */
function copyPageReference(ctx: UiContext, entity: EntityRecord): void {
  void ctx.copyToClipboard(toWikiLink(entity.originalName))
}

/**
 * The copy icon right of the current ticket pill in the Task / Project header breadcrumb: "Copy page
 * reference" in one click (T-21301), for the page's name as cached when clicked.
 */
export function createCopyReferenceButton(ctx: UiContext, entity: EntityRecord): HTMLButtonElement {
  const { doc } = ctx
  const btn = doc.createElement('button')
  btn.type = 'button'
  btn.className = 'latm-icon-btn forbid-edit'
  btn.title = 'Copy page reference'
  btn.setAttribute('aria-label', 'Copy page reference')
  btn.setAttribute('data-latm-copy-reference', '')
  btn.appendChild(createUiIcon(doc, 'copy', 13))
  btn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    copyPageReference(ctx, latestEntity(ctx, entity))
  })
  return btn
}

/** The `...` button of a Task / Project page header's identity row. */
export function createEntityMenuButton(ctx: UiContext, entity: EntityRecord): HTMLButtonElement {
  const { doc } = ctx
  const label = entity.entityType === 'task' ? 'Task actions' : 'Project actions'
  const btn = doc.createElement('button')
  btn.type = 'button'
  btn.className = 'latm-icon-btn latm-entity-menu-btn forbid-edit'
  btn.title = label
  btn.setAttribute('aria-label', label)
  btn.setAttribute('aria-haspopup', 'menu')
  btn.setAttribute('aria-expanded', 'false')
  btn.appendChild(createUiIcon(doc, 'ellipsis', 15))
  btn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    openEntityContextMenu(ctx, entity, btn, { onEntityPage: true, fromPointer: isPointerClick(e) })
  })
  return btn
}
