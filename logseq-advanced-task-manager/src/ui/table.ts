/**
 * Shared Table view for the Tasks and Projects tables (U-46, U-53).
 *
 * **Layouts.** A table's columns come from one of the `TABLE_LAYOUTS` (an ordered list of
 * `TableColumnKind`s). Every column kind has one width (`TABLE_COLUMN_WIDTHS`), so a column the
 * two tables share (Name, Status, Priority, Date, Labels) is identical in both. `tableLayoutCss()`
 * (interpolated into `styles.ts`) turns each layout into a `.latm-table-layout-<id>` rule that
 * sets `--latm-table-columns` (the grid tracks) and `--latm-table-min-tracks` (their minimum
 * width incl. gaps). The header row, every body row and the scroll region carry that class, so
 * the shared `.latm-table-row` / `.latm-table-header` grid rule lines them up; it is a class (not
 * an inline style on the region) so detached rows such as drag-ghost clones keep their columns.
 * Add a column by adding a kind + width here and listing it in a layout; never add a per-table
 * `grid-template-columns` rule.
 *
 * **Regions.** Each expanded group (or the whole ungrouped table) is its own
 * `.latm-table-scroll-wrap` holding one header row and that group's rows, directly below the
 * group's `.latm-group-header`. In Table view each group's select-all checkbox (or the ungrouped
 * table's) sits first in the header row's first column, never in `.latm-group-header`. The first
 * column starts with the checkbox (or a checkbox-sized spacer when there is none) and spacers the
 * size of the row controls before a row's ticket pill, so the first column label lines up with
 * the ticket pills below. Every header cell has the one class `latm-table-header-cell` (its
 * column is named by `data-latm-column`); the first also has `latm-table-col-name`, because its
 * lead spacers must share the row Name cell's flex gap. Header cells after the first are inset
 * by `TABLE_CELL_INSET_PX`, the inline padding of the cell controls, so each title lines up with
 * its column's content rather than the control's padding (the Progress cell is inset the same way).
 *
 * **Cells.** `createTable*Cell` build the shared cell presentation and return the cell plus its
 * clickable control(s). Callers wire the controls: Tasks rows tag it with `data-latm-row-action`
 * (delegated listeners in `groupedList.ts`), Projects rows bind the F1.6.1 entity dialogs
 * directly. Entity-specific cells (the Tasks Parent and Project pills) go in `createTableCell(doc, kind)`.
 */

import type { ProgressStats } from '../model/hierarchy'
import type { Priority, StatusDefinition } from '../model/types'
import { formatTableBadgeLabel } from '../model/views'
import { PRIORITY_COLORS, getLabelColor } from '../model/workflows'
import { createPriorityIcon, createStatusIcon } from './icons'
import { fitLabelPills, getLabelTextMeasurer, type LabelFitMetrics } from './labelFit'
import { createLabelsMoreButton, createRowLabelPill } from './metaPill'
import { createTicketColumn } from './ticketColumn'

export type TableColumnKind = 'name' | 'status' | 'priority' | 'parent' | 'project' | 'progress' | 'date' | 'labels'

/**
 * Grid track and its minimum width (px) per column kind. The labels width is also the room the
 * Labels cell fits pills into (`TABLE_LABEL_METRICS`).
 */
export const TABLE_COLUMN_WIDTHS: Readonly<Record<TableColumnKind, { track: string; minPx: number }>> = {
  name: { track: 'minmax(360px, 1fr)', minPx: 360 },
  status: { track: '160px', minPx: 160 },
  priority: { track: '74px', minPx: 74 },
  parent: { track: '154px', minPx: 154 },
  project: { track: '154px', minPx: 154 },
  progress: { track: '118px', minPx: 118 },
  // Fits a range with times on both sides (`Dec 28, 14:00 → Dec 29, 11:00`).
  date: { track: '200px', minPx: 200 },
  labels: { track: '168px', minPx: 168 },
}

/** Column gap of the table grid (interpolated into `styles.ts`). */
export const TABLE_COLUMN_GAP_PX = 8

/**
 * Inline padding of the cell controls (`.latm-proj-cell-btn`, `.latm-proj-status-pill`), and so
 * the inset of the header titles after the first and of the Progress cell, which line up with
 * that content (U-53; interpolated into `styles.ts`).
 */
