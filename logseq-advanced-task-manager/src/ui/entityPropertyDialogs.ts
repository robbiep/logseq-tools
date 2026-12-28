import { getParentTaskCandidates } from '../model/query'
import { parentOutsideProjectWarning, sameRef } from '../model/taskLinks'
import { resolveStatusDefinition } from '../model/workflows'
import { labelEditHandlers } from './optionEditActions'
import { labelColorSaver } from './labelColorPalette'
import type { EntityRecord, ProjectRecord, TaskRecord } from '../model/types'
import { reportFailure } from '../reportFailure'
import type { UiContext } from './context'
import { openDateRangePicker } from './datePicker'
import { dateRangeFieldsFor, entityDatesPatch, type DateSide, type EntityDateField } from './dateRange'
import { openParentTaskPicker } from './parentTaskPicker'
import {
  createProjectInline,
  liveEntityLabels,
  openLabelsPicker,
  openPriorityPicker,
  openProjectPicker,
} from './pickers'
import { togglePicker } from './pickerToggle'
import { toAnchorRect } from './popoverPosition'
import { createHeaderPropertyActions } from './propertyActions'
import { openStatusPopover } from './statusPopover'

/**
 * One Task's or Project's property dialogs (F1.6 / F1.6.1), shared by the Task/Project page
 * headers and the Tasks Hub rows (task list rows, project group headers, Projects pane
 * table/list/grid) so both open the SAME dialog with the same filter (Hub temporary view) and
 * open-page buttons, and write through the same mutation. Bulk bars and the create modal edit
 * several or not-yet-existing entities, so they keep calling the plain pickers.
 *
 * Each opener reads `entity` as given: callers pass the latest record (looked up when the event
 * fires). Writes look it up again, since the page may be renamed while the dialog is open. Called
 * again from the trigger whose dialog is open, it dismisses it instead (`togglePicker`).
 */

type Entity = TaskRecord | ProjectRecord
export type { EntityDateField } from './dateRange'

type DialogContext = UiContext

/** `togglePicker` id of one property of `entity`: its ticket id, which survives a rename. */
export const entityPickerId = (entity: EntityRecord, property: string) =>
  `${entity.entityType}:${entity.ticketId}:${property}`

const paneOf = (entity: Entity) => (entity.entityType === 'task' ? 'tasks' : 'projects')

/**
 * `entity` as the store caches it now (by page uuid, else name), else `entity` itself: it may have
 * been edited or renamed since a control was rendered with it.
 */
export function latestEntity<T extends EntityRecord>(ctx: UiContext, entity: T): T {
  const { store } = ctx
  const byUuid = store.getEntityByUuid(entity.uuid)
  if (byUuid?.entityType === entity.entityType) return byUuid as T
  const byName =
    entity.entityType === 'task' ? store.getTask(entity.originalName) : store.getProject(entity.originalName)
  return (byName as T | null) ?? entity
}

/** Writes one field patch to `entity`'s Block 1 (under its current name), reporting failures as a toast. */
function updateEntity(
  ctx: DialogContext,
  entity: Entity,
  patch: Partial<Record<'status' | 'priority' | 'labels' | EntityDateField | 'project', unknown>>
): void {
  const { originalName } = latestEntity(ctx, entity)
  if (entity.entityType === 'task') {
    reportFailure(
      ctx,
      ctx.mutations.updateTaskFields(
        originalName,
        patch as Parameters<DialogContext['mutations']['updateTaskFields']>[1]
      )
    )
  } else {
    reportFailure(
      ctx,
      ctx.mutations.updateProjectFields(
        originalName,
        patch as Parameters<DialogContext['mutations']['updateProjectFields']>[1]
      )
    )
  }
}

export function openEntityStatusDialog(ctx: DialogContext, entity: Entity, anchor: HTMLElement): void {
  const settings = ctx.store.settings
  const isTask = entity.entityType === 'task'
  const statusDef = resolveStatusDefinition(entity.entityType, entity.status, settings)
  togglePicker(anchor, entityPickerId(entity, 'status'), () => {
    openStatusPopover(ctx.doc, toAnchorRect(anchor), {
      entityType: entity.entityType,
      statuses: isTask ? settings.taskStatuses : settings.projectStatuses,
      statusGroups: isTask ? settings.taskStatusGroups : settings.projectStatusGroups,
      currentStatus: entity.status,
      actions: createHeaderPropertyActions(ctx, paneOf(entity)).status(statusDef.name),
      onSelect: (status) => updateEntity(ctx, entity, { status }),
    })
  })
}

export function openEntityPriorityDialog(ctx: DialogContext, entity: Entity, anchor: HTMLElement): void {
  togglePicker(anchor, entityPickerId(entity, 'priority'), () => {
    openPriorityPicker(
      ctx.doc,
      toAnchorRect(anchor),
      entity.priority,
      (priority) => updateEntity(ctx, entity, { priority }),
      createHeaderPropertyActions(ctx, paneOf(entity)).priority(entity.priority)
    )
  })
}

