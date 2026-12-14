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

export class PageIndex {
  private fetchAllPages: () => Promise<RawPageEntity[] | null>
  private cached: PageCandidate[] | null = null
  private inflight: Promise<PageCandidate[]> | null = null
  /** Bumped by `invalidate()` so fetches started earlier can't write back into the cache. */
  private epoch = 0

  constructor(fetchAllPages: () => Promise<RawPageEntity[] | null>) {
    this.fetchAllPages = fetchAllPages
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
    this.inflight = this.fetchAllPages()
      .then((pages) => {
        const normalized = normalizePageEntities(pages)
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
      filter ? (c) => matchesPageFilter(filter, c.properties) : undefined
    )
  }

  /** Every page property key in the graph (Page link filter property picker). */
  public async listPropertyKeys(): Promise<string[]> {
    return collectPagePropertyKeys(await this.getCandidates())
  }
}
