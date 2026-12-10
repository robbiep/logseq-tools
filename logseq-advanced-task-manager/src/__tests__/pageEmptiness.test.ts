import type { BlockEntity } from '@logseq/libs/dist/LSPlugin'
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest'
import type { EntityMutations } from '../data/mutations'
import { isPageConfirmedEmpty } from '../data/pageEmptiness'
import { type LiveTicketConflict, TicketReconciler } from '../data/reconcile'
import type { TaskManagerStore } from '../data/store'
import {
  createMockMutations,
  createMockStore,
  createTaskRecord,
} from './helpers/factories'
import {
  answerEmptinessQueries,
  createFakeLogseq,
  type FakeLogseq,
  installFakeLogseq,
} from './helpers/logseqFake'

const CANONICAL = 'Tasks/(T-1) Task 1'
const STUB = 'Tasks/(T-1) Task 2'
const JOURNAL = 'Nov 30th, 2026'

describe('isPageConfirmedEmpty', () => {
  let fake: FakeLogseq
  let restore: () => void
  let stubUuid: string

  beforeEach(() => {
    fake = createFakeLogseq({ pages: [{ name: STUB }] })
    restore = installFakeLogseq(fake)
    stubUuid = fake.inspect.page(STUB)!.uuid
    answerEmptinessQueries(fake)
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    restore()
    vi.restoreAllMocks()
  })

  const check = () => isPageConfirmedEmpty(stubUuid, STUB.toLowerCase())

  it('confirms a genuinely empty page via the block tree and Datalog', async () => {
    await expect(check()).resolves.toBe(true)
    expect(fake.DB.datascriptQuery).toHaveBeenCalledTimes(2)
  })

  it('confirms a page whose blocks are all blank', async () => {
    fake.addPage({ name: 'Blank', blocks: [{ content: '  ', children: [''] }] })
    const page = fake.inspect.page('Blank')!
    await expect(isPageConfirmedEmpty(page.uuid, 'blank')).resolves.toBe(true)
  })

  it.each([
    ['null', null],
    ['undefined', undefined],
  ])('confirms a virtual stub (%s tree) when Datalog finds zero blocks (DT-6)', async (_l, value) => {
    fake.Editor.getPageBlocksTree.mockResolvedValueOnce(value as unknown as BlockEntity[])
    await expect(check()).resolves.toBe(true)
  })

  it('keeps a page with a null tree when Datalog finds blocks, even blank ones', async () => {
    fake.Editor.getPageBlocksTree.mockResolvedValueOnce(null as unknown as BlockEntity[])
    answerEmptinessQueries(fake, ['  '])
    await expect(check()).resolves.toBe(false)
  })

  it('keeps the page when getPageBlocksTree returns a non-array', async () => {
    fake.Editor.getPageBlocksTree.mockResolvedValueOnce({} as unknown as BlockEntity[])
    await expect(check()).resolves.toBe(false)
    expect(fake.DB.datascriptQuery).not.toHaveBeenCalled()
  })

  it('keeps the page when getPageBlocksTree throws', async () => {
    fake.Editor.getPageBlocksTree.mockRejectedValueOnce(new Error('not indexed yet'))
    await expect(check()).resolves.toBe(false)
  })

  it('keeps a page with nested non-blank content without querying Datalog', async () => {
    fake.addPage({ name: 'Notes', blocks: [{ content: '', children: ['Keep me'] }] })
    const page = fake.inspect.page('Notes')!
    await expect(isPageConfirmedEmpty(page.uuid, 'notes')).resolves.toBe(false)
    expect(fake.DB.datascriptQuery).not.toHaveBeenCalled()
  })

  it('keeps the page when the tree is [] but Datalog reports content', async () => {
    answerEmptinessQueries(fake, ['', 'Real notes'])
    await expect(check()).resolves.toBe(false)
  })

  it('keeps the page when the tree is [] but Datalog only reports whitespace', async () => {
    answerEmptinessQueries(fake, ['', '  \n'])
    await expect(check()).resolves.toBe(true)
  })

  it('keeps the page when the Datalog query throws', async () => {
    fake.DB.datascriptQuery.mockRejectedValue(new Error('query unavailable'))
    await expect(check()).resolves.toBe(false)
  })

  it('keeps the page when the Datalog query returns null', async () => {
    fake.DB.datascriptQuery.mockResolvedValue(null)
    await expect(check()).resolves.toBe(false)
  })

  it('keeps the page when the name resolves to a different page uuid', async () => {
    await expect(isPageConfirmedEmpty('some-other-uuid', STUB.toLowerCase())).resolves.toBe(false)
  })

  it('keeps the page when its name is not in the DB', async () => {
    await expect(isPageConfirmedEmpty(stubUuid, 'tasks/(t-9) missing')).resolves.toBe(false)
  })

  it('M-01: keeps a page whose entity still reports page properties, even with an empty tree', async () => {
    fake.addPage({ name: 'Reparsing', properties: { status: 'Todo' } })
    const page = fake.inspect.page('Reparsing')!
    fake.Editor.getPageBlocksTree.mockResolvedValueOnce(null as unknown as BlockEntity[])
    await expect(isPageConfirmedEmpty(page.uuid, 'reparsing')).resolves.toBe(false)
    await expect(isPageConfirmedEmpty(page.uuid, 'reparsing')).resolves.toBe(false)
    expect(fake.DB.datascriptQuery).not.toHaveBeenCalled()
  })

  it('M-01: keeps a file-backed page whose blocks are not parsed yet (null tree)', async () => {
    fake.addPage({ name: 'On disk', file: true })
    const page = fake.inspect.page('On disk')!
    fake.Editor.getPageBlocksTree.mockResolvedValueOnce(null as unknown as BlockEntity[])
    await expect(isPageConfirmedEmpty(page.uuid, 'on disk')).resolves.toBe(false)
  })

  it('M-01: still confirms a virtual stub (no :block/file) with a null tree', async () => {
    fake.Editor.getPageBlocksTree.mockResolvedValueOnce(null as unknown as BlockEntity[])
    await expect(check()).resolves.toBe(true)
    const queries = fake.DB.datascriptQuery.mock.calls.map(([q]) => q)
    expect(queries.some((q) => q.includes(':block/file'))).toBe(true)
    expect(queries.some((q) => q.includes('?b-str'))).toBe(true)
  })

  it('M-01: keeps a null-tree page with block entities that have no :block/content', async () => {
    fake.addPage({ name: 'Unparsed', blocks: [''] })
    const page = fake.inspect.page('Unparsed')!
    const real = fake.DB.datascriptQuery.getMockImplementation()!
    fake.DB.datascriptQuery.mockImplementation(async (query: string) =>
      query.includes('?content') && !query.includes('?b-str') ? [] : real(query)
    )
    fake.Editor.getPageBlocksTree.mockResolvedValueOnce(null as unknown as BlockEntity[])
    await expect(isPageConfirmedEmpty(page.uuid, 'unparsed')).resolves.toBe(false)
  })

  it('keeps the page when getPage throws', async () => {
    fake.Editor.getPage.mockRejectedValueOnce(new Error('db not ready'))
    await expect(check()).resolves.toBe(false)
  })

  it('escapes the page name as an EDN string literal', async () => {
    await isPageConfirmedEmpty(stubUuid, 'a "quoted" \\ name')
    const query = fake.DB.datascriptQuery.mock.calls[0][0]
    expect(query).toContain(':block/name "a \\"quoted\\" \\\\ name"')
  })
})

