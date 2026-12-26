/** T-21303: pages Logseq keeps in its DB after a rename or delete never come back as entities. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { isGraphChangedError } from '../data/graphChanged'
import { EntityMutations } from '../data/mutations'
import { findOrphanEntityPages, isOrphanPage } from '../data/pageEmptiness'
import { TicketReconciler } from '../data/reconcile'
import { TaskManagerStore } from '../data/store'
import { TodoSyncManager } from '../data/todoSync'
import {
  answerEmptinessQueries,
  createFakeLogseq,
  installFakeLogseq,
  type FakeLogseq,
  type FakePageSeed,
} from './helpers/logseqFake'

const CANON = 'Tasks/(T-1) Alpha'
const DUP = 'Tasks/(T-1) Beta'
const REASSIGNED = 'Tasks/(T-3) Beta'
const CHILD = 'Tasks/(T-2) Child'
const JOURNAL = 'Dec 8th, 2026'

/** A page with `props` as its Block 1 (the fake hydrates from page properties). */
function entityPage(name: string, props: Record<string, string>, notes: string[] = []): FakePageSeed {
  const block1 = Object.entries(props)
    .map(([k, v]) => `${k}:: ${v}`)
    .join('\n')
  return { name, properties: props, blocks: [block1, ...notes], file: true }
}

const canonPage = () => entityPage(CANON, { status: 'Todo' })
const dupPage = () => entityPage(DUP, { status: 'Doing' }, ['Beta note'])
const linkingPages = (): FakePageSeed[] => [
  entityPage(CHILD, { status: 'Todo', 'parent-task': `[[${DUP}]]` }),
  { name: JOURNAL, journal: true, blocks: [{ content: `See [[${DUP}]]`, uuid: 'journal-ref' }] },
]

