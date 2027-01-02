import type { BlockEntity } from '@logseq/libs/dist/LSPlugin'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TodoSyncManager, type UpdateTaskStatusFn } from '../data/todoSync'
import { normalizeUuid } from '../data/uuid'
import type { PluginSettings } from '../model/types'
import { createMockStore, createTaskRecord } from './helpers/factories'
import { createFakeLogseq, type FakeLogseq, installFakeLogseq } from './helpers/logseqFake'

const task = createTaskRecord({ numericId: 1, title: 'Alpha', status: 'TODO' })
const LINK = `[[${task.originalName}]]`

let fake: FakeLogseq
let restoreLogseq: () => void

beforeEach(() => {
  fake = createFakeLogseq()
  restoreLogseq = installFakeLogseq(fake)
})

afterEach(() => {
  restoreLogseq()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

function createTodoSync(settings: Partial<PluginSettings> = {}, status = task.status) {
  return new TodoSyncManager(createMockStore({ tasks: [{ ...task, status }], settings }))
}

describe('normalizeUuid', () => {
  it('returns strings as-is', () => {
    expect(normalizeUuid('abc-123')).toBe('abc-123')
    expect(normalizeUuid('')).toBe('')
  })

  it('unwraps { $uuid$ } and { uuid } objects', () => {
    expect(normalizeUuid({ $uuid$: 'abc-123' })).toBe('abc-123')
    expect(normalizeUuid({ uuid: 'def-456' })).toBe('def-456')
  })

  it('maps null and undefined to an empty string', () => {
    expect(normalizeUuid(null)).toBe('')
    expect(normalizeUuid(undefined)).toBe('')
  })

  it('maps unknown shapes to an empty string, never "[object Object]"', () => {
    for (const raw of [{}, { id: 1 }, { $uuid$: 42 }, { uuid: null }, ['abc'], 42, true]) {
      expect(normalizeUuid(raw)).toBe('')
    }
  })
})

describe('TodoSyncManager.queryLegacyTodos', () => {
  it('extracts UUIDs from every row shape and maps page names', async () => {
    fake.DB.datascriptQuery.mockResolvedValueOnce([
      ['uuid-string', 'TODO', 'TODO write docs', 'Notes', 'notes'],
      [{ $uuid$: 'uuid-dollar' }, 'DOING', 'DOING review', 'Notes', 'notes'],
      [{ uuid: 'uuid-object' }, 'LATER', 'LATER tidy up', '', 'Inbox'],
    ])

    await expect(createTodoSync().queryLegacyTodos()).resolves.toEqual([
      {
        uuid: 'uuid-string',
        marker: 'TODO',
        content: 'TODO write docs',
        pageOriginalName: 'Notes',
        pageLowerName: 'notes',
      },
      {
        uuid: 'uuid-dollar',
        marker: 'DOING',
        content: 'DOING review',
        pageOriginalName: 'Notes',
        pageLowerName: 'notes',
      },
      {
        uuid: 'uuid-object',
        marker: 'LATER',
        content: 'LATER tidy up',
        pageOriginalName: 'Inbox',
        pageLowerName: 'inbox',
      },
    ])
  })

  it('filters out promoted, closed and non-marker blocks, and rows without a usable UUID', async () => {
    fake.DB.datascriptQuery.mockResolvedValueOnce([
      ['promoted', 'TODO', `TODO ${LINK}`, 'Notes', 'notes'],
      ['closed', 'DONE', 'DONE shipped', 'Notes', 'notes'],
      ['plain', 'TODO', 'just a note', 'Notes', 'notes'],
      [null, 'TODO', 'TODO no uuid', 'Notes', 'notes'],
      [{ unexpected: true }, 'TODO', 'TODO bad uuid', 'Notes', 'notes'],
      ['kept', 'TODO', 'TODO keep me', 'Notes', 'notes'],
    ])

    const items = await createTodoSync().queryLegacyTodos()

    expect(items.map((item) => item.uuid)).toEqual(['kept'])
  })

  it('returns an empty list when the query yields null', async () => {
    fake.DB.datascriptQuery.mockResolvedValueOnce(null)

    await expect(createTodoSync().queryLegacyTodos()).resolves.toEqual([])
  })

  it('returns an empty list and logs when the query fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const failure = new Error('db unavailable')
    fake.DB.datascriptQuery.mockRejectedValueOnce(failure)

    await expect(createTodoSync().queryLegacyTodos()).resolves.toEqual([])
    expect(error).toHaveBeenCalledWith(expect.stringContaining('queryLegacyTodos'), failure)
  })
})

describe('TodoSyncManager.syncLinkedTodosForTask', () => {
  it('updates linked TODO markers for string and object UUID rows', async () => {
    fake.addPage({
      name: 'Notes',
      blocks: [
        { uuid: 'uuid-string', content: `TODO ${LINK} first` },
        { uuid: 'uuid-dollar', content: `LATER ${LINK} second\nmore detail` },
        { uuid: 'uuid-object', content: `NOW ${LINK}` },
      ],
    })
    fake.DB.datascriptQuery.mockResolvedValueOnce([
      ['uuid-string', `TODO ${LINK} first`],
      [{ $uuid$: 'uuid-dollar' }, `LATER ${LINK} second\nmore detail`],
      [{ uuid: 'uuid-object' }, `NOW ${LINK}`],
    ])

    await createTodoSync().syncLinkedTodosForTask(`  ${task.originalName}  `, 'completed')

    // The page name is embedded as an EDN string literal, never passed as a `:in` input
    // (Logseq OG reads string inputs as EDN, so `tasks/(t-1) ...` would be an invalid symbol).
    const [query, ...inputs] = fake.DB.datascriptQuery.mock.calls[0] ?? []
    expect(inputs).toEqual([])
    expect(query).toContain(`[?p :block/name ${JSON.stringify(task.lowerName)}]`)
    expect(fake.inspect.contents('Notes')).toEqual([
      `DONE ${LINK} first`,
      `DONE ${LINK} second\nmore detail`,
      `DONE ${LINK}`,
    ])
  })

  it('skips matching markers, unrelated blocks and unusable rows', async () => {
    fake.DB.datascriptQuery.mockResolvedValueOnce([
      ['matching', `DOING ${LINK}`],
      ['other-task', 'TODO [[Tasks/(T-2) Beta]]'],
      ['ambiguous', `TODO ${LINK} [[Tasks/(T-2) Beta]]`],
      ['no-marker', `see ${LINK}`],
      ['no-content', null],
      [{ unexpected: true }, `TODO ${LINK}`],
    ])
    const todoSync = createTodoSync()

    await todoSync.syncLinkedTodosForTask(task.originalName, 'started')

    expect(fake.Editor.updateBlock).not.toHaveBeenCalled()
    expect(todoSync.isSuppressed(`block:matching`)).toBe(false)
    expect(todoSync.isSuppressed(`page:${task.lowerName}`)).toBe(false)
  })

  it('suppresses the block and page before writing', async () => {
    fake.DB.datascriptQuery.mockResolvedValueOnce([[{ $uuid$: 'linked' }, `TODO ${LINK}`]])
    const todoSync = createTodoSync()
    const suppressedAtWrite: boolean[] = []
    fake.Editor.updateBlock.mockImplementationOnce(async () => {
      suppressedAtWrite.push(
        todoSync.isSuppressed('block:linked'),
        todoSync.isSuppressed(`page:${task.lowerName}`)
      )
    })

    await todoSync.syncLinkedTodosForTask(task.originalName, 'started')

    expect(fake.Editor.updateBlock).toHaveBeenCalledWith('linked', `DOING ${LINK}`)
    expect(suppressedAtWrite).toEqual([true, true])
  })

  it('does nothing when linked TODO sync is disabled', async () => {
    const todoSync = createTodoSync({ enableLinkedTodoSync: false })

    await todoSync.syncLinkedTodosForTask(task.originalName, 'completed')

    expect(fake.DB.datascriptQuery).not.toHaveBeenCalled()
    expect(fake.Editor.updateBlock).not.toHaveBeenCalled()
  })

  it('resolves and warns when the query fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const failure = new Error('db unavailable')
    fake.DB.datascriptQuery.mockRejectedValueOnce(failure)

    await expect(
      createTodoSync().syncLinkedTodosForTask(task.originalName, 'completed')
    ).resolves.toBeUndefined()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('syncLinkedTodosForTask'), failure)
  })
})

