/**
 * T-21159: expanding Properties (or Tasks / Subtasks) on a Task or Project page without a
 * properties block regenerates Block 1 from the page's file times and the default status, instead
 * of failing because there is no Block 1 to hold the toggle. Setting a property fills in a missing
 * `created::` and `status::` by the same rules.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EntityMutations } from '../data/mutations'
import { resetPageFileCache } from '../data/pageFile'
import { TaskManagerStore } from '../data/store'
import { TodoSyncManager } from '../data/todoSync'
import { formatShortTimestampDisplay } from '../model/dates'
import { parseBlock1Meta } from '../model/latmBlock1'
import { isPropertiesBlock, parseRawProperties } from '../model/properties'
import { sortTasks } from '../model/query'
import type { EntityRecord } from '../model/types'
import { createFakeLogseq, installFakeLogseq, type FakeBlockSeed, type FakeLogseq } from './helpers/logseqFake'

const TASK = 'Tasks/(T-1) Alpha'
const PROJECT = 'Projects/(P-8) New Page'
const CREATED = new Date(2026, 10, 2, 8, 15)
const EDITED = new Date(2026, 10, 20, 17, 45)
const CREATED_TEXT = '2026-11-02 08:15'
const EDITED_TEXT = '2026-11-20 17:45'

describe('regenerating a missing properties block (T-21159)', () => {
  let fake: FakeLogseq
  let restore: () => void
  let store: TaskManagerStore
  let mutations: EntityMutations
  /** `:file/path` / `:file/content` of every page; `null`: the page has no file. */
  let file: { path: string; content: string } | null
  let doAction: ReturnType<typeof vi.fn<(args: unknown[]) => Promise<unknown>>>

  const setup = async (page: string, blocks: FakeBlockSeed[], properties?: Record<string, unknown>) => {
    fake = createFakeLogseq({ pages: [{ name: page, blocks, properties, file: true }] })
    restore = installFakeLogseq(fake)
    const query = fake.DB.datascriptQuery.getMockImplementation()!
    fake.DB.datascriptQuery.mockImplementation(async (q: string, ...inputs: unknown[]) => {
      if (q.includes(':file/path')) return file ? [[file.path]] : []
      if (q.includes(':file/content')) return file ? fake.inspect.pageNames().map((name) => [name.toLowerCase(), file!.content]) : []
      return query(q, ...inputs)
    })
    store = new TaskManagerStore()
    await store.hydrate()
    store.dateFormat = 'yyyy-MM-dd'
    await store.refreshPages([page])
    mutations = new EntityMutations(store, new TodoSyncManager(store))
  }
  /** Its properties were removed from the file outside Logseq, and the page was not read again yet. */
  const setupOutdated = async (page: string, properties: Record<string, unknown>) => {
    file = { path: 'pages/page.md', content: 'status:: Done' }
    await setup(page, ['My notes'], properties)
    file = { path: 'pages/page.md', content: '- My notes' }
  }
  const entity = (page: string): EntityRecord => store.getEntityByPageName(page)!
  const contents = (page: string) => fake.inspect.contents(page)
  const expectNoWrites = () => {
    for (const spy of [
      fake.Editor.updateBlock,
      fake.Editor.insertBlock,
      fake.Editor.prependBlockInPage,
      fake.Editor.createPage,
    ]) {
      expect(spy).not.toHaveBeenCalled()
    }
  }

  beforeEach(() => {
    resetPageFileCache()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 5, 14, 30))
    file = { path: 'pages/page.md', content: '' }
    // As Logseq OG answers: `stat` has no creation time, `getFiles` passes the whole stat on.
    doAction = vi.fn(async ([action]: unknown[]) =>
      action === 'stat'
        ? { size: 1, mtime: EDITED, ctime: new Date(2026, 11, 1) }
        : {
            files: [
              { path: '/fake-graph/pages/other.md', stat: { birthtimeMs: 1000 } },
              { path: '/fake-graph/pages/page.md', stat: { birthtimeMs: CREATED.getTime() } },
            ],
          }
    )
    vi.stubGlobal('window', { top: { apis: { doAction } } })
  })

  afterEach(() => {
    restore()
    vi.unstubAllGlobals()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  describe.each([
    ['task', TASK, 'TODO'],
    ['project', PROJECT, 'Backlog'],
  ])('%s', (type, page) => {
    it.each<[string, FakeBlockSeed[], string[]]>([
      ['no blocks', [], []],
      ['an empty first block', ['', 'note'], ['note']],
      ['a text first block', [{ content: 'My notes', children: ['nested'] }, 'more'], ['My notes', 'more']],
    ])('regenerates Block 1 of a page with %s', async (_case, blocks, rest) => {
      await setup(page, blocks)
      const defaultStatus = entity(page).status

      await mutations.updateEntityPropsExpanded(entity(page), true)

      const [block1, ...others] = contents(page)
      expect(block1.split('\n').slice(0, -1)).toEqual([
        `created:: ${CREATED_TEXT}`,
        `edited:: ${EDITED_TEXT}`,
        `status:: ${defaultStatus}`,
      ])
      expect(parseBlock1Meta(block1).propsExpanded).toBe(true)
      expect(others).toEqual(rest)
      expect(entity(page)).toMatchObject({
        entityType: type,
        propsExpanded: true,
        hasPropertiesBlock: true,
        createdAt: CREATED_TEXT,
        editedAt: EDITED_TEXT,
        status: defaultStatus,
      })

      await store.refreshPages([page])
      expect(entity(page).propsExpanded).toBe(true)
    })
  })

  it('keeps nested blocks below the text it moves down', async () => {
    await setup(TASK, [{ content: 'My notes', children: ['nested'] }])
    await mutations.updateEntityPropsExpanded(entity(TASK), true)
    expect(fake.inspect.blocks(TASK)[1].children).toMatchObject([{ content: 'nested' }])
  })

  it('works for the Tasks / Subtasks toggle too', async () => {
    await setup(PROJECT, ['My notes'])
    await mutations.updateEntityTasksExpanded(entity(PROJECT), true)
    expect(parseBlock1Meta(contents(PROJECT)[0]).tasksExpanded).toBe(true)
    expect(entity(PROJECT).tasksExpanded).toBe(true)
  })

  it('adds only one properties block for quick repeated toggles of both sections', async () => {
    await setup(TASK, ['My notes'])
    await Promise.all([
      mutations.updateEntityPropsExpanded(entity(TASK), true),
      mutations.updateEntityTasksExpanded(entity(TASK), true),
      mutations.updateEntityPropsExpanded(entity(TASK), false),
      mutations.updateEntityPropsExpanded(entity(TASK), true),
    ])
    expect(contents(TASK).filter((c) => isPropertiesBlock(c))).toHaveLength(1)
    expect(contents(TASK)).toHaveLength(2)
    expect(entity(TASK)).toMatchObject({ propsExpanded: true, tasksExpanded: true })
    expect(parseBlock1Meta(contents(TASK)[0])).toMatchObject({ propsExpanded: true, tasksExpanded: true })
  })

  it('only patches a properties block that turns up while the file times are read', async () => {
    await setup(TASK, [''])
    const uuid = fake.inspect.blocks(TASK)[0].uuid
    doAction.mockImplementation(async () => {
      await fake.Editor.updateBlock(uuid, 'status:: Done\npriority:: High')
      return null
    })
    await mutations.updateEntityPropsExpanded(entity(TASK), true)
    expect(parseRawProperties(contents(TASK)[0])).toEqual({ status: 'Done', priority: 'High' })
    expect(entity(TASK)).toMatchObject({ status: 'Done', priority: 'High', propsExpanded: true })
  })

  describe('drops the record fields that the new Block 1 does not have', () => {
    const OUTDATED = { status: 'Done', priority: 'High', due: '2026-01-01', 'status-changed': '2026-01-01 10:00' }

    it('when a section is toggled', async () => {
      await setupOutdated(TASK, OUTDATED)
      expect(entity(TASK)).toMatchObject({ status: 'Done', priority: 'High' })
      await mutations.updateEntityPropsExpanded(entity(TASK), true)
      expect(entity(TASK)).toMatchObject({ status: 'TODO', priority: null, due: null, statusChangedAt: null })
    })

    it.each([
      ['task', TASK],
      ['project', PROJECT],
    ])('when a property of a %s is set', async (_type, page) => {
      await setupOutdated(page, { ...OUTDATED, labels: 'old' })
      expect(entity(page)).toMatchObject({ priority: 'High', labels: ['old'] })
      if (page === TASK) await mutations.updateTaskFields(page, { priority: 'Low' })
      else await mutations.updateProjectFields(page, { priority: 'Low' })
      expect(entity(page)).toMatchObject({ priority: 'Low', labels: [], statusChangedAt: null })
    })

    it('but keeps a change that landed while the write was in flight', async () => {
      await setupOutdated(TASK, OUTDATED)
      doAction.mockImplementation(async () => {
        store.upsertLocalEntity({ ...store.getTask(TASK)!, due: '2027-02-02' })
        return null
      })
      await mutations.updateEntityPropsExpanded(entity(TASK), true)
      expect(entity(TASK)).toMatchObject({ status: 'TODO', priority: null, due: '2027-02-02' })
    })

    it('but keeps a manual order whose own write is still queued', async () => {
      await setup(TASK, ['My notes'])
      const toggle = mutations.updateEntityPropsExpanded(entity(TASK), true)
      await Promise.all([toggle, mutations.updateTaskOrders([{ ticketId: 'T-1', order: 'a5' }])])
      expect(parseBlock1Meta(contents(TASK)[0]).order).toBe('a5')
      expect(entity(TASK).order).toBe('a5')
    })
  })

  it('leaves an existing properties block alone and never reads file times for it', async () => {
    await setup(TASK, ['priority:: High'])
    await mutations.updateEntityPropsExpanded(entity(TASK), true)
    expect(parseRawProperties(contents(TASK)[0])).toEqual({ priority: 'High' })
    expect(doAction).not.toHaveBeenCalled()
  })

  describe('unknown file times', () => {
    const dates = () => {
      const { created, edited } = parseRawProperties(contents(TASK)[0])
      return { created, edited }
    }
    const UNKNOWN = { created: 'UNKNOWN', edited: 'UNKNOWN' }

    it.each<[string, () => void]>([
      ['there is no host bridge', () => vi.stubGlobal('window', { top: {} })],
      ['the page has no file', () => (file = null)],
      ['the host request fails', () => doAction.mockRejectedValue(new Error('no such file'))],
      // Logseq returns the error instead of throwing it.
      ['the host answers with an error', () => doAction.mockResolvedValue(new Error('no such file'))],
    ])('are written as UNKNOWN when %s', async (_case, arrange) => {
      await setup(TASK, [''])
      arrange()
      await mutations.updateEntityPropsExpanded(entity(TASK), true)
      expect(dates()).toEqual(UNKNOWN)
      expect(entity(TASK)).toMatchObject({ createdAt: 'UNKNOWN', editedAt: 'UNKNOWN', propsExpanded: true })
    })

    it('are written one by one: a missing creation time never falls back to another time', async () => {
      await setup(TASK, [''])
      doAction.mockImplementation(async ([action]) => (action === 'stat' ? { mtime: EDITED, ctime: EDITED } : null))
      await mutations.updateEntityPropsExpanded(entity(TASK), true)
      expect(dates()).toEqual({ created: 'UNKNOWN', edited: EDITED_TEXT })
    })

    it('show as is, sort last, and edited:: is replaced by the next edit', async () => {
      file = null
      await setup(TASK, [''])
      await mutations.updateEntityPropsExpanded(entity(TASK), true)
      expect(formatShortTimestampDisplay(entity(TASK).editedAt)).toBe('UNKNOWN')
      const unknown = store.getTask(TASK)!
      const known = { ...unknown, ticketId: 'T-2', numericId: 2, createdAt: CREATED_TEXT, editedAt: EDITED_TEXT }
      for (const dir of ['asc', 'desc'] as const) {
        for (const by of ['created', 'edited'] as const) {
          expect(sortTasks([unknown, known], store.settings, { sortBy: by, sortDir: dir, dateFormat: store.dateFormat }).map((t) => t.ticketId)).toEqual(['T-2', 'T-1'])
        }
      }

      await mutations.updateTaskFields(TASK, { priority: 'High' })
      expect(dates()).toEqual({ created: 'UNKNOWN', edited: '2026-12-05 14:30' })
    })
  })

  it('uses an absolute file path as is', async () => {
    file = { path: '/elsewhere/page.md', content: '' }
    await setup(TASK, [''])
    doAction.mockResolvedValue({ mtimeMs: EDITED.getTime(), birthtimeMs: CREATED.getTime() })
    await mutations.updateEntityPropsExpanded(entity(TASK), true)
    expect(doAction.mock.calls).toEqual([[['stat', '/elsewhere/page.md']]])
    expect(parseRawProperties(contents(TASK)[0])).toMatchObject({ created: CREATED_TEXT, edited: EDITED_TEXT })
  })

  describe('while Logseq still reports page properties', () => {
    const PROPS = { status: 'Done' }

    it.each<[string, FakeBlockSeed[]]>([
      ['missing', []],
      ['blank', ['']],
      ['missing above a note', ['My notes']],
    ])('writes nothing when Block 1 reads as %s but the file has properties', async (_case, blocks) => {
      file = { path: 'pages/page.md', content: '\nstatus:: Done\n\n- My notes' }
      await setup(TASK, blocks, PROPS)
      await expect(mutations.updateEntityPropsExpanded(entity(TASK), true)).rejects.toThrow(/could not be read/)
      expectNoWrites()
      expect(entity(TASK).propsExpanded).toBe(false)
    })

    it('writes nothing when the file content is unknown', async () => {
      file = null
      await setup(TASK, [''], PROPS)
      await expect(mutations.updateEntityPropsExpanded(entity(TASK), true)).rejects.toThrow(/could not be read/)
      expectNoWrites()
    })

    it('regenerates when the properties were removed from the file outside Logseq', async () => {
      file = { path: 'pages/page.md', content: '- My notes' }
      await setup(TASK, ['My notes'], PROPS)
      await mutations.updateEntityPropsExpanded(entity(TASK), true)
      expect(isPropertiesBlock(contents(TASK)[0])).toBe(true)
      expect(contents(TASK)[1]).toBe('My notes')
    })
  })

  // Logseq's `updateBlock` only changes the editor's text of a block that is being edited; the block
  // itself keeps its old content until editing ends.
  describe('while Block 1 is still open in the editor', () => {
    let editorText: string

    const edit = async (text: string, stored = text, properties?: Record<string, unknown>) => {
      await setup(TASK, [stored], properties)
      editorText = text
      const uuid = fake.inspect.blocks(TASK)[0].uuid
      const update = fake.Editor.updateBlock.getMockImplementation()!
      fake.Editor.checkEditing.mockReturnValue(uuid)
      fake.Editor.getEditingBlockContent.mockImplementation(async () => editorText)
      fake.Editor.updateBlock.mockImplementation(async (ref, content, opts) => {
        if (ref === uuid) editorText = content
        else await update(ref, content, opts)
      })
    }

    it('keeps created:: and earlier edits when several properties are set', async () => {
      await edit('')
      await mutations.updateTaskFields(TASK, { labels: ['one'] })
      await mutations.updateTaskFields(TASK, { status: 'In Progress' })
      await mutations.updateTaskFields(TASK, { labels: ['one', 'two'] })
      expect(parseRawProperties(editorText)).toMatchObject({
        created: CREATED_TEXT,
        status: 'In Progress',
        labels: 'one, two',
      })
    })

    it('does not bring back properties the user has just deleted there', async () => {
      await edit('', 'status:: Done\npriority:: High', { status: 'Done', priority: 'High' })
      await mutations.updateTaskFields(TASK, { labels: ['one'] })
      expect(parseRawProperties(editorText)).toEqual({
        created: CREATED_TEXT,
        status: 'TODO',
        labels: 'one',
        edited: '2026-12-05 14:30',
      })
    })

    it('regenerates the properties the user has just deleted there when a section is toggled', async () => {
      await edit('', 'status:: Done', { status: 'Done' })
      await mutations.updateEntityPropsExpanded(entity(TASK), true)
      expect(parseRawProperties(editorText)).toMatchObject({ created: CREATED_TEXT, status: 'TODO' })
    })
  })

  // Logseq parses the file again but keeps the page's old properties.
  describe('after the properties were removed from the file outside Logseq', () => {
    const PROPS = { status: 'Done', priority: 'High', labels: ['old'], owner: 'Ada' }
    const CASES: Array<[string, FakeBlockSeed[]]> = [
      ['no blocks', []],
      ['a blank first block', ['']],
      ['a text first block', ['My notes']],
    ]
    const loadThenRemove = async (page: string, blocks: FakeBlockSeed[]) => {
      file = { path: 'pages/page.md', content: 'status:: Done\npriority:: High\nlabels:: old\nowner:: Ada' }
      await setup(page, [file.content], PROPS)
      expect(entity(page)).toMatchObject({ status: 'Done', priority: 'High' })
      fake.reparsePage(page, blocks)
      file = { path: 'pages/page.md', content: blocks.length > 0 ? `- ${String(blocks[0])}` : '' }
    }
    const DEFAULTS = { priority: null, labels: [], customProperties: {}, hasPropertiesBlock: false }

    describe.each([
      ['task', TASK, 'TODO'],
      ['project', PROJECT, 'Planned'],
    ])('%s', (_type, page, status) => {
      it.each(CASES)('shows none of the old values on a page with %s', async (_case, blocks) => {
        await loadThenRemove(page, blocks)
        await store.refreshPages([page])
        expect(entity(page)).toMatchObject({ ...DEFAULTS, status })
      })

      it.each(CASES)('shows none of them after the graph is loaded, on a page with %s', async (_case, blocks) => {
        await loadThenRemove(page, blocks)
        await store.hydrate()
        expect(entity(page)).toMatchObject({ ...DEFAULTS, status })
      })

      it.each(CASES)('can set a property on a page with %s', async (_case, blocks) => {
        await loadThenRemove(page, blocks)
        await store.refreshPages([page])
        if (page === TASK) await mutations.updateTaskFields(page, { labels: ['new'] })
        else await mutations.updateProjectFields(page, { labels: ['new'] })
        expect(parseRawProperties(contents(page)[0])).toEqual({
          created: CREATED_TEXT,
          status,
          labels: 'new',
          edited: '2026-12-05 14:30',
        })
        expect(contents(page).slice(1)).toEqual(blocks.filter(Boolean))
        // Logseq reports the old ones until its next write of the block is read back.
        await store.refreshPages([page])
        expect(entity(page)).toMatchObject({ status, priority: null, labels: ['new'] })
      })
    })

    it.each<[string, () => void]>([
      ['the file still has them', () => (file = { path: 'pages/page.md', content: 'status:: Done' })],
      ['the file content is unknown', () => (file = null)],
    ])('keeps showing them, and writes nothing, while %s', async (_case, arrange) => {
      await loadThenRemove(TASK, [''])
      arrange()
      await store.refreshPages([TASK])
      expect(entity(TASK)).toMatchObject({ status: 'Done', priority: 'High' })
      await store.hydrate()
      expect(entity(TASK)).toMatchObject({ status: 'Done', priority: 'High' })
      await expect(mutations.updateTaskFields(TASK, { priority: 'Low' })).rejects.toThrow(/could not be read/)
      expectNoWrites()
    })

    it('reads the files of several such pages with one query when the graph is loaded', async () => {
      await loadThenRemove(TASK, [''])
      fake.addPage({ name: PROJECT, blocks: [''], properties: PROPS })
      fake.DB.datascriptQuery.mockClear()
      await store.hydrate()
      expect(entity(PROJECT).priority).toBeNull()
      const reads = fake.DB.datascriptQuery.mock.calls.filter(([q]) => q.includes(':file/content'))
      expect(reads).toHaveLength(1)
    })
  })

  it('never creates a deleted page again', async () => {
    await setup(TASK, ['My notes'])
    const before = entity(TASK)
    fake.removePageFile(TASK)
    await expect(mutations.updateEntityPropsExpanded(before, true)).rejects.toThrow(/no longer exists/)
    expectNoWrites()
    expect(fake.inspect.pageNames()).not.toContain(TASK)
  })

  it('writes nothing when the graph is switched while the file times are read', async () => {
    await setup(TASK, ['My notes'])
    doAction.mockImplementation(async () => {
      store.resetForGraphChange()
      return null
    })
    await expect(mutations.updateEntityPropsExpanded(entity(TASK), true)).rejects.toThrow()
    expectNoWrites()
  })

  describe('setting a property without a created:: or status::', () => {
    const props = (page: string) => parseRawProperties(contents(page)[0])
    const NOW = '2026-12-05 14:30'

    it.each<[string, FakeBlockSeed[], string[]]>([
      ['no blocks', [], []],
      ['an empty first block', [''], []],
      ['a text first block', ['My notes'], ['My notes']],
    ])('adds it from the file on a page with %s', async (_case, blocks, rest) => {
      await setup(TASK, blocks)
      await mutations.updateTaskFields(TASK, { status: 'In Progress' })
      expect(props(TASK)).toEqual({
        created: CREATED_TEXT,
        status: 'In Progress',
        edited: NOW,
        'status-changed': NOW,
      })
      expect(contents(TASK).slice(1)).toEqual(rest)
      expect(entity(TASK)).toMatchObject({ createdAt: CREATED_TEXT, editedAt: NOW, status: 'In Progress' })
    })

    it('adds it to an existing properties block, in the same single write', async () => {
      await setup(PROJECT, ['priority:: Low\ncustom:: kept'])
      await mutations.updateProjectFields(PROJECT, { priority: 'High' })
      expect(props(PROJECT)).toEqual({
        priority: 'High',
        custom: 'kept',
        created: CREATED_TEXT,
        status: entity(PROJECT).status,
        edited: NOW,
      })
      expect(fake.Editor.updateBlock).toHaveBeenCalledTimes(1)
      expect(entity(PROJECT).createdAt).toBe(CREATED_TEXT)
    })

    it.each([
      ['task', TASK],
      ['project', PROJECT],
    ])('adds the default status of a %s, without recording a status change', async (_type, page) => {
      await setup(page, ['My notes'])
      const defaultStatus = entity(page).status
      if (page === TASK) await mutations.updateTaskFields(page, { priority: 'High' })
      else await mutations.updateProjectFields(page, { priority: 'High' })
      expect(props(page)).toEqual({ created: CREATED_TEXT, status: defaultStatus, priority: 'High', edited: NOW })
      expect(parseBlock1Meta(contents(page)[0]).history).toEqual([])
      expect(entity(page)).toMatchObject({ status: defaultStatus, priority: 'High' })
    })

    it('adds a missing status even when created:: is there, and keeps an existing one', async () => {
      await setup(TASK, ['created:: 2026-01-01 10:00'])
      const defaultStatus = entity(TASK).status
      await mutations.updateTaskFields(TASK, { priority: 'High' })
      expect(props(TASK).status).toBe(defaultStatus)
      await mutations.updateTaskFields(TASK, { status: 'In Progress' })
      await mutations.updateTaskFields(TASK, { priority: 'Low' })
      expect(props(TASK)).toMatchObject({ status: 'In Progress', priority: 'Low' })
      expect(doAction).not.toHaveBeenCalled()
    })

    it('replaces an outdated status that only Logseq still reports', async () => {
      await setupOutdated(TASK, { status: 'Done' })
      expect(entity(TASK).status).toBe('Done')
      await mutations.updateTaskFields(TASK, { priority: 'High' })
      expect(props(TASK).status).not.toBe('Done')
      expect(entity(TASK).status).toBe(props(TASK).status)
    })

    it('writes UNKNOWN when the creation time cannot be determined', async () => {
      file = null
      await setup(TASK, [''])
      await mutations.updateTaskFields(TASK, { priority: 'High' })
      expect(props(TASK)).toMatchObject({ created: 'UNKNOWN', edited: NOW })
    })

    it.each(['2026-01-01 10:00', 'UNKNOWN'])('keeps an existing created:: %s', async (created) => {
      await setup(TASK, [`created:: ${created}\nstatus:: TODO`])
      await mutations.updateTaskFields(TASK, { status: 'In Progress' })
      expect(props(TASK).created).toBe(created)
      expect(doAction).not.toHaveBeenCalled()
    })

    it('keeps a created:: that turns up while the file time is read', async () => {
      await setup(TASK, ['status:: TODO'])
      const uuid = fake.inspect.blocks(TASK)[0].uuid
      doAction.mockImplementation(async () => {
        await fake.Editor.updateBlock(uuid, 'created:: 2026-01-01 10:00\nstatus:: TODO')
        return null
      })
      await mutations.updateTaskFields(TASK, { priority: 'High' })
      expect(props(TASK)).toMatchObject({ created: '2026-01-01 10:00', priority: 'High' })
    })

    it('replaces an outdated one that only Logseq still reports', async () => {
      await setupOutdated(TASK, { created: '2020-01-01 10:00' })
      expect(entity(TASK).createdAt).toBe('2020-01-01 10:00')
      await mutations.updateTaskFields(TASK, { priority: 'High' })
      expect(props(TASK).created).toBe(CREATED_TEXT)
      expect(entity(TASK).createdAt).toBe(CREATED_TEXT)
    })

    it('replaces an outdated one right after the graph was loaded', async () => {
      await setupOutdated(TASK, { created: '2020-01-01 10:00' })
      file!.content = 'created:: 2020-01-01 10:00'
      await store.hydrate()
      store.dateFormat = 'yyyy-MM-dd'
      file!.content = '- My notes'
      expect(entity(TASK)).toMatchObject({ rawBlock1Content: null, createdAt: '2020-01-01 10:00' })
      await mutations.updateTaskFields(TASK, { priority: 'High' })
      expect(props(TASK).created).toBe(CREATED_TEXT)
      expect(entity(TASK).createdAt).toBe(CREATED_TEXT)
    })

    it('keeps the order of quick edits and adds it once', async () => {
      await setup(TASK, ['My notes'])
      await Promise.all([
        mutations.updateTaskFields(TASK, { priority: 'High' }),
        mutations.updateTaskFields(TASK, { priority: 'Low' }),
      ])
      expect(props(TASK)).toMatchObject({ created: CREATED_TEXT, priority: 'Low' })
      expect(contents(TASK)).toHaveLength(2)
      expect(contents(TASK)[0].match(/created::/g)).toHaveLength(1)
    })

    it('adds it again, with the default status, when Block 1 was emptied since the last edit', async () => {
      await setup(TASK, [''])
      await mutations.updateTaskFields(TASK, { priority: 'High', status: 'In Progress' })
      await fake.Editor.updateBlock(fake.inspect.blocks(TASK)[0].uuid, '')
      await mutations.updateTaskFields(TASK, { priority: 'Low' })
      expect(props(TASK)).toMatchObject({ created: CREATED_TEXT, status: 'TODO', priority: 'Low' })
      expect(entity(TASK)).toMatchObject({ createdAt: CREATED_TEXT, status: 'TODO', priority: 'Low' })
    })

    it('reads the folder once for several pages', async () => {
      await setup(TASK, [''])
      const other = 'Tasks/(T-2) Beta'
      fake.addPage({ name: other, blocks: [''] })
      await store.refreshPages([other])
      for (const page of [TASK, other]) await mutations.updateTaskFields(page, { priority: 'High' })
      expect(props(other).created).toBe(CREATED_TEXT)
      expect(doAction.mock.calls.filter(([[action]]) => action === 'getFiles')).toHaveLength(1)
    })
  })
})