export const TABLE_CELL_INSET_PX = 5

/**
 * Labels cell fit metrics (U-48): the whole column width (pills start at the cell edge), the
 * cell's `gap`, `.latm-row-label-chip`'s padding (2 × 7px) + border (2 × 1px), and the `+N`
 * `.latm-progress-pill` badge's padding (2 × 7px). Compact pills are slightly smaller, so these
 * are conservative there.
 */
export const TABLE_LABEL_METRICS: LabelFitMetrics = {
  available: TABLE_COLUMN_WIDTHS.labels.minPx,
  gap: 4,
  pillChrome: 16,
  badgeChrome: 14,
}

/**
 * Column sets of the tables. `task-no-project` is the Tasks table where the Project column is
 * hidden (Project pages, grouped by project). The `task-flat` pair is the Tasks table of a flat
 * list (Display → Subtasks → Flat), whose Parent column stands in for the nesting (T-21325).
 */
export const TABLE_LAYOUTS = {
  task: ['name', 'status', 'priority', 'project', 'date', 'labels'],
  'task-no-project': ['name', 'status', 'priority', 'date', 'labels'],
  'task-flat': ['name', 'status', 'priority', 'parent', 'project', 'date', 'labels'],
  'task-flat-no-project': ['name', 'status', 'priority', 'parent', 'date', 'labels'],
  project: ['name', 'status', 'priority', 'progress', 'date', 'labels'],
} as const satisfies Record<string, readonly TableColumnKind[]>

export type TableLayoutId = keyof typeof TABLE_LAYOUTS

/** Class of every element (region, header, row) laid out on `layout`'s columns. */
export function tableLayoutClass(layout: TableLayoutId): string {
  return `latm-table-layout-${layout}`
}

/** Class of a `kind` cell, shared by the header and every row of every table. */
export function tableColumnClass(kind: TableColumnKind): string {
  return `latm-table-col-${kind}`
}

/** Minimum width (px) of `columns`' tracks plus the gaps between them (no row padding). */
export function tableMinTrackWidth(columns: readonly TableColumnKind[]): number {
  const tracks = columns.reduce((sum, kind) => sum + TABLE_COLUMN_WIDTHS[kind].minPx, 0)
  return tracks + Math.max(0, columns.length - 1) * TABLE_COLUMN_GAP_PX
}

/** One `.latm-table-layout-<id>` rule per layout (see the module comment). */
export function tableLayoutCss(): string {
  return (Object.keys(TABLE_LAYOUTS) as TableLayoutId[])
    .map((id) => {
      const columns = TABLE_LAYOUTS[id]
      const tracks = columns.map((kind) => TABLE_COLUMN_WIDTHS[kind].track).join(' ')
      return `.${tableLayoutClass(id)} {\n  --latm-table-columns: ${tracks};\n  --latm-table-min-tracks: ${tableMinTrackWidth(columns)}px;\n}`
    })
    .join('\n\n')
}

/**
 * `'spacer'` reserves the width of one 18px row control (drag handle or subtask chevron);
 * `'checkbox-spacer'` reserves a row checkbox's width when the header has no select-all.
 */
export type TableHeaderLead = HTMLElement | 'spacer' | 'checkbox-spacer'

/** Header labels for the columns whose name differs per table; the others are fixed. */
export interface TableHeaderLabels {
  /** `Task` / `Project`. */
  name: string
  /** The dates column, `Dates` in both tables (U-67). */
  date: string
}

const FIXED_HEADER_LABELS: Readonly<Record<Exclude<TableColumnKind, 'name' | 'date'>, string>> = {
  status: 'Status',
  priority: 'Priority',
  parent: 'Parent',
  project: 'Project',
  progress: 'Progress',
  labels: 'Labels',
}

/** Creates a focusable, horizontally scrolling table region laid out on `layout`. */
export function createTableScrollWrap(doc: Document, ariaLabel: string, layout: TableLayoutId): HTMLElement {
  const wrap = doc.createElement('div')
  wrap.className = `latm-table-scroll-wrap ${tableLayoutClass(layout)}`
  wrap.tabIndex = 0
  wrap.setAttribute('role', 'region')
  wrap.setAttribute('aria-label', ariaLabel)
  return wrap
}

