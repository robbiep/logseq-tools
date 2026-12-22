/**
 * The Comments popover of task rows and project rows/cards (T-21183.5), opened from mounted views
 * on the real store and mutations against the in-memory Logseq: the row buttons, opening and
 * closing, writing comments, and the row staying in place while its count changes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EntityMutations } from '../data/mutations'
import { TaskManagerStore } from '../data/store'
import { TodoSyncManager } from '../data/todoSync'
import { PageViewsManager } from '../host/pageViews'
import { TASKS_HUB_PAGE_NAME } from '../hubPage'
import { COMMENTS_CONTAINER_CONTENT } from '../model/comments'
import { createCommentsTrigger, planCommentsPopover } from '../ui/commentsPopover'
import type { UiContext } from '../ui/context'
import { closeAllPopovers, isPopoverOpen, POPOVER_KEYS } from '../ui/popoverManager'
import { createMockUiContext } from './helpers/factories'
import { createFakeLogseq, installFakeLogseq, type FakeLogseq } from './helpers/logseqFake'

const ALPHA = 'Tasks/(T-1) Alpha'
const BETA = 'Tasks/(T-2) Beta'
const CHILD = 'Tasks/(T-3) Child'
const PROJECT = 'Projects/(P-1) Launch'
const LATER = 'Projects/(P-2) Later'
const STAMPS = 'created:: Jan 1st, 2026 09:00:00\nedited:: Jan 1st, 2026 09:00:00'
const EXPANDED = '<!-- latm: {"v":1,"tasksExpanded":true} -->'

let fake: FakeLogseq
let store: TaskManagerStore
let mutations: EntityMutations
let ctx: UiContext
let manager: PageViewsManager
let restoreLogseq: () => void
let currentPage: string

const comments = (id: string, ...bodies: string[]) => ({
  uuid: `${id}-box`,
  content: COMMENTS_CONTAINER_CONTENT,
  children: bodies.map((body, i) => ({ uuid: `${id}-c${i + 1}`, content: `${body}\n${STAMPS}` })),
})

const main = () => document.querySelector<HTMLElement>('#main-content-container')!
const popover = () => document.querySelector<HTMLElement>('[data-latm-mount="comments-popover"]')
const row = (ticket: string) =>
  main().querySelector<HTMLElement>(
    `.latm-task-row[data-latm-task-ticket="${ticket}"], [data-latm-project-ticket="${ticket}"]`
  )!
const trigger = (ticket: string) =>
  row(ticket).querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"][aria-label*="comment"]')!
const isPlaceholder = (btn: Element) => btn.classList.contains('latm-hover-reveal')
const composer = () => popover()!.querySelector<HTMLTextAreaElement>('[aria-label="Add a comment"]')!
const editor = () => popover()!.querySelector<HTMLTextAreaElement>('[role="listitem"] textarea')
const bodies = () =>
  [...popover()!.querySelectorAll('[role="listitem"] .latm-comment-body')].map((el) => el.textContent)
const button = (label: string, root: ParentNode = popover()!) =>
  [...root.querySelectorAll('button')].find(
    (b) => (b.getAttribute('aria-label') ?? b.textContent) === label && !b.closest('[hidden]')
  )!
const type = (input: HTMLTextAreaElement, value: string) => {
  input.focus()
  input.value = value
  input.setSelectionRange(value.length, value.length)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}
const press = (el: Element, key: string, init: KeyboardEventInit = {}) =>
  el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }))
/** A whole click, as the outside-press handlers see it. */
const click = (el: Element, init: MouseEventInit = {}) => {
  for (const name of ['mousedown', 'mouseup', 'click']) {
    el.dispatchEvent(new MouseEvent(name, { bubbles: true, cancelable: true, ...init }))
  }
}
/** Popovers listen for outside presses from the next task on. */
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

async function openPage(name: string) {
  currentPage = name
  document.body.innerHTML = `
    <div id="main-content-container"><div class="page">
      <div class="relative"><div><div class="page-blocks-inner"></div></div></div>
    </div></div>`
  await manager.sync()
}
/** Clicks Hub controls, then lets the Hub adopt the view state they saved (one full render). */
const show = (...selectors: string[]) => {
  for (const selector of selectors) click(main().querySelector(selector)!)
  store.notify()
}
async function openComments(ticket: string) {
  click(trigger(ticket))
  await tick()
  await vi.waitFor(() => expect(popover()!.textContent).not.toContain('Loading comments…'))
}

