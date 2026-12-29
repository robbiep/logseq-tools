// @vitest-environment jsdom
/**
 * RED-2: the unified single-column Properties table (`ui/entityPropertiesTable.ts`): built-in
 * rows in fixed order, hairline divider, custom rows (incl. U-43 unmapped), the session-only
 * `+ N empty` / `Hide N empty` toggle, and every row's editor / link interactions.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CustomPropertyDef, ProjectRecord, TaskRecord } from '../model/types'
import type { UiContext } from '../ui/context'
import {
  openEntityDatesDialog,
  openEntityLabelsDialog,
  openEntityPriorityDialog,
  openEntityStatusDialog,
  openTaskProjectDialog,
} from '../ui/entityPropertyDialogs'
import { STYLES } from '../styles'
import { renderEntityPropertiesTable } from '../ui/entityPropertiesTable'
import { renderEntityRail } from '../ui/entityRail'
import { closeAllPopovers } from '../ui/popoverManager'
import { createMockStore, createMockUiContext, createProjectRecord, createTaskRecord } from './helpers/factories'

// The shared single-entity dialogs are spied (their own behavior is covered elsewhere);
// `latestEntity` stays real.
vi.mock('../ui/entityPropertyDialogs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../ui/entityPropertyDialogs')>()
  return {
    ...actual,
    openEntityStatusDialog: vi.fn(),
    openEntityPriorityDialog: vi.fn(),
    openTaskProjectDialog: vi.fn(),
    openEntityDatesDialog: vi.fn(),
    openEntityLabelsDialog: vi.fn(),
  }
})

const DEFS: CustomPropertyDef[] = [
  { key: 'url', label: 'Spec URL', type: 'link', appliesTo: 'both' },
  { key: 'area', label: 'Area', type: 'select', appliesTo: 'both', options: [{ value: 'Headers', color: '#3b82f6' }] },
  { key: 'estimate', label: 'Estimate', type: 'number', appliesTo: 'task' },
  { key: 'owners', label: 'Owners', type: 'page-link', appliesTo: 'both', multiple: true },
  { key: 'browsers', label: 'Browsers', type: 'multi-select', appliesTo: 'both' },
  { key: 'qa', label: 'QA Date', type: 'date', appliesTo: 'both' },
  { key: 'docs', label: 'Docs Updated', type: 'checkbox', appliesTo: 'both' },
  { key: 'sponsor', label: 'Sponsor', type: 'text', appliesTo: 'project' },
]

const LONG_PAGES = ['Alpha page with a long name', 'Beta page with a long name', 'Gamma page', 'Delta page']

describe('unified Properties table (RED-2)', () => {
  let ctx: UiContext
  let task: TaskRecord
  let project: ProjectRecord
  let container: HTMLElement

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 17, 9, 0))
    project = createProjectRecord({ numericId: 3, title: 'Launch', status: 'Active' })
    task = createTaskRecord({
      numericId: 1,
      title: 'Alpha',
      status: 'TODO',
      priority: 'High',
      project: project.originalName,
      scheduled: '2026-12-01',
      due: '2026-12-10',
      labels: ['ui', 'bug'],
      customProperties: {
        url: '[Spec](https://example.com/very/long/spec/url)',
        area: 'Headers',
        estimate: '3',
        owners: LONG_PAGES.map((p) => `[[${p}]]`).join(', '),
        browsers: 'Electron, macOS, Linux, Windows, Mobile',
        docs: 'false',
        notes: 'hand-typed',
      },
    })
    const store = createMockStore({
      tasks: [task],
      projects: [project],
      settings: { customProperties: DEFS },
      dateFormat: 'yyyy-MM-dd',
    })
    ctx = createMockUiContext({ store })
    container = document.createElement('div')
    document.body.appendChild(container)
    vi.mocked(openEntityStatusDialog).mockClear()
    vi.mocked(openEntityPriorityDialog).mockClear()
    vi.mocked(openTaskProjectDialog).mockClear()
    vi.mocked(openEntityDatesDialog).mockClear()
    vi.mocked(openEntityLabelsDialog).mockClear()
  })

  afterEach(() => {
    closeAllPopovers()
    document.body.innerHTML = ''
    vi.useRealTimers()
  })

  const render = (entity: TaskRecord | ProjectRecord, opts = {}) => {
    const table = renderEntityPropertiesTable(ctx, entity, opts)
    container.replaceChildren(table)
    return table
  }
  const rowKeys = (root: HTMLElement) =>
    Array.from(root.querySelectorAll('[data-latm-prop-row]')).map((r) => r.getAttribute('data-latm-prop-row'))
  const row = (root: HTMLElement, key: string) => root.querySelector<HTMLElement>(`[data-latm-prop-row="${key}"]`)!
  const value = (root: HTMLElement, key: string) => row(root, key).querySelector<HTMLElement>('.latm-props-value')!
  const toggle = (root: HTMLElement) => root.querySelector<HTMLButtonElement>('[data-latm-props-empty-toggle]')

  describe('layout', () => {
    it('renders Task built-in rows in exact order, a divider, populated custom rows, then the empty toggle', () => {
      const table = render(task)
      expect(table.getAttribute('data-latm-props-table')).toBe('task')
      expect(table.classList.contains('forbid-edit')).toBe(true)

      const builtIn = table.querySelector<HTMLElement>('[data-latm-props-builtin]')!
      expect(rowKeys(builtIn)).toEqual(['status', 'priority', 'project', 'dates', 'labels'])
      expect(Array.from(builtIn.querySelectorAll('.latm-props-label-text')).map((l) => l.textContent)).toEqual([
        'Status',
        'Priority',
        'Project',
        'Dates',
        'Labels',
      ])
      // Below the divider: the built-in rows without a header pill, then the custom ones.
      expect(builtIn.nextElementSibling?.getAttribute('role')).toBe('separator')
      expect(rowKeys(table).slice(5, 7)).toEqual(['parent', 'cprop:url'])

      // Populated custom rows in definition order, then the unmapped Text property (U-43);
      // the empty date and the unchecked checkbox are collapsed.
      const custom = table.querySelector<HTMLElement>('[data-latm-props-custom]')!
      expect(rowKeys(custom)).toEqual([
        'cprop:url',
        'cprop:area',
        'cprop:estimate',
        'cprop:owners',
        'cprop:browsers',
        'cprop:notes',
      ])
      expect(row(table, 'cprop:notes').hasAttribute('data-latm-cprop-unmapped')).toBe(true)
      expect(row(table, 'cprop:url').hasAttribute('data-latm-cprop-unmapped')).toBe(false)
      expect(toggle(table)!.textContent).toBe('+ 2 empty')
      expect(table.lastElementChild).toBe(toggle(table))
    })

    it('omits Project on Projects and applies project-only definitions', () => {
      const p = { ...project, customProperties: { sponsor: 'Ada' } }
      const table = render(p)
      expect(rowKeys(table.querySelector('[data-latm-props-builtin]')!)).toEqual(['status', 'priority', 'dates', 'labels'])
      expect(rowKeys(table.querySelector('[data-latm-props-custom]')!)).toEqual(['cprop:sponsor'])
      // url, area, owners, browsers, qa and docs are all empty.
      expect(toggle(table)!.textContent).toBe('+ 6 empty')
    })

    it('has nothing below the pill properties of a Project when no custom property applies', () => {
      ctx.store.updateGraphState({ customProperties: [] }, { persist: false })
      // A Task keeps the divider for its Parent row.
      const taskTable = render({ ...task, customProperties: {} })
      expect(taskTable.querySelector('[role="separator"]')).toBeTruthy()
      expect(rowKeys(taskTable).at(-1)).toBe('parent')
      expect(toggle(taskTable)).toBeNull()

      const table = render({ ...project, customProperties: {} })
      expect(table.querySelector('.latm-props-divider')).toBeNull()
      expect(table.querySelector('[data-latm-props-custom]')).toBeNull()
      expect(toggle(table)).toBeNull()
    })

    it('keeps the divider and toggle when every custom property is empty', () => {
      const table = render({ ...task, customProperties: { docs: 'no' } })
      expect(table.querySelector('.latm-props-divider')).toBeTruthy()
      expect(table.querySelector('[data-latm-props-custom]')).toBeNull()
      expect(toggle(table)!.textContent).toBe('+ 7 empty')
    })
  })

  describe('+ N empty toggle (session-only)', () => {
    it('shows and hides empty rows in place, treating an unchecked checkbox as empty', () => {
      const onToggleShowEmpty = vi.fn()
      const table = render(task, { onToggleShowEmpty })
      expect(row(table, 'cprop:qa')).toBeNull()
      expect(row(table, 'cprop:docs')).toBeNull()

      toggle(table)!.click()
      expect(onToggleShowEmpty).toHaveBeenLastCalledWith(true)
      expect(toggle(table)!.textContent).toBe('Hide 2 empty')
      expect(toggle(table)!.getAttribute('aria-expanded')).toBe('true')
      expect(document.activeElement).toBe(toggle(table))
      // Every row in definition order; empty ones are marked.
      expect(rowKeys(table.querySelector('[data-latm-props-custom]')!)).toEqual([
        'cprop:url',
        'cprop:area',
        'cprop:estimate',
        'cprop:owners',
        'cprop:browsers',
        'cprop:qa',
        'cprop:docs',
        'cprop:notes',
      ])
      for (const key of ['cprop:qa', 'cprop:docs']) {
        expect(row(table, key).classList.contains('latm-props-row-empty')).toBe(true)
        expect(row(table, key).getAttribute('data-latm-cprop-empty')).toBe('true')
      }
      expect(value(table, 'cprop:qa').textContent).toBe('Empty')
      // Just the box, no text next to it.
      expect(value(table, 'cprop:docs').textContent).toBe('')
      expect(value(table, 'cprop:docs').querySelector('.latm-cprop-checkbox')).toBeTruthy()
      expect(value(table, 'cprop:docs').querySelector('.latm-cprop-checkbox-checked')).toBeNull()

      toggle(table)!.click()
      expect(onToggleShowEmpty).toHaveBeenLastCalledWith(false)
      expect(toggle(table)!.textContent).toBe('+ 2 empty')
      expect(row(table, 'cprop:qa')).toBeNull()
    })

    describe('properties with "Hide when empty" off (T-21318)', () => {
      const showWhenEmpty = (...keys: string[]) => {
        ctx.store.settings.customProperties = DEFS.map((d) =>
          keys.includes(d.key) ? { ...d, hideWhenEmpty: false as const } : d
        )
      }

      it('show while empty, in their usual position and editable; the count leaves them out', () => {
        showWhenEmpty('qa')
        const table = render(task)
        expect(rowKeys(table.querySelector('[data-latm-props-custom]')!)).toEqual([
          'cprop:url',
          'cprop:area',
          'cprop:estimate',
          'cprop:owners',
          'cprop:browsers',
          'cprop:qa',
          'cprop:notes',
        ])
        expect(value(table, 'cprop:qa').textContent).toBe('Empty')
        expect(toggle(table)!.textContent).toBe('+ 1 empty')

        value(table, 'cprop:qa').click()
        expect(document.querySelector('[data-latm-mount="date-popover"]')).toBeTruthy()

        toggle(table)!.click()
        expect(toggle(table)!.textContent).toBe('Hide 1 empty')
        expect(row(table, 'cprop:docs')).toBeTruthy()
        toggle(table)!.click()
        expect(row(table, 'cprop:qa')).toBeTruthy()
        expect(row(table, 'cprop:docs')).toBeNull()
      })

      it('leave no toggle when no other property is empty, an unchecked checkbox included', () => {
        showWhenEmpty('qa', 'docs')
        const table = render(task)
        expect(row(table, 'cprop:docs')).toBeTruthy()
        expect(toggle(table)).toBeNull()
      })

      it('stay when their value is cleared, unlike the others', () => {
        showWhenEmpty('estimate')
        const { estimate: _estimate, area: _area, ...rest } = task.customProperties
        const table = render({ ...task, customProperties: rest })
        expect(row(table, 'cprop:estimate')).toBeTruthy()
        expect(row(table, 'cprop:area')).toBeNull()
      })
    })

    it('spans the full table width with left-aligned text in both states (RED-16)', () => {
      const style = document.createElement('style')
      style.textContent = STYLES
      document.head.appendChild(style)
      try {
        const table = render(task)
        for (const label of ['+ 2 empty', 'Hide 2 empty']) {
          const btn = toggle(table)!
          expect(btn.textContent).toBe(label)
          const cs = getComputedStyle(btn)
          expect(cs.display).toBe('block')
          expect(cs.width).toBe('100%')
          expect(cs.alignSelf).toBe('stretch')
          expect(cs.boxSizing).toBe('border-box')
          expect(cs.textAlign).toBe('left')
          btn.click()
        }
      } finally {
        style.remove()
      }
    })

    it('re-renders from the record as the store holds it now', () => {
      const table = render(task)
      ctx.store.upsertLocalEntity({ ...task, customProperties: { ...task.customProperties, estimate: '8' } })
      toggle(table)!.click()
      expect(value(table, 'cprop:estimate').textContent).toBe('8')
    })

    it('starts expanded when the view says so; a checked checkbox is populated', () => {
      const checked = { ...task, customProperties: { ...task.customProperties, docs: 'true' } }
      const table = render(checked, { showEmpty: true })
      expect(toggle(table)!.textContent).toBe('Hide 1 empty')
      expect(row(table, 'cprop:docs').hasAttribute('data-latm-cprop-empty')).toBe(false)
      // Just the box, no text next to it.
      expect(value(table, 'cprop:docs').textContent).toBe('')
      expect(value(table, 'cprop:docs').querySelector('.latm-cprop-checkbox')).toBeTruthy()
      expect(value(table, 'cprop:docs').querySelector('.latm-cprop-checkbox-checked')).toBeTruthy()
      expect(row(table, 'cprop:docs').querySelector('.latm-props-label')!.getAttribute('aria-checked')).toBe('true')
    })
  })

  describe('built-in rows', () => {
    it('show their values and open the shared entity dialogs anchored on the value cell', () => {
      const table = render(task)
      expect(value(table, 'status').textContent).toBe('TODO')
      expect(value(table, 'priority').textContent).toBe('High')
      expect(value(table, 'project').textContent).toBe('P-3 Launch')
      expect(value(table, 'project').querySelector('.latm-props-text')!.getAttribute('title')).toBe('P-3 Launch')
      expect(Array.from(value(table, 'labels').querySelectorAll('[data-latm-label-pill]')).map((c) => c.textContent)).toEqual([
        'ui',
        'bug',
      ])

      value(table, 'status').click()
      expect(openEntityStatusDialog).toHaveBeenCalledWith(ctx, task, value(table, 'status'))
      // A click on the label works the same way (the whole row is the control).
      row(table, 'priority').querySelector<HTMLButtonElement>('.latm-props-label')!.click()
      expect(openEntityPriorityDialog).toHaveBeenCalledWith(ctx, task, value(table, 'priority'))
      value(table, 'project').click()
      expect(openTaskProjectDialog).toHaveBeenCalledWith(ctx, task, value(table, 'project'))
      value(table, 'labels').querySelector<HTMLElement>('[data-latm-label-pill]')!.click()
      expect(openEntityLabelsDialog).toHaveBeenCalledWith(ctx, task, value(table, 'labels'))
    })

    it('open the dialogs for the record as the store holds it now', () => {
      const table = render(task)
      const edited = { ...task, priority: 'Low' as const }
      ctx.store.upsertLocalEntity(edited)
      value(table, 'priority').click()
      expect(openEntityPriorityDialog).toHaveBeenCalledWith(ctx, edited, value(table, 'priority'))
    })

    it('shows muted Empty for unset values', () => {
      const bare = { ...task, priority: null, project: null, scheduled: null, due: null, labels: [] }
      const table = render(bare)
      for (const key of ['priority', 'project', 'dates', 'labels']) {
        expect(value(table, key).querySelector('.latm-props-empty-value')!.textContent).toBe('Empty')
      }
      expect(value(table, 'dates').getAttribute('title')).toBe('Set dates')
    })

    it('Dates is the U-67 range control: each half opens its side, the label opens the delivery side', () => {
      const table = render(task)
      const dates = value(table, 'dates')
      expect(dates.tagName).toBe('BUTTON')
      expect(dates.classList.contains('latm-date-range')).toBe(true)
      expect(dates.querySelector('[data-latm-date-side="first"]')!.textContent).toBe('Dec 1')
      expect(dates.querySelector('[data-latm-date-side="second"]')!.textContent).toBe('Dec 10')
      // Dec 10 is before today (Dec 17) and TODO is an open status: overdue.
      expect(dates.classList.contains('latm-props-value-overdue')).toBe(true)

      // Keyboard-style clicks (no layout in jsdom) pick the side span that was hit.
      dates.querySelector<HTMLElement>('[data-latm-date-side="first"]')!.click()
      expect(openEntityDatesDialog).toHaveBeenLastCalledWith(ctx, task, dates, 'first')
      dates.querySelector<HTMLElement>('[data-latm-date-side="second"]')!.click()
      expect(openEntityDatesDialog).toHaveBeenLastCalledWith(ctx, task, dates, 'second')
      row(table, 'dates').querySelector<HTMLButtonElement>('.latm-props-label')!.click()
      expect(openEntityDatesDialog).toHaveBeenLastCalledWith(ctx, task, dates, 'second')

      // A real pointer click is mapped by its x position (left half → first side).
      vi.spyOn(dates, 'getBoundingClientRect').mockReturnValue({ left: 100, width: 100 } as DOMRect)
      dates.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1, clientX: 120 }))
      expect(openEntityDatesDialog).toHaveBeenLastCalledWith(ctx, task, dates, 'first')
      dates.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 180 }))
      expect(dates.getAttribute('data-latm-hover-side')).toBe('second')
    })

    it('a closed status or a future date is not overdue', () => {
      const done = render({ ...task, status: 'Complete' })
      expect(value(done, 'dates').classList.contains('latm-props-value-overdue')).toBe(false)
      const future = render({ ...task, due: '2026-12-31' })
      expect(value(future, 'dates').classList.contains('latm-props-value-overdue')).toBe(false)
    })
  })

  describe('custom rows', () => {
    const popover = () => document.querySelector('[data-latm-mount="custom-property-popover"]')

    it('a checkbox row toggles directly', () => {
      const table = render(task, { showEmpty: true })
      row(table, 'cprop:docs').click()
      expect(ctx.mutations.updateCustomProperty).toHaveBeenCalledWith(task, 'docs', true)
      expect(popover()).toBeNull()
    })

    it('opens the type editor with F1.6 actions; an unmapped row opens Text without the filter', () => {
      ctx = createMockUiContext({ store: ctx.store, openHubTempView: vi.fn() })
      const table = render(task)
      value(table, 'cprop:estimate').click()
      expect(popover()!.querySelector('[data-latm-cprop-input="estimate"]')).toBeTruthy()
      expect(popover()!.querySelector('[data-latm-prop-action="filter"]')).toBeTruthy()

      row(table, 'cprop:notes').querySelector<HTMLButtonElement>('.latm-props-label')!.click()
      const input = popover()!.querySelector<HTMLInputElement>('[data-latm-cprop-input="notes"]')!
      expect(input.value).toBe('hand-typed')
      expect(popover()!.querySelector('[data-latm-prop-action]')).toBeNull()
    })

    it('an empty row opens its editor too', () => {
      const table = render(task, { showEmpty: true })
      value(table, 'cprop:qa').querySelector<HTMLElement>('.latm-props-empty-value')!.click()
      expect(document.querySelector('[data-latm-mount="date-popover"]')).toBeTruthy()
    })

    it('a safe link is a real <a> on one line with the URL in its tooltip; the rest of the row edits', () => {
      const table = render(task)
      const a = value(table, 'cprop:url').querySelector<HTMLAnchorElement>('a.latm-props-link')!
      expect(a.getAttribute('href')).toBe('https://example.com/very/long/spec/url')
      expect(a.target).toBe('_blank')
      expect(a.textContent).toBe('Spec')
      expect(a.title).toBe('Spec\nhttps://example.com/very/long/spec/url')
      a.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
      expect(popover()).toBeNull()

      row(table, 'cprop:url').querySelector<HTMLButtonElement>('.latm-props-label')!.click()
      expect(popover()!.querySelector('[data-latm-cprop-input="url"]')).toBeTruthy()
    })

    describe('URLs in text values (T-21257)', () => {
      const NOTES = 'Spec: www.example.com/a, then [the doc](https://example.com/b).'
      const links = (root: HTMLElement, key: string) => Array.from(value(root, key).querySelectorAll('a'))
      const click = (el: Element) => {
        const e = new MouseEvent('click', { bubbles: true, cancelable: true })
        el.dispatchEvent(e)
        return e
      }

      it('offer to copy their URL on right-click, without opening the editor (T-21321)', () => {
        const text = 'www.google.com/a and [google](www.google.com/b)'
        const urls = ['https://www.google.com/a', 'https://www.google.com/b']
        const tables = [
          { root: render({ ...task, customProperties: { notes: text } }), key: 'cprop:notes' },
          { root: render({ ...project, customProperties: { sponsor: text } }), key: 'cprop:sponsor' },
        ]
        for (const { root, key } of tables) {
          vi.mocked(ctx.copyToClipboard).mockClear()
          container.replaceChildren(root)
          for (const a of links(root, key)) {
            a.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 }))
            click(document.querySelector('[data-latm-mount="link-context-menu"] [role="menuitem"]')!)
          }
          expect(vi.mocked(ctx.copyToClipboard).mock.calls).toEqual(urls.map((url) => [url]))
          expect(popover()).toBeNull()
        }
      })

      it('are external links between the plain text, in unmapped and configured properties', () => {
        const tables = [
          { root: render({ ...task, customProperties: { notes: NOTES } }), key: 'cprop:notes' },
          { root: render({ ...project, customProperties: { sponsor: NOTES } }), key: 'cprop:sponsor' },
        ]
        for (const { root, key } of tables) {
          expect(value(root, key).textContent).toBe('Spec: www.example.com/a, then the doc.')
          expect(links(root, key).map((a) => [a.textContent, a.getAttribute('href'), a.target, a.rel])).toEqual([
            ['www.example.com/a', 'https://www.example.com/a', '_blank', 'noopener noreferrer'],
            ['the doc', 'https://example.com/b', '_blank', 'noopener noreferrer'],
          ])
          // The tooltip has the whole stored value.
          expect(value(root, key).querySelector('.latm-props-text')!.getAttribute('title')).toBe(NOTES)
        }
      })

      it('show a label with its URL in the tooltip, and a bare URL alone', () => {
        const table = render({ ...task, customProperties: { notes: NOTES } })
        expect(links(table, 'cprop:notes').map((a) => a.title)).toEqual([
          'https://www.example.com/a',
          'the doc\nhttps://example.com/b',
        ])
      })

      it('scroll the value back once focus leaves a cut-off link', () => {
        const table = render({ ...task, customProperties: { notes: NOTES } })
        const text = value(table, 'cprop:notes').querySelector('.latm-props-text')!
        links(table, 'cprop:notes')[1].focus()
        // jsdom has no layout: what a browser does to show the focused link.
        text.scrollLeft = 200
        row(table, 'cprop:notes').querySelector<HTMLElement>('.latm-props-label')!.focus()
        expect(text.scrollLeft).toBe(0)
      })

      it('are links in the side panel rail too', () => {
        renderEntityRail(container, ctx, { ...task, customProperties: { notes: NOTES } }, {})
        expect(links(container, 'cprop:notes')).toHaveLength(2)
      })

      it('open without the editor; the label and the text around them open it with the stored value', () => {
        task.customProperties = { notes: NOTES }
        const table = render(task)
        const e = click(links(table, 'cprop:notes')[0])
        expect(e.defaultPrevented).toBe(false)
        expect(popover()).toBeNull()

        const targets = [value(table, 'cprop:notes').querySelector('.latm-props-text')!, row(table, 'cprop:notes').querySelector('.latm-props-label')!]
        for (const target of targets) {
          click(target)
          expect(popover()!.querySelector<HTMLInputElement>('[data-latm-cprop-input="notes"]')!.value).toBe(NOTES)
          closeAllPopovers()
        }
      })

      it('stay text when unsafe', () => {
        const unsafe = '[x](javascript:alert(1)) google.com <www.google.com> www.google.com@evil.dev'
        const table = render({ ...task, customProperties: { notes: unsafe } })
        expect(links(table, 'cprop:notes')).toEqual([])
        expect(value(table, 'cprop:notes').textContent).toBe(unsafe)
      })

      it('stay text with plainLinks, so a click on one edits', () => {
        task.customProperties = { notes: NOTES }
        const table = render(task, { plainLinks: true })
        expect(links(table, 'cprop:notes')).toEqual([])
        expect(value(table, 'cprop:notes').textContent).toBe(NOTES)
        click(value(table, 'cprop:notes').querySelector('.latm-props-text')!)
        expect(popover()!.querySelector('[data-latm-cprop-input="notes"]')).toBeTruthy()
      })
    })

    it('an unsafe link is shown as text', () => {
      const table = render({ ...task, customProperties: { url: 'javascript:alert(1)' } })
      expect(value(table, 'cprop:url').querySelector('a')).toBeNull()
      expect(value(table, 'cprop:url').querySelector('.latm-props-text')!.textContent).toBe('javascript:alert(1)')
    })

    it('page links render their titles and open their page (Shift: sidebar) without opening the editor', () => {
      const table = render(task)
      const cell = value(table, 'cprop:owners')
      const links = Array.from(cell.querySelectorAll<HTMLElement>('a[data-latm-cprop-page-link]'))
      expect(links.map((a) => a.title)).toEqual(LONG_PAGES)
      links[0].dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true }))
      expect(ctx.openPage).toHaveBeenCalledWith(LONG_PAGES[0], true)
      expect(popover()).toBeNull()
    })

    it('multi-select renders all values without a chip cap and select uses its option color', () => {
      const table = render(task)
      expect(Array.from(value(table, 'cprop:browsers').querySelectorAll('[data-latm-label-pill]')).map((c) => c.textContent)).toEqual([
        'Electron',
        'macOS',
        'Linux',
        'Windows',
        'Mobile',
      ])
      const area = value(table, 'cprop:area').querySelector<HTMLElement>('[data-latm-label-pill]')!
      expect(area.textContent).toBe('Headers')
      expect(area.style.color).toBe('rgb(59, 130, 246)')
    })

    it('text / number / date values are single-line with the full value as tooltip', () => {
      const long = 'A very long free text value that should be truncated with an ellipsis in the table'
      const table = render({
        ...task,
        customProperties: { notes: long, estimate: '3', qa: '[[2026-12-18]]' },
      })
      expect(value(table, 'cprop:notes').querySelector('.latm-props-text')!.getAttribute('title')).toBe(long)
      expect(value(table, 'cprop:estimate').textContent).toBe('3')
      const qa = value(table, 'cprop:qa').querySelector('.latm-props-text')!
      expect(qa.textContent).toBe('Tomorrow')
      expect(qa.getAttribute('title')).toBe('2026-12-18')
    })
  })

  it('keeps clicks inside from reaching Logseq (no outliner mousedown)', () => {
    const table = render(task)
    const outer = vi.fn()
    container.addEventListener('mousedown', outer)
    value(table, 'status').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    expect(outer).not.toHaveBeenCalled()
  })
})
