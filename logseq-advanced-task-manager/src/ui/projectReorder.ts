import type { ProjectRecord } from '../model/types'
import { asHostElement } from './dom'
import { createDragHandle, mountDropIndicator, setDraggingActive } from './dragReorder'

/**
 * Pointer drag reordering for one Projects pane layout container (F1.4): the pane body, or one
 * group body when grouped, so a drop never leaves its group. Items carry
 * `data-latm-project-ticket`; the result goes to `onReorder` (`handleProjectListReorder`).
 */

export interface ProjectReorderRequest {
  /** Dragged projects, in display order. */
  moved: ProjectRecord[]
  /** Project to drop next to; `null` = end of `siblings`. */
  targetTicketId: string | null
  position: 'before' | 'after'
  /** The container's projects, in display order. */
  siblings: readonly ProjectRecord[]
}

const ITEM_ATTR = 'data-latm-project-ticket'
const HANDLE_ATTR = 'data-latm-project-drag-handle'
const DRAG_THRESHOLD_PX = 4

export function createProjectDragHandle(doc: Document, proj: ProjectRecord): HTMLButtonElement {
  return createDragHandle(doc, {
    attr: HANDLE_ATTR,
    ticketId: proj.ticketId,
    label: proj.title,
    title: 'Drag to reorder',
    className: 'latm-proj-drag-handle',
  })
}

/** Binds drag reordering on `container`; returns a cleanup that also cancels a drag in progress. */
export function bindProjectReorder(opts: {
  doc: Document
  container: HTMLElement
  /** The container's projects, in display order. */
  projects: readonly ProjectRecord[]
  /** `rows`: before/after by vertical midpoint; `grid`: by horizontal midpoint. */
  layout: 'rows' | 'grid'
  /** Selected lower names: dragging a selected project moves every selected one here. */
  selected: ReadonlySet<string>
  onReorder: (req: ProjectReorderRequest) => void
}): () => void {
  const { doc, container, projects, layout } = opts
  const grid = layout === 'grid'
  let cancelDrag: (() => void) | null = null

  // Keep Logseq's outliner and row click-to-select out of the handle.
  const swallow = (e: Event) => {
    if (!asHostElement(e.target)?.closest(`[${HANDLE_ATTR}]`)) return
    e.preventDefault()
    e.stopPropagation()
  }

  const onPointerDown = (e: PointerEvent) => {
    const handle = e.button === 0 ? asHostElement(e.target)?.closest(`[${HANDLE_ATTR}]`) : null
    if (!handle) return
    e.preventDefault()
    e.stopPropagation()
    const ticketId = handle.getAttribute(HANDLE_ATTR)
    const dragged = projects.find((p) => p.ticketId === ticketId)
    if (dragged) startDrag(dragged, e.clientX, e.clientY)
  }

  const startDrag = (dragged: ProjectRecord, startX: number, startY: number) => {
    cancelDrag?.()
    const moved = opts.selected.has(dragged.lowerName)
      ? projects.filter((p) => opts.selected.has(p.lowerName))
      : [dragged]
    const movedIds = new Set(moved.map((p) => p.ticketId))
    let items: Array<{ el: HTMLElement; ticketId: string; rect: DOMRect }> = []
    let indicator: HTMLElement | null = null
    let drop: { targetTicketId: string; position: 'before' | 'after' } | null = null

    // Rows cannot change mid-drag (a re-render runs this binding's cleanup), so their rects
    // are read once, and again only after a scroll.
    const measure = () => {
      for (const item of items) item.rect = item.el.getBoundingClientRect()
    }

    const updateDrop = (x: number, y: number) => {
      // Rows: first item whose midpoint is below the pointer; grid: first card on the pointer's
      // line whose midpoint is right of it. Otherwise after the last item.
      let target = items[items.length - 1]
      let before = false
      for (const item of items) {
        const r = item.rect
        if (grid ? y < r.bottom && x < r.left + r.width / 2 : y < r.top + r.height / 2) {
          target = item
          before = true
          break
        }
      }
      drop = target ? { targetTicketId: target.ticketId, position: before ? 'before' : 'after' } : null
      if (!indicator || !target) return
      const r = target.rect
      if (grid) {
        indicator.style.transform = `translate3d(${before ? r.left - 4 : r.right + 4}px, ${r.top}px, 0)`
        indicator.style.height = `${r.height}px`
      } else {
        indicator.style.transform = `translate3d(${r.left}px, ${before ? r.top : r.bottom}px, 0)`
        indicator.style.width = `${r.width}px`
      }
      indicator.hidden = false
    }

    const begin = () => {
      items = Array.from(container.querySelectorAll<HTMLElement>(`[${ITEM_ATTR}]`)).map((el) => ({
        el,
        ticketId: el.getAttribute(ITEM_ATTR) ?? '',
        rect: el.getBoundingClientRect(),
      }))
      for (const item of items) {
        if (movedIds.has(item.ticketId)) item.el.classList.add('latm-proj-item-dragging')
      }
      indicator = mountDropIndicator(doc, grid)
      setDraggingActive(doc, true)
      doc.addEventListener('scroll', measure, true)
    }

    const finish = (commit: boolean) => {
      doc.removeEventListener('pointermove', onMove, true)
      doc.removeEventListener('pointerup', onUp, true)
      doc.removeEventListener('pointercancel', cancel, true)
      doc.removeEventListener('keydown', onEscape, true)
      cancelDrag = null
      if (!indicator) return
      doc.removeEventListener('scroll', measure, true)
      indicator.remove()
      for (const item of items) item.el.classList.remove('latm-proj-item-dragging')
      setDraggingActive(doc, false)
      if (commit && drop) opts.onReorder({ moved, ...drop, siblings: projects })
    }
    const cancel = () => finish(false)

    const onMove = (e: PointerEvent) => {
      if (!indicator) {
        if (Math.hypot(e.clientX - startX, e.clientY - startY) < DRAG_THRESHOLD_PX) return
        begin()
      }
      e.preventDefault()
      updateDrop(e.clientX, e.clientY)
    }
    const onUp = (e: PointerEvent) => {
      if (indicator) updateDrop(e.clientX, e.clientY)
      finish(true)
    }
    const onEscape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      cancel()
    }

    doc.addEventListener('pointermove', onMove, true)
    doc.addEventListener('pointerup', onUp, true)
    doc.addEventListener('pointercancel', cancel, true)
    doc.addEventListener('keydown', onEscape, true)
    cancelDrag = cancel
  }

  container.addEventListener('mousedown', swallow)
  container.addEventListener('click', swallow)
  container.addEventListener('pointerdown', onPointerDown)
  return () => {
    cancelDrag?.()
    container.removeEventListener('mousedown', swallow)
    container.removeEventListener('click', swallow)
    container.removeEventListener('pointerdown', onPointerDown)
  }
}
