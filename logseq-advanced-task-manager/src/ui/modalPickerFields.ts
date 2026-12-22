/**
 * Interactive property fields for the create modals (U-49): New Task and New Project build their
 * Status, Priority, Project, date and Labels controls from these, so both open the same shared
 * pickers (`openStatusPopover`, `openPriorityPicker`, `openProjectPicker`, `openDatePicker`,
 * `openLabelsPicker`) as the Hub and the Task/Project headers, without F1.6 filter/open-page
 * actions. Each field owns its value; the modal reads it with `get()` on submit.
 *
 * Opening any picker closes every other popover first (`closeAllPopovers`); a second click on its
 * trigger dismisses it (`togglePicker`). Escape / backdrop
 * dismissal is handled by the modal shell (`createModalShell` in `modals.ts`).
 *
 * DOM hooks: every trigger is a `.latm-picker-trigger` button tagged `data-latm-field="<name>"`
 * (labels: the `.latm-modal-labels-field` container), muted (`.latm-picker-trigger-muted`) while
 * empty.
 *
 * Custom properties (U-44, `createModalCustomPropertyFields`): one field per definition that
 * applies to the entity type, in definition order, each tagged `data-latm-cprop-field="<key>"`.
 * Pickers reuse the header editors (`openCustomPropertyTargetEditor` in `customPropertyFields.ts`)
 * on the field's own value, without F1.6 actions: select / multi-select (option picker with
 * create, color and graph-wide rename/delete mirrored into the field), date (date picker), Page
 * link (page picker with recents, page-filter check and DT-5 duplicate-ticket refusal; `multiple`
 * keeps removable chips). Text, number and URL (+ optional title) are inline inputs validated on
 * blur and on submit; a checkbox is a toggle. Values are handed to `createTask` /
 * `createProject` as `customProperties` and written in the initial Block 1 write.
 */
import {
  findCustomPropertyDef,
  formatCustomPropertyDisplay,
  getCustomPropertyDefsFor,
  readCustomPropertyOptionValues,
  readCustomPropertyValue,
  serializeCustomPropertyValue,
} from '../model/customProperties'
import { formatShortDateDisplay } from '../model/dates'
import type {
  CustomPropertyDef,
  EntityType,
  Priority,
  ProjectRecord,
} from '../model/types'
import { getLabelColor, PRIORITY_COLORS, resolveStatusDefinition } from '../model/workflows'
import { reportFailure } from '../reportFailure'
import type { UiContext } from './context'
import {
  createCheckboxBox,
  createCustomPropertyInput,
  createInputError,
  CUSTOM_PROPERTY_TYPE_ICONS,
  customOptionColor,
  customValueInputError,
  linkInputError,
  openCustomPropertyTargetEditor,
  type CustomPropertyValueTarget,
} from './customPropertyFields'
import { openDatePicker } from './datePicker'
import { createPriorityIcon, createStatusIcon, createUiIcon, type UiIconName } from './icons'
import { labelColorSaver } from './labelColorPalette'
import { labelEditHandlers } from './optionEditActions'
import { applyLabelPillColor } from './metaPill'
import { createProjectInline, openLabelsPicker, openPriorityPicker, openProjectPicker } from './pickers'
import { togglePicker } from './pickerToggle'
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
    togglePicker(btn, `modal:${field}`, () => {
      closeAllPopovers()
      open(btn)
    })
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
 * A chip field (`.latm-modal-labels-field`): one colored `.latm-label-chip` per value, then a
 * muted add pill; any of them, or the field's blank area, opens `open` after closing every other
 * popover. Shared by Labels and custom select / multi-select.
 */
function createChipField(
  doc: Document,
  field: string,
  className: string,
  open: (anchor: HTMLElement) => void
): {
  el: HTMLDivElement
  render: (c: { values: string[]; colorOf: (v: string) => string; icon: UiIconName; addText: string; chipAttr?: string }) => void
} {
  const el = doc.createElement('div')
  el.className = `latm-modal-labels-field ${className} forbid-edit`
  el.dataset.latmField = field
  const openFrom = (anchor: HTMLElement) => {
    togglePicker(anchor, `modal:${field}`, () => {
      closeAllPopovers()
      open(anchor)
    })
  }
  const button = (cls: string) => {
    const btn = doc.createElement('button')
    btn.type = 'button'
    btn.className = cls
    btn.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      openFrom(btn)
    })
    return btn
  }
  el.addEventListener('click', (e) => {
    if (e.target === el) {
      e.preventDefault()
      e.stopPropagation()
      openFrom(el)
    }
  })
  return {
    el,
    render: ({ values, colorOf, icon, addText, chipAttr }) => {
      el.textContent = ''
      for (const value of values) {
        const chip = button('latm-label-chip forbid-edit')
        if (chipAttr) chip.setAttribute(chipAttr, value)
        applyLabelPillColor(chip, colorOf(value))
        chip.textContent = value
        el.appendChild(chip)
      }
      const add = button('latm-meta-pill latm-meta-pill-muted forbid-edit')
      const txt = doc.createElement('span')
      txt.textContent = addText
      add.append(createUiIcon(doc, icon, 12), txt)
      el.appendChild(add)
    },
  }
}

