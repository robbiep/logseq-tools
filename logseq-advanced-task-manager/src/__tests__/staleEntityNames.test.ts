import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest'
import { TaskManagerStore } from '../data/store'
import { resolveStaleEntityTarget } from '../host/staleEntityRedirect'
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

  const resolve = (name: string, allowEmptyStub = false) =>
    resolveStaleEntityTarget(name, { store, isRenaming }, { allowEmptyStub })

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
    await expect(resolve('Tasks/(T-1) Renamed', true)).resolves.toBeNull()
  })

  it('does not redirect to a live page Logseq no longer has', async () => {
    fake.Editor.getPage.mockImplementation(async () => null)
    await expect(resolve(OLD)).resolves.toBeNull()
  })

  it('treats an empty stub at the stale name as gone only on the route path', async () => {
    fake.addPage({ name: OLD })
    await expect(resolve(OLD)).resolves.toBeNull()
    await expect(resolve(OLD, true)).resolves.toBe(LIVE)
  })

  it('keeps a stale-named page that has content', async () => {
    fake.addPage({ name: OLD, blocks: ['Real notes'] })
    await expect(resolve(OLD, true)).resolves.toBeNull()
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

  it('still commits on a real blur', async () => {
    const { input } = mount()
    input.value = 'Renamed'
    input.dispatchEvent(new Event('blur'))
    await vi.waitFor(() => expect(renameSpy).toHaveBeenCalledWith('Tasks/(T-5) Original', 'Renamed'))
  })
})
