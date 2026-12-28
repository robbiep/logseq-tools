// @vitest-environment jsdom
/** The shared Task / Project header shell: title keyboard access and teardown, Project pill, focus. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CustomPropertyDef, ProjectRecord, TaskRecord } from '../model/types'
import type { UiContext } from '../ui/context'
import { clearEntityHeaderControllers } from '../ui/entityHeaderShell'
import { renderEntityRail } from '../ui/entityRail'
import { PageAutocompleteController } from '../ui/pageAutocomplete'
import { closeAllPopovers } from '../ui/popoverManager'
import { renderProjectHeader } from '../ui/projectHeader'
import { renderTaskHeader, type TaskViewState } from '../ui/taskHeader'
import { deferRenderWhileTitleEditing } from '../ui/titleEditGuard'
import { createMockStore, createMockUiContext, createProjectRecord, createTaskRecord } from './helpers/factories'

const DEFS: CustomPropertyDef[] = [{ key: 'docs', label: 'Docs', type: 'checkbox', appliesTo: 'both' }]

describe('entity header shell', () => {
  let container: HTMLElement
  let ctx: UiContext
  let task: TaskRecord
  let project: ProjectRecord

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    task = createTaskRecord({ numericId: 1, title: 'Alpha [[Page]]', status: 'Todo' })
    project = createProjectRecord({ numericId: 2, title: 'Launch', status: 'Active' })
    ctx = createMockUiContext({
      store: createMockStore({ tasks: [task], projects: [project], settings: { customProperties: DEFS } }),
      searchPages: vi.fn(async () => []),
    })
  })

  afterEach(() => {
    clearEntityHeaderControllers(container)
    closeAllPopovers()
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  const renderTask = (record: TaskRecord = task, view: Partial<TaskViewState> = {}) =>
    renderTaskHeader(container, ctx, record, { expandedSubtasks: new Set(), ...view })
  const renderProject = () =>
    renderProjectHeader(container, ctx, project, {
      search: '',
      collapsedGroups: new Set(),
      expandedSubtasks: new Set(),
    })
  const title = () => container.querySelector<HTMLElement>('h1.latm-entity-title')!
  const titleInput = () => container.querySelector<HTMLTextAreaElement>('textarea.latm-entity-title-input')
  const press = (el: HTMLElement, key: string, init: KeyboardEventInit = {}) => {
    const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
    el.dispatchEvent(e)
    return e
  }

  describe('breadcrumb copy button (T-21301)', () => {
    const copyButtons = () =>
      Array.from(container.querySelectorAll<HTMLButtonElement>('button[aria-label="Copy page reference"]'))

    it.each(['task', 'project'] as const)('copies the %s page reference without navigating', (kind) => {
      if (kind === 'task') renderTask()
      else renderProject()
      const record = kind === 'task' ? task : project
      const onContainerClick = vi.fn()
      container.addEventListener('click', onContainerClick)
      expect(copyButtons()).toHaveLength(1)
      expect(copyButtons()[0]!.previousElementSibling?.textContent).toBe(record.ticketId)

      copyButtons()[0]!.click()
      // No toast overrides: the same default toasts as the menu's "Copy page reference".
      expect(vi.mocked(ctx.copyToClipboard).mock.calls).toEqual([[`[[${record.originalName}]]`]])
      expect(ctx.openPage).not.toHaveBeenCalled()
      expect(onContainerClick).not.toHaveBeenCalled()
      expect(titleInput()).toBeNull()
    })

    it("copies the task's own reference when it has a project and a parent task", () => {
      const parent = createTaskRecord({ numericId: 7, title: 'Parent', status: 'Todo', project: project.originalName })
      const child = createTaskRecord({
        numericId: 8,
        title: 'Child',
        status: 'Todo',
        project: project.originalName,
        parentTask: parent.originalName,
      })
      ctx.store = createMockStore({ tasks: [parent, child], projects: [project] })
      renderTask(child)
      expect(container.querySelector('[data-latm-breadcrumb-ancestors="2"]')).not.toBeNull()
      expect(copyButtons()).toHaveLength(1)
      copyButtons()[0]!.click()
      expect(ctx.copyToClipboard).toHaveBeenCalledWith('[[Tasks/(T-8) Child]]')
    })

    it('copies the current name after a rename the header has not re-rendered for', () => {
      renderProject()
      const renamed = createProjectRecord({ numericId: 2, title: 'Relaunch', status: 'Active' })
      vi.spyOn(ctx.store, 'getEntityByUuid').mockReturnValue(renamed)
      copyButtons()[0]!.click()
      expect(ctx.copyToClipboard).toHaveBeenCalledWith('[[Projects/(P-2) Relaunch]]')
    })
  })

  describe.each(['task', 'project'] as const)('%s title', (kind) => {
    beforeEach(() => (kind === 'task' ? renderTask() : renderProject()))

    it.each(['Enter', ' '])('is a focusable button that opens the editor on %j', (key) => {
      expect(title().tabIndex).toBe(0)
      expect(title().getAttribute('role')).toBe('button')
      title().focus()
      expect(document.activeElement).toBe(title())
      const e = press(title(), key)
      expect(e.defaultPrevented).toBe(true)
      expect(document.activeElement).toBe(titleInput())
    })

    const edit = (value?: string) => {
      title().focus()
      press(title(), 'Enter')
      if (value !== undefined) titleInput()!.value = value
      return titleInput()!
    }

    it('gets focus back when an edit ends from the keyboard without renaming', () => {
      press(edit(), 'Escape')
      expect(document.activeElement).toBe(title())
      press(edit(), 'Enter')
      expect(document.activeElement).toBe(title())
      press(edit(''), 'Enter')
      expect(document.activeElement).toBe(title())
      expect(ctx.showToast).toHaveBeenCalledWith('Title cannot be empty.', 'warning')
    })

    it('gets focus back when a keyboard rename re-renders the header', async () => {
      const rerender = vi.fn(() => (kind === 'task' ? renderTask() : renderProject()))
      ctx.mutations.renameEntity = vi.fn(async () => ({ renamed: true, titleChanged: true, newPageName: 'x' }))
      const input = edit('Renamed')
      const before = container.querySelector('.latm-entity-header')
      expect(deferRenderWhileTitleEditing(container, rerender)).toBe(true)
      press(input, 'Enter')
      await vi.waitFor(() => expect(rerender).toHaveBeenCalledTimes(1))
      expect(container.querySelector('.latm-entity-header')).not.toBe(before)
      expect(document.activeElement).toBe(title())
    })

    it('leaves focus where the user moved it when a blur ends the edit', () => {
      const other = document.createElement('button')
      document.body.appendChild(other)
      edit()
      other.focus()
      expect(titleInput()).toBeNull()
      expect(document.activeElement).toBe(other)
    })

    /** The hidden copy that gives the editor its height (CSS `::after`). */
    const sizerText = () => titleInput()!.parentElement!.getAttribute('data-latm-title-text')
    /** Replaces the selection as typing or pasting `text` would. */
    const insert = (text: string) => {
      const input = titleInput()!
      input.setRangeText(text, input.selectionStart, input.selectionEnd, 'end')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }

    it('sizes the editor to the title, from opening on and as it grows and shrinks', () => {
      const long = 'A long title '.repeat(20).trim()
      const input = edit()
      expect(sizerText()).toBe(input.value)
      insert(long)
      expect(sizerText()).toBe(long)
      input.select()
      insert('')
      expect(sizerText()).toBe('')
    })

    it('sizes the editor to an inserted [[Page]] link', async () => {
      ctx.searchPages = vi.fn(async () => [{ name: 'Some Long Page Name' }])
      const input = edit()
      insert('See [[Some')
      await vi.waitFor(() => expect(document.querySelector('.latm-page-ac-item')).not.toBeNull())
      press(input, 'Enter')
      expect(input.isConnected).toBe(true)
      expect(input.value).toBe('See [[Some Long Page Name]]')
      expect(sizerText()).toBe(input.value)
      expect(ctx.mutations.renameEntity).not.toHaveBeenCalled()
    })

    it('turns pasted line breaks into spaces and keeps the caret after the pasted text', () => {
      const input = edit()
      input.value = 'Start end'
      input.setSelectionRange(6, 6)
      insert('one\n  two\n\nthree ')
      expect(input.value).toBe('Start one two three end')
      expect(input.selectionStart).toBe('Start one two three '.length)
      expect(input.selectionEnd).toBe(input.selectionStart)
      expect(sizerText()).toBe(input.value)
    })

    it('Enter commits without inserting a line break; an unclosed [[ keeps the editor open', async () => {
      const input = edit()
      insert('Call [[Ali')
      expect(press(input, 'Enter').defaultPrevented).toBe(true)
      expect(input.isConnected).toBe(true)
      expect(ctx.mutations.renameEntity).not.toHaveBeenCalled()
      insert('ce]]')
      expect(press(input, 'Enter').defaultPrevented).toBe(true)
      const { originalName } = kind === 'task' ? task : project
      expect(ctx.mutations.renameEntity).toHaveBeenCalledExactlyOnceWith(originalName, 'Call [[Alice]]')
      await vi.waitFor(() => expect(input.isConnected).toBe(false))
    })

    it('ignores other keys and modified Enter', () => {
      press(title(), 'a')
      press(title(), 'Enter', { metaKey: true })
      expect(titleInput()).toBeNull()
    })
  })

  it('does not keep the autocomplete of cancelled title edits', () => {
    const destroy = vi.spyOn(PageAutocompleteController.prototype, 'destroy')
    renderTask()
    for (let i = 0; i < 3; i++) {
      title().click()
      press(titleInput()!, 'Escape')
    }
    expect(destroy).toHaveBeenCalledTimes(3)
    // Each was released when its edit ended: teardown finds none left to destroy.
    clearEntityHeaderControllers(container)
    expect(destroy).toHaveBeenCalledTimes(3)
  })

  it('shows an unresolved project:: by its page name, `No Project` only when unset', () => {
    const pill = () => container.querySelector<HTMLElement>('[data-latm-header-pill="project"]')!
    renderTask({ ...task, project: 'Projects/(P-99) Gone' })
    expect(pill().textContent).toBe('P-99 Gone')
    expect(pill().title).toBe('P-99 Gone')
    expect(pill().classList.contains('latm-meta-pill-muted')).toBe(false)

    renderTask({ ...task, project: 'Some page' })
    expect(pill().textContent).toBe('Some page')

    renderTask({ ...task, project: project.originalName })
    expect(pill().textContent).toBe('P-2Launch')

    renderTask()
    expect(pill().textContent).toBe('No Project')
  })

  it.each(['Add Task', 'Add existing task'])('%s keeps its mousedown from Logseq, like Add Subtask', (name) => {
    renderProject()
    const reached = vi.fn()
    document.body.addEventListener('mousedown', reached)
    const e = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    container.querySelector(`button[aria-label="${name}"]`)!.dispatchEvent(e)
    document.body.removeEventListener('mousedown', reached)
    expect(e.defaultPrevented).toBe(true)
    expect(reached).not.toHaveBeenCalled()
  })

  describe('custom checkbox focus across re-renders', () => {
    const withDocs = (docs: string): TaskRecord => ({ ...task, propsExpanded: true, customProperties: { docs } })
    const render = {
      header: (record: TaskRecord, propsShowEmpty: boolean) => renderTask(record, { propsShowEmpty }),
      rail: (record: TaskRecord, propsShowEmpty: boolean) =>
        renderEntityRail(container, ctx, record, { propsShowEmpty }),
    }
    const checkbox = () => container.querySelector<HTMLElement>('[data-latm-cprop-row="docs"] .latm-props-label')
    const emptyToggle = () => container.querySelector<HTMLElement>('[data-latm-props-empty-toggle]')

    it.each(['header', 'rail'] as const)('%s: stays on the toggled row', (host) => {
      render[host](withDocs('false'), true)
      const before = checkbox()!
      before.focus()
      render[host](withDocs('true'), true)
      expect(checkbox()).not.toBe(before)
      expect(document.activeElement).toBe(checkbox())
    })

    it.each(['header', 'rail'] as const)('%s: moves to the empty toggle when the row is hidden', (host) => {
      render[host](withDocs('true'), false)
      checkbox()!.focus()
      render[host](withDocs('false'), false)
      expect(checkbox()).toBeNull()
      expect(document.activeElement).toBe(emptyToggle())
      // The disk write's own re-render keeps it there.
      render[host](withDocs('false'), false)
      expect(document.activeElement).toBe(emptyToggle())
    })

    it('leaves focus outside the header alone', () => {
      const other = document.createElement('button')
      document.body.appendChild(other)
      render.header(withDocs('false'), true)
      other.focus()
      render.header(withDocs('true'), true)
      expect(document.activeElement).toBe(other)
    })
  })

  it('built-in Properties rows are one named Tab stop each', () => {
    renderTask({ ...task, propsExpanded: true, labels: ['ui', 'bug'] })
    const rows = Array.from(container.querySelectorAll<HTMLElement>(':is([data-latm-props-builtin], [data-latm-props-no-pill]) .latm-props-row'))
    expect(rows).toHaveLength(6)
    for (const row of rows) {
      const stops = Array.from(row.querySelectorAll<HTMLElement>('button, a, [tabindex]')).filter((el) => el.tabIndex >= 0)
      expect(stops).toEqual([row.querySelector('.latm-props-value')])
      expect(stops[0]!.getAttribute('aria-label')).toBeTruthy()
    }
    expect(rows[4]!.querySelector('.latm-props-value')!.getAttribute('aria-label')).toBe('Labels: ui, bug')
  })
})