/**
 * Labels field: selected labels as colored chips plus an `Add labels...` / `+` trigger; any of
 * them (or the field's blank area) opens the create-enabled labels picker with color editing and
 * graph-wide rename/delete, whose edits are mirrored into the selection (`onSelectionEdited`).
 */
export function createModalLabelsField(ctx: UiContext, initial: string[] = []): ModalPickerField<string[]> {
  const { doc, store } = ctx
  let value = [...initial]
  const setValue = (next: string[]) => {
    value = next
    render()
  }
  const chips = createChipField(doc, 'labels', '', (anchor) =>
    openLabelsPicker(doc, toAnchorRect(anchor), {
      selectedLabels: [...value],
      availableLabels: Array.from(store.allLabels ?? []),
      labelColors: store.settings.labelColors,
      onLabelColorChange: labelColorSaver(ctx),
      edit: labelEditHandlers(ctx, { onSelectionEdited: setValue }),
      onChange: setValue,
    })
  )
  const render = () =>
    chips.render({
      values: value,
      colorOf: (label) => getLabelColor(label, store.settings.labelColors),
      icon: 'tag',
      addText: value.length > 0 ? '+' : 'Add labels...',
    })
  render()
  return { el: chips.el, get: () => [...value] }
}

/** One custom property control of a create modal (U-44). */
export interface ModalCustomPropertyField {
  def: CustomPropertyDef
  el: HTMLElement
}

/** The custom property controls of a create modal and their values (U-44). */
export interface ModalCustomPropertyFields {
  /** In definition order; empty when no definition applies to the entity type. */
  fields: ModalCustomPropertyField[]
  /** Shows each field's error; false (focusing the first invalid input) when any can't be saved. */
  validate(): boolean
  /**
   * The set values as raw Block 1 lines by key, for `createTask` / `createProject`'s
   * `extraProperties`; empty values and unchecked checkboxes are left out.
   */
  get(): Record<string, string>
}

interface BuiltCustomPropertyField extends ModalCustomPropertyField {
  /** The raw Block 1 value, or null when unset. */
  get(): string | null
  /** The input to focus when the value can't be saved (its error shown); absent: always valid. */
  validate?(): HTMLElement | null
}

/**
 * The custom property fields of the New Task / New Project modal: every definition that applies
 * to `entityType` (`appliesTo` `tasks`/`projects`/`both`), in definition order.
 */
export function createModalCustomPropertyFields(
  ctx: UiContext,
  entityType: EntityType,
  initial?: Record<string, string>
): ModalCustomPropertyFields {
  const fields = getCustomPropertyDefsFor(ctx.store.settings.customProperties, entityType).map((def) =>
    createModalCustomPropertyField(ctx, entityType, def, initial?.[def.key] ?? null)
  )
  return {
    fields,
    validate: () => {
      let first: HTMLElement | null = null
      // Every field runs (shows its error); the first invalid input gets focus.
      for (const field of fields) {
        const invalid = field.validate?.() ?? null
        first ??= invalid
      }
      first?.focus()
      return first === null
    },
    get: () => {
      const lines: Record<string, string> = {}
      for (const { def, get } of fields) {
        const raw = get()
        // Unchecked is the default: never written.
        if (raw !== null && !(def.type === 'checkbox' && raw === 'false')) lines[def.key] = raw
      }
      return lines
    },
  }
}

function createModalCustomPropertyField(
  ctx: UiContext,
  entityType: EntityType,
  def: CustomPropertyDef,
  initialRaw: string | null = null
): BuiltCustomPropertyField {
  const { doc } = ctx
  const wrap = doc.createElement('div')
  wrap.className = 'latm-modal-cprop-field'
  wrap.setAttribute('data-latm-cprop-field', def.key)
  wrap.setAttribute('data-latm-cprop-type', def.type)
  const field = ((): ModalPickerField<string | null> & { validate?(): HTMLElement | null } => {
    switch (def.type) {
      case 'text':
      case 'number':
      case 'link':
        return createInlineField(ctx, def, wrap, initialRaw)
      case 'date':
        return createModalDateField(ctx, `cprop-${def.key}`, initialRaw)
      default:
        return createPickerValueField(ctx, entityType, def, initialRaw)
    }
  })()
  wrap.prepend(field.el)
  return { def, el: wrap, get: field.get, validate: field.validate }
}

/**
 * Text, number and URL (+ optional title): inline inputs checked by the header editors' rules
 * (`customValueInputError` / `linkInputError`) when focus leaves the field and on submit.
 */
