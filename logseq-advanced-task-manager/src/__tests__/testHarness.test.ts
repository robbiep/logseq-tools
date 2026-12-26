// Self-tests for the shared test harness in `./helpers/` plus regression coverage for the
// production paths that now call store/mutation methods directly (no `typeof` guards).
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EntityMutations } from '../data/mutations'
import { TaskManagerStore } from '../data/store'
import { TodoSyncManager } from '../data/todoSync'
import { DEFAULT_SETTINGS } from '../model/workflows'
import { openCreateTaskModal } from '../ui/createTaskDialog'
import { closeActiveModal } from '../ui/modals'
import { persistGraphStatePatch } from '../ui/sortUi'
import { closeActiveSettingsDrawer, openSettingsDrawer } from '../ui/settingsDrawer'
import { renderTasksHub, type TasksHubState } from '../ui/tasksHub'
import { createDefaultFilterState, createDefaultProjectFilterState } from '../model/query'
import { cleanUpComments, createCommentsEnv, createDbChanges } from './helpers/commentHarness'
import {
  createMockMutations,
  createMockStore,
  createMockTodoSync,
  createMockUiContext,
  createProjectRecord,
  createTaskRecord,
} from './helpers/factories'
import { createFakeLogseq, installFakeLogseq } from './helpers/logseqFake'

let restoreLogseq: (() => void) | null = null

