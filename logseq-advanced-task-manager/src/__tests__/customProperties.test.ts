/**
 * F1.2: custom properties for Tasks & Projects (schema in `latm-state`, values as native
 * Block 1 `key:: value` lines, filtering and sorting in the Hub).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EntityMutations } from '../data/mutations'
import { PageIndex } from '../data/pageIndex'
import { TaskManagerStore } from '../data/store'
import { TodoSyncManager } from '../data/todoSync'
import {
  addCustomPropertyOption,
  countActiveCustomPropertyFilters,
  countPopulatedCustomProperties,
  countPopulatedEntityProperties,
  CUSTOM_FILTER_ANY,
  CUSTOM_FILTER_EMPTY,
  describePageFilterMismatch,
  formatCustomFilterTokenLabel,
  formatCustomPropertyDisplay,
  getCustomPropertyFilterChoices,
  getUnmappedCustomPropertyKeys,
  isCustomPropertyValueEmpty,
  isReservedPropertyKey,
  listEntityCustomPropertyRows,
  MAX_CUSTOM_PROPERTY_OPTIONS,
  matchesCustomPropertyFilter,
  matchesPageFilter,
  pageFilterPagePropertyLine,
  normalizeCustomPropertyKey,
  parseCustomPropertySortBy,
  readCustomPropertyValue,
  renameCustomPropertyFilterKeys,
  sameCustomPropertyFilters,
  sanitizeCustomPropertyDefs,
  sanitizeCustomPropertyFilters,
  sanitizeCustomPropertyPageFilter,
  serializeCustomPropertyValue,
  parseTypedPageNames,
  splitPageLinkValue,
  unmappedTextPropertyDef,
  validateCustomPropertyKey,
} from '../model/customProperties'
import {
  createEmptyGraphState,
  mergeGraphStateForWrite,
  parseGraphStateComment,
  sanitizeGraphState,
  serializeGraphStateComment,
} from '../model/graphState'
import {
  block1RecordFields,
  isPropertiesBlock,
  parseCustomPropertyRawValues,
  patchPropertiesContent,
} from '../model/properties'
import { filterAndSortProjectsByStatusGroupTab, filterTasks, sortProjects, sortTasks } from '../model/query'
import type { CustomPropertyDef, GraphState, PluginSettings, SavedView } from '../model/types'
import {
  createSavedViewFromState,
  isSavedViewModified,
  normalizeProjectSortBy,
  normalizeTaskSortBy,
  rewriteViewStateForCustomPropertyKeyRenames,
  sanitizeHubViewState,
  sanitizeSavedViews,
} from '../model/views'
import { buildMergedSettings, DEFAULT_SETTINGS } from '../model/workflows'
import { createProjectRecord, createTaskRecord } from './helpers/factories'
import { createFakeLogseq, installFakeLogseq, type FakeLogseq } from './helpers/logseqFake'

const DEFS: CustomPropertyDef[] = [
  { key: 'budget', label: 'Budget', type: 'number', appliesTo: 'both' },
  {
    key: 'size',
    label: 'Size',
    type: 'select',
    appliesTo: 'task',
    options: [{ value: 'Small' }, { value: 'Medium' }, { value: 'Large', color: '#ef4444' }],
  },
  { key: 'areas', label: 'Areas', type: 'multi-select', appliesTo: 'both', options: [{ value: 'UI' }, { value: 'Backend' }] },
  { key: 'review', label: 'Review', type: 'date', appliesTo: 'both' },
  { key: 'billable', label: 'Billable', type: 'checkbox', appliesTo: 'both' },
  { key: 'owner', label: 'Owner', type: 'page-link', appliesTo: 'project' },
  { key: 'client', label: 'Client', type: 'text', appliesTo: 'both' },
]

const SETTINGS: PluginSettings = { ...DEFAULT_SETTINGS, customProperties: DEFS }
const TODAY = new Date(2026, 11, 4, 12, 0)
const DF = 'yyyy-MM-dd'
const def = (key: string) => DEFS.find((d) => d.key === key)!

describe('custom property keys & definitions', () => {
  it('normalizes keys and rejects reserved, malformed and duplicate ones', () => {
    expect(normalizeCustomPropertyKey('  Story Points ')).toBe('story-points')
    expect(normalizeCustomPropertyKey('my_prop')).toBe('my-prop')
    expect(normalizeCustomPropertyKey('1st')).toBeNull()
    expect(normalizeCustomPropertyKey('a.b')).toBeNull()
    for (const key of ['status', 'due', 'labels', 'parent-task', 'created', 'task-id', 'title', 'id', 'tags', 'alias']) {
      expect(isReservedPropertyKey(key)).toBe(true)
      expect(validateCustomPropertyKey(key, []).error).toMatch(/reserved/)
    }
    expect(validateCustomPropertyKey('Budget', [{ key: 'budget' }]).error).toMatch(/already defined/)
    expect(validateCustomPropertyKey('Story Points', [])).toEqual({ key: 'story-points', error: null })
    expect(validateCustomPropertyKey('', []).error).toBeTruthy()
  })

  it('sanitizes untrusted definitions', () => {
    const out = sanitizeCustomPropertyDefs([
      { key: 'budget', label: ' Budget ', type: 'number', appliesTo: 'task', options: [{ value: 'x' }] },
      { key: 'budget', label: 'Duplicate', type: 'text' },
      { key: 'status', label: 'Reserved', type: 'text' },
      { key: 'Not Normalized', label: 'Bad key', type: 'text' },
      { key: 'size', label: '', type: 'select', options: ['S', { value: 's' }, { value: 'M, L' }, { value: 'XL', color: 'red' }, { value: 'XS', color: '#0f0' }] },
      { key: 'future', label: 'Future', type: 'rating', appliesTo: 'everything' },
      'garbage',
    ])
    expect(out).toEqual([
      { key: 'budget', label: 'Budget', type: 'number', appliesTo: 'task' },
      {
        key: 'size',
        label: 'size',
        type: 'select',
        appliesTo: 'both',
        options: [{ value: 'S' }, { value: 'M L' }, { value: 'XL' }, { value: 'XS', color: '#0f0' }],
      },
      { key: 'future', label: 'Future', type: 'text', appliesTo: 'both' },
    ])
  })
})

describe('addCustomPropertyOption (U-18-2)', () => {
  const DEFS: CustomPropertyDef[] = [
    { key: 'size', label: 'Size', type: 'select', appliesTo: 'both', options: [{ value: 'S', color: '#22c55e' }, { value: 'M' }] },
    { key: 'areas', label: 'Areas', type: 'multi-select', appliesTo: 'task' },
    { key: 'notes', label: 'Notes', type: 'text', appliesTo: 'both' },
  ]

  it('appends the sanitized value as new objects, leaving the input untouched', () => {
    const out = addCustomPropertyOption(DEFS, 'size', '  [[Extra\nLarge, x]] ')!
    expect(out.value).toBe('Extra Large x')
    expect(out.defs).not.toBe(DEFS)
    expect(out.defs[0].options).toEqual([{ value: 'S', color: '#22c55e' }, { value: 'M' }, { value: 'Extra Large x' }])
    expect(out.defs[1]).toBe(DEFS[1])
    expect(DEFS[0].options).toHaveLength(2)
    // A multi-select without options yet.
    expect(addCustomPropertyOption(DEFS, 'areas', 'UI')!.defs[1].options).toEqual([{ value: 'UI' }])
  })

  it('returns the configured spelling, unchanged defs, for an existing option ignoring case', () => {
    expect(addCustomPropertyOption(DEFS, 'size', ' [[s]] ')).toEqual({ defs: DEFS, value: 'S' })
  })

  it('refuses empty values, unknown or non-select properties, and full option lists', () => {
    expect(addCustomPropertyOption(DEFS, 'size', ' , \n ')).toBeNull()
    expect(addCustomPropertyOption(DEFS, 'missing', 'X')).toBeNull()
    expect(addCustomPropertyOption(DEFS, 'notes', 'X')).toBeNull()
    const options = Array.from({ length: MAX_CUSTOM_PROPERTY_OPTIONS }, (_, i) => ({ value: `O${i}` }))
    const full: CustomPropertyDef[] = [{ ...DEFS[0], options }]
    expect(addCustomPropertyOption(full, 'size', 'New')).toBeNull()
    // An existing option is still found when the list is full.
    expect(addCustomPropertyOption(full, 'size', 'o3')).toEqual({ defs: full, value: 'O3' })
  })
})

describe('custom property values', () => {
  it('reads raw Markdown values by type', () => {
    expect(readCustomPropertyValue(def('budget'), '1200.5')).toBe(1200.5)
    expect(readCustomPropertyValue(def('budget'), 'lots')).toBeNull()
    expect(readCustomPropertyValue(def('size'), '[[Large]]')).toBe('Large')
    expect(readCustomPropertyValue(def('areas'), 'UI, [[Backend]], ui, #Ops')).toEqual(['UI', 'Backend', 'Ops'])
    expect(readCustomPropertyValue(def('review'), '[[2026-12-24]]')).toBe('2026-12-24')
    expect(readCustomPropertyValue(def('billable'), 'yes')).toBe(true)
    expect(readCustomPropertyValue(def('billable'), 'false')).toBe(false)
    expect(readCustomPropertyValue(def('billable'), 'maybe')).toBeNull()
    expect(readCustomPropertyValue(def('owner'), '[[Jane Doe]]')).toBe('Jane Doe')
    expect(readCustomPropertyValue(def('client'), '  Acme ')).toBe('Acme')
    expect(readCustomPropertyValue(def('client'), '')).toBeNull()
  })

  it('serializes values as native Block 1 Markdown', () => {
    const opts = { dateFormat: DF, today: TODAY }
    expect(serializeCustomPropertyValue(def('budget'), 42, opts)).toBe('42')
    expect(serializeCustomPropertyValue(def('budget'), ' 7.5 ', opts)).toBe('7.5')
    expect(serializeCustomPropertyValue(def('budget'), 'abc', opts)).toBeNull()
    expect(serializeCustomPropertyValue(def('size'), 'large', opts)).toBe('Large')
    expect(serializeCustomPropertyValue(def('areas'), ['backend', 'UI', 'ui'], opts)).toBe('Backend, UI')
    expect(serializeCustomPropertyValue(def('areas'), [], opts)).toBeNull()
    expect(serializeCustomPropertyValue(def('review'), 'tomorrow', opts)).toBe('[[2026-12-05]]')
    expect(serializeCustomPropertyValue(def('review'), '[[2026-12-24]]', opts)).toBe('[[2026-12-24]]')
    expect(serializeCustomPropertyValue(def('review'), 'whenever', opts)).toBeNull()
    expect(serializeCustomPropertyValue(def('billable'), true, opts)).toBe('true')
    expect(serializeCustomPropertyValue(def('billable'), false, opts)).toBe('false')
    expect(serializeCustomPropertyValue(def('owner'), 'Jane Doe', opts)).toBe('[[Jane Doe]]')
    expect(serializeCustomPropertyValue(def('client'), 'Acme\nCorp', opts)).toBe('Acme Corp')
    expect(serializeCustomPropertyValue(def('client'), null, opts)).toBeNull()
  })

  it('formats values for display', () => {
    const opts = { dateFormat: DF, today: TODAY }
    expect(formatCustomPropertyDisplay(def('billable'), 'true', opts)).toBe('Yes')
    expect(formatCustomPropertyDisplay(def('review'), '[[2026-12-05]]', opts)).toBe('Tomorrow')
    expect(formatCustomPropertyDisplay(def('areas'), 'UI, Backend', opts)).toBe('UI, Backend')
    expect(formatCustomPropertyDisplay(def('budget'), 'lots', opts)).toBe('lots')
    expect(formatCustomPropertyDisplay(def('client'), undefined, opts)).toBe('')
    // Page link to a Task/Project: namespace and parentheses dropped (U-59).
    expect(formatCustomPropertyDisplay(def('owner'), '[[Tasks/(T-7) Fix login]]', opts)).toBe('T-7 Fix login')
    expect(
      formatCustomPropertyDisplay({ type: 'page-link', multiple: true }, '[[Projects/(P-2) Alpha]], [[Ann]]', opts)
    ).toBe('P-2 Alpha, Ann')
    expect(formatCustomFilterTokenLabel(def('owner'), 'Tasks/(T-7) Fix login')).toBe('T-7 Fix login')
  })
})

describe('Properties table rows (RED-2)', () => {
  it('treats unset, blank, unreadable-to-nothing and unchecked checkbox values as empty', () => {
    expect(isCustomPropertyValueEmpty(def('client'), null)).toBe(true)
    expect(isCustomPropertyValueEmpty(def('client'), '   ')).toBe(true)
    expect(isCustomPropertyValueEmpty(def('client'), 'Acme')).toBe(false)
    expect(isCustomPropertyValueEmpty(def('areas'), 'UI')).toBe(false)
    // Present but unreadable: shown as written, so not empty.
    expect(isCustomPropertyValueEmpty(def('budget'), 'lots')).toBe(false)
    expect(isCustomPropertyValueEmpty(def('billable'), 'true')).toBe(false)
    for (const raw of ['false', 'no', 'maybe', '', null]) {
      expect(isCustomPropertyValueEmpty(def('billable'), raw)).toBe(true)
    }
  })

  it('lists applicable definitions in order, then unmapped keys, each flagged empty', () => {
    const task = createTaskRecord({
      customProperties: { client: 'Acme', billable: 'false', owner: '[[Ada]]', notes: 'hand-typed', budget: '3' },
    })
    const rows = listEntityCustomPropertyRows(DEFS, task)
    expect(rows.map((r) => [r.def.key, r.unmapped, r.empty])).toEqual([
      ['budget', false, false],
      ['size', false, true],
      ['areas', false, true],
      ['review', false, true],
      ['billable', false, true],
      ['client', false, false],
      // `owner` applies to projects only: on a task it is an unmapped Text property (U-43).
      ['owner', true, false],
      ['notes', true, false],
    ])
    expect(rows.find((r) => r.def.key === 'notes')!.def.type).toBe('text')
    expect(rows.find((r) => r.def.key === 'client')!.raw).toBe('Acme')
    expect(listEntityCustomPropertyRows(undefined, createProjectRecord())).toEqual([])
  })

  it('counts the rows holding a value for the header table toggle badge (RED-3)', () => {
    const task = createTaskRecord({
      customProperties: { client: 'Acme', billable: 'false', owner: '[[Ada]]', notes: 'hand-typed', budget: '3' },
    })
    // budget, client, owner (unmapped), notes (unmapped); an unchecked checkbox is empty.
    expect(countPopulatedCustomProperties(DEFS, task)).toBe(4)
    expect(countPopulatedCustomProperties(DEFS, { ...task, customProperties: { ...task.customProperties, billable: 'true' } })).toBe(5)
    expect(countPopulatedCustomProperties(DEFS, createTaskRecord())).toBe(0)
    expect(countPopulatedCustomProperties(undefined, createProjectRecord())).toBe(0)
  })

  it('counts every populated row of the unified table for the compact Properties (N) toggle (RED-9)', () => {
    // Only Status (always set).
    expect(countPopulatedEntityProperties(DEFS, createTaskRecord())).toBe(1)
    expect(countPopulatedEntityProperties(undefined, createProjectRecord())).toBe(1)
    const task = createTaskRecord({
      priority: 'High',
      project: 'Projects/(P-1) Launch',
      scheduled: '2026-12-01',
      due: '2026-12-20',
      labels: ['a', 'b', 'c'],
      customProperties: { client: 'Acme', billable: 'false', notes: 'hand-typed' },
    })
    // Status, Priority, Project, Dates (once), Labels (once) + client, notes (unchecked checkbox empty).
    expect(countPopulatedEntityProperties(DEFS, task)).toBe(7)
    // One date set is enough for Dates; no labels, no project, no priority drop out.
    expect(countPopulatedEntityProperties(DEFS, { ...task, scheduled: null, labels: [], project: null, priority: null })).toBe(4)
    expect(countPopulatedEntityProperties(DEFS, { ...task, scheduled: null, due: null })).toBe(6)
    // Projects: Start / Target dates, no Project row.
    const project = createProjectRecord({ startDate: '2026-12-01', labels: ['x'], customProperties: { owner: '[[Ada]]' } })
    expect(countPopulatedEntityProperties(DEFS, project)).toBe(4)
    expect(countPopulatedEntityProperties(DEFS, { ...project, startDate: null, targetDate: '2027-01-01' })).toBe(4)
    expect(countPopulatedEntityProperties(DEFS, { ...project, startDate: null })).toBe(3)
  })
})

describe('Block 1 round trip', () => {
  const block1 = [
    'status:: Todo',
    'my-note:: keep me',
    'budget:: 10',
    'tags:: x',
    'edited:: 2026-12-01 10:00',
    '<!-- latm: {"v":1,"order":"a0"} -->',
  ].join('\n')

  it('parses every non-reserved property as a raw custom value', () => {
    expect(parseCustomPropertyRawValues(block1)).toEqual({ 'my-note': 'keep me', budget: '10' })
    expect(parseCustomPropertyRawValues('Some prose')).toEqual({})
    expect(parseCustomPropertyRawValues(null, { budget: 5, areasList: ['UI', 'Backend'], status: 'Todo' })).toEqual({
      budget: '5',
      'areas-list': 'UI, Backend',
    })
    expect(block1RecordFields(block1).customProperties).toEqual({ 'my-note': 'keep me', budget: '10' })
  })

  it('writes, updates and removes custom lines without disturbing other properties', () => {
    const added = patchPropertiesContent(block1, { client: 'Acme', budget: '25' })
    expect(added.split('\n')).toEqual([
      'status:: Todo',
      'my-note:: keep me',
      'budget:: 25',
      'tags:: x',
      'edited:: 2026-12-01 10:00',
      'client:: Acme',
      '<!-- latm: {"v":1,"order":"a0"} -->',
    ])
    const removed = patchPropertiesContent(added, { budget: null })
    expect(removed).not.toMatch(/budget::/)
    expect(removed).toMatch(/my-note:: keep me/)
    expect(isPropertiesBlock(removed)).toBe(true)
    expect(parseCustomPropertyRawValues(removed)).toEqual({ 'my-note': 'keep me', client: 'Acme' })
  })
})

describe('latm-state schema', () => {
  it('serializes definitions only when there are some, and parses them back', () => {
    const empty = serializeGraphStateComment(createEmptyGraphState())
    expect(empty).not.toMatch(/customProperties/)
    const withDefs = serializeGraphStateComment({ ...createEmptyGraphState(), customProperties: DEFS })
    const parsed = parseGraphStateComment(withDefs)
    expect(sanitizeGraphState(parsed.parsed).customProperties).toEqual(DEFS)
    // Older graphs without the field load with none.
    expect(sanitizeGraphState({ taskStatuses: [] }).customProperties).toEqual([])
    expect(buildMergedSettings({}, { customProperties: DEFS } as Partial<GraphState>).customProperties).toEqual(DEFS)
  })

  it('3-way merges definitions per key', () => {
    const state = (defs: CustomPropertyDef[]): GraphState => ({ ...createEmptyGraphState(), customProperties: defs })
    const [budget, size, areas] = DEFS
    const base = state([budget, size])
    // Local renamed Budget and deleted Size; disk (another machine) added Areas.
    const local = state([{ ...budget, label: 'Cost' }])
    const disk = state([budget, size, areas])
    expect(mergeGraphStateForWrite(base, disk, local).customProperties).toEqual([{ ...budget, label: 'Cost' }, areas])
    // Disk changed a definition local left alone: disk's version wins.
    const disk2 = state([budget, { ...size, label: 'T-shirt' }])
    expect(mergeGraphStateForWrite(base, disk2, state([budget, size])).customProperties).toEqual([
      budget,
      { ...size, label: 'T-shirt' },
    ])
    // Unknown base: union, local first.
    expect(mergeGraphStateForWrite(null, state([areas]), state([budget])).customProperties).toEqual([budget, areas])
  })
})

describe('filtering', () => {
  const tasks = [
    createTaskRecord({ numericId: 1, customProperties: { budget: '100', size: 'Large', billable: 'true', review: '[[2026-12-01]]' } }),
    createTaskRecord({ numericId: 2, customProperties: { budget: '5', size: 'small', areas: 'UI, Backend' } }),
    createTaskRecord({ numericId: 3, customProperties: { client: 'Acme', review: '[[2026-12-24]]' } }),
    createTaskRecord({ numericId: 4, customProperties: {} }),
  ]
  const ids = (list: Array<{ ticketId: string }>) => list.map((t) => t.ticketId)
  const filter = (customFilters: Record<string, string[]>) =>
    ids(
      filterTasks(
        tasks,
        { ...DEFAULT_SETTINGS_FILTER, customFilters },
        SETTINGS,
        undefined,
        TODAY,
        DF
      )
    )

  it('matches select, multi-select, number, checkbox, date and empty tokens', () => {
    expect(filter({ size: ['Large', 'Small'] })).toEqual(['T-1', 'T-2'])
    expect(filter({ areas: ['backend'] })).toEqual(['T-2'])
    expect(filter({ budget: ['5'] })).toEqual(['T-2'])
    expect(filter({ billable: ['true'] })).toEqual(['T-1'])
    expect(filter({ billable: ['false'] })).toEqual(['T-2', 'T-3', 'T-4'])
    expect(filter({ review: ['past'] })).toEqual(['T-1'])
    expect(filter({ review: ['upcoming'] })).toEqual(['T-3'])
    expect(filter({ client: [CUSTOM_FILTER_EMPTY] })).toEqual(['T-1', 'T-2', 'T-4'])
    expect(filter({ client: [CUSTOM_FILTER_ANY] })).toEqual(['T-3'])
    // AND across keys.
    expect(filter({ size: ['Large', 'Small'], budget: ['100'] })).toEqual(['T-1'])
  })

  it('ignores filters on undefined keys or keys that do not apply to the entity type', () => {
    expect(filter({ ghost: ['x'] })).toEqual(['T-1', 'T-2', 'T-3', 'T-4'])
    expect(filter({ owner: ['Jane'] })).toEqual(['T-1', 'T-2', 'T-3', 'T-4'])
    expect(countActiveCustomPropertyFilters({ ghost: ['x'], size: ['Large', 'Small'] }, DEFS, 'task')).toBe(2)
  })

  it('filters projects by their own applicable properties', () => {
    const projects = [
      createProjectRecord({ numericId: 1, customProperties: { owner: '[[Jane Doe]]' } }),
      createProjectRecord({ numericId: 2, customProperties: { owner: '[[Bob]]', size: 'Large' } }),
    ]
    const run = (customFilters: Record<string, string[]>) =>
      ids(
        filterAndSortProjectsByStatusGroupTab(
          projects,
          'all',
          { ...DEFAULT_PROJECT_FILTER, customFilters },
          SETTINGS,
          TODAY,
          DF
        )
      )
    expect(run({ owner: ['jane doe'] })).toEqual(['P-1'])
    // `size` applies to tasks only.
    expect(run({ size: ['Large'] })).toEqual(['P-1', 'P-2'])
  })

  it('offers choices per type', () => {
    const tokens = (key: string) => getCustomPropertyFilterChoices(def(key), tasks).map((c) => c.token)
    expect(tokens('size')).toEqual(['Small', 'Medium', 'Large', CUSTOM_FILTER_EMPTY])
    expect(tokens('budget')).toEqual(['5', '100', CUSTOM_FILTER_ANY, CUSTOM_FILTER_EMPTY])
    expect(tokens('billable')).toEqual(['true', 'false'])
    expect(tokens('review')).toEqual(['past', 'today', 'upcoming', CUSTOM_FILTER_ANY, CUSTOM_FILTER_EMPTY])
    const extra = getCustomPropertyFilterChoices(def('size'), [{ customProperties: { size: 'Huge' } }])
    expect(extra.map((c) => c.token)).toContain('Huge')
    expect(matchesCustomPropertyFilter(def('review'), '[[2026-12-04]]', ['today'], TODAY, DF)).toBe(true)
  })
})

describe('sorting', () => {
  const tasks = [
    createTaskRecord({ numericId: 1, customProperties: { budget: '100', size: 'Large' } }),
    createTaskRecord({ numericId: 2, customProperties: {} }),
    createTaskRecord({ numericId: 3, customProperties: { budget: '5', size: 'Small' } }),
    createTaskRecord({ numericId: 4, customProperties: { budget: '20', size: 'Odd' } }),
  ]
  const order = (sortBy: string, sortDir: 'asc' | 'desc') =>
    sortTasks(tasks, SETTINGS, { sortBy: normalizeTaskSortBy(sortBy), sortDir, today: TODAY, dateFormat: DF }).map(
      (t) => t.ticketId
    )

  it('sorts by value with empty values last in both directions', () => {
    expect(order('prop:budget', 'asc')).toEqual(['T-3', 'T-4', 'T-1', 'T-2'])
    expect(order('prop:budget', 'desc')).toEqual(['T-1', 'T-4', 'T-3', 'T-2'])
    // Select: option order, unknown values after the options.
    expect(order('prop:size', 'asc')).toEqual(['T-3', 'T-1', 'T-4', 'T-2'])
  })

  it('falls back to manual / default order for undefined or non-applicable keys', () => {
    expect(order('prop:ghost', 'desc')).toEqual(['T-1', 'T-2', 'T-3', 'T-4'])
    const projects = [
      createProjectRecord({ numericId: 2, customProperties: { size: 'Small' } }),
      createProjectRecord({ numericId: 1, customProperties: { size: 'Large' } }),
    ]
    expect(sortProjects(projects, SETTINGS, { sortBy: 'prop:size', sortDir: 'asc' }).map((p) => p.ticketId)).toEqual([
      'P-1',
      'P-2',
    ])
  })

  it('normalizes prop sorts in task and project sort fields', () => {
    expect(normalizeTaskSortBy('PROP:Budget')).toBe('prop:budget')
    expect(normalizeTaskSortBy('prop:status')).toBe('custom')
    expect(normalizeProjectSortBy('prop:owner')).toBe('prop:owner')
    expect(parseCustomPropertySortBy('prop:')).toBeNull()
  })
})

describe('saved views & Hub view state', () => {
  it('sanitizes custom filters and omits them when empty', () => {
    expect(sanitizeCustomPropertyFilters({ size: [' Large ', 'large', ''], status: ['x'], 'Bad Key': ['y'], areas: [] })).toEqual({
      size: ['Large'],
    })
    expect(sanitizeCustomPropertyFilters({})).toBeUndefined()
    const [view] = sanitizeSavedViews(
      [{ id: 'v1', name: 'Big', filter: { customFilters: { size: ['Large'] }, sortBy: 'prop:budget' } }],
      'project'
    )
    expect(view.filter.customFilters).toEqual({ size: ['Large'] })
    expect(view.filter.sortBy).toBe('prop:budget')
    const [plain] = sanitizeSavedViews([{ id: 'v2', name: 'Plain', filter: {} }], 'project')
    expect('customFilters' in plain.filter).toBe(false)
    const hub = sanitizeHubViewState({ projects: { filter: { customFilters: { owner: ['Jane'] } } } }, 'project')
    expect(hub?.projects.filter.customFilters).toEqual({ owner: ['Jane'] })
  })

  it('marks a saved view modified when its custom filters change', () => {
    const view: SavedView = createSavedViewFromState(
      'Big',
      { preset: 'active', filter: { ...DEFAULT_SETTINGS_FILTER, customFilters: { size: ['Large'] } }, showSubtasks: true },
      []
    )
    const snapshot = (customFilters?: Record<string, string[]>) => ({
      preset: 'active' as const,
      viewMode: 'list' as const,
      filter: { ...DEFAULT_SETTINGS_FILTER, ...(customFilters ? { customFilters } : {}) },
      showSubtasks: true,
    })
    expect(isSavedViewModified(view, snapshot({ size: ['large'] }), SETTINGS)).toBe(false)
    expect(isSavedViewModified(view, snapshot({ size: ['Large', 'Small'] }), SETTINGS)).toBe(true)
    expect(isSavedViewModified(view, snapshot(), SETTINGS)).toBe(true)
    expect(sameCustomPropertyFilters(undefined, { size: [] })).toBe(true)
  })
})

describe('EntityMutations.updateCustomProperty', () => {
  const TASK = 'Tasks/(T-1) Alpha'
  let fake: FakeLogseq
  let restore: () => void
  let store: TaskManagerStore
  let mutations: EntityMutations

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 4, 9, 0))
    fake = createFakeLogseq({ pages: [{ name: 'Some note', blocks: ['hello'] }] })
    restore = installFakeLogseq(fake)
    store = new TaskManagerStore()
    await store.hydrate()
    store.dateFormat = DF
    store.updateGraphState({ customProperties: DEFS }, { persist: false })
    mutations = new EntityMutations(store, new TodoSyncManager(store))
    await mutations.createTask({ title: 'Alpha' })
    await new Promise((r) => setTimeout(r, 10))
    fake.Editor.updateBlock.mockClear()
  })

  afterEach(() => {
    restore()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('writes the value, stamps edited:: in the same single Block 1 write, and updates the record', async () => {
    vi.setSystemTime(new Date(2026, 11, 4, 10, 30))
    const task = store.getTask(TASK)!
    await mutations.updateCustomProperty(task, 'budget', 250)
    expect(fake.Editor.updateBlock).toHaveBeenCalledTimes(1)
    const block1 = fake.inspect.contents(TASK)[0]
    expect(block1).toMatch(/^budget:: 250$/m)
    expect(block1).toMatch(/^edited:: 2026-12-04 10:30$/m)
    expect(block1.split('\n').at(-1)).toMatch(/^<!-- latm: /)
    expect(store.getTask(TASK)!.customProperties).toEqual({ budget: '250' })

    await mutations.updateCustomProperty(store.getTask(TASK)!, 'review', 'tomorrow')
    expect(fake.inspect.contents(TASK)[0]).toMatch(/^review:: \[\[2026-12-05\]\]$/m)
  })

  it('skips unchanged values, removes the line on null, and rejects unknown keys', async () => {
    await mutations.updateCustomProperty(store.getTask(TASK)!, 'client', 'Acme')
    fake.Editor.updateBlock.mockClear()
    await mutations.updateCustomProperty(store.getTask(TASK)!, 'client', ' Acme ')
    expect(fake.Editor.updateBlock).not.toHaveBeenCalled()

    await mutations.updateCustomProperty(store.getTask(TASK)!, 'client', null)
    expect(fake.inspect.contents(TASK)[0]).not.toMatch(/client::/)
    expect(store.getTask(TASK)!.customProperties).toEqual({})

    await expect(mutations.updateCustomProperty(store.getTask(TASK)!, 'owner', 'Jane')).rejects.toThrow(
      /not a custom property of this task/
    )
    await expect(mutations.updateCustomProperty(store.getTask(TASK)!, 'ghost', 'x')).rejects.toThrow()
  })

  it('edits and clears an unmapped Block 1 property as Text without registering it (U-43)', async () => {
    const uuid = fake.inspect.blocks(TASK)[0].uuid
    const block1 = fake.inspect.contents(TASK)[0]
    await fake.Editor.updateBlock(uuid, block1.replace(/^(status:: .*)$/m, '$1\nOwner:: Jane\nnotes:: hand typed'))
    store.localWriteConfirmMs = 0
    await store.refreshPages([TASK])
    // `owner` is defined for Projects only, `notes` not at all: both unmapped on this Task.
    expect(getUnmappedCustomPropertyKeys(DEFS, 'task', store.getTask(TASK)!.customProperties)).toEqual([
      'owner',
      'notes',
    ])
    fake.Editor.updateBlock.mockClear()

    vi.setSystemTime(new Date(2026, 11, 4, 11, 0))
    await mutations.updateCustomProperty(store.getTask(TASK)!, 'owner', ' Bob\nSmith ')
    expect(fake.Editor.updateBlock).toHaveBeenCalledTimes(1)
    let content = fake.inspect.contents(TASK)[0]
    // Rewritten in place, keeping the hand-typed key's casing.
    expect(content).toMatch(/^Owner:: Bob Smith$/m)
    expect(content).toMatch(/^edited:: 2026-12-04 11:00$/m)
    expect(store.getTask(TASK)!.customProperties.owner).toBe('Bob Smith')

    await mutations.updateCustomProperty(store.getTask(TASK)!, 'notes', null)
    content = fake.inspect.contents(TASK)[0]
    expect(content).not.toMatch(/notes::/)
    expect(store.getTask(TASK)!.customProperties.notes).toBeUndefined()
    // Clearing one already gone is a no-op; setting a key the page doesn't hold still throws.
    fake.Editor.updateBlock.mockClear()
    await mutations.updateCustomProperty(store.getTask(TASK)!, 'notes', null)
    expect(fake.Editor.updateBlock).not.toHaveBeenCalled()
    await expect(mutations.updateCustomProperty(store.getTask(TASK)!, 'notes', 'again')).rejects.toThrow(
      /not a custom property of this task/
    )
    // Never registered as a definition.
    expect(store.settings.customProperties.map((d) => d.key)).toEqual(DEFS.map((d) => d.key))
  })

  it('keeps Markdown lines when a definition is deleted', async () => {
    await mutations.updateCustomProperty(store.getTask(TASK)!, 'budget', 7)
    store.updateGraphState({ customProperties: DEFS.filter((d) => d.key !== 'budget') }, { persist: false })
    expect(fake.inspect.contents(TASK)[0]).toMatch(/^budget:: 7$/m)
    expect(store.getTask(TASK)!.customProperties.budget).toBe('7')
  })
})

const DEFAULT_SETTINGS_FILTER = {
  search: '',
  groupBy: 'none' as const,
  sortBy: 'custom' as const,
  sortDir: 'asc' as const,
  showCompleted: true,
  statuses: [],
  statusGroups: [],
  priorities: [],
  labels: [],
  projects: [],
  dueStates: [],
}

const DEFAULT_PROJECT_FILTER = {
  search: '',
  groupBy: 'none' as const,
  sortBy: 'default' as const,
  sortDir: 'asc' as const,
  statuses: [],
  statusGroups: [],
  priorities: [],
  labels: [],
  targetDueStates: [],
}

describe('custom property key renames', () => {
  it('renames lines in place, keeps values and the latm comment last, and never overwrites a present key', () => {
    const content = 'status:: Todo\nperson:: [[person]]\nedited:: x\n<!-- latm: {"v":1} -->'
    const renamed = patchPropertiesContent(content, {}, undefined, new Map([['person', 'assignee']]))
    expect(renamed).toBe('status:: Todo\nassignee:: [[person]]\nedited:: x\n<!-- latm: {"v":1} -->')

    const both = 'person:: Ada\nassignee:: Grace'
    expect(patchPropertiesContent(both, {}, undefined, new Map([['person', 'assignee']]))).toBe(both)
    // Swaps are applied simultaneously.
    expect(patchPropertiesContent(both, {}, undefined, new Map([['person', 'assignee'], ['assignee', 'person']]))).toBe(
      'assignee:: Ada\nperson:: Grace'
    )
  })

  it('rewrites custom filters and prop sorts of saved views, viewSorts and the Hub view', () => {
    const renames = new Map([['client', 'customer']])
    expect(renameCustomPropertyFilterKeys({ client: ['Acme'], size: ['Small'] }, renames)).toEqual({
      customer: ['Acme'],
      size: ['Small'],
    })
    const view: SavedView = {
      id: 'v1',
      name: 'Acme',
      filter: { ...DEFAULT_SETTINGS_FILTER, sortBy: 'prop:client', customFilters: { client: ['Acme'] } },
    } as unknown as SavedView
    const out = rewriteViewStateForCustomPropertyKeyRenames(
      { savedViews: [view], projectSavedViews: [], viewSorts: { 'preset:all': { sortBy: 'prop:client', sortDir: 'asc' } } },
      renames,
      new Map()
    )
    expect(out.savedViews![0].filter).toMatchObject({ sortBy: 'prop:customer', customFilters: { customer: ['Acme'] } })
    expect(out.viewSorts!['preset:all'].sortBy).toBe('prop:customer')
    expect(out.projectSavedViews).toBeUndefined()
    expect(out.hubViewState).toBeUndefined()
  })
})

describe('EntityMutations.renameCustomPropertyKeys', () => {
  let fake: FakeLogseq
  let restore: () => void
  let store: TaskManagerStore
  let mutations: EntityMutations

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 4, 9, 0))
    fake = createFakeLogseq({ pages: [{ name: 'Meeting notes', blocks: ['client:: Acme', 'hello'] }] })
    restore = installFakeLogseq(fake)
    store = new TaskManagerStore()
    await store.hydrate()
    store.dateFormat = DF
    store.updateGraphState({ customProperties: DEFS }, { persist: false })
    mutations = new EntityMutations(store, new TodoSyncManager(store))
    await mutations.createTask({ title: 'Alpha' })
    await mutations.createProject({ title: 'Launch' })
    await new Promise((r) => setTimeout(r, 10))
    await mutations.updateCustomProperty(store.getTask('Tasks/(T-1) Alpha')!, 'client', 'Acme')
    await mutations.updateCustomProperty(store.getProject('Projects/(P-1) Launch')!, 'client', 'Acme')
    fake.Editor.updateBlock.mockClear()
  })

  afterEach(() => {
    restore()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('renames the key on Task and Project pages only, one write each, without stamping edited::', async () => {
    const taskBefore = fake.inspect.contents('Tasks/(T-1) Alpha')[0]
    vi.setSystemTime(new Date(2026, 11, 4, 11, 0))
    const res = await mutations.renameCustomPropertyKeys([{ from: 'client', to: 'customer', appliesTo: 'both' }])
    expect(res).toEqual({ updatedCount: 2, failedPages: [], conflictPages: [] })
    expect(fake.Editor.updateBlock).toHaveBeenCalledTimes(2)
    const taskAfter = fake.inspect.contents('Tasks/(T-1) Alpha')[0]
    expect(taskAfter).toBe(taskBefore.replace(/^client::/m, 'customer::'))
    expect(fake.inspect.contents('Projects/(P-1) Launch')[0]).toMatch(/^customer:: Acme$/m)
    expect(store.getTask('Tasks/(T-1) Alpha')!.customProperties).toEqual({ customer: 'Acme' })
    // Other pages with the same property are untouched.
    expect(fake.inspect.contents('Meeting notes')[0]).toBe('client:: Acme')
  })

  it('limits a rename to the entity types its definition applies to', async () => {
    const res = await mutations.renameCustomPropertyKeys([{ from: 'client', to: 'customer', appliesTo: 'project' }])
    expect(res.updatedCount).toBe(1)
    expect(fake.inspect.contents('Tasks/(T-1) Alpha')[0]).toMatch(/^client:: Acme$/m)
    expect(fake.inspect.contents('Projects/(P-1) Launch')[0]).toMatch(/^customer:: Acme$/m)
  })
})

describe('Page link property page filters', () => {
  it('sanitizes filters: strips # and [[ ]], keeps one value for "is", needs a key for property filters', () => {
    expect(sanitizeCustomPropertyPageFilter({ kind: 'tag', operator: 'is', values: ['#Client', 'Other'] })).toEqual({
      kind: 'tag',
      operator: 'is',
      values: ['Client'],
    })
    expect(
      sanitizeCustomPropertyPageFilter({ kind: 'tag', operator: 'one-of', values: ['#[[Big Co]]', 'client', 'Client'] })
    ).toEqual({ kind: 'tag', operator: 'one-of', values: ['Big Co', 'client'] })
    expect(sanitizeCustomPropertyPageFilter({ kind: 'property', operator: 'is', values: ['x'] })).toBeUndefined()
    expect(sanitizeCustomPropertyPageFilter({ kind: 'property', property: 'pageType', operator: 'is', values: ['[[Org]]'] })).toEqual({
      kind: 'property',
      property: 'page-type',
      operator: 'is',
      values: ['Org'],
    })
    expect(sanitizeCustomPropertyPageFilter({ kind: 'tag', operator: 'is', values: [] })).toBeUndefined()
    // Kept only on Page link definitions.
    const defs = sanitizeCustomPropertyDefs([
      { key: 'owner', label: 'Owner', type: 'page-link', pageFilter: { kind: 'tag', operator: 'is', values: ['Person'] } },
      { key: 'note', label: 'Note', type: 'text', pageFilter: { kind: 'tag', operator: 'is', values: ['Person'] } },
    ])
    expect(defs[0].pageFilter).toEqual({ kind: 'tag', operator: 'is', values: ['Person'] })
    expect(defs[1].pageFilter).toBeUndefined()
    // Pre-U-28 graphs stored the filter as `nodeFilter`; it still loads (and saves back as `pageFilter`).
    const legacy = sanitizeCustomPropertyDefs([
      { key: 'owner', label: 'Owner', type: 'page-link', nodeFilter: { kind: 'tag', operator: 'is', values: ['Person'] } },
    ])
    expect(legacy[0].pageFilter).toEqual({ kind: 'tag', operator: 'is', values: ['Person'] })
    expect(legacy[0]).not.toHaveProperty('nodeFilter')
  })

  it('matches page tags and properties (is / one of), case-insensitively', () => {
    const tagged = { tags: ['client', 'vip'], type: '[[Org]]' }
    expect(matchesPageFilter({ kind: 'tag', operator: 'is', values: ['Client'] }, tagged)).toBe(true)
    expect(matchesPageFilter({ kind: 'tag', operator: 'one-of', values: ['Person', 'VIP'] }, tagged)).toBe(true)
    expect(matchesPageFilter({ kind: 'tag', operator: 'is', values: ['Person'] }, tagged)).toBe(false)
    expect(matchesPageFilter({ kind: 'property', property: 'type', operator: 'is', values: ['org'] }, tagged)).toBe(true)
    expect(matchesPageFilter({ kind: 'property', property: 'type', operator: 'is', values: ['Person'] }, { type: 'Org, Person' })).toBe(true)
    expect(matchesPageFilter({ kind: 'property', property: 'kind', operator: 'is', values: ['org'] }, tagged)).toBe(false)
    expect(matchesPageFilter(undefined, undefined)).toBe(true)
  })

  it('limits page search to matching pages', async () => {
    const index = new PageIndex(async () => [
      { originalName: 'Acme', properties: { tags: ['client'] } },
      { originalName: 'Acorn', properties: { pageType: 'vendor' } },
      { originalName: 'Ada', properties: {} },
    ])
    const tagFilter = { kind: 'tag' as const, operator: 'is' as const, values: ['Client'] }
    expect((await index.search('ac', { pageFilter: tagFilter })).map((r) => r.name)).toEqual(['Acme', 'ac'])
    expect(await index.search('Ada', { pageFilter: tagFilter })).toEqual([{ name: 'Ada', isNew: true }])
    const propFilter = { kind: 'property' as const, property: 'page-type', operator: 'one-of' as const, values: ['vendor'] }
    expect((await index.search('a', { pageFilter: propFilter })).map((r) => r.name)).toEqual(['Acorn', 'a'])
    expect(await index.listPropertyKeys()).toEqual(['page-type', 'tags'])
  })

  it('lists the most recently updated matching pages for an empty query (Logseq updatedAt)', async () => {
    const pages = Array.from({ length: 8 }, (_, i) => ({
      originalName: `Person ${i}`,
      updatedAt: 1000 + i,
      file: { id: 500 + i },
      properties: { tags: i === 7 ? ['other'] : ['person'] },
    }))
    const index = new PageIndex(async () => pages)
    const filter = { kind: 'tag' as const, operator: 'is' as const, values: ['Person'] }
    const recent = await index.search('', { pageFilter: filter, limit: 5 })
    expect(recent.map((r) => r.name)).toEqual(['Person 6', 'Person 5', 'Person 4', 'Person 3', 'Person 2'])
    expect(recent.some((r) => r.isNew)).toBe(false)
  })
})

describe('Page link pages created or checked against the filter', () => {
  const tag = { kind: 'tag' as const, operator: 'is' as const, values: ['Person'] }
  const quarter = { kind: 'property' as const, property: 'quarter', operator: 'is' as const, values: ['2026-Q4'] }

  it('formats the new-page property and the mismatch message', () => {
    expect(pageFilterPagePropertyLine(tag)).toEqual({ key: 'tags', value: '#Person' })
    expect(pageFilterPagePropertyLine({ ...tag, values: ['Big Co'] })).toEqual({ key: 'tags', value: '#[[Big Co]]' })
    expect(pageFilterPagePropertyLine(quarter)).toEqual({ key: 'quarter', value: '[[2026-Q4]]' })
    expect(describePageFilterMismatch('SomePage', tag)).toBe('Page [[SomePage]] does not match tag #Person')
    expect(describePageFilterMismatch('SomePage', { ...tag, operator: 'one-of', values: ['Person', 'Team'] })).toBe(
      'Page [[SomePage]] does not match any of tags #Person, #Team'
    )
    expect(describePageFilterMismatch('SomePage', quarter)).toBe('Page [[SomePage]] does not match property quarter:: 2026-Q4')
  })

  describe('EntityMutations.prepareNodePage', () => {
    let fake: FakeLogseq
    let restore: () => void
    let mutations: EntityMutations

    beforeEach(async () => {
      fake = createFakeLogseq({
        pages: [
          { name: 'Ada', blocks: ['tags:: Person'], properties: { tags: ['person'] } },
          { name: 'SomePage', blocks: ['hello'] },
          { name: 'Tasks/(T-4) Real', properties: { status: 'Todo' }, blocks: ['status:: Todo'] },
        ],
      })
      restore = installFakeLogseq(fake)
      const store = new TaskManagerStore()
      await store.hydrate()
      mutations = new EntityMutations(store, new TodoSyncManager(store))
    })
    afterEach(() => restore())

    it('creates a missing page with the matching tag or property', async () => {
      expect(await mutations.prepareNodePage('Person 1', tag)).toBeNull()
      expect(fake.inspect.contents('Person 1')[0]).toBe('tags:: #Person')
      expect(await mutations.prepareNodePage('Q4 Review', quarter)).toBeNull()
      expect(fake.inspect.contents('Q4 Review')[0]).toBe('quarter:: [[2026-Q4]]')
    })

    it('accepts a matching existing page and refuses one that lacks the tag, writing nothing', async () => {
      expect(await mutations.prepareNodePage('ada', tag)).toBeNull()
      fake.Editor.createPage.mockClear()
      expect(await mutations.prepareNodePage('SomePage', tag)).toBe('Page [[SomePage]] does not match tag #Person')
      expect(fake.Editor.createPage).not.toHaveBeenCalled()
      expect(fake.inspect.contents('SomePage')).toEqual(['hello'])
      // Without a filter nothing is checked or created.
      expect(await mutations.prepareNodePage('Anything', undefined)).toBeNull()
      expect(fake.Editor.createPage).not.toHaveBeenCalled()
    })

    it('refuses a missing Task/Project name whose ticket ID already exists (DT-5)', async () => {
      fake.Editor.createPage.mockClear()
      expect(await mutations.prepareNodePage('Tasks/(T-4) Old title', tag)).toBe(
        'T-4 already exists as [[Tasks/(T-4) Real]]. Pick it instead of creating a duplicate page.'
      )
      expect(fake.Editor.createPage).not.toHaveBeenCalled()
      expect(fake.inspect.page('Tasks/(T-4) Old title')).toBeNull()
      // A free ticket ID, or the other entity type, is still created.
      expect(await mutations.prepareNodePage('Projects/(P-4) New', tag)).toBeNull()
      expect(fake.inspect.contents('Projects/(P-4) New')[0]).toBe('tags:: #Person')
    })

    it('refuses it for an unfiltered Page link too, creating nothing else (DT-5)', async () => {
      fake.Editor.createPage.mockClear()
      expect(await mutations.prepareNodePage('Tasks/(T-4) Old title', undefined)).toBe(
        'T-4 already exists as [[Tasks/(T-4) Real]]. Pick it instead of creating a duplicate page.'
      )
      // The existing page, a free ticket ID or a plain page: accepted, nothing created.
      expect(await mutations.prepareNodePage('Tasks/(T-4) Real', undefined)).toBeNull()
      expect(await mutations.prepareNodePage('Tasks/(T-9) New', undefined)).toBeNull()
      expect(await mutations.prepareNodePage('Plain page', undefined)).toBeNull()
      expect(fake.Editor.createPage).not.toHaveBeenCalled()
    })

    it.each([
      ['a uuid-less leftover page', { noUuid: true }],
      ['a bare stub page', {}],
    ])('M-11: refuses a stale Task name when %s already exists at it', async (_label, extra) => {
      fake.addPage({ name: 'Tasks/(T-4) Old title', ...extra })
      const expected = 'T-4 already exists as [[Tasks/(T-4) Real]]. Pick it instead of creating a duplicate page.'
      expect(await mutations.prepareNodePage('Tasks/(T-4) Old title', undefined)).toBe(expected)
      expect(await mutations.prepareNodePage('Tasks/(T-4) Old title', tag)).toBe(expected)
    })

    it('M-11: refuses a ticket ID held only by a live page the store has not seen', async () => {
      // e.g. created with Cmd+K or synced in before hydration picked it up.
      await fake.Editor.createPage('Tasks/(T-7) Synced', {}, { redirect: false, createFirstBlock: false })
      fake.Editor.createPage.mockClear()
      expect(await mutations.prepareNodePage('Tasks/(T-7) Other title', undefined)).toBe(
        'T-7 already exists as [[Tasks/(T-7) Synced]]. Pick it instead of creating a duplicate page.'
      )
      // A genuinely free ticket ID is still accepted.
      expect(await mutations.prepareNodePage('Tasks/(T-8) Free', undefined)).toBeNull()
      expect(fake.Editor.createPage).not.toHaveBeenCalled()
    })

    it('M-11: still accepts the real entity page itself', async () => {
      expect(await mutations.prepareNodePage('tasks/(t-4) real', undefined)).toBeNull()
    })
  })
})

describe('multiple-page Page link properties', () => {
  const single: CustomPropertyDef = { key: 'owner', label: 'Owner', type: 'page-link', appliesTo: 'both' }
  const multi: CustomPropertyDef = { ...single, key: 'owners', multiple: true }

  it('M-15: splits page lists whose linked titles contain nested [[links]]', () => {
    expect(splitPageLinkValue('[[Tasks/(T-1) Call [[Alice]]]], #[[Tasks/(T-2) Ping [[Bob]]]], Carol')).toEqual([
      'Tasks/(T-1) Call [[Alice]]',
      'Tasks/(T-2) Ping [[Bob]]',
      'Carol',
    ])
  })

  it('splits page lists (commas inside links kept) and reads single vs multiple', () => {
    expect(splitPageLinkValue('[[Smith, John]], [[Ann]], #[[Big Co]], Bob, [[ann]]')).toEqual([
      'Smith, John',
      'Ann',
      'Big Co',
      'Bob',
    ])
    expect(readCustomPropertyValue(multi, '[[Jane]], [[Ann]]')).toEqual(['Jane', 'Ann'])
    expect(readCustomPropertyValue(single, '[[Jane]], [[Ann]]')).toBe('Jane')
    expect(readCustomPropertyValue(single, '#Jane')).toBe('Jane')
    expect(formatCustomPropertyDisplay(multi, '[[Jane]], [[Ann]]')).toBe('Jane, Ann')
  })

  it('T-21276: reads typed text as one page name unless it is written as links or tags', () => {
    expect(parseTypedPageNames(' Dec 28th, 2026 ')).toEqual(['Dec 28th, 2026'])
    expect(parseTypedPageNames('Page [[Nested Page]]')).toEqual(['Page [[Nested Page]]'])
    expect(parseTypedPageNames('Meet [[Ann]], Bob')).toEqual(['Meet [[Ann]], Bob'])
    expect(parseTypedPageNames('[[Dec 28th, 2026]]')).toEqual(['Dec 28th, 2026'])
    expect(parseTypedPageNames('[[Page [[Nested Page]]]]')).toEqual(['Page [[Nested Page]]'])
    expect(parseTypedPageNames('[[A]], [[B, C]], D')).toEqual(['A', 'B, C', 'D'])
    expect(parseTypedPageNames('[[A]] [[B]]')).toEqual(['A', 'B'])
    expect(parseTypedPageNames('#Tag, Bob')).toEqual(['Tag', 'Bob'])
    expect(parseTypedPageNames('  ')).toEqual([])
  })

  it('writes a list of links for multiple Page links and the first page for single ones', () => {
    expect(serializeCustomPropertyValue(multi, ['Jane', '[[Ann]]', 'jane'])).toBe('[[Jane]], [[Ann]]')
    expect(serializeCustomPropertyValue(single, ['Jane', 'Ann'])).toBe('[[Jane]]')
    expect(serializeCustomPropertyValue(multi, [])).toBeNull()
    expect(sanitizeCustomPropertyDefs([{ ...multi }, { ...single, key: 'x', type: 'text', multiple: true }])).toEqual([
      multi,
      { key: 'x', label: 'Owner', type: 'text', appliesTo: 'both' },
    ])
  })

  it('keeps `hideWhenEmpty` for any type, only when it is false (T-21318)', () => {
    const def = { key: 'x', label: 'X', type: 'checkbox', appliesTo: 'both' }
    expect(sanitizeCustomPropertyDefs([{ ...def, hideWhenEmpty: false }])).toEqual([{ ...def, hideWhenEmpty: false }])
    for (const hideWhenEmpty of [true, null, 'false', 0]) {
      expect(sanitizeCustomPropertyDefs([{ ...def, hideWhenEmpty }])).toEqual([def])
    }
  })

  it('filters by any page and sorts by the list', () => {
    expect(matchesCustomPropertyFilter(multi, '[[Jane]], [[Ann]]', ['ann'])).toBe(true)
    expect(matchesCustomPropertyFilter(multi, '[[Jane]]', ['Ann'])).toBe(false)
    const choices = getCustomPropertyFilterChoices(multi, [
      { customProperties: { owners: '[[Jane]], [[Ann]]' } },
      { customProperties: { owners: '[[Bob]]' } },
    ]).map((c) => c.token)
    expect(choices).toEqual(['Ann', 'Bob', 'Jane', CUSTOM_FILTER_ANY, CUSTOM_FILTER_EMPTY])
  })
})

describe('unmapped Block 1 properties (U-43)', () => {
  it('lists non-reserved keys with a value that no definition for the entity type maps, in order', () => {
    const values = { zeta: 'z', budget: '3', owner: 'Ada', size: 'Small', alpha: 'a' }
    expect(getUnmappedCustomPropertyKeys(DEFS, 'task', values)).toEqual(['zeta', 'owner', 'alpha'])
    expect(getUnmappedCustomPropertyKeys(DEFS, 'project', values)).toEqual(['zeta', 'size', 'alpha'])
    expect(getUnmappedCustomPropertyKeys([], 'task', { status: 'Todo', tags: 'x', blank: ' ', k: 'v' })).toEqual(['k'])
  })

  it('builds a Text definition labelled with the key', () => {
    expect(unmappedTextPropertyDef('Notes', 'project')).toEqual({
      key: 'notes',
      label: 'notes',
      type: 'text',
      appliesTo: 'project',
    })
  })
})
