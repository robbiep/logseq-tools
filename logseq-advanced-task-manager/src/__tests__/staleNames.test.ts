/** DT-2: stale page names must never turn into duplicate entities or recreated pages. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EntityMutations } from '../data/mutations'
import { type EntityPageMove, TaskManagerStore } from '../data/store'
import { TodoSyncManager } from '../data/todoSync'
import {
  answerEmptinessQueries,
  createFakeLogseq,
  installFakeLogseq,
  type FakeLogseq,
} from './helpers/logseqFake'

const PROJECT = 'Projects/(P-1) Core'
const RENAMED = 'Projects/(P-1) Core V2'
const OTHER = 'Projects/(P-2) Other'
const PARENT = 'Tasks/(T-1) Parent'
const PARENT_RENAMED = 'Tasks/(T-1) Parent V2'
const SUB = 'Tasks/(T-2) Sub'

const settle = () => new Promise((r) => setTimeout(r, 10))

function page(name: string, props: Record<string, string>) {
  const content = Object.entries(props)
    .map(([k, v]) => `${k}:: ${v}`)
    .join('\n')
  return { name, properties: props, blocks: [content] }
}

/** Holds the next `updateBlock` until released, so a rename or delete can land meanwhile. */
function holdNextWrite(fake: FakeLogseq): () => void {
  const real = fake.Editor.updateBlock.getMockImplementation()!
  let release!: () => void
  const held = new Promise<void>((resolve) => (release = resolve))
  fake.Editor.updateBlock.mockImplementationOnce(async (...args: Parameters<typeof real>) => {
    await held
    return real(...args)
  })
  return release
}

