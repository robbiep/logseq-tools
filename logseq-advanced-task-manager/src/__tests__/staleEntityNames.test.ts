import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest'
import { EntityMutations } from '../data/mutations'
import { TaskManagerStore } from '../data/store'
import { TodoSyncManager } from '../data/todoSync'
import { redirectStaleRoute, resolveStaleEntityTarget } from '../host/staleEntityRedirect'
import type { UiContext } from '../ui/context'
import { createInlineTitleArea } from '../ui/inlineTitleCell'
import { closeActivePageAutocomplete } from '../ui/pageAutocomplete'
import { deferRenderWhileTitleEditing, findOpenTitleEdit } from '../ui/titleEditGuard'
import {
  createMockMutations,
  createMockStore,
  createMockUiContext,
  createProjectRecord,
  createTaskRecord,
} from './helpers/factories'
import {
  answerEmptinessQueries,
  createFakeLogseq,
  type FakeLogseq,
  installFakeLogseq,
} from './helpers/logseqFake'

/** DT-4: stale pre-rename Task/Project names never reach Logseq navigation or mutations. */

const OLD = 'Tasks/(T-1) Alpha'
const LIVE = 'Tasks/(T-1) Beta'

function storeWith(...names: string[]): TaskManagerStore {
  const store = new TaskManagerStore()
  for (const originalName of names) {
    const title = originalName.replace(/^Tasks\/\(T-\d+\)\s*/, '')
    const numericId = Number(/\(T-(\d+)\)/.exec(originalName)![1])
    store.upsertLocalEntity(createTaskRecord({ numericId, title, originalName }), false)
  }
  store.hasHydratedGraph = true
  return store
}

describe('store.getLiveEntity', () => {
  it('returns the exact page when the store holds it', () => {
    const store = storeWith(LIVE)
    expect(store.getLiveEntity(LIVE)?.originalName).toBe(LIVE)
  })

  it('resolves a stale name to the live entity by ticket ID', () => {
    const store = storeWith(LIVE)
    expect(store.getLiveEntity(OLD)?.originalName).toBe(LIVE)
    expect(store.getLiveEntity(OLD.toLowerCase())?.originalName).toBe(LIVE)
  })

  it('never resolves across entity types or for non-entity names', () => {
    const store = storeWith(LIVE)
    store.upsertLocalEntity(createProjectRecord({ numericId: 2, title: 'Roadmap' }), false)
    expect(store.getLiveEntity('Projects/(P-1) Gone')).toBeNull()
    expect(store.getLiveEntity('Tasks/(T-2) Gone')).toBeNull()
    expect(store.getLiveEntity('Some page')).toBeNull()
  })

  it('refuses the fallback when the ticket ID is duplicated', () => {
    const store = storeWith(LIVE, 'Tasks/(T-1) Gamma')
    expect(store.getLiveEntity(OLD)).toBeNull()
  })

  it('sees through an empty old-name page the store already picked up', () => {
    const store = storeWith(LIVE)
    const stub = createTaskRecord({ numericId: 1, title: 'Alpha', hasPropertiesBlock: false })
    store.upsertLocalEntity(stub, false)
    expect(store.getLiveEntity(OLD)?.originalName).toBe(LIVE)
    // The live page still resolves to itself, never to the stub.
    expect(store.getLiveEntity(LIVE)?.originalName).toBe(LIVE)
  })

  it('keeps a bare link stub that has no real sibling', () => {
    const store = new TaskManagerStore()
    store.upsertLocalEntity(
      createTaskRecord({ numericId: 7, title: 'New', hasPropertiesBlock: false }),
      false
    )
    expect(store.getLiveEntity('Tasks/(T-7) New')?.originalName).toBe('Tasks/(T-7) New')
  })
})

