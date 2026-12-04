// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { EntityMutations } from '../data/mutations'
import { TaskManagerStore } from '../data/store'
import { TodoSyncManager } from '../data/todoSync'
import { PageViewsManager } from '../host/pageViews'
import { createDefaultFilterState, createDefaultProjectFilterState } from '../model/query'
import type { ProjectRecord, TaskRecord } from '../model/types'
import { DEFAULT_SETTINGS, getDefaultStatusName } from '../model/workflows'
import type { UiContext } from '../ui/context'
import { closeActiveModal } from '../ui/modals'
import { closeActiveSettingsDrawer, openSettingsDrawer } from '../ui/settingsDrawer'
import {
  createMockMutations,
  createMockUiContext,
  createProjectRecord,
  createTaskRecord,
} from './helpers/factories'
import { createFakeLogseq, installFakeLogseq } from './helpers/logseqFake'

function makeTask(
  id: number,
  title: string,
  status: string,
  extra: Partial<TaskRecord> = {}
): TaskRecord {
  return createTaskRecord({
    uuid: `uuid-t-${id}`,
    numericId: id,
    title,
    status,
    rawBlock1Content: `status:: ${status}`,
    ...extra,
  })
}

function makeProject(
  id: number,
  title: string,
  status: string,
  extra: Partial<ProjectRecord> = {}
): ProjectRecord {
  return createProjectRecord({
    uuid: `uuid-p-${id}`,
    numericId: id,
    title,
    status,
    rawBlock1Content: `status:: ${status}`,
    ...extra,
  })
}

