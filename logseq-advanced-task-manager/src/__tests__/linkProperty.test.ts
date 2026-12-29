/** U-24: `link` custom properties (URL + optional title as a native Block 1 Markdown link). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EntityMutations } from '../data/mutations'
import { TaskManagerStore } from '../data/store'
import { TodoSyncManager } from '../data/todoSync'
import {
  CUSTOM_FILTER_ANY,
  CUSTOM_FILTER_EMPTY,
  formatCustomPropertyDisplay,
  getCustomPropertyFilterChoices,
  matchesCustomPropertyFilter,
  readCustomPropertyValue,
  sanitizeCustomPropertyDefs,
  serializeCustomPropertyValue,
} from '../model/customProperties'
import { formatLinkMarkdown, getLinkHref, linkDisplayText, linkPillText, parseLinkValue } from '../model/linkValue'
import { sortTasks } from '../model/query'
import type { CustomPropertyDef, EntityRecord } from '../model/types'
import type { UiContext } from '../ui/context'
import { closeActivePicker } from '../ui/pickers'
import { renderProjectHeader } from '../ui/projectHeader'
import { closeActiveSettingsDrawer, openSettingsDrawer } from '../ui/settingsDrawer'
import { renderTaskHeader } from '../ui/taskHeader'
import { createMockStore, createMockUiContext, createProjectRecord, createTaskRecord } from './helpers/factories'
import { createFakeLogseq, installFakeLogseq, type FakeLogseq } from './helpers/logseqFake'

const DOCS: CustomPropertyDef = { key: 'docs', label: 'Docs', type: 'link', appliesTo: 'both' }
const UNSAFE = ['javascript:alert(1)', 'JavaScript:alert(1)', 'data:text/html,x', 'vbscript:x', 'file:///etc/passwd']

describe('link values', () => {
  it('parses bare URLs, Markdown links and hand-written variants', () => {
    expect(parseLinkValue('https://x.io/a')).toEqual({ url: 'https://x.io/a', title: null })
    expect(parseLinkValue('<https://x.io>')).toEqual({ url: 'https://x.io', title: null })
    expect(parseLinkValue('[Spec](https://x.io/a)')).toEqual({ url: 'https://x.io/a', title: 'Spec' })
    expect(parseLinkValue('[Wiki](https://x.io/a_(b))')).toEqual({ url: 'https://x.io/a_(b)', title: 'Wiki' })
    expect(parseLinkValue('[Spec](<https://x.io> "tip")')).toEqual({ url: 'https://x.io', title: 'Spec' })
    expect(parseLinkValue('[](https://x.io)')).toEqual({ url: 'https://x.io', title: null })
    expect(parseLinkValue('some words')).toEqual({ url: 'some words', title: null })
    expect(parseLinkValue('  ')).toBeNull()
    expect(parseLinkValue(null)).toBeNull()
  })

  it('serializes with or without a title and round-trips special characters', () => {
    expect(formatLinkMarkdown({ url: ' https://x.io/a ', title: null })).toBe('https://x.io/a')
    expect(formatLinkMarkdown({ url: 'https://x.io/a', title: ' Spec\n v2 ' })).toBe('[Spec v2](https://x.io/a)')
    expect(formatLinkMarkdown({ url: 'https://x.io/a_(b) c', title: 'T' })).toBe('[T](https://x.io/a_%28b%29%20c)')
    for (const title of ['a [b] c', '[[Page]]', 'C:\\', 'x](y', '\\[']) {
      const raw = formatLinkMarkdown({ url: 'https://x.io', title })!
      expect(raw).not.toContain('[[')
      expect(parseLinkValue(raw)).toEqual({ url: 'https://x.io', title })
    }
    expect(formatLinkMarkdown({ url: 'https://x.io/?q=[[a]]', title: null })).toBe('https://x.io/?q=%5B%5Ba%5D%5D')
  })

  it('makes the scheme explicit for hosts and e-mail addresses', () => {
    expect(formatLinkMarkdown({ url: 'example.com/a', title: null })).toBe('https://example.com/a')
    expect(formatLinkMarkdown({ url: 'localhost:3000', title: null })).toBe('https://localhost:3000')
    expect(formatLinkMarkdown({ url: 'a@b.com', title: null })).toBe('mailto:a@b.com')
    expect(getLinkHref('http://intranet/x')).toBe('http://intranet/x')
  })

  it('refuses unsafe and malformed URLs', () => {
    for (const url of [...UNSAFE, 'java\nscript:alert(1)', '', 'word', 'two words', 'https://', 'mailto:', '[[Page]]']) {
      expect(getLinkHref(url), url).toBeNull()
      expect(formatLinkMarkdown({ url, title: 'T' }), url).toBeNull()
    }
  })

  it('shows the title, else the URL', () => {
    expect(linkDisplayText({ url: 'https://x.io', title: 'Spec' })).toBe('Spec')
    expect(linkDisplayText({ url: 'https://x.io', title: null })).toBe('https://x.io')
  })

  it('drops the leading scheme and www. from a URL-only pill, never from a title', () => {
    const text = (url: string, title: string | null = null) => linkPillText({ url, title })
    expect(text('https://www.x.io/a')).toBe('x.io/a')
    expect(text('http://x.io')).toBe('x.io')
    expect(text('mailto:a@b.com')).toBe('mailto:a@b.com')
    expect(text('https://x.io', 'https://www.x.io')).toBe('https://www.x.io')
  })
})

describe('link custom property model', () => {
  const entity = (docs?: string) => ({ customProperties: (docs ? { docs } : {}) as Record<string, string> })

  it('is a valid definition type', () => {
    expect(sanitizeCustomPropertyDefs([DOCS])).toEqual([DOCS])
  })

  it('reads, serializes and displays through the shared helpers', () => {
    const link = { url: 'https://x.io', title: 'Spec' }
    expect(readCustomPropertyValue(DOCS, '[Spec](https://x.io)')).toEqual(link)
    expect(serializeCustomPropertyValue(DOCS, link)).toBe('[Spec](https://x.io)')
    expect(serializeCustomPropertyValue(DOCS, '[Spec](https://x.io)')).toBe('[Spec](https://x.io)')
    expect(serializeCustomPropertyValue(DOCS, 'javascript:alert(1)')).toBeNull()
    expect(serializeCustomPropertyValue(DOCS, null)).toBeNull()
    expect(formatCustomPropertyDisplay(DOCS, '[Spec](https://x.io)')).toBe('Spec')
    expect(formatCustomPropertyDisplay(DOCS, null)).toBe('')
  })

  it('filters by displayed text, any and empty', () => {
    expect(matchesCustomPropertyFilter(DOCS, '[Spec](https://x.io)', ['spec'])).toBe(true)
    expect(matchesCustomPropertyFilter(DOCS, 'https://x.io', ['https://x.io'])).toBe(true)
    expect(matchesCustomPropertyFilter(DOCS, '[Spec](https://x.io)', ['Other'])).toBe(false)
    expect(matchesCustomPropertyFilter(DOCS, 'https://x.io', [CUSTOM_FILTER_ANY])).toBe(true)
    expect(matchesCustomPropertyFilter(DOCS, undefined, [CUSTOM_FILTER_EMPTY])).toBe(true)
    const choices = getCustomPropertyFilterChoices(DOCS, [entity('[Spec](https://x.io)'), entity('https://a.io'), entity()])
    expect(choices.map((c) => c.token)).toEqual(['https://a.io', 'Spec', CUSTOM_FILTER_ANY, CUSTOM_FILTER_EMPTY])
  })

  it('sorts by displayed text with empty values last', () => {
    const tasks = ['[Zeta](https://a.io)', '', '[Alpha](https://z.io)'].map((docs, i) =>
      createTaskRecord({ numericId: i + 1, title: `T${i + 1}`, status: 'Todo', ...entity(docs) })
    )
    const store = createMockStore({ tasks, settings: { customProperties: [DOCS] } })
    expect(sortTasks(tasks, store.settings, { sortBy: 'prop:docs', sortDir: 'asc' }).map((t) => t.numericId)).toEqual([3, 1, 2])
  })
})

describe('link property Block 1 writes', () => {
  const TASK = 'Tasks/(T-1) Alpha'
  let fake: FakeLogseq
  let restore: () => void
  let store: TaskManagerStore
  let mutations: EntityMutations

  beforeEach(async () => {
    fake = createFakeLogseq({ pages: [{ name: 'Some note', blocks: ['hello'] }] })
    restore = installFakeLogseq(fake)
    store = new TaskManagerStore()
    await store.hydrate()
    store.updateGraphState({ customProperties: [DOCS] }, { persist: false })
    mutations = new EntityMutations(store, new TodoSyncManager(store))
    await mutations.createTask({ title: 'Alpha' })
  })

  afterEach(() => {
    restore()
    vi.restoreAllMocks()
  })

  const block1 = () => fake.inspect.contents(TASK)[0]
  const set = (value: { url: string; title: string | null } | null) =>
    mutations.updateCustomProperty(store.getTask(TASK)!, 'docs', value)

  it('writes, retitles and clears the line', async () => {
    await set({ url: 'https://x.io/a', title: null })
    expect(block1()).toMatch(/^docs:: https:\/\/x\.io\/a$/m)
    await set({ url: 'https://x.io/a', title: 'Spec' })
    expect(block1()).toMatch(/^docs:: \[Spec\]\(https:\/\/x\.io\/a\)$/m)
    expect(store.getTask(TASK)!.customProperties.docs).toBe('[Spec](https://x.io/a)')
    await set(null)
    expect(block1()).not.toMatch(/docs::/)
  })

  it('keeps the value through a key rename and a deleted definition', async () => {
    await set({ url: 'https://x.io/a', title: 'Spec' })
    await mutations.renameCustomPropertyKeys([{ from: 'docs', to: 'reference', appliesTo: 'both' }])
    expect(block1()).toMatch(/^reference:: \[Spec\]\(https:\/\/x\.io\/a\)$/m)
    store.updateGraphState({ customProperties: [] }, { persist: false })
    await mutations.updateTaskFields(TASK, { priority: 'High' })
    expect(block1()).toMatch(/^reference:: \[Spec\]\(https:\/\/x\.io\/a\)$/m)
  })
})

describe('link property UI', () => {
  let container: HTMLElement
  let ctx: UiContext

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
  })

  afterEach(() => {
    closeActivePicker()
    closeActiveSettingsDrawer()
    document.body.innerHTML = ''
  })

  const render = (docs?: string, type: 'task' | 'project' = 'task'): EntityRecord => {
    const customProperties: Record<string, string> = docs ? { docs } : {}
    // RED-3: custom properties show in the header's expanded Properties table.
    const task = createTaskRecord({ numericId: 1, title: 'Alpha', status: 'Todo', customProperties, propsExpanded: true })
    const project = createProjectRecord({
      numericId: 1,
      title: 'Launch',
      status: 'Active',
      customProperties,
      propsExpanded: true,
      tasksExpanded: false,
    })
    ctx = createMockUiContext({
      store: createMockStore({ tasks: [task], projects: [project], settings: { customProperties: [DOCS] } }),
    })
    if (type === 'project') {
      renderProjectHeader(container, ctx, project, {
        search: '',
        collapsedGroups: new Set(),
        expandedSubtasks: new Set(),
        propsShowEmpty: true,
      })
      return project
    }
    renderTaskHeader(container, ctx, task, { expandedSubtasks: new Set(), propsShowEmpty: true })
    return task
  }
  const row = () => container.querySelector('[data-latm-cprop-row="docs"]') as HTMLElement
  const value = () => row().querySelector('.latm-props-value') as HTMLElement
  const anchor = () => row().querySelector('a')
  const popover = () => document.querySelector('[data-latm-mount="custom-property-popover"]')
  const openEditor = () => {
    row().querySelector('.latm-props-label')!.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true })
    )
    const pop = popover()!
    return {
      url: pop.querySelector('[data-latm-cprop-input="docs"]') as HTMLInputElement,
      title: pop.querySelector('[data-latm-cprop-link-title="docs"]') as HTMLInputElement,
      error: pop.querySelector('.latm-rename-error') as HTMLElement,
      button: (text: string) =>
        Array.from(pop.querySelectorAll('button')).find((b) => b.textContent === text) as HTMLButtonElement,
    }
  }

  it.each(['task', 'project'] as const)('renders a populated value as a link on a %s header', (type) => {
    render('[Design document for launch](https://x.io/a)', type)
    expect(anchor()!.href).toBe('https://x.io/a')
    expect(anchor()!.target).toBe('_blank')
    expect(anchor()!.rel).toBe('noopener noreferrer')
    // One line, cut by CSS (`.latm-props-link`), the full title and URL in the tooltip.
    expect(anchor()!.textContent).toBe('Design document for launch')
    expect(anchor()!.title).toBe('Design document for launch\nhttps://x.io/a')
  })

  it('falls back to the URL without `https://www.`', () => {
    render('https://www.x.io/1234567890123456')
    expect(anchor()!.textContent).toBe('x.io/1234567890123456')
    expect(anchor()!.href).toBe('https://www.x.io/1234567890123456')
  })

  it('following the link does not open the editor or cancel navigation', () => {
    render('https://x.io')
    const outer = vi.fn()
    container.addEventListener('click', outer)
    const click = new MouseEvent('click', { bubbles: true, cancelable: true })
    // Cancelled on the target itself, after the assertion, as jsdom can't navigate.
    let prevented: boolean | null = null
    anchor()!.addEventListener('click', (e) => {
      prevented = e.defaultPrevented
      e.preventDefault()
    })
    anchor()!.dispatchEvent(click)
    expect(prevented).toBe(false)
    expect(outer).not.toHaveBeenCalled()
    expect(popover()).toBeNull()
  })

  describe('right-click menu (T-21321)', () => {
    const URL_A = 'https://x.io/a'
    const menu = () => document.querySelector<HTMLElement>('[data-latm-mount="link-context-menu"]')
    const copyItem = () => menu()!.querySelector<HTMLButtonElement>('[role="menuitem"]')!
    const openMenu = (init: MouseEventInit = { button: 2, clientX: 20, clientY: 30 }) => {
      const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, ...init })
      anchor()!.dispatchEvent(e)
      return e
    }
    const press = (key: string) => {
      const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
      document.activeElement!.dispatchEvent(e)
      return e
    }

    it('opens instead of the native menu, the editor and the menus around it', () => {
      render(`[Spec](${URL_A})`)
      const outer = vi.fn()
      container.addEventListener('contextmenu', outer)
      expect(openMenu().defaultPrevented).toBe(true)
      expect(outer).not.toHaveBeenCalled()
      expect(popover()).toBeNull()
      expect(menu()!.getAttribute('role')).toBe('menu')
      expect(copyItem().textContent).toBe('Copy link')
      openMenu()
      expect(document.querySelectorAll('[data-latm-mount="link-context-menu"]')).toHaveLength(1)
    })

    it.each([`[Spec](${URL_A})`, URL_A])('copies only the URL of %s and closes, without an edit', (raw) => {
      render(raw)
      openMenu()
      copyItem().click()
      expect(ctx.copyToClipboard).toHaveBeenCalledTimes(1)
      expect(ctx.copyToClipboard).toHaveBeenCalledWith(URL_A)
      expect(menu()).toBeNull()
      expect(ctx.mutations.updateCustomProperty).not.toHaveBeenCalled()
    })

    it('closes on Esc and on an outside press without copying', async () => {
      render(URL_A)
      openMenu()
      press('Escape')
      expect(menu()).toBeNull()

      openMenu()
      // Outside presses count from the next task on.
      await new Promise((resolve) => setTimeout(resolve, 0))
      document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
      expect(menu()).toBeNull()
      expect(ctx.copyToClipboard).not.toHaveBeenCalled()
    })

    it('takes the focus, and gives it back to the link when opened from the keyboard', () => {
      render(URL_A)
      const fromKeyboard = { button: 0 }
      for (const leave of [() => press('Escape'), () => press('Tab'), () => copyItem().click()]) {
        openMenu(fromKeyboard)
        expect(document.activeElement).toBe(copyItem())
        leave()
        expect(menu()).toBeNull()
        expect(document.activeElement).toBe(anchor())
      }
    })

    it('keeps its keys from the page', () => {
      render(URL_A)
      openMenu()
      const outer = vi.fn()
      document.body.addEventListener('keydown', outer)
      press('Enter')
      press('ArrowDown')
      document.body.removeEventListener('keydown', outer)
      expect(outer).not.toHaveBeenCalled()
      expect(document.activeElement).toBe(copyItem())
    })
  })

  it('shows a muted Empty row when empty and opens an empty editor', () => {
    const task = render()
    expect(anchor()).toBeNull()
    expect(row().hasAttribute('data-latm-cprop-empty')).toBe(true)
    expect(value().textContent).toBe('Empty')
    const ed = openEditor()
    ed.url.value = 'https://x.io'
    ed.title.value = 'Spec'
    ed.title.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    expect(ctx.mutations.updateCustomProperty).toHaveBeenCalledWith(task, 'docs', { url: 'https://x.io', title: 'Spec' })
    expect(popover()).toBeNull()
  })

  it.each(UNSAFE)('shows %s as plain text, never as a link', (url) => {
    render(`[Click](${url})`)
    expect(row().querySelector('a')).toBeNull()
    expect(value().textContent).toBe('Click')
  })

  it('edits the URL and title, and clears them', () => {
    const task = render('[Spec](https://x.io)')
    let ed = openEditor()
    expect([ed.url.value, ed.title.value]).toEqual(['https://x.io', 'Spec'])
    ed.title.value = ''
    ed.button('Save').click()
    expect(ctx.mutations.updateCustomProperty).toHaveBeenLastCalledWith(task, 'docs', { url: 'https://x.io', title: null })

    ed = openEditor()
    ed.button('Clear').click()
    expect(ctx.mutations.updateCustomProperty).toHaveBeenLastCalledWith(task, 'docs', null)
  })

  it('refuses an unsafe URL and a title without a URL', () => {
    render()
    const ed = openEditor()
    ed.url.value = 'javascript:alert(1)'
    ed.button('Save').click()
    expect(ed.error.textContent).toBe('Enter a valid web (http, https) or mailto link.')
    ed.url.value = ''
    ed.title.value = 'Spec'
    ed.button('Save').click()
    expect(ed.error.textContent).toBe('Enter a URL.')
    expect(ctx.mutations.updateCustomProperty).not.toHaveBeenCalled()
  })

  it('can be picked as a type in Settings and is saved to graph state', () => {
    render()
    ctx.store.updateGraphState({ customProperties: [{ ...DOCS, type: 'text' }] })
    openSettingsDrawer(ctx)
    const drawer = () => document.querySelector('[data-latm-mount="settings-drawer"]')!
    ;(drawer().querySelector('[data-latm-settings-tab="properties"]') as HTMLButtonElement).click()
    const select = Array.from(drawer().querySelectorAll('select')).find((s) =>
      Array.from(s.options).some((o) => o.value === 'link')
    )!
    expect(Array.from(select.options).find((o) => o.value === 'link')!.text).toBe('URL')
    select.value = 'link'
    select.dispatchEvent(new Event('change'))
    ;(drawer().querySelector('[data-latm-save-settings="true"]') as HTMLButtonElement).click()
    expect(ctx.store.getGraphState().customProperties).toEqual([DOCS])
  })
})
