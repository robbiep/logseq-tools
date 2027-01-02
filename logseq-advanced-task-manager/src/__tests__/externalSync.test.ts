import type { BlockEntity } from '@logseq/libs/dist/LSPlugin'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DbChangeProcessor } from '../data/dbChangeProcessor'
import { ExternalSyncController, type ExternalSyncOptions } from '../data/externalSync'
import type { EntityMutations } from '../data/mutations'
import { TicketReconciler } from '../data/reconcile'
import { PageViewsManager } from '../host/pageViews'
import { createCommentThread } from '../ui/commentThread'
import { answerEmptinessQueries, type FakeBlockSeed } from './helpers/logseqFake'
import {
  cleanUpComments,
  comment,
  commentsBox,
  createCommentsEnv,
  createDbChanges,
  type CommentsEnv,
} from './helpers/commentHarness'
import { createMockUiContext } from './helpers/factories'

/**
 * T-21294: another app edits a page's file. Logseq OG imports it without any `DB.onChanged` and
 * under a new page uuid (`fake.reparsePage`).
 */

const TASK = 'Tasks/(T-1) Alpha'
const OTHER = 'Tasks/(T-2) Beta'
const PROJECT = 'Projects/(P-1) Core'
const HUB = 'Tasks Hub'

const block1 = (status: string, extra = '') => `status:: ${status}${extra}`

interface Env extends CommentsEnv {
  changes: DbChangeProcessor
  sync: ExternalSyncController
  /** What `isVisible` / `hasOpenViews` answer. */
  host: { visible: boolean; openViews: boolean }
}

const controllers: Array<{ destroy(): void }> = []

async function setup(
  taskBlocks: FakeBlockSeed[] = [block1('Todo'), 'Notes'],
  opts: Partial<ExternalSyncOptions> = {},
  /** What Logseq reports as the page's properties, also after they were removed from its file. */
  taskProperties?: Record<string, unknown>
): Promise<Env> {
  const env = await createCommentsEnv(
    {
      pages: [
        { name: TASK, uuid: 'old-1', blocks: taskBlocks, properties: taskProperties, file: Boolean(taskProperties) },
        { name: OTHER, uuid: 'old-2', blocks: [block1('Todo'), 'More'] },
        { name: PROJECT, uuid: 'old-p', blocks: [block1('Active'), 'Plan'] },
        { name: HUB, blocks: ['hub'] },
      ],
    },
    [TASK, OTHER, PROJECT]
  )
  const changes = createDbChanges(env)
  const host = { visible: true, openViews: false }
  const sync = new ExternalSyncController({
    store: env.store,
    processor: changes,
    isVisible: () => host.visible,
    hasOpenViews: () => host.openViews,
    ...opts,
  })
  sync.start()
  controllers.push(sync)
  return { ...env, changes, sync, host }
}

/** Every write the plugin can make to a block or page. */
function writeCalls({ fake }: CommentsEnv): number {
  const { updateBlock, insertBlock, prependBlockInPage, appendBlockInPage, createPage, removeBlock } =
    fake.Editor
  return [updateBlock, insertBlock, prependBlockInPage, appendBlockInPage, createPage, removeBlock]
    .map((fn) => fn.mock.calls.length)
    .reduce((a, b) => a + b, 0)
}

afterEach(() => {
  controllers.splice(0).forEach((c) => c.destroy())
  cleanUpComments()
})

