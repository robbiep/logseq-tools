import { afterEach, describe, expect, it, vi } from 'vitest'
import type { UiContext } from '../ui/context'
import { refreshCommentBodyPills, renderCommentBody } from '../ui/commentBody'
import { closeAllPopovers } from '../ui/popoverManager'
import { press } from './helpers/commentHarness'
import {
  createMockStore,
  createMockUiContext,
  createProjectRecord,
  createTaskRecord,
} from './helpers/factories'

const UUID = '6571f0a2-1b2c-4d3e-8f90-a1b2c3d4e5f6'

function setup(body: string, overrides: Partial<UiContext> = {}) {
  const ctx = createMockUiContext(overrides)
  const root = renderCommentBody(ctx, body)
  document.body.appendChild(root)
  return { ctx, root }
}

const click = (el: Element, init: MouseEventInit = {}) =>
  el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...init }))
const links = (root: Element) => [...root.querySelectorAll<HTMLElement>('[role="link"]')]
const statusButton = (root: Element) =>
  root.querySelector<HTMLButtonElement>('button[data-latm-picker="status"]')!

afterEach(() => {
  closeAllPopovers()
  document.body.replaceChildren()
})

describe('comment body: page links and tags', () => {
  it('open their page on click and Enter, in the sidebar with Shift', () => {
    const { ctx, root } = setup('[[Jane Doe]] [the doc]([[Specs/Q4]]) #urgent #[[Multi Word Tag]]')
    const all = links(root)
    expect(all.map((a) => a.textContent)).toEqual(['Jane Doe', 'the doc', '#urgent', '#Multi Word Tag'])

    all.forEach((a) => click(a))
    click(all[0], { shiftKey: true })
    press(all[1], 'Enter')
    press(all[1], 'Enter', { shiftKey: true })
    press(all[1], 'a')
    expect(vi.mocked(ctx.openPage).mock.calls).toEqual([
      ['Jane Doe', false],
      ['Specs/Q4', false],
      ['urgent', false],
      ['Multi Word Tag', false],
      ['Jane Doe', true],
      ['Specs/Q4', false],
      ['Specs/Q4', true],
    ])
  })

  it('do not pass their clicks on to the surrounding UI', () => {
    const { root } = setup('[[A]] https://a.dev')
    const onClick = vi.fn()
    root.addEventListener('click', onClick)
    click(links(root)[0])
    click(root.querySelector('a[href]')!)
    expect(onClick).not.toHaveBeenCalled()
  })
})

describe('comment body: Copy link (T-21321)', () => {
  const menu = () => document.querySelector('[data-latm-mount="link-context-menu"]')
  const rightClick = (el: Element) => {
    const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: 5, clientY: 5 })
    el.dispatchEvent(e)
    return e
  }

  it.each([
    ['www.google.com/a', 'https://www.google.com/a'],
    ['[google](www.google.com/a)', 'https://www.google.com/a'],
    ['**[the *docs*](https://a.dev/x)**', 'https://a.dev/x'],
    ['> https://a.dev/x', 'https://a.dev/x'],
    ['<https://a.dev/x>', 'https://a.dev/x'],
    ['mailto:jo@a.dev', 'mailto:jo@a.dev'],
  ])('%s offers to copy its URL', (body, url) => {
    const { ctx, root } = setup(body)
    expect(rightClick(root.querySelector('a[href]')!).defaultPrevented).toBe(true)
    click(menu()!.querySelector('[role="menuitem"]')!)
    expect(vi.mocked(ctx.copyToClipboard).mock.calls).toEqual([[url]])
    expect(menu()).toBeNull()
  })

  it('works where a comment shows on one line', () => {
    const line = renderCommentBody(createMockUiContext(), 'See\nhttps://a.dev/x', { singleLine: true })
    document.body.appendChild(line)
    rightClick(line.querySelector('a[href]')!)
    expect(menu()).not.toBeNull()
  })

  it('leaves page links and text to Logseq', () => {
    const { root } = setup('[[Jane Doe]] google.com')
    expect(rightClick(links(root)[0]).defaultPrevented).toBe(false)
    expect(rightClick(root.querySelector('p')!).defaultPrevented).toBe(false)
    expect(menu()).toBeNull()
  })
})