beforeEach(async () => {
  fake = createFakeLogseq({
    pages: [
      { name: TASKS_HUB_PAGE_NAME, uuid: 'hub-page', blocks: [''] },
      {
        name: ALPHA,
        uuid: 'alpha-page',
        blocks: [
          `status:: Todo\nproject:: [[${PROJECT}]]\n${EXPANDED}`,
          comments('alpha', 'First', `Blocked by [[${BETA}]]`),
        ],
      },
      { name: BETA, uuid: 'beta-page', blocks: [`status:: Todo\nproject:: [[${PROJECT}]]`, ''] },
      { name: CHILD, uuid: 'child-page', blocks: [`status:: Todo\nparent-task:: [[${ALPHA}]]`, ''] },
      { name: PROJECT, uuid: 'project-page', blocks: [`status:: Active\n${EXPANDED}`, comments('project', 'Kickoff')] },
      { name: LATER, uuid: 'later-page', blocks: ['status:: Active', ''] },
    ],
  })
  restoreLogseq = installFakeLogseq(fake)
  fake.Editor.getCurrentPage = vi.fn(async () => ({
    originalName: currentPage,
    name: currentPage.toLowerCase(),
  })) as unknown as typeof fake.Editor.getCurrentPage
  store = new TaskManagerStore()
  const todoSync = new TodoSyncManager(store)
  mutations = new EntityMutations(store, todoSync)
  await store.hydrate()
  // The fake answers no property queries: read the pages' properties from their blocks.
  await store.refreshPages([ALPHA, BETA, CHILD, PROJECT, LATER])
  store.lastHydratedGraphUrl = 'graph-a'
  ctx = createMockUiContext({
    store,
    todoSync,
    mutations,
    searchPages: vi.fn(async () => [{ name: 'Jane Doe', isJournal: false }]),
  })
  manager = new PageViewsManager(ctx)
  store.subscribe(() => manager.refreshMounted())
})

