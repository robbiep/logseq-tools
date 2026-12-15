import { isReservedPageName } from '../hubPage'
import { matchesPageFilter } from '../model/customProperties'
import {
  collectPagePropertyKeys,
  normalizePageEntities,
  rankPageMatches,
  type PageCandidate,
  type PageSearchOptions,
  type PageSearchResult,
  type RawPageEntity,
} from '../model/pageIndex'

/**
 * Lower-case names of every page that owns at least one block (recents, U-42). A page created
 * with "New page"/"Create page:" has its empty first block before Logseq writes its file.
 */
export const PAGES_WITH_BLOCKS_QUERY = `
[:find ?name
 :where
 [?b :block/page ?p]
 [?p :block/name ?name]]
`

/** `datascriptQuery` rows (`[["name"], ...]`) → a name set; `null` when the shape is unexpected. */
export function namesFromRows(rows: unknown): Set<string> | null {
  if (!Array.isArray(rows)) return null
  const out = new Set<string>()
  for (const row of rows) {
    const value: unknown = Array.isArray(row) ? row[0] : row
    if (typeof value !== 'string') return null
    out.add(value.toLowerCase())
  }
  return out
}

export class PageIndex {
  private fetchAllPages: () => Promise<RawPageEntity[] | null>
  /** Optional; without it (or when it fails) only file-backed pages count as recent. */
  private fetchPagesWithBlocks?: () => Promise<ReadonlySet<string> | null>
  private cached: PageCandidate[] | null = null
  private inflight: Promise<PageCandidate[]> | null = null
  /** Bumped by `invalidate()` so fetches started earlier can't write back into the cache. */
  private epoch = 0

  constructor(
    fetchAllPages: () => Promise<RawPageEntity[] | null>,
    fetchPagesWithBlocks?: () => Promise<ReadonlySet<string> | null>
  ) {
    this.fetchAllPages = fetchAllPages
    this.fetchPagesWithBlocks = fetchPagesWithBlocks
  }

  private async loadPagesWithBlocks(): Promise<ReadonlySet<string> | undefined> {
    if (!this.fetchPagesWithBlocks) return undefined
    try {
      return (await this.fetchPagesWithBlocks()) ?? undefined
    } catch (err) {
      console.warn('[logseq-advanced-task-manager] Failed to query pages with blocks:', err)
      return undefined
    }
  }

  public invalidate(): void {
    this.epoch++
    this.cached = null
    this.inflight = null
  }

  public async getCandidates(): Promise<PageCandidate[]> {
    if (this.cached) return this.cached
    if (this.inflight) return this.inflight

    const requestEpoch = this.epoch
    this.inflight = Promise.all([this.fetchAllPages(), this.loadPagesWithBlocks()])
      .then(([pages, pagesWithBlocks]) => {
        const normalized = normalizePageEntities(pages, pagesWithBlocks)
        if (requestEpoch === this.epoch) this.cached = normalized
        return normalized
      })
      .catch((err) => {
        console.error('[logseq-advanced-task-manager] Failed to fetch graph pages:', err)
        return this.cached || []
      })
      .finally(() => {
        if (requestEpoch === this.epoch) this.inflight = null
      })

    return this.inflight
  }

  /** Ranked page suggestions; `opts.pageFilter` limits them to pages a Page link property allows. */
  public async search(query: string, opts: PageSearchOptions = {}, limit = 12): Promise<PageSearchResult[]> {
    const candidates = await this.getCandidates()
    const filter = opts.pageFilter
    return rankPageMatches(
      candidates,
      query,
      opts.limit ?? limit,
      filter ? (c) => matchesPageFilter(filter, c.properties) : undefined,
      // The plugin's own pages (`Tasks`, `Projects`, `Tasks Hub`) are never recents: `Tasks`
      // holds the persisted hub state, so its `updatedAt` moves on every state save.
      (c) => isReservedPageName(c.name)
    )
  }

  /** Every page property key in the graph (Page link filter property picker). */
  public async listPropertyKeys(): Promise<string[]> {
    return collectPagePropertyKeys(await this.getCandidates())
  }
}