describe('store reassigned ticket names and resolveEntityPageName (M-16)', () => {
  const FOO = 'Tasks/(T-1) Foo'
  const BAR = 'Tasks/(T-1) Bar'

  it('never resolves a reassigned name to the remaining holder of its old ticket ID', () => {
    const store = storeWith(BAR)
    expect(store.getLiveEntity(FOO)?.originalName).toBe(BAR)
    store.markTicketReassigned(FOO)
    expect(store.getLiveEntity(FOO)).toBeNull()
    expect(store.resolveEntityPageName(FOO, 'task')).toBe(FOO)
    // A real entity cached under the name again lifts the mark.
    store.upsertLocalEntity(createTaskRecord({ numericId: 1, title: 'Foo', originalName: FOO }), false)
    expect(store.getLiveEntity(FOO)?.originalName).toBe(FOO)
  })

  it('clears reassigned names on graph change', () => {
    const store = storeWith(BAR)
    store.markTicketReassigned(FOO)
    store.resetForGraphChange()
    store.upsertLocalEntity(createTaskRecord({ numericId: 1, title: 'Bar', originalName: BAR }), false)
    expect(store.getLiveEntity(FOO)?.originalName).toBe(BAR)
  })

  it('resolveEntityPageName sees through a bare stub cached at the stale name', () => {
    const store = storeWith(LIVE)
    store.upsertLocalEntity(
      createTaskRecord({ numericId: 1, title: 'Alpha', hasPropertiesBlock: false }),
      false
    )
    expect(store.getEntityByPageName(OLD)).not.toBeNull()
    expect(store.resolveEntityPageName(OLD, 'task')).toBe(LIVE)
    expect(store.resolveEntityPageName(OLD, 'project')).toBe(OLD)
    expect(store.resolveEntityPageName(LIVE)).toBe(LIVE)
  })
})

describe('resolveStaleEntityTarget', () => {
  let fake: FakeLogseq
  let restore: () => void
  let store: TaskManagerStore
  let isRenaming: Mock<(ticketId: string) => boolean>

  beforeEach(() => {
    fake = createFakeLogseq({ pages: [{ name: LIVE, blocks: ['status:: Todo'] }] })
    restore = installFakeLogseq(fake)
    answerEmptinessQueries(fake)
    store = storeWith(LIVE)
    isRenaming = vi.fn(() => false)
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    restore()
    vi.restoreAllMocks()
  })

  const resolve = (name: string) => resolveStaleEntityTarget(name, { store, isRenaming })

  it('redirects a stale name whose page is gone to the live page', async () => {
    await expect(resolve(OLD)).resolves.toBe(LIVE)
  })

  it('leaves live names, unknown tickets and non-entity pages alone', async () => {
    await expect(resolve(LIVE)).resolves.toBeNull()
    await expect(resolve('Tasks/(T-9) Other')).resolves.toBeNull()
    await expect(resolve('Journal page')).resolves.toBeNull()
  })

  it('does nothing before the graph is hydrated', async () => {
    store.hasHydratedGraph = false
    await expect(resolve(OLD)).resolves.toBeNull()
  })

  it('does nothing while that ticket is being renamed', async () => {
    isRenaming.mockReturnValue(true)
    await expect(resolve(OLD)).resolves.toBeNull()
  })

  it('opens a name that exists in Logseq even though the store lags (native rename)', async () => {
    // Store still holds the old name; the route/link already shows the real new page.
    store = storeWith(OLD)
    fake.addPage({ name: 'Tasks/(T-1) Renamed', blocks: ['status:: Todo'] })
    await expect(resolve('Tasks/(T-1) Renamed')).resolves.toBeNull()
  })

  it('does not redirect to a live page Logseq no longer has', async () => {
    fake.Editor.getPage.mockImplementation(async () => null)
    await expect(resolve(OLD)).resolves.toBeNull()
  })

  it('treats an empty page at the stale name as gone', async () => {
    fake.addPage({ name: OLD })
    await expect(resolve(OLD)).resolves.toBe(LIVE)
  })

  it('keeps a stale-named page that has content', async () => {
    fake.addPage({ name: OLD, blocks: ['Real notes'] })
    await expect(resolve(OLD)).resolves.toBeNull()
  })

  it('M-19: returns nothing when the graph changes during the lookups', async () => {
    fake.Editor.getPage.mockImplementationOnce(async () => {
      store.resetForGraphChange() // Logseq switched graphs while the old name was checked
      return null
    })
    await expect(resolve(OLD)).resolves.toBeNull()
  })

  it('M-19: never redirects a duplicate\'s old name to the T-1 page that stayed (M-16)', async () => {
    // Reassignment moved OLD's page to another ticket ID; LIVE is an unrelated page keeping T-1.
    store.markTicketReassigned(OLD)
    await expect(resolve(OLD)).resolves.toBeNull()
    expect(fake.App.replaceState).not.toHaveBeenCalled()
  })

  it('replaces the route with the live page', async () => {
    await expect(redirectStaleRoute(OLD, { store, isRenaming }, () => true)).resolves.toBe(true)
    expect(fake.App.replaceState).toHaveBeenCalledWith('page', { name: LIVE })
  })

  it('never replaces a newer route that arrived during the lookups', async () => {
    let routeSeq = 1
    const seq = routeSeq
    fake.Editor.getPage.mockImplementationOnce(async () => {
      routeSeq++ // a second Cmd+[ lands while the first is still being checked
      return null
    })
    await expect(
      redirectStaleRoute(OLD, { store, isRenaming }, () => seq === routeSeq)
    ).resolves.toBe(false)
    expect(fake.App.replaceState).not.toHaveBeenCalled()
  })
})

