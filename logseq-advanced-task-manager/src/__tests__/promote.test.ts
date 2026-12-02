import type { BlockEntity, BlockUUIDTuple } from '@logseq/libs/dist/LSPlugin'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isGraphChangedError } from '../data/graphChanged'
import { type PromoteBlockOptions, promoteBlockToTask } from '../data/promote'
import type { EntityMutations } from '../data/mutations'
import type { TaskManagerStore } from '../data/store'
import { serializePageStatusHistoryComment } from '../model/statusHistory'
import {
  createMockMutations,
  createMockStore,
  createTaskRecord,
} from './helpers/factories'
import { createFakeLogseq, type FakeLogseq, installFakeLogseq } from './helpers/logseqFake'

const JOURNAL = 'Nov 30th, 2026'
const TASK_PAGE = 'Tasks/(T-1) Write report'

/** Nested content shape of a block tree: `[content, children]` tuples, ignoring uuids. */
type Shape = Array<[string, Shape]>
function shapeOf(blocks: Array<BlockEntity | BlockUUIDTuple> | undefined): Shape {
  return (blocks ?? []).map((b) => {
    if (Array.isArray(b)) throw new Error('expected a fully expanded block tree')
    return [b.content, shapeOf(b.children)]
  })
}

/** Depth-first block UUIDs of a block tree. */
function uuidsOf(blocks: Array<BlockEntity | BlockUUIDTuple> | undefined): string[] {
  return (blocks ?? []).flatMap((b) => {
    if (Array.isArray(b)) throw new Error('expected a fully expanded block tree')
    return [b.uuid, ...uuidsOf(b.children)]
  })
}

const SOURCE_CHILD_UUIDS = ['c1', 'g1', 'gg1', 'c2', 'g2', 'c3']

const SOURCE_CHILDREN_SHAPE: Shape = [
  ['Outline', [['Intro', [['Hook', []]]]]],
  ['Draft', [['Body', []]]],
  ['Review', []],
]

const OPTIONS: PromoteBlockOptions = {
  title: 'Write report',
  status: 'Todo',
  project: null,
  priority: null,
  scheduled: null,
  due: null,
  labels: [],
  moveChildren: true,
}

