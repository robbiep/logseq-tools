import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { InlinePillsManager } from '../host/inlinePills'
import { isPluginOnlyMutation } from '../host/observer'
import { formatEntityPageName } from '../model/naming'
import type { EntityRecord, ProjectRecord, TaskRecord } from '../model/types'
import { DEFAULT_SETTINGS } from '../model/workflows'
import { STYLES } from '../styles'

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
          propsExpanded: false,
          tasksExpanded: false,
          customProperties: {},
          commentCount: 0,
          commentsBlockUuid: null,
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
          propsExpanded: false,
          tasksExpanded: false,
          customProperties: {},
          commentCount: 0,
          commentsBlockUuid: null,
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

  it('gives links in native blocks the plugin hides no pill, until they show again', () => {
    const link =
      '<a class="page-ref" data-ref="tasks/(t-42) call dad">Tasks/(T-42) Call dad</a>'
    document.body.innerHTML = `<div id="main-content-container">
      <div class="ls-block latm-hidden-comments-block"><div class="ls-block">${link}</div></div>
      <div class="ls-block latm-hidden-raw-props-block">${link}</div>
      <div class="ls-block latm-ref-props-hidden">${link}</div>
      <div class="block-main-container latm-ref-comment-block"><div class="block-content-wrapper">${link}</div></div>
      <div class="ls-block" id="shown">${link}</div></div>`
    const pills = () => document.querySelectorAll('[data-latm-mount="inline-pill"]')
    manager.scan()
    expect(pills()).toHaveLength(1)
    expect(document.querySelector('#shown')!.contains(pills()[0])).toBe(true)

    const props = document.querySelector('.latm-hidden-raw-props-block')!
    props.classList.remove('latm-hidden-raw-props-block')
    manager.scan()
    expect(pills()).toHaveLength(2)
    props.classList.add('latm-hidden-raw-props-block')
    manager.scan()
    expect(pills()).toHaveLength(1)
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

  describe('pill resolution and in-place anchor changes (M-22)', () => {
    const DAD = 'tasks/(t-42) call dad'
    const mainTaskPill = () =>
      document.querySelector('#main-content-container .block-content .latm-pill-task') as HTMLElement | null
    const mainAnchor = () =>
      document.querySelector('#main-content-container .block-content a.page-ref') as HTMLElement
    const withProps = (t: TaskRecord): TaskRecord => ({
      ...t,
      hasPropertiesBlock: true,
      rawBlock1Content: 'status:: TODO',
    })
    /** Mirrors `store.getLiveEntity`: a bare-stub/uncached name follows the one real holder. */
    const getLiveEntity = (name: string): EntityRecord | null => {
      const lower = name.toLowerCase()
      const exact = tasks.get(lower) ?? projects.get(lower) ?? null
      if (exact && (exact.hasPropertiesBlock || exact.rawBlock1Content?.trim())) return exact
      const ticket = /\((t|p)-\d+\)/i.exec(lower)?.[0].slice(1, -1).toUpperCase()
      const real = allEntities().filter(
        (e) =>
          e.ticketId === ticket &&
          e.lowerName !== lower &&
          (e.hasPropertiesBlock || Boolean(e.rawBlock1Content?.trim()))
      )
      return real.length === 1 ? real[0] : exact
    }
    let updateStatus: ReturnType<typeof vi.fn<(entity: EntityRecord, next: string) => void>>
    let renameEntity: ReturnType<typeof vi.fn<(entity: EntityRecord, next: string) => void>>
    let mgr: InlinePillsManager

    beforeEach(() => {
      manager.destroy()
      tasks.set(DAD, { ...tasks.get(DAD)!, uuid: 'u-dad' })
      updateStatus = vi.fn<(entity: EntityRecord, next: string) => void>()
      renameEntity = vi.fn<(entity: EntityRecord, next: string) => void>()
      mgr = new InlinePillsManager(document, {
        getEntity: (name) => tasks.get(name.toLowerCase()) ?? projects.get(name.toLowerCase()) ?? null,
        getLiveEntity,
        getEntityByUuid: (uuid) => allEntities().find((e) => e.uuid === uuid) ?? null,
        getEntitiesByTicketId: (ticketId) => allEntities().filter((e) => e.ticketId === ticketId),
        getProject: (name) => projects.get(name.toLowerCase()) ?? null,
        getSettings: () => DEFAULT_SETTINGS,
        getDateFormat: () => 'MMM do, yyyy',
        updateStatus,
        renameEntity,
        openPage: (name, shiftKey) => openedPages.push({ name, shiftKey }),
      })
    })

    afterEach(() => {
      mgr.destroy()
      vi.useRealTimers()
    })

    it('keeps a property-less notes page on its own pill in a ticket conflict', () => {
      mgr.scan()
      expect(mainTaskPill()?.querySelector('.latm-pill-title')?.textContent).toBe('Call dad')

      // Another page takes T-42, with Block 1 properties: a duplicate-ID conflict.
      const real = withProps({
        ...tasks.get(DAD)!,
        uuid: 'u-real',
        originalName: 'Tasks/(T-42) Real',
        lowerName: 'tasks/(t-42) real',
        title: 'Real',
      })
      tasks.set(real.lowerName, real)
      mgr.refreshAll()

      const pill = mainTaskPill()!
      expect(pill.querySelector('.latm-pill-title')?.textContent).toBe('Call dad')
      pill.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      expect(openedPages).toEqual([{ name: 'Tasks/(T-42) Call dad', shiftKey: false }])
    })

    it('shows the live entity for a recreated stub at a pre-rename name (DT-4)', () => {
      // T-42 was renamed to "Call mom" (with properties); Logseq recreated "Call dad" as a stub.
      tasks.set(
        'tasks/(t-42) call mom',
        withProps({
          ...tasks.get(DAD)!,
          uuid: 'u-mom',
          originalName: 'Tasks/(T-42) Call mom',
          lowerName: 'tasks/(t-42) call mom',
          title: 'Call mom',
        })
      )
      tasks.set(DAD, { ...tasks.get(DAD)!, uuid: 'u-stub' })
      mgr.scan()

      expect(mainTaskPill()?.querySelector('.latm-pill-title')?.textContent).toBe('Call mom')
    })

    it('follows an anchor whose data-ref changes in place, and unmounts when it no longer names an entity', () => {
      mgr.scan()
      const anchor = mainAnchor()
      const wrap = anchor.closest('.page-reference') as HTMLElement
      expect(wrap.classList.contains('latm-native-ref-hidden')).toBe(true)

      anchor.setAttribute('data-ref', 'projects/(p-5) q4 launch')
      anchor.textContent = 'Projects/(P-5) Q4 Launch'
      wrap.setAttribute('data-ref', 'Projects/(P-5) Q4 Launch')
      mgr.scan()
      const pillAfter = wrap.nextElementSibling as HTMLElement
      expect(pillAfter.classList.contains('latm-pill-project')).toBe(true)
      expect(pillAfter.querySelector('.latm-pill-ticket')?.textContent).toBe('P-5')

      anchor.setAttribute('data-ref', 'some page')
      anchor.textContent = 'Some page'
      wrap.setAttribute('data-ref', 'Some page')
      mgr.scan()
      expect(wrap.classList.contains('latm-native-ref-hidden')).toBe(false)
      expect(wrap.nextElementSibling?.getAttribute('data-latm-mount')).not.toBe('inline-pill')
    })

    it('unmounts a pill whose anchor moved into the editor', () => {
      mgr.scan()
      const wrap = mainAnchor().closest('.page-reference') as HTMLElement
      ;(wrap.parentElement as HTMLElement).classList.add('editor-wrapper')
      mgr.scan()
      expect(wrap.classList.contains('latm-native-ref-hidden')).toBe(false)
      expect(wrap.parentElement!.querySelector('.latm-pill-task')).toBeNull()
    })

    it('an open status popover updates the entity as renamed meanwhile', () => {
      mgr.scan()
      ;(mainTaskPill()!.querySelector('.latm-pill-status-btn') as HTMLButtonElement).click()
      const cur = tasks.get(DAD)!
      tasks.delete(DAD)
      tasks.set('tasks/(t-42) call mom', {
        ...cur,
        originalName: 'Tasks/(T-42) Call mom',
        lowerName: 'tasks/(t-42) call mom',
        title: 'Call mom',
      })

      ;(document.querySelector('[data-latm-mount="status-popover"] [data-status-name="Complete"]') as HTMLButtonElement).click()

      expect(updateStatus).toHaveBeenCalledTimes(1)
      expect(updateStatus.mock.calls[0][0].originalName).toBe('Tasks/(T-42) Call mom')
    })

    it('an open rename popover renames the entity as renamed meanwhile', async () => {
      mgr.scan()
      ;(mainTaskPill()!.querySelector('.latm-pill-edit-btn') as HTMLButtonElement).click()
      const cur = tasks.get(DAD)!
      tasks.delete(DAD)
      tasks.set('tasks/(t-42) call mom', {
        ...cur,
        originalName: 'Tasks/(T-42) Call mom',
        lowerName: 'tasks/(t-42) call mom',
        title: 'Call mom',
      })
      const pop = document.querySelector('[data-latm-mount="rename-popover"]') as HTMLElement
      ;(pop.querySelector('input') as HTMLInputElement).value = 'Call grandma'
      ;(pop.querySelector('.latm-btn-primary') as HTMLButtonElement).click()
      await Promise.resolve()

      expect(renameEntity).toHaveBeenCalledTimes(1)
      expect(renameEntity.mock.calls[0][0].originalName).toBe('Tasks/(T-42) Call mom')
    })

    it('the hover tooltip resolves the pill as renamed meanwhile', () => {
      vi.useFakeTimers()
      mgr.scan()
      const cur = tasks.get(DAD)!
      tasks.delete(DAD)
      tasks.set('tasks/(t-42) call mom', {
        ...cur,
        status: 'Complete',
        originalName: 'Tasks/(T-42) Call mom',
        lowerName: 'tasks/(t-42) call mom',
        title: 'Call mom',
      })

      mainTaskPill()!.dispatchEvent(new MouseEvent('mouseenter'))
      vi.advanceTimersByTime(400)

      const tip = document.querySelector('[data-latm-mount="pill-tooltip"]')
      expect(tip).not.toBeNull()
      expect(tip!.textContent).toContain('Complete')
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

/** The declarations of the first STYLES rule whose selector list is exactly `selector`. */
function ruleBody(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*')
  const match = STYLES.match(new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`))
  expect(match, `no CSS rule for ${selector}`).not.toBeNull()
  return match![1]
}

describe('inline pills in Linked References stay inside narrow containers (U-88)', () => {
  it('caps the pill at its container width so only the title shrinks', () => {
    const pill = ruleBody('.latm-pill')
    expect(pill).toMatch(/display:\s*inline-flex;/)
    expect(pill).toMatch(/max-width:\s*100%;/)
    expect(pill).toMatch(/min-width:\s*0;/)
    expect(pill).toMatch(/box-sizing:\s*border-box;/)

    const title = ruleBody('.latm-pill-title')
    expect(title).toMatch(/flex:\s*0 1 auto;/)
    expect(title).toMatch(/min-width:\s*0;/)
    expect(title).toMatch(/overflow:\s*hidden;/)
    expect(title).toMatch(/text-overflow:\s*ellipsis;/)
    expect(title).toMatch(/white-space:\s*nowrap;/)
  })

  it('keeps the ticket badge, status button, project icon and rename button full size', () => {
    for (const selector of [
      '.latm-pill-ticket',
      '.latm-pill-status-btn',
      '.latm-pill-project-icon',
      '.latm-pill-edit-btn',
    ]) {
      expect(ruleBody(selector), selector).toMatch(/flex-shrink:\s*0;/)
    }
  })

  it('lets every reference container holding a pill shrink with the reference card', () => {
    expect(ruleBody('.references:has(.latm-pill, .latm-ref-comment),\n.references :has(.latm-pill, .latm-ref-comment)')).toMatch(
      /min-width:\s*0;/
    )
  })

  it('mounts pills inside reference group headers and referenced blocks of the Right Sidebar', () => {
    const title = 'A very long task title that cannot fit inside a narrow right sidebar card'
    const lower = `tasks/(t-7) ${title.toLowerCase()}`
    document.body.innerHTML = `
      <div id="right-sidebar">
        <div class="references page-linked">
          <div class="references-blocks"><div class="content">
            <div class="flex flex-row items-center foldable-title" id="group-header">
              <span class="page-reference" data-ref="Tasks/(T-7) ${title}">
                <a class="page-ref" data-ref="${lower}">Tasks/(T-7) ${title}</a>
              </span>
            </div>
            <div class="ls-block"><div class="flex flex-row"><div class="block-content" id="ref-block">
              see <span class="page-reference" data-ref="Tasks/(T-7) ${title}">
                <a class="page-ref" data-ref="${lower}">Tasks/(T-7) ${title}</a>
              </span>
            </div></div></div>
          </div></div>
        </div>
      </div>`
    const manager = new InlinePillsManager(document, {
      getEntity: () => null,
      getEntityByUuid: () => null,
      getEntitiesByTicketId: () => [],
      getProject: () => null,
      getSettings: () => DEFAULT_SETTINGS,
      getDateFormat: () => 'MMM do, yyyy',
      updateStatus: vi.fn(),
      renameEntity: vi.fn(),
      openPage: vi.fn(),
    })
    manager.scan()

    for (const id of ['group-header', 'ref-block']) {
      const pill = document.querySelector<HTMLElement>(`#${id} [data-latm-mount="inline-pill"]`)
      expect(pill, id).not.toBeNull()
      // Fixed controls around one shrinkable title, which carries the full text.
      expect(Array.from(pill!.children).map((el) => el.className.split(' ')[0])).toEqual([
        'latm-pill-ticket',
        'latm-pill-status-btn',
        'latm-pill-title',
        'latm-pill-edit-btn',
      ])
      expect(pill!.querySelector('.latm-pill-title')?.textContent).toBe(title)
      // Every ancestor up to the references section is matched by the shrink rule.
      for (let el = pill!.parentElement; el && !el.matches('#right-sidebar'); el = el.parentElement) {
        expect(
          el.matches('.references:has(.latm-pill), .references :has(.latm-pill)'),
          el.className || el.id
        ).toBe(true)
      }
    }
    manager.destroy()
  })
})