export interface TableHeaderRowOptions {
  layout: TableLayoutId
  /** Entity-specific header class (`latm-task-table-header` / `latm-proj-table-header`). */
  className: string
  labels: TableHeaderLabels
  /**
   * Items before the first column's label (the select-all checkbox and alignment spacers), in
   * the same order as the row's leading controls.
   */
  lead?: readonly TableHeaderLead[]
}

/** Creates a table header row with one column header per column of `layout`. */
export function createTableHeaderRow(doc: Document, opts: TableHeaderRowOptions): HTMLElement {
  const headerRow = doc.createElement('div')
  headerRow.className = `latm-table-header ${tableLayoutClass(opts.layout)} ${opts.className}`
  headerRow.setAttribute('role', 'row')
  const lead = opts.lead ?? []
  TABLE_LAYOUTS[opts.layout].forEach((kind, i) => {
    const label = kind === 'name' || kind === 'date' ? opts.labels[kind] : FIXED_HEADER_LABELS[kind]
    const colEl = doc.createElement('div')
    colEl.className = i === 0 ? `latm-table-header-cell ${tableColumnClass(kind)}` : 'latm-table-header-cell'
    colEl.setAttribute('data-latm-column', kind)
    colEl.setAttribute('role', 'columnheader')
    if (i === 0 && lead.length > 0) {
      for (const item of lead) {
        if (item === 'spacer' || item === 'checkbox-spacer') {
          const spacer = doc.createElement('span')
          spacer.className =
            item === 'spacer'
              ? 'latm-table-header-spacer'
              : 'latm-table-header-spacer latm-table-header-checkbox-spacer'
          spacer.setAttribute('aria-hidden', 'true')
          colEl.appendChild(spacer)
        } else {
          colEl.appendChild(item)
        }
      }
      const labelEl = doc.createElement('span')
      labelEl.className = 'latm-table-header-label'
      labelEl.textContent = label
      colEl.appendChild(labelEl)
    } else {
      colEl.textContent = label
    }
    headerRow.appendChild(colEl)
  })
  return headerRow
}

/** Classes of a body row laid out on `layout` (add the entity's own row classes after them). */
export function tableRowClassName(layout: TableLayoutId): string {
  return `latm-table-row ${tableLayoutClass(layout)}`
}

/** An empty `kind` cell. Append cells to the row in `TABLE_LAYOUTS[layout]` order. */
export function createTableCell(doc: Document, kind: TableColumnKind): HTMLDivElement {
  const cell = doc.createElement('div')
  cell.className = tableColumnClass(kind)
  return cell
}

/** A cell and the control inside it that opens the cell's property dialog. */
export interface TableCell {
  cell: HTMLDivElement
  button: HTMLButtonElement
}

function cellButton(doc: Document, className: string): HTMLButtonElement {
  const btn = doc.createElement('button')
  btn.type = 'button'
  btn.className = `${className} forbid-edit`
  return btn
}

export interface TableNameCellOptions {
  /** Row controls before the ticket pill (checkbox, drag handle, subtask chevron), in order. */
  lead: readonly (HTMLElement | null | undefined)[]
  ticketId: string
  /** The inline-editable title (`createInlineTitleArea`). */
  titleArea: HTMLElement
  /** Badges after the title (subtask progress, sort timestamp). */
  trailing?: readonly HTMLElement[]
}

/** Name cell: leading row controls, aligned ticket pill, title, trailing badges. */
export function createTableNameCell(doc: Document, opts: TableNameCellOptions): HTMLDivElement {
  const cell = createTableCell(doc, 'name')
  for (const el of opts.lead) if (el) cell.appendChild(el)
  cell.append(createTicketColumn(doc, opts.ticketId), opts.titleArea, ...(opts.trailing ?? []))
  return cell
}

/** Status cell: bordered pill with the status icon and name. */
export function createTableStatusCell(doc: Document, status: StatusDefinition): TableCell {
  const cell = createTableCell(doc, 'status')
  const button = cellButton(doc, 'latm-proj-status-pill')
  button.title = `Status: ${status.name}`
  const txt = doc.createElement('span')
  txt.className = 'latm-truncate'
  txt.textContent = formatTableBadgeLabel(status.name)
  button.append(createStatusIcon(doc, status.icon, status.color, 13), txt)
  cell.appendChild(button)
  return { cell, button }
}

