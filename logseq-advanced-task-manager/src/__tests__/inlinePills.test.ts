import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { InlinePillsManager } from '../host/inlinePills'
import { isPluginOnlyMutation } from '../host/observer'
import { formatEntityPageName } from '../model/naming'
import type { EntityRecord, ProjectRecord, TaskRecord } from '../model/types'
import { DEFAULT_SETTINGS } from '../model/workflows'

describe('InlinePillsManager (jsdom)', () => {
  let tasks: Map<string, TaskRecord>
  let projects: Map<string, ProjectRecord>
  let openedPages: Array<{ name: string; shiftKey: boolean }>
  let manager: InlinePillsManager
  const allEntities = (): EntityRecord[] => [...tasks.values(), ...projects.values()]

  beforeEach(() => {
    document.body.innerHTML = `
      <div id="main-content-container">
        <div class="ls-page-title">
          <span class="page-reference"><a class="page-ref" data-ref="tasks/(t-42) call dad">Tasks/(T-42) Call dad</a></span>
        </div>
        <div class="block-content">
          <span class="page-reference" data-ref="Tasks/(T-42) Call dad">
            <a class="page-ref" data-ref="tasks/(t-42) call dad">Tasks/(T-42) Call dad</a>
          </span>
          <span class="page-reference" data-ref="Projects/(P-5) Q4 Launch">
            <a class="page-ref" data-ref="projects/(p-5) q4 launch">Projects/(P-5) Q4 Launch</a>
          </span>
        </div>
      </div>
      <div id="right-sidebar">
        <div class="block-content">
          <span class="page-reference" data-ref="Tasks/(T-42) Call dad">
            <a class="page-ref" data-ref="tasks/(t-42) call dad">Tasks/(T-42) Call dad</a>
          </span>
        </div>
      </div>
    `

    tasks = new Map([
      [
        'tasks/(t-42) call dad',
        {
          entityType: 'task',
          order: null,
          originalName: 'Tasks/(T-42) Call dad',
          lowerName: 'tasks/(t-42) call dad',
          ticketId: 'T-42',
          numericId: 42,
          title: 'Call dad',
          status: 'TODO',
          project: 'Projects/(P-5) Q4 Launch',
          priority: 'High',
          scheduled: null,
          due: null,
          parentTask: null,
          labels: [],
          rawBlock1Content: null,
          hasPropertiesBlock: false,
          statusHistory: [],
          customProperties: {},
        },
      ],
    ])

    projects = new Map([
      [
        'projects/(p-5) q4 launch',
        {
          entityType: 'project',
          originalName: 'Projects/(P-5) Q4 Launch',
          lowerName: 'projects/(p-5) q4 launch',
          ticketId: 'P-5',
          numericId: 5,
          title: 'Q4 Launch',
          status: 'Active',
          priority: null,
          startDate: null,
          targetDate: null,
          labels: [],
          order: null,
          rawBlock1Content: null,
          hasPropertiesBlock: false,
          statusHistory: [],
          customProperties: {},
        },
      ],
    ])

    openedPages = []

    const updateStatus = vi.fn((entity: EntityRecord, nextStatus: string) => {
      if (entity.entityType === 'task') {
        const cur = tasks.get(entity.lowerName)!
        tasks.set(entity.lowerName, { ...cur, status: nextStatus })
      } else {
        const cur = projects.get(entity.lowerName)!
        projects.set(entity.lowerName, { ...cur, status: nextStatus })
      }
      manager.refreshAll()
    })

    manager = new InlinePillsManager(document, {
      getEntity: (name) =>
        tasks.get(name.toLowerCase()) ?? projects.get(name.toLowerCase()) ?? null,
      getEntityByUuid: (uuid) => allEntities().find((e) => e.uuid === uuid) ?? null,
      getEntitiesByTicketId: (ticketId) => allEntities().filter((e) => e.ticketId === ticketId),
      getProject: (name) => projects.get(name.toLowerCase()) ?? null,
      getSettings: () => DEFAULT_SETTINGS,
      getDateFormat: () => 'MMM do, yyyy',
      updateStatus,
      openPage: (name, shiftKey) => {
        openedPages.push({ name, shiftKey })
      },
    })
  })

  afterEach(() => {
    manager.destroy()
  })

  it('renders pills in main content and right sidebar without replacing React DOM nodes', () => {
    manager.scan()

    const pills = document.querySelectorAll('[data-latm-mount="inline-pill"]')
    // 2 in main block-content + 1 in right-sidebar (ls-page-title skipped)
    expect(pills.length).toBe(3)

    // React-owned .page-reference remains in DOM, hidden via CSS class
    const hiddenRefs = document.querySelectorAll('.page-reference.latm-native-ref-hidden')
    expect(hiddenRefs.length).toBe(3)

    expect(pills[0].classList.contains('latm-pill-task')).toBe(true)
    expect(pills[0].querySelector('.latm-pill-ticket')?.textContent).toBe('T-42')
    expect(pills[0].textContent).toContain('Call dad')
    expect(
      Array.from(pills[0].children).map((el) => el.className.split(' ')[0])
    ).toEqual(['latm-pill-ticket', 'latm-pill-status-btn', 'latm-pill-title'])

    expect(pills[1].classList.contains('latm-pill-project')).toBe(true)
    expect(pills[1].querySelector('.latm-pill-ticket')?.textContent).toBe('P-5')
    expect(pills[1].textContent).toContain('Q4 Launch')
    expect(
      Array.from(pills[1].children).map((el) => el.className.split(' ')[0])
    ).toEqual([
      'latm-pill-ticket',
      'latm-pill-status-btn',
      'latm-pill-project-icon',
      'latm-pill-title',
    ])
  })

  it('opens status popover on indicator click, updates status across all pills, and supports Shift+Click', () => {
    manager.scan()

    const firstTaskPill = document.querySelector(
      '#main-content-container [data-latm-mount="inline-pill"].latm-pill-task'
    ) as HTMLElement
    const statusBtn = firstTaskPill.querySelector('.latm-pill-status-btn') as HTMLButtonElement

    statusBtn.click()
    const popover = document.querySelector('[data-latm-mount="status-popover"]') as HTMLElement
    expect(popover).not.toBeNull()

    const doneOption = popover.querySelector('[data-status-name="Complete"]') as HTMLButtonElement
    doneOption.click()

    // Popover closes & both T-42 pills (main + right sidebar) get completed class
    expect(document.querySelector('[data-latm-mount="status-popover"]')).toBeNull()
    const allTaskPills = document.querySelectorAll('.latm-pill-task')
    expect(allTaskPills.length).toBe(2)
    allTaskPills.forEach((p) => {
      expect(p.classList.contains('latm-pill-completed')).toBe(true)
    })

    // Click pill body navigates; Shift+Click opens in right sidebar
    firstTaskPill.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))
    expect(openedPages).toEqual([{ name: 'Tasks/(T-42) Call dad', shiftKey: true }])
  })

  it('does not recreate pill DOM nodes across repeated scans when state is unchanged', () => {
    manager.scan()
    const btnBefore = document.querySelector(
      '#main-content-container .latm-pill-task .latm-pill-status-btn'
    )
    expect(btnBefore).not.toBeNull()

    manager.scan()
    manager.refreshAll()

    const btnAfter = document.querySelector(
      '#main-content-container .latm-pill-task .latm-pill-status-btn'
    )
    expect(btnAfter).toBe(btnBefore)
  })

  it('preserves title casing on refreshAll with and without a store entity', () => {
    // The anchor's `data-ref` is lowercased, as in Logseq OG; the link text keeps the casing.
    const task = tasks.get('tasks/(t-42) call dad')!
    manager.scan()
    const pill = document.querySelector('.latm-pill-task') as HTMLElement
    const title = () => pill.querySelector('.latm-pill-title')?.textContent

    tasks.set(task.lowerName, {
      ...task,
      originalName: 'Tasks/(T-42) Call DAD',
      title: 'Call DAD',
    })
    manager.refreshAll()
    expect(title()).toBe('Call DAD')

    // Entity gone: the last known casing is kept.
    tasks.delete(task.lowerName)
    manager.refreshAll()
    expect(title()).toBe('Call DAD')
  })

  it('keeps title casing for pills that never had a store entity', () => {
    tasks.clear()
    manager.scan()
    const pill = document.querySelector('.latm-pill-task') as HTMLElement
    const titleSpan = pill.querySelector('.latm-pill-title')
    expect(titleSpan?.textContent).toBe('Call dad')

    manager.refreshAll()
    manager.scan()
    expect(pill.querySelector('.latm-pill-title')?.textContent).toBe('Call dad')
    // Unchanged state: no DOM churn.
    expect(pill.querySelector('.latm-pill-title')).toBe(titleSpan)
  })

  it('takes casing from the page-reference wrapper when the link text is a custom label', () => {
    tasks.clear()
    const anchor = document.querySelector('.block-content a.page-ref') as HTMLElement
    anchor.textContent = 'ring home'
    manager.scan()
    expect(document.querySelector('.latm-pill-task .latm-pill-title')?.textContent).toBe('Call dad')
  })

  it('recognizes cross-realm plugin mutations without relying on instanceof Element', () => {
    const fakeCrossRealmNode = {
      nodeType: 1,
      matches: (sel: string) => sel.includes('[data-latm-mount]'),
      closest: () => null,
      parentElement: null,
    } as unknown as Node

    const bodyLikeTarget = {
      nodeType: 1,
      matches: () => false,
      closest: () => null,
      parentElement: null,
    } as unknown as Node

    expect(fakeCrossRealmNode instanceof Element).toBe(false)

    const mut = {
      target: bodyLikeTarget,
      addedNodes: [fakeCrossRealmNode],
      removedNodes: [],
    } as unknown as MutationRecord

    expect(isPluginOnlyMutation(mut)).toBe(true)

    const insidePluginTarget = {
      nodeType: 1,
      matches: () => false,
      closest: (sel: string) => (sel.includes('.latm-hub') ? ({} as Element) : null),
      parentElement: null,
    } as unknown as Node

    const innerMut = {
      target: insidePluginTarget,
      addedNodes: [bodyLikeTarget],
      removedNodes: [],
    } as unknown as MutationRecord

    expect(isPluginOnlyMutation(innerMut)).toBe(true)
  })

  it('cleans up all injected mounts and classes on destroy', () => {
    manager.scan()
    expect(document.querySelectorAll('[data-latm-mount="inline-pill"]').length).toBe(3)

    manager.destroy()
    expect(document.querySelectorAll('[data-latm-mount="inline-pill"]').length).toBe(0)
    expect(document.querySelectorAll('.latm-native-ref-hidden').length).toBe(0)
  })

  describe('after a rename the anchor still names the old page (DT-2)', () => {
    const OLD = 'tasks/(t-42) call dad'
    const NEW = 'Tasks/(T-42) Call mom'
    const renameInStore = () => {
      const cur = tasks.get(OLD)!
      tasks.delete(OLD)
      tasks.set(NEW.toLowerCase(), { ...cur, originalName: NEW, lowerName: NEW.toLowerCase(), title: 'Call mom' })
    }
    const mainTaskPill = () =>
      document.querySelector('#main-content-container .latm-pill-task') as HTMLElement

    it('shows and opens the renamed page on refresh', () => {
      manager.scan()
      renameInStore()
      manager.refreshAll()

      const pill = mainTaskPill()
      expect(pill.querySelector('.latm-pill-title')?.textContent).toBe('Call mom')
      expect(pill.getAttribute('data-latm-page')).toBe(NEW.toLowerCase())
      pill.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      expect(openedPages).toEqual([{ name: NEW, shiftKey: false }])
    })

    it('opens the current name even when clicked before any refresh', () => {
      manager.scan()
      renameInStore()

      mainTaskPill().dispatchEvent(new MouseEvent('click', { bubbles: true }))
      expect(openedPages).toEqual([{ name: NEW, shiftKey: false }])
    })

    it('resolves a stale anchor seen for the first time by its ticket ID', () => {
      renameInStore()
      manager.scan()

      expect(mainTaskPill().querySelector('.latm-pill-title')?.textContent).toBe('Call mom')
    })

    it('keeps the anchor name when the ticket ID is ambiguous', () => {
      renameInStore()
      const twin = { ...tasks.get(NEW.toLowerCase())!, originalName: 'Tasks/(T-42) Twin', lowerName: 'tasks/(t-42) twin', title: 'Twin' }
      tasks.set(twin.lowerName, twin)
      manager.scan()

      const pill = mainTaskPill()
      expect(pill.querySelector('.latm-pill-title')?.textContent).toBe('Call dad')
      pill.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      expect(openedPages).toEqual([{ name: 'Tasks/(T-42) Call dad', shiftKey: false }])
    })
  })

  it('opens rename popover from inline pill edit icon and calls renameEntity', async () => {
    const renameEntity = vi.fn(async (entity: EntityRecord, nextTitle: string) => {
      const nextName = formatEntityPageName(entity.entityType, entity.numericId, nextTitle)
      tasks.delete(entity.lowerName)
      tasks.set(nextName.toLowerCase(), {
        ...(entity as TaskRecord),
        originalName: nextName,
        lowerName: nextName.toLowerCase(),
        title: nextTitle,
      })
    })

    const mgrWithRename = new InlinePillsManager(document, {
      getEntity: (name) =>
        tasks.get(name.toLowerCase()) ?? projects.get(name.toLowerCase()) ?? null,
      getEntityByUuid: (uuid) => allEntities().find((e) => e.uuid === uuid) ?? null,
      getEntitiesByTicketId: (ticketId) => allEntities().filter((e) => e.ticketId === ticketId),
      getProject: (name) => projects.get(name.toLowerCase()) ?? null,
      getSettings: () => DEFAULT_SETTINGS,
      getDateFormat: () => 'MMM do, yyyy',
      updateStatus: vi.fn(),
      renameEntity,
      openPage: vi.fn(),
    })

    mgrWithRename.scan()
    const editBtn = document.querySelector(
      '#main-content-container .latm-pill-task .latm-pill-edit-btn'
    ) as HTMLButtonElement
    expect(editBtn).not.toBeNull()
    expect(editBtn.classList.contains('forbid-edit')).toBe(true)

    editBtn.click()
    const pop = document.querySelector('[data-latm-mount="rename-popover"]') as HTMLElement
    expect(pop).not.toBeNull()
    expect(pop.classList.contains('forbid-edit')).toBe(true)

    const input = pop.querySelector('input') as HTMLInputElement
    expect(input.value).toBe('Call dad')
    input.value = 'Call mom'

    const saveBtn = pop.querySelector('.latm-btn-primary') as HTMLButtonElement
    saveBtn.click()
    await Promise.resolve()

    expect(renameEntity).toHaveBeenCalledTimes(1)
    expect(renameEntity.mock.calls[0][1]).toBe('Call mom')
    expect(document.querySelector('[data-latm-mount="rename-popover"]')).toBeNull()
    mgrWithRename.destroy()
  })
})
