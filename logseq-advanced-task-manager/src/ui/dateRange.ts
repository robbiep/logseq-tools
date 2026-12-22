/**
 * Consolidated built-in date range (U-67): a Task's `Scheduled → Due` or a Project's
 * `Start → Target` shown as ONE control everywhere except the Create Task/Project modals
 * (which keep separate fields) and custom `date` properties (unchanged).
 *
 * Display (`createDateRangeContent`), Task/Project page headers:
 * - both unset: `<calendar> Dates`
 * - otherwise: `<calendar> <first> → <second>` in the short date format, an unset side as `—`.
 *
 * Tasks Hub (`emptyMarker: true`): the calendar icon marks an EMPTY value instead of the
 * control: both unset `<calendar> —`; one unset `Dec 16 → <calendar> —` (or the reverse);
 * both set `Dec 16 → Dec 31, 2026`, no icon.
 *
 * Each side is a span tagged `data-latm-date-side="first|second"`, so a click handler can open
 * the dual picker (`openDateRangePicker`) on the side the user clicked (`dateSideFromTarget`);
 * anything else (icon, arrow, `Dates`) opens it on the delivery side (`second`).
 */
import type { EntityType, ProjectRecord, TaskRecord } from '../model/types'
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
  /**
   * Tasks Hub style (see the module header): the icon sits with the `—` of an empty value
   * (an unset side, or the whole range when both are unset), never in front of a set date.
   */
  emptyMarker?: boolean
  /**
   * The entity's date fields: each side gets `data-latm-date-label` (`Target Date`, …), the hover
   * text `applyDateRangeHover` shows for that half of an interactive control.
   */
  fields?: DateRangeFields
}

/** Attribute holding a side's hover text (`Scheduled Date`, `Due Date`, `Start Date`, `Target Date`). */
const DATE_LABEL_ATTR = 'data-latm-date-label'
/** Attribute on an interactive control naming the half under the pointer (`first` | `second`). */
export const DATE_HOVER_SIDE_ATTR = 'data-latm-hover-side'

/** Short form of `Tomorrow`, used when the full word would push the other side into truncation. */
const TOMORROW_SHORT = 'Tom…'

/** True when neither side holds a date. */
export function isDateRangeEmpty(values: DateRangeValues): boolean {
  return !values.first && !values.second
}

