/**
 * The Create Task dialog's properties: the detail page's Properties table
 * (`entityPropertiesTable.ts`) over a draft task that exists only in memory. Rows open the same
 * shared pickers as on a Task page, without the F1.6 filter / open-page buttons (there is no page
 * yet), and each change updates the draft and re-renders the table. `get()` returns the draft as
 * `createTask` input.
 *
 * The table also re-renders on store changes, so a project, label color or select option edited
 * from one of these pickers shows at once.
 */
import type { CreateTaskInput } from '../data/mutations'
import {
  findCustomPropertyDef,
  listEntityCustomPropertyRows,
  serializeCustomPropertyValue,
} from '../model/customProperties'
import { getParentTaskCandidates } from '../model/query'
import { parentOutsideProjectWarning } from '../model/taskLinks'
import type { TaskCreationDefaults, TaskRecord } from '../model/types'
import { getDefaultStatusName } from '../model/workflows'
import { reportFailure } from '../reportFailure'
import type { UiContext } from './context'
import { openCustomPropertyTargetEditor } from './customPropertyFields'
import { openDateRangePicker } from './datePicker'
import { dateFieldsPatch, dateRangeFieldsFor, dateSideFromEvent } from './dateRange'
import { asHostElement } from './dom'
import {
  capturePropsTableFocus,
  renderEntityPropertiesTable,
  type BuiltInPropertyRow,
  type PropertyRowEditors,
} from './entityPropertiesTable'
import { latestEntity } from './entityPropertyDialogs'
import { labelColorSaver } from './labelColorPalette'
import { labelEditHandlers } from './optionEditActions'
import { openParentTaskPicker } from './parentTaskPicker'
import { createProjectInline, openLabelsPicker, openPriorityPicker, openProjectPicker } from './pickers'
import { togglePicker } from './pickerToggle'
import { toAnchorRect } from './popoverPosition'
import { destroyPropsTableFitsIn } from './propsRowFit'
import { openStatusPopover } from './statusPopover'

export interface TaskDraftProperties {
  el: HTMLElement
  /** The properties as `createTask` input; empty custom properties are left out. */
  get(): Omit<CreateTaskInput, 'title'>
  /** Whether any property differs from what the dialog opened with. */
  hasChanges(): boolean
  destroy(): void
}

/** A task record holding `defaults`; it has no page, so its identity fields are blank. */
function createDraft(ctx: UiContext, defaults: TaskCreationDefaults): TaskRecord {
  return {
    entityType: 'task',
    originalName: '',
    lowerName: '',
    ticketId: '',
    numericId: 0,
    title: '',
    status: defaults.status ?? getDefaultStatusName('task', ctx.store.settings),
    project: defaults.project ?? null,
    priority: defaults.priority ?? null,
    scheduled: defaults.scheduled ?? null,
    due: defaults.due ?? null,
    parentTask: defaults.parentTask ?? null,
    labels: [...(defaults.labels ?? [])],
    order: null,
    rawBlock1Content: null,
    hasPropertiesBlock: false,
    statusHistory: [],
    propsExpanded: true,
    tasksExpanded: false,
    customProperties: { ...defaults.extraProperties },
    commentCount: 0,
    commentsBlockUuid: null,
  }
}