describe('TodoSyncManager.handleDbChangedBlocks', () => {
  const block = (content: string, uuid = 'linked') => ({ uuid, content }) as BlockEntity
  const updateSpy = () => vi.fn<UpdateTaskStatusFn>(async () => {})

  it('updates the task status when a linked TODO changes category', async () => {
    const todoSync = createTodoSync()
    const update = updateSpy()

    await todoSync.handleDbChangedBlocks([block(`DONE ${LINK}`)], update)

    expect(update).toHaveBeenCalledTimes(1)
    expect(update).toHaveBeenCalledWith(task.originalName, 'Complete', { syncTodos: false })
    expect(todoSync.isSuppressed('block:linked')).toBe(true)
    expect(todoSync.isSuppressed(`page:${task.lowerName}`)).toBe(true)
  })

  it('keeps a custom status when the marker is in the same category', async () => {
    const update = updateSpy()

    await createTodoSync({}, 'In Review').handleDbChangedBlocks([block(`DOING ${LINK}`)], update)

    expect(update).not.toHaveBeenCalled()
  })

  it.each(['block:linked', `page:${task.lowerName}`])(
    'ignores changes while %s is suppressed, then resumes after the TTL',
    async (key) => {
      vi.useFakeTimers()
      const todoSync = createTodoSync()
      const update = updateSpy()
      todoSync.suppress(key)

      await todoSync.handleDbChangedBlocks([block(`DONE ${LINK}`)], update)
      expect(update).not.toHaveBeenCalled()

      vi.advanceTimersByTime(1501)
      await todoSync.handleDbChangedBlocks([block(`DONE ${LINK}`)], update)
      expect(update).toHaveBeenCalledTimes(1)
    }
  )

  it('keeps a Backlog task in Backlog while its block shows TODO, and still follows other markers', async () => {
    const update = updateSpy()
    await createTodoSync({}, 'Backlog').handleDbChangedBlocks([block(`TODO ${LINK}`)], update)
    expect(update).not.toHaveBeenCalled()

    await createTodoSync({}, 'Backlog').handleDbChangedBlocks([block(`DOING ${LINK}`)], update)
    expect(update).toHaveBeenLastCalledWith(task.originalName, 'In Progress', { syncTodos: false })

    await createTodoSync({}, 'Complete').handleDbChangedBlocks([block(`TODO ${LINK}`)], update)
    expect(update).toHaveBeenLastCalledWith(task.originalName, 'TODO', { syncTodos: false })
  })

  it('ignores non-linked blocks and unknown tasks', async () => {
    const update = updateSpy()

    await createTodoSync().handleDbChangedBlocks(
      [
        block('DONE plain todo', 'plain'),
        block(`mentions ${LINK}`, 'no-marker'),
        block(`DONE ${LINK} [[Tasks/(T-2) Beta]]`, 'two-links'),
        block('DONE [[Tasks/(T-99) Missing]]', 'unknown-task'),
        block(`DONE ${LINK}`, ''),
        { uuid: 'no-content' } as BlockEntity,
      ],
      update
    )

    expect(update).not.toHaveBeenCalled()
  })

  it('does nothing when linked TODO sync is disabled', async () => {
    const update = updateSpy()

    await createTodoSync({ enableLinkedTodoSync: false }).handleDbChangedBlocks(
      [block(`DONE ${LINK}`)],
      update
    )

    expect(update).not.toHaveBeenCalled()
  })
})

describe('TodoSyncManager.syncLinkedTodosForTask with brackets in the title', () => {
  it('finds linked TODOs that Logseq indexes under a cut-short name', async () => {
    const bracketed = createTaskRecord({ numericId: 2, title: 'Fix [v2]', status: 'TODO' })
    fake.addPage({ name: 'Journal', blocks: [{ content: `TODO [[${bracketed.originalName}]]`, uuid: 'todo' }] })
    fake.DB.datascriptQuery.mockImplementation(async (query: string) =>
      query.includes('"tasks/(t-2) fix [v2"') ? [['todo', `TODO [[${bracketed.originalName}]]`]] : []
    )
    const sync = new TodoSyncManager(
      createMockStore({ tasks: [bracketed], settings: { enableLinkedTodoSync: true } })
    )
    await sync.syncLinkedTodosForTask(bracketed.originalName, 'completed')
    expect(fake.inspect.contents('Journal')).toEqual([`DONE [[${bracketed.originalName}]]`])
  })
})
