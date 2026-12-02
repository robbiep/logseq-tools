import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { GraphChangedError } from '../data/graphChanged'
import { EntityMutations } from '../data/mutations'
import { promoteBlockToTask } from '../data/promote'
import { StatusHistoryStore } from '../data/statusHistory'
import { TaskManagerStore } from '../data/store'
import { TodoSyncManager } from '../data/todoSync'
import {
  appendStatusTransition,
  extractPageStatusHistoryFromBlocks,
  isStatusHistoryBlockContent,
  MAX_STATUS_HISTORY_ENTRIES,
  mergeStatusHistoryEntries,
  parsePageStatusHistoryComment,
  serializePageStatusHistoryComment,
  type StatusTransition,
} from '../model/statusHistory'
import { createFakeLogseq, installFakeLogseq, type FakeLogseq } from './helpers/logseqFake'

const A: StatusTransition = { at: '2026-11-27 09:00', from: null, to: 'Todo' }
const B: StatusTransition = { at: '2026-11-27 10:00', from: 'Todo', to: 'In Progress' }
const C: StatusTransition = { at: '2026-11-27 11:00', from: 'In Progress', to: 'Done' }

const history = (entries: StatusTransition[]) => serializePageStatusHistoryComment(entries)

describe('per-page status history model', () => {
  it('round-trips a single-line comment without a ticket ID', () => {
    const comment = history([A, B])
    expect(comment.startsWith('<!-- latm-status-history: {"v":1,"entries":[')).toBe(true)
    expect(comment.endsWith(' -->')).toBe(true)
    expect(comment).not.toContain('\n')
    expect(comment).not.toContain('"id"')
    expect(parsePageStatusHistoryComment(comment)).toEqual([A, B])
  })

  it('escapes --> inside status names and never stores [[wiki-links]]', () => {
    const comment = history([{ at: '2026-11-27 09:00', from: '[[Blocked]]', to: 'a-->b' }])
    expect(comment.match(/-->/g)).toHaveLength(1)
    expect(comment).not.toContain('[[')
    expect(parsePageStatusHistoryComment(comment)).toEqual([
      { at: '2026-11-27 09:00', from: 'Blocked', to: 'a-->b' },
    ])
  })

  it('escapes brackets that survive link stripping, in names and timestamps', () => {
    const comment = history([{ at: '[[Nov 27th]] 09:00', from: null, to: '[]][Odd' }])
    expect(comment).not.toContain('[[')
    expect(comment).not.toContain(']]')
    expect(parsePageStatusHistoryComment(comment)?.[0].at).toBe('[[Nov 27th]] 09:00')
  })

  it('tolerates the legacy "id" field and rejects malformed comments and entries', () => {
    expect(
      parsePageStatusHistoryComment(
        '<!-- latm-status-history: {"v":1,"id":"T-12","entries":[{"at":"t","from":null,"to":"Todo"}]} -->'
      )
    ).toEqual([{ at: 't', from: null, to: 'Todo' }])
    expect(parsePageStatusHistoryComment('<!-- latm-status-history: {bad json} -->')).toBeNull()
    expect(parsePageStatusHistoryComment('<!-- latm-status-history: {"v":1} -->')).toBeNull()
    expect(parsePageStatusHistoryComment('plain text')).toBeNull()
    expect(parsePageStatusHistoryComment(null)).toBeNull()
    expect(
      parsePageStatusHistoryComment(
        '<!-- latm-status-history: {"v":1,"entries":[{"at":"","to":"x"},{"at":"t","to":""},{"at":"t","to":"Done"}]} -->'
      )
    ).toEqual([{ at: 't', from: null, to: 'Done' }])
  })

  it('caps entries per entity, keeping the newest, also when serializing', () => {
    let entries: StatusTransition[] = []
    for (let i = 0; i < MAX_STATUS_HISTORY_ENTRIES + 5; i++) {
      entries = appendStatusTransition(entries, { at: `t${i}`, from: 'A', to: 'B' })
    }
    expect(entries).toHaveLength(MAX_STATUS_HISTORY_ENTRIES)
    expect(entries[0].at).toBe('t5')
    expect(entries.at(-1)?.at).toBe(`t${MAX_STATUS_HISTORY_ENTRIES + 4}`)

    const oversized = [...entries, ...entries.slice(0, 3).map((e) => ({ ...e, at: `x${e.at}` }))]
    const parsed = parsePageStatusHistoryComment(history(oversized))!
    expect(parsed).toHaveLength(MAX_STATUS_HISTORY_ENTRIES)
    expect(parsed.at(-1)?.at).toBe('xt7')
  })

  it('recognizes blocks holding only a history comment', () => {
    expect(isStatusHistoryBlockContent(history([A]))).toBe(true)
    expect(isStatusHistoryBlockContent(`  ${history([A])}\n`)).toBe(true)
    expect(isStatusHistoryBlockContent('<!-- latm-status-history: {"v":1,"entries":[]} -->')).toBe(true)
    expect(isStatusHistoryBlockContent(`note\n${history([A])}`)).toBe(false)
    expect(isStatusHistoryBlockContent('<!-- latm-state: {"v":1} -->')).toBe(false)
    expect(isStatusHistoryBlockContent('<!-- latm-status-history: {bad} -->')).toBe(false)
    expect(isStatusHistoryBlockContent('')).toBe(false)
    expect(isStatusHistoryBlockContent(undefined)).toBe(false)
  })

  it('extracts a single block and merges duplicate (nested) blocks without double entries', () => {
    expect(
      extractPageStatusHistoryFromBlocks([
        { uuid: 'props', content: 'status:: Todo' },
        { uuid: 'h1', content: history([A]) },
      ])
    ).toEqual({ entries: [A], blockUuids: ['h1'], canonicalBlockUuid: 'h1' })

    const extracted = extractPageStatusHistoryFromBlocks([
      { uuid: 'props', content: 'status:: Todo' },
      { uuid: 'h1', content: history([A]) },
      {
        uuid: 'parent',
        content: 'notes',
        children: [{ uuid: 'h2', content: history([A, B]) }],
      },
    ])
    expect(extracted.entries).toEqual([A, B])
    expect(extracted.blockUuids).toEqual(['h1', 'h2'])
    expect(extracted.canonicalBlockUuid).toBe('h1')

    expect(extractPageStatusHistoryFromBlocks([{ uuid: 'n', content: 'note' }])).toEqual({
      entries: [],
      blockUuids: [],
      canonicalBlockUuid: null,
    })
    expect(mergeStatusHistoryEntries([[A], [A]])).toEqual([A])
  })
})

