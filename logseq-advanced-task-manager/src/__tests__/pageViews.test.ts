import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { EntityMutations } from '../data/mutations'
import { TaskManagerStore } from '../data/store'
import { TodoSyncManager } from '../data/todoSync'
import { InlinePillsManager } from '../host/inlinePills'
import { HostDomObserver } from '../host/observer'
import { PageViewsManager } from '../host/pageViews'
import { SidebarShortcutManager } from '../host/sidebar'
import { serializePageStatusHistoryComment } from '../model/statusHistory'
import type { ProjectRecord, TaskRecord } from '../model/types'
import { DEFAULT_SETTINGS } from '../model/workflows'
import { STYLES } from '../styles'
import type { UiContext } from '../ui/context'
import {
  createMockStore,
  createMockUiContext,
  createProjectRecord,
  createTaskRecord,
} from './helpers/factories'
import { createFakeLogseq, installFakeLogseq } from './helpers/logseqFake'

function makeTask(): TaskRecord {
  return createTaskRecord({
    numericId: 42,
    title: 'Call dad',
    status: 'Todo',
    project: 'Projects/(P-5) Q4 Launch',
    priority: 'High',
    rawBlock1Content: 'status:: Todo',
  })
}

function makeProject(): ProjectRecord {
  return createProjectRecord({
    numericId: 5,
    title: 'Q4 Launch',
    status: 'Active',
    rawBlock1Content: 'status:: Active',
  })
}