describe('orphan pages (T-21303)', () => {
  let restore: (() => void) | null = null
  const reconcilers: TicketReconciler[] = []

  afterEach(async () => {
    await new Promise((r) => setTimeout(r, 10))
    for (const reconciler of reconcilers.splice(0)) reconciler.destroy()
    restore?.()
    restore = null
    vi.restoreAllMocks()
  })

  /** Answers `:block/refs` queries from block text, on top of `answerEmptinessQueries`. */
  function answerReferenceQueries(fake: FakeLogseq): void {
    answerEmptinessQueries(fake)
    const base = fake.DB.datascriptQuery.getMockImplementation()!
    fake.DB.datascriptQuery.mockImplementation(async (query: string) => {
      const find = /\[:find (\?uuid )?\?content\s/.exec(query)
      if (!find || !query.includes('[?b :block/refs ?p]')) return base(query)
      const targets = [...query.matchAll(/\[\?p :block\/name ("(?:[^"\\]|\\.)*")\]/g)].map(
        (m) => `[[${JSON.parse(m[1]) as string}]]`
      )
      return fake.inspect
        .pageNames()
        .flatMap((name) => fake.inspect.blocks(name))
        .filter((b) => targets.some((t) => b.content.toLowerCase().includes(t)))
        .map((b) => (find[1] ? [b.uuid, b.content] : [b.content]))
    })
  }

  async function setup(pages: FakePageSeed[]) {
    const fake = createFakeLogseq({ pages })
    restore = installFakeLogseq(fake)
    answerReferenceQueries(fake)
    const store = new TaskManagerStore()
    await store.hydrate()
    const mutations = new EntityMutations(store, new TodoSyncManager(store))
    const showToast = vi.fn()
    const reconciler = new TicketReconciler(store, mutations, { showToast })
    reconcilers.push(reconciler)
    return { fake, store, mutations, reconciler, showToast }
  }

  /** Logseq OG keeping an empty page entity at the old name of every rename. */
  function leaveGhostOnRename(fake: FakeLogseq, ghost: Partial<FakePageSeed> = {}): void {
    const rename = fake.Editor.renamePage.getMockImplementation()!
    fake.Editor.renamePage.mockImplementation(async (from, to) => {
      await rename(from, to)
      fake.addPage({ name: from, ...ghost })
    })
  }

  /** What the Hub would list after `Cmd+R`: a new store on the same graph. */
  async function reload(): Promise<TaskManagerStore> {
    const store = new TaskManagerStore()
    await store.hydrate()
    return store
  }

  const names = (store: TaskManagerStore) => store.getAllEntityPageNames().sort()

  describe('hydration and refresh', () => {
    it('ignores a page without file, blocks and properties, linked or not', async () => {
      const { store } = await setup([
        canonPage(),
        { name: DUP },
        { name: 'Tasks/(T-9) Deleted' },
        { name: 'Projects/(P-4) Deleted' },
        { name: JOURNAL, blocks: ['See [[Tasks/(T-9) Deleted]]'] },
      ])

      expect(names(store)).toEqual([CANON])
      expect(store.getDuplicateTicketConflicts()).toEqual([])
    })

    it.each<[string, Partial<FakePageSeed>]>([
      ['a Markdown file', { file: true }],
      ['a blank block', { blocks: [''] }],
      ['notes', { blocks: ['A note'] }],
      ['page properties', { properties: { status: 'Todo' } }],
    ])('still reports a duplicate that has %s', async (_label, seed) => {
      const { store } = await setup([canonPage(), { name: DUP, ...seed }])

      expect(names(store)).toEqual([CANON, DUP])
      expect(store.getDuplicateTicketConflicts()).toHaveLength(1)
      await store.refreshPages([DUP])
      expect(store.getDuplicateTicketConflicts()).toHaveLength(1)
    })

    it('does not cache an orphan on refresh, and drops one cached before', async () => {
      const { fake, store } = await setup([canonPage(), { name: DUP, blocks: [''] }])
      fake.addPage({ name: 'Tasks/(T-9) Deleted' })
      await fake.Editor.removeBlock(fake.inspect.blocks(DUP)[0].uuid)

      await store.refreshPages(['Tasks/(T-9) Deleted', DUP])

      expect(names(store)).toEqual([CANON])
    })

    it('caches a page without content that the user opens, unless its ticket ID is taken', async () => {
      const DRAFT = 'Tasks/(T-50) Draft'
      const { store } = await setup([canonPage(), { name: DUP }, { name: DRAFT }])

      await store.refreshPages([DUP, DRAFT], { opened: true })

      expect(names(store)).toEqual([CANON, DRAFT])
    })

    it('keeps an opened page without content cached until the user leaves it', async () => {
      const DRAFT = 'Tasks/(T-50) Draft'
      const { store } = await setup([canonPage(), { name: DRAFT }])
      const onScreen = new Set([DRAFT.toLowerCase()])
      store.setOpenPagesSource(() => onScreen)
      await store.hydrate()
      expect(names(store)).toEqual([CANON])

      await store.refreshPages([DRAFT], { opened: true })
      await store.hydrate()
      expect(names(store)).toEqual([CANON, DRAFT])
      await store.refreshPages([DRAFT])
      expect(names(store)).toEqual([CANON, DRAFT])

      onScreen.clear()
      await store.hydrate()
      expect(names(store)).toEqual([CANON])
    })

    it('drops an opened page without content once a real page has its ticket ID', async () => {
      const DRAFT = 'Tasks/(T-50) Draft'
      const { fake, store } = await setup([canonPage(), { name: DRAFT }])
      store.setOpenPagesSource(() => new Set([DRAFT.toLowerCase()]))
      await store.refreshPages([DRAFT], { opened: true })
      fake.addPage(entityPage('Tasks/(T-50) Real', { status: 'Todo' }))

      await store.hydrate()

      expect(names(store)).toEqual([CANON, 'Tasks/(T-50) Real'])
    })

    it('goes through blocks only when a page without a file is left', async () => {
      const { fake } = await setup([canonPage(), { name: DUP, file: true }])
      const blockScans = () =>
        fake.DB.datascriptQuery.mock.calls.filter(
          ([q]) => q.includes('?page-name') && q.includes('[?b :block/page ?p]') && !q.includes('pre-block')
        ).length
      fake.DB.datascriptQuery.mockClear()

      await reload()
      expect(blockScans()).toBe(0)
      fake.addPage({ name: 'Tasks/(T-9) Deleted' })
      expect(names(await reload())).toEqual([CANON, DUP])
      expect(blockScans()).toBe(1)
    })

    it('keeps every page when Datalog fails or does not know the page', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      const { fake } = await setup([canonPage(), { name: DUP }])

      fake.DB.datascriptQuery.mockResolvedValue([])
      expect(names(await reload())).toEqual([CANON, DUP])
      expect(await isOrphanPage(DUP)).toBe(false)

      fake.DB.datascriptQuery.mockRejectedValue(new Error('unavailable'))
      expect((await findOrphanEntityPages([DUP.toLowerCase()])).size).toBe(0)
      expect(await isOrphanPage(DUP)).toBe(false)
    })

    it('applies nothing when the graph changes during the orphan check', async () => {
      const { fake, store } = await setup([canonPage(), { name: DUP }])
      const base = fake.DB.datascriptQuery.getMockImplementation()!
      fake.DB.datascriptQuery.mockImplementation(async (query: string) => {
        if (query.includes('?page-name') && query.includes(':block/file')) store.resetForGraphChange()
        return base(query)
      })

      expect((await store.hydrate()).ok).toBe(false)
      expect(names(store)).toEqual([])
    })
  })

  describe('resolving a duplicate leaves nothing behind', () => {
    it.each<[string, Partial<FakePageSeed>]>([
      ['', {}],
      [' (uuid-less)', { noUuid: true }],
    ])('Rename & merge notes%s', async (_label, ghost) => {
      const { fake, store, reconciler } = await setup([canonPage(), dupPage(), ...linkingPages()])
      leaveGhostOnRename(fake, ghost)

      await reconciler.resolveByRenamingCanonical(store.getTask(CANON)!, DUP, 'Beta', 'journal-ref')

      expect(fake.inspect.pageNames().sort()).toEqual([JOURNAL, DUP, CHILD].sort())
      expect(fake.inspect.contents(DUP)).toContain('Beta note')
      expect(fake.inspect.contents(JOURNAL)).toEqual([`See [[${DUP}]]`])
      const reloaded = await reload()
      for (const s of [store, reloaded]) {
        expect(names(s)).toEqual([DUP, CHILD])
        expect(s.getDuplicateTicketConflicts()).toEqual([])
      }
    })

    it('Create with a new ID', async () => {
      const { fake, store, reconciler } = await setup([canonPage(), dupPage(), ...linkingPages()])
      leaveGhostOnRename(fake)

      const res = await reconciler.resolveByReassigningNewId(DUP, 'task', 'Beta', 'journal-ref')

      expect(res).toEqual({ newPageName: REASSIGNED, ticketId: 'T-3' })
      expect(fake.inspect.page(DUP)).toBeNull()
      expect(fake.inspect.contents(JOURNAL)).toEqual([`See [[${REASSIGNED}]]`])
      expect(fake.inspect.contents(CHILD)[0]).toContain(`parent-task:: [[${REASSIGNED}]]`)
      expect(store.getTask(CHILD)?.parentTask).toBe(REASSIGNED)
      const reloaded = await reload()
      for (const s of [store, reloaded]) {
        expect(names(s)).toEqual([CANON, CHILD, REASSIGNED])
        expect(s.getDuplicateTicketConflicts()).toEqual([])
      }
    })

    it('Keep canonical & fix links', async () => {
      const { fake, store, reconciler } = await setup([
        canonPage(),
        { name: DUP, blocks: [''], file: true },
        ...linkingPages(),
      ])

      await reconciler.resolveByKeepingCanonical(store.getTask(CANON)!, DUP, 'journal-ref')

      expect(fake.inspect.pageNames().sort()).toEqual([JOURNAL, CANON, CHILD].sort())
      expect(fake.inspect.contents(JOURNAL)).toEqual([`See [[${CANON}]]`])
      expect(store.getTask(CHILD)?.parentTask).toBe(CANON)
      // Logseq bringing the name back must not bring the conflict back.
      fake.addPage({ name: DUP })
      const reloaded = await reload()
      for (const s of [store, reloaded]) {
        expect(names(s)).toEqual([CANON, CHILD])
        expect(s.getDuplicateTicketConflicts()).toEqual([])
      }
    })
  })

  it('Keep canonical deletes nothing while a link to the duplicate could not be written', async () => {
    const { fake, store, reconciler } = await setup([
      canonPage(),
      { name: DUP, blocks: [''], file: true },
      ...linkingPages(),
    ])
    fake.Editor.updateBlock.mockRejectedValue(new Error('busy'))

    await expect(reconciler.resolveByKeepingCanonical(store.getTask(CANON)!, DUP)).rejects.toThrow('busy')
    expect(fake.inspect.page(DUP)).not.toBeNull()
  })

  describe('resolveByReassigningNewId', () => {
    it('reports a rename that did not land and changes nothing', async () => {
      const { fake, store, reconciler, showToast } = await setup([canonPage(), dupPage(), ...linkingPages()])
      fake.Editor.renamePage.mockResolvedValue(undefined)

      await expect(reconciler.resolveByReassigningNewId(DUP, 'task', 'Beta')).rejects.toThrow(
        /did not take effect/
      )

      expect(showToast).not.toHaveBeenCalled()
      expect(names(store)).toEqual([CANON, DUP, CHILD])
      expect(fake.Editor.updateBlock).not.toHaveBeenCalled()
      expect(fake.Editor.deletePage).not.toHaveBeenCalled()
      expect(store.settings.nextTaskId ?? 0).toBeLessThan(4)
    })

    it('holds the ticket while it runs, and frees it afterwards', async () => {
      const { fake, store, mutations, reconciler } = await setup([canonPage(), dupPage()])
      const rename = fake.Editor.renamePage.getMockImplementation()!
      let renaming = false
      fake.Editor.renamePage.mockImplementation(async (from, to) => {
        renaming = mutations.isRenaming('T-1')
        await rename(from, to)
      })

      const first = reconciler.resolveByReassigningNewId(DUP, 'task', 'Beta')
      await expect(reconciler.resolveByReassigningNewId(DUP, 'task', 'Beta')).rejects.toThrow(
        /still being updated/
      )
      await first

      expect(renaming).toBe(true)
      expect(mutations.isRenaming('T-1')).toBe(false)
      expect(fake.Editor.renamePage).toHaveBeenCalledTimes(1)
      expect(names(store)).toHaveLength(2)
    })

    it('rejects when the duplicate is gone, and stops listing it', async () => {
      const { fake, store, reconciler } = await setup([canonPage(), dupPage()])
      await fake.Editor.deletePage(DUP)

      await expect(reconciler.resolveByReassigningNewId(DUP, 'task', 'Beta')).rejects.toThrow(
        /no longer exists/
      )
      expect(names(store)).toEqual([CANON])
    })

    it('makes a real task of a page that was only a link target', async () => {
      const { fake, store, reconciler } = await setup([
        canonPage(),
        { name: DUP },
        { name: JOURNAL, blocks: [{ content: `[[${CANON}]] and [[${DUP}]]`, uuid: 'both' }] },
      ])

      const { newPageName } = await reconciler.resolveByReassigningNewId(DUP, 'task', 'Beta', 'both')

      expect(fake.inspect.contents(newPageName)[0]).toMatch(/^status:: /)
      expect(fake.inspect.contents(JOURNAL)).toEqual([`[[${CANON}]] and [[${newPageName}]]`])
      expect(store.getTask(newPageName)?.hasPropertiesBlock).toBe(true)
    })

    it.each([
      ['with', true],
      ['without', false],
    ])('finishes when one link cannot be written, %s an empty page left behind', async (_label, ghost) => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      const { fake, store, reconciler, showToast } = await setup([
        canonPage(),
        dupPage(),
        { name: JOURNAL, blocks: [{ content: `See [[${DUP}]]`, uuid: 'broken' }, { content: `And [[${DUP}]]`, uuid: 'fine' }] },
      ])
      if (ghost) leaveGhostOnRename(fake)
      const update = fake.Editor.updateBlock.getMockImplementation()!
      fake.Editor.updateBlock.mockImplementation(async (ref, ...rest) => {
        if (ref === 'broken') throw new Error('busy')
        return update(ref, ...rest)
      })

      const { newPageName } = await reconciler.resolveByReassigningNewId(DUP, 'task', 'Beta')

      expect(fake.inspect.contents(newPageName)).toContain('Beta note')
      expect(fake.inspect.contents(JOURNAL)).toEqual([`See [[${DUP}]]`, `And [[${newPageName}]]`])
      expect(names(store)).toEqual([CANON, newPageName])
      expect(names(await reload())).toEqual([CANON, newPageName])
      expect(showToast).toHaveBeenCalledTimes(1)
      expect(showToast).toHaveBeenCalledWith(expect.stringContaining('not everything'), 'warning')
    })

    it('finishes with a warning when Block 1 cannot be written', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const { fake, reconciler, showToast } = await setup([canonPage(), { name: DUP }])
      fake.Editor.prependBlockInPage.mockRejectedValue(new Error('busy'))

      await expect(reconciler.resolveByReassigningNewId(DUP, 'task', 'Beta')).resolves.toMatchObject({
        ticketId: 'T-2',
      })
      expect(showToast).toHaveBeenCalledWith(expect.stringContaining('not everything'), 'warning')
    })

    it('stops when the graph changes after the rename', async () => {
      const { fake, store, reconciler, showToast } = await setup([canonPage(), dupPage(), ...linkingPages()])
      const rename = fake.Editor.renamePage.getMockImplementation()!
      fake.Editor.renamePage.mockImplementation(async (from, to) => {
        await rename(from, to)
        store.resetForGraphChange()
      })

      const err = await reconciler
        .resolveByReassigningNewId(DUP, 'task', 'Beta')
        .catch((e: unknown) => e)

      expect(isGraphChangedError(err)).toBe(true)
      expect(fake.Editor.updateBlock).not.toHaveBeenCalled()
      expect(fake.Editor.deletePage).not.toHaveBeenCalled()
      expect(showToast).not.toHaveBeenCalled()
    })
  })

  describe('page left at the old name of a rename', () => {
    it('is deleted, and a user still on it lands on the renamed page', async () => {
      const { fake, mutations } = await setup([canonPage()])
      const rename = fake.Editor.renamePage.getMockImplementation()!
      fake.Editor.renamePage.mockImplementation(async (from, to) => {
        await rename(from, to)
        fake.addPage({ name: from })
        fake.state.currentPage = from
      })

      await mutations.renameEntity(CANON, 'Gamma')

      expect(fake.inspect.pageNames()).toEqual(['Tasks/(T-1) Gamma'])
      expect(fake.state.currentPage).toBe('Tasks/(T-1) Gamma')
    })

    it.each<[string, Partial<FakePageSeed>, FakePageSeed[]]>([
      ['has content', { blocks: ['Typed meanwhile'] }, []],
      ['is linked again', {}, [{ name: JOURNAL, blocks: [`Back to [[${CANON}]]`] }]],
    ])('is kept when it %s', async (_label, ghost, extra) => {
      const { fake, mutations } = await setup([canonPage(), ...extra])
      leaveGhostOnRename(fake, ghost)

      await mutations.renameEntity(CANON, 'Gamma')

      expect(fake.Editor.deletePage).not.toHaveBeenCalled()
      expect(fake.inspect.page(CANON)).not.toBeNull()
    })

    it('does not fail the rename when it cannot be deleted', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      const { fake, store, mutations } = await setup([canonPage()])
      leaveGhostOnRename(fake)
      fake.Editor.deletePage.mockRejectedValue(new Error('busy'))

      await expect(mutations.renameEntity(CANON, 'Gamma')).resolves.toMatchObject({ renamed: true })
      expect(names(store)).toEqual(['Tasks/(T-1) Gamma'])
      expect(names(await reload())).toEqual(['Tasks/(T-1) Gamma'])
    })
  })
})
