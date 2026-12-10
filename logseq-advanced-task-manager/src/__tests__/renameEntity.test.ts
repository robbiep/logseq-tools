import { afterEach, describe, expect, it, vi } from 'vitest'
import { EntityMutations } from '../data/mutations'
import { type LiveTicketConflict, TicketReconciler } from '../data/reconcile'
import { TaskManagerStore } from '../data/store'
import { TodoSyncManager } from '../data/todoSync'
import type { CustomPropertyDef } from '../model/types'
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

    it('raises a false conflict when the reconciler is not muted (control)', async () => {
      const { onConflictDetected } = await renameWithMidRenameChange(false)
      expect(onConflictDetected).toHaveBeenCalledTimes(1)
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
      const { fake, store, mutations } = await setup({ pages: [{ name: RENAMED }] })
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

  describe('custom Node property links (DT-5)', () => {
    const OTHER_PROJECT = 'Projects/(P-2) Other'
    const BOTH = 'Tasks/(T-3) Both'
    const NODE_DEFS: CustomPropertyDef[] = [
      { key: 'owner', label: 'Owner', type: 'page-link', appliesTo: 'both' },
      { key: 'related', label: 'Related', type: 'page-link', appliesTo: 'both', multiple: true },
    ]

    it('re-points single and multi-value Node links on Tasks and Projects in one write each', async () => {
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

    it('re-points Node links to a renamed task', async () => {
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
})