afterEach(() => {
  closeActiveModal()
  closeActiveSettingsDrawer()
  restoreLogseq?.()
  restoreLogseq = null
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('createFakeLogseq', () => {
  it('models pages and nested block trees with case-insensitive page lookup', async () => {
    const fake = createFakeLogseq({
      pages: [
        {
          name: 'Tasks/(T-1) Alpha',
          properties: { status: 'Todo' },
          blocks: [
            'status:: Todo',
            { content: 'Parent', uuid: 'b-parent', children: ['Child A', { content: 'Child B' }] },
          ],
        },
      ],
    })

    const page = await fake.Editor.getPage('tasks/(t-1) alpha')
    expect(page).toMatchObject({
      originalName: 'Tasks/(T-1) Alpha',
      name: 'tasks/(t-1) alpha',
      properties: { status: 'Todo' },
    })
    expect(await fake.Editor.getPage(page!.uuid)).toMatchObject({ originalName: 'Tasks/(T-1) Alpha' })

    const tree = (await fake.Editor.getPageBlocksTree('Tasks/(T-1) Alpha'))!
    expect(tree.map((b) => b.content)).toEqual(['status:: Todo', 'Parent'])
    expect(tree[0]['preBlock?']).toBe(true)
    expect((tree[1].children as Array<{ content: string }>).map((c) => c.content)).toEqual([
      'Child A',
      'Child B',
    ])

    // getBlock without includeChildren returns uuid tuples, like Logseq.
    const shallow = await fake.Editor.getBlock('b-parent')
    expect(shallow?.children?.[0]).toEqual(['uuid', expect.any(String)])
    const deep = await fake.Editor.getBlock('b-parent', { includeChildren: true })
    expect((deep?.children as Array<{ content: string }>)[1].content).toBe('Child B')

    // Returned entities are snapshots, not live references.
    tree[0].content = 'mutated'
    expect(fake.inspect.contents('Tasks/(T-1) Alpha')[0]).toBe('status:: Todo')
  })

  it('supports create/rename/delete pages and block insert, batch insert, move, update, and remove', async () => {
    const fake = createFakeLogseq()
    const created = await fake.Editor.createPage('Notes', {}, { createFirstBlock: true })
    expect(fake.inspect.contents('Notes')).toEqual([''])
    expect(await fake.Editor.createPage('notes')).toEqual(created)

    const withProps = await fake.Editor.createPage('Props', { status: 'Todo' })
    expect(withProps?.properties).toEqual({ status: 'Todo' })
    expect(fake.inspect.contents('Props')).toEqual(['status:: Todo'])

    const first = fake.inspect.blocks('Notes')[0]
    await fake.Editor.updateBlock(first.uuid, 'one')
    const two = await fake.Editor.appendBlockInPage('Notes', 'two')
    await fake.Editor.prependBlockInPage('Notes', 'zero')
    await fake.Editor.insertBlock(first.uuid, 'one-and-a-half', { sibling: true })
    await fake.Editor.insertBlock(first.uuid, 'child of one', { sibling: false })
    expect(fake.inspect.contents('Notes')).toEqual(['zero', 'one', 'one-and-a-half', 'two'])
    expect(fake.inspect.block(first.uuid)?.children).toEqual([
      expect.objectContaining({ content: 'child of one' }),
    ])

    const batch = await fake.Editor.insertBatchBlock(
      two!.uuid,
      [{ content: 'b1', children: [{ content: 'b1.1' }] }, { content: 'b2' }],
      { sibling: true }
    )
    expect(batch?.map((b) => b.content)).toEqual(['b1', 'b2'])
    expect(fake.inspect.contents('Notes')).toEqual(['zero', 'one', 'one-and-a-half', 'two', 'b1', 'b2'])

    await fake.Editor.moveBlock(two!.uuid, first.uuid, { before: true })
    expect(fake.inspect.contents('Notes')).toEqual(['zero', 'two', 'one', 'one-and-a-half', 'b1', 'b2'])
    await fake.Editor.moveBlock(two!.uuid, first.uuid, { children: true })
    expect(fake.inspect.block(first.uuid)?.children?.map((c) => (c as { content: string }).content)).toEqual([
      'child of one',
      'two',
    ])

    await fake.Editor.removeBlock(first.uuid)
    expect(fake.inspect.contents('Notes')).toEqual(['zero', 'one-and-a-half', 'b1', 'b2'])
    expect(fake.inspect.block(two!.uuid)).toBeNull()

    await fake.Editor.renamePage('Notes', 'Renamed Notes')
    expect(fake.inspect.page('Notes')).toBeNull()
    expect(fake.inspect.contents('Renamed Notes')).toHaveLength(4)
    await expect(fake.Editor.renamePage('Renamed Notes', 'Props')).rejects.toThrow('already exists')

    await fake.Editor.deletePage('Renamed Notes')
    expect(fake.inspect.pageNames()).toEqual(['Props'])
    expect((await fake.Editor.getAllPages()).map((p) => p.originalName)).toEqual(['Props'])
    await expect(fake.Editor.updateBlock('missing', 'x')).rejects.toThrow('not found')
  })

  it('tracks editing, current page, graph, settings, and change listeners', async () => {
    const fake = createFakeLogseq({
      pages: [{ name: 'Tasks' }],
      editingBlockUuid: 'blk-1',
      settings: { enableLinkedTodoSync: true },
    })
    expect(fake.Editor.checkEditing()).toBe('blk-1')
    await fake.Editor.exitEditingMode()
    expect(fake.Editor.checkEditing()).toBe(false)

    expect(await fake.Editor.getCurrentPage()).toBeNull()
    fake.App.pushState('page', { name: 'Tasks' })
    expect((await fake.Editor.getCurrentPage())?.originalName).toBe('Tasks')

    expect(await fake.App.getCurrentGraph()).toMatchObject({ name: 'fake-graph' })
    expect(await fake.App.getUserConfigs()).toMatchObject({ preferredDateFormat: 'MMM do, yyyy' })

    const graphCb = vi.fn()
    const offGraph = fake.App.onCurrentGraphChanged(graphCb)
    fake.emitCurrentGraphChanged({ name: 'other', url: 'logseq_local_/other', path: '/other' })
    expect(graphCb).toHaveBeenCalledWith({ graph: expect.objectContaining({ name: 'other' }) })
    offGraph()

    const dbCb = vi.fn()
    const offDb = fake.DB.onChanged(dbCb)
    fake.emitDbChanged({ txData: [1] })
    expect(dbCb).toHaveBeenCalledWith({ blocks: [], txData: [1] })
    offDb()
    fake.emitDbChanged()
    expect(dbCb).toHaveBeenCalledTimes(1)

    fake.updateSettings({ defaultHubGroupBy: 'project' })
    expect(fake.settings).toEqual({ enableLinkedTodoSync: true, defaultHubGroupBy: 'project' })
    expect(await fake.DB.datascriptQuery('[:find ?b]')).toEqual([])
    expect(await fake.UI.showMsg('hi')).toBe('fake-msg')
  })

  it('installs as globalThis.logseq and restores the previous value', () => {
    const g = globalThis as { logseq?: unknown }
    expect('logseq' in g).toBe(false)
    const fake = createFakeLogseq()
    const restore = installFakeLogseq(fake)
    expect(g.logseq).toBe(fake)
    const inner = createFakeLogseq()
    const restoreInner = installFakeLogseq(inner)
    expect(g.logseq).toBe(inner)
    restoreInner()
    expect(g.logseq).toBe(fake)
    restore()
    expect('logseq' in g).toBe(false)
  })

  it('drives real EntityMutations.createTask end to end, writing Block 1 but no label colors (B2.6)', async () => {
    const fake = createFakeLogseq()
    restoreLogseq = installFakeLogseq(fake)
    const store = createMockStore()
    const mutations = new EntityMutations(store, new TodoSyncManager(store))

    const { task } = await mutations.createTask({ title: 'Alpha', labels: ['ux'] })

    expect(task.originalName).toBe('Tasks/(T-1) Alpha')
    const [block1] = fake.inspect.contents('Tasks/(T-1) Alpha')
    expect(block1).toContain('status:: ')
    expect(block1).toContain('labels:: ux')
    expect(block1.split('\n').at(-1)).toMatch(/^<!-- latm: /)
    // Colors are derived from the label name until picked by the user: nothing is persisted.
    for (const [patch] of vi.mocked(store.updateGraphState).mock.calls) {
      expect(patch).not.toHaveProperty('labelColors')
    }
    expect(store.settings.labelColors.ux).toBeUndefined()
  })
})

describe('test factories', () => {
  it('builds records with derived page names and ticket IDs', () => {
    const task = createTaskRecord({ numericId: 7, title: 'Ship it', labels: ['x'] })
    expect(task).toMatchObject({
      originalName: 'Tasks/(T-7) Ship it',
      lowerName: 'tasks/(t-7) ship it',
      ticketId: 'T-7',
      labels: ['x'],
    })
    const project = createProjectRecord({ numericId: 3, title: 'Core' })
    expect(project).toMatchObject({ originalName: 'Projects/(P-3) Core', ticketId: 'P-3' })
  })

  it('seeds a real, spied TaskManagerStore without Logseq I/O', async () => {
    const savedView = {
      id: 'v1',
      name: 'Mine',
      preset: 'all' as const,
      viewMode: 'list' as const,
      showSubtasks: true,
      showClosedSubtasks: false,
      filter: createDefaultFilterState(DEFAULT_SETTINGS),
    }
    const store = createMockStore({
      tasks: [createTaskRecord({ numericId: 1, title: 'A', labels: ['ux'] })],
      projects: [createProjectRecord({ numericId: 2, title: 'P' })],
      settings: { hideRawPropertiesOnEntityPages: true, savedViews: [savedView] },
      version: 4,
      statusHistory: { 'T-1': [{ at: 'Nov 1st, 2026 09:00', from: null, to: 'Todo' }] },
    })

    expect(store).toBeInstanceOf(TaskManagerStore)
    expect(store.version).toBe(4)
    expect(store.settings.hideRawPropertiesOnEntityPages).toBe(true)
    expect(store.settings.savedViews.map((v) => v.id)).toEqual(['v1'])
    expect(store.hasLoadedGraphStateFromPage).toBe(true)
    expect(store.allLabels.has('ux')).toBe(true)
    const seeded = store.getTask('tasks/(t-1) a')
    expect(seeded?.title).toBe('A')
    expect(seeded?.statusHistory).toHaveLength(1)
    expect(store.getTask).toHaveBeenCalledTimes(1)

    // updateGraphState applies in memory but never persists without a Logseq host.
    store.updateGraphState({ labelColors: { ux: '#fff' } })
    expect(store.settings.labelColors).toEqual({ ux: '#fff' })
    await expect(store.refreshPages(['x'])).resolves.toBeUndefined()
    await expect(store.hydrate()).resolves.toMatchObject({ ok: true, taskCount: 1 })

    const overridden = createMockStore({}, { getDuplicateTicketConflicts: () => [] })
    expect(overridden.getDuplicateTicketConflicts()).toEqual([])
    expect(overridden.getDuplicateTicketConflicts).toHaveBeenCalled()
  })

  it('stubs mutations and todo sync with inert, correctly shaped results', async () => {
    const store = createMockStore({ tasks: [createTaskRecord({ numericId: 4 })] })
    const mutations = createMockMutations({}, { store })
    expect(mutations).toBeInstanceOf(EntityMutations)

    const { task } = await mutations.createTask({ title: ' New ', labels: ['a'] })
    expect(task).toMatchObject({ originalName: 'Tasks/(T-5) New', labels: ['a'] })
    expect(store.getTask(task.originalName)).toBeNull()

    await expect(mutations.renameEntity('Tasks/(T-4) Task 4', 'Better')).resolves.toEqual({
      newPageName: 'Tasks/(T-4) Better',
      titleChanged: false,
      renamed: true,
    })
    await expect(
      mutations.applyStatusMigrations('task', new Map([['todo', 'Done']]))
    ).resolves.toEqual({ updatedCount: 0, failedPages: [] })
    await expect(mutations.updateTaskFields('Tasks/(T-4) Task 4', { status: 'Done' })).resolves.toBeUndefined()
    expect(store.getTask('Tasks/(T-4) Task 4')?.status).not.toBe('Done')

    const todoSync = createMockTodoSync({}, store)
    expect(todoSync).toBeInstanceOf(TodoSyncManager)
    await expect(todoSync.queryLegacyTodos()).resolves.toEqual([])
  })

  it('builds a complete UiContext sharing one store across todoSync and mutations', () => {
    const ctx = createMockUiContext()
    expect(ctx.doc).toBe(document)
    expect(ctx.saveGraphState).toBeUndefined()
    ctx.openPage('Tasks')
    expect(ctx.openPage).toHaveBeenCalledWith('Tasks')
    expect(ctx.isRawPropsShownForPage('x')).toBe(false)

    const store = createMockStore()
    const showToast = vi.fn()
    const custom = createMockUiContext({ store, showToast })
    expect(custom.store).toBe(store)
    expect(custom.showToast).toBe(showToast)
  })
})

describe('direct store/mutation calls (former mock-tolerance guards)', () => {
  it('persistGraphStatePatch prefers ctx.saveGraphState, else calls store.updateGraphState', () => {
    const ctx = createMockUiContext()
    persistGraphStatePatch(ctx, { labelColors: { a: '#000' } }, { notify: false })
    expect(ctx.store.updateGraphState).toHaveBeenCalledWith(
      { labelColors: { a: '#000' } },
      { notify: false }
    )

    const saveGraphState = vi.fn()
    const withSaver = createMockUiContext({ saveGraphState })
    persistGraphStatePatch(withSaver, { labelColors: {} })
    expect(saveGraphState).toHaveBeenCalledWith({ labelColors: {} }, undefined)
    expect(withSaver.store.updateGraphState).not.toHaveBeenCalled()
  })

  it('tasks hub always asks the store for duplicate ticket conflicts', () => {
    const ctx = createMockUiContext({
      store: createMockStore({ tasks: [createTaskRecord({ numericId: 1, title: 'A' })] }),
    })
    const state: TasksHubState = {
      activePane: 'tasks',
      preset: 'active',
      activeViewId: null,
      activeProjectViewId: null,
      searchExpanded: false,
      viewsScrollLeft: 0,
      projectPreset: 'active',
      projectViewMode: 'table',
      projectFilter: createDefaultProjectFilterState(),
      showCompletedProjects: false,
      showSubtasks: true,
      filter: createDefaultFilterState(DEFAULT_SETTINGS),
      legacySearch: '',
      legacyMarkerFilter: null,
      legacyItems: null,
      legacyLoading: false,
      collapsedGroups: new Set(),
      expandedSubtasks: new Set(),
      legacyCount: 0,
    }
    renderTasksHub(document.createElement('div'), ctx, state)
    expect(ctx.store.getDuplicateTicketConflicts).toHaveBeenCalled()
  })

  it('create-task modal resolves the default project through store.getProject', () => {
    const project = createProjectRecord({ numericId: 1, title: 'Core' })
    const ctx = createMockUiContext({ store: createMockStore({ projects: [project] }) })
    openCreateTaskModal(ctx, { project: project.originalName })
    expect(ctx.store.getProject).toHaveBeenCalledWith(project.originalName)
  })

  it('settings drawer save writes graph state via the store and migrates via applyStatusMigrations', async () => {
    const store = createMockStore({
      tasks: [createTaskRecord({ numericId: 1, status: 'Complete' })],
    })
    const applyStatusMigrations = vi.fn(async () => ({ updatedCount: 1, failedPages: [] }))
    const ctx = createMockUiContext({
      store,
      mutations: createMockMutations({ applyStatusMigrations }, { store }),
    })

    openSettingsDrawer(ctx)
    const drawer = document.querySelector('[data-latm-mount="settings-drawer"]')!
    const row = drawer.querySelector('[data-latm-status-row="Complete"]')!
    const nameInput = row.querySelector('input[type="text"]') as HTMLInputElement
    nameInput.value = 'Shipped'
    nameInput.dispatchEvent(new Event('input'))
    ;(drawer.querySelector('[data-latm-save-settings="true"]') as HTMLButtonElement).click()

    expect(store.updateGraphState).toHaveBeenCalledWith(
      expect.objectContaining({ taskStatuses: expect.any(Array) })
    )
    await vi.waitFor(() =>
      expect(applyStatusMigrations).toHaveBeenCalledWith(
        'task',
        expect.any(Map),
        { categoryChangedLower: expect.any(Set) }
      )
    )
    expect((applyStatusMigrations.mock.calls[0] as unknown[])[1]).toEqual(new Map([['complete', 'Shipped']]))
  })
})

describe('createDbChanges', () => {
  it('fails the test in cleanUpComments when a stage failed, once everything is cleaned up', async () => {
    const name = 'Tasks/(T-1) Alpha'
    const env = await createCommentsEnv({ pages: [{ name, blocks: ['status:: Todo', { uuid: 'note', content: 'Note' }] }] })
    const changes = createDbChanges(env)
    vi.spyOn(env.store, 'refreshPages').mockRejectedValue(new Error('boom'))
    changes.enqueue([env.fake.inspect.block('note')!])
    await changes.flush()
    expect(cleanUpComments).toThrow('refresh-pages: Error: boom')
    expect('logseq' in globalThis).toBe(false)
    // Reported once, not in the next test too.
    expect(cleanUpComments).not.toThrow()
  })
})
