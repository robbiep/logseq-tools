/**
 * The unified single-column Properties table of a Task / Project detail page: one
 * Notion-style key–value list holding the built-in AND the custom properties, shared by the
 * redesigned Default (expanded), Sidebar (expanded) and Wide (right rail) layouts, and by the
 * Create Task dialog, whose unsaved task supplies its own editors (`PropertyRowEditors`,
 * `taskDraftProperties.ts`).
 *
 * Layout (`.latm-props-table[data-latm-props-table]`, label column width from
 * `--latm-props-label-width`):
 *
 * 1. Built-in rows that also have a header pill, always in this order: `Status`, `Priority`,
 *    `Project` (Tasks only), `Dates`, `Labels`
 *    (`[data-latm-prop-row="status" | "priority" | "project" | "dates" | "labels"]`).
 * 2. A hairline divider (`.latm-props-divider`) when anything below follows.
 * 3. Built-in rows without a header pill (`NO_PILL_PROPERTY_ROWS`, `[data-latm-props-no-pill]`):
 *    `Parent` (Tasks only, not with `hideParent`; `[data-latm-prop-row="parent"]`). New built-in
 *    properties that get no pill belong here.
 * 4. Custom property rows (`[data-latm-prop-row="cprop:<key>"][data-latm-cprop-row="<key>"]`):
 *    the definitions that apply to the entity type (definition order), then unmapped Block 1
 *    properties as Text (U-43, `[data-latm-cprop-unmapped]`), from `listEntityCustomPropertyRows`.
 *    Empty ones (unset/blank, or an unchecked checkbox) are hidden unless `showEmpty` or their
 *    definition has `hideWhenEmpty: false`; shown, they carry `latm-props-row-empty` /
 *    `[data-latm-cprop-empty]`.
 * 5. When at least one custom property is hidden that way (`N` counts only those): a `+ N empty` /
 *    `Hide N empty` toggle button (`[data-latm-props-empty-toggle]`). Its state is session-only:
 *    the caller owns it (per view) and is told of each change through `onToggleShowEmpty`; the
 *    table re-renders itself in place.
 *
 * Interactions (each row's label is a `<button>`, skipped by Tab where the value cell is one too,
 * so a built-in row is one Tab stop; a click anywhere on a row opens its editor, anchored on the
 * value cell, for the entity as the store holds it now):
 *
 * - Built-in rows open the shared single-entity dialogs (`entityPropertyDialogs.ts`, F1.6.1), so
 *   the F1.6 filter / open buttons come along. The Dates value is the U-67 range control
 *   (`button.latm-date-range`): a click on its left / right half opens that side; overdue
 *   delivery dates turn it red. Labels show the colored label chips.
 * - Custom rows open `openCustomPropertyEditor` (`hubFilter: false` for unmapped ones); a
 *   checkbox row shows only the box (no text) and toggles directly. `select` / `multi-select`
 *   show their option chips; `text` / `number` / `date` / `link` cut to one line
 *   with an ellipsis (tooltip: the full value / URL). URLs in a `text` value are links that open
 *   externally, recognized like in comments (`parseTextUrls`). A safe `link` is a real `<a>` that opens the
 *   URL; `page-link` values are page links (`createPageLinksList`: `ctx.openPage`, Shift+Click for
 *   the sidebar, `+N` overflow) — those links keep their clicks to themselves, while the label,
 *   an empty value or the `+N` opens the editor. With `plainLinks` all of these are plain text instead, so
 *   the whole row opens the editor.
 *
 * The `Labels`, `select`, `multi-select` and `page-link` values are responsive single-line rows
 * (rule and lifecycle in `ui/propsRowFit.ts`).
 *
 * The table is plugin-owned DOM (`forbid-edit`, mousedown/click kept from Logseq's outliner).
 * Its only resource is the row fit's observer (`bindPropsTableFit`); hosts drop it with
 * `destroyPropsTableFitsIn`. Popovers it opens are registered in `popoverManager.ts` by the
 * dialogs themselves.
 */

