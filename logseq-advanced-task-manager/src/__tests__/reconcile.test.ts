import { afterEach, describe, expect, it, vi } from 'vitest'
import { EntityMutations } from '../data/mutations'
import { TicketReconciler } from '../data/reconcile'
import { TaskManagerStore } from '../data/store'
import { TodoSyncManager } from '../data/todoSync'
import { extractEntityLinksFromText, parseEntityPageName } from '../model/naming'
import {
  chooseCanonicalEntity,
  classifyEditedLinkCollision,
  detectTicketConflicts,
  isPageBlocksEmpty,
} from '../model/reconcile'
import type { TaskRecord } from '../model/types'
import { createMockMutations, createMockStore } from './helpers/factories'
import { createFakeLogseq, installFakeLogseq } from './helpers/logseqFake'

function makeTask(
  numericId: number,
  title: string,
  overrides: Partial<TaskRecord> = {}
): TaskRecord {
  const originalName = title ? `Tasks/(T-${numericId}) ${title}` : `Tasks/(T-${numericId})`
  return {
    entityType: 'task',
    originalName,
    lowerName: originalName.toLowerCase(),
    ticketId: `T-${numericId}`,
    numericId,
    title,
    status: 'Todo',
    project: null,
    priority: null,
    scheduled: null,
    due: null,
    parentTask: null,
    labels: [],
    rawBlock1Content: null,
    hasPropertiesBlock: false,
    ...overrides,
  }
}

