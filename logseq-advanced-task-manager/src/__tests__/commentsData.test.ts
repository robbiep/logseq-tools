/**
 * Task/Project comments end to end on the data layer (T-21183.1): startup counts, lazy loading and
 * caching, and add/edit/delete against the in-memory Logseq.
 */
import type { BlockEntity } from '@logseq/libs/dist/LSPlugin'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DbChangeProcessor } from '../data/dbChangeProcessor'
import { GraphChangedError } from '../data/graphChanged'
import { EntityMutations } from '../data/mutations'
import { TaskManagerStore } from '../data/store'
import { TodoSyncManager } from '../data/todoSync'
import { COMMENTS_CONTAINER_CONTENT } from '../model/comments'
import { createFakeLogseq, installFakeLogseq, type FakeBlockSeed, type FakeLogseq } from './helpers/logseqFake'

const TASK = 'Tasks/(T-1) Alpha'
const PROJECT = 'Projects/(P-1) Launch'
const OLD = 'Jan 1st, 2026 09:00'
const NOW = new Date(2026, 11, 4, 16, 45, 9)
const NOW_MINUTE = 'Dec 4th, 2026 16:45'
const NOW_SECOND = `${NOW_MINUTE}:09`
const COMMENT_OLD = 'Jan 1st, 2026 09:00:00'

const container = (children: FakeBlockSeed[], uuid = 'box'): FakeBlockSeed => ({
  uuid,
  content: COMMENTS_CONTAINER_CONTENT,
  children,
})
const comment = (uuid: string, body: string): FakeBlockSeed => ({
  uuid,
  content: `${body}\ncreated:: ${COMMENT_OLD}\nedited:: ${COMMENT_OLD}`,
})

let fake: FakeLogseq
let store: TaskManagerStore
let mutations: EntityMutations
let restore: () => void

async function setup(taskBlocks: FakeBlockSeed[] = [''], projectBlocks: FakeBlockSeed[] = ['']) {
  fake = createFakeLogseq({
    pages: [
      { name: TASK, uuid: 'task-page', blocks: [`status:: Todo\nedited:: ${OLD}`, ...taskBlocks] },
      { name: PROJECT, uuid: 'project-page', blocks: [`status:: Planned\nedited:: ${OLD}`, ...projectBlocks] },
      { name: 'Tasks/(T-2) Beta', blocks: [`status:: Todo\nedited:: ${OLD}`, ''] },
    ],
  })
  restore = installFakeLogseq(fake)
  store = new TaskManagerStore()
  mutations = new EntityMutations(store, new TodoSyncManager(store))
  await store.hydrate()
  // The fake's Datalog has no pre-blocks: read Block 1 the way a page refresh does.
  await store.refreshPages([TASK, PROJECT])
  vi.clearAllMocks()
}

const task = () => store.getTask(TASK)!
/** The `[container, [comment contents]]` pairs on a page. */
const commentTree = (page = TASK) =>
  fake.inspect
    .blocks(page)
    .filter((b) => b.content.includes('latm-comments'))
    .map((b) => (b.children as Array<{ content: string }>).map((c) => c.content))
/** Holds back the next page tree read; the result answers it. */
function holdNextRead() {
  let answer!: (tree: BlockEntity[]) => void
  fake.Editor.getPageBlocksTree.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
  return (tree: unknown) => answer(tree as BlockEntity[])
}
const bodies = (page = TASK) => store.getCachedComments(store.getEntityByPageName(page)!)?.map((c) => c.body)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
})

