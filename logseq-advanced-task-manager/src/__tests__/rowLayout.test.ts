// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyRowHeights, captureRowLayout, restoreScrollAnchor } from '../ui/rowLayout'

/**
 * jsdom has no layout, so each test lays rows out by hand: a fake scroller at
 * viewport top 0 whose `scrollTop` shifts every row's `getBoundingClientRect().top`.
 */
let scroller: HTMLElement
let list: HTMLElement
let rowHeight: (row: HTMLElement) => number

function setRows(tickets: string[]): void {
  list.textContent = ''
  for (const t of tickets) {
    const row = document.createElement('div')
    row.className = 'latm-task-row'
    row.setAttribute('data-latm-task-ticket', t)
    list.appendChild(row)
  }
}

function rowsOf(root: ParentNode): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>('.latm-task-row'))
}

function topOf(row: HTMLElement): number {
  let y = 0
  for (const r of rowsOf(list)) {
    if (r === row) break
    y += rowHeight(r)
  }
  return y - scroller.scrollTop
}

function visibleTicket(): string | null {
  return rowsOf(list).find((r) => topOf(r) + rowHeight(r) > 0)?.getAttribute('data-latm-task-ticket') ?? null
}

beforeEach(() => {
  scroller = document.createElement('div')
  scroller.style.overflowY = 'auto'
  list = document.createElement('div')
  scroller.appendChild(list)
  document.body.appendChild(scroller)
  rowHeight = () => 40

  let scrollTop = 0
  Object.defineProperty(scroller, 'scrollTop', { get: () => scrollTop, set: (v: number) => { scrollTop = v }, configurable: true })
  Object.defineProperty(scroller, 'scrollHeight', { get: () => 100000, configurable: true })
  Object.defineProperty(scroller, 'clientHeight', { get: () => 400, configurable: true })
  vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue({ top: 0 } as DOMRect)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const laidOut = this.classList.contains('latm-task-row') && this.isConnected
    const top = laidOut ? topOf(this) : 0
    const height = laidOut ? rowHeight(this) : 0
    return { top, bottom: top + height, height } as DOMRect
  })
})

afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

const tickets = (n: number, from = 1) => Array.from({ length: n }, (_, i) => `T-${i + from}`)

describe('captureRowLayout / applyRowHeights', () => {
  it('copies each old row height onto the matching new row, keyed by ticket and occurrence', () => {
    setRows(['T-1', 'T-2', 'T-2'])
    rowHeight = (r) => [39, 54, 70][rowsOf(list).indexOf(r)]!
    const snap = captureRowLayout(list)

    const fresh = document.createElement('div')
    for (const t of ['T-2', 'T-9', 'T-1', 'T-2']) {
      const row = document.createElement('div')
      row.className = 'latm-task-row'
      row.setAttribute('data-latm-task-ticket', t)
      fresh.appendChild(row)
    }
    applyRowHeights(fresh, snap)
    expect(rowsOf(fresh).map((r) => r.style.getPropertyValue('contain-intrinsic-size'))).toEqual([
      'auto 54px',
      '',
      'auto 39px',
      'auto 70px',
    ])
  })

  it('stores content-box heights, since contain-intrinsic-size excludes padding and border', () => {
    setRows(['T-1'])
    const row = rowsOf(list)[0]!
    row.style.padding = '7px 16px'
    row.style.borderBottom = '1px solid black'
    rowHeight = () => 39
    const snap = captureRowLayout(list)
    expect(snap.heights.get('T-1#0')).toBe(24)
  })

  it('keeps fractional heights instead of rounding them', () => {
    setRows(['T-1'])
    rowHeight = () => 38.6
    expect(captureRowLayout(list).heights.get('T-1#0')).toBeCloseTo(38.6)
  })

  it('records nothing without layout (detached container)', () => {
    const detached = document.createElement('div')
    detached.innerHTML = '<div class="latm-task-row" data-latm-task-ticket="T-1"></div>'
    const snap = captureRowLayout(detached)
    expect(snap.heights.size).toBe(0)
    expect(snap.anchor).toBeNull()
  })
})

