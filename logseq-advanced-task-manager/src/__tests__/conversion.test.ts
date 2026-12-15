import { describe, expect, it, vi } from 'vitest'
import { convertFromPageMenu } from '../ui/conversion'
import { createMockStore, createMockUiContext, createTaskRecord } from './helpers/factories'

describe("convertFromPageMenu (Logseq's page menu)", () => {
  const setup = () =>
    createMockUiContext({ store: createMockStore({ tasks: [createTaskRecord({ title: 'Alpha' })] }) })

  it('converts a regular page and reports the new ticket', async () => {
    const ctx = setup()
    const convert = vi.mocked(ctx.mutations.convertPageToEntity)
    convert.mockResolvedValue({ newPageName: 'Tasks/(T-2) Some Page', ticketId: 'T-2', failedPages: [] })
    convertFromPageMenu(ctx, 'some page', 'task')
    await vi.waitFor(() => expect(ctx.showToast).toHaveBeenCalledWith('Converted page to T-2', 'success'))
    expect(convert).toHaveBeenCalledExactlyOnceWith('some page', 'task')
    expect(ctx.mutations.convertEntity).not.toHaveBeenCalled()
  })

  it('shows why a page was refused', async () => {
    const ctx = setup()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(ctx.mutations.convertPageToEntity).mockRejectedValue(new Error('it is a journal page'))
    convertFromPageMenu(ctx, 'dec 5th, 2026', 'task')
    await vi.waitFor(() =>
      expect(ctx.showToast).toHaveBeenCalledWith(expect.stringContaining('it is a journal page'), 'error')
    )
  })

  it('on a Task page converts the task to the other type only', () => {
    const ctx = setup()
    convertFromPageMenu(ctx, 'tasks/(t-1) alpha', 'task')
    expect(ctx.showToast).toHaveBeenCalledWith('T-1 already is a task.', 'info')
    expect(ctx.mutations.convertEntity).not.toHaveBeenCalled()
    convertFromPageMenu(ctx, 'tasks/(t-1) alpha', 'project')
    expect(ctx.mutations.convertEntity).toHaveBeenCalledExactlyOnceWith('Tasks/(T-1) Alpha', 'project')
    expect(ctx.mutations.convertPageToEntity).not.toHaveBeenCalled()
  })
})

describe("convertFromPageMenu: Convert to Page (U-38)", () => {
  const setup = () =>
    createMockUiContext({ store: createMockStore({ tasks: [createTaskRecord({ title: 'Alpha' })] }) })

  it('on a Task page opens the existing confirmation instead of converting right away', () => {
    const ctx = setup()

    convertFromPageMenu(ctx, 'tasks/(t-1) alpha', 'page')
    expect(ctx.mutations.convertEntity).not.toHaveBeenCalled()
    expect(document.body.textContent).toContain('Convert T-1 to a page?')
  })

  it('on a regular page refuses without changes', () => {
    const ctx = setup()
    convertFromPageMenu(ctx, 'some page', 'page')
    expect(ctx.showToast).toHaveBeenCalledWith('This page already is a regular page.', 'info')
    expect(ctx.mutations.convertPageToEntity).not.toHaveBeenCalled()
    expect(ctx.mutations.convertEntity).not.toHaveBeenCalled()
  })

  it('on an entity page that is not hydrated yet refuses without changes', () => {
    const ctx = setup()
    convertFromPageMenu(ctx, 'tasks/(t-9) ghost', 'page')
    expect(ctx.showToast).toHaveBeenCalledWith('This page is not loaded yet. Try again in a moment.', 'warning')
    expect(ctx.mutations.convertEntity).not.toHaveBeenCalled()
  })
})
