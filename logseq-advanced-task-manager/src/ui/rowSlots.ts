/**
 * The property slots Tasks and Projects List rows have in common (`ui/rowProps.ts`): labels, dates
 * and the sort timestamp, each with the compact form the responsive fit (`ui/rowPropsFit.ts`)
 * swaps in. Both row renderers (`groupedList.ts`, `tasksHub.ts`) build their slot array from
 * these, so the two lists show the same pills; which slots, and in what order, stays theirs.
 *
 * `bind` is called once for every interactive control, in the full form and again in the lazily
 * built compact one: Tasks rows tag it for the list's delegated listeners, Projects rows attach
 * listeners to it.
 */
import { formatShortTimestampDateDisplay, formatShortTimestampDisplay } from '../model/dates'
import type { ProjectSortBy, TaskSortBy } from '../model/types'
import { getLabelColor } from '../model/workflows'
import {
  createRowDateCompactButton,
  createRowDateRangeButton,
  isDateRangeEmpty,
  type RowDateRangeButtonOptions,
} from './dateRange'
import {
  createLabelsMoreButton,
  createRowEmptyLabelsButton,
  createRowLabelPill,
  createRowLabelsCompactButton,
} from './metaPill'
import type { RowPropertySlot } from './rowProps'

type BindControl = (control: HTMLButtonElement) => void

/** Label pills a List row shows before the `+N` badge. */
const ROW_LABELS_SHOWN = 2

/** Up to two label pills plus `+N` (U-48; its tooltip names the hidden labels); compact: tag icon + count. */
export function createLabelsSlot(
  doc: Document,
  labels: readonly string[],
  labelColors: Record<string, string>,
  bind: BindControl
): RowPropertySlot {
  const full = labels
    .slice(0, ROW_LABELS_SHOWN)
    .map((label) => createRowLabelPill(doc, 'button', label, getLabelColor(label, labelColors)))
  if (labels.length > ROW_LABELS_SHOWN) full.push(createLabelsMoreButton(doc, labels.slice(ROW_LABELS_SHOWN)))
  full.forEach(bind)
  return {
    key: 'labels',
    full,
    compact: () => {
      const btn = createRowLabelsCompactButton(doc, labels)
      bind(btn)
      return [btn]
    },
  }
}

/**
 * The labels trigger of a row without labels, revealed only on row hover / keyboard focus. It is
 * `optional`, so the fit hides it before it compresses visible properties.
 */
export function createEmptyLabelsSlot(doc: Document, bind: BindControl): RowPropertySlot {
  const btn = createRowEmptyLabelsButton(doc)
  bind(btn)
  return { key: 'labels', full: [btn], optional: true }
}

/**
 * The date range (U-67); compact: the delivery date only, else the first one. `null` while both
 * dates are unset (List rows show no empty-dates control).
 */
export function createDatesSlot(
  doc: Document,
  opts: RowDateRangeButtonOptions,
  bind: BindControl
): RowPropertySlot | null {
  if (isDateRangeEmpty(opts)) return null
  const btn = createRowDateRangeButton(doc, opts)
  bind(btn)
  return {
    key: 'dates',
    full: [btn],
    compact: () => {
      const compactBtn = createRowDateCompactButton(doc, opts)!
      bind(compactBtn)
      return [compactBtn]
    },
  }
}

/** The timestamp a list is sorted by, for one entity. */
export interface SortTimestamp {
  sortBy: 'created' | 'edited' | 'statusChanged'
  raw: string
}

/** `entity`'s timestamp for `sortBy`; `null` for other sorts and when the entity has none. */
export function sortTimestampOf(
  entity: { createdAt?: string | null; editedAt?: string | null; statusChangedAt?: string | null },
  sortBy: TaskSortBy | ProjectSortBy | undefined
): SortTimestamp | null {
  if (sortBy !== 'created' && sortBy !== 'edited' && sortBy !== 'statusChanged') return null
  const raw = { created: entity.createdAt, edited: entity.editedAt, statusChanged: entity.statusChangedAt }[sortBy]
  return raw ? { sortBy, raw } : null
}

const TIMESTAMP_LABELS: Record<SortTimestamp['sortBy'], string> = {
  created: 'Created',
  edited: 'Edited',
  statusChanged: 'Status changed',
}

/** The timestamp badge of a List or Table row; `compact` drops the time of day. */
export function createSortTimestampBadge(
  doc: Document,
  { sortBy, raw }: SortTimestamp,
  dateFormat: string,
  compact = false
): HTMLSpanElement {
  const badge = doc.createElement('span')
  badge.className = 'latm-row-timestamp latm-tabular-nums'
  badge.setAttribute('data-latm-row-timestamp', sortBy)
  badge.title = `${TIMESTAMP_LABELS[sortBy]}: ${raw}`
  const format = compact ? formatShortTimestampDateDisplay : formatShortTimestampDisplay
  badge.textContent = format(raw, undefined, dateFormat)
  return badge
}

/** The sort timestamp slot; compact: the date without the time. */
export function createTimestampSlot(doc: Document, timestamp: SortTimestamp, dateFormat: string): RowPropertySlot {
  return {
    key: 'timestamp',
    full: [createSortTimestampBadge(doc, timestamp, dateFormat)],
    compact: () => [createSortTimestampBadge(doc, timestamp, dateFormat, true)],
  }
}
