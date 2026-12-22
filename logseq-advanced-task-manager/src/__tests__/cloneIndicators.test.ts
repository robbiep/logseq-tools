// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PageViewsManager } from '../host/pageViews'
import { REFERENCE_PROPS_HIDDEN_CLASS, syncReferenceEntityProps } from '../host/referenceProps'
import type { EntityRecord, ProjectRecord, TaskRecord } from '../model/types'
import { createMockStore, createMockUiContext, createProjectRecord, createTaskRecord } from './helpers/factories'
import { createFakeLogseq, installFakeLogseq } from './helpers/logseqFake'

/** U-116: `<source ID> cloned as` before a clone's header link in its source's Linked References. */

const project = createProjectRecord({ numericId: 5, title: 'Launch' })
const parent = createTaskRecord({ numericId: 1, title: 'Parent' })
const source = createTaskRecord({ numericId: 2, title: 'Source', uuid: 'uuid-source' })
const links = { project: project.originalName, parentTask: parent.originalName }
const clone = createTaskRecord({ numericId: 105, title: 'Clone of Source', uuid: 'uuid-clone', clones: source.originalName, ...links })
const other = createTaskRecord({ numericId: 7, title: 'Subtask', parentTask: source.originalName })
const projectClone = createProjectRecord({ numericId: 12, title: 'Clone of Launch', clones: project.originalName })

const group = (e: EntityRecord) => `
  <div><a class="page-ref" data-ref="${e.lowerName}">${e.originalName}</a>
    <div class="blocks-container">
      <div class="ls-block" blockid="${e.ticketId}"><div class="block-content pre-block">
        <div class="page-properties">clones:: x</div></div></div>
      <div class="ls-block"><div class="block-content">A note</div></div>
    </div></div>`
const references = (kind: string, refs: EntityRecord[]) =>
  `<div class="references ${kind}">${refs.map(group).join('')}</div>`

let restoreLogseq: () => void
let manager: PageViewsManager | undefined

/** Opens `page` in the main view with `refs` as its Linked References. */
async function openPage(page: EntityRecord, refs: EntityRecord[], kind = 'page-linked') {
  document.body.innerHTML = `
    <div id="main-content-container"><div class="page">
      <div class="page-blocks-inner"></div>${references(kind, refs)}</div></div>`
  const store = createMockStore({
    tasks: [parent, source, clone, other].map((t): TaskRecord => ({ ...t })),
    projects: [project, projectClone].map((p): ProjectRecord => ({ ...p })),
  })
  const ctx = createMockUiContext({ store })
  const current = { originalName: page.originalName, name: page.lowerName }
  vi.spyOn(logseq.Editor, 'getCurrentPage').mockImplementation(async () => current as never)
  manager = new PageViewsManager(ctx)
  syncReferenceEntityProps(document)
  await manager.sync()
  return { store, manager }
}

const prefixes = () => Array.from(document.querySelectorAll<HTMLElement>('[data-latm-mount="clone-indicator"]'))
/** Each prefix with the page link it precedes. */
const lines = () =>
  prefixes().map((p) => [p.textContent, p.nextElementSibling?.getAttribute('data-ref')])

beforeEach(() => {
  restoreLogseq = installFakeLogseq(createFakeLogseq())
})

afterEach(() => {
  manager?.destroy()
  manager = undefined
  vi.restoreAllMocks()
  restoreLogseq()
  document.body.innerHTML = ''
})

describe('clone indicators in Linked References (U-116)', () => {
  it('names the source before a cloned Task only, and keeps its Block 1 hidden', async () => {
    await openPage(source, [other, clone])
    expect(lines()).toEqual([['T-2 cloned as', clone.lowerName]])
    const block1 = document.querySelector('[blockid="T-105"]')!
    expect(block1.classList.contains(REFERENCE_PROPS_HIDDEN_CLASS)).toBe(true)
  })

  it('names the source before a cloned Project', async () => {
    await openPage(project, [clone, projectClone])
    expect(lines()).toEqual([['P-5 cloned as', projectClone.lowerName]])
  })

  it('shows none on pages the clone links to for another reason, or in Unlinked References', async () => {
    await openPage(parent, [clone])
    expect(prefixes()).toHaveLength(0)
    manager!.destroy()
    await openPage(source, [clone], 'page-unlinked')
    expect(prefixes()).toHaveLength(0)
  })

  it('ignores links to the clone inside referenced blocks', async () => {
    await openPage(source, [other])
    document.querySelector('.ls-block:last-child .block-content')!.innerHTML =
      `<a class="page-ref" data-ref="${clone.lowerName}">x</a>`
    manager!.syncCloneIndicators()
    expect(prefixes()).toHaveLength(0)
  })

  it('stays after renames of the clone and the source while links still hold the old names', async () => {
    const { store, manager } = await openPage(source, [clone])
    store.renameLocalEntity(clone.originalName, 'Tasks/(T-105) New clone')
    store.renameLocalEntity(source.originalName, 'Tasks/(T-2) New source')
    manager.refreshMounted()
    manager.syncCloneIndicators()
    expect(lines()).toEqual([['T-2 cloned as', clone.lowerName]])
  })

  it('keeps the same element when nothing changed, and drops it with the clones link', async () => {
    const { store, manager } = await openPage(source, [clone])
    const [prefix] = prefixes()
    manager.syncCloneIndicators()
    expect(prefixes()).toEqual([prefix])
    store.upsertLocalEntity({ ...clone, clones: null })
    manager.syncCloneIndicators()
    expect(prefixes()).toHaveLength(0)
  })

  it('shows it in a Right Sidebar item, and removes it on teardown', async () => {
    const { manager } = await openPage(parent, [clone])
    document.body.insertAdjacentHTML(
      'beforeend',
      `<div id="right-sidebar"><div class="sidebar-item item-type-page">
        <div class="sidebar-item-header"><a class="page-ref" data-ref="${source.lowerName}">x</a></div>
        <div class="sidebar-item-content"><div class="page-blocks-inner"></div>${references('page-linked', [clone])}</div>
      </div></div>`
    )
    syncReferenceEntityProps(document)
    await manager.sync()
    expect(lines()).toEqual([['T-2 cloned as', clone.lowerName]])
    expect(prefixes()[0].closest('#right-sidebar')).not.toBeNull()
    manager.destroy()
    expect(prefixes()).toHaveLength(0)
  })
})
