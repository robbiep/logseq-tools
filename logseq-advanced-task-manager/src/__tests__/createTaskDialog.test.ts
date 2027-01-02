/**
 * T-21260: the Create Task dialog (`ui/createTaskDialog.ts`): title, the draft Properties table
 * (`ui/taskDraftProperties.ts`), the description outliner (`ui/descriptionEditor.ts`) and what
 * submitting creates. The outline edits themselves are covered by `descriptionOutline`.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { EntityMutations } from '../data/mutations'
import { TaskManagerStore } from '../data/store'
import { TodoSyncManager } from '../data/todoSync'
import { formatJournalDateLink } from '../model/dates'
import type { CustomPropertyDef } from '../model/types'
import { getDefaultStatusName } from '../model/workflows'
import type { UiContext } from '../ui/context'
import { openCreateTaskModal } from '../ui/createTaskDialog'
import { closeActiveModal } from '../ui/modals'
import { closeAllPopovers } from '../ui/popoverManager'
import {
  createMockMutations,
  createMockStore,
  createMockUiContext,
  createProjectRecord,
  createTaskRecord,
} from './helpers/factories'
import { createFakeLogseq, installFakeLogseq } from './helpers/logseqFake'
import { clickValue, pressEnter as pressPickerEnter, type as typeInPicker } from './helpers/optionPicker'

const DEFS: CustomPropertyDef[] = [
  { key: 'phase', label: 'Phase', type: 'select', appliesTo: 'both', options: [{ value: 'Alpha' }, { value: 'Beta' }] },
  { key: 'areas', label: 'Areas', type: 'multi-select', appliesTo: 'task', options: [{ value: 'UI' }, { value: 'API' }] },
  { key: 'budget', label: 'Budget', type: 'number', appliesTo: 'task' },
  { key: 'deadline', label: 'Deadline', type: 'date', appliesTo: 'task' },
  { key: 'billable', label: 'Billable', type: 'checkbox', appliesTo: 'task' },
  { key: 'owner', label: 'Owner', type: 'page-link', appliesTo: 'task' },
  { key: 'spec', label: 'Spec', type: 'link', appliesTo: 'task' },
  { key: 'sponsor', label: 'Sponsor', type: 'text', appliesTo: 'project' },
]

const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel)!
const dialog = () => document.querySelector<HTMLElement>('.latm-modal')
const title = () => q<HTMLInputElement>('[data-latm-create-task-title]')
const rows = () =>
  Array.from(dialog()!.querySelectorAll('[data-latm-prop-row]')).map((r) => r.getAttribute('data-latm-prop-row'))
const value = (key: string) => q(`.latm-modal [data-latm-prop-row="${key}"] .latm-props-value`)
const emptyToggle = () => document.querySelector<HTMLButtonElement>('.latm-modal [data-latm-props-empty-toggle]')
const createBtn = () => q<HTMLButtonElement>('.latm-modal .latm-btn-primary')
const pickerItem = (text: string) =>
  Array.from(document.querySelectorAll<HTMLButtonElement>('.latm-popover-item')).find((el) => el.textContent?.includes(text))!
const key = (el: Element, k: string, init: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init })
  el.dispatchEvent(e)
  return e
}
const esc = () => key(document.body, 'Escape')
const clickBackdrop = () => {
  const backdrop = q('[data-latm-mount="modal"]')
  backdrop.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
  backdrop.dispatchEvent(new MouseEvent('click', { bubbles: true }))
}
const setInput = (el: HTMLInputElement | HTMLTextAreaElement, text: string) => {
  el.value = text
  el.setSelectionRange(text.length, text.length)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}

// Description editor.
const bullets = () => Array.from(document.querySelectorAll<HTMLTextAreaElement>('[data-latm-description-editor] textarea'))
const depths = () =>
  Array.from(document.querySelectorAll<HTMLElement>('[data-latm-desc-bullet]')).map((el) => Number(el.dataset.latmDescDepth))
const active = () => document.activeElement as HTMLTextAreaElement
/** Types `text` into the focused bullet at its caret, then presses `keys`. */
const typeBullet = (text: string, ...keys: Array<string | [string, KeyboardEventInit]>) => {
  if (text) setInput(active(), active().value + text)
  for (const k of keys) {
    if (typeof k === 'string') key(active(), k)
    else key(active(), k[0], k[1])
  }
}