describe('StatusHistoryStore (per-entity page persistence)', () => {
  let fake: FakeLogseq
  let restore: () => void
  let onChange: Mock<() => void>
  let store: StatusHistoryStore

  const T1 = { ticketId: 'T-1', uuid: 'page-t-1', originalName: 'Tasks/(T-1) One' }
  const T2 = { ticketId: 'T-2', uuid: 'page-t-2', originalName: 'Tasks/(T-2) Two' }

  /** Top-level history block contents of a page. */
  const historyBlocks = (pageUuid: string) =>
    fake.inspect.blocks(pageUuid).filter((b) => isStatusHistoryBlockContent(b.content))

  beforeEach(() => {
    fake = createFakeLogseq({
      pages: [
        { name: 'Tasks', uuid: 'tasks-page', blocks: ['<!-- latm-state: {"v":1} -->'] },
        {
          name: T1.originalName,
          uuid: T1.uuid,
          blocks: ['status:: Done', 'my note', { uuid: 'h-t1', content: history([A, B]) }],
        },
        { name: T2.originalName, uuid: T2.uuid, blocks: ['status:: Todo'] },
      ],
    })
    restore = installFakeLogseq(fake)
    onChange = vi.fn()
    store = new StatusHistoryStore(onChange)
  })

  afterEach(() => {
    // [[Tasks]] is never read or written by any status history operation.
    for (const spy of [
      fake.Editor.getPageBlocksTree,
      fake.Editor.appendBlockInPage,
      fake.Editor.getPage,
    ]) {
      for (const call of spy.mock.calls) {
        expect(String(call[0]).toLowerCase()).not.toMatch(/^tasks(-page)?$/)
      }
    }
    expect(fake.inspect.contents('Tasks')).toEqual(['<!-- latm-state: {"v":1} -->'])
    restore()
    vi.restoreAllMocks()
  })

  it('records on an unopened page from existingBlocks without an extra tree read', async () => {
    expect(store.hasLoaded('T-1')).toBe(false)
    const existingBlocks = fake.inspect.blocks(T1.uuid)

    await store.recordOnPage({ ticketId: 't-1', pageUuid: T1.uuid, transition: C, existingBlocks })

    expect(fake.Editor.getPageBlocksTree).not.toHaveBeenCalled()
    expect(fake.Editor.updateBlock).toHaveBeenCalledTimes(1)
    expect(fake.Editor.appendBlockInPage).not.toHaveBeenCalled()
    expect(parsePageStatusHistoryComment(fake.inspect.block('h-t1')!.content)).toEqual([A, B, C])
    expect(fake.inspect.contents(T1.uuid).slice(0, 2)).toEqual(['status:: Done', 'my note'])
    expect(store.get('T-1')).toEqual([A, B, C])
    expect(store.hasLoaded('T-1')).toBe(true)
    expect(store.getBlockUuids('T-1')).toEqual(['h-t1'])
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it('reads the page itself when no tree is passed, and appends a block on a history-less page', async () => {
    await store.recordOnPage({ ticketId: 'T-1', pageUuid: T1.uuid, transition: C })
    expect(fake.Editor.getPageBlocksTree).toHaveBeenCalledTimes(1)
    expect(store.get('T-1')).toEqual([A, B, C])

    await store.recordOnPage({ ticketId: 'T-2', pageUuid: T2.uuid, transition: A })
    const created = historyBlocks(T2.uuid)
    expect(created).toHaveLength(1)
    expect(parsePageStatusHistoryComment(created[0].content)).toEqual([A])
    expect(store.getBlockUuids('T-2')).toEqual([created[0].uuid])
  })

  it('serializes rapid writes to one ticket without duplicate blocks, independently per ticket', async () => {
    // All three callers read their trees before any write landed.
    const staleT2 = fake.inspect.blocks(T2.uuid)
    await Promise.all([
      store.recordOnPage({ ticketId: 'T-2', pageUuid: T2.uuid, transition: A, existingBlocks: staleT2 }),
      store.recordOnPage({ ticketId: 'T-2', pageUuid: T2.uuid, transition: B, existingBlocks: staleT2 }),
      store.recordOnPage({ ticketId: 'T-2', pageUuid: T2.uuid, transition: C, existingBlocks: staleT2 }),
      store.recordOnPage({ ticketId: 'T-1', pageUuid: T1.uuid, transition: C }),
    ])

    const t2Blocks = historyBlocks(T2.uuid)
    expect(t2Blocks).toHaveLength(1)
    expect(parsePageStatusHistoryComment(t2Blocks[0].content)).toEqual([A, B, C])
    expect(fake.Editor.appendBlockInPage).toHaveBeenCalledTimes(1)
    expect(historyBlocks(T1.uuid)).toHaveLength(1)
    expect(store.get('T-1')).toEqual([A, B, C])

    // A later caller with a tree read before the first write landed still finds that block.
    await store.recordOnPage({
      ticketId: 'T-2',
      pageUuid: T2.uuid,
      transition: { at: '2026-11-27 12:00', from: 'Done', to: 'Todo' },
      existingBlocks: staleT2,
    })
    expect(historyBlocks(T2.uuid)).toHaveLength(1)
    expect(store.get('T-2')).toHaveLength(4)
  })

  it('writes to different tickets without waiting on each other', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const realUpdate = fake.Editor.updateBlock.getMockImplementation()!
    fake.Editor.updateBlock.mockImplementationOnce(async (...args) => {
      await gate
      return realUpdate(...args)
    })
    const slow = store.recordOnPage({ ticketId: 'T-1', pageUuid: T1.uuid, transition: C })
    await store.recordOnPage({ ticketId: 'T-2', pageUuid: T2.uuid, transition: A })
    expect(store.get('T-2')).toEqual([A])
    expect(store.hasLoaded('T-1')).toBe(false)
    release()
    await slow
    expect(store.get('T-1')).toEqual([A, B, C])
  })

  it('consolidates duplicate history blocks on one page into a single block on write', async () => {
    fake.addPage({
      name: 'Tasks/(T-3) Three',
      uuid: 'page-t-3',
      blocks: [
        'status:: Done',
        { uuid: 'h3a', content: history([A]) },
        { uuid: 'note', content: 'note', children: [{ uuid: 'h3b', content: history([B]) }] },
      ],
    })
    await store.recordOnPage({ ticketId: 'T-3', pageUuid: 'page-t-3', transition: C })

    expect(fake.Editor.removeBlock).toHaveBeenCalledWith('h3b')
    expect(fake.inspect.block('h3b')).toBeNull()
    expect(parsePageStatusHistoryComment(fake.inspect.block('h3a')!.content)).toEqual([A, B, C])
    expect(store.getBlockUuids('T-3')).toEqual(['h3a'])
  })

  it('merges external entries via mergeAndWriteOnPage', async () => {
    const extra: StatusTransition = { at: '2026-11-20 08:00', from: null, to: 'Backlog' }
    await store.mergeAndWriteOnPage({ ticketId: 'T-1', pageUuid: T1.uuid, extraEntries: [extra, A] })
    expect(parsePageStatusHistoryComment(fake.inspect.block('h-t1')!.content)).toEqual([A, B, extra])
  })

  it('lazily loads from the entity page, deduplicating concurrent loads', async () => {
    const [first, second] = await Promise.all([store.loadForEntity(T1), store.loadForEntity(T1)])
    expect(first).toBe(true)
    expect(second).toBe(true)
    expect(fake.Editor.getPageBlocksTree).toHaveBeenCalledTimes(1)
    expect(fake.Editor.getPageBlocksTree).toHaveBeenCalledWith(T1.uuid)
    expect(store.get('T-1')).toEqual([A, B])
    expect(store.hasLoaded('t-1')).toBe(true)
    expect(store.getBlockUuids('T-1')).toEqual(['h-t1'])
    expect(onChange).toHaveBeenCalledTimes(1)

    // Unchanged reload: no notification.
    expect(await store.loadForEntity(T1)).toBe(false)
    expect(onChange).toHaveBeenCalledTimes(1)

    // A page without history still counts as loaded; uuid-less entities resolve by name.
    expect(await store.loadForEntity({ ...T2, uuid: undefined })).toBe(true)
    expect(fake.Editor.getPage).toHaveBeenCalledWith(T2.originalName)
    expect(store.hasLoaded('T-2')).toBe(true)
    expect(store.get('T-2')).toEqual([])
  })

  it('drops a load that finishes after reset()', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const realTree = fake.Editor.getPageBlocksTree.getMockImplementation()!
    fake.Editor.getPageBlocksTree.mockImplementationOnce(async (...args) => {
      await gate
      return realTree(...args)
    })
    const loading = store.loadForEntity(T1)
    await Promise.resolve()
    store.reset()
    release()
    expect(await loading).toBe(false)
    expect(store.hasLoaded('T-1')).toBe(false)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('aborts a write queued before reset() without touching the page', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const realTree = fake.Editor.getPageBlocksTree.getMockImplementation()!
    fake.Editor.getPageBlocksTree.mockImplementationOnce(async (...args) => {
      await gate
      return realTree(...args)
    })
    const writing = store.recordOnPage({ ticketId: 'T-1', pageUuid: T1.uuid, transition: C })
    store.reset()
    release()
    await writing
    expect(fake.Editor.updateBlock).not.toHaveBeenCalled()
    expect(store.get('T-1')).toEqual([])
  })

  it('propagates a GraphChangedError from assertCurrent before any mutating call', async () => {
    let switched = false
    const writing = store.recordOnPage({
      ticketId: 'T-1',
      pageUuid: T1.uuid,
      transition: C,
      assertCurrent: () => {
        if (switched) throw new GraphChangedError()
      },
    })
    switched = true
    await expect(writing).rejects.toBeInstanceOf(GraphChangedError)
    expect(fake.Editor.updateBlock).not.toHaveBeenCalled()
    // The queue recovers for later writes.
    switched = false
    await store.recordOnPage({ ticketId: 'T-1', pageUuid: T1.uuid, transition: C, assertCurrent: () => {} })
    expect(store.get('T-1')).toEqual([A, B, C])
  })

  it('logs and swallows non-graph write failures', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    fake.Editor.updateBlock.mockRejectedValueOnce(new Error('disk full'))
    await expect(
      store.recordOnPage({ ticketId: 'T-1', pageUuid: T1.uuid, transition: C })
    ).resolves.toBeUndefined()
    expect(warn).toHaveBeenCalled()
    expect(store.hasLoaded('T-1')).toBe(false)
  })

  it('hydrates from fetched trees without IPC, skipping trees read during a queued write', async () => {
    expect(store.hydrateFromBlocks('T-1', fake.inspect.blocks(T1.uuid), { notify: false })).toBe(true)
    expect(onChange).not.toHaveBeenCalled()
    expect(store.hydrateFromBlocks('T-1', fake.inspect.blocks(T1.uuid))).toBe(false)
    expect(store.hydrateFromBlocks('T-1', null)).toBe(false)
    expect(store.get('T-1')).toEqual([A, B])

    const writing = store.recordOnPage({ ticketId: 'T-1', pageUuid: T1.uuid, transition: C })
    expect(store.hydrateFromBlocks('T-1', [])).toBe(false)
    await writing
    expect(store.get('T-1')).toEqual([A, B, C])
    expect(fake.Editor.getPageBlocksTree).toHaveBeenCalledTimes(1)
  })

  it('evicts with zero Logseq calls', async () => {
    await store.loadForEntity(T1)
    vi.clearAllMocks()
    store.evict('t-1')
    expect(store.get('T-1')).toEqual([])
    expect(store.hasLoaded('T-1')).toBe(false)
    for (const fn of Object.values(fake.Editor)) {
      expect(fn).not.toHaveBeenCalled()
    }
  })
})