afterEach(() => {
  store.cancelUnconfirmedRechecks()
  restore()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('startup hydration', () => {
  it('fills counts and container uuids without reading any entity page tree', async () => {
    await setup([container([comment('c1', 'one'), comment('c2', 'two')])], [container([], 'pbox')])
    store = new TaskManagerStore()
    await store.hydrate()
    expect(store.getTask(TASK)).toMatchObject({ commentCount: 2, commentsBlockUuid: 'box' })
    expect(store.getProject(PROJECT)).toMatchObject({ commentCount: 0, commentsBlockUuid: 'pbox' })
    expect(store.getTask('Tasks/(T-2) Beta')).toMatchObject({ commentCount: 0, commentsBlockUuid: null })
    const trees = fake.Editor.getPageBlocksTree.mock.calls.map(([ref]) => ref)
    expect(trees).not.toContain('task-page')
    expect(trees).not.toContain('project-page')
    expect(store.getCachedComments(store.getTask(TASK)!)).toBeNull()
  })

  it('asks for the containers by the indexed marker reference and never for bodies', async () => {
    await setup()
    await store.hydrate()
    const queries = fake.DB.datascriptQuery.mock.calls.map(([q]) => q).filter((q) => q.includes('latm-comments'))
    expect(queries).toHaveLength(1)
    expect(queries[0]).toContain('[?c :block/refs ?ref]')
    expect(queries[0]).toContain('{:block/_parent [:db/id]}')
  })

  it('ignores nested containers and blocks that only mention the marker', async () => {
    await setup([
      { content: 'note', children: [container([comment('c1', 'x')])] },
      { content: 'see [[latm-comments]]', children: ['reply'] },
    ])
    expect(task()).toMatchObject({ commentCount: 0, commentsBlockUuid: null })
    await store.hydrate()
    expect(task()).toMatchObject({ commentCount: 0, commentsBlockUuid: null })
  })

  it('adds up several containers', async () => {
    await setup([container([comment('c1', 'a')], 'box1'), container([comment('c2', 'b')], 'box2')])
    store = new TaskManagerStore()
    await store.hydrate()
    expect(store.getTask(TASK)).toMatchObject({ commentCount: 2, commentsBlockUuid: 'box1' })
  })

  it('scans block properties when the graph does not index property pages', async () => {
    await setup([container([comment('c1', 'one')])])
    const answer = fake.DB.datascriptQuery.getMockImplementation()!
    fake.DB.datascriptQuery.mockImplementation(async (q: string) =>
      q.includes('[?c :block/refs ?ref]') ? [] : answer(q)
    )
    store = new TaskManagerStore()
    await store.hydrate()
    expect(store.getTask(TASK)?.commentCount).toBe(0)
    fake.App.getCurrentGraphConfigs.mockResolvedValue(false)
    await store.hydrate()
    expect(store.getTask(TASK)?.commentCount).toBe(1)
  })

  it('counts comments without property pages although a note links to the marker page', async () => {
    await setup([{ uuid: 'note', content: 'see [[latm-comments]]' }, container([comment('c1', 'one')])])
    const answer = fake.DB.datascriptQuery.getMockImplementation()!
    // The container isn't indexed then, but the note's own link is.
    fake.DB.datascriptQuery.mockImplementation(async (q: string) =>
      q.includes('[?c :block/refs ?ref]')
        ? [[{ uuid: 'note', content: 'see [[latm-comments]]', parent: { name: TASK.toLowerCase() } }]]
        : answer(q)
    )
    fake.App.getCurrentGraphConfigs.mockResolvedValue(false)
    store = new TaskManagerStore()
    await store.hydrate()
    expect(store.getTask(TASK)).toMatchObject({ commentCount: 1, commentsBlockUuid: 'box' })
  })

  it('counts comments when the graph config cannot be read', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    await setup([container([comment('c1', 'one')])])
    fake.App.getCurrentGraphConfigs.mockRejectedValue(new Error('boom'))
    store = new TaskManagerStore()
    await store.hydrate()
    expect(store.getTask(TASK)?.commentCount).toBe(1)
  })

  it('keeps known counts when the query fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    await setup([container([comment('c1', 'one')])])
    const answer = fake.DB.datascriptQuery.getMockImplementation()!
    fake.DB.datascriptQuery.mockImplementation(async (q: string) => {
      if (q.includes('latm-comments')) throw new Error('boom')
      return answer(q)
    })
    await store.hydrate()
    expect(task()).toMatchObject({ commentCount: 1, commentsBlockUuid: 'box' })
  })
})

