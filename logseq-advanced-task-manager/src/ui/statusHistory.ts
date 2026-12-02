import { formatShortTimestampDisplay } from '../model/dates'
import type { StatusTransition } from '../model/statusHistory'
import type { EntityRecord } from '../model/types'
import { resolveStatusDefinition } from '../model/workflows'
import type { UiContext } from './context'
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
  const entries: ReadonlyArray<StatusTransition> = ctx.store.statusHistory.get(entity.ticketId)
  // History is loaded lazily when the page opens; until then show a loading state rather than a
  // misleading "0" / "No transitions recorded yet.".
  const loading = entries.length === 0 && !ctx.store.statusHistory.hasLoaded(entity.ticketId)
  container.textContent = ''

  // Mirror Logseq's own Linked References DOM (`.references > .content.pt-6 >
  // .flex.flex-col > .content > .foldable-title > a.block-control > .rotating-arrow`
  // + `h2.font-medium`) so the section inherits host typography, spacing and the
  // rotating fold arrow. The inner `.content` block matters: Logseq styles
  // `.foldable-title { margin: 0 auto }`, which centers it inside a bare flex column.
  const card = doc.createElement('div')
  card.className = 'latm-status-history-card content pt-6'
  const column = doc.createElement('div')
  column.className = 'flex flex-col'

  const header = doc.createElement('div')
  header.className = 'latm-status-history-header flex-1 flex-row foldable-title cursor'
  header.setAttribute('role', 'button')
  header.setAttribute('aria-expanded', String(!state.collapsed))
  const headerRow = doc.createElement('div')
  headerRow.className = 'flex flex-row items-center'

  const control = doc.createElement('a')
  control.className = 'block-control opacity-50 hover:opacity-100 mr-2'
  control.style.width = '14px'
  control.style.height = '16px'
  control.style.marginLeft = '-30px'
  const controlShow = doc.createElement('span')
  controlShow.className = 'control-show cursor-pointer'
  const arrow = doc.createElement('span')
  arrow.className = `rotating-arrow ${state.collapsed ? 'collapsed' : 'not-collapsed'}`
  const svgNs = 'http://www.w3.org/2000/svg'
  const svg = doc.createElementNS(svgNs, 'svg')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('version', '1.1')
  svg.setAttribute('viewBox', '0 0 192 512')
  svg.setAttribute('fill', 'currentColor')
  svg.setAttribute('display', 'inline-block')
  svg.setAttribute('class', 'h-4 w-4')
  svg.setAttribute('style', 'margin-left: 2px;')
  const path = doc.createElementNS(svgNs, 'path')
  path.setAttribute(
    'd',
    'M0 384.662V127.338c0-17.818 21.543-26.741 34.142-14.142l128.662 128.662c7.81 7.81 7.81 20.474 0 28.284L34.142 398.804C21.543 411.404 0 402.48 0 384.662z'
  )
  path.setAttribute('fill-rule', 'evenodd')
  svg.appendChild(path)
  arrow.appendChild(svg)
  controlShow.appendChild(arrow)
  control.appendChild(controlShow)
  headerRow.appendChild(control)

  const titleWrap = doc.createElement('div')
  titleWrap.className = 'flex flex-row flex-1 justify-between items-center'
  const title = doc.createElement('h2')
  title.className = 'font-medium'
  title.textContent = 'Status Change History'
  const count = doc.createElement('span')
  count.className = 'latm-progress-pill latm-status-history-count latm-tabular-nums'
  count.textContent = loading ? '…' : String(entries.length)
  if (loading) count.setAttribute('aria-label', 'Loading')
  title.appendChild(count)
  titleWrap.appendChild(title)
  headerRow.appendChild(titleWrap)
  header.appendChild(headerRow)

  header.addEventListener('mousedown', (e) => {
    e.preventDefault()
    e.stopPropagation()
  })
  header.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    state.collapsed = !state.collapsed
    renderStatusHistorySection(container, ctx, entity, state)
  })
  const headerWrap = doc.createElement('div')
  headerWrap.className = 'content'
  headerWrap.appendChild(header)
  column.appendChild(headerWrap)
  card.appendChild(column)

  if (!state.collapsed) {
    const list = doc.createElement('div')
    list.className = 'latm-status-history-list'
    if (loading) {
      const pending = doc.createElement('div')
      pending.className = 'latm-status-history-empty latm-status-history-loading'
      pending.textContent = 'Loading status history…'
      list.appendChild(pending)
    } else if (entries.length === 0) {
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
}
