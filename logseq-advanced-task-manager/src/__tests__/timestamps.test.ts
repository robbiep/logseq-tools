// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseBlock1Meta } from '../model/latmBlock1'
import { EntityMutations } from '../data/mutations'
import { TaskManagerStore } from '../data/store'
import { TodoSyncManager } from '../data/todoSync'
import {
  compareTimestampsWithNullsLast,
  formatShortTimestampDisplay,
  formatTimestamp,
  parseTimestamp,
} from '../model/dates'
import { parseProjectProperties, parseTaskProperties } from '../model/properties'
import { sortProjects, sortTasks } from '../model/query'
import { normalizeProjectSortBy, normalizeTaskSortBy } from '../model/views'
import type { ProjectRecord, TaskRecord } from '../model/types'
import { DEFAULT_SETTINGS } from '../model/workflows'
import { renderGroupedList } from '../ui/groupedList'
import { closeAllPopovers } from '../ui/popoverManager'
import { renderProjectHeader, type ProjectViewState } from '../ui/projectHeader'
import { renderSortOptionsSection } from '../ui/sortUi'
import { renderTaskHeader, type TaskViewState } from '../ui/taskHeader'
import { createMockUiContext } from './helpers/factories'

function makeTask(
  id: number,
  title: string,
  extra: Partial<TaskRecord> = {}
): TaskRecord {
  const originalName = `Tasks/(T-${id}) ${title}`
  return {
    entityType: 'task',
    order: null,
    uuid: `uuid-t-${id}`,
    originalName,
    lowerName: originalName.toLowerCase(),
    ticketId: `T-${id}`,
    numericId: id,
    title,
    status: 'TODO',
    project: null,
    priority: null,
    scheduled: null,
    due: null,
    parentTask: null,
    labels: [],
    createdAt: null,
    editedAt: null,
    rawBlock1Content: 'status:: TODO',
    hasPropertiesBlock: true,
    statusHistory: [],
    propsExpanded: false,
    tasksExpanded: false,
    customProperties: {},
    ...extra,
  }
}

function makeProject(
  id: number,
  title: string,
  extra: Partial<ProjectRecord> = {}
): ProjectRecord {
  const originalName = `Projects/(P-${id}) ${title}`
  return {
    entityType: 'project',
    uuid: `uuid-p-${id}`,
    originalName,
    lowerName: originalName.toLowerCase(),
    ticketId: `P-${id}`,
    numericId: id,
    title,
    status: 'Active',
    priority: null,
    startDate: null,
    targetDate: null,
    labels: [],
    createdAt: null,
    editedAt: null,
    order: null,
    rawBlock1Content: 'status:: Active',
    hasPropertiesBlock: true,
    statusHistory: [],
    propsExpanded: false,
    tasksExpanded: false,
    customProperties: {},
    ...extra,
  }
}