import { parseTextUrls } from '../model/commentMarkdown'
import { isDateOverdue } from '../model/dates'
import { formatCustomPropertyDisplay, listEntityCustomPropertyRows, readCustomPropertyValue } from '../model/customProperties'
import type { EntityCustomPropertyRow } from '../model/customProperties'
import { getLinkHref, linkPillText, parseLinkValue } from '../model/linkValue'
import { formatPageDisplayName, stripWikiLink } from '../model/naming'
import type { CustomPropertyDef, ProjectRecord, TaskRecord } from '../model/types'
import { getLabelColor, isStatusClosed, PRIORITY_COLORS, resolveStatusDefinition } from '../model/workflows'
import type { UiContext } from './context'
import {
  CUSTOM_PROPERTY_TYPE_ICONS,
  createCheckboxBox,
  createPageLinksList,
  customOptionColor,
  openCustomPropertyEditor,
  readNodePages,
} from './customPropertyFields'
import {
  applyDateRangeTitle,
  bindDateRangeHalves,
  createDateRangeContent,
  dateRangeFieldsFor,
  dateSideFromEvent,
  entityDateRangeValues,
  isDateRangeEmpty,
} from './dateRange'
import { asHostElement } from './dom'
import {
  latestEntity,
  openEntityDatesDialog,
  openEntityLabelsDialog,
  openEntityPriorityDialog,
  openEntityStatusDialog,
  openTaskParentDialog,
  openTaskProjectDialog,
} from './entityPropertyDialogs'
import { createExternalLink } from './externalLink'
import { createPriorityIcon, createStatusIcon, createUiIcon, type UiIconName } from './icons'
import { createRowLabelPill } from './metaPill'
import { parentTaskText } from './parentTaskPicker'
import { stopEvents } from './popoverPosition'
import { bindPropsTableFit, createPropsFitRow } from './propsRowFit'

type Entity = TaskRecord | ProjectRecord

/** Text of an unset value. */
const EMPTY_VALUE_TEXT = 'Empty'

/** Opens the editors of the table's rows (default: `savedEntityEditors`, for a page's record). */
export interface PropertyRowEditors {
  /** The record as it is now (the table may show an older one). */
  latest(): Entity
  openBuiltIn(row: BuiltInPropertyRow, anchor: HTMLElement, e: MouseEvent): void
  openCustom(def: CustomPropertyDef, anchor: HTMLElement, unmapped: boolean): void
}

export interface EntityPropertiesTableOptions {
  /** Whether empty custom properties are shown (session-only, owned by the caller's view). */
  showEmpty?: boolean
  /** Told of every `+ N empty` / `Hide N empty` toggle (the table has already re-rendered). */
  onToggleShowEmpty?: (showEmpty: boolean) => void
  /** Editors for a record that is not a page yet. */
  editors?: PropertyRowEditors
  /** Show `link` / `page-link` values and URLs in `text` values as text: clicking one edits it instead of leaving a dialog. */
  plainLinks?: boolean
  /** Leave out a Task's `Parent` row (the New Task dialog, which doesn't edit it). */
  hideParent?: boolean
}

/** The built-in rows that also have a header pill, in their fixed order (above the divider). */
export const PILL_PROPERTY_ROWS = ['status', 'priority', 'project', 'dates', 'labels'] as const
/** The built-in rows without a header pill, in their fixed order (below the divider, above the custom ones). */
export const NO_PILL_PROPERTY_ROWS = ['parent'] as const
export type BuiltInPropertyRow = (typeof PILL_PROPERTY_ROWS)[number] | (typeof NO_PILL_PROPERTY_ROWS)[number]

/** Those of `rows` that `entityType` has: `Project` and `Parent` are for Tasks only. */
function builtInPropertyRowsFor(rows: readonly BuiltInPropertyRow[], entityType: Entity['entityType']): BuiltInPropertyRow[] {
  return rows.filter((row) => (row !== 'project' && row !== 'parent') || entityType === 'task')
}

/** The editors of an existing Task / Project: each change is written to its page. */
function savedEntityEditors(ctx: UiContext, entity: Entity): PropertyRowEditors {
  const latest = () => latestEntity(ctx, entity)
  return {
    latest,
    openBuiltIn: (row, anchor, e) => {
      switch (row) {
        case 'status':
          return openEntityStatusDialog(ctx, latest(), anchor)
        case 'priority':
          return openEntityPriorityDialog(ctx, latest(), anchor)
        case 'project':
          return openTaskProjectDialog(ctx, latest() as TaskRecord, anchor)
        case 'parent':
          return openTaskParentDialog(ctx, latest() as TaskRecord, anchor)
        case 'dates':
          // A click on the label (outside the range control) opens the delivery side.
          return openEntityDatesDialog(ctx, latest(), anchor, dateSideFromEvent(e))
        case 'labels':
          return openEntityLabelsDialog(ctx, latest(), anchor)
      }
    },
    openCustom: (def, anchor, unmapped) =>
      openCustomPropertyEditor(ctx, latest(), def, anchor, { hubFilter: !unmapped }),
  }
}

