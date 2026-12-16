/**
 * Interactive property fields for the create modals (U-49): New Task and New Project build their
 * Status, Priority, Project, date and Labels controls from these, so both open the same shared
 * pickers (`openStatusPopover`, `openPriorityPicker`, `openProjectPicker`, `openDatePicker`,
 * `openLabelsPicker`) as the Hub and the Task/Project headers, without F1.6 filter/open-page
 * actions. Each field owns its value; the modal reads it with `get()` on submit.
 *
 * Opening any picker closes every other popover first (`closeAllPopovers`). Escape / backdrop
 * dismissal is handled by the modal shell (`createModalShell` in `modals.ts`).
 *
 * DOM hooks: every trigger is a `.latm-picker-trigger` button tagged `data-latm-field="<name>"`
 * (labels: the `.latm-modal-labels-field` container), muted (`.latm-picker-trigger-muted`) while
 * empty.
 */
import { formatShortDateDisplay } from '../model/dates'
import type { EntityType, Priority, ProjectRecord } from '../model/types'
import { getLabelColor, PRIORITY_COLORS, resolveStatusDefinition } from '../model/workflows'
import { reportFailure } from '../reportFailure'
import type { UiContext } from './context'
import { openDatePicker } from './datePicker'
import { createPriorityIcon, createStatusIcon, createUiIcon } from './icons'
import { labelColorSaver } from './labelColorPalette'
import { labelEditHandlers } from './optionEditActions'
import { createProjectInline, openLabelsPicker, openPriorityPicker, openProjectPicker } from './pickers'
import { closeAllPopovers } from './popoverManager'
import { toAnchorRect } from './popoverPosition'
import { openStatusPopover } from './statusPopover'

/** A modal property control and its current value. */
export interface ModalPickerField<T> {
  el: HTMLElement
  get(): T
}

/**
 * A `.latm-picker-trigger` button: `render` fills it (icon + label + chevron) and `open` shows its
 * picker anchored to it after closing any other popover.
 */
function createPickerTrigger(
  doc: Document,
  field: string,
  render: (btn: HTMLButtonElement) => void,
  open: (anchor: HTMLButtonElement) => void
): { btn: HTMLButtonElement; rerender: () => void } {
  const btn = doc.createElement('button')
  btn.type = 'button'
  btn.className = 'latm-picker-trigger forbid-edit'
  btn.dataset.latmField = field
  const rerender = () => {
    btn.textContent = ''
    render(btn)
    const chev = doc.createElement('span')
    chev.className = 'latm-picker-trigger-chevron'
    chev.appendChild(createUiIcon(doc, 'chevronDown', 13))
    btn.appendChild(chev)
  }
  btn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    closeAllPopovers()
    open(btn)
  })
  rerender()
  return { btn, rerender }
}

function triggerLabel(doc: Document, text: string): HTMLSpanElement {
  const lbl = doc.createElement('span')
  lbl.className = 'latm-picker-trigger-label'
  lbl.textContent = text
  return lbl
}

/** Status trigger + status popover for `entityType`'s statuses (icons, grouped). */
export function createModalStatusField(
  ctx: UiContext,
  entityType: EntityType,
  initial: string
): ModalPickerField<string> {
  const { doc, store } = ctx
  let value = initial
  const statusSettings = () =>
    entityType === 'task'
      ? { statuses: store.settings.taskStatuses, statusGroups: store.settings.taskStatusGroups }
      : { statuses: store.settings.projectStatuses, statusGroups: store.settings.projectStatusGroups }
  const { btn, rerender } = createPickerTrigger(
    doc,
    'status',
    (b) => {
      const def = resolveStatusDefinition(entityType, value, store.settings)
      b.append(createStatusIcon(doc, def.icon, def.color, 14), triggerLabel(doc, def.name))
    },
    (anchor) =>
      openStatusPopover(doc, toAnchorRect(anchor), {
        entityType,
        ...statusSettings(),
        currentStatus: value,
        onSelect: (next) => {
          value = next
          rerender()
        },
      })
  )
  return { el: btn, get: () => value }
}

/** Priority trigger (icon + priority color, muted `No Priority` when empty) + priority picker. */
export function createModalPriorityField(
  ctx: UiContext,
  initial: Priority | null
): ModalPickerField<Priority | null> {
  const { doc } = ctx
  let value = initial
  const { btn, rerender } = createPickerTrigger(
    doc,
    'priority',
    (b) => {
      b.classList.toggle('latm-picker-trigger-muted', !value)
      const lbl = triggerLabel(doc, value ?? 'No Priority')
      if (value) lbl.style.color = PRIORITY_COLORS[value]
      b.append(createPriorityIcon(doc, value, 13), lbl)
    },
    (anchor) =>
      openPriorityPicker(doc, toAnchorRect(anchor), value, (next) => {
        value = next
        rerender()
      })
  )
  return { el: btn, get: () => value }
}

