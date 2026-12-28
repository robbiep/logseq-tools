import type {
  EntityType,
  GraphState,
  HubGroupBy,
  StatusDefinition,
  StatusGroupId,
  StatusIconId,
} from '../model/types'
import { customPropertyKeyRenameMaps } from '../model/customProperties'
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  NOTIFICATION_GROUP_SETTING,
  type NotificationGroup,
  type NotificationSettings,
} from '../model/notifications'
import {
  rewriteHubViewStateForStatusChanges,
  rewriteViewStateForCustomPropertyKeyRenames,
  rewriteProjectSavedViewsForStatusChanges,
  rewriteSavedViewsForStatusChanges,
} from '../model/views'
import {
  buildStatusMigrationPlan,
  countEntitiesMatchingStatuses,
  DEFAULT_SETTINGS,
  defaultColorForGroup,
  defaultIconForGroup,
  type DeletedStatusTarget,
  type DraftStatusSnapshot,
  getDefaultStatusNameFromList,
  getFunnelingOriginNamesForDraft,
  hasDuplicateStatusName,
  orderStatusesByGroup,
  setDefaultStatus,
  SETTINGS_STATUS_GROUP_ORDER,
  syncCategoryForGroup,
  validateStatusList,
} from '../model/workflows'
import { formatShortcut, isReservedShortcut, shortcutFromEvent } from '../model/shortcut'
import { isGraphChangedError } from '../data/graphChanged'
import { reportFailure } from '../reportFailure'
import type { UiContext } from './context'
import { isMacPlatform } from './hubSearchShortcut'
import { closeActiveIconPicker, openIconPicker } from './iconPicker'
import {
  customPropertyDraftsToDefs,
  getCustomPropertyKeyRenames,
  renderCustomPropertiesSettings,
  toCustomPropertyDrafts,
  validateCustomPropertyDrafts,
  type CustomPropertyDraft,
} from './customPropertiesSettings'
import { createStatusIcon, createUiIcon } from './icons'
import { closeActiveModal, openDeleteStatusModal } from './modals'
import { SHORTCUT_RECORDER_ATTR } from './newTaskShortcut'
import { stopEvents, toAnchorRect } from './popoverPosition'

let activeSettingsDrawerClose: (() => void) | null = null

export function closeActiveSettingsDrawer(): void {
  if (activeSettingsDrawerClose) {
    activeSettingsDrawerClose()
    activeSettingsDrawerClose = null
  }
}

interface PendingAddState {
  entityType: EntityType
  groupId: StatusGroupId
  name: string
  icon: StatusIconId
  color: string
  error: string | null
}

