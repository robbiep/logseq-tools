import { afterEach, describe, expect, it, vi } from 'vitest'
import { EntityMutations } from '../data/mutations'
import { TaskManagerStore } from '../data/store'
import { TodoSyncManager } from '../data/todoSync'
import { isPossiblyStaleEntityName, resolveStaleEntityTarget } from '../host/staleEntityRedirect'
import { conversionPropertyUpdates, mapStatusForConversion } from '../model/convertEntity'
import { parseBlock1Meta } from '../model/latmBlock1'
import { parseEntityPageName, replaceWikiLinkTarget } from '../model/naming'
import { isPropertiesBlock, parseRawProperties } from '../model/properties'
import { projectViewSortKey, taskViewSortKey } from '../model/graphState'
import type { PluginSettings, StatusDefinition } from '../model/types'
import { DEFAULT_SETTINGS, getDefaultStatusName } from '../model/workflows'
import { answerEmptinessQueries, createFakeLogseq, installFakeLogseq, type FakeLogseq } from './helpers/logseqFake'

/** U-22: converting Tasks and Projects into each other or into regular pages. */

const status = (name: string, category: StatusDefinition['category'], isDefault?: boolean) =>
  ({ name, category, group: 'active', icon: 'circle', color: '#111111', isDefault }) as StatusDefinition

describe('mapStatusForConversion', () => {
  const settings: PluginSettings = {
    ...DEFAULT_SETTINGS,
    taskStatuses: [
      status('Todo', 'unstarted', true), status('Doing', 'started'), status('Stuck', 'blocked'),
      status('Shared', 'completed'), status('Dropped', 'canceled'),
    ],
    projectStatuses: [
      status('Idea', 'planned'), status('Planned', 'planned', true), status('Running', 'active'),
      status('On hold', 'paused'), status('SHARED', 'active'),
    ],
  }
  it.each([
    ['shared', 'task', 'SHARED'],
    ['Todo', 'task', 'Planned'],
    ['Doing', 'task', 'Running'],
    ['Stuck', 'task', 'On hold'],
    ['Dropped', 'task', 'Planned'],
    ['Not configured', 'task', 'Planned'],
    ['Idea', 'project', 'Todo'],
    ['Running', 'project', 'Doing'],
    ['On hold', 'project', 'Stuck'],
  ] as const)('maps %s of a %s to %s', (from, type, expected) => {
    expect(mapStatusForConversion(from, type, settings)).toBe(expected)
  })
})

describe('conversionPropertyUpdates', () => {
  it('lets a set source date win over a stray line, and keeps the stray line otherwise', () => {
    const updates = (raw: Record<string, string>) => conversionPropertyUpdates(raw, 'task', 'Active', 'now')
    expect(updates({ scheduled: '[[A]]', 'start-date': '[[B]]' })).toMatchObject({ 'start-date': '[[A]]', scheduled: null })
    expect(updates({ 'start-date': '[[B]]' })).not.toHaveProperty('start-date')
  })
})

const TASK = 'Tasks/(T-1) Alpha'
const PROJECT = 'Projects/(P-1) Launch'
const LATM = '<!-- latm: {"v":1,"order":"a0","history":[{"at":"Dec 1st, 2026 09:00","from":null,"to":"In Progress"}]} -->'
const TASK_BLOCK1 = [
  'status:: In Progress', `project:: [[${PROJECT}]]`, 'priority:: High', 'scheduled:: [[Dec 5th, 2026]]',
  'due:: [[Dec 9th, 2026]]', 'parent-task:: [[Tasks/(T-9) Root]]', 'labels:: home, work',
  'created:: Dec 1st, 2026 09:00', 'edited:: Dec 1st, 2026 09:00', 'status-changed:: Dec 1st, 2026 09:00',
  'clones:: [[Tasks/(T-9) Root]]', 'client:: [[Acme]]', LATM,
].join('\n')
const PROJECT_BLOCK1 = [
  'status:: Active', 'priority:: Low', 'start-date:: [[Dec 2nd, 2026]]', 'target-date:: [[Dec 30th, 2026]]',
  'labels:: big', 'created:: Dec 1st, 2026 09:00', 'client:: [[Acme]]', LATM,
].join('\n')