describe('external sync: reading changed pages', () => {
  it('reads only the pages Logseq re-indexed, and writes nothing', async () => {
    const env = await setup()
    env.fake.reparsePage(TASK, [block1('Done', '\npriority:: High'), 'Notes from elsewhere'])
    await env.sync.check()

    expect(env.store.getTask(TASK)).toMatchObject({ status: 'Done', priority: 'High' })
    expect(env.fake.Editor.getPageBlocksTree).toHaveBeenCalledTimes(1)
    await env.changes.flush()
    expect(writeCalls(env)).toBe(0)
  })

  it.each<[string, FakeBlockSeed[]]>([
    ['only notes', ['Notes']],
    ['nothing', ['']],
  ])('drops properties removed from the file, leaving %s, at the first check', async (_case, blocks) => {
    const env = await setup([block1('Done', '\npriority:: High')], {}, { status: 'Done', priority: 'High' })
    answerEmptinessQueries(env.fake)
    env.fake.reparsePage(TASK, blocks)
    await env.sync.check()
    expect(env.store.getTask(TASK)).toMatchObject({ priority: null, hasPropertiesBlock: false })
    expect(env.store.getTask(TASK)?.status).not.toBe('Done')
    expect(writeCalls(env)).toBe(0)
  })

  it('does nothing when nothing changed', async () => {
    const env = await setup()
    const listener = vi.fn()
    env.store.subscribe(listener)
    await env.sync.check()
    expect(env.fake.Editor.getPageBlocksTree).not.toHaveBeenCalled()
    expect(listener).not.toHaveBeenCalled()
  })

  it('follows a new uuid without notifying when the page itself is unchanged', async () => {
    const env = await setup()
    const listener = vi.fn()
    env.store.subscribe(listener)
    const uuid = env.fake.reparsePage(TASK)
    await env.sync.check()
    expect(env.store.getTask(TASK)?.uuid).toBe(uuid)
    expect(env.store.getEntityByUuid('old-1')?.originalName).toBe(TASK)
    expect(listener).not.toHaveBeenCalled()

    // Rendered rows still carry the old uuid, so the next change redraws all of them.
    env.store.upsertLocalEntity({ ...env.store.getTask(OTHER)!, priority: 'Low' })
    expect(env.store.lastChange.kind).toBe('full')

    env.fake.Editor.getPageBlocksTree.mockClear()
    await env.sync.check()
    expect(env.fake.Editor.getPageBlocksTree).not.toHaveBeenCalled()
  })

  it('adds pages created outside Logseq', async () => {
    const env = await setup()
    env.fake.addPage({ name: 'Tasks/(T-9) New', blocks: [block1('Todo'), 'x'] })
    await env.sync.check()
    expect(env.store.getTask('Tasks/(T-9) New')?.title).toBe('New')
  })

  it('drops a deleted page only once two checks in a row missed it', async () => {
    const env = await setup()
    env.fake.removePageFile(TASK)
    await env.sync.check()
    expect(env.store.getTask(TASK)).not.toBeNull()
    await env.sync.check()
    expect(env.store.getTask(TASK)).toBeNull()
  })

  it('keeps a page whose file was replaced by deleting it first', async () => {
    const env = await setup()
    env.fake.removePageFile(TASK)
    await env.sync.check()
    env.fake.addPage({ name: TASK, blocks: [block1('Done'), 'Notes'] })
    await env.sync.check()
    expect(env.store.getTask(TASK)?.status).toBe('Done')
  })

  it('follows a file renamed outside Logseq', async () => {
    const env = await setup()
    env.fake.removePageFile(TASK)
    env.fake.addPage({ name: 'Tasks/(T-1) Alpha two', blocks: [block1('Todo'), 'Notes'] })
    await env.sync.check()
    await env.sync.check()
    expect(env.store.getEntitiesByTicketId('T-1').map((e) => e.title)).toEqual(['Alpha two'])
  })

  it('never shows a file renamed outside Logseq as a duplicate ticket ID', async () => {
    const env = await setup()
    const seen: number[] = []
    env.store.subscribe(() => seen.push(env.store.getDuplicateTicketConflicts().length))
    env.fake.removePageFile(TASK)
    env.fake.addPage({ name: 'Tasks/(T-1) Alpha two', blocks: [block1('Todo'), 'Notes'] })
    await env.sync.check()
    expect(seen).toEqual([0])
    expect(env.store.getEntitiesByTicketId('T-1').map((e) => e.title)).toEqual(['Alpha two'])
  })

  it('still waits for a second check when only an empty link page has the ticket ID', async () => {
    const env = await setup()
    answerEmptinessQueries(env.fake)
    env.fake.addPage({ name: 'Tasks/(T-1) Typo', blocks: [] })
    await env.sync.check()
    env.fake.removePageFile(TASK)
    await env.sync.check()
    expect(env.store.getTask(TASK)).not.toBeNull()
  })

  it.each([
    ['page by page', 0, []],
    ['with one hydration', 101, []],
    ['page by page, with a blank block', 0, ['']],
    ['with one hydration, with a blank block', 101, ['']],
  ])('drops a deleted page that left an empty page for a link, read %s', async (_how, added, left) => {
    const env = await setup()
    answerEmptinessQueries(env.fake)
    env.fake.removePageFile(TASK)
    env.fake.addPage({ name: TASK, blocks: left })
    for (let i = 0; i < added; i++) {
      env.fake.addPage({ name: `Tasks/(T-${100 + i}) Bulk`, blocks: ['x'] })
    }
    await env.sync.check()
    expect(env.store.getTask(TASK)).toBeNull()
    await env.sync.check()
    expect(env.store.getTask(TASK)).toBeNull()

    await env.mutations.updateTaskFields(TASK, { status: 'Done' }) // ignored: not a Task any more
    await expect(env.mutations.renameEntity(TASK, 'Gamma')).rejects.toThrow()
    await expect(env.mutations.addComment(TASK, 'Hi')).rejects.toThrow()
    expect(writeCalls(env)).toBe(0)
    expect(env.fake.inspect.contents(TASK)).toEqual(left)
  })

  it('keeps a page whose file was emptied outside Logseq', async () => {
    const env = await setup()
    answerEmptinessQueries(env.fake)
    env.fake.removePageFile(TASK)
    env.fake.addPage({ name: TASK, blocks: [], file: true })
    await env.sync.check()
    expect(env.store.getTask(TASK)).toMatchObject({ rawBlock1Content: null, priority: null })
  })

  it('keeps what it knows while it cannot tell why a page is empty, then reads it again', async () => {
    const env = await setup()
    env.store.localWriteConfirmMs = 20
    const uuid = env.fake.reparsePage(TASK, [block1('Done'), 'Notes'])
    env.fake.Editor.getPageBlocksTree.mockResolvedValueOnce(null) // still being indexed
    await env.sync.check()
    expect(env.store.getTask(TASK)?.status).toBe('Todo')
    await vi.waitFor(() => expect(env.store.getTask(TASK)).toMatchObject({ status: 'Done', uuid }))
  })

  it('reads the whole graph once instead of very many single pages', async () => {
    const env = await setup()
    for (let i = 100; i < 201; i++) {
      env.fake.addPage({ name: `Tasks/(T-${i}) Bulk`, properties: { status: 'Todo' }, blocks: ['x'] })
    }
    await env.sync.check()
    expect(env.fake.Editor.getPageBlocksTree).not.toHaveBeenCalledWith(
      expect.stringMatching(/^tasks\/\(t-1\d\d\)/i)
    )
    expect(env.store.getAllTasks()).toHaveLength(103)
    expect(env.store.getTask('Tasks/(T-150) Bulk')?.status).toBe('Todo')
  })

  it('tries again after a failed read', async () => {
    const env = await setup()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const refresh = vi.spyOn(env.store, 'refreshPages').mockRejectedValueOnce(new Error('busy'))
    env.fake.reparsePage(TASK, [block1('Done'), 'Notes'])
    await env.sync.check()
    expect(env.store.getTask(TASK)?.status).toBe('Todo')
    await env.sync.check()
    expect(refresh).toHaveBeenCalledTimes(2)
    expect(env.store.getTask(TASK)?.status).toBe('Done')
  })

  it('drops what it read when the graph is switched meanwhile', async () => {
    const env = await setup()
    env.fake.reparsePage(TASK, [block1('Done'), 'Notes'])
    let answer!: (rows: unknown) => void
    env.fake.DB.datascriptQuery.mockReturnValueOnce(new Promise((r) => (answer = r)))
    const checking = env.sync.check()
    env.store.resetForGraphChange()
    env.sync.resetForGraphChange()
    answer([[TASK.toLowerCase(), 'new']])
    await checking
    expect(env.fake.Editor.getPageBlocksTree).not.toHaveBeenCalled()
    expect(env.store.getAllTasks()).toEqual([])
  })
})

