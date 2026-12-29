import { formatEntityDateDisplay, isDateOverdue } from '../model/dates'
import type { PageSearchResult } from '../model/pageIndex'
import type {
  EntityRecord,
  EntityType,
  PluginSettings,
  ProjectRecord,
  TaskRecord,
} from '../model/types'
import {
  getStatusGroupList,
  getStatusList,
  isStatusClosed,
  resolveStatusDefinition,
} from '../model/workflows'
import { entityPickerId } from './entityPropertyDialogs'
import type { TooltipRow } from './entityTooltip'
import { createStatusIcon, createUiIcon } from './icons'
import { togglePicker } from './pickerToggle'
import { toAnchorRect } from './popoverPosition'
import { openRenamePopover } from './renamePopover'
import { appendRichTitle, richTitleText } from './richTitle'
import { openStatusPopover } from './statusPopover'

export interface EntityPillFallback {
  entityType: EntityType
  ticketId: string
  title: string
  originalName: string
  lowerName: string
}

export interface RenderEntityPillOptions {
  doc: Document
  entity: EntityRecord | null
  fallback: EntityPillFallback
  /** Read again when the status menu opens, so it lists the statuses of that moment. */
  getSettings: () => PluginSettings
  onUpdateStatus: (entity: EntityRecord, nextStatus: string) => Promise<void> | void
  onOpenPage: (pageName: string, shiftKey: boolean) => void
  onRename?: (entity: EntityRecord, newTitle: string) => Promise<void> | void
  /** A rename failed after its popover, which otherwise shows the error, had closed. */
  onRenameFailedAfterClose?: (err: unknown) => void
  searchPages?: (query: string) => Promise<PageSearchResult[]>
  onBeforeModalOrPopover?: () => void
  onHoverStart?: () => void
  onHoverEnd?: () => void
}

export function buildFallbackEntityRecord(fallback: EntityPillFallback, statusName: string): EntityRecord {
  const numericId = Number(fallback.ticketId.split('-')[1] || 1)
  return {
    entityType: fallback.entityType,
    originalName: fallback.originalName,
    lowerName: fallback.lowerName,
    ticketId: fallback.ticketId,
    numericId: Number.isFinite(numericId) && numericId > 0 ? numericId : 1,
    title: fallback.title,
    status: statusName,
    priority: null,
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
    ...(fallback.entityType === 'task'
      ? { project: null, scheduled: null, due: null, parentTask: null }
      : { startDate: null, targetDate: null }),
  } as EntityRecord
}

/** Changes whenever `renderEntityPillContent` or `renderReadOnlyEntityPill` would draw the pill differently. */
export function entityPillRenderKey(
  entity: EntityRecord | null,
  fallback: EntityPillFallback,
  settings: PluginSettings,
  canRename: boolean
): string {
  const { entityType, ticketId, title, lowerName } = entity ?? fallback
  const status = resolveStatusDefinition(entityType, entity?.status ?? '', settings)
  return [
    lowerName,
    entityType,
    ticketId,
    title,
    status.name,
    status.category,
    status.group,
    status.icon,
    status.color,
    isStatusClosed(entityType, status, settings) ? '1' : '0',
    canRename ? '1' : '0',
  ].join('|')
}

/**
 * What the editable and the read-only pill share: empties `pillEl`, sets its state classes and page,
 * and returns the ticket ID and (projects only) project icon for the caller to place.
 */
function resetPill(
  pillEl: HTMLSpanElement,
  doc: Document,
  { entityType, ticketId, lowerName }: EntityPillFallback | EntityRecord,
  closed: boolean
): { ticketSpan: HTMLSpanElement; projectIcon: HTMLSpanElement | null } {
  pillEl.classList.toggle('latm-pill-project', entityType === 'project')
  pillEl.classList.toggle('latm-pill-task', entityType === 'task')
  pillEl.classList.toggle('latm-pill-completed', closed)
  pillEl.setAttribute('data-latm-page', lowerName)
  pillEl.textContent = ''

  const ticketSpan = doc.createElement('span')
  ticketSpan.className = 'latm-pill-ticket'
  ticketSpan.textContent = ticketId

  let projectIcon: HTMLSpanElement | null = null
  if (entityType === 'project') {
    projectIcon = doc.createElement('span')
    projectIcon.className = 'latm-pill-project-icon'
    projectIcon.appendChild(createUiIcon(doc, 'project', 12))
  }
  return { ticketSpan, projectIcon }
}