describe('status rename bulk updates, delete reassignment, and default flag', () => {
  let restoreLogseq: (() => void) | null = null

  afterEach(() => {
    closeActiveModal()
    closeActiveSettingsDrawer()
    restoreLogseq?.()
    restoreLogseq = null
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  describe('EntityMutations.applyStatusMigrations', () => {
    it('bulk updates only Task pages when migrating task statuses, preserving other Block 1 & Block 2 content and never touching non-task pages or Projects', async () => {
      const store = new TaskManagerStore()
      store.updateSettings({ ...DEFAULT_SETTINGS })

      const fake = createFakeLogseq({
        pages: [
          {
            name: 'Tasks/(T-1) Alpha', uuid: 'uuid-t-1',
            blocks: [
              'status:: Complete\npriority:: High\ncustom-note:: Keep me',
              'Body note mentioning Complete should remain untouched.',
            ],
          },
          {
            name: 'Tasks/(T-2) Beta', uuid: 'uuid-t-2',
            blocks: ['status:: Complete\nproject:: [[Projects/(P-1) Core]]'],
          },
          { name: 'Tasks/(T-3) Gamma', uuid: 'uuid-t-3', blocks: ['status:: TODO'] },
          { name: 'Projects/(P-1) Core', uuid: 'uuid-p-1', blocks: ['status:: Complete'] },
          { name: 'journal-2026-11-27', blocks: ['status:: Complete\nComplete non-task note'] },
        ],
      })
      restoreLogseq = installFakeLogseq(fake)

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
      expect(fake.Editor.updateBlock).toHaveBeenCalledTimes(2)
      expect(fake.inspect.contents('Tasks/(T-1) Alpha')).toEqual([
        'status:: Done\npriority:: High\ncustom-note:: Keep me',
        'Body note mentioning Complete should remain untouched.',
      ])
      expect(fake.inspect.contents('Tasks/(T-2) Beta')).toEqual([
        'status:: Done\nproject:: [[Projects/(P-1) Core]]',
      ])
      // Gamma, Project P-1, and non-task Journal block were untouched
      expect(fake.inspect.contents('Tasks/(T-3) Gamma')).toEqual(['status:: TODO'])
      expect(fake.inspect.contents('Projects/(P-1) Core')).toEqual(['status:: Complete'])
      expect(fake.inspect.contents('journal-2026-11-27')).toEqual([
        'status:: Complete\nComplete non-task note',
      ])
      expect(store.getTask('Tasks/(T-1) Alpha')?.status).toBe('Done')
      expect(store.getTask('Tasks/(T-2) Beta')?.status).toBe('Done')
      expect(store.getProject('Projects/(P-1) Core')?.status).toBe('Complete')
      expect(syncLinkedSpy).not.toHaveBeenCalled()
    })

    it('bulk updates only Project pages when migrating project statuses and handles A <-> B swaps without double-renaming', async () => {
      const store = new TaskManagerStore()
      store.updateSettings({ ...DEFAULT_SETTINGS })

      restoreLogseq = installFakeLogseq(
        createFakeLogseq({
          pages: [
            { name: 'Tasks/(T-1) T', uuid: 'uuid-t-1', blocks: ['status:: In Progress'] },
            { name: 'Tasks/(T-2) T2', uuid: 'uuid-t-2', blocks: ['status:: In Review'] },
            { name: 'Projects/(P-1) P', uuid: 'uuid-p-1', blocks: ['status:: Active'] },
          ],
        })
      )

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

      const fake = createFakeLogseq({
        pages: [
          {
            name: 'Tasks/(T-1) FailOne', uuid: 'uuid-t-1',
            blocks: [{ uuid: 'blk-t-1', content: 'status:: Complete' }],
          },
          {
            name: 'Tasks/(T-2) PassTwo', uuid: 'uuid-t-2',
            blocks: [{ uuid: 'blk-t-2', content: 'status:: Complete' }],
          },
        ],
      })
      const realUpdateBlock = fake.Editor.updateBlock.getMockImplementation()!
      fake.Editor.updateBlock.mockImplementation(async (ref, content, opts) => {
        if (ref === 'blk-t-1') throw new Error('disk write failed')
        return realUpdateBlock(ref, content, opts)
      })
      restoreLogseq = installFakeLogseq(fake)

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
    let applyStatusMigrationsSpy: Mock<UiContext['mutations']['applyStatusMigrations']>
    let showToastSpy: Mock<UiContext['showToast']>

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
              viewMode: 'list' as const,
              showSubtasks: true,
              showClosedSubtasks: false,
              manualOrder: [],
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

      ctx = createMockUiContext({
        store,
        mutations: createMockMutations(
          { applyStatusMigrations: applyStatusMigrationsSpy },
          { store }
        ),
        showToast: showToastSpy,
        saveGraphState: (patch) => store.updateGraphState(patch, { persist: false }),
      })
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

    it('rewrites persisted and live Hub status filters so a later view change cannot restore old names', async () => {
      store.updateGraphState(
        {
          hubViewState: {
            activePane: 'tasks',
            tasks: {
              preset: 'closed',
              activeViewId: null,
              viewMode: 'list',
              showSubtasks: true,
              showClosedSubtasks: false,
              filter: {
                ...createDefaultFilterState(DEFAULT_SETTINGS),
                statuses: ['Complete', 'Canceled'],
              },
            },
            projects: {
              preset: 'active',
              activeViewId: null,
              viewMode: 'table',
              filter: { ...createDefaultProjectFilterState(), statuses: ['Complete'] },
            },
          },
        },
        { persist: false }
      )
      const pageViews = new PageViewsManager(ctx)
      ctx.rewriteLiveHubStatusFilters = (taskChanges, projectChanges) =>
        pageViews.rewriteHubStatusFilters(taskChanges, projectChanges)

      openSettingsDrawer(ctx)
      const drawer = document.querySelector('[data-latm-mount="settings-drawer"]')!
      const input = drawer
        .querySelector('[data-latm-status-row="Complete"]')!
        .querySelector('input[type="text"]') as HTMLInputElement
      input.value = 'Done'
      input.dispatchEvent(new Event('input'))
      ;(drawer.querySelector('[data-latm-save-settings="true"]') as HTMLButtonElement).click()

      expect(store.settings.hubViewState?.tasks.filter.statuses).toEqual(['Done', 'Canceled'])
      // The first row named "Complete" is the Task one; Project statuses are unchanged.
      expect(store.settings.hubViewState?.projects.filter.statuses).toEqual(['Complete'])

      // Persists the live Hub state over hubViewState.
      pageViews.setHubPane('projects')
      expect(store.settings.hubViewState?.activePane).toBe('projects')
      expect(store.settings.hubViewState?.tasks.filter.statuses).toEqual(['Done', 'Canceled'])
      pageViews.destroy()
      await vi.waitFor(() => expect(showToastSpy).toHaveBeenCalled())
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
