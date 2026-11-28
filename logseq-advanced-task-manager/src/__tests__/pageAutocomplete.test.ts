import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PageIndex } from '../data/pageIndex'
import {
  detectPageLinkTrigger,
  formatPageLinkInsertion,
  normalizePageEntities,
  parseTitleSegments,
  rankPageMatches,
} from '../model/pageIndex'
import { DEFAULT_SETTINGS } from '../model/workflows'
import type { UiContext } from '../ui/context'
import { closeActiveModal, openCreateProjectModal, openCreateTaskModal } from '../ui/modals'
import { closeActivePageAutocomplete } from '../ui/pageAutocomplete'
import { appendRichTitle } from '../ui/richTitle'

describe('pageIndex & [[Page]] trigger parsing', () => {
  it('detects unclosed [[ triggers accurately and consumes trailing ]]', () => {
    expect(detectPageLinkTrigger('Call [[ali', 10)).toEqual({
      start: 5,
      end: 10,
      query: 'ali',
    })

    // Consumes existing ]] immediately after caret so it never emits ]]]]
    expect(detectPageLinkTrigger('Call [[ali]] later', 10)).toEqual({
      start: 5,
      end: 12,
      query: 'ali',
    })

    // Closed [[done]] does not trigger
    expect(detectPageLinkTrigger('Call [[Alice]] ', 15)).toBeNull()
    expect(detectPageLinkTrigger('Plain text', 10)).toBeNull()
  })

  it('formats page insertions and parses rich title segments', () => {
    expect(formatPageLinkInsertion('Project Alpha')).toBe('[[Project Alpha]]')
    expect(parseTitleSegments('Meet [[Alice]] on [[Engineering/RFC]] today')).toEqual([
      { type: 'text', text: 'Meet ' },
      { type: 'page-link', pageName: 'Alice', raw: '[[Alice]]' },
      { type: 'text', text: ' on ' },
      { type: 'page-link', pageName: 'Engineering/RFC', raw: '[[Engineering/RFC]]' },
      { type: 'text', text: ' today' },
    ])
  })

  it('ranks exact, prefix, alias, and non-journal matches and includes Create page option', () => {
    const candidates = normalizePageEntities([
      { originalName: 'Nov 26, 2026', 'journal?': true, updatedAt: 500 },
      {
        originalName: 'Alice Smith',
        properties: { alias: ['AS', 'Lead Engineer'] },
        updatedAt: 200,
      },
      { originalName: 'Alice Cooper', updatedAt: 300 },
      { originalName: 'Talk to Alice', updatedAt: 400 },
    ])

    const res = rankPageMatches(candidates, 'ali')
    expect(res.map((r) => r.name)).toEqual([
      'Alice Smith',
      'Alice Cooper',
      'Talk to Alice',
      'ali',
    ])
    expect(res[3].isNew).toBe(true)

    const aliasRes = rankPageMatches(candidates, 'lead eng')
    expect(aliasRes[0].name).toBe('Alice Smith')
    expect(aliasRes[0].matchedAlias).toBe('Lead Engineer')
  })

  it('caches getAllPages and invalidates cleanly', async () => {
    const fetchAll = vi.fn(async () => [{ originalName: 'Alpha' }])
    const idx = new PageIndex(fetchAll)
    await idx.search('a')
    await idx.search('al')
    expect(fetchAll).toHaveBeenCalledTimes(1)

    idx.invalidate()
    await idx.search('al')
    expect(fetchAll).toHaveBeenCalledTimes(2)
  })
})

