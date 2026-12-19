// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { UiContext } from '../ui/context'
import { renderProjectHeader, type ProjectViewState } from '../ui/projectHeader'
import { renderTaskHeader } from '../ui/taskHeader'
import { deferRenderWhileTitleEditing, findOpenTitleEdit } from '../ui/titleEditGuard'
import {
  createMockMutations,
  createMockStore,
  createMockUiContext,
  createProjectRecord,
  createTaskRecord,
} from './helpers/factories'

/** Header title edits ending without a re-render, and the Project tasks toggle (T-03). */
describe('Task/Project header title edit (T-03)', () => {
  const notRenamed = vi.fn(async () => ({ renamed: false, titleChanged: false, newPageName: '' }))

  afterEach(() => {
    document.body.innerHTML = ''
    notRenamed.mockClear()
  })

  const projectState = (): ProjectViewState => ({
    search: '',
    groupBy: 'status',
    sortBy: 'custom',
    sortDir: 'asc',
    showCompleted: false,
    collapsedGroups: new Set(),
    expandedSubtasks: new Set(),
  })

  const ctxWith = (renameEntity: UiContext['mutations']['renameEntity']): UiContext => {
    const store = createMockStore()
    return createMockUiContext({
      store,
      mutations: createMockMutations({ renameEntity }, { store }),
    })
  }

  const openTitleEdit = (container: HTMLElement): HTMLInputElement => {
    ;(container.querySelector('.latm-entity-title') as HTMLElement).click()
    const input = container.querySelector('input.latm-entity-title-input') as HTMLInputElement
    expect(input).not.toBeNull()
    return input
  }

  it('shows the Task title again when the rename reports { renamed: false }', async () => {
    const ctx = ctxWith(notRenamed)
    const container = document.createElement('div')
    document.body.appendChild(container)
    renderTaskHeader(container, ctx, createTaskRecord({ numericId: 5, title: 'Original' }), {
      expandedSubtasks: new Set(),
    })

    const input = openTitleEdit(container)
    input.value = 'Renamed'
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))

    await vi.waitFor(() => expect(notRenamed).toHaveBeenCalled())
    await vi.waitFor(() => expect(input.isConnected).toBe(false))
    expect(container.querySelector('.latm-entity-title')?.textContent).toContain('Original')
  })

  it('shows the Project title again when the rename reports { renamed: false }', async () => {
    const ctx = ctxWith(notRenamed)
    const container = document.createElement('div')
    document.body.appendChild(container)
    renderProjectHeader(
      container,
      ctx,
      createProjectRecord({ numericId: 5, title: 'Original' }),
      projectState()
    )

    const input = openTitleEdit(container)
    input.value = 'Renamed'
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))

    await vi.waitFor(() => expect(notRenamed).toHaveBeenCalled())
    await vi.waitFor(() => expect(input.isConnected).toBe(false))
    expect(container.querySelector('.latm-entity-title')?.textContent).toContain('Original')
  })

  it('the Project tasks toggle ends an open title edit, so its deferred renders still run', () => {
    const ctx = ctxWith(notRenamed)
    const container = document.createElement('div')
    document.body.appendChild(container)
    renderProjectHeader(
      container,
      ctx,
      createProjectRecord({ numericId: 5, title: 'Original' }),
      projectState()
    )
    const input = openTitleEdit(container)
    input.focus()
    const deferred = vi.fn()
    expect(deferRenderWhileTitleEditing(container, deferred)).toBe(true)

    ;(container.querySelector('[data-latm-tasks-toggle="project"]') as HTMLElement).click()

    expect(deferred).toHaveBeenCalledTimes(1)
    expect(findOpenTitleEdit(container)).toBeNull()
    expect(container.querySelector("[data-latm-tasks-display-btn]")).toBeNull()
  })

  it('the Project tasks toggle persists the project as cached now (RED-12)', () => {
    const ctx = ctxWith(notRenamed)
    const project = createProjectRecord({ numericId: 5, title: 'Original', uuid: 'page-p5' })
    ctx.store.upsertLocalEntity(project, false)
    const container = document.createElement('div')
    document.body.appendChild(container)
    renderProjectHeader(container, ctx, project, projectState())

    // Renamed in the store; this header's closure still holds the old record.
    ctx.store.renameLocalEntity(project.originalName, 'Projects/(P-5) Relaunch')
    ;(container.querySelector('[data-latm-tasks-toggle="project"]') as HTMLElement).click()

    expect(ctx.mutations.updateEntityTasksExpanded).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ originalName: 'Projects/(P-5) Relaunch' }),
      true
    )
  })

  it('the Tasks toggle waits for a blur-triggered rename before writing tasksExpanded', async () => {
    const store = createMockStore()
    const project = createProjectRecord({ numericId: 5, title: 'Original', uuid: 'page-p5' })
    store.upsertLocalEntity(project, false)

    let releaseRename!: () => void
    const renameGate = new Promise<void>((r) => (releaseRename = r))
    const renameEntity = vi.fn(async (_oldName: string, newTitle: string) => {
      await renameGate
      const nextName = `Projects/(P-5) ${newTitle.trim()}`
      store.renameLocalEntity(project.originalName, nextName)
      return { newPageName: nextName, titleChanged: false, renamed: true }
    })
    const ctx = createMockUiContext({
      store,
      mutations: createMockMutations({ renameEntity }, { store }),
    })

    const container = document.createElement('div')
    document.body.appendChild(container)
    renderProjectHeader(container, ctx, project, projectState())

    const input = openTitleEdit(container)
    input.focus()
    input.value = 'Renamed'

    ;(container.querySelector('[data-latm-tasks-toggle="project"]') as HTMLElement).click()

    // Blur started the rename; the toggle must NOT race ahead before the rename finishes.
    await vi.waitFor(() => expect(renameEntity).toHaveBeenCalledWith(project.originalName, 'Renamed'))
    expect(ctx.mutations.updateEntityTasksExpanded).not.toHaveBeenCalled()

    releaseRename()
    await vi.waitFor(() =>
      expect(ctx.mutations.updateEntityTasksExpanded).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ originalName: 'Projects/(P-5) Renamed' }),
        true
      )
    )
  })
})
