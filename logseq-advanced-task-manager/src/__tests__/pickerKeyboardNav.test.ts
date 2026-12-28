// U-66: keyboard navigation and text entry, the same in every list / search picker.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CustomPropertyDef, TaskRecord } from '../model/types'
import { DEFAULT_SETTINGS } from '../model/workflows'
import { openCustomPropertyTargetEditor } from '../ui/customPropertyFields'
import { ACTIVE_ROW_CLASS, KEYBOARD_NAV_ATTR, ListNavigation } from '../ui/listNavigation'
import { closeActivePageAutocomplete } from '../ui/pageAutocomplete'
import {
  closeActivePicker,
  hasActivePicker,
  openLabelsPicker,
  openPriorityPicker,
  openProjectPicker,
} from '../ui/pickers'
import { closeActiveStatusPopover, hasActiveStatusPopover, openStatusPopover } from '../ui/statusPopover'
import { openTaskLinkPicker, TASK_LINK_PICKER_CHUNK } from '../ui/taskLinkPicker'
import { createMockStore, createMockUiContext, createProjectRecord, createTaskRecord } from './helpers/factories'
import {
  ANCHOR,
  input as optionInput,
  listNames,
  openTestPicker,
  selectedNames,
  type as typeOption,
} from './helpers/optionPicker'

const key = (target: EventTarget, k: string, init: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init })
  target.dispatchEvent(e)
  return e
}
const mouseMove = (target: Element, clientX: number, clientY: number) =>
  target.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX, clientY }))
const active = () => Array.from(document.querySelectorAll<HTMLElement>(`.${ACTIVE_ROW_CLASS}`))
const activeText = () => active().map((el) => el.querySelector('.latm-popover-item-label')?.textContent ?? el.textContent)
const typeInto = (el: HTMLInputElement, value: string) => {
  el.value = value
  el.dispatchEvent(new Event('input', { bubbles: true }))
}

beforeEach(() => {
  document.body.innerHTML = ''
})
afterEach(() => {
  closeActivePicker()
  closeActiveStatusPopover()
  closeActivePageAutocomplete()
  document.body.innerHTML = ''
})