afterEach(() => {
  manager.destroy()
  closeAllPopovers()
  store.cancelUnconfirmedRechecks()
  restoreLogseq()
  document.body.replaceChildren()
  window.localStorage.clear()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

/** Every view with a comments button: how to get there, and a row with and without comments. */
const VIEWS: Array<[name: string, open: () => Promise<void>, ticket: string, count: number, empty: string | null]> = [
  ['Hub Tasks List', () => openPage(TASKS_HUB_PAGE_NAME), 'T-1', 2, 'T-2'],
  [
    'Hub Tasks Table',
    async () => {
      await openPage(TASKS_HUB_PAGE_NAME)
      show('[data-latm-task-view="table"]')
    },
    'T-1',
    2,
    'T-2',
  ],
  ...(['List', 'Table', 'Grid'] as const).map(
    (layout): (typeof VIEWS)[number] => [
      `Hub Projects ${layout}`,
      async () => {
        await openPage(TASKS_HUB_PAGE_NAME)
        show('[data-latm-pane="projects"]', `[data-latm-proj-view="${layout.toLowerCase()}"]`)
      },
      'P-1',
      1,
      'P-2',
    ]
  ),
  ['Project page tasks', () => openPage(PROJECT), 'T-1', 2, 'T-2'],
]

describe('a Task/Project page', () => {
  it('shows a view state change that comes with a comment on one of its tasks', async () => {
    await openPage(PROJECT)
    const header = main().querySelector('[data-latm-mount="project-header"]')!.firstElementChild!
    const alpha = store.getTask(ALPHA)!
    // Still to be rendered, as after an update held back by a title edit.
    vi.spyOn(manager, 'refreshMounted').mockImplementationOnce(() => {})
    store.upsertLocalEntity({ ...alpha, commentCount: alpha.commentCount + 1 })
    manager.refreshMounted({ allowPatch: false })
    expect(header.isConnected).toBe(false)
  })
})

describe.each(VIEWS)('%s', (_name, open, ticket, count, empty) => {
  it('shows the count, or a placeholder without comments, and opens the thread', async () => {
    await open()
    expect(trigger(ticket).textContent).toBe(String(count))
    expect(isPlaceholder(trigger(ticket))).toBe(false)
    expect(trigger(empty!).textContent).toBe('')
    expect(isPlaceholder(trigger(empty!))).toBe(true)
    expect(trigger(empty!).getAttribute('aria-label')).toBe(`Add comment to ${empty}`)

    await openComments(ticket)
    expect(popover()!.parentElement).toBe(document.body)
    expect(bodies()).toHaveLength(count)
    expect(document.activeElement).toBe(composer())
    expect(trigger(ticket).getAttribute('aria-expanded')).toBe('true')
  })

  it('updates the count in place as comments are added and deleted', async () => {
    await open()
    await openComments(empty!)
    const pop = popover()
    const others = row(ticket)

    type(composer(), 'Hello')
    press(composer(), 'Enter')
    await vi.waitFor(() => expect(trigger(empty!).textContent).toBe('1'))
    expect(isPlaceholder(trigger(empty!))).toBe(false)
    expect(trigger(empty!).getAttribute('aria-expanded')).toBe('true')
    expect(bodies()).toEqual(['Hello'])
    expect(document.activeElement).toBe(composer())

    click(button('Delete comment'))
    click(button('Delete'))
    await vi.waitFor(() => expect(trigger(empty!).textContent).toBe(''))
    expect(isPlaceholder(trigger(empty!))).toBe(true)

    expect(popover()).toBe(pop)
    // Not rendered again: the other row is still the same element.
    expect(row(ticket)).toBe(others)
  })
})

describe('subtasks on a Task page', () => {
  it('opens a subtask’s comments and updates its count in place', async () => {
    await openPage(ALPHA)
    const header = main().querySelector('.latm-entity-header')
    await openComments('T-3')
    type(composer(), 'On the child')
    press(composer(), 'Enter')
    await vi.waitFor(() => expect(trigger('T-3').textContent).toBe('1'))
    expect(main().querySelector('.latm-entity-header')).toBe(header)
    expect(popover()).not.toBeNull()
  })

  it('keeps a title being edited in the list when a comment lands on that row', async () => {
    await openPage(ALPHA)
    click(row('T-3').querySelector('.latm-row-title-area')!)
    const input = row('T-3').querySelector<HTMLInputElement>('[data-latm-row-title-input]')!
    input.value = 'Half-typed'
    await mutations.addComment(CHILD, 'Landed meanwhile')
    expect(input.isConnected).toBe(true)
    expect(input.value).toBe('Half-typed')

    press(input, 'Escape')
    await vi.waitFor(() => expect(trigger('T-3').textContent).toBe('1'))
  })
})

describe('when the rows render again', () => {
  it('keeps the popover, its draft and focus', async () => {
    await openPage(TASKS_HUB_PAGE_NAME)
    await openComments('T-2')
    const before = row('T-2')
    type(composer(), 'Draft')
    store.notify()
    expect(row('T-2')).not.toBe(before)
    expect(composer().value).toBe('Draft')
    expect(document.activeElement).toBe(composer())
    expect(trigger('T-2').getAttribute('aria-expanded')).toBe('true')
    // The new row's button still closes it.
    click(trigger('T-2'))
    expect(popover()).toBeNull()
  })

  it('moves a project sorted by Edited to its new place', async () => {
    await openPage(TASKS_HUB_PAGE_NAME)
    for (const name of [PROJECT, LATER]) await mutations.updateProjectFields(name, { priority: 'High' })
    show('[data-latm-pane="projects"]')
    click(main().querySelector('[data-latm-open-display]')!)
    click(document.querySelector('[data-latm-sort-opt="edited"]')!)
    click(document.body)
    const order = () =>
      [...main().querySelectorAll('[data-latm-project-ticket]')].map((el) => el.getAttribute('data-latm-project-ticket'))
    expect(order()).toEqual(['P-1', 'P-2'])
    await openComments('P-1')
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 3_600_000 })
    type(composer(), 'Bump')
    press(composer(), 'Enter')
    await vi.waitFor(() => expect(order()).toEqual(['P-2', 'P-1']))
    expect(trigger('P-1').textContent).toBe('2')
    expect(popover()).not.toBeNull()
  })

  it('shows a read-only count on context rows, and no button without comments', async () => {
    await openPage(TASKS_HUB_PAGE_NAME)
    click(main().querySelector('[data-latm-open-search]')!)
    const input = main().querySelector<HTMLInputElement>('.latm-topbar-search input')!
    input.value = 'Child'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await vi.waitFor(() => expect(row('T-1').hasAttribute('data-latm-context-row')).toBe(true))
    expect(trigger('T-1').disabled).toBe(true)
    expect(trigger('T-1').textContent).toBe('2')
    await mutations.deleteComment(ALPHA, 'alpha-c1')
    await mutations.deleteComment(ALPHA, 'alpha-c2')
    expect(trigger('T-1')).toBeNull()
  })
})

