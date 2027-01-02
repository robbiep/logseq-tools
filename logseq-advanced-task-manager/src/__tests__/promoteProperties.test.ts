/**
 * T-21336: promoting a block through the Promote to Task dialog keeps its properties as page
 * properties of the new Task. Runs the real dialog, mutations and store over the fake Logseq.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EntityMutations } from '../data/mutations'
import { TaskManagerStore } from '../data/store'
import { isPropertiesBlock } from '../model/properties'
import { closeActiveModal, openPromoteTaskModal } from '../ui/modals'
import { createMockTodoSync, createMockUiContext } from './helpers/factories'
import { createFakeLogseq, type FakeLogseq, installFakeLogseq } from './helpers/logseqFake'

const PROJECT = 'Projects/(P-1) Alpha'
const PARENT = 'Tasks/(T-1) Parent'

describe('Promote to Task: block properties', () => {
  let fake: FakeLogseq
  let restore: () => void
  let store: TaskManagerStore
  let mutations: EntityMutations

  beforeEach(async () => {
    document.body.innerHTML = ''
    fake = createFakeLogseq({
      pages: [
        { name: PROJECT, blocks: ['status:: Active'] },
        { name: PARENT, blocks: ['status:: TODO'] },
      ],
    })
    restore = installFakeLogseq(fake)
    store = new TaskManagerStore()
    await store.hydrate()
    mutations = new EntityMutations(store, createMockTodoSync({}, store))
  })

  afterEach(() => {
    closeActiveModal()
    restore()
    vi.restoreAllMocks()
  })

  const field = <T extends HTMLElement>(label: string): T => {
    const wrap = Array.from(document.querySelectorAll('.latm-modal label')).find(
      (l) => l.textContent === label
    )?.parentElement
    return wrap!.querySelector<T>('input, select')!
  }

  function open(...lines: string[]): void {
    const rawContent = lines.join('\n')
    fake.addPage({ name: 'Notes', blocks: [{ uuid: 'src', content: rawContent }] })
    openPromoteTaskModal(createMockUiContext({ store, mutations }), { blockUuid: 'src', rawContent })
  }

  /** Confirms the dialog; resolves the new Task page's blocks. */
  async function confirm(): Promise<string[]> {
    Array.from(document.querySelectorAll('button'))
      .find((b) => b.textContent === 'Promote to Task')!
      .click()
    await vi.waitFor(() => expect(fake.inspect.block('src')?.content).toMatch(/^\[\[Tasks\/\(T-2\)/))
    return fake.inspect.contents(fake.inspect.pageNames().find((n) => n.startsWith('Tasks/(T-2)'))!)
  }

  it('pre-fills the dialog and writes every property to Block 1, above the latm comment', async () => {
    open(
      'TODO Ship it',
      'status:: In Review',
      'priority:: High',
      `project:: [[${PROJECT}]]`,
      `parent-task:: [[${PARENT}]]`,
      'due:: [[Dec 6th, 2026]] 14:00',
      'labels:: backend, ux',
      'Client:: [[Acme]]',
      'created:: Jan 1st, 2020 10:00',
      'A note'
    )
    expect(field<HTMLSelectElement>('Status').value).toBe('In Review')
    expect(field<HTMLSelectElement>('Priority').value).toBe('High')
    expect(field<HTMLSelectElement>('Project').value).toBe(PROJECT)
    expect(field<HTMLInputElement>('Due Date').value).toBe('Dec 6th, 2026 14:00')
    expect(field<HTMLInputElement>('Labels').value).toBe('backend, ux')

    const [block1, ...body] = await confirm()
    const lines = block1.split('\n')
    expect(lines).toEqual(
      expect.arrayContaining([
        'Client:: [[Acme]]',
        'status:: In Review',
        'priority:: High',
        `project:: [[${PROJECT}]]`,
        `parent-task:: [[${PARENT}]]`,
        'due:: [[Dec 6th, 2026]] 14:00',
        'labels:: backend, ux',
      ])
    )
    expect(block1).not.toContain('2020')
    expect(lines.filter((l) => l.startsWith('created::'))).toHaveLength(1)
    expect(lines.at(-1)).toMatch(/^<!-- latm: /)
    expect(isPropertiesBlock(block1)).toBe(true)
    expect(body).toEqual(['A note'])

    const task = store.getAllTasks().find((t) => t.ticketId === 'T-2')!
    expect(task.customProperties).toEqual({ client: '[[Acme]]' })
    expect(store.settings.customProperties ?? []).toEqual([])
  })

  it('saves what the dialog holds when a pre-filled field is changed or cleared', async () => {
    open('Ship it', 'status:: In Review', `project:: [[${PROJECT}]]`, 'due:: [[Dec 6th, 2026]]', 'labels:: ux')
    field<HTMLSelectElement>('Status').value = 'In Progress'
    field<HTMLSelectElement>('Project').value = ''
    field<HTMLInputElement>('Due Date').value = ''
    field<HTMLInputElement>('Labels').value = ''

    const [block1] = await confirm()
    expect(block1).toContain('status:: In Progress')
    expect(block1).not.toMatch(/^(project|due|labels)::/m)
  })

  it('promotes without a project or parent task that does not exist', async () => {
    open('Ship it', 'project:: [[Marketing]]', 'parent-task:: [[Tasks/(T-99) Gone]]', 'effort:: 3')
    expect(field<HTMLSelectElement>('Project').value).toBe('')

    const [block1] = await confirm()
    expect(block1).not.toMatch(/^(project|parent-task)::/m)
    expect(block1).toContain('effort:: 3')
  })
})