describe('PageViewsManager (Hierarchy hiding & Hub read-only behavior)', () => {
  let currentPage: { originalName?: string; name?: string } | null
  let exitEditingModeSpy: ReturnType<typeof vi.fn>
  let ctx: UiContext
  let manager: PageViewsManager
  let task: TaskRecord
  let project: ProjectRecord

  beforeEach(() => {
    task = makeTask()
    project = makeProject()
    currentPage = { originalName: 'Tasks Hub', name: 'tasks hub' }
    exitEditingModeSpy = vi.fn()

    ;(globalThis as unknown as { logseq: unknown }).logseq = {
      Editor: {
        getCurrentPage: vi.fn(async () => currentPage),
        exitEditingMode: exitEditingModeSpy,
      },
    }

    document.body.innerHTML = `
      <div id="main-content-container">
        <div class="cp__sidebar-main-content">
          <div class="page relative">
            <div class="relative">
              <div class="ls-page-title"><span class="title">Tasks Hub</span></div>
              <div class="page-blocks-inner">
                <div class="ls-block">
                  <textarea class="native-block-editor"></textarea>
                </div>
              </div>
              <div class="add-block">Add a block</div>
            </div>
            <div class="page-hierarchy mt-6">
              <div class="foldable-title"><h2>Hierarchy</h2></div>
              <div class="page-hierarchy-links">Tasks/(T-42) Call dad</div>
            </div>
            <div class="mt-6 custom-hierarchy-fallback">
              <div class="foldable-title"><h2>Hierarchy</h2></div>
              <div>Fallback hierarchy content</div>
            </div>
            <div class="references page-linked mt-6">
              <div class="foldable-title"><h2>2 Linked References</h2></div>
              <div class="references-blocks">Ref content</div>
            </div>
            <div class="references page-unlinked mt-6">
              <div class="foldable-title"><h2>Unlinked References</h2></div>
            </div>
          </div>
        </div>
      </div>
      <div id="right-sidebar">
        <div class="sidebar-item" data-test-item="task">
          <div class="sidebar-item-header">
            <a class="page-ref" data-ref="Tasks/(T-42) Call dad">Tasks/(T-42) Call dad</a>
          </div>
          <div class="page-hierarchy"><div class="foldable-title"><h2>Hierarchy</h2></div></div>
          <div class="references page-linked"></div>
          <textarea class="right-sidebar-editor"></textarea>
        </div>
        <div class="sidebar-item" data-test-item="regular">
          <div class="sidebar-item-header">
            <a class="page-ref" data-ref="Notes/Subpage">Notes/Subpage</a>
          </div>
          <div class="page-hierarchy"><div class="foldable-title"><h2>Hierarchy</h2></div></div>
        </div>
      </div>
    `

    ctx = createMockUiContext({
      store: createMockStore({
        tasks: [task],
        projects: [project],
        version: 1,
        statusHistory: {
          'T-42': [
            { at: 'Nov 20th, 2026 09:00', from: null, to: 'Todo' },
            { at: 'Nov 21st, 2026 10:00', from: 'Todo', to: 'In Progress' },
            { at: 'Nov 22nd, 2026 11:00', from: 'In Progress', to: 'Todo' },
          ],
        },
      }),
      openTasksHub: (pane = 'tasks', shiftKey = false) => {
        if (!shiftKey) {
          manager.setHubPane(pane)
        }
        ctx.openPage('Tasks Hub', shiftKey)
      },
    })

    manager = new PageViewsManager(ctx)
  })

  afterEach(() => {
    manager.destroy()
    window.location.hash = ''
    document.body.innerHTML = ''
    delete (globalThis as unknown as { logseq?: unknown }).logseq
  })

  it('mounts a collapsed Status Change History section directly above Linked References without churn', async () => {
    currentPage = { originalName: task.originalName, name: task.lowerName }
    await manager.sync()

    const section = document.querySelector('[data-latm-mount="status-history"]') as HTMLElement
    expect(section).not.toBeNull()
    expect(section.classList.contains('forbid-edit')).toBe(true)
    const linkedRefs = document.querySelector('#main-content-container .references.page-linked')
    expect(section.nextElementSibling).toBe(linkedRefs)
    expect(section.textContent).toContain('Status Change History')
    // Collapsed by default: header + count only
    expect(section.querySelectorAll('[data-latm-status-history-row]').length).toBe(0)
    expect(
      section.querySelector('.latm-status-history-header')?.getAttribute('aria-expanded')
    ).toBe('false')
    expect(section.querySelector('h2.font-medium')?.textContent).toContain('Status Change History')
    expect(section.querySelector('.block-control .rotating-arrow.collapsed svg')).not.toBeNull()
    // Logseq centers `.foldable-title` (margin: 0 auto) unless it sits in a block `.content` wrapper
    expect(section.querySelector('.foldable-title')?.parentElement?.className).toBe('content')
    expect(section.querySelector('h2 .latm-progress-pill')?.textContent).toBe('3')

    ;(section.querySelector('.latm-status-history-header') as HTMLElement).click()
    expect(section.querySelector('.rotating-arrow.not-collapsed')).not.toBeNull()
    const rows = Array.from(section.querySelectorAll('[data-latm-status-history-row]'))
    expect(rows.length).toBe(3)
    // Newest first
    expect(rows[0].textContent).toContain('In Progress')
    expect(rows[0].querySelector('.latm-status-history-time')?.getAttribute('title')).toBe(
      'Nov 22nd, 2026 11:00'
    )
    expect(rows[2].textContent).toContain('Created as')

    // Repeated syncs keep the same node in place and preserve expanded state
    await manager.sync()
    await manager.sync()
    expect(document.querySelectorAll('[data-latm-mount="status-history"]').length).toBe(1)
    expect(document.querySelector('[data-latm-mount="status-history"]')).toBe(section)
    expect(section.querySelectorAll('[data-latm-status-history-row]').length).toBe(3)

    // Navigating away removes the section
    currentPage = { originalName: 'Daily Notes', name: 'daily notes' }
    await manager.sync()
    expect(document.querySelector('[data-latm-mount="status-history"]')).toBeNull()
  })

  it('mounts Status Change History on Project pages too, with an empty state', async () => {
    currentPage = { originalName: project.originalName, name: project.lowerName }
    await manager.sync()
    const section = document.querySelector('[data-latm-mount="status-history"]') as HTMLElement
    expect(section).not.toBeNull()
    ;(section.querySelector('.latm-status-history-header') as HTMLElement).click()
    expect(section.querySelector('.latm-status-history-empty')?.textContent).toContain(
      'No transitions recorded yet'
    )
  })

  it('resetForGraphChange() unmounts the main view and forgets per-task/per-project UI state', async () => {
    const pageEl = document.querySelector('#main-content-container .page') as HTMLElement

    // Customize per-project UI state (Show Completed on).
    currentPage = { originalName: project.originalName, name: project.lowerName }
    await manager.sync()
    const showDoneBtn = () =>
      Array.from(document.querySelectorAll<HTMLButtonElement>('.latm-toggle-pill')).find(
        (b) => b.textContent === 'Show Completed'
      )!
    showDoneBtn().click()
    expect(showDoneBtn().classList.contains('latm-toggle-pill-active')).toBe(true)

    // Customize per-task UI state (subtasks collapsed, status history expanded).
    currentPage = { originalName: task.originalName, name: task.lowerName }
    await manager.sync()
    ;(document.querySelector('.latm-subtasks-header') as HTMLElement).click()
    expect(document.querySelector('.latm-subtasks-list-shell')).toBeNull()
    ;(document.querySelector('.latm-status-history-header') as HTMLElement).click()
    expect(
      document.querySelector('.latm-status-history-header')?.getAttribute('aria-expanded')
    ).toBe('true')

    manager.resetForGraphChange()

    expect(document.querySelector('[data-latm-mount="task-header"]')).toBeNull()
    expect(document.querySelector('[data-latm-mount="status-history"]')).toBeNull()
    expect(pageEl.classList.contains('latm-hide-hierarchy')).toBe(false)
    expect(pageEl.classList.contains('latm-hidden-native-title')).toBe(false)

    // Same page names in the next graph start from fresh UI state.
    await manager.sync()
    expect(document.querySelector('[data-latm-mount="task-header"]')).not.toBeNull()
    expect(document.querySelector('.latm-subtasks-list-shell')).not.toBeNull()
    expect(
      document.querySelector('.latm-status-history-header')?.getAttribute('aria-expanded')
    ).toBe('false')

    currentPage = { originalName: project.originalName, name: project.lowerName }
    await manager.sync()
    expect(showDoneBtn().classList.contains('latm-toggle-pill-active')).toBe(false)
  })

  it('includes CSS rules hiding hierarchy on managed pages and references/editor on Tasks Hub', () => {
    expect(STYLES).toContain('.latm-hide-hierarchy .page-hierarchy')
    expect(STYLES).toContain('.latm-hide-hierarchy .latm-hidden-hierarchy-section')
    expect(STYLES).toContain('.latm-hub-page .page-linked')
    expect(STYLES).toContain('.latm-hub-page .page-unlinked')
    expect(STYLES).toContain('.latm-hub-page .references')
    expect(STYLES).toContain('.latm-hub-page .page-blocks-inner')
    expect(STYLES).toContain('.latm-hub-page .add-block')
  })

  it('patches a mounted Hub in place for a single-task edit, else re-renders it (S6.7)', async () => {
    const other = createTaskRecord({ numericId: 43, title: 'Ship fix', status: 'TODO' })
    ctx.store.upsertLocalEntity({ ...task, status: 'TODO' })
    ctx.store.upsertLocalEntity(other)
    await manager.sync()
    const mount = document.querySelector('[data-latm-mount="tasks-hub"]') as HTMLElement
    const row = (ticket: string) => mount.querySelector(`.latm-task-row[data-latm-task-ticket="${ticket}"]`)
    const editPriority = (name: string, priority: TaskRecord['priority']) =>
      ctx.store.upsertLocalEntity({ ...ctx.store.getTask(name)!, priority })
    const hub = mount.querySelector('.latm-hub')
    const otherRow = row('T-43')
    const editedRow = row('T-42')
    expect(otherRow).not.toBeNull()
    expect(editedRow).not.toBeNull()

    // One task edited since the last render: patched in place.
    editPriority(task.originalName, 'Low')
    manager.refreshMounted()
    expect(mount.querySelector('.latm-hub')).toBe(hub)
    expect(row('T-43')).toBe(otherRow)
    expect(row('T-42')).not.toBe(editedRow)

    // A missed notification (two versions since the last render): full re-render.
    editPriority(task.originalName, 'High')
    editPriority(task.originalName, 'Medium')
    manager.refreshMounted()
    expect(mount.querySelector('.latm-hub')).not.toBe(hub)

    // Any full change: full re-render.
    const hub2 = mount.querySelector('.latm-hub')
    ctx.store.notify()
    manager.refreshMounted()
    expect(mount.querySelector('.latm-hub')).not.toBe(hub2)
  })

  it('hides Hierarchy, Page References, and blocks on Tasks Management Page while blocking native edits', async () => {
    await manager.sync()

    const mainEl = document.querySelector('#main-content-container') as HTMLElement
    const pageEl = document.querySelector('#main-content-container .page') as HTMLElement
    const fallbackHierarchy = document.querySelector('.custom-hierarchy-fallback') as HTMLElement
    const linkedRefs = document.querySelector('.page-linked') as HTMLElement

    expect(pageEl.classList.contains('latm-hide-hierarchy')).toBe(true)
    expect(pageEl.classList.contains('latm-hub-page')).toBe(true)
    expect(mainEl.classList.contains('latm-hide-hierarchy')).toBe(true)
    expect(mainEl.classList.contains('latm-hub-main-container')).toBe(true)
    expect(fallbackHierarchy.classList.contains('latm-hidden-hierarchy-section')).toBe(true)
    // Linked references must NOT be misclassified as a hierarchy section
    expect(linkedRefs.classList.contains('latm-hidden-hierarchy-section')).toBe(false)

    // Clicking empty page area outside Tasks Hub is blocked from reaching Logseq click handlers
    const nativeClickSpy = vi.fn()
    pageEl.addEventListener('click', nativeClickSpy)
    const outsideClick = new MouseEvent('click', { bubbles: true, cancelable: true })
    pageEl.dispatchEvent(outsideClick)
    expect(outsideClick.defaultPrevented).toBe(true)
    expect(nativeClickSpy).not.toHaveBeenCalled()

    // Clicking / typing inside Tasks Hub UI still works normally
    const searchToggle = document.querySelector(
      '.latm-hub [data-latm-open-search="true"]'
    ) as HTMLButtonElement
    expect(searchToggle).not.toBeNull()
    searchToggle.click()
    const hubSearch = document.querySelector('.latm-hub .latm-search-input') as HTMLInputElement
    expect(hubSearch).not.toBeNull()
    const hubClick = new MouseEvent('click', { bubbles: true, cancelable: true })
    hubSearch.dispatchEvent(hubClick)
    expect(hubClick.defaultPrevented).toBe(false)

    const hubKey = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    hubSearch.dispatchEvent(hubKey)
    expect(hubKey.defaultPrevented).toBe(false)

    // Focusing native block editor inside #main-content-container is immediately blurred + exits edit mode
    const nativeTextarea = document.querySelector('.native-block-editor') as HTMLTextAreaElement
    const blurSpy = vi.spyOn(nativeTextarea, 'blur')
    nativeTextarea.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
    expect(blurSpy).toHaveBeenCalled()
    expect(exitEditingModeSpy).toHaveBeenCalledWith(false)

    // Pressing edit-trigger keys on document.body is blocked on Tasks Management Page
    const bodyEnter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    document.body.dispatchEvent(bodyEnter)
    expect(bodyEnter.defaultPrevented).toBe(true)

    // Global command shortcuts (Cmd+K) and Right Sidebar typing remain allowed
    const cmdK = new KeyboardEvent('keydown', {
      key: 'k',
      metaKey: true,
      bubbles: true,
      cancelable: true,
    })
    document.body.dispatchEvent(cmdK)
    expect(cmdK.defaultPrevented).toBe(false)

    const rightSidebarEditor = document.querySelector('.right-sidebar-editor') as HTMLTextAreaElement
    const rightSidebarEnter = new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
    })
    rightSidebarEditor.dispatchEvent(rightSidebarEnter)
    expect(rightSidebarEnter.defaultPrevented).toBe(false)
  })

  it('hides Hierarchy on Task and Project pages while preserving Page References and editing', async () => {
    // Start on Hub, then navigate to Task page
    await manager.sync()

    currentPage = { originalName: task.originalName, name: task.lowerName }
    await manager.sync()

    const mainEl = document.querySelector('#main-content-container') as HTMLElement
    const pageEl = document.querySelector('#main-content-container .page') as HTMLElement
    const fallbackHierarchy = document.querySelector('.custom-hierarchy-fallback') as HTMLElement
    const linkedRefs = document.querySelector('.page-linked') as HTMLElement

    expect(pageEl.classList.contains('latm-hide-hierarchy')).toBe(true)
    expect(mainEl.classList.contains('latm-hide-hierarchy')).toBe(true)
    expect(fallbackHierarchy.classList.contains('latm-hidden-hierarchy-section')).toBe(true)
    expect(linkedRefs.classList.contains('latm-hidden-hierarchy-section')).toBe(false)
    // Hub-only restrictions must be removed on Task page
    expect(pageEl.classList.contains('latm-hub-page')).toBe(false)
    expect(mainEl.classList.contains('latm-hub-main-container')).toBe(false)

    // Clicking page body and pressing Enter are allowed again on Task page
    const clickEvt = new MouseEvent('click', { bubbles: true, cancelable: true })
    pageEl.dispatchEvent(clickEvt)
    expect(clickEvt.defaultPrevented).toBe(false)

    const enterEvt = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    document.body.dispatchEvent(enterEvt)
    expect(enterEvt.defaultPrevented).toBe(false)

    // Navigate to Project page
    currentPage = { originalName: project.originalName, name: project.lowerName }
    await manager.sync()

    expect(pageEl.classList.contains('latm-hide-hierarchy')).toBe(true)
    expect(mainEl.classList.contains('latm-hide-hierarchy')).toBe(true)
    expect(fallbackHierarchy.classList.contains('latm-hidden-hierarchy-section')).toBe(true)
    expect(pageEl.classList.contains('latm-hub-page')).toBe(false)
    expect(mainEl.classList.contains('latm-hub-main-container')).toBe(false)
  })

  it('hides Hierarchy on Task/Project pages in Right Sidebar without affecting regular pages, and cleans up on regular page / destroy', async () => {
    await manager.sync()

    const sidebarTask = document.querySelector('[data-test-item="task"]') as HTMLElement
    const sidebarRegular = document.querySelector('[data-test-item="regular"]') as HTMLElement
    expect(sidebarTask.classList.contains('latm-hide-hierarchy')).toBe(true)
    expect(sidebarRegular.classList.contains('latm-hide-hierarchy')).toBe(false)

    // Navigate to a regular page
    currentPage = { originalName: 'Daily Notes', name: 'daily notes' }
    await manager.sync()

    const mainEl = document.querySelector('#main-content-container') as HTMLElement
    const pageEl = document.querySelector('#main-content-container .page') as HTMLElement
    const fallbackHierarchy = document.querySelector('.custom-hierarchy-fallback') as HTMLElement

    expect(pageEl.classList.contains('latm-hide-hierarchy')).toBe(false)
    expect(pageEl.classList.contains('latm-hub-page')).toBe(false)
    expect(mainEl.classList.contains('latm-hide-hierarchy')).toBe(false)
    expect(mainEl.classList.contains('latm-hub-main-container')).toBe(false)
    expect(fallbackHierarchy.classList.contains('latm-hidden-hierarchy-section')).toBe(false)

    // Destroy cleans up right sidebar classes too
    manager.destroy()
    expect(sidebarTask.classList.contains('latm-hide-hierarchy')).toBe(false)
    expect(document.querySelectorAll('.latm-hidden-hierarchy-section').length).toBe(0)
  })

  it('opens Task Hub with the Projects tab selected when clicking the Projects backlink on a Project Detail Page', async () => {
    // Start on Tasks Hub with Tasks tab selected by default
    await manager.sync()
    const initialTasksTab = document.querySelector('[data-latm-pane="tasks"]') as HTMLButtonElement
    const initialProjectsTab = document.querySelector(
      '[data-latm-pane="projects"]'
    ) as HTMLButtonElement
    expect(initialTasksTab.getAttribute('aria-selected')).toBe('true')
    expect(initialProjectsTab.getAttribute('aria-selected')).toBe('false')

    // Navigate to Project Detail Page
    currentPage = { originalName: project.originalName, name: project.lowerName }
    await manager.sync()

    const projCrumb = document.querySelector(
      '[data-latm-mount="project-header"] .latm-breadcrumb-btn'
    ) as HTMLButtonElement
    expect(projCrumb).not.toBeNull()
    expect(projCrumb.textContent).toBe('Projects')

    // Shift+click opens Tasks in right sidebar without switching the main hub pane
    projCrumb.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true }))
    expect(ctx.openPage).toHaveBeenCalledWith('Tasks Hub', true)

    // Normal click sets hub pane to projects and navigates to Tasks
    projCrumb.click()
    expect(ctx.openPage).toHaveBeenCalledWith('Tasks Hub', false)

    currentPage = { originalName: 'Tasks Hub', name: 'tasks hub' }
    await manager.sync()

    const tasksTab = document.querySelector('[data-latm-pane="tasks"]') as HTMLButtonElement
    const projectsTab = document.querySelector('[data-latm-pane="projects"]') as HTMLButtonElement
    expect(projectsTab.getAttribute('aria-selected')).toBe('true')
    expect(projectsTab.classList.contains('latm-seg-btn-active')).toBe(true)
    expect(tasksTab.getAttribute('aria-selected')).toBe('false')
    expect(tasksTab.classList.contains('latm-seg-btn-active')).toBe(false)
    expect(document.querySelector('.latm-proj-table-header')).not.toBeNull()
    expect(document.querySelector('.latm-proj-row')?.textContent).toContain('Q4 Launch')
  })

  it('pre-hides the native page and mounts the Hub from the URL hash in the DOM observer microtask, without the getCurrentPage IPC', async () => {
    const getCurrentPage = vi.fn(() => new Promise(() => {}))
    ;(globalThis as unknown as { logseq: { Editor: { getCurrentPage: unknown } } }).logseq.Editor.getCurrentPage =
      getCurrentPage
    const inlinePills = new InlinePillsManager(document, {
      getEntity: () => null,
      getProject: () => null,
      getSettings: () => ctx.store.settings,
      getDateFormat: () => ctx.store.dateFormat,
      updateStatus: vi.fn(),
      openPage: vi.fn(),
    })
    const sidebarShortcut = new SidebarShortcutManager(document, vi.fn())
    const observer = new HostDomObserver(document, inlinePills, manager, sidebarShortcut)
    observer.start()
    await Promise.resolve()
    expect(document.querySelector('[data-latm-mount="tasks-hub"]')).toBeNull()

    // Logseq navigates (hash first), then renders the page: one microtask, no debounce.
    window.location.hash = '#/page/Tasks%20Hub'
    document.querySelector('.page-blocks-inner')?.appendChild(document.createElement('div'))
    await Promise.resolve()

    expect(document.documentElement.classList.contains('latm-tasks-hub-route')).toBe(true)
    expect(document.querySelector('#main-content-container [data-latm-mount="tasks-hub"]')).not.toBeNull()
    expect(
      (document.querySelector('#main-content-container .page') as HTMLElement).classList.contains('latm-hub-page')
    ).toBe(true)

    // Leaving the route drops the pre-hide class on the next mutation.
    window.location.hash = '#/page/notes'
    document.querySelector('.page-blocks-inner')?.appendChild(document.createElement('div'))
    await Promise.resolve()
    expect(document.documentElement.classList.contains('latm-tasks-hub-route')).toBe(false)

    observer.destroy()
    inlinePills.destroy()
    sidebarShortcut.destroy()
  })

  it('keeps the native page pre-hidden but waits to mount while Logseq still shows the previous page', () => {
    window.location.hash = '#/page/tasks%20hub'
    const title = document.querySelector('.ls-page-title .title') as HTMLElement
    title.textContent = 'Tasks/(T-42) Call dad'

    expect(manager.syncHubRoute()).toBe(true)
    expect(document.documentElement.classList.contains('latm-tasks-hub-route')).toBe(true)
    expect(document.querySelector('[data-latm-mount="tasks-hub"]')).toBeNull()

    title.textContent = 'Tasks Hub'
    expect(manager.syncHubRoute()).toBe(true)
    expect(document.querySelector('[data-latm-mount="tasks-hub"]')).not.toBeNull()

    manager.destroy()
    expect(document.documentElement.classList.contains('latm-tasks-hub-route')).toBe(false)
  })

  it('pre-hides every native [[Tasks Hub]] section except plugin mounts via the route class', () => {
    expect(STYLES).toMatch(
      /html\.latm-tasks-hub-route #main-content-container :is\([^)]*\.page-blocks-inner[^)]*\.references[^)]*\):not\(\[data-latm-mount\] \*\)/
    )
  })

  it('mounts the Hub only on [[Tasks Hub]], never on the [[Tasks]] namespace page', async () => {
    currentPage = { originalName: 'Tasks', name: 'tasks' }
    await manager.sync()
    expect(document.querySelector('[data-latm-mount="tasks-hub"]')).toBeNull()

    currentPage = { originalName: 'Tasks Hub', name: 'tasks hub' }
    await manager.sync()
    expect(document.querySelector('[data-latm-mount="tasks-hub"]')).not.toBeNull()
  })

  it('opens [[Tasks Hub]] on the Tasks pane from the Task page Tasks breadcrumb', async () => {
    const openTasksHub = vi.fn()
    ctx.openTasksHub = openTasksHub
    currentPage = { originalName: task.originalName, name: task.lowerName }
    await manager.sync()

    const tasksCrumb = document.querySelector(
      '[data-latm-mount="task-header"] .latm-breadcrumb-btn'
    ) as HTMLButtonElement
    expect(tasksCrumb.textContent).toBe('Tasks')
    tasksCrumb.click()
    expect(openTasksHub).toHaveBeenLastCalledWith('tasks', false)
    tasksCrumb.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true }))
    expect(openTasksHub).toHaveBeenLastCalledWith('tasks', true)

    // Without openTasksHub the breadcrumb still targets [[Tasks Hub]], never [[Tasks]].
    ctx.openTasksHub = undefined
    tasksCrumb.click()
    expect(ctx.openPage).toHaveBeenLastCalledWith('Tasks Hub', false)
  })
})