describe('the popover', () => {
  beforeEach(() => openPage(TASKS_HUB_PAGE_NAME))

  it('names the entity, follows a rename, and opens its page by its present name', async () => {
    await openComments('T-1')
    expect(popover()!.getAttribute('aria-label')).toBe('Comments on T-1')
    expect(popover()!.textContent).toContain('Alpha')
    await mutations.renameEntity(ALPHA, 'Renamed')
    expect(popover()!.textContent).toContain('Renamed')

    button('Open page').dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))
    expect(ctx.openPage).toHaveBeenCalledExactlyOnceWith('Tasks/(T-1) Renamed', true)
    expect(popover()).toBeNull()
  })

  it('edits a comment', async () => {
    await openComments('T-1')
    click(button('Edit comment'))
    type(editor()!, 'First, edited')
    press(editor()!, 'Enter')
    await vi.waitFor(() => expect(bodies()[0]).toBe('First, edited'))
    expect(trigger('T-1').textContent).toBe('2')
  })

  it('closes on a second click, and moves to another row’s button', async () => {
    await openComments('T-1')
    click(trigger('T-1'))
    expect(popover()).toBeNull()
    expect(trigger('T-1').getAttribute('aria-expanded')).toBe('false')

    await openComments('T-1')
    await openComments('T-2')
    expect(document.querySelectorAll('[data-latm-mount="comments-popover"]')).toHaveLength(1)
    expect(popover()!.getAttribute('aria-label')).toBe('Comments on T-2')
    expect(trigger('T-1').getAttribute('aria-expanded')).toBe('false')
  })

  it('closes on an outside press, but not on one inside it or on a page suggestion', async () => {
    await openComments('T-2')
    type(composer(), 'See [[ja')
    await vi.waitFor(() => expect(isPopoverOpen(POPOVER_KEYS.pageAutocomplete)).toBe(true))
    click(popover()!)
    type(composer(), 'See [[jan')
    await vi.waitFor(() => expect(document.querySelector('.latm-page-ac-item')).not.toBeNull())
    click(document.querySelector('.latm-page-ac-item')!)
    expect(composer().value).toContain('[[Jane Doe]]')
    expect(popover()).not.toBeNull()

    click(row('T-1'))
    expect(popover()).toBeNull()
  })

  it('takes Esc in order: page suggestions, an open edit, then itself, returning focus to the row', async () => {
    await openComments('T-1')
    click(button('Edit comment'))
    type(editor()!, 'First [[ja')
    await vi.waitFor(() => expect(isPopoverOpen(POPOVER_KEYS.pageAutocomplete)).toBe(true))

    press(editor()!, 'Escape')
    expect(isPopoverOpen(POPOVER_KEYS.pageAutocomplete)).toBe(false)
    expect(editor()!.value).toBe('First [[ja')
    press(editor()!, 'Escape')
    expect(editor()).toBeNull()
    expect(popover()).not.toBeNull()
    press(composer(), 'Escape', { isComposing: true })
    expect(popover()).not.toBeNull()
    press(composer(), 'Escape')
    expect(popover()).toBeNull()
    expect(document.activeElement).toBe(trigger('T-1'))
  })

  it('stays open under a picker opened from a Task pill in a comment', async () => {
    await openComments('T-1')
    const pill = popover()!.querySelector('.latm-comment-body [data-latm-picker="status"]')!
    click(pill)
    await tick()
    expect(isPopoverOpen(POPOVER_KEYS.status)).toBe(true)
    expect(popover()).not.toBeNull()

    press(document.activeElement!, 'Escape')
    expect(isPopoverOpen(POPOVER_KEYS.status)).toBe(false)
    expect(popover()).not.toBeNull()
  })

  it('stays open under that picker after the pill was redrawn', async () => {
    await openComments('T-1')
    const pill = () => popover()!.querySelector('.latm-comment-body [data-latm-picker="status"]')!
    const before = pill()
    click(before)
    await tick()
    await mutations.updateTaskFields(BETA, { status: 'In Progress' })
    expect(before.isConnected).toBe(false)
    expect(isPopoverOpen(POPOVER_KEYS.status)).toBe(true)

    press(document.body, 'Escape')
    expect(isPopoverOpen(POPOVER_KEYS.status)).toBe(false)
    expect(popover()).not.toBeNull()
  })

  it.each([
    // From the keyboard: a press with the mouse closes the picker anyway.
    ['its comment is edited', () => button('Edit comment', popover()!.querySelectorAll('[role="listitem"]')[1]).click()],
    ['the page is opened', () => button('Open page').click()],
  ])('closes the picker of a redrawn pill when %s', async (_when, act) => {
    await openComments('T-1')
    click(popover()!.querySelector('.latm-comment-body [data-latm-picker="status"]')!)
    await tick()
    await mutations.updateTaskFields(BETA, { status: 'In Progress' })
    expect(isPopoverOpen(POPOVER_KEYS.status)).toBe(true)
    act()
    expect(isPopoverOpen(POPOVER_KEYS.status)).toBe(false)
  })

  it('gives focus back on Esc only when it was opened from the keyboard', async () => {
    for (const [detail, returned] of [[0, true], [1, false]] as const) {
      click(trigger('T-1'), { detail })
      await tick()
      press(composer(), 'Escape')
      expect(popover()).toBeNull()
      expect(document.activeElement === trigger('T-1')).toBe(returned)
    }
  })

  it('shows a ticket ID and type changed meanwhile', async () => {
    await openComments('T-2')
    const { priority, ...beta } = store.getTask(BETA)!
    store.removeLocalEntity(BETA)
    const name = 'Projects/(P-9) Beta'
    store.upsertLocalEntity({
      ...store.getProject(LATER)!,
      ...{ uuid: beta.uuid, title: beta.title, priority },
      ...{ ticketId: 'P-9', numericId: 9, originalName: name, lowerName: name.toLowerCase() },
    })
    expect(popover()!.getAttribute('aria-label')).toBe('Comments on P-9')
    expect(popover()!.querySelector('.latm-ticket-pill')!.textContent).toBe('P-9')
    expect(button('Open page').title).toContain('Open project page')
  })

  it('no longer marks a button of the old uuid as expanded after a re-index', async () => {
    await openComments('T-2')
    // In a row that was not rendered again yet.
    const stale = createCommentsTrigger(document, store.getTask(BETA)!)
    document.body.appendChild(stale)
    expect(stale.getAttribute('aria-expanded')).toBe('true')
    store.upsertLocalEntity({ ...store.getTask(BETA)!, uuid: 'beta-page-2' })
    expect(stale.getAttribute('aria-expanded')).toBe('false')
  })

  it('brings back a sent comment that failed to save after it was closed', async () => {
    await openComments('T-2')
    let fail!: (err: Error) => void
    vi.spyOn(mutations, 'addComment').mockReturnValueOnce(new Promise((_, reject) => (fail = reject)))
    type(composer(), 'Important')
    press(composer(), 'Enter')
    press(composer(), 'Escape')
    expect(popover()).toBeNull()
    fail(new Error('disk full'))
    await vi.waitFor(() => expect(ctx.showToast).toHaveBeenCalled())

    await openComments('T-1')
    expect(composer().value).toBe('')
    await openComments('T-2')
    expect(composer().value).toBe('Important')
    press(composer(), 'Escape')
    await openComments('T-2')
    expect(composer().value).toBe('')
  })

  it('follows its page to a new uuid after a re-index', async () => {
    await openComments('T-2')
    type(composer(), 'Draft')
    store.upsertLocalEntity({ ...store.getEntityByPageName(BETA)!, uuid: 'beta-page-2' })
    expect(composer().value).toBe('Draft')
    expect(trigger('T-2').getAttribute('aria-expanded')).toBe('true')
    press(composer(), 'Escape')
    expect(document.activeElement).toBe(trigger('T-2'))

    await openComments('T-2')
    store.upsertLocalEntity({ ...store.getEntityByPageName(BETA)!, uuid: 'beta-page-3' })
    click(trigger('T-2'))
    expect(popover()).toBeNull()
  })

  it('switches between two tasks with the same ticket ID in one click', async () => {
    const twin = 'Tasks/(T-2) Twin'
    store.upsertLocalEntity({
      ...store.getEntityByPageName(BETA)!,
      uuid: 'twin-page',
      title: 'Twin',
      originalName: twin,
      lowerName: twin.toLowerCase(),
    })
    const buttons = () => [...main().querySelectorAll('button[aria-label$="to T-2"]')]
    click(buttons()[0])
    await tick()
    const first = popover()
    store.notify()
    click(buttons()[1])
    expect(popover()).not.toBeNull()
    expect(popover()).not.toBe(first)
  })

  it('does not start a row drag or change the selection', async () => {
    const btn = trigger('T-1')
    btn.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 }))
    document.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 60, clientY: 60 }))
    expect(document.querySelector('.latm-drag-overlay')).toBeNull()
    document.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }))
    await openComments('T-1')
    expect(main().querySelector('.latm-task-row-selected')).toBeNull()
  })

  it('closes when its view goes away: another page, another graph, unload', async () => {
    await openComments('T-1')
    await openPage(BETA)
    expect(popover()).toBeNull()

    await openPage(TASKS_HUB_PAGE_NAME)
    await openComments('T-1')
    manager.resetForGraphChange()
    expect(popover()).toBeNull()

    await openPage(TASKS_HUB_PAGE_NAME)
    await openComments('T-1')
    manager.destroy()
    expect(popover()).toBeNull()
  })
})