/** What the rows need besides the record. */
interface RowContext {
  ctx: UiContext
  editors: PropertyRowEditors
  plainLinks: boolean
  hideParent: boolean
}

/** Renders `entity`'s Properties table (see the module comment). */
export function renderEntityPropertiesTable(
  ctx: UiContext,
  entity: Entity,
  opts: EntityPropertiesTableOptions = {}
): HTMLDivElement {
  const { doc } = ctx
  const table = doc.createElement('div')
  table.className = 'latm-props-table forbid-edit'
  table.setAttribute('data-latm-props-table', entity.entityType)
  // Keep Logseq's outliner from treating clicks here as block clicks / edits.
  stopEvents(table, ['mousedown', 'mouseup'])

  const rowCtx: RowContext = {
    ctx,
    editors: opts.editors ?? savedEntityEditors(ctx, entity),
    plainLinks: opts.plainLinks === true,
    hideParent: opts.hideParent === true,
  }
  let showEmpty = opts.showEmpty === true
  let current = entity
  const render = () => {
    table.replaceChildren(...buildTableContent(rowCtx, current, showEmpty, () => {
      showEmpty = !showEmpty
      // Re-rendered from the record as cached now: it may have changed since the table was built.
      current = rowCtx.editors.latest()
      render()
      table.querySelector<HTMLElement>('[data-latm-props-empty-toggle]')?.focus()
      opts.onToggleShowEmpty?.(showEmpty)
    }))
    // Fits the new rows (and drops the previous render's observer).
    bindPropsTableFit(table)
  }
  render()
  return table
}

/**
 * Remembers which checkbox row, or the `+ N empty` toggle, of a table in `container` has keyboard
 * focus. Call it before replacing the container's contents and the returned function once the new
 * ones are in place: toggling a checkbox re-renders the table, which would drop focus. A row that
 * is now hidden as empty (just unchecked) hands focus to the `+ N empty` toggle.
 */
export function capturePropsTableFocus(container: HTMLElement): () => void {
  const active = asHostElement(container.ownerDocument.activeElement)
  if (!active || !container.contains(active)) return () => {}
  const key = active.matches('.latm-props-label[role="checkbox"]')
    ? active.closest('[data-latm-cprop-row]')?.getAttribute('data-latm-cprop-row')
    : null
  if (!key && !active.matches('[data-latm-props-empty-toggle]')) return () => {}
  return () => {
    const row = Array.from(container.querySelectorAll('[data-latm-cprop-row]')).find(
      (el) => el.getAttribute('data-latm-cprop-row') === key
    )
    // A row hidden as empty always leaves the toggle; both can be missing only once the property is gone.
    const target =
      row?.querySelector<HTMLElement>('.latm-props-label') ??
      container.querySelector<HTMLElement>('[data-latm-props-empty-toggle]')
    target?.focus({ preventScroll: true })
  }
}

function buildTableContent(rowCtx: RowContext, entity: Entity, showEmpty: boolean, onToggleEmpty: () => void): Node[] {
  const { doc, store } = rowCtx.ctx
  const nodes: Node[] = []

  const createSection = (attr: string, rows: readonly HTMLElement[]) => {
    const section = doc.createElement('div')
    section.className = 'latm-props-section'
    section.setAttribute(attr, 'true')
    section.append(...rows)
    return section
  }
  const builtInRows = (rows: readonly BuiltInPropertyRow[]) =>
    builtInPropertyRowsFor(rows, entity.entityType)
      .filter((row) => row !== 'parent' || !rowCtx.hideParent)
      .map((row) => createBuiltInRow(rowCtx, entity, row))
  nodes.push(createSection('data-latm-props-builtin', builtInRows(PILL_PROPERTY_ROWS)))

  const customRows = listEntityCustomPropertyRows(store.settings.customProperties, entity)
  const hidesWhenEmpty = (r: EntityCustomPropertyRow) => r.empty && r.def.hideWhenEmpty !== false
  const emptyCount = customRows.filter(hidesWhenEmpty).length
  const shownRows = showEmpty ? customRows : customRows.filter((r) => !hidesWhenEmpty(r))
  const noPillRows = builtInRows(NO_PILL_PROPERTY_ROWS)
  if (noPillRows.length === 0 && shownRows.length === 0 && emptyCount === 0) return nodes

  const divider = doc.createElement('div')
  divider.className = 'latm-props-divider'
  divider.setAttribute('role', 'separator')
  nodes.push(divider)

  if (noPillRows.length > 0) nodes.push(createSection('data-latm-props-no-pill', noPillRows))
  if (shownRows.length > 0) {
    nodes.push(createSection('data-latm-props-custom', shownRows.map((row) => createCustomRow(rowCtx, row))))
  }

  if (emptyCount > 0) nodes.push(createEmptyToggle(doc, emptyCount, showEmpty, onToggleEmpty))
  return nodes
}