describe('ListNavigation', () => {
  const setup = (labels = ['A', 'B', 'C']) => {
    const host = document.createElement('div')
    for (const l of labels) {
      const b = document.createElement('button')
      b.textContent = l
      host.appendChild(b)
    }
    document.body.appendChild(host)
    const onActivate = vi.fn()
    const nav = new ListNavigation({ rows: () => Array.from(host.querySelectorAll('button')), onActivate })
    return { host, nav, onActivate }
  }

  it('starts empty; arrows enter at either end and wrap', () => {
    const { nav } = setup()
    expect(nav.activeRow).toBeNull()
    nav.move(-1)
    expect(nav.activeRow!.textContent).toBe('C')
    nav.move(1)
    expect(nav.activeRow!.textContent).toBe('A')
    nav.clear()
    nav.move(1)
    expect(nav.activeRow!.textContent).toBe('A')
    nav.move(-1)
    expect(nav.activeRow!.textContent).toBe('C')
    expect(active()).toHaveLength(1)
  })

  it('Enter activates only a highlighted row; modified keys and IME are ignored', () => {
    const { host, nav, onActivate } = setup()
    const enter = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true })
    expect(nav.handleKeyDown(enter)).toBe(false)
    expect(enter.defaultPrevented).toBe(false)
    expect(nav.handleKeyDown(new KeyboardEvent('keydown', { key: 'ArrowDown', metaKey: true }))).toBe(false)
    expect(nav.handleKeyDown(new KeyboardEvent('keydown', { key: 'ArrowDown', isComposing: true }))).toBe(false)
    expect(nav.activeRow).toBeNull()
    expect(nav.handleKeyDown(new KeyboardEvent('keydown', { key: 'ArrowDown' }))).toBe(true)
    expect(nav.handleKeyDown(new KeyboardEvent('keydown', { key: 'Enter' }))).toBe(true)
    expect(onActivate).toHaveBeenCalledWith(host.firstElementChild)
  })

  it("refresh('keep') follows the row's key across a re-render, else clears", () => {
    const { host, nav } = setup()
    nav.move(1)
    nav.move(1) // B
    host.replaceChildren(...['B', 'C'].map((t) => Object.assign(document.createElement('button'), { textContent: t })))
    nav.refresh('keep')
    expect(nav.activeRow!.textContent).toBe('B')
    expect(active()).toHaveLength(1)
    host.replaceChildren(Object.assign(document.createElement('button'), { textContent: 'C' }))
    nav.refresh('keep')
    expect(nav.activeRow).toBeNull()
  })

  it('Shift+Arrow moves the highlight like a plain arrow; Shift+Enter is left alone', () => {
    const { nav, onActivate } = setup()
    const shiftDown = new KeyboardEvent('keydown', { key: 'ArrowDown', shiftKey: true, cancelable: true })
    expect(nav.handleKeyDown(shiftDown)).toBe(true)
    expect(shiftDown.defaultPrevented).toBe(true) // no text selection in the input
    expect(nav.activeRow!.textContent).toBe('A')
    expect(nav.handleKeyDown(new KeyboardEvent('keydown', { key: 'ArrowUp', shiftKey: true }))).toBe(true)
    expect(nav.activeRow!.textContent).toBe('C')
    expect(nav.handleKeyDown(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true }))).toBe(false)
    expect(onActivate).not.toHaveBeenCalled()
  })

  it('a real mouse move highlights the row under it; arrows continue from there', () => {
    const { host, nav } = setup()
    nav.bindHover(host)
    nav.move(1) // A
    mouseMove(host.children[2]!, 5, 30)
    expect(active().map((el) => el.textContent)).toEqual(['C'])
    nav.move(-1)
    expect(nav.activeRow!.textContent).toBe('B')
    // Moving over something that is no row changes nothing.
    mouseMove(host, 6, 31)
    expect(nav.activeRow!.textContent).toBe('B')
  })

  it('arrow keys enter keyboard mode (hover look off) until the mouse really moves', () => {
    const { host, nav } = setup()
    nav.bindHover(host)
    mouseMove(host.children[0]!, 5, 10)
    nav.handleKeyDown(new KeyboardEvent('keydown', { key: 'ArrowDown' }))
    expect(nav.activeRow!.textContent).toBe('B')
    expect(host.hasAttribute(KEYBOARD_NAV_ATTR)).toBe(true)
    // Rows scrolled under a resting mouse: same position, ignored.
    mouseMove(host.children[2]!, 5, 10)
    expect(nav.activeRow!.textContent).toBe('B')
    expect(host.hasAttribute(KEYBOARD_NAV_ATTR)).toBe(true)
    mouseMove(host.children[2]!, 5, 12)
    expect(nav.activeRow!.textContent).toBe('C')
    expect(host.hasAttribute(KEYBOARD_NAV_ATTR)).toBe(false)
  })

  it('highlightFirst prefers a matching row', () => {
    const { nav } = setup()
    nav.highlightFirst((r) => r.textContent === 'B')
    expect(nav.activeRow!.textContent).toBe('B')
    nav.highlightFirst((r) => r.textContent === 'Z')
    expect(nav.activeRow!.textContent).toBe('A')
  })
})

describe('priority picker (no search input)', () => {
  it('opens with nothing highlighted; arrows move on the document; Enter selects and closes', () => {
    const onSelect = vi.fn()
    openPriorityPicker(document, ANCHOR, 'High', onSelect)
    expect(active()).toEqual([])
    key(document.body, 'ArrowUp')
    expect(activeText()).toEqual(['No Priority'])
    key(document.body, 'ArrowDown') // wraps to the top
    expect(activeText()).toEqual(['Urgent'])
    key(document.body, 'Enter')
    expect(onSelect).toHaveBeenCalledWith('Urgent')
    expect(hasActivePicker()).toBe(false)
  })

  it('hovering a row moves the single highlight there', () => {
    const onSelect = vi.fn()
    openPriorityPicker(document, ANCHOR, null, onSelect)
    key(document.body, 'ArrowDown')
    const low = Array.from(document.querySelectorAll<HTMLElement>('.latm-popover-item')).find((b) => b.textContent === 'Low')!
    mouseMove(low.querySelector('.latm-popover-item-label')!, 5, 5)
    expect(activeText()).toEqual(['Low'])
    key(document.body, 'ArrowDown')
    key(document.body, 'Enter')
    expect(onSelect).toHaveBeenCalledWith(null)
  })

  it('Escape still closes without selecting', () => {
    const onSelect = vi.fn()
    openPriorityPicker(document, ANCHOR, null, onSelect)
    key(document.body, 'ArrowDown')
    key(document.body, 'Escape')
    expect(onSelect).not.toHaveBeenCalled()
    expect(hasActivePicker()).toBe(false)
  })
})

