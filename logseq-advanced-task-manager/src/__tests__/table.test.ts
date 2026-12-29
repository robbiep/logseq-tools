import { describe, expect, it } from 'vitest'
import type { StatusDefinition } from '../model/types'
import { createDateRangeContent } from '../ui/dateRange'
import {
  TABLE_COLUMN_WIDTHS,
  TABLE_LABEL_METRICS,
  TABLE_LAYOUTS,
  createTableDateCell,
  createTableHeaderRow,
  createTableLabelsCell,
  createTableNameCell,
  createTablePriorityCell,
  createTableProgressCell,
  createTableScrollWrap,
  createTableStatusCell,
  tableLayoutCss,
  tableMinTrackWidth,
  tableRowClassName,
} from '../ui/table'

describe('shared table layouts (U-53)', () => {
  it('lists each table’s columns, sharing Name/Status/Priority/Date/Labels', () => {
    expect(TABLE_LAYOUTS.task).toEqual(['name', 'status', 'priority', 'project', 'date', 'labels'])
    expect(TABLE_LAYOUTS['task-no-project']).toEqual(['name', 'status', 'priority', 'date', 'labels'])
    expect(TABLE_LAYOUTS['task-flat']).toEqual(['name', 'status', 'priority', 'parent', 'project', 'date', 'labels'])
    expect(TABLE_LAYOUTS['task-flat-no-project']).toEqual(['name', 'status', 'priority', 'parent', 'date', 'labels'])
    expect(TABLE_LAYOUTS.project).toEqual(['name', 'status', 'priority', 'progress', 'date', 'labels'])
  })

  it('computes the minimum track width including gaps (row padding excluded)', () => {
    // 360 + 160 + 74 + 154 + 200 (U-67 Dates range) + 168 + 5 × 8 gap.
    expect(tableMinTrackWidth(TABLE_LAYOUTS.task)).toBe(1156)
    expect(tableMinTrackWidth(TABLE_LAYOUTS['task-no-project'])).toBe(994)
    expect(tableMinTrackWidth(TABLE_LAYOUTS.project)).toBe(1120)
    expect(tableMinTrackWidth([])).toBe(0)
  })

  it('emits one CSS rule per layout with its tracks and minimum width', () => {
    const css = tableLayoutCss()
    expect(css).toContain(
      '.latm-table-layout-task {\n  --latm-table-columns: minmax(360px, 1fr) 160px 74px 154px 200px 168px;\n  --latm-table-min-tracks: 1156px;\n}'
    )
    expect(css).toContain(
      '.latm-table-layout-project {\n  --latm-table-columns: minmax(360px, 1fr) 160px 74px 118px 200px 168px;\n  --latm-table-min-tracks: 1120px;\n}'
    )
    expect(css).toContain('.latm-table-layout-task-no-project {')
  })

  it('fits label pills into the whole labels column (pills start at the cell edge)', () => {
    expect(TABLE_LABEL_METRICS.available).toBe(TABLE_COLUMN_WIDTHS.labels.minPx)
  })
})

describe('shared table scaffolding', () => {
  it('builds a focusable scroll region and header on the layout', () => {
    const wrap = createTableScrollWrap(document, 'Projects table', 'project')
    expect(wrap.className).toBe('latm-table-scroll-wrap latm-table-layout-project')
    expect(wrap.tabIndex).toBe(0)
    expect(wrap.getAttribute('role')).toBe('region')
    expect(wrap.getAttribute('aria-label')).toBe('Projects table')

    const chk = document.createElement('input')
    const header = createTableHeaderRow(document, {
      layout: 'project',
      className: 'latm-proj-table-header',
      labels: { name: 'Project', date: 'Target' },
      lead: [chk, 'spacer'],
    })
    expect(header.className).toBe('latm-table-header latm-table-layout-project latm-proj-table-header')
    expect(header.getAttribute('role')).toBe('row')
    const cols = Array.from(header.children)
    // One header cell class for every column; the first keeps the Name cell layout class.
    expect(cols.map((c) => c.className)).toEqual([
      'latm-table-header-cell latm-table-col-name',
      'latm-table-header-cell',
      'latm-table-header-cell',
      'latm-table-header-cell',
      'latm-table-header-cell',
      'latm-table-header-cell',
    ])
    expect(cols.map((c) => c.getAttribute('data-latm-column'))).toEqual([
      'name', 'status', 'priority', 'progress', 'date', 'labels',
    ])
    expect(cols.map((c) => c.textContent)).toEqual(['Project', 'Status', 'Priority', 'Progress', 'Target', 'Labels'])
    expect(cols.every((c) => c.getAttribute('role') === 'columnheader')).toBe(true)
    expect(cols[0].firstElementChild).toBe(chk)
    expect(Array.from(cols[0].children).map((c) => c.className)).toEqual([
      '',
      'latm-table-header-spacer',
      'latm-table-header-label',
    ])
  })

  it('uses a checkbox-sized spacer when there is no select-all', () => {
    const header = createTableHeaderRow(document, {
      layout: 'task-no-project',
      className: 'latm-task-table-header',
      labels: { name: 'Task', date: 'Due' },
      lead: ['checkbox-spacer'],
    })
    expect(header.querySelector('.latm-table-col-project')).toBeNull()
    expect(header.querySelector('.latm-table-col-name > .latm-table-header-checkbox-spacer')).not.toBeNull()
    expect(tableRowClassName('task')).toBe('latm-table-row latm-table-layout-task')
  })
})

