import { afterEach, describe, expect, it } from 'vitest'
import { moveBlocksToPageEnd } from '../data/blockMove'
import { TaskManagerStore } from '../data/store'
import { serializeBlock1MetaComment } from '../model/latmBlock1'
import { createFakeLogseq, installFakeLogseq } from './helpers/logseqFake'

const block1 = (order: string | null) =>
  `status:: Todo\n${serializeBlock1MetaComment({ order, history: [] }) ?? ''}`.trim()

describe('manual order in Block 1', () => {
  let restore: (() => void) | null = null
  afterEach(() => {
    restore?.()
    restore = null
  })

  it('hydrates ranks from the pre-block query and follows Block 1 on refresh (undo of a reorder)', async () => {
    const fake = createFakeLogseq({
      pages: [
        { name: 'Tasks/(T-1) Alpha', blocks: [block1('a3')] },
        { name: 'Tasks/(T-2) Beta', blocks: [block1(null)] },
      ],
    })
    fake.DB.datascriptQuery.mockImplementation(async (query: string) =>
      query.includes('pre-block?') && query.includes('tasks/(t-')
        ? [
            ['tasks/(t-1) alpha', block1('a3')],
            ['tasks/(t-2) beta', block1(null)],
          ]
        : []
    )
    restore = installFakeLogseq(fake)
    const store = new TaskManagerStore()
    await store.hydrate()
    expect(store.getTask('Tasks/(T-1) Alpha')?.order).toBe('a3')
    expect(store.getTask('Tasks/(T-2) Beta')?.order).toBeNull()

    // An undo of a reorder reverts Block 1; the refresh reads the previous rank back.
    await fake.Editor.updateBlock(fake.inspect.blocks('Tasks/(T-1) Alpha')[0].uuid, block1('a2'))
    await store.refreshPages(['Tasks/(T-1) Alpha'])
    expect(store.getTask('Tasks/(T-1) Alpha')?.order).toBe('a2')
    // A malformed comment reads as unranked.
    await fake.Editor.updateBlock(
      fake.inspect.blocks('Tasks/(T-1) Alpha')[0].uuid,
      'status:: Todo\n<!-- latm: {broken -->'
    )
    await store.refreshPages(['Tasks/(T-1) Alpha'])
    expect(store.getTask('Tasks/(T-1) Alpha')?.order).toBeNull()
  })

  it('moves user notes to the end of the page', async () => {
    const fake = createFakeLogseq({
      pages: [
        { name: 'Tasks/(T-1) Alpha', blocks: [block1('a0'), 'Existing note'] },
        { name: 'Journal', blocks: [{ uuid: 'moved-note', content: 'Moved note' }] },
      ],
    })
    restore = installFakeLogseq(fake)
    await moveBlocksToPageEnd('Tasks/(T-1) Alpha', ['moved-note'])
    expect(fake.inspect.contents('Tasks/(T-1) Alpha')).toEqual([
      block1('a0'),
      'Existing note',
      'Moved note',
    ])
  })
})
