import { afterEach, describe, expect, it, vi } from 'vitest'
import { EntityMutations } from '../data/mutations'
import { type LiveTicketConflict, TicketReconciler } from '../data/reconcile'
import { TaskManagerStore } from '../data/store'
import { TodoSyncManager } from '../data/todoSync'
import type { CustomPropertyDef } from '../model/types'
import { createProjectRecord } from './helpers/factories'
import {
  answerEmptinessQueries,
  createFakeLogseq,
  installFakeLogseq,
  type FakeLogseq,
} from './helpers/logseqFake'

const PROJECT = 'Projects/(P-1) Core'
const RENAMED = 'Projects/(P-1) Core V2'
const CHILD = 'Tasks/(T-1) Child'
const JOURNAL = 'Dec 8th, 2026'

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms))
const p1Names = (store: TaskManagerStore) =>
  store.getEntitiesByTicketId('P-1').map((e) => e.originalName)

describe('EntityMutations.renameEntity hardening', () => {
  let restore: (() => void) | null = null
  let reconciler: TicketReconciler | null = null

  afterEach(async () => {
    await delay(10)
    reconciler?.destroy()
    reconciler = null
    restore?.()
    restore = null
    vi.restoreAllMocks()
  })

  async function setup(extraPages: Parameters<typeof createFakeLogseq>[0] = {}) {
    const fake = createFakeLogseq({
      pages: [
        // `properties` feed hydration (the fake's Datalog answers only emptiness queries).
        { name: PROJECT, properties: { status: 'Active' }, blocks: ['status:: Active'] },
        {
          name: CHILD,
          properties: { status: 'Todo', project: `[[${PROJECT}]]` },
          blocks: [`status:: Todo\nproject:: [[${PROJECT}]]`],
        },
        {
          name: JOURNAL,
          journal: true,
          blocks: [{ content: `Planning [[${PROJECT}]]`, uuid: 'journal-ref' }],
        },
        ...(extraPages.pages ?? []),
      ],
    })
    restore = installFakeLogseq(fake)
    answerEmptinessQueries(fake)
    const store = new TaskManagerStore()
    await store.hydrate()
    expect(store.getTask(CHILD)?.project).toBe(PROJECT)
    const mutations = new EntityMutations(store, new TodoSyncManager(store))
    return { fake, store, mutations }
  }

  it('follows a rename to and from a title ending in a bracket', async () => {
    const { fake, store, mutations } = await setup()
    const BRACKETED = 'Projects/(P-1) Core [v2]'
    const res = await mutations.renameEntity(PROJECT, 'Core [v2]')
    expect(res).toEqual({ newPageName: BRACKETED, titleChanged: false, renamed: true })
    expect(store.getTask(CHILD)?.project).toBe(BRACKETED)
    expect(fake.inspect.contents(CHILD)[0]).toContain(`project:: [[${BRACKETED}]]`)

    // Logseq makes an empty page for the link it cut short: no second P-1.
    fake.addPage({ name: 'Projects/(P-1) Core [v2' })
    await store.refreshPages(['Projects/(P-1) Core [v2'])
    expect(p1Names(store)).toEqual([BRACKETED])

    // Logseq indexes the journal's link under that page, so only the plugin re-points it.
    await fake.Editor.updateBlock('journal-ref', `Planning [[${BRACKETED}]] today`)
    const answer = fake.DB.datascriptQuery.getMockImplementation()!
    fake.DB.datascriptQuery.mockImplementation(async (query: string) =>
      query.includes(':block/refs') && query.includes('"projects/(p-1) core [v2"')
        ? [['journal-ref', JOURNAL.toLowerCase()]]
        : answer(query)
    )
    await mutations.renameEntity(BRACKETED, 'Core V2')
    expect(fake.inspect.contents(JOURNAL)).toEqual([`Planning [[${RENAMED}]] today`])
    expect(store.getTask(CHILD)?.project).toBe(RENAMED)
    await store.refreshPages(['Projects/(P-1) Core [v2'])
    expect(p1Names(store)).toEqual([RENAMED])
  })

  it('keeps a Block 1 write that lands while a bracketed link in that block is re-pointed', async () => {
    const { fake, store, mutations } = await setup()
    const BRACKETED = 'Projects/(P-1) Core [v2]'
    await mutations.renameEntity(PROJECT, 'Core [v2]')
    // A property the plugin doesn't manage, so only the generic re-pointing handles its link.
    const block1 = fake.inspect.blocks(CHILD)[0] as { uuid: string }
    await fake.Editor.updateBlock(block1.uuid, `status:: Todo\nrelated:: [[${BRACKETED}]]`)
    await store.refreshPages([CHILD])
    const answer = fake.DB.datascriptQuery.getMockImplementation()!
    fake.DB.datascriptQuery.mockImplementation(async (query: string) =>
      query.includes(':block/refs') && query.includes('"projects/(p-1) core [v2"')
        ? [[block1.uuid, CHILD.toLowerCase()]]
        : answer(query)
    )
    const statusWrites: Promise<unknown>[] = []
    const getBlock = fake.Editor.getBlock.getMockImplementation()!
    fake.Editor.getBlock.mockImplementation(async (...args) => {
      const block = await getBlock(...args)
      if (statusWrites.length === 0 && args[0] === block1.uuid) {
        statusWrites.push(mutations.updateTaskFields(CHILD, { status: 'Done' }))
        await delay(20)
      }
      return block
    })
    await mutations.renameEntity(BRACKETED, 'Core V2')
    expect(statusWrites).toHaveLength(1)
    await Promise.all(statusWrites)
    const content = fake.inspect.contents(CHILD)[0]
    expect(content).toContain('status:: Done')
    expect(content).toContain(`related:: [[${RENAMED}]]`)
  })

  it.each([
    ['a silent renamePage no-op', (_fake: FakeLogseq) => async () => {}],
    [
      // Logseq resolved without renaming, but a different page now answers to the new name.
      'a rename that landed on a different page',
      (fake: FakeLogseq) => async (_old: string, next: string) => {
        fake.addPage({ name: next })
      },
    ],
  ])('throws on %s without repairing links or touching the store', async (_label, renamePage) => {
    const { fake, store, mutations } = await setup()
    fake.Editor.renamePage.mockImplementationOnce(renamePage(fake))
    const repair = vi.spyOn(mutations, 'repairReferencesAfterRename')
    const renameLocal = vi.spyOn(store, 'renameLocalEntity')
    const childBlock1Before = fake.inspect.contents(CHILD)[0]

    await expect(mutations.renameEntity(PROJECT, 'Core V2')).rejects.toThrow(/did not take effect/)

    expect(repair).not.toHaveBeenCalled()
    expect(renameLocal).not.toHaveBeenCalled()
    expect(fake.inspect.contents(CHILD)[0]).toBe(childBlock1Before)
    expect(fake.inspect.contents(PROJECT)).toEqual(['status:: Active'])
    expect(p1Names(store)).toEqual([PROJECT])
  })

  it('records the old name as recently renamed away from, for one minute (DT-5)', async () => {
    const { mutations } = await setup()
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      await mutations.renameEntity(PROJECT, 'Core V2')

      expect(mutations.wasRecentlyRenamedFrom(PROJECT.toUpperCase())).toBe(true)
      expect(mutations.wasRecentlyRenamedFrom('Projects/(P-1) Core V2')).toBe(false)
      vi.advanceTimersByTime(61_000)
      expect(mutations.wasRecentlyRenamedFrom(PROJECT)).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it.each([
    ['an empty uuid-less page', (_fake: FakeLogseq) => {}],
    [
      // The moved page's uuid alone proves the rename landed.
      'a page whose emptiness cannot be confirmed',
      (fake: FakeLogseq) => {
        fake.DB.datascriptQuery.mockRejectedValue(new Error('query unavailable'))
        vi.spyOn(console, 'warn').mockImplementation(() => {})
      },
    ],
  ])('completes when Logseq leaves %s at the old name after renaming', async (_label, arrange) => {
    const { fake, store, mutations } = await setup()
    arrange(fake)
    const realRename = fake.Editor.renamePage.getMockImplementation()!
    fake.Editor.renamePage.mockImplementationOnce(async (oldName: string, newName: string) => {
      await realRename(oldName, newName)
      fake.addPage({ name: oldName, noUuid: true })
    })

    const res = await mutations.renameEntity(PROJECT, 'Core V2')

    expect(res).toMatchObject({ newPageName: RENAMED, renamed: true })
    expect(store.getProject(RENAMED)).not.toBeNull()
    expect(store.getTask(CHILD)?.project).toBe(RENAMED)
    expect(fake.inspect.contents(CHILD)[0]).toContain(`project:: [[${RENAMED}]]`)
    expect(fake.Editor.getPageBlocksTree).not.toHaveBeenCalledWith(undefined)
  })

  it('keeps the store on the new name when the Block 1 write fails after renamePage', async () => {
    const { fake, store, mutations } = await setup()
    const projectBlock1 = fake.inspect.blocks(PROJECT)[0].uuid
    const realUpdate = fake.Editor.updateBlock.getMockImplementation()!
    fake.Editor.updateBlock.mockImplementation(async (...args: Parameters<typeof realUpdate>) => {
      if (args[0] === projectBlock1) throw new Error('transient Block 1 failure')
      return realUpdate(...args)
    })

    await expect(mutations.renameEntity(PROJECT, 'Core V2')).rejects.toThrow(/transient/)

    expect(fake.inspect.page(RENAMED)).not.toBeNull()
    expect(p1Names(store)).toEqual([RENAMED])
    // Child links were repaired before the failing write.
    expect(store.getTask(CHILD)?.project).toBe(RENAMED)
  })

  it('serializes overlapping renames of the same entity; the last one wins', async () => {
    const { fake, store, mutations } = await setup()
    const realRename = fake.Editor.renamePage.getMockImplementation()!
    let inFlight = 0
    let maxInFlight = 0
    fake.Editor.renamePage.mockImplementation(async (oldName: string, newName: string) => {
      inFlight++
      maxInFlight = Math.max(maxInFlight, inFlight)
      await delay(5)
      await realRename(oldName, newName)
      inFlight--
    })

    const [first, second] = await Promise.all([
      mutations.renameEntity(PROJECT, 'Alpha'),
      mutations.renameEntity(PROJECT, 'Beta'),
    ])

    const beta = 'Projects/(P-1) Beta'
    expect(maxInFlight).toBe(1)
    expect(first).toMatchObject({ newPageName: 'Projects/(P-1) Alpha', renamed: true })
    expect(second).toMatchObject({ newPageName: beta, renamed: true })
    expect(fake.Editor.renamePage.mock.calls).toEqual([
      [PROJECT, 'Projects/(P-1) Alpha'],
      ['Projects/(P-1) Alpha', beta],
    ])
    expect(p1Names(store)).toEqual([beta])
    expect(fake.inspect.pageNames().filter((n) => n.includes('(P-1)'))).toEqual([beta])
    expect(store.getTask(CHILD)?.project).toBe(beta)
  })

  it('a failed rename does not block the next one queued for the same ticket', async () => {
    const { fake, mutations } = await setup()
    fake.Editor.renamePage.mockImplementationOnce(async () => {
      throw new Error('boom')
    })
    const results = await Promise.allSettled([
      mutations.renameEntity(PROJECT, 'Alpha'),
      mutations.renameEntity(PROJECT, 'Beta'),
    ])
    expect(results[0].status).toBe('rejected')
    expect(results[1]).toMatchObject({
      status: 'fulfilled',
      value: { newPageName: 'Projects/(P-1) Beta', renamed: true },
    })
  })

  it('renames only the page with the expected uuid, never another holder of its ticket ID', async () => {
    const other = 'Projects/(P-1) Other'
    const { fake, store, mutations } = await setup({
      pages: [{ name: other, properties: { status: 'Active' }, blocks: ['status:: Active'] }],
    })
    const expectedUuid = store.getProject(PROJECT)!.uuid
    store.removeLocalEntity(PROJECT)
    await expect(mutations.renameEntity(PROJECT, 'Core V2', { expectedUuid })).rejects.toThrow('not found')
    expect(fake.Editor.renamePage).not.toHaveBeenCalled()
    expect(store.getProject(other)).not.toBeNull()

    await mutations.renameEntity(other, 'Core V2', { expectedUuid: store.getProject(other)!.uuid })
    expect(store.getProject(RENAMED)).not.toBeNull()
  })

  describe('mid-rename DB.onChanged', () => {
    /**
     * Logseq rewrites the journal link to the new name and (as it sometimes does) leaves an empty
     * page behind at the old name; the reconciler sees that block before the store caught up.
     */
    async function renameWithMidRenameChange(muted: boolean) {
      const { fake, store, mutations } = await setup()
      const onConflictDetected = vi.fn<(conflict: LiveTicketConflict) => void>()
      const onRenameCompleted = vi.fn()
      const r = new TicketReconciler(store, mutations, {
        showToast: vi.fn(),
        onConflictDetected,
        onRenameCompleted,
      })
      reconciler = r
      if (!muted) vi.spyOn(mutations, 'isRenaming').mockReturnValue(false)
      const realRename = fake.Editor.renamePage.getMockImplementation()!
      fake.Editor.renamePage.mockImplementationOnce(async (oldName: string, newName: string) => {
        await realRename(oldName, newName)
        fake.addPage({ name: oldName })
        await fake.Editor.updateBlock('journal-ref', `Planning [[${newName}]]`)
        await r.handleChangedBlocks([fake.inspect.block('journal-ref')!], null)
      })
      const res = await mutations.renameEntity(PROJECT, 'Core V2')
      return { onConflictDetected, onRenameCompleted, res, store, mutations }
    }

    it('even unmuted, reads the renamed page as an external rename, not a conflict (M-07)', async () => {
      // The link's page carries canonical's uuid: canonical moved there, whatever Logseq left at
      // the old name.
      const { onConflictDetected, store } = await renameWithMidRenameChange(false)
      expect(onConflictDetected).not.toHaveBeenCalled()
      expect(p1Names(store)).toEqual([RENAMED])
    })

    it('is ignored for the ticket being renamed', async () => {
      const { onConflictDetected, onRenameCompleted, res, store, mutations } =
        await renameWithMidRenameChange(true)
      expect(res.renamed).toBe(true)
      expect(onConflictDetected).not.toHaveBeenCalled()
      expect(onRenameCompleted).not.toHaveBeenCalled()
      expect(mutations.isRenaming('P-1')).toBe(false)
      expect(p1Names(store)).toEqual([RENAMED])
    })
  })

  describe('target collision', () => {
    it('deletes an empty stub at the target name, then renames', async () => {
      const { fake, store, mutations } = await setup({ pages: [{ name: RENAMED, blocks: [''] }] })
      expect(store.getEntitiesByTicketId('P-1')).toHaveLength(2)

      const res = await mutations.renameEntity(PROJECT, 'Core V2')

      expect(res).toMatchObject({ newPageName: RENAMED, renamed: true })
      expect(fake.Editor.deletePage).toHaveBeenCalledWith(RENAMED)
      expect(fake.inspect.contents(RENAMED)[0]).toMatch(/^status:: Active/)
      expect(p1Names(store)).toEqual([RENAMED])
    })

    it.each([
      ['a non-empty page', ['Someone else’s notes'], (_fake: FakeLogseq) => {}],
      [
        'a page whose emptiness cannot be confirmed',
        [],
        (fake: FakeLogseq) => {
          fake.DB.datascriptQuery.mockRejectedValue(new Error('query unavailable'))
          vi.spyOn(console, 'warn').mockImplementation(() => {})
        },
      ],
    ])('refuses to rename onto %s and changes nothing', async (_label, blocks, arrange) => {
      const { fake, store, mutations } = await setup({ pages: [{ name: RENAMED, blocks }] })
      arrange(fake)

      await expect(mutations.renameEntity(PROJECT, 'Core V2')).rejects.toThrow(/already exists/)

      expect(fake.Editor.renamePage).not.toHaveBeenCalled()
      expect(fake.Editor.deletePage).not.toHaveBeenCalled()
      expect(fake.inspect.contents(RENAMED)).toEqual(blocks)
      expect(store.getEntityByPageName(PROJECT)).not.toBeNull()
    })

    it('allows a case-only rename without a collision check', async () => {
      const { fake, store, mutations } = await setup()
      const res = await mutations.renameEntity(PROJECT, 'core')
      expect(res).toMatchObject({ newPageName: 'Projects/(P-1) core', renamed: true })
      expect(fake.Editor.deletePage).not.toHaveBeenCalled()
      expect(p1Names(store)).toEqual(['Projects/(P-1) core'])
    })
  })

  it('does not force-save the block being edited (its unsaved text would be replaced)', async () => {
    const { fake, mutations } = await setup()
    // Re-read live before each re-save (M-04), so the blocks must exist.
    fake.addPage({ name: 'Notes A', blocks: [{ uuid: 'editing-props', content: `owner:: [[${RENAMED}]]` }] })
    fake.addPage({ name: 'Notes B', blocks: [{ uuid: 'idle-props', content: `owner:: [[${RENAMED}]]` }] })
    const emptiness = fake.DB.datascriptQuery.getMockImplementation()!
    fake.DB.datascriptQuery.mockImplementation(async (query: string) => {
      if (!query.includes(':block/properties-text-values')) return emptiness(query)
      return [
        ['EDITING-PROPS', `owner:: [[${RENAMED}]]`, `{:owner "[[${PROJECT}]]"}`, 'Tasks/(T-2) Owner'],
        ['idle-props', `owner:: [[${RENAMED}]]`, `{:owner "[[${PROJECT}]]"}`, 'Tasks/(T-3) Other'],
      ]
    })
    fake.state.editingBlockUuid = 'editing-props'

    await mutations.renameEntity(PROJECT, 'Core V2')

    const forced = fake.Editor.updateBlock.mock.calls
      .filter(([, , opts]) => (opts as Record<string, unknown> | undefined)?.['force?'])
      .map(([uuid]) => uuid)
    expect(forced).toEqual(['idle-props'])
  })

  it('force-saves blocks whose rendered property text still names the old page', async () => {
    // Logseq OG renders link-valued properties from `:block/properties-text-values`, which its
    // renamePage leaves stale: those blocks must be re-parsed or they keep an old-name anchor.
    const { fake, mutations } = await setup({
      pages: [
        {
          name: 'Tasks/(T-2) Owner',
          properties: { status: 'Todo' },
          blocks: [{ content: `status:: Todo\nowner:: [[${RENAMED}]]`, uuid: 'stale-props' }],
        },
      ],
    })
    const emptiness = fake.DB.datascriptQuery.getMockImplementation()!
    fake.DB.datascriptQuery.mockImplementation(async (query: string) => {
      if (!query.includes(':block/properties-text-values')) return emptiness(query)
      expect(query).toContain(JSON.stringify(RENAMED.toLowerCase()))
      return [
        ['stale-props', `status:: Todo\nowner:: [[${RENAMED}]]`, `{:owner "[[${PROJECT}]]"}`, 'Tasks/(T-2) Owner'],
        // Already re-parsed: left alone.
        ['fresh-props', `owner:: [[${RENAMED}]]`, `{:owner "[[${RENAMED}]]"}`, 'Tasks/(T-3) Other'],
      ]
    })

    await mutations.renameEntity(PROJECT, 'Core V2')

    const forced = fake.Editor.updateBlock.mock.calls.filter(([, , opts]) => (opts as Record<string, unknown> | undefined)?.['force?'])
    expect(forced).toEqual([['stale-props', `status:: Todo\nowner:: [[${RENAMED}]]`, { 'force?': true }]])
  })

  describe('custom Page link property links (DT-5)', () => {
    const OTHER_PROJECT = 'Projects/(P-2) Other'
    const BOTH = 'Tasks/(T-3) Both'
    const NODE_DEFS: CustomPropertyDef[] = [
      { key: 'owner', label: 'Owner', type: 'page-link', appliesTo: 'both' },
      { key: 'related', label: 'Related', type: 'page-link', appliesTo: 'both', multiple: true },
    ]

    it('re-points single and multi-value page links on Tasks and Projects in one write each', async () => {
      const { fake, store, mutations } = await setup({
        pages: [
          {
            name: OTHER_PROJECT,
            properties: { status: 'Active', related: `[[Ann]], [[${PROJECT}]]` },
            blocks: [`status:: Active\nrelated:: [[Ann]], [[${PROJECT}]]`],
          },
          {
            name: 'Tasks/(T-2) Watcher',
            properties: { status: 'Todo', owner: `[[${PROJECT}]]` },
            blocks: [`status:: Todo\nowner:: [[${PROJECT}]]`],
          },
          {
            // Links the project both ways: still ONE Block 1 write.
            name: BOTH,
            properties: { status: 'Todo', project: `[[${PROJECT}]]`, owner: `[[${PROJECT}]]` },
            blocks: [`status:: Todo\nproject:: [[${PROJECT}]]\nowner:: [[${PROJECT}]]`],
          },
        ],
      })
      store.updateGraphState({ customProperties: NODE_DEFS }, { persist: false })
      fake.Editor.updateBlock.mockClear()

      await mutations.renameEntity(PROJECT, 'Core V2')

      expect(fake.inspect.contents(OTHER_PROJECT)[0]).toBe(`status:: Active\nrelated:: [[Ann]], [[${RENAMED}]]`)
      expect(fake.inspect.contents('Tasks/(T-2) Watcher')[0]).toBe(`status:: Todo\nowner:: [[${RENAMED}]]`)
      expect(fake.inspect.contents(BOTH)[0]).toBe(`status:: Todo\nproject:: [[${RENAMED}]]\nowner:: [[${RENAMED}]]`)
      const bothUuid = fake.inspect.blocks(BOTH)[0].uuid
      expect(fake.Editor.updateBlock.mock.calls.filter(([uuid]) => uuid === bothUuid)).toHaveLength(1)
      expect(store.getTask(BOTH)!.customProperties.owner).toBe(`[[${RENAMED}]]`)
      expect(store.getProject(OTHER_PROJECT)!.customProperties.related).toBe(`[[Ann]], [[${RENAMED}]]`)
      expect(store.getTask('Tasks/(T-2) Watcher')!.customProperties.owner).toBe(`[[${RENAMED}]]`)
      expect(store.getTask(CHILD)!.project).toBe(RENAMED)
    })

    it('re-points page links to a renamed task', async () => {
      const { fake, store, mutations } = await setup({
        pages: [
          {
            name: OTHER_PROJECT,
            properties: { status: 'Active', owner: `[[${CHILD}]]` },
            blocks: [`status:: Active\nowner:: [[${CHILD}]]`],
          },
        ],
      })
      store.updateGraphState({ customProperties: NODE_DEFS }, { persist: false })

      const res = await mutations.renameEntity(CHILD, 'Kid')

      expect(fake.inspect.contents(OTHER_PROJECT)[0]).toBe(`status:: Active\nowner:: [[${res.newPageName}]]`)
      expect(store.getProject(OTHER_PROJECT)!.customProperties.owner).toBe(`[[${res.newPageName}]]`)
    })
  })

  describe('PR #64 pre-merge hardening', () => {
    const WATCHER = 'Tasks/(T-2) Watcher'
    const OWNER_DEF: CustomPropertyDef[] = [
      { key: 'owner', label: 'Owner', type: 'page-link', appliesTo: 'both' },
    ]

    /** Answers the stale property-text query with `rows` (uuid, content, text values, page). */
    function staleRows(fake: FakeLogseq, rows: unknown[][]): void {
      const emptiness = fake.DB.datascriptQuery.getMockImplementation()!
      fake.DB.datascriptQuery.mockImplementation(async (query: string) =>
        query.includes(':block/properties-text-values') ? rows : emptiness(query)
      )
    }
    const forcedSaves = (fake: FakeLogseq) =>
      fake.Editor.updateBlock.mock.calls.filter(([, , opts]) => (opts as Record<string, unknown> | undefined)?.['force?'])

    it('M-04: never force-saves a block whose live content still links the old name', async () => {
      const { fake, mutations } = await setup({
        pages: [{ name: 'Notes', blocks: [{ uuid: 'stale-content', content: `owner:: [[${PROJECT}]]` }] }],
      })
      staleRows(fake, [['stale-content', `owner:: [[${PROJECT}]]`, `{:owner "[[${PROJECT}]]"}`, 'notes']])

      await mutations.renameEntity(PROJECT, 'Core V2')

      expect(forcedSaves(fake)).toEqual([])
      expect(fake.inspect.page(PROJECT)).toBeNull()
    })

    it('M-04: re-saves the live block content (not the query snapshot) and suppresses its todo sync', async () => {
      const { fake, mutations } = await setup({
        pages: [{ name: 'Notes', blocks: [{ uuid: 'props', content: `status:: Doing\nowner:: [[${RENAMED}]]` }] }],
      })
      staleRows(fake, [['props', `status:: Todo\nowner:: [[${RENAMED}]]`, `{:owner "[[${PROJECT}]]"}`, 'notes']])
      const suppress = vi.spyOn(TodoSyncManager.prototype, 'suppress')

      await mutations.renameEntity(PROJECT, 'Core V2')

      expect(forcedSaves(fake)).toEqual([['props', `status:: Doing\nowner:: [[${RENAMED}]]`, { 'force?': true }]])
      expect(suppress).toHaveBeenCalledWith('block:props')
    })

    it('M-04: skips Block 1s the link repair already wrote', async () => {
      const { fake, store, mutations } = await setup()
      const childBlock = fake.inspect.blocks(CHILD)[0].uuid
      staleRows(fake, [[childBlock, `status:: Todo\nproject:: [[${RENAMED}]]`, `{:project "[[${PROJECT}]]"}`, CHILD.toLowerCase()]])

      await mutations.renameEntity(PROJECT, 'Core V2')

      expect(fake.inspect.contents(CHILD)[0]).toBe(`status:: Todo\nproject:: [[${RENAMED}]]`)
      expect(forcedSaves(fake)).toEqual([])
      expect(store.getTask(CHILD)!.project).toBe(RENAMED)
    })

    it('M-12: updates cached Page link values when Logseq already rewrote Block 1', async () => {
      const { fake, store, mutations } = await setup({
        pages: [
          {
            name: WATCHER,
            properties: { status: 'Todo', owner: `[[${PROJECT}]]` },
            blocks: [{ uuid: 'watcher-b1', content: `status:: Todo\nowner:: [[${PROJECT}]]` }],
          },
        ],
      })
      store.updateGraphState({ customProperties: OWNER_DEF }, { persist: false })
      // Logseq OG's renamePage rewrites `:block/content` on referencing pages itself.
      const realRename = fake.Editor.renamePage.getMockImplementation()!
      fake.Editor.renamePage.mockImplementation(async (from: string, to: string) => {
        await realRename(from, to)
        await fake.Editor.updateBlock('watcher-b1', `status:: Todo\nowner:: [[${to}]]`)
      })
      fake.Editor.updateBlock.mockClear()

      await mutations.renameEntity(PROJECT, 'Core V2')

      expect(store.getTask(WATCHER)!.customProperties.owner).toBe(`[[${RENAMED}]]`)
      expect(store.getTask(WATCHER)!.rawBlock1Content).toBe(`status:: Todo\nowner:: [[${RENAMED}]]`)
      // No second write of the already-rewritten Block 1 by the repair.
      expect(fake.Editor.updateBlock.mock.calls.filter(([uuid]) => uuid === 'watcher-b1')).toHaveLength(1)
    })

    it('M-12: one failing link repair does not abort the others nor fail the rename', async () => {
      const { fake, store, mutations } = await setup({
        pages: [
          {
            name: WATCHER,
            properties: { status: 'Todo', owner: `[[${PROJECT}]]` },
            blocks: [`status:: Todo\nowner:: [[${PROJECT}]]`],
          },
        ],
      })
      store.updateGraphState({ customProperties: OWNER_DEF }, { persist: false })
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      const realTree = fake.Editor.getPageBlocksTree.getMockImplementation()!
      fake.Editor.getPageBlocksTree.mockImplementation(async (ref) => {
        if (typeof ref === 'string' && ref.toLowerCase() === CHILD.toLowerCase()) throw new Error('unreadable')
        return realTree(ref)
      })

      await expect(mutations.renameEntity(PROJECT, 'Core V2')).resolves.toMatchObject({ renamed: true })

      expect(fake.inspect.contents(WATCHER)[0]).toBe(`status:: Todo\nowner:: [[${RENAMED}]]`)
      expect(p1Names(store)).toEqual([RENAMED])
    })

    it('M-13: renames the live entity, never a bare stub cached at the stale name', async () => {
      const { fake, store, mutations } = await setup()
      await mutations.renameEntity(PROJECT, 'Core V2')
      // Visiting the old name makes Logseq create an empty page there, which the store caches.
      const stub = fake.addPage({ name: PROJECT })
      store.upsertLocalEntity(
        createProjectRecord({ numericId: 1, title: 'Core', uuid: stub.uuid, hasPropertiesBlock: false }),
        false
      )

      await mutations.renameEntity(PROJECT, 'Core V3')

      expect(fake.inspect.page('Projects/(P-1) Core V3')!.uuid).toBe(store.getProject('Projects/(P-1) Core V3')!.uuid)
      expect(fake.inspect.page(RENAMED)).toBeNull()
      expect(fake.inspect.page(PROJECT)).not.toBeNull()
    })

    it('M-13: a queued rename still finds the entity while its ticket ID is duplicated', async () => {
      const { fake, store, mutations } = await setup({
        pages: [{ name: 'Projects/(P-1) Twin', properties: { status: 'Active' }, blocks: ['status:: Active'] }],
      })
      const uuid = store.getProject(PROJECT)!.uuid

      const first = mutations.renameEntity(PROJECT, 'A')
      const second = mutations.renameEntity(PROJECT, 'B')
      await first
      await second

      expect(store.getEntityByUuid(uuid)!.originalName).toBe('Projects/(P-1) B')
      expect(fake.inspect.page('Projects/(P-1) Twin')).not.toBeNull()
    })

    it('M-14: a case-only rename that Logseq silently skipped fails', async () => {
      const { fake, store, mutations } = await setup()
      fake.Editor.renamePage.mockImplementation(async () => {})

      await expect(mutations.renameEntity(PROJECT, 'core')).rejects.toThrow(/did not take effect/)

      expect(p1Names(store)).toEqual([PROJECT])
    })
  })

  describe('graph-switch isolation and page-move lock (M-08, M-19)', () => {
    it('M-08: repairs links of a native rename while holding the ticket\'s rename lock', async () => {
      const { mutations } = await setup()
      let renamingDuringRepair: boolean | null = null
      vi.spyOn(mutations, 'repairReferencesAfterRename').mockImplementation(async () => {
        renamingDuringRepair = mutations.isRenaming('P-1')
        return false
      })

      await mutations.repairReferencesAfterPageMove({
        entityType: 'project',
        ticketId: 'P-1',
        from: PROJECT,
        to: RENAMED,
      })

      expect(renamingDuringRepair).toBe(true)
      expect(mutations.isRenaming('P-1')).toBe(false)
    })

    it('M-19: deletePageKeepingRoute refuses to delete once the graph changed', async () => {
      const { fake, store, mutations } = await setup({ pages: [{ name: 'Scratch' }] })
      const epoch = store.graphEpoch
      store.resetForGraphChange()

      await expect(mutations.deletePageKeepingRoute('Scratch', epoch)).rejects.toThrow()

      expect(fake.Editor.deletePage).not.toHaveBeenCalled()
    })

    it('M-19: forgets rename sources on graph change', async () => {
      const { mutations } = await setup()
      await mutations.renameEntity(PROJECT, 'Core V2')
      expect(mutations.renamedFromAt(PROJECT)).not.toBeNull()

      mutations.resetForGraphChange()

      expect(mutations.renamedFromAt(PROJECT)).toBeNull()
      expect(mutations.wasRecentlyRenamedFrom(PROJECT)).toBe(false)
    })
  })
})
