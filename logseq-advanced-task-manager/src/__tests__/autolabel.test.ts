// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EntityMutations } from '../data/mutations'
import { promoteBlockToTask } from '../data/promote'
import { TaskManagerStore } from '../data/store'
import { TodoSyncManager } from '../data/todoSync'
import { extractTitleLabel } from '../model/autolabel'
import { buildMergedSettings, DEFAULT_SETTINGS } from '../model/workflows'
import { closeActiveSettingsDrawer, openSettingsDrawer } from '../ui/settingsDrawer'
import { createMockUiContext } from './helpers/factories'
import { createFakeLogseq, installFakeLogseq } from './helpers/logseqFake'

/** Autolabeling (T-21290): a new task's first title word becomes its label. */

const LABELS = new Set(['Bug', 'UX', 'front-end', 'type:bug', 'Final Step'])

describe('extractTitleLabel', () => {
  it.each([
    ['BUG - Feature X', 'Bug', 'Feature X'],
    ['bug: Feature X', 'Bug', 'Feature X'],
    ['bug:Feature X', 'Bug', 'Feature X'],
    ['Bug Feature X', 'Bug', 'Feature X'],
    ['  Bug –  Feature X ', 'Bug', 'Feature X'],
    ['Bug -Feature X', 'Bug', 'Feature X'],
    ['Bug | Feature X', 'Bug', 'Feature X'],
    ['Bug: - Feature X', 'Bug', 'Feature X'],
    ['Front-End - Feature X', 'front-end', 'Feature X'],
    ['type:BUG - Feature X', 'type:bug', 'Feature X'],
    ['Bug UX Feature', 'Bug', 'UX Feature'],
    // Punctuation that belongs to the next word stays.
    ['Bug --force is ignored', 'Bug', '--force is ignored'],
    ['Bug .env is missing', 'Bug', '.env is missing'],
    ['Bug [[Page]] is broken', 'Bug', '[[Page]] is broken'],
  ])('splits %j', (title, label, rest) => {
    expect(extractTitleLabel(title, LABELS)).toEqual({ label, title: rest })
  })

  it.each(['Bugfix X', 'Bug-fix X', 'Feature Bug', 'Final Step X', '[[Bug]] X', 'Bug', 'Bug -', 'Bug: ', ''])(
    'leaves %j alone',
    (title) => {
      expect(extractTitleLabel(title, LABELS)).toBeNull()
    }
  )

  it('prefers the label spelled exactly as typed', () => {
    const both = new Set(['Bug', 'BUG'])
    expect(extractTitleLabel('BUG X', both)?.label).toBe('BUG')
    expect(extractTitleLabel('bug X', both)?.label).toBe('Bug')
  })
})

describe('autolabeling on task creation', () => {
  let restore: (() => void) | null = null
  afterEach(async () => {
    await new Promise((r) => setTimeout(r, 10))
    restore?.()
    restore = null
    vi.restoreAllMocks()
  })

  async function setup(settings: Record<string, unknown> = {}) {
    const fake = createFakeLogseq({
      pages: [
        {
          name: 'Tasks/(T-1) Old',
          uuid: 'page-old',
          properties: { status: 'TODO', labels: 'Bug' },
          blocks: ['status:: TODO\nlabels:: Bug'],
        },
        { name: 'Journal', uuid: 'page-journal', blocks: ['TODO BUG - Promoted'] },
      ],
    })
    restore = installFakeLogseq(fake)
    const store = new TaskManagerStore()
    store.updateSettings(settings)
    await store.hydrate()
    return { fake, store, mutations: new EntityMutations(store, new TodoSyncManager(store)) }
  }

  it('is on by default: strips the title and writes the existing label', async () => {
    const { fake, store, mutations } = await setup()
    const { task, titleChanged } = await mutations.createTask({ title: 'BUG - Feature X' })
    expect(task).toMatchObject({ originalName: 'Tasks/(T-2) Feature X', labels: ['Bug'] })
    expect(titleChanged).toBe(false)
    expect(fake.inspect.contents(task.originalName)[0]).toContain('labels:: Bug')
    expect([...store.allLabels]).toEqual(['Bug'])
  })

  it('keeps the labels already set, without adding one twice', async () => {
    const { mutations } = await setup()
    expect((await mutations.createTask({ title: 'bug X', labels: ['UX'] })).task.labels).toEqual(['UX', 'Bug'])
    expect((await mutations.createTask({ title: 'bug Y', labels: ['Bug', 'UX'] })).task.labels).toEqual(['Bug', 'UX'])
  })

  it('keeps titles that do not start with a label, or are only a label', async () => {
    const { mutations } = await setup()
    for (const title of ['Bugfix X', 'Bug']) {
      expect((await mutations.createTask({ title })).task).toMatchObject({ title, labels: [] })
    }
  })

  it('does nothing when the setting is off', async () => {
    const { mutations } = await setup({ autolabelNewTasks: false })
    expect((await mutations.createTask({ title: 'BUG - X' })).task).toMatchObject({ title: 'BUG - X', labels: [] })
  })

  it('applies to promoted blocks, whose link gets the new title', async () => {
    const { fake, store, mutations } = await setup()
    const block = fake.inspect.blocks('Journal')[0]
    await promoteBlockToTask(
      block.uuid,
      {
        title: 'BUG - Promoted',
        status: 'TODO',
        project: null,
        priority: null,
        scheduled: null,
        due: null,
        labels: [],
        moveChildren: false,
      },
      mutations,
      store
    )
    expect(fake.inspect.contents('Journal')).toEqual(['[[Tasks/(T-2) Promoted]]'])
    expect(store.getTask('Tasks/(T-2) Promoted')?.labels).toEqual(['Bug'])
  })

  it('never relabels a clone', async () => {
    const { store, mutations } = await setup()
    // The clone title's first word is a label too.
    store.allLabels = new Set(['Bug', 'Clone'])
    const [copy] = await mutations.bulkCloneTasks(['Tasks/(T-1) Old'])
    expect(copy).toMatchObject({ title: 'Clone of Old', labels: ['Bug'] })
  })
})

describe('autolabelNewTasks setting', () => {
  afterEach(() => {
    closeActiveSettingsDrawer()
    document.body.innerHTML = ''
  })

  it('defaults to on and is read from the local settings', () => {
    expect(DEFAULT_SETTINGS.autolabelNewTasks).toBe(true)
    expect(buildMergedSettings({}, null).autolabelNewTasks).toBe(true)
    expect(buildMergedSettings({ autolabelNewTasks: false }, null).autolabelNewTasks).toBe(false)
  })

  it('is saved from the Settings drawer', () => {
    const ctx = createMockUiContext()
    openSettingsDrawer(ctx)
    const label = [...document.querySelectorAll('label')].find((l) => l.textContent?.includes('Autolabel new tasks'))!
    const box = label.querySelector('input')!
    expect(box.checked).toBe(true)
    box.click()
    document.querySelector<HTMLButtonElement>('[data-latm-save-settings]')!.click()
    expect(ctx.store.settings.autolabelNewTasks).toBe(false)
  })
})
