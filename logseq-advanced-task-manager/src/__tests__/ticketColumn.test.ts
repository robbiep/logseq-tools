// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { STYLES } from '../styles'
import { createTicketColumn, syncTicketColumnWidth } from '../ui/ticketColumn'

function buildContainer(ids: string[]): HTMLElement {
  const container = document.createElement('div')
  for (const id of ids) {
    const row = document.createElement('div')
    row.className = 'latm-task-row'
    row.appendChild(createTicketColumn(document, id))
    container.appendChild(row)
  }
  return container
}

describe('syncTicketColumnWidth', () => {
  afterEach(() => {
    document.body.innerHTML = ''
    vi.restoreAllMocks()
  })

  it('reads layout from only the longest pill, however many rows there are', () => {
    const ids = Array.from({ length: 500 }, (_, i) => `T-${i + 1}`)
    ids.splice(250, 0, 'T-99999')
    const container = buildContainer(ids)
    document.body.appendChild(container)

    const rectSpy = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        return { width: (this.textContent ?? '').length * 7.2 + 12 } as DOMRect
      })

    syncTicketColumnWidth(container)

    expect(rectSpy).toHaveBeenCalledTimes(1)
    expect((rectSpy.mock.contexts[0] as HTMLElement).textContent).toBe('T-99999')
    expect(container.style.getPropertyValue('--latm-ticket-col-width')).toBe(`${Math.ceil(7 * 7.2 + 12)}px`)
  })

  it('falls back to a ch-based width when layout is unavailable and re-measures one pill on the next frame', () => {
    const container = buildContainer(['T-1', 'T-10000', 'T-42'])
    const frames: FrameRequestCallback[] = []
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      frames.push(cb)
      return frames.length
    })

    syncTicketColumnWidth(container)
    expect(container.style.getPropertyValue('--latm-ticket-col-width')).toBe('max(34px, calc(7ch + 12px))')
    expect(frames).toHaveLength(1)

    document.body.appendChild(container)
    const rectSpy = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockReturnValue({ width: 61.2 } as DOMRect)
    frames[0]!(0)

    expect(rectSpy).toHaveBeenCalledTimes(1)
    expect(container.style.getPropertyValue('--latm-ticket-col-width')).toBe('62px')
  })

  it('does not rewrite --latm-ticket-col-width when the value is unchanged', () => {
    const container = buildContainer(['T-1', 'T-200'])
    document.body.appendChild(container)
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 40 } as DOMRect)

    syncTicketColumnWidth(container)
    expect(container.style.getPropertyValue('--latm-ticket-col-width')).toBe('40px')

    const setSpy = vi.spyOn(container.style, 'setProperty')
    syncTicketColumnWidth(container)
    expect(setSpy).not.toHaveBeenCalled()
  })

  it('removes the width when the container has no ticket pills', () => {
    const container = document.createElement('div')
    container.style.setProperty('--latm-ticket-col-width', '50px')
    syncTicketColumnWidth(container)
    expect(container.style.getPropertyValue('--latm-ticket-col-width')).toBe('')
  })
})

describe('task row CSS containment', () => {
  it('lets the browser skip off-screen task rows with a remembered intrinsic size', () => {
    expect(STYLES).toMatch(
      /\.latm-task-row\s*\{[^}]*content-visibility:\s*auto;[^}]*contain-intrinsic-size:\s*auto\s+24px;/s
    )
  })
})
