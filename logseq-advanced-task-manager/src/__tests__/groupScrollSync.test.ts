import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { bindGroupScrollSync, type GroupScrollSyncHandle } from '../ui/groupScrollSync'

/** Flushes pending MutationObserver callbacks. */
const flushMutations = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

function makeGroup(root: HTMLElement): HTMLElement {
  const group = document.createElement('div')
  group.className = 'latm-group'
  const wrap = document.createElement('div')
  wrap.className = 'latm-table-scroll-wrap latm-group-body'
  group.appendChild(wrap)
  root.appendChild(group)
  return wrap
}

/** Simulates a user scroll: jsdom stores `scrollLeft` but fires no event for it. */
function userScroll(wrap: HTMLElement, left: number): void {
  wrap.scrollLeft = left
  wrap.dispatchEvent(new Event('scroll'))
}

/** Delivers the `scroll` events a browser fires for the sync's own writes. */
function fireScrollEvents(wraps: HTMLElement[]): void {
  for (const w of wraps) w.dispatchEvent(new Event('scroll'))
}

describe('bindGroupScrollSync (U-51)', () => {
  let root: HTMLElement
  let handle: GroupScrollSyncHandle | null

  beforeEach(() => {
    root = document.createElement('div')
    document.body.appendChild(root)
    handle = null
  })

  afterEach(() => {
    handle?.destroy()
    root.remove()
  })

  it('scrolling one grouped table scrolls every other group to the same position', () => {
    const wraps = [makeGroup(root), makeGroup(root), makeGroup(root)]
    const seen: number[] = []
    handle = bindGroupScrollSync(root, { onScroll: (l) => seen.push(l) })

    userScroll(wraps[1]!, 120)
    expect(wraps.map((w) => w.scrollLeft)).toEqual([120, 120, 120])
    expect(seen).toEqual([120])

    // The events from the sync's own writes are not treated as user scrolls.
    fireScrollEvents([wraps[0]!, wraps[2]!])
    expect(seen).toEqual([120])

    userScroll(wraps[2]!, 30)
    expect(wraps.map((w) => w.scrollLeft)).toEqual([30, 30, 30])
  })

  it('an own write that a group clamps does not pull the other groups back', () => {
    const [a, b] = [makeGroup(root), makeGroup(root)]
    handle = bindGroupScrollSync(root)
    userScroll(a, 200)
    // The browser clamps `b` (less scrollable width) and fires its scroll event.
    b.scrollLeft = 150
    b.dispatchEvent(new Event('scroll'))
    expect(a.scrollLeft).toBe(200)
    userScroll(a, 10)
    expect(b.scrollLeft).toBe(10)
  })

  it('one coalesced scroll event for several own writes does not swallow the next user scroll', () => {
    const [a, b] = [makeGroup(root), makeGroup(root)]
    handle = bindGroupScrollSync(root)
    // Two syncs write `b` twice before the browser delivers its single scroll event.
    userScroll(a, 40)
    userScroll(a, 90)
    expect(b.scrollLeft).toBe(90)
    b.dispatchEvent(new Event('scroll'))
    // The next real scroll of `b` still syncs `a`.
    userScroll(b, 25)
    expect(a.scrollLeft).toBe(25)
  })

  it('groups added later (expanded or re-rendered) start at the shared position', async () => {
    const first = makeGroup(root)
    handle = bindGroupScrollSync(root)
    userScroll(first, 80)

    const added = makeGroup(root)
    await flushMutations()
    expect(added.scrollLeft).toBe(80)

    // A whole re-render into the same root keeps the position.
    root.textContent = ''
    const rerendered = [makeGroup(root), makeGroup(root)]
    await flushMutations()
    expect(rerendered.map((w) => w.scrollLeft)).toEqual([80, 80])
  })

  it('applies initialScrollLeft to wraps rendered after binding', async () => {
    handle = bindGroupScrollSync(root, { initialScrollLeft: 64 })
    const wraps = [makeGroup(root), makeGroup(root)]
    await flushMutations()
    expect(wraps.map((w) => w.scrollLeft)).toEqual([64, 64])
  })

  it('ignores table wraps outside a group and does nothing while disabled', async () => {
    const lone = document.createElement('div')
    lone.className = 'latm-table-scroll-wrap'
    root.appendChild(lone)
    const grouped = makeGroup(root)
    let enabled = true
    handle = bindGroupScrollSync(root, { isEnabled: () => enabled })

    userScroll(lone, 50)
    expect(grouped.scrollLeft).toBe(0)

    enabled = false
    const other = makeGroup(root)
    userScroll(grouped, 90)
    expect(other.scrollLeft).toBe(0)
    await flushMutations()
    expect(other.scrollLeft).toBe(0)
  })

  it('destroy stops syncing', () => {
    const [a, b] = [makeGroup(root), makeGroup(root)]
    handle = bindGroupScrollSync(root)
    handle.destroy()
    userScroll(a, 40)
    expect(b.scrollLeft).toBe(0)
  })
})
