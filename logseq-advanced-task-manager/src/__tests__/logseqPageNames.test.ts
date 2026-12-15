import { describe, expect, it } from 'vitest'
import { isReservedPageName } from '../hubPage'
import { classifyPageForMenu } from '../host/pageMenuFilter'
import { isLogseqBuiltInPageName, isLogseqReservedName } from '../model/logseqPageNames'
import { normalizePageEntities, rankPageMatches } from '../model/pageIndex'

describe('shared Logseq reserved page names', () => {
  it('matches built-in pages and view names ignoring case and surrounding spaces', () => {
    expect(isLogseqBuiltInPageName(' Contents ')).toBe(true)
    expect(isLogseqBuiltInPageName('Favorites')).toBe(false)
    expect(isLogseqReservedName('Favorites')).toBe(true)
    expect(isLogseqReservedName('All Pages')).toBe(true)
    expect(isLogseqReservedName('CARD')).toBe(true)
    expect(isLogseqReservedName('Meeting Notes')).toBe(false)
  })

  it('keeps each consumer on its own subset', () => {
    // Conversions refuse built-in pages but accept view names (U-38).
    expect(isReservedPageName('contents')).toBe(true)
    expect(isReservedPageName('favorites')).toBe(false)
    // The page menu and page-search recents leave out both sets (U-38, U-42).
    expect(classifyPageForMenu('Contents')).toBe('none')
    expect(classifyPageForMenu('Favorites')).toBe('none')
    const candidates = normalizePageEntities([
      { originalName: 'Contents', updatedAt: 3, file: { id: 1 } },
      { originalName: 'Journals', updatedAt: 2, file: { id: 2 } },
      { originalName: 'Notes', updatedAt: 1, file: { id: 3 } },
    ])
    expect(rankPageMatches(candidates, '').map((r) => r.name)).toEqual(['Notes'])
  })
})