describe('comment body: Task and Project pills', () => {
  const seed = () =>
    createMockStore({
      tasks: [createTaskRecord({ numericId: 12, title: 'New title', status: 'In Progress', uuid: 't-12' })],
      projects: [createProjectRecord({ numericId: 3, title: 'Launch', uuid: 'p-3' })],
    })

  it('show the current title and status, also for a link from before a rename', () => {
    const { ctx, root } = setup('[[Tasks/(T-12) Old title]] in [x]([[Projects/(P-3) Launch]])', { store: seed() })
    const [task, project] = root.querySelectorAll('[data-latm-comment-pill]')
    expect(task.textContent).toContain('T-12')
    expect(task.textContent).toContain('New title')
    expect(task.textContent).not.toContain('Old title')
    expect(statusButton(task).getAttribute('aria-label')).toBe('Change status (In Progress)')
    expect(project.textContent).toContain('Launch')

    click(task)
    click(project, { shiftKey: true })
    expect(vi.mocked(ctx.openPage).mock.calls).toEqual([
      ['Tasks/(T-12) New title', false],
      ['Projects/(P-3) Launch', true],
    ])
  })

  it('show the link itself when the entity is unknown', () => {
    const { ctx, root } = setup('[[Tasks/(T-99) Gone]]')
    const pill = root.querySelector('[data-latm-comment-pill]')!
    expect(pill.textContent).toContain('Gone')
    click(pill)
    expect(ctx.openPage).toHaveBeenCalledWith('Tasks/(T-99) Gone', false)
  })

  it('follow status changes and renames on refresh, leaving other pills alone', () => {
    const store = seed()
    const { ctx, root } = setup('[[Tasks/(T-12) New title]] [[Projects/(P-3) Launch]]', { store })
    const [task, project] = root.querySelectorAll('[data-latm-comment-pill]')
    const projectButton = statusButton(project)

    store.renameLocalEntity('Tasks/(T-12) New title', 'Tasks/(T-12) Newer title')
    store.upsertLocalEntity({ ...store.getTask('Tasks/(T-12) Newer title')!, status: 'Done' })
    refreshCommentBodyPills(ctx, root)

    expect(task.isConnected).toBe(true)
    expect(task.textContent).toContain('Newer title')
    expect(statusButton(task).getAttribute('aria-label')).toBe('Change status (Done)')
    expect(statusButton(project)).toBe(projectButton)
  })

  it('change the status of the linked entity', () => {
    const { ctx, root } = setup('[[Tasks/(T-12) Old title]] [[Projects/(P-3) Launch]]', { store: seed() })
    const [task, project] = root.querySelectorAll('[data-latm-comment-pill]')
    const pick = (index: number) => {
      const option = document.querySelectorAll('.latm-popover [role="option"]')[index]
      click(option)
    }
    click(statusButton(task))
    pick(0)
    click(statusButton(project))
    pick(0)
    expect(ctx.mutations.updateTaskFields).toHaveBeenCalledWith('Tasks/(T-12) New title', {
      status: expect.any(String),
    })
    expect(ctx.mutations.updateProjectFields).toHaveBeenCalledWith('Projects/(P-3) Launch', {
      status: expect.any(String),
    })
    expect(ctx.openPage).not.toHaveBeenCalled()
  })

  it('never act on another page with the same ticket ID once theirs is gone', async () => {
    const alpha = createTaskRecord({ numericId: 1, title: 'Alpha', uuid: 'a' })
    const beta = createTaskRecord({ numericId: 1, title: 'Beta', uuid: 'b' })
    const store = createMockStore({ tasks: [alpha, beta] })
    const renameEntity = vi.fn(async () => {})
    const { ctx, root } = setup('[[Tasks/(T-1) Alpha]]', { store, renameEntity })
    click(statusButton(root))
    store.removeLocalEntity(alpha.originalName)
    click(document.querySelector('.latm-popover [role="option"]')!)
    expect(ctx.mutations.updateTaskFields).toHaveBeenCalledWith(alpha.originalName, expect.anything())

    click(root.querySelector('[aria-label="Rename T-1"]')!)
    const popover = document.querySelector('.latm-rename-popover')!
    popover.querySelector('input')!.value = 'New'
    click([...popover.querySelectorAll('button')].find((b) => b.textContent === 'Save')!)
    await vi.waitFor(() => expect(renameEntity).toHaveBeenCalled())
    expect(renameEntity).toHaveBeenCalledWith(expect.objectContaining({ uuid: 'a' }), 'New')
  })

  it('offer the statuses configured when the menu opens', () => {
    const store = seed()
    const { root } = setup('[[Tasks/(T-12) New title]]', { store })
    const [first, ...rest] = store.settings.taskStatuses
    store.updateGraphState(
      { taskStatuses: [first, ...rest, { ...first, name: 'Blocked' }] },
      { persist: false }
    )
    click(statusButton(root))
    const options = [...document.querySelectorAll('.latm-popover [role="option"]')]
    expect(options.some((option) => option.textContent?.includes('Blocked'))).toBe(true)
  })

  it('offer renaming only when the context supports it', () => {
    const body = '[[Tasks/(T-12) New title]]'
    expect(setup(body, { store: seed() }).root.querySelector('[aria-label="Rename T-12"]')).toBeNull()
    const { root } = setup(body, { store: seed(), renameEntity: vi.fn(async () => {}) })
    expect(root.querySelector('[aria-label="Rename T-12"]')).not.toBeNull()
  })
})