describe('EntityMutations.convertEntity', () => {
  let restore: (() => void) | null = null
  afterEach(() => {
    restore?.()
    restore = null
    vi.restoreAllMocks()
  })

  /**
   * T-9 Root > T-1 Alpha (P-1) > T-2 Child > T-3 Grandchild, T-4 Clone of T-1, all but T-9 and T-4
   * in P-1. The rename also rewrites `[[links]]`, as Logseq OG's does.
   */
  async function setup(extra: Array<{ name: string; blocks?: string[]; journal?: boolean; type?: string }> = []) {
    const pages = [
      { name: 'Tasks', blocks: [''] },
      { name: PROJECT, blocks: [PROJECT_BLOCK1, 'Project note'] },
      { name: 'Tasks/(T-9) Root', blocks: ['status:: Todo'] },
      { name: TASK, blocks: [TASK_BLOCK1, 'Task note'] },
      { name: 'Tasks/(T-2) Child', blocks: [`status:: Todo\nproject:: [[${PROJECT}]]\nparent-task:: [[${TASK}]]`] },
      {
        name: 'Tasks/(T-3) Grandchild',
        blocks: [`status:: Todo\nproject:: [[${PROJECT}]]\nparent-task:: [[Tasks/(T-2) Child]]`],
      },
      { name: 'Tasks/(T-4) Clone', blocks: [`status:: Todo\nclones:: [[${TASK}]]`] },
      { name: 'Tasks/(T-5) Top', blocks: [`status:: Todo\nproject:: [[${PROJECT}]]`] },
      { name: 'Journal', blocks: [`See [[${TASK}]] and [[${PROJECT}]]`] },
      ...extra,
    ]
    const fake = createFakeLogseq({ pages })
    restore = installFakeLogseq(fake)
    answerEmptinessQueries(fake)
    const rename = fake.Editor.renamePage.getMockImplementation()!
    fake.Editor.renamePage.mockImplementation(async (from: string, to: string) => {
      await rename(from, to)
      for (const block of fake.inspect.pageNames().flatMap((name) => fake.inspect.blocks(name))) {
        const next = replaceWikiLinkTarget(block.content, from, to)
        if (next.changed) await updateBlock(block.uuid, next.content)
      }
    })
    const updateBlock = fake.Editor.updateBlock.getMockImplementation()!

    const store = new TaskManagerStore()
    store.updateSettings({})
    await store.refreshPages(pages.map((page) => page.name))
    store.hasHydratedGraph = true
    store.updateGraphState({
      viewSorts: {
        [taskViewSortKey('T-1')]: { sortBy: 'due', sortDir: 'asc' },
        [projectViewSortKey('P-1')]: { sortBy: 'due', sortDir: 'asc' },
      },
    })
    const todoSync = new TodoSyncManager(store)
    const mutations = new EntityMutations(store, todoSync)
    const props = (name: string) => parseRawProperties(fake.inspect.contents(name)[0])
    return { fake, store, mutations, todoSync, props }
  }

  const blockWrites = (fake: FakeLogseq, page: string) => {
    const uuid = fake.inspect.blocks(page)[0].uuid
    return fake.Editor.updateBlock.mock.calls.filter(([ref]) => ref === uuid).length
  }

  it('converts a Task to a Project in one Block 1 write, keeping body, links and other properties', async () => {
    const { fake, store, mutations, props } = await setup()
    const uuid = fake.inspect.page(TASK)!.uuid
    const notified = vi.fn()
    store.subscribe(notified)

    const res = await mutations.convertEntity(TASK, 'project')

    const NEW = 'Projects/(P-2) Alpha'
    expect(res).toEqual({ newPageName: NEW, ticketId: 'P-2', failedPages: [] })
    expect(fake.inspect.page(NEW)!.uuid).toBe(uuid)
    expect(fake.inspect.contents(NEW)[1]).toBe('Task note')
    expect(fake.inspect.contents('Journal')[0]).toContain(`[[${NEW}]]`)
    expect(blockWrites(fake, NEW)).toBe(1)
    const p = props(NEW)
    expect(p).toMatchObject({
      status: 'Active', priority: 'High', labels: 'home, work', 'start-date': '[[Dec 5th, 2026]]',
      'target-date': '[[Dec 9th, 2026]]', created: 'Dec 1st, 2026 09:00', clones: '[[Tasks/(T-9) Root]]',
      client: '[[Acme]]',
    })
    for (const key of ['project', 'parent-task', 'scheduled', 'due']) expect(p).not.toHaveProperty(key)
    expect(p.edited).not.toBe('Dec 1st, 2026 09:00')
    expect(p['status-changed']).toBe(p.edited)
    const meta = parseBlock1Meta(fake.inspect.contents(NEW)[0])
    expect(meta.order).toBeNull()
    expect(meta.history.at(-1)).toMatchObject({ from: 'In Progress', to: 'Active' })
    expect(store.getTask(TASK)).toBeNull()
    expect(store.getProject(NEW)).toMatchObject({
      uuid, status: 'Active', startDate: 'Dec 5th, 2026', targetDate: 'Dec 9th, 2026', order: null,
      statusHistory: meta.history, customProperties: { client: '[[Acme]]' },
    })
    expect(notified).toHaveBeenCalledTimes(1)
  })

  it('moves the subtree of a converted Task into the new Project', async () => {
    const { fake, store, mutations, props } = await setup()
    await mutations.convertEntity(TASK, 'project')
    const link = '[[Projects/(P-2) Alpha]]'
    expect(props('Tasks/(T-2) Child').project).toBe(link)
    expect(props('Tasks/(T-2) Child')).not.toHaveProperty('parent-task')
    expect(props('Tasks/(T-3) Grandchild')).toMatchObject({
      project: link, 'parent-task': '[[Tasks/(T-2) Child]]',
    })
    expect(blockWrites(fake, 'Tasks/(T-2) Child')).toBe(1)
    expect(store.getTask('Tasks/(T-2) Child')).toMatchObject({ project: 'Projects/(P-2) Alpha', parentTask: null })
    // Not part of the subtree, and the clone link follows the rename.
    expect(props('Tasks/(T-5) Top').project).toBe(`[[${PROJECT}]]`)
    expect(props('Tasks/(T-4) Clone').clones).toBe(link)
    expect(store.getTask('Tasks/(T-4) Clone')?.clones).toBe('Projects/(P-2) Alpha')
  })

  it('converts a Project to a Task and its tasks to subtasks, pruning project state', async () => {
    const { fake, store, mutations, todoSync, props } = await setup()
    const deleted = vi.fn()
    mutations.setEntityDeletedListener(deleted)

    const res = await mutations.convertEntity(PROJECT, 'task')

    const NEW = 'Tasks/(T-10) Launch'
    expect(res).toEqual({ newPageName: NEW, ticketId: 'T-10', failedPages: [] })
    expect(fake.inspect.contents(NEW)[1]).toBe('Project note')
    const p = props(NEW)
    expect(p).toMatchObject({
      status: 'In Progress', priority: 'Low', labels: 'big', client: '[[Acme]]',
      scheduled: '[[Dec 2nd, 2026]]', due: '[[Dec 30th, 2026]]',
    })
    expect(p).not.toHaveProperty('start-date')
    expect(p).not.toHaveProperty('target-date')
    expect(store.getTask(NEW)).toMatchObject({ scheduled: 'Dec 2nd, 2026', due: 'Dec 30th, 2026', parentTask: null })

    expect(props('Tasks/(T-5) Top')['parent-task']).toBe(`[[${NEW}]]`)
    expect(props(TASK)['parent-task']).toBe('[[Tasks/(T-9) Root]]')
    expect(props('Tasks/(T-2) Child')['parent-task']).toBe(`[[${TASK}]]`)
    expect(store.getAllTasks().filter((t) => t.project)).toEqual([])

    expect(Object.keys(store.getGraphState().viewSorts)).toEqual([taskViewSortKey('T-1')])
    expect(deleted).toHaveBeenCalledWith(expect.objectContaining({ ticketId: 'P-1' }))
    // The rename turned linked TODO blocks into this task's: their echo must not set its status.
    expect(todoSync.isSuppressed(`page:${NEW.toLowerCase()}`)).toBe(true)
  })

  it.each([
    [TASK, 'Alpha', TASK_BLOCK1],
    [PROJECT, 'Launch', PROJECT_BLOCK1],
  ])('converts %s to a page, removing only the latm comment', async (from, to, block1) => {
    // An empty stub page at the target name is taken over.
    const { fake, store, mutations, props } = await setup([{ name: to, blocks: [''] }])
    const { uuid } = fake.inspect.page(from)!
    const res = await mutations.convertEntity(from, 'page')
    expect(res).toEqual({ newPageName: to, ticketId: null, failedPages: [] })
    expect(fake.inspect.contents(to)[0]).toBe(block1.replace(`\n${LATM}`, ''))
    expect(store.getEntityByPageName(from)).toBeNull()
    expect(fake.inspect.page(to)!.uuid).toBe(uuid)
    expect(store.getEntityByUuid(uuid)).toBeNull()
    expect(fake.inspect.page(from)).toBeNull()
    if (from === TASK) {
      expect(props('Tasks/(T-2) Child')).not.toHaveProperty('parent-task')
      expect(props('Tasks/(T-2) Child').project).toBe(`[[${PROJECT}]]`)
      expect(props('Tasks/(T-3) Grandchild')['parent-task']).toBe('[[Tasks/(T-2) Child]]')
      expect(store.getGraphState().viewSorts).not.toHaveProperty(taskViewSortKey('T-1'))
    } else {
      expect(store.getAllTasks().filter((t) => t.project)).toEqual([])
      expect(props('Tasks/(T-5) Top')).not.toHaveProperty('project')
      expect(props('Tasks/(T-2) Child')['parent-task']).toBe(`[[${TASK}]]`)
      expect(store.getGraphState().viewSorts).not.toHaveProperty(projectViewSortKey('P-1'))
    }
  })

  it('never reuses the ticket ID of a converted entity', async () => {
    const { mutations } = await setup()
    await mutations.convertEntity('Tasks/(T-9) Root', 'page')
    const back = await mutations.convertEntity(PROJECT, 'task')
    expect(back.ticketId).toBe('T-10')
    const again = await mutations.convertEntity(back.newPageName, 'project')
    expect(again.ticketId).toBe('P-2')
  })

  it('changes nothing when the rename does not land', async () => {
    const { fake, store, mutations } = await setup()
    fake.Editor.renamePage.mockImplementation(async () => {})
    await expect(mutations.convertEntity(TASK, 'project')).rejects.toThrow(/did not take effect/)
    expect(fake.inspect.contents(TASK)[0]).toBe(TASK_BLOCK1)
    expect(store.getTask(TASK)).not.toBeNull()
    expect(store.getAllProjects()).toHaveLength(1)
  })

  it('reports a page it could not update and still converts the rest', async () => {
    const { fake, store, mutations, props } = await setup()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const failing = fake.inspect.blocks('Tasks/(T-2) Child')[0].uuid
    const update = fake.Editor.updateBlock.getMockImplementation()!
    fake.Editor.updateBlock.mockImplementation(async (...args: Parameters<typeof update>) => {
      if (args[0] === failing) throw new Error('nope')
      return update(...args)
    })
    const res = await mutations.convertEntity(TASK, 'project')
    expect(res.failedPages).toEqual(['Tasks/(T-2) Child'])
    expect(props('Tasks/(T-3) Grandchild').project).toBe('[[Projects/(P-2) Alpha]]')
    expect(store.getProject('Projects/(P-2) Alpha')).not.toBeNull()
  })

  it('runs a double click once', async () => {
    const { mutations, store } = await setup()
    const results = await Promise.allSettled([
      mutations.convertEntity(TASK, 'project'),
      mutations.convertEntity(TASK, 'project'),
    ])
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected'])
    expect(store.getAllProjects()).toHaveLength(2)
  })

  it('stops on a graph switch', async () => {
    const { fake, store, mutations } = await setup()
    const rename = fake.Editor.renamePage.getMockImplementation()!
    fake.Editor.renamePage.mockImplementation(async (from: string, to: string) => {
      await rename(from, to)
      store.resetForGraphChange()
    })
    await expect(mutations.convertEntity(TASK, 'project')).rejects.toThrow(/graph/i)
    expect(fake.Editor.updateBlock).not.toHaveBeenCalled()
    expect(store.getAllProjects()).toEqual([])
  })

  it('redirects the old name to the converted page and deletes a page recreated there', async () => {
    const { fake, store, mutations } = await setup()
    const deps = { store, isRenaming: () => false }
    await mutations.convertEntity(TASK, 'project')
    expect(isPossiblyStaleEntityName(TASK, store)).toBe(true)
    expect(await resolveStaleEntityTarget(TASK, deps)).toBe('Projects/(P-2) Alpha')
    // Converted again: the first name follows to where the page is now.
    await mutations.convertEntity('Projects/(P-2) Alpha', 'page')
    expect(await resolveStaleEntityTarget(TASK, deps)).toBe('Alpha')

    fake.addPage({ name: TASK, blocks: [''] })
    store.localWriteConfirmMs = 0
    await store.refreshPages([TASK])
    expect(store.getTask(TASK)).not.toBeNull()
    expect(await mutations.deleteEmptyStalePage(TASK)).toBe(true)
    expect(store.getTask(TASK)).toBeNull()
    expect(fake.inspect.page(TASK)).toBeNull()
  })

  it.each([
    ['Contents', 'reserved'],
    ['Search', 'reserved'],
    ['Tasks Hub', 'reserved'],
    ['Projects', 'reserved'],
    ['Today', 'journal page'],
    ['Dec 5th, 2031', 'journal page'],
    ['Board', 'whiteboard'],
    ['Mine', 'A page named "mine" already exists. T-7 was not converted; rename one of them first.'],
  ])('does not turn a task titled %s into that page, changing nothing', async (title, message) => {
    const name = `Tasks/(T-7) ${title}`
    const { fake, store, mutations } = await setup([
      { name, blocks: ['status:: Todo'] },
      { name: 'Contents', blocks: [''] },
      { name: 'Tasks Hub', blocks: [''] },
      { name: 'Today', blocks: [''], journal: true },
      { name: 'Board', blocks: [''], type: 'whiteboard' },
      { name: 'mine', blocks: ['My note'] },
    ])
    await expect(mutations.convertEntity(name, 'page')).rejects.toThrow(message)
    expect(fake.Editor.deletePage).not.toHaveBeenCalled()
    expect(fake.Editor.renamePage).not.toHaveBeenCalled()
    expect(fake.Editor.updateBlock).not.toHaveBeenCalled()
    expect(store.getTask(name)).not.toBeNull()
  })

  describe('convertPageToEntity', () => {
    it.each([
      ['task', 'Tasks/(T-10) Some Page'],
      ['project', 'Projects/(P-2) Some Page'],
    ] as const)('turns a page of notes into a %s, keeping uuid, notes and links', async (type, NEW) => {
      const { fake, store, mutations, props } = await setup([
        { name: 'Some Page', blocks: ['About some page', 'Second'] },
        { name: 'Linker', blocks: ['See [[Some Page]]'] },
      ])
      const { uuid } = fake.inspect.page('Some Page')!
      // Logseq OG's rename adds this line when the first block mentions the old name.
      const rename = fake.Editor.renamePage.getMockImplementation()!
      fake.Editor.renamePage.mockImplementationOnce(async (from: string, to: string) => {
        await rename(from, to)
        await fake.Editor.updateBlock(fake.inspect.blocks(to)[0].uuid, `About some page\ntitle:: ${to}`)
      })

      const res = await mutations.convertPageToEntity('some page', type)

      expect(res).toEqual({ newPageName: NEW, ticketId: parseEntityPageName(NEW)!.ticketId, failedPages: [] })
      expect(fake.inspect.page(NEW)!.uuid).toBe(uuid)
      expect(fake.inspect.contents(NEW).slice(1)).toEqual(['About some page', 'Second'])
      expect(fake.inspect.contents('Linker')[0]).toBe(`See [[${NEW}]]`)
      const p = props(NEW)
      const status = getDefaultStatusName(type, store.settings)
      expect(p.status).toBe(status)
      expect(p.created).toBe(p.edited)
      expect(p['status-changed']).toBe(p.edited)
      expect(parseBlock1Meta(fake.inspect.contents(NEW)[0]).history).toEqual([{ at: p.edited, from: null, to: status }])
      expect(store.getLiveEntity(NEW)).toMatchObject({ uuid, entityType: type, title: 'Some Page', status })
    })

    it('puts Block 1 above a single prose block, not below it', async () => {
      const { fake, mutations } = await setup([{ name: 'Some Page', blocks: ['words here'] }])
      const res = await mutations.convertPageToEntity('Some Page', 'task')
      const contents = fake.inspect.contents(res.newPageName)
      expect(contents).toHaveLength(2)
      expect(isPropertiesBlock(contents[0])).toBe(true)
      expect(contents[1]).toBe('words here')
    })

    it('moves Block 1 to the top if Logseq inserted it elsewhere', async () => {
      const { fake, mutations } = await setup([{ name: 'Some Page', blocks: ['One', 'Two'] }])
      fake.Editor.insertBlock.mockImplementationOnce(async (_t: unknown, content: string) =>
        fake.Editor.appendBlockInPage(fake.inspect.page('Tasks/(T-10) Some Page')!.uuid, content)
      )
      const res = await mutations.convertPageToEntity('Some Page', 'task')
      const contents = fake.inspect.contents(res.newPageName)
      expect(isPropertiesBlock(contents[0])).toBe(true)
      expect(contents.slice(1)).toEqual(['One', 'Two'])
    })

    it('keeps properties in one Block 1 and adds a bullet to type in', async () => {
      const { fake, mutations, props } = await setup([
        { name: 'A/B', blocks: ['client:: [[Acme]]\ncreated:: earlier\nstatus:: draft'] },
      ])
      const { newPageName } = await mutations.convertPageToEntity('a/b', 'task')
      expect(newPageName).toBe('Tasks/(T-10) A B')
      expect(props(newPageName)).toMatchObject({ client: '[[Acme]]', created: 'earlier' })
      expect(props(newPageName).status).not.toBe('draft')
      expect(fake.inspect.contents(newPageName)).toHaveLength(2)
      expect(fake.inspect.contents(newPageName)[1]).toBe('')
    })

    it('restores status and dates of a page that was a Task, under a new ID', async () => {
      const { mutations, props, store } = await setup()
      await mutations.convertEntity(TASK, 'page')
      const back = await mutations.convertPageToEntity('alpha', 'task')
      expect(back.ticketId).toBe('T-10')
      expect(props(back.newPageName)).toMatchObject({
        status: 'In Progress', scheduled: '[[Dec 5th, 2026]]', due: '[[Dec 9th, 2026]]', created: 'Dec 1st, 2026 09:00',
      })
      expect(store.getTask(back.newPageName)).toMatchObject({ scheduled: 'Dec 5th, 2026', order: null })

      await mutations.convertEntity(back.newPageName, 'page')
      const project = await mutations.convertPageToEntity('alpha', 'project')
      expect(props(project.newPageName)).toMatchObject({ status: 'Active', 'start-date': '[[Dec 5th, 2026]]' })
    })

    it.each([
      ['Missing', 'no longer exists'],
      [TASK, 'already is a Task or Project'],
      ['Tasks', 'needs the page'],
      ['Contents', 'needs the page'],
      ['Favorites', 'needs the page'],
      ['Dec 5th, 2026', 'journal'],
      ['Parent', 'below it'],
      ['Board', 'whiteboard'],
    ])('refuses %s without renaming anything', async (name, message) => {
      const { fake, mutations } = await setup([
        { name: 'Contents', blocks: ['x'] },
        { name: 'Favorites', blocks: ['x'] },
        { name: 'Dec 5th, 2026', blocks: ['x'], journal: true },
        { name: 'Parent', blocks: ['x'] },
        { name: 'Board', blocks: ['x'], type: 'whiteboard' },
        { name: 'Parent/Child', blocks: ['x'] },
      ])
      await expect(mutations.convertPageToEntity(name, 'task')).rejects.toThrow(message)
      expect(fake.Editor.renamePage).not.toHaveBeenCalled()
      expect(fake.Editor.updateBlock).not.toHaveBeenCalled()
    })

    it('reports the page when Logseq returns no block for Block 1', async () => {
      const { fake, mutations } = await setup([{ name: 'Some Page', blocks: ['Note'] }])
      vi.spyOn(console, 'error').mockImplementation(() => {})
      fake.Editor.insertBlock.mockResolvedValueOnce(null)
      const res = await mutations.convertPageToEntity('Some Page', 'task')
      expect(res.failedPages).toEqual(['Tasks/(T-10) Some Page'])
      expect(fake.inspect.contents(res.newPageName)).toEqual(['Note'])
    })

    it('refuses pages named like a Logseq view, as it does built-in pages (U-42)', async () => {
      const { fake, mutations } = await setup([{ name: 'Help', blocks: ['Note'] }])
      await expect(mutations.convertPageToEntity('Help', 'task')).rejects.toThrow('needs the page')
      expect(fake.Editor.renamePage).not.toHaveBeenCalled()
    })

    it('reports the page when its Block 1 cannot be written after the rename', async () => {
      const { fake, store, mutations } = await setup([{ name: 'Some Page', blocks: ['Note'] }])
      vi.spyOn(console, 'error').mockImplementation(() => {})
      fake.Editor.insertBlock.mockRejectedValueOnce(new Error('boom'))
      const res = await mutations.convertPageToEntity('Some Page', 'task')
      expect(res.failedPages).toEqual(['Tasks/(T-10) Some Page'])
      expect(fake.inspect.contents(res.newPageName)).toEqual(['Note'])
      expect(store.getTask(res.newPageName)).not.toBeNull()
    })
  })
})
