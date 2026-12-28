import { describe, expect, it } from 'vitest'
import { createDefaultFilterState, createDefaultProjectFilterState } from '../model/query'
import type { ProjectSavedView, SavedView } from '../model/types'
import {
  applyProjectSavedViewToState,
  applySavedViewToState,
  cloneHubViewState,
  computeSavedViewsOverflowLayout,
  createDuplicateSavedViewName,
  createProjectSavedViewFromState,
  createSavedViewFromState,
  deleteProjectSavedView,
  deleteSavedView,
  duplicateProjectSavedView,
  duplicateSavedView,
  formatSavedViewTabLabel,
  formatTableBadgeLabel,
  hasDuplicateProjectSavedViewName,
  hasDuplicateSavedViewName,
  isProjectSavedViewModified,
  isSavedViewModified,
  moveSavedView,
  planSavedViewDrop,
  MAX_SAVED_VIEW_LABEL_CHARS,
  normalizeProjectFilterEntry,
  MAX_TABLE_BADGE_CHARS,
  removeProjectFromFilterList,
  renameProjectSavedView,
  renameSavedView,
  rewriteHubViewStateForStatusChanges,
  rewriteProjectSavedViewsForStatusChanges,
  rewriteSavedViewsForStatusChanges,
  sanitizeHubViewState,
  sanitizeProjectSavedViews,
  sanitizeSavedViews,
  upsertProjectSavedView,
  upsertSavedView,
} from '../model/views'
import { DEFAULT_SETTINGS } from '../model/workflows'

