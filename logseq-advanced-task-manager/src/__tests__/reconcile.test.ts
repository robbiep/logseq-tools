import type { BlockEntity, BlockUUIDTuple } from '@logseq/libs/dist/LSPlugin'
import { afterEach, describe, expect, it, type Mock, vi } from 'vitest'
import { isGraphChangedError } from '../data/graphChanged'
import { EntityMutations } from '../data/mutations'
import { TicketReconciler, type TicketReconcilerCallbacks } from '../data/reconcile'
import { TaskManagerStore } from '../data/store'
import { TodoSyncManager } from '../data/todoSync'
import { parseBlock1Meta, serializeBlock1MetaComment } from '../model/latmBlock1'
import { extractEntityLinksFromText, parseEntityPageName } from '../model/naming'
import {
  chooseCanonicalEntity,
  classifyEditedLinkCollision,
  detectTicketConflicts,
  isPageBlocksEmpty,
} from '../model/reconcile'
import type { TaskRecord } from '../model/types'
import {
  createMockMutations,
  createMockStore,
  createProjectRecord,
  createTaskRecord,
} from './helpers/factories'
import {
  createFakeLogseq,
  type FakeLogseq,
  type FakeBlockSeed,
  type FakePageSeed,
  answerEmptinessQueries,
  installFakeLogseq,
} from './helpers/logseqFake'

function makeTask(
  numericId: number,
  title: string,
  overrides: Partial<TaskRecord> = {}
): TaskRecord {
  const originalName = title ? `Tasks/(T-${numericId}) ${title}` : `Tasks/(T-${numericId})`
  return {
    entityType: 'task',
    order: null,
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
    statusHistory: [],
    propsExpanded: false,
    tasksExpanded: false,
    customProperties: {},
    commentCount: 0,
    commentsBlockUuid: null,
    ...overrides,
  }
}


/** Records that `blockUuid`'s inline link edit renamed `ticketId` away from `fromName` (M-05). */
function recordInlineRename(
  reconciler: TicketReconciler,
  blockUuid: string,
  ticketId: string,
  fromName: string
): void {
  ;(
    reconciler as unknown as { inlineRenamedBlocks: Map<string, { ticketId: string; fromLower: string }> }
  ).inlineRenamedBlocks.set(blockUuid.toLowerCase(), { ticketId, fromLower: fromName.toLowerCase() })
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
      const restoring = vi.fn(() => expect(replaceState).not.toHaveBeenCalled())
      mutations.setRouteRestoringListener(restoring)
      await mutations.renamePagePreservingRoute('Tasks/(T-1) Task 1', 'Tasks/(T-1) Task 2')

      expect(renamePage).toHaveBeenCalledWith('Tasks/(T-1) Task 1', 'Tasks/(T-1) Task 2')
      expect(restoring.mock.calls).toEqual([['Nov 26th, 2026']])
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

    it('T-02: only an exact route to the new name counts as the rename redirect', async () => {
      const currentPage = { originalName: 'Nov 26th, 2026' }
      const replaceState = vi.fn()
      let routeListener: ((e: { path: string }) => void) | null = null
      ;(globalThis as Record<string, unknown>).logseq = {
        Editor: { getCurrentPage: vi.fn(async () => currentPage), renamePage: vi.fn(async () => {}) },
        App: {
          onRouteChanged: vi.fn((cb: (e: { path: string }) => void) => {
            routeListener = cb
            return () => (routeListener = null)
          }),
          replaceState,
        },
      }
      const store = new TaskManagerStore()
      const mutations = new EntityMutations(store, new TodoSyncManager(store))
      await mutations.renamePagePreservingRoute('Projects/(P-1) Old', 'Projects/(P-1) Core')

      // The user opens a different page whose name merely contains the new name.
      routeListener!({ path: `/page/${encodeURIComponent('Projects/(P-1) Core V2')}` })
      await new Promise((r) => setTimeout(r, 0))
      expect(replaceState).not.toHaveBeenCalled()

      routeListener!({ path: `/page/${encodeURIComponent('projects/(p-1) core')}` })
      await new Promise((r) => setTimeout(r, 0))
      expect(replaceState).toHaveBeenCalledWith('page', { name: 'Nov 26th, 2026' })
    })

    describe('never restores a page name that a rename made stale (DT-2)', () => {
      function installRouteFake(current: { originalName: string } | null) {
        let currentPage = current
        const replaceState = vi.fn()
        const renamePage = vi.fn(async (_oldName: string, newName: string) => {
          currentPage = { originalName: newName }
          window.location.hash = `#/page/${encodeURIComponent(newName)}`
        })
        ;(globalThis as Record<string, unknown>).logseq = {
          Editor: { getCurrentPage: vi.fn(async () => currentPage), renamePage },
          App: { onRouteChanged: vi.fn(() => () => {}), replaceState },
        }
        return { replaceState, renamePage }
      }

      afterEach(() => {
        window.location.hash = ''
      })

      it('keeps the redirect when the URL still names an older name of the renamed entity', async () => {
        // The URL lags behind an earlier rename, so `getCurrentPage` finds no page.
        window.location.hash = `#/page/${encodeURIComponent('Tasks/(T-1) Task 0')}`
        const { replaceState } = installRouteFake(null)
        const store = new TaskManagerStore()
        const mutations = new EntityMutations(store, new TodoSyncManager(store))

        await mutations.renamePagePreservingRoute('Tasks/(T-1) Task 1', 'Tasks/(T-1) Task 2')

        expect(replaceState).not.toHaveBeenCalled()
        expect(window.location.hash).toContain(encodeURIComponent('Tasks/(T-1) Task 2'))
      })

      it('restores the canonical page when its duplicate is renamed onto a new ID', async () => {
        // `resolveByReassigningNewId` renames the duplicate while the user views canonical.
        const canonicalName = 'Tasks/(T-5) Alpha'
        window.location.hash = `#/page/${encodeURIComponent(canonicalName)}`
        const { replaceState } = installRouteFake({ originalName: canonicalName })
        const store = new TaskManagerStore()
        store.upsertLocalEntity(createTaskRecord({ numericId: 5, title: 'Alpha' }))
        store.upsertLocalEntity(createTaskRecord({ numericId: 5, title: 'Beta' }))
        const mutations = new EntityMutations(store, new TodoSyncManager(store))

        await mutations.renamePagePreservingRoute('Tasks/(T-5) Beta', 'Tasks/(T-9) Beta')

        expect(replaceState).toHaveBeenCalledWith('page', { name: canonicalName })
      })

      it('restores another renamed entity under its current name', async () => {
        window.location.hash = `#/page/${encodeURIComponent('Projects/(P-3) Old')}`
        const { replaceState } = installRouteFake({ originalName: 'Projects/(P-3) Old' })
        const store = new TaskManagerStore()
        store.upsertLocalEntity(createProjectRecord({ numericId: 3, title: 'New' }))
        const mutations = new EntityMutations(store, new TodoSyncManager(store))

        await mutations.renamePagePreservingRoute('Tasks/(T-1) Task 1', 'Tasks/(T-1) Task 2')

        expect(replaceState).toHaveBeenCalledWith('page', { name: 'Projects/(P-3) New' })
      })
    })
  })
})

