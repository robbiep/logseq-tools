/**
 * The unified single-column Properties table of a Task / Project detail page (RED-2): one
 * Notion-style key–value list holding the built-in AND the custom properties, shared by the
 * redesigned Default (expanded), Sidebar (expanded) and Wide (right rail) layouts.
 *
 * Layout (`.latm-props-table[data-latm-props-table]`, label column width from
 * `--latm-props-label-width`):
 *
 * 1. Built-in rows, always in this order: `Status`, `Priority`, `Project` (Tasks only), `Dates`,
 *    `Labels` (`[data-latm-prop-row="status" | "priority" | "project" | "dates" | "labels"]`).
 * 2. A hairline divider (`.latm-props-divider`) when any custom row or the empty toggle follows.
 * 3. Custom property rows (`[data-latm-prop-row="cprop:<key>"][data-latm-cprop-row="<key>"]`):
 *    the definitions that apply to the entity type (definition order), then unmapped Block 1
 *    properties as Text (U-43, `[data-latm-cprop-unmapped]`), from `listEntityCustomPropertyRows`.
 *    Empty ones (unset/blank, or an unchecked checkbox) are hidden unless `showEmpty`; shown,
 *    they carry `latm-props-row-empty` / `[data-latm-cprop-empty]`.
 * 4. When at least one custom property is empty: a `+ N empty` / `Hide N empty` toggle button
 *    (`[data-latm-props-empty-toggle]`). Its state is session-only: the caller owns it (per view)
 *    and is told of each change through `onToggleShowEmpty`; the table re-renders itself in place.
 *
 * Interactions (each row's label is a `<button>` for the keyboard; a click anywhere on a row
 * opens its editor, anchored on the value cell, for the entity as the store holds it now):
 *
 * - Built-in rows open the shared single-entity dialogs (`entityPropertyDialogs.ts`, F1.6.1), so
 *   the F1.6 filter / open buttons come along. The Dates value is the U-67 range control
 *   (`button.latm-date-range`): a click on its left / right half opens that side; overdue
 *   delivery dates turn it red. Labels show the colored label chips.
 * - Custom rows open `openCustomPropertyEditor` (`hubFilter: false` for unmapped ones); a
 *   checkbox row shows only the box (no text) and toggles directly. `select` / `multi-select`
 *   show their option chips; `text` / `number` / `date` / `link` cut to one line
 *   with an ellipsis (tooltip: the full value / URL). A safe `link` is a real `<a>` that opens the
 *   URL; `page-link` values are page links (`createPageLinksList`: `ctx.openPage`, Shift+Click for
 *   the sidebar, `+N` overflow) — those links keep their clicks to themselves, while the label,
 *   an empty value or the `+N` opens the editor.
 *
 * Responsive single-row fit (RED-8, `ui/propsRowFit.ts`): the `Labels`, `select`,
 * `multi-select` and `page-link` values are one line each that never wraps. Items show whole
 * while they fit the row; the next one is cut with `…` when at least `PROPS_FIT_MIN_CHARS` (10)
 * characters fit, else it and the rest go into a `+M` badge (tooltip / `aria-label`: the hidden
 * items, a click opens the editor like the row); the first item is always shown. Full names stay
 * on each item's tooltip. There is no per-chip width, chip count or character budget.
 *
 * The table is plugin-owned DOM (`forbid-edit`, mousedown/click kept from Logseq's outliner).
 * Its only resource is the fit's `ResizeObserver` (`bindPropsTableFit`, one per table, replaced
 * on each in-place re-render); hosts drop it with `destroyPropsTableFitsIn` before re-rendering
 * or removing the DOM holding the table, and it disconnects itself if it fires after the table
 * left the document. Popovers it opens are registered in `popoverManager.ts` by the dialogs
 * themselves.
 */

import { isDateOverdue } from '../model/dates'
import { formatCustomPropertyDisplay, listEntityCustomPropertyRows, readCustomPropertyValue } from '../model/customProperties'
import type { EntityCustomPropertyRow } from '../model/customProperties'
import { getLinkHref, linkPillText, parseLinkValue } from '../model/linkValue'
import { formatPageDisplayName, stripWikiLink } from '../model/naming'
import type { ProjectRecord, TaskRecord } from '../model/types'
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
  isDateRangeEmpty,
} from './dateRange'
import {
  latestEntity,
  openEntityDatesDialog,
  openEntityLabelsDialog,
  openEntityPriorityDialog,
  openEntityStatusDialog,
  openTaskProjectDialog,
} from './entityPropertyDialogs'
import { createPriorityIcon, createStatusIcon, createUiIcon, type UiIconName } from './icons'
import { createLabelsMoreBadge, createRowLabelPill } from './metaPill'
import { stopEvents } from './popoverPosition'
import { bindPropsTableFit, createPropsFitRow } from './propsRowFit'

type Entity = TaskRecord | ProjectRecord