describe('external sync: when it looks', () => {
  const queries = (env: Env) => env.fake.DB.datascriptQuery.mock.calls.length

  it('polls only while a view is open and Logseq is visible', async () => {
    vi.useFakeTimers()
    const env = await setup(undefined, { pollMs: 100 })
    await vi.advanceTimersByTimeAsync(1000)
    expect(queries(env)).toBe(0)

    env.host.openViews = true
    env.host.visible = false
    await vi.advanceTimersByTimeAsync(1000)
    expect(queries(env)).toBe(0)

    env.host.visible = true
    env.fake.reparsePage(TASK, [block1('Done'), 'Notes'])
    await vi.advanceTimersByTimeAsync(150)
    expect(env.store.getTask(TASK)?.status).toBe('Done')

    env.sync.destroy()
    const before = queries(env)
    await vi.advanceTimersByTimeAsync(1000)
    expect(queries(env)).toBe(before)
  })

  it('answers many requests with one check per cooldown', async () => {
    vi.useFakeTimers()
    const env = await setup(undefined, { cooldownMs: 1000 })
    for (let i = 0; i < 5; i++) env.sync.request()
    await vi.advanceTimersByTimeAsync(1)
    const perCheck = queries(env)
    expect(perCheck).toBeGreaterThan(0)
    for (let i = 0; i < 5; i++) env.sync.request()
    await vi.advanceTimersByTimeAsync(900)
    expect(queries(env)).toBe(perCheck)
    await vi.advanceTimersByTimeAsync(200)
    expect(queries(env)).toBe(2 * perCheck)
  })

  it('never runs two checks at once', async () => {
    const env = await setup()
    await Promise.all([env.sync.check(), env.sync.check()])
    const both = queries(env)
    await env.sync.check()
    expect(queries(env)).toBe(2 * both)
  })
})