describe('restoreScrollAnchor', () => {
  it('puts the top visible row back where it was when rows above it change height', () => {
    setRows(tickets(200))
    scroller.scrollTop = 40 * 100 + 15 // T-101, 15px scrolled past its top
    expect(visibleTicket()).toBe('T-101')
    const snap = captureRowLayout(list)

    // Rebuild: rows above now lay out at a different (placeholder) height.
    setRows(tickets(200))
    rowHeight = (r) => (Number(r.getAttribute('data-latm-task-ticket')!.slice(2)) <= 100 ? 30 : 40)
    expect(visibleTicket()).not.toBe('T-101')

    restoreScrollAnchor(list, snap)
    expect(visibleTicket()).toBe('T-101')
    expect(topOf(rowsOf(list)[100]!)).toBe(-15)
  })

  it('anchors on a row that stayed in place when the top row moved elsewhere', () => {
    setRows(tickets(50))
    scroller.scrollTop = 40 * 20 // T-21 at the top
    const snap = captureRowLayout(list)

    // T-21 changed status and moved to the end of the list; T-22 stayed put.
    const order = tickets(50).filter((t) => t !== 'T-21').concat('T-21')
    setRows(order)
    restoreScrollAnchor(list, snap)
    // T-22 stays exactly where it was (40px down); the row above slides into T-21's slot.
    expect(topOf(list.querySelector<HTMLElement>('[data-latm-task-ticket="T-22"]')!)).toBe(40)
    expect(visibleTicket()).toBe('T-20')
  })

  describe('second pass after the browser lays out the new rows', () => {
    let observers: Array<{ cb: () => void; disconnected: boolean }>

    beforeEach(() => {
      observers = []
      class FakeResizeObserver {
        entry: { cb: () => void; disconnected: boolean }
        constructor(cb: () => void) {
          this.entry = { cb, disconnected: false }
          observers.push(this.entry)
        }
        observe(): void {}
        disconnect(): void {
          this.entry.disconnected = true
        }
      }
      vi.stubGlobal('ResizeObserver', FakeResizeObserver)
    })

    afterEach(() => vi.unstubAllGlobals())

    /** Simulates the rendering update: rows near the viewport get their real height, then observers run. */
    const renderFrame = (realHeight: (r: HTMLElement) => number) => {
      rowHeight = realHeight
      for (const o of observers) if (!o.disconnected) o.cb()
    }

    it('fixes the offset left when rows above get their real height in the next frame', () => {
      setRows(tickets(200))
      scroller.scrollTop = 40 * 100 + 15
      const snap = captureRowLayout(list)

      setRows(tickets(200))
      restoreScrollAnchor(list, snap)
      expect(topOf(rowsOf(list)[100]!)).toBe(-15)

      // The frame lays rows 95-100 (just above the viewport) out 2px taller.
      renderFrame((r) => {
        const n = Number(r.getAttribute('data-latm-task-ticket')!.slice(2))
        return n >= 95 && n <= 100 ? 42 : 40
      })
      expect(topOf(rowsOf(list)[100]!)).toBe(-15)
    })

    it('can be cancelled so a deliberate scroll after the re-render sticks', () => {
      setRows(tickets(200))
      scroller.scrollTop = 40 * 100
      const snap = captureRowLayout(list)

      setRows(tickets(200))
      const cancel = restoreScrollAnchor(list, snap)
      cancel()
      scroller.scrollTop = 0 // e.g. scrollIntoView on a keyboard-moved row
      renderFrame(() => 40)
      expect(scroller.scrollTop).toBe(0)
    })
  })

  it('does nothing when none of the anchor rows survive', () => {
    setRows(tickets(50))
    scroller.scrollTop = 400
    const snap = captureRowLayout(list)
    setRows(tickets(5, 100))
    restoreScrollAnchor(list, snap)
    expect(scroller.scrollTop).toBe(400)
  })
})
