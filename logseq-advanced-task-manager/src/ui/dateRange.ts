/**
 * Consolidated built-in date range (U-67): a Task's `Scheduled → Due` or a Project's
 * `Start → Target` shown as ONE control everywhere except the Create Task/Project modals
 * (which keep separate fields) and custom `date` properties (unchanged).
 *
 * Display (`createDateRangeContent`):
 * - both unset: `<calendar> Dates`
 * - otherwise: `<calendar> <first> → <second>` in the short date format, an unset side as `—`.
 *
 * Each side is a span tagged `data-latm-date-side="first|second"`, so a click handler can open
 * the dual picker (`openDateRangePicker`) on the side the user clicked (`dateSideFromTarget`);
 * anything else (icon, arrow, `Dates`) opens it on the delivery side (`second`).
 */
import type { EntityType } from '../model/types'
import { formatShortDateDisplay, parsePlaintextDate } from '../model/dates'
import type { DateSide } from './datePicker'
import { createUiIcon } from './icons'

export type { DateSide } from './datePicker'

/** Block 1 date fields as named on the records (`start-date::` → `startDate`). */
export type EntityDateField = 'scheduled' | 'due' | 'startDate' | 'targetDate'

export interface DateRangeFields {
  first: EntityDateField
  second: EntityDateField
  firstLabel: string
  secondLabel: string
}

const TASK_DATES: DateRangeFields = { first: 'scheduled', second: 'due', firstLabel: 'Scheduled', secondLabel: 'Due' }
const PROJECT_DATES: DateRangeFields = {
  first: 'startDate',
  second: 'targetDate',
  firstLabel: 'Start',
  secondLabel: 'Target',
}

/** The entity type's two built-in date fields and their default labels. */
export function dateRangeFieldsFor(entityType: EntityType): DateRangeFields {
  return entityType === 'task' ? TASK_DATES : PROJECT_DATES
}

/** Attribute naming the side a span of the range display stands for. */
export const DATE_SIDE_ATTR = 'data-latm-date-side'

/** Label of the control while both dates are unset. */
export const EMPTY_DATES_LABEL = 'Dates'

export interface DateRangeValues {
  first: string | null | undefined
  second: string | null | undefined
}

export interface DateRangeContentOptions extends DateRangeValues {
  /** Graph `preferredDateFormat`. */
  dateFormat: string
  /** Calendar icon size; `0` omits the icon. */
  iconSize?: number
}

/** True when neither side holds a date. */
export function isDateRangeEmpty(values: DateRangeValues): boolean {
  return !values.first && !values.second
}

/** Icon + `Dates`, or icon + `<first> → <second>` (unset side `—`). See the module header. */
export function createDateRangeContent(doc: Document, opts: DateRangeContentOptions): Node[] {
  const nodes: Node[] = []
  const iconSize = opts.iconSize ?? 13
  if (iconSize > 0) nodes.push(createUiIcon(doc, 'calendar', iconSize))
  if (isDateRangeEmpty(opts)) {
    const lbl = doc.createElement('span')
    lbl.className = 'latm-date-range-empty'
    lbl.textContent = EMPTY_DATES_LABEL
    nodes.push(lbl)
    return nodes
  }
  const firstText = shortRangeStart(opts.first, opts.second, opts.dateFormat)
  const sideEl = (side: DateSide, raw: string | null | undefined) => {
    const el = doc.createElement('span')
    el.className = raw ? 'latm-date-range-side latm-tabular-nums' : 'latm-date-range-side latm-date-range-unset'
    el.setAttribute(DATE_SIDE_ATTR, side)
    el.textContent = !raw ? '—' : side === 'first' ? firstText : formatShortDateDisplay(raw, undefined, opts.dateFormat)
    return el
  }
  const arrow = doc.createElement('span')
  arrow.className = 'latm-date-range-arrow'
  arrow.setAttribute('aria-hidden', 'true')
  arrow.textContent = '→'
  nodes.push(sideEl('first', opts.first), arrow, sideEl('second', opts.second))
  return nodes
}

/**
 * The first side's short date, without its year when both sides fall in the same year that is
 * not the current one (`Dec 15 → Dec 31, 2027`): the second side still names it, and the range
 * fits the table's Dates column.
 */
function shortRangeStart(first: string | null | undefined, second: string | null | undefined, dateFormat: string): string {
  if (!first) return ''
  const today = new Date()
  const text = formatShortDateDisplay(first, today, dateFormat)
  const a = parsePlaintextDate(first, today, dateFormat)
  const b = second ? parsePlaintextDate(second, today, dateFormat) : null
  if (!a || !b || a.getFullYear() !== b.getFullYear()) return text
  const suffix = `, ${a.getFullYear()}`
  return text.endsWith(suffix) ? text.slice(0, -suffix.length) : text
}

/** Tooltip / accessible name: `Set dates`, or `Scheduled: Dec 15 → Due: —`. */
export function dateRangeTitle(fields: DateRangeFields, values: DateRangeValues, dateFormat: string): string {
  if (isDateRangeEmpty(values)) return 'Set dates'
  const show = (raw: string | null | undefined) => (raw ? formatShortDateDisplay(raw, undefined, dateFormat) : '—')
  return `${fields.firstLabel}: ${show(values.first)} → ${fields.secondLabel}: ${show(values.second)}`
}

/**
 * The side a click on a range display targets: the `data-latm-date-side` span it lands in, else
 * the delivery side (`second`), which is also the default for an empty range.
 */
export function dateSideFromTarget(target: EventTarget | null | undefined): DateSide {
  // Duck-typed: the target may come from the host document (another realm).
  const el = target as { closest?: (sel: string) => Element | null } | null | undefined
  const side = typeof el?.closest === 'function' ? el.closest(`[${DATE_SIDE_ATTR}]`)?.getAttribute(DATE_SIDE_ATTR) : null
  return side === 'first' ? 'first' : 'second'
}

export interface RowDateRangeButtonOptions extends DateRangeValues {
  fields: DateRangeFields
  dateFormat: string
  /** The delivery date is overdue: the button turns red. */
  overdue: boolean
}

/**
 * The Tasks Hub list-row / project-card dates button (U-67): the range display, or a ghost
 * `<calendar> Dates` revealed on row hover while both dates are unset. The caller binds the
 * click (`dateSideFromTarget` picks the side).
 */
export function createRowDateRangeButton(doc: Document, opts: RowDateRangeButtonOptions): HTMLButtonElement {
  const btn = doc.createElement('button')
  btn.type = 'button'
  const empty = isDateRangeEmpty(opts)
  btn.className = empty
    ? 'latm-row-ghost-btn latm-hover-reveal latm-date-range forbid-edit'
    : 'latm-row-date-btn latm-date-range forbid-edit'
  if (opts.overdue) btn.classList.add('latm-text-danger')
  btn.title = dateRangeTitle(opts.fields, opts, opts.dateFormat)
  btn.append(...createDateRangeContent(doc, { ...opts, iconSize: 11 }))
  return btn
}