describe('saved views model', () => {
  it('creates a deep-cloned view snapshot and applies it cleanly', () => {
    const baseFilter = createDefaultFilterState(DEFAULT_SETTINGS)
    baseFilter.groupBy = 'priority'
    baseFilter.priorities = ['Urgent', 'High']
    baseFilter.labels = ['backend']
    baseFilter.projects = ['P-1']
    baseFilter.dueStates = ['overdue', 'today']
    baseFilter.search = 'api'

    const created = createSavedViewFromState(
      '  Urgent API  ',
      {
        preset: 'active',
        filter: baseFilter,
        showSubtasks: false,
      },
      []
    )

    expect(created.name).toBe('Urgent API')
    expect(created.id).toMatch(/^view-/)
    expect(created.preset).toBe('active')
    expect(created.showSubtasks).toBe(false)

    // Mutating source filter must not mutate created view
    baseFilter.priorities.push('Low')
    baseFilter.labels.push('frontend')
    expect(created.filter.priorities).toEqual(['Urgent', 'High'])
    expect(created.filter.labels).toEqual(['backend'])

    // Applying produces an independent deep clone
    const applied = applySavedViewToState(created, DEFAULT_SETTINGS)
    expect(applied.preset).toBe('active')
    expect(applied.showSubtasks).toBe(false)
    expect(applied.filter.groupBy).toBe('priority')
    expect(applied.filter.search).toBe('api')

    applied.filter.priorities.push('Medium')
    expect(created.filter.priorities).toEqual(['Urgent', 'High'])
  })

  it('detects view modifications accurately and ignores array ordering', () => {
    const view: SavedView = {
      id: 'view-1',
      name: 'Sprint Focus',
      preset: 'active',
      viewMode: 'list' as const,
      showSubtasks: true,
      showClosedSubtasks: false,
      filter: {
        ...createDefaultFilterState(DEFAULT_SETTINGS),
        groupBy: 'status',
        statuses: ['TODO', 'In Progress'],
        labels: ['Backend', 'API'],
        priorities: ['High', 'Urgent'],
        search: 'auth',
      },
    }

    // Reordered equivalent arrays and whitespace-padded search should not be marked modified
    expect(
      isSavedViewModified(
        view,
        {
          preset: 'active',
          showSubtasks: true,
          filter: {
            ...createDefaultFilterState(DEFAULT_SETTINGS),
            groupBy: 'status',
            statuses: ['in progress', 'todo'],
            labels: ['api', 'backend'],
            priorities: ['Urgent', 'High'],
            search: '  auth  ',
          },
        },
        DEFAULT_SETTINGS
      )
    ).toBe(false)

    // Changing preset, search, groupBy, showSubtasks, or filters marks modified
    expect(
      isSavedViewModified(
        view,
        {
          preset: 'all',
          showSubtasks: true,
          filter: view.filter,
        },
        DEFAULT_SETTINGS
      )
    ).toBe(true)

    expect(
      isSavedViewModified(
        view,
        {
          preset: 'active',
          showSubtasks: false,
          filter: view.filter,
        },
        DEFAULT_SETTINGS
      )
    ).toBe(true)

    expect(
      isSavedViewModified(
        view,
        {
          preset: 'active',
          showSubtasks: true,
          filter: { ...view.filter, groupBy: 'priority' },
        },
        DEFAULT_SETTINGS
      )
    ).toBe(true)

    expect(
      isSavedViewModified(
        view,
        {
          preset: 'active',
          showSubtasks: true,
          filter: { ...view.filter, search: 'oauth' },
        },
        DEFAULT_SETTINGS
      )
    ).toBe(true)

    expect(
      isSavedViewModified(
        view,
        {
          preset: 'active',
          showSubtasks: true,
          filter: { ...view.filter, dueStates: ['overdue'] },
        },
        DEFAULT_SETTINGS
      )
    ).toBe(true)

    expect(
      isSavedViewModified(
        view,
        {
          preset: 'active',
          showSubtasks: true,
          filter: { ...view.filter, sortBy: 'priority', sortDir: 'desc' },
        },
        DEFAULT_SETTINGS
      )
    ).toBe(true)

    // Manual reorder writes each task's Block 1 `latm` comment, never the view: an unchanged snapshot stays clean
    expect(
      isSavedViewModified(
        view,
        {
          preset: 'active',
          showSubtasks: true,
          filter: view.filter,
        },
        DEFAULT_SETTINGS
      )
    ).toBe(false)
  })

  it('sanitizes persisted views and deduplicates names/ids', () => {
    const raw = [
      {
        id: 'v1',
        name: '  High Priority  ',
        preset: 'closed',
        showSubtasks: false,
        filter: {
          search: 'bug',
          groupBy: 'invalid-group',
          statuses: ['TODO', 'todo', ''],
          statusGroups: ['active', 'unknown'],
          priorities: ['Urgent', 'Bogus'],
          dueStates: ['today', 'never'],
          labels: ['ux'],
          projects: ['P-1', 'projects/(p-1) core'],
        },
      },
      {
        id: 'v2',
        name: 'high priority', // duplicate name (case-insensitive) -> skipped
        preset: 'active',
      },
      {
        id: 'v3',
        name: '   ', // empty name -> skipped
      },
      'not-an-object',
      {
        id: 'v1', // duplicate id -> gets regenerated
        name: 'Overdue',
        preset: 'all',
      },
    ]

    const sanitized = sanitizeSavedViews(raw, 'status')
    expect(sanitized.length).toBe(2)

    expect(sanitized[0]).toMatchObject({
      id: 'v1',
      name: 'High Priority',
      preset: 'closed',
      showSubtasks: false,
    })
    expect(sanitized[0].filter).toEqual({
      search: 'bug',
      groupBy: 'status',
      sortBy: 'custom',
      sortDir: 'asc',
      showCompleted: false,
      statuses: ['TODO'],
      statusGroups: ['active'],
      priorities: ['Urgent'],
      labels: ['ux'],
      projects: ['P-1'],
      dueStates: ['today'],
    })

    expect(sanitized[1].name).toBe('Overdue')
    expect(sanitized[1].id).not.toBe('v1')
    expect(sanitized[1].preset).toBe('all')
    expect(sanitized[1].showSubtasks).toBe(true)

    expect(sanitizeSavedViews('[]', 'project')).toEqual([])
    expect(sanitizeSavedViews(null, 'project')).toEqual([])
  })

  it('supports upsert, duplicate check, rename, and delete helpers', () => {
    const v1 = createSavedViewFromState(
      'My View',
      {
        preset: 'active',
        filter: createDefaultFilterState(DEFAULT_SETTINGS),
        showSubtasks: true,
      },
      [],
      'v1'
    )

    let list = upsertSavedView([], v1)
    expect(list).toHaveLength(1)
    expect(hasDuplicateSavedViewName(list, 'my view')).toBe(true)
    expect(hasDuplicateSavedViewName(list, 'my view', 'v1')).toBe(false)

    const v1Updated: SavedView = {
      ...v1,
      filter: { ...v1.filter, search: 'release' },
    }
    list = upsertSavedView(list, v1Updated)
    expect(list).toHaveLength(1)
    expect(list[0].filter.search).toBe('release')

    list = renameSavedView(list, 'v1', '  Release Focus  ')
    expect(list[0].name).toBe('Release Focus')

    list = deleteSavedView(list, 'v1')
    expect(list).toEqual([])
  })

  it('rewrites saved view status filters on status rename and delete without duplicating', () => {
    const baseFilter = createDefaultFilterState(DEFAULT_SETTINGS)
    const v1: SavedView = {
      id: 'v1',
      name: 'Closing',
      preset: 'closed',
      viewMode: 'list' as const,
      showSubtasks: true,
      showClosedSubtasks: false,
      filter: {
        ...baseFilter,
        statuses: ['Complete', 'Done', 'Canceled'],
      },
    }
    const v2: SavedView = {
      id: 'v2',
      name: 'Unfiltered',
      preset: 'active',
      viewMode: 'list' as const,
      showSubtasks: true,
      showClosedSubtasks: false,
      filter: { ...baseFilter, statuses: [] },
    }

    const res = rewriteSavedViewsForStatusChanges(
      [v1, v2],
      new Map([['complete', 'Done']]),
      new Set(['canceled'])
    )
    expect(res.changed).toBe(true)
    expect(res.views[0].filter.statuses).toEqual(['Done'])
    expect(res.views[1]).toBe(v2)

    const noop = rewriteSavedViewsForStatusChanges(res.views, new Map(), new Set())
    expect(noop.changed).toBe(false)
  })

  it('truncates only view titles longer than the fixed character limit and collapses overflowed views into "N more..."', () => {
    // Fixed-length truncation: short names (<= MAX_SAVED_VIEW_LABEL_CHARS) never truncate; longer names always truncate
    expect(MAX_SAVED_VIEW_LABEL_CHARS).toBe(20)
    expect(formatSavedViewTabLabel('COW')).toBe('COW')
    expect(formatSavedViewTabLabel('COW (1)')).toBe('COW (1)')
    expect(formatSavedViewTabLabel('Backlog Priority')).toBe('Backlog Priority')
    expect(formatSavedViewTabLabel('12345678901234567890')).toBe('12345678901234567890')
    expect(formatSavedViewTabLabel('View 10 With A Very Long Descriptive Title')).toBe(
      'View 10 With A Very…'
    )

    // 0 views and unmeasured widths
    expect(
      computeSavedViewsOverflowLayout({
        viewIds: [],
        naturalWidths: [],
        availableWidth: 400,
        inlineSaveWidth: 88,
        compactSaveWidth: 28,
        moreButtonWidth: 78,
        gap: 12,
        activeViewId: null,
      })
    ).toEqual({
      visibleIndices: [],
      hiddenCount: 0,
      isOverflowing: false,
      useCompactSave: false,
    })

    expect(
      computeSavedViewsOverflowLayout({
        viewIds: ['v1', 'v2', 'v3', 'v4'],
        naturalWidths: [80, 80, 80, 80],
        availableWidth: 0,
        inlineSaveWidth: 88,
        compactSaveWidth: 28,
        moreButtonWidth: 78,
        gap: 12,
        activeViewId: 'v4',
      })
    ).toEqual({
      visibleIndices: [0, 1, 2, 3],
      hiddenCount: 0,
      isOverflowing: false,
      useCompactSave: false,
    })

    // 6 short views where only 4 fit -> renders 4 full views + "2 more..." (never squishes all 6)
    const sixViews = computeSavedViewsOverflowLayout({
      viewIds: ['v1', 'v2', 'v3', 'v4', 'v5', 'v6'],
      naturalWidths: [90, 75, 92, 92, 92, 92],
      availableWidth: 520,
      inlineSaveWidth: 88,
      compactSaveWidth: 28,
      moreButtonWidth: 78,
      gap: 12,
      activeViewId: 'v2',
    })
    expect(sixViews).toEqual({
      visibleIndices: [0, 1, 2, 3],
      hiddenCount: 2,
      isOverflowing: true,
      useCompactSave: true,
    })

    // 10 views in 400px: shows 3 views + "7 more..."
    const ids10 = Array.from({ length: 10 }, (_, i) => `v${i + 1}`)
    const widths10 = Array(10).fill(75)
    const overflowFirstActive = computeSavedViewsOverflowLayout({
      viewIds: ids10,
      naturalWidths: widths10,
      availableWidth: 400,
      inlineSaveWidth: 88,
      compactSaveWidth: 28,
      moreButtonWidth: 78,
      gap: 12,
      activeViewId: 'v1',
    })
    expect(overflowFirstActive).toEqual({
      visibleIndices: [0, 1, 2],
      hiddenCount: 7,
      isOverflowing: true,
      useCompactSave: true,
    })

    // When View 10 (index 9) is selected in overflow, it is placed as the LAST visible item: [0, 1, 9]
    const overflowTenthActive = computeSavedViewsOverflowLayout({
      viewIds: ids10,
      naturalWidths: widths10,
      availableWidth: 400,
      inlineSaveWidth: 88,
      compactSaveWidth: 28,
      moreButtonWidth: 78,
      gap: 12,
      activeViewId: 'v10',
    })
    expect(overflowTenthActive).toEqual({
      visibleIndices: [0, 1, 9],
      hiddenCount: 7,
      isOverflowing: true,
      useCompactSave: true,
    })

    // Narrow container where only 2 fit collapses the rest into "N more..." instead of truncating short names
    const narrowTwo = computeSavedViewsOverflowLayout({
      viewIds: ['v1', 'v2', 'v3', 'v4'],
      naturalWidths: [90, 90, 90, 90],
      availableWidth: 330,
      inlineSaveWidth: 88,
      compactSaveWidth: 28,
      moreButtonWidth: 78,
      gap: 12,
      activeViewId: 'v4',
    })
    expect(narrowTwo).toEqual({
      visibleIndices: [0, 3],
      hiddenCount: 2,
      isOverflowing: true,
      useCompactSave: true,
    })
  })

  it('persists and dirty-checks Project groupBy, defaulting unknown/legacy values to none', () => {
    const filter = { ...createDefaultProjectFilterState(), groupBy: 'priority' as const }
    const view = createProjectSavedViewFromState('By Priority', { preset: 'all', viewMode: 'list', filter }, [])
    expect(view.filter.groupBy).toBe('priority')
    const applied = applyProjectSavedViewToState(view)
    expect(applied.filter.groupBy).toBe('priority')
    expect(isProjectSavedViewModified(view, applied)).toBe(false)
    expect(
      isProjectSavedViewModified(view, { ...applied, filter: { ...applied.filter, groupBy: 'status' } })
    ).toBe(true)

    const legacy = sanitizeProjectSavedViews([{ id: 'v1', name: 'Old', preset: 'all', filter: {} }])
    expect(legacy[0].filter.groupBy).toBe('none')
    const bogus = sanitizeProjectSavedViews([
      { id: 'v2', name: 'Bad', preset: 'all', filter: { groupBy: 'project' } },
    ])
    expect(bogus[0].filter.groupBy).toBe('none')

    const hub = sanitizeHubViewState(
      { projects: { filter: { groupBy: 'statusGroup' } } },
      'project'
    )
    expect(hub?.projects.filter.groupBy).toBe('statusGroup')
  })

  it('supports Project saved views lifecycle, dirty check, sanitization, and status rewrites', () => {
    const baseFilter = createDefaultProjectFilterState()
    baseFilter.sortBy = 'targetDate'
    baseFilter.sortDir = 'desc'
    baseFilter.priorities = ['Urgent']
    baseFilter.statuses = ['Active', 'On Hold']
    baseFilter.targetDueStates = ['overdue']
    baseFilter.search = 'launch'

    const created = createProjectSavedViewFromState(
      '  At Risk Launches  ',
      {
        preset: 'active',
        viewMode: 'grid',
        filter: baseFilter,
      },
      []
    )
    expect(created.id).toMatch(/^pview-/)
    expect(created.name).toBe('At Risk Launches')
    expect(created.viewMode).toBe('grid')

    const applied = applyProjectSavedViewToState(created)
    expect(applied.viewMode).toBe('grid')
    expect(applied.filter.sortBy).toBe('targetDate')
    expect(applied.filter.sortDir).toBe('desc')
    expect(isProjectSavedViewModified(created, applied)).toBe(false)
    expect(
      isProjectSavedViewModified(created, {
        ...applied,
        viewMode: 'list',
      })
    ).toBe(true)

    let list: ProjectSavedView[] = upsertProjectSavedView([], created)
    expect(hasDuplicateProjectSavedViewName(list, 'at risk launches')).toBe(true)
    expect(hasDuplicateProjectSavedViewName(list, 'at risk launches', created.id)).toBe(false)

    list = renameProjectSavedView(list, created.id, 'Critical Projects')
    expect(list[0].name).toBe('Critical Projects')

    const sanitized = sanitizeProjectSavedViews([
      list[0],
      { id: 'dup', name: 'critical projects', preset: 'all' },
      { id: 'bad', name: '   ' },
    ])
    expect(sanitized).toHaveLength(1)
    expect(sanitized[0].filter.sortBy).toBe('targetDate')

    const rewritten = rewriteProjectSavedViewsForStatusChanges(
      sanitized,
      new Map([['active', 'In Flight']]),
      new Set(['on hold'])
    )
    expect(rewritten.changed).toBe(true)
    expect(rewritten.views[0].filter.statuses).toEqual(['In Flight'])

    list = deleteProjectSavedView(rewritten.views, created.id)
    expect(list).toEqual([])
  })

  it('duplicates Task and Project saved views with unique incremented names and deep-cloned filters', () => {
    const f = createDefaultFilterState(DEFAULT_SETTINGS)
    f.priorities = ['High']
    f.labels = ['ops']
    const v1 = createSavedViewFromState(
      'Due Date',
      { preset: 'active', showSubtasks: false, filter: f },
      [],
      'v1'
    )
    const v2 = createSavedViewFromState(
      'Other',
      { preset: 'all', showSubtasks: true, filter: createDefaultFilterState(DEFAULT_SETTINGS) },
      [v1],
      'v2'
    )

    const dup1 = duplicateSavedView([v1, v2], 'v1')
    expect(dup1.duplicated).not.toBeNull()
    expect(dup1.duplicated!.name).toBe('Due Date (1)')
    expect(dup1.duplicated!.id).not.toBe('v1')
    expect(dup1.views.map((v) => v.name)).toEqual(['Due Date', 'Due Date (1)', 'Other'])

    // Deep clone check
    dup1.duplicated!.filter.priorities.push('Urgent')
    expect(v1.filter.priorities).toEqual(['High'])

    // Duplicating "Due Date (1)" or "Due Date" again yields "Due Date (2)"
    const dup2 = duplicateSavedView(dup1.views, dup1.duplicated!.id)
    expect(dup2.duplicated!.name).toBe('Due Date (2)')
    expect(dup2.views.map((v) => v.name)).toEqual([
      'Due Date',
      'Due Date (1)',
      'Due Date (2)',
      'Other',
    ])

    // Does not clobber 4-digit year suffixes like "(2026)"
    expect(
      createDuplicateSavedViewName([{ id: 'x', name: 'Roadmap (2026)' }], 'Roadmap (2026)')
    ).toBe('Roadmap (2026) (1)')

    // Project saved view duplication
    const pf = createDefaultProjectFilterState()
    pf.sortBy = 'name'
    pf.statusGroups = ['active']
    const pv1 = createProjectSavedViewFromState(
      'Active Grid',
      { preset: 'all', viewMode: 'grid', filter: pf },
      [],
      'pv1'
    )
    const pDup = duplicateProjectSavedView([pv1], 'pv1')
    expect(pDup.duplicated).not.toBeNull()
    expect(pDup.duplicated!.name).toBe('Active Grid (1)')
    expect(pDup.duplicated!.viewMode).toBe('grid')
    expect(pDup.duplicated!.filter.sortBy).toBe('name')
    pDup.duplicated!.filter.statusGroups.push('backlog')
    expect(pv1.filter.statusGroups).toEqual(['active'])
  })

  it('persists and compares Task viewMode (list | table) and Project viewMode (list | table | grid) on saved views and hubViewState', () => {
    const taskFilter = createDefaultFilterState(DEFAULT_SETTINGS)
    const tableView = createSavedViewFromState(
      'Table Tasks',
      {
        preset: 'backlog',
        viewMode: 'table',
        showSubtasks: true,
        filter: taskFilter,
      },
      [],
      'tv-1'
    )
    expect(tableView.viewMode).toBe('table')
    expect(applySavedViewToState(tableView, DEFAULT_SETTINGS).viewMode).toBe('table')
    expect(
      isSavedViewModified(
        tableView,
        {
          preset: 'backlog',
          viewMode: 'list',
          showSubtasks: true,
          filter: taskFilter,
        },
        DEFAULT_SETTINGS
      )
    ).toBe(true)

    const sanitizedTasks = sanitizeSavedViews(
      [tableView, { id: 'tv-2', name: 'Default Mode', preset: 'active' }],
      'status'
    )
    expect(sanitizedTasks[0].viewMode).toBe('table')
    expect(sanitizedTasks[1].viewMode).toBe('list')

    const dupTaskView = duplicateSavedView(sanitizedTasks, 'tv-1')
    expect(dupTaskView.duplicated?.viewMode).toBe('table')

    const sanitizedProjects = sanitizeProjectSavedViews([
      { id: 'pv-list', name: 'List', preset: 'active', viewMode: 'list' },
      { id: 'pv-table', name: 'Table', preset: 'active', viewMode: 'table' },
      { id: 'pv-grid', name: 'Grid', preset: 'backlog', viewMode: 'grid' },
      { id: 'pv-unknown', name: 'Fallback', preset: 'all', viewMode: 'kanban' },
    ])
    expect(sanitizedProjects.map((v) => v.viewMode)).toEqual(['list', 'table', 'grid', 'table'])

    const sanitizedHub = sanitizeHubViewState(
      {
        activePane: 'projects',
        tasks: {
          preset: 'backlog',
          activeViewId: '  tv-1  ',
          viewMode: 'table',
          showSubtasks: false,
          filter: { ...taskFilter, groupBy: 'priority' },
        },
        projects: {
          preset: 'backlog',
          activeViewId: '   ',
          viewMode: 'grid',
          filter: { ...createDefaultProjectFilterState(), sortBy: 'targetDate', sortDir: 'desc' },
        },
      },
      'project'
    )
    expect(sanitizedHub).toBeDefined()
    expect(sanitizedHub!.activePane).toBe('projects')
    expect(sanitizedHub!.tasks.preset).toBe('backlog')
    expect(sanitizedHub!.tasks.activeViewId).toBe('tv-1')
    expect(sanitizedHub!.tasks.viewMode).toBe('table')
    expect(sanitizedHub!.tasks.showSubtasks).toBe(false)
    expect(sanitizedHub!.tasks.filter.groupBy).toBe('priority')
    expect(sanitizedHub!.projects.preset).toBe('backlog')
    expect(sanitizedHub!.projects.activeViewId).toBeNull()
    expect(sanitizedHub!.projects.viewMode).toBe('grid')
    expect(sanitizedHub!.projects.filter.sortBy).toBe('targetDate')

    const clonedHub = cloneHubViewState(sanitizedHub!)
    clonedHub.tasks.filter.priorities.push('Urgent')
    expect(sanitizedHub!.tasks.filter.priorities).toEqual([])
    expect(sanitizeHubViewState(null, 'project')).toBeUndefined()
  })

  it('truncates table badge labels longer than 20 characters with ... while preserving <=20 character labels', () => {
    expect(MAX_TABLE_BADGE_CHARS).toBe(20)
    expect(formatTableBadgeLabel('In Progress')).toBe('In Progress')
    expect(formatTableBadgeLabel('12345678901234567890')).toBe('12345678901234567890')
    expect(formatTableBadgeLabel('  12345678901234567890  ')).toBe('12345678901234567890')
    expect(formatTableBadgeLabel('123456789012345678901')).toBe('12345678901234567...')
    expect(formatTableBadgeLabel('Waiting for External Approval')).toBe('Waiting for Exter...')
    expect(formatTableBadgeLabel('Platform Infrastructure Redesign')).toBe('Platform Infrastr...')
    expect(formatTableBadgeLabel('Very Long Word   With Spaces')).toBe('Very Long Word...')
  })
})