describe('external sync: no edited:: / status-changed:: for changes made elsewhere', () => {
  const edit = (env: Env, name: string) => {
    const [first, second] = env.fake.inspect.blocks(name)
    env.changes.enqueue([second ?? first] as BlockEntity[])
    return env.changes.flush()
  }

  it('does not stamp a change event about content that came from the file', async () => {
    const env = await setup()
    env.fake.reparsePage(TASK, [block1('Done'), 'Written elsewhere'])
    await env.sync.check()
    // Logseq's own follow-up transaction (e.g. it saves missing block ids) changes no content.
    await edit(env, TASK)
    expect(writeCalls(env)).toBe(0)
  })

  it('stamps a later edit of the user, without a status change they did not make', async () => {
    const env = await setup()
    env.fake.reparsePage(TASK, [block1('Done'), 'Written elsewhere'])
    // Edited in Logseq before the external change was noticed.
    const body = env.fake.inspect.blocks(TASK)[1]
    await env.fake.Editor.updateBlock(body.uuid, 'Written here')
    await edit(env, TASK)
    const [first] = env.fake.inspect.contents(TASK)
    expect(first).toContain('status:: Done')
    expect(first).toContain('edited::')
    expect(first).not.toContain('status-changed::')
  })
})

describe('external status changes while the user is typing', () => {
  /** The user types in the notes of the Task: its stamp waits until they leave the block. */
  async function typing() {
    const env = await setup()
    const notes = env.fake.inspect.blocks(TASK)[1]
    env.fake.state.editingBlockUuid = notes.uuid
    await env.fake.Editor.updateBlock(notes.uuid, 'Typed here')
    env.changes.enqueue([env.fake.inspect.blocks(TASK)[1]])
    await env.changes.flush()
    expect(env.fake.inspect.contents(TASK)[0]).not.toContain('edited::')
    env.fake.reparsePage(TASK, [block1('Done'), { uuid: notes.uuid, content: 'Typed here' }])
    return { env, notes }
  }
  const expectOnlyEdited = (env: Env) => {
    const [first] = env.fake.inspect.contents(TASK)
    expect(first).toContain('status:: Done')
    expect(first).toContain('edited::')
    expect(first).not.toContain('status-changed::')
    expect(first).not.toContain('latm')
  }

  it('does not stamp them when the user leaves the block', async () => {
    const { env } = await typing()
    env.fake.state.editingBlockUuid = null
    env.changes.scheduleFlushDeferred(0)
    await vi.waitFor(() => expect(env.fake.inspect.contents(TASK)[0]).toContain('edited::'))
    expectOnlyEdited(env)
  })

  it('does not stamp them when the user typed more', async () => {
    const { env, notes } = await typing()
    await env.fake.Editor.updateBlock(notes.uuid, 'Typed here too')
    env.changes.enqueue([env.fake.inspect.blocks(TASK)[1]])
    await env.changes.flush()
    env.fake.state.editingBlockUuid = null
    env.changes.enqueue([env.fake.inspect.blocks(TASK)[1]])
    await env.changes.flush()
    expectOnlyEdited(env)
  })
})