export function renderEntityPillContent(
  pillEl: HTMLSpanElement,
  opts: RenderEntityPillOptions
): void {
  const { doc, entity, fallback } = opts
  const settings = opts.getSettings()
  const entityType = entity?.entityType ?? fallback.entityType
  const ticketId = entity?.ticketId ?? fallback.ticketId
  const title = entity?.title ?? fallback.title
  const originalName = entity?.originalName ?? fallback.originalName
  const statusName = entity?.status ?? ''
  const statusDef = resolveStatusDefinition(entityType, statusName, settings)
  const closed = isStatusClosed(entityType, statusDef, settings)
  const { ticketSpan, projectIcon } = resetPill(pillEl, doc, entity ?? fallback, closed)

  const statusBtn = doc.createElement('button')
  statusBtn.type = 'button'
  statusBtn.className = 'latm-pill-status-btn forbid-edit'
  statusBtn.setAttribute('data-latm-picker', 'status')
  statusBtn.setAttribute('aria-label', `Change status (${statusDef.name})`)
  statusBtn.title = `${statusDef.name} — click to change status`
  statusBtn.appendChild(createStatusIcon(doc, statusDef.icon, statusDef.color, 14))

  const stopOnly = (e: Event) => {
    e.preventDefault()
    e.stopPropagation()
  }
  statusBtn.addEventListener('mousedown', stopOnly)
  statusBtn.addEventListener('mouseup', stopOnly)
  statusBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    opts.onBeforeModalOrPopover?.()

    const targetEntity = entity ?? buildFallbackEntityRecord(fallback, statusDef.name)

    togglePicker(statusBtn, entityPickerId(targetEntity, 'status'), () => {
      const settings = opts.getSettings()
      openStatusPopover(doc, toAnchorRect(statusBtn), {
        entityType: targetEntity.entityType,
        statuses: getStatusList(targetEntity.entityType, settings),
        statusGroups: getStatusGroupList(targetEntity.entityType, settings),
        currentStatus: targetEntity.status,
        onSelect: (nextStatus) => {
          void opts.onUpdateStatus(targetEntity, nextStatus)
        },
      })
    })
  })

  pillEl.append(ticketSpan, statusBtn)
  if (projectIcon) pillEl.appendChild(projectIcon)

  const titleSpan = doc.createElement('span')
  titleSpan.className = 'latm-pill-title'
  appendRichTitle(doc, titleSpan, title || originalName, (pageName, shiftKey) => {
    opts.onBeforeModalOrPopover?.()
    opts.onOpenPage(pageName, Boolean(shiftKey))
  })

  pillEl.appendChild(titleSpan)

  if (opts.onRename) {
    const renameFn = opts.onRename
    const editBtn = doc.createElement('button')
    editBtn.type = 'button'
    editBtn.className = 'latm-pill-edit-btn forbid-edit'
    editBtn.setAttribute('aria-label', `Rename ${ticketId}`)
    editBtn.title = `Rename ${ticketId}`
    editBtn.appendChild(createUiIcon(doc, 'pencil', 12))

    editBtn.addEventListener('mousedown', stopOnly)
    editBtn.addEventListener('mouseup', stopOnly)
    editBtn.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      opts.onBeforeModalOrPopover?.()

      const targetEntity = entity ?? buildFallbackEntityRecord(fallback, statusDef.name)

      openRenamePopover(doc, toAnchorRect(editBtn), {
        entityType: targetEntity.entityType,
        ticketId: targetEntity.ticketId,
        currentTitle: title,
        searchPages: opts.searchPages,
        onSave: (nextTitle) => renameFn(targetEntity, nextTitle),
        onFailedAfterClose: opts.onRenameFailedAfterClose,
      })
    })

    pillEl.appendChild(editBtn)
  }

  // Click on pill body navigates to page (Shift+Click opens in right sidebar)
  pillEl.onmousedown = (e: MouseEvent) => {
    const target = e.target as HTMLElement | null
    if (target?.closest('.latm-pill-status-btn, .latm-pill-edit-btn, .latm-title-page-link')) return
    e.preventDefault()
    e.stopPropagation()
  }
  pillEl.onclick = (e: MouseEvent) => {
    const target = e.target as HTMLElement | null
    if (target?.closest('.latm-pill-status-btn, .latm-pill-edit-btn, .latm-title-page-link')) return
    e.preventDefault()
    e.stopPropagation()
    opts.onBeforeModalOrPopover?.()
    opts.onOpenPage(originalName, e.shiftKey)
  }
  pillEl.onmouseenter = () => {
    opts.onHoverStart?.()
  }
  pillEl.onmouseleave = () => {
    opts.onHoverEnd?.()
  }
}