describe('status picker', () => {
  const open = (onSelect = vi.fn()) => {
    openStatusPopover(document, ANCHOR, {
      entityType: 'task',
      statuses: DEFAULT_SETTINGS.taskStatuses,
      currentStatus: 'In Progress',
      onSelect,
    })
    return onSelect
  }

  it('opens with nothing highlighted (not even the current status); Enter then does nothing', () => {
    const onSelect = open()
    expect(active()).toEqual([])
    const e = key(document.body, 'Enter')
    expect(e.defaultPrevented).toBe(true)
    expect(onSelect).not.toHaveBeenCalled()
    expect(hasActiveStatusPopover()).toBe(true)
  })

  it('arrows wrap through the statuses and Enter selects the highlighted one', () => {
    const onSelect = open()
    const names = Array.from(document.querySelectorAll<HTMLElement>('[data-status-name]')).map((b) => b.dataset.statusName)
    key(document.body, 'ArrowUp')
    expect(active()[0]!.dataset.statusName).toBe(names.at(-1))
    key(document.body, 'ArrowDown')
    key(document.body, 'ArrowDown')
    expect(active()[0]!.dataset.statusName).toBe(names[1])
    key(document.body, 'Enter')
    expect(onSelect).toHaveBeenCalledWith(names[1])
    expect(hasActiveStatusPopover()).toBe(false)
  })

  /** Each group as `[accessible name, visible heading, statuses]`, top to bottom. */
  const groups = () =>
    Array.from(document.querySelectorAll<HTMLElement>('[role="listbox"] [role="group"]')).map((g) => [
      g.getAttribute('aria-label'),
      g.firstElementChild!.textContent,
      Array.from(g.querySelectorAll<HTMLElement>('[role="option"]')).map((o) => o.dataset.statusName),
    ])

  it.each(['task', 'project'] as const)('lists %s statuses under their status group headings', (entityType) => {
    const defaults = entityType === 'task' ? DEFAULT_SETTINGS.taskStatuses : DEFAULT_SETTINGS.projectStatuses
    const custom = { ...defaults.find((s) => s.group === 'backlog')!, name: 'Icebox', isDefault: false }
    openStatusPopover(document, ANCHOR, {
      entityType,
      statuses: [...defaults, custom],
      currentStatus: 'Backlog',
      onSelect: vi.fn(),
    })
    const active = entityType === 'task' ? ['TODO', 'In Progress', 'In Review'] : ['Planned', 'Active', 'On Hold']
    const closed = entityType === 'task' ? ['Complete', 'Canceled', 'Duplicate'] : ['Complete', 'Canceled']
    expect(groups()).toEqual([
      ['Backlog', 'Backlog', ['Backlog', 'Icebox']],
      ['Active', 'Active', active],
      ['Closed', 'Closed', closed],
    ])
  })

  it('shows no heading for an empty group; arrows cross groups and clicking a heading picks nothing', () => {
    const onSelect = vi.fn()
    openStatusPopover(document, ANCHOR, {
      entityType: 'task',
      statuses: DEFAULT_SETTINGS.taskStatuses.filter((s) => s.name === 'TODO' || s.name === 'Complete'),
      currentStatus: 'TODO',
      onSelect,
    })
    expect(groups().map(([name]) => name)).toEqual(['Active', 'Closed'])
    document.querySelector<HTMLElement>('[role="group"]')!.querySelector<HTMLElement>('div')!.click()
    expect(onSelect).not.toHaveBeenCalled()
    expect(hasActiveStatusPopover()).toBe(true)
    key(document.body, 'ArrowDown')
    key(document.body, 'ArrowDown')
    expect(active()[0]!.dataset.statusName).toBe('Complete')
    key(document.body, 'ArrowDown')
    expect(active()[0]!.dataset.statusName).toBe('TODO')
  })

  it.each([
    { statuses: 9, height: '' },
    // 3 headings (20px) + 9 statuses (30px) + 4px bottom padding; the 10th status scrolls.
    { statuses: 10, height: '334px' },
  ])('limits the list to 9 statuses plus their headings ($statuses statuses)', ({ statuses, height }) => {
    const defaults = DEFAULT_SETTINGS.taskStatuses
    const extra = Array.from({ length: statuses - defaults.length }, (_, i) => ({
      ...defaults[0],
      name: `Extra ${i}`,
      isDefault: false,
    }))
    // jsdom has no layout: stack the headings and statuses from the top of the list.
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement
    ) {
      const rows = Array.from(document.querySelectorAll('[role="group"] > *'))
      const bottom = rows
        .slice(0, rows.indexOf(this) + 1)
        .reduce((sum, row) => sum + (row.getAttribute('role') === 'option' ? 30 : 20), 0)
      return { top: 0, bottom, width: 0, height: 0 } as DOMRect
    })
    const style = document.createElement('style')
    style.textContent = '.latm-popover-list { padding: 4px; }'
    document.body.appendChild(style)
    try {
      openStatusPopover(document, ANCHOR, {
        entityType: 'task',
        statuses: [...defaults, ...extra],
        currentStatus: 'TODO',
        onSelect: vi.fn(),
      })
      const list = document.querySelector<HTMLElement>('[role="listbox"] .latm-popover-list')!
      expect(document.querySelectorAll('[role="group"] > *')).toHaveLength(statuses + 3)
      expect(list.style.getPropertyValue('--latm-status-rows-height')).toBe(height)
    } finally {
      rect.mockRestore()
    }
  })
})