describe('stale page names (DT-2)', () => {
  let restore: (() => void) | null = null

  afterEach(async () => {
    await settle()
    restore?.()
    restore = null
    vi.restoreAllMocks()
  })

  async function setup() {
    const fake = createFakeLogseq({
      pages: [
        page(PROJECT, { status: 'Active' }),
        page(OTHER, { status: 'Active' }),
        page(PARENT, { status: 'Todo', project: `[[${PROJECT}]]` }),
        page(SUB, {
          status: 'Todo',
          project: `[[${PROJECT}]]`,
          'parent-task': `[[${PARENT}]]`,
          owner: 'Ada',
        }),
      ],
    })
    restore = installFakeLogseq(fake)
    answerEmptinessQueries(fake)
    const store = new TaskManagerStore()
    await store.hydrate()
    const mutations = new EntityMutations(store, new TodoSyncManager(store))
    const namesOf = (ticketId: string) =>
      store.getEntitiesByTicketId(ticketId).map((e) => e.originalName)
    return { fake, store, mutations, namesOf }
  }

  describe('rename made outside the plugin', () => {
    it('replaces the old record, with no conflict, and stays that way after a reload', async () => {
      const { fake, store, namesOf } = await setup()
      const uuid = store.getProject(OTHER)!.uuid
      await fake.Editor.renamePage(OTHER, 'Projects/(P-2) Moved')

      await store.refreshPages(['Projects/(P-2) Moved'])

      expect(namesOf('P-2')).toEqual(['Projects/(P-2) Moved'])
      expect(store.getEntityByUuid(uuid)?.originalName).toBe('Projects/(P-2) Moved')
      expect(store.getDuplicateTicketConflicts()).toEqual([])
      await store.hydrate()
      expect(namesOf('P-2')).toEqual(['Projects/(P-2) Moved'])
    })

    it('repairs the links to the renamed page', async () => {
      const { fake, store, mutations } = await setup()
      const repairs: Promise<void>[] = []
      store.setPageMovedListener((move) =>
        repairs.push(mutations.repairReferencesAfterPageMove(move))
      )
      await fake.Editor.renamePage(PROJECT, RENAMED)

      await store.refreshPages([RENAMED])
      await Promise.all(repairs)

      expect(repairs).toHaveLength(1)
      for (const name of [PARENT, SUB]) {
        expect(store.getTask(name)?.project).toBe(RENAMED)
        expect(fake.inspect.contents(name)[0]).toContain(`project:: [[${RENAMED}]]`)
      }
    })

    it('does not repair links again for a rename the plugin is making itself', async () => {
      const { store, mutations } = await setup()
      const repair = vi.spyOn(mutations, 'repairReferencesAfterRename')
      const repairs: Promise<void>[] = []
      store.setPageMovedListener((move) =>
        repairs.push(mutations.repairReferencesAfterPageMove(move))
      )
      // As `resolveByReassigningNewId` does: outside the rename lock, repairing links itself.
      await mutations.renamePagePreservingRoute(PROJECT, RENAMED)

      await store.refreshPages([RENAMED])
      await Promise.all(repairs)

      expect(repairs).toHaveLength(1)
      expect(repair).not.toHaveBeenCalled()
    })

    it('matches undo/redo pages ignoring case', async () => {
      const { fake, store } = await setup()
      const moves: EntityPageMove[] = []
      store.setPageMovedListener((move) => moves.push(move))
      await fake.Editor.renamePage(PROJECT, RENAMED)

      await store.refreshPages([RENAMED], { fromHistory: new Set([RENAMED.toLowerCase()]) })

      expect(moves).toEqual([])
    })

    it('does not report a rename read from an undo/redo', async () => {
      const { fake, store, namesOf } = await setup()
      const moves: EntityPageMove[] = []
      store.setPageMovedListener((move) => moves.push(move))
      await fake.Editor.renamePage(PROJECT, RENAMED)

      await store.refreshPages([RENAMED], { fromHistory: new Set([RENAMED]) })

      expect(moves).toEqual([])
      expect(namesOf('P-1')).toEqual([RENAMED])
    })

    it('keeps the old record while Logseq still answers to the old name', async () => {
      const { fake, store, namesOf } = await setup()
      const moves: EntityPageMove[] = []
      store.setPageMovedListener((move) => moves.push(move))
      await fake.Editor.renamePage(OTHER, 'Projects/(P-2) Moved')
      const moved = await fake.Editor.getPage('Projects/(P-2) Moved')
      const realGetPage = fake.Editor.getPage.getMockImplementation()!
      fake.Editor.getPage.mockImplementation(async (name: Parameters<typeof realGetPage>[0]) =>
        name === OTHER ? moved : realGetPage(name)
      )

      await store.refreshPages(['Projects/(P-2) Moved'])

      expect(moves).toEqual([])
      expect(namesOf('P-2')).toContain(OTHER)
    })
  })

  describe('uuid index recovery (M-17) and move listener order (M-08)', () => {
    it('evicts the old record on a later refresh once Logseq stops answering to the old name', async () => {
      const { fake, store, namesOf } = await setup()
      const moves: EntityPageMove[] = []
      store.setPageMovedListener((move) => moves.push(move))
      await fake.Editor.renamePage(OTHER, 'Projects/(P-2) Moved')
      const moved = await fake.Editor.getPage('Projects/(P-2) Moved')
      const realGetPage = fake.Editor.getPage.getMockImplementation()!
      fake.Editor.getPage.mockImplementation(async (name: Parameters<typeof realGetPage>[0]) =>
        name === OTHER ? moved : realGetPage(name)
      )
      await store.refreshPages(['Projects/(P-2) Moved'])
      expect(namesOf('P-2')).toContain(OTHER)

      // Logseq catches up: the old name no longer resolves to the page.
      fake.Editor.getPage.mockImplementation(realGetPage)
      await store.refreshPages(['Projects/(P-2) Moved'])

      expect(namesOf('P-2')).toEqual(['Projects/(P-2) Moved'])
      expect(moves.map((m) => [m.from, m.to])).toEqual([[OTHER, 'Projects/(P-2) Moved']])
    })

    it('runs the page-moved listener only once the moved record is cached under its new name', async () => {
      const { fake, store } = await setup()
      const seen: Array<string | null> = []
      store.setPageMovedListener((move) => {
        seen.push(store.getEntityByPageName(move.to)?.originalName ?? null)
      })
      await fake.Editor.renamePage(OTHER, 'Projects/(P-2) Moved')

      await store.refreshPages(['Projects/(P-2) Moved'])

      expect(seen).toEqual(['Projects/(P-2) Moved'])
    })

    it('keeps getEntityByUuid on the surviving record when one of two same-uuid records is removed', async () => {
      const { store } = await setup()
      const other = store.getProject(OTHER)!
      const twin = {
        ...other,
        originalName: 'Projects/(P-2) Twin',
        lowerName: 'projects/(p-2) twin',
        title: 'Twin',
      }
      store.upsertLocalEntity(twin, false)
      expect(store.getEntityByUuid(other.uuid)?.originalName).toBe('Projects/(P-2) Twin')

      store.removeLocalEntity('Projects/(P-2) Twin', false)

      expect(store.getEntityByUuid(other.uuid)?.originalName).toBe(OTHER)
    })
  })

  describe('write finishing after a rename', () => {
    it.each([
      ['updateProjectFields', (m: EntityMutations) => m.updateProjectFields(PROJECT, { priority: 'High' })],
      ['touchEditedTimeIfNeeded', (m: EntityMutations) => m.touchEditedTimeIfNeeded(PROJECT)],
      ['applyStatusMigrations', (m: EntityMutations) => m.applyStatusMigrations('project', new Map([['active', 'Paused']]))],
    ])('%s keeps only the new name', async (_label, edit) => {
      const { fake, mutations, namesOf } = await setup()
      const release = holdNextWrite(fake)
      const pending = edit(mutations)
      await settle()
      // `renameEntity`'s trailing `edited::` Block 1 write serializes behind `pending`, while its
      // `renamePage` + `renameLocalEntity` already move the page and store record before `release()`.
      const renaming = mutations.renameEntity(PROJECT, 'Core V2')
      await settle()
      expect(namesOf('P-1')).toEqual([RENAMED])

      release()
      await Promise.all([pending, renaming])

      expect(namesOf('P-1')).toEqual([RENAMED])
    })

    it.each([
      ['updateTaskFields', (m: EntityMutations) => m.updateTaskFields(SUB, { priority: 'High' })],
      ['applyStatusMigrations', (m: EntityMutations) => m.applyStatusMigrations('task', new Map([['todo', 'Backlog']]))],
      ['renameCustomPropertyKeys', (m: EntityMutations) => m.renameCustomPropertyKeys([{ from: 'owner', to: 'lead', appliesTo: 'task' }])],
    ])('%s on a task keeps only the new name', async (_label, edit) => {
      const { fake, mutations, namesOf } = await setup()
      // Migrations write T-1 first: hold the write that reaches T-2.
      if (_label === 'applyStatusMigrations') await mutations.updateTaskFields(PARENT, { status: 'Done' })
      const release = holdNextWrite(fake)
      const pending = edit(mutations)
      await settle()
      const renaming = mutations.renameEntity(SUB, 'Sub V2')
      await settle()
      expect(namesOf('T-2')).toEqual(['Tasks/(T-2) Sub V2'])

      release()
      await Promise.all([pending, renaming])

      expect(namesOf('T-2')).toEqual(['Tasks/(T-2) Sub V2'])
    })

    it('still cascades a project change to subtasks of the renamed task', async () => {
      const { fake, store, mutations, namesOf } = await setup()
      const release = holdNextWrite(fake)
      const pending = mutations.updateTaskFields(PARENT, { project: OTHER })
      await settle()
      const renaming = mutations.renameEntity(PARENT, 'Parent V2')
      await settle()
      expect(namesOf('T-1')).toEqual([PARENT_RENAMED])

      release()
      await Promise.all([pending, renaming])

      expect(namesOf('T-1')).toEqual([PARENT_RENAMED])
      expect(store.getTask(SUB)?.project).toBe(OTHER)
    })

    it('emits a full store change when renaming a parent task repairs subtask references', async () => {
      const { store, mutations } = await setup()
      const seenKinds: string[] = []
      store.subscribe(() => seenKinds.push(store.lastChange.kind))

      await mutations.renameEntity(PARENT, 'Parent V2')

      expect(store.getTask(SUB)?.parentTask).toBe(PARENT_RENAMED)
      expect(store.lastChange.kind).toBe('full')
      expect(seenKinds.at(-1)).toBe('full')
    })

    it('keeps another edit that landed while it was in flight', async () => {
      const { fake, store, mutations } = await setup()
      const release = holdNextWrite(fake)
      const pending = mutations.updateTaskFields(SUB, { priority: 'High' })
      await settle()
      store.upsertLocalEntity({ ...store.getTask(SUB)!, due: '[[Dec 9th, 2026]]' })

      release()
      await pending

      expect(store.getTask(SUB)).toMatchObject({ priority: 'High', due: '[[Dec 9th, 2026]]' })
    })

    it('does not bring back an entity removed meanwhile', async () => {
      const { fake, store, mutations } = await setup()
      const release = holdNextWrite(fake)
      const pending = mutations.updateProjectFields(OTHER, { priority: 'High' })
      await settle()
      store.removeLocalEntity(OTHER)

      release()
      await pending

      expect(store.getProject(OTHER)).toBeNull()
    })
  })

  describe('stale refs from open modals and pickers', () => {
    it('writes the current page name when creating a task', async () => {
      const { fake, mutations } = await setup()
      await mutations.renameEntity(PROJECT, 'Core V2')
      await mutations.renameEntity(PARENT, 'Parent V2')

      const { task } = await mutations.createTask({
        title: 'New',
        project: PROJECT,
        parentTask: `[[${PARENT}]]`,
      })

      expect(task).toMatchObject({ project: RENAMED, parentTask: PARENT_RENAMED })
      const block1 = fake.inspect.contents(task.originalName)[0]
      expect(block1).toContain(`project:: [[${RENAMED}]]`)
      expect(block1).toContain(`parent-task:: [[${PARENT_RENAMED}]]`)
    })

    it('writes the current page name when updating a task', async () => {
      const { fake, store, mutations } = await setup()
      await mutations.updateTaskFields(SUB, { project: null, parentTask: null })
      await mutations.renameEntity(PROJECT, 'Core V2')
      await mutations.renameEntity(PARENT, 'Parent V2')

      await mutations.updateTaskFields(SUB, { project: PROJECT, parentTask: PARENT })

      expect(store.getTask(SUB)).toMatchObject({ project: RENAMED, parentTask: PARENT_RENAMED })
      expect(fake.inspect.contents(SUB)[0]).toContain(`project:: [[${RENAMED}]]`)
    })

    it('writes a stale ref unchanged when its ticket ID is ambiguous', async () => {
      const { fake, store, mutations, namesOf } = await setup()
      await mutations.renameEntity(PROJECT, 'Core V2')
      await fake.Editor.createPage('Projects/(P-1) Twin', { status: 'Active' })
      await store.refreshPages(['Projects/(P-1) Twin'])
      expect(namesOf('P-1')).toHaveLength(2)

      await mutations.updateTaskFields(SUB, { project: PROJECT })

      expect(store.getTask(SUB)?.project).toBe(PROJECT)
      expect(fake.inspect.contents(SUB)[0]).toContain(`project:: [[${PROJECT}]]`)
    })

    it('resolves a stale Task/Project name for navigation, and leaves other names alone', async () => {
      const { store, mutations } = await setup()
      await mutations.renameEntity(PROJECT, 'Core V2')

      expect(store.resolveEntityPageName(PROJECT)).toBe(RENAMED)
      expect(store.resolveEntityPageName(PROJECT, 'task')).toBe(PROJECT)
      expect(store.resolveEntityPageName(OTHER)).toBe(OTHER)
      expect(store.resolveEntityPageName('Projects/(P-9) Nowhere')).toBe('Projects/(P-9) Nowhere')
      expect(store.resolveEntityPageName('Dec 9th, 2026')).toBe('Dec 9th, 2026')
    })

    it('still refuses a cycle given through a stale name', async () => {
      const { mutations } = await setup()
      await mutations.renameEntity(SUB, 'Sub V2')
      await expect(mutations.updateTaskFields(PARENT, { parentTask: SUB })).rejects.toThrow(
        /own parent/
      )
    })
  })
})
