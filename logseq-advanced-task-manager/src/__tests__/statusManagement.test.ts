// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EntityMutations } from '../data/mutations'
import { TaskManagerStore } from '../data/store'
import { TodoSyncManager } from '../data/todoSync'
import { createDefaultFilterState } from '../model/query'
import type { ProjectRecord, TaskRecord } from '../model/types'
import { DEFAULT_SETTINGS, getDefaultStatusName } from '../model/workflows'
import type { UiContext } from '../ui/context'
import { closeActiveModal } from '../ui/modals'
import { closeActiveSettingsDrawer, openSettingsDrawer } from '../ui/settingsDrawer'

function makeTask(
  id: number,
  title: string,
  status: string,
  extra: Partial<TaskRecord> = {}
): TaskRecord {
  const originalName = `Tasks/(T-${id}) ${title}`
  return {
    entityType: 'task',
    uuid: `uuid-t-${id}`,
    originalName,
    lowerName: originalName.toLowerCase(),
    ticketId: `T-${id}`,
    numericId: id,
    title,
    status,
    project: null,
    priority: null,
    scheduled: null,
    due: null,
    parentTask: null,
    labels: [],
    rawBlock1Content: `status:: ${status}`,
    hasPropertiesBlock: true,
    ...extra,
  }
}

function makeProject(
  id: number,
  title: string,
  status: string,
  extra: Partial<ProjectRecord> = {}
): ProjectRecord {
  const originalName = `Projects/(P-${id}) ${title}`
  return {
    entityType: 'project',
    uuid: `uuid-p-${id}`,
    originalName,
    lowerName: originalName.toLowerCase(),
    ticketId: `P-${id}`,
    numericId: id,
    title,
    status,
    priority: null,
    startDate: null,
    targetDate: null,
    labels: [],
    rawBlock1Content: `status:: ${status}`,
    hasPropertiesBlock: true,
    ...extra,
  }
}