describe('PageViewsManager (Page property hiding on Task & Project pages)', () => {
  let currentPage: { originalName?: string; name?: string } | null
  let rawPropsShown: Set<string>
  let ctx: UiContext
  let manager: PageViewsManager
  let task: TaskRecord
  let project: ProjectRecord

  function buildNestedEntityDom(): void {
    document.body.innerHTML = `
      <div id="main-content-container">
        <div class="cp__sidebar-main-content">
          <div class="page relative">
            <div class="relative">
              <div class="ls-page-title"><span class="title">Page</span></div>
              <div class="page-blocks-inner">
                <div class="w-full">
                  <div class="blocks-container flex-1">
                    <div>
                      <div class="ls-block pre-block" id="main-props-block">
                        <div class="block-content-wrapper">
                          <div class="block-content">
                            <div class="block-properties page-properties">
                              <div><span>status</span>: <span>Todo</span></div>
                            </div>
                          </div>
                        </div>
                      </div>
                      <div class="ls-block" id="main-note-block">
                        <div class="block-content-wrapper">
                          <div class="block-content">User notes</div>
                        </div>
                        <div class="block-children-container">
                          <div class="embed-page" id="nested-embed">
                            <div class="ls-block pre-block">
                              <div class="block-properties page-properties" id="embed-props"></div>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
              <div class="add-block">Add a block</div>
            </div>
            <div class="references page-linked mt-6">
              <div class="foldable-title"><h2>Linked References</h2></div>
              <div class="references-blocks">
                <div class="ls-block pre-block">
                  <div class="block-properties page-properties" id="ref-props"></div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
      <div id="right-sidebar">
        <div class="sidebar-item" data-test-item="task">
          <div class="sidebar-item-header">
            <a class="page-ref" data-ref="Tasks/(T-42) Call dad">Tasks/(T-42) Call dad</a>
          </div>
          <div class="sidebar-item-content">
            <div class="blocks-container">
              <div>
                <div class="ls-block pre-block" id="sidebar-task-props">
                  <div class="block-properties page-properties">status:: Todo</div>
                </div>
                <div class="ls-block" id="sidebar-task-note">Note</div>
              </div>
            </div>
          </div>
        </div>
        <div class="sidebar-item" data-test-item="project">
          <div class="sidebar-item-header">
            <a class="page-ref" data-ref="Projects/(P-5) Q4 Launch">Projects/(P-5) Q4 Launch</a>
          </div>
          <div class="sidebar-item-content">
            <div class="blocks-container">
              <div>
                <div class="ls-block pre-block" id="sidebar-proj-props">
                  <div class="block-properties page-properties">status:: Active</div>
                </div>
              </div>
            </div>
          </div>
        </div>
        <div class="sidebar-item" data-test-item="regular">
          <div class="sidebar-item-header">
            <a class="page-ref" data-ref="Notes/Regular">Notes/Regular</a>
          </div>
          <div class="sidebar-item-content">
            <div class="blocks-container">
              <div>
                <div class="ls-block pre-block" id="sidebar-regular-props">
                  <div class="block-properties page-properties">type:: Note</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    `
  }

  beforeEach(() => {
    task = makeTask()
    project = makeProject()
    currentPage = { originalName: task.originalName, name: task.lowerName }
    rawPropsShown = new Set()

    ;(globalThis as unknown as { logseq: unknown }).logseq = {
      Editor: {
        getCurrentPage: vi.fn(async () => currentPage),
        exitEditingMode: vi.fn(),
      },
    }

    buildNestedEntityDom()

    ctx = createMockUiContext({
      store: createMockStore({
        tasks: [task],
        projects: [project],
        settings: { hideRawPropertiesOnEntityPages: true },
        version: 1,
        statusHistory: {
          'T-42': [
            { at: 'Nov 20th, 2026 09:00', from: null, to: 'Todo' },
            { at: 'Nov 21st, 2026 10:00', from: 'Todo', to: 'In Progress' },
            { at: 'Nov 22nd, 2026 11:00', from: 'In Progress', to: 'Todo' },
          ],
        },
      }),
      openTasksHub: (pane = 'tasks', shiftKey = false) => {
        if (!shiftKey) {
          manager.setHubPane(pane)
        }
        ctx.openPage('Tasks Hub', shiftKey)
      },
      isRawPropsShownForPage: (lower: string) => rawPropsShown.has(lower),
      toggleRawPropsForPage: (lower: string) => {
        if (rawPropsShown.has(lower)) rawPropsShown.delete(lower)
        else rawPropsShown.add(lower)
        manager.refreshMounted()
      },
    })

    manager = new PageViewsManager(ctx)
  })

  afterEach(() => {
    manager.destroy()
    document.body.innerHTML = ''
    delete (globalThis as unknown as { logseq?: unknown }).logseq
  })

  it('includes CSS selectors for nested page properties and class fallback', () => {
    expect(STYLES).toContain('.latm-hide-page-props')
    expect(STYLES).toContain('.pre-block')
    expect(STYLES).toContain('.page-properties')
    expect(STYLES).toContain(':has(')
    expect(STYLES).toContain('.latm-hidden-raw-props-block')
  })

  it('hides nested Block 1 page properties on Task and Project pages without affecting notes, embeds, or references', async () => {
    await manager.sync()

    const pageEl = document.querySelector('#main-content-container .page') as HTMLElement
    const mainPropsBlock = document.querySelector('#main-props-block') as HTMLElement
    const mainNoteBlock = document.querySelector('#main-note-block') as HTMLElement
    const embedProps = document.querySelector('#embed-props') as HTMLElement
    const embedBlock = embedProps.closest('.ls-block') as HTMLElement
    const refProps = document.querySelector('#ref-props') as HTMLElement
    const refBlock = refProps.closest('.ls-block') as HTMLElement

    expect(pageEl.classList.contains('latm-hide-page-props')).toBe(true)
    expect(pageEl.classList.contains('latm-hide-raw-props')).toBe(true)
    expect(mainPropsBlock.classList.contains('latm-hidden-raw-props-block')).toBe(true)
    expect(mainNoteBlock.classList.contains('latm-hidden-raw-props-block')).toBe(false)
    expect(embedBlock.classList.contains('latm-hidden-raw-props-block')).toBe(false)
    expect(refBlock.classList.contains('latm-hidden-raw-props-block')).toBe(false)

    // Navigate to Project page
    currentPage = { originalName: project.originalName, name: project.lowerName }
    await manager.sync()

    expect(pageEl.classList.contains('latm-hide-page-props')).toBe(true)
    expect(pageEl.classList.contains('latm-hide-raw-props')).toBe(true)
    expect(mainPropsBlock.classList.contains('latm-hidden-raw-props-block')).toBe(true)

    // Toggle "Show Raw Properties" on Project page
    ctx.toggleRawPropsForPage(project.lowerName)
    expect(pageEl.classList.contains('latm-hide-page-props')).toBe(false)
    expect(pageEl.classList.contains('latm-hide-raw-props')).toBe(false)
    expect(mainPropsBlock.classList.contains('latm-hidden-raw-props-block')).toBe(false)

    // Toggle back, then test global setting hideRawPropertiesOnEntityPages: false
    ctx.toggleRawPropsForPage(project.lowerName)
    expect(mainPropsBlock.classList.contains('latm-hidden-raw-props-block')).toBe(true)

    ctx.store.settings = { ...DEFAULT_SETTINGS, hideRawPropertiesOnEntityPages: false }
    manager.refreshMounted()
    expect(pageEl.classList.contains('latm-hide-page-props')).toBe(false)
    expect(pageEl.classList.contains('latm-hide-raw-props')).toBe(false)
    expect(mainPropsBlock.classList.contains('latm-hidden-raw-props-block')).toBe(false)

    // Re-enable setting and navigate to a regular page -> cleans up all classes
    ctx.store.settings = { ...DEFAULT_SETTINGS, hideRawPropertiesOnEntityPages: true }
    manager.refreshMounted()
    expect(mainPropsBlock.classList.contains('latm-hidden-raw-props-block')).toBe(true)

    currentPage = { originalName: 'Daily Notes', name: 'daily notes' }
    await manager.sync()
    expect(pageEl.classList.contains('latm-hide-page-props')).toBe(false)
    expect(pageEl.classList.contains('latm-hide-raw-props')).toBe(false)
    expect(mainPropsBlock.classList.contains('latm-hidden-raw-props-block')).toBe(false)
  })

  it('hides pure .block-properties Block 1 without .pre-block, while preserving prose Block 1', async () => {
    const blocksContainer = document.querySelector('#main-content-container .blocks-container > div') as HTMLElement
    blocksContainer.innerHTML = `
      <div class="ls-block" id="pure-block-props">
        <div class="block-content"><div class="block-properties">status:: Todo</div></div>
      </div>
      <div class="ls-block" id="second-block">
        <div class="block-content">Notes</div>
      </div>
    `

    await manager.sync()
    const purePropsBlock = document.querySelector('#pure-block-props') as HTMLElement
    const secondBlock = document.querySelector('#second-block') as HTMLElement
    expect(purePropsBlock.classList.contains('latm-hidden-raw-props-block')).toBe(true)
    expect(secondBlock.classList.contains('latm-hidden-raw-props-block')).toBe(false)

    // Manually created page whose Block 1 is prose (with an inline block property) and hasPropertiesBlock: false
    task.hasPropertiesBlock = false
    task.rawBlock1Content = 'Some user prose\ninline-prop:: value'
    blocksContainer.innerHTML = `
      <div class="ls-block" id="prose-block-1">
        <div class="block-content">Some user prose <div class="block-properties">inline-prop:: value</div></div>
      </div>
    `
    manager.refreshMounted()
    const pageEl = document.querySelector('#main-content-container .page') as HTMLElement
    const proseBlock = document.querySelector('#prose-block-1') as HTMLElement
    expect(pageEl.classList.contains('latm-hide-page-props')).toBe(true)
    expect(pageEl.classList.contains('latm-hide-raw-props')).toBe(false)
    expect(proseBlock.classList.contains('latm-hidden-raw-props-block')).toBe(false)
  })

  it('hides page properties for Task and Project items in Right Sidebar without affecting regular pages, and cleans up on destroy', async () => {
    await manager.sync()

    const sidebarTask = document.querySelector('[data-test-item="task"]') as HTMLElement
    const sidebarProj = document.querySelector('[data-test-item="project"]') as HTMLElement
    const sidebarRegular = document.querySelector('[data-test-item="regular"]') as HTMLElement
    const sidebarTaskProps = document.querySelector('#sidebar-task-props') as HTMLElement
    const sidebarTaskNote = document.querySelector('#sidebar-task-note') as HTMLElement
    const sidebarProjProps = document.querySelector('#sidebar-proj-props') as HTMLElement
    const sidebarRegularProps = document.querySelector('#sidebar-regular-props') as HTMLElement

    expect(sidebarTask.classList.contains('latm-hide-page-props')).toBe(true)
    expect(sidebarTask.classList.contains('latm-hide-raw-props')).toBe(true)
    expect(sidebarTaskProps.classList.contains('latm-hidden-raw-props-block')).toBe(true)
    expect(sidebarTaskNote.classList.contains('latm-hidden-raw-props-block')).toBe(false)

    expect(sidebarProj.classList.contains('latm-hide-page-props')).toBe(true)
    expect(sidebarProj.classList.contains('latm-hide-raw-props')).toBe(true)
    expect(sidebarProjProps.classList.contains('latm-hidden-raw-props-block')).toBe(true)

    expect(sidebarRegular.classList.contains('latm-hide-page-props')).toBe(false)
    expect(sidebarRegular.classList.contains('latm-hide-raw-props')).toBe(false)
    expect(sidebarRegularProps.classList.contains('latm-hidden-raw-props-block')).toBe(false)

    // Per-page Show Raw Properties also updates Right Sidebar item immediately
    ctx.toggleRawPropsForPage(project.lowerName)
    expect(sidebarProj.classList.contains('latm-hide-page-props')).toBe(false)
    expect(sidebarProjProps.classList.contains('latm-hidden-raw-props-block')).toBe(false)

    manager.destroy()
    expect(sidebarTask.classList.contains('latm-hide-page-props')).toBe(false)
    expect(sidebarTask.classList.contains('latm-hide-raw-props')).toBe(false)
    expect(document.querySelectorAll('.latm-hidden-raw-props-block').length).toBe(0)
  })

  it('infers hasPropertiesBlock from page fallback properties when pre-block query misses a page', async () => {
    ;(globalThis as unknown as { logseq: unknown }).logseq = {
      App: {
        getUserConfigs: vi.fn(async () => ({ preferredDateFormat: 'MMM do, yyyy', preferredStartOfWeek: 0 })),
      },
      Editor: {
        getAllPages: vi.fn(async () => [
          {
            uuid: 't-1',
            originalName: 'Tasks/(T-1) Missed Preblock',
            name: 'tasks/(t-1) missed preblock',
            properties: { status: 'Todo' },
          },
          {
            uuid: 'p-1',
            originalName: 'Projects/(P-1) Empty Props',
            name: 'projects/(p-1) empty props',
            properties: { id: 123 },
          },
        ]),
      },
      DB: {
        datascriptQuery: vi.fn(async () => []),
      },
    }

    const store = new TaskManagerStore()
    await store.hydrate()

    expect(store.getTask('Tasks/(T-1) Missed Preblock')?.hasPropertiesBlock).toBe(true)
    expect(store.getProject('Projects/(P-1) Empty Props')?.hasPropertiesBlock).toBe(false)
  })

  it('renders a direct trashcan delete button instead of the triple-dot overflow menu on Task and Project headers', async () => {
    // Task page
    await manager.sync()
    const taskMount = document.querySelector('[data-latm-mount="task-header"]') as HTMLElement
    expect(taskMount.querySelector('[aria-label="Task actions"]')).toBeNull()
    const taskDeleteBtn = taskMount.querySelector('[aria-label="Delete Task"]') as HTMLButtonElement | null
    expect(taskDeleteBtn).not.toBeNull()
    taskDeleteBtn!.click()
    expect(ctx.openConfirmDeleteTask).toHaveBeenCalledWith(task)

    // Project page
    currentPage = { originalName: project.originalName, name: project.lowerName }
    await manager.sync()
    const projMount = document.querySelector('[data-latm-mount="project-header"]') as HTMLElement
    expect(projMount.querySelector('[aria-label="Project actions"]')).toBeNull()
    const projDeleteBtn = projMount.querySelector('[aria-label="Delete Project"]') as HTMLButtonElement | null
    expect(projDeleteBtn).not.toBeNull()
    projDeleteBtn!.click()
    expect(ctx.openConfirmDeleteProject).toHaveBeenCalledWith(project)
  })

  it('persists Tasks and Projects view settings in [[Tasks]] metadata and restores them across a simulated Logseq restart', async () => {
    let persistedBlockContent = ''
    const makeMockLogseq = () => ({
      App: {
        getCurrentGraph: vi.fn(async () => ({ url: 'graph-persist-views' })),
        getUserConfigs: vi.fn(async () => ({ preferredDateFormat: 'MMM do, yyyy', preferredStartOfWeek: 0 })),
      },
      DB: {
        datascriptQuery: vi.fn(async () => []),
      },
      Editor: {
        getCurrentPage: vi.fn(async () => ({ originalName: 'Tasks Hub', name: 'tasks hub' })),
        exitEditingMode: vi.fn(),
        getAllPages: vi.fn(async () => [
          { uuid: 'p-tasks', name: 'tasks', originalName: 'Tasks' },
          {
            uuid: 'p-p5',
            name: 'projects/(p-5) q4 launch',
            originalName: 'Projects/(P-5) Q4 Launch',
            properties: { status: 'Backlog' },
          },
          {
            uuid: 'p-t42',
            name: 'tasks/(t-42) call dad',
            originalName: 'Tasks/(T-42) Call dad',
            properties: { status: 'Todo' },
          },
        ]),
        getPage: vi.fn(async (name: string) =>
          name.toLowerCase() === 'tasks' ? { uuid: 'p-tasks', name: 'tasks' } : null
        ),
        getPageBlocksTree: vi.fn(async (uuid: string) =>
          uuid === 'p-tasks'
            ? [{ uuid: 'blk-tasks-state', content: persistedBlockContent }]
            : []
        ),
        updateBlock: vi.fn(async (uuid: string, content: string) => {
          if (uuid === 'blk-tasks-state') {
            persistedBlockContent = content
          }
        }),
        appendBlockInPage: vi.fn(async (_pageUuid: string, content: string) => {
          persistedBlockContent = content
        }),
      },
    })

    // Session 1: Hydrate store, mount Hub, set Tasks -> Table and Projects -> Backlog + Grid
    ;(globalThis as unknown as { logseq: unknown }).logseq = makeMockLogseq()
    const store1 = new TaskManagerStore()
    await store1.hydrate()

    const ctx1: UiContext = {
      ...ctx,
      store: store1,
      saveGraphState: (patch, opts) => store1.updateGraphState(patch, opts),
    }
    const mgr1 = new PageViewsManager(ctx1)
    await mgr1.sync()

    ;(document.querySelector('[data-latm-task-view="table"]') as HTMLButtonElement).click()
    expect(document.querySelector('.latm-task-table-header')).not.toBeNull()

    ;(document.querySelector('[data-latm-pane="projects"]') as HTMLButtonElement).click()
    ;(document.querySelector('[data-latm-project-preset="backlog"]') as HTMLButtonElement).click()
    ;(document.querySelector('[data-latm-proj-view="grid"]') as HTMLButtonElement).click()

    expect(document.querySelector('.latm-proj-card-title')?.textContent).toBe('Q4 Launch')

    // Hub clicks are persisted only to the debounced `latm-hub-view` block (S3.3):
    // flush the debounce + serialized write queue on [[Tasks]].
    await store1.flushPendingWrites()
    expect(persistedBlockContent).toContain('<!-- latm-hub-view:')
    expect(persistedBlockContent).not.toContain('latm-state:')
    expect(persistedBlockContent).toContain('"activePane":"projects"')
    expect(persistedBlockContent).toContain('"viewMode":"grid"')
    mgr1.destroy()

    // Session 2: Simulate Logseq restart with fresh TaskManagerStore and PageViewsManager
    ;(globalThis as unknown as { logseq: unknown }).logseq = makeMockLogseq()
    const store2 = new TaskManagerStore()
    await store2.hydrate()

    const ctx2: UiContext = {
      ...ctx,
      store: store2,
      saveGraphState: (patch, opts) => store2.updateGraphState(patch, opts),
    }
    const mgr2 = new PageViewsManager(ctx2)
    await mgr2.sync()

    // Projects pane opens directly on Backlog + Grid
    const projectsTab = document.querySelector('[data-latm-pane="projects"]') as HTMLButtonElement
    const backlogTab = document.querySelector(
      '[data-latm-project-preset="backlog"]'
    ) as HTMLButtonElement
    const gridBtn = document.querySelector('[data-latm-proj-view="grid"]') as HTMLButtonElement
    expect(projectsTab.classList.contains('latm-seg-btn-active')).toBe(true)
    expect(backlogTab.classList.contains('latm-preset-tab-active')).toBe(true)
    expect(gridBtn.classList.contains('latm-view-toggle-btn-active')).toBe(true)
    expect(document.querySelector('.latm-proj-card-title')?.textContent).toBe('Q4 Launch')

    // Switching back to Tasks restores Table view
    ;(document.querySelector('[data-latm-pane="tasks"]') as HTMLButtonElement).click()
    const taskTableBtn = document.querySelector('[data-latm-task-view="table"]') as HTMLButtonElement
    expect(taskTableBtn.classList.contains('latm-view-toggle-btn-active')).toBe(true)
    expect(document.querySelector('.latm-task-table-header')).not.toBeNull()

    mgr2.destroy()
  })
})