describe('EntityMutations.deleteEmptyStalePage', () => {
  let fake: FakeLogseq
  let restore: () => void
  let store: TaskManagerStore
  let mutations: EntityMutations

  beforeEach(() => {
    fake = createFakeLogseq({
      pages: [{ name: LIVE, blocks: ['status:: Todo'] }],
      currentPage: LIVE,
    })
    restore = installFakeLogseq(fake)
    answerEmptinessQueries(fake)
    store = storeWith(LIVE)
    mutations = new EntityMutations(store, new TodoSyncManager(store))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    restore()
    vi.restoreAllMocks()
  })

  it('deletes the empty old-name page, drops its stub record and keeps the route', async () => {
    fake.addPage({ name: OLD })
    store.upsertLocalEntity(
      createTaskRecord({ numericId: 1, title: 'Alpha', hasPropertiesBlock: false }),
      false
    )
    await expect(mutations.deleteEmptyStalePage(OLD)).resolves.toBe(true)
    expect(fake.inspect.page(OLD)).toBeFalsy()
    expect(store.getEntityByPageName(OLD)).toBeNull()
    expect(store.getEntitiesByTicketId('T-1').map((e) => e.originalName)).toEqual([LIVE])
    // OG's deletePage sends the user home; the route guard puts them back.
    expect(fake.App.replaceState).toHaveBeenCalledWith('page', { name: LIVE })
  })

  it('M-20: does nothing while the ticket is being renamed or before hydration', async () => {
    fake.addPage({ name: OLD })
    vi.spyOn(mutations, 'isRenaming').mockReturnValue(true)
    await expect(mutations.deleteEmptyStalePage(OLD)).resolves.toBe(false)
    vi.mocked(mutations.isRenaming).mockReturnValue(false)
    store.hasHydratedGraph = false
    await expect(mutations.deleteEmptyStalePage(OLD)).resolves.toBe(false)
    expect(fake.Editor.deletePage).not.toHaveBeenCalled()
  })

  it('M-20: keeps the page when the entity was renamed back onto it mid-check', async () => {
    fake.addPage({ name: OLD })
    const realGetPage = fake.Editor.getPage.getMockImplementation()!
    let calls = 0
    fake.Editor.getPage.mockImplementation(async (ref, ...rest) => {
      const page = await realGetPage(ref, ...rest)
      // The re-read right before deleting: the live entity is back at OLD meanwhile.
      if (typeof ref === 'string' && ref.toLowerCase() === OLD.toLowerCase() && ++calls === 2) {
        store.renameLocalEntity(LIVE, OLD)
      }
      return page
    })

    await expect(mutations.deleteEmptyStalePage(OLD)).resolves.toBe(false)

    expect(fake.Editor.deletePage).not.toHaveBeenCalled()
  })

  it('M-20: keeps the page when another page took the name mid-check', async () => {
    fake.addPage({ name: OLD })
    const realGetPage = fake.Editor.getPage.getMockImplementation()!
    let calls = 0
    fake.Editor.getPage.mockImplementation(async (ref, ...rest) => {
      const page = await realGetPage(ref, ...rest)
      if (typeof ref === 'string' && ref.toLowerCase() === OLD.toLowerCase() && ++calls === 2) {
        return page ? { ...page, uuid: 'someone-else' } : page
      }
      return page
    })

    await expect(mutations.deleteEmptyStalePage(OLD)).resolves.toBe(false)

    expect(fake.Editor.deletePage).not.toHaveBeenCalled()
  })

  it('M-20: never deletes the live entity\'s own page under a stale-looking name', async () => {
    // The store lags a native rename: the page at OLD is the entity's own (same uuid).
    const own = fake.addPage({ name: OLD })
    store.upsertLocalEntity(
      createTaskRecord({ numericId: 1, title: 'Beta', originalName: LIVE, uuid: own.uuid }),
      false
    )

    await expect(mutations.deleteEmptyStalePage(OLD)).resolves.toBe(false)

    expect(fake.Editor.deletePage).not.toHaveBeenCalled()
  })

  it('keeps an old-name page with content', async () => {
    fake.addPage({ name: OLD, blocks: ['Notes'] })
    await expect(mutations.deleteEmptyStalePage(OLD)).resolves.toBe(false)
    expect(fake.Editor.deletePage).not.toHaveBeenCalled()
  })

  it('never deletes a page the store holds as a real entity', async () => {
    fake.addPage({ name: OLD })
    store.upsertLocalEntity(createTaskRecord({ numericId: 1, title: 'Alpha' }), false)
    await expect(mutations.deleteEmptyStalePage(OLD)).resolves.toBe(false)
    expect(fake.Editor.deletePage).not.toHaveBeenCalled()
  })

  it('does nothing when the page is already gone', async () => {
    await expect(mutations.deleteEmptyStalePage(OLD)).resolves.toBe(false)
    expect(fake.Editor.deletePage).not.toHaveBeenCalled()
  })
})