describe('showClosedSubtasks persistence', () => {
  it('stores showClosedSubtasks on saved views, defaults to false, and marks views dirty when changed', () => {
    const filter = createDefaultFilterState(DEFAULT_SETTINGS)
    const created = createSavedViewFromState(
      'Closed visible',
      { preset: 'active', filter, showSubtasks: true, showClosedSubtasks: true },
      []
    )
    expect(created.showClosedSubtasks).toBe(true)
    expect(applySavedViewToState(created, DEFAULT_SETTINGS).showClosedSubtasks).toBe(true)
    expect(
      isSavedViewModified(
        created,
        { preset: 'active', filter, showSubtasks: true, showClosedSubtasks: false },
        DEFAULT_SETTINGS
      )
    ).toBe(true)

    const [legacy] = sanitizeSavedViews(
      [{ id: 'v1', name: 'Old', preset: 'active', filter, showSubtasks: true }],
      'status'
    )
    expect(legacy.showClosedSubtasks).toBe(false)
    expect(applySavedViewToState(legacy, DEFAULT_SETTINGS).showClosedSubtasks).toBe(false)
    const [roundTrip] = sanitizeSavedViews(JSON.parse(JSON.stringify([created])), 'status')
    expect(roundTrip.showClosedSubtasks).toBe(true)
  })

  it('sanitizes showClosedSubtasks in persisted hub view state (default false)', () => {
    expect(sanitizeHubViewState({ tasks: {} }, 'status')?.tasks.showClosedSubtasks).toBe(false)
    expect(
      sanitizeHubViewState({ tasks: { showClosedSubtasks: true } }, 'status')?.tasks.showClosedSubtasks
    ).toBe(true)
  })
})

