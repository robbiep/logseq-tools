import type { BlockEntity } from '@logseq/libs/dist/LSPlugin'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EntityMutations } from '../data/mutations'
import { type LiveTicketConflict, TicketReconciler } from '../data/reconcile'
import { TaskManagerStore } from '../data/store'
import { TodoSyncManager } from '../data/todoSync'
import { createFakeLogseq, installFakeLogseq, type FakeLogseq } from './helpers/logseqFake'

const PROJECT = 'Projects/(P-1) Core'
const RENAMED = 'Projects/(P-1) Core V2'
const CHILD = 'Tasks/(T-1) Child'
const JOURNAL = 'Dec 8th, 2026'

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms))

function flattenContents(blocks: BlockEntity[]): string[] {
  return blocks.flatMap((b) => [
    b.content,
    ...flattenContents((b.children ?? []).filter((c): c is BlockEntity => !Array.isArray(c))),
  ])
}

/** Answers `isPageConfirmedEmpty`'s Datalog queries from the fake graph. */
function answerEmptinessQueries(fake: FakeLogseq): void {
  fake.DB.datascriptQuery.mockImplementation(async (query: string) => {
    const literal = /:block\/name ("(?:[^"\\]|\\.)*")/.exec(query)?.[1]
    if (!literal) return []
    const page = fake.inspect.page(JSON.parse(literal) as string)
    if (!page) return []
    if (query.includes('?uuid-str')) return [[page.uuid]]
    if (query.includes('?content')) {
      return flattenContents(fake.inspect.blocks(page.uuid)).map((c) => [c])
    }
    return []
  })
}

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

  function wireReconciler(store: TaskManagerStore, mutations: EntityMutations) {
    const onConflictDetected = vi.fn<(conflict: LiveTicketConflict) => void>()
    const onRenameCompleted = vi.fn()
    reconciler = new TicketReconciler(store, mutations, {
      showToast: vi.fn(),
      onConflictDetected,
      onRenameCompleted,
    })
    const r = reconciler
    mutations.setTicketSuppressor((ticketId, fn) => r.withTicketSuppressed(ticketId, fn))
    return { reconciler: r, onConflictDetected, onRenameCompleted }
  }

  it('throws on a silent renamePage no-op without repairing links or touching the store', async () => {
    const { fake, store, mutations } = await setup()
    fake.Editor.renamePage.mockImplementationOnce(async () => {})
    const repair = vi.spyOn(mutations, 'repairReferencesAfterRename')
    const renameLocal = vi.spyOn(store, 'renameLocalEntity')
    const childBlock1Before = fake.inspect.contents(CHILD)[0]

    await expect(mutations.renameEntity(PROJECT, 'Core V2')).rejects.toThrow(/did not take effect/)

    expect(repair).not.toHaveBeenCalled()
    expect(renameLocal).not.toHaveBeenCalled()
    expect(fake.inspect.contents(CHILD)[0]).toBe(childBlock1Before)
    expect(fake.inspect.contents(PROJECT)).toEqual(['status:: Active'])
    expect(store.getEntityByPageName(PROJECT)).not.toBeNull()
    expect(store.getEntityByPageName(RENAMED)).toBeNull()
  })

  it('throws when the old page survives with content (rename landed on a different page)', async () => {
    const { fake, store, mutations } = await setup()
    // Logseq resolved without renaming, but a different page now answers to the new name.
    fake.Editor.renamePage.mockImplementationOnce(async (_old: string, next: string) => {
      fake.addPage({ name: next })
    })
    const repair = vi.spyOn(mutations, 'repairReferencesAfterRename')

    await expect(mutations.renameEntity(PROJECT, 'Core V2')).rejects.toThrow(/did not take effect/)
    expect(repair).not.toHaveBeenCalled()
    expect(store.getEntitiesByTicketId('P-1').map((e) => e.originalName)).toEqual([PROJECT])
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
    expect(store.getEntityByPageName(PROJECT)).toBeNull()
    expect(store.getEntityByPageName(RENAMED)).not.toBeNull()
    expect(store.getEntitiesByTicketId('P-1').map((e) => e.originalName)).toEqual([RENAMED])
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

    expect(maxInFlight).toBe(1)
    expect(first).toMatchObject({ newPageName: 'Projects/(P-1) Alpha', renamed: true })
    expect(second).toMatchObject({ newPageName: 'Projects/(P-1) Beta', renamed: true })
    expect(fake.Editor.renamePage.mock.calls).toEqual([
      [PROJECT, 'Projects/(P-1) Alpha'],
      ['Projects/(P-1) Alpha', 'Projects/(P-1) Beta'],
    ])
    expect(store.getEntitiesByTicketId('P-1').map((e) => e.originalName)).toEqual([
      'Projects/(P-1) Beta',
    ])
    expect(fake.inspect.pageNames().filter((n) => n.includes('(P-1)'))).toEqual([
      'Projects/(P-1) Beta',
    ])
    expect(store.getTask(CHILD)?.project).toBe('Projects/(P-1) Beta')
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
    async function renameWithMidRenameChange(suppress: boolean) {
      const { fake, store, mutations } = await setup()
      const wired = wireReconciler(store, mutations)
      if (!suppress) mutations.setTicketSuppressor(null)
      const realRename = fake.Editor.renamePage.getMockImplementation()!
      fake.Editor.renamePage.mockImplementationOnce(async (oldName: string, newName: string) => {
        await realRename(oldName, newName)
        fake.addPage({ name: oldName })
        await fake.Editor.updateBlock('journal-ref', `Planning [[${newName}]]`)
        const block = fake.inspect.block('journal-ref')!
        await wired.reconciler.handleChangedBlocks([block], null)
      })
      const res = await mutations.renameEntity(PROJECT, 'Core V2')
      return { ...wired, res, store }
    }

    it('raises a false conflict without suppression (control)', async () => {
      const { onConflictDetected } = await renameWithMidRenameChange(false)
      expect(onConflictDetected).toHaveBeenCalledTimes(1)
    })

    it('is ignored for the ticket being renamed', async () => {
      const { onConflictDetected, onRenameCompleted, res, store, reconciler } =
        await renameWithMidRenameChange(true)
      expect(res.renamed).toBe(true)
      expect(onConflictDetected).not.toHaveBeenCalled()
      expect(onRenameCompleted).not.toHaveBeenCalled()
      expect(reconciler.isTicketSuppressed('P-1')).toBe(false)
      expect(store.getEntitiesByTicketId('P-1').map((e) => e.originalName)).toEqual([RENAMED])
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
      expect(store.getEntitiesByTicketId('P-1').map((e) => e.originalName)).toEqual([RENAMED])
    })

    it('refuses to rename onto a non-empty page and changes nothing', async () => {
      const { fake, store, mutations } = await setup({
        pages: [{ name: RENAMED, blocks: ['Someone else’s notes'] }],
      })

      await expect(mutations.renameEntity(PROJECT, 'Core V2')).rejects.toThrow(/already exists/)

      expect(fake.Editor.renamePage).not.toHaveBeenCalled()
      expect(fake.Editor.deletePage).not.toHaveBeenCalled()
      expect(fake.inspect.contents(RENAMED)).toEqual(['Someone else’s notes'])
      expect(store.getEntityByPageName(PROJECT)).not.toBeNull()
    })

    it('keeps a target whose emptiness cannot be confirmed', async () => {
      const { fake, mutations } = await setup({ pages: [{ name: RENAMED }] })
      fake.DB.datascriptQuery.mockRejectedValue(new Error('query unavailable'))
      vi.spyOn(console, 'warn').mockImplementation(() => {})

      await expect(mutations.renameEntity(PROJECT, 'Core V2')).rejects.toThrow(/already exists/)
      expect(fake.Editor.deletePage).not.toHaveBeenCalled()
      expect(fake.Editor.renamePage).not.toHaveBeenCalled()
    })

    it('allows a case-only rename without a collision check', async () => {
      const { fake, store, mutations } = await setup()
      const res = await mutations.renameEntity(PROJECT, 'core')
      expect(res).toMatchObject({ newPageName: 'Projects/(P-1) core', renamed: true })
      expect(fake.Editor.deletePage).not.toHaveBeenCalled()
      expect(store.getEntitiesByTicketId('P-1').map((e) => e.originalName)).toEqual([
        'Projects/(P-1) core',
      ])
    })
  })
})