/**
 * One row's shell: the label button (`<icon> <Label>`) and the value cell. A click anywhere on
 * the row (keyboard: the value when it is a button itself, else the label) calls `onActivate` with
 * the value cell as the anchor, unless a link inside the value keeps the click to itself.
 */
function createRow(
  doc: Document,
  opts: {
    key: string
    icon: Node
    label: string
    labelTitle?: string
    value: HTMLElement
    /** The value as text, naming a button value cell (`<Label>: <text>`) unless it has a name. */
    valueText?: string
    onActivate: (anchor: HTMLElement, e: MouseEvent) => void
  }
): HTMLDivElement {
  const row = doc.createElement('div')
  row.className = 'latm-props-row'
  row.setAttribute('data-latm-prop-row', opts.key)

  const label = doc.createElement('button')
  label.type = 'button'
  label.className = 'latm-props-label forbid-edit'
  label.title = opts.labelTitle ?? `Edit ${opts.label}`
  const text = doc.createElement('span')
  text.className = 'latm-props-label-text'
  text.textContent = opts.label
  label.append(opts.icon, text)

  opts.value.classList.add('latm-props-value')
  // One Tab stop per row: a button value cell already opens the editor.
  if (opts.value.tagName === 'BUTTON') {
    label.tabIndex = -1
    if (opts.valueText) opts.value.setAttribute('aria-label', `${opts.label}: ${opts.valueText}`)
  }
  row.append(label, opts.value)
  row.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    opts.onActivate(opts.value, e)
  })
  return row
}

/** A muted `Empty` placeholder. */
function createEmptyValue(doc: Document): HTMLSpanElement {
  const span = doc.createElement('span')
  span.className = 'latm-props-empty-value'
  span.textContent = EMPTY_VALUE_TEXT
  return span
}

/** A single-line text value, cut with an ellipsis (`title`: the full text). */
function createTextValue(doc: Document, text: string, title = text): HTMLSpanElement {
  const span = doc.createElement('span')
  span.className = 'latm-props-text'
  span.textContent = text
  span.title = title
  return span
}

/** A `text` value like `createTextValue`'s, with its URLs as links (`title`: the value as stored). */
function createLinkedTextValue(doc: Document, text: string): HTMLSpanElement {
  const span = createTextValue(doc, text)
  span.textContent = ''
  for (const { text: content, href } of parseTextUrls(text)) {
    if (href === null) {
      span.append(content)
      continue
    }
    // A label can be cut off, and this tooltip covers the value's own; a URL is readable as `href`.
    const title = getLinkHref(content) === href ? href : `${content}\n${href}`
    span.append(createExternalLink(doc, { href, className: 'latm-cprop-link latm-props-text-link', content, title }))
  }
  // Focusing a link past the `…` scrolls it into view; without this the row would stay scrolled.
  span.addEventListener('focusout', () => {
    span.scrollLeft = 0
  })
  return span
}

/** A value cell: a `<button>` for built-ins (no links inside), a `<div>` for custom values. */
function createValueCell<K extends 'button' | 'div'>(doc: Document, tag: K, content: Node[]): HTMLElementTagNameMap[K] {
  const cell = doc.createElement(tag)
  // Compare the tag, not `instanceof`: `doc` may be the host document (another realm).
  if (tag === 'button') (cell as HTMLButtonElement).type = 'button'
  cell.classList.add('forbid-edit')
  cell.append(...content)
  return cell
}

