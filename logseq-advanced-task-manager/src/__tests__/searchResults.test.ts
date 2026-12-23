import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isPluginOnlyMutation } from '../host/observer'
import { SearchResultsManager } from '../host/searchResults'
import type { ProjectRecord, TaskRecord } from '../model/types'
import { DEFAULT_SETTINGS } from '../model/workflows'

describe('SearchResultsManager (jsdom)', () => {
  let tasks: Map<string, TaskRecord>
  let projects: Map<string, ProjectRecord>
  let manager: SearchResultsManager

  beforeEach(() => {
    tasks = new Map([
      [
        'tasks/(t-1) call dad',
        {
          entityType: 'task',
          order: null,
          originalName: 'Tasks/(T-1) Call dad',
          lowerName: 'tasks/(t-1) call dad',
          ticketId: 'T-1',
          numericId: 1,
          title: 'Call dad',
          status: 'In Progress',
          project: 'Projects/(P-5) Q4 Launch',
          priority: 'High',
          scheduled: null,
          due: null,
          parentTask: null,
          labels: [],
          rawBlock1Content: null,
          hasPropertiesBlock: false,
          statusHistory: [],
          propsExpanded: false,
          tasksExpanded: false,
          customProperties: {},
          commentCount: 0,
          commentsBlockUuid: null,
        },
      ],
      [
        'tasks/(t-2) ship v1',
        {
          entityType: 'task',
          order: null,
          originalName: 'Tasks/(T-2) Ship v1',
          lowerName: 'tasks/(t-2) ship v1',
          ticketId: 'T-2',
          numericId: 2,
          title: 'Ship v1',
          status: 'Complete',
          project: null,
          priority: null,
          scheduled: null,
          due: null,
          parentTask: null,
          labels: [],
          rawBlock1Content: null,
          hasPropertiesBlock: false,
          statusHistory: [],
          propsExpanded: false,
          tasksExpanded: false,
          customProperties: {},
          commentCount: 0,
          commentsBlockUuid: null,
        },
      ],
    ])

    projects = new Map([
      [
        'projects/(p-5) q4 launch',
        {
          entityType: 'project',
          originalName: 'Projects/(P-5) Q4 Launch',
          lowerName: 'projects/(p-5) q4 launch',
          ticketId: 'P-5',
          numericId: 5,
          title: 'Q4 Launch',
          status: 'Active',
          priority: null,
          startDate: null,
          targetDate: null,
          labels: [],
          order: null,
          rawBlock1Content: null,
          hasPropertiesBlock: false,
          statusHistory: [],
          propsExpanded: false,
          tasksExpanded: false,
          customProperties: {},
          commentCount: 0,
          commentsBlockUuid: null,
        },
      ],
    ])

    manager = new SearchResultsManager(document, {
      getEntity: (name) =>
        tasks.get(name.toLowerCase()) ?? projects.get(name.toLowerCase()) ?? null,
      getSettings: () => DEFAULT_SETTINGS,
    })
  })

  afterEach(() => {
    manager.destroy()
    document.body.innerHTML = ''
  })

  it('replaces Tasks/Projects prefix in Cmd+K search results with status icon, ticket pill, and title', () => {
    document.body.innerHTML = `
      <div class="cp__cmdk">
        <div class="search-results">
          <div class="flex flex-col transition-opacity">
            <div class="flex items-center gap-3">
              <div class="w-5 h-5 rounded flex items-center justify-center bg-gray-05">
                <svg class="native-page-icon"></svg>
              </div>
              <div class="flex flex-1 flex-col">
                <div class="text-sm font-medium text-gray-12">
                  <span><span class="ui__list-item-highlighted-span">Tasks</span>/(T-1) <span class="ui__list-item-highlighted-span">Call</span><span> dad</span></span>
                </div>
              </div>
            </div>
          </div>
          <div class="flex flex-col transition-opacity">
            <div class="flex items-center gap-3">
              <div class="w-5 h-5 rounded flex items-center justify-center bg-gray-05">
                <svg class="native-page-icon"></svg>
              </div>
              <div class="flex flex-1 flex-col">
                <div class="text-sm font-medium text-gray-12">
                  <span>Projects/(P-5) Q4 Launch</span>
                </div>
              </div>
            </div>
          </div>
          <div class="flex flex-col transition-opacity">
            <div class="flex items-center gap-3">
              <div class="w-5 h-5 rounded flex items-center justify-center bg-gray-05">
                <svg class="native-page-icon"></svg>
              </div>
              <div class="flex flex-1 flex-col">
                <div class="text-sm font-medium text-gray-12">
                  <span>Regular Page</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    `

    manager.scan()

    const results = document.querySelectorAll('[data-latm-mount="search-result"]')
    expect(results.length).toBe(2)

    const taskResult = results[0] as HTMLElement
    expect(taskResult.classList.contains('latm-search-result-task')).toBe(true)
    expect(taskResult.querySelector('.latm-pill-ticket')?.textContent).toBe('T-1')
    expect(taskResult.querySelector('.latm-search-title')?.textContent).toBe('Call dad')
    expect(taskResult.textContent).not.toContain('Tasks')
    // Highlight preserved only on title ("Call"), not "Tasks"
    const hl = taskResult.querySelectorAll('.ui__list-item-highlighted-span')
    expect(hl.length).toBe(1)
    expect(hl[0].textContent).toBe('Call')

    // Native page icon hidden and replaced by status icon inside .w-5.h-5
    const statusIcons = document.querySelectorAll('[data-latm-mount="search-status-icon"]')
    expect(statusIcons.length).toBe(2)
    expect(statusIcons[0].querySelector('svg')).not.toBeNull()
    expect(
      document.querySelectorAll('.native-page-icon.latm-native-ref-hidden').length
    ).toBe(2)

    const projectResult = results[1] as HTMLElement
    expect(projectResult.classList.contains('latm-search-result-project')).toBe(true)
    expect(projectResult.querySelector('.latm-pill-ticket')?.textContent).toBe('P-5')
    expect(projectResult.querySelector('.latm-search-title')?.textContent).toBe('Q4 Launch')
    expect(projectResult.textContent).not.toContain('Projects')

    // Regular page untouched
    const regularSpan = document.querySelectorAll('.text-sm.font-medium.text-gray-12 > span')[4]
    expect(regularSpan?.classList.contains('latm-native-ref-hidden')).toBe(false)
  })

  it('formats block search result breadcrumbs in Cmd+K and forwards mouseup', () => {
    document.body.innerHTML = `
      <div class="cp__cmdk">
        <div class="search-results">
          <div class="flex flex-col transition-opacity">
            <div class="text-xs pl-8 font-light -mt-1">
              <span>
                <div class="breadcrumb">
                  <a id="bc-link">Tasks/(T-2) Ship v1</a>
                </div>
              </span>
            </div>
            <div class="flex items-center gap-3">
              <div class="w-5 h-5 rounded flex items-center justify-center bg-gray-05">
                <svg class="native-block-icon"></svg>
              </div>
              <div class="flex flex-1 flex-col">
                <div class="text-sm font-medium text-gray-12">
                  <span>Matching block body</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    `

    const onMouseUp = vi.fn()
    const bcAnchor = document.getElementById('bc-link')!
    bcAnchor.addEventListener('mouseup', onMouseUp)

    manager.scan()

    expect(bcAnchor.classList.contains('latm-native-ref-hidden')).toBe(true)
    const bcMount = document.querySelector('[data-latm-mount="search-breadcrumb"]') as HTMLElement
    expect(bcMount).not.toBeNull()
    expect(bcMount.classList.contains('latm-search-result-completed')).toBe(true)
    expect(bcMount.querySelector('.latm-pill-ticket')?.textContent).toBe('T-2')
    expect(bcMount.querySelector('.latm-search-title')?.textContent).toBe('Ship v1')
    expect(bcMount.textContent).not.toContain('Tasks')

    bcMount.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    expect(onMouseUp).toHaveBeenCalledTimes(1)
  })

  it('enhances #ui__ac editor autocomplete items and skips New page entries', () => {
    document.body.innerHTML = `
      <div id="ui__ac">
        <div id="ui__ac-inner">
          <div class="menu-link-wrap">
            <a id="ac-0" class="flex justify-between menu-link chosen">
              <div class="preview-trigger-wrapper">
                <div class="flex">
                  <div class="flex space-x-1">
                    <div></div>
                    Tasks/(T-1) <span class="font-bold">Call</span> dad
                  </div>
                </div>
              </div>
            </a>
          </div>
          <div class="menu-link-wrap">
            <a id="ac-1" class="flex justify-between menu-link">
              <div class="preview-trigger-wrapper">
                <div class="flex">
                  <div class="flex space-x-1">
                    <div>New page</div>
                    Tasks/(T-99) Brand new
                  </div>
                </div>
              </div>
            </a>
          </div>
        </div>
      </div>
    `

    manager.scan()

    const acMounts = document.querySelectorAll('[data-latm-mount="search-ac-result"]')
    expect(acMounts.length).toBe(1)

    const acPill = acMounts[0] as HTMLElement
    expect(acPill.querySelector('.latm-search-status-icon svg')).not.toBeNull()
    expect(acPill.querySelector('.latm-pill-ticket')?.textContent).toBe('T-1')
    expect(acPill.querySelector('.latm-search-title')?.textContent).toBe('Call dad')
    expect(acPill.querySelector('.latm-search-title .font-bold')?.textContent).toBe('Call')
    expect(acPill.textContent).not.toContain('Tasks')

    // "New page" item remains unhidden
    const newPageContainer = document.querySelector('#ac-1 .flex.space-x-1')!
    expect(newPageContainer.classList.contains('latm-native-ref-hidden')).toBe(false)
  })

  it('handles React DOM reuse cleanly and avoids churn on unchanged scans', () => {
    document.body.innerHTML = `
      <div class="cp__cmdk">
        <div class="search-results">
          <div class="flex flex-col transition-opacity">
            <div class="flex items-center gap-3">
              <div class="w-5 h-5 rounded flex items-center justify-center bg-gray-05">
                <svg class="native-page-icon"></svg>
              </div>
              <div class="flex flex-1 flex-col">
                <div class="text-sm font-medium text-gray-12">
                  <span id="reused-span">Tasks/(T-1) Call dad</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    `

    manager.scan()
    const mountBefore = document.querySelector('[data-latm-mount="search-result"]')
    expect(mountBefore).not.toBeNull()

    // Unchanged rescan keeps exact same DOM node
    manager.scan()
    expect(document.querySelector('[data-latm-mount="search-result"]')).toBe(mountBefore)

    // Simulate React reusing the same span for a non-task page
    const reusedSpan = document.getElementById('reused-span')!
    reusedSpan.textContent = 'Meeting Notes'
    manager.scan()

    expect(document.querySelector('[data-latm-mount="search-result"]')).toBeNull()
    expect(document.querySelector('[data-latm-mount="search-status-icon"]')).toBeNull()
    expect(reusedSpan.classList.contains('latm-native-ref-hidden')).toBe(false)
    expect(document.querySelector('.native-page-icon')?.classList.contains('latm-native-ref-hidden')).toBe(false)
  })

  it('tracks characterData mutations inside search UI and cleans up on destroy', () => {
    document.body.innerHTML = `
      <div class="cp__cmdk">
        <div class="search-results">
          <div class="flex flex-col transition-opacity">
            <div class="flex items-center gap-3">
              <div class="w-5 h-5 rounded flex items-center justify-center bg-gray-05">
                <svg></svg>
              </div>
              <div class="flex flex-1 flex-col">
                <div class="text-sm font-medium text-gray-12">
                  <span id="cmdk-text">Tasks/(T-1) Call dad</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
      <div id="other">Plain text</div>
    `

    const cmdkTextNode = document.getElementById('cmdk-text')!.firstChild!
    const otherTextNode = document.getElementById('other')!.firstChild!

    expect(
      isPluginOnlyMutation({
        type: 'characterData',
        target: cmdkTextNode,
        addedNodes: [],
        removedNodes: [],
      } as unknown as MutationRecord)
    ).toBe(false)

    expect(
      isPluginOnlyMutation({
        type: 'characterData',
        target: otherTextNode,
        addedNodes: [],
        removedNodes: [],
      } as unknown as MutationRecord)
    ).toBe(true)

    manager.scan()
    expect(document.querySelectorAll('[data-latm-mount="search-result"]').length).toBe(1)

    manager.destroy()
    expect(document.querySelectorAll('[data-latm-mount]').length).toBe(0)
    expect(document.querySelectorAll('.latm-native-ref-hidden').length).toBe(0)
  })
})