/** A Task's project picker (creating a project inline assigns it to the task). */
export function openTaskProjectDialog(ctx: DialogContext, task: TaskRecord, anchor: HTMLElement): void {
  togglePicker(anchor, entityPickerId(task, 'project'), () => {
    openProjectPicker(ctx.doc, toAnchorRect(anchor), {
      projects: ctx.store.getAllProjects(),
      currentProject: task.project,
      settings: ctx.store.settings,
      actions: createHeaderPropertyActions(ctx, 'tasks').project(task.project),
      onSelect: (project) => updateEntity(ctx, task, { project }),
      onCreateNewProject: (title) => {
        reportFailure(
          ctx,
          createProjectInline(ctx, title).then(async (created) => {
            if (created) {
              await ctx.mutations.updateTaskFields(latestEntity(ctx, task).originalName, {
                project: created.originalName,
              })
            }
          })
        )
      },
    })
  })
}

/**
 * Makes `parent` the parent of every task in `taskNames`, or clears their parent (`null`), T-21226.
 *
 * A task in another project than `parent` takes the parent's, which `updateTaskFields` cascades to
 * its subtasks; clearing keeps the project. Tasks already linked that way are not written. Selected
 * tasks nested in each other all become direct subtasks of `parent`.
 */
export async function assignParentTask(
  ctx: UiContext,
  taskNames: readonly string[],
  parent: TaskRecord | null
): Promise<void> {
  const { store, mutations } = ctx
  // Looked up again: it may have been renamed or deleted while the picker was open.
  const target = parent && store.getTask(latestEntity(ctx, parent).originalName)
  if (parent && !target) {
    ctx.showToast('Could not set the parent: the task no longer exists.', 'warning')
    return
  }
  const patchFor = (task: TaskRecord) => ({
    ...(sameRef(task.parentTask, target?.originalName) ? {} : { parentTask: target?.originalName ?? null }),
    ...(target && !sameRef(task.project, target.project) ? { project: target.project } : {}),
  })
  const changed = taskNames.flatMap((name) => {
    const task = store.getTask(name)
    return task && Object.keys(patchFor(task)).length > 0 ? [task] : []
  })
  if (changed.length === 1) await mutations.updateTaskFields(changed[0].originalName, patchFor(changed[0]))
  // The patch is built per task as its turn comes: an earlier one may have moved its project already.
  else if (changed.length > 1) await mutations.bulkUpdateTaskFields(changed.map((t) => t.originalName), patchFor)
}

/** A Task's parent picker (T-21226). */
export function openTaskParentDialog(ctx: DialogContext, task: TaskRecord, anchor: HTMLElement): void {
  togglePicker(anchor, entityPickerId(task, 'parent'), () => {
    openParentTaskPicker(ctx.doc, toAnchorRect(anchor), {
      tasks: getParentTaskCandidates(ctx.store.getAllTasks(), [task], ctx.store.settings),
      currentParent: task.parentTask,
      settings: ctx.store.settings,
      actions: createHeaderPropertyActions(ctx, 'tasks').parent(task.parentTask),
      warningFor: (parent) => parentOutsideProjectWarning([latestEntity(ctx, task)], latestEntity(ctx, parent)),
      onSelect: (parent) => reportFailure(ctx, assignParentTask(ctx, [latestEntity(ctx, task).originalName], parent)),
    })
  })
}

/**
 * The built-in dates' dual picker (U-67): `Scheduled → Due` for tasks, `Start → Target` for
 * projects, opened on `side` (default: the delivery date, `Due` / `Target`). Its arrow opens the
 * active side's stored journal page.
 */
export function openEntityDatesDialog(
  ctx: DialogContext,
  entity: Entity,
  anchor: HTMLElement,
  side: DateSide = 'second'
): void {
  const fields = dateRangeFieldsFor(entity.entityType)
  const raw = (field: EntityDateField) =>
    (entity as unknown as Record<EntityDateField, string | null | undefined>)[field] ?? null
  togglePicker(anchor, entityPickerId(entity, 'dates'), () => {
    openDateRangePicker(ctx.doc, toAnchorRect(anchor), {
      first: { label: fields.firstLabel, currentRaw: raw(fields.first) },
      second: { label: fields.secondLabel, currentRaw: raw(fields.second) },
      initialSide: side,
      onOpenDatePage: ctx.openPage,
      dateFormat: ctx.store.dateFormat,
      startOfWeek: ctx.store.startOfWeek,
      // From the dates as stored now, not as shown: an edit may write the other side too, which may
      // have changed (sync, another window) since the picker opened.
      onChange: (_patch, edits) =>
        updateEntity(ctx, entity, entityDatesPatch(latestEntity(ctx, entity), edits, ctx.store.dateFormat)),
    })
  })
}

/** Labels dialog; selected label rows carry the filter/open buttons. */
export function openEntityLabelsDialog(ctx: DialogContext, entity: Entity, anchor: HTMLElement): void {
  togglePicker(anchor, entityPickerId(entity, 'labels'), () => {
    openLabelsPicker(ctx.doc, toAnchorRect(anchor), {
      selectedLabels: entity.labels,
      live: liveEntityLabels(ctx.store, entity.entityType, () => latestEntity(ctx, entity).originalName),
      availableLabels: Array.from(ctx.store.allLabels),
      labelColors: ctx.store.settings.labelColors,
      onLabelColorChange: labelColorSaver(ctx),
      edit: labelEditHandlers(ctx),
      labelActions: createHeaderPropertyActions(ctx, paneOf(entity)).label,
      onChange: (labels) => updateEntity(ctx, entity, { labels }),
    })
  })
}