describe('reading comments of a page Logseq re-indexed', () => {
  const commented = () => [block1('Todo'), commentsBox('box', [comment('c1', 'Hi there')])]

  it('shows them, and leaves a changed status for the user unstamped', async () => {
    const env = await setup(commented())
    env.store.setReindexedPageReader((name) => env.changes.refreshExternalPages([name]))
    env.fake.reparsePage(TASK, [block1('Done'), commentsBox('box', [comment('c1', 'Hi there')])])
    const ctx = createMockUiContext({ store: env.store, mutations: env.mutations })
    const thread = createCommentThread(ctx, env.store.getTask(TASK)!)
    controllers.push(thread)
    document.body.append(thread.el)
    await vi.waitFor(() => expect(thread.el.textContent).toContain('Hi there'))
    expect(thread.el.textContent).not.toContain('Could not load')
    expect(env.store.getTask(TASK)?.status).toBe('Done')

    env.changes.enqueue([env.fake.inspect.blocks(TASK)[1]])
    await env.changes.flush()
    expect(writeCalls(env)).toBe(0)
  })

  it('reads nothing from a deleted page', async () => {
    const env = await setup(commented())
    env.fake.removePageFile(TASK)
    expect(await env.store.loadComments(TASK)).toEqual([])
  })
})

