/**
 * Comments through page-level operations and outside changes (T-21183.6): block moves keep the
 * `## Comments` block last, merging a duplicate ticket merges its comments, and native edits, sync
 * and undo/redo reach the counts, the page section and an open popover without a write back.
 */
import type { BlockEntity } from '@logseq/libs/dist/LSPlugin'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { moveBlocksToPageEnd, moveCommentsToPage } from '../data/blockMove'
import { DbChangeProcessor } from '../data/dbChangeProcessor'
import { isGraphChangedError } from '../data/graphChanged'
import { EntityMutations } from '../data/mutations'
import { promoteBlockToTask } from '../data/promote'
import { TicketReconciler } from '../data/reconcile'
import { TaskManagerStore } from '../data/store'
import { TodoSyncManager } from '../data/todoSync'
import { COMMENTS_CONTAINER_CONTENT, planCommentMerge } from '../model/comments'
import { openCommentsPopover } from '../ui/commentsPopover'
import { createCommentsSection } from '../ui/commentsSection'
import { closeAllPopovers } from '../ui/popoverManager'
import { createMockUiContext } from './helpers/factories'
import { createFakeLogseq, installFakeLogseq, type FakeBlockSeed, type FakeLogseq } from './helpers/logseqFake'

const TASK = 'Tasks/(T-1) Alpha'
const DUP = 'Tasks/(T-1) Alpha two'
const OTHER = 'Tasks/(T-2) Beta'
const BLOCK1 = 'status:: Todo\nedited:: Jan 1st, 2026 09:00'

const at = (day: number) => `Jan ${day}${['st', 'nd', 'rd'][day - 1] ?? 'th'}, 2026 09:00:00`
const comment = (uuid: string, day: number, extra: Partial<Exclude<FakeBlockSeed, string>> = {}) => ({
  uuid,
  content: `${uuid} text\ncreated:: ${at(day)}\nedited:: ${at(day)}`,
  ...extra,
})
const box = (uuid: string, ...children: FakeBlockSeed[]) => ({
  uuid,
  content: COMMENTS_CONTAINER_CONTENT,
  children,
})
const note = (uuid: string) => ({ uuid, content: `Note ${uuid}` })

let fake: FakeLogseq
let store: TaskManagerStore
let mutations: EntityMutations
let todoSync: TodoSyncManager
let restore: () => void
const cleanups: Array<() => void> = []

/** Task pages with these blocks below Block 1, plus a journal page with a block to promote. */
async function setup(pages: Record<string, FakeBlockSeed[]>) {
  fake = createFakeLogseq({
    pages: [
      ...Object.entries(pages).map(([name, blocks]) => ({
        name,
        uuid: `page-${name}`,
        blocks: [{ uuid: `props-${name}`, content: BLOCK1 }, ...blocks],
      })),
      {
        name: 'Journal',
        blocks: [{ uuid: 'src', content: 'Ship it', children: [note('m1'), note('m2')] }],
      },
    ],
  })
  restore = installFakeLogseq(fake)
  store = new TaskManagerStore()
  todoSync = new TodoSyncManager(store)
  mutations = new EntityMutations(store, todoSync)
  await store.hydrate()
  await store.refreshPages(Object.keys(pages))
  vi.clearAllMocks()
}

/** Top-level block uuids below Block 1. */
const below = (page: string) => fake.inspect.blocks(page).slice(1).map((b) => b.uuid)
const childUuids = (uuid: string) =>
  (fake.inspect.block(uuid)!.children as BlockEntity[]).map((child) => child.uuid)
const containers = (page: string) =>
  fake.inspect.blocks(page).filter((b) => b.content.includes('latm-comments')).map((b) => b.uuid)