/** Icon + `Dates`, or icon + `<first> → <second>` (unset side `—`). See the module header. */
export function createDateRangeContent(doc: Document, opts: DateRangeContentOptions): Node[] {
  const nodes: Node[] = []
  const iconSize = opts.iconSize ?? 13
  const marker = opts.emptyMarker === true
  const icon = () => createUiIcon(doc, 'calendar', iconSize)
  if (marker && isDateRangeEmpty(opts)) {
    const dash = doc.createElement('span')
    dash.className = 'latm-date-range-empty'
    dash.textContent = '—'
    return iconSize > 0 ? [icon(), dash] : [dash]
  }
  if (!marker && iconSize > 0) nodes.push(icon())
  if (isDateRangeEmpty(opts)) {
    const lbl = doc.createElement('span')
    lbl.className = 'latm-date-range-empty'
    lbl.textContent = EMPTY_DATES_LABEL
    nodes.push(lbl)
    return nodes
  }
  // `Tomorrow` next to a full date with its year (`Dec 31, 2027`) is shortened to `Tom`, so the
  // range still fits the Hub's Dates column instead of cutting the other date off.
  let firstText = opts.first ? shortRangeStart(opts.first, opts.second, opts.dateFormat) : ''
  let secondText = opts.second ? formatShortDateDisplay(opts.second, undefined, opts.dateFormat) : ''
  const hasYear = (text: string) => /, \d{4}$/.test(text)
  if (firstText === 'Tomorrow' && hasYear(secondText)) firstText = TOMORROW_SHORT
  if (secondText === 'Tomorrow' && hasYear(firstText)) secondText = TOMORROW_SHORT
  const sideEl = (side: DateSide, raw: string | null | undefined) => {
    const el = doc.createElement('span')
    el.className = raw ? 'latm-date-range-side latm-tabular-nums' : 'latm-date-range-side latm-date-range-unset'
    el.setAttribute(DATE_SIDE_ATTR, side)
    if (opts.fields) {
      el.setAttribute(DATE_LABEL_ATTR, `${side === 'first' ? opts.fields.firstLabel : opts.fields.secondLabel} Date`)
    }
    el.textContent = !raw ? '—' : side === 'first' ? firstText : secondText
    if (!raw && marker && iconSize > 0) {
      el.classList.add('latm-date-range-unset-marked')
      el.prepend(icon())
    }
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
 * Sets an interactive range control's tooltip and accessible name: `Set dates` while both are
 * unset; otherwise no whole-control tooltip (each half shows its own on hover,
 * `applyDateRangeHover`) and the full summary as `aria-label`.
 */
export function applyDateRangeTitle(
  control: HTMLElement,
  fields: DateRangeFields,
  values: DateRangeValues,
  dateFormat: string
): void {
  const summary = dateRangeTitle(fields, values, dateFormat)
  control.setAttribute('aria-label', summary)
  if (isDateRangeEmpty(values)) control.title = summary
  else control.removeAttribute('title')
}

type Closest = { closest?: (sel: string) => Element | null }

/** `entity`'s built-in date range: Scheduled → Due (Task) or Start → Target (Project). */
export function entityDateRangeValues(entity: TaskRecord | ProjectRecord): DateRangeValues {
  return entity.entityType === 'task'
    ? { first: entity.scheduled, second: entity.due }
    : { first: entity.startDate, second: entity.targetDate }
}

/** The interactive range control (`button.latm-date-range`) an event target is in, if any. */
export function dateRangeControlOf(target: EventTarget | null | undefined): HTMLElement | null {
  const el = target as Closest | null | undefined
  return typeof el?.closest === 'function' ? (el.closest('button.latm-date-range') as HTMLElement | null) : null
}

/**
 * The half of a control holding at least one date that `clientX` falls in (`first`: the left
 * 50%), or `null` for an empty control or one without layout (e.g. jsdom).
 */
function sideAtPoint(control: HTMLElement, clientX: number): DateSide | null {
  if (!control.querySelector(`[${DATE_SIDE_ATTR}]`)) return null
  // A header Dates pill in its compact form (`data-latm-fit-compact`, ui/headerLabelsFit.ts)
  // shows a single date, all of it that side: the second, or the first while the second is unset
  // (the fit then hides the second, `data-latm-fit-drop`).
  if (control.hasAttribute('data-latm-fit-compact')) {
    return control.querySelector(`[${DATE_SIDE_ATTR}="second"][data-latm-fit-drop]`) ? 'first' : 'second'
  }
  // A control showing a single date (the compact List row dates, RED-14) is all that side.
  const sides = control.querySelectorAll(`[${DATE_SIDE_ATTR}]`)
  if (sides.length === 1) return sides[0].getAttribute(DATE_SIDE_ATTR) === 'first' ? 'first' : 'second'
  const rect = control.getBoundingClientRect()
  if (rect.width <= 0) return null
  return clientX < rect.left + rect.width / 2 ? 'first' : 'second'
}

/**
 * Hover state of a control with at least one date: the half under the pointer gets the per-side
 * highlight (`data-latm-hover-side`, CSS) and its label as the tooltip (`Target Date`). `null`
 * clears both. Call from `mousemove` / `mouseleave` (`bindDateRangeHalves`) or a delegated
 * listener (`trackDateRangeHover`).
 */
function applyDateRangeHover(control: HTMLElement, side: DateSide | null): void {
  if (control.getAttribute(DATE_HOVER_SIDE_ATTR) === side) return
  if (!side) {
    control.removeAttribute(DATE_HOVER_SIDE_ATTR)
    if (control.querySelector(`[${DATE_SIDE_ATTR}]`)) control.removeAttribute('title')
    return
  }
  control.setAttribute(DATE_HOVER_SIDE_ATTR, side)
  const label = control.querySelector(`[${DATE_SIDE_ATTR}="${side}"]`)?.getAttribute(DATE_LABEL_ATTR)
  if (label) control.title = label
}

/** Pointer tracking for one control with its own listeners (headers, Projects pane). */
export function bindDateRangeHalves(control: HTMLElement): void {
  control.addEventListener('mousemove', (e) => applyDateRangeHover(control, sideAtPoint(control, e.clientX)))
  control.addEventListener('mouseleave', () => applyDateRangeHover(control, null))
}

/**
 * Delegated pointer tracking for lists whose rows carry no listeners (Tasks list/table): call
 * from the container's `mousemove` and `mouseout`.
 */
export function trackDateRangeHover(e: MouseEvent): void {
  const control = dateRangeControlOf(e.target)
  if (e.type === 'mouseout') {
    if (control && !control.contains(e.relatedTarget as Node | null)) applyDateRangeHover(control, null)
    return
  }
  if (control) applyDateRangeHover(control, sideAtPoint(control, e.clientX))
}

/**
 * The side a click on a range control opens: with at least one date, the half of the control it
 * lands in (left 50% → `first`), so a click anywhere in a half opens that date. Keyboard clicks
 * and controls without layout fall back to `dateSideFromTarget`; an empty control opens `second`.
 */
export function dateSideFromEvent(e: MouseEvent): DateSide {
  const control = dateRangeControlOf(e.target)
  const byPoint = control && e.detail > 0 ? sideAtPoint(control, e.clientX) : null
  return byPoint ?? dateSideFromTarget(e.target)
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
 * The Tasks Hub list-row / project-card dates button (U-67): the Hub-style range display
 * (`emptyMarker`), or a ghost `<calendar> —` while both dates are unset. Only project cards show the
 * ghost: List rows render no dates control then (`createDatesSlot`, `ui/rowSlots.ts`).
 * The caller binds the click (`dateSideFromEvent` picks the side) and the half hover
 * (`bindDateRangeHalves` or the list's delegated `trackDateRangeHover`).
 */
export function createRowDateRangeButton(doc: Document, opts: RowDateRangeButtonOptions): HTMLButtonElement {
  const btn = doc.createElement('button')
  btn.type = 'button'
  const empty = isDateRangeEmpty(opts)
  btn.className = empty
    ? 'latm-row-ghost-btn latm-hover-reveal latm-date-range forbid-edit'
    : 'latm-row-date-btn latm-date-range forbid-edit'
  if (opts.overdue) btn.classList.add('latm-text-danger')
  applyDateRangeTitle(btn, opts.fields, opts, opts.dateFormat)
  btn.append(...createDateRangeContent(doc, { ...opts, iconSize: 11, emptyMarker: true }))
  return btn
}

/**
 * The compact form of the List row dates button (RED-14, `ui/rowPropsFit.ts`): the calendar icon
 * and one date, the delivery side (Due / Target) when set, else the first; same tooltip, overdue
 * color and `data-latm-date-side` span as the full button, so clicks open the shown side. `null`
 * while both dates are unset (the ghost button has no compact form).
 */
export function createRowDateCompactButton(doc: Document, opts: RowDateRangeButtonOptions): HTMLButtonElement | null {
  if (isDateRangeEmpty(opts)) return null
  const side: DateSide = opts.second ? 'second' : 'first'
  const raw = (side === 'second' ? opts.second : opts.first) as string
  const btn = doc.createElement('button')
  btn.type = 'button'
  btn.className = 'latm-row-date-btn latm-row-date-btn-compact latm-date-range forbid-edit'
  if (opts.overdue) btn.classList.add('latm-text-danger')
  applyDateRangeTitle(btn, opts.fields, opts, opts.dateFormat)
  const el = doc.createElement('span')
  el.className = 'latm-date-range-side latm-tabular-nums'
  el.setAttribute(DATE_SIDE_ATTR, side)
  el.setAttribute(DATE_LABEL_ATTR, `${side === 'first' ? opts.fields.firstLabel : opts.fields.secondLabel} Date`)
  el.textContent = formatShortDateDisplay(raw, undefined, opts.dateFormat)
  btn.append(createUiIcon(doc, 'calendar', 11), el)
  return btn
}