describe('writing to a page Logseq re-indexed', () => {
  it('names the real reason when an order cannot be saved', async () => {
    const env = await setup()
    env.fake.reparsePage(TASK, ['Only prose now'])
    await expect(env.mutations.updateTaskOrders([{ ticketId: 'T-1', order: 'a0V' }])).rejects.toThrow(
      /Could not save the order/
    )
    expect(env.fake.inspect.contents(TASK)).toEqual(['Only prose now'])
  })

  it('regenerates the properties on the re-indexed page when a toggle is saved (T-21159)', async () => {
    const env = await setup()
    env.fake.reparsePage(TASK, ['Only prose now'])
    await env.mutations.updateEntityPropsExpanded(env.store.getTask(TASK)!, true)
    const [first, ...rest] = env.fake.inspect.contents(TASK)
    expect(first).toMatch(/^created:: UNKNOWN\nedited:: UNKNOWN\nstatus:: .+\n<!-- latm: .*"propsExpanded":true/)
    expect(rest).toEqual(['Only prose now'])
  })

  it.each<[string, Parameters<EntityMutations['updateTaskFields']>[1], string]>([
    ['status', { status: 'In Progress' }, 'status:: In Progress'],
    ['priority', { priority: 'High' }, 'priority:: High'],
    ['labels', { labels: ['Home'] }, 'labels:: Home'],
    ['project', { project: PROJECT }, `project:: [[${PROJECT}]]`],
    ['parent', { parentTask: OTHER }, `parent-task:: [[${OTHER}]]`],
  ])('saves the %s', async (_field, patch, line) => {
    const env = await setup()
    const uuid = env.fake.reparsePage(TASK, [block1('Todo', '\nmine:: kept'), 'Written elsewhere'])
    await env.mutations.updateTaskFields(TASK, patch)
    const contents = env.fake.inspect.contents(TASK)
    expect(contents[0]).toContain(line)
    expect(contents[0]).toContain('mine:: kept')
    expect(contents.slice(1)).toEqual(['Written elsewhere'])
    expect(env.store.getTask(TASK)?.uuid).toBe(uuid)
  })

  it('saves dates, project fields, toggles and comments', async () => {
    const env = await setup([block1('Todo'), commentsBox('box', [comment('c1', 'First')])])
    env.fake.reparsePage(TASK, [block1('Todo'), commentsBox('box', [comment('c1', 'First')])])
    env.fake.reparsePage(PROJECT, [block1('Active'), 'Plan'])
    await env.mutations.addComment(TASK, 'Second')
    expect(JSON.stringify(env.fake.inspect.blocks(TASK))).toContain('Second')
    await env.mutations.updateProjectFields(PROJECT, { priority: 'Low' })
    expect(env.fake.inspect.contents(PROJECT)[0]).toContain('priority:: Low')
    env.fake.reparsePage(TASK, [block1('Todo'), 'Notes'])
    await env.mutations.updateEntityPropsExpanded(env.store.getTask(TASK)!, true)
    expect(env.fake.inspect.contents(TASK)[0]).toContain('latm')
  })

  it('records the status the file had as the previous one', async () => {
    const env = await setup()
    env.fake.reparsePage(TASK, [block1('In Progress'), 'Notes'])
    await env.mutations.updateTaskFields(TASK, { status: 'Done' })
    await env.store.refreshPages([TASK])
    const history = env.store.getTask(TASK)!.statusHistory
    expect(history.at(-1)).toMatchObject({ from: 'In Progress', to: 'Done' })
    expect(env.fake.inspect.contents(TASK)[0]).toContain('status:: Done')
  })

  it('renames the page', async () => {
    const env = await setup()
    env.fake.reparsePage(TASK, [block1('Todo'), 'Written elsewhere'])
    const res = await env.mutations.renameEntity(TASK, 'Gamma')
    expect(res).toMatchObject({ newPageName: 'Tasks/(T-1) Gamma', renamed: true })
    expect(env.fake.inspect.contents('Tasks/(T-1) Gamma')[1]).toBe('Written elsewhere')
    expect(env.store.getEntitiesByTicketId('T-1').map((e) => e.title)).toEqual(['Gamma'])
  })

  it('keeps writes to one page in order across the new uuid', async () => {
    const env = await setup()
    env.fake.reparsePage(TASK, [block1('Todo'), 'Notes'])
    await Promise.all([
      env.mutations.updateTaskFields(TASK, { priority: 'High' }),
      env.mutations.updateTaskFields(TASK, { status: 'Done' }),
    ])
    const [first] = env.fake.inspect.contents(TASK)
    expect(first).toContain('priority:: High')
    expect(first).toContain('status:: Done')
  })

  it.each([
    ['is gone', false],
    ['is only an empty page Logseq made for a link', true],
  ])('refuses to write or rename when the page %s', async (_case, stub) => {
    const env = await setup()
    env.fake.removePageFile(TASK)
    if (stub) env.fake.addPage({ name: TASK, blocks: [] })
    await expect(env.mutations.updateTaskFields(TASK, { status: 'Done' })).rejects.toThrow(
      /no longer exists/
    )
    await expect(env.mutations.renameEntity(TASK, 'Gamma')).rejects.toThrow()
    expect(writeCalls(env)).toBe(0)
    expect(env.fake.Editor.renamePage).not.toHaveBeenCalled()
    expect(env.fake.inspect.contents(TASK)).toEqual([])
  })
})

