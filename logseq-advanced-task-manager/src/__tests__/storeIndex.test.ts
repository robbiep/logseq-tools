import { describe, expect, it, vi } from 'vitest'
import { TaskManagerStore } from '../data/store'
import { chooseCanonicalEntity } from '../model/reconcile'
import type { EntityRecord } from '../model/types'
import { createProjectRecord, createTaskRecord } from './helpers/factories'

/**
 * S6.6: single-entity store updates touch only their ticket ID's bucket of the ticket index
 * and skip the O(N) label scan unless an entity's labels changed. Every test checks the
 * incremental index against what a full rebuild would produce.
 */

/** The private O(N) rebuilds, spied to prove the incremental paths skip them. */
interface StoreInternals {
  rebuildTicketIndex(): void
  rebuildLabels(): void
}

function spyRebuilds(store: TaskManagerStore) {
  const internals = store as unknown as StoreInternals
  return {
    ticketIndex: vi.spyOn(internals, 'rebuildTicketIndex'),
    labels: vi.spyOn(internals, 'rebuildLabels'),
  }
}

/** Asserts the ticket index equals a from-scratch rebuild over the entity maps. */
function expectIndexMatchesFullRebuild(store: TaskManagerStore): void {
  const expected = new Map<string, EntityRecord[]>()
  for (const record of [...store.tasksByLower.values(), ...store.projectsByLower.values()]) {
    expected.set(record.ticketId, [...(expected.get(record.ticketId) ?? []), record])
  }
  expect(new Set(store.entitiesByTicketId.keys())).toEqual(new Set(expected.keys()))
  for (const [ticketId, list] of expected) {
    expect(store.getEntitiesByTicketId(ticketId)).toEqual(list)
    expect(store.entitiesByTicketId.get(ticketId)).toBe(chooseCanonicalEntity(list))
  }
}

/** A store seeded with `count` tasks and two projects, with indexes and labels built. */
function seededStore(count = 5): TaskManagerStore {
  const store = new TaskManagerStore()
  const records: EntityRecord[] = []
  for (let n = 1; n <= count; n++) {
    records.push(createTaskRecord({ numericId: n, labels: n === 1 ? ['backend'] : [] }))
  }
  records.push(createProjectRecord({ numericId: 1, labels: ['roadmap'] }))
  records.push(createProjectRecord({ numericId: 2 }))
  for (const record of records) store.upsertLocalEntity(record, false)
  // Settle the lazy label cache so later assertions see only new rebuilds.
  void store.allLabels
  return store
}

describe('TaskManagerStore incremental ticket index (S6.6)', () => {
  it('replaces an edited record in its bucket without a full rebuild', () => {
    const store = seededStore()
    const spies = spyRebuilds(store)
    const prev = store.getTask('Tasks/(T-3) Task 3')!
    store.upsertLocalEntity({ ...prev, status: 'Done', priority: 'High' })
    expect(spies.ticketIndex).not.toHaveBeenCalled()
    expect(store.entitiesByTicketId.get('T-3')?.status).toBe('Done')
    expectIndexMatchesFullRebuild(store)
  })

  it('appends a new record and removes a deleted one incrementally', () => {
    const store = seededStore()
    const spies = spyRebuilds(store)
    store.upsertLocalEntity(createTaskRecord({ numericId: 9 }))
    expect(store.entitiesByTicketId.get('T-9')?.numericId).toBe(9)
    expectIndexMatchesFullRebuild(store)

    expect(store.removeLocalEntity('Tasks/(T-2) Task 2')).toBe(true)
    expect(store.entitiesByTicketId.has('T-2')).toBe(false)
    expect(store.getEntitiesByTicketId('T-2')).toEqual([])
    expectIndexMatchesFullRebuild(store)

    expect(store.removeLocalEntity('Projects/(P-2) Project 2')).toBe(true)
    expect(store.entitiesByTicketId.has('P-2')).toBe(false)
    expectIndexMatchesFullRebuild(store)
    expect(spies.ticketIndex).not.toHaveBeenCalled()
  })

  it('keeps duplicate-ID buckets ordered and re-picks the canonical entity', () => {
    const store = seededStore()
    const dupA = createTaskRecord({ numericId: 4, title: 'Dup A', status: 'Done' })
    const dupB = createTaskRecord({ numericId: 4, title: 'Dup B' })
    store.upsertLocalEntity(dupA)
    store.upsertLocalEntity(dupB)
    expect(store.getEntitiesByTicketId('T-4')).toHaveLength(3)
    expectIndexMatchesFullRebuild(store)

    // An edit keeps the record's slot in the bucket (as a full rebuild would).
    store.upsertLocalEntity({ ...dupA, priority: 'Urgent' })
    expect(store.getEntitiesByTicketId('T-4').map((e) => e.title)).toEqual(['Task 4', 'Dup A', 'Dup B'])
    expectIndexMatchesFullRebuild(store)

    // Removing the canonical entity promotes another duplicate.
    const canonical = store.entitiesByTicketId.get('T-4')!
    store.removeLocalEntity(canonical.originalName)
    expect(store.entitiesByTicketId.get('T-4')).not.toBe(canonical)
    expectIndexMatchesFullRebuild(store)

    // Removed then re-added: goes last, like a map delete + set would.
    store.upsertLocalEntity(canonical)
    expect(store.getEntitiesByTicketId('T-4').at(-1)).toBe(canonical)
    expectIndexMatchesFullRebuild(store)
  })

  it('never mutates a bucket list a caller may still hold', () => {
    const store = seededStore()
    const held = store.getEntitiesByTicketId('T-1')
    const heldCopy = [...held]
    store.upsertLocalEntity({ ...held[0], status: 'Done' })
    store.upsertLocalEntity(createTaskRecord({ numericId: 1, title: 'Another' }))
    expect(held).toEqual(heldCopy)
  })

  it('falls back to a full rebuild for a task ↔ project switch under one page name', () => {
    const store = seededStore()
    const task = store.getTask('Tasks/(T-5) Task 5')!
    const spies = spyRebuilds(store)
    const asProject = createProjectRecord({
      numericId: 5,
      originalName: task.originalName,
      lowerName: task.lowerName,
    })
    store.upsertLocalEntity(asProject)
    expect(spies.ticketIndex).toHaveBeenCalledTimes(1)
    expect(store.getTask(task.originalName)).toBeNull()
    expectIndexMatchesFullRebuild(store)
  })

  it('upsertLocalEntities applies several records incrementally with one notify', () => {
    const store = seededStore()
    const spies = spyRebuilds(store)
    const listener = vi.fn()
    store.subscribe(listener)
    const tasks = [1, 2, 3].map((n) => store.getTask(`Tasks/(T-${n}) Task ${n}`)!)
    store.upsertLocalEntities([
      ...tasks.map((t, i) => ({ ...t, order: `a${i}` })),
      createTaskRecord({ numericId: 10 }),
    ])
    expect(listener).toHaveBeenCalledTimes(1)
    expect(spies.ticketIndex).not.toHaveBeenCalled()
    expect(spies.labels).not.toHaveBeenCalled()
    expectIndexMatchesFullRebuild(store)
  })

  it('keeps full rebuilds for rename', () => {
    const store = seededStore()
    const spies = spyRebuilds(store)
    store.renameLocalEntity('Tasks/(T-2) Task 2', 'Tasks/(T-2) Renamed')
    expect(spies.ticketIndex).toHaveBeenCalledTimes(1)
    expect(store.entitiesByTicketId.get('T-2')?.title).toBe('Renamed')
    expectIndexMatchesFullRebuild(store)
  })
})

