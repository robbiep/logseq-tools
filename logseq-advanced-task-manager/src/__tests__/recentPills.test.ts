import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TaskManagerStore } from '../data/store'
import type { InlinePillsManager } from '../host/inlinePills'
import { HostDomObserver, isPluginOnlyMutation } from '../host/observer'
import type { PageViewsManager } from '../host/pageViews'
import { RecentPillsManager } from '../host/recentPills'
import type { SidebarShortcutManager } from '../host/sidebar'
import type { EntityRecord } from '../model/types'
import { DEFAULT_SETTINGS } from '../model/workflows'
import { buildFallbackEntityRecord } from '../ui/entityPill'

const TASK = 'Tasks/(T-1) Call dad'
const PROJECT = 'Projects/(P-5) Q4 Launch'

/** `stub`: the empty page Logseq leaves at a name, without Block 1 properties. */
function entity(originalName: string, status: string, stub = false): EntityRecord {
  const [, ticketId, title] = /\((.+?)\) (.*)$/.exec(originalName)!
  const record = buildFallbackEntityRecord(
    {
      entityType: originalName.startsWith('Tasks/') ? 'task' : 'project',
      ticketId,
      title,
      originalName,
      lowerName: originalName.toLowerCase(),
    },
    status
  )
  return { ...record, hasPropertiesBlock: !stub }
}

/** A row as Logseq OG renders it (`page-name` in its `components/container.cljs`). */
const row = (name: string) =>
  `<li class="recent-item select-none" title="${name}" data-ref="${name}" draggable="true">` +
  '<a class="flex items-center justify-between relative group">' +
  `<span class="page-icon"></span><span class="page-title">${name}</span><button>dots</button></a></li>`