describe('comment body: pickers of pills', () => {
  it('move to another pill of the same Task after the first one was redrawn', () => {
    const task = createTaskRecord({ numericId: 1, title: 'Alpha', uuid: 'a', status: 'Todo' })
    const { ctx, root } = setup('[[Tasks/(T-1) Alpha]] [[Tasks/(T-1) Alpha]]', { store: createMockStore({ tasks: [task] }) })
    const buttons = () => [...root.querySelectorAll('button[data-latm-picker="status"]')]
    click(buttons()[0])
    ctx.store.upsertLocalEntity({ ...task, status: 'Done' })
    refreshCommentBodyPills(ctx, root)
    click(buttons()[1])
    expect(document.querySelector('.latm-popover')).not.toBeNull()
    click(buttons()[1])
    expect(document.querySelector('.latm-popover')).toBeNull()
  })
})

describe('comment body: block references', () => {
  it('show the text without a link when blocks can not be opened', async () => {
    const { root } = setup(`((${UUID}))`, { openBlock: undefined, getBlockContent: async () => 'Ship it' })
    await vi.waitFor(() => expect(root.textContent).toBe('Ship it'))
    expect(links(root)).toHaveLength(0)
  })

  it('ignore an answer that arrives after a graph switch', async () => {
    let answer!: (content: string) => void
    const getBlockContent = () => new Promise<string>((resolve) => (answer = resolve))
    const { ctx, root } = setup(`((${UUID}))`, { openBlock: vi.fn(), getBlockContent })
    ctx.store.resetForGraphChange()
    answer('Of the old graph')
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(root.textContent).toBe(`((${UUID}))`)
  })

  it('show the text of the block and open it', async () => {
    const openBlock = vi.fn()
    const getBlockContent = vi.fn(async () => `Ship **it** <b>now</b>\nid:: ${UUID}`)
    const { root } = setup(`((${UUID})) [here](((${UUID})))`, { openBlock, getBlockContent })
    expect(links(root)).toHaveLength(0)

    await vi.waitFor(() => expect(links(root)).toHaveLength(2))
    const [plain, labelled] = links(root)
    expect(plain.textContent).toBe('Ship it <b>now</b>')
    expect(labelled.textContent).toBe('here')
    click(plain)
    press(labelled, 'Enter', { shiftKey: true })
    expect(openBlock.mock.calls).toEqual([
      [UUID, false],
      [UUID, true],
    ])
  })

  it.each([
    ['is missing', 'Block not found', { getBlockContent: async () => null }],
    ['cannot be read', 'Could not load this block', { getBlockContent: () => Promise.reject(new Error('offline')) }],
    ['cannot be looked up', 'Could not load this block', {}],
  ])('stay plain text when the block %s', async (_name, reason, api) => {
    const openBlock = vi.fn()
    const { root } = setup(`see ((${UUID}))`, { ...api, openBlock })
    const ref = await vi.waitFor(() => {
      const el = root.querySelector(`[title="${reason}"]`)
      expect(el).not.toBeNull()
      return el!
    })
    expect(root.textContent).toBe(`see ((${UUID}))`)
    expect(links(root)).toHaveLength(0)
    click(ref)
    expect(openBlock).not.toHaveBeenCalled()
  })
})