function createInlineField(
  ctx: UiContext,
  def: CustomPropertyDef,
  wrap: HTMLElement,
  initialRaw: string | null = null
): ModalPickerField<string | null> & { validate(): HTMLElement | null } {
  const { doc } = ctx
  const error = createInputError(doc, 'latm-form-error')
  let inputs: HTMLInputElement[]
  let el: HTMLElement
  let check: () => string | null
  let get: () => string | null
  if (def.type === 'link') {
    const url = createCustomPropertyInput(doc, 'data-latm-cprop-input', def.key, 'URL')
    url.inputMode = 'url'
    const title = createCustomPropertyInput(doc, 'data-latm-cprop-link-title', def.key, 'Title (optional)')
    const parsedInitial = initialRaw ? readCustomPropertyValue(def, initialRaw) : null
    if (parsedInitial && typeof parsedInitial === 'object' && !Array.isArray(parsedInitial)) {
      url.value = parsedInitial.url
      title.value = parsedInitial.title ?? ''
    }
    const read = () => ({ url: url.value.trim(), title: title.value.trim() || null })
    inputs = [url, title]
    el = doc.createElement('div')
    el.className = 'latm-form-grid-2 latm-modal-cprop-link-inputs'
    el.append(url, title)
    check = () => linkInputError(read().url, read().title)
    get = () => (read().url ? serializeCustomPropertyValue(def, read()) : null)
  } else {
    const input = createCustomPropertyInput(doc, 'data-latm-cprop-input', def.key, def.type === 'number' ? 'Number' : 'Value')
    if (def.type === 'number') input.inputMode = 'decimal'
    if (initialRaw !== null) input.value = initialRaw
    inputs = [input]
    el = input
    check = () => customValueInputError(def, input.value)
    get = () => serializeCustomPropertyValue(def, input.value)
  }
  const validate = (): HTMLElement | null => {
    const message = check()
    if (message) error.show(message)
    else error.hide()
    return message ? inputs[0] : null
  }
  for (const input of inputs) input.addEventListener('input', error.hide)
  // Moving between the field's own inputs (URL → title) is not leaving it.
  wrap.addEventListener('focusout', (e) => {
    if (!wrap.contains(e.relatedTarget as Node | null)) validate()
  })
  wrap.appendChild(error.el)
  return { el, get, validate }
}

/**
 * Select, multi-select, Page link and checkbox: the field holds the raw Block 1 value its header
 * editor (`openCustomPropertyTargetEditor`, through a `CustomPropertyValueTarget` without a live
 * source, so option renames/deletes are saved into it) last saved.
 */
function createPickerValueField(
  ctx: UiContext,
  entityType: EntityType,
  def: CustomPropertyDef,
  initialRaw: string | null = null
): ModalPickerField<string | null> {
  const { doc, store } = ctx
  /** The definition as configured now: options created or recolored while the modal is open count. */
  const liveDef = () => findCustomPropertyDef(store.settings.customProperties, def.key, entityType) ?? def
  let raw: string | null = initialRaw
  let render = () => {}
  const target: CustomPropertyValueTarget = {
    read: () => raw,
    save: (value) => {
      raw = serializeCustomPropertyValue(liveDef(), value, { dateFormat: store.dateFormat })
      render()
    },
  }
  const open = (anchor: HTMLElement) => openCustomPropertyTargetEditor(ctx, target, liveDef(), anchor)
  const fieldName = `cprop-${def.key}`

  if (def.type === 'select' || def.type === 'multi-select') {
    const chips = createChipField(doc, fieldName, 'latm-modal-cprop-options', open)
    render = () => {
      const current = liveDef()
      const values = readCustomPropertyOptionValues(current, raw)
      chips.render({
        values,
        colorOf: (v) => customOptionColor(current, v),
        icon: CUSTOM_PROPERTY_TYPE_ICONS[def.type],
        addText: values.length === 0 ? 'Select...' : def.type === 'multi-select' ? '+' : 'Change',
        chipAttr: 'data-latm-cprop-option',
      })
    }
    render()
    return { el: chips.el, get: () => raw }
  }
  if (def.type === 'checkbox') {
    const btn = doc.createElement('button')
    btn.type = 'button'
    btn.className = 'latm-picker-trigger latm-modal-cprop-checkbox forbid-edit'
    btn.dataset.latmField = fieldName
    btn.setAttribute('role', 'checkbox')
    btn.setAttribute('aria-label', def.label)
    render = () => {
      const checked = readCustomPropertyValue(def, raw) === true
      btn.textContent = ''
      btn.setAttribute('aria-checked', String(checked))
      btn.classList.toggle('latm-picker-trigger-muted', !checked)
      btn.append(createCheckboxBox(doc, checked), triggerLabel(doc, checked ? 'Yes' : 'No'))
    }
    btn.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      closeAllPopovers()
      open(btn) // The shared editor toggles a checkbox at once.
    })
    render()
    return { el: btn, get: () => raw }
  }
  // Page link.
  const trigger = createPickerTrigger(
    doc,
    fieldName,
    (b) => {
      const text = formatCustomPropertyDisplay(def, raw, { dateFormat: store.dateFormat })
      b.classList.toggle('latm-picker-trigger-muted', !text)
      b.append(
        createUiIcon(doc, CUSTOM_PROPERTY_TYPE_ICONS[def.type], 13),
        triggerLabel(doc, text || (def.multiple ? 'No pages' : 'No page'))
      )
    },
    open
  )
  render = trigger.rerender
  return { el: trigger.btn, get: () => raw }
}
