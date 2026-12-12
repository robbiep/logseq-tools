import { formatShortTimestampDisplay } from '../model/dates'
import { parseEntityPageName } from '../model/naming'
import type { EntityRecord } from '../model/types'
import type { UiContext } from './context'

/**
 * A Task/Project header's read-only `.latm-timestamps-row`: `Created:`, `Edited:` and
 * `Status changed:` (each only when stamped), then the `Clones:` source pill (U-19). `null`
 * when the entity has none of them. Shared by `taskHeader.ts` and `projectHeader.ts`.
 */
export function createTimestampsRow(ctx: UiContext, entity: EntityRecord): HTMLElement | null {
  const doc = ctx.doc
  const row = doc.createElement('div')
  row.className = 'latm-timestamps-row'
  const stamps: Array<[key: string, label: string, value: string | null | undefined]> = [
    ['created', 'Created', entity.createdAt],
    ['edited', 'Edited', entity.editedAt],
    ['status-changed', 'Status changed', entity.statusChangedAt],
  ]
  for (const [key, label, value] of stamps) {
    if (!value) continue
    const el = doc.createElement('span')
    el.className = 'latm-timestamp-item latm-tabular-nums'
    el.setAttribute('data-latm-timestamp', key)
    el.title = `${label}: ${value}`
    el.textContent = `${label}: ${formatShortTimestampDisplay(value, undefined, ctx.store.dateFormat)}`
    row.appendChild(el)
  }
  const clones = createClonesTimestampItem(ctx, entity)
  if (clones) row.appendChild(clones)
  return row.childElementCount > 0 ? row : null
}

/**
 * The `Clones: [T-1]` item (U-19); `null` when the entity has no `clones::` source.
 *
 * The pill shows only the source's ticket ID (its title is in the tooltip). The source is
 * resolved through `store.getLiveEntity`, so a link written before a rename still finds the
 * renamed page. A resolved source renders a `<button>` that opens it (`Shift+Click` opens it in
 * the sidebar, like the breadcrumbs); a source that no longer exists renders a plain,
 * non-clickable pill with the ticket ID parsed from the stored name, because routing to a
 * missing page would make Logseq create it again.
 */
function createClonesTimestampItem(ctx: UiContext, entity: EntityRecord): HTMLElement | null {
  const sourceName = entity.clones?.trim()
  if (!sourceName) return null
  const doc = ctx.doc
  const source = ctx.store.getLiveEntity(sourceName)

  const item = doc.createElement('span')
  item.className = 'latm-timestamp-item'
  item.setAttribute('data-latm-timestamp', 'clones')
  item.appendChild(doc.createTextNode('Clones: '))

  const pill: HTMLElement = doc.createElement(source ? 'button' : 'span')
  pill.className = 'latm-ticket-pill'
  pill.textContent = source?.ticketId ?? parseEntityPageName(sourceName)?.ticketId ?? sourceName
  if (source) {
    const label = `${source.ticketId}: ${source.title || source.originalName}`
    ;(pill as HTMLButtonElement).type = 'button'
    pill.classList.add('latm-ticket-pill-link', 'forbid-edit')
    pill.title = `Open ${label}`
    pill.setAttribute('aria-label', `Clones ${label}`)
    pill.addEventListener('mousedown', (e) => {
      e.preventDefault()
      e.stopPropagation()
    })
    pill.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      ctx.openPage(source.originalName, e.shiftKey)
    })
  } else {
    pill.title = `${sourceName} (not found)`
  }
  item.appendChild(pill)
  return item
}
