// @vitest-environment jsdom
/**
 * RED-3 / RED-4 / RED-9: Task / Project detail header properties region
 * (`ui/headerPropertiesRegion.ts`):
 * - Default (>= 350px): single-line built-in pills in fixed order beside the top-right table
 *   toggle (populated custom-property count); expanding swaps the left cell to the unified table.
 * - Compact (< 350px, main view and Right Sidebar alike; `.latm-entity-compact` never forces it):
 *   CSS (`ENTITY_COMPACT_HEADER_RULES` inside `@container latm-entity (width < 350px)`) hides the
 *   pills row and table toggle and shows the `▸ Properties (N)` arrow toggle directly above
 *   Tasks/Subtasks (`N` = all populated built-in and custom properties).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CustomPropertyDef, ProjectRecord, TaskRecord } from '../model/types'
import { ENTITY_COMPACT_HEADER_RULES, STYLES } from '../styles'
import type { UiContext } from '../ui/context'
import {
  PROPS_SECTION_COLLAPSE_TITLE,
  PROPS_SECTION_EXPAND_TITLE,
  PROPS_SECTION_LABEL,
  PROPS_TOGGLE_COLLAPSE_TITLE,
  PROPS_TOGGLE_EXPAND_TITLE,
} from '../ui/headerPropertiesRegion'
import { closeAllPopovers } from '../ui/popoverManager'
import { renderProjectHeader, type ProjectViewState } from '../ui/projectHeader'
import { renderTaskHeader, type TaskViewState } from '../ui/taskHeader'
import {
  createMockMutations,
  createMockStore,
  createMockUiContext,
  createProjectRecord,
  createTaskRecord,
} from './helpers/factories'
import { isShown, projectViewState, taskViewState } from './helpers/headerHarness'

const DEFS: CustomPropertyDef[] = [
  { key: 'area', label: 'Area', type: 'text', appliesTo: 'both' },
  { key: 'estimate', label: 'Estimate', type: 'number', appliesTo: 'task' },
  { key: 'docs', label: 'Docs Updated', type: 'checkbox', appliesTo: 'both' },
  { key: 'sponsor', label: 'Sponsor', type: 'text', appliesTo: 'project' },
]

const LONG_PROJECT_TITLE = 'An extremely long project name that would never fit in a header pill'

describe('header properties region (RED-3, RED-4, RED-9)', () => {
  let style: HTMLStyleElement
  let container: HTMLElement
  let ctx: UiContext
  let project: ProjectRecord
  let task: TaskRecord
  let taskView: TaskViewState
  let projectView: ProjectViewState

  beforeEach(() => {
    document.head.innerHTML = ''
    document.body.innerHTML = ''
    style = document.createElement('style')
    style.textContent = STYLES
    document.head.appendChild(style)
    container = document.createElement('div')
    container.setAttribute('data-latm-mount', 'task-header')
    document.body.appendChild(container)
    project = createProjectRecord({
      numericId: 7,
      title: LONG_PROJECT_TITLE,
      status: 'Active',
      priority: 'High',
      labels: ['Frontend'],
      customProperties: { sponsor: 'Ada', area: '' },
    })
    task = createTaskRecord({
      numericId: 3,
      title: 'Ship the header',
      status: 'Todo',
      priority: 'Medium',
      project: project.originalName,
      scheduled: '2026-12-01',
      due: '2026-12-20',
      labels: ['Backend', 'Security', 'Performance', 'QA', 'Docs', 'Accessibility', 'Design'],
      // area + unmapped `notes` are populated; estimate unset; unchecked checkbox is empty.
      customProperties: { area: 'Headers', docs: 'false', notes: 'hand typed' },
    })
    const store = createMockStore({
      tasks: [task],
      projects: [project],
      settings: { customProperties: DEFS },
      dateFormat: 'MMM do, yyyy',
    })
    ctx = createMockUiContext({ store })
    taskView = taskViewState()
    projectView = projectViewState()
  })

  afterEach(() => {
    closeAllPopovers()
    document.head.innerHTML = ''
    document.body.innerHTML = ''
  })

  const renderTask = (t: TaskRecord = ctx.store.getTask(task.lowerName)!) => {
    container.setAttribute('data-latm-mount', 'task-header')
    renderTaskHeader(container, ctx, t, taskView)
  }
  const renderProject = (p: ProjectRecord = ctx.store.getProject(project.lowerName)!) => {
    container.setAttribute('data-latm-mount', 'project-header')
    renderProjectHeader(container, ctx, p, projectView)
  }
  const region = () => container.querySelector<HTMLElement>('[data-latm-header-props]')!
  const toggle = () => container.querySelector<HTMLButtonElement>('[data-latm-props-toggle]')!
  const sectionToggle = () => container.querySelector<HTMLButtonElement>('[data-latm-props-section-toggle]')!
  const pillKeys = () =>
    Array.from(container.querySelectorAll('[data-latm-header-pills] > [data-latm-header-pill]')).map((el) =>
      el.getAttribute('data-latm-header-pill')
    )
  const setExpanded = (expanded: boolean, type: 'task' | 'project' = 'task') => {
    const rec = type === 'task' ? ctx.store.getTask(task.lowerName)! : ctx.store.getProject(project.lowerName)!
    ctx.store.upsertLocalEntity({ ...rec, propsExpanded: expanded })
    if (type === 'task') renderTask()
    else renderProject()
  }

  describe('collapsed (default)', () => {
    it('renders Task built-in pills in exact order on one row beside the top-right toggle', () => {
      renderTask()
      expect(region().getAttribute('data-latm-header-props')).toBe('collapsed')
      const [secToggle, main, toggleCell] = Array.from(region().children)
      expect(secToggle!.hasAttribute('data-latm-props-section-toggle')).toBe(true)
      expect(main!.className).toBe('latm-header-props-main')
      expect(toggleCell!.className).toBe('latm-header-props-toggle-cell')
      expect(toggleCell!.firstElementChild).toBe(toggle())
      const row = main!.firstElementChild!
      expect(row.classList.contains('latm-meta-bar-single')).toBe(true)
      expect(pillKeys()).toEqual(['status', 'priority', 'project', 'dates', 'labels'])
      expect(row.children).toHaveLength(5)
      expect(container.querySelector('[data-latm-props-table]')).toBeNull()
    })

    it('renders Project built-in pills in exact order (no Project pill) and no custom property pills', () => {
      renderProject()
      expect(pillKeys()).toEqual(['status', 'priority', 'dates', 'labels'])
      expect(region().lastElementChild!.firstElementChild).toBe(toggle())
      for (const render of [renderTask, renderProject]) {
        render()
        expect(container.querySelector('[data-latm-cprop-pill], [data-latm-custom-properties], .latm-cprop-bar')).toBeNull()
      }
    })

    it('keeps a long Project name whole with shrink/drop marks and marks the Dates pill', () => {
      renderTask()
      const projPill = container.querySelector<HTMLElement>('[data-latm-header-pill="project"]')!
      expect(projPill.classList.contains('latm-meta-pill-project')).toBe(true)
      expect(projPill.querySelector('.latm-meta-pill-ticket')!.hasAttribute('data-latm-fit-shrink')).toBe(false)
      const title = projPill.querySelector<HTMLElement>('.latm-meta-pill-text')!
      expect(title.textContent).toBe(LONG_PROJECT_TITLE)
      expect(title.getAttribute('data-latm-fit-shrink')).toBe('1')
      expect(title.hasAttribute('data-latm-fit-drop')).toBe(true)
      expect(projPill.title).toBe(`P-7 ${LONG_PROJECT_TITLE}`)

      const datesPill = container.querySelector<HTMLElement>('[data-latm-header-pill="dates"]')!
      const first = datesPill.querySelector<HTMLElement>('[data-latm-date-side="first"]')!
      const second = datesPill.querySelector<HTMLElement>('[data-latm-date-side="second"]')!
      expect(first.getAttribute('data-latm-fit-shrink')).toBe('3')
      expect(first.hasAttribute('data-latm-fit-drop')).toBe(true)
      expect(datesPill.querySelector('.latm-date-range-arrow')!.hasAttribute('data-latm-fit-drop')).toBe(true)
      expect(second.hasAttribute('data-latm-fit-shrink')).toBe(false)
      expect(second.hasAttribute('data-latm-fit-drop')).toBe(false)

      // Compact Dates pill opens the second date wherever it is clicked.
      datesPill.setAttribute('data-latm-fit-compact', '')
      vi.spyOn(datesPill, 'getBoundingClientRect').mockReturnValue({ left: 0, width: 100, right: 100 } as DOMRect)
      datesPill.dispatchEvent(new MouseEvent('mousemove', { clientX: 5, bubbles: true }))
      expect(datesPill.getAttribute('data-latm-hover-side')).toBe('second')

      const labelsPill = container.querySelector<HTMLElement>('[data-latm-header-pill="labels"]')!
      expect(labelsPill.classList.contains('latm-meta-pill-labels')).toBe(true)
      expect(labelsPill.parentElement!.lastElementChild).toBe(labelsPill)
    })

    it('the toggle badge shows the populated custom-property count (0 when none set)', () => {
      renderTask()
      const btn = toggle()
      expect(btn.getAttribute('data-latm-props-toggle')).toBe('collapsed')
      expect(btn.getAttribute('aria-expanded')).toBe('false')
      expect(btn.classList.contains('latm-props-toggle-active')).toBe(false)
      expect(btn.title).toBe(PROPS_TOGGLE_EXPAND_TITLE)
      expect(btn.querySelector('[data-latm-props-toggle-count]')!.textContent).toBe('2')
      expect(btn.getAttribute('aria-label')).toBe('Show all properties (2 custom properties set)')

      renderProject()
      expect(toggle().querySelector('[data-latm-props-toggle-count]')!.textContent).toBe('1')
      expect(toggle().getAttribute('aria-label')).toBe('Show all properties (1 custom property set)')

      ctx.store.updateGraphState({ customProperties: [] }, { persist: false })
      ctx.store.upsertLocalEntity({ ...ctx.store.getTask(task.lowerName)!, customProperties: {} })
      renderTask()
      expect(toggle().querySelector('[data-latm-props-toggle-count]')!.textContent).toBe('0')
    })
  })

  describe('toggle', () => {
    it('persists the flipped propsExpanded and blocks propagation to Logseq', () => {
      renderTask()
      const outer = vi.fn()
      container.addEventListener('mousedown', outer)
      container.addEventListener('click', outer)
      toggle().dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
      toggle().click()
      expect(outer).not.toHaveBeenCalled()
      expect(ctx.mutations.updateEntityPropsExpanded).toHaveBeenCalledWith(ctx.store.getTask(task.lowerName), true)

      setExpanded(true)
      toggle().click()
      expect(ctx.mutations.updateEntityPropsExpanded).toHaveBeenLastCalledWith(
        expect.objectContaining({ lowerName: task.lowerName, propsExpanded: true }),
        false
      )
    })

    it('reports a failed write as an error toast', async () => {
      const store = ctx.store
      ctx = createMockUiContext({
        store,
        mutations: createMockMutations(
          { updateEntityPropsExpanded: async () => Promise.reject(new Error('boom')) },
          { store }
        ),
      })
      renderTask()
      toggle().click()
      await vi.waitFor(() =>
        expect(ctx.showToast).toHaveBeenCalledWith(expect.stringContaining('Could not save the Properties toggle'), 'error')
      )
    })

    it('restores keyboard focus on re-render without stealing it otherwise', async () => {
      renderTask()
      toggle().focus()
      toggle().click()
      setExpanded(true)
      await Promise.resolve()
      expect(document.activeElement).toBe(toggle())
      expect(toggle().getAttribute('data-latm-props-toggle')).toBe('expanded')

      // No-op toggle: later re-render must not pull focus back after blur.
      toggle().click()
      await Promise.resolve()
      await Promise.resolve()
      ;(document.activeElement as HTMLElement).blur()
      renderTask()
      await Promise.resolve()
      expect(document.activeElement).toBe(document.body)

      // Clicking without focus must not steal focus.
      toggle().click()
      setExpanded(false)
      await Promise.resolve()
      expect(document.activeElement).toBe(document.body)
    })
  })

  describe('expanded (propsExpanded)', () => {
    it('morphs the left cell into the unified table while keeping the toggle anchored', () => {
      renderTask()
      setExpanded(true)
      expect(region().getAttribute('data-latm-header-props')).toBe('expanded')
      const [, main, toggleCell] = Array.from(region().children)
      expect(toggleCell!.className).toBe('latm-header-props-toggle-cell')
      expect(toggleCell!.firstElementChild).toBe(toggle())
      expect(container.querySelector('[data-latm-header-pills]')).toBeNull()
      expect(main!.querySelector<HTMLElement>('[data-latm-props-table="task"]')).toBeTruthy()
      expect(toggle().getAttribute('aria-expanded')).toBe('true')
      expect(toggle().classList.contains('latm-props-toggle-active')).toBe(true)
      expect(toggle().title).toBe(PROPS_TOGGLE_COLLAPSE_TITLE)

      setExpanded(false)
      expect(region().getAttribute('data-latm-header-props')).toBe('collapsed')
      expect(container.querySelector('[data-latm-props-table]')).toBeNull()
      expect(pillKeys()).toEqual(['status', 'priority', 'project', 'dates', 'labels'])
    })

    it('renders expanded straight from a saved record and keeps `+ N empty` session-only', () => {
      renderTaskHeader(container, ctx, { ...task, propsExpanded: true }, taskView)
      expect(region().getAttribute('data-latm-header-props')).toBe('expanded')
      container.querySelector<HTMLButtonElement>('[data-latm-props-empty-toggle]')!.click()
      expect(taskView.propsShowEmpty).toBe(true)
      renderTaskHeader(container, ctx, { ...task, propsExpanded: true }, taskView)
      expect(container.querySelector('[data-latm-cprop-row="estimate"]')).toBeTruthy()
      expect(container.querySelector('[data-latm-props-empty-toggle]')!.textContent).toBe('Hide 2 empty')
      expect(ctx.mutations.updateEntityPropsExpanded).not.toHaveBeenCalled()
    })
  })

  describe('compact ▸ Properties section (< 350px, RED-4)', () => {
    let compactStyle: HTMLStyleElement
    let sidebar: HTMLElement

    beforeEach(() => {
      compactStyle = document.createElement('style')
      compactStyle.textContent = ENTITY_COMPACT_HEADER_RULES
      document.head.appendChild(compactStyle)
      sidebar = document.createElement('div')
      sidebar.id = 'right-sidebar'
      container.className = 'latm-entity-compact forbid-edit'
      sidebar.appendChild(container)
      document.body.appendChild(sidebar)
    })

    it('places ▸ Properties above Tasks/Subtasks, hides pills/table toggle, and keeps (i) Page Info', () => {
      renderTask()
      const btn = sectionToggle()
      expect(region().firstElementChild).toBe(btn)
      expect(region().nextElementSibling!.classList.contains('latm-subtasks-card')).toBe(true)
      expect(btn.textContent).toBe(`${PROPS_SECTION_LABEL}(7)`)
      expect(btn.getAttribute('aria-expanded')).toBe('false')
      expect(btn.title).toBe(PROPS_SECTION_EXPAND_TITLE)
      expect(isShown(btn)).toBe(true)
      expect(isShown(container.querySelector('[data-latm-props-toggle]'))).toBe(false)
      expect(isShown(container.querySelector('[data-latm-header-pills]'))).toBe(false)
      expect(container.querySelector('[data-latm-props-table]')).toBeNull()

      const info = container.querySelector<HTMLButtonElement>('.latm-identity-row [data-latm-page-info-btn]')!
      expect(isShown(info)).toBe(true)
      info.click()
      expect(document.querySelector('[data-latm-mount="page-info-popover"]')).toBeTruthy()
      closeAllPopovers()

      renderProject()
      expect(region().firstElementChild).toBe(sectionToggle())
      expect(region().nextElementSibling!.classList.contains('latm-subtasks-card')).toBe(true)
      expect(isShown(sectionToggle())).toBe(true)
      expect(isShown(container.querySelector('[data-latm-props-toggle]'))).toBe(false)
    })

    it('Right Sidebar is responsive: >= 350px shows Default pills and table toggle', () => {
      compactStyle.remove()
      expect(container.classList.contains('latm-entity-compact')).toBe(true)
      renderTask()
      expect(isShown(sectionToggle())).toBe(false)
      expect(isShown(container.querySelector('[data-latm-props-toggle]'))).toBe(true)
      expect(isShown(container.querySelector('[data-latm-header-pills]'))).toBe(true)
      // Default table toggle badge still counts custom properties only (2).
      expect(container.querySelector('[data-latm-props-toggle-count]')!.textContent).toBe('2')
    })

    it('Properties (N) counter tracks all populated built-in and custom rows (RED-9)', () => {
      const count = () => sectionToggle().querySelector<HTMLElement>('[data-latm-props-section-count]')!
      renderTask()
      expect(count().textContent).toBe('(7)')
      expect(sectionToggle().getAttribute('aria-label')).toBe('Properties (7 properties set)')
      setExpanded(true)
      expect(count().textContent).toBe('(7)')

      const live = () => ctx.store.getTask(task.lowerName)!
      ctx.store.upsertLocalEntity({ ...live(), priority: null, project: null, labels: [], scheduled: null, due: null, customProperties: {} })
      renderTask()
      expect(count().textContent).toBe('(1)')
      expect(sectionToggle().getAttribute('aria-label')).toBe('Properties (1 property set)')

      renderProject()
      expect(count().textContent).toBe('(4)')
    })

    it('persists propsExpanded, stops propagation, and expands/collapses the table', async () => {
      renderTask()
      let reached = 0
      sidebar.addEventListener('mousedown', () => reached++)
      sidebar.addEventListener('click', () => reached++)
      sectionToggle().focus()
      sectionToggle().dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
      sectionToggle().click()
      expect(reached).toBe(0)
      expect(ctx.mutations.updateEntityPropsExpanded).toHaveBeenCalledWith(ctx.store.getTask(task.lowerName), true)

      setExpanded(true)
      await Promise.resolve()
      expect(document.activeElement).toBe(sectionToggle())
      expect(sectionToggle().title).toBe(PROPS_SECTION_COLLAPSE_TITLE)
      const table = container.querySelector<HTMLElement>('[data-latm-props-table="task"]')!
      expect(isShown(table)).toBe(true)
      expect(sectionToggle().compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(table.style.getPropertyValue('--latm-props-label-width')).toBe('')

      setExpanded(false)
      expect(container.querySelector('[data-latm-props-table]')).toBeNull()
      expect(isShown(container.querySelector('[data-latm-header-pills]'))).toBe(false)

      renderProject()
      sectionToggle().click()
      expect(ctx.mutations.updateEntityPropsExpanded).toHaveBeenLastCalledWith(ctx.store.getProject(project.lowerName), true)
    })

    it.each([true, false])('focus stays in the view it was used in with same entity open twice (otherFirst: %s)', async (otherFirst) => {
      const other = document.createElement('div')
      document.body.prepend(other)
      const otherState = taskViewState()
      const renderOther = () => renderTaskHeader(other, ctx, ctx.store.getTask(task.lowerName)!, otherState)
      renderOther()
      renderTask()

      sectionToggle().focus()
      sectionToggle().click()
      ctx.store.upsertLocalEntity({ ...ctx.store.getTask(task.lowerName)!, propsExpanded: true })
      for (const render of otherFirst ? [renderOther, renderTask] : [renderTask, renderOther]) render()
      await Promise.resolve()
      expect(document.activeElement).toBe(sectionToggle())
      expect(container.contains(document.activeElement)).toBe(true)
    })

    it('never focuses a hidden toggle', async () => {
      container.style.display = 'none'
      renderTask()
      sectionToggle().focus()
      sectionToggle().click()
      setExpanded(true)
      await Promise.resolve()
      expect(document.activeElement).not.toBe(sectionToggle())
    })

    it('keeps property dialogs and editors working inside #right-sidebar', () => {
      taskView.propsShowEmpty = true
      setExpanded(true)
      const value = (key: string) =>
        container.querySelector<HTMLElement>(`[data-latm-prop-row="${key}"] .latm-props-value`)!

      value('status').click()
      expect(document.querySelector('.latm-popover')).toBeTruthy()
      closeAllPopovers()

      value('dates').click()
      expect(document.querySelector('[data-latm-mount="date-popover"]')).toBeTruthy()
      closeAllPopovers()

      container.querySelector<HTMLElement>('[data-latm-cprop-row="docs"]')!.click()
      expect(ctx.mutations.updateCustomProperty).toHaveBeenCalledWith(
        expect.objectContaining({ lowerName: task.lowerName }),
        'docs',
        true
      )

      container.querySelector<HTMLElement>('[data-latm-cprop-row="area"]')!.click()
      expect(document.querySelector('[data-latm-mount="custom-property-popover"]')).toBeTruthy()
    })
  })

  describe('styles (computed + container gating)', () => {
    it('cascades Default vs compact layout through real getComputedStyle and gates compact rules to < 350px', () => {
      renderTask()
      const row = container.querySelector<HTMLElement>('.latm-meta-bar-single')!
      expect(getComputedStyle(region()).display).toBe('grid')
      expect(getComputedStyle(region()).getPropertyValue('--latm-props-label-width').trim()).toBe('124px')
      expect(getComputedStyle(row).flexWrap).toBe('nowrap')
      expect(getComputedStyle(sectionToggle()).display).toBe('none')

      // `▸ Properties` shares font-size, font-weight, and color with the Tasks/Subtasks header row.
      const tasksHeaderCs = getComputedStyle(container.querySelector('.latm-tasks-section-header')!)
      const toggleCs = getComputedStyle(sectionToggle())
      expect([toggleCs.fontSize, toggleCs.fontWeight, toggleCs.color]).toEqual([
        tasksHeaderCs.fontSize,
        tasksHeaderCs.fontWeight,
        tasksHeaderCs.color,
      ])

      const dates = container.querySelector<HTMLElement>('[data-latm-header-pill="dates"]')!
      dates.setAttribute('data-latm-fit-compact', '')
      const drop = dates.querySelector<HTMLElement>('[data-latm-fit-drop]')!
      expect(getComputedStyle(drop).display).toBe('none')

      const compact = document.createElement('style')
      compact.textContent = ENTITY_COMPACT_HEADER_RULES
      document.head.appendChild(compact)
      expect(getComputedStyle(region()).display).toBe('block')
      expect(getComputedStyle(region()).getPropertyValue('--latm-props-label-width').trim()).toBe('96px')
      expect(getComputedStyle(sectionToggle()).display).toBe('flex')
      expect(getComputedStyle(container.querySelector('.latm-entity-title')!).fontSize).toBe('18px')

      // Structural container-query gating (jsdom ignores @container blocks).
      expect(STYLES).toMatch(/:is\(\[data-latm-mount="task-header"\], \[data-latm-mount="project-header"\]\) \{\n {2}container: latm-entity \/ inline-size;/)
      const wrapped = `@container latm-entity (width < 350px) {\n${ENTITY_COMPACT_HEADER_RULES}\n}`
      expect(STYLES.trimEnd().endsWith(wrapped)).toBe(true)
      expect(STYLES.split(ENTITY_COMPACT_HEADER_RULES)).toHaveLength(2)
      expect(STYLES).not.toMatch(/\.latm-entity-compact [^{]*\.latm-(entity-header|entity-title|header-props|props-section-toggle|meta-pill|meta-bar|subtasks-card)\b/)
      expect(STYLES).not.toContain('.latm-cprop-bar')
    })
  })
})