describe('rewriteHubViewStateForStatusChanges', () => {
  const none = { renamedMap: new Map<string, string>(), deletedLower: new Set<string>() }
  const makeHubViewState = (taskStatuses: string[], projectStatuses: string[]) =>
    sanitizeHubViewState(
      {
        tasks: { filter: { statuses: taskStatuses, search: 'keep' } },
        projects: { filter: { statuses: projectStatuses } },
      },
      'status'
    )!

  it('applies Task and Project renames to their own pane without mutating the input', () => {
    const input = makeHubViewState(['Complete', 'Todo'], ['Complete', 'Active'])
    const res = rewriteHubViewStateForStatusChanges(
      input,
      { ...none, renamedMap: new Map([['complete', 'Done']]) },
      { ...none, renamedMap: new Map([['active', 'In Flight']]) }
    )
    expect(res.changed).toBe(true)
    expect(res.hubViewState?.tasks.filter.statuses).toEqual(['Done', 'Todo'])
    expect(res.hubViewState?.tasks.filter.search).toBe('keep')
    expect(res.hubViewState?.projects.filter.statuses).toEqual(['Complete', 'In Flight'])
    expect(input.tasks.filter.statuses).toEqual(['Complete', 'Todo'])
    expect(input.projects.filter.statuses).toEqual(['Complete', 'Active'])
  })

  it('removes deleted statuses case-insensitively', () => {
    const input = makeHubViewState(['CANCELED', 'Todo'], ['On Hold'])
    const res = rewriteHubViewStateForStatusChanges(
      input,
      { ...none, deletedLower: new Set(['canceled']) },
      { ...none, deletedLower: new Set(['on hold']) }
    )
    expect(res.changed).toBe(true)
    expect(res.hubViewState?.tasks.filter.statuses).toEqual(['Todo'])
    expect(res.hubViewState?.projects.filter.statuses).toEqual([])
  })

  it('de-duplicates when renaming into an already-selected status', () => {
    const input = makeHubViewState(['done', 'Complete'], [])
    const res = rewriteHubViewStateForStatusChanges(
      input,
      { ...none, renamedMap: new Map([['complete', 'Done']]) },
      none
    )
    expect(res.changed).toBe(true)
    expect(res.hubViewState?.tasks.filter.statuses).toEqual(['done'])
    expect(res.hubViewState?.projects).toBe(input.projects)
  })

  it('is a no-op when hubViewState is absent or no selected status is affected', () => {
    const renamed = { ...none, renamedMap: new Map([['complete', 'Done']]) }
    expect(rewriteHubViewStateForStatusChanges(undefined, renamed, renamed)).toEqual({
      changed: false,
      hubViewState: undefined,
    })
    const input = makeHubViewState(['Todo'], [])
    for (const changes of [none, renamed]) {
      const res = rewriteHubViewStateForStatusChanges(input, changes, changes)
      expect(res.changed).toBe(false)
      expect(res.hubViewState).toBe(input)
    }
  })
})

