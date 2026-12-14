import { resolveStatusDefinition } from '../model/workflows'
import { labelEditHandlers } from './optionEditActions'
import { labelColorSaver } from './labelColorPalette'
import type { EntityRecord, ProjectRecord, TaskRecord } from '../model/types'
import { reportFailure } from '../reportFailure'
import type { UiContext } from './context'
import { openDatePicker } from './datePicker'
import {
  createProjectInline,
  liveEntityLabels,
  openLabelsPicker,
  openPriorityPicker,
  openProjectPicker,
} from './pickers'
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
 * Each opener reads `entity` as given: callers pass the latest record (Hub rows look it up
 * when the event fires).
 */

type Entity = TaskRecord | ProjectRecord
export type EntityDateField = 'scheduled' | 'due' | 'startDate' | 'targetDate'

type DialogContext = UiContext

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

/** Writes one field patch to `entity`'s Block 1, reporting failures as a toast. */
function updateEntity(
  ctx: DialogContext,
  entity: Entity,
  patch: Partial<Record<'status' | 'priority' | 'labels' | EntityDateField | 'project', unknown>>
): void {
  if (entity.entityType === 'task') {
    reportFailure(
      ctx,
      ctx.mutations.updateTaskFields(
        entity.originalName,
        patch as Parameters<DialogContext['mutations']['updateTaskFields']>[1]
      )
    )
  } else {
    reportFailure(
      ctx,
      ctx.mutations.updateProjectFields(
        entity.originalName,
        patch as Parameters<DialogContext['mutations']['updateProjectFields']>[1]
      )
    )
  }
}

export function openEntityStatusDialog(ctx: DialogContext, entity: Entity, anchor: HTMLElement): void {
  const settings = ctx.store.settings
  const isTask = entity.entityType === 'task'
  const statusDef = resolveStatusDefinition(entity.entityType, entity.status, settings)
  openStatusPopover(ctx.doc, toAnchorRect(anchor), {
    entityType: entity.entityType,
    statuses: isTask ? settings.taskStatuses : settings.projectStatuses,
    statusGroups: isTask ? settings.taskStatusGroups : settings.projectStatusGroups,
    currentStatus: entity.status,
    actions: createHeaderPropertyActions(ctx, paneOf(entity)).status(statusDef.name),
    onSelect: (status) => updateEntity(ctx, entity, { status }),
  })
}

export function openEntityPriorityDialog(ctx: DialogContext, entity: Entity, anchor: HTMLElement): void {
  openPriorityPicker(
    ctx.doc,
    toAnchorRect(anchor),
    entity.priority,
    (priority) => updateEntity(ctx, entity, { priority }),
    createHeaderPropertyActions(ctx, paneOf(entity)).priority(entity.priority)
  )
}

/** A Task's project picker (creating a project inline assigns it to the task). */
export function openTaskProjectDialog(ctx: DialogContext, task: TaskRecord, anchor: HTMLElement): void {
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
            await ctx.mutations.updateTaskFields(task.originalName, {
              project: created.originalName,
            })
          }
        })
      )
    },
  })
}

/**
 * A date property's picker. `field` must belong to the entity type (`scheduled`/`due` for
 * tasks, `startDate`/`targetDate` for projects). Its arrow opens the stored date's journal page.
 */
export function openEntityDateDialog(
  ctx: DialogContext,
  entity: Entity,
  field: EntityDateField,
  anchor: HTMLElement
): void {
  const currentRaw = (entity as unknown as Record<EntityDateField, string | null | undefined>)[field] ?? null
  openDatePicker(ctx.doc, toAnchorRect(anchor), {
    currentRaw,
    onOpenDatePage: ctx.openPage,
    dateFormat: ctx.store.dateFormat,
    startOfWeek: ctx.store.startOfWeek,
    onSelect: (formatted) => updateEntity(ctx, entity, { [field]: formatted }),
    onClear: () => updateEntity(ctx, entity, { [field]: null }),
  })
}

/** Labels dialog; selected label rows carry the filter/open buttons. */
export function openEntityLabelsDialog(ctx: DialogContext, entity: Entity, anchor: HTMLElement): void {
  openLabelsPicker(ctx.doc, toAnchorRect(anchor), {
    selectedLabels: entity.labels,
    live: liveEntityLabels(ctx.store, entity.entityType, entity.originalName),
    availableLabels: Array.from(ctx.store.allLabels),
    labelColors: ctx.store.settings.labelColors,
    onLabelColorChange: labelColorSaver(ctx),
    edit: labelEditHandlers(ctx),
    labelActions: createHeaderPropertyActions(ctx, paneOf(entity)).label,
    onChange: (labels) => updateEntity(ctx, entity, { labels }),
  })
}