// ---------------------------------------------------------------------------
// TicketReconciler behavior (createFakeLogseq + real store / spied mutations)
// ---------------------------------------------------------------------------

const CANON = 'Tasks/(T-1) Task 1'
const DUP = 'Tasks/(T-1) Task 2'

/** Depth-first block UUIDs of a page's block tree. */
function treeUuids(blocks: Array<BlockEntity | BlockUUIDTuple> | undefined): string[] {
  return (blocks ?? []).flatMap((b) => {
    if (Array.isArray(b)) throw new Error('expected a fully expanded block tree')
    return [b.uuid, ...treeUuids(b.children)]
  })
}

/**
 * Routes the fake's Datalog queries: `refs` answers the `:block/refs` reference lookup, and every
 * page in `confirmEmpty` resolves through `isPageConfirmedEmpty`'s uuid/content cross-check as an
 * existing page without content.
 */
function routeDatalog(
  fake: FakeLogseq,
  opts: { refs?: Array<[string, string]>; confirmEmpty?: string[] } = {}
): void {
  fake.DB.datascriptQuery.mockImplementation(async (query: string) => {
    if (query.includes(':block/refs')) return opts.refs ?? []
    for (const name of opts.confirmEmpty ?? []) {
      if (!query.includes(JSON.stringify(name.toLowerCase()))) continue
      if (query.includes('?uuid-str')) return [[fake.inspect.page(name)!.uuid]]
      return []
    }
    return []
  })
}