/**
 * The pill as plain content: same look as `renderEntityPillContent`, but with no buttons, title links
 * or event handlers, for places where something around it handles the clicks (Recents, T-21320).
 */
export function renderReadOnlyEntityPill(
  pillEl: HTMLSpanElement,
  opts: {
    doc: Document
    entity: EntityRecord | null
    fallback: EntityPillFallback
    settings: PluginSettings
  }
): void {
  const { doc, entity, settings } = opts
  const shown = entity ?? opts.fallback
  const statusDef = resolveStatusDefinition(shown.entityType, entity?.status ?? '', settings)
  const closed = isStatusClosed(shown.entityType, statusDef, settings)
  const { ticketSpan, projectIcon } = resetPill(pillEl, doc, shown, closed)

  const statusSpan = doc.createElement('span')
  statusSpan.className = 'latm-pill-status-icon'
  statusSpan.setAttribute('role', 'img')
  statusSpan.setAttribute('aria-label', `Status: ${statusDef.name}`)
  statusSpan.title = statusDef.name
  statusSpan.appendChild(createStatusIcon(doc, statusDef.icon, statusDef.color, 14))

  const titleSpan = doc.createElement('span')
  titleSpan.className = 'latm-pill-title'
  titleSpan.textContent = richTitleText(shown.title || shown.originalName)

  pillEl.append(ticketSpan, statusSpan)
  if (projectIcon) pillEl.appendChild(projectIcon)
  pillEl.appendChild(titleSpan)
}

export function buildEntityTooltipRows(
  entity: EntityRecord,
  getProject: (pageName: string) => ProjectRecord | null,
  settings: PluginSettings,
  dateFormat?: string
): TooltipRow[] {
  const statusDef = resolveStatusDefinition(entity.entityType, entity.status, settings)
  const closed = isStatusClosed(entity.entityType, statusDef, settings)
  const rows: TooltipRow[] = [['Status', statusDef.name]]
  if (entity.entityType === 'task') {
    const task = entity as TaskRecord
    if (task.project) {
      const proj = getProject(task.project)
      rows.push(['Project', proj ? `${proj.ticketId} ${proj.title}` : task.project])
    }
    if (task.priority) rows.push(['Priority', task.priority])
    if (task.due) {
      const overdue = isDateOverdue(task.due, closed, undefined, dateFormat)
      rows.push(['Due', formatEntityDateDisplay(task.due, undefined, dateFormat), overdue])
    }
  } else {
    const proj = entity as ProjectRecord
    if (proj.priority) rows.push(['Priority', proj.priority])
    if (proj.targetDate) {
      const overdue = isDateOverdue(proj.targetDate, closed, undefined, dateFormat)
      rows.push(['Target', formatEntityDateDisplay(proj.targetDate, undefined, dateFormat), overdue])
    }
  }
  return rows
}
