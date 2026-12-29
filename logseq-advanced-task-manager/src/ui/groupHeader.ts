/**
 * Parts of a group's header, shared by the grouped Tasks list, the grouped Projects pane and the
 * Timeline's swimlanes. Each layout arranges them itself.
 */
import type { ProgressStats } from '../model/hierarchy'
import type { EntityType, PluginSettings, ProjectGroup, ProjectRecord, TaskCreationDefaults, TaskGroup } from '../model/types'
import { resolveStatusDefinition } from '../model/workflows'
import type { UiContext } from './context'
import { openEntityStatusDialog } from './entityPropertyDialogs'
import { createPriorityIcon, createStatusIcon, createUiIcon } from './icons'
import { appendRichTitle } from './richTitle'

/** `run` on click, leaving the focus where it is and Logseq's outliner out of it. */
function onButtonClick(btn: HTMLElement, run: (e: MouseEvent) => void): void {
  btn.addEventListener('mousedown', (e) => {
    e.preventDefault()
    e.stopPropagation()
  })
  btn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    run(e)
  })
}

function createButton(doc: Document, className: string): HTMLButtonElement {
  const btn = doc.createElement('button')
  btn.type = 'button'
  btn.className = `${className} forbid-edit`
  return btn
}

/** The chevron that collapses or expands the group. */
export function createGroupToggle(doc: Document, isCollapsed: boolean, onToggle: () => void): HTMLButtonElement {
  const btn = createButton(doc, 'latm-icon-btn latm-group-toggle')
  btn.setAttribute('aria-label', isCollapsed ? 'Expand group' : 'Collapse group')
  btn.appendChild(createUiIcon(doc, isCollapsed ? 'chevronRight' : 'chevronDown', 12))
  onButtonClick(btn, onToggle)
  return btn
}

/** The icon of a group that is not a project. */
export function createGroupIcon(
  doc: Document,
  entityType: EntityType,
  group: TaskGroup | ProjectGroup,
  settings: PluginSettings
): SVGSVGElement {
  if (group.kind === 'statusGroup' && group.statusGroupDef) {
    const groupId = group.statusGroupDef.id.toLowerCase()
    const statuses = entityType === 'task' ? settings.taskStatuses : settings.projectStatuses
    const sample = statuses.find((s) => s.group.toLowerCase() === groupId)
    return sample ? createStatusIcon(doc, sample.icon, sample.color, 14) : createUiIcon(doc, 'layers', 13)
  }
  if (group.kind === 'status' && group.statusDef) {
    return createStatusIcon(doc, group.statusDef.icon, group.statusDef.color, 14)
  }
  if (group.kind === 'priority') return createPriorityIcon(doc, group.priority ?? null, 13)
  return createUiIcon(doc, entityType === 'task' ? 'tasks' : 'projects', 13)
}

/** A project's status button, ticket ID and title, which opens its page. */
export function createProjectHeading(
  ctx: UiContext,
  project: ProjectRecord
): { status: HTMLButtonElement; ticket: HTMLElement; title: HTMLButtonElement } {
  const { doc } = ctx
  const def = resolveStatusDefinition('project', project.status, ctx.store.settings)
  const status = createButton(doc, 'latm-pill-status-btn')
  status.setAttribute('data-latm-picker', 'status')
  status.title = `Project Status: ${def.name}`
  status.appendChild(createStatusIcon(doc, def.icon, def.color, 14))
  onButtonClick(status, () => openEntityStatusDialog(ctx, project, status))

  const ticket = doc.createElement('span')
  ticket.className = 'latm-group-ticket'
  ticket.textContent = project.ticketId

  const title = createButton(doc, 'latm-group-title-btn')
  appendRichTitle(doc, title, project.title, ctx.openPage)
  onButtonClick(title, (e) => ctx.openPage(project.originalName, e.shiftKey))
  return { status, ticket, title }
}

/** A bar with `completed/total`. `fill` and `count` can be updated in place. */
export function createProgressBar(
  doc: Document,
  progress: ProgressStats
): { el: HTMLElement; fill: HTMLElement; count: HTMLElement } {
  const el = doc.createElement('span')
  el.className = 'latm-progress-bar-wrap'
  const track = doc.createElement('span')
  track.className = 'latm-progress-track'
  const fill = doc.createElement('span')
  fill.className = 'latm-progress-fill'
  fill.style.width = `${progress.percent}%`
  track.appendChild(fill)
  const count = doc.createElement('span')
  count.className = 'latm-tabular-nums'
  count.textContent = `${progress.completed}/${progress.total}`
  el.append(track, count)
  return { el, fill, count }
}

/** The `+` that opens the New Task dialog with what tasks of the group start with. */
export function createGroupAddButton(
  ctx: UiContext,
  groupLabel: string,
  getDefaults: () => TaskCreationDefaults
): HTMLButtonElement {
  const btn = createButton(ctx.doc, 'latm-icon-btn')
  btn.title = `Add task to ${groupLabel}`
  btn.appendChild(createUiIcon(ctx.doc, 'plus', 13))
  onButtonClick(btn, () => ctx.openCreateTaskModal(getDefaults()))
  return btn
}