export function createTaskDraftProperties(ctx: UiContext, defaults: TaskCreationDefaults): TaskDraftProperties {
  const { doc, store } = ctx
  let draft = createDraft(ctx, defaults)
  const initialDraft = draft
  let showEmpty = false
  let destroyed = false
  const el = doc.createElement('div')
  el.className = 'latm-create-task-props'

  const update = (patch: Partial<TaskRecord>) => {
    draft = { ...draft, ...patch }
    render()
  }

  /** Like `assignParentTask` on a saved task: the draft takes the parent's project, and keeps its own when cleared. */
  const setParent = (parent: TaskRecord | null) => {
    if (!parent) {
      update({ parentTask: null })
      return
    }
    // Looked up again: it may have been renamed or deleted while the picker was open.
    const target = store.getTask(latestEntity(ctx, parent).originalName)
    if (target) update({ parentTask: target.originalName, project: target.project })
    else ctx.showToast('Could not set the parent: the task no longer exists.', 'warning')
  }

  const openPicker: Record<BuiltInPropertyRow, (anchor: HTMLElement, e: MouseEvent) => void> = {
    status: (anchor) =>
      openStatusPopover(doc, toAnchorRect(anchor), {
        entityType: 'task',
        statuses: store.settings.taskStatuses,
        statusGroups: store.settings.taskStatusGroups,
        currentStatus: draft.status,
        onSelect: (status) => update({ status }),
      }),
    priority: (anchor) =>
      openPriorityPicker(doc, toAnchorRect(anchor), draft.priority, (priority) => update({ priority })),
    project: (anchor) =>
      openProjectPicker(doc, toAnchorRect(anchor), {
        projects: store.getAllProjects(),
        currentProject: draft.project,
        settings: store.settings,
        onSelect: (project) => update({ project }),
        onCreateNewProject: (title) =>
          reportFailure(
            ctx,
            createProjectInline(ctx, title).then((created) => {
              if (created) update({ project: created.originalName })
            })
          ),
      }),
    parent: (anchor) =>
      openParentTaskPicker(doc, toAnchorRect(anchor), {
        // The new task has no subtasks yet, so any task can be its parent.
        tasks: getParentTaskCandidates(store.getAllTasks(), [], store.settings),
        currentParent: draft.parentTask,
        settings: store.settings,
        warningFor: (parent) => parentOutsideProjectWarning([draft], latestEntity(ctx, parent)),
        onSelect: setParent,
      }),
    dates: (anchor, e) => {
      const fields = dateRangeFieldsFor('task')
      openDateRangePicker(doc, toAnchorRect(anchor), {
        first: { label: fields.firstLabel, currentRaw: draft.scheduled },
        second: { label: fields.secondLabel, currentRaw: draft.due },
        initialSide: dateSideFromEvent(e),
        dateFormat: store.dateFormat,
        startOfWeek: store.startOfWeek,
        onChange: (patch) => update(dateFieldsPatch(fields, patch)),
      })
    },
    labels: (anchor) =>
      openLabelsPicker(doc, toAnchorRect(anchor), {
        selectedLabels: draft.labels,
        availableLabels: Array.from(store.allLabels),
        labelColors: store.settings.labelColors,
        onLabelColorChange: labelColorSaver(ctx),
        edit: labelEditHandlers(ctx, { onSelectionEdited: (labels) => update({ labels }) }),
        onChange: (labels) => update({ labels }),
      }),
  }

  const editors: PropertyRowEditors = {
    latest: () => draft,
    openBuiltIn: (row, anchor, e) => togglePicker(anchor, `draft:${row}`, () => openPicker[row](anchor, e)),
    openCustom: (def, anchor) => {
      // As configured now: an option created meanwhile keeps its spelling.
      const liveDef = () => findCustomPropertyDef(store.settings.customProperties, def.key, 'task') ?? def
      const open = () =>
        openCustomPropertyTargetEditor(
          ctx,
          {
            read: () => draft.customProperties[def.key] ?? null,
            save: (value) => {
              const { [def.key]: _old, ...rest } = draft.customProperties
              const raw = serializeCustomPropertyValue(liveDef(), value, { dateFormat: store.dateFormat })
              update({ customProperties: raw === null ? rest : { ...rest, [def.key]: raw } })
            },
          },
          def,
          anchor
        )
      // A checkbox has no popover: every click toggles its value.
      if (def.type === 'checkbox') open()
      else togglePicker(anchor, `draft:cprop:${def.key}`, open)
    },
  }

  /** Puts keyboard focus back on the row that had it once the table is re-rendered. */
  const captureFocus = (): (() => void) => {
    const restoreShared = capturePropsTableFocus(el)
    const active = asHostElement(doc.activeElement)
    const key = active && el.contains(active) ? active.closest('[data-latm-prop-row]')?.getAttribute('data-latm-prop-row') : null
    return () => {
      restoreShared()
      if (!key || el.contains(doc.activeElement)) return
      const row = Array.from(el.querySelectorAll('[data-latm-prop-row]')).find(
        (r) => r.getAttribute('data-latm-prop-row') === key
      )
      row?.querySelector<HTMLElement>('button:not([tabindex="-1"])')?.focus({ preventScroll: true })
    }
  }

  const render = () => {
    // A project created from the picker can arrive after the dialog closed.
    if (destroyed) return
    const restoreFocus = captureFocus()
    destroyPropsTableFitsIn(el)
    el.replaceChildren(
      renderEntityPropertiesTable(ctx, draft, {
        showEmpty,
        onToggleShowEmpty: (next) => {
          showEmpty = next
        },
        editors,
        plainLinks: true,
      })
    )
    restoreFocus()
  }
  render()
  const unsubscribe = store.subscribe(render)

  const toInput = (task: TaskRecord): Omit<CreateTaskInput, 'title'> => ({
    status: task.status,
    priority: task.priority,
    project: task.project,
    parentTask: task.parentTask,
    scheduled: task.scheduled,
    due: task.due,
    labels: [...task.labels],
    extraProperties: Object.fromEntries(
      listEntityCustomPropertyRows(store.settings.customProperties, task).flatMap(({ def, raw, empty }) =>
        empty || raw === null ? [] : [[def.key, raw]]
      )
    ),
  })
  /** What would be saved, so an unchecked checkbox equals an unset one; label order is ignored. */
  const comparable = (task: TaskRecord) => JSON.stringify(toInput({ ...task, labels: [...task.labels].sort() }))

  return {
    el,
    get: () => toInput(draft),
    hasChanges: () => comparable(draft) !== comparable(initialDraft),
    destroy: () => {
      destroyed = true
      unsubscribe()
      destroyPropsTableFitsIn(el)
    },
  }
}