describe('project picker', () => {
  const projects = [
    createProjectRecord({ numericId: 1, title: 'Alpha' }),
    createProjectRecord({ numericId: 2, title: 'Beta' }),
    createProjectRecord({ numericId: 3, title: 'Alphabet' }),
  ]
  const open = () => {
    const onSelect = vi.fn()
    const onCreateNewProject = vi.fn()
    openProjectPicker(document, ANCHOR, {
      projects,
      currentProject: null,
      settings: DEFAULT_SETTINGS,
      onSelect,
      onCreateNewProject,
    })
    const input = document.querySelector<HTMLInputElement>('.latm-popover-search')!
    input.focus()
    return { onSelect, onCreateNewProject, input }
  }

  it('typing highlights the first match, clearing removes it; arrows keep focus in the input', () => {
    const { input, onSelect } = open()
    expect(active()).toEqual([])
    typeInto(input, 'alp')
    expect(activeText()).toEqual(['[P-1] Alpha'])
    key(input, 'ArrowDown')
    expect(activeText()).toEqual(['[P-3] Alphabet'])
    expect(document.activeElement).toBe(input)
    typeInto(input, '')
    expect(active()).toEqual([])
    typeInto(input, 'bet')
    key(input, 'Enter')
    expect(onSelect).toHaveBeenCalledWith(projects[1]!.originalName)
    expect(hasActivePicker()).toBe(false)
  })

  it('reaches No Project and the Create row; Enter on Create creates', () => {
    const { input, onSelect, onCreateNewProject } = open()
    key(input, 'ArrowDown')
    expect(activeText()).toEqual(['No Project'])
    key(input, 'Enter')
    expect(onSelect).toHaveBeenCalledWith(null)

    const second = open()
    typeInto(second.input, 'Gamma')
    expect(activeText()).toEqual(['Create "Gamma"'])
    key(second.input, 'Enter')
    expect(second.onCreateNewProject).toHaveBeenCalledWith('Gamma')
    expect(onCreateNewProject).not.toHaveBeenCalled()
  })
})