afterEach(() => {
  cleanups.splice(0).forEach((fn) => fn())
  closeAllPopovers()
  store?.cancelUnconfirmedRechecks()
  restore?.()
  document.body.innerHTML = ''
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('block moves onto a page with comments', () => {
  it.each([
    ['after the last note', [note('n1'), note('n2'), box('box', comment('c1', 1))], ['n1', 'n2', 'm1', 'm2', 'box']],
    ['below Block 1 when there are no notes', [box('box', comment('c1', 1))], ['m1', 'm2', 'box']],
    ['above notes someone left below the comments', [note('n1'), box('box'), note('n2')], ['n1', 'm1', 'm2', 'box', 'n2']],
    ["at the end when a Comments heading is the user's own", [{ uuid: 'own', content: '## Comments' }], ['own', 'm1', 'm2']],
  ])('puts them %s', async (_name, blocks: FakeBlockSeed[], expected) => {
    await setup({ [TASK]: blocks })
    await moveBlocksToPageEnd(TASK, ['m1', 'm2'])
    expect(below(TASK)).toEqual(expected)
  })

  it('puts them before the comments on a page that starts with them', async () => {
    await setup({})
    fake.addPage({ name: OTHER, blocks: [box('box', comment('c1', 1))] })
    await moveBlocksToPageEnd(OTHER, ['m1', 'm2'])
    expect(fake.inspect.blocks(OTHER).map((b) => b.uuid)).toEqual(['m1', 'm2', 'box'])
    expect(childUuids('box')).toEqual(['c1'])
  })

  it('keeps comments last when a block with children is promoted', async () => {
    await setup({ [TASK]: [note('n1'), box('box', comment('c1', 1))] })
    vi.spyOn(mutations, 'createTask').mockResolvedValue({ task: store.getTask(TASK)!, titleChanged: false })
    await promoteBlockToTask(
      'src',
      {
        title: 'Alpha', status: 'Todo', project: null, priority: null, scheduled: null, due: null,
        labels: [], moveChildren: true,
      },
      mutations,
      store
    )
    expect(below(TASK)).toEqual(['n1', 'm1', 'm2', 'box'])
    expect(store.getTask(TASK)).toMatchObject({ commentCount: 1, commentsBlockUuid: 'box' })
  })
})

describe('planCommentMerge', () => {
  /** Applies the plan the way `moveBlock` would. */
  const merge = (target: FakeBlockSeed[], ...incoming: FakeBlockSeed[][]) => {
    const list = (target as Array<{ uuid: string }>).map((c) => c.uuid)
    for (const move of planCommentMerge(target as never, incoming as never)) {
      const i = move.anchorUuid === null ? 0 : list.indexOf(move.anchorUuid) + (move.before ? 0 : 1)
      list.splice(i, 0, move.uuid)
    }
    return list
  }
  const undated = (uuid: string) => ({ uuid, content: 'by hand' })

  it('orders by creation, the target first on a tie', () => {
    expect(merge([comment('a2', 2), comment('a4', 4)], [comment('b1', 1), comment('b2', 2), comment('b5', 5)], [comment('c3', 3)]))
      .toEqual(['b1', 'a2', 'b2', 'c3', 'a4', 'b5'])
    expect(merge([], [comment('b1', 1), comment('b2', 2)])).toEqual(['b1', 'b2'])
  })

  it('keeps an undated comment with the one above it', () => {
    expect(merge([comment('a1', 1), undated('a?'), comment('a3', 3)], [comment('b2', 2), undated('b?')]))
      .toEqual(['a1', 'a?', 'b2', 'b?', 'a3'])
  })
})

describe('merging a duplicate ticket', () => {
  const reconciler = () => {
    const r = new TicketReconciler(store, mutations, { showToast: vi.fn() })
    cleanups.push(() => r.destroy())
    return r
  }
  const merge = () =>
    reconciler().resolveByRenamingCanonical(store.getEntityByPageName(TASK)!, DUP, 'Alpha two')

  it('merges comments into the one section, in order, with their uuids and timestamps', async () => {
    await setup({
      [TASK]: [note('n1'), box('box', comment('a1', 1), comment('a3', 3))],
      [DUP]: [note('n2'), box('dup-box', comment('b2', 2, { children: [note('reply')] }), comment('b4', 4))],
    })
    await store.loadComments(TASK)
    const before = fake.inspect.block('b2')!.content
    await merge()

    // The canonical page now has the duplicate's name.
    expect(fake.inspect.page(DUP)?.uuid).toBe(`page-${TASK}`)
    expect(fake.inspect.page(TASK)).toBeNull()
    expect(below(DUP)).toEqual(['n1', 'n2', 'box'])
    expect(childUuids('box')).toEqual(['a1', 'b2', 'a3', 'b4'])
    expect(fake.inspect.block('b2')!.content).toBe(before)
    expect(childUuids('b2')).toEqual(['reply'])
    // At once, not only when Logseq reports the change.
    expect(store.getTask(DUP)).toMatchObject({ commentCount: 4, commentsBlockUuid: 'box' })
    expect(store.getCachedComments(store.getTask(DUP)!)?.map((c) => c.uuid)).toEqual(['a1', 'b2', 'a3', 'b4'])
  })

  it('moves the section itself to a page without comments', async () => {
    await setup({ [TASK]: [note('n1')], [DUP]: [box('dup-box', comment('b1', 1)), note('n2')] })
    await merge()
    expect(below(DUP)).toEqual(['n1', 'n2', 'dup-box'])
    expect(childUuids('dup-box')).toEqual(['b1'])
    expect(store.getTask(DUP)).toMatchObject({ commentCount: 1, commentsBlockUuid: 'dup-box' })
  })

  it('leaves one section when either page has several', async () => {
    await setup({
      [TASK]: [box('box', comment('a1', 1)), box('box2', comment('a4', 4))],
      [DUP]: [box('dup-box', comment('b2', 2)), box('dup-box2', comment('b3', 3))],
    })
    await merge()
    expect(containers(DUP)).toEqual(['box'])
    expect(childUuids('box')).toEqual(['a1', 'b2', 'b3', 'a4'])
  })

  it('does not bring over a section without comments', async () => {
    await setup({ [TASK]: [note('n1')], [DUP]: [box('dup-box', '')] })
    await merge()
    expect(below(DUP)).toEqual(['n1'])
    expect(fake.Editor.moveBlock).not.toHaveBeenCalled()
  })

  const expectDuplicateKept = () => {
    expect(fake.Editor.deletePage).not.toHaveBeenCalled()
    expect(fake.Editor.renamePage).not.toHaveBeenCalled()
  }

  it('keeps the duplicate when a comment cannot be moved, and a retry finishes the merge', async () => {
    await setup({
      [TASK]: [box('box', comment('a1', 1))],
      [DUP]: [box('dup-box', comment('b2', 2), comment('b3', 3))],
    })
    const move = fake.Editor.moveBlock.getMockImplementation()!
    fake.Editor.moveBlock.mockImplementationOnce(move).mockRejectedValueOnce(new Error('outliner busy'))
    await expect(merge()).rejects.toThrow(/Could not move the comments.*outliner busy/)
    expectDuplicateKept()
    expect(childUuids('dup-box')).toEqual(['b3'])

    await merge()
    expect(childUuids('box')).toEqual(['a1', 'b2', 'b3'])
  })

  it('keeps the duplicate when the moves are not confirmed', async () => {
    await setup({ [TASK]: [box('box', comment('a1', 1))], [DUP]: [box('dup-box', comment('b2', 2))] })
    fake.Editor.moveBlock.mockResolvedValue(undefined)
    await expect(merge()).rejects.toThrow(/could not be confirmed/)
    expectDuplicateKept()
  })

  it('keeps the duplicate when a comment was added to it meanwhile', async () => {
    await setup({ [TASK]: [box('box', comment('a1', 1))], [DUP]: [box('dup-box', comment('b2', 2))] })
    const move = fake.Editor.moveBlock.getMockImplementation()!
    fake.Editor.moveBlock.mockImplementationOnce(async (...args) => {
      await fake.Editor.insertBlock('dup-box', 'late', { sibling: false })
      await move(...args)
    })
    await expect(merge()).rejects.toThrow(/not every comment/)
    expectDuplicateKept()
  })

  it('stops when the graph changes midway', async () => {
    await setup({
      [TASK]: [box('box', comment('a1', 1))],
      [DUP]: [box('dup-box', comment('b2', 2), comment('b3', 3))],
    })
    const move = fake.Editor.moveBlock.getMockImplementation()!
    fake.Editor.moveBlock.mockImplementationOnce(async (...args) => {
      await move(...args)
      store.resetForGraphChange()
    })
    expect(isGraphChangedError(await merge().catch((e: unknown) => e))).toBe(true)
    expect(fake.Editor.moveBlock).toHaveBeenCalledTimes(1)
    expectDuplicateKept()
  })

  it('reports a graph switch during the final check as one', async () => {
    await setup({ [TASK]: [box('box', comment('a1', 1))], [DUP]: [box('dup-box', comment('b2', 2))] })
    const read = fake.Editor.getPageBlocksTree.getMockImplementation()!
    fake.Editor.getPageBlocksTree.mockImplementation(async (ref) => {
      if (ref !== `page-${DUP}` || childUuids('dup-box').length > 0) return read(ref)
      store.resetForGraphChange()
      return null as never
    })
    expect(isGraphChangedError(await merge().catch((e: unknown) => e))).toBe(true)
    expectDuplicateKept()
  })

  it('never merges into the other page with the same ticket ID', async () => {
    await setup({ [TASK]: [box('box', comment('a1', 1))], [DUP]: [box('dup-box', comment('b2', 2))] })
    const canonical = store.getEntityByPageName(TASK)!
    store.removeLocalEntity(TASK)
    await expect(
      mutations.mergeComments(canonical, [{ uuid: 'dup-box', children: [{ uuid: 'b2', content: '' }] }])
    ).rejects.toThrow('not found')
    expect(fake.Editor.moveBlock).not.toHaveBeenCalled()
  })

  it('keeps the merged comments when an older read arrives after the merge', async () => {
    await setup({ [TASK]: [box('box', comment('a1', 1))], [DUP]: [box('dup-box', comment('b2', 2))] })
    const stale = structuredClone(await fake.Editor.getPageBlocksTree(`page-${TASK}`))
    await mutations.mergeComments(store.getEntityByPageName(TASK)!, [
      { uuid: 'dup-box', children: [{ uuid: 'b2', content: fake.inspect.block('b2')!.content }] },
    ])
    fake.Editor.getPageBlocksTree.mockResolvedValueOnce(stale)
    await store.refreshPages([TASK])
    expect(store.getTask(TASK)?.commentCount).toBe(2)
    expect(store.getCachedComments(store.getTask(TASK)!)?.map((c) => c.uuid)).toEqual(['a1', 'b2'])
  })

  it('refuses a page that cannot be read', async () => {
    await setup({ [TASK]: [] })
    fake.Editor.getPageBlocksTree.mockResolvedValueOnce(null as never)
    await expect(moveCommentsToPage(TASK, [{ uuid: 'x', children: [] }])).rejects.toThrow('could not be read')
    expect(fake.Editor.moveBlock).not.toHaveBeenCalled()
  })
})

describe('changes made outside the plugin', () => {
  let changes: DbChangeProcessor

  /** Task A with an expanded Comments section and an open popover on it. */
  async function open(blocks: FakeBlockSeed[] = [box('box', comment('c1', 1), comment('c2', 2))]) {
    await setup({ [TASK]: blocks, [OTHER]: [note('n2')] })
    changes = new DbChangeProcessor({
      store,
      mutations,
      todoSync,
      reconciler: { handleChangedBlocks: vi.fn(async () => {}) },
      pageIndex: { invalidate: vi.fn() },
      hydration: { ensureHydrated: vi.fn() },
      observer: { scheduleScan: vi.fn() },
      resolvePageName: async (id) => (await fake.Editor.getPage(id))?.originalName ?? null,
      getHostDoc: () => document,
      onStageError: (stage, err) => {
        throw new Error(`${stage}: ${String(err)}`)
      },
      debounceMs: 60_000,
    })
    cleanups.push(() => changes.destroy())
    store.lastHydratedGraphUrl = 'graph'
    const ctx = createMockUiContext({ store, todoSync, mutations })
    const host = document.body.appendChild(document.createElement('div'))
    host.id = 'section'
    const anchor = document.body.appendChild(document.createElement('button'))
    const section = createCommentsSection(host, ctx, task())
    cleanups.push(store.subscribe(() => section.update(task())), () => section.destroy())
    openCommentsPopover(ctx, task(), anchor)
    await vi.waitFor(() => expect(shown()[0]).toHaveLength(task().commentCount))
    vi.clearAllMocks()
  }

  const task = () => store.getTask(TASK)!
  /** Comment texts in the page section and in the popover. */
  const shown = () =>
    ['#section', '[data-latm-mount="comments-popover"]'].map((root) =>
      [...document.querySelectorAll(`${root} [role="listitem"] .latm-comment-body`)].map((el) => el.textContent)
    )
  const expectShown = (...texts: string[]) => {
    expect(shown()).toEqual([texts, texts])
    expect(task().commentCount).toBe(texts.length)
  }
  const expectNoWrites = () => {
    for (const name of ['updateBlock', 'insertBlock', 'removeBlock', 'moveBlock'] as const) {
      expect(fake.Editor[name]).not.toHaveBeenCalled()
    }
  }
  /** Changes the graph, then reports it as Logseq does, with the changed blocks as they are now. */
  async function change(
    write: () => Promise<unknown>,
    blocks: Array<string | BlockEntity>,
    opts: { fromHistory?: boolean; txData?: unknown[]; hold?: boolean } = {}
  ) {
    await write()
    vi.clearAllMocks()
    changes.enqueue(
      blocks.map((b) => (typeof b === 'string' ? fake.inspect.block(b)! : b)),
      { fromHistory: opts.fromHistory, txData: opts.txData }
    )
    if (!opts.hold) await changes.flush()
  }
  const undo = (write: () => Promise<unknown>, blocks: Array<string | BlockEntity>, txData?: unknown[]) =>
    change(write, blocks, { fromHistory: true, txData })

  it('shows a comment edited in Linked References, and stamps the task once', async () => {
    await open()
    await change(() => fake.Editor.updateBlock('c1', 'by hand'), ['c1'])
    expectShown('by hand', 'c2 text')
    expect(fake.Editor.updateBlock.mock.calls.map(([uuid]) => uuid)).toEqual([`props-${TASK}`])
  })

  it('shows further outside changes at once although the task was just stamped', async () => {
    await open()
    await change(() => fake.Editor.updateBlock('c1', 'by hand'), ['c1'])
    const removed = fake.inspect.block('c2')!
    await change(() => fake.Editor.removeBlock('c2'), [removed])
    expectShown('by hand')
  })

  it('follows undo and redo of an edit, a deletion and the first comment without writing', async () => {
    await open()
    const original = fake.inspect.block('c1')!.content
    await mutations.editComment(TASK, 'c1', 'changed')
    await undo(() => fake.Editor.updateBlock('c1', original), ['c1'])
    expectShown('c1 text', 'c2 text')
    expectNoWrites()
    await undo(() => fake.Editor.updateBlock('c1', 'changed'), ['c1'])
    expectShown('changed', 'c2 text')
    expectNoWrites()

    const c2 = fake.inspect.block('c2')!
    await mutations.deleteComment(TASK, 'c2')
    await undo(() => fake.Editor.insertBlock('box', c2.content, { sibling: false, customUUID: 'c2' }), ['c2'])
    expectShown('changed', 'c2 text')
    expectNoWrites()

    const container = fake.inspect.block('box')!
    await undo(() => fake.Editor.removeBlock('box'), [container])
    expectShown()
    expect(task().commentsBlockUuid).toBeNull()
    expectNoWrites()
  })

  it('does not stamp the task for an edit undone before it was processed', async () => {
    await open()
    const original = fake.inspect.block('c1')!.content
    await change(() => fake.Editor.updateBlock('c1', 'oops'), ['c1'], { hold: true })
    await undo(() => fake.Editor.updateBlock('c1', original), ['c1'])
    expectShown('c1 text', 'c2 text')
    expectNoWrites()
  })

  it('does not stamp the task once the editor closes on an undone edit', async () => {
    await open()
    fake.state.editingBlockUuid = 'c1'
    await change(() => fake.Editor.updateBlock('c1', 'one'), ['c1'])
    // Only the last of two edits is undone, so the page still differs from its last stamp.
    await change(() => fake.Editor.updateBlock('c1', 'one two'), ['c1'])
    await undo(() => fake.Editor.updateBlock('c1', 'one'), ['c1'])
    fake.state.editingBlockUuid = null
    await changes.flushDeferred()
    expectShown('one', 'c2 text')
    expectNoWrites()
  })

  it('still stamps the task when the user goes on typing after an undo', async () => {
    await open()
    fake.state.editingBlockUuid = 'c1'
    await change(() => fake.Editor.updateBlock('c1', 'one'), ['c1'])
    await undo(() => fake.Editor.updateBlock('c1', 'on'), ['c1'])
    await change(() => fake.Editor.updateBlock('c1', 'once'), ['c1'])
    fake.state.editingBlockUuid = null
    await changes.flushDeferred()
    expect(fake.Editor.updateBlock.mock.calls.map(([uuid]) => uuid)).toEqual([`props-${TASK}`])
  })

  it('updates the page a comment was moved away from, and back on undo', async () => {
    await open([box('box', comment('c1', 1))])
    const [from, to] = [fake.inspect.page(TASK)!.id, fake.inspect.page(OTHER)!.id]
    const id = fake.inspect.block('c1')!.id
    const moved = (left: number, now: number) => [
      [id, 'page', left, 1, false],
      [id, 'page', now, 1, true],
    ]
    await undo(() => fake.Editor.moveBlock('c1', 'n2'), ['c1'], moved(from, to))
    expectShown()
    await undo(() => fake.Editor.moveBlock('c1', 'box', { children: true }), ['c1'], moved(to, from))
    expectShown('c1 text')
    expectNoWrites()
  })

  it('shows the undone state when the undo lands while the comments are still loading', async () => {
    await setup({ [TASK]: [box('box', comment('c1', 1), comment('c2', 2))] })
    const stale = await fake.Editor.getPageBlocksTree(`page-${TASK}`)
    let answer!: (tree: BlockEntity[]) => void
    fake.Editor.getPageBlocksTree.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    const loading = store.loadComments(TASK)
    await fake.Editor.removeBlock('c2')
    await store.refreshPages([TASK])
    answer(stale)
    expect((await loading).map((c) => c.uuid)).toEqual(['c1'])
    expect(store.getTask(TASK)?.commentCount).toBe(1)
  })
})
