import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  bindDragReorder,
  clearKeyboardGrab,
  createDragHandle,
  DRAG_THRESHOLD_PX,
  flushPendingKeyboardGrabFocus,
  type DragAdapter,
  type DragItem,
  type DragReorderBinding,
  type DragReorderOptions,
  type DropIndicator,
} from '../ui/dragReorder'

/** F1.7: the shared drag engine against a fake adapter (stacked rows of ROW_H px). */

const ROW_H = 30

interface FakeDrop {
  index: number
  indicator?: DropIndicator
}

function pointer(type: string, x: number, y: number, pointerId?: number): Event {
  const Ctor = (globalThis as { PointerEvent?: typeof MouseEvent }).PointerEvent ?? MouseEvent
  const ev = new Ctor(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 })
  if (pointerId !== undefined) Object.defineProperty(ev, 'pointerId', { value: pointerId })
  return ev
}

const key = (target: EventTarget, k: string) =>
  target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }))

describe('bindDragReorder', () => {
  let container: HTMLElement
  let keys: string[]
  let selected: Set<string>
  let binding: DragReorderBinding | null
  let commits: Array<{ drop: FakeDrop; moved: readonly string[] }>
  let stepFn: DragAdapter<FakeDrop>['keyboardStep']
  let indicatorFn: (drop: FakeDrop) => DropIndicator

  const itemEl = (k: string) => container.querySelector<HTMLElement>(`[data-item="${k}"]`)!
  const handleOf = (k: string) => itemEl(k).querySelector<HTMLElement>('.latm-drag-handle')!
  const toItem = (el: HTMLElement | null): DragItem | null =>
    el ? { key: el.getAttribute('data-item')!, el, handle: el.querySelector<HTMLElement>('.latm-drag-handle') } : null

  /** Renders `keys` as rows (clearing the container) and binds a fresh engine. */
  const render = (opts: Partial<DragReorderOptions> = {}, target = container) => {
    binding?.destroy()
    target.textContent = ''
    for (const k of keys) {
      const row = document.createElement('div')
      row.setAttribute('data-item', k)
      row.id = `row-${k}`
      row.appendChild(createDragHandle(document, { attr: 'data-handle', ticketId: k, label: `Item ${k}`, title: 'Drag' }))
      const btn = document.createElement('button')
      btn.className = 'inner-btn'
      row.appendChild(btn)
      target.appendChild(row)
    }
    const adapter: DragAdapter<FakeDrop> = {
      itemFor: (t) => toItem(t.closest<HTMLElement>('[data-item]')),
      item: (k) => toItem(target.querySelector<HTMLElement>(`[data-item="${k}"]`)),
      items: () => Array.from(target.querySelectorAll<HTMLElement>('[data-item]')).map((el) => toItem(el)!),
      movedKeys: (k) => (selected.has(k) ? keys.filter((x) => selected.has(x)) : [k]),
      resolveDrop: (_x, y, ctx) => {
        const index = Math.max(0, Math.min(ctx.items.length, Math.round(y / ROW_H)))
        return { index }
      },
      indicatorFor: (drop) => indicatorFn(drop),
      keyboardStep: (k, dir) => stepFn(k, dir),
      commit: (drop, moved) => commits.push({ drop, moved }),
      describe: (k) => ({ id: k, title: `Item ${k}` }),
    }
    binding = bindDragReorder(target, adapter, { scope: 'fake', keyboardHelp: 'Help.', ...opts })
    return binding
  }

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    keys = ['A', 'B', 'C', 'D']
    selected = new Set()
    binding = null
    commits = []
    indicatorFn = (drop) => ({ line: { x: 0, y: drop.index * ROW_H, length: 200 } })
    stepFn = (k, dir) => {
      const i = keys.indexOf(k)
      const j = dir === 'up' || dir === 'left' ? i - 1 : i + 1
      if (j < 0 || j >= keys.length) return { message: `${k} at edge.` }
      return { drop: { index: j }, message: `Moved ${k} to ${j + 1}.` }
    }
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const i = Array.from(this.parentElement?.children ?? []).indexOf(this)
      const top = i * ROW_H
      return { left: 0, top, width: 200, height: ROW_H, right: 200, bottom: top + ROW_H, x: 0, y: top, toJSON: () => ({}) }
    })
  })

  afterEach(() => {
    binding?.destroy()
    binding = null
    clearKeyboardGrab(document, 'fake')
    vi.useRealTimers()
    vi.restoreAllMocks()
    document.body.innerHTML = ''
    document.documentElement.className = ''
  })

  const overlay = () => document.querySelector<HTMLElement>('[data-latm-mount="drag-overlay"]')
  const indicator = () => document.querySelector<HTMLElement>('[data-latm-mount="drag-drop-indicator"]')
  const liveText = () => container.querySelector('[aria-live]')?.textContent ?? ''

  it('starts a drag only past the threshold, then lifts a ghost and marks the source', () => {
    render()
    handleOf('A').dispatchEvent(pointer('pointerdown', 10, 10, 1))
    document.dispatchEvent(pointer('pointermove', 10, 10 + DRAG_THRESHOLD_PX - 1, 1))
    expect(overlay()).toBeNull()
    expect(binding!.isActive()).toBe(true)
    expect(document.documentElement.classList.contains('latm-dragging-active')).toBe(false)

    document.dispatchEvent(pointer('pointermove', 10, 70, 1))
    expect(overlay()).toBeTruthy()
    expect(overlay()!.style.translate).toBe('0px 60px')
    expect(itemEl('A').classList.contains('latm-drag-source')).toBe(true)
    expect(document.documentElement.classList.contains('latm-dragging-active')).toBe(true)
    expect(indicator()!.hidden).toBe(false)
    expect(indicator()!.style.transform).toBe('translate3d(0px, 60px, 0)')
    expect(container.getAttribute('data-drop')).toBe('true')

    document.dispatchEvent(pointer('pointerup', 10, 70, 1))
    expect(commits).toEqual([{ drop: { index: 2 }, moved: ['A'] }])
    expect(overlay()).toBeNull()
    expect(indicator()).toBeNull()
    expect(container.hasAttribute('data-drop')).toBe(false)
    expect(itemEl('A').classList.contains('latm-drag-source')).toBe(false)
    expect(binding!.isActive()).toBe(false)
  })

  it('treats a press without movement as a click: no drag, no commit', () => {
    render()
    handleOf('B').dispatchEvent(pointer('pointerdown', 10, 40))
    document.dispatchEvent(pointer('pointerup', 10, 40))
    expect(commits).toEqual([])
    expect(binding!.isActive()).toBe(false)
  })

  it('moves every selected item, clones at most 5 ghosts, and strips ghost attributes', () => {
    keys = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']
    selected = new Set(['A', 'C', 'D', 'E', 'F', 'G', 'H'])
    render({ ghostStripAttrs: ['id', 'data-item', 'data-handle'] })
    handleOf('C').dispatchEvent(pointer('pointerdown', 10, 70))
    document.dispatchEvent(pointer('pointermove', 10, 200))
    const ghosts = overlay()!.querySelectorAll('.latm-drag-ghost')
    expect(ghosts).toHaveLength(5)
    expect(overlay()!.querySelector('.latm-drag-ghost-more')?.textContent).toBe('+2 more')
    expect(overlay()!.querySelector('[id], [data-item], [data-handle]')).toBeNull()
    expect(itemEl('B').classList.contains('latm-drag-source')).toBe(false)
    document.dispatchEvent(pointer('pointerup', 10, 200))
    expect(commits[0].moved).toEqual(['A', 'C', 'D', 'E', 'F', 'G', 'H'])
  })

  it('applies inside, group and vertical-line feedback only while resolved', () => {
    const group = document.createElement('div')
    document.body.appendChild(group)
    render()
    indicatorFn = (drop) =>
      drop.index === 1
        ? { inside: itemEl('B'), group }
        : { line: { x: 5, y: 7, length: 30, vertical: true } }
    handleOf('D').dispatchEvent(pointer('pointerdown', 10, 100))
    document.dispatchEvent(pointer('pointermove', 10, 30))
    expect(itemEl('B').classList.contains('latm-drop-inside')).toBe(true)
    expect(group.classList.contains('latm-group-drop-active')).toBe(true)
    expect(indicator()!.hidden).toBe(true)

    // Without rAF coalescing in the way: each move resolves (jsdom may provide rAF).
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 0)
    document.dispatchEvent(pointer('pointermove', 10, 0))
    document.dispatchEvent(pointer('pointerup', 10, 0))
    // The up event flushed the latest position: vertical line, inside/group cleared.
    expect(itemEl('B').classList.contains('latm-drop-inside')).toBe(false)
    expect(group.classList.contains('latm-group-drop-active')).toBe(false)
    expect(commits).toEqual([{ drop: { index: 0 }, moved: ['D'] }])
  })

  it('cancels on Escape and pointercancel with a snap-back and announcement, never committing', () => {
    vi.useFakeTimers()
    render()
    handleOf('A').dispatchEvent(pointer('pointerdown', 10, 10))
    document.dispatchEvent(pointer('pointermove', 10, 80))
    const ghost = overlay()!
    const animate = vi.fn(() => ({ onfinish: null, oncancel: null }))
    ghost.animate = animate as unknown as HTMLElement['animate']
    key(document, 'Escape')
    expect(animate).toHaveBeenCalledWith(
      [{ translate: '0px 70px' }, { translate: '0px 0px' }],
      expect.objectContaining({ duration: 150 })
    )
    expect(itemEl('A').classList.contains('latm-drag-source')).toBe(false)
    expect(binding!.isActive()).toBe(false)
    vi.advanceTimersByTime(50)
    expect(liveText()).toBe('Reorder canceled.')

    handleOf('B').dispatchEvent(pointer('pointerdown', 10, 40))
    document.dispatchEvent(pointer('pointermove', 10, 90))
    document.dispatchEvent(pointer('pointercancel', 10, 90))
    expect(overlay()).toBeNull() // no animate() in jsdom: removed at once
    document.dispatchEvent(pointer('pointerup', 10, 90))
    expect(commits).toEqual([])
  })

  it('ignores other pointers and a second press while a drag is active', () => {
    render()
    handleOf('A').dispatchEvent(pointer('pointerdown', 10, 10, 1))
    handleOf('B').dispatchEvent(pointer('pointerdown', 10, 40, 2))
    document.dispatchEvent(pointer('pointermove', 10, 80, 2))
    expect(overlay()).toBeNull()
    document.dispatchEvent(pointer('pointermove', 10, 80, 1))
    document.dispatchEvent(pointer('pointerup', 10, 80, 2))
    expect(commits).toEqual([])
    document.dispatchEvent(pointer('pointerup', 10, 80, 1))
    expect(commits).toEqual([{ drop: { index: 3 }, moved: ['A'] }])
  })

  it('starts body drags only when enabled, never from ignored descendants', () => {
    render()
    itemEl('A').dispatchEvent(pointer('pointerdown', 50, 10))
    expect(binding!.isActive()).toBe(false)

    render({ itemDragIgnoreSelector: '.inner-btn' })
    itemEl('A').querySelector('.inner-btn')!.dispatchEvent(pointer('pointerdown', 50, 10))
    expect(binding!.isActive()).toBe(false)
    itemEl('A').dispatchEvent(pointer('pointerdown', 50, 10))
    expect(binding!.isActive()).toBe(true)
    document.dispatchEvent(pointer('pointermove', 50, 70))
    document.dispatchEvent(pointer('pointerup', 50, 70))
    expect(commits).toHaveLength(1)
  })

  it('swallows mousedown and click on handles only', () => {
    render()
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    handleOf('A').dispatchEvent(down)
    expect(down.defaultPrevented).toBe(true)
    const inner = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    itemEl('A').querySelector('.inner-btn')!.dispatchEvent(inner)
    expect(inner.defaultPrevented).toBe(false)
  })

  it('cleans up a drag in progress on destroy (re-render), keeping the document clean', () => {
    render()
    handleOf('A').dispatchEvent(pointer('pointerdown', 10, 10))
    document.dispatchEvent(pointer('pointermove', 10, 80))
    expect(overlay()).toBeTruthy()
    render() // destroys the old binding first
    expect(overlay()).toBeNull()
    expect(indicator()).toBeNull()
    expect(document.documentElement.classList.contains('latm-dragging-active')).toBe(false)
    document.dispatchEvent(pointer('pointerup', 10, 80))
    expect(commits).toEqual([])
    expect(container.querySelectorAll('[aria-live]')).toHaveLength(1)
  })

  it('keyboard grab: Space picks up, arrows commit and refocus after the re-render, Space drops', () => {
    vi.useFakeTimers()
    render()
    // Every commit re-renders in the new order, like a store notify.
    const rerender = () => render()
    stepFn = (k, dir) => {
      const i = keys.indexOf(k)
      const j = dir === 'down' ? i + 1 : dir === 'up' ? i - 1 : -1
      if (dir === 'left' || dir === 'right') return null
      if (j < 0 || j >= keys.length) return { message: `${k} at edge.` }
      return { drop: { index: j }, message: `Moved ${k} to ${j + 1}.` }
    }
    const origCommit = commits.push.bind(commits)
    commits.push = (...entries) => {
      const n = origCommit(...entries)
      const [{ drop, moved }] = entries
      keys = keys.filter((x) => x !== moved[0])
      keys.splice(drop.index, 0, moved[0])
      rerender()
      return n
    }

    handleOf('B').focus()
    key(handleOf('B'), ' ')
    expect(handleOf('B').getAttribute('aria-pressed')).toBe('true')
    expect(itemEl('B').classList.contains('latm-drag-kbd-grabbed')).toBe(true)
    vi.advanceTimersByTime(50)
    expect(liveText()).toBe('Picked up B Item B. Help.')

    // Left/Right are not handled by this adapter: left alone.
    expect(key(handleOf('B'), 'ArrowLeft')).toBe(true)

    key(handleOf('B'), 'ArrowDown')
    expect(keys).toEqual(['A', 'C', 'B', 'D'])
    expect(document.activeElement).toBe(handleOf('B'))
    expect(handleOf('B').getAttribute('aria-pressed')).toBe('true')
    vi.advanceTimersByTime(50)
    expect(liveText()).toBe('Moved B to 3.')

    key(handleOf('B'), 'ArrowDown')
    key(handleOf('B'), 'ArrowDown')
    vi.advanceTimersByTime(50)
    expect(liveText()).toBe('B at edge.')
    expect(keys).toEqual(['A', 'C', 'D', 'B'])

    key(handleOf('B'), 'Enter')
    expect(handleOf('B').getAttribute('aria-pressed')).toBe('false')
    vi.advanceTimersByTime(50)
    expect(liveText()).toBe('Dropped B Item B.')
    // Not grabbed: arrows do nothing.
    key(handleOf('B'), 'ArrowUp')
    expect(keys).toEqual(['A', 'C', 'D', 'B'])
  })

  it('keyboard grab: Escape and focus loss release it without committing', () => {
    vi.useFakeTimers()
    render()
    handleOf('A').focus()
    key(handleOf('A'), ' ')
    key(handleOf('A'), 'Escape')
    expect(handleOf('A').getAttribute('aria-pressed')).toBe('false')
    vi.advanceTimersByTime(50)
    expect(liveText()).toBe('Reorder canceled for A.')

    key(handleOf('A'), ' ')
    handleOf('C').focus() // focusout from A's handle
    expect(handleOf('A').getAttribute('aria-pressed')).toBe('false')
    expect(itemEl('A').classList.contains('latm-drag-kbd-grabbed')).toBe(false)
    expect(commits).toEqual([])
  })

  it('keeps a grab across in-place row swaps run through preservingGrab', () => {
    render()
    handleOf('A').focus()
    key(handleOf('A'), ' ')
    const oldRow = itemEl('A')
    const clone = oldRow.cloneNode(true) as HTMLElement
    binding!.preservingGrab(() => oldRow.replaceWith(clone))
    const swapped = toItem(clone)!
    binding!.refreshItems([swapped])
    expect(swapped.handle!.getAttribute('aria-pressed')).toBe('true')
    swapped.handle!.focus()
    key(swapped.handle!, 'ArrowDown')
    expect(commits).toEqual([{ drop: { index: 1 }, moved: ['A'] }])
  })

  it('refocuses a detached re-render once flushPendingKeyboardGrabFocus runs on the attached root', () => {
    render()
    handleOf('A').focus()
    key(handleOf('A'), ' ')
    const detached = document.createElement('div')
    const origPush = commits.push.bind(commits)
    commits.push = (...entries) => {
      const n = origPush(...entries)
      keys = ['B', 'A', 'C', 'D']
      container.remove()
      render({}, detached)
      return n
    }
    key(handleOf('A'), 'ArrowDown')
    const moved = detached.querySelector<HTMLElement>('[data-item="A"] .latm-drag-handle')!
    expect(document.activeElement).not.toBe(moved)
    flushPendingKeyboardGrabFocus(detached) // still detached: no-op
    document.body.appendChild(detached)
    flushPendingKeyboardGrabFocus(detached)
    expect(document.activeElement).toBe(moved)
    expect(moved.getAttribute('aria-pressed')).toBe('true')
  })

  it('refocuses a focused grab on a later re-render, but not once the view was closed', async () => {
    render()
    handleOf('A').focus()
    key(handleOf('A'), ' ')
    // A store change re-renders without a new key press (e.g. an async write landing).
    render()
    expect(document.activeElement).toBe(handleOf('A'))

    // Closed: no re-render follows, so a view opened later must not take focus.
    binding!.destroy()
    binding = null
    container.textContent = ''
    await Promise.resolve()
    render()
    expect(document.activeElement).not.toBe(handleOf('A'))
  })

  it('ends the grab when the commit opens a modal (e.g. the remove-sort prompt)', () => {
    render()
    handleOf('A').focus()
    key(handleOf('A'), ' ')
    const origPush = commits.push.bind(commits)
    commits.push = (...entries) => {
      const modal = document.createElement('div')
      modal.setAttribute('data-latm-modal', 'remove-sort')
      document.body.appendChild(modal)
      return origPush(...entries)
    }
    key(handleOf('A'), 'ArrowDown')
    expect(handleOf('A').getAttribute('aria-pressed')).toBe('false')
    render()
    expect(handleOf('A').getAttribute('aria-pressed')).toBe('false')
  })

  it('scopes keyboard grabs: another scope never restores or clears them', () => {
    render()
    handleOf('B').focus()
    key(handleOf('B'), ' ')
    const other = document.createElement('div')
    document.body.appendChild(other)
    const otherBinding = bindDragReorder(
      other,
      {
        itemFor: () => null,
        item: () => null,
        items: () => [],
        movedKeys: (k) => [k],
        resolveDrop: () => null,
        indicatorFor: () => ({}),
        keyboardStep: () => null,
        commit: () => undefined,
        describe: (k) => ({ id: k, title: '' }),
      },
      { scope: 'other', keyboardHelp: '' }
    )
    otherBinding.destroy()
    render()
    expect(handleOf('B').getAttribute('aria-pressed')).toBe('true')
  })

  describe('handle clicks (U-21)', () => {
    const click = (k: string) =>
      handleOf(k).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))

    it('reports a press released within the drag threshold', () => {
      const onHandleClick = vi.fn()
      render({ onHandleClick })
      const handle = handleOf('B')
      handle.dispatchEvent(pointer('pointerdown', 5, 35))
      document.dispatchEvent(pointer('pointermove', 5 + DRAG_THRESHOLD_PX - 1, 35))
      document.dispatchEvent(pointer('pointerup', 5 + DRAG_THRESHOLD_PX - 1, 35))
      click('B')
      expect(onHandleClick.mock.calls).toEqual([['B', handle]])
      expect(commits).toEqual([])
    })

    it('ignores the click that ends a drag, even one canceled with Escape', async () => {
      const onHandleClick = vi.fn()
      render({ onHandleClick })
      handleOf('B').dispatchEvent(pointer('pointerdown', 5, 35))
      document.dispatchEvent(pointer('pointermove', 5, 80))
      document.dispatchEvent(pointer('pointerup', 5, 80))
      click('B')
      expect(commits).toHaveLength(1)

      handleOf('B').dispatchEvent(pointer('pointerdown', 5, 35))
      document.dispatchEvent(pointer('pointermove', 5, 80))
      key(document, 'Escape')
      // The button is released (and the click fires) well after the cancel.
      await new Promise((resolve) => setTimeout(resolve, 10))
      document.dispatchEvent(pointer('pointerup', 5, 35))
      click('B')
      expect(commits).toHaveLength(1)
      expect(onHandleClick).not.toHaveBeenCalled()

      handleOf('B').dispatchEvent(pointer('pointerdown', 5, 35))
      document.dispatchEvent(pointer('pointerup', 5, 35))
      click('B')
      expect(onHandleClick).toHaveBeenCalledTimes(1)
    })

    it('does not fire for a keyboard grab or for clicks elsewhere on the item', () => {
      const onHandleClick = vi.fn()
      render({ onHandleClick })
      key(handleOf('B'), ' ')
      key(handleOf('B'), 'Enter')
      itemEl('B').querySelector<HTMLElement>('.inner-btn')!.click()
      expect(onHandleClick).not.toHaveBeenCalled()
    })
  })
})
