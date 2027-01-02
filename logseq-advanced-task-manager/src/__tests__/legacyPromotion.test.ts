import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PageViewsManager } from '../host/pageViews'
import { isUnpromotedLegacyTodo } from '../model/legacy'
import type { LegacyTodoItem } from '../model/types'
import type { UiContext } from '../ui/context'
import { closeActiveModal } from '../ui/modals'
import {
  createMockMutations,
  createMockStore,
  createMockTodoSync,
  createMockUiContext,
  createTaskRecord,
} from './helpers/factories'

/**
 * T-21338: creating the Task notifies the store, which re-renders every mounted Hub while the
 * promotion is still running. These tests mount real Hubs wired to the store like `main.ts` does.
 */
describe('Promoting from the Logseq TODOs pane (T-21338)', () => {
  let blocks: Map<string, string>
  let ctx: UiContext
  let manager: PageViewsManager
  let createTaskError: Error | null

  const hubPage = `
    <div class="page relative"><div class="relative">
      <div class="ls-page-title"><span class="title">Tasks Hub</span></div>
      <div class="page-blocks-inner"></div>
    </div></div>`

  const mainHub = () =>
    document.querySelector<HTMLElement>('#main-content-container [data-latm-mount="tasks-hub"]')!
  const sidebarHub = () =>
    document.querySelector<HTMLElement>('#right-sidebar [data-latm-mount="tasks-hub"]')!

  const rows = (hub: HTMLElement) =>
    Array.from(hub.querySelectorAll('.latm-legacy-content')).map((el) => el.textContent)
  const markerTabs = (hub: HTMLElement) =>
    Array.from(hub.querySelectorAll('.latm-hub-subbar .latm-preset-tab')).map((el) => el.textContent)
  const markerTab = (hub: HTMLElement, marker: string) =>
    Array.from(hub.querySelectorAll<HTMLElement>('.latm-hub-subbar .latm-preset-tab')).find((el) =>
      el.textContent?.startsWith(marker)
    )!
  const paneTab = (hub: HTMLElement) => hub.querySelector<HTMLElement>('[data-latm-pane="legacy"]')!

  const openPane = async (hub: HTMLElement) => {
    paneTab(hub).click()
    await vi.waitFor(() => expect(rows(hub)).toHaveLength(blocks.size))
  }

  const openPromoteDialog = (hub: HTMLElement, content: string) => {
    const row = Array.from(hub.querySelectorAll('.latm-legacy-row')).find((el) =>
      el.textContent?.includes(content)
    )!
    Array.from(row.querySelectorAll('button'))
      .find((b) => b.textContent === 'Promote...')!
      .click()
  }
  const dialogButton = (label: string) =>
    Array.from(document.querySelectorAll<HTMLButtonElement>('.latm-modal-footer button')).find(
      (b) => b.textContent === label
    )

  const promote = async (hub: HTMLElement, content: string) => {
    openPromoteDialog(hub, content)
    dialogButton('Promote to Task')!.click()
    await vi.waitFor(() =>
      expect(ctx.showToast).toHaveBeenCalledWith(expect.stringContaining('Promoted to'), 'success')
    )
  }

  beforeEach(async () => {
    createTaskError = null
    blocks = new Map([
      ['blk-1', 'TODO Buy coffee beans'],
      ['blk-2', 'TODO Call dad'],
      ['blk-3', 'DOING Review feedback'],
    ])
    ;(globalThis as unknown as { logseq: unknown }).logseq = {
      Editor: {
        getCurrentPage: vi.fn(async () => ({ originalName: 'Tasks Hub', name: 'tasks hub' })),
        exitEditingMode: vi.fn(),
        getBlock: vi.fn(async (uuid: string) => ({ uuid, content: blocks.get(uuid), children: [] })),
        updateBlock: vi.fn(async (uuid: string, content: string) => {
          blocks.set(uuid, content)
        }),
      },
    }
    document.body.innerHTML = `
      <div id="main-content-container"><div class="cp__sidebar-main-content">${hubPage}</div></div>
      <div id="right-sidebar"><div class="sidebar-item-list">
        <div class="sidebar-item content item-type-page">
          <div class="sidebar-item-header"><div class="page-title"><span>Tasks Hub</span></div></div>
          <div role="region" id="sidebar-panel-content-0">${hubPage}</div>
        </div>
      </div></div>`

    const store = createMockStore()
    const todoSync = createMockTodoSync(
      {
        queryLegacyTodos: async () =>
          Array.from(blocks)
            .filter(([, content]) => isUnpromotedLegacyTodo(content))
            .map(
              ([uuid, content]): LegacyTodoItem => ({
                uuid,
                marker: content.split(' ')[0],
                content,
                pageOriginalName: 'Inbox',
                pageLowerName: 'inbox',
              })
            ),
      },
      store
    )
    const mutations = createMockMutations(
      {
        createTask: async (input) => {
          if (createTaskError) throw createTaskError
          const numericId = store.getAllTasks().length + 1
          const task = createTaskRecord({ numericId, title: input.title })
          store.upsertLocalEntities([task])
          return { task, titleChanged: false }
        },
      },
      { store, todoSync }
    )
    ctx = createMockUiContext({
      store,
      todoSync,
      mutations,
      refreshLegacyTodos: () => manager.refreshLegacyCount(),
    })
    manager = new PageViewsManager(ctx)
    store.subscribe(() => manager.refreshMounted())
    await manager.sync()
  })

  afterEach(() => {
    closeActiveModal()
    manager.destroy()
    document.body.innerHTML = ''
  })

  it.each([
    ['main view', mainHub, sidebarHub],
    ['right sidebar', sidebarHub, mainHub],
  ])('removes the row and updates the counts in the %s and any other open Hub', async (_, hub, other) => {
    await openPane(hub())
    await openPane(other())

    await promote(hub(), 'Buy coffee beans')

    for (const el of [hub(), other()]) {
      await vi.waitFor(() => expect(rows(el)).toEqual(['TODO Call dad', 'DOING Review feedback']))
      expect(markerTabs(el)).toEqual(['All2', 'TODO1', 'DOING1'])
      expect(paneTab(el).textContent).toBe('Logseq TODOs2')
    }
  })

  it('keeps the search text and marker tab, and returns to All once the marker has no blocks', async () => {
    await openPane(mainHub())
    mainHub().querySelector<HTMLElement>('[data-latm-open-search="true"]')!.click()
    const search = mainHub().querySelector<HTMLInputElement>('.latm-search-input')!
    search.value = 'e'
    search.dispatchEvent(new Event('input'))
    markerTab(mainHub(), 'DOING').click()
    expect(rows(mainHub())).toEqual(['DOING Review feedback'])

    await promote(mainHub(), 'Review feedback')

    await vi.waitFor(() => expect(rows(mainHub())).toEqual(['TODO Buy coffee beans']))
    expect(mainHub().querySelector<HTMLInputElement>('.latm-search-input')!.value).toBe('e')

    // A marker that still has blocks stays selected.
    vi.mocked(ctx.showToast).mockClear()
    markerTab(mainHub(), 'TODO').click()
    blocks.set('blk-4', 'LATER Plan the release')
    await promote(mainHub(), 'Buy coffee beans')
    await vi.waitFor(() => expect(markerTabs(mainHub())).toEqual(['All2', 'TODO1', 'LATER1']))
    expect(rows(mainHub())).toEqual([])
  })

  it('shows the empty state after the last block is promoted', async () => {
    blocks = new Map([['blk-1', 'TODO Buy coffee beans']])
    await manager.refreshLegacyCount()
    await openPane(mainHub())

    await promote(mainHub(), 'Buy coffee beans')

    await vi.waitFor(() => expect(mainHub().textContent).toContain('No unpromoted open Logseq'))
    expect(paneTab(mainHub()).textContent).toBe('Logseq TODOs')
  })

  it('keeps the row when the promotion is cancelled or fails', async () => {
    await openPane(mainHub())
    openPromoteDialog(mainHub(), 'Buy coffee beans')
    dialogButton('Cancel')!.click()
    expect(rows(mainHub())).toHaveLength(3)

    createTaskError = new Error('Disk full')
    openPromoteDialog(mainHub(), 'Buy coffee beans')
    dialogButton('Promote to Task')!.click()
    await vi.waitFor(() => expect(document.body.textContent).toContain('Disk full'))
    expect(rows(mainHub())).toHaveLength(3)
  })
})