describe('TicketReconciler', () => {
  let fake: FakeLogseq
  let restore: () => void
  let store: TaskManagerStore
  let mutations: EntityMutations
  let reconciler: TicketReconciler
  let callbacks: {
    showToast: Mock<TicketReconcilerCallbacks['showToast']>
    onConflictDetected: Mock<NonNullable<TicketReconcilerCallbacks['onConflictDetected']>>
    onRenameCompleted: Mock<NonNullable<TicketReconcilerCallbacks['onRenameCompleted']>>
  }
  const canonical = createTaskRecord({ numericId: 1, title: 'Task 1' })

  function setup(pages: FakePageSeed[]): void {
    fake = createFakeLogseq({ pages })
    restore = installFakeLogseq(fake)
    store = createMockStore({ tasks: [canonical] })
    mutations = createMockMutations({}, { store })
    callbacks = { showToast: vi.fn(), onConflictDetected: vi.fn(), onRenameCompleted: vi.fn() }
    reconciler = new TicketReconciler(store, mutations, callbacks)
  }

  afterEach(() => {
    reconciler?.destroy()
    restore?.()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  const CANON_PAGE: FakePageSeed = {
    name: CANON,
    blocks: [
      { content: 'status:: In Progress', uuid: 'canon-props' },
      { content: 'Existing note', uuid: 'e1' },
    ],
  }
  const DUP_PAGE: FakePageSeed = {
    name: DUP,
    blocks: [
      { content: 'status:: Todo', uuid: 'dup-props' },
      { content: 'Note A', uuid: 'n1', children: [{ content: 'Sub A', uuid: 'n1a' }] },
      { content: '  ', uuid: 'blank' },
      { content: 'Note B', uuid: 'n2' },
    ],
  }
  const REF_PAGE: FakePageSeed = {
    name: 'Refs',
    blocks: [{ content: 'see ((n1a))', uuid: 'ref-block' }],
  }

  describe('resolveByRenamingCanonical', () => {
    it('moves non-property notes and their children to canonical with UUIDs intact', async () => {
      setup([CANON_PAGE, DUP_PAGE, REF_PAGE])

      await reconciler.resolveByRenamingCanonical(canonical, DUP, 'Task 2')

      // Block 1 properties and the blank placeholder bullet stay behind.
      expect(treeUuids(fake.inspect.blocks(CANON))).toEqual(['canon-props', 'e1', 'n1', 'n1a', 'n2'])
      expect(fake.inspect.block('n1a')?.page.id).toBe(fake.inspect.page(CANON)?.id)
      expect(fake.inspect.contents('Refs')).toEqual(['see ((n1a))'])
      expect(fake.Editor.insertBatchBlock).not.toHaveBeenCalled()
      expect(fake.inspect.page(DUP)).toBeNull()
      expect(mutations.renameEntity).toHaveBeenCalledWith(CANON, 'Task 2')
    })

    it('moves notes onto a canonical page that has no blocks', async () => {
      setup([{ name: CANON, blocks: [] }, DUP_PAGE])

      await reconciler.resolveByRenamingCanonical(canonical, DUP, 'Task 2')

      expect(treeUuids(fake.inspect.blocks(CANON))).toEqual(['n1', 'n1a', 'n2'])
      expect(fake.inspect.page(DUP)).toBeNull()
    })

    it('deletes a duplicate holding only properties without moving anything', async () => {
      setup([CANON_PAGE, { name: DUP, blocks: ['status:: Todo', ''] }])

      await reconciler.resolveByRenamingCanonical(canonical, DUP, 'Task 2')

      expect(fake.Editor.moveBlock).not.toHaveBeenCalled()
      expect(treeUuids(fake.inspect.blocks(CANON))).toEqual(['canon-props', 'e1'])
      expect(fake.inspect.page(DUP)).toBeNull()
    })

    it('merges the duplicate\'s Block 1 history into canonical\'s Block 1 and moves only user notes', async () => {
      const t = (at: string, from: string | null, to: string) => ({ at, from, to })
      const canonHistory = [t('2026-11-01 09:00', null, 'Todo'), t('2026-11-02 09:00', 'Todo', 'In Progress')]
      const dupHistory = [t('2026-11-03 09:00', null, 'Todo'), canonHistory[1]]
      const canonBlock1 = `status:: In Progress\n${serializeBlock1MetaComment({ order: null, history: canonHistory })}`
      setup([
        {
          name: CANON,
          blocks: [
            { content: canonBlock1, uuid: 'canon-props' },
            { content: 'Existing note', uuid: 'e1' },
          ],
        },
        {
          name: DUP,
          blocks: [
            {
              content: `status:: Todo\n${serializeBlock1MetaComment({ order: null, history: dupHistory })}`,
              uuid: 'dup-props',
            },
            ...(DUP_PAGE.blocks as FakeBlockSeed[]).slice(1),
          ],
        },
      ])
      store.upsertLocalEntity({ ...canonical, rawBlock1Content: canonBlock1 })

      await reconciler.resolveByRenamingCanonical(store.getTask(CANON)!, DUP, 'Task 2')

      // The duplicate's Block 1 (with its history) was never moved as a note.
      expect(fake.Editor.moveBlock.mock.calls.map((c) => c[0])).toEqual(['n1', 'n2'])
      expect(treeUuids(fake.inspect.blocks(CANON))).toEqual(['canon-props', 'e1', 'n1', 'n1a', 'n2'])
      expect(parseBlock1Meta(fake.inspect.block('canon-props')!.content).history).toEqual([
        ...canonHistory,
        dupHistory[0],
      ])
      expect(fake.inspect.page(DUP)).toBeNull()
    })

    const expectNothingDeletedOrRenamed = () => {
      expect(fake.Editor.deletePage).not.toHaveBeenCalled()
      expect(fake.inspect.page(DUP)).not.toBeNull()
      expect(mutations.renameEntity).not.toHaveBeenCalled()
    }

    it('aborts without deleting the duplicate when its blocks are unreadable', async () => {
      setup([CANON_PAGE, DUP_PAGE])
      fake.Editor.getPageBlocksTree.mockResolvedValueOnce(null as unknown as BlockEntity[])

      await expect(reconciler.resolveByRenamingCanonical(canonical, DUP, 'Task 2')).rejects.toThrow(
        /Could not read the notes/
      )
      expectNothingDeletedOrRenamed()
      expect(fake.Editor.moveBlock).not.toHaveBeenCalled()
    })

    it('aborts without deleting the duplicate when moveBlock throws', async () => {
      setup([CANON_PAGE, DUP_PAGE])
      const move = fake.Editor.moveBlock.getMockImplementation()!
      fake.Editor.moveBlock
        .mockImplementationOnce(move)
        .mockRejectedValueOnce(new Error('outliner busy'))

      await expect(reconciler.resolveByRenamingCanonical(canonical, DUP, 'Task 2')).rejects.toThrow(
        /Could not move the notes.*outliner busy.*nothing was renamed or deleted/
      )
      expectNothingDeletedOrRenamed()
      // The note moved before the failure is on canonical; the rest stays on the duplicate.
      expect(treeUuids(fake.inspect.blocks(CANON))).toEqual(['canon-props', 'e1', 'n1', 'n1a'])
      expect(treeUuids(fake.inspect.blocks(DUP))).toEqual(['dup-props', 'blank', 'n2'])
    })

    it('aborts without deleting the duplicate when the moves cannot be confirmed', async () => {
      setup([CANON_PAGE, DUP_PAGE])
      fake.Editor.moveBlock.mockResolvedValue(undefined)

      await expect(reconciler.resolveByRenamingCanonical(canonical, DUP, 'Task 2')).rejects.toThrow(
        /could not be confirmed/
      )
      expectNothingDeletedOrRenamed()
    })

    it('stops before deleting the duplicate when the graph changes mid-merge', async () => {
      setup([CANON_PAGE, DUP_PAGE])
      const move = fake.Editor.moveBlock.getMockImplementation()!
      fake.Editor.moveBlock.mockImplementationOnce(async (...args) => {
        await move(...args)
        store.resetForGraphChange()
      })

      const err = await reconciler
        .resolveByRenamingCanonical(canonical, DUP, 'Task 2')
        .catch((e: unknown) => e)

      expect(isGraphChangedError(err)).toBe(true)
      expect(fake.Editor.moveBlock).toHaveBeenCalledTimes(1)
      expectNothingDeletedOrRenamed()
    })
  })

  describe('resolveByKeepingCanonical', () => {
    it('rewrites references to canonical and deletes a confirmed-empty duplicate', async () => {
      setup([
        CANON_PAGE,
        { name: DUP, blocks: [''] },
        { name: 'Notes', blocks: [{ content: `See [[${DUP}]]`, uuid: 'ref-1' }] },
      ])
      routeDatalog(fake, { refs: [['ref-1', `See [[${DUP}]]`]], confirmEmpty: [DUP] })

      await reconciler.resolveByKeepingCanonical(canonical, DUP)

      expect(fake.inspect.contents('Notes')).toEqual([`See [[${CANON}]]`])
      expect(fake.inspect.page(DUP)).toBeNull()
      expect(callbacks.showToast).toHaveBeenCalledWith(expect.stringMatching(/Restored links/), 'info')
    })

    it('keeps a duplicate whose emptiness is not confirmed', async () => {
      setup([CANON_PAGE, { name: DUP, blocks: [''] }])
      // No Datalog confirmation: an apparently blank tree may be stale.

      await reconciler.resolveByKeepingCanonical(canonical, DUP)

      expect(fake.Editor.deletePage).not.toHaveBeenCalled()
      expect(fake.inspect.page(DUP)).not.toBeNull()
    })

    it('keeps a non-empty duplicate and refreshes both pages', async () => {
      setup([CANON_PAGE, DUP_PAGE])
      routeDatalog(fake, { confirmEmpty: [DUP] })

      await reconciler.resolveByKeepingCanonical(canonical, DUP)

      expect(fake.Editor.deletePage).not.toHaveBeenCalled()
      expect(treeUuids(fake.inspect.blocks(DUP))).toContain('n1')
      expect(store.refreshPages).toHaveBeenCalledWith([DUP, CANON])
      expect(callbacks.showToast).toHaveBeenCalledWith(
        expect.stringMatching(/kept non-empty duplicate/),
        'info'
      )
    })
  })

  describe('resolveByReassigningNewId', () => {
    it('allocates a new ID, renames the duplicate, repairs references, and refreshes', async () => {
      setup([CANON_PAGE, DUP_PAGE])
      const dupRecord = createTaskRecord({ numericId: 1, title: 'Task 2', hasPropertiesBlock: false })
      store.upsertLocalEntity(dupRecord, false)
      vi.mocked(mutations.renamePagePreservingRoute).mockImplementation((from, to) =>
        fake.Editor.renamePage(from, to)
      )

      const res = await reconciler.resolveByReassigningNewId(DUP, 'task', 'Task 2')

      const newName = 'Tasks/(T-2) Task 2'
      expect(res).toEqual({ newPageName: newName, ticketId: 'T-2' })
      const epoch = store.graphEpoch
      expect(mutations.allocateUniquePageName).toHaveBeenCalledWith('task', 'Task 2', epoch)
      expect(mutations.renamePagePreservingRoute).toHaveBeenCalledWith(DUP, newName, epoch)
      expect(mutations.repairReferencesAfterRename).toHaveBeenCalledWith('task', DUP, newName, epoch)
      expect(store.getEntitiesByTicketId('T-1').map((e) => e.originalName)).toEqual([CANON])
      expect(store.refreshPages).toHaveBeenCalledWith([newName])
      expect(callbacks.showToast).toHaveBeenCalledWith(
        'Reassigned duplicate to T-2 "Task 2"',
        'success'
      )
    })
  })

  describe('metadata preservation across dedupe (real store + mutations)', () => {
    it('resolveByKeepingCanonical deletes an empty duplicate and keeps canonical Block 1 metadata intact', async () => {
      const canonHistory = [{ at: '2026-11-01 09:00', from: null, to: 'In Progress' }]
      const canonMeta = serializeBlock1MetaComment({
        order: 'a0V',
        history: canonHistory,
        propsExpanded: true,
        tasksExpanded: true,
      })
      const canonBlock1 = `status:: In Progress\nedited:: 2026-11-02 10:00\n${canonMeta}`
      const localFake = createFakeLogseq({
        pages: [
          { name: CANON, uuid: 'canon-u', blocks: [{ content: canonBlock1, uuid: 'cb1' }] },
          { name: DUP, uuid: 'dup-u', blocks: [{ content: '', uuid: 'db1' }] },
          { name: 'Notes', blocks: [{ content: `See [[${DUP}]]`, uuid: 'ref-1' }] },
        ],
      })
      const localRestore = installFakeLogseq(localFake)
      try {
        routeDatalog(localFake, { refs: [['ref-1', `See [[${DUP}]]`]], confirmEmpty: [DUP] })
        const realStore = new TaskManagerStore()
        await realStore.hydrate()
        await realStore.refreshPages([CANON])
        const realMutations = new EntityMutations(realStore, new TodoSyncManager(realStore))
        const realReconciler = new TicketReconciler(realStore, realMutations, { showToast: vi.fn() })

        await realReconciler.resolveByKeepingCanonical(realStore.getTask(CANON)!, DUP)

        expect(localFake.inspect.page(DUP)).toBeNull()
        expect(localFake.inspect.contents('Notes')).toEqual([`See [[${CANON}]]`])
        expect(localFake.inspect.contents(CANON)[0]).toBe(canonBlock1)
        const kept = realStore.getTask(CANON)!
        expect(kept).toMatchObject({
          propsExpanded: true,
          tasksExpanded: true,
          order: 'a0V',
          editedAt: '2026-11-02 10:00',
          statusHistory: canonHistory,
        })
        realReconciler.destroy()
      } finally {
        localRestore()
      }
    })

    it('resolveByReassigningNewId keeps canonical and reassigned duplicate metadata isolated without clobbering', async () => {
      const canonHistory = [{ at: '2026-11-01 09:00', from: null, to: 'In Progress' }]
      const dupHistory = [{ at: '2026-11-03 11:00', from: null, to: 'Todo' }]
      const canonBlock1 = `status:: In Progress\nedited:: 2026-11-02 10:00\n${serializeBlock1MetaComment({
        order: 'a0V',
        history: canonHistory,
        propsExpanded: true,
        tasksExpanded: false,
      })}`
      const dupBlock1 = `status:: Todo\nedited:: 2026-11-03 11:30\n${serializeBlock1MetaComment({
        order: 'b1K',
        history: dupHistory,
        propsExpanded: false,
        tasksExpanded: true,
      })}`
      const localFake = createFakeLogseq({
        pages: [
          { name: CANON, uuid: 'canon-u', blocks: [{ content: canonBlock1, uuid: 'cb1' }] },
          { name: DUP, uuid: 'dup-u', blocks: [{ content: dupBlock1, uuid: 'db1' }] },
        ],
      })
      const localRestore = installFakeLogseq(localFake)
      try {
        answerEmptinessQueries(localFake)
        const realStore = new TaskManagerStore()
        await realStore.hydrate()
        await realStore.refreshPages([CANON, DUP])
        const realMutations = new EntityMutations(realStore, new TodoSyncManager(realStore))
        const realReconciler = new TicketReconciler(realStore, realMutations, { showToast: vi.fn() })

        const res = await realReconciler.resolveByReassigningNewId(DUP, 'task', 'Task 2')
        expect(res.newPageName).toBe('Tasks/(T-2) Task 2')

        expect(localFake.inspect.contents(CANON)[0]).toBe(canonBlock1)
        expect(localFake.inspect.contents(res.newPageName)[0]).toBe(dupBlock1)
        expect(realStore.getTask(CANON)).toMatchObject({
          propsExpanded: true,
          tasksExpanded: false,
          order: 'a0V',
          statusHistory: canonHistory,
        })
        expect(realStore.getTask(res.newPageName)).toMatchObject({
          propsExpanded: false,
          tasksExpanded: true,
          order: 'b1K',
          statusHistory: dupHistory,
        })
        expect(realStore.getTask(DUP)).toBeNull()
        expect(realStore.getEntitiesByTicketId('T-1').map((e) => e.originalName)).toEqual([CANON])
        expect(realStore.getEntitiesByTicketId('T-2').map((e) => e.originalName)).toEqual([res.newPageName])
        realReconciler.destroy()
      } finally {
        localRestore()
      }
    })
  })

  describe('handleChangedBlocks', () => {
    const journalWith = (content: string): FakePageSeed => ({
      name: 'Dec 2nd, 2026',
      journal: true,
      blocks: [{ content, uuid: 'b1' }],
    })
    const changed = () => [fake.inspect.block('b1')!]

    it('auto-renames canonical when a link is edited onto a missing stub', async () => {
      setup([CANON_PAGE, journalWith(`Work on [[${DUP}]]`)])

      await reconciler.handleChangedBlocks(changed(), null)

      expect(mutations.renameEntity).toHaveBeenCalledWith(CANON, 'Task 2')
      // The mock rename resolves to the new page name, which the edited link already uses.
      expect(fake.inspect.block('b1')?.content).toBe(`Work on [[${DUP}]]`)
      expect(callbacks.onRenameCompleted).toHaveBeenCalledWith(canonical.lowerName, DUP)
      expect(callbacks.onConflictDetected).not.toHaveBeenCalled()
    })

    it('never takes a stray `]` typed after a link as a rename, unlike real brackets', async () => {
      setup([CANON_PAGE, journalWith(`See [[${CANON}]]] now`)])
      await reconciler.handleChangedBlocks(changed(), null)
      expect(mutations.renameEntity).not.toHaveBeenCalled()
      expect(callbacks.onConflictDetected).not.toHaveBeenCalled()

      await fake.Editor.updateBlock('b1', 'See [[Tasks/(T-1) Task [1]]] now')
      await reconciler.handleChangedBlocks(changed(), null)
      expect(mutations.renameEntity).toHaveBeenCalledWith(CANON, 'Task [1]')
    })

    it('ignores a link to a uuid-less page at a name just renamed away from (DT-5)', async () => {
      // Logseq left a uuid-less page at the old name; a block still naming it is no rename request.
      setup([CANON_PAGE, { name: DUP, noUuid: true }, journalWith(`Work on [[${DUP}]]`)])
      vi.spyOn(mutations, 'renamedFromAt').mockImplementation((name) =>
        name.toLowerCase() === DUP.toLowerCase() ? Date.now() : null
      )

      await reconciler.handleChangedBlocks(changed(), null)

      expect(mutations.renameEntity).not.toHaveBeenCalled()
      expect(fake.Editor.deletePage).not.toHaveBeenCalled()
      expect(callbacks.onConflictDetected).not.toHaveBeenCalled()
    })

    describe('a uuid-less page at a name just renamed away from, in a block the user changed (DT-5)', () => {
      function arrange(): void {
        setup([
          CANON_PAGE,
          { name: DUP, noUuid: true },
          { name: 'Notes', blocks: [{ content: `related:: [[${DUP}]]`, uuid: 'b1' }] },
        ])
        answerEmptinessQueries(fake)
        // Renamed away from DUP a second ago, i.e. before the block changes below.
        vi.spyOn(mutations, 'renamedFromAt').mockReturnValue(Date.now() - 1000)
      }

      it('renames back on an undo/redo of the block whose inline edit renamed it (M-05)', async () => {
        arrange()
        // b1's inline edit renamed T-1 from DUP to CANON.
        recordInlineRename(reconciler, 'b1', 'T-1', DUP)

        await reconciler.handleChangedBlocks(changed(), null, { historyUuids: ['b1'] })

        expect(mutations.renameEntity).toHaveBeenCalledWith(CANON, 'Task 2')
      })

      it('never renames on an undo/redo of a block with no recorded inline rename (M-05)', async () => {
        arrange()

        await reconciler.handleChangedBlocks(changed(), null, { historyUuids: ['b1'] })

        expect(mutations.renameEntity).not.toHaveBeenCalled()
        expect(fake.Editor.deletePage).not.toHaveBeenCalled()
        expect(callbacks.onConflictDetected).not.toHaveBeenCalled()
      })

      it('ignores the block when it was changed before the rename (M-06)', async () => {
        arrange()
        vi.spyOn(mutations, 'renamedFromAt').mockReturnValue(Date.now() + 60_000)
        fake.state.editingBlockUuid = 'b1'
        await reconciler.handleChangedBlocks(changed(), null)
        fake.state.editingBlockUuid = null

        await reconciler.flushDeferred(null)

        expect(mutations.renameEntity).not.toHaveBeenCalled()
      })

      it('renames back once the user finishes typing the old title', async () => {
        arrange()
        fake.state.editingBlockUuid = 'b1'

        await reconciler.handleChangedBlocks(changed(), null)
        expect(mutations.renameEntity).not.toHaveBeenCalled()

        fake.state.editingBlockUuid = null
        await reconciler.flushDeferred(null)
        expect(mutations.renameEntity).toHaveBeenCalledWith(CANON, 'Task 2')
      })
    })

    it('renames when a page-properties link is typed onto a new name (uuid-less page, DT-5)', async () => {
      // Logseq creates the pages a page-properties block links without a uuid: typing the new
      // title there is a rename request like typing it anywhere else.
      setup([
        CANON_PAGE,
        { name: DUP, noUuid: true },
        { name: 'Notes', blocks: [{ content: `related:: [[${DUP}]]`, uuid: 'b1' }] },
      ])
      answerEmptinessQueries(fake)

      await reconciler.handleChangedBlocks(changed(), null)

      expect(mutations.renameEntity).toHaveBeenCalledWith(CANON, 'Task 2')
      expect(fake.inspect.page(DUP)).toBeNull()
      expect(callbacks.onConflictDetected).not.toHaveBeenCalled()
    })

    it('reports a conflict when the linked duplicate page has notes', async () => {
      setup([CANON_PAGE, DUP_PAGE, journalWith(`See [[${DUP}]]`)])

      await reconciler.handleChangedBlocks(changed(), null)

      expect(callbacks.onConflictDetected).toHaveBeenCalledWith({
        ticketId: 'T-1',
        canonical,
        duplicate: parseEntityPageName(DUP),
        reason: 'non-empty-duplicate',
        triggeringBlockUuid: 'b1',
      })
      expect(mutations.renameEntity).not.toHaveBeenCalled()
      expect(fake.Editor.deletePage).not.toHaveBeenCalled()
    })

    it('M-05: undoing an inline rename renames back once, and a further undo/redo never ping-pongs', async () => {
      setup([CANON_PAGE, journalWith(`Work on [[${DUP}]]`)])
      // 1. The inline edit renames T-1 from CANON to DUP (mocked rename: mirror it by hand).
      await reconciler.handleChangedBlocks(changed(), null)
      expect(mutations.renameEntity).toHaveBeenCalledTimes(1)
      expect(mutations.renameEntity).toHaveBeenLastCalledWith(CANON, 'Task 2')
      await fake.Editor.renamePage(CANON, DUP)
      store.renameLocalEntity(CANON, DUP)

      // 2. Cmd+Z restores the block's link to CANON: renames back.
      await fake.Editor.updateBlock('b1', `Work on [[${CANON}]]`)
      await reconciler.handleChangedBlocks(changed(), null, { historyUuids: ['b1'] })
      expect(mutations.renameEntity).toHaveBeenCalledTimes(2)
      expect(mutations.renameEntity).toHaveBeenLastCalledWith(DUP, 'Task 1')
      await fake.Editor.renamePage(DUP, CANON)
      store.renameLocalEntity(DUP, CANON)

      // 3. Another undo/redo puts DUP back in the block: no rename this time.
      await fake.Editor.updateBlock('b1', `Work on [[${DUP}]]`)
      await reconciler.handleChangedBlocks(changed(), null, { historyUuids: ['b1'] })
      await fake.Editor.updateBlock('b1', `Work on [[${CANON}]]`)
      await reconciler.handleChangedBlocks(changed(), null, { historyUuids: ['b1'] })
      expect(mutations.renameEntity).toHaveBeenCalledTimes(2)
      expect(callbacks.onConflictDetected).not.toHaveBeenCalled()
    })

    it('M-05: an undo/redo block is refreshed as a history read', async () => {
      setup([CANON_PAGE, DUP_PAGE, journalWith(`See [[${DUP}]]`)])

      await reconciler.handleChangedBlocks(changed(), null, { historyUuids: ['b1'] })

      expect(callbacks.onConflictDetected).not.toHaveBeenCalled()
      expect(store.refreshPages).toHaveBeenCalledWith([DUP], { fromHistory: new Set([DUP]) })
    })

    it('M-07: a uuid-less leftover at the canonical name means an external rename', async () => {
      // Renamed natively CANON -> DUP (same page uuid); Logseq left a uuid-less page at CANON.
      setup([
        { name: CANON, noUuid: true },
        { name: DUP, uuid: canonical.uuid, blocks: ['status:: In Progress'] },
        journalWith(`See [[${DUP}]]`),
      ])
      answerEmptinessQueries(fake)

      await reconciler.handleChangedBlocks(changed(), null)

      expect(mutations.repairReferencesAfterRename).toHaveBeenCalledWith('task', CANON, DUP, store.graphEpoch)
      expect(callbacks.onConflictDetected).not.toHaveBeenCalled()
      expect(fake.Editor.deletePage).not.toHaveBeenCalled()
      expect(fake.inspect.page(DUP)).not.toBeNull()
    })

    it('M-19: a graph switch mid-reconcile stops before deleting the stub', async () => {
      setup([CANON_PAGE, { name: DUP }, journalWith(`Work on [[${DUP}]]`)])
      answerEmptinessQueries(fake)
      const real = fake.DB.datascriptQuery.getMockImplementation()!
      fake.DB.datascriptQuery.mockImplementation(async (query: string) => {
        // rewriteAllReferences' reference query: Logseq switches graphs meanwhile.
        if (query.includes(':block/refs')) store.resetForGraphChange()
        return real(query)
      })

      await reconciler.handleChangedBlocks(changed(), null)

      expect(fake.Editor.deletePage).not.toHaveBeenCalled()
      expect(mutations.renameEntity).not.toHaveBeenCalled()
      expect(callbacks.showToast).not.toHaveBeenCalledWith(expect.anything(), 'error')
    })

    it('M-19: resetForGraphChange drops deferred blocks and inline-rename records', async () => {
      setup([CANON_PAGE, journalWith(`Work on [[${DUP}]]`)])
      fake.state.editingBlockUuid = 'b1'
      await reconciler.handleChangedBlocks(changed(), null)
      recordInlineRename(reconciler, 'b1', 'T-1', DUP)

      reconciler.resetForGraphChange()
      fake.state.editingBlockUuid = null
      await reconciler.flushDeferred(null)

      expect(mutations.renameEntity).not.toHaveBeenCalled()
      const internals = reconciler as unknown as { inlineRenamedBlocks: Map<string, unknown> }
      expect(internals.inlineRenamedBlocks.size).toBe(0)
    })

    it('repairs references after an external rename of the canonical page', async () => {
      // The canonical record is cached but its page is gone (renamed outside the plugin).
      setup([DUP_PAGE, journalWith(`See [[${DUP}]]`)])

      await reconciler.handleChangedBlocks(changed(), null)

      expect(mutations.repairReferencesAfterRename).toHaveBeenCalledWith('task', CANON, DUP, store.graphEpoch)
      expect(store.getEntityByPageName(DUP)?.ticketId).toBe('T-1')
      expect(store.getEntityByPageName(CANON)).toBeNull()
      expect(callbacks.onRenameCompleted).toHaveBeenCalledWith(canonical.lowerName, DUP)
    })

    describe('a link edited while its ticket is being renamed (DT-2)', () => {
      /** `isRenaming` holds until the returned function is called. */
      function holdRename(): () => void {
        let renaming = true
        let settle!: () => void
        const settled = new Promise<void>((resolve) => (settle = resolve))
        vi.spyOn(mutations, 'isRenaming').mockImplementation(() => renaming)
        vi.spyOn(mutations, 'whenRenameSettled').mockReturnValue(settled)
        return () => {
          renaming = false
          settle()
        }
      }

      it('is reconciled once the rename settles instead of leaving its page a duplicate', async () => {
        const stub: FakePageSeed = { name: DUP, blocks: [] }
        setup([CANON_PAGE, stub, journalWith(`Work on [[${DUP}]]`)])
        routeDatalog(fake, { confirmEmpty: [DUP] })
        const release = holdRename()

        await reconciler.handleChangedBlocks(changed(), null)
        expect(mutations.renameEntity).not.toHaveBeenCalled()

        release()
        await vi.waitFor(() => expect(mutations.renameEntity).toHaveBeenCalledWith(CANON, 'Task 2'))
      })

      it('is not taken as a rename when its linked page does not exist', async () => {
        setup([CANON_PAGE, journalWith(`Work on [[${DUP}]]`)])
        const release = holdRename()

        await reconciler.handleChangedBlocks(changed(), null)
        release()
        await new Promise((r) => setTimeout(r, 400))

        expect(mutations.renameEntity).not.toHaveBeenCalled()
      })

      it('is dropped on destroy', async () => {
        const stub: FakePageSeed = { name: DUP, blocks: [] }
        setup([CANON_PAGE, stub, journalWith(`Work on [[${DUP}]]`)])
        routeDatalog(fake, { confirmEmpty: [DUP] })
        const release = holdRename()

        await reconciler.handleChangedBlocks(changed(), null)
        reconciler.destroy()
        release()
        await new Promise((r) => setTimeout(r, 400))

        expect(mutations.renameEntity).not.toHaveBeenCalled()
      })
    })

    it('ignores suppressed blocks until the suppression TTL expires', async () => {
      vi.useFakeTimers()
      setup([CANON_PAGE, DUP_PAGE, journalWith(`See [[${DUP}]]`)])
      reconciler.suppressBlock('b1', 1000)

      await reconciler.handleChangedBlocks(changed(), null)
      expect(callbacks.onConflictDetected).not.toHaveBeenCalled()

      vi.advanceTimersByTime(1001)
      await reconciler.handleChangedBlocks(changed(), null)
      expect(callbacks.onConflictDetected).toHaveBeenCalledTimes(1)
    })

    it('defers while checkEditing() reports the block and reconciles once editing ends', async () => {
      setup([CANON_PAGE, journalWith(`Work on [[${DUP}]]`)])
      fake.state.editingBlockUuid = 'b1'

      await reconciler.handleChangedBlocks(changed(), null)
      expect(mutations.renameEntity).not.toHaveBeenCalled()

      fake.state.editingBlockUuid = null
      await reconciler.flushDeferred(null)
      expect(mutations.renameEntity).toHaveBeenCalledWith(CANON, 'Task 2')
    })

    it('defers while a host textarea edits the block and flushes on scheduleFlushDeferred', async () => {
      vi.useFakeTimers()
      setup([CANON_PAGE, journalWith(`Work on [[${DUP}]]`)])
      const blockEl = document.createElement('div')
      blockEl.setAttribute('blockid', 'b1')
      blockEl.innerHTML = '<div class="editor-wrapper"><textarea></textarea></div>'
      document.body.appendChild(blockEl)
      blockEl.querySelector('textarea')!.focus()
      try {
        await reconciler.handleChangedBlocks(changed(), document)
        expect(mutations.renameEntity).not.toHaveBeenCalled()

        // Still editing when the safety re-check fires: stays deferred.
        await vi.advanceTimersByTimeAsync(700)
        expect(mutations.renameEntity).not.toHaveBeenCalled()

        blockEl.remove() // focusout: editing ended
        reconciler.scheduleFlushDeferred(document, 220)
        await vi.advanceTimersByTimeAsync(220)
        expect(mutations.renameEntity).toHaveBeenCalledWith(CANON, 'Task 2')
      } finally {
        blockEl.remove()
      }
    })

    it('does not defer when a different block is being edited', async () => {
      setup([CANON_PAGE, journalWith(`Work on [[${DUP}]]`)])
      fake.state.editingBlockUuid = 'other-block'

      await reconciler.handleChangedBlocks(changed(), null)

      expect(mutations.renameEntity).toHaveBeenCalledWith(CANON, 'Task 2')
    })
  })
})
