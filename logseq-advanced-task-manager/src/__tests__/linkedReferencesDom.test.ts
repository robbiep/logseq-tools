// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { InlinePillsManager } from '../host/inlinePills'
import { HostDomObserver } from '../host/observer'
import { PageViewsManager } from '../host/pageViews'
import { SidebarShortcutManager } from '../host/sidebar'
import type { EntityRecord } from '../model/types'
import {
  createMockStore,
  createMockUiContext,
  createProjectRecord,
  createTaskRecord,
} from './helpers/factories'
import { createFakeLogseq, installFakeLogseq } from './helpers/logseqFake'

/** T-21261: child Tasks left out of the Linked References of Project and Task pages. */

const project = createProjectRecord({ numericId: 1, title: 'Alpha', uuid: 'uuid-p1', rawBlock1Content: 'status:: Active' })
const task = (numericId: number, extra = '', parent: string | null = null) =>
  createTaskRecord({
    numericId,
    uuid: `uuid-t${numericId}`,
    project: project.originalName,
    parentTask: parent,
    rawBlock1Content: [
      `project:: [[${project.originalName}]]`,
      ...(parent ? [`parent-task:: [[${parent}]]`] : []),
      ...(extra ? [extra] : []),
    ].join('\n'),
  })
const child = task(1)
const subtask = task(2, '', child.originalName)
const linked = task(3, `customProp:: [[${project.originalName}]]`)

// ---------- Logseq OG's Linked References DOM ----------

const BLOCK1 = '<div class="ls-block"><div class="block-content pre-block"><div class="page-properties"></div></div></div>'
const NOTE = '<div class="ls-block"><div class="block-content">Note</div></div>'
const lazy = (html: string) => `<div class="lazy-visibility"><div>${html}</div></div>`
/** A block Logseq hasn't rendered yet. */
const PLACEHOLDER = lazy('<div class="animate-pulse"></div>')

const group = (page: string, ...blocks: string[]) =>
  lazy(`<div class="references-blocks-item" data-test-group="${page.toLowerCase()}">
    <div class="foldable-title"><a class="page-ref" data-ref="${page.toLowerCase()}">${page}</a></div>
    <div><div class="breadcrumb block-parents"></div>${blocks.join('')}</div></div>`)

/** The section; `groups` is `null` while it is folded. */
const references = (count: string, groups: string[] | null, kind = 'page-linked') => `
  <div class="references ${kind}"><div class="content">
    <div class="foldable-title"><div><h2 class="font-medium">${count}</h2><a class="filter"></a></div></div>
    <div>${groups ? `<div class="references-blocks">${groups.join('')}</div>` : ''}</div>
  </div></div>`

// ---------- Harness ----------

let restoreLogseq: () => void
let teardown: (() => void) | undefined

/** Opens `page` in the main view (or, with `inSidebar`, the Right Sidebar) with the managers running. */
async function open(page: EntityRecord | string, refsHtml: string, { inSidebar = false, viewed = project } = {}) {
  const name = typeof page === 'string' ? page : page.originalName
  const body = `<div class="page-blocks-inner"></div>${refsHtml}`
  document.body.innerHTML = `
    <div id="main-content-container"><div class="page">${inSidebar ? '' : body}</div></div>
    <div id="right-sidebar">${
      inSidebar
        ? `<div class="sidebar-item"><div class="sidebar-item-header"><a class="page-ref" data-ref="${name}"></a></div>
           <div class="sidebar-item-content">${body}</div></div>`
        : ''
    }</div>`
  const store = createMockStore({
    projects: [{ ...viewed }],
    tasks: [child, subtask, linked].map((t) => ({ ...t })),
  })
  const ctx = createMockUiContext({ store })
  const current = inSidebar ? 'Notes' : name
  vi.spyOn(logseq.Editor, 'getCurrentPage').mockImplementation(
    async () => ({ originalName: current, name: current.toLowerCase() }) as never
  )
  const pageViews = new PageViewsManager(ctx)
  const pills = new InlinePillsManager(document, {
    getEntity: (n) => store.getEntityByPageName(n),
    getLiveEntity: (n) => store.getLiveEntity(n),
    getEntityByUuid: (uuid) => store.getEntityByUuid(uuid),
    getEntitiesByTicketId: (id) => store.getEntitiesByTicketId(id),
    getProject: (n) => store.getProject(n),
    getSettings: () => store.settings,
    getDateFormat: () => store.dateFormat,
    updateStatus: vi.fn(),
    openPage: vi.fn(),
  })
  const sidebar = new SidebarShortcutManager(document, vi.fn(), vi.fn())
  const observer = new HostDomObserver(document, pills, pageViews, sidebar)
  // As `main.ts` does on store changes.
  store.subscribe(() => {
    pageViews.refreshMounted()
    pageViews.syncLinkedReferences()
    pills.scan()
  })
  teardown = () => {
    observer.destroy()
    pills.destroy()
    pageViews.destroy()
    sidebar.destroy()
  }
  observer.start()
  if (typeof page !== 'string') {
    await vi.waitFor(() => expect(document.querySelector('[data-latm-mount$="-header"]')).not.toBeNull())
  }
  // `PageViewsManager.sync` ends with the references. No scan here: it would hide that call missing.
  await new Promise((resolve) => setTimeout(resolve, 0))
  return { store, pageViews, pills, observer }
}