describe('RecentPillsManager (jsdom)', () => {
  let store: TaskManagerStore
  let manager: RecentPillsManager

  const list = () => document.querySelector<HTMLElement>('#left-sidebar .recent ul')!
  const rowOf = (name: string) =>
    [...document.querySelectorAll<HTMLElement>('.recent-item')].find((li) => li.dataset.ref === name)!
  const pills = () => [...document.querySelectorAll<HTMLElement>('[data-latm-mount="recent-pill"]')]
  const pillOf = (name: string) =>
    rowOf(name).querySelector<HTMLElement>('[data-latm-mount="recent-pill"]')
  const statusOf = (name: string) =>
    pillOf(name)?.querySelector('[role="img"]')?.getAttribute('aria-label')
  const isNativeHidden = (name: string) =>
    rowOf(name).querySelector('.page-title')!.classList.contains('latm-native-ref-hidden')
  const cache = (name: string, status: string, stub = false) =>
    store.upsertLocalEntities([entity(name, status, stub)])

  beforeEach(() => {
    document.body.innerHTML =
      '<div id="left-sidebar">' +
      `<div class="favorites"><ul><li class="favorite-item">${row(TASK).replace(/<\/?li[^>]*>/g, '')}</li></ul></div>` +
      `<div class="recent"><ul>${row(TASK)}${row('Groceries')}${row(PROJECT)}</ul></div></div>`
    store = new TaskManagerStore()
    cache(TASK, 'In Progress')
    cache(PROJECT, 'Active')
    manager = new RecentPillsManager(document, {
      getLiveEntity: (name) => store.getLiveEntity(name),
      getSettings: () => DEFAULT_SETTINGS,
    })
  })

  afterEach(() => {
    manager.destroy()
    document.body.innerHTML = ''
  })

  it('shows Tasks and Projects as pills and leaves other pages and Favorites alone', () => {
    manager.scan()

    expect(pillOf(TASK)!.textContent).toBe('T-1Call dad')
    expect(statusOf(TASK)).toBe('Status: In Progress')
    expect(pillOf(PROJECT)!.textContent).toBe('P-5Q4 Launch')
    expect(statusOf(PROJECT)).toBe('Status: Active')
    expect(isNativeHidden(TASK)).toBe(true)
    expect(pillOf('Groceries')).toBeNull()
    expect(isNativeHidden('Groceries')).toBe(false)
    expect(pills()).toHaveLength(2)
  })

  it('has no controls, and every part of it clicks the native row with its modifiers', () => {
    const linked = 'Tasks/(T-7) Ask [[Jane]] today'
    list().insertAdjacentHTML('beforeend', row(linked))
    cache(linked, 'TODO')
    manager.scan()

    const pill = pillOf(linked)!
    expect(pill.textContent).toBe('T-7Ask Jane today')
    expect(pill.querySelector('button, a, input, [tabindex]')).toBeNull()

    const clicks: boolean[] = []
    rowOf(linked)
      .querySelector('a')!
      .addEventListener('click', (e) => clicks.push(e.shiftKey))
    const parts = [pill, ...pill.querySelectorAll('*')]
    for (const part of parts) {
      for (const shiftKey of [false, true]) {
        const event = new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey })
        part.dispatchEvent(event)
        expect(event.defaultPrevented).toBe(false)
      }
    }
    expect(clicks).toEqual(parts.flatMap(() => [false, true]))
    expect(document.querySelector('.latm-popover')).toBeNull()
  })

  it('follows status and title changes, and does not touch the DOM when nothing changed', async () => {
    manager.scan()
    const pill = pillOf(TASK)!

    const mutations: MutationRecord[] = []
    const watcher = new MutationObserver((records) => mutations.push(...records))
    watcher.observe(document.body, { childList: true, subtree: true, attributes: true })
    manager.scan()
    await Promise.resolve()
    watcher.disconnect()
    expect(mutations).toEqual([])

    cache(TASK, 'Complete')
    manager.scan()
    expect(pillOf(TASK)).toBe(pill)
    expect(statusOf(TASK)).toBe('Status: Complete')

    // Renamed, before Logseq updates its row.
    store.removeLocalEntity(TASK)
    cache('Tasks/(T-1) Call mom', 'Complete')
    manager.scan()
    expect(pillOf(TASK)!.textContent).toBe('T-1Call mom')
  })

  it('shows the renamed Task when only an empty page is left at the old name', () => {
    cache(TASK, '', true)
    cache('Tasks/(T-1) Call mom', 'Complete')
    manager.scan()
    expect(pillOf(TASK)!.textContent).toBe('T-1Call mom')
    expect(statusOf(TASK)).toBe('Status: Complete')
  })

  it('shows the exact page, not another one with the same ticket ID', () => {
    cache('Tasks/(T-1) Something else', 'TODO')
    manager.scan()
    expect(pillOf(TASK)!.textContent).toBe('T-1Call dad')
  })

  it('shows an uncached Task by its page name', () => {
    store.removeLocalEntity(TASK)
    manager.scan()
    expect(pillOf(TASK)!.textContent).toBe('T-1Call dad')
  })

  it('keeps one pill per row when Logseq reorders, reuses or re-renders rows', () => {
    manager.scan()
    list().prepend(rowOf(PROJECT))
    manager.scan()
    expect(pills()).toHaveLength(2)

    // A reused row that now names an ordinary page.
    rowOf(TASK).querySelector('.page-title')!.textContent = 'Journal ideas'
    manager.scan()
    expect(pillOf(TASK)).toBeNull()
    expect(isNativeHidden(TASK)).toBe(false)

    // A pill dropped by a re-render comes back.
    pillOf(PROJECT)!.remove()
    manager.scan()
    expect(pills()).toHaveLength(1)

    list().innerHTML = row(TASK)
    manager.scan()
    expect(pills()).toHaveLength(1)
    expect(pillOf(TASK)!.textContent).toBe('T-1Call dad')
  })

  it('restores the native rows on destroy', () => {
    const before = document.body.innerHTML
    manager.scan()
    manager.destroy()
    expect(pills()).toHaveLength(0)
    expect(isNativeHidden(TASK)).toBe(false)
    expect(document.body.innerHTML).toBe(before)
  })

  it('is run by the host observer before the debounced scan, and its own changes are ignored', async () => {
    vi.useFakeTimers()
    const observer = new HostDomObserver(
      document,
      { scan: vi.fn() } as unknown as InlinePillsManager,
      {
        sync: vi.fn(),
        syncMainRoute: vi.fn(),
        syncPageBlocks: vi.fn(),
        syncRightSidebarPages: vi.fn(),
        syncCloneIndicators: vi.fn(),
        syncLinkedReferences: vi.fn(),
      } as unknown as PageViewsManager,
      { ensureInjected: vi.fn() } as unknown as SidebarShortcutManager,
      null,
      null,
      null,
      manager
    )
    const records: MutationRecord[] = []
    const watcher = new MutationObserver((r) => records.push(...r))
    try {
      observer.start()
      expect(pills()).toHaveLength(2)

      const added = 'Tasks/(T-9) New one'
      list().insertAdjacentHTML('afterbegin', row(added))
      await Promise.resolve()
      expect(pillOf(added)!.textContent).toBe('T-9New one')

      watcher.observe(document.body, { childList: true, subtree: true })
      cache(added, 'Complete')
      manager.scan()
      await Promise.resolve()
      expect(records.length).toBeGreaterThan(0)
      expect(records.every(isPluginOnlyMutation)).toBe(true)
    } finally {
      watcher.disconnect()
      observer.destroy()
      vi.useRealTimers()
    }
  })
})