export function openSettingsDrawer(ctx: UiContext): void {
  closeActiveSettingsDrawer()
  const { doc, store } = ctx

  let nextDraftSeq = 1
  const makeDraftId = () => `draft-status-${nextDraftSeq++}`
  const toDraftList = (
    statuses: readonly StatusDefinition[],
    originLookup?: ReadonlyArray<StatusDefinition>
  ): DraftStatusSnapshot[] =>
    orderStatusesByGroup(statuses).map((s) => {
      const origMatch = originLookup
        ? originLookup.find((o) => o.name.trim().toLowerCase() === s.name.trim().toLowerCase())
        : s
      return {
        ...s,
        draftId: makeDraftId(),
        originName: origMatch ? origMatch.name : null,
      }
    })

  const initialTaskStatuses = orderStatusesByGroup(
    store.settings.taskStatuses.map((s) => ({ ...s }))
  )
  const initialProjectStatuses = orderStatusesByGroup(
    store.settings.projectStatuses.map((s) => ({ ...s }))
  )

  const deletedTaskTargets = new Map<string, DeletedStatusTarget>()
  const deletedProjectTargets = new Map<string, DeletedStatusTarget>()

  const draft: {
    taskStatuses: DraftStatusSnapshot[]
    projectStatuses: DraftStatusSnapshot[]
    hideRawPropertiesOnEntityPages: boolean
    defaultHubGroupBy: HubGroupBy
    showCompletedByDefault: boolean
    enableLinkedTodoSync: boolean
    newTaskShortcut: string
    notifications: NotificationSettings
    customProperties: CustomPropertyDraft[]
  } = {
    taskStatuses: toDraftList(initialTaskStatuses),
    projectStatuses: toDraftList(initialProjectStatuses),
    hideRawPropertiesOnEntityPages: store.settings.hideRawPropertiesOnEntityPages,
    defaultHubGroupBy: store.settings.defaultHubGroupBy,
    showCompletedByDefault: store.settings.showCompletedByDefault,
    enableLinkedTodoSync: store.settings.enableLinkedTodoSync,
    newTaskShortcut: store.settings.newTaskShortcut,
    notifications: {
      showNotifications: store.settings.showNotifications,
      showErrorNotifications: store.settings.showErrorNotifications,
      showInfoNotifications: store.settings.showInfoNotifications,
    },
    customProperties: toCustomPropertyDrafts(store.settings.customProperties),
  }
  const initialCustomPropertiesJson = JSON.stringify(store.settings.customProperties)

  /** Workflow tabs edit one entity type's statuses; `properties` is the Custom Properties tab. */
  let activeTab: EntityType | 'properties' = 'task'
  let pendingAdd: PendingAddState | null = null
  let dragSourceIndex: number | null = null

  const backdrop = doc.createElement('div')
  backdrop.className = 'latm-drawer-backdrop forbid-edit'
  backdrop.setAttribute('data-latm-mount', 'settings-drawer')
  stopEvents(backdrop, ['mousedown', 'mouseup', 'click'])

  const drawer = doc.createElement('div')
  drawer.className = 'latm-drawer forbid-edit'
  drawer.setAttribute('role', 'dialog')
  drawer.setAttribute('aria-label', 'Workflow Settings')
  stopEvents(drawer, ['mousedown', 'mouseup', 'click', 'keydown', 'keyup', 'input'])

  const header = doc.createElement('div')
  header.className = 'latm-drawer-header'
  const title = doc.createElement('h2')
  title.style.cssText = 'margin:0;font-size:16px;font-weight:700;'
  title.textContent = 'Workflow & Status Settings'
  const closeBtn = doc.createElement('button')
  closeBtn.type = 'button'
  closeBtn.className = 'latm-icon-btn forbid-edit'
  closeBtn.setAttribute('aria-label', 'Close settings')
  closeBtn.appendChild(createUiIcon(doc, 'close', 15))
  header.append(title, closeBtn)

  const body = doc.createElement('div')
  body.className = 'latm-drawer-body'

  drawer.append(header, body)
  backdrop.appendChild(drawer)

  let closed = false
  let closeDeleteStatusModal: (() => void) | null = null
  const onEsc = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      // If an icon picker or modal is open, let its Escape listener close it first
      if (doc.querySelector('[data-latm-mount="icon-picker"], [data-latm-mount="modal"]')) return
      e.preventDefault()
      close()
    }
  }
  const close = () => {
    if (closed) return
    closed = true
    closeActiveIconPicker()
    // Only the drawer's own dialog: a New Task dialog opened over the drawer stays (T-21306).
    closeDeleteStatusModal?.()
    doc.removeEventListener('keydown', onEsc, true)
    backdrop.remove()
    if (activeSettingsDrawerClose === close) activeSettingsDrawerClose = null
  }

  closeBtn.addEventListener('click', close)
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close()
  })
  doc.addEventListener('keydown', onEsc, true)

  const moveStatusToGroup = (
    entityType: EntityType,
    list: DraftStatusSnapshot[],
    fromIndex: number,
    targetGroup: StatusGroupId,
    insertBeforeIndex?: number
  ) => {
    if (fromIndex < 0 || fromIndex >= list.length) return
    const [moved] = list.splice(fromIndex, 1)
    moved.group = targetGroup
    moved.category = syncCategoryForGroup(entityType, moved.category, targetGroup, moved.icon)

    if (insertBeforeIndex !== undefined && insertBeforeIndex >= 0) {
      const adjusted = fromIndex < insertBeforeIndex ? insertBeforeIndex - 1 : insertBeforeIndex
      const clamped = Math.max(0, Math.min(list.length, adjusted))
      list.splice(clamped, 0, moved)
    } else {
      // Append at the end of the target group's contiguous region (or end of list)
      let lastIdxInGroup = -1
      for (let i = 0; i < list.length; i++) {
        if (list[i].group === targetGroup) lastIdxInGroup = i
      }
      if (lastIdxInGroup >= 0) {
        list.splice(lastIdxInGroup + 1, 0, moved)
      } else {
        list.push(moved)
      }
    }
  }

  let saveBtnRef: HTMLButtonElement | null = null
  let globalErrRef: HTMLDivElement | null = null
  let migrationBannerRef: HTMLDivElement | null = null
  const rowInputMap = new Map<number, { input: HTMLInputElement; errEl: HTMLDivElement }>()

  const updateMigrationPreviewUi = () => {
    if (!migrationBannerRef) return
    const taskPlan = buildStatusMigrationPlan(
      'task',
      initialTaskStatuses,
      draft.taskStatuses,
      deletedTaskTargets
    )
    const projPlan = buildStatusMigrationPlan(
      'project',
      initialProjectStatuses,
      draft.projectStatuses,
      deletedProjectTargets
    )

    const parts: string[] = []
    const allTasks = store.getAllTasks()
    for (const entry of taskPlan.entries) {
      const cnt = countEntitiesMatchingStatuses(
        allTasks,
        new Set([entry.fromName.trim().toLowerCase()])
      )
      if (cnt > 0) {
        const noun = cnt === 1 ? 'task' : 'tasks'
        const suffix = entry.kind === 'delete' ? `${cnt} ${noun}, deleted` : `${cnt} ${noun}`
        parts.push(`Task "${entry.fromName}" -> "${entry.toName}" (${suffix})`)
      }
    }

    const allProjects = store.getAllProjects()
    for (const entry of projPlan.entries) {
      const cnt = countEntitiesMatchingStatuses(
        allProjects,
        new Set([entry.fromName.trim().toLowerCase()])
      )
      if (cnt > 0) {
        const noun = cnt === 1 ? 'project' : 'projects'
        const suffix = entry.kind === 'delete' ? `${cnt} ${noun}, deleted` : `${cnt} ${noun}`
        parts.push(`Project "${entry.fromName}" -> "${entry.toName}" (${suffix})`)
      }
    }

    if (parts.length === 0) {
      migrationBannerRef.textContent = ''
      migrationBannerRef.style.display = 'none'
    } else {
      migrationBannerRef.textContent = `Saving will update: ${parts.join(' · ')}`
      migrationBannerRef.style.display = 'block'
    }
  }

  const updateValidationUi = () => {
    const activeList = activeTab === 'task' ? draft.taskStatuses : draft.projectStatuses
    const taskVal = validateStatusList(draft.taskStatuses)
    const projVal = validateStatusList(draft.projectStatuses)
    const activeVal = activeTab === 'task' ? taskVal : projVal

    for (let i = 0; i < activeList.length; i++) {
      const refs = rowInputMap.get(i)
      if (!refs) continue
      const msg = activeVal.errorsByIndex.get(i) ?? ''
      refs.input.classList.toggle('latm-input-error', Boolean(msg))
      refs.errEl.textContent = msg
      refs.errEl.style.display = msg ? 'block' : 'none'
    }

    const propsValid = validateCustomPropertyDrafts(draft.customProperties).valid
    const allValid = taskVal.valid && projVal.valid && propsValid
    if (saveBtnRef) {
      saveBtnRef.disabled = !allValid
    }
    if (globalErrRef) {
      if (taskVal.valid && projVal.valid && !propsValid) {
        globalErrRef.textContent =
          activeTab === 'properties'
            ? 'Fix the custom properties marked above before saving.'
            : 'Fix the invalid custom properties (Custom Properties tab) before saving.'
        globalErrRef.style.display = 'block'
      } else if (!allValid) {
        const otherTabInvalid = activeTab === 'task' ? !projVal.valid : !taskVal.valid
        globalErrRef.textContent = otherTabInvalid
          ? `Fix duplicate or empty status names in ${activeTab === 'task' ? 'Project' : 'Task'} Workflow before saving.`
          : 'Fix duplicate or empty status names before saving.'
        globalErrRef.style.display = 'block'
      } else {
        globalErrRef.textContent = ''
        globalErrRef.style.display = 'none'
      }
    }
    updateMigrationPreviewUi()
  }

  const renderGroupBoard = (
    entityType: EntityType,
    list: DraftStatusSnapshot[],
    deletedTargets: Map<string, DeletedStatusTarget>
  ) => {
    const wrap = doc.createElement('div')
    wrap.className = 'latm-settings-groups-wrap'

    const intro = doc.createElement('div')
    intro.className = 'latm-settings-hint'
    intro.style.marginBottom = '10px'
    intro.textContent =
      'Drag statuses between Backlog, Active, and Closed to change their grouping. Click any icon to customize its icon and color.'
    wrap.appendChild(intro)

    for (const groupDef of SETTINGS_STATUS_GROUP_ORDER) {
      const card = doc.createElement('div')
      card.className = 'latm-settings-group-card'
      card.setAttribute('data-latm-settings-group', groupDef.id)

      const itemsInGroup = list
        .map((st, index) => ({ st, index }))
        .filter(({ st }) => st.group === groupDef.id)

      // Group drop target
      card.addEventListener('dragover', (e) => {
        if (dragSourceIndex === null) return
        e.preventDefault()
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
        card.classList.add('latm-settings-group-drop-active')
      })
      card.addEventListener('dragleave', (e) => {
        const related = e.relatedTarget as Node | null
        if (related && card.contains(related)) return
        card.classList.remove('latm-settings-group-drop-active')
      })
      card.addEventListener('drop', (e) => {
        e.preventDefault()
        card.classList.remove('latm-settings-group-drop-active')
        const rawIdx = dragSourceIndex ?? Number(e.dataTransfer?.getData('text/plain') ?? NaN)
        dragSourceIndex = null
        if (!Number.isInteger(rawIdx) || rawIdx < 0 || rawIdx >= list.length) return
        moveStatusToGroup(entityType, list, rawIdx, groupDef.id)
        renderBody()
      })

      // Group header
      const grpHeader = doc.createElement('div')
      grpHeader.className = 'latm-settings-group-header'

      const grpLeft = doc.createElement('div')
      grpLeft.className = 'latm-settings-group-title'
      const nameSpan = doc.createElement('strong')
      nameSpan.textContent = groupDef.name
      const cntSpan = doc.createElement('span')
      cntSpan.className = 'latm-group-count'
      cntSpan.textContent = String(itemsInGroup.length)
      grpLeft.append(nameSpan, cntSpan)

      const addBtn = doc.createElement('button')
      addBtn.type = 'button'
      addBtn.setAttribute('data-latm-add-status-in', groupDef.id)
      addBtn.className = 'latm-subbar-btn forbid-edit'
      addBtn.appendChild(createUiIcon(doc, 'plus', 11))
      const addLbl = doc.createElement('span')
      addLbl.textContent = 'Add Status'
      addBtn.appendChild(addLbl)
      addBtn.addEventListener('click', () => {
        closeActiveIconPicker()
        pendingAdd = {
          entityType,
          groupId: groupDef.id,
          name: '',
          icon: defaultIconForGroup(groupDef.id),
          color: defaultColorForGroup(groupDef.id),
          error: null,
        }
        renderBody()
        const addInput = body.querySelector<HTMLInputElement>(
          `[data-latm-add-input="${groupDef.id}"]`
        )
        addInput?.focus()
      })

      grpHeader.append(grpLeft, addBtn)
      card.appendChild(grpHeader)

      // Status rows
      const listEl = doc.createElement('div')
      listEl.className = 'latm-settings-group-list'

      if (itemsInGroup.length === 0 && !(pendingAdd && pendingAdd.entityType === entityType && pendingAdd.groupId === groupDef.id)) {
        const empty = doc.createElement('div')
        empty.className = 'latm-settings-group-empty'
        empty.textContent = 'Drop a status here or click "Add Status".'
        listEl.appendChild(empty)
      }

      for (const { st, index } of itemsInGroup) {
        const rowWrap = doc.createElement('div')
        rowWrap.className = 'latm-status-row-wrap'

        const row = doc.createElement('div')
        row.className = 'latm-status-dnd-row'
        row.setAttribute('data-latm-status-row', st.name)
        row.setAttribute('data-latm-status-index', String(index))
        row.draggable = true

        row.addEventListener('dragstart', (e) => {
          const target = e.target as HTMLElement | null
          if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
            e.preventDefault()
            return
          }
          closeActiveIconPicker()
          dragSourceIndex = index
          row.classList.add('latm-status-row-dragging')
          e.dataTransfer?.setData('text/plain', String(index))
          if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'
        })
        row.addEventListener('dragend', () => {
          dragSourceIndex = null
          row.classList.remove('latm-status-row-dragging')
          body
            .querySelectorAll('.latm-settings-group-drop-active, .latm-status-row-drop-before')
            .forEach((el) =>
              el.classList.remove('latm-settings-group-drop-active', 'latm-status-row-drop-before')
            )
        })
        row.addEventListener('dragover', (e) => {
          if (dragSourceIndex === null || dragSourceIndex === index) return
          e.preventDefault()
          e.stopPropagation()
          card.classList.add('latm-settings-group-drop-active')
          row.classList.add('latm-status-row-drop-before')
        })
        row.addEventListener('dragleave', () => {
          row.classList.remove('latm-status-row-drop-before')
        })
        row.addEventListener('drop', (e) => {
          e.preventDefault()
          e.stopPropagation()
          card.classList.remove('latm-settings-group-drop-active')
          row.classList.remove('latm-status-row-drop-before')
          const rawIdx = dragSourceIndex ?? Number(e.dataTransfer?.getData('text/plain') ?? NaN)
          dragSourceIndex = null
          if (!Number.isInteger(rawIdx) || rawIdx < 0 || rawIdx >= list.length || rawIdx === index) {
            return
          }
          moveStatusToGroup(entityType, list, rawIdx, groupDef.id, index)
          renderBody()
        })

        // 1. Drag grip
        const grip = doc.createElement('span')
        grip.className = 'latm-settings-grip'
        grip.title = 'Drag to reorder or move between groups'
        grip.appendChild(createUiIcon(doc, 'grip', 12))

        // 2. Visual Icon & Color Picker button
        const iconBtn = doc.createElement('button')
        iconBtn.type = 'button'
        iconBtn.className = 'latm-icon-picker-trigger forbid-edit'
        iconBtn.setAttribute('data-latm-status-icon-btn', String(index))
        iconBtn.title = 'Change icon & color'
        iconBtn.setAttribute('aria-label', `Change icon and color for ${st.name || 'status'}`)
        const refreshIconBtn = () => {
          iconBtn.textContent = ''
          iconBtn.appendChild(createStatusIcon(doc, st.icon, st.color, 15))
          const caret = doc.createElement('span')
          caret.className = 'latm-icon-picker-caret'
          caret.appendChild(createUiIcon(doc, 'chevronDown', 9))
          iconBtn.appendChild(caret)
        }
        refreshIconBtn()
        iconBtn.addEventListener('click', (e) => {
          e.preventDefault()
          e.stopPropagation()
          openIconPicker(doc, toAnchorRect(iconBtn), {
            currentIcon: st.icon,
            currentColor: st.color,
            onChange: ({ icon, color }) => {
              st.icon = icon
              st.color = color
              st.category = syncCategoryForGroup(entityType, st.category, st.group, icon)
              refreshIconBtn()
            },
          })
        })

        // 3. Name input
        const nameInput = doc.createElement('input')
        nameInput.type = 'text'
        nameInput.className = 'latm-input forbid-edit'
        nameInput.value = st.name
        nameInput.placeholder = 'Status name...'
        nameInput.setAttribute('data-latm-status-name-input', String(index))
        nameInput.addEventListener('input', () => {
          st.name = nameInput.value
          updateValidationUi()
        })

        // 4. Default status flag button
        const hasExplicitDefault = list.some((s) => s.isDefault === true)
        const effectiveDefaultName = getDefaultStatusNameFromList(entityType, list)
        const isDefault =
          st.isDefault === true ||
          (!hasExplicitDefault && st.name.trim().toLowerCase() === effectiveDefaultName.toLowerCase())

        const defaultBtn = doc.createElement('button')
        defaultBtn.type = 'button'
        defaultBtn.className = `latm-status-default-btn forbid-edit${isDefault ? ' latm-status-default-btn-active' : ''}`
        defaultBtn.setAttribute('data-latm-default-status-btn', String(index))
        defaultBtn.setAttribute('data-latm-is-default', isDefault ? 'true' : 'false')
        defaultBtn.setAttribute('aria-pressed', isDefault ? 'true' : 'false')
        defaultBtn.title = isDefault
          ? 'Default status for new items'
          : 'Set as default status for new items'
        defaultBtn.appendChild(createUiIcon(doc, 'star', 11))
        const defLbl = doc.createElement('span')
        defLbl.textContent = isDefault ? 'Default' : 'Set default'
        defaultBtn.appendChild(defLbl)
        defaultBtn.addEventListener('click', (e) => {
          e.preventDefault()
          e.stopPropagation()
          closeActiveIconPicker()
          const next = setDefaultStatus(list, index)
          list.splice(0, list.length, ...next)
          renderBody()
        })

        // 5. Delete button
        const delBtn = doc.createElement('button')
        delBtn.type = 'button'
        delBtn.className = 'latm-icon-btn latm-text-danger forbid-edit'
        delBtn.setAttribute('data-latm-delete-status', String(index))
        delBtn.title = 'Delete status'
        delBtn.disabled = list.length <= 1
        delBtn.appendChild(createUiIcon(doc, 'trash', 13))
        delBtn.addEventListener('click', () => {
          if (list.length <= 1) return
          closeActiveIconPicker()

          const funnelOrigins = getFunnelingOriginNamesForDraft(st, deletedTargets)
          const entities = entityType === 'task' ? store.getAllTasks() : store.getAllProjects()
          const affectedCount = countEntitiesMatchingStatuses(entities, funnelOrigins)
          const remaining = list.filter((_, i) => i !== index)
          const defaultTargetName = getDefaultStatusNameFromList(entityType, remaining)

          const commitDelete = (replacementDraftId: string) => {
            list.splice(index, 1)
            if (st.originName) {
              deletedTargets.set(st.originName.trim().toLowerCase(), {
                originName: st.originName,
                targetDraftId: replacementDraftId,
              })
            }
            for (const del of deletedTargets.values()) {
              if (del.targetDraftId === st.draftId) {
                del.targetDraftId = replacementDraftId
              }
            }
            renderBody()
          }

          if (affectedCount === 0) {
            const fallbackTarget =
              remaining.find(
                (s) => s.name.trim().toLowerCase() === defaultTargetName.toLowerCase()
              ) ?? remaining[0]
            commitDelete(fallbackTarget.draftId)
            return
          }

          const includesReassigned = Array.from(deletedTargets.values()).some(
            (d) => d.targetDraftId === st.draftId
          )
          const displayName = st.originName ?? (st.name.trim() || 'Unnamed')

          closeDeleteStatusModal = openDeleteStatusModal(ctx, {
            entityType,
            statusName: displayName,
            affectedCount,
            includesReassigned,
            remainingStatuses: remaining,
            defaultTargetName,
            onConfirm: (chosenName) => {
              const chosenTarget =
                remaining.find(
                  (s) => s.name.trim().toLowerCase() === chosenName.trim().toLowerCase()
                ) ??
                remaining.find(
                  (s) => s.name.trim().toLowerCase() === defaultTargetName.toLowerCase()
                ) ??
                remaining[0]
              commitDelete(chosenTarget.draftId)
            },
          })
        })

        const errEl = doc.createElement('div')
        errEl.className = 'latm-inline-field-error'
        errEl.style.display = 'none'
        rowInputMap.set(index, { input: nameInput, errEl })

        row.append(grip, iconBtn, nameInput, defaultBtn, delBtn)
        rowWrap.append(row, errEl)
        listEl.appendChild(rowWrap)
      }

      // Inline "Add Status" creator inside this group
      if (pendingAdd && pendingAdd.entityType === entityType && pendingAdd.groupId === groupDef.id) {
        const addDraft = pendingAdd
        const addWrap = doc.createElement('div')
        addWrap.className = 'latm-status-add-box'
        addWrap.setAttribute('data-latm-add-box', groupDef.id)

        const addRow = doc.createElement('div')
        addRow.className = 'latm-status-add-row'

        const addIconBtn = doc.createElement('button')
        addIconBtn.type = 'button'
        addIconBtn.className = 'latm-icon-picker-trigger forbid-edit'
        addIconBtn.setAttribute('data-latm-add-icon-btn', groupDef.id)
        addIconBtn.title = 'Choose icon & color'
        const refreshAddIcon = () => {
          addIconBtn.textContent = ''
          addIconBtn.appendChild(createStatusIcon(doc, addDraft.icon, addDraft.color, 15))
          const caret = doc.createElement('span')
          caret.className = 'latm-icon-picker-caret'
          caret.appendChild(createUiIcon(doc, 'chevronDown', 9))
          addIconBtn.appendChild(caret)
        }
        refreshAddIcon()
        addIconBtn.addEventListener('click', (e) => {
          e.preventDefault()
          e.stopPropagation()
          openIconPicker(doc, toAnchorRect(addIconBtn), {
            currentIcon: addDraft.icon,
            currentColor: addDraft.color,
            onChange: ({ icon, color }) => {
              addDraft.icon = icon
              addDraft.color = color
              refreshAddIcon()
            },
          })
        })

        const addInput = doc.createElement('input')
        addInput.type = 'text'
        addInput.className = 'latm-input forbid-edit'
        addInput.setAttribute('data-latm-add-input', groupDef.id)
        addInput.placeholder = `New ${groupDef.name.toLowerCase()} status...`
        addInput.value = addDraft.name

        const addErrEl = doc.createElement('div')
        addErrEl.className = 'latm-inline-field-error'
        addErrEl.setAttribute('data-latm-add-error', groupDef.id)
        addErrEl.textContent = addDraft.error ?? ''
        addErrEl.style.display = addDraft.error ? 'block' : 'none'

        const confirmBtn = doc.createElement('button')
        confirmBtn.type = 'button'
        confirmBtn.className = 'latm-btn latm-btn-primary forbid-edit'
        confirmBtn.setAttribute('data-latm-confirm-add', groupDef.id)
        confirmBtn.textContent = 'Add'

        const cancelAddBtn = doc.createElement('button')
        cancelAddBtn.type = 'button'
        cancelAddBtn.className = 'latm-icon-btn forbid-edit'
        cancelAddBtn.title = 'Cancel'
        cancelAddBtn.appendChild(createUiIcon(doc, 'close', 13))
        cancelAddBtn.addEventListener('click', () => {
          closeActiveIconPicker()
          pendingAdd = null
          renderBody()
        })

        const commitAdd = () => {
          const trimmed = addInput.value.trim()
          if (!trimmed) {
            addDraft.error = 'Status name cannot be empty.'
            addErrEl.textContent = addDraft.error
            addErrEl.style.display = 'block'
            addInput.classList.add('latm-input-error')
            addInput.focus()
            return
          }
          if (hasDuplicateStatusName(list, trimmed)) {
            addDraft.error = `A status named "${trimmed}" already exists.`
            addErrEl.textContent = addDraft.error
            addErrEl.style.display = 'block'
            addInput.classList.add('latm-input-error')
            addInput.focus()
            return
          }

          const newStatus: DraftStatusSnapshot = {
            draftId: makeDraftId(),
            originName: null,
            name: trimmed,
            group: groupDef.id,
            icon: addDraft.icon,
            color: addDraft.color,
            category: syncCategoryForGroup(entityType, undefined, groupDef.id, addDraft.icon),
          }

          // Insert at end of this group
          let lastIdx = -1
          for (let i = 0; i < list.length; i++) {
            if (list[i].group === groupDef.id) lastIdx = i
          }
          if (lastIdx >= 0) {
            list.splice(lastIdx + 1, 0, newStatus)
          } else {
            list.push(newStatus)
          }

          closeActiveIconPicker()
          pendingAdd = null
          renderBody()
        }

        addInput.addEventListener('input', () => {
          addDraft.name = addInput.value
          const trimmed = addInput.value.trim()
          if (trimmed && hasDuplicateStatusName(list, trimmed)) {
            addDraft.error = `A status named "${trimmed}" already exists.`
            addErrEl.textContent = addDraft.error
            addErrEl.style.display = 'block'
            addInput.classList.add('latm-input-error')
          } else {
            addDraft.error = null
            addErrEl.textContent = ''
            addErrEl.style.display = 'none'
            addInput.classList.remove('latm-input-error')
          }
        })
        addInput.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            commitAdd()
          } else if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            closeActiveIconPicker()
            pendingAdd = null
            renderBody()
          }
        })
        confirmBtn.addEventListener('click', commitAdd)

        addRow.append(addIconBtn, addInput, confirmBtn, cancelAddBtn)
        addWrap.append(addRow, addErrEl)
        listEl.appendChild(addWrap)
      }

      card.appendChild(listEl)
      wrap.appendChild(card)
    }

    return wrap
  }

  const renderBody = () => {
    body.textContent = ''
    rowInputMap.clear()

    // Segmented switcher: Task Workflow | Project Workflow
    const tabBar = doc.createElement('div')
    tabBar.className = 'latm-segmented latm-settings-tabs'
    for (const [tabKey, label] of [
      ['task', 'Task Workflow'],
      ['project', 'Project Workflow'],
      ['properties', 'Custom Properties'],
    ] as const) {
      const btn = doc.createElement('button')
      btn.type = 'button'
      btn.setAttribute('data-latm-settings-tab', tabKey)
      btn.className = `latm-seg-btn forbid-edit ${activeTab === tabKey ? 'latm-seg-btn-active' : ''}`
      btn.textContent = label
      btn.addEventListener('click', () => {
        if (activeTab === tabKey) return
        closeActiveIconPicker()
        pendingAdd = null
        activeTab = tabKey
        renderBody()
      })
      tabBar.appendChild(btn)
    }
    body.appendChild(tabBar)

    if (activeTab === 'properties') {
      body.appendChild(
        renderCustomPropertiesSettings(doc, draft.customProperties, () => updateValidationUi(), {
          listPagePropertyKeys: ctx.listPagePropertyKeys,
        })
      )
    } else if (activeTab === 'task') {
      body.appendChild(renderGroupBoard('task', draft.taskStatuses, deletedTaskTargets))
    } else {
      body.appendChild(renderGroupBoard('project', draft.projectStatuses, deletedProjectTargets))
    }

    const prefs = doc.createElement('div')
    prefs.style.cssText =
      'border-top:1px solid var(--ls-border-color,rgba(148,163,184,0.22));padding-top:14px;margin-top:8px;'

    const makeCheckbox = (label: string, checked: boolean, onChange: (v: boolean) => void) => {
      const lbl = doc.createElement('label')
      lbl.style.cssText =
        'display:flex;align-items:center;gap:8px;font-size:13px;margin-bottom:9px;cursor:pointer;'
      const cb = doc.createElement('input')
      cb.type = 'checkbox'
      cb.checked = checked
      cb.addEventListener('change', () => onChange(cb.checked))
      const span = doc.createElement('span')
      span.textContent = label
      lbl.append(cb, span)
      return lbl
    }

    prefs.append(
      makeCheckbox(
        'Hide raw Block 1 properties on Task & Project pages by default',
        draft.hideRawPropertiesOnEntityPages,
        (v) => {
          draft.hideRawPropertiesOnEntityPages = v
        }
      ),
      makeCheckbox(
        'Show closed items by default in Tasks Hub',
        draft.showCompletedByDefault,
        (v) => {
          draft.showCompletedByDefault = v
        }
      ),
      makeCheckbox(
        'Enable 2-way marker sync for linked TODO [[Tasks/(T-N) ...]] blocks',
        draft.enableLinkedTodoSync,
        (v) => {
          draft.enableLinkedTodoSync = v
        }
      )
    )

    /**
     * Notifications (U-30): a master toggle and one per toast group. While the master is off the
     * group toggles are disabled but keep their values, which apply again once it is back on.
     */
    const renderNotificationSettings = () => {
      const section = doc.createElement('div')
      section.className = 'latm-settings-notifications'
      section.setAttribute('data-latm-settings-section', 'notifications')
      const heading = doc.createElement('div')
      heading.className = 'latm-form-label'
      heading.textContent = 'Notifications'
      const groups = doc.createElement('div')
      groups.className = 'latm-settings-notification-groups'
      const groupLabels: ReadonlyArray<readonly [NotificationGroup, string]> = [
        ['errors', 'Errors'],
        ['info', 'Info'],
      ]
      const groupInputs: HTMLInputElement[] = []
      for (const [group, label] of groupLabels) {
        const key = NOTIFICATION_GROUP_SETTING[group]
        const row = makeCheckbox(label, draft.notifications[key], (v) => {
          draft.notifications[key] = v
        })
        const input = row.querySelector('input')!
        input.setAttribute('data-latm-setting', key)
        groupInputs.push(input)
        groups.appendChild(row)
      }
      const syncGroups = () => {
        const off = !draft.notifications.showNotifications
        groups.classList.toggle('latm-settings-notification-groups-disabled', off)
        for (const input of groupInputs) input.disabled = off
      }
      const master = makeCheckbox('Show notifications', draft.notifications.showNotifications, (v) => {
        draft.notifications.showNotifications = v
        syncGroups()
      })
      master.querySelector('input')!.setAttribute('data-latm-setting', 'showNotifications')
      syncGroups()
      section.append(heading, master, groups)
      return section
    }

    /** The New Task shortcut (T-21306): the field takes the keys pressed in it, so it is always valid. */
    const renderShortcutSetting = () => {
      const isMac = isMacPlatform(doc)
      const field = doc.createElement('div')
      field.className = 'latm-form-field'
      const lbl = doc.createElement('label')
      lbl.className = 'latm-form-label'
      lbl.textContent = 'New Task Shortcut'
      const input = doc.createElement('input')
      input.type = 'text'
      input.readOnly = true
      input.className = 'latm-input forbid-edit'
      input.setAttribute('data-latm-setting', 'newTaskShortcut')
      input.setAttribute(SHORTCUT_RECORDER_ATTR, '')
      input.setAttribute('aria-label', 'New Task Shortcut')
      input.value = formatShortcut(draft.newTaskShortcut, isMac)
      const hint = doc.createElement('div')
      hint.className = 'latm-settings-hint'
      hint.textContent = 'Click the field and press the new shortcut.'
      const error = doc.createElement('div')
      error.className = 'latm-form-error'
      error.setAttribute('role', 'alert')
      input.addEventListener('keydown', (e) => {
        const pressed = shortcutFromEvent(e, isMac)
        if (!pressed) return
        e.preventDefault()
        if (isReservedShortcut(pressed)) {
          error.textContent = `${formatShortcut(pressed, isMac)} is already used for editing or search.`
          return
        }
        error.textContent = ''
        draft.newTaskShortcut = pressed
        input.value = formatShortcut(pressed, isMac)
      })
      field.append(lbl, input, hint, error)
      return field
    }

    const makeSelect = <T extends string>(
      key: string,
      label: string,
      choices: ReadonlyArray<readonly [T, string]>,
      current: T,
      onChange: (v: T) => void
    ) => {
      const field = doc.createElement('div')
      field.className = 'latm-form-field'
      const lbl = doc.createElement('label')
      lbl.className = 'latm-form-label'
      lbl.textContent = label
      const sel = doc.createElement('select')
      sel.className = 'latm-input forbid-edit'
      sel.setAttribute('data-latm-setting', key)
      sel.setAttribute('aria-label', label)
      for (const [val, text] of choices) {
        const opt = doc.createElement('option')
        opt.value = val
        opt.textContent = text
        if (current === val) opt.selected = true
        sel.appendChild(opt)
      }
      sel.addEventListener('change', () => onChange(sel.value as T))
      field.append(lbl, sel)
      return field
    }

    prefs.append(
      makeSelect<HubGroupBy>(
        'defaultHubGroupBy',
        'Default Tasks Hub Grouping',
        [
          ['project', 'Project'],
          ['status', 'Status'],
          ['statusGroup', 'Status Group'],
          ['priority', 'Priority'],
          ['none', 'None'],
        ],
        draft.defaultHubGroupBy,
        (v) => {
          draft.defaultHubGroupBy = v
        }
      )
    )
    prefs.appendChild(renderShortcutSetting())
    body.appendChild(prefs)
    body.appendChild(renderNotificationSettings())

    const globalErr = doc.createElement('div')
    globalErr.className = 'latm-form-error'
    globalErr.style.display = 'none'
    globalErrRef = globalErr
    body.appendChild(globalErr)

    const migrationBanner = doc.createElement('div')
    migrationBanner.className = 'latm-settings-migration-banner'
    migrationBanner.setAttribute('data-latm-migration-summary', 'true')
    migrationBanner.style.display = 'none'
    migrationBannerRef = migrationBanner
    body.appendChild(migrationBanner)

    const footer = doc.createElement('div')
    footer.className = 'latm-modal-footer'

    const resetBtn = doc.createElement('button')
    resetBtn.type = 'button'
    resetBtn.className = 'latm-btn forbid-edit'
    resetBtn.textContent = 'Reset Defaults'
    resetBtn.addEventListener('click', () => {
      closeActiveIconPicker()
      closeActiveModal()
      pendingAdd = null
      deletedTaskTargets.clear()
      deletedProjectTargets.clear()
      draft.taskStatuses = toDraftList(DEFAULT_SETTINGS.taskStatuses, initialTaskStatuses)
      draft.projectStatuses = toDraftList(DEFAULT_SETTINGS.projectStatuses, initialProjectStatuses)
      draft.hideRawPropertiesOnEntityPages = DEFAULT_SETTINGS.hideRawPropertiesOnEntityPages
      draft.defaultHubGroupBy = DEFAULT_SETTINGS.defaultHubGroupBy
      draft.showCompletedByDefault = DEFAULT_SETTINGS.showCompletedByDefault
      draft.enableLinkedTodoSync = DEFAULT_SETTINGS.enableLinkedTodoSync
      draft.newTaskShortcut = DEFAULT_SETTINGS.newTaskShortcut
      draft.notifications = { ...DEFAULT_NOTIFICATION_SETTINGS }
      renderBody()
    })

    const saveBtn = doc.createElement('button')
    saveBtn.type = 'button'
    saveBtn.className = 'latm-btn latm-btn-primary forbid-edit'
    saveBtn.setAttribute('data-latm-save-settings', 'true')
    saveBtn.textContent = 'Save Settings'
    saveBtnRef = saveBtn

    saveBtn.addEventListener('click', () => {
      const taskVal = validateStatusList(draft.taskStatuses)
      const projVal = validateStatusList(draft.projectStatuses)
      if (!taskVal.valid || !projVal.valid || !validateCustomPropertyDrafts(draft.customProperties).valid) {
        updateValidationUi()
        return
      }

      const taskPlan = buildStatusMigrationPlan(
        'task',
        initialTaskStatuses,
        draft.taskStatuses,
        deletedTaskTargets
      )
      const projectPlan = buildStatusMigrationPlan(
        'project',
        initialProjectStatuses,
        draft.projectStatuses,
        deletedProjectTargets
      )

      const stripDraft = (s: DraftStatusSnapshot): StatusDefinition => ({
        name: s.name.trim(),
        category: s.category,
        group: s.group,
        icon: s.icon,
        color: s.color,
        ...(s.isDefault === true ? { isDefault: true } : {}),
      })

      const cleanedTasks = orderStatusesByGroup(draft.taskStatuses.map(stripDraft))
      const cleanedProjects = orderStatusesByGroup(draft.projectStatuses.map(stripDraft))

      const savedViewRewrite = rewriteSavedViewsForStatusChanges(
        store.settings.savedViews,
        taskPlan.renamedMap,
        taskPlan.deletedLower
      )
      const projectViewRewrite = rewriteProjectSavedViewsForStatusChanges(
        store.settings.projectSavedViews,
        projectPlan.renamedMap,
        projectPlan.deletedLower
      )
      const hubViewRewrite = rewriteHubViewStateForStatusChanges(
        store.settings.hubViewState,
        taskPlan,
        projectPlan
      )

      // Custom property key renames (a renamed property's derived key changed).
      const keyRenames = getCustomPropertyKeyRenames(draft.customProperties)
      const { task: taskKeyRenames, project: projectKeyRenames } = customPropertyKeyRenameMaps(keyRenames)
      const keyViewRewrite = rewriteViewStateForCustomPropertyKeyRenames(
        {
          savedViews: savedViewRewrite.changed ? savedViewRewrite.views : store.settings.savedViews,
          projectSavedViews: projectViewRewrite.changed
            ? projectViewRewrite.views
            : store.settings.projectSavedViews,
          viewSorts: store.settings.viewSorts,
          hubViewState: hubViewRewrite.changed ? hubViewRewrite.hubViewState : store.settings.hubViewState,
        },
        taskKeyRenames,
        projectKeyRenames
      )

      const graphPatch: Partial<GraphState> = {
        taskStatuses: cleanedTasks.length > 0 ? cleanedTasks : DEFAULT_SETTINGS.taskStatuses,
        projectStatuses:
          cleanedProjects.length > 0 ? cleanedProjects : DEFAULT_SETTINGS.projectStatuses,
        ...(savedViewRewrite.changed ? { savedViews: savedViewRewrite.views } : {}),
        ...(projectViewRewrite.changed ? { projectSavedViews: projectViewRewrite.views } : {}),
        ...(hubViewRewrite.changed ? { hubViewState: hubViewRewrite.hubViewState } : {}),
        ...keyViewRewrite,
      }
      // Only when edited, so an untouched list never overrides another machine's changes.
      const nextCustomProperties = customPropertyDraftsToDefs(draft.customProperties)
      if (JSON.stringify(nextCustomProperties) !== initialCustomPropertiesJson) {
        graphPatch.customProperties = nextCustomProperties
      }
      const localSettings = {
        hideRawPropertiesOnEntityPages: draft.hideRawPropertiesOnEntityPages,
        defaultHubGroupBy: draft.defaultHubGroupBy,
        showCompletedByDefault: draft.showCompletedByDefault,
        enableLinkedTodoSync: draft.enableLinkedTodoSync,
        newTaskShortcut: draft.newTaskShortcut,
        ...draft.notifications,
      }

      if (typeof logseq !== 'undefined' && typeof logseq.updateSettings === 'function') {
        logseq.updateSettings(localSettings)
      }
      store.updateSettings({ ...store.settings, ...localSettings })
      // Before saving: the save re-renders mounted Hubs from their own filter state.
      ctx.rewriteLiveHubStatusFilters?.(taskPlan, projectPlan)
      if (keyRenames.length > 0) ctx.rewriteLiveHubCustomPropertyKeys?.(taskKeyRenames, projectKeyRenames)
      if (ctx.saveGraphState) {
        ctx.saveGraphState(graphPatch)
      } else {
        store.updateGraphState(graphPatch)
      }

      const affectedTasksCount = countEntitiesMatchingStatuses(
        store.getAllTasks(),
        new Set(taskPlan.statusMap.keys())
      )
      const affectedProjectsCount = countEntitiesMatchingStatuses(
        store.getAllProjects(),
        new Set(projectPlan.statusMap.keys())
      )

      const hasKeyRenameTargets = [
        ...store.getAllTasks().map((t) => [t, taskKeyRenames] as const),
        ...store.getAllProjects().map((p) => [p, projectKeyRenames] as const),
      ].some(([e, m]) => Object.keys(e.customProperties).some((k) => m.has(k)))

      if (affectedTasksCount === 0 && affectedProjectsCount === 0 && !hasKeyRenameTargets) {
        ctx.showToast('Settings saved.', 'success')
        close()
        return
      }

      saveBtn.disabled = true
      resetBtn.disabled = true
      saveBtn.textContent = 'Updating...'

      const migrate = async () => {
        let totalUpdated = 0
        const allFailed: string[] = []

        if (affectedTasksCount > 0) {
          const res = await ctx.mutations.applyStatusMigrations('task', taskPlan.statusMap, {
            categoryChangedLower: taskPlan.categoryChangedLower,
          })
          totalUpdated += res.updatedCount
          allFailed.push(...res.failedPages)
        }

        if (affectedProjectsCount > 0) {
          const res = await ctx.mutations.applyStatusMigrations(
            'project',
            projectPlan.statusMap,
            { categoryChangedLower: projectPlan.categoryChangedLower }
          )
          totalUpdated += res.updatedCount
          allFailed.push(...res.failedPages)
        }

        let renamedCount = 0
        const conflictPages: string[] = []
        if (hasKeyRenameTargets) {
          const res = await ctx.mutations.renameCustomPropertyKeys(keyRenames)
          renamedCount = res.updatedCount
          allFailed.push(...res.failedPages)
          conflictPages.push(...res.conflictPages)
        }

        if (conflictPages.length > 0) {
          ctx.showToast(
            `Settings saved. ${conflictPages.length} page(s) already had the new property key, so their old line was kept: ${conflictPages.slice(0, 3).join(', ')}${conflictPages.length > 3 ? ', …' : ''}`,
            'warning'
          )
        }
        if (allFailed.length > 0) {
          ctx.showToast(
            `Settings saved. Updated ${totalUpdated + renamedCount} item(s), ${allFailed.length} failed.`,
            'warning'
          )
        } else {
          const parts: string[] = []
          if (totalUpdated > 0) parts.push(`Updated ${totalUpdated} task/project status(es).`)
          if (renamedCount > 0) parts.push(`Renamed custom properties on ${renamedCount} page(s).`)
          ctx.showToast(`Settings saved. ${parts.join(' ')}`.trim(), 'success')
        }
        close()
      }
      reportFailure(
        ctx,
        migrate().catch((err: unknown) => {
          // The drawer edits the previous graph's workflow: close it rather than leave it stuck.
          if (isGraphChangedError(err)) close()
          throw err
        }),
        'Settings migration failed'
      )
    })

    footer.append(resetBtn, saveBtn)
    body.appendChild(footer)

    updateValidationUi()
  }

  renderBody()
  doc.body.appendChild(backdrop)
  activeSettingsDrawerClose = close
}
