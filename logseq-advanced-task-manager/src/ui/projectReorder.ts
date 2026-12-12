import type { ProjectRecord } from '../model/types'
import type { UiContext } from './context'
import {
  bindDragReorder,
  createDragHandle,
  type DragAdapter,
  type DragItem,
  type DragRect,
} from './dragReorder'
import { closeEntityContextMenuIn, openEntityContextMenu } from './entityContextMenu'

/**
 * Projects pane drag adapter (F1.4, on the shared F1.7 engine `bindDragReorder`): one binding
 * per layout container, the pane body or one group body, so a drop never leaves its group.
 * Items carry `data-latm-project-ticket` (keys are ticket IDs); drops go to `onReorder`
 * (`handleProjectListReorder`). Pointer: before/after by vertical midpoint (rows) or, in the
 * card grid, horizontal midpoint. Keyboard: every arrow moves the project one slot. A click on a
 * handle opens the project's context menu (U-21).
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

interface ProjectDrop {
  targetTicketId: string
  position: 'before' | 'after'
  /** Target rect (pointer drops only). */
  rect?: DragRect
}

const ITEM_ATTR = 'data-latm-project-ticket'
const HANDLE_ATTR = 'data-latm-project-drag-handle'

export function createProjectDragHandle(doc: Document, proj: ProjectRecord): HTMLButtonElement {
  return createDragHandle(doc, {
    attr: HANDLE_ATTR,
    ticketId: proj.ticketId,
    label: proj.title,
    title: 'Click for actions, drag to reorder (or Space/Enter + Arrow keys)',
    className: 'latm-proj-drag-handle',
  })
}

/** Binds drag reordering on `container`; returns a cleanup that also cancels a drag in progress. */
export function bindProjectReorder(opts: {
  ctx: UiContext
  container: HTMLElement
  /** The container's projects, in display order. */
  projects: readonly ProjectRecord[]
  /** `rows`: before/after by vertical midpoint; `grid`: by horizontal midpoint. */
  layout: 'rows' | 'grid'
  /** Selected lower names: dragging a selected project moves every selected one here. */
  selected: ReadonlySet<string>
  onReorder: (req: ProjectReorderRequest) => void
}): () => void {
  const { container, projects } = opts
  const grid = opts.layout === 'grid'
  const indexById = new Map(projects.map((p, i) => [p.ticketId, i]))
  const toItem = (el: HTMLElement | null): DragItem | null => {
    const key = el?.getAttribute(ITEM_ATTR)
    if (!el || !key || !indexById.has(key)) return null
    return { key, el, handle: el.querySelector<HTMLElement>(`[${HANDLE_ATTR}]`) }
  }

  const adapter: DragAdapter<ProjectDrop> = {
    itemFor: (target) => toItem(target.closest<HTMLElement>(`[${ITEM_ATTR}]`)),
    item: (key) => toItem(container.querySelector<HTMLElement>(`[${ITEM_ATTR}="${key.replace(/["\\]/g, '\\$&')}"]`)),
    items: () =>
      Array.from(container.querySelectorAll<HTMLElement>(`[${ITEM_ATTR}]`)).flatMap((el) => toItem(el) ?? []),
    movedKeys: (key) => {
      const dragged = projects[indexById.get(key) ?? -1]
      return dragged && opts.selected.has(dragged.lowerName)
        ? projects.filter((p) => opts.selected.has(p.lowerName)).map((p) => p.ticketId)
        : [key]
    },
    resolveDrop(x, y, ctx) {
      const { items } = ctx
      if (items.length === 0) return null
      // Rows: first item whose midpoint is below the pointer; grid: first card on the pointer's
      // line whose midpoint is right of it; otherwise after the last item. Items before the
      // hovered one never match, so the scan starts there when the pointer is over an item.
      const start = ctx.itemAt(ctx.hitElement())?.index ?? 0
      let target = items[items.length - 1]
      let before = false
      for (let i = start; i < items.length; i++) {
        const r = ctx.rect(items[i].el)
        if (grid ? y < r.bottom && x < r.left + r.width / 2 : y < r.top + r.height / 2) {
          target = items[i]
          before = true
          break
        }
      }
      return { targetTicketId: target.key, position: before ? 'before' : 'after', rect: ctx.rect(target.el) }
    },
    indicatorFor({ position, rect: r }) {
      if (!r) return {}
      const before = position === 'before'
      return grid
        ? { line: { x: before ? r.left - 4 : r.right + 4, y: r.top, length: r.height, vertical: true } }
        : { line: { x: r.left, y: before ? r.top : r.bottom, length: r.width } }
    },
    keyboardStep(key, dir) {
      const idx = indexById.get(key)
      if (idx === undefined) return null
      const back = dir === 'up' || dir === 'left'
      const next = projects[back ? idx - 1 : idx + 1]
      if (!next) {
        return { message: `${key} is at the ${back ? 'top' : 'bottom'} of the list.` }
      }
      return {
        drop: { targetTicketId: next.ticketId, position: back ? 'before' : 'after' },
        message: `Moved ${key} to position ${(back ? idx - 1 : idx + 1) + 1} of ${projects.length}.`,
      }
    },
    commit(drop, movedKeys) {
      const movedSet = new Set(movedKeys)
      opts.onReorder({
        moved: projects.filter((p) => movedSet.has(p.ticketId)),
        targetTicketId: drop.targetTicketId,
        position: drop.position,
        siblings: projects,
      })
    },
    describe: (key) => ({ id: key, title: projects[indexById.get(key) ?? -1]?.title ?? '' }),
  }

  const binding = bindDragReorder(container, adapter, {
    scope: 'project',
    keyboardHelp: 'Use the arrow keys to move, Space or Enter to drop, Escape to cancel.',
    ghostStripAttrs: ['id', ITEM_ATTR, HANDLE_ATTR, 'data-latm-project-select'],
    onHandleClick: (key, handle) => {
      const project = projects[indexById.get(key) ?? -1]
      if (project) openEntityContextMenu(opts.ctx, project, handle)
    },
  })
  return () => {
    closeEntityContextMenuIn(container)
    binding.destroy()
  }
}
