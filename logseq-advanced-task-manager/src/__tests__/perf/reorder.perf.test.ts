/**
 * Headless drag-and-drop reorder benchmark (S6.8): real `TaskManagerStore` +
 * `GraphStatePersistence` + `EntityMutations` + `handleTaskListReorder` on `createFakeLogseq()`.
 * Custom order lives per task in its Block 1 `<!-- latm: ... -->` comment (fractional index keys).
 *
 * Skipped unless LATM_PERF=1:  `npm run perf`  (sizes via LATM_PERF_SIZES=5000,50000; results
 * JSON to LATM_PERF_OUT or stdout). The pre-S6.8 numbers (`manualOrder` arrays in `[[Tasks]]`)
 * were measured with the same scenarios; see the S6.8 PR description.
 */
import { writeFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { EntityMutations } from '../../data/mutations'
import { TaskManagerStore } from '../../data/store'
import { TodoSyncManager } from '../../data/todoSync'
import { presetViewSortKey, projectViewSortKey } from '../../model/graphState'
import { generateNKeysBetween } from '../../model/fractionalIndex'
import { filterTasksForHierarchicalTab, groupTasks, sortTasks } from '../../model/query'
import type { FilterState, SavedView, TaskRecord, TaskSortBy } from '../../model/types'
import { sanitizeViewSortsMap, upsertSavedView } from '../../model/views'
import { handleTaskListReorder } from '../../ui/sortUi'
import { createMockUiContext } from '../helpers/factories'
import { createFakeLogseq, installFakeLogseq, type FakeLogseq } from '../helpers/logseqFake'

const RUN = process.env.LATM_PERF === '1'
const SIZES = (process.env.LATM_PERF_SIZES ?? '5000,50000').split(',').map(Number)
const RUNS = 20
const STATUSES = ['TODO', 'In Progress', 'Backlog', 'Complete']
const PRIOS = ['Urgent', 'High', 'Medium', 'Low', '']

function stats(xs: number[]) {
  const s = [...xs].sort((a, b) => a - b)
  const q = (p: number) => s[Math.min(s.length - 1, Math.floor(p * s.length))]
  return { median: +q(0.5).toFixed(2), p95: +q(0.95).toFixed(2) }
}

function baseFilter(sortBy: TaskSortBy = 'custom'): FilterState {
  return {
    search: '', groupBy: 'none', sortBy, sortDir: 'asc', showCompleted: true,
    statuses: [], statusGroups: [], priorities: [], labels: [], projects: [], dueStates: [],
  }
}

interface Env { fake: FakeLogseq; store: TaskManagerStore; mutations: EntityMutations; restore: () => void }

async function setup(n: number): Promise<Env> {
  const pages = []
  for (let p = 1; p <= 20; p++) pages.push({ name: `Projects/(P-${p}) Project ${p}`, uuid: `uuid-P-${p}`, properties: { status: 'Active' }, blocks: ['status:: Active'] })
  for (let i = 1; i <= n; i++) {
    const props: Record<string, string> = {
      status: STATUSES[i % STATUSES.length],
      project: `[[Projects/(P-${(i % 20) + 1}) Project ${(i % 20) + 1}]]`,
    }
    if (PRIOS[i % 5]) props.priority = PRIOS[i % 5]
    const block1 = Object.entries(props).map(([k, v]) => `${k}:: ${v}`).join('\n')
    pages.push({ name: `Tasks/(T-${i}) Task number ${i}`, uuid: `uuid-T-${i}`, properties: props, blocks: [block1, 'some notes'] })
  }
  pages.push({ name: 'Tasks', blocks: [''] })
  const fake = createFakeLogseq({ pages })
  const restore = installFakeLogseq(fake)
  const store = new TaskManagerStore()
  await store.hydrate()
  const mutations = new EntityMutations(store, new TodoSyncManager(store))
  return { fake, store, mutations, restore }
}

async function settle(store: TaskManagerStore): Promise<void> {
  const gp = store['graphPersistence']
  for (;;) {
    const q = gp['writeQueue']
    await q
    if (gp['writeQueue'] === q) return
  }
}

function tasksPageBytes(fake: FakeLogseq): number {
  return fake.inspect.contents('Tasks').reduce((n, c) => n + Buffer.byteLength(c), 0)
}

function writeCounter(fake: FakeLogseq) {
  const fns = [fake.Editor.updateBlock, fake.Editor.insertBlock, fake.Editor.prependBlockInPage, fake.Editor.appendBlockInPage]
  const start = fns.map((f) => f.mock.calls.length)
  return () => {
    let calls = 0
    let bytes = 0
    const blocks = new Set<string>()
    fns.forEach((f, idx) => {
      for (const args of f.mock.calls.slice(start[idx])) {
        calls++
        bytes += Buffer.byteLength(String(args[1] ?? ''))
        blocks.add(String(args[0]))
      }
    })
    return { calls, bytes, blocks: blocks.size }
  }
}

/** The visible flat list of a view, as the Hub renders it. */
function visibleFor(env: Env, filter: FilterState): TaskRecord[] {
  return filterTasksForHierarchicalTab(env.store.getAllTasks(), 'active', filter, env.store.settings, {
    projectsByLower: env.store.projectsByLower, dateFormat: env.store.dateFormat,
    showSubtasks: false, showClosedSubtasks: false,
  }).tasks
}

/** Persist a view's sort the way `tasksHub.ts` / `projectHeader.ts` do (sortBy/sortDir only). */
function persistSort(env: Env, viewKey: string, sortBy: TaskSortBy): void {
  const s = env.store.settings
  const savedView = s.savedViews.find((v) => `view:${v.id}` === viewKey)
  if (savedView) {
    const updated: SavedView = { ...savedView, filter: { ...savedView.filter, sortBy, sortDir: 'asc' } }
    env.store.updateGraphState({ savedViews: upsertSavedView(s.savedViews, updated) })
  } else {
    env.store.updateGraphState({ viewSorts: sanitizeViewSortsMap({ ...s.viewSorts, [viewKey]: { sortBy, sortDir: 'asc' } }) })
  }
}

/** First drop on a non-custom sorted view: "Remove sort" persists `sortBy: 'custom'` only. */
async function firstDrag(env: Env, viewKey: string): Promise<void> {
  persistSort(env, viewKey, 'custom')
  await settle(env.store)
}

/** Custom-sorted drop of `visible[from]` before `visible[to]` through `handleTaskListReorder`. */
async function steadyDrag(env: Env, filter: FilterState, from: number, to: number): Promise<number> {
  const visible = visibleFor(env, filter)
  const ctx = createMockUiContext({ store: env.store, mutations: env.mutations })
  const group = groupTasks({ groupBy: 'none', tasks: visible, projects: [], settings: env.store.settings })[0]
  const t0 = performance.now()
  await handleTaskListReorder({
    ctx, groupBy: 'none', sortBy: 'custom', sortDir: 'asc', visibleTasks: visible,
    projects: [], showSubtasks: false, collapsedGroups: new Set(),
    req: { draggedTaskNames: [visible[from].originalName], targetTaskName: visible[to].originalName, position: 'before', targetGroup: group, targetParentName: null, isCrossGroup: false, isParentChange: false },
    selectedTasks: new Set(), selectionAnchor: { current: null },
    onApplyCustomSort: () => {},
  })
  await settle(env.store)
  return performance.now() - t0
}

const results: Record<string, unknown>[] = []

describe.skipIf(!RUN)('reorder benchmark (Block 1 latm comment, fractional index)', () => {
  afterAll(() => {
    const out = process.env.LATM_PERF_OUT
    if (out) writeFileSync(out, JSON.stringify(results, null, 2))
    else process.stdout.write('\nBENCH_RESULTS ' + JSON.stringify(results, null, 2) + '\n')
  })

  for (const n of SIZES) {
    describe(`${n} tasks`, () => {
      let env: Env
      beforeAll(async () => {
        env = await setup(n)
        const view: SavedView = {
          id: 'v1', name: 'High prio', preset: 'active', viewMode: 'list', showSubtasks: false, showClosedSubtasks: false,
          filter: { ...baseFilter(), priorities: ['Urgent', 'High'] },
        }
        env.store.updateGraphState({ savedViews: [view] })
        await settle(env.store)
      }, 600_000)
      afterAll(() => env.restore())

      it('measures', async () => {
        const r: Record<string, unknown> = { tasks: n }
        const presetKey = presetViewSortKey('active')

        // 1. First drag (cold): "Remove sort" switches the view to custom (sortBy only).
        const first: number[] = []
        let w = writeCounter(env.fake)
        let firstCalls = 0
        let firstBytes = 0
        for (let i = 0; i < RUNS; i++) {
          persistSort(env, presetKey, i % 2 ? 'name' : 'priority')
          await settle(env.store)
          w = writeCounter(env.fake)
          const t0 = performance.now()
          await firstDrag(env, presetKey)
          first.push(performance.now() - t0)
          const fw = w()
          firstCalls += fw.calls
          firstBytes += fw.bytes
        }
        r.firstDragMs = stats(first)
        r.tasksMdBytesAfterFirstDrag = tasksPageBytes(env.fake)
        r.firstDragWritesPerDrag = { calls: firstCalls / RUNS, bytes: Math.round(firstBytes / RUNS) }

        // Every task starts unranked: the first reorder deep in the list seeds the unranked
        // rows above the drop point (once), later drops there write one task.
        w = writeCounter(env.fake)
        let t0 = performance.now()
        await steadyDrag(env, baseFilter(), 60, 30)
        r.seedDrag = { ms: +(performance.now() - t0).toFixed(2), ...w() }

        // 2. Steady-state single drag.
        const steady: number[] = []
        const drops: number[] = []
        w = writeCounter(env.fake)
        for (let i = 0; i < RUNS; i++) {
          const t1 = performance.now()
          drops.push(await steadyDrag(env, baseFilter(), 50 + i, 5 + i))
          steady.push(performance.now() - t1)
        }
        const steadyWrites = w()
        r.steadyDragMs = stats(steady)
        r.dropHandlerMs = stats(drops)
        r.steadyWritesPerDrag = { calls: steadyWrites.calls / RUNS, pages: steadyWrites.blocks / RUNS, bytes: Math.round(steadyWrites.bytes / RUNS) }

        // 3. 50 consecutive drags across 3 views (ranks are global, so later views reuse them).
        const views: Array<[string, FilterState]> = [
          [presetKey, baseFilter()],
          [projectViewSortKey('P-1'), { ...baseFilter(), projects: ['P-1'] }],
          ['view:v1', { ...baseFilter(), priorities: ['Urgent', 'High'] }],
        ]
        for (const [key] of views.slice(1)) await firstDrag(env, key)
        w = writeCounter(env.fake)
        t0 = performance.now()
        for (let i = 0; i < 50; i++) {
          const [, f] = views[i % 3]
          await steadyDrag(env, f, 20 + (i % 7), 2 + (i % 5))
        }
        const totalMs = performance.now() - t0
        const multi = w()
        r.fiftyDragsTotalMs = +totalMs.toFixed(1)
        r.fiftyDragsWrites = { calls: multi.calls, pages: multi.blocks, bytes: multi.bytes }
        r.tasksMdBytesAfter50Drags = tasksPageBytes(env.fake)

        // 4. sortTasks('custom') on the full dataset (every task ranked, in reverse ID order).
        const keys = generateNKeysBetween(null, null, env.store.getAllTasks().length)
        const all = env.store.getAllTasks().map((t, i, arr) => ({ ...t, order: keys[arr.length - 1 - i] }))
        const sortMs: number[] = []
        for (let i = 0; i < RUNS; i++) {
          const t2 = performance.now()
          sortTasks(all, env.store.settings, { sortBy: 'custom' })
          sortMs.push(performance.now() - t2)
        }
        r.sortCustomMs = stats(sortMs)
        results.push(r)
        expect(r.tasksMdBytesAfter50Drags).toBeGreaterThan(0)
      }, 1_800_000)
    })
  }
})
