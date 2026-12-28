import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { namesFromRows, PageIndex } from '../data/pageIndex'
import {
  detectPageLinkTrigger,
  formatPageLinkInsertion,
  normalizePageEntities,
  parseTitleSegments,
  rankPageMatches,
  type PageSearchResult,
} from '../model/pageIndex'
import type { UiContext } from '../ui/context'
import { openCreateTaskModal } from '../ui/createTaskDialog'
import { closeActiveModal, openCreateProjectModal } from '../ui/modals'
import {
  annotateEntitySearchResults,
  closeActivePageAutocomplete,
  PageAutocompleteController,
} from '../ui/pageAutocomplete'
import { appendRichTitle } from '../ui/richTitle'
import {
  createMockMutations,
  createMockStore,
  createMockUiContext,
  createProjectRecord,
  createTaskRecord,
} from './helpers/factories'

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

  it('lists only user-created/modified pages as recents, newest first (U-42)', () => {
    const candidates = normalizePageEntities([
      // Built-in / reserved pages Logseq creates itself (`Contents` even has a file).
      { originalName: 'card', updatedAt: 9000 },
      { originalName: 'Favorites', updatedAt: 8900 },
      { originalName: 'Contents', name: 'contents', updatedAt: 9500, file: { id: 9 } },
      // Property name / value pages bumped by `status:: doing` on another page.
      { originalName: 'status', updatedAt: 8800 },
      { originalName: 'doing', updatedAt: 8700 },
      { originalName: 'Meeting Notes', updatedAt: 300, file: { id: 1 } },
      { originalName: 'Dec 14th, 2026', 'journal?': true, updatedAt: 500, file: { id: 2 } },
      { originalName: 'Tasks/(T-1) Alpha', updatedAt: 400, file: { id: 3 } },
      { originalName: 'Old Page', updatedAt: 100, file: { id: 4 } },
      // Just created ("New page"/"Create page:"): an empty first block, no file yet.
      { originalName: 'Brand New', name: 'brand new', updatedAt: 600 },
    ], new Set(['brand new', 'meeting notes']))
    expect(candidates.find((c) => c.name === 'card')?.hasContent).toBe(false)
    expect(candidates.find((c) => c.name === 'Brand New')?.hasContent).toBe(true)
    expect(candidates.find((c) => c.name === 'Old Page')?.hasContent).toBe(true)

    expect(rankPageMatches(candidates, '').map((r) => r.name)).toEqual([
      'Brand New',
      'Dec 14th, 2026',
      'Tasks/(T-1) Alpha',
      'Meeting Notes',
      'Old Page',
    ])
    expect(rankPageMatches(candidates, '  ', 2).map((r) => r.name)).toEqual([
      'Brand New',
      'Dec 14th, 2026',
    ])
    // Reserved pages still match typed queries.
    expect(rankPageMatches(candidates, 'contents')[0].name).toBe('Contents')
    // File-less pages still match typed queries.
    expect(rankPageMatches(candidates, 'card')[0]).toEqual({ name: 'card', matchedAlias: undefined, isJournal: false })
    expect(rankPageMatches(candidates, 'doi').map((r) => r.name)).toEqual(['doing', 'doi'])
  })

  it('PageIndex recents apply the Page link filter and limit to modified pages only (U-42)', async () => {
    const index = new PageIndex(async () => [
      { originalName: 'person', updatedAt: 999, properties: {} },
      { originalName: 'Ada', updatedAt: 300, file: { id: 1 }, properties: { tags: ['person'] } },
      { originalName: 'Bob', updatedAt: 200, file: { id: 2 }, properties: { tags: ['person'] } },
      { originalName: 'Cy', updatedAt: 250, properties: { tags: ['person'] } },
      { originalName: 'Dee', updatedAt: 100, file: { id: 3 }, properties: { tags: ['person'] } },
      { originalName: 'Acme', updatedAt: 400, file: { id: 4 }, properties: { tags: ['client'] } },
    ])
    const pageFilter = { kind: 'tag' as const, operator: 'is' as const, values: ['Person'] }
    expect((await index.search('', { pageFilter })).map((r) => r.name)).toEqual(['Ada', 'Bob', 'Dee'])
    expect((await index.search('', { pageFilter, limit: 2 })).map((r) => r.name)).toEqual(['Ada', 'Bob'])
    expect((await index.search('')).map((r) => r.name)).toEqual(['Acme', 'Ada', 'Bob', 'Dee'])
  })

  it('PageIndex recents leave out the plugin\'s own pages, which typed queries still find (U-42)', async () => {
    const index = new PageIndex(async () => [
      { originalName: 'Tasks', updatedAt: 900, file: { id: 1 } },
      { originalName: 'Projects', updatedAt: 800, file: { id: 2 } },
      { originalName: 'Tasks Hub', updatedAt: 700, file: { id: 3 } },
      { originalName: 'Tasks/(T-1) Alpha', updatedAt: 600, file: { id: 4 } },
      { originalName: 'Notes', updatedAt: 500, file: { id: 5 } },
    ])
    expect((await index.search('')).map((r) => r.name)).toEqual(['Tasks/(T-1) Alpha', 'Notes'])
    expect((await index.search('tasks hub'))[0].name).toBe('Tasks Hub')
  })

  it('PageIndex counts pages with blocks as recent and falls back to files if the query fails (U-42)', async () => {
    const pages = [
      { originalName: 'New Idea', name: 'new idea', updatedAt: 500 },
      { originalName: 'status', name: 'status', updatedAt: 900 },
      { originalName: 'Saved', name: 'saved', updatedAt: 100, file: { id: 1 } },
    ]
    const withBlocks = new PageIndex(async () => pages, async () => namesFromRows([['new idea'], ['saved']]))
    expect((await withBlocks.search('')).map((r) => r.name)).toEqual(['New Idea', 'Saved'])

    const failing = new PageIndex(async () => pages, async () => {
      throw new Error('query failed')
    })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect((await failing.search('')).map((r) => r.name)).toEqual(['Saved'])
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()

    expect(namesFromRows([['A'], 'b'])).toEqual(new Set(['a', 'b']))
    expect(namesFromRows([[1]])).toBeNull()
    expect(namesFromRows(null)).toBeNull()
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

  it.each(['before', 'after'] as const)(
    'drops a pre-invalidate fetch that resolves %s the newer one',
    async (staleOrder) => {
      const resolvers: Array<(pages: Array<{ originalName: string }>) => void> = []
      const fetchAll = vi.fn(
        () =>
          new Promise<Array<{ originalName: string }>>((resolve) => {
            resolvers.push(resolve)
          })
      )
      const idx = new PageIndex(fetchAll)
      const graphA = idx.getCandidates()

      idx.invalidate()
      const graphB = idx.getCandidates()
      expect(fetchAll).toHaveBeenCalledTimes(2)

      if (staleOrder === 'before') {
        resolvers[0]([{ originalName: 'Graph A page' }])
        await graphA
        // The stale request must neither fill the cache nor clear the newer in-flight fetch.
        const joined = idx.getCandidates()
        expect(fetchAll).toHaveBeenCalledTimes(2)
        resolvers[1]([{ originalName: 'Graph B page' }])
        expect((await joined).map((c) => c.name)).toEqual(['Graph B page'])
      } else {
        resolvers[1]([{ originalName: 'Graph B page' }])
        await graphB
        resolvers[0]([{ originalName: 'Graph A page' }])
        await graphA
      }

      expect((await graphB).map((c) => c.name)).toEqual(['Graph B page'])
      expect((await idx.getCandidates()).map((c) => c.name)).toEqual(['Graph B page'])
      expect(fetchAll).toHaveBeenCalledTimes(2)
    }
  )
})

