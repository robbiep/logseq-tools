import { describe, expect, it } from 'vitest'
import { fitPageLinks, PAGE_LINKS_MAX_CHARS } from '../ui/pageLinkFit'

const texts = (pages: string[]) => fitPageLinks(pages).shown.map((s) => s.text)
/** Characters the rendered links and `+N` take, one space apart. */
const width = (pages: string[]) => {
  const { shown, hidden } = fitPageLinks(pages)
  const parts = [...shown.map((s) => s.text), ...(hidden.length ? [`+${hidden.length}`] : [])]
  return Array.from(parts.join(' ')).length
}

describe('fitPageLinks (U-62)', () => {
  it('shows nothing for no pages', () => {
    expect(fitPageLinks([])).toEqual({ shown: [], hidden: [] })
  })

  it('shows short pages whole', () => {
    expect(fitPageLinks(['Acme', 'Globex'])).toEqual({
      shown: [
        { name: 'Acme', text: 'Acme' },
        { name: 'Globex', text: 'Globex' },
      ],
      hidden: [],
    })
  })

  it('cuts one long page name with an ellipsis, keeping the full name', () => {
    expect(fitPageLinks(['A very long page name that goes on'])).toEqual({
      shown: [{ name: 'A very long page name that goes on', text: 'A very long page nam…' }],
      hidden: [],
    })
  })

  it('shows Task/Project pages by ticket ID and title, linking the canonical page', () => {
    expect(fitPageLinks(['Tasks/(T-1) Write plan'])).toEqual({
      shown: [{ name: 'Tasks/(T-1) Write plan', text: 'T-1 Write plan' }],
      hidden: [],
    })
  })

  it('cuts the last fitting link to the room left and counts the rest in +N', () => {
    const pages = ['Long name truncated in the header', 'Another name truncated too', 'Tracking page', 'Fourth', 'Fifth']
    expect(texts(pages)).toEqual(['Long name truncated…', 'Another name truncat…', 'Tra…'])
    expect(fitPageLinks(pages).hidden).toEqual(['Fourth', 'Fifth'])
    expect(width(pages)).toBe(PAGE_LINKS_MAX_CHARS)
  })

  it('hides the next link when fewer than 3 of its characters would fit', () => {
    const pages = ['Alpha page name that is long', 'Bravo page name that is long', 'Charlie', 'Delta']
    expect(texts(pages)).toEqual(['Alpha page name that…', 'Bravo page name that…'])
    expect(fitPageLinks(pages).hidden).toEqual(['Charlie', 'Delta'])
    expect(width(pages)).toBeLessThanOrEqual(PAGE_LINKS_MAX_CHARS)
  })

  it('always shows the first link and stays within the budget for many pages', () => {
    const pages = Array.from({ length: 30 }, (_, i) => `Page number ${i} with a long name`)
    const { shown, hidden } = fitPageLinks(pages)
    expect(shown[0]!.name).toBe(pages[0])
    expect(shown.length + hidden.length).toBe(30)
    expect(width(pages)).toBeLessThanOrEqual(PAGE_LINKS_MAX_CHARS)
  })
})