describe('Created and Edited timestamps', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    delete (globalThis as { logseq?: unknown }).logseq
    document.body.innerHTML = ''
  })

  describe('model date/timestamp helpers', () => {
    it('formats plaintext timestamps without [[...]] links across preferredDateFormat patterns', () => {
      const dt = new Date(2026, 10, 27, 18, 24, 9)
      expect(formatTimestamp(dt, 'MMM do, yyyy')).toBe('Nov 27th, 2026 18:24')
      expect(formatTimestamp(dt, 'yyyy-MM-dd')).toBe('2026-11-27 18:24')
      expect(formatTimestamp(dt, 'dd/MM/yyyy')).toBe('27/11/2026 18:24')
      expect(formatTimestamp(dt, 'MMM do, yyyy')).not.toContain('[[')
      expect(formatTimestamp(dt, 'MMM do, yyyy')).not.toContain(']]')
    })

    it('parses 24h, 12h AM/PM, ISO, and date-only timestamps', () => {
      const d1 = parseTimestamp('Nov 27th, 2026 18:24')
      expect(d1?.getFullYear()).toBe(2026)
      expect(d1?.getMonth()).toBe(10)
      expect(d1?.getDate()).toBe(27)
      expect(d1?.getHours()).toBe(18)
      expect(d1?.getMinutes()).toBe(24)

      const d2 = parseTimestamp('2026-11-27 04:05 PM')
      expect(d2?.getHours()).toBe(16)
      expect(d2?.getMinutes()).toBe(5)

      const d3 = parseTimestamp('2026-11-27T09:15:30')
      expect(d3?.getHours()).toBe(9)
      expect(d3?.getMinutes()).toBe(15)
      expect(d3?.getSeconds()).toBe(30)

      expect(parseTimestamp('not a timestamp')).toBeNull()
    })

    it('compares timestamps chronologically with nulls always last and formats short displays', () => {
      const now = new Date(2026, 10, 27, 18, 30)
      expect(formatShortTimestampDisplay('Nov 27th, 2026 09:05', now)).toBe('Today 09:05')
      expect(formatShortTimestampDisplay('Nov 26th, 2026 14:15', now)).toBe('Yesterday 14:15')
      expect(formatShortTimestampDisplay('Nov 20th, 2026 08:00', now)).toBe('Nov 20, 08:00')
      expect(formatShortTimestampDisplay('Nov 20th, 2025 08:00', now)).toBe('Nov 20, 2025 08:00')

      expect(
        compareTimestampsWithNullsLast('Nov 27th, 2026 09:00', 'Nov 27th, 2026 18:00', 1, now)
      ).toBeLessThan(0)
      expect(
        compareTimestampsWithNullsLast('Nov 27th, 2026 09:00', 'Nov 27th, 2026 18:00', -1, now)
      ).toBeGreaterThan(0)
      expect(compareTimestampsWithNullsLast(null, 'Nov 27th, 2026 18:00', 1, now)).toBe(1)
      expect(compareTimestampsWithNullsLast(null, 'Nov 27th, 2026 18:00', -1, now)).toBe(1)
    })
  })

  describe('Block 1 properties & chronological sorting', () => {
    it('parses created:: and edited:: for tasks and projects', () => {
      const taskFields = parseTaskProperties(
        'status:: TODO\ncreated:: Nov 27th, 2026 09:00\nedited:: Nov 27th, 2026 10:30'
      )
      expect(taskFields.createdAt).toBe('Nov 27th, 2026 09:00')
      expect(taskFields.editedAt).toBe('Nov 27th, 2026 10:30')

      const projFields = parseProjectProperties(
        'status:: Active\ncreated:: 2026-11-25 08:15\nedited:: 2026-11-26 17:45'
      )
      expect(projFields.createdAt).toBe('2026-11-25 08:15')
      expect(projFields.editedAt).toBe('2026-11-26 17:45')
    })

    it('sorts tasks and projects chronologically by created and edited with nulls last and numericId tie-break', () => {
      const t1 = makeTask(1, 'Later same day', {
        createdAt: 'Nov 27th, 2026 16:00',
        editedAt: 'Nov 27th, 2026 16:00',
      })
      const t2 = makeTask(2, 'Earlier month', {
        createdAt: 'Feb 1st, 2026 23:00',
        editedAt: 'Nov 27th, 2026 18:00',
      })
      const t3 = makeTask(3, 'Same created tie', {
        createdAt: 'Nov 27th, 2026 16:00',
        editedAt: 'Nov 27th, 2026 17:00',
      })
      const t4 = makeTask(4, 'Missing timestamp', {
        createdAt: null,
        editedAt: null,
      })

      expect(
        sortTasks([t1, t2, t3, t4], DEFAULT_SETTINGS, { sortBy: 'created', sortDir: 'asc' }).map(
          (t) => t.ticketId
        )
      ).toEqual(['T-2', 'T-1', 'T-3', 'T-4'])

      expect(
        sortTasks([t1, t2, t3, t4], DEFAULT_SETTINGS, { sortBy: 'edited', sortDir: 'desc' }).map(
          (t) => t.ticketId
        )
      ).toEqual(['T-2', 'T-3', 'T-1', 'T-4'])

      const p1 = makeProject(1, 'Proj A', {
        createdAt: 'Nov 20th, 2026 12:00',
        editedAt: 'Nov 27th, 2026 09:00',
      })
      const p2 = makeProject(2, 'Proj B', {
        createdAt: 'Nov 10th, 2026 12:00',
        editedAt: 'Nov 27th, 2026 15:00',
      })
      const p3 = makeProject(3, 'Proj None')

      expect(
        sortProjects([p1, p2, p3], DEFAULT_SETTINGS, { sortBy: 'created', sortDir: 'asc' }).map(
          (p) => p.ticketId
        )
      ).toEqual(['P-2', 'P-1', 'P-3'])
      expect(
        sortProjects([p1, p2, p3], DEFAULT_SETTINGS, { sortBy: 'edited', sortDir: 'desc' }).map(
          (p) => p.ticketId
        )
      ).toEqual(['P-2', 'P-1', 'P-3'])
    })
  })

  describe('Status Changed timestamp parsing & sorting', () => {
    it('parses status-changed:: for tasks and projects', () => {
      expect(
        parseTaskProperties('status:: TODO\nstatus-changed:: 2026-11-27 10:30').statusChangedAt
      ).toBe('2026-11-27 10:30')
      expect(
        parseProjectProperties('status:: Active\nstatus-changed:: 2026-11-26 17:45').statusChangedAt
      ).toBe('2026-11-26 17:45')
      expect(parseTaskProperties('status:: TODO').statusChangedAt).toBeNull()
    })

    it('sorts tasks and projects by statusChanged with nulls last and numericId tie-break', () => {
      const t1 = makeTask(1, 'A', { statusChangedAt: '2026-11-27 16:00' })
      const t2 = makeTask(2, 'B', { statusChangedAt: '2026-11-20 08:00' })
      const t3 = makeTask(3, 'C', { statusChangedAt: '2026-11-27 16:00' })
      const t4 = makeTask(4, 'D')
      expect(
        sortTasks([t1, t2, t3, t4], DEFAULT_SETTINGS, { sortBy: 'statusChanged', sortDir: 'asc' }).map(
          (t) => t.ticketId
        )
      ).toEqual(['T-2', 'T-1', 'T-3', 'T-4'])
      expect(
        sortTasks([t1, t2, t3, t4], DEFAULT_SETTINGS, { sortBy: 'statusChanged', sortDir: 'desc' }).map(
          (t) => t.ticketId
        )
      ).toEqual(['T-1', 'T-3', 'T-2', 'T-4'])

      const p1 = makeProject(1, 'P A', { statusChangedAt: '2026-11-27 09:00' })
      const p2 = makeProject(2, 'P B', { statusChangedAt: '2026-11-27 15:00' })
      const p3 = makeProject(3, 'P None')
      expect(
        sortProjects([p1, p2, p3], DEFAULT_SETTINGS, { sortBy: 'statusChanged', sortDir: 'desc' }).map(
          (p) => p.ticketId
        )
      ).toEqual(['P-2', 'P-1', 'P-3'])
    })

    it('normalizes persisted statusChanged sort keys', () => {
      expect(normalizeTaskSortBy('statusChanged')).toBe('statusChanged')
      expect(normalizeProjectSortBy('statusChanged')).toBe('statusChanged')
    })
  })

  describe('EntityMutations filesystem-style timestamp lifecycle', () => {
    let store: TaskManagerStore
    let todoSync: TodoSyncManager
    let mutations: EntityMutations
    let pages: Map<string, { uuid: string; originalName: string; name: string }>
    let pageBlocks: Map<string, Array<{ uuid: string; content: string }>>
    /** Total `Editor.updateBlock` calls so far (each one is a Logseq undo entry). */
    const updateBlockCalls = () =>
      ((globalThis as unknown as { logseq: { Editor: { updateBlock: { mock: { calls: unknown[] } } } } })
        .logseq.Editor.updateBlock.mock.calls.length)

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date(2026, 10, 27, 9, 0))

      store = new TaskManagerStore()
      store.dateFormat = 'yyyy-MM-dd'
      store.hasHydratedGraph = true
      store.updateSettings({ ...DEFAULT_SETTINGS })
      todoSync = new TodoSyncManager(store)
      mutations = new EntityMutations(store, todoSync)

      pages = new Map()
      pageBlocks = new Map()
      let blockSeq = 1

      ;(globalThis as { logseq?: unknown }).logseq = {
        DB: {
          datascriptQuery: vi.fn(async () => []),
        },
        Editor: {
          getAllPages: vi.fn(async () => Array.from(pages.values())),
          getPage: vi.fn(async (nameOrUuid: string) => {
            const lower = nameOrUuid.trim().toLowerCase()
            for (const p of pages.values()) {
              if (p.name === lower || p.uuid === nameOrUuid) return p
            }
            return null
          }),
          createPage: vi.fn(async (name: string) => {
            const lower = name.trim().toLowerCase()
            const uuid = `page-${pages.size + 1}`
            const page = { uuid, originalName: name, name: lower }
            pages.set(lower, page)
            pageBlocks.set(lower, [{ uuid: `blk-${blockSeq++}`, content: '' }])
            return page
          }),
          getPageBlocksTree: vi.fn(async (pageId: string) => {
            const lower = pageId.trim().toLowerCase()
            if (pageBlocks.has(lower)) return pageBlocks.get(lower)!
            for (const p of pages.values()) {
              if (p.uuid === pageId) return pageBlocks.get(p.name) ?? []
            }
            return []
          }),
          updateBlock: vi.fn(async (uuid: string, content: string) => {
            for (const blocks of pageBlocks.values()) {
              const blk = blocks.find((b) => b.uuid === uuid)
              if (blk) blk.content = content
            }
          }),
          prependBlockInPage: vi.fn(async (pageId: string, content: string) => {
            const lower = pageId.trim().toLowerCase()
            const targetKey = pageBlocks.has(lower)
              ? lower
              : Array.from(pages.values()).find((p) => p.uuid === pageId)?.name
            if (!targetKey) return
            const list = pageBlocks.get(targetKey) ?? []
            list.unshift({ uuid: `blk-${blockSeq++}`, content })
            pageBlocks.set(targetKey, list)
          }),
          appendBlockInPage: vi.fn(async (pageId: string, content: string) => {
            const lower = pageId.trim().toLowerCase()
            const targetKey = pageBlocks.has(lower)
              ? lower
              : Array.from(pages.values()).find((p) => p.uuid === pageId)?.name
            if (!targetKey) return
            const list = pageBlocks.get(targetKey) ?? []
            const block = { uuid: `blk-${blockSeq++}`, content }
            list.push(block)
            pageBlocks.set(targetKey, list)
            return block
          }),
          removeBlock: vi.fn(async (uuid: string) => {
            for (const [key, blocks] of pageBlocks) {
              pageBlocks.set(key, blocks.filter((b) => b.uuid !== uuid))
            }
          }),
          renamePage: vi.fn(async (oldName: string, newName: string) => {
            const oldLower = oldName.trim().toLowerCase()
            const newLower = newName.trim().toLowerCase()
            const page = pages.get(oldLower)
            const blocks = pageBlocks.get(oldLower)
            if (page) {
              pages.delete(oldLower)
              page.originalName = newName
              page.name = newLower
              pages.set(newLower, page)
            }
            if (blocks) {
              pageBlocks.delete(oldLower)
              pageBlocks.set(newLower, blocks)
            }
          }),
          getCurrentPage: vi.fn(async () => null),
        },
        App: {
          replaceState: vi.fn(),
        },
      }
    })

    it('stamps both created and edited on createTask and createProject, bumps edited only on real changes, and ignores no-ops', async () => {
      const { task } = await mutations.createTask({ title: 'First Task' })
      expect(task.createdAt).toBe('2026-11-27 09:00')
      expect(task.editedAt).toBe('2026-11-27 09:00')
      expect(task.rawBlock1Content).toContain('created:: 2026-11-27 09:00')
      expect(task.rawBlock1Content).toContain('edited:: 2026-11-27 09:00')

      const { project } = await mutations.createProject({ title: 'Alpha Project' })
      expect(project.createdAt).toBe('2026-11-27 09:00')
      expect(project.editedAt).toBe('2026-11-27 09:00')

      // Advance clock; no-op update must NOT bump edited
      vi.setSystemTime(new Date(2026, 10, 27, 10, 15))
      await mutations.updateTaskFields(task.originalName, { status: task.status })
      expect(store.getTask(task.originalName)?.editedAt).toBe('2026-11-27 09:00')

      await mutations.updateProjectFields(project.originalName, { status: project.status })
      expect(store.getProject(project.originalName)?.editedAt).toBe('2026-11-27 09:00')

      // Real field change bumps edited while keeping created intact
      await mutations.updateTaskFields(task.originalName, { priority: 'High' })
      const updatedTask = store.getTask(task.originalName)!
      expect(updatedTask.createdAt).toBe('2026-11-27 09:00')
      expect(updatedTask.editedAt).toBe('2026-11-27 10:15')

      await mutations.updateProjectFields(project.originalName, { priority: 'Urgent' })
      const updatedProj = store.getProject(project.originalName)!
      expect(updatedProj.createdAt).toBe('2026-11-27 09:00')
      expect(updatedProj.editedAt).toBe('2026-11-27 10:15')
    })

    it('updates edited on renameEntity without bumping child tasks during link repair or status migrations', async () => {
      const { project } = await mutations.createProject({ title: 'Core' })
      const { task } = await mutations.createTask({
        title: 'Child Task',
        project: project.originalName,
      })

      vi.setSystemTime(new Date(2026, 10, 27, 11, 30))
      const renameRes = await mutations.renameEntity(project.originalName, 'Core V2')
      expect(renameRes.renamed).toBe(true)

      const renamedProj = store.getProject(renameRes.newPageName)!
      expect(renamedProj.createdAt).toBe('2026-11-27 09:00')
      expect(renamedProj.editedAt).toBe('2026-11-27 11:30')

      // Child task's project:: link was repaired, but its editedAt stays at 09:00
      const childAfter = store.getTask(task.originalName)!
      expect(childAfter.project).toBe(renameRes.newPageName)
      expect(childAfter.editedAt).toBe('2026-11-27 09:00')
      expect(mutations.isEditedTouchSuppressed(task.originalName)).toBe(true)

      // Status migration in Settings must not bump editedAt either
      vi.setSystemTime(new Date(2026, 10, 27, 12, 0))
      const statusMap = new Map([[task.status.toLowerCase(), 'In Progress']])
      const migRes = await mutations.applyStatusMigrations('task', statusMap)
      expect(migRes.updatedCount).toBe(1)
      expect(store.getTask(task.originalName)?.status).toBe('In Progress')
      expect(store.getTask(task.originalName)?.editedAt).toBe('2026-11-27 09:00')
    })

    it('judges suppression at the given change time, keeping expired entries for backlogs', async () => {
      vi.setSystemTime(new Date(2026, 10, 27, 9, 0, 0))
      mutations.suppressEditedTouch('Tasks/(T-9) Backlog', 2000)
      const writeAt = Date.now()

      // Processed 5s later: a change received inside the window is still our own write...
      vi.setSystemTime(new Date(2026, 10, 27, 9, 0, 5))
      expect(mutations.isEditedTouchSuppressed('Tasks/(T-9) Backlog', writeAt + 100)).toBe(true)
      // ...one received after it is a user edit, as is "now".
      expect(mutations.isEditedTouchSuppressed('Tasks/(T-9) Backlog', writeAt + 3000)).toBe(false)
      expect(mutations.isEditedTouchSuppressed('Tasks/(T-9) Backlog')).toBe(false)
      // The expired entry survived those checks for later backlogged ones.
      expect(mutations.isEditedTouchSuppressed('Tasks/(T-9) Backlog', writeAt)).toBe(true)
    })

    it('respects self-write suppression and same-minute deduplication in touchEditedTimeIfNeeded', async () => {
      const { task } = await mutations.createTask({ title: 'Live Edit Task' })

      // Immediately suppressed after createTask -> returns false
      vi.setSystemTime(new Date(2026, 10, 27, 9, 0, 1))
      expect(await mutations.touchEditedTimeIfNeeded(task.originalName)).toBe(false)

      // Still same minute even after TTL expires -> returns false
      vi.setSystemTime(new Date(2026, 10, 27, 9, 0, 30))
      expect(await mutations.touchEditedTimeIfNeeded(task.originalName)).toBe(false)

      // Next minute -> bumps editedAt
      vi.setSystemTime(new Date(2026, 10, 27, 9, 5))
      expect(await mutations.touchEditedTimeIfNeeded(task.originalName)).toBe(true)
      expect(store.getTask(task.originalName)?.editedAt).toBe('2026-11-27 09:05')
      expect(store.getTask(task.originalName)?.createdAt).toBe('2026-11-27 09:00')
    })

    it('never wipes Block 1 when a DB change arrives while Logseq reads it as blank or missing (app reload)', async () => {
      const { task } = await mutations.createTask({ title: 'Reload Task', priority: 'High' })
      const blocks = pageBlocks.get(task.lowerName)!
      const block1 = blocks[0].content
      const page = pages.get(task.lowerName)! as { properties?: Record<string, unknown> }
      vi.setSystemTime(new Date(2026, 10, 27, 9, 30))

      // Logseq OG re-parsing the file after Cmd+R: Block 1 briefly reads as blank.
      blocks[0].content = ''
      expect(await mutations.touchEditedTimeIfNeeded(task.originalName)).toBe(false)
      expect(blocks[0].content).toBe('')
      // ...or the page tree briefly reads as empty: nothing may be prepended either.
      pageBlocks.set(task.lowerName, [])
      expect(await mutations.touchEditedTimeIfNeeded(task.originalName)).toBe(false)
      expect(pageBlocks.get(task.lowerName)).toEqual([])
      expect(store.getTask(task.originalName)?.editedAt).toBe('2026-11-27 09:00')

      // A user edit during that window refuses to write while the page still has properties.
      page.properties = { status: task.status, priority: 'High' }
      await expect(
        mutations.updateTaskFields(task.originalName, { priority: 'Low' })
      ).rejects.toThrow(/could not be read/)
      expect(pageBlocks.get(task.lowerName)).toEqual([])
      pageBlocks.set(task.lowerName, blocks)
      await expect(
        mutations.updateTaskFields(task.originalName, { priority: 'Low' })
      ).rejects.toThrow(/could not be read/)
      expect(blocks[0].content).toBe('')

      // Once the re-parse lands (and the refused edits' self-write suppression has expired),
      // stamping patches Block 1 and keeps every property.
      blocks[0].content = block1
      vi.setSystemTime(new Date(2026, 10, 27, 9, 35))
      expect(await mutations.touchEditedTimeIfNeeded(task.originalName)).toBe(true)
      expect(blocks[0].content).toBe(block1.replace('edited:: 2026-11-27 09:00', 'edited:: 2026-11-27 09:35'))
      expect(blocks[0].content).toContain('priority:: High')
    })

    it('a body (Block 2+) edit stamps edited:: on Tasks and Projects but never status-changed::', async () => {
      const { task } = await mutations.createTask({ title: 'Body Task' })
      const { project } = await mutations.createProject({ title: 'Body Project' })
      const taskBody = pageBlocks.get(task.lowerName)!.slice(1).map((b) => ({ ...b }))

      // DbChangeProcessor calls this with previousStatus: null once a body edit settles.
      vi.setSystemTime(new Date(2026, 10, 27, 11, 20))
      expect(await mutations.touchEditedTimeIfNeeded(task.originalName, { previousStatus: null })).toBe(true)
      expect(await mutations.touchEditedTimeIfNeeded(project.originalName, { previousStatus: null })).toBe(true)

      const t = store.getTask(task.originalName)!
      expect(t.editedAt).toBe('2026-11-27 11:20')
      expect(t.statusChangedAt).toBe('2026-11-27 09:00')
      expect(t.rawBlock1Content).toContain('edited:: 2026-11-27 11:20')
      expect(t.rawBlock1Content).toContain('status-changed:: 2026-11-27 09:00')
      const p = store.getProject(project.originalName)!
      expect(p.editedAt).toBe('2026-11-27 11:20')
      expect(p.statusChangedAt).toBe('2026-11-27 09:00')
      // Only Block 1 is patched; the body blocks the user edited are left alone.
      expect(pageBlocks.get(task.lowerName)!.slice(1)).toEqual(taskBody)
    })

    it('U-7: blank body edits keep edited::; meaningful additions, changes and removals stamp it', async () => {
      const { task } = await mutations.createTask({ title: 'Blank Edit Task' })
      const blocks = pageBlocks.get(task.lowerName)!
      // Outside the createTask own-write and unconfirmed-write windows.
      vi.setSystemTime(new Date(2026, 10, 27, 9, 10))
      await store.primeContentBaseline(task.originalName)
      const block1 = blocks[0].content

      // DbChangeProcessor refreshes the page, then calls touchEditedTimeIfNeeded.
      const settle = async () => {
        await store.refreshPages([task.originalName])
        return mutations.touchEditedTimeIfNeeded(task.originalName, { previousStatus: null })
      }

      // An empty newline / empty block: no stamp, Block 1 untouched.
      blocks.push({ uuid: 'blank-1', content: '' })
      expect(await settle()).toBe(false)
      blocks.push({ uuid: 'blank-2', content: '   \n' })
      expect(await settle()).toBe(false)
      expect(blocks[0].content).toBe(block1)
      expect(store.getTask(task.originalName)?.editedAt).toBe('2026-11-27 09:00')

      // Typing real content stamps.
      blocks.find((b) => b.uuid === 'blank-1')!.content = 'Meeting notes'
      expect(await settle()).toBe(true)
      expect(store.getTask(task.originalName)?.editedAt).toBe('2026-11-27 09:10')

      // A later blank edit keeps that stamp.
      vi.setSystemTime(new Date(2026, 10, 27, 9, 20))
      blocks.push({ uuid: 'blank-3', content: '' })
      expect(await settle()).toBe(false)
      expect(store.getTask(task.originalName)?.editedAt).toBe('2026-11-27 09:10')

      // Modifying and removing meaningful content stamp.
      blocks.find((b) => b.uuid === 'blank-1')!.content = 'Meeting notes, revised'
      expect(await settle()).toBe(true)
      expect(store.getTask(task.originalName)?.editedAt).toBe('2026-11-27 09:20')
      vi.setSystemTime(new Date(2026, 10, 27, 9, 30))
      pageBlocks.set(task.lowerName, blocks.filter((b) => b.uuid !== 'blank-1'))
      expect(await settle()).toBe(true)
      expect(store.getTask(task.originalName)?.editedAt).toBe('2026-11-27 09:30')
    })

    it('U-7: a page with no known content baseline is stamped (meaningful edits are never missed)', async () => {
      const { task } = await mutations.createTask({ title: 'Unknown Baseline' })
      vi.setSystemTime(new Date(2026, 10, 27, 9, 10))
      pageBlocks.get(task.lowerName)!.push({ uuid: 'blank-x', content: '' })
      await store.refreshPages([task.originalName])
      expect(store.hasMeaningfulContentChange(task.originalName)).toBe(true)
      expect(await mutations.touchEditedTimeIfNeeded(task.originalName)).toBe(true)
      // The stamp becomes the baseline: the next blank edit is skipped.
      vi.setSystemTime(new Date(2026, 10, 27, 9, 20))
      pageBlocks.get(task.lowerName)!.push({ uuid: 'blank-y', content: '' })
      await store.refreshPages([task.originalName])
      expect(await mutations.touchEditedTimeIfNeeded(task.originalName)).toBe(false)
      expect(store.getTask(task.originalName)?.editedAt).toBe('2026-11-27 09:10')
    })

    it('stores the rank in Block 1\'s latm comment with one write, never stamping edited:: or status-changed::', async () => {
      const { task } = await mutations.createTask({ title: 'Sort Immutable' })
      const block1Before = store.getTask(task.originalName)!.rawBlock1Content!
      const propsBefore = block1Before.split('\n').slice(0, -1).join('\n')
      vi.setSystemTime(new Date(2026, 10, 27, 14, 0))
      const updatesBefore = updateBlockCalls()

      await mutations.updateTaskOrders([{ ticketId: task.ticketId, order: 'a0V' }])
      const ranked = store.getTask(task.originalName)!
      expect(ranked.order).toBe('a0V')
      expect(ranked.editedAt).toBe('2026-11-27 09:00')
      expect(ranked.statusChangedAt).toBe('2026-11-27 09:00')
      // One Block 1 write (one Logseq undo entry); properties unchanged, rank in the comment.
      expect(updateBlockCalls() - updatesBefore).toBe(1)
      const blocks = pageBlocks.get(task.lowerName)!
      expect(blocks).toHaveLength(2)
      expect(blocks[0].content).toBe(ranked.rawBlock1Content)
      expect(blocks[0].content.startsWith(propsBefore + '\n<!-- latm: ')).toBe(true)
      expect(parseBlock1Meta(blocks[0].content)).toMatchObject({ order: 'a0V' })
      // The echoed DB change is our own write: DbChangeProcessor must not stamp edited::.
      expect(await mutations.touchEditedTimeIfNeeded(task.originalName)).toBe(false)

      await mutations.updateTaskOrders([{ ticketId: task.ticketId, order: 'a1' }])
      expect(parseBlock1Meta(pageBlocks.get(task.lowerName)![0].content).order).toBe('a1')

      // Clearing the rank keeps the history and still leaves the timestamps alone.
      await mutations.updateTaskOrders([{ ticketId: task.ticketId, order: null }])
      const cleared = store.getTask(task.originalName)!
      expect(cleared.order).toBeNull()
      expect(cleared.rawBlock1Content).toBe(block1Before)
      expect(cleared.editedAt).toBe('2026-11-27 09:00')
      expect(cleared.statusHistory).toHaveLength(1)
    })
    it('F1.4: stores a project rank in Block 1\'s latm comment with one write, no timestamp stamps', async () => {
      const { project } = await mutations.createProject({ title: 'Sort Project' })
      expect(project.order).toBeNull()
      const block1Before = store.getProject(project.originalName)!.rawBlock1Content!
      vi.setSystemTime(new Date(2026, 10, 27, 14, 0))
      const updatesBefore = updateBlockCalls()

      await mutations.updateProjectOrders([{ ticketId: project.ticketId, order: 'a0V' }])
      const ranked = store.getProject(project.originalName)!
      expect(ranked.order).toBe('a0V')
      expect(ranked.editedAt).toBe('2026-11-27 09:00')
      expect(ranked.statusChangedAt).toBe('2026-11-27 09:00')
      expect(updateBlockCalls() - updatesBefore).toBe(1)
      const block1 = pageBlocks.get(project.lowerName)![0].content
      expect(block1).toBe(ranked.rawBlock1Content)
      expect(parseBlock1Meta(block1)).toMatchObject({ order: 'a0V' })
      expect(await mutations.touchEditedTimeIfNeeded(project.originalName)).toBe(false)

      await mutations.updateProjectOrders([{ ticketId: project.ticketId, order: null }])
      expect(store.getProject(project.originalName)!.rawBlock1Content).toBe(block1Before)
    })

    it('stamps status-changed on create and only on real status changes', async () => {
      const { task } = await mutations.createTask({ title: 'Status Task' })
      expect(task.statusChangedAt).toBe('2026-11-27 09:00')
      expect(task.rawBlock1Content).toContain('status-changed:: 2026-11-27 09:00')
      const { project } = await mutations.createProject({ title: 'Status Project' })
      expect(project.statusChangedAt).toBe('2026-11-27 09:00')

      // Non-status field change bumps edited but not status-changed
      vi.setSystemTime(new Date(2026, 10, 27, 10, 0))
      await mutations.updateTaskFields(task.originalName, { priority: 'High' })
      expect(store.getTask(task.originalName)?.editedAt).toBe('2026-11-27 10:00')
      expect(store.getTask(task.originalName)?.statusChangedAt).toBe('2026-11-27 09:00')

      // No-op status update does not stamp
      await mutations.updateTaskFields(task.originalName, { status: task.status })
      expect(store.getTask(task.originalName)?.statusChangedAt).toBe('2026-11-27 09:00')

      // Real status change stamps both
      vi.setSystemTime(new Date(2026, 10, 27, 11, 0))
      await mutations.updateTaskFields(task.originalName, { status: 'In Progress' }, { syncTodos: false })
      const t = store.getTask(task.originalName)!
      expect(t.statusChangedAt).toBe('2026-11-27 11:00')
      expect(t.editedAt).toBe('2026-11-27 11:00')
      expect(t.rawBlock1Content).toContain('status-changed:: 2026-11-27 11:00')

      // touchEdited: false still stamps status-changed with the current time
      vi.setSystemTime(new Date(2026, 10, 27, 11, 30))
      await mutations.updateTaskFields(
        task.originalName,
        { status: 'Done' },
        { syncTodos: false, touchEdited: false }
      )
      expect(store.getTask(task.originalName)?.statusChangedAt).toBe('2026-11-27 11:30')
      expect(store.getTask(task.originalName)?.editedAt).toBe('2026-11-27 11:00')

      vi.setSystemTime(new Date(2026, 10, 27, 12, 0))
      await mutations.updateProjectFields(project.originalName, { status: 'Completed' })
      expect(store.getProject(project.originalName)?.statusChangedAt).toBe('2026-11-27 12:00')

      // Every transition is recorded in history; non-status edits and no-ops are not
      expect(store.getTask(task.originalName)!.statusHistory).toEqual([
        { at: '2026-11-27 09:00', from: null, to: task.status },
        { at: '2026-11-27 11:00', from: task.status, to: 'In Progress' },
        { at: '2026-11-27 11:30', from: 'In Progress', to: 'Done' },
      ])
      expect(store.getProject(project.originalName)!.statusHistory).toEqual([
        { at: '2026-11-27 09:00', from: null, to: project.status },
        { at: '2026-11-27 12:00', from: project.status, to: 'Completed' },
      ])

      // Persisted in each entity's own Block 1 `latm` comment (B2.6): no separate history
      // block, never on [[Tasks]].
      const taskBlocks = pageBlocks.get(task.lowerName)!
      expect(parseBlock1Meta(taskBlocks[0].content).history).toEqual(
        store.getTask(task.originalName)!.statusHistory
      )
      expect(parseBlock1Meta(pageBlocks.get(project.lowerName)![0].content).history).toEqual(
        store.getProject(project.originalName)!.statusHistory
      )
      expect(pages.has('tasks')).toBe(false)
    })

    it('notifies entity listeners once per status change, with its history, in ONE Block 1 write', async () => {
      const { task } = await mutations.createTask({ title: 'Notify Once' })
      const onEntities = vi.fn()
      store.subscribe(onEntities)
      const version = store.version

      vi.setSystemTime(new Date(2026, 10, 27, 10, 0))
      const updatesBefore = updateBlockCalls()
      await mutations.updateTaskFields(task.originalName, { status: 'In Progress' }, { syncTodos: false })

      // One Block 1 write (one Logseq undo entry) carries status, timestamps and history.
      expect(updateBlockCalls() - updatesBefore).toBe(1)
      // One Hub re-render (store.subscribe); the history arrives with the record itself.
      expect(onEntities).toHaveBeenCalledTimes(1)
      expect(store.version).toBe(version + 1)
      expect(store.getTask(task.originalName)!.statusHistory.at(-1)).toMatchObject({ to: 'In Progress' })

      // Non-status edits never add history; labels never write [[Tasks]] (no color persisted).
      await mutations.updateTaskFields(task.originalName, { priority: 'High', labels: ['NewLabel'] })
      expect(onEntities).toHaveBeenCalledTimes(2)
      expect(updateBlockCalls() - updatesBefore).toBe(2)
      expect(store.getTask(task.originalName)!.statusHistory).toHaveLength(2)
      expect(store.settings.labelColors.NewLabel).toBeUndefined()
      expect(pages.has('tasks')).toBe(false)
    })

    it('does not stamp status-changed during Settings status migrations', async () => {
      const { task } = await mutations.createTask({ title: 'Migrated' })
      vi.setSystemTime(new Date(2026, 10, 27, 12, 0))
      const statusMap = new Map([[task.status.toLowerCase(), 'Renamed Status']])
      await mutations.applyStatusMigrations('task', statusMap)
      expect(store.getTask(task.originalName)?.status).toBe('Renamed Status')
      expect(store.getTask(task.originalName)?.statusChangedAt).toBe('2026-11-27 09:00')
      // A status rename is not a transition: history keeps only the creation entry
      expect(store.getTask(task.originalName)!.statusHistory).toHaveLength(1)
    })

    it('stamps status-changed and records history from touchEditedTimeIfNeeded only for real manual status edits', async () => {
      const { task } = await mutations.createTask({ title: 'Manual Edit' })

      vi.setSystemTime(new Date(2026, 10, 27, 9, 5))
      expect(await mutations.touchEditedTimeIfNeeded(task.originalName)).toBe(true)
      expect(store.getTask(task.originalName)?.statusChangedAt).toBe('2026-11-27 09:00')

      // previousStatus equal to the current status is not a transition
      vi.setSystemTime(new Date(2026, 10, 27, 9, 6))
      await mutations.touchEditedTimeIfNeeded(task.originalName, { previousStatus: task.status })
      expect(store.getTask(task.originalName)?.statusChangedAt).toBe('2026-11-27 09:00')

      // Same minute as edited, but a status change still needs stamping
      vi.setSystemTime(new Date(2026, 10, 27, 9, 6, 30))
      expect(
        await mutations.touchEditedTimeIfNeeded(task.originalName, { previousStatus: 'Backlog' })
      ).toBe(true)
      const t = store.getTask(task.originalName)!
      expect(t.statusChangedAt).toBe('2026-11-27 09:06')
      expect(t.rawBlock1Content).toContain('status-changed:: 2026-11-27 09:06')
      expect(store.getTask(task.originalName)!.statusHistory).toEqual([
        { at: '2026-11-27 09:00', from: null, to: task.status },
        { at: '2026-11-27 09:06', from: 'Backlog', to: task.status },
      ])
    })
  })

  describe('UI rendering for timestamps and sort options', () => {
    /** Opens a header's (i) Page Info popover (RED-1) and returns it. */
    const openPageInfo = (container: HTMLElement): HTMLElement => {
      ;(container.querySelector('[data-latm-page-info-btn]') as HTMLButtonElement).click()
      return document.querySelector('[data-latm-mount="page-info-popover"]') as HTMLElement
    }
    const infoValue = (pop: HTMLElement, key: string) =>
      pop.querySelector(`[data-latm-page-info="${key}"] .latm-page-info-value`)

    it('shows Created Time and Edited Time in Sort options and renders read-only timestamps in headers and sorted rows', () => {
      const sortSec = renderSortOptionsSection(document, {
        sortBy: 'edited',
        sortDir: 'desc',
        onSelectSortBy: vi.fn(),
        onSelectSortDir: vi.fn(),
        onRemoveSort: vi.fn(),
      })
      const sortLabels = Array.from(sortSec.querySelectorAll('.latm-sort-item')).map((b) =>
        b.textContent?.trim()
      )
      expect(sortLabels).toContain('Created Time')
      expect(sortLabels).toContain('Edited Time')

      const project = makeProject(1, 'UI Project', {
        tasksExpanded: true,
        createdAt: 'Nov 25th, 2026 09:00',
        editedAt: 'Nov 27th, 2026 18:00',
      })
      const task = makeTask(1, 'UI Task', {
        project: project.originalName,
        createdAt: 'Nov 26th, 2026 10:00',
        editedAt: 'Nov 27th, 2026 18:15',
      })

      const store = new TaskManagerStore()
      store.updateSettings({ ...DEFAULT_SETTINGS })
      store.updateGraphState(
        {
          viewSorts: {
            [`project:${project.ticketId}`]: {
              sortBy: 'edited',
              sortDir: 'desc',
            },
          },
        },
        { persist: false }
      )
      store.upsertLocalEntity(project, false)
      store.upsertLocalEntity(task, false)

      const ctx = createMockUiContext({ store })

      const taskContainer = document.createElement('div')
      const taskUiState: TaskViewState = {
        expandedSubtasks: new Set(),
      }
      renderTaskHeader(taskContainer, ctx, task, taskUiState)
      // RED-1: timestamps live only in the (i) Page Info popover, never inline in the header.
      expect(taskContainer.querySelector('.latm-timestamps-row')).toBeNull()
      let info = openPageInfo(taskContainer)
      expect(infoValue(info, 'created')?.getAttribute('title')).toBe('Created: Nov 26th, 2026 10:00')
      expect(infoValue(info, 'created')?.textContent).toBe(
        formatShortTimestampDisplay('Nov 26th, 2026 10:00', undefined, store.dateFormat)
      )
      expect(infoValue(info, 'edited')?.getAttribute('title')).toBe('Edited: Nov 27th, 2026 18:15')
      // Never stamped: a muted dash, no tooltip.
      expect(infoValue(info, 'status-changed')?.textContent).toBe('—')
      expect(infoValue(info, 'status-changed')?.hasAttribute('title')).toBe(false)
      closeAllPopovers()

      const projContainer = document.createElement('div')
      const projUiState: ProjectViewState = {
        search: '',
        groupBy: 'none',
        sortBy: 'edited',
        sortDir: 'desc',
        showCompleted: true,
        collapsedGroups: new Set(),
        expandedSubtasks: new Set(),
      }
      renderProjectHeader(projContainer, ctx, project, projUiState)
      expect(projContainer.querySelector('.latm-timestamps-row')).toBeNull()
      info = openPageInfo(projContainer)
      expect(infoValue(info, 'created')?.getAttribute('title')).toBe('Created: Nov 25th, 2026 09:00')
      expect(infoValue(info, 'edited')?.getAttribute('title')).toBe('Edited: Nov 27th, 2026 18:00')
      closeAllPopovers()
      expect(projContainer.querySelector('[data-latm-row-timestamp="edited"]')).not.toBeNull()

      const listContainer = document.createElement('div')
      renderGroupedList(listContainer, ctx, {
        groupBy: 'none',
        tasks: [task],
        projects: [project],
        showCompleted: true,
        activeSortBy: 'created',
        collapsedGroups: new Set(),
        expandedSubtasks: new Set(),
      })
      expect(listContainer.querySelector('[data-latm-row-timestamp="created"]')?.getAttribute('title')).toBe(
        'Created: Nov 26th, 2026 10:00'
      )

      expect(sortLabels).toContain('Status Changed Time')

      const statusTask = makeTask(2, 'Status UI Task', {
        statusChangedAt: 'Nov 27th, 2026 08:45',
      })
      const statusHeader = document.createElement('div')
      renderTaskHeader(statusHeader, ctx, statusTask, {
        expandedSubtasks: new Set(),
      })
      expect(infoValue(openPageInfo(statusHeader), 'status-changed')?.getAttribute('title')).toBe(
        'Last changed: Nov 27th, 2026 08:45'
      )
      closeAllPopovers()

      const statusProject = makeProject(2, 'Status UI Project', {
        statusChangedAt: 'Nov 27th, 2026 07:30',
      })
      const statusProjHeader = document.createElement('div')
      renderProjectHeader(statusProjHeader, ctx, statusProject, { ...projUiState })
      expect(infoValue(openPageInfo(statusProjHeader), 'status-changed')?.getAttribute('title')).toBe(
        'Last changed: Nov 27th, 2026 07:30'
      )
      closeAllPopovers()

      const statusList = document.createElement('div')
      renderGroupedList(statusList, ctx, {
        groupBy: 'none',
        tasks: [statusTask],
        projects: [project],
        showCompleted: true,
        activeSortBy: 'statusChanged',
        collapsedGroups: new Set(),
        expandedSubtasks: new Set(),
      })
      expect(
        statusList.querySelector('[data-latm-row-timestamp="statusChanged"]')?.getAttribute('title')
      ).toBe('Status changed: Nov 27th, 2026 08:45')
    })
  })
})
