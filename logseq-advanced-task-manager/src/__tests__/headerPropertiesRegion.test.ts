// @vitest-environment jsdom
/**
 * RED-3: the Default-width properties region of the Task / Project detail headers
 * (`ui/headerPropertiesRegion.ts`): single-line built-in pills in fixed order beside the
 * top-right Properties table toggle (populated custom-property count), the toggle flipping the
 * persisted `propsExpanded` (RED-2) and staying anchored while the left cell morphs into the
 * unified Properties table, and no header custom property pills any more.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CustomPropertyDef, ProjectRecord, TaskRecord } from '../model/types'
import { STYLES } from '../styles'
import type { UiContext } from '../ui/context'
import {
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

const DEFS: CustomPropertyDef[] = [
  { key: 'area', label: 'Area', type: 'text', appliesTo: 'both' },
  { key: 'estimate', label: 'Estimate', type: 'number', appliesTo: 'task' },
  { key: 'docs', label: 'Docs Updated', type: 'checkbox', appliesTo: 'both' },
  { key: 'sponsor', label: 'Sponsor', type: 'text', appliesTo: 'project' },
]

const LONG_PROJECT_TITLE = 'An extremely long project name that would never fit in a header pill'

describe('header properties region (RED-3)', () => {
  let container: HTMLElement
  let ctx: UiContext
  let project: ProjectRecord
  let task: TaskRecord
  let taskView: TaskViewState
  let projectView: ProjectViewState

  beforeEach(() => {
    document.body.innerHTML = ''
    container = document.createElement('div')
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
      // area + an unmapped `notes` are populated; estimate unset; an unchecked checkbox is empty.
      customProperties: { area: 'Headers', docs: 'false', notes: 'hand typed' },
    })
    const store = createMockStore({
      tasks: [task],
      projects: [project],
      settings: { customProperties: DEFS },
      dateFormat: 'MMM do, yyyy',
    })
    ctx = createMockUiContext({ store })
    taskView = { expandedSubtasks: new Set() }
    projectView = {
      search: '',
      groupBy: 'status',
      sortBy: 'custom',
      sortDir: 'asc',
      showCompleted: false,
      collapsedGroups: new Set(),
      expandedSubtasks: new Set(),
    }
  })

  afterEach(() => {
    closeAllPopovers()
    document.body.innerHTML = ''
  })

  const renderTask = (t: TaskRecord = ctx.store.getTask(task.lowerName)!) => renderTaskHeader(container, ctx, t, taskView)
  const renderProject = (p: ProjectRecord = ctx.store.getProject(project.lowerName)!) =>
    renderProjectHeader(container, ctx, p, projectView)
  const region = () => container.querySelector<HTMLElement>('[data-latm-header-props]')!
  const toggle = () => container.querySelector<HTMLButtonElement>('[data-latm-props-toggle]')!
  const pillKeys = () =>
    Array.from(container.querySelectorAll('[data-latm-header-pills] > [data-latm-header-pill]')).map((el) =>
      el.getAttribute('data-latm-header-pill')
    )
  /** Flips the record the way `updateEntityPropsExpanded`'s optimistic update does, then re-renders. */
  const setExpanded = (expanded: boolean, type: 'task' | 'project' = 'task') => {
    if (type === 'task') {
      ctx.store.upsertLocalEntity({ ...ctx.store.getTask(task.lowerName)!, propsExpanded: expanded })
      renderTask()
    } else {
      ctx.store.upsertLocalEntity({ ...ctx.store.getProject(project.lowerName)!, propsExpanded: expanded })
      renderProject()
    }
  }

  describe('collapsed (default)', () => {
    it('renders Task built-in pills in exact order on one row beside the top-right toggle', () => {
      renderTask()
      expect(region().getAttribute('data-latm-header-props')).toBe('collapsed')
      // Two grid cells: the pills row on the left, the toggle on the right (after the compact
      // form's `▸ Properties` toggle, RED-4, which takes no cell at Default width).
      const [sectionToggle, main, toggleCell] = Array.from(region().children)
      expect(sectionToggle!.hasAttribute('data-latm-props-section-toggle')).toBe(true)
      expect(main!.className).toBe('latm-header-props-main')
      expect(toggleCell!.className).toBe('latm-header-props-toggle-cell')
      expect(toggleCell!.firstElementChild).toBe(toggle())
      const row = main!.firstElementChild!
      expect(row.classList.contains('latm-meta-bar-single')).toBe(true)
      expect(pillKeys()).toEqual(['status', 'priority', 'project', 'dates', 'labels'])
      // Every pill is a direct child of the one single-line row (nothing nested to wrap).
      expect(row.children).toHaveLength(5)
      expect(container.querySelector('[data-latm-props-table]')).toBeNull()
    })

    it('renders Project built-in pills in exact order (no Project pill)', () => {
      renderProject()
      expect(pillKeys()).toEqual(['status', 'priority', 'dates', 'labels'])
      expect(region().lastElementChild!.firstElementChild).toBe(toggle())
    })

    it('shows no custom property pills in the header any more', () => {
      renderTask()
      expect(container.querySelector('[data-latm-cprop-pill]')).toBeNull()
      expect(container.querySelector('[data-latm-custom-properties]')).toBeNull()
      expect(container.querySelector('.latm-cprop-bar')).toBeNull()
      renderProject()
      expect(container.querySelector('[data-latm-cprop-pill]')).toBeNull()
    })

    it('keeps a long Project name whole in a capped pill: ticket ID kept, title cut then hidden by the fit', () => {
      renderTask()
      const pill = container.querySelector<HTMLElement>('[data-latm-header-pill="project"]')!
      expect(pill.classList.contains('latm-meta-pill-project')).toBe(true)
      const ticket = pill.querySelector<HTMLElement>('.latm-meta-pill-ticket')!
      const title = pill.querySelector<HTMLElement>('.latm-meta-pill-text')!
      expect(ticket.textContent).toBe('P-7')
      expect(ticket.hasAttribute('data-latm-fit-shrink')).toBe(false)
      expect(title.textContent).toBe(LONG_PROJECT_TITLE)
      // The title is cut with an ellipsis first (to one character), then dropped.
      expect(title.getAttribute('data-latm-fit-shrink')).toBe('1')
      expect(title.hasAttribute('data-latm-fit-drop')).toBe(true)
      expect(pill.title).toBe(`P-7 ${LONG_PROJECT_TITLE}`)
    })

    it('marks the Dates pill: the first date shrinks, then drops with the arrow; the second never', () => {
      renderTask()
      const pill = container.querySelector<HTMLElement>('[data-latm-header-pill="dates"]')!
      const first = pill.querySelector<HTMLElement>('[data-latm-date-side="first"]')!
      const second = pill.querySelector<HTMLElement>('[data-latm-date-side="second"]')!
      expect(first.getAttribute('data-latm-fit-shrink')).toBe('3')
      expect(first.hasAttribute('data-latm-fit-drop')).toBe(true)
      expect(pill.querySelector('.latm-date-range-arrow')!.hasAttribute('data-latm-fit-drop')).toBe(true)
      expect(second.hasAttribute('data-latm-fit-shrink')).toBe(false)
      expect(second.hasAttribute('data-latm-fit-drop')).toBe(false)
    })

    it('a compact Dates pill opens the second date wherever it is clicked', () => {
      renderTask()
      const pill = container.querySelector<HTMLElement>('[data-latm-header-pill="dates"]')!
      pill.setAttribute('data-latm-fit-compact', '')
      vi.spyOn(pill, 'getBoundingClientRect').mockReturnValue({ left: 0, width: 100, right: 100 } as DOMRect)
      pill.dispatchEvent(new MouseEvent('mousemove', { clientX: 5, bubbles: true }))
      expect(pill.getAttribute('data-latm-hover-side')).toBe('second')
    })

    it('the Labels pill is the last pill, fitted on the same row with a +N for the rest', () => {
      renderTask()
      const pill = container.querySelector<HTMLElement>('[data-latm-header-pill="labels"]')!
      expect(pill.classList.contains('latm-meta-pill-labels')).toBe(true)
      expect(pill.parentElement!.lastElementChild).toBe(pill)
    })

    it('the toggle shows the populated custom-property count and the expand tooltip', () => {
      renderTask()
      const btn = toggle()
      expect(btn.getAttribute('data-latm-props-toggle')).toBe('collapsed')
      expect(btn.getAttribute('aria-expanded')).toBe('false')
      expect(btn.classList.contains('latm-props-toggle-active')).toBe(false)
      expect(btn.title).toBe(PROPS_TOGGLE_EXPAND_TITLE)
      expect(btn.querySelector('svg')).toBeTruthy()
      // area + unmapped notes; not the unset estimate nor the unchecked checkbox.
      expect(btn.querySelector('[data-latm-props-toggle-count]')!.textContent).toBe('2')
      expect(btn.getAttribute('aria-label')).toBe('Show all properties (2 custom properties set)')

      // Project: sponsor only (a blank `area` is empty).
      renderProject()
      expect(toggle().querySelector('[data-latm-props-toggle-count]')!.textContent).toBe('1')
      expect(toggle().getAttribute('aria-label')).toBe('Show all properties (1 custom property set)')
    })

    it('shows 0 when no custom property is set', () => {
      ctx.store.updateGraphState({ customProperties: [] }, { persist: false })
      ctx.store.upsertLocalEntity({ ...ctx.store.getTask(task.lowerName)!, customProperties: {} })
      renderTask()
      expect(toggle().querySelector('[data-latm-props-toggle-count]')!.textContent).toBe('0')
    })
  })

  describe('toggle', () => {
    it('persists the flipped propsExpanded through updateEntityPropsExpanded', () => {
      renderTask()
      toggle().click()
      expect(ctx.mutations.updateEntityPropsExpanded).toHaveBeenCalledWith(ctx.store.getTask(task.lowerName), true)
      setExpanded(true)
      toggle().click()
      expect(ctx.mutations.updateEntityPropsExpanded).toHaveBeenLastCalledWith(
        expect.objectContaining({ lowerName: task.lowerName, propsExpanded: true }),
        false
      )
    })

    it('keeps clicks from reaching Logseq (no outliner mousedown)', () => {
      renderTask()
      const outer = vi.fn()
      container.addEventListener('mousedown', outer)
      container.addEventListener('click', outer)
      toggle().dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
      toggle().click()
      expect(outer).not.toHaveBeenCalled()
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

    it('gives keyboard focus back to the re-rendered toggle', async () => {
      renderTask()
      toggle().focus()
      toggle().click()
      setExpanded(true)
      await Promise.resolve()
      expect(document.activeElement).toBe(toggle())
      expect(toggle().getAttribute('data-latm-props-toggle')).toBe('expanded')
    })

    it('does not pull focus to the toggle on a later re-render after a no-op toggle', async () => {
      renderTask()
      toggle().focus()
      // The default mock write changes nothing in the store, so nothing re-renders.
      toggle().click()
      await Promise.resolve()
      await Promise.resolve()
      ;(document.activeElement as HTMLElement).blur()
      renderTask()
      await Promise.resolve()
      expect(document.activeElement).toBe(document.body)
    })

    it('does not steal focus when the toggle was not focused', async () => {
      renderTask()
      toggle().click()
      setExpanded(true)
      await Promise.resolve()
      expect(document.activeElement).toBe(document.body)
    })
  })

  describe('expanded (propsExpanded)', () => {
    it('morphs the left cell into the unified table; the toggle stays anchored in the right cell', () => {
      renderTask()
      const collapsedToggleCell = region().lastElementChild!
      expect(collapsedToggleCell.className).toBe('latm-header-props-toggle-cell')

      setExpanded(true)
      expect(region().getAttribute('data-latm-header-props')).toBe('expanded')
      const [, main, toggleCell] = Array.from(region().children)
      expect(toggleCell!.className).toBe('latm-header-props-toggle-cell')
      expect(toggleCell!.firstElementChild).toBe(toggle())
      expect(container.querySelector('[data-latm-header-pills]')).toBeNull()

      const table = main!.querySelector<HTMLElement>('[data-latm-props-table="task"]')!
      // 124px at Default width, from the region's CSS variable (96px in the compact form, RED-4).
      expect(table.style.getPropertyValue('--latm-props-label-width')).toBe('')
      expect(STYLES).toContain('--latm-props-label-width: 124px;')
      const rows = Array.from(table.querySelectorAll('[data-latm-prop-row]')).map((el) => el.getAttribute('data-latm-prop-row'))
      // Built-in rows first, then the populated custom rows (empty ones behind `+ N empty`).
      expect(rows).toEqual(['status', 'priority', 'project', 'dates', 'labels', 'cprop:area', 'cprop:notes'])
      expect(table.querySelector('[data-latm-props-empty-toggle]')!.textContent).toBe('+ 2 empty')

      const btn = toggle()
      expect(btn.getAttribute('aria-expanded')).toBe('true')
      expect(btn.classList.contains('latm-props-toggle-active')).toBe(true)
      expect(btn.title).toBe(PROPS_TOGGLE_COLLAPSE_TITLE)
      expect(btn.querySelector('[data-latm-props-toggle-count]')!.textContent).toBe('2')

      setExpanded(false)
      expect(region().getAttribute('data-latm-header-props')).toBe('collapsed')
      expect(container.querySelector('[data-latm-props-table]')).toBeNull()
      expect(pillKeys()).toEqual(['status', 'priority', 'project', 'dates', 'labels'])
    })

    it('renders the Project table without a Project row', () => {
      setExpanded(true, 'project')
      const rows = Array.from(container.querySelectorAll('[data-latm-props-table="project"] [data-latm-prop-row]')).map(
        (el) => el.getAttribute('data-latm-prop-row')
      )
      expect(rows).toEqual(['status', 'priority', 'dates', 'labels', 'cprop:sponsor'])
    })

    it('renders expanded straight from a record that was saved expanded (page revisit)', () => {
      renderTaskHeader(container, ctx, { ...task, propsExpanded: true }, { expandedSubtasks: new Set() })
      expect(region().getAttribute('data-latm-header-props')).toBe('expanded')
      expect(container.querySelector('[data-latm-props-table]')).toBeTruthy()
    })

    it('keeps the `+ N empty` choice for the view across re-renders (session-only)', () => {
      setExpanded(true)
      container.querySelector<HTMLButtonElement>('[data-latm-props-empty-toggle]')!.click()
      expect(taskView.propsShowEmpty).toBe(true)
      renderTask()
      expect(container.querySelector('[data-latm-cprop-row="estimate"]')).toBeTruthy()
      expect(container.querySelector('[data-latm-props-empty-toggle]')!.textContent).toBe('Hide 2 empty')
      // Never persisted: no write for it.
      expect(ctx.mutations.updateEntityPropsExpanded).not.toHaveBeenCalled()
    })

    it('custom rows still open their editors and write through updateCustomProperty', () => {
      taskView.propsShowEmpty = true
      setExpanded(true)
      container.querySelector<HTMLElement>('[data-latm-cprop-row="docs"]')!.click()
      expect(ctx.mutations.updateCustomProperty).toHaveBeenCalledWith(
        expect.objectContaining({ lowerName: task.lowerName }),
        'docs',
        true
      )
    })
  })

  describe('styles', () => {
    const rule = (selector: string) => {
      const start = STYLES.indexOf(`\n${selector} {`)
      expect(start).toBeGreaterThanOrEqual(0)
      return STYLES.slice(start, STYLES.indexOf('}', start))
    }

    it('lays the region out as a fixed two-cell grid and never wraps the pills row', () => {
      expect(rule('.latm-header-props')).toContain('grid-template-columns: minmax(0, 1fr) auto;')
      expect(rule('.latm-header-props')).toContain('align-items: start;')
      expect(rule('.latm-meta-bar-single')).toContain('flex-wrap: nowrap;')
      expect(rule('.latm-meta-bar-single > .latm-meta-pill-project')).toContain('max-width: 145px;')
      // No pill flex-shrinks; the row fit narrows a pill, and only its marked part is cut.
      expect(rule('.latm-meta-bar-single > .latm-meta-pill')).toContain('flex: 0 0 auto;')
      expect(
        rule(
          '.latm-meta-bar-single > .latm-meta-pill > [data-latm-fit-shrink],\n.latm-meta-bar-single > .latm-meta-pill[data-latm-fit-vanishing] > span'
        )
      ).toContain('text-overflow: ellipsis;')
      expect(rule('.latm-meta-bar-single > .latm-meta-pill[data-latm-fit-compact] > [data-latm-fit-drop]')).toContain(
        'display: none;'
      )
      // No fixed minimum widths: an empty Dates pill hugs `Dates`.
      expect(STYLES).not.toContain('min-width: 112px')
      expect(STYLES).not.toContain('min-width: 72px')
    })

    it('gives every pill on the row and the toggle one shared height', () => {
      expect(rule('.latm-header-props')).toContain('--latm-header-pill-height: 30px;')
      expect(rule('.latm-meta-bar-single > .latm-meta-pill')).toContain('height: var(--latm-header-pill-height);')
      expect(rule('.latm-side-panel-toggle,\n.latm-props-toggle')).toContain('height: var(--latm-header-pill-height, 30px);')
    })

    it('gives the side panel and table toggles one shared look', () => {
      const shared = rule('.latm-side-panel-toggle,\n.latm-props-toggle')
      expect(shared).toContain('background: var(--ls-primary-background-color, transparent);')
      expect(shared).toContain('transition: ')
      expect(rule('.latm-side-panel-toggle:hover,\n.latm-props-toggle:hover')).toContain('background: ')
      expect(STYLES).toContain('.latm-side-panel-toggle:focus-visible,\n.latm-props-toggle:focus-visible,')
      // The per-toggle rules hold geometry only.
      expect(rule('.latm-side-panel-toggle')).not.toMatch(/background|transition|border/)
    })

    it('has no styles left for the retired custom property pill bar', () => {
      expect(STYLES).not.toContain('.latm-cprop-bar')
      expect(STYLES).not.toContain('.latm-cprop-link-edit')
    })
  })
})