describe('task link picker', () => {
  const project = createProjectRecord({ numericId: 9, title: 'Home' })
  const open = (tasks: TaskRecord[]) => {
    const ctx = createMockUiContext({ store: createMockStore({ tasks, projects: [project] }) })
    openTaskLinkPicker(ctx, ANCHOR, project)
    const input = document.querySelector<HTMLInputElement>('[data-latm-mount="task-link-picker"] .latm-popover-search')!
    return { ctx, input }
  }

  it('filters with the first match highlighted; ArrowUp from none reaches the create row', async () => {
    const tasks = [createTaskRecord({ numericId: 1, title: 'Wash car' }), createTaskRecord({ numericId: 2, title: 'Wash dog' })]
    const { ctx, input } = open(tasks)
    expect(active()).toEqual([])
    key(input, 'ArrowUp')
    expect(active()[0]!.dataset.latmCreateTask).toBe('true')
    typeInto(input, 'wash')
    expect(active()).toHaveLength(1)
    const first = active()[0]!.dataset.latmLinkTask
    key(input, 'Enter')
    // Like the other multi-select pickers: linked, query and highlight cleared, still open.
    expect(input.value).toBe('')
    expect(active()).toEqual([])
    expect(hasActivePicker()).toBe(true)
    await vi.waitFor(() =>
      expect(ctx.mutations.updateTaskLinks).toHaveBeenCalledExactlyOnceWith([
        { task: tasks.find((t) => t.ticketId === first), links: { project: project.originalName } },
      ])
    )
    expect(ctx.mutations.createTask).not.toHaveBeenCalled()
  })

  it('ArrowDown past the last rendered row loads the next chunk instead of wrapping', () => {
    const tasks = Array.from({ length: TASK_LINK_PICKER_CHUNK + 5 }, (_, i) =>
      createTaskRecord({ numericId: i + 1, title: `Task ${i + 1}` })
    )
    const { input } = open(tasks)
    const rendered = () => document.querySelectorAll('[data-latm-link-task]').length
    expect(rendered()).toBe(TASK_LINK_PICKER_CHUNK)
    for (let i = 0; i < TASK_LINK_PICKER_CHUNK; i++) key(input, 'ArrowDown')
    expect(active()[0]!.dataset.latmLinkTask).toBe(
      document.querySelectorAll<HTMLElement>('[data-latm-link-task]')[TASK_LINK_PICKER_CHUNK - 1]!.dataset.latmLinkTask
    )
    key(input, 'ArrowDown')
    expect(rendered()).toBe(TASK_LINK_PICKER_CHUNK + 5)
    expect(active()[0]!.dataset.latmLinkTask).toBeDefined()
  })
})