describe('TaskManagerStore label rebuild skipping (S6.6)', () => {
  it('skips rebuildLabels for edits that leave labels unchanged', () => {
    const store = seededStore()
    const spies = spyRebuilds(store)
    const prev = store.getTask('Tasks/(T-1) Task 1')!
    store.upsertLocalEntity({ ...prev, status: 'Done', priority: 'Low', order: 'a0' })
    // A fresh labels array with the same content counts as unchanged.
    store.upsertLocalEntity({ ...store.getTask(prev.originalName)!, labels: ['backend'] })
    expect([...store.allLabels].sort()).toEqual(['backend', 'roadmap'])
    expect(spies.labels).not.toHaveBeenCalled()
  })

  it('rebuilds labels (once, lazily) when an entity gains or loses a label', () => {
    const store = seededStore()
    const spies = spyRebuilds(store)
    const t2 = store.getTask('Tasks/(T-2) Task 2')!
    store.upsertLocalEntity({ ...t2, labels: ['urgent'] })
    store.upsertLocalEntity({ ...store.getTask('Tasks/(T-1) Task 1')!, labels: [] })
    expect(spies.labels).not.toHaveBeenCalled()
    expect([...store.allLabels].sort()).toEqual(['roadmap', 'urgent'])
    expect([...store.allLabels].sort()).toEqual(['roadmap', 'urgent'])
    expect(spies.labels).toHaveBeenCalledTimes(1)
  })

  it('drops a deleted entity’s labels, and skips the rebuild for an unlabeled delete', () => {
    const store = seededStore()
    const spies = spyRebuilds(store)
    store.removeLocalEntity('Tasks/(T-4) Task 4')
    void store.allLabels
    expect(spies.labels).not.toHaveBeenCalled()

    store.removeLocalEntity('Projects/(P-1) Project 1')
    expect([...store.allLabels]).toEqual(['backend'])
    expect(spies.labels).toHaveBeenCalledTimes(1)
  })

  it('keeps labelColors entries and reflects silent (notifyListeners=false) upserts', () => {
    const store = seededStore()
    store.updateGraphState({ labelColors: { design: '#f00' } })
    store.upsertLocalEntity({ ...store.getTask('Tasks/(T-3) Task 3')!, labels: ['qa'] }, false)
    expect([...store.allLabels].sort()).toEqual(['backend', 'design', 'qa', 'roadmap'])
  })

  it('a batch of label-preserving edits notifies once without a label rebuild', async () => {
    const store = seededStore()
    const spies = spyRebuilds(store)
    const listener = vi.fn()
    store.subscribe(listener)
    await store.batch(async () => {
      for (const n of [1, 2, 3]) {
        const t = store.getTask(`Tasks/(T-${n}) Task ${n}`)!
        store.upsertLocalEntity({ ...t, status: 'Done' })
        await Promise.resolve()
      }
    })
    expect(listener).toHaveBeenCalledTimes(1)
    void store.allLabels
    expect(spies.labels).not.toHaveBeenCalled()
    expect(spies.ticketIndex).not.toHaveBeenCalled()
  })

  it('graph reset clears entities and pending label changes', () => {
    const store = seededStore()
    store.upsertLocalEntity({ ...store.getTask('Tasks/(T-2) Task 2')!, labels: ['stale'] }, false)
    store.resetForGraphChange()
    expect(store.entitiesByTicketId.size).toBe(0)
    expect(store.allLabels.has('stale')).toBe(false)
    expect(store.allLabels.has('backend')).toBe(false)
  })
})