/** Priority cell: priority icon and name (colored), `—` when unset. */
export function createTablePriorityCell(doc: Document, priority: Priority | null): TableCell {
  const cell = createTableCell(doc, 'priority')
  const button = cellButton(doc, 'latm-proj-cell-btn')
  button.title = priority ? `Priority: ${priority}` : 'Set priority'
  const lbl = doc.createElement('span')
  lbl.textContent = priority ?? '—'
  if (priority) lbl.style.color = PRIORITY_COLORS[priority]
  button.append(createPriorityIcon(doc, priority, 13), lbl)
  cell.appendChild(button)
  return { cell, button }
}

export interface TableDateCellOptions {
  /** The consolidated date range display (`createDateRangeContent`, U-67). */
  content: Node[]
  /** Both dates unset: the cell is muted. */
  empty: boolean
  title: string
  overdue: boolean
}

/**
 * Dates cell (U-67): the Tasks `Scheduled → Due` / Projects `Start → Target` range, red when the
 * delivery date is overdue, muted when both are unset (Hub style, `<calendar> —`).
 */
export function createTableDateCell(doc: Document, opts: TableDateCellOptions): TableCell {
  const cell = createTableCell(doc, 'date')
  const button = cellButton(
    doc,
    opts.overdue ? 'latm-proj-cell-btn latm-tabular-nums latm-text-danger' : 'latm-proj-cell-btn latm-tabular-nums'
  )
  button.classList.add('latm-date-range')
  if (opts.empty) button.classList.add('latm-table-cell-empty')
  button.title = opts.title
  button.append(...opts.content)
  cell.appendChild(button)
  return { cell, button }
}

/** The labels cell and every control in it that opens the Labels dialog. */
export interface TableLabelsCell {
  cell: HTMLDivElement
  /** Each label pill and the `+N` badge, or the single `—` button when there are no labels. */
  controls: HTMLButtonElement[]
}

/**
 * Labels cell (U-48, U-53), like the List view: each label is its own pill button, as many as
 * fit the column's fixed width, the last one possibly cut short (`fitLabelPills`), then a `+N`
 * pill button (`data-latm-labels-more`, tooltip: the hidden labels). The pills start at the
 * cell's edge (no wrapping button padding). With no labels the cell holds one `—` button that
 * keeps the padded hover of the other cell buttons. Every control opens the Labels dialog.
 */
export function createTableLabelsCell(
  doc: Document,
  labels: readonly string[],
  labelColors: Record<string, string>
): TableLabelsCell {
  const cell = createTableCell(doc, 'labels')
  const controls: HTMLButtonElement[] = []
  if (labels.length > 0) {
    const { shown } = fitLabelPills(labels, getLabelTextMeasurer(doc), TABLE_LABEL_METRICS)
    labels.slice(0, shown).forEach((lb, i) => {
      const pill = createRowLabelPill(doc, 'button', lb, getLabelColor(lb, labelColors))
      if (i === shown - 1) pill.classList.add('latm-label-pill-shrink')
      controls.push(pill)
    })
    if (labels.length > shown) {
      controls.push(createLabelsMoreButton(doc, labels.slice(shown)))
    }
  } else {
    const dash = cellButton(doc, 'latm-proj-cell-btn latm-table-cell-empty')
    dash.title = 'Add labels'
    dash.textContent = '—'
    controls.push(dash)
  }
  cell.append(...controls)
  return { cell, controls }
}

/** Progress cell (Projects): progress bar and `completed/total`. Read-only. */
export function createTableProgressCell(doc: Document, prog: ProgressStats): HTMLDivElement {
  const cell = createTableCell(doc, 'progress')
  const track = doc.createElement('span')
  track.className = 'latm-progress-track'
  const fill = doc.createElement('span')
  fill.className = 'latm-progress-fill'
  fill.style.width = `${prog.percent}%`
  track.appendChild(fill)
  const cnt = doc.createElement('span')
  cnt.className = 'latm-proj-prog-count latm-tabular-nums'
  cnt.textContent = `${prog.completed}/${prog.total}`
  cell.append(track, cnt)
  return cell
}