function createBuiltInRow({ ctx, editors }: RowContext, entity: Entity, row: BuiltInPropertyRow): HTMLDivElement {
  const { doc, store } = ctx
  const settings = store.settings
  const onActivate = (anchor: HTMLElement, e: MouseEvent) => editors.openBuiltIn(row, anchor, e)
  const icon = (name: UiIconName) => createUiIcon(doc, name, 13)

  switch (row) {
    case 'status': {
      const statusDef = resolveStatusDefinition(entity.entityType, entity.status, settings)
      const name = doc.createElement('span')
      name.textContent = statusDef.name
      const value = createValueCell(doc, 'button', [createStatusIcon(doc, statusDef.icon, statusDef.color, 13), name])
      value.classList.add('latm-props-value-strong')
      return createRow(doc, {
        key: row,
        icon: icon('status'),
        label: 'Status',
        value,
        valueText: statusDef.name,
        onActivate,
      })
    }
    case 'priority': {
      const content: Node[] = entity.priority
        ? [createPriorityIcon(doc, entity.priority, 12), coloredText(doc, entity.priority, PRIORITY_COLORS[entity.priority])]
        : [createEmptyValue(doc)]
      const value = createValueCell(doc, 'button', content)
      if (entity.priority) value.classList.add('latm-props-value-strong')
      return createRow(doc, {
        key: row,
        icon: icon('flag'),
        label: 'Priority',
        value,
        valueText: entity.priority ?? EMPTY_VALUE_TEXT,
        onActivate,
      })
    }
    case 'project': {
      const task = entity as TaskRecord
      const project = task.project ? store.getProject(task.project) : null
      const text = project
        ? `${project.ticketId} ${project.title}`
        : task.project
          ? formatPageDisplayName(task.project)
          : null
      const value = createValueCell(doc, 'button', [text ? createTextValue(doc, text) : createEmptyValue(doc)])
      if (text) value.classList.add('latm-props-value-strong')
      return createRow(doc, {
        key: row,
        icon: icon('project'),
        label: 'Project',
        value,
        valueText: text ?? EMPTY_VALUE_TEXT,
        onActivate,
      })
    }
    case 'parent': {
      const { parentTask } = entity as TaskRecord
      const text = parentTask ? parentTaskText(parentTask, store.getTask(parentTask)) : null
      const value = createValueCell(doc, 'button', [text ? createTextValue(doc, text) : createEmptyValue(doc)])
      if (text) value.classList.add('latm-props-value-strong')
      return createRow(doc, {
        key: row,
        icon: icon('subtask'),
        label: 'Parent',
        value,
        valueText: text ?? EMPTY_VALUE_TEXT,
        onActivate,
      })
    }
    case 'dates': {
      const fields = dateRangeFieldsFor(entity.entityType)
      const values = entityDateRangeValues(entity)
      const statusDef = resolveStatusDefinition(entity.entityType, entity.status, settings)
      const overdue = isDateOverdue(
        values.second,
        isStatusClosed(entity.entityType, statusDef, settings),
        undefined,
        store.dateFormat
      )
      const empty = isDateRangeEmpty(values)
      const value = createValueCell(
        doc,
        'button',
        empty ? [createEmptyValue(doc)] : createDateRangeContent(doc, { ...values, dateFormat: store.dateFormat, fields, iconSize: 0 })
      )
      // The U-67 range control: `dateSideFromEvent` / the half hover look for `button.latm-date-range`.
      value.classList.add('latm-date-range')
      if (overdue) value.classList.add('latm-props-value-overdue', 'latm-text-danger')
      applyDateRangeTitle(value, fields, values, store.dateFormat)
      bindDateRangeHalves(value)
      return createRow(doc, {
        key: row,
        icon: icon('calendar'),
        label: 'Dates',
        value,
        onActivate,
      })
    }
    case 'labels': {
      const labels = entity.labels
      const value = createValueCell(doc, 'button', labels.length > 0 ? [] : [createEmptyValue(doc)])
      if (labels.length > 0) {
        createPropsFitRow(value, {
          kind: 'labels',
          items: labels.map((label) =>
            createRowLabelPill(doc, 'span', label, getLabelColor(label, settings.labelColors), 'header')
          ),
          texts: [...labels],
          badge: { noun: 'labels', countAttr: 'data-latm-labels-more' },
        })
      }
      return createRow(doc, {
        key: row,
        icon: icon('tag'),
        label: 'Labels',
        value,
        valueText: labels.join(', ') || EMPTY_VALUE_TEXT,
        onActivate,
      })
    }
  }
}

