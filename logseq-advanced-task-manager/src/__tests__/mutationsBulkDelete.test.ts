import { afterEach, describe, expect, it, vi } from 'vitest'
import { GraphChangedError } from '../data/graphChanged'
import { EntityMutations, type BulkProgressEvent } from '../data/mutations'
import { TaskManagerStore } from '../data/store'
import { TodoSyncManager } from '../data/todoSync'
import type { DeletedEntityRef } from '../model/graphState'
import type { StatusDefinition } from '../model/types'
import { getDefaultStatusName, setDefaultStatus } from '../model/workflows'
import { createFakeLogseq, installFakeLogseq, type FakeLogseq, type FakePageSeed } from './helpers/logseqFake'

/**
 * Behavioral suite for `EntityMutations` bulk / delete / cascade paths against the in-memory
 * Logseq fake and a REAL `TaskManagerStore`, including how many store notifications each
 * multi-entity operation emits (`store.batch()` collapses them into one).
 */

/** Lets queued `[[Tasks]]` / status-history writes and the fake's async calls drain. */
const flush = () => new Promise((r) => setTimeout(r, 10))

const GRAPH_A = { name: 'graph-a', url: 'logseq_local_/graphs/graph-a', path: '/graphs/graph-a' }
const GRAPH_B = { name: 'graph-b', url: 'logseq_local_/graphs/graph-b', path: '/graphs/graph-b' }

const P1 = 'Projects/(P-1) Launch'
const P2 = 'Projects/(P-2) Growth'
const P3 = 'Projects/(P-3) Ops'
const taskName = (n: number) => `Tasks/(T-${n}) Task ${n}`

function taskPage(n: number, props: { project?: string; parent?: number; labels?: string } = {}): FakePageSeed {
  const lines = ['status:: Todo']
  if (props.project) lines.push(`project:: [[${props.project}]]`)
  if (props.parent) lines.push(`parent-task:: [[${taskName(props.parent)}]]`)
  if (props.labels) lines.push(`labels:: ${props.labels}`)
  return { name: taskName(n), uuid: `page-t-${n}`, blocks: [lines.join('\n')] }
}

function projectPage(name: string, n: number): FakePageSeed {
  return { name, uuid: `page-p-${n}`, blocks: ['status:: Backlog'] }
}