describe('project filter ticket-ID normalization', () => {
  it('accepts only P-N ticket IDs and the unassigned sentinel', () => {
    expect(normalizeProjectFilterEntry(' p-3 ')).toBe('P-3')
    expect(normalizeProjectFilterEntry('P-03')).toBe('P-3')
    expect(normalizeProjectFilterEntry('__UNASSIGNED__')).toBe('__unassigned__')
    expect(normalizeProjectFilterEntry('projects/(p-3) old title')).toBeNull()
    expect(normalizeProjectFilterEntry('[[Projects/(P-3) Q4 Launch]]')).toBeNull()
    expect(normalizeProjectFilterEntry('Some Other Page')).toBeNull()
    expect(normalizeProjectFilterEntry('P-0')).toBeNull()
    expect(normalizeProjectFilterEntry('   ')).toBeNull()
  })

  it('sanitizeFilterState drops page-name entries and deduplicates by ticket ID', () => {
    const state = sanitizeHubViewState(
      {
        tasks: {
          filter: {
            projects: ['projects/(p-3) old title', 'P-3', 'p-3', 'p-4', '__unassigned__', '', 42],
          },
        },
      },
      'project'
    )
    expect(state?.tasks.filter.projects).toEqual(['P-3', 'P-4', '__unassigned__'])

    const [view] = sanitizeSavedViews(
      [{ id: 'v1', name: 'Old', filter: { projects: ['projects/(p-3) old title', 'P-3'] } }],
      'project'
    )
    expect(view.filter.projects).toEqual(['P-3'])
  })

  it('dirty-checks project filters by case-insensitive ticket ID only', () => {
    const base = createDefaultFilterState(DEFAULT_SETTINGS)
    const view: SavedView = {
      id: 'v1',
      name: 'P3',
      preset: 'active',
      viewMode: 'list',
      showSubtasks: true,
      showClosedSubtasks: false,
      filter: { ...base, projects: ['P-3'] },
    }
    const current = (projects: string[]) => ({
      preset: 'active' as const,
      showSubtasks: true,
      filter: { ...base, projects },
    })
    expect(isSavedViewModified(view, current(['P-3']), DEFAULT_SETTINGS)).toBe(false)
    expect(isSavedViewModified(view, current(['p-3']), DEFAULT_SETTINGS)).toBe(false)
    expect(isSavedViewModified(view, current(['projects/(p-3) old title']), DEFAULT_SETTINGS)).toBe(true)
    expect(isSavedViewModified(view, current(['P-4']), DEFAULT_SETTINGS)).toBe(true)
  })
})

