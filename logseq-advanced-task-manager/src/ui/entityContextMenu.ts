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
 * The popover, its keyboard navigation and its closing rules are `popoverMenu.ts`. Renderers call
 * `closeEntityContextMenuIn(root)` before discarding a trigger.
 */

import { getCustomPropertyDefsFor, readCustomPropertyValue } from '../model/customProperties'
import type { ConversionTarget } from '../model/convertEntity'
import { toWikiLink } from '../model/naming'
import type { CustomPropertyDef, EntityRecord } from '../model/types'
import { resolveStatusDefinition } from '../model/workflows'
import { reportFailure } from '../reportFailure'
import type { UiContext } from './context'
import { confirmConvertToPage, convertEntity } from './conversion'
import { CUSTOM_PROPERTY_TYPE_ICONS, openCustomPropertyEditor } from './customPropertyFields'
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
import { closePopoverMenuIn, openPopoverMenu, type PopoverMenuItem, type PopoverMenuOptions } from './popoverMenu'

export interface EntityContextMenuOptions extends Pick<PopoverMenuOptions, 'fromPointer' | 'at'> {
  /**
   * Detail page headers: "Show / Hide raw properties" replaces "Edit properties", and Delete
   * deletes the open page.
   */
  onEntityPage?: boolean
}

/** Closes the open menu if its trigger is inside `root` (call before re-rendering `root`). */
export { closePopoverMenuIn as closeEntityContextMenuIn }

/** A menu entry; `run` gets the record as cached when the entry is chosen. */
interface MenuItem extends Omit<PopoverMenuItem, 'run'> {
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
  const entity = latestEntity(ctx, rendered)
  const menu = openPopoverMenu(doc, anchor, {
    ariaLabel: `${entity.ticketId} actions`,
    mount: 'entity-context-menu',
    fromPointer: opts.fromPointer,
    at: opts.at,
  })
  if (!menu) return

  const bind = (items: MenuItem[]): PopoverMenuItem[] =>
    items.map((item) => ({ ...item, run: () => item.run(latestEntity(ctx, entity)) }))

  /** "Edit properties" submenu: a back row, then every property that applies to the entity. */
  const showProperties = () => {
    const latest = latestEntity(ctx, entity)
    const items = [
      ...builtInPropertyItems(ctx, latest, anchor),
      ...getCustomPropertyDefsFor(store.settings.customProperties, latest.entityType).map((def) =>
        customPropertyItem(ctx, latest, def, anchor)
      ),
    ]
    menu.showSubmenu('Edit properties', bind(items), () => showActions('edit-properties'))
  }

  /** "Copy" submenu (U-99): a back row, then Markdown, Markdown with properties, and page reference. */
  const showCopy = () => {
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
    menu.showSubmenu('Copy', bind(items), () => showActions('copy'))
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
    menu.showView([bind(main), bind(convert), bind([deleteItem])], focusIndex)
  }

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