describe('shared table cells', () => {
  const status: StatusDefinition = { name: 'Waiting for External Review', icon: 'circle', color: '#94a3b8', category: 'started', group: 'active' }

  it('name cell: lead controls (skipping missing ones), ticket pill, title, trailing badges', () => {
    const chk = document.createElement('input')
    const title = document.createElement('div')
    const badge = document.createElement('span')
    const cell = createTableNameCell(document, { lead: [chk, null, undefined], ticketId: 'P-3', titleArea: title, trailing: [badge] })
    expect(cell.className).toBe('latm-table-col-name')
    expect(Array.from(cell.children)).toEqual([chk, cell.children[1], title, badge])
    expect(cell.children[1].textContent).toBe('P-3')
  })

  it('status, priority and date cells', () => {
    const st = createTableStatusCell(document, status)
    expect(st.cell.className).toBe('latm-table-col-status')
    expect(st.button.className).toBe('latm-proj-status-pill forbid-edit')
    expect(st.button.title).toBe('Status: Waiting for External Review')
    expect(st.button.querySelector('.latm-truncate')?.textContent).toBe('Waiting for Exter...')

    const prio = createTablePriorityCell(document, 'High')
    expect(prio.button.title).toBe('Priority: High')
    expect(prio.button.querySelector('span')?.textContent).toBe('High')
    const none = createTablePriorityCell(document, null)
    expect(none.button.title).toBe('Set priority')
    expect(none.button.textContent).toContain('—')

    const range = createDateRangeContent(document, { first: null, second: '2025-12-04', dateFormat: 'yyyy-MM-dd' })
    const date = createTableDateCell(document, { content: range, empty: false, title: 'Target: x', overdue: true })
    expect(date.cell.className).toBe('latm-table-col-date')
    expect(date.button.classList.contains('latm-text-danger')).toBe(true)
    expect(date.button.textContent).toBe('—→Dec 4, 2025')
    expect(date.button.classList.contains('latm-table-cell-empty')).toBe(false)
    const emptyContent = createDateRangeContent(document, { first: null, second: null, dateFormat: 'yyyy-MM-dd' })
    const emptyDate = createTableDateCell(document, { content: emptyContent, empty: true, title: '', overdue: false }).button
    expect(emptyDate.textContent).toBe('Dates')
    expect(emptyDate.querySelector('svg')).not.toBeNull()
    expect(emptyDate.classList.contains('latm-table-cell-empty')).toBe(true)
    // Priority keeps its position when unset (its icon always shows).
    expect(none.button.classList.contains('latm-table-cell-empty')).toBe(false)
  })

  it('labels cell: fitted pills with the last one shrinking, +N, and — when empty', () => {
    // `Short`, `Long label name`, `Mid`, `QA` → (Short) (Long label…) (+2): each pill and the
    // badge is its own button directly in the cell (List-view style, no wrapping button).
    const { cell, controls } = createTableLabelsCell(
      document,
      ['Short', 'Long label name', 'Mid', 'QA'],
      { short: '#123456' }
    )
    expect(cell.className).toBe('latm-table-col-labels')
    expect(Array.from(cell.children)).toEqual(controls)
    expect(controls.every((c) => c.tagName === 'BUTTON')).toBe(true)
    const pills = controls.filter((c) => c.hasAttribute('data-latm-label-pill'))
    expect(pills.map((p) => p.title)).toEqual(['Short', 'Long label name'])
    expect(pills.map((p) => p.classList.contains('latm-label-pill-shrink'))).toEqual([false, true])
    expect(pills[0].style.color).toBe('rgb(18, 52, 86)')
    const more = controls[controls.length - 1]
    expect(more.className).toBe('latm-progress-pill latm-labels-more-btn forbid-edit')
    expect(more.textContent).toBe('+2')
    expect(more.title).toBe('Mid, QA')
    expect(more.getAttribute('data-latm-labels-more')).toBe('2')

    // Empty: a single padded `—` cell button.
    const empty = createTableLabelsCell(document, [], {})
    expect(empty.controls).toHaveLength(1)
    expect(empty.controls[0].className).toBe('latm-proj-cell-btn latm-table-cell-empty forbid-edit')
    expect(empty.controls[0].textContent).toBe('—')
    expect(empty.controls[0].title).toBe('Add labels')
  })

  it('progress cell', () => {
    const cell = createTableProgressCell(document, { completed: 1, total: 4, allCount: 4, percent: 25 })
    expect(cell.className).toBe('latm-table-col-progress')
    expect(cell.querySelector<HTMLElement>('.latm-progress-fill')?.style.width).toBe('25%')
    expect(cell.textContent).toBe('1/4')
  })
})
