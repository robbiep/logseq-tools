import { describe, expect, it } from 'vitest'
import {
  buildMergedSettings,
  buildStatusMigrationPlan,
  countEntitiesMatchingStatuses,
  DEFAULT_SETTINGS,
  type DeletedStatusTarget,
  type DraftStatusSnapshot,
  FIXED_STATUS_GROUPS,
  getCreationStatusForTab,
  getDefaultStatusName,
  getDefaultStatusNameFromList,
  getFunnelingOriginNamesForDraft,
  getLabelColor,
  getPrimaryStatusForCategory,
  getPrimaryStatusForGroup,
  groupStatusesByStatusGroup,
  hasDuplicateStatusName,
  isStatusClosed,
  markerToTaskCategory,
  parseSettings,
  resolveStatusDefinition,
  resolveStatusGroup,
  setDefaultStatus,
  SETTINGS_STATUS_GROUP_ORDER,
  syncCategoryForGroup,
  taskCategoryToMarker,
  validateStatusList,
} from '../model/workflows'

describe('workflows', () => {
  it('enforces fixed Backlog, Active, and Closed groups for both Tasks and Projects', () => {
    expect(FIXED_STATUS_GROUPS.map((g) => g.name)).toEqual(['Active', 'Backlog', 'Closed'])
    expect(SETTINGS_STATUS_GROUP_ORDER.map((g) => g.name)).toEqual([
      'Backlog',
      'Active',
      'Closed',
    ])

    // Tasks: Backlog -> Backlog; TODO, In Progress, In Review -> Active; Complete, Canceled, Duplicate -> Closed
    expect(DEFAULT_SETTINGS.taskStatuses.map((s) => s.name)).toEqual([
      'Backlog',
      'TODO',
      'In Progress',
      'In Review',
      'Complete',
      'Canceled',
      'Duplicate',
    ])
    expect(resolveStatusGroup('task', 'TODO', DEFAULT_SETTINGS).id).toBe('active')
    expect(resolveStatusGroup('task', 'In Progress', DEFAULT_SETTINGS).id).toBe('active')
    expect(resolveStatusGroup('task', 'In Review', DEFAULT_SETTINGS).id).toBe('active')
    expect(resolveStatusGroup('task', 'Backlog', DEFAULT_SETTINGS).id).toBe('backlog')
    expect(resolveStatusGroup('task', 'Canceled', DEFAULT_SETTINGS).id).toBe('closed')
    expect(resolveStatusGroup('task', 'Duplicate', DEFAULT_SETTINGS).id).toBe('closed')
    expect(resolveStatusGroup('task', 'Complete', DEFAULT_SETTINGS).id).toBe('closed')

    // Projects: Planned, Active, On Hold -> Active; Backlog -> Backlog; Complete, Canceled -> Closed
    expect(resolveStatusGroup('project', 'Planned', DEFAULT_SETTINGS).id).toBe('active')
    expect(resolveStatusGroup('project', 'Active', DEFAULT_SETTINGS).id).toBe('active')
    expect(resolveStatusGroup('project', 'On Hold', DEFAULT_SETTINGS).id).toBe('active')
    expect(resolveStatusGroup('project', 'Backlog', DEFAULT_SETTINGS).id).toBe('backlog')
    expect(resolveStatusGroup('project', 'Complete', DEFAULT_SETTINGS).id).toBe('closed')
    expect(resolveStatusGroup('project', 'Canceled', DEFAULT_SETTINGS).id).toBe('closed')

    expect(getPrimaryStatusForGroup('task', 'active', DEFAULT_SETTINGS)).toBe('TODO')
    expect(getPrimaryStatusForGroup('task', 'backlog', DEFAULT_SETTINGS)).toBe('Backlog')
    expect(getPrimaryStatusForGroup('task', 'closed', DEFAULT_SETTINGS)).toBe('Complete')
    expect(getPrimaryStatusForGroup('project', 'active', DEFAULT_SETTINGS)).toBe('Planned')
    expect(getDefaultStatusName('task', DEFAULT_SETTINGS)).toBe('Backlog')
    expect(getDefaultStatusName('project', DEFAULT_SETTINGS)).toBe('Backlog')
    expect(getPrimaryStatusForGroup('project', 'backlog', DEFAULT_SETTINGS)).toBe('Backlog')
    expect(getPrimaryStatusForGroup('project', 'closed', DEFAULT_SETTINGS)).toBe('Complete')
  })

  it('parses settings, orders statuses Backlog -> Active -> Closed preserving internal order, and infers groups/icons', () => {
    const parsed = parseSettings({
      taskStatusGroups: [{ id: 'custom', name: 'Custom', isClosed: false }],
      taskStatuses: [
        { name: 'Queued', category: 'unstarted', color: '#111111' },
        { name: 'In Review', category: 'started', icon: 'eye', color: '#222222' },
        { name: 'Shipped', category: 'completed', group: 'closed', icon: 'rocket', color: '#444444' },
        { name: 'Icebox', category: 'backlog', color: '#333333' },
        { name: 'Someday', category: 'backlog', color: '#666666' },
        // Duplicate (case-insensitive) should be ignored on sanitize
        { name: 'queued', category: 'started', color: '#555555' },
      ],
      hideRawPropertiesOnEntityPages: false,
      defaultHubGroupBy: 'statusGroup',
      showCompletedByDefault: true,
      enableLinkedTodoSync: false,
      // Retired in RED-3: an old settings file still holding it loads fine and drops it.
      customPropertiesLayout: 'Vertical',
    })
    expect(parsed).not.toHaveProperty('customPropertiesLayout')
    expect(buildMergedSettings({ customPropertiesLayout: 'Vertical' }, null)).not.toHaveProperty('customPropertiesLayout')
    expect(buildMergedSettings({ customPropertiesLayout: 'Vertical' }, {})).not.toHaveProperty('customPropertiesLayout')

    // Status groups remain fixed
    expect(parsed.taskStatusGroups.map((g) => g.id)).toEqual(['active', 'backlog', 'closed'])
    // Ordered Backlog (Icebox, Someday) -> Active (Queued, In Review) -> Closed (Shipped)
    expect(parsed.taskStatuses.map((s) => s.name)).toEqual([
      'Icebox',
      'Someday',
      'Queued',
      'In Review',
      'Shipped',
    ])
    expect(parsed.taskStatuses[0].group).toBe('backlog')
    expect(parsed.taskStatuses[0].icon).toBe('circle-dashed')
    expect(parsed.taskStatuses[2].group).toBe('active')
    expect(parsed.taskStatuses[2].icon).toBe('circle')
    expect(parsed.taskStatuses[3].icon).toBe('eye')
    expect(parsed.taskStatuses[4].group).toBe('closed')
    expect(parsed.taskStatuses[4].icon).toBe('rocket')
    expect(isStatusClosed('task', parsed.taskStatuses[4], parsed)).toBe(true)

    const sections = groupStatusesByStatusGroup('task', parsed.taskStatuses, parsed.taskStatusGroups)
    expect(sections.map((s) => s.group.name)).toEqual(['Active', 'Backlog', 'Closed'])

    const fallback = parseSettings({
      taskStatuses: 'not valid json',
      defaultHubGroupBy: 'invalid',
    })
    expect(fallback.taskStatuses).toEqual(DEFAULT_SETTINGS.taskStatuses)
    expect(fallback.defaultHubGroupBy).toBe('project')
  })

  it('validates duplicate and empty status names case-insensitively and syncs category on group change', () => {
    const ok = validateStatusList([{ name: 'Todo' }, { name: 'In Review' }])
    expect(ok.valid).toBe(true)

    const dup = validateStatusList([{ name: 'Todo' }, { name: ' todo ' }])
    expect(dup.valid).toBe(false)
    expect(dup.errorsByIndex.get(0)).toContain('Duplicate')
    expect(dup.errorsByIndex.get(1)).toContain('Duplicate')

    const empty = validateStatusList([{ name: '   ' }])
    expect(empty.valid).toBe(false)
    expect(empty.errorsByIndex.get(0)).toContain('empty')

    expect(hasDuplicateStatusName(DEFAULT_SETTINGS.taskStatuses, 'in progress')).toBe(true)
    expect(hasDuplicateStatusName(DEFAULT_SETTINGS.taskStatuses, 'Blocked')).toBe(false)

    expect(syncCategoryForGroup('task', 'unstarted', 'backlog', 'circle-dashed')).toBe('backlog')
    expect(syncCategoryForGroup('task', 'started', 'closed', 'rocket')).toBe('completed')
    expect(syncCategoryForGroup('task', 'started', 'closed', 'x-circle')).toBe('canceled')
    expect(syncCategoryForGroup('project', 'backlog', 'active', 'circle')).toBe('planned')
  })

  it('resolves unknown/deleted statuses gracefully with a neutral fallback badge', () => {
    const known = resolveStatusDefinition('task', 'in progress', DEFAULT_SETTINGS)
    expect(known.isKnown).toBe(true)
    expect(known.category).toBe('started')
    expect(known.group).toBe('active')
    expect(known.icon).toBe('circle-half')

    const unknown = resolveStatusDefinition('task', 'Legacy Custom State', DEFAULT_SETTINGS)
    expect(unknown.isKnown).toBe(false)
    expect(unknown.name).toBe('Legacy Custom State')
    expect(unknown.group).toBe('active')
    expect(unknown.color).toBe('#9ca3af')
  })

  it('maps Logseq markers <-> semantic categories deterministically', () => {
    expect(markerToTaskCategory('TODO')).toBe('unstarted')
    expect(markerToTaskCategory('DOING')).toBe('started')
    expect(markerToTaskCategory('NOW')).toBe('started')
    expect(markerToTaskCategory('WAITING')).toBe('blocked')
    expect(markerToTaskCategory('DONE')).toBe('completed')
    expect(markerToTaskCategory('CANCELED')).toBe('canceled')
    expect(markerToTaskCategory('LATER')).toBe('backlog')

    expect(taskCategoryToMarker('backlog')).toBe('TODO')
    expect(taskCategoryToMarker('unstarted')).toBe('TODO')
    expect(taskCategoryToMarker('started')).toBe('DOING')
    expect(taskCategoryToMarker('blocked')).toBe('WAITING')
    expect(taskCategoryToMarker('completed')).toBe('DONE')
    expect(taskCategoryToMarker('canceled')).toBe('CANCELED')

    expect(getPrimaryStatusForCategory('completed', DEFAULT_SETTINGS)).toBe('Complete')
    expect(getPrimaryStatusForCategory('canceled', DEFAULT_SETTINGS)).toBe('Canceled')
  })

  it('assigns deterministic label colors', () => {
    const custom = { urgent: '#ff0000' }
    expect(getLabelColor('urgent', custom)).toBe('#ff0000')
    expect(getLabelColor('backend', custom)).toBe(getLabelColor('backend', custom))
  })

  it('defaults savedViews to [] and sanitizes persisted savedViews', () => {
    expect(DEFAULT_SETTINGS.savedViews).toEqual([])

    const parsed = parseSettings({
      defaultHubGroupBy: 'status',
      savedViews: [
        {
          id: 'view-a',
          name: 'Urgent',
          preset: 'active',
          showSubtasks: false,
          filter: { priorities: ['Urgent'], groupBy: 'priority' },
        },
        { name: '   ' },
      ],
    })

    expect(parsed.savedViews).toHaveLength(1)
    expect(parsed.savedViews[0]).toMatchObject({
      id: 'view-a',
      name: 'Urgent',
      preset: 'active',
      showSubtasks: false,
    })
    expect(parsed.savedViews[0].filter.priorities).toEqual(['Urgent'])
    expect(parsed.savedViews[0].filter.groupBy).toBe('priority')
  })

  it('supports explicit isDefault flag on statuses, deduplicates multiple defaults, and prefers default in category lookup', () => {
    const parsed = parseSettings({
      taskStatuses: [
        { name: 'Backlog', category: 'backlog', group: 'backlog', color: '#64748b', isDefault: false },
        { name: 'TODO', category: 'unstarted', group: 'active', color: '#94a3b8' },
        { name: 'Triage', category: 'unstarted', group: 'active', color: '#3b82f6', isDefault: true },
        { name: 'Extra', category: 'started', group: 'active', color: '#22c55e', isDefault: true },
      ],
      projectStatuses: [
        { name: 'Planned', category: 'planned', group: 'active', color: '#94a3b8', isDefault: true },
        { name: 'Active', category: 'active', group: 'active', color: '#3b82f6' },
      ],
    })

    // Only the first explicit isDefault: true is retained; false is omitted
    expect(parsed.taskStatuses.filter((s) => s.isDefault === true).map((s) => s.name)).toEqual([
      'Triage',
    ])
    expect('isDefault' in parsed.taskStatuses[0]).toBe(false)
    expect(getDefaultStatusName('task', parsed)).toBe('Triage')
    expect(getDefaultStatusName('project', parsed)).toBe('Planned')
    expect(getPrimaryStatusForCategory('unstarted', parsed)).toBe('Triage')

    // setDefaultStatus toggles default exclusively
    const switched = setDefaultStatus(parsed.taskStatuses, 1)
    expect(getDefaultStatusNameFromList('task', switched)).toBe('TODO')
    expect(switched.filter((s) => s.isDefault === true).map((s) => s.name)).toEqual(['TODO'])
  })

  it('builds status migration plans for renames, case changes, swaps, re-adds, deletions, chains, and reset', () => {
    const originals = DEFAULT_SETTINGS.taskStatuses
    const mkDraft = (
      s: (typeof originals)[number],
      draftId: string,
      originName: string | null = s.name
    ): DraftStatusSnapshot => ({
      ...s,
      draftId,
      originName,
    })

    // 1. Simple rename + case-only rename + rename & re-add old name
    const draftRename: DraftStatusSnapshot[] = [
      ...originals.map((s, i) => {
        if (s.name === 'Complete') return mkDraft({ ...s, name: 'Done' }, `d-${i}`, 'Complete')
        if (s.name === 'TODO') return mkDraft({ ...s, name: 'todo' }, `d-${i}`, 'TODO')
        return mkDraft(s, `d-${i}`)
      }),
      {
        draftId: 'd-new',
        originName: null,
        name: 'Complete',
        category: 'completed',
        group: 'closed',
        icon: 'check-circle',
        color: '#22c55e',
      },
    ]

    const renamePlan = buildStatusMigrationPlan('task', originals, draftRename, new Map())
    expect(renamePlan.statusMap.get('complete')).toBe('Done')
    expect(renamePlan.statusMap.get('todo')).toBe('todo')
    expect(renamePlan.renamedMap.get('complete')).toBe('Done')
    expect(renamePlan.deletedLower.size).toBe(0)

    // 2. Swap A <-> B
    const swapped = originals.map((s, i) => {
      if (s.name === 'In Progress') return mkDraft({ ...s, name: 'In Review' }, `d-${i}`, 'In Progress')
      if (s.name === 'In Review') return mkDraft({ ...s, name: 'In Progress' }, `d-${i}`, 'In Review')
      return mkDraft(s, `d-${i}`)
    })
    const swapPlan = buildStatusMigrationPlan('task', originals, swapped, new Map())
    expect(swapPlan.statusMap.get('in progress')).toBe('In Review')
    expect(swapPlan.statusMap.get('in review')).toBe('In Progress')

    // 3. Explicit deletion + chained deletion (Duplicate -> Canceled -> Done) + rename target (Complete -> Done)
    const afterDeletes = originals
      .filter((s) => s.name !== 'Duplicate' && s.name !== 'Canceled')
      .map((s, i) =>
        s.name === 'Complete'
          ? mkDraft({ ...s, name: 'Done' }, 'd-done', 'Complete')
          : mkDraft(s, `d-${i}`)
      )
    const deletedTargets = new Map<string, DeletedStatusTarget>([
      ['duplicate', { originName: 'Duplicate', targetDraftId: 'd-done' }],
      ['canceled', { originName: 'Canceled', targetDraftId: 'd-done' }],
    ])

    const doneDraft = afterDeletes.find((d) => d.draftId === 'd-done')!
    const funnel = getFunnelingOriginNamesForDraft(doneDraft, deletedTargets)
    expect(Array.from(funnel).sort()).toEqual(['canceled', 'complete', 'duplicate'])
    expect(
      countEntitiesMatchingStatuses(
        [{ status: 'Complete' }, { status: 'canceled' }, { status: 'TODO' }],
        funnel
      )
    ).toBe(2)

    const delPlan = buildStatusMigrationPlan('task', originals, afterDeletes, deletedTargets)
    expect(delPlan.statusMap.get('complete')).toBe('Done')
    expect(delPlan.statusMap.get('duplicate')).toBe('Done')
    expect(delPlan.statusMap.get('canceled')).toBe('Done')
    expect(delPlan.deletedLower.has('duplicate')).toBe(true)
    expect(delPlan.deletedLower.has('canceled')).toBe(true)
    expect(delPlan.categoryChangedLower.has('canceled')).toBe(true)
    expect(delPlan.categoryChangedLower.has('complete')).toBe(false)

    // 4. Implicit deletion (Reset Defaults dropping a custom status)
    const customOriginals = [
      ...originals,
      {
        name: 'QA Blocked',
        category: 'blocked' as const,
        group: 'active' as const,
        icon: 'pause-circle' as const,
        color: '#f59e0b',
      },
    ]
    const resetDraft = originals.map((s, i) => mkDraft(s, `d-${i}`))
    const resetPlan = buildStatusMigrationPlan('task', customOriginals, resetDraft, new Map())
    expect(resetPlan.statusMap.get('qa blocked')).toBe('Backlog')
    expect(resetPlan.deletedLower.has('qa blocked')).toBe(true)
  })

  describe('initial default status (T-21328)', () => {
    it('falls back to the primary Active status when the Backlog group has no backlog status', () => {
      const tasks = DEFAULT_SETTINGS.taskStatuses.filter((s) => s.category !== 'backlog')
      const projects = DEFAULT_SETTINGS.projectStatuses.filter((s) => s.category !== 'backlog')
      expect(getDefaultStatusNameFromList('task', tasks)).toBe('TODO')
      expect(getDefaultStatusNameFromList('project', projects)).toBe('Planned')
    })

    it('pre-fills items created from a Hub tab with a status of that tab', () => {
      expect(getCreationStatusForTab('task', 'active', DEFAULT_SETTINGS)).toBe('TODO')
      expect(getCreationStatusForTab('project', 'active', DEFAULT_SETTINGS)).toBe('Planned')
      expect(getCreationStatusForTab('task', 'closed', DEFAULT_SETTINGS)).toBe('Complete')
      expect(getCreationStatusForTab('task', 'all', DEFAULT_SETTINGS)).toBeUndefined()

      // A flagged default that already shows in the tab is used.
      const inProgress = DEFAULT_SETTINGS.taskStatuses.findIndex((s) => s.name === 'In Progress')
      const flagged = {
        ...DEFAULT_SETTINGS,
        taskStatuses: setDefaultStatus(DEFAULT_SETTINGS.taskStatuses, inProgress),
      }
      expect(getCreationStatusForTab('task', 'active', flagged)).toBeUndefined()
      expect(getDefaultStatusName('task', flagged)).toBe('In Progress')
    })

    it('prefers the unstarted status of the Active group, whatever the configured order', () => {
      const reordered = { ...DEFAULT_SETTINGS, taskStatuses: [...DEFAULT_SETTINGS.taskStatuses].reverse() }
      expect(getPrimaryStatusForGroup('task', 'active', reordered)).toBe('TODO')
    })

    it('does not map a TODO marker to Backlog when no unstarted status is configured', () => {
      const settings = {
        ...DEFAULT_SETTINGS,
        taskStatuses: DEFAULT_SETTINGS.taskStatuses.filter((s) => s.category !== 'unstarted'),
      }
      expect(getPrimaryStatusForCategory('unstarted', settings)).toBe('In Progress')
    })
  })
})