describe('inline title edit vs background re-render', () => {
  let ctx: UiContext
  let renameSpy: Mock<UiContext['mutations']['renameEntity']>

  beforeEach(() => {
    const store = createMockStore()
    renameSpy = vi.fn(async (_old: string, raw: string) => ({
      renamed: true,
      titleChanged: true,
      newPageName: `Tasks/(T-5) ${raw}`,
    }))
    ctx = createMockUiContext({
      store,
      mutations: createMockMutations({ renameEntity: renameSpy }, { store }),
      showToast: vi.fn(),
    })
  })

  afterEach(() => {
    closeActivePageAutocomplete()
    document.body.innerHTML = ''
  })

  const mount = () => {
    const view = document.createElement('div')
    document.body.appendChild(view)
    const area = createInlineTitleArea({
      doc: document,
      ctx,
      entityType: 'task',
      ticketId: 'T-5',
      originalName: 'Tasks/(T-5) Original',
      title: 'Original',
      titleClassName: 'latm-row-title',
      rowEl: view,
    })
    view.appendChild(area)
    area.click()
    const input = area.querySelector('[data-latm-row-title-input="T-5"]') as HTMLInputElement
    return { view, input }
  }

  it('defers a re-render while the title is being typed, then runs it once', () => {
    const { view, input } = mount()
    const rerender = vi.fn()
    input.value = 'Orig'
    expect(deferRenderWhileTitleEditing(view, rerender)).toBe(true)
    expect(deferRenderWhileTitleEditing(view, rerender)).toBe(true)
    expect(rerender).not.toHaveBeenCalled()

    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(rerender).toHaveBeenCalledTimes(1)
    expect(findOpenTitleEdit(view)).toBeNull()
    expect(deferRenderWhileTitleEditing(view, rerender)).toBe(false)
    expect(renameSpy).not.toHaveBeenCalled()
  })

  it('does not commit a partial title when a re-render detaches the input', async () => {
    const { view, input } = mount()
    input.value = 'Orig'
    view.textContent = ''
    input.dispatchEvent(new Event('blur'))
    await Promise.resolve()
    expect(renameSpy).not.toHaveBeenCalled()
    expect(findOpenTitleEdit(document)).toBeNull()
  })

  it('holds re-renders until the rename settles, then runs them once', async () => {
    let settle!: () => void
    renameSpy.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          settle = () =>
            resolve({ renamed: true, titleChanged: true, newPageName: 'Tasks/(T-5) Renamed' })
        })
    )
    const { view, input } = mount()
    const rerender = vi.fn()
    expect(deferRenderWhileTitleEditing(view, rerender)).toBe(true)
    input.value = 'Renamed'
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await vi.waitFor(() => expect(renameSpy).toHaveBeenCalledTimes(1))
    // Mid-rename: a store notify is still held back, nothing has re-rendered yet.
    expect(deferRenderWhileTitleEditing(view, rerender)).toBe(true)
    expect(rerender).not.toHaveBeenCalled()

    settle()
    await vi.waitFor(() => expect(rerender).toHaveBeenCalledTimes(1))
    expect(findOpenTitleEdit(view)).toBeNull()
  })

  it('still commits on a real blur', async () => {
    const { input } = mount()
    input.value = 'Renamed'
    input.dispatchEvent(new Event('blur'))
    await vi.waitFor(() => expect(renameSpy).toHaveBeenCalledWith('Tasks/(T-5) Original', 'Renamed'))
  })
})