describe('placement', () => {
  const plan = (top: number, height: number, left = 100, width = 1200) =>
    planCommentsPopover({ top, bottom: top + 20, left }, { width, height }, 380)

  it('opens below while there is room, else to the roomier side, within the viewport', () => {
    expect(plan(100, 900)).toMatchObject({ side: 'below', maxHeight: 480 })
    expect(plan(500, 900)).toMatchObject({ side: 'below', maxHeight: 366 })
    expect(plan(800, 900)).toMatchObject({ side: 'above', maxHeight: 480 })
    expect(plan(150, 400)).toMatchObject({ side: 'below', maxHeight: 216 })
  })

  it('stays in the window when the button is scrolled partly or wholly out of it', () => {
    for (const top of [-300, -10, 895, 1200]) {
      const { maxHeight, offset } = plan(top, 900)
      expect(offset).toBeGreaterThanOrEqual(10)
      expect(maxHeight).toBeGreaterThan(400)
      expect(offset + maxHeight).toBeLessThanOrEqual(890)
    }
  })

  it('moves back into the window when that gets smaller', async () => {
    await openPage(TASKS_HUB_PAGE_NAME)
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(380)
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(600, 100, 30, 20))
    await openComments('T-1')
    expect(popover()!.style.left).toBe('600px')
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(700)
    window.dispatchEvent(new Event('resize'))
    expect(popover()!.style.left).toBe('310px')
  })

  it('starts at the button, moved left as far as the window needs', () => {
    expect(plan(100, 900, 300).left).toBe(300)
    expect(plan(100, 900, 1100).left).toBe(810)
    expect(plan(100, 900, 200, 390).left).toBe(10)
  })

  it('stays in the window when measured while still scaled down by its opening animation', async () => {
    await openPage(TASKS_HUB_PAGE_NAME)
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(380)
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return this === popover() ? new DOMRect(0, 0, 350, 100) : new DOMRect(window.innerWidth - 60, 100, 30, 20)
    })
    await openComments('T-1')
    expect(parseFloat(popover()!.style.left) + 380).toBeLessThanOrEqual(window.innerWidth)
  })
})
