import { getProjectProgress } from '../model/hierarchy'
import { isTaskInProject } from '../model/query'
import type { ProjectRecord } from '../model/types'
import { reportFailure } from '../reportFailure'
import type { UiContext } from './context'
import { createEntityHeaderShell, renderEntityPills } from './entityHeaderShell'
import { latestEntity } from './entityPropertyDialogs'
import type { EntityTaskListUiState } from './entityTaskList'
import { createEntityTasksSection, createTasksActionButton } from './entityTasksSection'
import { renderHeaderPropertiesRegion } from './headerPropertiesRegion'
import { createAddTaskSplitButton, createTaskInline } from './taskLinkPicker'

export interface ProjectViewState extends EntityTaskListUiState {
  /** Session-only (per view): the expanded Properties table shows empty custom properties. */
  propsShowEmpty?: boolean
  /**
   * Main view only: toggles the Wide layout's side panel (right rail). Set, the header's
   * table toggle cell and the rail's Properties heading get a side panel toggle button.
   */
  onToggleSidePanel?: () => void
}

export function renderProjectHeader(
  container: HTMLElement,
  ctx: UiContext,
  project: ProjectRecord,
  viewState: ProjectViewState
): void {
  const { doc, store, mutations } = ctx
  const settings = store.settings
  const prog = getProjectProgress(project.lowerName, store.getAllTasks(), settings)

  const { card, controllers, mount } = createEntityHeaderShell(ctx, container, project)

  // Properties region: the single-line built-in pills (collapsed) or the unified Properties table
  // (expanded), with the table toggle top right. Hidden by CSS in the Wide layout, whose right
  // rail holds the table.
  card.appendChild(
    renderHeaderPropertiesRegion(ctx, project, {
      owner: container,
      viewState,
      renderPills: () => renderEntityPills(ctx, project, controllers),
    })
  )

  // Tasks section (`entityTasksSection.ts`). Its Add Task split button shows collapsed and
  // expanded; the chevron links an existing task instead of opening the modal.
  const addTaskBtn = createTasksActionButton(doc, {
    icon: 'plus',
    title: 'Add Task',
    label: 'Add Task',
    onClick: () => ctx.openCreateTaskModal({ project: latestEntity(ctx, project).originalName }),
  })
  const addTaskSplit = createAddTaskSplitButton(ctx, {
    owner: container,
    primary: addTaskBtn,
    getTarget: () => latestEntity(ctx, project),
    onSelect: (task) => {
      // The task or the project may have been renamed while the popover was open.
      const { originalName } = latestEntity(ctx, task)
      reportFailure(
        ctx,
        mutations.updateTaskFields(originalName, { project: latestEntity(ctx, project).originalName })
      )
    },
    onCreateNewTask: (title) =>
      void createTaskInline(ctx, title, { project: latestEntity(ctx, project).originalName }),
  })

  const tasksSection = createEntityTasksSection(ctx, {
    owner: container,
    kind: 'project',
    entity: project,
    // Always shown, `0 / 0` included: only Task pages without subtasks hide the bar and count;
    // a Project is about its tasks, so an empty one still shows where progress goes.
    progress: prog,
    addControl: addTaskSplit,
    ui: viewState,
    scope: () => {
      const latest = latestEntity(ctx, project)
      return {
        tasks: store.getAllTasks().filter((t) => isTaskInProject(t, project.ticketId, store.projectsByLower)),
        projects: [latest],
        projectName: latest.originalName,
      }
    },
  })
  controllers.push(tasksSection)
  card.appendChild(tasksSection.el)
  mount()
}