describe('PageViewsManager (Right Sidebar Compact Tasks Hub)', () => {
  let currentPage: { originalName?: string; name?: string } | null
  let exitEditingModeSpy: ReturnType<typeof vi.fn>
  let saveGraphStateSpy: Mock<NonNullable<UiContext['saveGraphState']>>
  let ensureHydratedSpy: Mock<NonNullable<UiContext['ensureHydrated']>>
  let task: TaskRecord
  let project: ProjectRecord
  let ctx: UiContext
  let manager: PageViewsManager

  function buildSidebarTasksItem(opts?: {
    itemType?: 'page' | 'block'
    title?: string
    panelId?: string
    usePageTitleClass?: boolean
  }): HTMLElement {
    const itemType = opts?.itemType ?? 'page'
    const title = opts?.title ?? 'Tasks Hub'
    const panelId = opts?.panelId ?? 'sidebar-panel-content-0'
    const item = document.createElement('div')
    item.className = `flex sidebar-item content color-level rounded-md shadow-lg item-type-${itemType}`
    item.innerHTML = `
      <div class="flex flex-col w-full relative">
        <div class="flex flex-row justify-between pr-2 sidebar-item-header">
          <button id="sidebar-panel-header-0" type="button" class="sidebar-collapse-btn">
            <div class="flex items-center page-title"><span>${title}</span></div>
          </button>
          <button type="button" class="sidebar-close-btn">×</button>
        </div>
        <div role="region" id="${panelId}" class="initial">
          <div class="page relative">
            <div class="relative">
              <div class="ls-page-title"><span class="title">${title}</span></div>
              <div class="page-blocks-inner">
                <div class="ls-block">
                  <textarea class="native-sidebar-tasks-editor"></textarea>
                </div>
              </div>
              <div class="add-block">Add a block</div>
            </div>
            <div class="page-hierarchy mt-6">
              <div class="foldable-title"><h2>Hierarchy</h2></div>
              <div class="page-hierarchy-links">Tasks/(T-42) Call dad</div>
            </div>
            <div class="references page-linked mt-6">
              <div class="foldable-title"><h2>2 Linked References</h2></div>
              <div class="references-blocks">Ref content</div>
            </div>
          </div>
        </div>
      </div>
    `
    if (opts?.usePageTitleClass === false) {
      const titleDiv = item.querySelector('.page-title')
      titleDiv?.remove()
    }
    return item
  }

  beforeEach(() => {
    task = makeTask()
    project = makeProject()
    currentPage = { originalName: 'Daily Notes', name: 'daily notes' }
    exitEditingModeSpy = vi.fn()
    saveGraphStateSpy = vi.fn()
    ensureHydratedSpy = vi.fn()

    ;(globalThis as unknown as { logseq: unknown }).logseq = {
      Editor: {
        getCurrentPage: vi.fn(async () => currentPage),
        exitEditingMode: exitEditingModeSpy,
      },
    }

    document.body.innerHTML = `
      <div id="left-sidebar">
        <div class="nav-header"></div>
      </div>
      <div id="main-content-container">
        <div class="cp__sidebar-main-content">
          <div class="page relative">
            <div class="relative">
              <div class="ls-page-title"><span class="title">Daily Notes</span></div>
              <div class="page-blocks-inner"></div>
            </div>
          </div>
        </div>
      </div>
      <div id="right-sidebar">
        <div class="sidebar-item-list">
          <div class="sidebar-item item-type-page" data-test-item="regular">
            <div class="sidebar-item-header">
              <a class="page-ref" data-ref="Notes/Regular">Notes/Regular</a>
            </div>
            <div role="region" id="sidebar-panel-content-1">
              <div class="page relative">
                <div class="page-blocks-inner">
                  <textarea class="regular-sidebar-editor"></textarea>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    `

    ctx = createMockUiContext({
      store: createMockStore({
        tasks: [task],
        projects: [project],
        settings: {
          hubViewState: {
            activePane: 'tasks',
            tasks: {
              preset: 'active',
              activeViewId: null,
              viewMode: 'table',
              showSubtasks: true,
              showClosedSubtasks: false,
              filter: {
                search: '',
                statuses: [],
                statusGroups: [],
                priorities: [],
                labels: [],
                projects: [],
                dueStates: [],
                showCompleted: false,
                groupBy: 'project',
                sortBy: 'custom',
                sortDir: 'asc',
              },
            },
            projects: {
              preset: 'active',
              activeViewId: null,
              viewMode: 'grid',
              filter: {
                search: '',
                statuses: [],
                statusGroups: [],
                priorities: [],
                labels: [],
                targetDueStates: [],
                groupBy: 'none',
                sortBy: 'default',
                sortDir: 'asc',
              },
            },
          },
        },
        version: 1,
        statusHistory: {
          'T-42': [
            { at: 'Nov 20th, 2026 09:00', from: null, to: 'Todo' },
            { at: 'Nov 21st, 2026 10:00', from: 'Todo', to: 'In Progress' },
            { at: 'Nov 22nd, 2026 11:00', from: 'In Progress', to: 'Todo' },
          ],
        },
      }),
      openTasksHub: (pane = 'tasks', shiftKey = false) => {
        if (shiftKey) {
          manager.setPendingSidebarHubPane(pane)
        } else {
          manager.setHubPane(pane)
        }
        ctx.openPage('Tasks Hub', shiftKey)
      },
      saveGraphState: saveGraphStateSpy,
      ensureHydrated: ensureHydratedSpy,
    })

    manager = new PageViewsManager(ctx)
  })

  afterEach(() => {
    manager.destroy()
    document.body.innerHTML = ''
    delete (globalThis as unknown as { logseq?: unknown }).logseq
  })

  it('mounts a compact Tasks Hub inside the collapsible right-sidebar content region and defaults to list mode', async () => {
    const sidebarList = document.querySelector('#right-sidebar .sidebar-item-list') as HTMLElement
    const tasksItem = buildSidebarTasksItem()
    sidebarList.prepend(tasksItem)

    await manager.sync()

    expect(tasksItem.classList.contains('latm-hub-page')).toBe(true)
    expect(tasksItem.classList.contains('latm-hide-hierarchy')).toBe(true)
    expect(ensureHydratedSpy).toHaveBeenCalledWith('hub-mount', { forceIfEmpty: true })

    const panelContent = tasksItem.querySelector('#sidebar-panel-content-0') as HTMLElement
    const mountEl = panelContent.querySelector('[data-latm-mount="tasks-hub"]') as HTMLElement
    expect(mountEl).not.toBeNull()
    // Mounted directly inside the collapsible region before .page-blocks-inner (not in header)
    expect(mountEl.nextElementSibling?.classList.contains('page-blocks-inner')).toBe(true)

    const hubEl = mountEl.querySelector('.latm-hub') as HTMLElement
    expect(hubEl).not.toBeNull()
    expect(hubEl.classList.contains('latm-hub-compact')).toBe(true)
    expect(hubEl.getAttribute('data-latm-hub-variant')).toBe('compact')

    // Compact sidebar defaults to list mode even when main hub is configured for table mode
    expect(hubEl.querySelector('.latm-task-table-header')).toBeNull()
    expect(hubEl.querySelector('.latm-task-row-title')?.textContent).toContain('Call dad')

    // Native Linked References inside the sidebar card are NOT misclassified as hierarchy
    expect(tasksItem.querySelector('.page-linked')?.classList.contains('latm-hidden-hierarchy-section')).toBe(false)
  })

  it('mounts synchronously in the HostDomObserver MutationObserver microtask before any debounce or getCurrentPage IPC', async () => {
    // Make getCurrentPage hang to prove right-sidebar mounting does not wait on it
    ;(globalThis as unknown as { logseq: { Editor: { getCurrentPage: ReturnType<typeof vi.fn> } } }).logseq.Editor.getCurrentPage =
      vi.fn(() => new Promise(() => {}))

    const inlinePills = new InlinePillsManager(document, {
      getEntity: () => null,
      getProject: () => null,
      getSettings: () => ctx.store.settings,
      getDateFormat: () => ctx.store.dateFormat,
      updateStatus: vi.fn(),
      openPage: vi.fn(),
    })
    const sidebarShortcut = new SidebarShortcutManager(document, vi.fn())
    const observer = new HostDomObserver(document, inlinePills, manager, sidebarShortcut)
    observer.start()

    const sidebarList = document.querySelector('#right-sidebar .sidebar-item-list') as HTMLElement
    const tasksItem = buildSidebarTasksItem()
    sidebarList.appendChild(tasksItem)

    // Flush microtask queue only (less than 80ms debounce)
    await Promise.resolve()

    expect(tasksItem.classList.contains('latm-hub-page')).toBe(true)
    const mountedHub = tasksItem.querySelector('[data-latm-mount="tasks-hub"] .latm-hub-compact')
    expect(mountedHub).not.toBeNull()

    observer.destroy()
    inlinePills.destroy()
    sidebarShortcut.destroy()
  })

  it('enforces scoped read-only guards on the sidebar Tasks card without blocking plugin UI, header buttons, or other sidebar cards', async () => {
    const sidebarList = document.querySelector('#right-sidebar .sidebar-item-list') as HTMLElement
    const tasksItem = buildSidebarTasksItem()
    sidebarList.prepend(tasksItem)

    await manager.sync()

    // 1. Clicking native area inside #sidebar-panel-content-0 is blocked
    const nativeArea = tasksItem.querySelector('.page-blocks-inner') as HTMLElement
    const nativeClick = new MouseEvent('click', { bubbles: true, cancelable: true })
    nativeArea.dispatchEvent(nativeClick)
    expect(nativeClick.defaultPrevented).toBe(true)

    // 2. Focusing native editor inside the sidebar Tasks card immediately blurs + exits editing mode
    const nativeEditor = tasksItem.querySelector('.native-sidebar-tasks-editor') as HTMLTextAreaElement
    const blurSpy = vi.spyOn(nativeEditor, 'blur')
    nativeEditor.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
    expect(blurSpy).toHaveBeenCalled()
    expect(exitEditingModeSpy).toHaveBeenCalledWith(false)

    // 3. Typing Enter inside the native area of the Tasks card is blocked
    const nativeKey = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    nativeEditor.dispatchEvent(nativeKey)
    expect(nativeKey.defaultPrevented).toBe(true)

    // 4. Clicking / typing inside the compact Tasks Hub works normally
    const searchToggle = tasksItem.querySelector('.latm-hub-compact [data-latm-open-search="true"]') as HTMLButtonElement
    searchToggle.click()
    const hubSearch = tasksItem.querySelector('.latm-hub-compact .latm-search-input') as HTMLInputElement
    expect(hubSearch).not.toBeNull()
    const hubClick = new MouseEvent('click', { bubbles: true, cancelable: true })
    hubSearch.dispatchEvent(hubClick)
    expect(hubClick.defaultPrevented).toBe(false)
    const hubKey = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    hubSearch.dispatchEvent(hubKey)
    expect(hubKey.defaultPrevented).toBe(false)

    // 5. Clicking collapse/close buttons in .sidebar-item-header is NOT blocked
    const collapseBtn = tasksItem.querySelector('.sidebar-collapse-btn') as HTMLButtonElement
    const headerClick = new MouseEvent('click', { bubbles: true, cancelable: true })
    collapseBtn.dispatchEvent(headerClick)
    expect(headerClick.defaultPrevented).toBe(false)

    // 6. Editing another regular page in #right-sidebar remains completely allowed
    const regularEditor = document.querySelector('.regular-sidebar-editor') as HTMLTextAreaElement
    const regularClick = new MouseEvent('click', { bubbles: true, cancelable: true })
    regularEditor.dispatchEvent(regularClick)
    expect(regularClick.defaultPrevented).toBe(false)
    const regularKey = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    regularEditor.dispatchEvent(regularKey)
    expect(regularKey.defaultPrevented).toBe(false)
  })

  it('status-history-only notifications never re-render the main or Sidebar Hubs (S6.1)', async () => {
    ctx.store.subscribeStatusHistory(() => manager.refreshStatusHistory())
    const sidebarList = document.querySelector('#right-sidebar .sidebar-item-list') as HTMLElement
    const tasksItem = buildSidebarTasksItem()
    sidebarList.prepend(tasksItem)

    // Main Hub + Sidebar Hub.
    currentPage = { originalName: 'Tasks Hub', name: 'tasks hub' }
    await manager.sync()
    const mainMount = document.querySelector('#main-content-container [data-latm-mount="tasks-hub"]') as HTMLElement
    const sideMount = tasksItem.querySelector('[data-latm-mount="tasks-hub"]') as HTMLElement
    const mainHubBefore = mainMount.querySelector('.latm-hub')
    const sideHubBefore = sideMount.querySelector('.latm-hub')
    expect(mainHubBefore).not.toBeNull()
    expect(sideHubBefore).not.toBeNull()

    ctx.store.notifyStatusHistory()
    expect(mainMount.querySelector('.latm-hub')).toBe(mainHubBefore)
    expect(sideMount.querySelector('.latm-hub')).toBe(sideHubBefore)

    // Task page + Sidebar Hub: the history section re-renders, the Sidebar Hub does not.
    currentPage = { originalName: task.originalName, name: task.lowerName }
    await manager.sync()
    const historySection = document.querySelector('[data-latm-mount="status-history"]') as HTMLElement
    const historyBefore = historySection.firstElementChild
    const header = document.querySelector('[data-latm-mount="task-header"]') as HTMLElement
    const headerBefore = header.firstElementChild
    expect(historyBefore).not.toBeNull()

    ctx.store.notifyStatusHistory()
    expect(historySection.firstElementChild).not.toBe(historyBefore)
    expect(header.firstElementChild).toBe(headerBefore)
    expect(sideMount.querySelector('.latm-hub')).toBe(sideHubBefore)
  })

  it('supports Main + Right Sidebar Hubs simultaneously with independent state, scoped popovers, zero DOM churn, and live store updates', async () => {
    currentPage = { originalName: 'Tasks Hub', name: 'tasks hub' }
    const sidebarList = document.querySelector('#right-sidebar .sidebar-item-list') as HTMLElement
    const tasksItem = buildSidebarTasksItem()
    sidebarList.prepend(tasksItem)

    await manager.sync()

    const mainMount = document.querySelector('#main-content-container [data-latm-mount="tasks-hub"]') as HTMLElement
    const sideMount = tasksItem.querySelector('[data-latm-mount="tasks-hub"]') as HTMLElement
    expect(mainMount).not.toBeNull()
    expect(sideMount).not.toBeNull()

    // Main Hub uses persisted table mode; Sidebar Hub uses compact list mode
    expect(mainMount.querySelector('.latm-task-table-header')).not.toBeNull()
    expect(sideMount.querySelector('.latm-task-table-header')).toBeNull()
    expect(mainMount.querySelector('.latm-hub')?.classList.contains('latm-hub-compact')).toBe(false)
    expect(sideMount.querySelector('.latm-hub')?.classList.contains('latm-hub-compact')).toBe(true)

    // Switching pane in Sidebar Hub does NOT mutate Main Hub or persist to hubViewState
    saveGraphStateSpy.mockClear()
    ;(sideMount.querySelector('[data-latm-pane="projects"]') as HTMLButtonElement).click()
    expect(saveGraphStateSpy).not.toHaveBeenCalled()
    expect(sideMount.querySelector('[data-latm-pane="projects"]')?.getAttribute('aria-selected')).toBe('true')
    expect(mainMount.querySelector('[data-latm-pane="tasks"]')?.getAttribute('aria-selected')).toBe('true')

    // Opening Filter popover in Main, then clicking Filter in Sidebar opens a Sidebar-anchored popover instead of only toggling Main closed
    ;(mainMount.querySelector('[data-latm-open-filter="true"]') as HTMLButtonElement).click()
    expect(document.querySelectorAll('[data-latm-mount="hub-popover"]').length).toBe(1)
    ;(sideMount.querySelector('[data-latm-open-filter="true"]') as HTMLButtonElement).click()
    const pop = document.querySelector('[data-latm-mount="hub-popover"]') as HTMLElement
    expect(pop).not.toBeNull()
    expect(sideMount.querySelector('[data-latm-open-filter="true"]')?.getAttribute('aria-expanded')).toBe('true')

    // Zero DOM churn on repeated sync() when store.version has not changed
    const mainHubBefore = mainMount.querySelector('.latm-hub')
    const sideHubBefore = sideMount.querySelector('.latm-hub')
    await manager.sync()
    expect(mainMount.querySelector('.latm-hub')).toBe(mainHubBefore)
    expect(sideMount.querySelector('.latm-hub')).toBe(sideHubBefore)

    // Store updates refresh both Main and Sidebar Hubs
    ctx.store.version = 2
    ctx.store.tasksByLower.set('tasks/(t-43) ship fix', {
      ...task,
      originalName: 'Tasks/(T-43) Ship fix',
      lowerName: 'tasks/(t-43) ship fix',
      ticketId: 'T-43',
      numericId: 43,
      title: 'Ship fix',
    })
    manager.refreshMounted()
    expect(mainMount.textContent).toContain('Ship fix')
    ;(sideMount.querySelector('[data-latm-pane="tasks"]') as HTMLButtonElement).click()
    expect(sideMount.textContent).toContain('Ship fix')

    // Removing the sidebar item or destroying cleans up cleanly
    tasksItem.remove()
    await manager.sync()
    manager.destroy()
    expect(document.querySelectorAll('[data-latm-mount="tasks-hub"]').length).toBe(0)
  })

  it('does not mount a compact Hub on a right-sidebar [[Tasks]] page card', async () => {
    const sidebarList = document.querySelector('#right-sidebar .sidebar-item-list') as HTMLElement
    const tasksPageItem = buildSidebarTasksItem({ itemType: 'page', title: 'Tasks' })
    sidebarList.prepend(tasksPageItem)

    await manager.sync()

    expect(tasksPageItem.classList.contains('latm-hub-page')).toBe(false)
    expect(tasksPageItem.querySelector('[data-latm-mount="tasks-hub"]')).toBeNull()
    expect(STYLES).toContain('a.page-ref[data-ref="tasks hub" i]')
    expect(STYLES).not.toContain('a.page-ref[data-ref="tasks" i]')
  })

  it('ignores non-page sidebar items titled Tasks Hub and forwards Shift+Click from left-sidebar Tasks shortcut', async () => {
    const sidebarList = document.querySelector('#right-sidebar .sidebar-item-list') as HTMLElement
    const blockItem = buildSidebarTasksItem({ itemType: 'block', title: 'Tasks Hub' })
    sidebarList.prepend(blockItem)

    await manager.sync()

    expect(blockItem.classList.contains('latm-hub-page')).toBe(false)
    expect(blockItem.querySelector('[data-latm-mount="tasks-hub"]')).toBeNull()

    // Shift+Click on left-sidebar shortcut forwards shiftKey=true
    const onOpenSpy = vi.fn()
    const shortcut = new SidebarShortcutManager(document, onOpenSpy)
    shortcut.ensureInjected()
    const btn = document.querySelector('[data-latm-mount="sidebar-tasks"]') as HTMLButtonElement
    btn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: false }))
    expect(onOpenSpy).toHaveBeenLastCalledWith(false)
    btn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true }))
    expect(onOpenSpy).toHaveBeenLastCalledWith(true)
    shortcut.destroy()

    // Pending sidebar pane from Shift+Click on Projects breadcrumb opens sidebar Hub on Projects pane
    ctx.openTasksHub?.('projects', true)
    expect(ctx.openPage).toHaveBeenCalledWith('Tasks Hub', true)
    const pageItem = buildSidebarTasksItem({ itemType: 'page', title: 'Tasks Hub' })
    sidebarList.prepend(pageItem)
    await manager.sync()
    expect(
      pageItem.querySelector('[data-latm-mount="tasks-hub"] [data-latm-pane="projects"]')?.getAttribute(
        'aria-selected'
      )
    ).toBe('true')
  })
})

