import { afterEach, describe, expect, it } from 'vitest'
import { bindScrollShadows } from '../ui/scrollShadows'

/** jsdom has no layout: give `el` fixed scroll metrics. */
function scrollBox(clientHeight: number, scrollHeight: number): HTMLDivElement {
  const el = document.createElement('div')
  Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => clientHeight })
  Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => scrollHeight })
  document.body.appendChild(el)
  return el
}

const flags = (el: HTMLElement) => ({
  up: el.hasAttribute('data-latm-scroll-up'),
  down: el.hasAttribute('data-latm-scroll-down'),
})

describe('bindScrollShadows (U-17)', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('shows no shadow when everything fits', () => {
    const el = scrollBox(200, 200)
    bindScrollShadows(el)
    expect(el.classList.contains('latm-scroll-shadows')).toBe(true)
    expect(flags(el)).toEqual({ up: false, down: false })
  })

  it('tracks hidden content above and below on scroll', () => {
    const el = scrollBox(100, 300)
    bindScrollShadows(el)
    expect(flags(el)).toEqual({ up: false, down: true })

    el.scrollTop = 100
    el.dispatchEvent(new Event('scroll'))
    expect(flags(el)).toEqual({ up: true, down: true })

    el.scrollTop = 199.5 // fractional offset at the bottom counts as the end
    el.dispatchEvent(new Event('scroll'))
    expect(flags(el)).toEqual({ up: true, down: false })
  })

  it('re-reads on update() and stops listening after destroy()', () => {
    let scrollHeight = 100
    const el = scrollBox(100, 0)
    Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => scrollHeight })
    const shadows = bindScrollShadows(el)
    expect(flags(el)).toEqual({ up: false, down: false })

    scrollHeight = 250
    shadows.update()
    expect(flags(el)).toEqual({ up: false, down: true })

    shadows.destroy()
    el.scrollTop = 150
    el.dispatchEvent(new Event('scroll'))
    expect(flags(el)).toEqual({ up: false, down: true })
  })
})
