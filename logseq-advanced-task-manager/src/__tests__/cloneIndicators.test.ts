// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { InlinePillsManager } from '../host/inlinePills'
import { HostDomObserver } from '../host/observer'
import { PageViewsManager } from '../host/pageViews'
import { SidebarShortcutManager } from '../host/sidebar'
import type { TaskRecord } from '../model/types'
import { createMockStore, createMockUiContext, createTaskRecord } from './helpers/factories'
import { createFakeLogseq, installFakeLogseq } from './helpers/logseqFake'

/** U-116: `<source ID> cloned as <clone pill>` in the source's Linked References. */

const parent = createTaskRecord({ numericId: 1, title: 'Parent' })
const source = createTaskRecord({ numericId: 2, title: 'Source', uuid: 'uuid-source' })
const clone = createTaskRecord({
  numericId: 105,
  title: 'Clone of Source',
  uuid: 'uuid-clone',
  clones: source.originalName,
  parentTask: parent.originalName,
})
const subtask = createTaskRecord({ numericId: 7, title: 'Subtask', parentTask: source.originalName })

let restoreLogseq: () => void
let teardown: (() => void) | undefined

/** Opens `page` in the main view with `refs` as its references, with the host managers running. */
async function openPage(page: TaskRecord, refs: TaskRecord[], kind = 'page-linked') {
  const groups = refs.map(
    (e) => `<div class="group"><a class="page-ref" data-ref="${e.lowerName}">${e.originalName}</a></div>`
  )
  document.body.innerHTML = `
    <div id="main-content-container"><div class="page">
      <div class="page-blocks-inner"></div>
      <div class="references ${kind}">${groups.join('')}</div></div></div>`
  const store = createMockStore({ tasks: [parent, source, clone, subtask].map((t) => ({ ...t })) })
  const ctx = createMockUiContext({ store })
  const current = { originalName: page.originalName, name: page.lowerName }
  vi.spyOn(logseq.Editor, 'getCurrentPage').mockImplementation(async () => current as never)

  const pageViews = new PageViewsManager(ctx)
  const pills = new InlinePillsManager(document, {
    getEntity: (name) => store.getEntityByPageName(name),
    getLiveEntity: (name) => store.getLiveEntity(name),
    getEntityByUuid: (uuid) => store.getEntityByUuid(uuid),
    getEntitiesByTicketId: (id) => store.getEntitiesByTicketId(id),
    getProject: (name) => store.getProject(name),
    getSettings: () => store.settings,
    getDateFormat: () => store.dateFormat,
    updateStatus: vi.fn(),
    openPage: vi.fn(),
  })
  const sidebar = new SidebarShortcutManager(document, vi.fn(), vi.fn())
  const observer = new HostDomObserver(document, pills, pageViews, sidebar)
  teardown = () => {
    observer.destroy()
    pills.destroy()
    pageViews.destroy()
    sidebar.destroy()
  }
  observer.start()
  await vi.waitFor(() => expect(document.querySelector('[data-latm-mount="task-header"]')).not.toBeNull())
  return { store, pageViews, pills }
}

/** What each reference header shows, in order: the indicator's text and the pill's page. */
const headers = () =>
  Array.from(document.querySelectorAll('.group')).map((g) =>
    Array.from(g.querySelectorAll(':scope > [data-latm-mount]')).map((el) =>
      el.getAttribute('data-latm-mount') === 'inline-pill' ? el.getAttribute('data-latm-page') : el.textContent
    )
  )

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

describe('clone indicators in Linked References (U-116)', () => {
  it('shows the indicator before the pill of a clone, and only the pill of other references', async () => {
    await openPage(source, [clone, subtask])
    expect(headers()).toEqual([['T-2 cloned as', clone.lowerName], [subtask.lowerName]])
  })

  it('shows only the pill on a page that is not the source, and in Unlinked References', async () => {
    await openPage(parent, [clone])
    expect(headers()).toEqual([[clone.lowerName]])
    teardown!()
    await openPage(source, [clone], 'page-unlinked')
    expect(headers()).toEqual([[clone.lowerName]])
  })

  it('follows renames of the clone and the source while links still hold the old names', async () => {
    const { store, pageViews, pills } = await openPage(source, [clone])
    store.renameLocalEntity(clone.originalName, 'Tasks/(T-105) New clone')
    store.renameLocalEntity(source.originalName, 'Tasks/(T-2) New source')
    pills.refreshAll()
    pageViews.refreshMounted()
    pageViews.syncCloneIndicators()
    expect(headers()).toEqual([['T-2 cloned as', 'tasks/(t-105) new clone']])
  })
})