describe('PageViewsManager (per-page status history block hiding & lazy load)', () => {
  const HISTORY_UUID = '6750a1b2-0000-4000-8000-000000000042'
  const ORDER_UUID = '6750a1b2-0000-4000-8000-000000000043'
  let currentPage: { originalName?: string; name?: string } | null
  let ctx: UiContext
  let manager: PageViewsManager
  let store: TaskManagerStore
  let task: TaskRecord
  let loadForEntity: Mock<TaskManagerStore['statusHistory']['loadForEntity']>

  const blocksHtml = (prefix: string) => `
    <div class="ls-block pre-block" blockid="props-uuid" id="${prefix}-props"></div>
    <div class="ls-block" blockid="note-uuid" id="${prefix}-note">
      <div class="block-content">Note</div>
      <div class="block-children-container">
        <div class="ls-block" blockid="${HISTORY_UUID}" id="${prefix}-nested-history"></div>
      </div>
    </div>
    <div class="embed-page"><div class="ls-block" blockid="${HISTORY_UUID}" id="${prefix}-embed-history"></div></div>
    <div class="ls-block" blockid="${HISTORY_UUID}" id="${prefix}-history">
      <div class="block-content"></div>
    </div>
    <div class="ls-block" blockid="${ORDER_UUID}" id="${prefix}-order">
      <div class="block-content"></div>
    </div>`

  beforeEach(() => {
    task = makeTask()
    currentPage = { originalName: task.originalName, name: task.lowerName }
    ;(globalThis as unknown as { logseq: unknown }).logseq = {
      Editor: { getCurrentPage: vi.fn(async () => currentPage), exitEditingMode: vi.fn() },
    }
    document.body.innerHTML = `
      <div id="main-content-container">
        <div class="page">
          <div class="relative"><div class="page-blocks-inner">${blocksHtml('main')}</div></div>
          <div class="references page-linked"><div class="foldable-title"><h2>Linked References</h2></div></div>
        </div>
      </div>
      <div id="right-sidebar">
        <div class="sidebar-item item-type-page" id="sidebar-task">
          <div class="sidebar-item-header">
            <a class="page-ref" data-ref="${task.originalName}">${task.originalName}</a>
          </div>
          <div class="sidebar-item-content">${blocksHtml('side')}</div>
        </div>
      </div>`
    store = createMockStore({ tasks: [task], version: 1 })
    // Simulates the first read of the task page finding its history block.
    loadForEntity = vi.mocked(store.statusHistory.loadForEntity).mockImplementation(async (e) =>
      store.statusHistory.hydrateFromBlocks(e.ticketId, [
        { uuid: 'props-uuid', content: 'status:: Todo' },
        {
          uuid: HISTORY_UUID,
          content: serializePageStatusHistoryComment([
            { at: 'Nov 20th, 2026 09:00', from: null, to: 'Todo' },
            { at: 'Nov 21st, 2026 10:00', from: 'Todo', to: 'Doing' },
          ]),
        },
      ])
    )
    ctx = createMockUiContext({ store })
    manager = new PageViewsManager(ctx)
    // Same wiring as main.ts.
    store.subscribe(() => manager.refreshMounted())
    store.subscribeStatusHistory(() => manager.refreshStatusHistory())
  })

  afterEach(() => {
    manager.destroy()
    document.body.innerHTML = ''
    delete (globalThis as unknown as { logseq?: unknown }).logseq
  })

  const byId = (id: string) => document.getElementById(id) as HTMLElement
  const isHidden = (id: string) => byId(id).classList.contains('latm-hidden-status-history-block')
  const section = () => document.querySelector('[data-latm-mount="status-history"]') as HTMLElement

  it('includes the status history and order block hiding rules in STYLES', () => {
    expect(STYLES).toMatch(
      /\.latm-hidden-status-history-block,\s*\.latm-hidden-order-block\s*\{\s*display:\s*none !important;/
    )
  })

  it('hides the task\'s latm-order block by its known UUID in main view and Right Sidebar', async () => {
    const isOrderHidden = (id: string) => byId(id).classList.contains('latm-hidden-order-block')
    await manager.sync()
    // Unknown order block uuid: nothing is hidden.
    expect(isOrderHidden('main-order')).toBe(false)

    store.upsertLocalEntity({ ...task, order: 'a0', orderBlockUuid: ORDER_UUID })
    await manager.sync()
    manager.syncRightSidebarPages()
    for (const prefix of ['main', 'side']) {
      expect(isOrderHidden(`${prefix}-order`)).toBe(true)
      expect(isOrderHidden(`${prefix}-history`)).toBe(false)
      expect(isOrderHidden(`${prefix}-note`)).toBe(false)
    }

    // Rank cleared (block removed): the class goes away again.
    store.upsertLocalEntity({ ...task, order: null, orderBlockUuid: null })
    await manager.sync()
    expect(isOrderHidden('main-order')).toBe(false)
  })

  it('lazily loads on first open, shows a loading state, then hides the history block by UUID', async () => {
    // One shared pending read, like the real store's in-flight load deduplication.
    let finishLoad: () => void = () => {}
    const pending = new Promise<boolean>((resolve) => {
      finishLoad = () =>
        resolve(
          store.statusHistory.hydrateFromBlocks(task.ticketId, [
            {
              uuid: HISTORY_UUID,
              content: serializePageStatusHistoryComment([
                { at: 'Nov 20th, 2026 09:00', from: null, to: 'Todo' },
              ]),
            },
          ])
        )
    })
    loadForEntity.mockImplementation(() => pending)
    await manager.sync()

    expect(loadForEntity).toHaveBeenCalledWith(task)
    expect(isHidden('main-history')).toBe(false)
    expect(section().querySelector('.latm-status-history-count')?.textContent).toBe('…')
    ;(section().querySelector('.latm-status-history-header') as HTMLElement).click()
    expect(section().textContent).toContain('Loading status history…')
    expect(section().textContent).not.toContain('No transitions recorded yet')

    finishLoad()
    await Promise.resolve()
    await Promise.resolve()

    expect(isHidden('main-history')).toBe(true)
    expect(section().querySelector('.latm-status-history-count')?.textContent).toBe('1')
    expect(section().querySelectorAll('[data-latm-status-history-row]').length).toBe(1)
    expect(section().textContent).not.toContain('Loading')

    // Loaded: further syncs never reload.
    const calls = loadForEntity.mock.calls.length
    await manager.sync()
    manager.refreshMounted()
    expect(loadForEntity).toHaveBeenCalledTimes(calls)
  })

  it('hides only top-level history blocks in main view and Right Sidebar, and cleans up', async () => {
    await manager.sync()
    await Promise.resolve()

    for (const prefix of ['main', 'side']) {
      expect(isHidden(`${prefix}-history`)).toBe(true)
      expect(isHidden(`${prefix}-props`)).toBe(false)
      expect(isHidden(`${prefix}-note`)).toBe(false)
      expect(isHidden(`${prefix}-nested-history`)).toBe(false)
      expect(isHidden(`${prefix}-embed-history`)).toBe(false)
    }

    // Zero churn: repeated scans leave the class attribute untouched.
    const observer = new MutationObserver(() => {})
    observer.observe(document.body, { attributes: true, subtree: true, attributeFilter: ['class'] })
    await manager.sync()
    manager.syncRightSidebarPages()
    expect(observer.takeRecords().filter((r) => (r.target as HTMLElement).id?.endsWith('history'))).toEqual([])
    observer.disconnect()

    // Leaving the entity page strips the main-view class.
    currentPage = { originalName: 'Daily Notes', name: 'daily notes' }
    await manager.sync()
    expect(isHidden('main-history')).toBe(false)
    expect(isHidden('side-history')).toBe(true)

    manager.destroy()
    expect(document.querySelectorAll('.latm-hidden-status-history-block').length).toBe(0)
  })

  it('history-only notifications refresh the entity page section without bumping store.version (S6.1)', async () => {
    await manager.sync()
    await Promise.resolve()
    expect(section().querySelector('.latm-status-history-count')?.textContent).toBe('2')
    const header = document.querySelector('[data-latm-mount="task-header"]') as HTMLElement
    const headerChild = header.firstElementChild
    const version = store.version

    // A write landing for this entity (e.g. its status changed from the Hub).
    store.statusHistory.hydrateFromBlocks(task.ticketId, [
      {
        uuid: HISTORY_UUID,
        content: serializePageStatusHistoryComment([
          { at: 'Nov 20th, 2026 09:00', from: null, to: 'Todo' },
          { at: 'Nov 21st, 2026 10:00', from: 'Todo', to: 'Doing' },
          { at: 'Nov 22nd, 2026 11:00', from: 'Doing', to: 'Done' },
        ]),
      },
    ])

    expect(store.version).toBe(version)
    expect(section().querySelector('.latm-status-history-count')?.textContent).toBe('3')
    // The entity header is not rebuilt for a history-only change.
    expect(header.firstElementChild).toBe(headerChild)
    expect(isHidden('main-history')).toBe(true)
    expect(isHidden('side-history')).toBe(true)
  })

  it('unmountMain via graph change strips the class from the main view', async () => {
    await manager.sync()
    await Promise.resolve()
    expect(isHidden('main-history')).toBe(true)
    manager.resetForGraphChange()
    expect(isHidden('main-history')).toBe(false)
  })
})

describe('PageViewsManager (B2.4: first task on an empty Project page)', () => {
  const PROJECT_NAME = 'Projects/(P-1) Launch'
  let restore: (() => void) | null = null
  let manager: PageViewsManager | null = null

  afterEach(() => {
    manager?.destroy()
    manager = null
    restore?.()
    restore = null
    document.body.innerHTML = ''
    vi.restoreAllMocks()
  })

  /** The status group (`status:<name>`) the task's row renders under on the Project page. */
  function renderedGroupOf(ticketId: string): string | null {
    const row = document.querySelector(
      `[data-latm-mount="project-header"] [data-latm-task-ticket="${ticketId}"]`
    )
    return row?.closest('[data-latm-group-key]')?.getAttribute('data-latm-group-key') ?? null
  }

  const header = () => document.querySelector('[data-latm-mount="project-header"]')

  /** An empty Project page mounted on the fake graph, re-rendered on every store change. */
  async function mountEmptyProjectPage() {
    const fake = createFakeLogseq({
      pages: [
        { name: 'Some note', uuid: 'page-note', blocks: ['hello'] },
        { name: PROJECT_NAME, uuid: 'page-p1', blocks: ['status:: Active'] },
      ],
      currentPage: PROJECT_NAME,
    })
    restore = installFakeLogseq(fake)
    document.body.innerHTML = `
      <div id="main-content-container">
        <div class="page"><div class="relative"><div class="page-blocks-inner"></div></div></div>
      </div>`
    const store = new TaskManagerStore()
    await store.hydrate()
    const mutations = new EntityMutations(store, new TodoSyncManager(store))
    const views = new PageViewsManager(createMockUiContext({ store, mutations }))
    manager = views
    store.subscribe(() => views.refreshMounted())
    await views.sync()
    expect(header()).not.toBeNull()
    expect(header()?.querySelector('[data-latm-task-ticket]')).toBeNull() // 0 tasks
    const { task } = await mutations.createTask({ title: 'First', project: PROJECT_NAME })
    expect(renderedGroupOf(task.ticketId)).toBe('status:TODO')
    return { fake, store, mutations, task }
  }

  function expectRenderedInProgress(ticketId: string): void {
    expect(renderedGroupOf(ticketId)).toBe('status:In Progress')
    expect(header()?.textContent).toContain('0 / 1 tasks completed')
  }

  it('keeps the new status when a graph read that started before the change lands afterwards', async () => {
    const { fake, store, mutations, task } = await mountEmptyProjectPage()

    // A startup settle hydration is in flight, holding pre-change data.
    const getAllPages = fake.Editor.getAllPages
    const realGetAllPages = getAllPages.getMockImplementation()!
    let releaseRead!: () => void
    const readHeld = new Promise<void>((r) => (releaseRead = r))
    let readStarted!: () => void
    const started = new Promise<void>((r) => (readStarted = r))
    getAllPages.mockImplementationOnce(async () => {
      const pages = await realGetAllPages()
      readStarted()
      await readHeld
      return pages
    })
    const hydrating = store.hydrate()
    await started

    await mutations.updateTaskFields(task.originalName, { status: 'In Progress' })
    expectRenderedInProgress(task.ticketId)
    releaseRead()
    await hydrating
    expectRenderedInProgress(task.ticketId)
  })

  it('keeps the new status when Logseq answers a read issued after the change with the old Block 1', async () => {
    const { fake, store, mutations, task } = await mountEmptyProjectPage()
    const preChangeTree = structuredClone(await fake.Editor.getPageBlocksTree(task.originalName))
    await mutations.updateTaskFields(task.originalName, { status: 'In Progress' })
    expectRenderedInProgress(task.ticketId)

    // The write's own `DB.onChanged` refresh still gets the pre-change page from Logseq.
    fake.Editor.getPageBlocksTree.mockResolvedValueOnce(preChangeTree)
    await store.refreshPages([task.originalName])
    expectRenderedInProgress(task.ticketId)
  })
})
