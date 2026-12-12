import { parseEntityPageName } from '../model/naming'
import type { EntityRecord } from '../model/types'
import type { UiContext } from './context'

/**
 * The `Clones: [T-1]` item of a Task/Project header's `.latm-timestamps-row` (U-19), placed
 * after `Status changed:`; `null` when the entity has no `clones::` source.
 *
 * The pill shows only the source's ticket ID (never its title, which is in the tooltip). The
 * source is resolved through `store.getLiveEntity`, so a link written before a rename still
 * finds the renamed page. A resolved source renders a `<button>` that opens it (`Shift+Click`
 * opens it in the sidebar, like the breadcrumbs); a source that no longer exists renders a
 * plain, non-clickable pill with the ticket ID parsed from the stored name, because routing to
 * a missing page would make Logseq create it again.
 */
export function createClonesTimestampItem(ctx: UiContext, entity: EntityRecord): HTMLElement | null {
  const sourceName = entity.clones?.trim()
  if (!sourceName) return null
  const doc = ctx.doc
  const source = ctx.store.getLiveEntity(sourceName)
  const ticketId = source?.ticketId ?? parseEntityPageName(sourceName)?.ticketId ?? sourceName

  const item = doc.createElement('span')
  item.className = 'latm-timestamp-item'
  item.setAttribute('data-latm-timestamp', 'clones')
  item.appendChild(doc.createTextNode('Clones: '))

  let pill: HTMLElement
  if (source) {
    const btn = doc.createElement('button')
    btn.type = 'button'
    btn.className = 'latm-ticket-pill latm-ticket-pill-link forbid-edit'
    btn.title = `Open ${source.ticketId}: ${source.title || source.originalName}`
    btn.setAttribute('aria-label', `Clones ${source.ticketId}: ${source.title || source.originalName}`)
    btn.addEventListener('mousedown', (e) => {
      e.preventDefault()
      e.stopPropagation()
    })
    btn.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      ctx.openPage(source.originalName, e.shiftKey)
    })
    pill = btn
  } else {
    pill = doc.createElement('span')
    pill.className = 'latm-ticket-pill'
    pill.title = `${sourceName} (not found)`
  }
  pill.setAttribute('data-latm-clones-source', ticketId)
  pill.textContent = ticketId
  item.appendChild(pill)
  return item
}
