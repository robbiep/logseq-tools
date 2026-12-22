import { formatShortTimestampDisplay } from '../model/dates'
import type { StatusTransition } from '../model/statusHistory'
import type { EntityRecord } from '../model/types'
import { resolveStatusDefinition } from '../model/workflows'
import type { UiContext } from './context'
import { createFoldableSection } from './foldableSection'
import { createStatusIcon } from './icons'

export interface StatusHistoryViewState {
  collapsed: boolean
}

function createStatusChip(
  doc: Document,
  ctx: UiContext,
  entity: EntityRecord,
  statusName: string
): HTMLElement {
  const def = resolveStatusDefinition(entity.entityType, statusName, ctx.store.settings)
  const chip = doc.createElement('span')
  chip.className = 'latm-status-history-chip'
  chip.appendChild(createStatusIcon(doc, def.icon, def.color, 12))
  const label = doc.createElement('span')
  // Show the name as recorded: a later status rename must not rewrite history.
  label.textContent = statusName
  chip.appendChild(label)
  return chip
}

/**
 * Read-only "Status Change History" section for a Task/Project page, styled like
 * Logseq's Linked References header and collapsed behind its rotating arrow by default. Newest transitions first.
 */
export function renderStatusHistorySection(
  container: HTMLElement,
  ctx: UiContext,
  entity: EntityRecord,
  state: StatusHistoryViewState
): void {
  const doc = ctx.doc
  // Parsed from Block 1's `latm` comment into the entity record (B2.6): never loading.
  const entries: ReadonlyArray<StatusTransition> = entity.statusHistory
  // Only the header takes focus. It is built anew, also on store updates.
  const hadFocus = container.contains(doc.activeElement)
  container.textContent = ''

  const { card, column, header } = createFoldableSection(doc, {
    title: 'Status Change History',
    classPrefix: 'latm-status-history',
    count: entries.length,
    collapsed: state.collapsed,
    onToggle: () => {
      state.collapsed = !state.collapsed
      renderStatusHistorySection(container, ctx, entity, state)
    },
  })

  if (!state.collapsed) {
    const list = doc.createElement('div')
    list.className = 'latm-status-history-list'
    if (entries.length === 0) {
      const empty = doc.createElement('div')
      empty.className = 'latm-status-history-empty'
      empty.textContent = entity.statusChangedAt
        ? `No transitions recorded yet. Current status set ${formatShortTimestampDisplay(entity.statusChangedAt, undefined, ctx.store.dateFormat)}.`
        : 'No transitions recorded yet.'
      list.appendChild(empty)
    }
    for (let i = entries.length - 1; i >= 0; i--) {
      const t = entries[i]
      const row = doc.createElement('div')
      row.className = 'latm-status-history-row'
      row.setAttribute('data-latm-status-history-row', String(i))

      const change = doc.createElement('span')
      change.className = 'latm-status-history-change'
      if (t.from === null) {
        const created = doc.createElement('span')
        created.className = 'latm-status-history-muted'
        created.textContent = 'Created as'
        change.appendChild(created)
      } else {
        change.appendChild(createStatusChip(doc, ctx, entity, t.from))
        const arrow = doc.createElement('span')
        arrow.className = 'latm-status-history-muted'
        arrow.textContent = '→'
        change.appendChild(arrow)
      }
      change.appendChild(createStatusChip(doc, ctx, entity, t.to))
      row.appendChild(change)

      const when = doc.createElement('span')
      when.className = 'latm-status-history-time latm-tabular-nums'
      when.title = t.at
      when.textContent = formatShortTimestampDisplay(t.at, undefined, ctx.store.dateFormat)
      row.appendChild(when)

      list.appendChild(row)
    }
    column.appendChild(list)
  }

  container.appendChild(card)
  if (hadFocus) header.focus({ preventScroll: true })
}
