import { describe, expect, it } from 'vitest'
import { isReservedPageName } from '../hubPage'
import { classifyPageForMenu } from '../host/pageMenuFilter'
import { isLogseqReservedPageName } from '../model/logseqPageNames'
import { normalizePageEntities, rankPageMatches } from '../model/pageIndex'

describe('shared Logseq reserved page names', () => {
  it('matches built-in pages and view names ignoring case and surrounding spaces', () => {
    for (const name of [' Contents ', 'CARD', 'todo', 'Favorites', 'All Pages', 'Search']) {
      expect(isLogseqReservedPageName(name)).toBe(true)
    }
    expect(isLogseqReservedPageName('Meeting Notes')).toBe(false)
  })

  it('applies the same list to conversions, the page menu and recents', () => {
    for (const name of ['Contents', 'Favorites', 'Search']) {
      expect(isReservedPageName(name)).toBe(true)
      expect(classifyPageForMenu(name)).toBe('none')
    }
    const candidates = normalizePageEntities([
      { originalName: 'Contents', updatedAt: 3, file: { id: 1 } },
      { originalName: 'Journals', updatedAt: 2, file: { id: 2 } },
      { originalName: 'Notes', updatedAt: 1, file: { id: 3 } },
    ])
    expect(rankPageMatches(candidates, '').map((r) => r.name)).toEqual(['Notes'])
  })
})
