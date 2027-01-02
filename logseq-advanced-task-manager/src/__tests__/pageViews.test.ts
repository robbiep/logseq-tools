import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { EntityMutations } from '../data/mutations'
import { TaskManagerStore } from '../data/store'
import { TodoSyncManager } from '../data/todoSync'
import { InlinePillsManager } from '../host/inlinePills'
import { HostDomObserver } from '../host/observer'
import { PageViewsManager } from '../host/pageViews'
import { SidebarShortcutManager } from '../host/sidebar'
import { serializeBlock1MetaComment } from '../model/latmBlock1'
import { block1RecordFields } from '../model/properties'
import type { ProjectRecord, TaskRecord } from '../model/types'
import { DEFAULT_SETTINGS } from '../model/workflows'
import { STYLES } from '../styles'
import type { UiContext } from '../ui/context'
import { closeAllPopovers, hasAnyActivePopover, isPopoverOpen, POPOVER_KEYS } from '../ui/popoverManager'
import {
  createMockStore,
  createMockUiContext,
  createProjectRecord,
  createTaskRecord,
} from './helpers/factories'
import { createFakeLogseq, installFakeLogseq } from './helpers/logseqFake'
import { FakeResizeObserver } from './helpers/resizeObserver'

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

/** The Tasks section's `Show Closed sub-tasks`, in its Display popover (main view header). */
function withDisplayShowClosed<T>(fn: (chk: HTMLInputElement) => T): T {
  const btn = document.querySelector<HTMLButtonElement>(
    '[data-latm-mount="project-header"] [data-latm-tasks-display-btn]'
  )!
  btn.click()
  try {
    return fn(document.querySelector<HTMLInputElement>('[data-latm-show-closed-subtasks]')!)
  } finally {
    closeAllPopovers()
  }
}
const isShowClosed = () => withDisplayShowClosed((chk) => chk.checked)
const setShowClosed = (on: boolean) =>
  withDisplayShowClosed((chk) => {
    chk.checked = on
    chk.dispatchEvent(new Event('change'))
  })

