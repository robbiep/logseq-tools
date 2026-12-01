import type { ReadGraphStateStatus } from './graphState'
import type { HydrateResult, TaskManagerStore } from './store'

export type HydrationReason =
  | 'startup'
  | 'graph-changed'
  | 'graph-indexed'
  | 'route-changed'
  | 'db-changed'
  | 'hub-mount'
  | 'entity-page-mount'

export interface GraphHydrationOptions {
  store: TaskManagerStore
  getCurrentGraphUrl?: () => Promise<string | null>
  onHydrated: (result: HydrateResult, reason: HydrationReason) => void
  onGraphUrlChanged?: () => void
  waitScheduleMs?: number[]
  emptySettleScheduleMs?: number[]
  graphStateSettleScheduleMs?: number[]
  nonEmptySettleDelayMs?: number
  maxNonEmptySettlePasses?: number
  maxEmptyGrowthPasses?: number
  ensureCooldownMs?: number
}

const DEFAULT_WAIT_SCHEDULE_MS = [200, 400, 700, 1000, 1500, 2000, 3000, 4000, 5000]
const DEFAULT_EMPTY_SETTLE_SCHEDULE_MS = [400, 900, 1800, 3000]
const DEFAULT_GRAPH_STATE_SETTLE_SCHEDULE_MS = [250, 500, 900, 1400, 2000, 3000]
const DEFAULT_NON_EMPTY_SETTLE_DELAY_MS = 600
const DEFAULT_MAX_NON_EMPTY_SETTLE_PASSES = 3
const DEFAULT_MAX_EMPTY_GROWTH_PASSES = 12
const DEFAULT_ENSURE_COOLDOWN_MS = 2000

export class GraphHydrationController {
  private store: TaskManagerStore
  private getCurrentGraphUrl?: () => Promise<string | null>
  private onHydrated: (result: HydrateResult, reason: HydrationReason) => void
  private onGraphUrlChanged?: () => void

  private waitScheduleMs: number[]
  private emptySettleScheduleMs: number[]
  private graphStateSettleScheduleMs: number[]
  private nonEmptySettleDelayMs: number
  private maxNonEmptySettlePasses: number
  private maxEmptyGrowthPasses: number
  private ensureCooldownMs: number

  private cycleId = 0
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private inFlight = false
  private destroyed = false
  private lastHydrateAttemptAt = 0

  private waitIdx = 0
  private emptySettleIdx = 0
  private graphStateSettleIdx = 0
  private emptyTotalPasses = 0
  private nonEmptySettlePasses = 0
  private prevTotalPages = -1
  private prevEntityCount = -1
  private lastGraphStateStatus: ReadGraphStateStatus | null = null

  constructor(opts: GraphHydrationOptions) {
    this.store = opts.store
    this.getCurrentGraphUrl = opts.getCurrentGraphUrl
    this.onHydrated = opts.onHydrated
    this.onGraphUrlChanged = opts.onGraphUrlChanged
    this.waitScheduleMs = opts.waitScheduleMs ?? DEFAULT_WAIT_SCHEDULE_MS
    this.emptySettleScheduleMs = opts.emptySettleScheduleMs ?? DEFAULT_EMPTY_SETTLE_SCHEDULE_MS
    this.graphStateSettleScheduleMs =
      opts.graphStateSettleScheduleMs ?? DEFAULT_GRAPH_STATE_SETTLE_SCHEDULE_MS
    this.nonEmptySettleDelayMs = opts.nonEmptySettleDelayMs ?? DEFAULT_NON_EMPTY_SETTLE_DELAY_MS
    this.maxNonEmptySettlePasses =
      opts.maxNonEmptySettlePasses ?? DEFAULT_MAX_NON_EMPTY_SETTLE_PASSES
    this.maxEmptyGrowthPasses = opts.maxEmptyGrowthPasses ?? DEFAULT_MAX_EMPTY_GROWTH_PASSES
    this.ensureCooldownMs = opts.ensureCooldownMs ?? DEFAULT_ENSURE_COOLDOWN_MS
  }

  public async trigger(reason: HydrationReason): Promise<void> {
    if (this.destroyed) return

    this.cycleId++
    const myCycleId = this.cycleId
    this.clearRetryTimer()

    this.waitIdx = 0
    this.emptySettleIdx = 0
    this.graphStateSettleIdx = 0
    this.emptyTotalPasses = 0
    this.nonEmptySettlePasses = 0
    this.prevTotalPages = -1
    this.prevEntityCount = -1
    this.lastGraphStateStatus = null

    if (
      (reason === 'startup' || reason === 'graph-changed') &&
      this.store.tasksByLower.size === 0 &&
      this.store.projectsByLower.size === 0
    ) {
      this.store.setInitialLoading(true)
    }

    await this.runAttempt(myCycleId, reason)
  }

  public ensureHydrated(reason: HydrationReason, opts?: { forceIfEmpty?: boolean }): void {
    if (this.destroyed || this.inFlight || this.retryTimer !== null) return

    if (!this.store.hasHydratedGraph) {
      void this.trigger(reason)
      return
    }

    const needsEntityRetry =
      Boolean(opts?.forceIfEmpty) &&
      this.store.tasksByLower.size === 0 &&
      this.store.projectsByLower.size === 0
    const needsGraphStateRetry =
      Boolean(opts?.forceIfEmpty) &&
      !this.store.hasLoadedGraphStateFromPage &&
      this.lastGraphStateStatus !== 'unavailable' &&
      this.lastGraphStateStatus !== 'no-metadata'
    const pastCooldown = Date.now() - this.lastHydrateAttemptAt >= this.ensureCooldownMs

    if (this.getCurrentGraphUrl && this.store.lastHydratedGraphUrl !== null) {
      const expectedUrl = this.store.lastHydratedGraphUrl
      void this.getCurrentGraphUrl()
        .then((url) => {
          if (this.destroyed || this.inFlight) return
          if (url !== null && url !== expectedUrl) {
            // Reset the store first so `onGraphUrlChanged` listeners (e.g. page
            // views rebuilding default Hub state) see the new graph's clean settings.
            this.store.resetForGraphChange()
            this.onGraphUrlChanged?.()
            void this.trigger('graph-changed')
            return
          }
          if ((needsEntityRetry || needsGraphStateRetry) && pastCooldown) {
            void this.trigger(reason)
          }
        })
        .catch(() => {
          // Ignore graph check errors
        })
      return
    }

    if ((needsEntityRetry || needsGraphStateRetry) && pastCooldown) {
      void this.trigger(reason)
    }
  }