describe('Create Task dialog', () => {
  let ctx: UiContext
  let createTask: Mock<UiContext['mutations']['createTask']>
  const mobile = createProjectRecord({ numericId: 2, title: 'Mobile Redesign' })

  const buildCtx = (extra: Partial<UiContext> = {}) => {
    const store = createMockStore({ projects: [mobile], settings: { customProperties: DEFS } })
    store.allLabels = new Set(['backend', 'frontend'])
    createTask = vi.fn(async (input) => ({ task: createTaskRecord({ numericId: 1, title: input.title }), titleChanged: false }))
    const createProject = vi.fn(async (input: { title: string }) => {
      const project = createProjectRecord({ numericId: 3, title: input.title })
      store.upsertLocalEntity(project)
      return { project, titleChanged: false }
    })
    ctx = createMockUiContext({ store, mutations: createMockMutations({ createTask, createProject }, { store }), ...extra })
  }
  const submit = async () => {
    title().value = 'Thing'
    createBtn().click()
    await vi.waitFor(() => expect(createTask).toHaveBeenCalledTimes(1))
    return createTask.mock.calls[0][0]
  }

  beforeEach(() => {
    document.body.innerHTML = ''
    buildCtx()
  })

  afterEach(() => {
    closeAllPopovers()
    closeActiveModal()
    document.body.innerHTML = ''
  })

  describe('title', () => {
    it('refuses an empty title and keeps the dialog open', () => {
      openCreateTaskModal(ctx)
      title().value = '   '
      key(title(), 'Enter')
      expect(createTask).not.toHaveBeenCalled()
      expect(q('.latm-modal [role="alert"]').textContent).toBe('Please enter a valid task title.')
      expect(document.activeElement).toBe(title())
    })

    it('creates once however often Enter is pressed, then reports it', async () => {
      const onCreated = vi.fn()
      openCreateTaskModal(ctx, { onCreated })
      title().value = 'Ship it'
      key(title(), 'Enter')
      key(title(), 'Enter')
      await vi.waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1))
      expect(createTask).toHaveBeenCalledTimes(1)
      expect(createTask.mock.calls[0][0].title).toBe('Ship it')
      expect(dialog()).toBeNull()
    })

    it('shows a failed create and allows another try', async () => {
      openCreateTaskModal(ctx)
      createTask.mockRejectedValueOnce(new Error('Disk full'))
      title().value = 'Ship it'
      createBtn().click()
      await vi.waitFor(() => expect(q('.latm-modal [role="alert"]').textContent).toBe('Disk full'))
      expect(createBtn().disabled).toBe(false)
    })
  })

  describe('properties', () => {
    it('shows the built-in rows with defaults and hides empty custom properties behind the toggle', () => {
      openCreateTaskModal(ctx)
      expect(rows()).toEqual(['status', 'priority', 'project', 'dates', 'labels', 'parent'])
      expect(value('status').textContent).toBe(getDefaultStatusName('task', ctx.store.settings))
      expect(value('priority').textContent).toBe('Empty')
      expect(emptyToggle()!.textContent).toBe('+ 7 empty')

      emptyToggle()!.click()
      expect(rows().slice(6)).toEqual([
        'cprop:phase', 'cprop:areas', 'cprop:budget', 'cprop:deadline', 'cprop:billable', 'cprop:owner', 'cprop:spec',
      ])
      expect(emptyToggle()!.textContent).toBe('Hide 7 empty')
      // The choice survives an edit.
      value('cprop:billable').click()
      expect(rows()).toHaveLength(13)
      expect(emptyToggle()!.textContent).toBe('Hide 6 empty')
    })

    it('pre-fills defaults, shows pre-filled custom properties and submits them untouched', async () => {
      const defaults = {
        status: 'In Progress',
        priority: 'High' as const,
        project: mobile.originalName,
        parentTask: 'Tasks/(T-9) Parent',
        due: '[[Dec 1st, 2030]]',
        labels: ['backend'],
        extraProperties: { phase: 'Beta', owner: '[[Ada]]', spec: '[Doc](https://example.com)' },
      }
      openCreateTaskModal(ctx, defaults)
      expect(value('status').textContent).toBe('In Progress')
      expect(value('priority').textContent).toBe('High')
      expect(value('project').textContent).toBe('P-2 Mobile Redesign')
      expect(value('labels').textContent).toBe('backend')
      expect(value('parent').textContent).toBe('T-9 Parent')
      expect(value('dates').textContent).toContain('Dec 1')
      expect(rows().slice(6)).toEqual(['cprop:phase', 'cprop:owner', 'cprop:spec'])
      expect(emptyToggle()!.textContent).toBe('+ 4 empty')
      expect(await submit()).toEqual({ title: 'Thing', scheduled: null, bodyBlocks: [], ...defaults })
    })

    describe('parent', () => {
      const release = createTaskRecord({ numericId: 7, title: 'Release', project: mobile.originalName })
      const loose = createTaskRecord({ numericId: 8, title: 'Loose' })
      const pick = (id: string) => {
        value('parent').click()
        q(`[data-latm-parent-task="${id}"]`).click()
      }
      const confirmBtn = () => document.querySelector<HTMLElement>('[data-latm-picker-clear-confirm]')
      beforeEach(() => ctx.store.upsertLocalEntities([release, loose]))

      it('sets the parent and takes its project, without a warning when none was chosen', async () => {
        openCreateTaskModal(ctx)
        value('parent').click()
        expect(document.querySelector('[data-latm-prop-action]')).toBeNull()
        q('[data-latm-parent-task="T-7"]').click()
        expect(confirmBtn()).toBeNull()
        expect(value('parent').textContent).toBe('T-7 Release')
        expect(value('project').textContent).toBe('P-2 Mobile Redesign')
        expect(await submit()).toMatchObject({ parentTask: release.originalName, project: mobile.originalName })
      })

      it('removes a pre-filled parent and keeps the project', async () => {
        openCreateTaskModal(ctx, { parentTask: release.originalName, project: mobile.originalName })
        pick('')
        expect(value('parent').textContent).toBe('Empty')
        expect(await submit()).toMatchObject({ parentTask: null, project: mobile.originalName })
      })

      it('warns before a parent outside the chosen project; Esc cancels only the warning', () => {
        openCreateTaskModal(ctx, { project: mobile.originalName })
        pick('T-8')
        expect(q('[data-latm-picker-clear-confirmation]').textContent).toContain('Parent task not in Project P-2.')
        esc()
        expect(confirmBtn()).toBeNull()
        expect(dialog()).not.toBeNull()
        expect(value('parent').textContent).toBe('Empty')

        closeAllPopovers()
        pick('T-8')
        confirmBtn()!.click()
        expect(value('parent').textContent).toBe('T-8 Loose')
        expect(value('project').textContent).toBe('Empty')
      })
    })

    it('edits every built-in property with the shared pickers, without filter / open-page buttons', async () => {
      openCreateTaskModal(ctx)
      const noActions = () => expect(document.querySelector('[data-latm-prop-action]')).toBeNull()

      value('status').click()
      noActions()
      q('[data-latm-mount="status-popover"] [data-status-name="In Progress"]').click()
      expect(value('status').textContent).toBe('In Progress')

      value('priority').click()
      noActions()
      pickerItem('Urgent').click()
      expect(value('priority').textContent).toBe('Urgent')

      value('project').click()
      noActions()
      pickerItem('Mobile Redesign').click()
      expect(value('project').textContent).toBe('P-2 Mobile Redesign')

      value('labels').click()
      clickValue('backend')
      typeInPicker('urgent-fix')
      pressPickerEnter()
      closeAllPopovers()
      expect(value('labels').textContent).toContain('urgent-fix')

      value('dates').click()
      noActions()
      const today = Array.from(document.querySelectorAll<HTMLButtonElement>('.latm-dp-quick-btn')).find((b) => b.textContent === 'Today')!
      today.click()
      closeAllPopovers()

      expect(await submit()).toMatchObject({
        status: 'In Progress',
        priority: 'Urgent',
        project: mobile.originalName,
        labels: ['backend', 'urgent-fix'],
        scheduled: null,
        due: formatJournalDateLink(new Date(), ctx.store.dateFormat),
      })
    })

    it('creates a project from the project picker and assigns it', async () => {
      openCreateTaskModal(ctx)
      value('project').click()
      setInput(q<HTMLInputElement>('.latm-popover .latm-popover-search'), 'Q1 Roadmap')
      pickerItem('Create "Q1 Roadmap"').click()
      await vi.waitFor(() => expect(value('project').textContent).toBe('P-3 Q1 Roadmap'))
      expect((await submit()).project).toBe('Projects/(P-3) Q1 Roadmap')
    })

    it('leaves a closed dialog alone when a project created from it arrives late', async () => {
      let finish!: () => void
      const project = createProjectRecord({ numericId: 3, title: 'Q1 Roadmap' })
      ctx.mutations.createProject = vi.fn(
        () => new Promise<{ project: typeof project; titleChanged: boolean }>((resolve) => (finish = () => resolve({ project, titleChanged: false })))
      )
      openCreateTaskModal(ctx)
      const props = q('.latm-create-task-props')
      value('project').click()
      setInput(q<HTMLInputElement>('.latm-popover .latm-popover-search'), 'Q1 Roadmap')
      pickerItem('Create "Q1 Roadmap"').click()
      closeActiveModal()
      const table = props.firstElementChild
      finish()
      await vi.waitFor(() => expect(ctx.showToast).toHaveBeenCalled())
      await new Promise((r) => setTimeout(r, 0))
      expect(props.firstElementChild).toBe(table)
    })

    it('edits custom properties and submits only the populated ones as raw values', async () => {
      buildCtx({ searchPages: vi.fn(async (query: string) => (query ? [{ name: query, isNew: true }] : [])) })
      openCreateTaskModal(ctx)
      emptyToggle()!.click()
      const editor = (k: string) => q<HTMLInputElement>(`[data-latm-cprop-input="${k}"]`)

      value('cprop:phase').click()
      typeInPicker('Delta')
      pressPickerEnter()
      expect(value('cprop:phase').textContent).toBe('Delta')
      expect(ctx.store.settings.customProperties[0].options!.map((o) => o.value)).toContain('Delta')

      value('cprop:areas').click()
      clickValue('UI')
      clickValue('API')
      closeAllPopovers()

      value('cprop:budget').click()
      setInput(editor('budget'), 'abc')
      key(editor('budget'), 'Enter')
      expect(q('.latm-popover .latm-rename-error').textContent).toBe('Enter a number.')
      setInput(editor('budget'), '12.5')
      key(editor('budget'), 'Enter')

      // Toggled twice: unchecked is never written.
      value('cprop:billable').click()
      value('cprop:billable').click()

      value('cprop:owner').click()
      setInput(editor('owner'), 'Ada')
      key(editor('owner'), 'Enter')
      expect(value('cprop:owner').textContent).toBe('Ada')
      // A link in the draft edits instead of navigating away from the dialog.
      expect(value('cprop:owner').querySelector('a')).toBeNull()

      expect((await submit()).extraProperties).toEqual({
        phase: 'Delta',
        areas: 'UI, API',
        budget: '12.5',
        owner: '[[Ada]]',
      })
    })

    it('follows a label renamed from its picker', async () => {
      openCreateTaskModal(ctx, { labels: ['backend'] })
      value('labels').click()
      q<HTMLButtonElement>('[data-latm-option-edit="backend"]').click()
      const menu = q('[data-latm-option-edit-menu]')
      menu.querySelector<HTMLInputElement>('[data-latm-option-rename-input]')!.value = 'api'
      menu.querySelector<HTMLButtonElement>('[data-latm-option-rename-save]')!.click()
      expect(value('labels').textContent).toBe('api')
      expect((await submit()).labels).toEqual(['api'])
    })

    it('keeps keyboard focus on a row when the store re-renders the table', () => {
      openCreateTaskModal(ctx)
      value('priority').focus()
      ctx.store.notify()
      expect(document.activeElement).toBe(value('priority'))
    })
  })

  describe('closing', () => {
    it('Escape and backdrop clicks close an open picker before the dialog', async () => {
      openCreateTaskModal(ctx)
      value('labels').click()
      q<HTMLButtonElement>('[data-latm-option-edit="backend"]').click()
      esc()
      expect(document.querySelector('[data-latm-option-edit-menu]')).toBeNull()
      expect(document.querySelector('.latm-option-picker')).not.toBeNull()
      esc()
      expect(document.querySelector('.latm-option-picker')).toBeNull()

      value('project').click()
      await new Promise((r) => setTimeout(r, 0))
      clickBackdrop()
      expect(document.querySelector('.latm-popover')).toBeNull()
      expect(dialog()).not.toBeNull()
      clickBackdrop()
      expect(dialog()).toBeNull()
    })

    it('stays open when a text selection is dragged out onto the backdrop', () => {
      openCreateTaskModal(ctx)
      bullets()[0].dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
      q('[data-latm-mount="modal"]').dispatchEvent(new MouseEvent('click', { bubbles: true }))
      expect(dialog()).not.toBeNull()
    })
  })

  describe('dismissing with content (T-21337)', () => {
    const dismissals: Array<[string, () => void]> = [
      ['Esc', () => void esc()],
      ['a backdrop click', clickBackdrop],
    ]
    const discards: Array<[string, () => void]> = [
      ['Cancel', () => q('.latm-modal-footer .latm-btn:not(.latm-btn-primary)').click()],
      ['×', () => q('.latm-modal [aria-label="Close dialog"]').click()],
      ['closeActiveModal (Cmd+K)', closeActiveModal],
    ]
    const pickPriority = (text: string) => {
      value('priority').click()
      pickerItem(text).click()
    }

    it.each(dismissals)('%s creates the task once and reports it', async (_name, dismiss) => {
      const onCreated = vi.fn()
      openCreateTaskModal(ctx, { labels: ['backend'], onCreated })
      title().value = 'Ship it'
      pickPriority('Urgent')
      setInput(bullets()[0], 'Note')
      dismiss()
      dismiss()
      await vi.waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1))
      expect(createTask).toHaveBeenCalledTimes(1)
      expect(createTask.mock.calls[0][0]).toMatchObject({
        title: 'Ship it',
        priority: 'Urgent',
        labels: ['backend'],
        bodyBlocks: [{ content: 'Note' }],
      })
      expect(ctx.showToast).toHaveBeenCalledWith('Created T-1: Ship it', 'success')
      expect(dialog()).toBeNull()
    })

    it.each(dismissals)('%s only closes a dialog with nothing but defaults', (_name, dismiss) => {
      openCreateTaskModal(ctx, {
        status: 'In Progress',
        project: mobile.originalName,
        labels: ['backend'],
        extraProperties: { phase: 'Beta' },
      })
      title().value = '   '
      dismiss()
      expect(dialog()).toBeNull()
      expect(createTask).not.toHaveBeenCalled()
    })

    it('does not count a property set back to its pre-filled value', () => {
      openCreateTaskModal(ctx, { priority: 'High', labels: ['backend', 'frontend'] })
      pickPriority('Urgent')
      pickPriority('High')
      value('labels').click()
      clickValue('backend')
      clickValue('backend')
      closeAllPopovers()
      emptyToggle()!.click()
      value('cprop:billable').click()
      value('cprop:billable').click()
      esc()
      expect(dialog()).toBeNull()
      expect(createTask).not.toHaveBeenCalled()
    })

    it.each<[string, () => void]>([
      ['a description', () => setInput(bullets()[0], 'Note')],
      ['a built-in property', () => pickPriority('Urgent')],
      ['a custom property', () => {
        emptyToggle()!.click()
        value('cprop:billable').click()
      }],
    ])('names a task with only %s Untitled', async (_name, enter) => {
      openCreateTaskModal(ctx)
      enter()
      esc()
      await vi.waitFor(() => expect(createTask).toHaveBeenCalledTimes(1))
      expect(createTask.mock.calls[0][0].title).toBe('Untitled')
    })

    it.each(discards)('%s discards the content', (_name, discard) => {
      openCreateTaskModal(ctx)
      title().value = 'Ship it'
      setInput(bullets()[0], 'Note')
      discard()
      expect(dialog()).toBeNull()
      expect(createTask).not.toHaveBeenCalled()
    })

    it.each(dismissals)('%s closes an open picker first', async (_name, dismiss) => {
      openCreateTaskModal(ctx)
      title().value = 'Ship it'
      value('project').click()
      // Pickers listen for outside presses from the next task on.
      await new Promise((r) => setTimeout(r, 0))
      dismiss()
      expect(document.querySelector('.latm-popover')).toBeNull()
      expect(dialog()).not.toBeNull()
      expect(createTask).not.toHaveBeenCalled()
      dismiss()
      await vi.waitFor(() => expect(createTask).toHaveBeenCalledTimes(1))
    })

    it('leaves Esc to an IME composition', () => {
      openCreateTaskModal(ctx)
      title().value = 'Ship'
      key(title(), 'Escape', { isComposing: true })
      expect(dialog()).not.toBeNull()
      expect(createTask).not.toHaveBeenCalled()
    })

    it('stays open with its content when creating fails, and can be dismissed again', async () => {
      openCreateTaskModal(ctx)
      createTask.mockRejectedValueOnce(new Error('Disk full'))
      setInput(bullets()[0], 'Note')
      esc()
      await vi.waitFor(() => expect(q('.latm-modal [role="alert"]').textContent).toBe('Disk full'))
      expect(bullets()[0].value).toBe('Note')
      esc()
      await vi.waitFor(() => expect(dialog()).toBeNull())
      expect(createTask).toHaveBeenCalledTimes(2)
    })
  })

  describe('description', () => {
    const open = (extra: Partial<UiContext> = {}) => {
      if (Object.keys(extra).length > 0) buildCtx(extra)
      openCreateTaskModal(ctx)
      bullets()[0].focus()
    }

    it('builds nested bullets with Enter, Tab and Shift+Tab and submits them as blocks', async () => {
      open()
      typeBullet('Goals', 'Enter', 'Tab')
      typeBullet('Fast', 'Enter')
      typeBullet('Safe', 'Enter', ['Tab', { shiftKey: true }])
      typeBullet('Notes')
      expect(bullets().map((b) => b.value)).toEqual(['Goals', 'Fast', 'Safe', 'Notes'])
      expect(depths()).toEqual([0, 1, 1, 0])
      expect((await submit()).bodyBlocks).toEqual([
        { content: 'Goals', children: [{ content: 'Fast' }, { content: 'Safe' }] },
        { content: 'Notes' },
      ])
    })

    it('leaves Shift+Enter to the textarea, and Tab on the first bullet to the browser', () => {
      open()
      expect(key(active(), 'Enter', { shiftKey: true }).defaultPrevented).toBe(false)
      expect(key(active(), 'Tab').defaultPrevented).toBe(false)
      expect(key(active(), 'Tab', { shiftKey: true }).defaultPrevented).toBe(false)
      expect(bullets()).toHaveLength(1)
    })

    it('merges with Backspace and Delete and moves between bullets with the arrows', () => {
      open()
      typeBullet('ab', 'Enter')
      typeBullet('cd')
      key(active(), 'ArrowUp')
      expect(active()).toBe(bullets()[0])
      expect(active().selectionStart).toBe(2)
      key(active(), 'ArrowRight')
      expect(active()).toBe(bullets()[1])
      key(active(), 'ArrowLeft')
      expect(active()).toBe(bullets()[0])
      key(active(), 'Delete')
      expect(bullets().map((b) => b.value)).toEqual(['abcd'])
      expect(active().selectionStart).toBe(2)

      key(active(), 'Enter')
      key(active(), 'Backspace')
      expect(bullets().map((b) => b.value)).toEqual(['abcd'])
    })

    it('undoes and redoes text and structure', () => {
      open()
      typeBullet('one', 'Enter')
      typeBullet('two', 'Tab')
      const undo = () => key(active(), 'z', { metaKey: true })
      undo()
      expect(depths()).toEqual([0, 0])
      undo()
      expect(bullets().map((b) => b.value)).toEqual(['one', ''])
      undo()
      expect(bullets().map((b) => b.value)).toEqual(['one'])
      key(active(), 'z', { metaKey: true, shiftKey: true })
      expect(bullets().map((b) => b.value)).toEqual(['one', ''])
    })

    it('pastes a Markdown list as bullets and leaves other text to the browser', () => {
      open()
      const paste = (text: string) => {
        const e = new Event('paste', { bubbles: true, cancelable: true })
        Object.assign(e, { clipboardData: { getData: () => text } })
        active().dispatchEvent(e)
        return e
      }
      expect(paste('just text').defaultPrevented).toBe(false)
      expect(paste('- a\n\t- b').defaultPrevented).toBe(true)
      expect(bullets().map((b) => b.value)).toEqual(['a', 'b'])
      expect(depths()).toEqual([0, 1])
    })

    it('completes [[ page links with Enter without adding a bullet', async () => {
      open({ searchPages: vi.fn(async () => [{ name: 'Architecture Doc' }]) })
      // The dialog focuses its title once shown.
      await new Promise((r) => setTimeout(r, 0))
      bullets()[0].focus()
      typeBullet('See [[arch')
      await vi.waitFor(() => expect(document.querySelector('.latm-page-ac-item')).not.toBeNull())
      key(active(), 'Enter')
      expect(bullets().map((b) => b.value)).toEqual(['See [[Architecture Doc]]'])
      expect((await submit()).bodyBlocks).toEqual([{ content: 'See [[Architecture Doc]]' }])
    })

    it('undoes text typed right after a completion without removing the link', async () => {
      open({ searchPages: vi.fn(async () => [{ name: 'Architecture Doc' }]) })
      // The dialog focuses its title once shown.
      await new Promise((r) => setTimeout(r, 0))
      bullets()[0].focus()
      typeBullet('See [[Arch')
      await vi.waitFor(() => expect(document.querySelector('.latm-page-ac-item')).not.toBeNull())
      key(active(), 'Enter')
      typeBullet(' now')
      expect(bullets()[0].value).toBe('See [[Architecture Doc]] now')
      key(active(), 'z', { metaKey: true })
      expect(bullets()[0].value).toBe('See [[Architecture Doc]]')
      key(active(), 'z', { metaKey: true })
      expect(bullets()[0].value).toBe('See [[Arch')
    })

    it('Cmd+Enter creates the task', async () => {
      open()
      title().value = 'Thing'
      typeBullet('Note', ['Enter', { metaKey: true }])
      await vi.waitFor(() => expect(createTask).toHaveBeenCalledTimes(1))
      expect(createTask.mock.calls[0][0].bodyBlocks).toEqual([{ content: 'Note' }])
    })
  })
})