describe('comment body: external links', () => {
  it('open in a new tab without access to this one', () => {
    const { root } = setup('[docs](https://a.dev/x) http://b.dev mailto:jo@a.dev')
    const all = [...root.querySelectorAll<HTMLAnchorElement>('a[href]')]
    expect(all.map((a) => a.getAttribute('href'))).toEqual([
      'https://a.dev/x',
      'http://b.dev/',
      'mailto:jo@a.dev',
    ])
    for (const a of all) {
      expect(a.target).toBe('_blank')
      expect(a.rel).toBe('noopener noreferrer')
    }
    expect(all[0].textContent).toBe('docs')
    // A label can claim another address; the real one is on hover.
    expect(all[0].title).toBe('https://a.dev/x')
  })
})

describe('comment body: www. links', () => {
  it('open over https in a new tab and show the text as typed', () => {
    const { root } = setup('WWW.a.dev/x [Google](www.google.com)')
    const all = [...root.querySelectorAll<HTMLAnchorElement>('a[href]')]
    expect(all.map((a) => [a.getAttribute('href'), a.textContent])).toEqual([
      ['https://www.a.dev/x', 'WWW.a.dev/x'],
      ['https://www.google.com/', 'Google'],
    ])
    for (const a of all) {
      expect(a.target).toBe('_blank')
      expect(a.rel).toBe('noopener noreferrer')
    }
  })
})

describe('comment body: Markdown', () => {
  it('renders formatting, code, quotes and line breaks as elements', () => {
    const { root } = setup('**b** *i* ~~s~~ `c` ==h==\nnext\n\n> q\n\n```js\n<i>x</i>\n  y\n```')
    const textOf = (selector: string) => root.querySelector(selector)?.textContent
    expect(textOf('p > strong')).toBe('b')
    expect(textOf('p > em')).toBe('i')
    expect(textOf('p > del')).toBe('s')
    expect(textOf('p > code')).toBe('c')
    expect(textOf('p > mark')).toBe('h')
    expect(root.querySelectorAll('p > br')).toHaveLength(1)
    expect(textOf('blockquote > p')).toBe('q')
    expect(textOf('pre > code')).toBe('<i>x</i>\n  y')
  })
})

describe('comment body: untrusted content', () => {
  const HTML = `<img src=x onerror="alert(1)"><script>alert(1)</script><a href="javascript:alert(1)">x</a>`
  const ALLOWED_TAGS = new Set(
    'A BLOCKQUOTE BR BUTTON CODE DEL EM MARK P PRE Q SPAN STRONG svg path circle rect line polyline g'.split(' ')
  )

  it.each([
    HTML,
    `**${HTML}** *${HTML}* ~~${HTML}~~ ==${HTML}==`,
    `\`${HTML}\``,
    `\`\`\`\n${HTML}\n\`\`\``,
    `\`\`\`"><img src=x onerror=alert(1)>\nx\n\`\`\``,
    `> ${HTML}`,
    `[[${HTML}]] #[[${HTML}]] #<script>`,
    `[${HTML}]([[A]]) [${HTML}](https://a.dev)`,
    `[[Tasks/(T-1) ${HTML}]] [[Projects/(P-1) ${HTML}]]`,
    `[x](https://a.dev/"onmouseover="alert(1)) https://a.dev/'><svg/onload=alert(1)>`,
    '[x](javascript:alert(1)) <javascript:alert(1)> javascript:alert(1)',
    '[x](data:text/html;base64,PHNjcmlwdD4=) [x](vbscript:x) [x](file:///etc/passwd)',
    '![x](javascript:alert(1)) ![x](https://a.dev/pixel.png)',
    `((${UUID}))`,
  ])('never becomes markup: %s', async (body) => {
    const { ctx, root } = setup(body, { getBlockContent: async () => HTML })
    // As in Linked References, which renders the same text another way.
    const line = renderCommentBody(ctx, body, { singleLine: true })
    await Promise.resolve()
    for (const el of [root, line].flatMap((r) => [...r.querySelectorAll('*')])) {
      expect(ALLOWED_TAGS).toContain(el.tagName)
      for (const { name, value } of el.attributes) {
        expect(name).not.toMatch(/^on|^src$|^srcdoc$|^action$/i)
        if (/href$/i.test(name)) expect(value).toMatch(/^(?:https?|mailto):/)
      }
    }
  })
})
