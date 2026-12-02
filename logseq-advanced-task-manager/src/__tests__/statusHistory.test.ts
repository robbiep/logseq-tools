import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { StatusHistoryStore } from '../data/statusHistory'
import {
  appendStatusTransition,
  extractStatusHistoriesFromBlocks,
  MAX_STATUS_HISTORY_ENTRIES,
  mergeStatusHistoryEntries,
  parseStatusHistoryComment,
  serializeStatusHistoryComment,
  type StatusTransition,
} from '../model/statusHistory'

describe('status history model', () => {
  it('round-trips a single-line comment keyed by ticket ID', () => {
    const entries: StatusTransition[] = [
      { at: '2026-11-27 09:00', from: null, to: 'Todo' },
      { at: '2026-11-27 10:00', from: 'Todo', to: 'In Progress' },
    ]
    const comment = serializeStatusHistoryComment({ ticketId: 't-12', entries })
    expect(comment.startsWith('<!-- latm-status-history: {"v":1,"id":"T-12"')).toBe(true)
    expect(comment.endsWith(' -->')).toBe(true)
    expect(comment).not.toContain('\n')
    expect(parseStatusHistoryComment(comment)).toEqual({ ticketId: 'T-12', entries })
  })

  it('escapes --> inside status names and never stores [[wiki-links]]', () => {
    const comment = serializeStatusHistoryComment({
      ticketId: 'P-3',
      entries: [{ at: '2026-11-27 09:00', from: '[[Blocked]]', to: 'a-->b' }],
    })
    expect(comment.match(/-->/g)).toHaveLength(1)
    expect(comment).not.toContain('[[')
    expect(parseStatusHistoryComment(comment)?.entries).toEqual([
      { at: '2026-11-27 09:00', from: 'Blocked', to: 'a-->b' },
    ])
  })

  it('escapes brackets that survive link stripping, in names and timestamps', () => {
    const entries: StatusTransition[] = [{ at: '[[Nov 27th]] 09:00', from: null, to: '[]][Odd' }]
    const comment = serializeStatusHistoryComment({ ticketId: 'T-1', entries })
    expect(comment).not.toContain('[[')
    expect(comment).not.toContain(']]')
    // `to` is link-stripped once, which can itself leave a `[[` pair behind.
    expect(parseStatusHistoryComment(comment)?.entries[0].at).toBe('[[Nov 27th]] 09:00')
  })

  it('rejects malformed comments and invalid entries', () => {
    expect(parseStatusHistoryComment('<!-- latm-status-history: {bad json} -->')).toBeNull()
    expect(parseStatusHistoryComment('<!-- latm-status-history: {"id":"X-1","entries":[]} -->')).toBeNull()
    expect(parseStatusHistoryComment('plain text')).toBeNull()
    expect(
      parseStatusHistoryComment(
        '<!-- latm-status-history: {"v":1,"id":"T-1","entries":[{"at":"","to":"x"},{"at":"t","to":""},{"at":"t","to":"Done"}]} -->'
      )?.entries
    ).toEqual([{ at: 't', from: null, to: 'Done' }])
  })

  it('caps entries per entity, keeping the newest', () => {
    let entries: StatusTransition[] = []
    for (let i = 0; i < MAX_STATUS_HISTORY_ENTRIES + 5; i++) {
      entries = appendStatusTransition(entries, { at: `t${i}`, from: 'A', to: 'B' })
    }
    expect(entries).toHaveLength(MAX_STATUS_HISTORY_ENTRIES)
    expect(entries[0].at).toBe('t5')
    expect(entries.at(-1)?.at).toBe(`t${MAX_STATUS_HISTORY_ENTRIES + 4}`)
  })

  it('extracts nested blocks and merges duplicate blocks for the same ticket without double entries', () => {
    const a = { at: '2026-11-27 09:00', from: null, to: 'Todo' }
    const b = { at: '2026-11-27 10:00', from: 'Todo', to: 'Done' }
    const extracted = extractStatusHistoriesFromBlocks([
      { uuid: 'state', content: '<!-- latm-state: {"v":1} -->' },
      { uuid: 'h1', content: serializeStatusHistoryComment({ ticketId: 'T-1', entries: [a] }) },
      {
        uuid: 'parent',
        content: 'notes',
        children: [
          { uuid: 'h2', content: serializeStatusHistoryComment({ ticketId: 'T-1', entries: [a, b] }) },
          { uuid: 'h3', content: serializeStatusHistoryComment({ ticketId: 'P-2', entries: [b] }) },
        ],
      },
    ])
    expect(extracted.byTicket.get('T-1')).toEqual([a, b])
    expect(extracted.byTicket.get('P-2')).toEqual([b])
    expect(extracted.blockUuidsByTicket.get('T-1')).toEqual(['h1', 'h2'])
    expect(mergeStatusHistoryEntries([[a], [a]])).toEqual([a])
  })
})