describe('PageViewsManager (Hierarchy hiding & Hub read-only behavior)', () => {
  let currentPage: { originalName?: string; name?: string } | null
  let exitEditingModeSpy: ReturnType<typeof vi.fn>
  let ctx: UiContext
  let manager: PageViewsManager
  let task: TaskRecord
  let project: ProjectRecord

  beforeEach(() => {
    task = makeTask()
    // Tasks section saved expanded (RED-12), so its Display popover is reachable.
    project = { ...makeProject(), tasksExpanded: true }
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

    // Customize the Project's list (Show Closed sub-tasks on), saved per graph.
    ctx.store.lastHydratedGraphUrl = 'graph-a'
    currentPage = { originalName: project.originalName, name: project.lowerName }
    await manager.sync()
    setShowClosed(true)
    expect(isShowClosed()).toBe(true)

    // Customize per-task UI state (status history expanded). The Subtasks toggle is graph state
    // (RED-12 `tasksExpanded`), not per-view UI state.
    currentPage = { originalName: task.originalName, name: task.lowerName }
    await manager.sync()
    ;(document.querySelector('.latm-status-history-header') as HTMLElement).click()
    expect(
      document.querySelector('.latm-status-history-header')?.getAttribute('aria-expanded')
    ).toBe('true')

    manager.resetForGraphChange()
    ctx.store.lastHydratedGraphUrl = 'graph-b'

    expect(document.querySelector('[data-latm-mount="task-header"]')).toBeNull()
    expect(document.querySelector('[data-latm-mount="status-history"]')).toBeNull()
    expect(pageEl.classList.contains('latm-hide-hierarchy')).toBe(false)
    expect(pageEl.classList.contains('latm-hidden-native-title')).toBe(false)

    // Same page names in the next graph start from fresh UI state.
    await manager.sync()
    expect(document.querySelector('[data-latm-mount="task-header"]')).not.toBeNull()
    expect(
      document.querySelector('.latm-status-history-header')?.getAttribute('aria-expanded')
    ).toBe('false')

    currentPage = { originalName: project.originalName, name: project.lowerName }
    await manager.sync()
    expect(isShowClosed()).toBe(false)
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
      getEntityByUuid: () => null,
      getEntitiesByTicketId: () => [],
      getProject: () => null,
      getSettings: () => ctx.store.settings,
      getDateFormat: () => ctx.store.dateFormat,
      updateStatus: vi.fn(),
      openPage: vi.fn(),
    })
    const sidebarShortcut = new SidebarShortcutManager(document, vi.fn(), vi.fn())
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

  it('opens a pending temporary view when the Hub mounts, unless its navigation was cancelled (F1.6)', () => {
    const title = document.querySelector('.ls-page-title .title') as HTMLElement
    title.textContent = 'Tasks Hub'
    const req = { pane: 'tasks' as const, property: 'status' as const, value: 'Todo' }

    // Failed navigation: the request is cancelled, so a later Hub open shows the normal view.
    manager.openHubTempView(req)
    manager.cancelPendingTempView(req)
    window.location.hash = '#/page/Tasks%20Hub'
    expect(manager.syncHubRoute()).toBe(true)
    expect(document.querySelector('[data-latm-temp-view]')).toBeNull()

    // Leave the Hub, then a successful open applies the request on mount.
    window.location.hash = '#/page/notes'
    manager.syncHubRoute()
    manager.destroy()
    manager = new PageViewsManager(ctx)
    manager.openHubTempView(req)
    // Cancelling a different (older) request leaves the pending one alone.
    manager.cancelPendingTempView({ ...req })
    window.location.hash = '#/page/Tasks%20Hub'
    expect(manager.syncHubRoute()).toBe(true)
    expect(document.querySelector('[data-latm-temp-view]')?.textContent).toContain('Status: Todo')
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

  describe('no-flash Task/Project detail views (DT-7)', () => {
    const entityHash = (name: string) => `#/page/${encodeURIComponent(name)}`
    const setTitle = (text: string) => {
      ;(document.querySelector('.ls-page-title .title') as HTMLElement).textContent = text
    }
    const isPending = () => document.documentElement.classList.contains('latm-entity-route-pending')

    it('mounts the Task view from the MutationObserver microtask, before the getCurrentPage IPC', async () => {
      // The IPC never resolves: only the hash-driven fast path can mount.
      ;(globalThis as unknown as { logseq: { Editor: { getCurrentPage: unknown } } }).logseq.Editor.getCurrentPage =
        vi.fn(() => new Promise(() => {}))
      setTitle('Notes')
      window.location.hash = '#/page/Notes'
      const inlinePills = new InlinePillsManager(document, {
        getEntity: () => null,
        getEntityByUuid: () => null,
        getEntitiesByTicketId: () => [],
        getProject: () => null,
        getSettings: () => ctx.store.settings,
        getDateFormat: () => ctx.store.dateFormat,
        updateStatus: vi.fn(),
        openPage: vi.fn(),
      })
      const sidebarShortcut = new SidebarShortcutManager(document, vi.fn(), vi.fn())
      const observer = new HostDomObserver(document, inlinePills, manager, sidebarShortcut)
      observer.start()
      await Promise.resolve()

      window.location.hash = entityHash(task.originalName)
      setTitle(task.originalName)
      await Promise.resolve()

      expect(document.querySelector('#main-content-container [data-latm-mount="task-header"]')).not.toBeNull()
      expect(
        (document.querySelector('#main-content-container .page') as HTMLElement).classList.contains(
          'latm-hidden-native-title'
        )
      ).toBe(true)
      // Mounted in the same microtask, so the pre-hide is already lifted for the view.
      expect(isPending()).toBe(false)

      observer.destroy()
      inlinePills.destroy()
      sidebarShortcut.destroy()
    })

    it('pre-hides the native page while Logseq still shows the previous page, then mounts the Project view', () => {
      window.location.hash = entityHash(project.originalName)
      setTitle('Notes')

      manager.syncMainRoute()
      expect(isPending()).toBe(true)
      expect(document.querySelector('[data-latm-mount="project-header"]')).toBeNull()

      setTitle(project.originalName)
      manager.syncMainRoute()
      expect(document.querySelector('[data-latm-mount="project-header"]')).not.toBeNull()
      expect(isPending()).toBe(false)

      // Leaving for a non-entity page never pre-hides it.
      window.location.hash = '#/page/Notes'
      setTitle('Notes')
      manager.syncMainRoute()
      expect(isPending()).toBe(false)
    })

    it('keeps an unknown record pre-hidden until sync() resolves it, then shows the native page', async () => {
      const name = 'Tasks/(T-99) Not hydrated'
      window.location.hash = entityHash(name)
      setTitle(name)
      manager.syncMainRoute()
      expect(isPending()).toBe(true)

      // sync() refreshes the page from Logseq; no record exists, so the native page is shown.
      currentPage = { originalName: name, name: name.toLowerCase() }
      await manager.sync()
      expect(ctx.store.refreshPages).toHaveBeenCalledWith([name], { opened: true })
      expect(document.querySelector('[data-latm-mount="task-header"]')).toBeNull()
      expect(isPending()).toBe(false)
      // Later mutations on the same route keep showing it.
      manager.syncMainRoute()
      expect(isPending()).toBe(false)

      // A different entity route is pre-hidden again.
      window.location.hash = entityHash(task.originalName)
      setTitle('Tasks/(T-99) Not hydrated')
      manager.syncMainRoute()
      expect(isPending()).toBe(true)
    })

    it('lifts the pre-hide when sync() mounts a record the store had to load first', async () => {
      window.location.hash = entityHash(task.originalName)
      setTitle(task.originalName)
      let loaded = false
      vi.mocked(ctx.store.getEntityByPageName).mockImplementation((n) =>
        loaded ? TaskManagerStore.prototype.getEntityByPageName.call(ctx.store, n) : null
      )
      vi.mocked(ctx.store.refreshPages).mockImplementation(async () => {
        loaded = true
      })

      manager.syncMainRoute()
      expect(isPending()).toBe(true)

      currentPage = { originalName: task.originalName, name: task.lowerName }
      await manager.sync()
      expect(document.querySelector('[data-latm-mount="task-header"]')).not.toBeNull()
      expect(isPending()).toBe(false)
    })

    it('removes the pending class on destroy', () => {
      window.location.hash = entityHash(task.originalName)
      setTitle('Notes')
      manager.syncMainRoute()
      expect(isPending()).toBe(true)
      manager.destroy()
      expect(isPending()).toBe(false)
    })

    it('pre-hides every native section except plugin mounts via the entity route class', () => {
      expect(STYLES).toMatch(
        /html\.latm-entity-route-pending #main-content-container :is\([^)]*\.ls-page-title[^)]*\.page-blocks-inner[^)]*\.references[^)]*\):not\(\[data-latm-mount\] \*\)/
      )
    })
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
  it('renders a Linear-style breadcrumb with a non-interactive ticket pill (U-9)', async () => {
    currentPage = { originalName: task.originalName, name: task.lowerName }
    await manager.sync()

    const header = document.querySelector('[data-latm-mount="task-header"]') as HTMLElement
    const row = header.querySelector('.latm-identity-row') as HTMLElement
    const crumbs = Array.from(row.querySelectorAll('.latm-breadcrumb-btn')).map((b) => b.textContent)
    expect(crumbs[0]).toBe('Tasks')
    const projCrumb = row.querySelector('.latm-breadcrumb-entity') as HTMLElement
    expect(projCrumb.querySelector('.latm-ticket-pill')?.textContent).toBe(project.ticketId)
    expect(projCrumb.querySelector('.latm-breadcrumb-label')?.textContent).toBe(project.title)
    const pill = row.querySelector('.latm-breadcrumb-current .latm-ticket-pill') as HTMLElement
    expect(pill.tagName).toBe('SPAN')
    expect(pill.textContent).toBe(task.ticketId)
    // RED-1: the current crumb is the ticket pill only; the H1 is the title's only full display.
    expect(row.querySelector('.latm-breadcrumb-current')?.textContent).toBe(task.ticketId)
    expect(row.textContent).not.toContain(task.title)
    pill.click()
    expect(ctx.copyToClipboard).not.toHaveBeenCalled()
    // Title stays on its own line, below the breadcrumb.
    expect(header.querySelector('.latm-title-row .latm-entity-title')).not.toBeNull()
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

  it('reads an uncached sidebar page once as opened and mounts its header', async () => {
    const draft = createTaskRecord({ numericId: 50, title: 'Draft', uuid: 'draft-uuid' })
    const item = document.querySelector('#right-sidebar [data-test-item="task"]') as HTMLElement
    item.querySelector('.page-ref')!.setAttribute('data-ref', draft.originalName)
    item.querySelector('.page-ref')!.textContent = draft.originalName
    ctx.store.hasHydratedGraph = true
    const refresh = vi.mocked(ctx.store.refreshPages)
    const header = () => item.querySelector('[data-latm-mount="task-header"]')

    manager.syncRightSidebarPages()
    manager.syncRightSidebarPages()
    await Promise.resolve()
    expect(refresh.mock.calls).toEqual([[[draft.originalName], { opened: true }]])
    expect(header()).toBeNull()

    // Another item of the same page: this time the read finds it.
    const other = item.cloneNode(true) as HTMLElement
    item.replaceWith(other)
    refresh.mockImplementation(async () => ctx.store.upsertLocalEntity(draft))
    manager.syncRightSidebarPages()
    await vi.waitFor(() => expect(other.querySelector('[data-latm-mount="task-header"]')).not.toBeNull())
    expect(refresh).toHaveBeenCalledTimes(2)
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

  it('offers the context menu in Task and Project headers, in the main view and the Right Sidebar', async () => {
    const item = (id: string) =>
      document.querySelector<HTMLButtonElement>(`[data-latm-mount="entity-context-menu"] [data-latm-menu-item="${id}"]`)
    const pageEl = document.querySelector('#main-content-container .page') as HTMLElement
    const sidebarItem = (name: string) =>
      document.querySelector(`.sidebar-item[data-test-item="${name}"]`) as HTMLElement

    await manager.sync()
    expect(document.querySelector('[aria-label="Delete Task"], [aria-label="Delete Project"]')).toBeNull()
    const checkMenu = (root: HTMLElement, entity: TaskRecord | ProjectRecord) => {
      const isTask = entity.entityType === 'task'
      const confirm = isTask ? ctx.openConfirmDeleteTask : ctx.openConfirmDeleteProject
      // Looked up each time: the toggle re-renders the mounted header.
      const open = () =>
        root.querySelector<HTMLButtonElement>(`[aria-label="${isTask ? 'Task' : 'Project'} actions"]`)!.click()

      expect(root.classList.contains('latm-hide-raw-props')).toBe(true)
      open()
      expect(item('raw-props')!.textContent).toBe('Show raw properties')
      item('raw-props')!.click()
      expect(root.classList.contains('latm-hide-raw-props')).toBe(false)
      expect(item('raw-props')).toBeNull()

      open()
      expect(item('raw-props')!.textContent).toBe('Hide raw properties')
      item('raw-props')!.click()
      expect(root.classList.contains('latm-hide-raw-props')).toBe(true)

      vi.mocked(confirm).mockClear()
      open()
      item('delete')!.click()
      expect(confirm).toHaveBeenCalledWith(entity, { keepRoute: false })
    }
    checkMenu(pageEl, task)
    checkMenu(sidebarItem('task'), task)
    checkMenu(sidebarItem('project'), project)

    currentPage = { originalName: project.originalName, name: project.lowerName }
    await manager.sync()
    checkMenu(pageEl, project)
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

  it('draws a Calendar saved view as a List, unmodified and without persisting anything (T-21310)', async () => {
    const hub = ctx.store.settings.hubViewState!
    ctx.store.settings.savedViews = [
      { ...hub.tasks, id: 'v1', name: 'Timeblocks', viewMode: 'calendar', calendarMode: 'day' },
    ]
    hub.tasks = { ...hub.tasks, activeViewId: 'v1', viewMode: 'calendar', calendarMode: 'day' }
    manager.destroy()
    manager = new PageViewsManager(ctx)
    const item = buildSidebarTasksItem()
    document.querySelector('#right-sidebar .sidebar-item-list')!.prepend(item)

    await manager.sync()

    const hubEl = item.querySelector('.latm-hub-compact') as HTMLElement
    expect(hubEl.querySelector('.latm-task-row-title')?.textContent).toContain('Call dad')
    expect(hubEl.querySelector('[data-latm-update-view-btn="true"]')).toBeNull()
    expect(saveGraphStateSpy).not.toHaveBeenCalled()
    expect(ctx.store.settings.hubViewState?.tasks).toMatchObject({ viewMode: 'calendar', calendarMode: 'day' })
  })

  it('mounts synchronously in the HostDomObserver MutationObserver microtask before any debounce or getCurrentPage IPC', async () => {
    // Make getCurrentPage hang to prove right-sidebar mounting does not wait on it
    ;(globalThis as unknown as { logseq: { Editor: { getCurrentPage: ReturnType<typeof vi.fn> } } }).logseq.Editor.getCurrentPage =
      vi.fn(() => new Promise(() => {}))

    const inlinePills = new InlinePillsManager(document, {
      getEntity: () => null,
      getEntityByUuid: () => null,
      getEntitiesByTicketId: () => [],
      getProject: () => null,
      getSettings: () => ctx.store.settings,
      getDateFormat: () => ctx.store.dateFormat,
      updateStatus: vi.fn(),
      openPage: vi.fn(),
    })
    const sidebarShortcut = new SidebarShortcutManager(document, vi.fn(), vi.fn())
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
    const shortcut = new SidebarShortcutManager(document, onOpenSpy, vi.fn())
    shortcut.ensureInjected()
    const btn = document.querySelector('[data-latm-mount="sidebar-tasks"] .latm-sidebar-item') as HTMLElement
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

describe('PageViewsManager (Block 1 status history, B2.6)', () => {
  let currentPage: { originalName?: string; name?: string } | null
  let ctx: UiContext
  let manager: PageViewsManager
  let store: TaskManagerStore
  let task: TaskRecord
  const ENTRIES = [
    { at: 'Nov 20th, 2026 09:00', from: null, to: 'Todo' },
    { at: 'Nov 21st, 2026 10:00', from: 'Todo', to: 'Doing' },
  ]

  beforeEach(() => {
    task = makeTask()
    currentPage = { originalName: task.originalName, name: task.lowerName }
    ;(globalThis as unknown as { logseq: unknown }).logseq = {
      Editor: { getCurrentPage: vi.fn(async () => currentPage), exitEditingMode: vi.fn() },
    }
    document.body.innerHTML = `
      <div id="main-content-container">
        <div class="page">
          <div class="relative"><div class="page-blocks-inner">
            <div class="ls-block pre-block" blockid="props-uuid" id="main-props"></div>
            <div class="ls-block" blockid="note-uuid" id="main-note"><div class="block-content">Note</div></div>
          </div></div>
          <div class="references page-linked"><div class="foldable-title"><h2>Linked References</h2></div></div>
        </div>
      </div>
      <div id="right-sidebar"></div>`
    store = createMockStore({ tasks: [task], version: 1 })
    ctx = createMockUiContext({ store })
    manager = new PageViewsManager(ctx)
    // Same wiring as main.ts.
    store.subscribe(() => manager.refreshMounted())
  })

  afterEach(() => {
    manager.destroy()
    document.body.innerHTML = ''
    delete (globalThis as unknown as { logseq?: unknown }).logseq
  })

  const section = () => document.querySelector('[data-latm-mount="status-history"]') as HTMLElement

  it('renders history from Block 1 with no loading state, following an undo of Block 1', async () => {
    const block1 = (history: typeof ENTRIES) =>
      `status:: Doing\n${serializeBlock1MetaComment({ order: null, history })}`
    store.upsertLocalEntity({ ...task, ...block1RecordFields(block1(ENTRIES)) })
    await manager.sync()

    expect(section().querySelector('.latm-status-history-count')?.textContent).toBe('2')
    ;(section().querySelector('.latm-status-history-header') as HTMLElement).click()
    expect(section().querySelectorAll('[data-latm-status-history-row]').length).toBe(2)
    expect(section().textContent).not.toContain('Loading')

    // Cmd+Z reverts Block 1; the page refresh upserts it and the section follows.
    store.upsertLocalEntity({ ...task, ...block1RecordFields(block1(ENTRIES.slice(0, 1))) })
    expect(section().querySelector('.latm-status-history-count')?.textContent).toBe('1')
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
        // Tasks section saved expanded (RED-12), so the list renders.
        { name: PROJECT_NAME, uuid: 'page-p1', blocks: ['status:: Active\n<!-- latm: {"v":1,"tasksExpanded":true} -->'] },
      ],
      currentPage: PROJECT_NAME,
    })
    restore = installFakeLogseq(fake)
    document.body.innerHTML = `
      <div id="main-content-container">
        <div class="page"><div class="relative"><div class="page-blocks-inner"></div></div></div>
      </div>`
    // The fake evaluates no Datalog: answer the hydration's Project pre-block query from the fake
    // graph, so every (re)hydration keeps the saved `tasksExpanded`.
    const datalog = fake.DB.datascriptQuery.getMockImplementation()!
    fake.DB.datascriptQuery.mockImplementation(async (query: string, ...inputs: unknown[]) =>
      query.includes(':block/pre-block?') && query.includes('"projects/(p-"')
        ? [[PROJECT_NAME.toLowerCase(), fake.inspect.contents(PROJECT_NAME)[0]]]
        : datalog(query, ...inputs)
    )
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
    expect(renderedGroupOf(task.ticketId)).toBe('status:Backlog')
    return { fake, store, mutations, task }
  }

  function expectRenderedInProgress(ticketId: string): void {
    expect(renderedGroupOf(ticketId)).toBe('status:In Progress')
    expect(header()?.querySelector('.latm-tasks-progress-count')?.textContent).toBe('0 / 1')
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

/** A Logseq OG Right Sidebar page item: header link + collapsible region with the page. */
function buildSidebarPageItem(pageName: string, panelId = 'sidebar-panel-content-0'): HTMLElement {
  const item = document.createElement('div')
  item.className = 'flex sidebar-item content color-level rounded-md shadow-lg item-type-page'
  item.innerHTML = `
    <div class="flex flex-col w-full relative">
      <div class="flex flex-row justify-between pr-2 sidebar-item-header">
        <a class="page-ref" data-ref="${pageName}">${pageName}</a>
        <button type="button" class="sidebar-close-btn">×</button>
      </div>
      <div role="region" id="${panelId}" class="initial">
        <div class="page relative">
          <div class="relative">
            <div class="ls-page-title"><span class="title">${pageName}</span></div>
            <div class="page-blocks-inner">
              <div class="ls-block pre-block"><div class="block-properties page-properties">status:: Todo</div></div>
              <div class="ls-block"><div class="block-content">Note</div></div>
            </div>
          </div>
          <div class="references page-linked mt-6">
            <div class="foldable-title"><h2>Linked References</h2></div>
          </div>
        </div>
      </div>
    </div>`
  return item
}

describe('PageViewsManager (Task/Project detail views in Right Sidebar, B2.5)', () => {
  let currentPage: { originalName?: string; name?: string } | null
  let ctx: UiContext
  let manager: PageViewsManager
  let store: TaskManagerStore
  let task: TaskRecord
  let project: ProjectRecord

  const sidebarList = () => document.querySelector('#right-sidebar .sidebar-item-list') as HTMLElement

  beforeEach(() => {
    task = makeTask()
    project = makeProject()
    currentPage = { originalName: 'Daily Notes', name: 'daily notes' }
    ;(globalThis as unknown as { logseq: unknown }).logseq = {
      Editor: { getCurrentPage: vi.fn(async () => currentPage), exitEditingMode: vi.fn() },
    }
    document.body.innerHTML = `
      <div id="main-content-container">
        <div class="page">
          <div class="relative">
            <div class="ls-page-title"><span class="title">Daily Notes</span></div>
            <div class="page-blocks-inner"></div>
          </div>
          <div class="references page-linked"><div class="foldable-title"><h2>Linked References</h2></div></div>
        </div>
      </div>
      <div id="right-sidebar">
        <div class="sidebar-item-list">
          <div class="sidebar-item item-type-page" data-test-item="regular">
            <div class="sidebar-item-header"><a class="page-ref" data-ref="Notes/Regular">Notes/Regular</a></div>
            <div role="region" id="sidebar-panel-content-9">
              <div class="page relative"><div class="page-blocks-inner"></div></div>
            </div>
          </div>
        </div>
      </div>`
    store = createMockStore({
      tasks: [task],
      projects: [project],
      settings: { hideRawPropertiesOnEntityPages: true },
      version: 1,
      statusHistory: {
        'T-42': [
          { at: 'Nov 20th, 2026 09:00', from: null, to: 'Todo' },
          { at: 'Nov 21st, 2026 10:00', from: 'Todo', to: 'In Progress' },
        ],
      },
    })
    ctx = createMockUiContext({ store })
    manager = new PageViewsManager(ctx)
    // Same wiring as main.ts.
    store.subscribe(() => manager.refreshMounted())
  })

  afterEach(() => {
    manager.destroy()
    document.body.innerHTML = ''
    delete (globalThis as unknown as { logseq?: unknown }).logseq
  })

  it('mounts the compact Task header above the blocks and Status Change History above Linked References', async () => {
    const item = buildSidebarPageItem(task.originalName)
    sidebarList().prepend(item)

    await manager.sync()

    const region = item.querySelector('#sidebar-panel-content-0') as HTMLElement
    const header = region.querySelector('[data-latm-mount="task-header"]') as HTMLElement
    expect(header).not.toBeNull()
    expect(header.classList.contains('latm-entity-compact')).toBe(true)
    expect(header.nextElementSibling?.classList.contains('page-blocks-inner')).toBe(true)
    expect(header.querySelector('.latm-entity-header')?.textContent).toContain('Call dad')

    const history = region.querySelector('[data-latm-mount="status-history"]') as HTMLElement
    expect(history).not.toBeNull()
    expect(history.nextElementSibling?.classList.contains('references')).toBe(true)
    expect(history.querySelector('.latm-status-history-count')?.textContent).toBe('2')

    // Native title inside the region is hidden; the sidebar item header is left alone.
    expect(region.classList.contains('latm-hidden-native-title')).toBe(true)
    expect(item.querySelector('.sidebar-item-header')?.classList.contains('latm-hidden-native-title')).toBe(false)
    expect(item.classList.contains('latm-hide-page-props')).toBe(true)

    // The main view (a regular page) and regular sidebar items get no entity views.
    expect(document.querySelectorAll('[data-latm-mount="task-header"]').length).toBe(1)
    const regular = document.querySelector('[data-test-item="regular"]') as HTMLElement
    expect(regular.querySelector('[data-latm-mount]')).toBeNull()
  })

  it('gives the sidebar Status Change History a toggle-arrow gutter and toggles it there, leaving the main view alone (U-81)', async () => {
    const style = document.createElement('style')
    style.textContent = STYLES
    document.head.appendChild(style)
    try {
      currentPage = { originalName: task.originalName, name: task.lowerName }
      for (const name of [task.originalName, project.originalName]) {
        sidebarList().prepend(
          buildSidebarPageItem(name, `sidebar-panel-content-${name === task.originalName ? 0 : 1}`)
        )
      }
      await manager.sync()

      const sideSections = Array.from(
        document.querySelectorAll<HTMLElement>('#right-sidebar [data-latm-mount="status-history"]')
      )
      expect(sideSections.length).toBe(2)
      for (const section of sideSections) {
        // Same 28px side margin Logseq OG gives sidebar `.references`, so the arrow at
        // margin-left -30px is not clipped by the sidebar's scroll container.
        expect(getComputedStyle(section).marginLeft).toBe('28px')
        expect(getComputedStyle(section).marginRight).toBe('28px')
        const control = section.querySelector('.block-control') as HTMLElement
        expect(control.style.marginLeft).toBe('-30px')

        const header = () => section.querySelector('.latm-status-history-header') as HTMLElement
        expect(header().getAttribute('aria-expanded')).toBe('false')
        expect(section.querySelector('.rotating-arrow.collapsed')).not.toBeNull()
        ;(section.querySelector('.rotating-arrow') as HTMLElement).click()
        expect(header().getAttribute('aria-expanded')).toBe('true')
        expect(section.querySelector('.rotating-arrow.not-collapsed')).not.toBeNull()
        expect(section.querySelector('.latm-status-history-list')).not.toBeNull()
        header().click()
        expect(section.querySelector('.rotating-arrow.collapsed')).not.toBeNull()
        expect(section.querySelector('.latm-status-history-list')).toBeNull()
      }

      const mainSection = document.querySelector(
        '#main-content-container [data-latm-mount="status-history"]'
      ) as HTMLElement
      expect(mainSection).not.toBeNull()
      expect(getComputedStyle(mainSection).marginLeft).not.toBe('28px')
    } finally {
      style.remove()
    }
  })

  it('mounts the compact Project header in a sidebar Project item', async () => {
    const item = buildSidebarPageItem(project.originalName)
    sidebarList().prepend(item)

    manager.syncRightSidebarPages()

    const header = item.querySelector('[data-latm-mount="project-header"]') as HTMLElement
    expect(header).not.toBeNull()
    expect(header.classList.contains('latm-entity-compact')).toBe(true)
    expect(header.textContent).toContain('Q4 Launch')
    expect(item.querySelector('[data-latm-mount="status-history"]')).not.toBeNull()
  })

  it('updates main and sidebar views of the same Task live, with zero DOM churn when unchanged', async () => {
    currentPage = { originalName: task.originalName, name: task.lowerName }
    const mainPage = document.querySelector('#main-content-container .page') as HTMLElement
    mainPage.querySelector('.ls-page-title .title')!.textContent = task.originalName
    const item = buildSidebarPageItem(task.originalName)
    sidebarList().prepend(item)

    await manager.sync()
    const mainHeader = mainPage.querySelector('[data-latm-mount="task-header"]') as HTMLElement
    const sideHeader = item.querySelector('[data-latm-mount="task-header"]') as HTMLElement
    expect(mainHeader).not.toBeNull()
    expect(sideHeader).not.toBeNull()
    expect(mainHeader.classList.contains('latm-entity-compact')).toBe(false)

    // Unchanged scans keep every rendered node.
    const sideCard = sideHeader.firstElementChild
    const sideHistory = item.querySelector('[data-latm-mount="status-history"]')!.firstElementChild
    await manager.sync()
    manager.syncRightSidebarPages()
    expect(sideHeader.isConnected).toBe(true)
    expect(sideHeader.firstElementChild).toBe(sideCard)
    expect(item.querySelector('[data-latm-mount="status-history"]')!.firstElementChild).toBe(sideHistory)

    // A store edit (e.g. made in the main view or the Hub) reaches the sidebar view, and back.
    store.upsertLocalEntity({ ...store.getTask(task.lowerName)!, title: 'Call mom' })
    expect(sideHeader.textContent).toContain('Call mom')
    expect(mainHeader.textContent).toContain('Call mom')
  })

  it('switches mounted main and sidebar headers between pills and the Properties table with propsExpanded (RED-3)', async () => {
    store.updateGraphState(
      { customProperties: [{ key: 'phase', label: 'Phase', type: 'text', appliesTo: 'both' }] },
      { persist: false }
    )
    currentPage = { originalName: task.originalName, name: task.lowerName }
    document.querySelector('#main-content-container .ls-page-title .title')!.textContent = task.originalName
    sidebarList().prepend(buildSidebarPageItem(task.originalName))
    sidebarList().prepend(buildSidebarPageItem(project.originalName, 'sidebar-panel-content-1'))
    await manager.sync()

    const regions = (state: 'collapsed' | 'expanded') =>
      document.querySelectorAll(`[data-latm-header-props="${state}"]`).length
    // Header tables only: the main view's Wide right rail (RED-6) always holds one more.
    const tables = (type: 'task' | 'project') =>
      document.querySelectorAll(`.latm-header-props [data-latm-props-table="${type}"]`).length
    // Default collapsed: single-line pills and a toggle in each of the 3 headers; no custom pills.
    expect(regions('collapsed')).toBe(3)
    expect(document.querySelectorAll('[data-latm-header-pills]').length).toBe(3)
    expect(document.querySelectorAll('[data-latm-props-toggle]').length).toBe(3)
    expect(document.querySelector('[data-latm-cprop-pill]')).toBeNull()

    // The Task's toggle (persisted per page) reaches its main and sidebar views, not the Project's.
    store.upsertLocalEntity({ ...store.getTask(task.lowerName)!, propsExpanded: true })
    expect(regions('expanded')).toBe(2)
    expect(tables('task')).toBe(2)
    expect(tables('project')).toBe(0)
    expect(document.querySelectorAll('[data-latm-props-toggle="expanded"]').length).toBe(2)

    store.upsertLocalEntity({ ...store.getTask(task.lowerName)!, propsExpanded: false })
    expect(regions('collapsed')).toBe(3)
    expect(tables('task')).toBe(0)
  })

  it('syncs the persisted Tasks/Subtasks toggle between main and sidebar views of the same entity (RED-12)', async () => {
    // As `updateEntityTasksExpanded`'s optimistic update does: the store notify re-renders both.
    ctx.mutations.updateEntityTasksExpanded = vi.fn(async (entity, expanded) => {
      store.upsertLocalEntity({ ...store.getEntityByPageName(entity.originalName)!, tasksExpanded: expanded })
    })
    currentPage = { originalName: task.originalName, name: task.lowerName }
    document.querySelector('#main-content-container .ls-page-title .title')!.textContent = task.originalName
    const item = buildSidebarPageItem(task.originalName)
    sidebarList().prepend(item)
    sidebarList().prepend(buildSidebarPageItem(project.originalName, 'sidebar-panel-content-1'))
    await manager.sync()

    const mainToggle = () =>
      document.querySelector<HTMLElement>('#main-content-container [data-latm-tasks-toggle="task"]')!
    const sideToggle = () => item.querySelector<HTMLElement>('[data-latm-tasks-toggle="task"]')!
    const projectToggle = () => document.querySelector<HTMLElement>('[data-latm-tasks-toggle="project"]')!
    const expanded = (el: HTMLElement) => el.getAttribute('aria-expanded')
    // No saved state: all collapsed.
    expect([expanded(mainToggle()), expanded(sideToggle()), expanded(projectToggle())]).toEqual(['false', 'false', 'false'])

    mainToggle().click()
    expect(ctx.mutations.updateEntityTasksExpanded).toHaveBeenLastCalledWith(
      expect.objectContaining({ lowerName: task.lowerName }),
      true
    )
    expect([expanded(mainToggle()), expanded(sideToggle()), expanded(projectToggle())]).toEqual(['true', 'true', 'false'])

    // Collapsing from the sidebar closes the main view's open Display popover too.
    ;(document.querySelector('#main-content-container [data-latm-tasks-display-btn]') as HTMLElement).click()
    expect(isPopoverOpen(POPOVER_KEYS.tasksDisplay)).toBe(true)
    sideToggle().click()
    expect([expanded(mainToggle()), expanded(sideToggle())]).toEqual(['false', 'false'])
    expect(isPopoverOpen(POPOVER_KEYS.tasksDisplay)).toBe(false)

    // A keyboard toggle keeps focus on the re-rendered toggle of the view it was used in.
    sideToggle().focus()
    sideToggle().click()
    await Promise.resolve()
    expect(expanded(sideToggle())).toBe('true')
    expect(document.activeElement).toBe(sideToggle())
    mainToggle().focus()
    mainToggle().click()
    await Promise.resolve()
    expect(expanded(mainToggle())).toBe('false')
    expect(document.activeElement).toBe(mainToggle())
    // A mouse toggle (focus elsewhere) doesn't take focus.
    ;(document.activeElement as HTMLElement).blur()
    mainToggle().click()
    await Promise.resolve()
    expect(document.activeElement).toBe(document.body)
  })

  it('keeps sidebar UI state separate from the main view of the same Task', async () => {
    currentPage = { originalName: task.originalName, name: task.lowerName }
    const mainPage = document.querySelector('#main-content-container .page') as HTMLElement
    const item = buildSidebarPageItem(task.originalName)
    sidebarList().prepend(item)
    await manager.sync()

    ;(item.querySelector('.latm-status-history-header') as HTMLElement).click()
    expect(item.querySelector('.latm-status-history-header')?.getAttribute('aria-expanded')).toBe('true')
    expect(
      mainPage.querySelector('.latm-status-history-header')?.getAttribute('aria-expanded')
    ).toBe('false')
  })

  it('switches the view when a sidebar item shows another entity and unmounts it for regular pages', async () => {
    const item = buildSidebarPageItem(task.originalName)
    sidebarList().prepend(item)
    manager.syncRightSidebarPages()
    expect(item.querySelector('[data-latm-mount="task-header"]')).not.toBeNull()

    const link = item.querySelector('.sidebar-item-header a.page-ref') as HTMLElement
    link.setAttribute('data-ref', project.originalName)
    manager.syncRightSidebarPages()
    expect(item.querySelector('[data-latm-mount="task-header"]')).toBeNull()
    expect(item.querySelector('[data-latm-mount="project-header"]')).not.toBeNull()
    expect(item.querySelectorAll('[data-latm-mount="status-history"]').length).toBe(1)

    link.setAttribute('data-ref', 'Notes/Regular')
    manager.syncRightSidebarPages()
    expect(item.querySelector('[data-latm-mount]')).toBeNull()
    expect(item.querySelector('.latm-hidden-native-title')).toBeNull()
  })

  it('cleans up when the sidebar item is closed, on graph switch, and on destroy', async () => {
    const item = buildSidebarPageItem(task.originalName)
    sidebarList().prepend(item)
    manager.syncRightSidebarPages()
    const header = item.querySelector('[data-latm-mount="task-header"]') as HTMLElement
    expect(header).not.toBeNull()

    // Closing the item: Logseq removes it; the next sync drops the detached mount.
    item.remove()
    manager.syncRightSidebarPages()
    const another = buildSidebarPageItem(task.originalName, 'sidebar-panel-content-1')
    sidebarList().prepend(another)
    manager.syncRightSidebarPages()
    expect(document.querySelectorAll('[data-latm-mount="task-header"]').length).toBe(1)

    manager.resetForGraphChange()
    expect(another.querySelector('[data-latm-mount]')).toBeNull()

    manager.syncRightSidebarPages()
    expect(another.querySelector('[data-latm-mount="task-header"]')).not.toBeNull()
    manager.destroy()
    expect(document.querySelector('[data-latm-mount]')).toBeNull()
    expect(document.querySelector('.latm-hidden-native-title')).toBeNull()
  })
})

describe('PageViewsManager (main-view Hub guard vs. sidebar entity edits, B2.5)', () => {
  let ctx: UiContext
  let manager: PageViewsManager
  let task: TaskRecord

  beforeEach(() => {
    task = makeTask()
    ;(globalThis as unknown as { logseq: unknown }).logseq = {
      Editor: {
        getCurrentPage: vi.fn(async () => ({ originalName: 'Tasks Hub', name: 'tasks hub' })),
        exitEditingMode: vi.fn(),
      },
    }
    document.body.innerHTML = `
      <div id="main-content-container">
        <div class="page">
          <div class="relative">
            <div class="ls-page-title"><span class="title">Tasks Hub</span></div>
            <div class="page-blocks-inner"></div>
          </div>
        </div>
      </div>
      <div id="right-sidebar">
        <div class="sidebar-item item-type-page">
          <div class="sidebar-item-header"><a class="page-ref" data-ref="${task.originalName}">${task.originalName}</a></div>
          <div role="region" id="sidebar-panel-content-0">
            <div class="page relative"><div class="relative"><div class="page-blocks-inner"></div></div></div>
          </div>
        </div>
      </div>`
    ctx = createMockUiContext({ store: createMockStore({ tasks: [task], version: 1 }) })
    manager = new PageViewsManager(ctx)
  })

  afterEach(() => {
    manager.destroy()
    document.body.innerHTML = ''
    delete (globalThis as unknown as { logseq?: unknown }).logseq
  })

  const pressOnBody = (key: string) => {
    const evt = new KeyboardEvent('keydown', { key, metaKey: true, bubbles: true, cancelable: true })
    document.body.dispatchEvent(evt)
    return evt
  }
  const mousedown = (el: Element) =>
    el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))

  it('lets Cmd+Z / Cmd+Shift+Z through after an edit in a sidebar Task header, but still guards the Hub', async () => {
    await manager.sync()
    const hub = document.querySelector('#main-content-container [data-latm-mount="tasks-hub"]')
    const sideHeader = document.querySelector('#right-sidebar [data-latm-mount="task-header"]')
    expect(hub).not.toBeNull()
    expect(sideHeader).not.toBeNull()

    // Pick a value in a sidebar header popover (rendered on <body>); the header re-renders, so
    // focus falls back to <body> before the user presses Cmd+Z.
    mousedown(sideHeader!.querySelector('button')!)
    const popover = document.createElement('div')
    popover.className = 'latm-popover'
    document.body.appendChild(popover)
    mousedown(popover)
    popover.remove()
    expect(pressOnBody('z').defaultPrevented).toBe(false)
    expect(pressOnBody('Z').defaultPrevented).toBe(false)

    // After interacting with the Hub again, <body>-targeted native edit shortcuts stay blocked.
    mousedown(hub!.querySelector('button')!)
    expect(pressOnBody('z').defaultPrevented).toBe(true)
  })
})

describe('PageViewsManager (following a rename without remounting)', () => {
  const OLD = 'Projects/(P-5) Q4 Launch'
  const NEW = 'Projects/(P-5) Q4 Relaunch'
  let currentPage: { originalName?: string; name?: string } | null
  let ctx: UiContext
  let manager: PageViewsManager
  let store: TaskManagerStore

  function setMainTitle(name: string): void {
    document.querySelector('#main-content-container .ls-page-title .title')!.textContent = name
  }

  const mainHeader = () =>
    document.querySelector('#main-content-container [data-latm-mount="project-header"]')

  beforeEach(() => {
    currentPage = { originalName: OLD, name: OLD.toLowerCase() }
    ;(globalThis as unknown as { logseq: unknown }).logseq = {
      Editor: { getCurrentPage: vi.fn(async () => currentPage), exitEditingMode: vi.fn() },
    }
    document.body.innerHTML = `
      <div id="main-content-container">
        <div class="page">
          <div class="relative">
            <div class="ls-page-title"><span class="title">${OLD}</span></div>
            <div class="page-blocks-inner"></div>
          </div>
        </div>
      </div>
      <div id="right-sidebar"></div>`
    store = createMockStore({
      projects: [
        createProjectRecord({
          numericId: 5,
          title: 'Q4 Launch',
          uuid: 'page-p5',
          status: 'Active',
          rawBlock1Content: 'status:: Active',
          tasksExpanded: true,
        }),
      ],
      version: 1,
    })
    ctx = createMockUiContext({ store })
    manager = new PageViewsManager(ctx)
    store.subscribe(() => manager.refreshMounted())
  })

  afterEach(() => {
    manager.destroy()
    document.body.innerHTML = ''
    delete (globalThis as unknown as { logseq?: unknown }).logseq
  })

  it('keeps the main Project header mounted (same node, same UI state) across a rename', async () => {
    await manager.sync()
    const header = mainHeader() as HTMLElement
    expect(header).not.toBeNull()
    const pageEl = document.querySelector('#main-content-container .page') as HTMLElement
    setShowClosed(true)

    // The store moves first (renameEntity), while Logseq still shows the old route.
    store.renameLocalEntity(OLD, NEW)
    expect(mainHeader()).toBe(header)
    expect(header.isConnected).toBe(true)
    expect(header.querySelector('.latm-entity-title')?.textContent).toContain('Q4 Relaunch')
    expect(pageEl.classList.contains('latm-hidden-native-title')).toBe(true)

    // Then Logseq's redirect lands on the new name: updated in place, not remounted.
    currentPage = { originalName: NEW, name: NEW.toLowerCase() }
    setMainTitle(NEW)
    await manager.sync()
    expect(mainHeader()).toBe(header)
    expect(document.querySelectorAll('[data-latm-mount="project-header"]').length).toBe(1)
    expect(isShowClosed()).toBe(true)
  })

  it('keeps the page visible when Logseq redirects before the store has moved (DT-7 pre-hide)', async () => {
    await manager.sync()
    const header = mainHeader() as HTMLElement
    const isPending = () => document.documentElement.classList.contains('latm-entity-route-pending')

    // Logseq's renamePage redirects first; the store record still has the old name.
    window.location.hash = `#/page/${encodeURIComponent(NEW)}`
    setMainTitle(NEW)
    manager.syncMainRoute()
    expect(isPending()).toBe(false)
    expect(mainHeader()).toBe(header)

    // renameEntity then moves the store record: the same header follows it.
    store.renameLocalEntity(OLD, NEW)
    manager.syncMainRoute()
    expect(isPending()).toBe(false)
    expect(mainHeader()).toBe(header)
    expect(header.querySelector('.latm-entity-title')?.textContent).toContain('Q4 Relaunch')

    // A different ticket's route the store doesn't know is still pre-hidden.
    window.location.hash = `#/page/${encodeURIComponent('Projects/(P-6) Other')}`
    setMainTitle('Projects/(P-6) Other')
    manager.syncMainRoute()
    expect(isPending()).toBe(true)
    window.location.hash = ''
  })

  it.each([
    ['the entity is deleted', () => store.removeLocalEntity(OLD)],
    [
      'a different page reuses the ticket ID',
      () => {
        store.removeLocalEntity(OLD, false)
        store.upsertLocalEntity(
          createProjectRecord({ numericId: 5, title: 'Other', uuid: 'page-other' })
        )
      },
    ],
  ])('unmounts the main header when %s', async (_label, change) => {
    await manager.sync()
    expect(mainHeader()).not.toBeNull()
    change()
    expect(mainHeader()).toBeNull()
    expect(document.querySelector('#main-content-container .page')!.className).not.toContain('latm-')
  })

  it('swaps the open header for the new type when the page was converted (U-22)', async () => {
    await manager.sync()
    const AS_TASK = 'Tasks/(T-3) Q4 Launch'
    // Logseq's rename redirect lands before the store's change is notified.
    window.location.hash = `#/page/${encodeURIComponent(AS_TASK)}`
    setMainTitle(AS_TASK)
    store.removeLocalEntity(OLD, false)
    store.upsertLocalEntity(createTaskRecord({ numericId: 3, title: 'Q4 Launch', uuid: 'page-p5' }))
    expect(mainHeader()).toBeNull()
    expect(document.querySelectorAll('[data-latm-mount="task-header"]')).toHaveLength(1)
    expect(document.documentElement.classList.contains('latm-entity-route-pending')).toBe(false)
    window.location.hash = ''
  })

  it('keeps a Right Sidebar Project header mounted across a rename', async () => {
    currentPage = { originalName: 'Daily Notes', name: 'daily notes' }
    setMainTitle('Daily Notes')
    const item = buildSidebarPageItem(OLD)
    document.querySelector('#right-sidebar')!.appendChild(item)
    manager.syncRightSidebarPages()
    const header = item.querySelector('[data-latm-mount="project-header"]') as HTMLElement
    expect(header).not.toBeNull()

    store.renameLocalEntity(OLD, NEW)
    expect(item.querySelector('[data-latm-mount="project-header"]')).toBe(header)
    expect(header.textContent).toContain('Q4 Relaunch')

    // Logseq updates the item's header link to the new name.
    const link = item.querySelector('.page-ref') as HTMLElement
    link.setAttribute('data-ref', NEW)
    link.textContent = NEW
    manager.syncRightSidebarPages({ forceEntityRender: true })
    expect(item.querySelector('[data-latm-mount="project-header"]')).toBe(header)
  })

  it('M-21: keeps a Right Sidebar header mounted across a second store-first sync', () => {
    currentPage = { originalName: 'Daily Notes', name: 'daily notes' }
    setMainTitle('Daily Notes')
    const item = buildSidebarPageItem(OLD)
    document.querySelector('#right-sidebar')!.appendChild(item)
    const prime = vi.spyOn(store, 'primeContentBaseline')
    manager.syncRightSidebarPages()
    const header = item.querySelector('[data-latm-mount="project-header"]') as HTMLElement

    // The store moves first (sync #1 re-keys the view), then an `edited::` write syncs again
    // while the item still shows the old name.
    store.renameLocalEntity(OLD, NEW)
    manager.syncRightSidebarPages({ forceEntityRender: true })
    manager.syncRightSidebarPages({ forceEntityRender: true })

    expect(item.querySelector('[data-latm-mount="project-header"]')).toBe(header)
    expect(header.isConnected).toBe(true)
    expect(header.textContent).toContain('Q4 Relaunch')
    expect(prime).toHaveBeenLastCalledWith(NEW)
  })

  it('M-21: keeps a Right Sidebar header mounted when Logseq renames the item first', () => {
    currentPage = { originalName: 'Daily Notes', name: 'daily notes' }
    setMainTitle('Daily Notes')
    const item = buildSidebarPageItem(OLD)
    document.querySelector('#right-sidebar')!.appendChild(item)
    manager.syncRightSidebarPages()
    const header = item.querySelector('[data-latm-mount="project-header"]') as HTMLElement

    // DOM first: the item's link shows the new name while the store still has the old one.
    const link = item.querySelector('.page-ref') as HTMLElement
    link.setAttribute('data-ref', NEW)
    link.textContent = NEW
    manager.syncRightSidebarPages({ forceEntityRender: true })
    expect(item.querySelector('[data-latm-mount="project-header"]')).toBe(header)

    store.renameLocalEntity(OLD, NEW)
    manager.syncRightSidebarPages({ forceEntityRender: true })
    expect(item.querySelector('[data-latm-mount="project-header"]')).toBe(header)
    expect(header.textContent).toContain('Q4 Relaunch')
  })

  it('M-21: never adopts a sidebar item of a different page with the same ticket ID', () => {
    currentPage = { originalName: 'Daily Notes', name: 'daily notes' }
    setMainTitle('Daily Notes')
    const item = buildSidebarPageItem(OLD)
    document.querySelector('#right-sidebar')!.appendChild(item)
    manager.syncRightSidebarPages()
    expect(item.querySelector('[data-latm-mount="project-header"]')).not.toBeNull()

    // The page at P-5 is replaced by another page (different uuid) under a new name.
    store.removeLocalEntity(OLD, false)
    store.upsertLocalEntity(createProjectRecord({ numericId: 5, title: 'Other', uuid: 'page-other' }))
    manager.syncRightSidebarPages({ forceEntityRender: true })

    expect(item.querySelector('[data-latm-mount="project-header"]')).toBeNull()
  })

  it('M-21: keeps the main header across a second sync while the route still has the old name', async () => {
    await manager.sync()
    const header = mainHeader() as HTMLElement

    store.renameLocalEntity(OLD, NEW)
    await manager.sync()
    await manager.sync()

    expect(mainHeader()).toBe(header)
    expect(header.querySelector('.latm-entity-title')?.textContent).toContain('Q4 Relaunch')
  })

  it('T-03: a sync still awaiting Logseq never mounts after destroy()', async () => {
    let release!: () => void
    ;(logseq.Editor.getCurrentPage as ReturnType<typeof vi.fn>).mockImplementationOnce(
      () => new Promise((resolve) => (release = () => resolve(currentPage)))
    )
    const pending = manager.sync()
    manager.destroy()
    release()
    await pending

    expect(mainHeader()).toBeNull()
    manager.refreshMounted()
    manager.syncRightSidebarPages()
    expect(mainHeader()).toBeNull()
  })

  it('does not navigate after renaming from the Project header', async () => {
    await manager.sync()
    const header = mainHeader() as HTMLElement
    ;(header.querySelector('.latm-entity-title') as HTMLElement).click()
    const input = header.querySelector('textarea.latm-entity-title-input') as HTMLTextAreaElement
    input.value = 'Q4 Relaunch'
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await vi.waitFor(() => expect(ctx.mutations.renameEntity).toHaveBeenCalledWith(OLD, 'Q4 Relaunch'))
    await Promise.resolve()
    expect(ctx.showToast).toHaveBeenCalledWith(expect.stringContaining('Q4 Relaunch'), 'success')
    expect(ctx.openPage).not.toHaveBeenCalled()
  })
})

describe('PageViewsManager (DT-4: background re-render during a title edit)', () => {
  let ctx: UiContext
  let manager: PageViewsManager
  let store: TaskManagerStore
  let task: TaskRecord

  beforeEach(() => {
    task = makeTask()
    const currentPage = { originalName: task.originalName, name: task.lowerName }
    ;(globalThis as unknown as { logseq: unknown }).logseq = {
      Editor: { getCurrentPage: vi.fn(async () => currentPage), exitEditingMode: vi.fn() },
    }
    document.body.innerHTML = `
      <div id="main-content-container">
        <div class="page">
          <div class="relative"><div class="page-blocks-inner">
            <div class="ls-block pre-block" blockid="props-uuid"></div>
          </div></div>
        </div>
      </div>
      <div id="right-sidebar"></div>`
    store = createMockStore({ tasks: [task], version: 1 })
    ctx = createMockUiContext({ store })
    manager = new PageViewsManager(ctx)
    store.subscribe(() => manager.refreshMounted())
  })

  afterEach(() => {
    manager.destroy()
    document.body.innerHTML = ''
    delete (globalThis as unknown as { logseq?: unknown }).logseq
  })

  it('keeps the header title input through a store update, then catches up when the edit ends', async () => {
    await manager.sync()
    ;(document.querySelector('.latm-entity-title') as HTMLElement).click()
    const input = document.querySelector('.latm-entity-title-input') as HTMLTextAreaElement
    input.value = 'Half-typ'

    store.upsertLocalEntity({ ...task, priority: 'High' })
    expect(input.isConnected).toBe(true)
    expect(document.querySelector('.latm-entity-title-input')).toBe(input)

    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(document.querySelector('.latm-entity-title-input')).toBeNull()
    expect(document.querySelector('.latm-entity-title')?.textContent).toContain(task.title)
    expect(ctx.mutations.renameEntity).not.toHaveBeenCalled()
  })
})

describe('PageViewsManager (Wide two-column layout and right rail, RED-6)', () => {
  const OLD = 'Projects/(P-5) Q4 Launch'
  const NEW = 'Projects/(P-5) Q4 Relaunch'
  let currentPage: { originalName?: string; name?: string } | null
  let ctx: UiContext
  let manager: PageViewsManager
  let store: TaskManagerStore
  let task: TaskRecord
  let project: ProjectRecord

  const mainEl = () => document.querySelector('#main-content-container') as HTMLElement
  const pageEl = () => document.querySelector('#main-content-container .page') as HTMLElement
  const rail = () => document.querySelector('[data-latm-mount="entity-rail"]') as HTMLElement | null
  const setMainTitle = (name: string) => {
    pageEl().querySelector('.ls-page-title .title')!.textContent = name
  }
  const openMain = async (entity: TaskRecord | ProjectRecord) => {
    currentPage = { originalName: entity.originalName, name: entity.lowerName }
    setMainTitle(entity.originalName)
    await manager.sync()
  }
  /** Opens the side panel from the header's button (the rail renders only while it is open). */
  const openPanel = () => {
    ;(document.querySelector('[data-latm-side-panel-toggle="open"]') as HTMLButtonElement).click()
    expect(pageEl().classList.contains('latm-entity-side-panel')).toBe(true)
  }
  const detailKeys = (root: ParentNode) =>
    Array.from(root.querySelectorAll('[data-latm-page-info]')).map((r) => r.getAttribute('data-latm-page-info'))

  beforeEach(() => {
    task = createTaskRecord({
      numericId: 42,
      title: 'Call dad',
      status: 'Todo',
      project: OLD,
      priority: 'High',
      createdAt: 'Dec 12th, 2026 09:41',
      editedAt: 'Dec 18th, 2026 14:03',
      statusChangedAt: 'Dec 12th, 2026 14:52',
      rawBlock1Content: 'status:: Todo',
    })
    project = createProjectRecord({
      numericId: 5,
      title: 'Q4 Launch',
      uuid: 'page-p5',
      status: 'Active',
      rawBlock1Content: 'status:: Active',
      tasksExpanded: true,
    })
    currentPage = { originalName: 'Daily Notes', name: 'daily notes' }
    ;(globalThis as unknown as { logseq: unknown }).logseq = {
      Editor: { getCurrentPage: vi.fn(async () => currentPage), exitEditingMode: vi.fn() },
    }
    document.body.innerHTML = `
      <div id="main-content-container">
        <div class="cp__sidebar-main-content">
          <div class="page relative">
            <div class="relative">
              <div class="ls-page-title"><span class="title">Daily Notes</span></div>
              <div class="page-blocks-inner"><div class="ls-block">Notes</div></div>
              <div class="add-block">Add a block</div>
            </div>
            <div class="references page-linked"><div class="foldable-title"><h2>Linked References</h2></div></div>
          </div>
        </div>
      </div>
      <div id="right-sidebar">
        <div class="sidebar-item-list"></div>
      </div>`
    // Wide enough for the rail (jsdom has no layout; it renders only at >= 860px).
    Object.defineProperty(mainEl(), 'clientWidth', { value: 1000, configurable: true })
    store = createMockStore({
      tasks: [task],
      projects: [project],
      settings: {
        customProperties: [{ key: 'phase', label: 'Phase', type: 'text', appliesTo: 'both' }],
      },
      version: 1,
    })
    ctx = createMockUiContext({ store })
    manager = new PageViewsManager(ctx)
    // Same wiring as main.ts.
    store.subscribe(() => manager.refreshMounted())
  })

  afterEach(() => {
    manager.destroy()
    window.location.hash = ''
    document.body.innerHTML = ''
    delete (globalThis as unknown as { logseq?: unknown }).logseq
  })

  it('mounts the rail as a forbid-edit <aside> directly inside .page without moving Logseq nodes', async () => {
    const page = pageEl()
    const blocksInner = page.querySelector('.page-blocks-inner') as HTMLElement
    const blocksParent = blocksInner.parentElement
    const refs = page.querySelector('.references') as HTMLElement
    const nativeChildren = Array.from(page.children)

    await openMain(task)

    const el = rail()!
    expect(el).not.toBeNull()
    expect(el.tagName).toBe('ASIDE')
    expect(el.classList.contains('forbid-edit')).toBe(true)
    expect(el.classList.contains('latm-entity-rail')).toBe(true)
    expect(el.parentElement).toBe(page)
    expect(page.lastElementChild).toBe(el)
    // Non-destructive: Logseq's own nodes keep their parents and order.
    expect(blocksInner.parentElement).toBe(blocksParent)
    expect(refs.parentElement).toBe(page)
    expect(Array.from(page.children).filter((c) => !c.hasAttribute('data-latm-mount'))).toEqual(nativeChildren)
    // Left column order: header → notes → Status Change History → Linked References.
    const header = page.querySelector('[data-latm-mount="task-header"]') as HTMLElement
    expect(header.nextElementSibling).toBe(blocksInner)
    expect(refs.previousElementSibling?.getAttribute('data-latm-mount')).toBe('status-history')

    // Host classes of the Wide layout.
    expect(page.classList.contains('latm-entity-page')).toBe(true)
    expect(mainEl().classList.contains('latm-entity-main-container')).toBe(true)
  })

  it('leaves the rail empty while the side panel is closed, rendering it only once opened', async () => {
    await openMain(task)
    const el = rail()!
    expect(el.childElementCount).toBe(0)
    store.upsertLocalEntity({ ...store.getTask(task.lowerName)!, priority: 'Low' })
    expect(el.childElementCount).toBe(0)
    openPanel()
    expect(el.querySelector('[data-latm-prop-row="priority"]')?.textContent).toContain('Low')
  })

  it('renders the always-visible Properties table and the Details section', async () => {
    await openMain(task)
    openPanel()
    const el = rail()!

    const props = el.querySelector('[data-latm-rail-section="properties"]') as HTMLElement
    expect(props.querySelector('.latm-rail-heading')?.textContent).toBe('Properties')
    const table = props.querySelector('[data-latm-props-table="task"]') as HTMLElement
    // The label column width comes from the rail body's CSS, not inline style.
    expect(table.style.getPropertyValue('--latm-props-label-width')).toBe('')
    const rows = Array.from(table.querySelectorAll('[data-latm-prop-row]')).map((r) =>
      r.getAttribute('data-latm-prop-row')
    )
    expect(rows.slice(0, 6)).toEqual(['status', 'priority', 'project', 'dates', 'labels', 'parent'])
    // Always visible, whatever the header's propsExpanded is.
    expect(task.propsExpanded).toBeFalsy()
    // The empty custom property hides behind `+ 1 empty`; the choice survives a re-render.
    const toggle = props.querySelector('[data-latm-props-empty-toggle]') as HTMLButtonElement
    expect(toggle).not.toBeNull()
    expect(props.querySelector('[data-latm-cprop-row="phase"]')).toBeNull()
    toggle.click()
    expect(el.querySelector('[data-latm-cprop-row="phase"]')).not.toBeNull()
    store.upsertLocalEntity({ ...store.getTask(task.lowerName)!, priority: 'Low' })
    expect(el.querySelector('[data-latm-cprop-row="phase"]')).not.toBeNull()

    const details = el.querySelector('[data-latm-rail-section="details"]') as HTMLElement
    expect(details.querySelector('.latm-rail-heading')?.textContent).toBe('Details')
    // Not a clone: no Clones row.
    expect(detailKeys(details)).toEqual(['created', 'edited', 'status-changed'])
    expect(details.querySelector('[data-latm-page-info="created"] .latm-page-info-value')?.getAttribute('title')).toBe(
      'Created: Dec 12th, 2026 09:41'
    )
  })

  describe('split view actions row (RED-15)', () => {
    const menus = () => document.querySelectorAll('[data-latm-mount="entity-context-menu"]')
    const menuItems = () =>
      Array.from(menus()[0]?.querySelectorAll('[data-latm-menu-item]') ?? []).map((el) =>
        el.getAttribute('data-latm-menu-item')
      )
    const railMenuBtn = () => rail()!.querySelector('[data-latm-rail-actions] .latm-entity-menu-btn') as HTMLButtonElement
    const headerMenuBtn = (kind: 'task' | 'project') =>
      document.querySelector(`[data-latm-mount="${kind}-header"] .latm-entity-menu-btn`) as HTMLButtonElement

    it.each(['task', 'project'] as const)(
      'puts the ••• and close buttons on the Properties heading row (%s)',
      async (kind) => {
        await openMain(kind === 'task' ? task : project)
        openPanel()
        const el = rail()!
        // RED-18: the body (with the left divider) is the rail's only child.
        expect(el.childElementCount).toBe(1)
        const body = el.firstElementChild as HTMLElement
        expect(body.hasAttribute('data-latm-rail-body')).toBe(true)
        expect(Array.from(body.children).map((c) => c.getAttribute('data-latm-rail-section'))).toEqual([
          'properties',
          'details',
        ])
        const props = el.querySelector('[data-latm-rail-section="properties"]') as HTMLElement
        const head = props.firstElementChild as HTMLElement
        expect(head.className).toBe('latm-rail-props-head')
        const [heading, actions] = Array.from(head.children) as HTMLElement[]
        expect(head.childElementCount).toBe(2)
        expect(heading.className).toBe('latm-rail-heading')
        expect(heading.textContent).toBe('Properties')
        expect(heading.childElementCount).toBe(0)
        expect(actions.hasAttribute('data-latm-rail-actions')).toBe(true)
        expect(Array.from(actions.children).map((c) => c.className.split(' ')[0])).toEqual([
          'latm-icon-btn',
          'latm-side-panel-toggle',
        ])
        expect(actions.firstElementChild?.classList.contains('latm-entity-menu-btn')).toBe(true)
        expect(actions.lastElementChild?.getAttribute('data-latm-side-panel-toggle')).toBe('close')
        expect(railMenuBtn().getAttribute('aria-label')).toBe(kind === 'task' ? 'Task actions' : 'Project actions')

        // The header keeps its own ••• (CSS hides it in split view; it shows again once closed).
        expect(headerMenuBtn(kind)).not.toBeNull()
      }
    )

    it('opens the same detail-page context menu as the header ••• from the rail', async () => {
      await openMain(task)
      headerMenuBtn('task').click()
      const headerItems = menuItems()
      expect(headerItems).toContain('raw-props')
      headerMenuBtn('task').click()
      expect(menus()).toHaveLength(0)

      openPanel()
      railMenuBtn().click()
      expect(menus()).toHaveLength(1)
      expect(menuItems()).toEqual(headerItems)
      expect(railMenuBtn().getAttribute('aria-expanded')).toBe('true')
      railMenuBtn().click()
      expect(menus()).toHaveLength(0)
    })

    it('closes a rail menu on rail re-render, panel close and navigation', async () => {
      await openMain(task)
      openPanel()

      // Re-render on a store change: the menu closes with its discarded trigger.
      railMenuBtn().click()
      const oldBtn = railMenuBtn()
      store.upsertLocalEntity({ ...store.getTask(task.lowerName)!, priority: 'Low' })
      expect(railMenuBtn()).not.toBe(oldBtn)
      expect(menus()).toHaveLength(0)
      expect(oldBtn.hasAttribute('data-latm-menu-open')).toBe(false)

      // Panel close hides the rail: its menu closes, and focus still moves to the header toggle.
      railMenuBtn().click()
      expect(menus()).toHaveLength(1)
      const close = rail()!.querySelector('[data-latm-side-panel-toggle="close"]') as HTMLButtonElement
      close.focus()
      close.click()
      expect(menus()).toHaveLength(0)
      expect(document.activeElement?.getAttribute('data-latm-side-panel-toggle')).toBe('open')

      // Navigation unmounts the rail.
      openPanel()
      railMenuBtn().click()
      expect(menus()).toHaveLength(1)
      currentPage = { originalName: 'Daily Notes', name: 'daily notes' }
      setMainTitle('Daily Notes')
      await manager.sync()
      expect(rail()).toBeNull()
      expect(menus()).toHaveLength(0)
    })

    it('closes a header menu when the panel opens and hides its •••', async () => {
      await openMain(task)
      headerMenuBtn('task').click()
      expect(menus()).toHaveLength(1)
      openPanel()
      expect(menus()).toHaveLength(0)
    })
  })

  it('shows Clones as a clickable source pill, or a plain pill when the source is gone', async () => {
    const source = createTaskRecord({ numericId: 1, title: 'Alpha', rawBlock1Content: 'status:: Todo' })
    store.upsertLocalEntity(source)
    store.upsertLocalEntity({ ...store.getTask(task.lowerName)!, clones: source.originalName })
    await openMain(store.getTask(task.lowerName)!)
    openPanel()

    const pill = rail()!.querySelector('[data-latm-page-info="clones"] .latm-ticket-pill') as HTMLElement
    expect(pill.tagName).toBe('BUTTON')
    expect(pill.textContent).toBe('T-1')
    pill.click()
    expect(ctx.openPage).toHaveBeenCalledWith(source.originalName, false)

    store.upsertLocalEntity({ ...store.getTask(task.lowerName)!, clones: 'Tasks/(T-9) Gone' })
    const missing = rail()!.querySelector('[data-latm-page-info="clones"] .latm-ticket-pill') as HTMLElement
    expect(missing.tagName).toBe('SPAN')
    expect(missing.textContent).toBe('T-9')
  })

  it('causes zero DOM churn on unchanged scans and re-renders on a store change', async () => {
    await openMain(task)
    openPanel()
    const el = rail()!
    const firstSection = el.firstElementChild

    const observer = new MutationObserver(() => {})
    observer.observe(pageEl(), { subtree: true, childList: true, attributes: true, characterData: true })
    await manager.sync()
    manager.syncMainRoute()
    await manager.sync()
    expect(observer.takeRecords()).toEqual([])
    observer.disconnect()
    expect(rail()).toBe(el)
    expect(el.firstElementChild).toBe(firstSection)

    store.upsertLocalEntity({ ...store.getTask(task.lowerName)!, status: 'Done' })
    expect(rail()).toBe(el)
    expect(el.firstElementChild).not.toBe(firstSection)
    expect(el.querySelector('[data-latm-prop-row="status"]')?.textContent).toContain('Done')
  })

  it('re-attaches a rail that Logseq dropped from .page', async () => {
    await openMain(task)
    const el = rail()!
    el.remove()
    await manager.sync()
    expect(rail()).toBe(el)
    expect(el.parentElement).toBe(pageEl())
  })

  it('keeps the same rail node and its UI state across a rename', async () => {
    await openMain(project)
    openPanel()
    const el = rail()!
    ;(el.querySelector('[data-latm-props-empty-toggle]') as HTMLButtonElement).click()
    expect(el.querySelector('[data-latm-cprop-row="phase"]')).not.toBeNull()

    store.renameLocalEntity(OLD, NEW)
    expect(rail()).toBe(el)
    currentPage = { originalName: NEW, name: NEW.toLowerCase() }
    setMainTitle(NEW)
    await manager.sync()
    expect(rail()).toBe(el)
    expect(document.querySelectorAll('[data-latm-mount="entity-rail"]').length).toBe(1)
    expect(el.querySelector('[data-latm-cprop-row="phase"]')).not.toBeNull()
    expect(pageEl().classList.contains('latm-entity-page')).toBe(true)
  })

  it('never mounts a rail or Wide host classes for Right Sidebar items', async () => {
    const item = buildSidebarPageItem(task.originalName)
    ;(document.querySelector('#right-sidebar .sidebar-item-list') as HTMLElement).prepend(item)
    await manager.sync()

    expect(item.querySelector('[data-latm-mount="task-header"]')).not.toBeNull()
    expect(rail()).toBeNull()
    expect(document.querySelector('.latm-entity-page')).toBeNull()
    expect(mainEl().classList.contains('latm-entity-main-container')).toBe(false)
    expect(mainEl().classList.contains('latm-entity-wide')).toBe(false)
  })

  it('removes the rail and host classes when navigating away, to the Hub, on graph switch and on destroy', async () => {
    const isClean = () =>
      rail() === null &&
      !pageEl().classList.contains('latm-entity-page') &&
      !mainEl().classList.contains('latm-entity-main-container') &&
      !mainEl().classList.contains('latm-entity-wide')

    await openMain(task)
    currentPage = { originalName: 'Daily Notes', name: 'daily notes' }
    setMainTitle('Daily Notes')
    await manager.sync()
    expect(isClean()).toBe(true)

    await openMain(task)
    currentPage = { originalName: 'Tasks Hub', name: 'tasks hub' }
    setMainTitle('Tasks Hub')
    await manager.sync()
    expect(isClean()).toBe(true)
    expect(mainEl().classList.contains('latm-hub-main-container')).toBe(true)

    await openMain(task)
    expect(rail()).not.toBeNull()
    manager.resetForGraphChange()
    expect(isClean()).toBe(true)

    await openMain(project)
    expect(rail()).not.toBeNull()
    manager.destroy()
    expect(isClean()).toBe(true)
  })

  it('removes stray rails and Wide host classes on destroy', () => {
    const stray = document.createElement('aside')
    stray.setAttribute('data-latm-mount', 'entity-rail')
    pageEl().appendChild(stray)
    pageEl().classList.add('latm-entity-page')
    mainEl().classList.add('latm-entity-main-container', 'latm-entity-wide')
    manager.destroy()
    expect(rail()).toBeNull()
    expect(
      document.querySelector('.latm-entity-page, .latm-entity-main-container, .latm-entity-wide')
    ).toBeNull()
  })

  it('ships the Wide class-gated layout via real getComputedStyle and no container containment on #main-content-container', async () => {
    const style = document.createElement('style')
    style.textContent = STYLES
    document.head.appendChild(style)
    try {
      // RED-CLEAN-3: #main-content-container must never carry container-type / container containment.
      expect(STYLES).not.toContain('latm-entity-page / inline-size')
      expect(STYLES).not.toContain('@container latm-entity-page')
      expect(STYLES).not.toMatch(/(\.latm-entity-main-container|#main-content-container)\s*\{[^}]*\bcontainer(-type)?\s*:/)
      expect(STYLES).not.toMatch(/\.latm-entity-wide[^}]*latm-entity-compact/)

      await openMain(task)
      const openBtn = document.querySelector('[data-latm-mount="task-header"] [data-latm-side-panel-toggle="open"]') as HTMLElement
      const railEl = rail()!

      // Below 860px (no .latm-entity-wide): rail and side panel toggle hidden.
      mainEl().classList.remove('latm-entity-wide')
      expect(getComputedStyle(railEl).display).toBe('none')
      expect(getComputedStyle(openBtn).display).toBe('none')

      // >= 860px with panel closed: toggle shown, rail still hidden.
      mainEl().classList.add('latm-entity-wide')
      expect(getComputedStyle(openBtn).display).toBe('inline-flex')
      expect(getComputedStyle(railEl).display).toBe('none')

      // >= 860px with panel open: two-column sticky rail, body divider, header inline controls hidden.
      openPanel()
      expect(getComputedStyle(pageEl()).display).toBe('grid')
      const railCs = getComputedStyle(railEl)
      expect(railCs.display).toBe('flex')
      expect(railCs.position).toBe('sticky')
      expect(railCs.top).toBe('0px')
      expect(railCs.borderLeftStyle).not.toBe('solid')
      // jsdom drops border-left shorthands containing var(), so verify the body divider structurally.
      expect(STYLES).toMatch(/\.latm-rail-body \{[^}]*border-left:\s*1px solid/)
      expect(getComputedStyle(railEl.querySelector('[data-latm-side-panel-toggle="close"]')!).display).toBe('inline-flex')
      for (const sel of ['.latm-page-info-btn', '.latm-entity-menu-btn', '.latm-header-props']) {
        expect(getComputedStyle(document.querySelector(`[data-latm-mount="task-header"] ${sel}`)!).display).toBe('none')
      }
    } finally {
      style.remove()
    }
  })

  describe('wide breakpoint ResizeObserver (RED-CLEAN-3)', () => {
    const mainObservers = () =>
      FakeResizeObserver.all.filter((o) => o.targets.includes(mainEl()))
    const liveMainObservers = () => mainObservers().filter((o) => !o.disconnected)

    const setMainWidth = (width: number) => {
      Object.defineProperty(mainEl(), 'clientWidth', {
        value: width,
        configurable: true,
      })
    }

    const fireMainResize = (width: number) => {
      setMainWidth(width)
      for (const observer of liveMainObservers()) {
        observer.fireWidth(width, mainEl())
      }
    }

    beforeEach(() => {
      FakeResizeObserver.install()
    })

    afterEach(() => {
      vi.unstubAllGlobals()
    })

    it('toggles .latm-entity-wide across the 860px threshold, rendering the rail only while wide', async () => {
      setMainWidth(920)
      await openMain(task)
      openPanel()

      expect(mainEl().classList.contains('latm-entity-wide')).toBe(true)
      expect(liveMainObservers()).toHaveLength(1)

      const headerRoot = document.querySelector('[data-latm-mount="task-header"]')!.firstElementChild
      const railRoot = rail()!.firstElementChild
      expect(railRoot).not.toBeNull()
      fireMainResize(900)
      expect(rail()!.firstElementChild).toBe(railRoot)

      fireMainResize(859)
      expect(mainEl().classList.contains('latm-entity-wide')).toBe(false)
      expect(document.querySelector('[data-latm-mount="task-header"]')!.firstElementChild).toBe(headerRoot)
      expect(rail()!.childElementCount).toBe(0)
      // Store changes and scans leave the hidden rail alone.
      store.upsertLocalEntity({ ...store.getTask(task.lowerName)!, priority: 'Low' })
      await manager.sync()
      expect(rail()!.childElementCount).toBe(0)
      const narrowHeader = document.querySelector('[data-latm-mount="task-header"]')!.firstElementChild

      fireMainResize(860)
      expect(mainEl().classList.contains('latm-entity-wide')).toBe(true)
      expect(document.querySelector('[data-latm-mount="task-header"]')!.firstElementChild).toBe(narrowHeader)
      expect(rail()!.querySelector('[data-latm-prop-row="priority"]')?.textContent).toContain('Low')
      expect(liveMainObservers()).toHaveLength(1)
    })

    it('keeps `+ N empty` in step between header and rail across 860px (RED-CLEAN-4)', async () => {
      store.upsertLocalEntity({ ...store.getTask(task.lowerName)!, propsExpanded: true })
      setMainWidth(920)
      await openMain(store.getTask(task.lowerName)!)
      openPanel()
      const header = () => document.querySelector('[data-latm-mount="task-header"]') as HTMLElement
      const phase = (root: HTMLElement) => root.querySelector('[data-latm-cprop-row="phase"]')
      const toggleEmpty = (root: HTMLElement) =>
        (root.querySelector('[data-latm-props-empty-toggle]') as HTMLButtonElement).click()

      toggleEmpty(rail()!)
      expect(phase(rail()!)).not.toBeNull()
      fireMainResize(700)
      expect(phase(header())).not.toBeNull()

      toggleEmpty(header())
      expect(phase(header())).toBeNull()
      fireMainResize(920)
      expect(rail()!.childElementCount).toBe(1)
      expect(phase(rail()!)).toBeNull()
    })

    it('closes a rail picker when the page narrows below 860px (RED-CLEAN-4)', async () => {
      setMainWidth(920)
      await openMain(task)
      openPanel()
      ;(rail()!.querySelector('[data-latm-prop-row="status"]') as HTMLElement).click()
      expect(isPopoverOpen(POPOVER_KEYS.status)).toBe(true)
      fireMainResize(800)
      expect(isPopoverOpen(POPOVER_KEYS.status)).toBe(false)
    })

    it('starts without .latm-entity-wide when mounted narrower than 860px', async () => {
      setMainWidth(859)
      await openMain(project)
      expect(mainEl().classList.contains('latm-entity-wide')).toBe(false)
      expect(liveMainObservers()).toHaveLength(1)

      fireMainResize(860)
      expect(mainEl().classList.contains('latm-entity-wide')).toBe(true)
    })

    it('disconnects the observer and removes .latm-entity-wide on unmount, Hub navigation, graph switch, and destroy', async () => {
      setMainWidth(1000)
      await openMain(task)
      expect(mainEl().classList.contains('latm-entity-wide')).toBe(true)
      expect(liveMainObservers()).toHaveLength(1)

      // Navigating to a regular page disconnects the observer and removes the class.
      currentPage = { originalName: 'Daily Notes', name: 'daily notes' }
      setMainTitle('Daily Notes')
      await manager.sync()
      expect(mainEl().classList.contains('latm-entity-wide')).toBe(false)
      expect(liveMainObservers()).toHaveLength(0)

      // Navigating to Tasks Hub disconnects the observer and removes the class.
      await openMain(task)
      expect(mainEl().classList.contains('latm-entity-wide')).toBe(true)
      expect(liveMainObservers()).toHaveLength(1)
      currentPage = { originalName: 'Tasks Hub', name: 'tasks hub' }
      setMainTitle('Tasks Hub')
      await manager.sync()
      expect(mainEl().classList.contains('latm-entity-wide')).toBe(false)
      expect(liveMainObservers()).toHaveLength(0)

      // resetForGraphChange() disconnects and cleans up.
      await openMain(task)
      expect(mainEl().classList.contains('latm-entity-wide')).toBe(true)
      expect(liveMainObservers()).toHaveLength(1)
      manager.resetForGraphChange()
      expect(mainEl().classList.contains('latm-entity-wide')).toBe(false)
      expect(liveMainObservers()).toHaveLength(0)

      // destroy() disconnects and cleans up.
      await openMain(project)
      expect(mainEl().classList.contains('latm-entity-wide')).toBe(true)
      expect(liveMainObservers()).toHaveLength(1)
      manager.destroy()
      expect(mainEl().classList.contains('latm-entity-wide')).toBe(false)
      expect(liveMainObservers()).toHaveLength(0)
    })

    it('never observes #main-content-container or adds .latm-entity-wide for Right Sidebar items', async () => {
      setMainWidth(1000)
      const item = buildSidebarPageItem(task.originalName)
      ;(document.querySelector('#right-sidebar .sidebar-item-list') as HTMLElement).prepend(item)
      await manager.sync()
      expect(mainEl().classList.contains('latm-entity-wide')).toBe(false)
      expect(liveMainObservers()).toHaveLength(0)
    })
  })

  describe('side panel toggle', () => {
    const sidePanelOn = () => {
      const onPage = pageEl().classList.contains('latm-entity-side-panel')
      // The main pane carries it too (widening); both always agree.
      expect(mainEl().classList.contains('latm-entity-side-panel')).toBe(onPage)
      return onPage
    }
    const headerBtn = () =>
      document.querySelector('[data-latm-mount="task-header"] [data-latm-side-panel-toggle="open"]') as HTMLButtonElement
    const railBtn = () => rail()!.querySelector('[data-latm-side-panel-toggle="close"]') as HTMLButtonElement

    it('is off by default, with the open button right of the table toggle and the close button in the rail actions row', async () => {
      await openMain(task)
      expect(sidePanelOn()).toBe(false)

      const btn = headerBtn()
      expect(btn).not.toBeNull()
      expect(btn.parentElement?.classList.contains('latm-header-props-toggle-cell')).toBe(true)
      expect(btn.previousElementSibling?.hasAttribute('data-latm-props-toggle')).toBe(true)
      expect(btn.getAttribute('aria-expanded')).toBe('false')

      headerBtn().click()
      const close = railBtn()
      expect(close.parentElement?.hasAttribute('data-latm-rail-actions')).toBe(true)
      expect(close.previousElementSibling?.classList.contains('latm-entity-menu-btn')).toBe(true)
      expect(close.getAttribute('aria-expanded')).toBe('true')
    })

    it('opens and closes the two-pane layout, moving focus to the other button', async () => {
      await openMain(task)
      const header = document.querySelector('[data-latm-mount="task-header"]')!.firstElementChild

      headerBtn().focus()
      headerBtn().click()
      expect(sidePanelOn()).toBe(true)
      expect(document.activeElement).toBe(railBtn())
      // Opening renders the rail only; the header (collapsed properties) stays as is.
      expect(document.querySelector('[data-latm-mount="task-header"]')!.firstElementChild).toBe(header)

      railBtn().click()
      expect(sidePanelOn()).toBe(false)
      expect(document.activeElement).toBe(headerBtn())
      expect(document.querySelector('[data-latm-mount="task-header"]')!.firstElementChild).toBe(header)
    })

    it('keeps "+ N empty" in step between the rail and the expanded header table across toggles', async () => {
      store.upsertLocalEntity({ ...store.getTask(task.lowerName)!, propsExpanded: true })
      await openMain(store.getTask(task.lowerName)!)
      const headerPhase = () =>
        document.querySelector('[data-latm-mount="task-header"] [data-latm-cprop-row="phase"]')
      const railPhase = () => rail()!.querySelector('[data-latm-cprop-row="phase"]')
      expect(headerPhase()).toBeNull()

      // Shown in the rail, then the panel closes: the header table shows them too.
      headerBtn().click()
      ;(rail()!.querySelector('[data-latm-props-empty-toggle]') as HTMLButtonElement).click()
      expect(railPhase()).not.toBeNull()
      railBtn().click()
      expect(headerPhase()).not.toBeNull()

      // Hidden in the header, then the panel opens: the rail hides them too.
      ;(document.querySelector('[data-latm-mount="task-header"] [data-latm-props-empty-toggle]') as HTMLButtonElement).click()
      expect(headerPhase()).toBeNull()
      headerBtn().click()
      expect(railPhase()).toBeNull()
    })

    it('stays open across entity pages and graph switches, and is removed with the view', async () => {
      await openMain(task)
      headerBtn().click()
      await openMain(project)
      expect(sidePanelOn()).toBe(true)

      currentPage = { originalName: 'Daily Notes', name: 'daily notes' }
      setMainTitle('Daily Notes')
      await manager.sync()
      expect(sidePanelOn()).toBe(false)

      manager.resetForGraphChange()
      await openMain(task)
      expect(sidePanelOn()).toBe(true)

      manager.destroy()
      expect(sidePanelOn()).toBe(false)
    })

    it('closes Page Info and pickers anchored in the side that hides (RED-CLEAN-4)', async () => {
      await openMain(task)
      const header = document.querySelector('[data-latm-mount="task-header"]') as HTMLElement
      // `click()` alone, like Enter on the focused button: no outside mousedown closes them.
      const openers: Array<[string, string]> = [
        ['[data-latm-page-info-btn]', POPOVER_KEYS.pageInfo],
        ['[data-latm-header-pill="status"]', POPOVER_KEYS.status],
        ['[data-latm-header-pill="priority"]', POPOVER_KEYS.picker],
        ['[data-latm-header-pill="dates"]', POPOVER_KEYS.date],
      ]
      for (const [selector, key] of openers) {
        const opener = header.querySelector(selector) as HTMLElement
        ;(opener.querySelector('button') ?? opener).click()
        expect(isPopoverOpen(key), selector).toBe(true)
        // The header re-renders behind an open picker: its anchor is replaced, the mount is not.
        if (key === POPOVER_KEYS.picker) {
          store.upsertLocalEntity({ ...store.getTask(task.lowerName)!, due: '2027-01-02' })
          expect(isPopoverOpen(key)).toBe(true)
        }
        headerBtn().focus()
        headerBtn().click()
        expect(hasAnyActivePopover(), selector).toBe(false)
        expect(document.activeElement).toBe(railBtn())
        railBtn().click()
      }

      headerBtn().click()
      ;(rail()!.querySelector('[data-latm-prop-row="labels"]') as HTMLElement).click()
      expect(isPopoverOpen(POPOVER_KEYS.picker)).toBe(true)
      railBtn().click()
      expect(hasAnyActivePopover()).toBe(false)
      expect(rail()!.childElementCount).toBe(0)
    })

    it('keeps a Right Sidebar Display popover open across main navigation and panel toggles (RED-CLEAN-4)', async () => {
      const item = buildSidebarPageItem(project.originalName)
      ;(document.querySelector('#right-sidebar .sidebar-item-list') as HTMLElement).prepend(item)
      await openMain(project)
      ;(item.querySelector('[data-latm-tasks-display-btn]') as HTMLButtonElement).click()
      const pop = document.querySelector('[data-latm-mount="tasks-display-popover"]')
      expect(pop).not.toBeNull()

      const openBtn = () =>
        document.querySelector('#main-content-container [data-latm-side-panel-toggle="open"]') as HTMLButtonElement
      openBtn().click()
      railBtn().click()
      await openMain(task)
      currentPage = { originalName: 'Daily Notes', name: 'daily notes' }
      setMainTitle('Daily Notes')
      await manager.sync()
      expect(rail()).toBeNull()
      expect(document.querySelector('[data-latm-mount="tasks-display-popover"]')).toBe(pop)

      // The main view's own Display popover still closes with it.
      await openMain(project)
      ;(document.querySelector('#main-content-container [data-latm-tasks-display-btn]') as HTMLButtonElement).click()
      expect(isPopoverOpen(POPOVER_KEYS.tasksDisplay)).toBe(true)
      await openMain(task)
      expect(isPopoverOpen(POPOVER_KEYS.tasksDisplay)).toBe(false)
    })

    it('closes pickers opened from the main header or rail on navigation, not Right Sidebar ones (RED-CLEAN-4)', async () => {
      const item = buildSidebarPageItem(project.originalName)
      ;(document.querySelector('#right-sidebar .sidebar-item-list') as HTMLElement).prepend(item)
      const leave = async () => {
        currentPage = { originalName: 'Daily Notes', name: 'daily notes' }
        setMainTitle('Daily Notes')
        await manager.sync()
      }
      // Keyboard navigation (`Cmd+[`): no outside mousedown closes them.
      await openMain(task)
      ;(document.querySelector('[data-latm-mount="task-header"] [data-latm-header-pill="priority"]') as HTMLElement).click()
      expect(isPopoverOpen(POPOVER_KEYS.picker)).toBe(true)
      await leave()
      expect(hasAnyActivePopover()).toBe(false)

      await openMain(task)
      ;(document.querySelector('[data-latm-mount="task-header"] [data-latm-header-pill="dates"]') as HTMLElement).click()
      expect(isPopoverOpen(POPOVER_KEYS.date)).toBe(true)
      await leave()
      expect(hasAnyActivePopover()).toBe(false)

      await openMain(task)
      headerBtn().click()
      ;(rail()!.querySelector('[data-latm-prop-row="status"]') as HTMLElement).click()
      expect(isPopoverOpen(POPOVER_KEYS.status)).toBe(true)
      await leave()
      expect(hasAnyActivePopover()).toBe(false)

      await openMain(task)
      ;(item.querySelector('[data-latm-header-pill="priority"]') as HTMLElement).click()
      await leave()
      expect(isPopoverOpen(POPOVER_KEYS.picker)).toBe(true)
    })

    it('has no side panel button in Right Sidebar headers', async () => {
      const item = buildSidebarPageItem(task.originalName)
      ;(document.querySelector('#right-sidebar .sidebar-item-list') as HTMLElement).prepend(item)
      await manager.sync()
      expect(item.querySelector('[data-latm-mount="task-header"]')).not.toBeNull()
      expect(item.querySelector('[data-latm-side-panel-toggle]')).toBeNull()
    })

  })

  /**
   * RED-7: unload, graph switch and layout changes leave nothing behind: no plugin mount, no
   * host class, no open popover and no connected `ResizeObserver` (header Labels fit, Tasks
   * section scroll shadows, the Properties tables' responsive row fit, RED-8).
   */
  describe('lifecycle hygiene (RED-7)', () => {
    const live = () => FakeResizeObserver.live()
    const fireResize = () => FakeResizeObserver.fireAll()

    const HOST_CLASSES = [
      'latm-entity-main-container',
      'latm-entity-page',
      'latm-entity-side-panel',
      'latm-entity-wide',
      'latm-hidden-native-title',
      'latm-hide-page-props',
      'latm-hide-raw-props',
      'latm-hide-hierarchy',
      'latm-hub-page',
      'latm-hub-main-container',
      'latm-hidden-hierarchy-section',
      'latm-hidden-raw-props-block',
    ]
    const expectNothingLeft = () => {
      expect(Array.from(document.querySelectorAll('[data-latm-mount]')).map((e) => e.getAttribute('data-latm-mount'))).toEqual([])
      expect(HOST_CLASSES.filter((cls) => document.querySelector(`.${cls}`))).toEqual([])
      expect(hasAnyActivePopover()).toBe(false)
      expect(document.querySelectorAll('.latm-popover')).toHaveLength(0)
      expect(live()).toHaveLength(0)
    }
    const headerOf = (kind: 'task' | 'project') =>
      document.querySelector(`[data-latm-mount="${kind}-header"]`) as HTMLElement
    const sidebarList = () => document.querySelector('#right-sidebar .sidebar-item-list') as HTMLElement
    const tableFits = () => live().filter((o) => o.targets.some((t) => t.closest('[data-latm-props-table]')))

    /**
     * Mounts a main entity page (with side panel open) plus the same entity in the Right Sidebar.
     * For Task, seeds a parent ancestor + subtask + labels so breadcrumb, labels fit, table row fit,
     * and scroll-shadow observers are all live.
     */
    const seedAndMount = async (kind: 'task' | 'project') => {
      const parentTask = createTaskRecord({ numericId: 10, title: 'Parent', project: project.originalName })
      const childTask = createTaskRecord({ numericId: 11, title: 'Child', project: project.originalName })
      if (kind === 'task') {
        store.upsertLocalEntity(parentTask, false)
        const enriched = {
          ...store.getTask(task.lowerName)!,
          project: project.originalName,
          parentTask: parentTask.originalName,
          labels: ['ui', 'launch'],
          propsExpanded: true,
          tasksExpanded: true,
        }
        store.upsertLocalEntity(enriched, false)
        store.upsertLocalEntity({ ...childTask, parentTask: enriched.originalName }, false)
        sidebarList().prepend(buildSidebarPageItem(enriched.originalName))
        await openMain(enriched)
        openPanel()
        expect(document.querySelectorAll('[data-latm-mount="task-header"]')).toHaveLength(2)
        return enriched
      }
      const enriched = {
        ...store.getProject(project.lowerName)!,
        labels: ['ui', 'launch'],
        propsExpanded: true,
        tasksExpanded: true,
      }
      store.upsertLocalEntity(enriched, false)
      store.upsertLocalEntity(childTask, false)
      sidebarList().prepend(buildSidebarPageItem(enriched.originalName))
      await openMain(enriched)
      openPanel()
      expect(document.querySelectorAll('[data-latm-mount="project-header"]')).toHaveLength(2)
      return enriched
    }

    /** Opens rail Status picker, header Display popover, and rail ••• menu. */
    const openPopovers = (kind: 'task' | 'project') => {
      ;(rail()!.querySelector('[data-latm-prop-row="status"]') as HTMLElement).click()
      expect(isPopoverOpen(POPOVER_KEYS.status)).toBe(true)
      ;(headerOf(kind).querySelector('[data-latm-tasks-display-btn]') as HTMLButtonElement).click()
      expect(isPopoverOpen(POPOVER_KEYS.tasksDisplay)).toBe(true)
      ;(rail()!.querySelector('[data-latm-rail-actions] .latm-entity-menu-btn') as HTMLButtonElement).click()
      expect(document.querySelectorAll('[data-latm-mount="entity-context-menu"]')).toHaveLength(1)
    }

    const openHeaderPageInfo = (kind: 'task' | 'project') => {
      ;(headerOf(kind).querySelector('[data-latm-page-info-btn]') as HTMLButtonElement).click()
      expect(isPopoverOpen(POPOVER_KEYS.pageInfo)).toBe(true)
    }

    beforeEach(() => {
      FakeResizeObserver.install()
    })

    afterEach(() => {
      closeAllPopovers()
      vi.unstubAllGlobals()
    })

    describe.each(['task', 'project'] as const)('%s lifecycle', (kind) => {
      it('keeps one set of observers across re-renders, side panel toggles, and resizes', async () => {
        const entity = await seedAndMount(kind)
        expect(rail()!.childElementCount).toBeGreaterThan(0)
        expect(tableFits()).toHaveLength(3)
        const baseline = live().length

        for (let i = 0; i < 3; i++) {
          ;(rail()!.querySelector('[data-latm-side-panel-toggle="close"]') as HTMLButtonElement).click()
          ;(headerOf(kind).querySelector('[data-latm-side-panel-toggle="open"]') as HTMLButtonElement).click()
          store.upsertLocalEntity({ ...store.getEntityByPageName(entity.originalName)!, priority: i % 2 ? 'Low' : 'High' })
        }
        expect(live()).toHaveLength(baseline)
        expect(tableFits()).toHaveLength(3)

        const headerRoot = headerOf(kind).firstElementChild
        const railRoot = rail()!.firstElementChild
        fireResize()
        expect(headerOf(kind).firstElementChild).toBe(headerRoot)
        expect(rail()!.firstElementChild).toBe(railRoot)
        expect(live()).toHaveLength(baseline)

        const sidebarLive = live().filter((o) => o.targets.some((t) => t.closest('#right-sidebar')))
        expect(sidebarLive.length).toBeGreaterThan(0)
        currentPage = { originalName: 'Daily Notes', name: 'daily notes' }
        setMainTitle('Daily Notes')
        await manager.sync()
        expect(live()).toEqual(sidebarLive)
        expect(rail()).toBeNull()
      })

      it('destroy() leaves no mount, host class, popover (rail / Display / •••) or observer', async () => {
        await seedAndMount(kind)
        openPopovers(kind)
        manager.destroy()
        expectNothingLeft()
      })

      it('destroy() closes an open (i) Page Info popover and leaves nothing behind', async () => {
        await seedAndMount(kind)
        openHeaderPageInfo(kind)
        manager.destroy()
        expectNothingLeft()
      })

      it('store + manager resetForGraphChange() leaves nothing behind and remounts cleanly with side panel preference', async () => {
        const entity = await seedAndMount(kind)
        openPopovers(kind)
        store.resetForGraphChange()
        manager.resetForGraphChange()
        expectNothingLeft()

        // Reseed the new graph's entity (matching main.ts hydrate after graph change) and re-sync.
        store.upsertLocalEntity(entity, false)
        await manager.sync()
        expect(rail()!.childElementCount).toBeGreaterThan(0)
        expect(pageEl().classList.contains('latm-entity-side-panel')).toBe(true)
      })

      it('closeAllPopovers() closes header and rail popovers while keeping the views', async () => {
        await seedAndMount(kind)
        const railRoot = rail()!.firstElementChild
        openPopovers(kind)
        closeAllPopovers()
        expect(hasAnyActivePopover()).toBe(false)
        expect(document.querySelectorAll('.latm-popover')).toHaveLength(0)
        expect(rail()!.firstElementChild).toBe(railRoot)
        expect(headerOf(kind).isConnected).toBe(true)
      })
    })

    it('resizing below 860px with sidePanelOpen closes rail popovers, empties rail, and drops rail observers', async () => {
      await seedAndMount('task')
      expect(tableFits()).toHaveLength(3)
      openPopovers('task')

      Object.defineProperty(mainEl(), 'clientWidth', { value: 800, configurable: true })
      for (const observer of FakeResizeObserver.all.filter((o) => !o.disconnected && o.targets.includes(mainEl()))) {
        observer.fireWidth(800, mainEl())
      }

      expect(mainEl().classList.contains('latm-entity-wide')).toBe(false)
      expect(rail()!.childElementCount).toBe(0)
      expect(isPopoverOpen(POPOVER_KEYS.status)).toBe(false)
      expect(document.querySelectorAll('[data-latm-mount="entity-context-menu"]')).toHaveLength(0)
      expect(tableFits()).toHaveLength(2)

      // Widening back restores the rail without leaking extra observers.
      Object.defineProperty(mainEl(), 'clientWidth', { value: 1000, configurable: true })
      for (const observer of FakeResizeObserver.all.filter((o) => !o.disconnected && o.targets.includes(mainEl()))) {
        observer.fireWidth(1000, mainEl())
      }
      expect(mainEl().classList.contains('latm-entity-wide')).toBe(true)
      expect(rail()!.childElementCount).toBe(1)
      expect(tableFits()).toHaveLength(3)
    })
  })
})