const isHidden = (el: Element) => el.closest('.latm-references-hidden') !== null
const section = () => document.querySelector('.references')!
const visibleGroups = () =>
  Array.from(document.querySelectorAll('[data-test-group]'))
    .filter((el) => !isHidden(el))
    .map((el) => el.getAttribute('data-test-group'))
/** The count the header shows: exactly one of Logseq's and the plugin's. */
const shownCount = () => {
  const shown = Array.from(document.querySelectorAll('.references > .content > .foldable-title h2')).filter(
    (el) => !el.classList.contains('latm-reference-count-hidden')
  )
  expect(shown).toHaveLength(1)
  return shown[0].textContent
}
const nativeCount = () => document.querySelector('.references > .content > .foldable-title h2:not([data-latm-mount])')!
const groupEl = (page: string) => document.querySelector(`[data-test-group="${page.toLowerCase()}"]`)!
/** Lets the observer callback (a microtask, before paint) run, but no timer. */
const beforePaint = () => Promise.resolve()

beforeEach(() => {
  restoreLogseq = installFakeLogseq(createFakeLogseq())
})

afterEach(() => {
  teardown?.()
  teardown = undefined
  vi.restoreAllMocks()
  restoreLogseq()
  document.body.innerHTML = ''
})

describe('child Tasks in Linked References (T-21261)', () => {
  it.each([false, true])('hides them and corrects the count on a Project page (sidebar: %s)', async (inSidebar) => {
    const groups = [
      group(child.originalName, lazy(BLOCK1)),
      group(subtask.originalName, PLACEHOLDER),
      group(linked.originalName, lazy(BLOCK1)),
      group('Dec 22nd, 2026', lazy(NOTE)),
    ]
    await open(project, references('4 Linked References', groups), { inSidebar })
    expect(visibleGroups()).toEqual([linked.lowerName, 'dec 22nd, 2026'])
    expect(shownCount()).toBe('2 Linked References')
    // The hidden element includes Logseq's placeholder wrapper, so no gap is left.
    expect(groupEl(child.originalName).closest('.lazy-visibility')!.matches('.latm-references-hidden')).toBe(true)
  })

  it('hides subtasks, and only those, on a Task page', async () => {
    const groups = [group(subtask.originalName, lazy(BLOCK1)), group('Notes', lazy(NOTE))]
    await open(child, references('2 Linked References', groups))
    expect(visibleGroups()).toEqual(['notes'])
    expect(shownCount()).toBe('1 Linked Reference')
  })

  it('keeps the group of a child whose notes also link to the page, one reference less', async () => {
    const groups = [group(child.originalName, lazy(BLOCK1), PLACEHOLDER)]
    await open(project, references('4 Linked References', groups))
    expect(visibleGroups()).toEqual([child.lowerName])
    expect(shownCount()).toBe('2 Linked References')
  })

  it('corrects the count of a folded section, also when only its number changes', async () => {
    await open(project, references('60 Linked References', null))
    expect(shownCount()).toBe('58 Linked References')
    nativeCount().firstChild!.nodeValue = '61 Linked References'
    await beforePaint()
    expect(shownCount()).toBe('59 Linked References')
  })

  it('still folds the section when the corrected count is pressed', async () => {
    await open(project, references('3 Linked References', null))
    const fold = vi.fn()
    section().querySelector('.foldable-title')!.addEventListener('mousedown', fold)
    const count = document.querySelector('[data-latm-mount="reference-count"]')!
    count.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    expect(fold).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['1 of 5 Linked References', '0 of 3 Linked References'],
    // Only children link to the page: without a filter the section would be hidden.
    ['1 of 2 Linked References', '0 of 0 Linked References'],
  ])('subtracts only matching children from a filtered count, and keeps the section (%s)', async (native, shown) => {
    const viewed = { ...project, rawBlock1Content: `filters:: {"${child.lowerName}" true}` }
    await open(viewed, references(native, [group(child.originalName, PLACEHOLDER)]), { viewed })
    expect(shownCount()).toBe(shown)
    expect(visibleGroups()).toEqual([])
    expect(isHidden(section())).toBe(false)
  })

  it('shows a child whose Block 1 the filter removed: the one block listed is a note', async () => {
    const viewed = { ...project, rawBlock1Content: 'filters:: {"idea" true}' }
    await open(viewed, references('1 of 5 Linked References', [group(child.originalName, PLACEHOLDER)]), { viewed })
    expect(visibleGroups()).toEqual([child.lowerName])
    expect(shownCount()).toBe('1 of 3 Linked References')
  })

  it('hides the whole section when only children are left', async () => {
    await open(project, references('2 Linked References', null))
    expect(isHidden(section())).toBe(true)
  })

  it('hides groups before paint as Logseq renders them, and puts no pills in them', async () => {
    const { observer } = await open(project, references('4 Linked References', []))
    const list = document.querySelector('.references-blocks')!
    list.insertAdjacentHTML('beforeend', group(child.originalName, PLACEHOLDER) + group(linked.originalName, PLACEHOLDER))
    await beforePaint()
    expect(visibleGroups()).toEqual([linked.lowerName])
    observer.runScan()
    expect(groupEl(child.originalName).querySelector('.latm-pill')).toBeNull()
    expect(groupEl(linked.originalName).querySelector('.latm-pill')).not.toBeNull()
  })

  it('shows a child again, with its pill, once it links to the page in another way', async () => {
    const groups = [group(child.originalName, lazy(BLOCK1)), group('Notes', lazy(NOTE))]
    const { store } = await open(project, references('3 Linked References', groups))
    expect(visibleGroups()).toEqual(['notes'])

    store.upsertLocalEntity({ ...child, rawBlock1Content: linked.rawBlock1Content })
    expect(visibleGroups()).toEqual([child.lowerName, 'notes'])
    expect(shownCount()).toBe('2 Linked References')
    expect(groupEl(child.originalName).querySelector('.latm-pill')).not.toBeNull()

    store.upsertLocalEntity({ ...child })
    expect(visibleGroups()).toEqual(['notes'])
    expect(shownCount()).toBe('1 Linked Reference')
  })

  it('shows a child again when a note that links to the page is added to it', async () => {
    await open(project, references('3 Linked References', [group(child.originalName, lazy(BLOCK1))]))
    expect(visibleGroups()).toEqual([])
    groupEl(child.originalName).lastElementChild!.insertAdjacentHTML('beforeend', PLACEHOLDER)
    nativeCount().firstChild!.nodeValue = '4 Linked References'
    await beforePaint()
    expect(visibleGroups()).toEqual([child.lowerName])
    expect(shownCount()).toBe('2 Linked References')
  })

  it("keeps a child's group whose only block is a note, while the store and the page disagree", async () => {
    await open(project, references('3 Linked References', [group(child.originalName, lazy(NOTE))]))
    expect(visibleGroups()).toEqual([child.lowerName])
  })

  it('follows renames of the page and the child while links still have the old names', async () => {
    const groups = [group(child.originalName, lazy(BLOCK1)), group('Notes', lazy(NOTE))]
    const { store } = await open(project, references('3 Linked References', groups))
    store.renameLocalEntity(project.originalName, 'Projects/(P-1) Beta')
    store.renameLocalEntity(child.originalName, 'Tasks/(T-1) New name')
    expect(visibleGroups()).toEqual(['notes'])
    expect(shownCount()).toBe('1 Linked Reference')
  })

  it.each([
    ['Unlinked References', project, 'page-unlinked', ''],
    ['a regular page', 'Notes', 'page-linked', ''],
    ['an embedded page', project, 'page-linked', 'embed-page'],
    ['a query', project, 'page-linked', 'custom-query'],
  ])('changes nothing in %s', async (_, page, kind, wrapperClass) => {
    // A placeholder: in an embed Block 1 isn't marked, so its group would be kept anyway.
    const refs = references('3 Linked References', [group(child.originalName, PLACEHOLDER)], kind)
    await open(page, `<div class="${wrapperClass}">${refs}</div>`)
    expect(visibleGroups()).toEqual([child.lowerName])
    expect(shownCount()).toBe('3 Linked References')
  })

  it.each(['resetForGraphChange', 'destroy'] as const)('leaves nothing behind after %s', async (method) => {
    const { pageViews } = await open(
      project,
      references('3 Linked References', [group(child.originalName, lazy(BLOCK1))])
    )
    expect(visibleGroups()).toEqual([])
    pageViews[method]()
    expect(visibleGroups()).toEqual([child.lowerName])
    expect(shownCount()).toBe('3 Linked References')
    expect(document.querySelector('[data-latm-mount="reference-count"]')).toBeNull()
  })
})