describe('TicketReconciler delete guards', () => {
  let fake: FakeLogseq
  let restore: () => void
  let store: TaskManagerStore
  let mutations: EntityMutations
  let reconciler: TicketReconciler
  let onConflictDetected: Mock<(conflict: LiveTicketConflict) => void>
  const canonical = createTaskRecord({ numericId: 1, title: 'Task 1', hasPropertiesBlock: true })

  beforeEach(() => {
    fake = createFakeLogseq({
      pages: [
        { name: CANONICAL, blocks: ['status:: Todo'] },
        { name: STUB },
        { name: JOURNAL, journal: true, blocks: [{ content: `Work on [[${STUB}]]`, uuid: 'ref' }] },
      ],
    })
    restore = installFakeLogseq(fake)
    answerEmptinessQueries(fake)
    store = createMockStore({ tasks: [canonical] })
    mutations = createMockMutations({}, { store })
    onConflictDetected = vi.fn<(conflict: LiveTicketConflict) => void>()
    reconciler = new TicketReconciler(store, mutations, {
      showToast: vi.fn(),
      onConflictDetected,
    })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    reconciler.destroy()
    restore()
    vi.restoreAllMocks()
  })

  const stubTree = (value: BlockEntity[] | null | Error) => {
    const tree = fake.Editor.getPageBlocksTree
    if (value instanceof Error) tree.mockRejectedValueOnce(value)
    else tree.mockResolvedValueOnce(value as BlockEntity[])
  }

  describe('resolveByKeepingCanonical', () => {
    const resolve = () => reconciler.resolveByKeepingCanonical(canonical, STUB, 'ref')

    it('deletes a genuinely empty duplicate', async () => {
      await resolve()
      expect(fake.Editor.deletePage).toHaveBeenCalledWith(STUB)
      expect(fake.inspect.page(STUB)).toBeNull()
      expect(fake.inspect.block('ref')?.content).toBe(`Work on [[${CANONICAL}]]`)
    })

    it.each([
      ['returns null while Datalog reports content', null],
      ['throws', new Error('not indexed yet')],
    ] as const)('keeps the duplicate when getPageBlocksTree %s', async (_label, value) => {
      answerEmptinessQueries(fake, ['Unmerged notes'])
      stubTree(value)
      await resolve()
      expect(fake.Editor.deletePage).not.toHaveBeenCalled()
      expect(fake.inspect.page(STUB)).not.toBeNull()
    })

    it('keeps the duplicate when the tree is [] but Datalog reports content', async () => {
      answerEmptinessQueries(fake, ['Notes the tree API missed'])
      await resolve()
      expect(fake.Editor.deletePage).not.toHaveBeenCalled()
      expect(fake.inspect.page(STUB)).not.toBeNull()
    })
  })

  describe('reconcileCommittedBlock (via handleChangedBlocks)', () => {
    const editRefBlock = () =>
      reconciler.handleChangedBlocks([fake.inspect.block('ref')!], null)

    it('auto-renames over a genuinely empty stub', async () => {
      await editRefBlock()
      expect(fake.Editor.deletePage).toHaveBeenCalledWith(STUB)
      expect(mutations.renameEntity).toHaveBeenCalledWith(CANONICAL, 'Task 2')
      expect(onConflictDetected).not.toHaveBeenCalled()
    })

    it('auto-renames over a virtual stub whose tree is null (DT-6)', async () => {
      stubTree(null)
      await editRefBlock()
      expect(fake.Editor.deletePage).toHaveBeenCalledWith(STUB)
      expect(mutations.renameEntity).toHaveBeenCalledWith(CANONICAL, 'Task 2')
      expect(onConflictDetected).not.toHaveBeenCalled()
    })

    it.each([
      ['returns null while Datalog reports content', null],
      ['throws', new Error('not indexed yet')],
    ] as const)(
      'raises a conflict instead of deleting when getPageBlocksTree %s',
      async (_label, value) => {
        answerEmptinessQueries(fake, ['Unmerged notes'])
        stubTree(value)
        await editRefBlock()
        expect(fake.Editor.deletePage).not.toHaveBeenCalled()
        expect(mutations.renameEntity).not.toHaveBeenCalled()
        expect(onConflictDetected).toHaveBeenCalledWith(
          expect.objectContaining({ ticketId: 'T-1', reason: 'non-empty-duplicate' })
        )
      }
    )

    it('lifts post-write suppression for undo/redo blocks (DT-6)', async () => {
      reconciler.suppressBlock('ref')
      await editRefBlock()
      expect(mutations.renameEntity).not.toHaveBeenCalled()
      // The block's earlier inline edit renamed T-1 away from STUB (M-05: only then may an
      // undo/redo of it rename back).
      ;(
        reconciler as unknown as { inlineRenamedBlocks: Map<string, { ticketId: string; fromLower: string }> }
      ).inlineRenamedBlocks.set('ref', { ticketId: 'T-1', fromLower: STUB.toLowerCase() })
      await reconciler.handleChangedBlocks([fake.inspect.block('ref')!], null, {
        historyUuids: ['ref'],
      })
      expect(mutations.renameEntity).toHaveBeenCalledWith(CANONICAL, 'Task 2')
    })

    it('raises a conflict when the tree is [] but Datalog reports content', async () => {
      answerEmptinessQueries(fake, ['Notes the tree API missed'])
      await editRefBlock()
      expect(fake.Editor.deletePage).not.toHaveBeenCalled()
      expect(onConflictDetected).toHaveBeenCalledWith(
        expect.objectContaining({ reason: 'non-empty-duplicate' })
      )
    })
  })

  describe('resolveByRenamingCanonical', () => {
    const resolve = () => reconciler.resolveByRenamingCanonical(canonical, STUB, 'Task 2', 'ref')

    it('renames over a genuinely empty duplicate', async () => {
      await resolve()
      expect(fake.Editor.deletePage).toHaveBeenCalledWith(STUB)
      expect(mutations.renameEntity).toHaveBeenCalledWith(CANONICAL, 'Task 2')
    })

    it.each([
      ['returns null while Datalog reports content', null],
      ['returns [] while Datalog reports content', []],
    ] as const)(
      'aborts without deleting when getPageBlocksTree %s',
      async (_label, value) => {
        answerEmptinessQueries(fake, ['Unmerged notes'])
        stubTree(value as BlockEntity[] | null)
        await expect(resolve()).rejects.toThrow(/nothing was renamed or deleted/)
        expect(fake.Editor.deletePage).not.toHaveBeenCalled()
        expect(mutations.renameEntity).not.toHaveBeenCalled()
        expect(fake.inspect.block('ref')?.content).toBe(`Work on [[${STUB}]]`)
      }
    )
  })
})