describe('reconcile model', () => {
  it('detects empty vs non-empty page block trees accurately', () => {
    // An unreadable tree is unknown, never empty (see isPageConfirmedEmpty for delete checks).
    expect(isPageBlocksEmpty(null)).toBe(false)
    expect(isPageBlocksEmpty(undefined)).toBe(false)
    expect(isPageBlocksEmpty([])).toBe(true)
    expect(isPageBlocksEmpty([{ content: '   ', children: [{ content: '' }] }])).toBe(true)
    expect(isPageBlocksEmpty([{ content: 'status:: Todo' }])).toBe(false)
    expect(isPageBlocksEmpty([{ content: '', children: [{ content: 'Note' }] }])).toBe(false)
  })

  it('prefers entity with properties block as canonical winner', () => {
    const stub = makeTask(1, 'Task 2', { hasPropertiesBlock: false, rawBlock1Content: null })
    const canonical = makeTask(1, 'Task 1', {
      hasPropertiesBlock: true,
      rawBlock1Content: 'status:: In Progress',
    })
    expect(chooseCanonicalEntity([stub, canonical]).originalName).toBe('Tasks/(T-1) Task 1')
  })

  it('detects duplicate ticket IDs across entities without false positives', () => {
    const t1Real = makeTask(1, 'Task 1', { hasPropertiesBlock: true })
    const t1Dup = makeTask(1, 'Task 2', { hasPropertiesBlock: false })
    const t2 = makeTask(2, 'Unique task', { hasPropertiesBlock: true })

    const conflicts = detectTicketConflicts([t1Dup, t2, t1Real])
    expect(conflicts).toHaveLength(1)
    expect(conflicts[0].ticketId).toBe('T-1')
    expect(conflicts[0].canonical.originalName).toBe('Tasks/(T-1) Task 1')
    expect(conflicts[0].duplicates.map((d) => d.originalName)).toEqual(['Tasks/(T-1) Task 2'])
  })

  it('classifies plain-markdown link rename onto an empty stub as auto-rename-stub', () => {
    const canonical = makeTask(1, 'Task 1', { hasPropertiesBlock: true })
    const parsedLink = parseEntityPageName('Tasks/(T-1) Task 2')!
    const allLinksInBlock = extractEntityLinksFromText('Work on [[Tasks/(T-1) Task 2]] today')

    const decision = classifyEditedLinkCollision({
      parsedLink,
      allLinksInBlock,
      existingForTicket: [canonical],
      canonicalStillExists: true,
      targetPageIsEmpty: true,
    })

    expect(decision).toEqual({
      action: 'auto-rename-stub',
      from: canonical,
      to: parsedLink,
      sanitizedTitle: 'Task 2',
    })
  })

  it('flags a conflict instead of auto-renaming when both links exist in the same block', () => {
    const canonical = makeTask(1, 'Task 1', { hasPropertiesBlock: true })
    const parsedLink = parseEntityPageName('Tasks/(T-1) Task 2')!
    const allLinksInBlock = extractEntityLinksFromText(
      '[[Tasks/(T-1) Task 1]] and [[Tasks/(T-1) Task 2]]'
    )

    const decision = classifyEditedLinkCollision({
      parsedLink,
      allLinksInBlock,
      existingForTicket: [canonical],
      canonicalStillExists: true,
      targetPageIsEmpty: true,
    })

    expect(decision).toEqual({
      action: 'conflict',
      canonical,
      duplicate: parsedLink,
      reason: 'same-block-both',
    })
  })

  it('flags a conflict when the duplicate page already has content', () => {
    const canonical = makeTask(1, 'Task 1', { hasPropertiesBlock: true })
    const parsedLink = parseEntityPageName('Tasks/(T-1) Task 2')!

    const decision = classifyEditedLinkCollision({
      parsedLink,
      allLinksInBlock: [parsedLink],
      existingForTicket: [canonical],
      canonicalStillExists: true,
      targetPageIsEmpty: false,
    })

    expect(decision).toEqual({
      action: 'conflict',
      canonical,
      duplicate: parsedLink,
      reason: 'non-empty-duplicate',
    })
  })

  it('classifies missing canonical page as external-rename', () => {
    const canonical = makeTask(1, 'Task 1', { hasPropertiesBlock: true })
    const parsedLink = parseEntityPageName('Tasks/(T-1) Task 2')!

    const decision = classifyEditedLinkCollision({
      parsedLink,
      allLinksInBlock: [parsedLink],
      existingForTicket: [canonical],
      canonicalStillExists: false,
      targetPageIsEmpty: false,
    })

    expect(decision).toEqual({
      action: 'external-rename',
      from: canonical,
      to: parsedLink,
    })
  })

  it('tracks duplicate ticket IDs in TaskManagerStore without clobbering canonical entity', () => {
    const store = new TaskManagerStore()
    const canonical = makeTask(1, 'Task 1', {
      hasPropertiesBlock: true,
      rawBlock1Content: 'status:: In Progress',
    })
    const stub = makeTask(1, 'Task 2', { hasPropertiesBlock: false })

    store.upsertLocalEntity(canonical, false)
    store.upsertLocalEntity(stub, false)

    expect(store.entitiesByTicketId.get('T-1')?.originalName).toBe('Tasks/(T-1) Task 1')
    expect(store.getEntitiesByTicketId('T-1')).toHaveLength(2)
    expect(store.getDuplicateTicketConflicts()).toHaveLength(1)

    store.removeLocalEntity(stub.originalName, false)
    expect(store.getEntitiesByTicketId('T-1')).toHaveLength(1)
    expect(store.getDuplicateTicketConflicts()).toHaveLength(0)
    expect(store.entitiesByTicketId.get('T-1')?.originalName).toBe('Tasks/(T-1) Task 1')
  })

  it('rewrites references returned with object-shaped DataScript UUIDs', async () => {
    const canonical = makeTask(1, 'Task 1', { hasPropertiesBlock: true })
    const content = 'See [[Tasks/(T-1) Task 2]]'
    const fake = createFakeLogseq({
      pages: [{ name: 'Notes', blocks: [{ uuid: 'ref-block', content }] }],
    })
    fake.DB.datascriptQuery.mockResolvedValueOnce([[{ $uuid$: 'ref-block' }, content]])
    const restore = installFakeLogseq(fake)
    try {
      const store = createMockStore({ tasks: [canonical] })
      const reconciler = new TicketReconciler(store, createMockMutations({}, { store }), {
        showToast: vi.fn(),
      })

      await reconciler.resolveByKeepingCanonical(canonical, 'Tasks/(T-1) Task 2')

      expect(fake.inspect.contents('Notes')).toEqual(['See [[Tasks/(T-1) Task 1]]'])
      const [query, ...inputs] = fake.DB.datascriptQuery.mock.calls[0] ?? []
      expect(inputs).toEqual([])
      expect(query).toContain('[?p :block/name "tasks/(t-1) task 2"]')
    } finally {
      restore()
    }
  })

  describe('renamePagePreservingRoute', () => {
    const origLogseq = (globalThis as Record<string, unknown>).logseq

    afterEach(() => {
      if (origLogseq === undefined) {
        delete (globalThis as Record<string, unknown>).logseq
      } else {
        ;(globalThis as Record<string, unknown>).logseq = origLogseq
      }
    })

    it('restores previous page when renamePage redirects away from another page', async () => {
      let currentPage: { originalName: string } | null = { originalName: 'Nov 26th, 2026' }
      const replaceState = vi.fn()
      const renamePage = vi.fn(async (_oldName: string, newName: string) => {
        currentPage = { originalName: newName }
      })

      ;(globalThis as Record<string, unknown>).logseq = {
        Editor: {
          getCurrentPage: vi.fn(async () => currentPage),
          renamePage,
        },
        App: {
          onRouteChanged: vi.fn(() => () => {}),
          replaceState,
        },
      }

      const store = new TaskManagerStore()
      const mutations = new EntityMutations(store, new TodoSyncManager(store))
      await mutations.renamePagePreservingRoute('Tasks/(T-1) Task 1', 'Tasks/(T-1) Task 2')

      expect(renamePage).toHaveBeenCalledWith('Tasks/(T-1) Task 1', 'Tasks/(T-1) Task 2')
      expect(replaceState).toHaveBeenCalledWith('page', { name: 'Nov 26th, 2026' })
    })

    it('restores home route when renamePage redirects away from Journals stream', async () => {
      let currentPage: { originalName: string } | null = null
      const replaceState = vi.fn()
      const renamePage = vi.fn(async (_oldName: string, newName: string) => {
        currentPage = { originalName: newName }
      })

      ;(globalThis as Record<string, unknown>).logseq = {
        Editor: {
          getCurrentPage: vi.fn(async () => currentPage),
          renamePage,
        },
        App: {
          onRouteChanged: vi.fn(() => () => {}),
          replaceState,
        },
      }

      const store = new TaskManagerStore()
      const mutations = new EntityMutations(store, new TodoSyncManager(store))
      await mutations.renamePagePreservingRoute('Tasks/(T-1) Task 1', 'Tasks/(T-1) Task 2')

      expect(replaceState).toHaveBeenCalledWith('home')
    })
  })
})
