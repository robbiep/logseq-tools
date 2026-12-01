import type { BlockEntity, BlockUUIDTuple } from '@logseq/libs/dist/LSPlugin'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type PromoteBlockOptions, promoteBlockToTask } from '../data/promote'
import type { EntityMutations } from '../data/mutations'
import type { TaskManagerStore } from '../data/store'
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

  it('moves the full nested subtree after the last task page block', async () => {
    await promoteBlockToTask('src', OPTIONS, mutations, store)

    expect(taskPageShape()).toEqual([['status:: Todo', []], ...SOURCE_CHILDREN_SHAPE])
    expect(sourceChildrenShape()).toEqual([])
    expect(fake.inspect.block('src')?.content).toBe(`[[${TASK_PAGE}]]`)
  })

  it.each([
    ['[]', []],
    ['null', null],
  ])(
    'preserves nested children when getPageBlocksTree transiently returns %s',
    async (_label, transient) => {
      fake.Editor.getPageBlocksTree.mockResolvedValueOnce(transient as unknown as BlockEntity[])

      await promoteBlockToTask('src', OPTIONS, mutations, store)

      // The old fallback appended only top-level `content`, dropping Intro/Hook/Body.
      expect(taskPageShape()).toEqual([['status:: Todo', []], ...SOURCE_CHILDREN_SHAPE])
      expect(sourceChildrenShape()).toEqual([])
      expect(fake.inspect.block('gg1')).toBeNull()
    }
  )

  it('accepts a null insertBatchBlock result once the copy is confirmed by reading back', async () => {
    // Logseq OG may resolve `insertBatchBlock` with `null` even after writing the blocks.
    const insert = fake.Editor.insertBatchBlock.getMockImplementation()!
    fake.Editor.insertBatchBlock.mockImplementation(async (...args) => {
      await insert(...args)
      return null
    })

    await promoteBlockToTask('src', OPTIONS, mutations, store)

    expect(taskPageShape()).toEqual([['status:: Todo', []], ...SOURCE_CHILDREN_SHAPE])
    expect(sourceChildrenShape()).toEqual([])
  })

  const expectSourceUntouched = () => {
    expect(fake.Editor.removeBlock).not.toHaveBeenCalled()
    expect(sourceChildrenShape()).toEqual(SOURCE_CHILDREN_SHAPE)
    expect(fake.inspect.block('src')?.content).toBe('Write report')
  }

  it('keeps source children when insertBatchBlock throws', async () => {
    fake.Editor.insertBatchBlock.mockRejectedValueOnce(new Error('outliner busy'))

    await expect(promoteBlockToTask('src', OPTIONS, mutations, store)).rejects.toThrow(
      /Created T-1, but could not copy the child blocks.*outliner busy.*left unchanged/
    )
    expectSourceUntouched()
  })

  it('keeps source children when insertBatchBlock resolves null without writing', async () => {
    fake.Editor.insertBatchBlock.mockResolvedValueOnce(null)

    await expect(promoteBlockToTask('src', OPTIONS, mutations, store)).rejects.toThrow(
      /did not match the source subtree/
    )
    expectSourceUntouched()
  })

  it('keeps source children when insertBatchBlock resolves an empty array', async () => {
    fake.Editor.insertBatchBlock.mockResolvedValueOnce([])

    await expect(promoteBlockToTask('src', OPTIONS, mutations, store)).rejects.toThrow(
      /inserted no blocks/
    )
    expectSourceUntouched()
  })

  describe('without an anchor block (getPageBlocksTree returns [])', () => {
    beforeEach(() => {
      fake.Editor.getPageBlocksTree.mockResolvedValueOnce([])
    })

    it('keeps source children when appendBlockInPage returns null', async () => {
      fake.Editor.appendBlockInPage.mockResolvedValueOnce(null)

      await expect(promoteBlockToTask('src', OPTIONS, mutations, store)).rejects.toThrow(
        /appendBlockInPage did not create a block/
      )
      expect(fake.Editor.insertBatchBlock).not.toHaveBeenCalled()
      expectSourceUntouched()
    })

    it('keeps source children when nested children fail to insert', async () => {
      fake.Editor.insertBatchBlock.mockRejectedValueOnce(new Error('write failed'))

      await expect(promoteBlockToTask('src', OPTIONS, mutations, store)).rejects.toThrow(
        /write failed/
      )
      expectSourceUntouched()
    })

    it('keeps source children when remaining siblings fail to insert', async () => {
      const insert = fake.Editor.insertBatchBlock.getMockImplementation()!
      fake.Editor.insertBatchBlock
        .mockImplementationOnce(insert)
        .mockRejectedValueOnce(new Error('sibling write failed'))

      await expect(promoteBlockToTask('src', OPTIONS, mutations, store)).rejects.toThrow(
        /sibling write failed/
      )
      expectSourceUntouched()
    })
  })
})