/** Project trigger + filterable project picker that can create a project inline (tasks only). */
export function createModalProjectField(
  ctx: UiContext,
  initial: string | null
): ModalPickerField<string | null> {
  const { doc, store } = ctx
  let value = initial
  const { btn, rerender } = createPickerTrigger(
    doc,
    'project',
    (b) => {
      const proj: ProjectRecord | null = value ? store.getProject(value) : null
      b.classList.toggle('latm-picker-trigger-muted', !value)
      b.append(
        createUiIcon(doc, 'project', 13),
        triggerLabel(doc, proj ? `[${proj.ticketId}] ${proj.title}` : (value ?? 'No Project'))
      )
    },
    (anchor) =>
      openProjectPicker(doc, toAnchorRect(anchor), {
        projects: store.getAllProjects(),
        currentProject: value,
        settings: store.settings,
        onSelect: (next) => {
          value = next
          rerender()
        },
        onCreateNewProject: (title) => {
          reportFailure(
            ctx,
            createProjectInline(ctx, title).then((created) => {
              if (created) {
                value = created.originalName
                rerender()
              }
            })
          )
        },
      })
  )
  return { el: btn, get: () => value }
}

/**
 * Date trigger + date picker in the graph's `dateFormat` / `startOfWeek` (quick picks,
 * natural-language entry, Clear). The value is the `[[<journal date>]]` link the picker returns,
 * or null (`No date`).
 */
export function createModalDateField(
  ctx: UiContext,
  field: string,
  initial: string | null = null
): ModalPickerField<string | null> {
  const { doc, store } = ctx
  let value = initial
  const { btn, rerender } = createPickerTrigger(
    doc,
    field,
    (b) => {
      b.classList.toggle('latm-picker-trigger-muted', !value)
      b.append(
        createUiIcon(doc, 'calendar', 13),
        triggerLabel(doc, value ? formatShortDateDisplay(value, undefined, store.dateFormat) : 'No date')
      )
    },
    (anchor) =>
      openDatePicker(doc, toAnchorRect(anchor), {
        currentRaw: value,
        dateFormat: store.dateFormat,
        startOfWeek: store.startOfWeek,
        onSelect: (formatted) => {
          value = formatted
          rerender()
        },
        onClear: () => {
          value = null
          rerender()
        },
      })
  )
  return { el: btn, get: () => value }
}

/**
 * Labels field: selected labels as colored chips plus an `Add labels...` / `+` trigger; any of
 * them (or the field's blank area) opens the create-enabled labels picker with color editing and
 * graph-wide rename/delete, whose edits are mirrored into the selection (`onSelectionEdited`).
 */
export function createModalLabelsField(ctx: UiContext, initial: string[] = []): ModalPickerField<string[]> {
  const { doc, store } = ctx
  let value = [...initial]
  const field = doc.createElement('div')
  field.className = 'latm-modal-labels-field forbid-edit'
  field.dataset.latmField = 'labels'

  const setValue = (next: string[]) => {
    value = next
    render()
  }
  const openFrom = (anchorEl: HTMLElement) => {
    closeAllPopovers()
    openLabelsPicker(doc, toAnchorRect(anchorEl), {
      selectedLabels: [...value],
      availableLabels: Array.from(store.allLabels ?? []),
      labelColors: store.settings.labelColors,
      onLabelColorChange: labelColorSaver(ctx),
      edit: labelEditHandlers(ctx, { onSelectionEdited: setValue }),
      onChange: setValue,
    })
  }
  const button = (className: string, onClick: (btn: HTMLButtonElement) => void) => {
    const btn = doc.createElement('button')
    btn.type = 'button'
    btn.className = className
    btn.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      onClick(btn)
    })
    return btn
  }
  const render = () => {
    field.textContent = ''
    for (const label of value) {
      const color = getLabelColor(label, store.settings.labelColors)
      const chip = button('latm-label-chip forbid-edit', openFrom)
      chip.style.backgroundColor = `${color}20`
      chip.style.color = color
      chip.textContent = label
      field.appendChild(chip)
    }
    const add = button('latm-meta-pill latm-meta-pill-muted forbid-edit', openFrom)
    add.appendChild(createUiIcon(doc, 'tag', 12))
    const txt = doc.createElement('span')
    txt.textContent = value.length > 0 ? '+' : 'Add labels...'
    add.appendChild(txt)
    field.appendChild(add)
  }
  field.addEventListener('click', (e) => {
    if (e.target === field) {
      e.preventDefault()
      e.stopPropagation()
      openFrom(field)
    }
  })
  render()
  return { el: field, get: () => [...value] }
}