describe('open views', () => {
  async function openView(page: string) {
    const env = await setup()
    document.body.innerHTML = `
      <div id="main-content-container"><div class="cp__sidebar-main-content"><div class="page relative">
        <div class="relative"><div class="ls-page-title"><span class="title">${page}</span></div>
        <div class="page-blocks-inner"><div class="ls-block"></div></div></div>
      </div></div></div>
      <div id="right-sidebar"></div>`
    env.fake.state.currentPage = page
    const opened: string[] = []
    const ctx = createMockUiContext({
      store: env.store,
      mutations: env.mutations,
      onEntityPageOpened: (name: string) => {
        opened.push(name)
        env.sync.pageOpened(name)
      },
    })
    const views = new PageViewsManager(ctx)
    controllers.push(views)
    env.store.subscribe(() => views.refreshMounted())
    return { ...env, views, opened }
  }
  const mount = (name: string) => document.querySelector<HTMLElement>(`[data-latm-mount="${name}"]`)

  it('reads a Task page again when its view opens', async () => {
    const env = await openView(TASK)
    env.fake.reparsePage(TASK, [block1('In Progress'), 'Notes'])
    expect(env.views.hasMountedViews()).toBe(false)
    await env.views.sync()
    expect(env.views.hasMountedViews()).toBe(true)
    await vi.waitFor(() => expect(mount('task-header')?.textContent).toContain('In Progress'))
    // Later syncs of the same view don't read it again.
    await env.views.sync()
    expect(env.opened).toEqual([TASK])
  })

  it('reads a page again when it opens in the Right Sidebar', async () => {
    const env = await openView(HUB)
    document.getElementById('right-sidebar')!.innerHTML = `
      <div class="sidebar-item"><div class="sidebar-item-header">
        <a class="page-ref" data-ref="${TASK}">${TASK}</a></div>
        <div class="page relative"><div class="page-blocks-inner"></div></div></div>`
    env.fake.reparsePage(TASK, [block1('In Progress'), 'Notes'])
    await env.views.sync()
    expect(env.opened).toEqual([TASK])
    await vi.waitFor(() => expect(env.store.getTask(TASK)?.status).toBe('In Progress'))
  })

  it('updates an open Task page in place, and its controls keep working', async () => {
    const env = await openView(TASK)
    await env.views.sync()
    const header = mount('task-header')
    env.fake.reparsePage(TASK, [block1('Done'), 'Notes'])
    await env.sync.check()
    expect(mount('task-header')).toBe(header)
    expect(header?.textContent).toContain('Done')

    await env.views.sync()
    expect(mount('task-header')).toBe(header)
    await env.mutations.updateTaskFields(TASK, { status: 'In Progress' })
    expect(header?.textContent).toContain('In Progress')
    expect(env.fake.inspect.contents(TASK)[0]).toContain('status:: In Progress')
  })

  it('keeps an open Task page mounted through a new uuid followed by a rename', async () => {
    const env = await openView(TASK)
    await env.views.sync()
    const header = mount('task-header')
    env.fake.reparsePage(TASK)
    await env.sync.check()
    await env.mutations.renameEntity(TASK, 'Gamma')
    // Logseq's DOM and route may name the old page a little longer.
    env.views.refreshMounted()
    expect(mount('task-header')).toBe(header)
    expect(header?.textContent).toContain('Gamma')
  })

  it('keeps the header of an open page without content when it gets a new uuid', async () => {
    const DRAFT = 'Tasks/(T-50) Draft'
    const env = await openView(DRAFT)
    answerEmptinessQueries(env.fake)
    env.fake.addPage({ name: DRAFT, blocks: [] })
    await env.views.sync()
    const header = mount('task-header')
    expect(header).not.toBeNull()
    env.fake.reparsePage(DRAFT) // a file linking to it was changed
    await env.sync.check()
    expect(env.store.getTask(DRAFT)).not.toBeNull()
    expect(mount('task-header')).toBe(header)
  })

  it('updates the open Tasks Hub, and leaves it alone when nothing changed', async () => {
    const env = await openView(HUB)
    await env.views.sync()
    const hub = mount('tasks-hub')!
    expect(hub.textContent).toContain('Alpha')
    env.fake.removePageFile(TASK)
    env.fake.addPage({ name: 'Tasks/(T-1) Renamed', blocks: [block1('Todo'), 'Notes'] })
    await env.sync.check()
    await env.sync.check()
    expect(hub.textContent).toContain('Renamed')
    expect(hub.textContent).not.toContain('Alpha')

    const rendered = hub.firstElementChild
    env.fake.reparsePage(OTHER)
    await env.sync.check()
    expect(hub.firstElementChild).toBe(rendered)
  })
})

describe('ticket reconciliation', () => {
  it('does not take a re-indexed page for one renamed outside Logseq', async () => {
    const env = await setup()
    const rename = vi.spyOn(env.mutations, 'renamePagePreservingRoute')
    const reconciler = new TicketReconciler(env.store, env.mutations, { showToast: vi.fn() })
    controllers.push(reconciler)
    env.fake.reparsePage(TASK, [block1('Todo'), 'Written elsewhere'])
    env.fake.addPage({ name: 'Tasks/(T-1) Other title', blocks: [] })
    env.fake.addPage({ name: 'Journal', blocks: [{ uuid: 'link', content: '[[Tasks/(T-1) Other title]]' }] })
    await reconciler.handleChangedBlocks([env.fake.inspect.block('link')!], document)
    expect(rename).not.toHaveBeenCalledWith('Tasks/(T-1) Other title', expect.anything(), expect.anything())
    expect(env.fake.inspect.contents(TASK)[1]).toBe('Written elsewhere')
    expect(env.store.getTask(TASK)?.title).toBe('Alpha')
  })
})
