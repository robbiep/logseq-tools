import type { LegacyTodoItem } from '../model/types'
import type { UiContext } from './context'
import { createUiIcon } from './icons'
import { openPromoteModalForLegacyItem } from './modals'
import { stopEvents } from './popoverPosition'

let activeDrawerClose: (() => void) | null = null

export function closeActiveLegacyDrawer(): void {
  if (activeDrawerClose) {
    activeDrawerClose()
    activeDrawerClose = null
  }
}

export async function openLegacyDrawer(
  ctx: UiContext,
  onCountUpdated?: (count: number) => void
): Promise<void> {
  closeActiveLegacyDrawer()
  const { doc, todoSync } = ctx

  const backdrop = doc.createElement('div')
  backdrop.className = 'latm-drawer-backdrop forbid-edit'
  backdrop.setAttribute('data-latm-mount', 'legacy-drawer')
  stopEvents(backdrop, ['mousedown', 'mouseup', 'click'])

  const drawer = doc.createElement('div')
  drawer.className = 'latm-drawer forbid-edit'
  drawer.setAttribute('role', 'dialog')
  drawer.setAttribute('aria-label', 'Legacy TODOs')
  stopEvents(drawer, ['mousedown', 'mouseup', 'click', 'keydown', 'keyup'])

  const header = doc.createElement('div')
  header.className = 'latm-drawer-header'

  const title = doc.createElement('h2')
  title.style.cssText = 'margin:0;font-size:16px;font-weight:700;'
  title.textContent = 'Legacy TODOs Triage'

  const hdrActions = doc.createElement('div')
  hdrActions.style.cssText = 'display:flex;align-items:center;gap:6px;'

  const refreshBtn = doc.createElement('button')
  refreshBtn.type = 'button'
  refreshBtn.className = 'latm-btn forbid-edit'
  refreshBtn.textContent = 'Refresh'

  const closeBtn = doc.createElement('button')
  closeBtn.type = 'button'
  closeBtn.className = 'latm-icon-btn forbid-edit'
  closeBtn.setAttribute('aria-label', 'Close drawer')
  closeBtn.appendChild(createUiIcon(doc, 'close', 15))

  hdrActions.append(refreshBtn, closeBtn)
  header.append(title, hdrActions)

  const body = doc.createElement('div')
  body.className = 'latm-drawer-body'
  body.textContent = 'Scanning graph for open legacy TODO blocks...'

  drawer.append(header, body)
  backdrop.appendChild(drawer)

  let closed = false
  const onEsc = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      close()
    }
  }
  const close = () => {
    if (closed) return
    closed = true
    doc.removeEventListener('keydown', onEsc, true)
    backdrop.remove()
    if (activeDrawerClose === close) activeDrawerClose = null
  }

  closeBtn.addEventListener('click', close)
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close()
  })
  doc.addEventListener('keydown', onEsc, true)

  doc.body.appendChild(backdrop)
  activeDrawerClose = close

  const renderItems = (items: LegacyTodoItem[]) => {
    body.textContent = ''
    onCountUpdated?.(items.length)

    if (items.length === 0) {
      const empty = doc.createElement('div')
      empty.className = 'latm-empty-group-msg'
      empty.textContent = 'No unpromoted open legacy TODO/DOING/LATER/NOW/WAITING blocks found.'
      body.appendChild(empty)
      return
    }

    for (const item of items) {
      const card = doc.createElement('div')
      card.className = 'latm-legacy-item'

      const topRow = doc.createElement('div')
      topRow.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;'

      const pageSpan = doc.createElement('span')
      pageSpan.style.cssText = 'font-size:11.5px;font-weight:600;color:var(--ls-secondary-text-color,#64748b);'
      pageSpan.textContent = item.pageOriginalName

      const markerBadge = doc.createElement('span')
      markerBadge.className = 'latm-progress-pill'
      markerBadge.textContent = item.marker

      topRow.append(pageSpan, markerBadge)

      const contentEl = doc.createElement('div')
      contentEl.style.cssText = 'font-size:13px;line-height:1.45;margin-bottom:8px;white-space:pre-wrap;word-break:break-word;'
      contentEl.textContent = item.content

      const btnRow = doc.createElement('div')
      btnRow.style.cssText = 'display:flex;gap:6px;justify-content:flex-end;'

      const openBtn = doc.createElement('button')
      openBtn.type = 'button'
      openBtn.className = 'latm-btn forbid-edit'
      openBtn.appendChild(createUiIcon(doc, 'externalLink', 12))
      const openLbl = doc.createElement('span')
      openLbl.textContent = 'Open'
      openBtn.appendChild(openLbl)
      openBtn.addEventListener('click', (e) => {
        e.preventDefault()
        e.stopPropagation()
        if (e.shiftKey) {
          logseq.Editor.openInRightSidebar(item.uuid)
        } else {
          logseq.Editor.scrollToBlockInPage(item.pageOriginalName, item.uuid)
          close()
        }
      })

      const promoteBtn = doc.createElement('button')
      promoteBtn.type = 'button'
      promoteBtn.className = 'latm-btn latm-btn-primary forbid-edit'
      promoteBtn.textContent = 'Promote...'
      promoteBtn.addEventListener('click', (e) => {
        e.preventDefault()
        e.stopPropagation()
        openPromoteModalForLegacyItem(ctx, item, () => {
          void load()
        })
      })

      btnRow.append(openBtn, promoteBtn)
      card.append(topRow, contentEl, btnRow)
      body.appendChild(card)
    }
  }

  const load = async () => {
    const items = await todoSync.queryLegacyTodos()
    if (!closed) renderItems(items)
  }

  refreshBtn.addEventListener('click', () => void load())
  await load()
}
