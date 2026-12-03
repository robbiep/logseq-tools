import { afterEach, describe, expect, it, vi } from 'vitest'
import { redirectNamespacePagesToTasksHub } from '../host/projectsRedirect'

describe('redirectNamespacePagesToTasksHub', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  function stubCurrentPage(page: { originalName?: string; name?: string } | null) {
    const replaceState = vi.fn()
    const pushState = vi.fn()
    vi.stubGlobal('logseq', {
      Editor: { getCurrentPage: vi.fn(async () => page) },
      App: { replaceState, pushState },
    })
    return { replaceState, pushState }
  }

  it.each([
    { originalName: 'Projects', name: 'projects' },
    { name: 'projects' },
    { originalName: 'Tasks', name: 'tasks' },
    { name: 'tasks' },
    { originalName: ' TASKS ' },
  ])('replaces the namespace page route with [[Tasks Hub]] (%o)', async (page) => {
    const { replaceState, pushState } = stubCurrentPage(page)
    const ensureTasksHubPage = vi.fn(async () => {})

    expect(await redirectNamespacePagesToTasksHub(ensureTasksHubPage)).toBe(true)
    expect(ensureTasksHubPage).toHaveBeenCalledOnce()
    expect(replaceState).toHaveBeenCalledWith('page', { name: 'Tasks Hub' })
    // replaceState, never pushState, so Back doesn't bounce into the redirect again.
    expect(pushState).not.toHaveBeenCalled()
  })

  it.each([
    null,
    {},
    { originalName: 'Tasks Hub', name: 'tasks hub' },
    { originalName: 'Tasks/(T-1) Call dad' },
    { originalName: 'Projects/(P-1) Alpha' },
    { originalName: 'Side Projects' },
    { originalName: 'My Tasks' },
  ])('leaves other routes alone (%o)', async (page) => {
    const { replaceState } = stubCurrentPage(page)
    const ensureTasksHubPage = vi.fn(async () => {})

    expect(await redirectNamespacePagesToTasksHub(ensureTasksHubPage)).toBe(false)
    expect(ensureTasksHubPage).not.toHaveBeenCalled()
    expect(replaceState).not.toHaveBeenCalled()
  })
})
