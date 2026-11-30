import { afterEach, describe, expect, it, vi } from 'vitest'
import { redirectProjectsPageToTasksHub } from '../host/projectsRedirect'

describe('redirectProjectsPageToTasksHub', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  function stubCurrentPage(page: { originalName?: string; name?: string } | null) {
    const replaceState = vi.fn()
    vi.stubGlobal('logseq', {
      Editor: { getCurrentPage: vi.fn(async () => page) },
      App: { replaceState },
    })
    return replaceState
  }

  it.each([{ originalName: 'Projects', name: 'projects' }, { name: 'projects' }])(
    'replaces the [[Projects]] route with [[Tasks]] (%o)',
    async (page) => {
      const replaceState = stubCurrentPage(page)
      const ensureTasksHubPage = vi.fn(async () => {})

      expect(await redirectProjectsPageToTasksHub(ensureTasksHubPage)).toBe(true)
      expect(ensureTasksHubPage).toHaveBeenCalledOnce()
      expect(replaceState).toHaveBeenCalledWith('page', { name: 'Tasks' })
    }
  )

  it.each([
    null,
    {},
    { originalName: 'Tasks' },
    { originalName: 'Projects/(P-1) Alpha' },
    { originalName: 'Side Projects' },
  ])('leaves other routes alone (%o)', async (page) => {
    const replaceState = stubCurrentPage(page)
    const ensureTasksHubPage = vi.fn(async () => {})

    expect(await redirectProjectsPageToTasksHub(ensureTasksHubPage)).toBe(false)
    expect(ensureTasksHubPage).not.toHaveBeenCalled()
    expect(replaceState).not.toHaveBeenCalled()
  })
})