/** Default width of the label column (CSS length). */
export const PROPS_TABLE_LABEL_WIDTH = '120px'

/** Text of an unset value. */
const EMPTY_VALUE_TEXT = 'Empty'

export interface EntityPropertiesTableOptions {
  /** Width of the label column, any CSS length (default `PROPS_TABLE_LABEL_WIDTH`). */
  labelWidth?: string
  /** Whether empty custom properties are shown (session-only, owned by the caller's view). */
  showEmpty?: boolean
  /** Told of every `+ N empty` / `Hide N empty` toggle (the table has already re-rendered). */
  onToggleShowEmpty?: (showEmpty: boolean) => void
}

/** The built-in rows, in their fixed order. */
export const BUILT_IN_PROPERTY_ROWS = ['status', 'priority', 'project', 'dates', 'labels'] as const
export type BuiltInPropertyRow = (typeof BUILT_IN_PROPERTY_ROWS)[number]

/** The built-in rows `entity` shows, in order: `Project` is for Tasks only. */
export function builtInPropertyRowsFor(entityType: Entity['entityType']): BuiltInPropertyRow[] {
  return BUILT_IN_PROPERTY_ROWS.filter((row) => row !== 'project' || entityType === 'task')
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
  table.style.setProperty('--latm-props-label-width', opts.labelWidth ?? PROPS_TABLE_LABEL_WIDTH)
  // Keep Logseq's outliner from treating clicks here as block clicks / edits.
  stopEvents(table, ['mousedown', 'mouseup'])

  let showEmpty = opts.showEmpty === true
  let current = entity
  const render = () => {
    table.replaceChildren(...buildTableContent(ctx, current, showEmpty, () => {
      showEmpty = !showEmpty
      // Re-rendered from the record as cached now: it may have changed since the table was built.
      current = latestEntity(ctx, entity)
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

function buildTableContent(ctx: UiContext, entity: Entity, showEmpty: boolean, onToggleEmpty: () => void): Node[] {
  const { doc, store } = ctx
  const nodes: Node[] = []

  const builtIns = doc.createElement('div')
  builtIns.className = 'latm-props-section'
  builtIns.setAttribute('data-latm-props-builtin', 'true')
  for (const row of builtInPropertyRowsFor(entity.entityType)) builtIns.appendChild(createBuiltInRow(ctx, entity, row))
  nodes.push(builtIns)

  const customRows = listEntityCustomPropertyRows(store.settings.customProperties, entity)
  const emptyCount = customRows.filter((r) => r.empty).length
  const shownRows = showEmpty ? customRows : customRows.filter((r) => !r.empty)
  if (shownRows.length === 0 && emptyCount === 0) return nodes

  const divider = doc.createElement('div')
  divider.className = 'latm-props-divider'
  divider.setAttribute('role', 'separator')
  nodes.push(divider)

  if (shownRows.length > 0) {
    const custom = doc.createElement('div')
    custom.className = 'latm-props-section'
    custom.setAttribute('data-latm-props-custom', 'true')
    for (const row of shownRows) custom.appendChild(createCustomRow(ctx, entity, row))
    nodes.push(custom)
  }

  if (emptyCount > 0) nodes.push(createEmptyToggle(doc, emptyCount, showEmpty, onToggleEmpty))
  return nodes
}

/**
 * One row's shell: the label button (`<icon> <Label>`) and the value cell. A click anywhere on
 * the row (keyboard: the label button) calls `onActivate` with the value cell as the anchor,
 * unless a link inside the value keeps the click to itself.
 */
function createRow(
  doc: Document,
  opts: {
    key: string
    icon: Node
    label: string
    labelTitle?: string
    value: HTMLElement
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

/** A value cell: a `<button>` for built-ins (no links inside), a `<div>` for custom values. */
function createValueCell<K extends 'button' | 'div'>(doc: Document, tag: K, content: Node[]): HTMLElementTagNameMap[K] {
  const cell = doc.createElement(tag)
  // Compare the tag, not `instanceof`: `doc` may be the host document (another realm).
  if (tag === 'button') (cell as HTMLButtonElement).type = 'button'
  cell.classList.add('forbid-edit')
  cell.append(...content)
  return cell
}

function createBuiltInRow(ctx: UiContext, entity: Entity, row: BuiltInPropertyRow): HTMLDivElement {
  const { doc, store } = ctx
  const settings = store.settings
  const latest = () => latestEntity(ctx, entity)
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
        onActivate: (anchor) => openEntityStatusDialog(ctx, latest(), anchor),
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
        onActivate: (anchor) => openEntityPriorityDialog(ctx, latest(), anchor),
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
        onActivate: (anchor) => openTaskProjectDialog(ctx, latest() as TaskRecord, anchor),
      })
    }
    case 'dates': {
      const fields = dateRangeFieldsFor(entity.entityType)
      const values =
        entity.entityType === 'task'
          ? { first: entity.scheduled, second: entity.due }
          : { first: entity.startDate, second: entity.targetDate }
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
        // A click on the label (outside the range control) opens the delivery side.
        onActivate: (anchor, e) => openEntityDatesDialog(ctx, latest(), anchor, dateSideFromEvent(e)),
      })
    }
    case 'labels': {
      const labels = entity.labels
      const value = createValueCell(doc, 'button', labels.length > 0 ? [] : [createEmptyValue(doc)])
      if (labels.length > 0) {
        // One fitted line (RED-8); the `+N` is a <span>: the value cell is already a <button>.
        createPropsFitRow(value, {
          kind: 'labels',
          items: labels.map((label) =>
            createRowLabelPill(doc, 'span', label, getLabelColor(label, settings.labelColors), 'header')
          ),
          texts: [...labels],
          badge: createHiddenLabelsBadge(doc),
          describeHidden: describeHiddenLabels,
        })
      }
      return createRow(doc, {
        key: row,
        icon: icon('tag'),
        label: 'Labels',
        value,
        onActivate: (anchor) => openEntityLabelsDialog(ctx, latest(), anchor),
      })
    }
  }
}

/** The Labels row's `+N`: the shared labels badge, filled in by the fit once labels are hidden. */
function createHiddenLabelsBadge(doc: Document): HTMLSpanElement {
  const badge = createLabelsMoreBadge(doc, 'span', [])
  badge.removeAttribute('data-latm-labels-more')
  badge.removeAttribute('aria-label')
  badge.textContent = ''
  badge.title = ''
  return badge
}

/** `+N` of the Labels row: the shared labels badge's text, tooltip and attributes. */
function describeHiddenLabels(badge: HTMLElement, hidden: string[]): void {
  badge.textContent = `+${hidden.length}`
  badge.title = hidden.join(', ')
  badge.setAttribute('aria-label', `${hidden.length} more labels: ${hidden.join(', ')}`)
  badge.setAttribute('data-latm-labels-more', String(hidden.length))
}

function coloredText(doc: Document, text: string, color: string): HTMLSpanElement {
  const span = doc.createElement('span')
  span.textContent = text
  span.style.color = color
  return span
}

function createCustomRow(ctx: UiContext, entity: Entity, row: EntityCustomPropertyRow): HTMLDivElement {
  const { doc } = ctx
  const { def, unmapped, raw, empty } = row
  const value = createValueCell(doc, 'div', createCustomValueContent(ctx, row))
  const el = createRow(doc, {
    key: `cprop:${def.key}`,
    icon: createUiIcon(doc, CUSTOM_PROPERTY_TYPE_ICONS[def.type], 13),
    label: def.label,
    labelTitle: unmapped ? `${def.key}:: (not a configured custom property)` : `${def.label} (${def.key}::)`,
    value,
    onActivate: (anchor) =>
      openCustomPropertyEditor(ctx, latestEntity(ctx, entity), def, anchor, { hubFilter: !unmapped }),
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

function createCustomValueContent(ctx: UiContext, row: EntityCustomPropertyRow): Node[] {
  const { doc, store } = ctx
  const { def, raw } = row

  // Just the box, no text: its state is the box (and the label button's `aria-checked`).
  if (def.type === 'checkbox') return [createCheckboxBox(doc, readCustomPropertyValue(def, raw) === true)]
  if (row.empty || raw === null) return [createEmptyValue(doc)]

  switch (def.type) {
    case 'link': {
      const link = parseLinkValue(raw)
      const href = link && getLinkHref(link.url)
      if (!link || !href) break
      // Opened by the host like Logseq's own external links (Electron: in the default browser).
      const a = doc.createElement('a')
      a.className = 'latm-cprop-link latm-props-link forbid-edit'
      a.href = href
      a.target = '_blank'
      a.rel = 'noopener noreferrer'
      a.textContent = linkPillText(link)
      a.title = link.title ? `${link.title}\n${href}` : href
      stopEvents(a, ['mousedown', 'click'])
      return [a]
    }
    case 'page-link': {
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
      wrap.className = 'latm-props-chips'
      // One fitted line (RED-8); clicks on the `+N` bubble to the row, which opens the editor.
      const more = doc.createElement('span')
      more.className = 'latm-progress-pill latm-labels-more-btn latm-props-more forbid-edit'
      createPropsFitRow(wrap, {
        kind: def.type,
        items: shownValues.map((v) => createRowLabelPill(doc, 'span', v, customOptionColor(def, v), 'header')),
        texts: shownValues,
        badge: more,
        describeHidden: (badge, hidden) => {
          badge.textContent = `+${hidden.length}`
          badge.title = hidden.join(', ')
          badge.setAttribute('aria-label', `${hidden.length} more: ${hidden.join(', ')}`)
          badge.setAttribute('data-latm-cprop-more', String(hidden.length))
        },
      })
      return [wrap]
    }
    default:
      break
  }
  // text / number / date, and link / page-link / select values that can't be read as such.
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
