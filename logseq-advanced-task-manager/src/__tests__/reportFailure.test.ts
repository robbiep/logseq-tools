import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EntityMutations } from '../data/mutations'
import { reportFailure } from '../reportFailure'
import { createProjectSelectionController } from '../ui/projectSelection'
import { closeActivePicker } from '../ui/pickers'
import { closeActiveStatusPopover } from '../ui/statusPopover'
import { renderTaskHeader } from '../ui/taskHeader'
import {
  createMockMutations,
  createMockStore,
  createMockTodoSync,
  createMockUiContext,
  createProjectRecord,
  createTaskRecord,
} from './helpers/factories'
import { createFakeLogseq, installFakeLogseq } from './helpers/logseqFake'

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

function click(root: ParentNode, selector: string, text?: string): void {
  const el = Array.from(root.querySelectorAll<HTMLElement>(selector)).find(
    (node) => text === undefined || node.textContent?.includes(text)
  )
  if (!el) throw new Error(`No element matches ${selector} ${text ?? ''}`)
  el.click()
}

beforeEach(() => {
  document.body.innerHTML = ''
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  closeActiveStatusPopover()
  closeActivePicker()
  vi.restoreAllMocks()
})

describe('reportFailure', () => {
  it('logs a rejection and shows it as an error toast', async () => {
    const showToast = vi.fn()
    const error = new Error('disk full')

    reportFailure({ showToast }, Promise.reject(error))
    await tick()

    expect(showToast).toHaveBeenCalledTimes(1)
    expect(showToast).toHaveBeenCalledWith('Update failed: disk full', 'error')
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('Update failed'), error)
  })

  it.each([
    ['a string', 'bridge timeout', 'bridge timeout'],
    ['a plain object', { message: 'no such block' }, 'no such block'],
    ['nothing', undefined, 'Unknown error'],
  ])('describes a rejection with %s', async (_kind, reason, detail) => {
    const showToast = vi.fn()

    reportFailure({ showToast }, Promise.reject(reason), 'Could not open page')
    await tick()

    expect(showToast).toHaveBeenCalledTimes(1)
    expect(showToast).toHaveBeenCalledWith(`Could not open page: ${detail}`, 'error')
  })

  it('stays silent when the work succeeds', async () => {
    const showToast = vi.fn()

    reportFailure({ showToast }, Promise.resolve())
    await tick()

    expect(showToast).not.toHaveBeenCalled()
  })
})

describe('rejected edits from the UI', () => {
  const task = createTaskRecord({ numericId: 1, title: 'Ship it', status: 'TODO' })
  const uiState = () => ({ subtasksCollapsed: true, expandedSubtasks: new Set<string>() })

  function mountTaskHeader(ctx: ReturnType<typeof createMockUiContext>): HTMLElement {
    const container = document.createElement('div')
    document.body.appendChild(container)
    renderTaskHeader(container, ctx, task, uiState())
    return container
  }

  it('toasts when a Logseq write fails during a status change', async () => {
    const fake = createFakeLogseq()
    const restore = installFakeLogseq(fake)
    try {
      fake.Editor.getPage.mockRejectedValue(new Error('graph is read-only'))
      const store = createMockStore({ tasks: [task] })
      const mutations = new EntityMutations(store, createMockTodoSync({}, store))
      const ctx = createMockUiContext({ store, mutations })
      const header = mountTaskHeader(ctx)

      click(header, '.latm-meta-pill', 'TODO')
      click(document, '[data-status-name="Complete"]')
      await tick()

      expect(ctx.showToast).toHaveBeenCalledTimes(1)
      expect(ctx.showToast).toHaveBeenCalledWith(
        'Update failed: graph is read-only',
        'error'
      )
      expect(store.getTask(task.originalName)?.status).toBe('TODO')
    } finally {
      restore()
    }
  })

  it('toasts when assigning a newly created project fails', async () => {
    const store = createMockStore({ tasks: [task] })
    const mutations = createMockMutations(
      {
        updateTaskFields: async () => {
          throw new Error('page is locked')
        },
      },
      { store }
    )
    const ctx = createMockUiContext({ store, mutations })
    const header = mountTaskHeader(ctx)

    click(header, '.latm-meta-pill', 'No Project')
    const search = document.querySelector<HTMLInputElement>('.latm-popover-search')!
    search.value = 'Fresh'
    search.dispatchEvent(new Event('input'))
    click(document, '[data-latm-create-project]')
    await tick()

    expect(mutations.updateTaskFields).toHaveBeenCalledTimes(1)
    expect(ctx.showToast).toHaveBeenLastCalledWith('Update failed: page is locked', 'error')
  })

  it('toasts when a bulk project edit fails', async () => {
    const project = createProjectRecord({ numericId: 1, title: 'Alpha', status: 'Planned' })
    const store = createMockStore({ projects: [project] })
    const mutations = createMockMutations(
      {
        bulkUpdateProjectFields: async () => {
          throw new Error('write rejected')
        },
      },
      { store }
    )
    const ctx = createMockUiContext({ store, mutations })
    const rootEl = document.createElement('div')
    const row = document.createElement('div')
    const bulkBarHost = document.createElement('div')
    rootEl.append(row, bulkBarHost)
    document.body.appendChild(rootEl)
    const controller = createProjectSelectionController({
      ctx,
      hubContainer: rootEl,
      rootEl,
      selected: new Set([project.lowerName]),
      anchor: { current: null },
    })
    controller.beginRender(bulkBarHost)
    controller.registerItem(project, row)
    controller.endRender()

    click(bulkBarHost, '[data-latm-bulk-action="status"]')
    click(document, '[data-status-name="Backlog"]')
    await tick()

    expect(ctx.showToast).toHaveBeenCalledTimes(1)
    expect(ctx.showToast).toHaveBeenCalledWith('Update failed: write rejected', 'error')
    controller.destroy()
  })
})
