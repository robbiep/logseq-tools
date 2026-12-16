/**
 * Shared Table-view scaffolding for the Tasks and Projects tables (U-46).
 *
 * Both tables render each expanded group (or the whole ungrouped table) as its own
 * `.latm-table-scroll-wrap` region holding one header row and that group's rows, directly
 * below the group's `.latm-group-header`. In Table view each group's select-all checkbox (or the
 * ungrouped table's) sits first in the header row's first column, never in `.latm-group-header`.
 * The first column starts with the checkbox (or a checkbox-sized spacer when there is none) and spacers the size of the row
 * controls that sit before a row's ticket pill, so the first column label lines up with the
 * ticket pills below. The header and rows share one
 * `grid-template-columns` rule per table (see `styles.ts`), which aligns the other columns.
 */

export interface TableHeaderColumn {
  className: string
  label: string
}

/**
 * `'spacer'` reserves the width of one 18px row control (drag handle or subtask chevron);
 * `'checkbox-spacer'` reserves a row checkbox's width when the header has no select-all.
 */
export type TableHeaderLead = HTMLElement | 'spacer' | 'checkbox-spacer'

/** Creates a focusable, horizontally scrolling table region. */
export function createTableScrollWrap(doc: Document, ariaLabel: string): HTMLElement {
  const wrap = doc.createElement('div')
  wrap.className = 'latm-table-scroll-wrap'
  wrap.tabIndex = 0
  wrap.setAttribute('role', 'region')
  wrap.setAttribute('aria-label', ariaLabel)
  return wrap
}

/**
 * Creates a table header row. `lead` items (the select-all checkbox and alignment spacers, in
 * the same order as the row's leading controls) go before the first column's label.
 */
export function createTableHeaderRow(
  doc: Document,
  className: string,
  columns: readonly TableHeaderColumn[],
  lead: readonly TableHeaderLead[] = []
): HTMLElement {
  const headerRow = doc.createElement('div')
  headerRow.className = `latm-table-header ${className}`
  headerRow.setAttribute('role', 'row')
  columns.forEach((col, i) => {
    const colEl = doc.createElement('div')
    colEl.className = col.className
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
      const label = doc.createElement('span')
      label.className = 'latm-table-header-label'
      label.textContent = col.label
      colEl.appendChild(label)
    } else {
      colEl.textContent = col.label
    }
    headerRow.appendChild(colEl)
  })
  return headerRow
}