  public destroy(): void {
    this.destroyed = true
    this.cycleId++
    this.clearRetryTimer()
    this.store.setInitialLoading(false)
  }

  private clearRetryTimer(): void {
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer)
      this.retryTimer = null
    }
  }

  private scheduleNextAttempt(myCycleId: number, reason: HydrationReason, delayMs: number): void {
    if (this.destroyed || this.cycleId !== myCycleId) return
    this.clearRetryTimer()
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null
      if (this.destroyed || this.cycleId !== myCycleId) return
      void this.runAttempt(myCycleId, reason)
    }, delayMs)
  }

  private shouldWaitForGraphState(res: HydrateResult): boolean {
    if (res.graphStateFound || !res.tasksPageExists) return false
    return (
      res.graphStateStatus === 'empty-page' ||
      res.graphStateStatus === 'no-page' ||
      res.graphStateStatus === 'error'
    )
  }

  private async runAttempt(myCycleId: number, reason: HydrationReason): Promise<void> {
    if (this.destroyed || this.cycleId !== myCycleId) return

    this.inFlight = true
    this.lastHydrateAttemptAt = Date.now()
    const wasHydrated = this.store.hasHydratedGraph

    let result: HydrateResult
    try {
      result = await this.store.hydrate()
    } finally {
      if (this.cycleId === myCycleId) {
        this.inFlight = false
      }
    }

    if (this.destroyed || this.cycleId !== myCycleId) return

    this.lastGraphStateStatus = result.graphStateStatus
    const isReady = result.ok && result.totalPages > 0
    const entityCount = result.taskCount + result.projectCount

    if (entityCount > 0) {
      this.store.setInitialLoading(false)
    }

    const shouldNotify =
      result.changed ||
      (!wasHydrated && isReady) ||
      (isReady && this.prevTotalPages >= 0 && result.totalPages > this.prevTotalPages) ||
      (isReady &&
        (reason === 'graph-changed' || reason === 'graph-indexed') &&
        this.prevTotalPages === -1)

    if (shouldNotify) {
      this.onHydrated(result, reason)
    }

    // 1. DB not ready yet
    if (!result.ok || result.totalPages === 0 || !result.preBlocksOk) {
      if (this.waitIdx < this.waitScheduleMs.length) {
        const delay = this.waitScheduleMs[this.waitIdx++]
        this.scheduleNextAttempt(myCycleId, reason, delay)
      } else {
        this.store.setInitialLoading(false)
      }
      return
    }

    // 2. DB returned pages, 0 tasks & 0 projects
    if (entityCount === 0) {
      if (
        this.prevTotalPages >= 0 &&
        result.totalPages > this.prevTotalPages &&
        this.emptyTotalPasses < this.maxEmptyGrowthPasses
      ) {
        this.emptySettleIdx = 0
      }
      this.prevTotalPages = result.totalPages
      this.prevEntityCount = 0

      if (
        this.emptySettleIdx < this.emptySettleScheduleMs.length &&
        this.emptyTotalPasses < this.maxEmptyGrowthPasses
      ) {
        this.emptyTotalPasses++
        const delay = this.emptySettleScheduleMs[this.emptySettleIdx++]
        this.scheduleNextAttempt(myCycleId, reason, delay)
      } else if (
        this.shouldWaitForGraphState(result) &&
        this.graphStateSettleIdx < this.graphStateSettleScheduleMs.length
      ) {
        const delay = this.graphStateSettleScheduleMs[this.graphStateSettleIdx++]
        this.scheduleNextAttempt(myCycleId, reason, delay)
      } else {
        this.store.setInitialLoading(false)
      }
      return
    }

    // 3. DB returned tasks or projects
    this.store.setInitialLoading(false)

    if (
      this.shouldWaitForGraphState(result) &&
      this.graphStateSettleIdx < this.graphStateSettleScheduleMs.length
    ) {
      this.prevTotalPages = result.totalPages
      this.prevEntityCount = entityCount
      const delay = this.graphStateSettleScheduleMs[this.graphStateSettleIdx++]
      this.scheduleNextAttempt(myCycleId, reason, delay)
      return
    }

    const shouldSettleCheck =
      reason === 'startup' ||
      reason === 'graph-changed' ||
      (reason === 'graph-indexed' && this.prevTotalPages === -1)

    if (
      shouldSettleCheck &&
      (this.nonEmptySettlePasses === 0 ||
        (this.nonEmptySettlePasses < this.maxNonEmptySettlePasses &&
          (result.changed ||
            result.totalPages > this.prevTotalPages ||
            entityCount > this.prevEntityCount)))
    ) {
      this.prevTotalPages = result.totalPages
      this.prevEntityCount = entityCount
      this.nonEmptySettlePasses++
      this.scheduleNextAttempt(myCycleId, reason, this.nonEmptySettleDelayMs)
    }
  }
}