describe('option pickers (labels, custom select / multi-select)', () => {
  it('single mode: opens with nothing highlighted; arrows + Enter select and close', () => {
    const onChange = openTestPicker({ mode: 'single', selected: ['UI'] })
    expect(active()).toEqual([])
    key(optionInput(), 'ArrowDown')
    key(optionInput(), 'ArrowDown')
    expect(activeText()).toEqual(['Docs'])
    key(optionInput(), 'Enter')
    expect(onChange).toHaveBeenCalledWith(['Docs'])
    expect(hasActivePicker()).toBe(false)
  })

  it('typing highlights the first match (an exact match first); clearing removes it', () => {
    openTestPicker({ options: ['Build-ui', 'UI', 'Docs'] })
    typeOption('ui')
    expect(listNames()).toEqual(['Build-ui', 'UI'])
    expect(activeText()).toEqual(['UI'])
    typeOption('u')
    expect(activeText()).toEqual(['Build-ui'])
    key(optionInput(), 'ArrowDown')
    expect(activeText()).toEqual(['UI'])
    typeOption('')
    expect(active()).toEqual([])
  })

  it('multi mode: Enter adds the highlighted value, clears the query and the highlight, keeps focus', () => {
    const onChange = openTestPicker()
    optionInput().focus()
    typeOption('d')
    expect(activeText()).toEqual(['Docs'])
    key(optionInput(), 'Enter')
    expect(onChange).toHaveBeenLastCalledWith(['Docs'])
    expect(optionInput().value).toBe('')
    expect(active()).toEqual([])
    expect(document.activeElement).toBe(optionInput())
    expect(hasActivePicker()).toBe(true)
    // Without typing: arrow to a value and add it the same way.
    key(optionInput(), 'ArrowDown')
    expect(activeText()).toEqual(['API'])
    key(optionInput(), 'Enter')
    expect(onChange).toHaveBeenLastCalledWith(['Docs', 'API'])
    expect(selectedNames()).toEqual(['API', 'Docs'])
    expect(active()).toEqual([])
  })

  it('Enter on the highlighted Create row creates; session undo still reverts it', () => {
    const onCreate = vi.fn()
    const onUndoCreate = vi.fn()
    const onChange = openTestPicker({ allowCreate: true, onCreate, onUndoCreate })
    typeOption('Perf')
    expect(activeText()).toEqual(['Create "Perf"'])
    key(optionInput(), 'Enter')
    expect(onCreate).toHaveBeenCalledWith('Perf')
    expect(onChange).toHaveBeenLastCalledWith(['Perf'])
    expect(optionInput().value).toBe('')
    key(optionInput(), 'z', { metaKey: true })
    expect(onChange).toHaveBeenLastCalledWith([])
    expect(onUndoCreate).toHaveBeenCalledWith('Perf')
  })

  it('a mouse click still toggles without touching the query', () => {
    const onChange = openTestPicker()
    typeOption('a')
    Array.from(document.querySelectorAll<HTMLButtonElement>('.latm-option-item'))
      .find((b) => b.title === 'API')!
      .click()
    expect(onChange).toHaveBeenLastCalledWith(['API'])
    expect(optionInput().value).toBe('a')
  })

  it('labels picker follows the same multi-select flow', () => {
    const onChange = vi.fn()
    openLabelsPicker(document, ANCHOR, {
      selectedLabels: [],
      availableLabels: ['Bug', 'Feature'],
      labelColors: {},
      onChange,
    })
    typeOption('fea')
    key(optionInput(), 'Enter')
    expect(onChange).toHaveBeenLastCalledWith(['Feature'])
    expect(optionInput().value).toBe('')
    expect(active()).toEqual([])
  })
})