describe('Create Task & Create Project modals [[ page autocomplete', () => {
  let pageIndex: PageIndex
  let createTaskSpy: Mock<UiContext['mutations']['createTask']>
  let createProjectSpy: Mock<UiContext['mutations']['createProject']>
  let openPageSpy: Mock<UiContext['openPage']>
  let ctx: UiContext

  beforeEach(() => {
    document.body.innerHTML = ''
    pageIndex = new PageIndex(async () => [
      { originalName: 'Alice', updatedAt: 300, file: { id: 1 } },
      { originalName: 'Architecture Doc', updatedAt: 200, file: { id: 2 } },
      { originalName: 'Q4 Launch', updatedAt: 100, file: { id: 3 } },
    ])
    createTaskSpy = vi.fn(async (input) => ({
      task: {
        entityType: 'task',
        order: null,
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
        statusHistory: [],
        propsExpanded: false,
        tasksExpanded: false,
        customProperties: {},
        commentCount: 0,
        commentsBlockUuid: null,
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
        order: null,
        rawBlock1Content: null,
        hasPropertiesBlock: true,
        statusHistory: [],
        propsExpanded: false,
        tasksExpanded: false,
        customProperties: {},
        commentCount: 0,
        commentsBlockUuid: null,
      },
      titleChanged: false,
    }))
    openPageSpy = vi.fn()

    const store = createMockStore()
    ctx = createMockUiContext({
      store,
      mutations: createMockMutations(
        { createTask: createTaskSpy, createProject: createProjectSpy },
        { store }
      ),
      searchPages: (q) => pageIndex.search(q),
      openPage: openPageSpy,
    })
  })

  afterEach(() => {
    closeActivePageAutocomplete()
    closeActiveModal()
    document.body.innerHTML = ''
  })

  it('opens page picker on [[ in New Task modal, inserts [[Page]] on Enter without submitting, and submits on second Enter', async () => {
    openCreateTaskModal(ctx)

    const titleInput = document.querySelector('[data-latm-create-task-title]') as HTMLInputElement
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

  it('opens each level of a nested link on its own', () => {
    const container = document.createElement('div')
    const openPageSpy = vi.fn()
    appendRichTitle(document, container, 'Review [[Some page [[link]]]] now', openPageSpy)
    expect(container.textContent).toBe('Review Some page link now')

    const click = (page: string) =>
      container
        .querySelector(`[data-latm-page-link="${page}"]`)!
        .dispatchEvent(new MouseEvent('click', { bubbles: true }))
    click('link')
    expect(openPageSpy.mock.calls).toEqual([['link', false]])
    click('Some page [[link]]')
    expect(openPageSpy.mock.calls.slice(1)).toEqual([['Some page [[link]]', false]])
  })
})

describe('U-36: Task/Project results in the page autocomplete', () => {
  const TASK = 'Tasks/(T-1) Task 1'
  const PROJECT = 'Projects/(P-2) Launch Plan'
  const store = createMockStore({
    tasks: [createTaskRecord({ numericId: 1, title: 'Task 1', status: 'In Progress' })],
    projects: [createProjectRecord({ numericId: 2, title: 'Launch Plan', status: 'Canceled' })],
  })
  const api = {
    getEntity: (name: string) => store.getEntityByPageName(name),
    getSettings: () => store.settings,
  }
  const baseResults = (): PageSearchResult[] => [
    { name: TASK },
    { name: PROJECT },
    { name: 'Alice' },
    { name: 'Tasks/(T-9) Draft', isNew: true },
  ]

  afterEach(() => {
    closeActivePageAutocomplete()
    document.body.innerHTML = ''
  })

  it('annotates existing Task/Project results only, keeping the canonical name', () => {
    const [task, project, plain, created] = annotateEntitySearchResults(baseResults(), api)
    expect(task.name).toBe(TASK)
    expect(task.entity).toMatchObject({
      entityType: 'task',
      ticketId: 'T-1',
      title: 'Task 1',
      statusName: 'In Progress',
      closed: false,
    })
    expect(project.name).toBe(PROJECT)
    expect(project.entity).toMatchObject({
      entityType: 'project',
      ticketId: 'P-2',
      title: 'Launch Plan',
      statusName: 'Canceled',
      closed: true,
    })
    expect(plain).toEqual({ name: 'Alice' })
    expect(created).toEqual({ name: 'Tasks/(T-9) Draft', isNew: true })
  })

  const mount = (mode: 'wikilink' | 'whole-value', results: PageSearchResult[]) => {
    const input = document.createElement('input')
    document.body.appendChild(input)
    const onApplied = vi.fn()
    const ac = new PageAutocompleteController({
      doc: document,
      input,
      mode,
      searchPages: async () => annotateEntitySearchResults(results, api),
      onApplied,
    })
    return { input, ac, onApplied }
  }

  const items = () => Array.from(document.querySelectorAll<HTMLElement>('.latm-page-ac-item'))

  it('renders a ticket pill, a display-only status icon and the title without the namespace', async () => {
    const { input, ac } = mount('whole-value', baseResults())
    input.value = 'task'
    input.dispatchEvent(new Event('input'))
    await vi.waitFor(() => expect(items()).toHaveLength(4))

    const [task, project, plain, created] = items()
    expect(task.textContent).toBe('T-1Task 1')
    expect(task.querySelector('.latm-pill-ticket')?.textContent).toBe('T-1')
    const icon = task.querySelector('.latm-page-ac-status')
    expect(icon?.getAttribute('title')).toBe('In Progress')
    expect(icon?.querySelector('svg')).not.toBeNull()
    // Display-only: a plain span, not a button or other control.
    expect(task.querySelector('.latm-page-ac-title button, [role="button"]')).toBeNull()
    // The query is highlighted in the shown title, not in a hidden namespace.
    expect(task.querySelector('.latm-search-title mark')?.textContent).toBe('Task')

    expect(project.textContent).toBe('P-2Launch Plan')
    expect(project.querySelector('.latm-pill-project-icon')).not.toBeNull()
    expect(project.querySelector('.latm-search-result-completed')).not.toBeNull()
    expect(project.textContent).not.toContain('Projects/')

    // Other pages and "Create page:" entries keep their existing rendering.
    expect(plain.querySelector('.latm-pill-ticket, .latm-page-ac-status')).toBeNull()
    expect(plain.textContent).toBe('Alice')
    expect(created.querySelector('.latm-pill-ticket, .latm-page-ac-status')).toBeNull()
    expect(created.textContent).toContain('Create page: Tasks/(T-9) Draft')
    ac.destroy()
  })

  it('clicking the status icon selects the result and saves the full page name', async () => {
    const { input, ac, onApplied } = mount('whole-value', baseResults())
    input.value = 'launch'
    input.dispatchEvent(new Event('input'))
    await vi.waitFor(() => expect(items().length).toBeGreaterThan(0))

    const icon = items()[1].querySelector('.latm-page-ac-status') as HTMLElement
    icon.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    expect(input.value).toBe(PROJECT)
    expect(onApplied).toHaveBeenCalledWith(PROJECT, expect.objectContaining({ name: PROJECT }))
    expect(document.querySelector('[data-latm-mount="page-autocomplete"]')).toBeNull()
    ac.destroy()
  })

  it('keyboard selection in wiki-link mode inserts the canonical [[Tasks/...]] link', async () => {
    const { input, ac } = mount('wikilink', baseResults())
    input.value = 'See [[task'
    input.setSelectionRange(10, 10)
    input.dispatchEvent(new Event('input'))
    await vi.waitFor(() => expect(items().length).toBeGreaterThan(0))

    const enter = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true })
    expect(ac.handleKeyDown(enter)).toBe(true)
    expect(input.value).toBe(`See [[${TASK}]]`)
    ac.destroy()
  })
})
