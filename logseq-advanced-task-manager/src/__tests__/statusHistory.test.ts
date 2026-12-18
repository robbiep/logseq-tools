import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EntityMutations } from '../data/mutations'
import { promoteBlockToTask } from '../data/promote'
import { TaskManagerStore } from '../data/store'
import { TodoSyncManager } from '../data/todoSync'
import { parseBlock1Meta, serializeBlock1MetaComment } from '../model/latmBlock1'
import { block1RecordFields, isPropertiesBlock, serializeProperties } from '../model/properties'
import {
  appendStatusTransition,
  MAX_STATUS_HISTORY_ENTRIES,
  mergeStatusHistoryEntries,
  sanitizeStatusHistoryEntries,
  type StatusTransition,
} from '../model/statusHistory'
import { createFakeLogseq, installFakeLogseq, type FakeLogseq } from './helpers/logseqFake'

const A: StatusTransition = { at: '2026-11-27 09:00', from: null, to: 'Todo' }
const B: StatusTransition = { at: '2026-11-27 10:00', from: 'Todo', to: 'In Progress' }

describe('status history model', () => {
  it('sanitizes entries: strips link syntax, drops entries without at/to', () => {
    expect(
      sanitizeStatusHistoryEntries([
        { at: '', to: 'x' },
        { at: 't', to: '' },
        { at: 't', from: '[[Todo]]', to: '[[Done]]' },
        'junk',
      ])
    ).toEqual([{ at: 't', from: 'Todo', to: 'Done' }])
    expect(sanitizeStatusHistoryEntries('nope')).toEqual([])
  })

  it('caps entries per entity, keeping the newest, also when serializing into Block 1', () => {
    let entries: StatusTransition[] = []
    for (let i = 0; i < MAX_STATUS_HISTORY_ENTRIES + 5; i++) {
      entries = appendStatusTransition(entries, { at: `t${i}`, from: 'A', to: 'B' })
    }
    expect(entries).toHaveLength(MAX_STATUS_HISTORY_ENTRIES)
    expect(entries[0].at).toBe('t5')
    expect(entries.at(-1)?.at).toBe(`t${MAX_STATUS_HISTORY_ENTRIES + 4}`)

    const oversized = [...entries, ...entries.slice(0, 3).map((e) => ({ ...e, at: `x${e.at}` }))]
    const parsed = parseBlock1Meta(serializeBlock1MetaComment({ order: null, history: oversized }))
    expect(parsed.history).toHaveLength(MAX_STATUS_HISTORY_ENTRIES)
    expect(parsed.history.at(-1)?.at).toBe('xt7')
  })

  it('merges lists without duplicate entries, first-seen order', () => {
    expect(mergeStatusHistoryEntries([[A], [A, B]])).toEqual([A, B])
    expect(mergeStatusHistoryEntries([[B], [A]])).toEqual([B, A])
  })
})

describe('entity record status history (read from Block 1)', () => {
  const block1 = (history: StatusTransition[]) =>
    serializeProperties({ status: 'Done' }, { order: null, history })

  it('block1RecordFields derives the history with the content, so an undo of Block 1 carries it', () => {
    expect(block1RecordFields(block1([A, B]))).toEqual({
      rawBlock1Content: block1([A, B]),
      hasPropertiesBlock: true,
      statusHistory: [A, B],
      propsExpanded: false,
      tasksExpanded: false,
      customProperties: {},
      clones: null,
    })
    // Undo reverts Block 1: re-deriving from the reverted content is all it takes.
    expect(block1RecordFields(block1([A])).statusHistory).toEqual([A])
    expect(block1RecordFields('status:: Todo').statusHistory).toEqual([])
    expect(block1RecordFields('Some prose')).toMatchObject({ hasPropertiesBlock: false, statusHistory: [] })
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

  const layout = (pageName: string) => fake.inspect.contents(pageName)

  it('writes [Block 1 with the initial history in its latm comment, empty note] (B2.6)', async () => {
    const { task } = await mutations.createTask({ title: 'Alpha' })
    const { project } = await mutations.createProject({ title: 'Launch' })
    for (const name of [task.originalName, project.originalName]) {
      const [props, note] = layout(name)
      expect(props).toMatch(/^status:: /)
      const lines = props.split('\n')
      expect(lines.at(-1)).toMatch(/^<!-- latm: \{"v":1,"history":\[\{"at":"2026-11-27 09:00","from":null,"to":"/)
      expect(isPropertiesBlock(props)).toBe(true)
      expect(note).toBe('')
      expect(layout(name)).toHaveLength(2)
    }
    expect(task.statusHistory).toEqual([{ at: '2026-11-27 09:00', from: null, to: task.status }])
  })

  it('writes [Block 1, body] when bodyLines are given (blank bodies count as none)', async () => {
    const { task } = await mutations.createTask({ title: 'Beta', bodyLines: ['first', 'second'] })
    expect(layout(task.originalName).slice(1)).toEqual(['first\nsecond'])
    const { task: blank } = await mutations.createTask({ title: 'Gamma', bodyLines: ['  '] })
    expect(layout(blank.originalName).slice(1)).toEqual([''])
  })

  it('skips the empty note with skipInitialBlankBlock', async () => {
    const { task } = await mutations.createTask({ title: 'Delta', skipInitialBlankBlock: true })
    expect(layout(task.originalName).slice(1)).toEqual([])
  })

  it('promotes a block with children below Block 1, UUIDs intact, no stray bullet', async () => {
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
    expect(layout(task.originalName).slice(1)).toEqual(['Outline', 'Review'])
    expect(blocks.slice(1, 3).map((b) => b.uuid)).toEqual(['c1', 'c2'])
    expect(blocks[1].children?.map((b) => (Array.isArray(b) ? b[1] : b.uuid))).toEqual(['g1'])
    expect(fake.inspect.block('src')?.content).toBe(`[[${task.originalName}]]`)
  })
})
