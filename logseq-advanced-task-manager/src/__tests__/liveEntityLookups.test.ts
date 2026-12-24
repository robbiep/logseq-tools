// @vitest-environment jsdom
/**
 * RED-CLEAN-4: header pills, custom property editors, the title input and the Project page's Add
 * controls act on the record as cached when used, so a rename while one is open still writes to
 * the renamed page.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CustomPropertyDef, ProjectRecord, TaskRecord } from '../model/types'
import type { UiContext } from '../ui/context'
import { openCustomPropertyEditor } from '../ui/customPropertyFields'
import { closeAllPopovers } from '../ui/popoverManager'
import { renderProjectHeader } from '../ui/projectHeader'
import { renderTaskHeader } from '../ui/taskHeader'
import { createMockStore, createMockUiContext, createProjectRecord, createTaskRecord } from './helpers/factories'

const DEFS: CustomPropertyDef[] = [
  { key: 'area', label: 'Area', type: 'text', appliesTo: 'both' },
  { key: 'phase', label: 'Phase', type: 'multi-select', appliesTo: 'both', options: [{ value: 'Alpha' }, { value: 'Beta' }] },
]
const NEW_TASK = 'Tasks/(T-3) Renamed'
const NEW_PROJECT = 'Projects/(P-7) Renamed'

describe('live entity lookups (RED-CLEAN-4)', () => {
  let container: HTMLElement
  let ctx: UiContext
  let task: TaskRecord
  let project: ProjectRecord

  beforeEach(() => {
    document.body.innerHTML = ''
    container = document.createElement('div')
    document.body.appendChild(container)
    task = createTaskRecord({ numericId: 3, title: 'Original', uuid: 'page-t3' })
    project = createProjectRecord({ numericId: 7, title: 'Original', uuid: 'page-p7', tasksExpanded: true })
    ctx = createMockUiContext({
      store: createMockStore({ tasks: [task], projects: [project], settings: { customProperties: DEFS } }),
    })
  })

  afterEach(() => {
    closeAllPopovers()
    document.body.innerHTML = ''
  })

  const q = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector<T>(sel)!
  const renderTask = () => renderTaskHeader(container, ctx, task, { expandedSubtasks: new Set() })
  const renderProject = () =>
    renderProjectHeader(container, ctx, project, {
      search: '',
      groupBy: 'status',
      sortBy: 'custom',
      sortDir: 'asc',
      showCompleted: false,
      collapsedGroups: new Set(),
      expandedSubtasks: new Set(),
    })
  const renameBoth = () => {
    ctx.store.renameLocalEntity(task.originalName, NEW_TASK)
    ctx.store.renameLocalEntity(project.originalName, NEW_PROJECT)
  }
  const pickHigh = () =>
    Array.from(document.querySelectorAll<HTMLElement>('.latm-popover .latm-popover-item'))
      .find((el) => el.textContent === 'High')!
      .click()

  it.each(['before', 'after'] as const)('a header pill writes to the page renamed %s its dialog opened', (when) => {
    const updateTask = vi.spyOn(ctx.mutations, 'updateTaskFields').mockResolvedValue(undefined)
    const updateProject = vi.spyOn(ctx.mutations, 'updateProjectFields').mockResolvedValue(undefined)
    renderTask()
    if (when === 'before') renameBoth()
    q('[data-latm-header-pill="priority"]').click()
    if (when === 'after') renameBoth()
    pickHigh()
    expect(updateTask).toHaveBeenCalledExactlyOnceWith(NEW_TASK, { priority: 'High' })

    renderProject()
    q('[data-latm-header-pill="priority"]').click()
    pickHigh()
    expect(updateProject).toHaveBeenCalledExactlyOnceWith(NEW_PROJECT, { priority: 'High' })
  })

  it('a custom property editor open across a rename saves to the renamed page', () => {
    const update = vi.spyOn(ctx.mutations, 'updateCustomProperty').mockResolvedValue(undefined)
    openCustomPropertyEditor(ctx, task, DEFS[0], container)
    renameBoth()
    const input = q<HTMLInputElement>('[data-latm-cprop-input="area"]')
    input.value = 'Core'
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    expect(update).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ originalName: NEW_TASK }), 'area', 'Core')
  })

  it('an open option picker keeps following the renamed page', () => {
    openCustomPropertyEditor(ctx, task, DEFS[1], container)
    renameBoth()
    ctx.store.upsertLocalEntity({ ...ctx.store.getTask(NEW_TASK)!, customProperties: { phase: 'Beta' } })
    const selected = Array.from(document.querySelectorAll('[data-latm-labels-selected-row]'))
    expect(selected.map((el) => el.getAttribute('data-latm-labels-selected-row'))).toEqual(['Beta'])
  })

  it('a title edit renames the current page, and an untouched one never renames it back', async () => {
    const rename = vi
      .spyOn(ctx.mutations, 'renameEntity')
      .mockResolvedValue({ renamed: false, titleChanged: false, newPageName: '' })
    for (const render of [renderTask, renderProject]) {
      rename.mockClear()
      render()
      q('.latm-entity-title', container).click()
      if (render === renderTask) ctx.store.renameLocalEntity(task.originalName, NEW_TASK)
      else ctx.store.renameLocalEntity(project.originalName, NEW_PROJECT)
      const enter = () =>
        q('textarea.latm-entity-title-input', container).dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
        )
      enter()
      expect(rename).not.toHaveBeenCalled()
      expect(q('.latm-entity-title', container).textContent).toBe('Renamed')

      q('.latm-entity-title', container).click()
      const input = q<HTMLInputElement>('textarea.latm-entity-title-input', container)
      expect(input.value).toBe('Renamed')
      input.value = 'Third'
      enter()
      expect(rename).toHaveBeenCalledExactlyOnceWith(render === renderTask ? NEW_TASK : NEW_PROJECT, 'Third')
      await vi.waitFor(() => expect(input.isConnected).toBe(false))
    }
  })

  it('the Project page adds and links tasks to the renamed project', async () => {
    const update = vi.spyOn(ctx.mutations, 'updateTaskLinks').mockResolvedValue(undefined)
    renderProject()
    q('[data-latm-link-task-btn]').click()
    renameBoth()
    q('[data-latm-mount="task-link-picker"] .latm-popover-item').click()
    await vi.waitFor(() =>
      expect(update).toHaveBeenCalledExactlyOnceWith([
        { task: expect.objectContaining({ originalName: NEW_TASK }), links: { project: NEW_PROJECT } },
      ])
    )

    q('.latm-split-btn > button').click()
    expect(ctx.openCreateTaskModal).toHaveBeenCalledExactlyOnceWith({ project: NEW_PROJECT })
  })
})