describe('Create Task dialog: the created page', () => {
  let restore: (() => void) | null = null
  afterEach(() => {
    closeActiveModal()
    restore?.()
    restore = null
  })

  const create = async (describeTask: () => void) => {
    const fake = createFakeLogseq({ pages: [{ name: 'Some note', uuid: 'page-note', blocks: ['hello'] }] })
    restore = installFakeLogseq(fake)
    const store = new TaskManagerStore()
    await store.hydrate()
    store.updateGraphState({ customProperties: DEFS }, { persist: false })
    const mutations = new EntityMutations(store, new TodoSyncManager(store))
    openCreateTaskModal(createMockUiContext({ store, mutations }), {
      priority: 'High',
      extraProperties: { phase: 'Beta' },
    })
    title().value = 'Written'
    bullets()[0].focus()
    describeTask()
    createBtn().click()
    await vi.waitFor(() => expect(store.getAllTasks()).toHaveLength(1))
    const task = store.getAllTasks()[0]
    return { fake, task, blocks: fake.inspect.blocks(task.originalName) }
  }

  it('has its properties in Block 1, written once, and the description as nested blocks below', async () => {
    const { fake, task, blocks } = await create(() => {
      typeBullet('Goals', 'Enter', 'Tab')
      typeBullet('Fast')
    })
    expect(blocks[0].content).toMatch(/^priority:: High$/m)
    expect(blocks[0].content).toMatch(/^phase:: Beta$/m)
    expect(task.customProperties.phase).toBe('Beta')
    expect(fake.Editor.updateBlock).toHaveBeenCalledTimes(1)
    expect(blocks.slice(1)).toMatchObject([{ content: 'Goals', children: [{ content: 'Fast' }] }])
  })

  it('keeps the blank starter block without a description', async () => {
    const { blocks } = await create(() => {})
    expect(blocks.slice(1).map((b) => b.content)).toEqual([''])
  })
})