describe('Create Task & Create Project modals [[ page autocomplete', () => {
  let pageIndex: PageIndex
  let createTaskSpy: ReturnType<typeof vi.fn>
  let createProjectSpy: ReturnType<typeof vi.fn>
  let openPageSpy: ReturnType<typeof vi.fn>
  let ctx: UiContext

  beforeEach(() => {
    document.body.innerHTML = ''
    pageIndex = new PageIndex(async () => [
      { originalName: 'Alice', updatedAt: 300 },
      { originalName: 'Architecture Doc', updatedAt: 200 },
      { originalName: 'Q4 Launch', updatedAt: 100 },
    ])
    createTaskSpy = vi.fn(async (input) => ({
      task: {
        entityType: 'task',
        originalName: `Tasks/(T-1) ${input.title}`,
        lowerName: `tasks/(t-1) ${input.title}`.toLowerCase(),
        ticketId: 'T-1',
        numericId: 1,
        title: input.title,
        status: input.status ?? 'Todo',
        project: input.project ?? null,
        priority: input.priority ?? null,
        scheduled: input.scheduled ?? null,
        due: input.due ?? null,
        parentTask: input.parentTask ?? null,
        labels: input.labels ?? [],
        rawBlock1Content: null,
        hasPropertiesBlock: true,
      },
      titleChanged: false,
    }))
    createProjectSpy = vi.fn(async (input) => ({
      project: {
        entityType: 'project',
        originalName: `Projects/(P-1) ${input.title}`,
        lowerName: `projects/(p-1) ${input.title}`.toLowerCase(),
        ticketId: 'P-1',
        numericId: 1,
        title: input.title,
        status: input.status ?? 'Active',
        priority: input.priority ?? null,
        startDate: input.startDate ?? null,
        targetDate: input.targetDate ?? null,
        labels: input.labels ?? [],
        rawBlock1Content: null,
        hasPropertiesBlock: true,
      },
      titleChanged: false,
    }))
    openPageSpy = vi.fn()

    ctx = {
      doc: document,
      store: {
        settings: DEFAULT_SETTINGS,
        dateFormat: 'MMM do, yyyy',
        startOfWeek: 0,
        allLabels: new Set<string>(),
        getAllTasks: () => [],
        getAllProjects: () => [],
      } as unknown as UiContext['store'],
      mutations: {
        createTask: createTaskSpy,
        createProject: createProjectSpy,
      } as unknown as UiContext['mutations'],
      todoSync: {} as UiContext['todoSync'],
      searchPages: (q) => pageIndex.search(q),
      openPage: openPageSpy,
      showToast: vi.fn(),
      copyToClipboard: vi.fn(),
      isRawPropsShownForPage: () => false,
      toggleRawPropsForPage: vi.fn(),
      openCreateTaskModal: vi.fn(),
      openCreateProjectModal: vi.fn(),
      openPromoteModalForBlock: vi.fn(),
      openPromoteModalForItem: vi.fn(),
      openConfirmDeleteTask: vi.fn(),
      openConfirmDeleteProject: vi.fn(),
      openLegacyDrawer: vi.fn(),
      openSettingsDrawer: vi.fn(),
      openTicketConflictModal: vi.fn(),
    }
  })

  afterEach(() => {
    closeActivePageAutocomplete()
    closeActiveModal()
    document.body.innerHTML = ''
  })

  it('opens page picker on [[ in New Task modal, inserts [[Page]] on Enter without submitting, and submits on second Enter', async () => {
    openCreateTaskModal(ctx)

    const titleInput = document.querySelector('.latm-modal input.latm-input') as HTMLInputElement
    expect(titleInput).not.toBeNull()

    titleInput.value = 'Review [[a'
    titleInput.setSelectionRange(10, 10)
    titleInput.dispatchEvent(new Event('input', { bubbles: true }))

    await vi.waitFor(() => {
      expect(document.querySelector('[data-latm-mount="page-autocomplete"]')).not.toBeNull()
    })

    const items = Array.from(document.querySelectorAll('.latm-page-ac-item'))
    expect(items[0].textContent).toContain('Alice')
    expect(items[1].textContent).toContain('Architecture Doc')

    // ArrowDown -> Architecture Doc, Enter inserts [[Architecture Doc]] without submitting modal
    titleInput.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })
    )
    titleInput.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    )

    expect(titleInput.value).toBe('Review [[Architecture Doc]]')
    expect(document.querySelector('[data-latm-mount="page-autocomplete"]')).toBeNull()
    expect(createTaskSpy).not.toHaveBeenCalled()
    expect(document.querySelector('[data-latm-mount="modal"]')).not.toBeNull()

    // Second Enter (with autocomplete closed) submits the modal with the [[Page]] link intact
    titleInput.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    )
    await vi.waitFor(() => {
      expect(createTaskSpy).toHaveBeenCalledTimes(1)
    })
    expect(createTaskSpy.mock.calls[0][0].title).toBe('Review [[Architecture Doc]]')
  })

  it('supports [[ page picker in New Project modal, Escape closes only picker, and click inserts without closing modal', async () => {
    openCreateProjectModal(ctx)

    const titleInput = document.querySelector('.latm-modal input.latm-input') as HTMLInputElement
    titleInput.value = '[['
    titleInput.setSelectionRange(2, 2)
    titleInput.dispatchEvent(new Event('input', { bubbles: true }))

    await vi.waitFor(() => {
      expect(document.querySelector('[data-latm-mount="page-autocomplete"]')).not.toBeNull()
    })

    // Escape dismisses only the autocomplete popup, keeping the New Project modal open
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    )
    expect(document.querySelector('[data-latm-mount="page-autocomplete"]')).toBeNull()
    expect(document.querySelector('[data-latm-mount="modal"]')).not.toBeNull()

    // Trigger again and select via click
    titleInput.value = 'Launch [[q4'
    titleInput.setSelectionRange(11, 11)
    titleInput.dispatchEvent(new Event('input', { bubbles: true }))

    await vi.waitFor(() => {
      expect(document.querySelector('.latm-page-ac-item')).not.toBeNull()
    })

    const firstItem = document.querySelector('.latm-page-ac-item') as HTMLButtonElement
    const mdEvt = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    firstItem.dispatchEvent(mdEvt)
    expect(mdEvt.defaultPrevented).toBe(true)
    firstItem.click()

    expect(titleInput.value).toBe('Launch [[Q4 Launch]]')
    expect(document.querySelector('[data-latm-mount="page-autocomplete"]')).toBeNull()

    const submitBtn = document.querySelector('.latm-modal .latm-btn-primary') as HTMLButtonElement
    submitBtn.click()
    await vi.waitFor(() => {
      expect(createProjectSpy).toHaveBeenCalledTimes(1)
    })
    expect(createProjectSpy.mock.calls[0][0].title).toBe('Launch [[Q4 Launch]]')
  })

  it('renders clickable [[Page]] links inside titles with Shift+Click right-sidebar support', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    appendRichTitle(document, container, 'Sync with [[Alice]] on [[Q4 Launch]]', openPageSpy)

    const links = Array.from(container.querySelectorAll('.latm-title-page-link')) as HTMLElement[]
    expect(links.map((el) => el.textContent)).toEqual(['Alice', 'Q4 Launch'])

    links[0].dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))
    expect(openPageSpy).toHaveBeenCalledWith('Alice', true)
  })
})