describe('new entity page block layout', () => {
  const NOTE_PAGE = { name: 'Some note', uuid: 'page-note', blocks: ['hello'] }
  let fake: FakeLogseq
  let restoreLogseq: () => void
  let store: TaskManagerStore
  let mutations: EntityMutations

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 10, 27, 9, 0))
    fake = createFakeLogseq({ pages: [NOTE_PAGE] })
    restoreLogseq = installFakeLogseq(fake)
    store = new TaskManagerStore()
    await store.hydrate()
    store.dateFormat = 'yyyy-MM-dd'
    mutations = new EntityMutations(store, new TodoSyncManager(store))
  })

  afterEach(async () => {
    await new Promise((r) => setTimeout(r, 10))
    restoreLogseq()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  const layout = (pageName: string) =>
    fake.inspect.contents(pageName).map((c) => (isStatusHistoryBlockContent(c) ? '<history>' : c))

  it('writes [Block 1, empty note, history] for a body-less Task or Project', async () => {
    const { task } = await mutations.createTask({ title: 'Alpha' })
    const { project } = await mutations.createProject({ title: 'Launch' })
    for (const name of [task.originalName, project.originalName]) {
      const [props, note, hist] = layout(name)
      expect(props).toMatch(/^status:: /)
      expect(note).toBe('')
      expect(hist).toBe('<history>')
      expect(layout(name)).toHaveLength(3)
    }
  })

  it('writes [Block 1, body, history] when bodyLines are given (blank bodies count as none)', async () => {
    const { task } = await mutations.createTask({ title: 'Beta', bodyLines: ['first', 'second'] })
    expect(layout(task.originalName).slice(1)).toEqual(['first\nsecond', '<history>'])
    const { task: blank } = await mutations.createTask({ title: 'Gamma', bodyLines: ['  '] })
    expect(layout(blank.originalName).slice(1)).toEqual(['', '<history>'])
  })

  it('skips the empty note with skipInitialBlankBlock', async () => {
    const { task } = await mutations.createTask({ title: 'Delta', skipInitialBlankBlock: true })
    expect(layout(task.originalName).slice(1)).toEqual(['<history>'])
  })

  it('promotes a block with children above the history block, UUIDs intact, no stray bullet', async () => {
    fake.addPage({
      name: 'Nov 27th, 2026',
      journal: true,
      blocks: [
        {
          content: 'Write report',
          uuid: 'src',
          children: [
            { content: 'Outline', uuid: 'c1', children: [{ content: 'Intro', uuid: 'g1' }] },
            { content: 'Review', uuid: 'c2' },
          ],
        },
      ],
    })
    const { task } = await promoteBlockToTask(
      'src',
      {
        title: 'Write report',
        status: 'Todo',
        project: null,
        priority: null,
        scheduled: null,
        due: null,
        labels: [],
        moveChildren: true,
      },
      mutations,
      store
    )
    const blocks = fake.inspect.blocks(task.originalName)
    expect(layout(task.originalName)[0]).toMatch(/^status:: Todo/)
    expect(layout(task.originalName).slice(1)).toEqual(['Outline', 'Review', '<history>'])
    expect(blocks.slice(1, 3).map((b) => b.uuid)).toEqual(['c1', 'c2'])
    expect(blocks[1].children?.map((b) => (Array.isArray(b) ? b[1] : b.uuid))).toEqual(['g1'])
    expect(fake.inspect.block('src')?.content).toBe(`[[${task.originalName}]]`)
  })
})
