// @vitest-environment jsdom
/**
 * RED-4: the compact form of the Task / Project header properties region
 * (`ui/headerPropertiesRegion.ts` + `ENTITY_COMPACT_HEADER_RULES` in `styles.ts`), used in any
 * entity mount below 350px wide, main view and Right Sidebar alike (the sidebar's
 * `.latm-entity-compact` never forces it): a full-width
 * `▸ Properties` arrow toggle directly above Tasks/Subtasks replaces the pills row and the table
 * toggle, hides every property while collapsed, reveals the unified table (96px labels) while
 * expanded, and flips the persisted `propsExpanded` (RED-2).
 *
 * jsdom cascades the stylesheet for `getComputedStyle(...).display` but ignores `@container`
 * rules: the tests emulate a mount below 350px by adding `ENTITY_COMPACT_HEADER_RULES` as a plain
 * stylesheet (`compactStyle`; dropped to emulate a wider mount), and check separately that
 * `STYLES` emits those rules only inside the `latm-entity` container query.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { CustomPropertyDef, ProjectRecord, TaskRecord } from '../model/types'
import { ENTITY_COMPACT_HEADER_QUERY, ENTITY_COMPACT_HEADER_RULES, STYLES } from '../styles'
import type { UiContext } from '../ui/context'
import {
  PROPS_SECTION_COLLAPSE_TITLE,
  PROPS_SECTION_EXPAND_TITLE,
  PROPS_SECTION_LABEL,
} from '../ui/headerPropertiesRegion'
import { closeAllPopovers } from '../ui/popoverManager'
import { renderProjectHeader, type ProjectViewState } from '../ui/projectHeader'
import { renderTaskHeader, type TaskViewState } from '../ui/taskHeader'
import {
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

describe('compact ▸ Properties section (RED-4)', () => {
  let style: HTMLStyleElement
  /** The compact rules as a plain stylesheet: the mount is "below 350px" while it is attached. */
  let compactStyle: HTMLStyleElement
  let sidebar: HTMLElement
  /** A Right Sidebar entity mount, as `PageViewManager.createEntityView(..., { compact: true })` builds it. */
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
    compactStyle = document.createElement('style')
    compactStyle.textContent = ENTITY_COMPACT_HEADER_RULES
    document.head.appendChild(compactStyle)
    sidebar = document.createElement('div')
    sidebar.id = 'right-sidebar'
    container = document.createElement('div')
    container.setAttribute('data-latm-mount', 'task-header')
    container.className = 'latm-entity-compact forbid-edit'
    sidebar.appendChild(container)
    document.body.appendChild(sidebar)

    project = createProjectRecord({
      numericId: 7,
      title: 'Launch',
      status: 'Active',
      priority: 'High',
      labels: ['Frontend'],
      customProperties: { sponsor: 'Ada', area: '' },
    })
    task = createTaskRecord({
      numericId: 3,
      title: 'Ship the sidebar',
      status: 'Todo',
      priority: 'Medium',
      project: project.originalName,
      scheduled: '2026-12-01',
      due: '2026-12-20',
      labels: ['Backend'],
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
    document.head.innerHTML = ''
    document.body.innerHTML = ''
  })

  const renderTask = () => renderTaskHeader(container, ctx, ctx.store.getTask(task.lowerName)!, taskView)
  const renderProject = () => {
    container.setAttribute('data-latm-mount', 'project-header')
    renderProjectHeader(container, ctx, ctx.store.getProject(project.lowerName)!, projectView)
  }
  const region = () => container.querySelector<HTMLElement>('[data-latm-header-props]')!
  const sectionToggle = () => container.querySelector<HTMLButtonElement>('[data-latm-props-section-toggle]')!
  const isShown = (el: Element | null): boolean => {
    for (let node = el; node && node !== document.documentElement; node = node.parentElement) {
      if (getComputedStyle(node).display === 'none') return false
    }
    return el !== null
  }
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
  const rowKeys = () =>
    Array.from(container.querySelectorAll('[data-latm-props-table] [data-latm-prop-row]')).map((el) =>
      el.getAttribute('data-latm-prop-row')
    )

  describe('placement and collapsed state (default)', () => {
    it('renders ▸ Properties directly above Subtasks, with no pills row or table toggle shown', () => {
      renderTask()
      const btn = sectionToggle()
      expect(region().firstElementChild).toBe(btn)
      expect(region().nextElementSibling!.classList.contains('latm-subtasks-card')).toBe(true)
      expect(btn.textContent).toBe(`${PROPS_SECTION_LABEL}(7)`)
      expect(btn.getAttribute('data-latm-props-section-toggle')).toBe('collapsed')
      expect(btn.getAttribute('aria-expanded')).toBe('false')
      expect(btn.title).toBe(PROPS_SECTION_EXPAND_TITLE)
      expect(btn.querySelector('svg')).toBeTruthy()

      expect(isShown(btn)).toBe(true)
      expect(isShown(container.querySelector('[data-latm-props-toggle]'))).toBe(false)
      expect(isShown(container.querySelector('[data-latm-header-pills]'))).toBe(false)
      // Collapsed hides every property: no built-in pill or custom value is visible.
      for (const pill of Array.from(container.querySelectorAll('[data-latm-header-pill]'))) {
        expect(isShown(pill)).toBe(false)
      }
      expect(container.querySelector('[data-latm-props-table]')).toBeNull()
    })

    it('renders ▸ Properties directly above the Project Tasks section', () => {
      renderProject()
      expect(region().firstElementChild).toBe(sectionToggle())
      expect(region().nextElementSibling!.classList.contains('latm-subtasks-card')).toBe(true)
      expect(isShown(sectionToggle())).toBe(true)
      expect(isShown(container.querySelector('[data-latm-props-toggle]'))).toBe(false)
      expect(isShown(container.querySelector('[data-latm-header-pills]'))).toBe(false)
    })

    it('the Right Sidebar is responsive: 350px or wider it shows the Default pills and table toggle', () => {
      compactStyle.remove()
      expect(container.classList.contains('latm-entity-compact')).toBe(true)
      renderTask()
      expect(isShown(sectionToggle())).toBe(false)
      expect(isShown(container.querySelector('[data-latm-props-toggle]'))).toBe(true)
      expect(isShown(container.querySelector('[data-latm-header-pills]'))).toBe(true)
    })

    it('keeps the (i) Page Info button beside ••• in the breadcrumb bar', () => {
      renderTask()
      const info = container.querySelector<HTMLButtonElement>('.latm-identity-row [data-latm-page-info-btn]')!
      expect(isShown(info)).toBe(true)
      info.click()
      expect(document.querySelector('[data-latm-mount="page-info-popover"]')).toBeTruthy()
    })
  })

  describe('Properties (N) counter (RED-9)', () => {
    const count = () => sectionToggle().querySelector<HTMLElement>('[data-latm-props-section-count]')!

    it('counts every populated built-in and custom property, collapsed and expanded', () => {
      renderTask()
      // Status, Priority, Project, Dates, Labels + area, unmapped notes (estimate unset, docs unchecked).
      expect(count().textContent).toBe('(7)')
      expect(count().getAttribute('data-latm-props-section-count')).toBe('7')
      expect(sectionToggle().getAttribute('aria-label')).toBe('Properties (7 properties set)')
      expect(isShown(count())).toBe(true)
      setExpanded(true)
      expect(count().textContent).toBe('(7)')
    })

    it('counts a Project without a Project row: Status, Priority, Labels, sponsor', () => {
      renderProject()
      expect(count().textContent).toBe('(4)')
      setExpanded(true, 'project')
      expect(count().textContent).toBe('(4)')
    })

    it('updates as properties are set or cleared (the header re-renders on every edit)', () => {
      const live = () => ctx.store.getTask(task.lowerName)!
      ctx.store.upsertLocalEntity({ ...live(), priority: null, project: null, labels: [], scheduled: null })
      renderTask()
      // Due alone still counts Dates once; area + notes.
      expect(count().textContent).toBe('(4)')
      ctx.store.upsertLocalEntity({ ...live(), due: null, customProperties: { docs: 'true' } })
      renderTask()
      // Status + the checked checkbox.
      expect(count().textContent).toBe('(2)')
      expect(sectionToggle().getAttribute('aria-label')).toBe('Properties (2 properties set)')
      ctx.store.upsertLocalEntity({ ...live(), customProperties: {} })
      setExpanded(true)
      expect(count().textContent).toBe('(1)')
      expect(sectionToggle().getAttribute('aria-label')).toBe('Properties (1 property set)')
    })

    it('leaves the 350px-or-wider table toggle badge counting custom properties only', () => {
      compactStyle.remove()
      renderTask()
      const badge = container.querySelector<HTMLElement>('[data-latm-props-toggle-count]')!
      expect(isShown(badge)).toBe(true)
      expect(badge.textContent).toBe('2')
      expect(isShown(count())).toBe(false)
    })
  })

  describe('toggling', () => {
    it('persists the flipped propsExpanded through updateEntityPropsExpanded', () => {
      renderTask()
      sectionToggle().click()
      expect(ctx.mutations.updateEntityPropsExpanded).toHaveBeenCalledWith(ctx.store.getTask(task.lowerName), true)
      setExpanded(true)
      sectionToggle().click()
      expect(ctx.mutations.updateEntityPropsExpanded).toHaveBeenLastCalledWith(
        expect.objectContaining({ lowerName: task.lowerName, propsExpanded: true }),
        false
      )
      expect(ctx.mutations.updateEntityPropsExpanded).toHaveBeenCalledTimes(2)
    })

    it('persists for Projects too', () => {
      renderProject()
      sectionToggle().click()
      expect(ctx.mutations.updateEntityPropsExpanded).toHaveBeenCalledWith(ctx.store.getProject(project.lowerName), true)
    })

    it('keeps clicks from reaching Logseq (no outliner mousedown)', () => {
      renderTask()
      let reached = 0
      sidebar.addEventListener('mousedown', () => reached++)
      sidebar.addEventListener('click', () => reached++)
      sectionToggle().dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
      sectionToggle().click()
      expect(reached).toBe(0)
    })

    it('gives keyboard focus back to the re-rendered ▸ Properties toggle (not the hidden table toggle)', async () => {
      renderTask()
      sectionToggle().focus()
      sectionToggle().click()
      setExpanded(true)
      await Promise.resolve()
      expect(document.activeElement).toBe(sectionToggle())
      expect(sectionToggle().getAttribute('data-latm-props-section-toggle')).toBe('expanded')
    })
  })

  describe('focus with the same entity open twice', () => {
    it('gives focus back to the visible toggle even when a hidden twin re-renders first', async () => {
      // The main view's header for the same Task, its ▸ Properties toggle hidden (as at Default
      // width; emulated by a hidden ancestor since jsdom ignores @container).
      const hidden = document.createElement('div')
      hidden.style.display = 'none'
      const mainView = document.createElement('div')
      mainView.setAttribute('data-latm-mount', 'task-header')
      hidden.appendChild(mainView)
      document.body.prepend(hidden)
      const mainState: TaskViewState = { expandedSubtasks: new Set() }
      renderTaskHeader(mainView, ctx, ctx.store.getTask(task.lowerName)!, mainState)
      renderTask()

      sectionToggle().focus()
      sectionToggle().click()
      ctx.store.upsertLocalEntity({ ...ctx.store.getTask(task.lowerName)!, propsExpanded: true })
      renderTaskHeader(mainView, ctx, ctx.store.getTask(task.lowerName)!, mainState)
      renderTask()
      await Promise.resolve()
      expect(document.activeElement).toBe(sectionToggle())
      expect(sectionToggle().getAttribute('data-latm-props-section-toggle')).toBe('expanded')
    })

    it.each([true, false])('focus stays in the view it was used in (other view renders first: %s)', async (otherFirst) => {
      // Same width, so both views show the same toggle: only the owner tells them apart.
      const other = document.createElement('div')
      document.body.append(other)
      const otherState: TaskViewState = { expandedSubtasks: new Set() }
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

    it('a hidden toggle never takes focus', async () => {
      container.style.display = 'none'
      renderTask()
      sectionToggle().focus()
      sectionToggle().click()
      setExpanded(true)
      await Promise.resolve()
      expect(document.activeElement).not.toBe(sectionToggle())
    })
  })

  describe('expanded', () => {
    it('reveals every built-in and custom property in the unified table with compact labels', () => {
      setExpanded(true)
      const btn = sectionToggle()
      expect(btn.getAttribute('aria-expanded')).toBe('true')
      expect(btn.title).toBe(PROPS_SECTION_COLLAPSE_TITLE)
      // Still no table toggle or pills row in the compact form.
      expect(isShown(container.querySelector('[data-latm-props-toggle]'))).toBe(false)
      expect(container.querySelector('[data-latm-header-pills]')).toBeNull()

      const table = container.querySelector<HTMLElement>('[data-latm-props-table="task"]')!
      expect(isShown(table)).toBe(true)
      // The table sits below the arrow toggle, inside the region, above Subtasks.
      expect(btn.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      // The label column width is CSS-only, so the breakpoint never re-renders.
      expect(table.style.getPropertyValue('--latm-props-label-width')).toBe('')
      expect(rowKeys()).toEqual(['status', 'priority', 'project', 'dates', 'labels', 'cprop:area', 'cprop:notes'])
      const emptyToggle = table.querySelector<HTMLButtonElement>('[data-latm-props-empty-toggle]')!
      expect(emptyToggle.textContent).toBe('+ 2 empty')

      emptyToggle.click()
      expect(taskView.propsShowEmpty).toBe(true)
      expect(container.querySelector('[data-latm-props-empty-toggle]')!.textContent).toBe('Hide 2 empty')
      expect(rowKeys()).toContain('cprop:estimate')
    })

    it('renders the Project table without a Project row', () => {
      setExpanded(true, 'project')
      expect(rowKeys()).toEqual(['status', 'priority', 'dates', 'labels', 'cprop:sponsor'])
    })

    it('collapsing hides every property again', () => {
      setExpanded(true)
      expect(container.querySelector('[data-latm-props-table]')).toBeTruthy()
      setExpanded(false)
      expect(container.querySelector('[data-latm-props-table]')).toBeNull()
      expect(sectionToggle().getAttribute('aria-expanded')).toBe('false')
      expect(isShown(container.querySelector('[data-latm-header-pills]'))).toBe(false)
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

  describe('styles', () => {
    it('makes the entity mounts the latm-entity size container', () => {
      expect(STYLES).toMatch(
        /:is\(\[data-latm-mount="task-header"\], \[data-latm-mount="project-header"\]\) \{\n {2}container: latm-entity \/ inline-size;/
      )
    })

    it('applies the compact rules only below 350px, never just for the Right Sidebar', () => {
      expect(ENTITY_COMPACT_HEADER_QUERY).toBe('@container latm-entity (width < 350px)')
      expect(STYLES).toContain(`${ENTITY_COMPACT_HEADER_QUERY} {\n${ENTITY_COMPACT_HEADER_RULES}\n}`)
      // Last in STYLES: the compact rules have the same specificity as the base rules they
      // override, so they must come after every one of them.
      expect(STYLES.trimEnd().endsWith(`${ENTITY_COMPACT_HEADER_QUERY} {\n${ENTITY_COMPACT_HEADER_RULES}\n}`)).toBe(true)
      // Emitted once, inside the query; no sidebar-scoped copy of any compact header rule.
      expect(STYLES.split(ENTITY_COMPACT_HEADER_RULES)).toHaveLength(2)
      expect(STYLES).not.toMatch(/\.latm-entity-compact [^{]*\.latm-(entity-header|entity-title|header-props|props-section-toggle|meta-pill|meta-bar|subtasks-card)\b/)
    })

    it('compact rules: 18px title, compact padding, 96px labels, arrow shown, pills and table toggle hidden', () => {
      const css = ENTITY_COMPACT_HEADER_RULES
      const rule = (selector: string) => {
        const start = css.indexOf(`\n${selector}`)
        expect(start).toBeGreaterThanOrEqual(0)
        return css.slice(start, css.indexOf('}', start))
      }
      expect(rule('.latm-entity-title,')).toContain('font-size: 18px;')
      expect(rule('.latm-entity-header {')).toContain('padding: var(--latm-header-pad-top, 10px) 12px 10px;')
      expect(rule('.latm-header-props {')).toContain('--latm-props-label-width: 96px;')
      expect(rule('.latm-header-props {')).toContain('display: block;')
      expect(rule('.latm-props-section-toggle {')).toContain('display: flex;')
      expect(rule('.latm-header-props-toggle-cell,')).toContain('display: none;')
      expect(css).toContain('.latm-header-props[data-latm-header-props="collapsed"] > .latm-header-props-main {\n  display: none;')
    })

    it('compact rules pack the Properties and Tasks/Subtasks rows tighter', () => {
      const css = ENTITY_COMPACT_HEADER_RULES
      const rule = (selector: string) => {
        const start = css.indexOf(`\n${selector} {`)
        expect(start).toBeGreaterThanOrEqual(0)
        return css.slice(start, css.indexOf('}', start))
      }
      expect(rule('.latm-header-props')).toContain('padding-top: 4px;')
      expect(rule('.latm-props-section-toggle')).toContain('padding: 2px 0;')
      expect(rule('.latm-subtasks-card')).toContain('margin-top: 6px;')
      expect(rule('.latm-subtasks-card')).toContain('padding-top: 6px;')
    })

    it('gives ▸ Properties the same text as the Tasks/Subtasks header row', () => {
      const declarations = (selector: string) => {
        const start = STYLES.indexOf(`\n${selector} {`)
        expect(start).toBeGreaterThanOrEqual(0)
        const body = STYLES.slice(start, STYLES.indexOf('}', start))
        return ['font-size', 'font-weight', 'color'].map((prop) => body.match(new RegExp(`\\n  ${prop}: ([^;]+);`))?.[1])
      }
      const subtasks = declarations('.latm-tasks-section-header')
      expect(subtasks.every(Boolean)).toBe(true)
      expect(declarations('.latm-props-section-toggle')).toEqual(subtasks)
    })

    it('hides the arrow toggle at Default width', () => {
      const start = STYLES.indexOf('\n.latm-props-section-toggle {')
      expect(STYLES.slice(start, STYLES.indexOf('}', start))).toContain('display: none;')
    })
  })
})