describe('EntityMutations bulk / delete / cascade', () => {
  let restore: (() => void) | null = null

  afterEach(() => {
    restore?.()
    restore = null
    vi.restoreAllMocks()
  })

  async function setup(pages: FakePageSeed[], opts: { currentPage?: string } = {}) {
    const fake = createFakeLogseq({ graph: GRAPH_A, pages, currentPage: opts.currentPage })
    restore = installFakeLogseq(fake)
    const store = new TaskManagerStore()
    await store.hydrate()
    // The fake's Datalog returns no pre-blocks, so load Block 1 properties from the trees.
    await store.refreshPages(pages.map((p) => p.name))
    const mutations = new EntityMutations(store, new TodoSyncManager(store))
    const progress: BulkProgressEvent[] = []
    mutations.setBulkProgressListener((e) => progress.push({ ...e }))
    const listener = vi.fn()
    store.subscribe(listener)
    return { fake, store, mutations, progress, listener }
  }

  const block1 = (fake: FakeLogseq, name: string) => fake.inspect.contents(name)[0] ?? ''

  describe('store.batch()', () => {
    it('collapses nested notifications into one and re-enters cleanly', async () => {
      const store = new TaskManagerStore()
      const listener = vi.fn()
      store.subscribe(listener)
      const versionBefore = store.version

      const result = await store.batch(async () => {
        store.notify()
        await store.batch(async () => {
          store.notify()
          await Promise.resolve()
          store.notify()
        })
        expect(listener).not.toHaveBeenCalled()
        return 42
      })

      expect(result).toBe(42)
      expect(listener).toHaveBeenCalledTimes(1)
      expect(store.version).toBe(versionBefore + 1)
      // Not batching any more: notifications fire immediately again.
      store.notify()
      expect(listener).toHaveBeenCalledTimes(2)
    })

    it('does not notify for a batch that changed nothing', async () => {
      const store = new TaskManagerStore()
      const listener = vi.fn()
      store.subscribe(listener)
      await store.batch(async () => {})
      expect(listener).not.toHaveBeenCalled()
    })

    it('flushes on rejection and rethrows', async () => {
      const store = new TaskManagerStore()
      const listener = vi.fn()
      store.subscribe(listener)
      await expect(
        store.batch(async () => {
          store.notify()
          throw new Error('boom')
        })
      ).rejects.toThrow('boom')
      expect(listener).toHaveBeenCalledTimes(1)
    })
  })

  describe('bulk updates', () => {
    const names = [1, 2, 3, 4, 5].map(taskName)

    it('bulkUpdateTaskFields updates every page, ticks progress per item, notifies once', async () => {
      const { fake, mutations, progress, listener } = await setup([1, 2, 3, 4, 5].map((n) => taskPage(n)))

      await mutations.bulkUpdateTaskFields(names, { priority: 'High' })

      for (const name of names) expect(block1(fake, name)).toContain('priority:: High')
      expect(progress.map((e) => [e.completed, e.done])).toEqual([
        [0, false],
        [1, false],
        [2, false],
        [3, false],
        [4, false],
        [5, false],
        [5, true],
      ])
      expect(new Set(progress.map((e) => e.total))).toEqual(new Set([5]))
      expect(listener).toHaveBeenCalledTimes(1)
    })

    it('ticks progress before the batched notify fires', async () => {
      const { mutations, progress, listener } = await setup([1, 2, 3].map((n) => taskPage(n)))
      const notifiedAt: number[] = []
      listener.mockImplementation(() => notifiedAt.push(progress.length))

      await mutations.bulkUpdateTaskFields([1, 2, 3].map(taskName), { priority: 'Low' })

      // All 3 per-item ticks (plus the start event) were emitted before the single notify.
      expect(notifiedAt).toEqual([4])
    })

    it('bulkModifyTaskLabels notifies once and rebuilds labels at the flush', async () => {
      const { fake, store, mutations, listener } = await setup([1, 2, 3, 4, 5].map((n) => taskPage(n)))

      await mutations.bulkModifyTaskLabels(names, { add: 'urgent' })

      for (const name of names) expect(block1(fake, name)).toContain('labels:: urgent')
      expect(store.allLabels.has('urgent')).toBe(true)
      expect(listener).toHaveBeenCalledTimes(1)
    })

    it('bulkUpdateProjectFields and bulkModifyProjectLabels notify once each', async () => {
      const { fake, mutations, listener } = await setup([
        projectPage(P1, 1),
        projectPage(P2, 2),
        projectPage(P3, 3),
      ])

      await mutations.bulkUpdateProjectFields([P1, P2, P3], { priority: 'High' })
      expect(listener).toHaveBeenCalledTimes(1)
      for (const name of [P1, P2, P3]) expect(block1(fake, name)).toContain('priority:: High')

      await mutations.bulkModifyProjectLabels([P1, P2, P3], { add: 'q3' })
      expect(listener).toHaveBeenCalledTimes(2)
      for (const name of [P1, P2, P3]) expect(block1(fake, name)).toContain('labels:: q3')
    })
  })

  describe('project:: cascade', () => {
    it('cascades to all nested descendants with one notification', async () => {
      // T-1 -> T-2 -> T-4, and T-1 -> T-3 (two levels deep); T-5 is unrelated.
      const { fake, store, mutations, listener } = await setup([
        projectPage(P1, 1),
        taskPage(1),
        taskPage(2, { parent: 1 }),
        taskPage(3, { parent: 1 }),
        taskPage(4, { parent: 2 }),
        taskPage(5),
      ])

      await mutations.updateTaskFields(taskName(1), { project: P1 })

      for (const n of [1, 2, 3, 4]) {
        expect(block1(fake, taskName(n))).toContain(`project:: [[${P1}]]`)
        expect(store.getTask(taskName(n))?.project).toBe(P1)
      }
      expect(block1(fake, taskName(5))).not.toContain('project::')
      expect(listener).toHaveBeenCalledTimes(1)
    })

    it('keeps a single non-cascading edit notifying immediately', async () => {
      const { mutations, listener } = await setup([taskPage(1)])
      await mutations.updateTaskFields(taskName(1), { priority: 'High' })
      expect(listener).toHaveBeenCalledTimes(1)
    })
  })

  describe('deleteTask', () => {
    it('re-parents direct subtasks to the parent, prunes state, notifies once', async () => {
      // T-1 -> T-2 -> (T-3, T-4); deleting T-2 moves T-3/T-4 under T-1.
      const { fake, store, mutations, listener } = await setup([
        taskPage(1),
        taskPage(2, { parent: 1 }),
        taskPage(3, { parent: 2 }),
        taskPage(4, { parent: 2 }),
      ])
      store.updateGraphState(
        {
          viewSorts: {
            'task:T-2': { sortBy: 'name', sortDir: 'asc' },
            'task:T-1': { sortBy: 'priority', sortDir: 'asc' },
          },
        },
        { notify: false }
      )

      await mutations.deleteTask(taskName(2))

      expect(fake.inspect.page(taskName(2))).toBeNull()
      expect(store.getTask(taskName(2))).toBeNull()
      for (const n of [3, 4]) {
        expect(block1(fake, taskName(n))).toContain(`parent-task:: [[${taskName(1)}]]`)
        expect(store.getTask(taskName(n))?.parentTask).toBe(taskName(1))
      }
      const viewSorts = store.getGraphState().viewSorts
      expect(viewSorts).not.toHaveProperty('task:T-2')
      expect(viewSorts['task:T-1']).toEqual({ sortBy: 'priority', sortDir: 'asc' })
      expect(listener).toHaveBeenCalledTimes(1)
    })

    it('re-parents subtasks of a top-level task to no parent', async () => {
      const { fake, store, mutations } = await setup([taskPage(1), taskPage(2, { parent: 1 })])

      await mutations.deleteTask(taskName(1))

      expect(block1(fake, taskName(2))).not.toContain('parent-task::')
      expect(store.getTask(taskName(2))?.parentTask).toBeNull()
    })

    it('bulkDeleteTasks across 3 tasks notifies once', async () => {
      const { fake, store, mutations, listener } = await setup([
        taskPage(1),
        taskPage(2, { parent: 1 }),
        taskPage(3),
        taskPage(4),
      ])

      await mutations.bulkDeleteTasks([1, 3, 4].map(taskName))

      for (const n of [1, 3, 4]) expect(fake.inspect.page(taskName(n))).toBeNull()
      expect(store.getAllTasks().map((t) => t.originalName)).toEqual([taskName(2)])
      expect(store.getTask(taskName(2))?.parentTask).toBeNull()
      expect(listener).toHaveBeenCalledTimes(1)
    })
  })

  describe('deleteProject', () => {
    it('detaches linked tasks, fires the deleted listener before notify, notifies once', async () => {
      const { fake, store, mutations, listener } = await setup([
        projectPage(P1, 1),
        ...[1, 2, 3, 4].map((n) => taskPage(n, { project: P1 })),
      ])
      const order: string[] = []
      const deleted: DeletedEntityRef[] = []
      mutations.setEntityDeletedListener((ref) => {
        deleted.push(ref)
        order.push('deleted')
      })
      listener.mockImplementation(() => order.push('notify'))

      await mutations.deleteProject(P1)

      expect(fake.inspect.page(P1)).toBeNull()
      expect(store.getProject(P1)).toBeNull()
      for (const n of [1, 2, 3, 4]) {
        expect(block1(fake, taskName(n))).not.toContain('project::')
        expect(store.getTask(taskName(n))?.project).toBeNull()
      }
      expect(deleted.map((d) => d.ticketId)).toEqual(['P-1'])
      expect(order).toEqual(['deleted', 'notify'])
      expect(listener).toHaveBeenCalledTimes(1)
    })

    it('bulkDeleteProjects across 2 projects notifies once', async () => {
      const { fake, store, mutations, listener } = await setup([
        projectPage(P1, 1),
        projectPage(P2, 2),
        taskPage(1, { project: P1 }),
        taskPage(2, { project: P2 }),
        taskPage(3, { project: P2 }),
      ])

      await mutations.bulkDeleteProjects([P1, P2])

      expect(fake.inspect.page(P1)).toBeNull()
      expect(fake.inspect.page(P2)).toBeNull()
      expect(store.getAllProjects()).toEqual([])
      for (const n of [1, 2, 3]) expect(store.getTask(taskName(n))?.project).toBeNull()
      expect(listener).toHaveBeenCalledTimes(1)
    })
  })

  describe('mid-bulk interruptions', () => {
    const names = [1, 2, 3, 4, 5].map(taskName)

    it('flushes the items done before a non-graph error with one notify', async () => {
      const { fake, store, mutations, progress, listener } = await setup(
        [1, 2, 3, 4, 5].map((n) => taskPage(n))
      )
      const real = fake.Editor.updateBlock.getMockImplementation()!
      let calls = 0
      fake.Editor.updateBlock.mockImplementation(async (...args) => {
        // Block 1 writes are the only updateBlock calls here; the 3rd item's write fails.
        if (++calls === 3) throw new Error('disk full')
        return real(...args)
      })

      await expect(mutations.bulkUpdateTaskFields(names, { priority: 'High' })).rejects.toThrow(
        'disk full'
      )

      expect(store.getTask(taskName(1))?.priority).toBe('High')
      expect(store.getTask(taskName(2))?.priority).toBe('High')
      expect(store.getTask(taskName(3))?.priority).toBeNull()
      expect(listener).toHaveBeenCalledTimes(1)
      expect(progress.at(-1)).toMatchObject({ completed: 2, total: 5, done: true })
    })

    it('aborts on a graph switch without flushing a stale notify into the new graph', async () => {
      const { fake, store, mutations, listener } = await setup([1, 2, 3, 4, 5].map((n) => taskPage(n)))
      const fakeB = createFakeLogseq({ graph: GRAPH_B, pages: [] })
      const real = fake.Editor.updateBlock.getMockImplementation()!
      let calls = 0
      fake.Editor.updateBlock.mockImplementation(async (...args) => {
        const result = await real(...args)
        if (++calls === 2) {
          ;(globalThis as { logseq?: unknown }).logseq = fakeB
          store.resetForGraphChange()
        }
        return result
      })

      const run = mutations.bulkUpdateTaskFields(names, { priority: 'High' })
      await expect(run).rejects.toThrow(GraphChangedError)
      await expect(run).rejects.toThrow(
        'Bulk update interrupted by graph switch: 2 of 5 tasks updated in "graph-a".'
      )
      await flush()

      // Only the reset's own notification: the aborted batch never flushed.
      expect(listener).toHaveBeenCalledTimes(1)
      expect(store.getAllTasks()).toEqual([])

      // The new graph is not stuck batching: notifications fire immediately.
      store.notify()
      expect(listener).toHaveBeenCalledTimes(2)
    })
  })
  describe('route after deletes', () => {
    // Logseq OG's deletePage always redirects to the journals home (the fake mirrors that).
    const HUB: FakePageSeed = { name: 'Tasks', uuid: 'page-tasks', blocks: [] }
    const currentPageName = async (fake: FakeLogseq) =>
      (await fake.Editor.getCurrentPage())?.originalName ?? null

    it('returns to the Tasks Hub after deleting a task from it', async () => {
      const { fake, mutations } = await setup([HUB, taskPage(1), taskPage(2)], {
        currentPage: 'Tasks',
      })
      const restoring = vi.fn(() => expect(fake.App.replaceState).not.toHaveBeenCalled())
      mutations.setRouteRestoringListener(restoring)

      await mutations.deleteTask(taskName(2))

      // Announced before the route changes, so the Hub can keep its scroll position (T-21239).
      expect(restoring.mock.calls).toEqual([['Tasks']])
      expect(fake.App.replaceState).toHaveBeenCalledTimes(1)
      expect(fake.App.replaceState).toHaveBeenCalledWith('page', { name: 'Tasks' })
      expect(await currentPageName(fake)).toBe('Tasks')
    })

    it('deletePageKeepingRoute (reconciler deletes) returns to the page the user was on', async () => {
      const { fake, mutations } = await setup([HUB, taskPage(1), taskPage(2)], {
        currentPage: 'Tasks',
      })

      await mutations.deletePageKeepingRoute(taskName(2))

      expect(fake.inspect.page(taskName(2))).toBeNull()
      expect(await currentPageName(fake)).toBe('Tasks')
    })

    it('restores the route once for a whole bulk project delete', async () => {
      const { fake, mutations } = await setup(
        [HUB, projectPage(P1, 1), projectPage(P2, 2), taskPage(1, { project: P1 })],
        { currentPage: 'Tasks' }
      )

      await mutations.bulkDeleteProjects([P1, P2])

      expect(fake.Editor.deletePage).toHaveBeenCalledTimes(2)
      expect(fake.App.replaceState).toHaveBeenCalledTimes(1)
      expect(await currentPageName(fake)).toBe('Tasks')
    })

    it('restores the route once for a whole bulk task delete', async () => {
      const { fake, mutations } = await setup([HUB, taskPage(1), taskPage(2), taskPage(3)], {
        currentPage: 'Tasks',
      })

      await mutations.bulkDeleteTasks([1, 2, 3].map(taskName))

      expect(fake.Editor.deletePage).toHaveBeenCalledTimes(3)
      expect(fake.App.replaceState).toHaveBeenCalledTimes(1)
      expect(await currentPageName(fake)).toBe('Tasks')
    })

    it('does not navigate back to the page that was deleted', async () => {
      const { fake, mutations } = await setup([HUB, taskPage(1)], { currentPage: taskName(1) })

      await mutations.deleteTask(taskName(1))

      expect(fake.App.replaceState).not.toHaveBeenCalled()
      expect(await currentPageName(fake)).toBeNull()
    })

    it('restores the route even when a bulk delete fails part-way', async () => {
      const { fake, mutations } = await setup([HUB, taskPage(1), taskPage(2)], {
        currentPage: 'Tasks',
      })
      const real = fake.Editor.deletePage.getMockImplementation()!
      fake.Editor.deletePage
        .mockImplementationOnce(real)
        .mockImplementationOnce(async () => {
          throw new Error('locked')
        })

      await expect(mutations.bulkDeleteTasks([1, 2].map(taskName))).rejects.toThrow('locked')

      expect(await currentPageName(fake)).toBe('Tasks')
    })
  })

  describe('bulk clone (F1.8, U-19)', () => {
    it('copies every property and the whole note tree into new "Clone of" tasks with new IDs', async () => {
      const t1 = taskPage(1, { project: P1, labels: 'red, blue' })
      t1.blocks = [
        `${t1.blocks![0] as string}\npriority:: High\nestimate:: 3\nicon:: 🚀\nalias:: Rocket\nid:: 6500a1b2-0000-4000-8000-000000000001`,
        { content: 'First note\nid:: 6500a1b2-0000-4000-8000-000000000002', children: ['Nested child'] },
        'Second note',
      ]
      const { fake, store, mutations, progress } = await setup([projectPage(P1, 1), t1, taskPage(2)])

      const copies = await mutations.bulkCloneTasks([taskName(1), taskName(2)])

      const C1 = 'Tasks/(T-3) Clone of Task 1'
      const C2 = 'Tasks/(T-4) Clone of Task 2'
      expect(copies.map((c) => c.originalName)).toEqual([C1, C2])
      const copy = store.getTask(C1)!
      expect(copy).toMatchObject({
        title: 'Clone of Task 1',
        status: 'Backlog',
        project: P1,
        priority: 'High',
        labels: ['red', 'blue'],
        order: null,
        clones: taskName(1),
      })
      const b1 = block1(fake, C1)
      expect(b1).toContain(`clones:: [[${taskName(1)}]]`)
      expect(b1).toContain('estimate:: 3')
      expect(b1).toContain('icon:: 🚀')
      expect(b1).not.toContain('alias::')
      expect(b1).not.toContain('id::')
      // `clones` is a plugin key, not a custom property value.
      expect(copy.customProperties).not.toHaveProperty('clones')

      const [, first, second] = fake.inspect.blocks(C1)
      expect(first.content).toBe('First note')
      expect((first.children as { content: string }[]).map((c) => c.content)).toEqual(['Nested child'])
      expect(second.content).toBe('Second note')
      // A body-less source gets one blank note, like a new task.
      expect(fake.inspect.contents(C2).slice(1)).toEqual([''])
      // Originals are untouched.
      expect(fake.inspect.contents(taskName(1))[1]).toContain('First note')
      expect(store.getTask(taskName(1))?.clones ?? null).toBeNull()
      expect(progress.at(-1)).toMatchObject({ total: 2, completed: 2, done: true })
    })

    it('clones projects with their notes and a clones:: link to the source', async () => {
      const p2 = projectPage(P2, 2)
      p2.blocks = ['status:: Backlog\nowner:: Ada', 'Plan']
      const { fake, store, mutations } = await setup([projectPage(P1, 1), p2])
      const copies = await mutations.bulkCloneProjects([P2])
      const C = 'Projects/(P-3) Clone of Growth'
      expect(copies.map((c) => c.originalName)).toEqual([C])
      expect(store.getProject(C)).toMatchObject({ status: 'Backlog', title: 'Clone of Growth', clones: P2 })
      const contents = fake.inspect.contents(C)
      expect(contents[0]).toContain('owner:: Ada')
      expect(contents[0]).toContain(`clones:: [[${P2}]]`)
      expect(contents.slice(1)).toEqual(['Plan'])
    })

    it.each(['Backlog', 'In Progress', 'Complete', 'Canceled', 'Not A Status'])(
      'starts clones of a "%s" task and project with the default status',
      async (sourceStatus) => {
        const t1 = taskPage(1)
        t1.blocks = [`status:: ${sourceStatus}`]
        const p1 = projectPage(P1, 1)
        p1.blocks = [`status:: ${sourceStatus}`]
        const { fake, store, mutations } = await setup([p1, t1])

        const expectClonesWith = async (taskStatus: string, projectStatus: string) => {
          const [task] = await mutations.bulkCloneTasks([taskName(1)])
          const [project] = await mutations.bulkCloneProjects([P1])
          for (const [copy, status] of [[task, taskStatus], [project, projectStatus]] as const) {
            expect(copy.status).toBe(status)
            expect(copy.statusHistory).toEqual([{ at: expect.any(String), from: null, to: status }])
            expect(block1(fake, copy.originalName)).toContain(`status:: ${status}\n`)
          }
        }

        await expectClonesWith(
          getDefaultStatusName('task', store.settings),
          getDefaultStatusName('project', store.settings)
        )

        // A default picked in Settings is used from then on.
        const withDefault = (list: StatusDefinition[], name: string) =>
          setDefaultStatus(list, list.findIndex((s) => s.name === name))
        store.updateGraphState(
          {
            taskStatuses: withDefault(store.settings.taskStatuses, 'In Review'),
            projectStatuses: withDefault(store.settings.projectStatuses, 'Active'),
          },
          { persist: false }
        )
        await expectClonesWith('In Review', 'Active')

        // The sources keep their own status.
        expect(block1(fake, taskName(1))).toContain(`status:: ${sourceStatus}`)
        expect(block1(fake, P1)).toContain(`status:: ${sourceStatus}`)
      }
    )

    it('points a clone of a clone at its direct source, never the original', async () => {
      const t2 = taskPage(2)
      t2.blocks = [`${t2.blocks![0] as string}\nclones:: [[${taskName(1)}]]`]
      const { fake, store, mutations } = await setup([taskPage(1), t2])
      expect(store.getTask(taskName(2))?.clones).toBe(taskName(1))

      await mutations.bulkCloneTasks([taskName(2)])

      const C = 'Tasks/(T-3) Clone of Task 2'
      const b1 = block1(fake, C)
      expect(b1).toContain(`clones:: [[${taskName(2)}]]`)
      expect(b1).not.toContain(taskName(1))
      expect(store.getTask(C)?.clones).toBe(taskName(2))
    })

    it("re-points a clone's clones:: link when its source is renamed", async () => {
      const t2 = taskPage(2)
      t2.blocks = [`${t2.blocks![0] as string}\nclones:: [[${taskName(1)}]]`]
      const { fake, store, mutations } = await setup([taskPage(1), t2])

      const renamed = 'Tasks/(T-1) Renamed'
      await mutations.repairReferencesAfterRename('task', taskName(1), renamed)

      expect(block1(fake, taskName(2))).toContain(`clones:: [[${renamed}]]`)
      expect(store.getTask(taskName(2))?.clones).toBe(renamed)
    })
  })
})