describe('status rename bulk updates, delete reassignment, and default flag', () => {
  afterEach(() => {
    closeActiveModal()
    closeActiveSettingsDrawer()
    delete (globalThis as { logseq?: unknown }).logseq
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  describe('EntityMutations.applyStatusMigrations', () => {
    it('bulk updates only Task pages when migrating task statuses, preserving other Block 1 & Block 2 content and never touching non-task pages or Projects', async () => {
      const store = new TaskManagerStore()
      store.updateSettings({ ...DEFAULT_SETTINGS })

      const pageBlocks = new Map<string, Array<{ uuid: string; content: string }>>([
        [
          'tasks/(t-1) alpha',
          [
            {
              uuid: 'blk-t1-1',
              content: 'status:: Complete\npriority:: High\ncustom-note:: Keep me',
            },
            { uuid: 'blk-t1-2', content: 'Body note mentioning Complete should remain untouched.' },
          ],
        ],
        [
          'tasks/(t-2) beta',
          [{ uuid: 'blk-t2-1', content: 'status:: Complete\nproject:: [[Projects/(P-1) Core]]' }],
        ],
        [
          'tasks/(t-3) gamma',
          [{ uuid: 'blk-t3-1', content: 'status:: TODO' }],
        ],
        [
          'projects/(p-1) core',
          [{ uuid: 'blk-p1-1', content: 'status:: Complete' }],
        ],
        [
          'journal-2026-11-27',
          [{ uuid: 'blk-j1-1', content: 'status:: Complete\nComplete non-task note' }],
        ],
      ])

      const updateBlockSpy = vi.fn(async (uuid: string, content: string) => {
        for (const blocks of pageBlocks.values()) {
          const hit = blocks.find((b) => b.uuid === uuid)
          if (hit) hit.content = content
        }
      })

      ;(globalThis as { logseq?: unknown }).logseq = {
        DB: {
          datascriptQuery: vi.fn(async () => []),
        },
        Editor: {
          getPage: vi.fn(async (name: string) => ({
            uuid: name.toLowerCase(),
            originalName: name,
            name: name.toLowerCase(),
          })),
          getPageBlocksTree: vi.fn(async (pageId: string) => {
            return pageBlocks.get(pageId.toLowerCase()) ?? []
          }),
          updateBlock: updateBlockSpy,
          prependBlockInPage: vi.fn(),
        },
      }

      store.upsertLocalEntity(makeTask(1, 'Alpha', 'Complete', { priority: 'High' }), false)
      store.upsertLocalEntity(
        makeTask(2, 'Beta', 'Complete', { project: 'Projects/(P-1) Core' }),
        false
      )
      store.upsertLocalEntity(makeTask(3, 'Gamma', 'TODO'), false)
      store.upsertLocalEntity(makeProject(1, 'Core', 'Complete'), false)

      const todoSync = new TodoSyncManager(store)
      const syncLinkedSpy = vi.spyOn(todoSync, 'syncLinkedTodosForTask').mockResolvedValue(undefined)
      const mutations = new EntityMutations(store, todoSync)

      const res = await mutations.applyStatusMigrations(
        'task',
        new Map([['complete', 'Done']]),
        { categoryChangedLower: new Set() }
      )

      expect(res).toEqual({ updatedCount: 2, failedPages: [] })
      expect(updateBlockSpy).toHaveBeenCalledTimes(2)
      expect(pageBlocks.get('tasks/(t-1) alpha')![0].content).toBe(
        'status:: Done\npriority:: High\ncustom-note:: Keep me'
      )
      expect(pageBlocks.get('tasks/(t-1) alpha')![1].content).toBe(
        'Body note mentioning Complete should remain untouched.'
      )
      expect(pageBlocks.get('tasks/(t-2) beta')![0].content).toBe(
        'status:: Done\nproject:: [[Projects/(P-1) Core]]'
      )
      // Gamma, Project P-1, and non-task Journal block were untouched
      expect(pageBlocks.get('tasks/(t-3) gamma')![0].content).toBe('status:: TODO')
      expect(pageBlocks.get('projects/(p-1) core')![0].content).toBe('status:: Complete')
      expect(pageBlocks.get('journal-2026-11-27')![0].content).toBe(
        'status:: Complete\nComplete non-task note'
      )
      expect(store.getTask('Tasks/(T-1) Alpha')?.status).toBe('Done')
      expect(store.getTask('Tasks/(T-2) Beta')?.status).toBe('Done')
      expect(store.getProject('Projects/(P-1) Core')?.status).toBe('Complete')
      expect(syncLinkedSpy).not.toHaveBeenCalled()
    })

    it('bulk updates only Project pages when migrating project statuses and handles A <-> B swaps without double-renaming', async () => {
      const store = new TaskManagerStore()
      store.updateSettings({ ...DEFAULT_SETTINGS })

      const pageBlocks = new Map<string, Array<{ uuid: string; content: string }>>([
        ['tasks/(t-1) t', [{ uuid: 'blk-t1', content: 'status:: In Progress' }]],
        ['tasks/(t-2) t2', [{ uuid: 'blk-t2', content: 'status:: In Review' }]],
        ['projects/(p-1) p', [{ uuid: 'blk-p1', content: 'status:: Active' }]],
      ])

      const updateBlockSpy = vi.fn(async (uuid: string, content: string) => {
        for (const blocks of pageBlocks.values()) {
          const hit = blocks.find((b) => b.uuid === uuid)
          if (hit) hit.content = content
        }
      })

      ;(globalThis as { logseq?: unknown }).logseq = {
        DB: { datascriptQuery: vi.fn(async () => []) },
        Editor: {
          getPage: vi.fn(async (name: string) => ({
            uuid: name.toLowerCase(),
            originalName: name,
            name: name.toLowerCase(),
          })),
          getPageBlocksTree: vi.fn(async (id: string) => pageBlocks.get(id.toLowerCase()) ?? []),
          updateBlock: updateBlockSpy,
          prependBlockInPage: vi.fn(),
        },
      }

      store.upsertLocalEntity(makeTask(1, 'T', 'In Progress'), false)
      store.upsertLocalEntity(makeTask(2, 'T2', 'In Review'), false)
      store.upsertLocalEntity(makeProject(1, 'P', 'Active'), false)

      const todoSync = new TodoSyncManager(store)
      const syncLinkedSpy = vi.spyOn(todoSync, 'syncLinkedTodosForTask').mockResolvedValue(undefined)
      const mutations = new EntityMutations(store, todoSync)

      // Swap In Progress <-> In Review for tasks
      const swapRes = await mutations.applyStatusMigrations(
        'task',
        new Map([
          ['in progress', 'In Review'],
          ['in review', 'In Progress'],
        ])
      )
      expect(swapRes).toEqual({ updatedCount: 2, failedPages: [] })
      expect(store.getTask('Tasks/(T-1) T')?.status).toBe('In Review')
      expect(store.getTask('Tasks/(T-2) T2')?.status).toBe('In Progress')
      expect(store.getProject('Projects/(P-1) P')?.status).toBe('Active')

      // Project status migration touches only Projects and calls syncLinkedTodosForTask only for category-changed tasks
      const projRes = await mutations.applyStatusMigrations(
        'project',
        new Map([['active', 'In Flight']])
      )
      expect(projRes).toEqual({ updatedCount: 1, failedPages: [] })
      expect(store.getProject('Projects/(P-1) P')?.status).toBe('In Flight')
      expect(store.getTask('Tasks/(T-1) T')?.status).toBe('In Review')

      // Category-changing task migration triggers syncLinkedTodosForTask
      const catRes = await mutations.applyStatusMigrations(
        'task',
        new Map([['in review', 'TODO']]),
        { categoryChangedLower: new Set(['in review']) }
      )
      expect(catRes.updatedCount).toBe(1)
      expect(syncLinkedSpy).toHaveBeenCalledTimes(1)
      expect(syncLinkedSpy).toHaveBeenCalledWith('Tasks/(T-1) T', 'unstarted')
    })

    it('records failedPages without aborting other entities when an update fails', async () => {
      const store = new TaskManagerStore()
      store.updateSettings({ ...DEFAULT_SETTINGS })

      ;(globalThis as { logseq?: unknown }).logseq = {
        DB: { datascriptQuery: vi.fn(async () => []) },
        Editor: {
          getPage: vi.fn(async (name: string) => ({
            uuid: name.toLowerCase(),
            originalName: name,
            name: name.toLowerCase(),
          })),
          getPageBlocksTree: vi.fn(async (id: string) => [
            { uuid: `blk-${id}`, content: 'status:: Complete' },
          ]),
          updateBlock: vi.fn(async (uuid: string) => {
            if (uuid.includes('t-1')) throw new Error('disk write failed')
          }),
          prependBlockInPage: vi.fn(),
        },
      }

      store.upsertLocalEntity(makeTask(1, 'FailOne', 'Complete'), false)
      store.upsertLocalEntity(makeTask(2, 'PassTwo', 'Complete'), false)

      const mutations = new EntityMutations(store, new TodoSyncManager(store))
      const consoleErr = vi.spyOn(console, 'error').mockImplementation(() => {})
      const res = await mutations.applyStatusMigrations('task', new Map([['complete', 'Done']]))
      consoleErr.mockRestore()

      expect(res.updatedCount).toBe(1)
      expect(res.failedPages).toEqual(['Tasks/(T-1) FailOne'])
      expect(store.getTask('Tasks/(T-1) FailOne')?.status).toBe('Complete')
      expect(store.getTask('Tasks/(T-2) PassTwo')?.status).toBe('Done')
    })
  })

  describe('settingsDrawer status workflows', () => {
    let store: TaskManagerStore
    let ctx: UiContext
    let applyStatusMigrationsSpy: ReturnType<typeof vi.fn>
    let showToastSpy: ReturnType<typeof vi.fn>

    beforeEach(() => {
      store = new TaskManagerStore()
      store.updateSettings({ ...DEFAULT_SETTINGS })
      store.updateGraphState(
        {
          savedViews: [
            {
              id: 'v-done',
              name: 'Completed Work',
              preset: 'closed',
              showSubtasks: true,
              filter: {
                ...createDefaultFilterState(DEFAULT_SETTINGS),
                statuses: ['Complete', 'Canceled'],
              },
            },
          ],
        },
        { persist: false }
      )
      store.upsertLocalEntity(makeTask(1, 'One', 'Complete'), false)
      store.upsertLocalEntity(makeTask(2, 'Two', 'Complete'), false)
      store.upsertLocalEntity(makeTask(3, 'Three', 'Canceled'), false)
      store.upsertLocalEntity(makeTask(4, 'Four', 'Canceled'), false)
      store.upsertLocalEntity(makeProject(1, 'Proj A', 'On Hold'), false)

      applyStatusMigrationsSpy = vi.fn(async () => ({ updatedCount: 1, failedPages: [] }))
      showToastSpy = vi.fn()

      ctx = {
        doc: document,
        store,
        mutations: {
          applyStatusMigrations: applyStatusMigrationsSpy,
          updateTaskFields: vi.fn(),
          updateProjectFields: vi.fn(),
        } as unknown as UiContext['mutations'],
        todoSync: {} as UiContext['todoSync'],
        openPage: vi.fn(),
        showToast: showToastSpy,
        copyToClipboard: vi.fn(),
        isRawPropsShownForPage: () => false,
        toggleRawPropsForPage: vi.fn(),
        openCreateTaskModal: vi.fn(),
        openCreateProjectModal: vi.fn(),
        openPromoteModalForBlock: vi.fn(),
        openPromoteModalForItem: vi.fn(),
        openConfirmDeleteTask: vi.fn(),
        openConfirmDeleteProject: vi.fn(),
        openLegacyDrawer: vi.fn(),
        openSettingsDrawer: vi.fn(),
        saveGraphState: (patch) => store.updateGraphState(patch, { persist: false }),
        openTicketConflictModal: vi.fn(),
      }
    })

    it('supports setting a Default status flag and persists it across Save', () => {
      openSettingsDrawer(ctx)
      const drawer = document.querySelector('[data-latm-mount="settings-drawer"]')!
      const inProgressRow = drawer.querySelector('[data-latm-status-row="In Progress"]')!
      const defaultBtn = inProgressRow.querySelector(
        '[data-latm-default-status-btn]'
      ) as HTMLButtonElement

      expect(defaultBtn.getAttribute('data-latm-is-default')).toBe('false')
      defaultBtn.click()

      const updatedRow = drawer.querySelector('[data-latm-status-row="In Progress"]')!
      const updatedBtn = updatedRow.querySelector(
        '[data-latm-default-status-btn]'
      ) as HTMLButtonElement
      expect(updatedBtn.getAttribute('data-latm-is-default')).toBe('true')

      const saveBtn = drawer.querySelector('[data-latm-save-settings="true"]') as HTMLButtonElement
      saveBtn.click()

      expect(getDefaultStatusName('task', store.settings)).toBe('In Progress')
      expect(
        store.settings.taskStatuses.filter((s) => s.isDefault === true).map((s) => s.name)
      ).toEqual(['In Progress'])
      expect(applyStatusMigrationsSpy).not.toHaveBeenCalled()
    })

    it('shows live migration preview when renaming a status, triggers bulk migration on Save, and rewrites savedViews', async () => {
      openSettingsDrawer(ctx)
      const drawer = document.querySelector('[data-latm-mount="settings-drawer"]')!
      const completeRow = drawer.querySelector('[data-latm-status-row="Complete"]')!
      const input = completeRow.querySelector('input[type="text"]') as HTMLInputElement

      input.value = 'Done'
      input.dispatchEvent(new Event('input'))

      const banner = drawer.querySelector('[data-latm-migration-summary="true"]') as HTMLElement
      expect(banner.style.display).toBe('block')
      expect(banner.textContent).toContain('Task "Complete" -> "Done" (2 tasks)')

      const saveBtn = drawer.querySelector('[data-latm-save-settings="true"]') as HTMLButtonElement
      saveBtn.click()

      await vi.waitFor(() => {
        expect(applyStatusMigrationsSpy).toHaveBeenCalledTimes(1)
      })
      const [entityType, statusMap] = applyStatusMigrationsSpy.mock.calls[0]
      expect(entityType).toBe('task')
      expect((statusMap as Map<string, string>).get('complete')).toBe('Done')
      expect(store.settings.savedViews[0].filter.statuses).toEqual(['Done', 'Canceled'])
    })

    it('deletes unused status immediately without modal, and prompts reassignment dialog for in-use Task and Project statuses', async () => {
      openSettingsDrawer(ctx)
      const drawer = document.querySelector('[data-latm-mount="settings-drawer"]')!

      // 1. Delete "Duplicate" (0 tasks) -> no modal
      const dupRow = drawer.querySelector('[data-latm-status-row="Duplicate"]')!
      ;(dupRow.querySelector('[data-latm-delete-status]') as HTMLButtonElement).click()
      expect(document.querySelector('[data-latm-mount="modal"]')).toBeNull()
      expect(drawer.querySelector('[data-latm-status-row="Duplicate"]')).toBeNull()

      // 2. Delete "Canceled" (2 tasks) -> opens reassignment modal pre-selected to Default (TODO)
      const canceledRow = drawer.querySelector('[data-latm-status-row="Canceled"]')!
      ;(canceledRow.querySelector('[data-latm-delete-status]') as HTMLButtonElement).click()

      const modal1 = document.querySelector('[data-latm-mount="modal"]')!
      expect(modal1).toBeTruthy()
      expect(modal1.textContent).toContain('2 tasks are currently marked "Canceled"')
      const sel1 = modal1.querySelector('[data-latm-reassign-status-select="true"]') as HTMLSelectElement
      expect(sel1.value).toBe('TODO')

      // Escape closes ONLY the modal, leaving the settings drawer open and Canceled intact
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      expect(document.querySelector('[data-latm-mount="modal"]')).toBeNull()
      expect(document.querySelector('[data-latm-mount="settings-drawer"]')).toBeTruthy()
      expect(drawer.querySelector('[data-latm-status-row="Canceled"]')).toBeTruthy()

      // Re-open delete dialog for Canceled and reassign to "Complete" (Option 2)
      const canceledRowAgain = drawer.querySelector('[data-latm-status-row="Canceled"]')!
      ;(canceledRowAgain.querySelector('[data-latm-delete-status]') as HTMLButtonElement).click()
      const modal2 = document.querySelector('[data-latm-mount="modal"]')!
      const sel2 = modal2.querySelector('[data-latm-reassign-status-select="true"]') as HTMLSelectElement
      sel2.value = 'Complete'
      ;(modal2.querySelector('[data-latm-confirm-delete-status="true"]') as HTMLButtonElement).click()

      expect(drawer.querySelector('[data-latm-status-row="Canceled"]')).toBeNull()

      // 3. Chained deletion: now delete "Complete" -> count is 4 (2 Complete + 2 reassigned from Canceled)
      const completeRow = drawer.querySelector('[data-latm-status-row="Complete"]')!
      ;(completeRow.querySelector('[data-latm-delete-status]') as HTMLButtonElement).click()
      const modal3 = document.querySelector('[data-latm-mount="modal"]')!
      expect(modal3.textContent).toContain('4 tasks are currently marked "Complete"')
      expect(modal3.textContent).toContain('including previously reassigned tasks')
      ;(modal3.querySelector('[data-latm-confirm-delete-status="true"]') as HTMLButtonElement).click()

      // 4. Switch to Project tab and delete "On Hold" (1 project) -> uses Default ("Active")
      ;(drawer.querySelector('[data-latm-settings-tab="project"]') as HTMLButtonElement).click()
      const onHoldRow = drawer.querySelector('[data-latm-status-row="On Hold"]')!
      ;(onHoldRow.querySelector('[data-latm-delete-status]') as HTMLButtonElement).click()
      const modal4 = document.querySelector('[data-latm-mount="modal"]')!
      expect(modal4.textContent).toContain('1 project is currently marked "On Hold"')
      const sel4 = modal4.querySelector('[data-latm-reassign-status-select="true"]') as HTMLSelectElement
      expect(sel4.value).toBe('Planned')
      ;(modal4.querySelector('[data-latm-confirm-delete-status="true"]') as HTMLButtonElement).click()

      // Save -> triggers both task and project bulk migrations
      const saveBtn = drawer.querySelector('[data-latm-save-settings="true"]') as HTMLButtonElement
      saveBtn.click()

      await vi.waitFor(() => {
        expect(applyStatusMigrationsSpy).toHaveBeenCalledTimes(2)
      })

      const taskCall = applyStatusMigrationsSpy.mock.calls.find((c) => c[0] === 'task')!
      const taskMap = taskCall[1] as Map<string, string>
      expect(taskMap.get('canceled')).toBe('TODO')
      expect(taskMap.get('complete')).toBe('TODO')

      const projCall = applyStatusMigrationsSpy.mock.calls.find((c) => c[0] === 'project')!
      const projMap = projCall[1] as Map<string, string>
      expect(projMap.get('on hold')).toBe('Planned')
    })
  })
})