function coloredText(doc: Document, text: string, color: string): HTMLSpanElement {
  const span = doc.createElement('span')
  span.textContent = text
  span.style.color = color
  return span
}

function createCustomRow(rowCtx: RowContext, row: EntityCustomPropertyRow): HTMLDivElement {
  const { doc } = rowCtx.ctx
  const { def, unmapped, raw, empty } = row
  const value = createValueCell(doc, 'div', createCustomValueContent(rowCtx, row))
  const el = createRow(doc, {
    key: `cprop:${def.key}`,
    icon: createUiIcon(doc, CUSTOM_PROPERTY_TYPE_ICONS[def.type], 13),
    label: def.label,
    labelTitle: unmapped ? `${def.key}:: (not a configured custom property)` : `${def.label} (${def.key}::)`,
    value,
    onActivate: (anchor) => rowCtx.editors.openCustom(def, anchor, unmapped),
  })
  el.setAttribute('data-latm-cprop-row', def.key)
  if (unmapped) el.setAttribute('data-latm-cprop-unmapped', 'true')
  if (empty) {
    el.classList.add('latm-props-row-empty')
    el.setAttribute('data-latm-cprop-empty', 'true')
  }
  if (def.type === 'checkbox') {
    const label = el.querySelector('.latm-props-label')!
    label.setAttribute('role', 'checkbox')
    label.setAttribute('aria-checked', String(readCustomPropertyValue(def, raw) === true))
  }
  return el
}

function createCustomValueContent({ ctx, plainLinks }: RowContext, row: EntityCustomPropertyRow): Node[] {
  const { doc, store } = ctx
  const { def, raw } = row

  // Just the box, no text: its state is the box (and the label button's `aria-checked`).
  if (def.type === 'checkbox') return [createCheckboxBox(doc, readCustomPropertyValue(def, raw) === true)]
  if (row.empty || raw === null) return [createEmptyValue(doc)]

  switch (def.type) {
    case 'link': {
      if (plainLinks) break
      const link = parseLinkValue(raw)
      const href = link && getLinkHref(link.url)
      if (!link || !href) break
      const title = link.title ? `${link.title}\n${href}` : href
      return [
        createExternalLink(doc, { href, className: 'latm-cprop-link latm-props-link', content: linkPillText(link), title }),
      ]
    }
    case 'text': {
      if (plainLinks) break
      return [createLinkedTextValue(doc, formatCustomPropertyDisplay(def, raw))]
    }
    case 'page-link': {
      if (plainLinks) break
      const pages = readNodePages(def, raw)
      if (pages.length === 0) break
      return [createPageLinksList(ctx, pages)]
    }
    case 'select':
    case 'multi-select': {
      const value = readCustomPropertyValue(def, raw)
      const values = Array.isArray(value) ? value.map(String) : value === null ? [] : [String(value)]
      if (values.length === 0) break
      const shownValues = def.type === 'multi-select' ? values : values.slice(0, 1)
      const wrap = doc.createElement('span')
      createPropsFitRow(wrap, {
        kind: def.type,
        items: shownValues.map((v) => createRowLabelPill(doc, 'span', v, customOptionColor(def, v), 'header')),
        texts: shownValues,
        badge: { countAttr: 'data-latm-cprop-more' },
      })
      return [wrap]
    }
    default:
      break
  }
  // number / date, plain text and links, and link / page-link / select values that can't be read as such.
  const display = formatCustomPropertyDisplay(def, raw, { dateFormat: store.dateFormat })
  return [createTextValue(doc, display, def.type === 'date' ? stripWikiLink(raw) : display)]
}

function createEmptyToggle(doc: Document, count: number, showEmpty: boolean, onToggle: () => void): HTMLButtonElement {
  const btn = doc.createElement('button')
  btn.type = 'button'
  btn.className = 'latm-props-empty-toggle forbid-edit'
  btn.setAttribute('data-latm-props-empty-toggle', showEmpty ? 'shown' : 'hidden')
  btn.setAttribute('aria-expanded', String(showEmpty))
  btn.textContent = showEmpty ? `Hide ${count} empty` : `+ ${count} empty`
  btn.title = showEmpty ? `Hide ${count} empty properties` : `Show ${count} empty properties`
  btn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    onToggle()
  })
  return btn
}