describe('StatusHistoryStore persistence on [[Tasks]]', () => {
  let blocks: Array<{ uuid: string; content: string }>
  let tasksPageExists: boolean
  let seq: number
  let editor: Record<string, ReturnType<typeof vi.fn>>
  let onChange: Mock<() => void>
  let history: StatusHistoryStore

  beforeEach(() => {
    blocks = []
    tasksPageExists = true
    seq = 1
    editor = {
      getPage: vi.fn(async (name: string) =>
        name.toLowerCase() === 'tasks' && tasksPageExists ? { uuid: 'tasks-page' } : null
      ),
      createPage: vi.fn(async () => {
        tasksPageExists = true
        return { uuid: 'tasks-page' }
      }),
      getPageBlocksTree: vi.fn(async () => blocks.map((b) => ({ ...b }))),
      appendBlockInPage: vi.fn(async (_page: string, content: string) => {
        blocks.push({ uuid: `b${seq++}`, content })
      }),
      updateBlock: vi.fn(async (uuid: string, content: string) => {
        const blk = blocks.find((b) => b.uuid === uuid)
        if (blk) blk.content = content
      }),
      removeBlock: vi.fn(async (uuid: string) => {
        blocks = blocks.filter((b) => b.uuid !== uuid)
      }),
    }
    ;(globalThis as { logseq?: unknown }).logseq = {
      Editor: editor,
      DB: { datascriptQuery: vi.fn(async () => []) },
    }
    onChange = vi.fn()
    history = new StatusHistoryStore(onChange)
  })

  afterEach(() => {
    delete (globalThis as { logseq?: unknown }).logseq
  })

  it('appends one block per entity, then updates it in place', async () => {
    blocks.push({ uuid: 'state', content: '<!-- latm-state: {"v":1} -->' })
    await history.record('t-7', { at: '2026-11-27 09:00', from: null, to: 'Todo' })
    expect(history.get('T-7')).toHaveLength(1)
    expect(blocks).toHaveLength(2)
    expect(blocks[0].content).toContain('latm-state')

    await history.record('T-7', { at: '2026-11-27 10:00', from: 'Todo', to: 'Done' })
    expect(blocks).toHaveLength(2)
    expect(parseStatusHistoryComment(blocks[1].content)?.entries).toEqual([
      { at: '2026-11-27 09:00', from: null, to: 'Todo' },
      { at: '2026-11-27 10:00', from: 'Todo', to: 'Done' },
    ])
    expect(editor.updateBlock).toHaveBeenCalledTimes(1)
  })

  it('creates [[Tasks]] when missing and consolidates duplicate blocks on write', async () => {
    tasksPageExists = false
    await history.record('P-1', { at: 't1', from: null, to: 'Active' })
    expect(editor.createPage).toHaveBeenCalledTimes(1)
    expect(blocks).toHaveLength(1)

    // A sync conflict produced a second block for the same entity
    blocks.push({
      uuid: 'dup',
      content: serializeStatusHistoryComment({
        ticketId: 'P-1',
        entries: [{ at: 't0', from: null, to: 'Planned' }],
      }),
    })
    expect(await history.load()).toBe(true)
    expect(history.get('P-1').map((e) => e.at)).toEqual(['t1', 't0'])

    await history.record('P-1', { at: 't2', from: 'Active', to: 'Done' })
    expect(blocks).toHaveLength(1)
    expect(parseStatusHistoryComment(blocks[0].content)?.entries.map((e) => e.at)).toEqual([
      't1',
      't0',
      't2',
    ])
  })

  it('loads external changes, notifies only on real changes, and removes history on delete', async () => {
    blocks.push({
      uuid: 'h',
      content: serializeStatusHistoryComment({
        ticketId: 'T-3',
        entries: [{ at: 't1', from: null, to: 'Todo' }],
      }),
    })
    expect(await history.load()).toBe(true)
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(await history.load()).toBe(false)
    expect(onChange).toHaveBeenCalledTimes(1)

    await history.remove('T-3')
    expect(history.get('T-3')).toEqual([])
    expect(blocks).toHaveLength(0)
    // Removing unknown history is a no-op
    await history.remove('T-99')
    expect(editor.removeBlock).toHaveBeenCalledTimes(1)
  })

  it('drops writes queued before a graph change', async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((r) => {
      release = r
    })
    editor.getPage.mockImplementationOnce(async () => {
      await gate
      return { uuid: 'tasks-page' }
    })
    const first = history.record('T-1', { at: 't1', from: null, to: 'Todo' })
    const second = history.record('T-2', { at: 't1', from: null, to: 'Todo' })
    history.reset()
    release()
    await first
    await second
    // Neither the in-flight nor the queued write touches the (new) graph's [[Tasks]] page
    expect(blocks).toEqual([])
    expect(editor.appendBlockInPage).not.toHaveBeenCalled()
    expect(editor.removeBlock).not.toHaveBeenCalled()
    expect(history.get('T-2')).toEqual([])
  })

  it('keeps transitions recorded while a load is in flight', async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((r) => {
      release = r
    })
    editor.getPageBlocksTree.mockImplementationOnce(async () => {
      await gate
      return []
    })
    const loading = history.load()
    await Promise.resolve()
    await Promise.resolve()
    const recording = history.record('T-5', { at: 't1', from: null, to: 'Todo' })
    release()
    await loading
    await recording
    expect(history.get('T-5')).toEqual([{ at: 't1', from: null, to: 'Todo' }])
  })
})
