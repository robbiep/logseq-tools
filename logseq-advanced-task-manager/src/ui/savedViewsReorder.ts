import { planSavedViewDrop, type SavedViewDrop } from '../model/views'
import { bindDragReorder, type DragAdapter, type DragItem, type DropIndicator } from './dragReorder'

/**
 * Saved views drag adapter (T-21299, on the shared engine `bindDragReorder`), used by the view
 * tabs (`axis: 'x'`) and the rows of the "N more..." picker (`axis: 'y'`). Items have no handle:
 * the whole tab or row is dragged, so there is no keyboard grab.
 */

interface IndicatedDrop extends SavedViewDrop {
  indicator: DropIndicator
}

export interface SavedViewsReorderOptions {
  container: HTMLElement
  /** Attribute holding the view ID on each draggable element. */
  itemAttr: string
  axis: 'x' | 'y'
  /** Every view's ID in saved order, including views `container` does not show. */
  viewIds: () => string[]
  onReorder: (movedId: string, drop: SavedViewDrop) => void
  /** A press became a drag. Closes the view's own menu, which a press on its anchor leaves open. */
  onDragStart: () => void
  /** Presses on elements matching this never start a drag. */
  ignoreSelector?: string
  /** Set when `container` is inside a popover, so the ghost and drop line show above it. */
  inPopover?: boolean
}

/** Half the gap between tabs, so the drop line sits between two of them. */
const TAB_LINE_OFFSET_PX = 6

/** Binds drag reordering on `container`; returns a cleanup that also cancels a drag in progress. */
export function bindSavedViewsReorder(opts: SavedViewsReorderOptions): () => void {
  const { container, itemAttr } = opts
  const horizontal = opts.axis === 'x'
  let movedId: string | null = null
  /** The latest press became a drag, so the click it may end with must not reach the view. */
  let dragged = false

  const toItem = (el: HTMLElement | null): DragItem | null => {
    const key = el?.getAttribute(itemAttr)
    return el && key ? { key, el, handle: null } : null
  }
  const itemEls = () => Array.from(container.querySelectorAll<HTMLElement>(`[${itemAttr}]`))

  const adapter: DragAdapter<IndicatedDrop> = {
    itemFor: (target) => toItem(target.closest<HTMLElement>(`[${itemAttr}]`)),
    item: (key) => toItem(itemEls().find((el) => el.getAttribute(itemAttr) === key) ?? null),
    items: () => itemEls().flatMap((el) => toItem(el) ?? []),
    movedKeys: (key) => [key],
    onDragStart(key) {
      movedId = key
      dragged = true
      opts.onDragStart()
    },
    onDragEnd() {
      movedId = null
    },
    resolveDrop(x, y, ctx) {
      const { items } = ctx
      if (movedId === null || items.length === 0) return null
      const hovered = items.find(({ el }) => {
        const r = ctx.rect(el)
        return horizontal ? x < r.left + r.width / 2 : y < r.top + r.height / 2
      })
      const drop = planSavedViewDrop(
        opts.viewIds(),
        items.map((i) => i.key),
        movedId,
        (hovered ?? items[items.length - 1]).key,
        hovered ? 'before' : 'after'
      )
      const target = drop && items.find((i) => i.key === drop.targetId)
      if (!drop || !target) return null
      const r = ctx.rect(target.el)
      const before = drop.position === 'before'
      const line = horizontal
        ? {
            x: before ? r.left - TAB_LINE_OFFSET_PX : r.right + TAB_LINE_OFFSET_PX,
            y: r.top,
            length: r.height,
            vertical: true,
          }
        : { x: r.left, y: before ? r.top : r.bottom, length: r.width }
      return { ...drop, indicator: { line } }
    },
    indicatorFor: (drop) => drop.indicator,
    keyboardStep: () => null,
    commit({ targetId, position }, [key]) {
      opts.onReorder(key, { targetId, position })
    },
    describe: (key) => ({ id: key, title: '' }),
  }

  // The engine swallows the click after a drop; this also covers a drag canceled with Escape,
  // whose click only comes once the button is released.
  const onPress = () => {
    dragged = false
  }
  const onClick = (e: MouseEvent) => {
    if (!dragged) return
    dragged = false
    e.preventDefault()
    e.stopPropagation()
  }
  container.addEventListener('pointerdown', onPress, true)
  container.addEventListener('keydown', onPress, true)
  container.addEventListener('click', onClick, true)

  const binding = bindDragReorder(container, adapter, {
    scope: 'saved-view',
    keyboardHelp: '',
    itemDragIgnoreSelector: opts.ignoreSelector ?? 'input',
    ghostStripAttrs: ['id', itemAttr],
    // The tab bar only moves sideways: don't scroll the page when it is near the top edge.
    autoScroll: !horizontal,
    abovePopovers: opts.inPopover,
  })
  return () => {
    container.removeEventListener('pointerdown', onPress, true)
    container.removeEventListener('keydown', onPress, true)
    container.removeEventListener('click', onClick, true)
    binding.destroy()
  }
}