describe('Page link picker', () => {
  const def = (multiple: boolean): CustomPropertyDef => ({
    key: 'client',
    label: 'Client',
    type: 'page-link',
    appliesTo: 'both',
    ...(multiple ? { multiple: true as const } : {}),
  })
  const open = async (multiple: boolean) => {
    const searchPages = vi.fn(async (q: string) =>
      q
        ? [{ name: `${q} One` }, { name: `${q} Two` }, { name: q, isNew: true }]
        : [{ name: 'Recent A' }, { name: 'Recent B' }]
    )
    const ctx = createMockUiContext({ searchPages })
    const anchorEl = document.createElement('button')
    document.body.appendChild(anchorEl)
    let raw: string | null = null
    const save = vi.fn((value: string | string[] | null) => {
      raw = value === null ? null : Array.isArray(value) ? value.map((v) => `[[${v}]]`).join(', ') : `[[${value}]]`
    })
    openCustomPropertyTargetEditor(ctx, { read: () => raw, save }, def(multiple), anchorEl)
    const input = document.querySelector<HTMLInputElement>('[data-latm-cprop-input="client"]')!
    await vi.waitFor(() => expect(document.querySelectorAll('.latm-page-ac-item')).toHaveLength(2))
    return { input, save }
  }
  const selected = () => Array.from(document.querySelectorAll('.latm-page-ac-selected')).map((el) => el.textContent)

  it('opens on the recents with nothing highlighted; arrows wrap and keep focus in the input', async () => {
    const { input } = await open(false)
    input.focus()
    expect(selected()).toEqual([])
    key(input, 'ArrowUp')
    expect(selected()).toEqual(['Recent B'])
    key(input, 'ArrowDown')
    expect(selected()).toEqual(['Recent A'])
    expect(document.activeElement).toBe(input)
    // Shift+ArrowDown moves on; releasing Shift keeps the highlight.
    key(input, 'ArrowDown', { shiftKey: true })
    expect(selected()).toEqual(['Recent B'])
    input.dispatchEvent(new KeyboardEvent('keyup', { key: 'Shift', bubbles: true }))
    await new Promise((r) => setTimeout(r, 0))
    expect(selected()).toEqual(['Recent B'])
  })

  it('typing highlights the first result; single: Enter saves and closes', async () => {
    const { input, save } = await open(false)
    typeInto(input, 'Acme')
    await vi.waitFor(() => expect(selected()).toEqual(['Acme One']))
    key(input, 'Enter')
    expect(save).toHaveBeenCalledWith(['Acme One'])
    expect(document.querySelector('[data-latm-mount="custom-property-popover"]')).toBeNull()
  })

  it('multiple: Enter adds the page, clears the input and the highlight, keeps focus', async () => {
    const { input, save } = await open(true)
    input.focus()
    typeInto(input, 'Acme')
    await vi.waitFor(() => expect(selected()).toEqual(['Acme One']))
    key(input, 'ArrowDown')
    key(input, 'Enter')
    expect(save).toHaveBeenLastCalledWith(['Acme Two'])
    expect(input.value).toBe('')
    expect(document.activeElement).toBe(input)
    await vi.waitFor(() => expect(document.querySelectorAll('.latm-page-ac-item')).toHaveLength(2))
    expect(selected()).toEqual([])
    expect(document.querySelector('[data-latm-mount="custom-property-popover"]')).not.toBeNull()
  })

  it('multiple: Enter on the exact name of a held page adds no longer match', async () => {
    const { input, save } = await open(true)
    typeInto(input, 'Acme')
    key(input, 'Enter')
    typeInto(input, 'acme')
    await vi.waitFor(() => expect(document.querySelector('.latm-page-ac-item')?.textContent).toContain('acme One'))
    expect(selected()).toEqual([])
    key(input, 'Enter')
    expect(save).toHaveBeenCalledExactlyOnceWith(['Acme'])
    expect(selectedNames()).toEqual(['Acme'])
  })

  it('multiple: ×, Clear and additions are undone and redone in the session, in value order', async () => {
    const { input, save } = await open(true)
    const add = (name: string) => {
      typeInto(input, name)
      key(input, 'Enter')
    }
    // Entered before the results are in: links the typed name.
    for (const name of ['Zed', 'Acme', 'Beta']) add(name)
    expect(selectedNames()).toEqual(['Zed', 'Acme', 'Beta'])
    const click = (selector: string) => document.querySelector<HTMLElement>(selector)!.click()

    click('[data-latm-label-remove="Acme"]')
    expect(save).toHaveBeenLastCalledWith(['Zed', 'Beta'])
    click('[data-latm-labels-clear]')
    click('[data-latm-picker-clear-confirm]')
    expect(save).toHaveBeenLastCalledWith(null)
    expect(selectedNames()).toEqual([])

    key(input, 'z', { metaKey: true })
    expect(save).toHaveBeenLastCalledWith(['Zed', 'Beta'])
    key(input, 'z', { ctrlKey: true })
    expect(save).toHaveBeenLastCalledWith(['Zed', 'Acme', 'Beta'])
    expect(selectedNames()).toEqual(['Zed', 'Acme', 'Beta'])
    key(input, 'z', { metaKey: true })
    expect(save).toHaveBeenLastCalledWith(['Zed', 'Acme'])
    key(input, 'z', { metaKey: true, shiftKey: true })
    key(input, 'y', { metaKey: true })
    key(input, 'z', { metaKey: true, shiftKey: true })
    expect(save).toHaveBeenLastCalledWith(null)
  })

  it('multiple: typing filters the held pages by name or ticket too; clearing shows all again', async () => {
    const { input } = await open(true)
    for (const name of ['Tasks/(T-9) Fix login', 'Acme', 'Beta']) {
      typeInto(input, name)
      key(input, 'Enter')
      await vi.waitFor(() => expect(input.value).toBe(''))
    }
    typeInto(input, 't-9 fix')
    expect(selectedNames()).toEqual(['T-9 Fix login'])
    typeInto(input, 'acm')
    expect(selectedNames()).toEqual(['Acme'])
    typeInto(input, 'zzz')
    expect(selectedNames()).toEqual([])
    typeInto(input, '')
    expect(selectedNames()).toEqual(['T-9 Fix login', 'Acme', 'Beta'])
  })
})