describe('promoteBlockToTask child migration', () => {
  let fake: FakeLogseq
  let restore: () => void
  let store: TaskManagerStore
  let mutations: EntityMutations

  beforeEach(() => {
    fake = createFakeLogseq({
      pages: [
        {
          name: JOURNAL,
          journal: true,
          blocks: [
            {
              content: 'Write report',
              uuid: 'src',
              children: [
                {
                  content: 'Outline',
                  uuid: 'c1',
                  children: [{ content: 'Intro', uuid: 'g1', children: [{ content: 'Hook', uuid: 'gg1' }] }],
                },
                { content: 'Draft', uuid: 'c2', children: [{ content: 'Body', uuid: 'g2' }] },
                { content: 'Review', uuid: 'c3' },
              ],
            },
          ],
        },
      ],
    })
    restore = installFakeLogseq(fake)
    store = createMockStore()
    mutations = createMockMutations(
      {
        createTask: async (input) => {
          const page = fake.addPage({ name: TASK_PAGE, blocks: ['status:: Todo'] })
          return {
            task: createTaskRecord({ title: input.title, uuid: page.uuid }),
            titleChanged: false,
          }
        },
      },
      { store }
    )
  })

  afterEach(() => {
    restore()
    vi.restoreAllMocks()
  })

  const sourceChildrenShape = () => shapeOf(fake.inspect.block('src')?.children)
  const taskPageShape = () => shapeOf(fake.inspect.blocks(TASK_PAGE))
  const taskPageUuids = () => uuidsOf(fake.inspect.blocks(TASK_PAGE))

  const expectSourceUntouched = () => {
    expect(sourceChildrenShape()).toEqual(SOURCE_CHILDREN_SHAPE)
    expect(uuidsOf(fake.inspect.block('src')?.children)).toEqual(SOURCE_CHILD_UUIDS)
    expect(fake.inspect.block('src')?.content).toBe('Write report')
  }

  const expectMovedWithUuids = () => {
    expect(taskPageShape()).toEqual([['status:: Todo', []], ...SOURCE_CHILDREN_SHAPE])
    expect(taskPageUuids().slice(1)).toEqual(SOURCE_CHILD_UUIDS)
    expect(sourceChildrenShape()).toEqual([])
    expect(fake.inspect.block('src')?.content).toBe(`[[${TASK_PAGE}]]`)
    // Moved, not copied: nothing is recreated or deleted.
    expect(fake.Editor.insertBatchBlock).not.toHaveBeenCalled()
    for (const uuid of ['c1', 'g1', 'gg1', 'c2', 'g2', 'c3']) {
      expect(fake.Editor.removeBlock).not.toHaveBeenCalledWith(uuid)
    }
  }

  it('moves the full nested subtree after the last task page block, keeping every UUID', async () => {
    await promoteBlockToTask('src', OPTIONS, mutations, store)

    expectMovedWithUuids()
    expect(fake.Editor.moveBlock.mock.calls).toEqual([
      ['c1', expect.any(String), { before: false, children: false }],
      ['c2', 'c1', { before: false, children: false }],
      ['c3', 'c2', { before: false, children: false }],
    ])
    expect(fake.Editor.moveBlock.mock.calls[0][1]).toBe(fake.inspect.blocks(TASK_PAGE)[0].uuid)
  })

  it.each([
    ['[]', []],
    ['null', null],
  ])(
    'moves children via a temporary anchor when getPageBlocksTree transiently returns %s',
    async (_label, transient) => {
      fake.Editor.getPageBlocksTree.mockResolvedValueOnce(transient as unknown as BlockEntity[])

      await promoteBlockToTask('src', OPTIONS, mutations, store)

      expect(fake.Editor.appendBlockInPage).toHaveBeenCalledWith(expect.any(String), '')
      const anchorUuid = fake.Editor.moveBlock.mock.calls[0][1] as string
      expect(fake.Editor.removeBlock).toHaveBeenCalledWith(anchorUuid)
      expect(fake.inspect.block(anchorUuid)).toBeNull()
      expectMovedWithUuids()
    }
  )

  it('moves into a page whose block tree is really empty, leaving no anchor behind', async () => {
    vi.mocked(mutations.createTask).mockImplementationOnce(async (input) => {
      const page = fake.addPage({ name: TASK_PAGE, blocks: [] })
      return { task: createTaskRecord({ title: input.title, uuid: page.uuid }), titleChanged: false }
    })

    await promoteBlockToTask('src', OPTIONS, mutations, store)

    expect(taskPageShape()).toEqual(SOURCE_CHILDREN_SHAPE)
    expect(taskPageUuids()).toEqual(SOURCE_CHILD_UUIDS)
    expect(fake.inspect.block('src')?.content).toBe(`[[${TASK_PAGE}]]`)
  })

  const HISTORY = serializePageStatusHistoryComment([
    { at: '2026-11-30 09:00', from: null, to: 'Todo' },
  ])
  const createTaskPageWith = (blocks: Array<string | { content: string; uuid: string }>) =>
    vi.mocked(mutations.createTask).mockImplementationOnce(async (input) => {
      const page = fake.addPage({ name: TASK_PAGE, blocks })
      return { task: createTaskRecord({ title: input.title, uuid: page.uuid }), titleChanged: false }
    })

  it('asks createTask to skip the blank note block only when children will be moved', async () => {
    await promoteBlockToTask('src', OPTIONS, mutations, store)
    expect(mutations.createTask).toHaveBeenLastCalledWith(
      expect.objectContaining({ skipInitialBlankBlock: true })
    )
  })

  it('lets createTask add its blank note block when no children are moved', async () => {
    await promoteBlockToTask('src', { ...OPTIONS, moveChildren: false }, mutations, store)
    expect(mutations.createTask).toHaveBeenLastCalledWith(
      expect.objectContaining({ skipInitialBlankBlock: false })
    )
  })

  it('places moved children above the trailing status-history block, keeping every UUID', async () => {
    createTaskPageWith(['status:: Todo', { content: HISTORY, uuid: 'hist' }])

    await promoteBlockToTask('src', OPTIONS, mutations, store)

    expect(taskPageShape()).toEqual([
      ['status:: Todo', []],
      ...SOURCE_CHILDREN_SHAPE,
      [HISTORY, []],
    ])
    expect(taskPageUuids().slice(1)).toEqual([...SOURCE_CHILD_UUIDS, 'hist'])
    expect(fake.Editor.moveBlock.mock.calls[0][1]).toBe(fake.inspect.blocks(TASK_PAGE)[0].uuid)
    expect(fake.inspect.block('src')?.content).toBe(`[[${TASK_PAGE}]]`)
  })

  it('moves children before the first history block on a page holding only history', async () => {
    createTaskPageWith([{ content: HISTORY, uuid: 'hist' }])

    await promoteBlockToTask('src', OPTIONS, mutations, store)

    expect(taskPageShape()).toEqual([...SOURCE_CHILDREN_SHAPE, [HISTORY, []]])
    expect(taskPageUuids()).toEqual([...SOURCE_CHILD_UUIDS, 'hist'])
    expect(fake.Editor.moveBlock.mock.calls).toEqual([
      ['c1', 'hist', { before: true, children: false }],
      ['c2', 'c1', { before: false, children: false }],
      ['c3', 'c2', { before: false, children: false }],
    ])
    expect(fake.Editor.appendBlockInPage).not.toHaveBeenCalled()
  })

  it('resolves children given as BlockUUIDTuples', async () => {
    const getBlock = fake.Editor.getBlock.getMockImplementation()!
    // The source block arrives with unexpanded `['uuid', ...]` children.
    fake.Editor.getBlock.mockImplementationOnce((ref) => getBlock(ref, { includeChildren: false }))

    await promoteBlockToTask('src', OPTIONS, mutations, store)

    expect(fake.Editor.moveBlock.mock.calls.map((c) => c[0])).toEqual(['c1', 'c2', 'c3'])
    expectMovedWithUuids()
  })

  it('does not move children when moveChildren is off', async () => {
    await promoteBlockToTask('src', { ...OPTIONS, moveChildren: false }, mutations, store)

    expect(fake.Editor.moveBlock).not.toHaveBeenCalled()
    expect(sourceChildrenShape()).toEqual(SOURCE_CHILDREN_SHAPE)
    expect(fake.inspect.block('src')?.content).toBe(`[[${TASK_PAGE}]]`)
  })

  it('keeps the source block when the first moveBlock throws', async () => {
    fake.Editor.moveBlock.mockRejectedValueOnce(new Error('outliner busy'))

    await expect(promoteBlockToTask('src', OPTIONS, mutations, store)).rejects.toThrow(
      /Created T-1, but could not move the child blocks.*outliner busy.*original block was left unchanged/
    )
    expectSourceUntouched()
    expect(taskPageShape()).toEqual([['status:: Todo', []]])
  })

  it('keeps the source block when a later moveBlock throws, without losing moved children', async () => {
    const move = fake.Editor.moveBlock.getMockImplementation()!
    fake.Editor.moveBlock
      .mockImplementationOnce(move)
      .mockRejectedValueOnce(new Error('second move failed'))

    await expect(promoteBlockToTask('src', OPTIONS, mutations, store)).rejects.toThrow(
      /second move failed.*children not moved are still under it/
    )
    expect(fake.inspect.block('src')?.content).toBe('Write report')
    expect(uuidsOf(fake.inspect.block('src')?.children)).toEqual(['c2', 'g2', 'c3'])
    expect(taskPageUuids()).toEqual([expect.any(String), 'c1', 'g1', 'gg1'])
  })

  it('removes the temporary anchor when the first move fails on an empty page', async () => {
    fake.Editor.getPageBlocksTree.mockResolvedValueOnce([])
    fake.Editor.moveBlock.mockRejectedValueOnce(new Error('outliner busy'))

    await expect(promoteBlockToTask('src', OPTIONS, mutations, store)).rejects.toThrow(
      /outliner busy/
    )
    expect(taskPageShape()).toEqual([['status:: Todo', []]])
    expectSourceUntouched()
  })

  it('keeps the source block when moveBlock resolves without moving anything', async () => {
    fake.Editor.moveBlock.mockResolvedValue(undefined)

    await expect(promoteBlockToTask('src', OPTIONS, mutations, store)).rejects.toThrow(
      /could not be confirmed on the target page/
    )
    expectSourceUntouched()
  })

  it('keeps the source block when appendBlockInPage cannot create an anchor', async () => {
    fake.Editor.getPageBlocksTree.mockResolvedValueOnce([])
    fake.Editor.appendBlockInPage.mockResolvedValueOnce(null)

    await expect(promoteBlockToTask('src', OPTIONS, mutations, store)).rejects.toThrow(
      /could not create an anchor block/
    )
    expect(fake.Editor.moveBlock).not.toHaveBeenCalled()
    expectSourceUntouched()
  })

  it('stops moving and leaves the source block when the graph changes mid-move', async () => {
    const move = fake.Editor.moveBlock.getMockImplementation()!
    fake.Editor.moveBlock.mockImplementationOnce(async (...args) => {
      await move(...args)
      store.resetForGraphChange()
    })

    const err = await promoteBlockToTask('src', OPTIONS, mutations, store).catch((e: unknown) => e)

    expect(isGraphChangedError(err)).toBe(true)
    expect((err as Error).message).toMatch(/T-1 was created, but the original block was left/)
    expect(fake.Editor.moveBlock).toHaveBeenCalledTimes(1)
    expect(fake.inspect.block('src')?.content).toBe('Write report')
  })
})
