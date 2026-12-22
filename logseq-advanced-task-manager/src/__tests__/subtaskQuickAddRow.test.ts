// @vitest-environment jsdom
/** T-21222: the inline add-subtask row names its immediate parent. */
import { afterEach, describe, expect, it } from 'vitest'
import { renderGroupedList } from '../ui/groupedList'
import { createMockStore, createMockUiContext, createTaskRecord } from './helpers/factories'

const root = createTaskRecord({ numericId: 42, title: 'Root', status: 'TODO' })
const child = createTaskRecord({ numericId: 43, title: 'Child', status: 'TODO', parentTask: root.originalName })
const grandchild = createTaskRecord({
  numericId: 44,
  title: 'Grandchild',
  status: 'TODO',
  parentTask: child.originalName,
})
const tasks = [root, child, grandchild]

afterEach(() => {
  document.body.innerHTML = ''
})

describe('inline add-subtask row (T-21222)', () => {
  it.each(['list', 'table'] as const)('names the immediate parent at every depth (%s)', (viewMode) => {
    const list = document.createElement('div')
    document.body.appendChild(list)
    renderGroupedList(list, createMockUiContext({ store: createMockStore({ tasks }) }), {
      groupBy: 'status',
      tasks,
      projects: [],
      showCompleted: true,
      showSubtasks: true,
      collapsedGroups: new Set(),
      expandedSubtasks: new Set(tasks.map((t) => t.lowerName)),
      viewMode,
    })
    for (const { ticketId } of tasks) {
      const input = list.querySelector<HTMLInputElement>(`[data-latm-add-subtask-input="${ticketId}"]`)!
      expect(input.placeholder).toBe(`Add subtask to ${ticketId}...`)
    }
  })
})