describe('loading and caching', () => {
  it('reads a page once, however many ask', async () => {
    await setup([container([comment('c1', 'one')])])
    const [a, b] = await Promise.all([store.loadComments(TASK), store.loadComments(TASK)])
    expect(a).toEqual([{ uuid: 'c1', body: 'one', createdAt: COMMENT_OLD, editedAt: COMMENT_OLD }])
    expect(b).toBe(a)
    await store.loadComments(TASK)
    expect(fake.Editor.getPageBlocksTree).toHaveBeenCalledTimes(1)
  })

  it('resolves pre-rename names, and nothing for other pages', async () => {
    await setup([container([comment('c1', 'one')])])
    expect(await store.loadComments('Tasks/(T-1) Former title')).toHaveLength(1)
    expect(await store.loadComments('Some page')).toEqual([])
  })

  it('refreshes loaded comments and notifies when only a body changed', async () => {
    await setup([container([comment('c1', 'one')])])
    await store.loadComments(TASK)
    const listener = vi.fn()
    store.subscribe(listener)
    await fake.Editor.updateBlock('c1', `by hand\ncreated:: ${COMMENT_OLD}`)
    await store.refreshPages([TASK])
    expect(bodies()).toEqual(['by hand'])
    expect(listener).toHaveBeenCalledTimes(1)
    expect(store.lastChange).toMatchObject({ kind: 'task-updated', lowerName: TASK.toLowerCase() })
    await store.refreshPages([TASK])
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('does not load comments on a refresh of a page nobody opened', async () => {
    await setup([container([comment('c1', 'one')])])
    await store.refreshPages([TASK])
    expect(store.getCachedComments(task())).toBeNull()
  })

  it('keeps the 50 most recently used pages', async () => {
    await setup()
    const names = Array.from({ length: 51 }, (_, i) => `Tasks/(T-${100 + i}) Bulk`)
    names.forEach((name) => fake.addPage({ name, blocks: ['status:: Todo'] }))
    await store.hydrate()
    for (const name of names.slice(0, 50)) await store.loadComments(name)
    await store.loadComments(names[0])
    await store.loadComments(names[50])
    expect(store.getCachedComments(store.getTask(names[0])!)).toEqual([])
    expect(store.getCachedComments(store.getTask(names[1])!)).toBeNull()
  })

  it('stays within the limit when a refresh lands during a load', async () => {
    await setup()
    const names = Array.from({ length: 50 }, (_, i) => `Tasks/(T-${100 + i}) Bulk`)
    names.forEach((name) => fake.addPage({ name, blocks: ['status:: Todo'] }))
    await store.hydrate()
    for (const name of names) await store.loadComments(name)
    const answer = holdNextRead()
    const loading = store.loadComments(TASK)
    await store.refreshPages([TASK])
    expect(names.filter((name) => store.getCachedComments(store.getTask(name)!))).toHaveLength(49)
    answer(await fake.Editor.getPageBlocksTree('task-page'))
    await loading
  })

  it('loads comments again after a hydration, even when only a body changed', async () => {
    await setup([container([comment('c1', 'one')])])
    await store.loadComments(TASK)
    await store.hydrate()
    await store.loadComments(TASK)
    const listener = vi.fn()
    store.subscribe(listener)
    // Same count and container: nothing in the counts tells.
    await fake.Editor.updateBlock('c1', `synced\ncreated:: ${COMMENT_OLD}`)
    await store.hydrate()
    expect(store.getCachedComments(task())).toBeNull()
    expect(listener).toHaveBeenCalledTimes(1)
    expect(await store.loadComments(TASK)).toMatchObject([{ uuid: 'c1', body: 'synced' }])
  })

  it('keeps a comment just written through a hydration, until its window is over', async () => {
    await setup()
    await mutations.addComment(TASK, 'mine')
    await store.hydrate()
    expect(bodies()).toEqual(['mine'])
    vi.setSystemTime(NOW.getTime() + store.localWriteConfirmMs)
    await store.hydrate()
    expect(store.getCachedComments(task())).toBeNull()
  })

  it('reads the page again when a hydration overtakes a load', async () => {
    await setup([container([comment('c1', 'one')])])
    const stale = structuredClone(await fake.Editor.getPageBlocksTree('task-page'))
    const answer = holdNextRead()
    const loading = store.loadComments(TASK)
    await fake.Editor.updateBlock('c1', 'synced')
    await store.hydrate()
    answer(stale)
    expect((await loading).map((c) => c.body)).toEqual(['synced'])
    expect(bodies()).toEqual(['synced'])
  })

  it.each([
    ['ignores a page refresh begun before a hydration', true, 2],
    ['applies a page refresh begun during a hydration', false, 1],
  ])('%s', async (_name, before, count) => {
    await setup([container([comment('c1', 'one')])])
    await store.loadComments(TASK)
    const oneComment = structuredClone(await fake.Editor.getPageBlocksTree('task-page'))
    await fake.Editor.insertBlock('box', 'two', { sibling: false })
    const answer = holdNextRead()
    const reads = fake.Editor.getPageBlocksTree.mock.calls.length
    const refresh = async () => {
      const refreshing = store.refreshPages([TASK])
      await vi.waitFor(() => expect(fake.Editor.getPageBlocksTree.mock.calls.length).toBeGreaterThan(reads))
      return { refreshing }
    }
    let run: { refreshing: Promise<void> }
    if (before) {
      run = await refresh()
      await store.hydrate()
    } else {
      // Starts once the hydration has asked for the counts (2); the page then loses a comment.
      const query = fake.DB.datascriptQuery.getMockImplementation()!
      let started: Promise<{ refreshing: Promise<void> }> | undefined
      fake.DB.datascriptQuery.mockImplementation(async (q: string) => {
        const rows = await query(q)
        if (q.includes('latm-comments')) await (started = refresh())
        return rows
      })
      await store.hydrate()
      run = await started!
    }
    expect(task().commentCount).toBe(2)
    answer(oneComment)
    await run.refreshing
    expect(task().commentCount).toBe(count)
  })

  it('caches nothing for a page that stopped being an entity while it was read', async () => {
    await setup([container([comment('c1', 'one')])])
    const tree = structuredClone(await fake.Editor.getPageBlocksTree('task-page'))
    await store.hydrate()
    const answer = holdNextRead()
    const deleting = mutations.deleteComment(TASK, 'gone')
    await vi.waitFor(() => expect(fake.Editor.getPageBlocksTree).toHaveBeenCalledTimes(2))
    store.tasksByLower.delete(TASK.toLowerCase())
    answer(tree)
    await deleting
    expect(store.getCachedComments({ uuid: 'task-page' })).toBeNull()
  })

  it('ignores a page refresh older than what was loaded meanwhile', async () => {
    await setup([container([comment('c1', 'one')])])
    const stale = structuredClone(await fake.Editor.getPageBlocksTree('task-page'))
    const answer = holdNextRead()
    const refreshing = store.refreshPages([TASK])
    await vi.waitFor(() => expect(fake.Editor.getPageBlocksTree).toHaveBeenCalledTimes(2))
    await fake.Editor.insertBlock('box', 'two', { sibling: false })
    await store.loadComments(TASK)
    answer(stale)
    await refreshing
    expect(bodies()).toEqual(['one', 'two'])
    expect(task().commentCount).toBe(2)
  })

  it('keeps loaded comments when the page is renamed elsewhere', async () => {
    await setup([container([comment('c1', 'one')])])
    await store.loadComments(TASK)
    await fake.Editor.renamePage(TASK, 'Tasks/(T-1) Renamed')
    await store.refreshPages(['Tasks/(T-1) Renamed'])
    expect(store.getTask(TASK)).toBeNull()
    expect(bodies('Tasks/(T-1) Renamed')).toEqual(['one'])
  })

  it('caches nothing from a graph that was closed while reading', async () => {
    await setup([container([comment('c1', 'one')])])
    const loading = store.loadComments(TASK)
    store.resetForGraphChange()
    expect(await loading).toEqual([])
    expect(store.getCachedComments({ uuid: 'task-page' })).toBeNull()
  })
})

describe('addComment', () => {
  it('creates the container below the notes with the first comment', async () => {
    await setup(['A note'])
    const listener = vi.fn()
    store.subscribe(listener)
    const added = await mutations.addComment(TASK, 'Hello\n- item')

    expect(added).toEqual({
      uuid: expect.any(String),
      body: 'Hello\n• item',
      createdAt: NOW_SECOND,
      editedAt: NOW_SECOND,
    })
    expect(fake.inspect.contents(TASK)).toEqual([
      `status:: Todo\nedited:: ${NOW_MINUTE}`,
      'A note',
      '## Comments\nlatm-comments:: true',
    ])
    expect(commentTree()).toEqual([[`Hello\n• item\ncreated:: ${NOW_SECOND}\nedited:: ${NOW_SECOND}`]])
    expect(task()).toMatchObject({
      commentCount: 1,
      commentsBlockUuid: fake.inspect.blocks(TASK)[2].uuid,
      editedAt: NOW_MINUTE,
    })
    expect(bodies()).toEqual(['Hello\n• item'])
    expect(listener).toHaveBeenCalledTimes(1)
    // Never opens Logseq's editor on the new blocks.
    for (const [, , opts] of fake.Editor.insertBlock.mock.calls) expect(opts).toMatchObject({ focus: false })
  })

  it('appends to an existing container, on Projects too', async () => {
    await setup([''], [container([comment('c1', 'one')])])
    await mutations.addComment(PROJECT, 'two')
    expect(bodies(PROJECT)).toEqual(['one', 'two'])
    expect(commentTree(PROJECT)).toHaveLength(1)
    expect(store.getProject(PROJECT)).toMatchObject({ commentCount: 2, commentsBlockUuid: 'box', editedAt: NOW_MINUTE })
  })

  it("does not use a user's own Comments heading", async () => {
    await setup([{ content: '## Comments', children: ['mine'] }])
    await mutations.addComment(TASK, 'hi')
    expect(fake.inspect.contents(TASK).slice(1)).toEqual(['## Comments', COMMENTS_CONTAINER_CONTENT])
    expect(task().commentCount).toBe(1)
  })

  it('makes one container for concurrent comments and one comment for a double submit', async () => {
    await setup()
    const [a, b, c] = await Promise.all([
      mutations.addComment(TASK, 'same'),
      mutations.addComment(TASK, 'same '),
      mutations.addComment(TASK, 'other'),
    ])
    expect(b).toBe(a)
    expect(c.uuid).not.toBe(a.uuid)
    expect(commentTree()).toHaveLength(1)
    expect(bodies()).toEqual(['same', 'other'])
    // A deliberate repeat after the first settled is a new comment.
    await mutations.addComment(TASK, 'same')
    expect(task().commentCount).toBe(3)
  })

  it('finds the entity by a pre-rename name and after a rename in flight', async () => {
    await setup()
    await mutations.addComment('Tasks/(T-1) Former title', 'one')
    const renaming = mutations.renameEntity(TASK, 'Renamed')
    const adding = mutations.addComment(TASK, 'two')
    await Promise.all([renaming, adding])
    expect(bodies('Tasks/(T-1) Renamed')).toEqual(['one', 'two'])
    expect(store.getTask('Tasks/(T-1) Renamed')?.commentCount).toBe(2)
    expect(store.getTask(TASK)).toBeNull()
    expect(fake.inspect.pageNames()).not.toContain(TASK)
  })

  it('rejects blank comments and unknown entities without writing', async () => {
    await setup()
    await expect(mutations.addComment(TASK, ' \n ')).rejects.toThrow('empty')
    await expect(mutations.addComment('Tasks/(T-99) Gone', 'x')).rejects.toThrow('not found')
    expect(fake.Editor.insertBlock).not.toHaveBeenCalled()
  })

  it('throws for a page deleted meanwhile instead of re-creating it', async () => {
    await setup()
    await fake.Editor.deletePage(TASK)
    await expect(mutations.addComment(TASK, 'x')).rejects.toThrow('no longer exists')
    expect(fake.inspect.pageNames()).not.toContain(TASK)
  })

  it('writes the properties block of a page without any blocks first', async () => {
    await setup()
    fake.addPage({ name: 'Tasks/(T-7) Bare', blocks: [] })
    await store.hydrate()
    await mutations.addComment('Tasks/(T-7) Bare', 'hi')
    expect(fake.inspect.contents('Tasks/(T-7) Bare')).toEqual([`edited:: ${NOW_MINUTE}`, COMMENTS_CONTAINER_CONTENT])
  })

  it('removes the new container again when the comment cannot be saved', async () => {
    await setup()
    const insert = fake.Editor.insertBlock.getMockImplementation()!
    fake.Editor.insertBlock.mockImplementationOnce(insert).mockRejectedValueOnce(new Error('disk full'))
    await expect(mutations.addComment(TASK, 'x')).rejects.toThrow('disk full')
    expect(commentTree()).toEqual([])
    expect(task()).toMatchObject({ commentCount: 0, editedAt: OLD })
    // The failure doesn't block the next one.
    await mutations.addComment(TASK, 'x')
    expect(task().commentCount).toBe(1)
  })

  it('marks removing the new container as its own write after a slow failure', async () => {
    await setup()
    const insert = fake.Editor.insertBlock.getMockImplementation()!
    fake.Editor.insertBlock.mockImplementationOnce(insert).mockImplementationOnce(async () => {
      vi.setSystemTime(Date.now() + 3000)
      throw new Error('disk full')
    })
    let own: boolean | undefined
    fake.Editor.removeBlock.mockImplementationOnce(async () => {
      own = mutations.isEditedTouchSuppressed(TASK)
    })
    await expect(mutations.addComment(TASK, 'x')).rejects.toThrow('disk full')
    expect(own).toBe(true)
  })

  it('keeps a saved comment when only the edited:: stamp fails', async () => {
    await setup()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    fake.Editor.updateBlock.mockRejectedValueOnce(new Error('nope'))
    await expect(mutations.addComment(TASK, 'x')).resolves.toMatchObject({ body: 'x' })
    expect(task()).toMatchObject({ commentCount: 1, editedAt: OLD })
    expect(error).toHaveBeenCalled()
  })
})

describe('editComment', () => {
  const RICH = `old\nid:: c1\ncreated:: ${COMMENT_OLD}\nedited:: ${COMMENT_OLD}\nmood:: ok`

  it('changes the body and edited:: only', async () => {
    await setup([container([{ uuid: 'c1', content: RICH, children: ['reply'] }, comment('c2', 'two')])])
    const edited = await mutations.editComment(TASK, 'c1', 'new\ntext')
    expect(edited).toEqual({ uuid: 'c1', body: 'new\ntext', createdAt: COMMENT_OLD, editedAt: NOW_SECOND })
    expect(fake.inspect.block('c1')).toMatchObject({
      content: `new\ntext\nid:: c1\ncreated:: ${COMMENT_OLD}\nedited:: ${NOW_SECOND}\nmood:: ok`,
      children: [{ content: 'reply' }],
    })
    expect(bodies()).toEqual(['new\ntext', 'two'])
    expect(task()).toMatchObject({ commentCount: 2, editedAt: NOW_MINUTE })
  })

  it('writes nothing when the body is unchanged', async () => {
    await setup([container([comment('c1', 'one')])])
    await mutations.editComment(TASK, 'c1', ' one\n')
    expect(fake.Editor.updateBlock).not.toHaveBeenCalled()
    expect(task().editedAt).toBe(OLD)
  })

  it('refuses blocks that are not comments of this page', async () => {
    await setup([{ uuid: 'note', content: 'note' }, container([comment('c1', 'one')])], [container([comment('p1', 'p')], 'pbox')])
    await expect(mutations.editComment(TASK, 'note', 'x')).rejects.toThrow('no longer exists')
    await expect(mutations.editComment(TASK, 'p1', 'x')).rejects.toThrow('no longer exists')
    await expect(mutations.editComment(TASK, 'c1', '')).rejects.toThrow('empty')
    expect(fake.Editor.updateBlock).not.toHaveBeenCalled()
  })

  it('applies concurrent edits in order', async () => {
    await setup([container([comment('c1', 'one')])])
    await Promise.all([mutations.editComment(TASK, 'c1', 'first'), mutations.editComment(TASK, 'c1', 'second')])
    expect(bodies()).toEqual(['second'])
  })
})

describe('stale page reads after a comment write', () => {
  // Same minute as the entity's own `edited::`, so nothing on the record tells the reads apart.
  async function addThenEdit() {
    await setup()
    const added = await mutations.addComment(TASK, 'old')
    await store.refreshPages([TASK])
    const staleTree = structuredClone(await fake.Editor.getPageBlocksTree('task-page'))
    await mutations.editComment(TASK, added.uuid, 'new')
    return { added, staleTree }
  }

  it('keeps the edited body, then follows the page once the window is over', async () => {
    const { added, staleTree } = await addThenEdit()
    fake.Editor.getPageBlocksTree.mockResolvedValueOnce(staleTree)
    await store.refreshPages([TASK])
    expect(bodies()).toEqual(['new'])

    await fake.Editor.updateBlock(added.uuid, 'by hand')
    vi.setSystemTime(NOW.getTime() + store.localWriteConfirmMs)
    await store.refreshPages([TASK])
    expect(bodies()).toEqual(['by hand'])
  })

  it('applies an undo at once', async () => {
    const { staleTree } = await addThenEdit()
    store.dropUnconfirmedWrites([TASK])
    fake.Editor.getPageBlocksTree.mockResolvedValueOnce(staleTree)
    await store.refreshPages([TASK])
    expect(bodies()).toEqual(['old'])
  })
})

describe('several containers (a sync conflict)', () => {
  it('adds to the end of the list and survives a hydration in any order', async () => {
    await setup([container([comment('a1', 'a')], 'box-b'), container([comment('b1', 'b')], 'box-a')])
    await store.loadComments(TASK)
    await mutations.addComment(TASK, 'new')
    expect(bodies()).toEqual(['a', 'b', 'new'])
    expect(task().commentsBlockUuid).toBe('box-a')
    await store.hydrate()
    expect(bodies()).toEqual(['a', 'b', 'new'])
  })
})

describe('deleteComment', () => {
  it('removes one comment and keeps the rest', async () => {
    await setup([container([comment('c1', 'one'), comment('c2', 'two')])])
    await mutations.deleteComment(TASK, 'c1')
    expect(fake.Editor.removeBlock.mock.calls).toEqual([['c1']])
    expect(bodies()).toEqual(['two'])
    expect(task()).toMatchObject({ commentCount: 1, commentsBlockUuid: 'box', editedAt: NOW_MINUTE })
  })

  it('removes the last comment and its container in one removal', async () => {
    await setup(['A note', container([comment('c1', 'one')])])
    await mutations.deleteComment(TASK, 'c1')
    expect(fake.Editor.removeBlock.mock.calls).toEqual([['box']])
    expect(fake.inspect.contents(TASK).slice(1)).toEqual(['A note'])
    expect(bodies()).toEqual([])
    expect(task()).toMatchObject({ commentCount: 0, commentsBlockUuid: null })
  })

  it('accepts a comment that is already gone (double click)', async () => {
    await setup([container([comment('c1', 'one'), comment('c2', 'two')])])
    await Promise.all([mutations.deleteComment(TASK, 'c1'), mutations.deleteComment(TASK, 'c1')])
    expect(fake.Editor.removeBlock).toHaveBeenCalledTimes(1)
    expect(task().commentCount).toBe(1)
  })

  it.each([
    ['deleting', (uuid: string) => mutations.deleteComment(TASK, uuid)],
    [
      'editing',
      (uuid: string) =>
        expect(mutations.editComment(TASK, uuid, 'x')).rejects.toThrow('no longer exists'),
    ],
  ])('shows at once that a just added comment is gone when %s it', async (_name, write) => {
    await setup([container([comment('c1', 'one')])])
    const added = await mutations.addComment(TASK, 'two')
    await fake.Editor.removeBlock(added.uuid)
    await write(added.uuid)
    expect(bodies()).toEqual(['one'])
    expect(task().commentCount).toBe(1)
  })

  it('fails rather than pretend while the page reads as empty', async () => {
    await setup([container([comment('c1', 'one')])])
    fake.Editor.getPageBlocksTree.mockResolvedValueOnce([])
    await expect(mutations.deleteComment(TASK, 'c1')).rejects.toThrow('still loading')
  })
})

describe('graph switches', () => {
  it('stops before writing when the graph changed while the page was read', async () => {
    await setup([container([comment('c1', 'one')])])
    for (const write of [
      () => mutations.addComment(TASK, 'x'),
      () => mutations.editComment(TASK, 'c1', 'x'),
      () => mutations.deleteComment(TASK, 'c1'),
    ]) {
      await store.hydrate()
      const read = fake.Editor.getPageBlocksTree.getMockImplementation()!
      fake.Editor.getPageBlocksTree.mockImplementationOnce(async (ref) => {
        const tree = await read(ref)
        store.resetForGraphChange()
        mutations.resetForGraphChange()
        return tree
      })
      await expect(write()).rejects.toBeInstanceOf(GraphChangedError)
    }
    expect(fake.Editor.insertBlock).not.toHaveBeenCalled()
    expect(fake.Editor.updateBlock).not.toHaveBeenCalled()
    expect(fake.Editor.removeBlock).not.toHaveBeenCalled()
  })

  it('reports a landed write and leaves the new graph alone', async () => {
    await setup([container([comment('c1', 'one')])])
    const update = fake.Editor.updateBlock.getMockImplementation()!
    fake.Editor.updateBlock.mockImplementationOnce(async (...args) => {
      await update(...args)
      store.resetForGraphChange()
    })
    await expect(mutations.editComment(TASK, 'c1', 'x')).rejects.toMatchObject({ landed: true })
    expect(fake.Editor.updateBlock).toHaveBeenCalledTimes(1)
    expect(store.tasksByLower.size).toBe(0)
  })
})

describe('DB.onChanged', () => {
  function processor(): DbChangeProcessor {
    return new DbChangeProcessor({
      store,
      mutations,
      todoSync: { handleDbChangedBlocks: vi.fn(async () => {}) },
      reconciler: { handleChangedBlocks: vi.fn(async () => {}) },
      pageIndex: { invalidate: vi.fn() },
      hydration: { ensureHydrated: vi.fn() },
      observer: { scheduleScan: vi.fn() },
      resolvePageName: async (id) => (await fake.Editor.getPage(id))?.originalName ?? null,
      getHostDoc: () => null,
      onStageError: (stage, err) => {
        throw new Error(`${stage}: ${String(err)}`)
      },
      debounceMs: 0,
    })
  }

  it('shows an undone and redone comment at once, without writing', async () => {
    await setup([container([comment('c1', 'one')])])
    const dbChanges = processor()
    const added = await mutations.addComment(TASK, 'two')
    const block = fake.inspect.block(added.uuid)!
    vi.clearAllMocks()

    await fake.Editor.removeBlock(added.uuid)
    dbChanges.enqueue([block], { fromHistory: true })
    await dbChanges.flush()
    expect(task().commentCount).toBe(1)
    expect(bodies()).toEqual(['one'])

    await fake.Editor.insertBlock('box', block.content, { sibling: false, customUUID: added.uuid })
    dbChanges.enqueue([block], { fromHistory: true })
    await dbChanges.flush()
    expect(task().commentCount).toBe(2)
    expect(bodies()).toEqual(['one', 'two'])
    expect(fake.Editor.updateBlock).not.toHaveBeenCalled()
    dbChanges.destroy()
  })

  it("does not take the plugin's own comment write for a user edit", async () => {
    await setup()
    const dbChanges = processor()
    const added = await mutations.addComment(TASK, 'hi')
    vi.clearAllMocks()
    dbChanges.enqueue([fake.inspect.block(added.uuid)!])
    await dbChanges.flush()
    expect(fake.Editor.updateBlock).not.toHaveBeenCalled()
    expect(task().commentCount).toBe(1)
    dbChanges.destroy()
  })
})

describe('slow writes', () => {
  it('keeps every write marked as its own although Logseq answers slowly', async () => {
    await setup()
    const read = fake.Editor.getPageBlocksTree.getMockImplementation()!
    // Longer than the own-write window.
    fake.Editor.getPageBlocksTree.mockImplementation(async (ref) => {
      vi.setSystemTime(Date.now() + 3000)
      return read(ref)
    })
    const suppressed: Array<[string, boolean]> = []
    for (const name of ['insertBlock', 'updateBlock', 'removeBlock'] as const) {
      const write = fake.Editor[name].getMockImplementation() as (...args: unknown[]) => Promise<never>
      fake.Editor[name].mockImplementation(async (...args: unknown[]) => {
        suppressed.push([name, mutations.isEditedTouchSuppressed(TASK)])
        return write(...args)
      })
    }
    const added = await mutations.addComment(TASK, 'one')
    vi.setSystemTime(Date.now() + 60_000)
    await mutations.editComment(TASK, added.uuid, 'two')
    vi.setSystemTime(Date.now() + 60_000)
    await mutations.deleteComment(TASK, added.uuid)
    expect(new Set(suppressed.map(([name]) => name))).toEqual(
      new Set(['insertBlock', 'updateBlock', 'removeBlock'])
    )
    expect(suppressed.filter(([, own]) => !own)).toEqual([])
  })
})

describe('other entity operations', () => {
  it('clones a task without its comments', async () => {
    await setup(['A note', container([comment('c1', 'one')])])
    const [copy] = await mutations.bulkCloneTasks([TASK])
    expect(fake.inspect.contents(copy.originalName).slice(1)).toEqual(['A note'])
    expect(copy).toMatchObject({ commentCount: 0, commentsBlockUuid: null })
  })

  it('keeps the count when a task becomes a project', async () => {
    await setup([container([comment('c1', 'one')])])
    const { newPageName } = await mutations.convertEntity(TASK, 'project')
    expect(store.getProject(newPageName)).toMatchObject({ commentCount: 1, commentsBlockUuid: 'box' })
  })

  it('counts a comment that lands while its task is being converted', async () => {
    await setup([container([comment('c1', 'one')])])
    const insert = fake.Editor.insertBlock.getMockImplementation()!
    let release!: () => void
    const released = new Promise<void>((resolve) => (release = resolve))
    fake.Editor.insertBlock.mockImplementationOnce(async (...args) => {
      await released
      return insert(...args)
    })
    const adding = mutations.addComment(TASK, 'two')
    await vi.waitFor(() => expect(fake.Editor.insertBlock).toHaveBeenCalled())
    const rename = fake.Editor.renamePage.getMockImplementation()!
    fake.Editor.renamePage.mockImplementationOnce(async (...args) => {
      release()
      await adding
      return rename(...args)
    })
    const { newPageName } = await mutations.convertEntity(TASK, 'project')
    expect(store.getProject(newPageName)?.commentCount).toBe(2)
  })

  it('shows what changed on the page between two conversions', async () => {
    await setup([container([comment('c1', 'one')])])
    await store.loadComments(TASK)
    const page = (await mutations.convertEntity(TASK, 'page')).newPageName
    expect(store.getCachedComments({ uuid: 'task-page' })).toBeNull()
    await fake.Editor.updateBlock('c1', 'by hand')
    const { newPageName } = await mutations.convertPageToEntity(page, 'task')
    await store.loadComments(newPageName)
    expect(bodies(newPageName)).toEqual(['by hand'])
  })

  it('counts the comments of a page that becomes a task', async () => {
    await setup()
    fake.addPage({ name: 'Former task', blocks: ['text', container([comment('c1', 'one')])] })
    const { newPageName } = await mutations.convertPageToEntity('Former task', 'task')
    expect(store.getTask(newPageName)).toMatchObject({ commentCount: 1, commentsBlockUuid: 'box' })
  })
})
