import { afterEach, describe, expect, it } from 'vitest'
import { moveBlocksToPageEnd } from '../data/blockMove'
import { TaskManagerStore } from '../data/store'
import {
  extractOrderFromBlocks,
  isOrderBlockContent,
  isPluginMetadataBlockContent,
  parseOrderComment,
  serializeOrderComment,
} from '../model/orderBlock'
import { serializePageStatusHistoryComment } from '../model/statusHistory'
import { createFakeLogseq, installFakeLogseq } from './helpers/logseqFake'

describe('orderBlock model', () => {
  it('serializes a versioned single-line comment and parses it back', () => {
    const comment = serializeOrderComment('a0V')
    expect(comment).toBe('<!-- latm-order: {"v":1,"key":"a0V"} -->')
    expect(comment).not.toContain('\n')
    expect(parseOrderComment(comment)).toBe('a0V')
    expect(isOrderBlockContent(comment)).toBe(true)
  })

  it('reads a malformed key as unranked (null) and a non-order block as absent (undefined)', () => {
    expect(parseOrderComment('<!-- latm-order: {"v":1,"key":"a10"} -->')).toBeNull()
    expect(parseOrderComment('<!-- latm-order: {"v":1,"key":"[[a0]]"} -->')).toBeNull()
    expect(parseOrderComment('<!-- latm-order: {not json} -->')).toBeNull()
    expect(parseOrderComment('<!-- latm-order: {"v":1} -->')).toBeNull()
    expect(parseOrderComment('status:: Todo')).toBeUndefined()
    expect(parseOrderComment(null)).toBeUndefined()
  })

  it('only treats blocks holding nothing but the comment as plugin metadata', () => {
    expect(isOrderBlockContent('Note\n' + serializeOrderComment('a0'))).toBe(false)
    expect(isOrderBlockContent('')).toBe(false)
    expect(isPluginMetadataBlockContent(serializeOrderComment('a0'))).toBe(true)
    expect(isPluginMetadataBlockContent(serializePageStatusHistoryComment([]))).toBe(true)
    expect(isPluginMetadataBlockContent('A user note')).toBe(false)
  })

  it('extracts the first order block (recursively) and every order block uuid', () => {
    const extracted = extractOrderFromBlocks([
      { uuid: 'p', content: 'status:: Todo' },
      {
        uuid: 'n',
        content: 'Note',
        children: [{ uuid: 'o1', content: serializeOrderComment('a1') }],
      },
      { uuid: 'o2', content: serializeOrderComment('a0') },
    ])
    expect(extracted).toEqual({ order: 'a1', blockUuids: ['o1', 'o2'] })
    expect(extractOrderFromBlocks([{ uuid: 'p', content: 'status:: Todo' }])).toEqual({
      order: null,
      blockUuids: [],
    })
    expect(extractOrderFromBlocks(null)).toEqual({ order: null, blockUuids: [] })
  })
})

describe('order blocks in the store and on the page', () => {
  let restore: (() => void) | null = null
  afterEach(() => {
    restore?.()
    restore = null
  })

  it('loads every rank at hydration from one Datalog query and refreshes it from the page tree', async () => {
    const fake = createFakeLogseq({
      pages: [
        {
          name: 'Tasks/(T-1) Alpha',
          blocks: ['status:: Todo', { uuid: 'order-1', content: serializeOrderComment('a1') }],
        },
        { name: 'Tasks/(T-2) Beta', blocks: ['status:: Todo'] },
      ],
    })
    fake.DB.datascriptQuery.mockImplementation(async (query: string) =>
      query.includes('latm-order:')
        ? [
            ['tasks/(t-1) alpha', { $uuid$: 'order-1' }, serializeOrderComment('a1')],
            // A hand-mangled duplicate that sorts after the canonical uuid is ignored.
            ['tasks/(t-1) alpha', 'zzz-order', serializeOrderComment('a5')],
            ['tasks/(t-2) beta', 'note-uuid', 'Mentions latm-order: in prose'],
          ]
        : []
    )
    restore = installFakeLogseq(fake)
    const store = new TaskManagerStore()
    await store.hydrate()

    expect(store.getTask('Tasks/(T-1) Alpha')).toMatchObject({ order: 'a1', orderBlockUuid: 'order-1' })
    expect(store.getTask('Tasks/(T-2) Beta')).toMatchObject({ order: null, orderBlockUuid: null })

    // A synced change (e.g. another device re-ranked the task) is picked up by refreshPages.
    await fake.Editor.updateBlock('order-1', serializeOrderComment('a0V'))
    await store.refreshPages(['Tasks/(T-1) Alpha'])
    expect(store.getTask('Tasks/(T-1) Alpha')).toMatchObject({ order: 'a0V', orderBlockUuid: 'order-1' })

    await fake.Editor.removeBlock('order-1')
    await store.refreshPages(['Tasks/(T-1) Alpha'])
    expect(store.getTask('Tasks/(T-1) Alpha')).toMatchObject({ order: null, orderBlockUuid: null })
  })

  it('keeps the known ranks when the order query fails on a re-hydrate', async () => {
    const fake = createFakeLogseq({
      pages: [
        {
          name: 'Tasks/(T-1) Alpha',
          blocks: ['status:: Todo', { uuid: 'order-1', content: serializeOrderComment('a1') }],
        },
      ],
    })
    fake.DB.datascriptQuery.mockImplementation(async (query: string) =>
      query.includes('latm-order:') ? [['tasks/(t-1) alpha', 'order-1', serializeOrderComment('a1')]] : []
    )
    restore = installFakeLogseq(fake)
    const store = new TaskManagerStore()
    await store.hydrate()
    fake.DB.datascriptQuery.mockImplementation(async (query: string) => {
      if (query.includes('latm-order:')) throw new Error('query failed')
      return []
    })
    await store.hydrate()
    expect(store.getTask('Tasks/(T-1) Alpha')).toMatchObject({ order: 'a1', orderBlockUuid: 'order-1' })
  })

  it('moves user notes above the hidden order and history blocks', async () => {
    const fake = createFakeLogseq({
      pages: [
        {
          name: 'Tasks/(T-1) Alpha',
          blocks: [
            'status:: Todo',
            'Existing note',
            serializePageStatusHistoryComment([]),
            serializeOrderComment('a0'),
          ],
        },
        { name: 'Journal', blocks: [{ uuid: 'moved-note', content: 'Moved note' }] },
      ],
    })
    restore = installFakeLogseq(fake)
    await moveBlocksToPageEnd('Tasks/(T-1) Alpha', ['moved-note'])
    expect(fake.inspect.contents('Tasks/(T-1) Alpha')).toEqual([
      'status:: Todo',
      'Existing note',
      'Moved note',
      serializePageStatusHistoryComment([]),
      serializeOrderComment('a0'),
    ])
  })
})