describe('removeProjectFromFilterList', () => {
  it('removes the ticket ID in any case, keeping the rest', () => {
    expect(
      removeProjectFromFilterList(['P-2', 'p-2', ' P-2 ', 'P-3', 'P-20', '__unassigned__'], 'P-2')
    ).toEqual(['P-3', 'P-20', '__unassigned__'])
  })

  it('returns the same array when nothing matches', () => {
    const list = ['P-3', 'P-20']
    expect(removeProjectFromFilterList(list, 'P-2')).toBe(list)
  })
})

describe('saved view reordering (T-21299)', () => {
  const ids = (views: ReadonlyArray<{ id: string }>) => views.map((v) => v.id).join('')
  const list = (s: string) => s.split('').map((id) => ({ id }))

  it('moves a view before or after another and keeps the others in order', () => {
    expect(ids(moveSavedView(list('abcd'), 'd', { targetId: 'a', position: 'before' }))).toBe('dabc')
    expect(ids(moveSavedView(list('abcd'), 'a', { targetId: 'c', position: 'after' }))).toBe('bcad')
  })

  it('returns the same array when nothing moves or a view is gone', () => {
    const views = list('abc')
    expect(moveSavedView(views, 'a', { targetId: 'b', position: 'before' })).toBe(views)
    expect(moveSavedView(views, 'x', { targetId: 'b', position: 'before' })).toBe(views)
    expect(moveSavedView(views, 'a', { targetId: 'x', position: 'before' })).toBe(views)
  })

  /** Saved order after dropping `moved` beside `target`, with only `visible` shown. */
  const drop = (all: string, visible: string, moved: string, target: string, position: 'before' | 'after') => {
    const plan = planSavedViewDrop(all.split(''), visible.split(''), moved, target, position)
    return plan && ids(moveSavedView(list(all), moved, plan))
  }

  it('plans drops among the shown views, ignoring those that move nothing', () => {
    expect(drop('abcde', 'abc', 'a', 'c', 'after')).toBe('bcade')
    expect(drop('abcde', 'abc', 'c', 'a', 'before')).toBe('cabde')
    expect(drop('abc', 'abc', 'a', 'b', 'before')).toBeNull()
    expect(drop('abc', 'abc', 'b', 'a', 'after')).toBeNull()
    expect(drop('abc', 'abc', 'b', 'b', 'after')).toBeNull()
  })

  it('places a drop beside a promoted overflowed view next to its shown neighbor', () => {
    expect(drop('abcdef', 'abf', 'a', 'f', 'before')).toBe('bacdef')
    expect(drop('abcdef', 'abf', 'a', 'f', 'after')).toBe('bacdef')
    expect(drop('abcdef', 'abf', 'b', 'f', 'after')).toBeNull()
    expect(drop('abcdef', 'af', 'a', 'f', 'after')).toBeNull()
  })

  it('moves the promoted view itself only when it is dropped at another slot', () => {
    expect(drop('abcdef', 'abf', 'f', 'b', 'before')).toBe('afbcde')
    expect(drop('abcdef', 'abf', 'f', 'b', 'after')).toBeNull()
  })
})
