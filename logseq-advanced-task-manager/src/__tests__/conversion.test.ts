import { describe, expect, it, vi } from 'vitest'
import { convertFromPageMenu } from '../ui/conversion'
import { createMockStore, createMockUiContext, createTaskRecord } from './helpers/factories'

describe("convertFromPageMenu (Logseq's page menu)", () => {
  const setup = () => {
    const task = createTaskRecord({ originalName: 'Tasks/(T-1) Alpha' })
    const store = createMockStore()
    vi.spyOn(store, 'getLiveEntity').mockImplementation((name) =>
      name?.toLowerCase() === 'tasks/(t-1) alpha' ? task : null
    )
    const showToast = vi.fn()
    const ctx = createMockUiContext({ store, showToast })
    const page = vi.spyOn(ctx.mutations, 'convertPageToEntity')
    const entity = vi.spyOn(ctx.mutations, 'convertEntity')
    return { ctx, showToast, page, entity }
  }

  it('converts a regular page and reports the new ticket', async () => {
    const { ctx, showToast, page, entity } = setup()
    page.mockResolvedValue({ newPageName: 'Tasks/(T-2) Some Page', ticketId: 'T-2', failedPages: [] })
    convertFromPageMenu(ctx, 'some page', 'task')
    await vi.waitFor(() => expect(showToast).toHaveBeenCalledWith('Converted page to T-2', 'success'))
    expect(page).toHaveBeenCalledExactlyOnceWith('some page', 'task')
    expect(entity).not.toHaveBeenCalled()
  })

  it('shows why a page was refused', async () => {
    const { ctx, showToast, page } = setup()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    page.mockRejectedValue(new Error('it is a journal page'))
    convertFromPageMenu(ctx, 'dec 5th, 2026', 'task')
    await vi.waitFor(() =>
      expect(showToast).toHaveBeenCalledWith(expect.stringContaining('it is a journal page'), 'error')
    )
  })

  it('on a Task page converts the task to the other type only', () => {
    const { ctx, showToast, page, entity } = setup()
    convertFromPageMenu(ctx, 'tasks/(t-1) alpha', 'task')
    expect(showToast).toHaveBeenCalledWith('T-1 already is a task.', 'info')
    expect(entity).not.toHaveBeenCalled()
    convertFromPageMenu(ctx, 'tasks/(t-1) alpha', 'project')
    expect(entity).toHaveBeenCalledExactlyOnceWith('Tasks/(T-1) Alpha', 'project')
    expect(page).not.toHaveBeenCalled()
  })
})
