/**
 * Logseq OG can return a page entity without a `uuid` (pages it created by `:block/name` alone).
 * `getPageBlocksTree(undefined)` then throws `Expected string, got: nil` inside Logseq, which
 * used to abort whole refresh/reconcile batches and leave renames half-applied in the store.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { isPageConfirmedEmpty } from '../data/pageEmptiness'
import { TaskManagerStore } from '../data/store'
import { pageTreeId } from '../data/uuid'
import { answerEmptinessQueries, createFakeLogseq, installFakeLogseq } from './helpers/logseqFake'

const TASK = 'Tasks/(T-1) Alpha'
const OTHER = 'Tasks/(T-2) Beta'

describe('pages Logseq returns without a uuid', () => {
  let restore: (() => void) | null = null
  afterEach(() => {
    restore?.()
    restore = null
  })

  it('pageTreeId falls back to the page name', () => {
    expect(pageTreeId({ uuid: 'u-1', originalName: TASK }, 'x')).toBe('u-1')
    expect(pageTreeId({ originalName: TASK, name: TASK.toLowerCase() }, 'x')).toBe(TASK)
    expect(pageTreeId(null, 'fallback')).toBe('fallback')
  })

  it('refreshPages and hydrate never cache a uuid-less page as an entity, nor fail on it', async () => {
    // What Logseq can leave at a Task's old name after a rename: caching it would add a second
    // T-1 record that the reconciler and the edited:: stamper then act on.
    const fake = createFakeLogseq({
      pages: [
        { name: TASK, noUuid: true, properties: { status: 'Todo' }, blocks: ['status:: Todo'] },
        { name: OTHER, properties: { status: 'Done' }, blocks: ['status:: Done'] },
      ],
    })
    restore = installFakeLogseq(fake)
    const store = new TaskManagerStore()

    await store.refreshPages([TASK, OTHER])
    expect(store.getTask(TASK)).toBeNull()
    expect(store.getTask(OTHER)?.status).toBe('Done')

    await store.hydrate()
    expect(store.getTask(TASK)).toBeNull()
    expect(store.getEntitiesByTicketId('T-1')).toEqual([])
    expect(fake.Editor.getPageBlocksTree).not.toHaveBeenCalledWith(undefined)
  })

  it('refreshPages drops a cached record whose name now resolves to a uuid-less page', async () => {
    // Renamed outside the plugin, with only the old name reported: Logseq left a uuid-less
    // page there, which is no more the entity's page than a missing one.
    const fake = createFakeLogseq({
      pages: [{ name: TASK, properties: { status: 'Todo' }, blocks: ['status:: Todo'] }],
    })
    restore = installFakeLogseq(fake)
    const store = new TaskManagerStore()
    await store.hydrate()
    expect(store.getTask(TASK)?.status).toBe('Todo')

    await fake.Editor.deletePage(TASK)
    fake.addPage({ name: TASK, noUuid: true })
    await store.refreshPages([TASK])

    expect(store.getTask(TASK)).toBeNull()
    expect(store.getEntitiesByTicketId('T-1')).toEqual([])
  })

  it('refreshPages still refreshes the other pages when one read fails, then rethrows', async () => {
    const fake = createFakeLogseq({
      pages: [
        { name: TASK, properties: { status: 'Todo' }, blocks: ['status:: Todo'] },
        { name: OTHER, properties: { status: 'Done' }, blocks: ['status:: Done'] },
      ],
    })
    restore = installFakeLogseq(fake)
    const store = new TaskManagerStore()
    fake.Editor.getPage.mockRejectedValueOnce(new Error('boom'))

    await expect(store.refreshPages([TASK, OTHER])).rejects.toThrow('boom')

    expect(store.getTask(OTHER)?.status).toBe('Done')
  })

  it('isPageConfirmedEmpty checks a uuid-less page by name', async () => {
    const fake = createFakeLogseq({
      pages: [
        { name: TASK, noUuid: true },
        { name: OTHER, noUuid: true, blocks: ['notes'] },
      ],
    })
    restore = installFakeLogseq(fake)
    answerEmptinessQueries(fake)

    expect(await isPageConfirmedEmpty(undefined, TASK.toLowerCase())).toBe(true)
    expect(await isPageConfirmedEmpty(undefined, OTHER.toLowerCase())).toBe(false)
    // Unknown names are never "empty".
    expect(await isPageConfirmedEmpty(undefined, 'tasks/(t-9) nope')).toBe(false)
    expect(fake.Editor.getPageBlocksTree).not.toHaveBeenCalledWith(undefined)
  })
})
