/**
 * The items of the date layouts (Calendar T-21311, Timeline T-21312): how a Task or Project is drawn,
 * its hover card, and what clicks on it do. Where it goes is up to the layout.
 */
import type { CalendarItem } from '../model/calendarLayout'
import { isDateOverdue } from '../model/dates'
import { parseTitleSegments } from '../model/pageIndex'
import { classifySchedule, readSchedulePair, type SchedulePair } from '../model/scheduleSpan'
import type { EntityRecord, ProjectRecord, StatusDefinition } from '../model/types'
import { PRIORITY_COLORS, isStatusClosed, resolveStatusDefinition } from '../model/workflows'
import type { UiContext } from './context'
import {
  createDateRangeContent,
  dateRangeFieldsFor,
  dateRangeTitle,
  entityDateRangeValues,
  isDateRangeEmpty,
} from './dateRange'
import { asHostElement } from './dom'
import { openEntityContextMenu } from './entityContextMenu'
import { renderEntityPillContent } from './entityPill'
import { latestEntity, openEntityStatusDialog } from './entityPropertyDialogs'
import { EntityTooltip, type TooltipLine } from './entityTooltip'
import { createPriorityIcon, createStatusIcon, createUiIcon } from './icons'

export function el<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag)
  node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

/** A title as one line of text: `[[Page]]` links are named, not followed. */
export function plainTitle(title: string): string {
  return parseTitleSegments(title)
    .map((seg) => (seg.type === 'text' ? seg.text : plainTitle(seg.pageName)))
    .join('')
}

export interface PlacedItem extends CalendarItem {
  entity: EntityRecord
  pair: SchedulePair
}

/** The item each element was drawn for. Not found by ticket ID, which two pages can share. */
const itemOf = new WeakMap<Element, PlacedItem>()

/** The item `target` is in, with its element. */
export function itemAt(target: EventTarget | null): { node: HTMLElement; item: PlacedItem } | null {
  const node = asHostElement(target)?.closest<HTMLElement>('.latm-cal-item') ?? null
  const item = node && itemOf.get(node)
  return node && item ? { node, item } : null
}

export function placeItems(ctx: UiContext, entities: readonly EntityRecord[], now: Date): PlacedItem[] {
  const { dateFormat } = ctx.store
  return entities.map((entity) => {
    const { first, second } = entityDateRangeValues(entity)
    const pair = readSchedulePair(first, second, now, dateFormat)
    return { id: entity.lowerName, entity, pair, span: classifySchedule(pair) }
  })
}

function statusOf(ctx: UiContext, entity: EntityRecord): { def: StatusDefinition; closed: boolean } {
  const { settings } = ctx.store
  const def = resolveStatusDefinition(entity.entityType, entity.status, settings)
  return { def, closed: isStatusClosed(entity.entityType, def, settings) }
}

function projectLabel(ctx: UiContext, entity: EntityRecord): string | null {
  if (entity.entityType !== 'task' || !entity.project) return null
  const project = ctx.store.getProject(entity.project)
  return project ? `${project.ticketId} ${plainTitle(project.title)}` : entity.project
}

/** The hover card of items. */
export const createItemTooltip = (doc: Document) => new EntityTooltip(doc, 'calendar-tooltip')

/** `showDates`: for a layout where the item's place doesn't tell its dates. */
function tooltipLines(ctx: UiContext, entity: EntityRecord, showDates: boolean): TooltipLine[] {
  const { doc, store } = ctx
  const { def, closed } = statusOf(ctx, entity)
  const heading = el(doc, 'div', 'latm-cal-tip-heading')
  heading.append(
    el(doc, 'span', 'latm-ticket-pill', entity.ticketId),
    el(doc, 'span', 'latm-truncate', plainTitle(entity.title))
  )
  const withIcon = (icon: SVGSVGElement, text: string) => {
    const value = el(doc, 'span', 'latm-cal-tip-value')
    value.append(icon, el(doc, 'span', 'latm-truncate', text))
    return value
  }
  const lines: TooltipLine[] = [heading, ['Status', withIcon(createStatusIcon(doc, def.icon, def.color, 13), def.name)]]
  if (entity.priority) {
    const value = withIcon(createPriorityIcon(doc, entity.priority, 13), entity.priority)
    value.style.color = PRIORITY_COLORS[entity.priority]
    lines.push(['Priority', value])
  }
  if (entity.entityType === 'task' && entity.project) {
    const project = store.getProject(entity.project)
    lines.push(['Project', project ? createProjectPill(ctx, project) : entity.project])
  }
  const dates = entityDateRangeValues(entity)
  if (showDates && !isDateRangeEmpty(dates)) {
    const value = el(doc, 'span', 'latm-date-range latm-tabular-nums')
    value.append(...createDateRangeContent(doc, { ...dates, dateFormat: store.dateFormat, iconSize: 0 }))
    lines.push(['Dates', value, isDateOverdue(dates.second, closed, undefined, store.dateFormat)])
  }
  return lines
}

/** The inline pill of a project, only to look at: the hover card can't be reached with the pointer. */
function createProjectPill(ctx: UiContext, project: ProjectRecord): HTMLElement {
  const pill = el(ctx.doc, 'span', 'latm-pill')
  pill.setAttribute('inert', '')
  renderEntityPillContent(pill, {
    doc: ctx.doc,
    entity: project,
    fallback: project,
    getSettings: () => ctx.store.settings,
    onUpdateStatus: () => {},
    onOpenPage: () => {},
  })
  return pill
}

export type ItemVariant = 'bar' | 'entry' | 'block' | 'row'

/**
 * One item. The status indicator and the title are buttons for the keyboard; a click anywhere else on
 * the item counts as one on the title (`bindItemEvents`).
 */
export function createItem(
  ctx: UiContext,
  item: PlacedItem,
  variant: ItemVariant,
  opts: {
    time?: string
    showTicket?: boolean
    showDetails?: boolean
    /** Marks it as having only this date; by default, an item that is a `milestone` span. */
    milestone?: 'start' | 'deadline' | null
  } = {}
): HTMLElement {
  const { doc, store } = ctx
  const { entity, span } = item
  const { def, closed } = statusOf(ctx, entity)
  const values = entityDateRangeValues(entity)
  const root = el(doc, 'div', `latm-cal-item latm-cal-item-${variant}`)
  itemOf.set(root, item)
  root.setAttribute(entity.entityType === 'task' ? 'data-latm-task-ticket' : 'data-latm-project-ticket', entity.ticketId)
  root.setAttribute('role', 'group')
  root.setAttribute('aria-label', `${entity.ticketId} ${plainTitle(entity.title)}`)
  // Focused again when the context menu is left with the keyboard.
  root.tabIndex = -1
  root.classList.toggle('latm-cal-item-closed', closed)
  root.style.setProperty('--latm-cal-color', def.color)

  const status = el(doc, 'button', 'latm-cal-status forbid-edit')
  status.type = 'button'
  status.setAttribute('data-latm-picker', 'status')
  status.setAttribute('aria-label', `Status: ${def.name}`)
  status.appendChild(createStatusIcon(doc, def.icon, def.color, 13))

  const line = el(doc, 'div', 'latm-cal-item-line')
  const { milestone = span.kind === 'milestone' ? span.milestone : null } = opts
  if (milestone) {
    root.setAttribute('data-latm-cal-milestone', milestone)
    if (milestone === 'deadline') {
      const flag = el(doc, 'span', 'latm-cal-flag')
      flag.title = dateRangeFieldsFor(entity.entityType).secondLabel
      flag.appendChild(createUiIcon(doc, 'flag', 11))
      line.appendChild(flag)
    }
  }
  const overdue = isDateOverdue(values.second, closed, undefined, store.dateFormat)
  const time = opts.time ? el(doc, 'span', 'latm-cal-time latm-tabular-nums', opts.time) : null
  root.toggleAttribute('data-latm-cal-overdue', overdue)
  if (time && overdue) time.classList.add('latm-text-danger')
  // Month's single lines start with the time; elsewhere it follows the title.
  const timeFirst = variant === 'entry' || variant === 'bar'
  if (time && timeFirst) line.appendChild(time)
  line.appendChild(status)
  if (opts.showTicket) line.appendChild(el(doc, 'span', 'latm-cal-ticket latm-tabular-nums', entity.ticketId))

  const title = el(doc, 'button', 'latm-cal-title forbid-edit', plainTitle(entity.title))
  title.type = 'button'
  const when = span.kind === 'unscheduled' ? '' : `, ${dateRangeTitle(dateRangeFieldsFor(entity.entityType), values, store.dateFormat)}`
  title.setAttribute('aria-label', `Open ${entity.ticketId} ${plainTitle(entity.title)}${when}`)
  line.appendChild(title)

  root.appendChild(line)
  if (time && !timeFirst) (opts.showDetails === undefined ? line : root).appendChild(time)
  if (opts.showDetails) {
    const details = el(doc, 'div', 'latm-cal-details')
    if (entity.priority) {
      details.append(createPriorityIcon(doc, entity.priority, 11), el(doc, 'span', 'latm-cal-detail', entity.priority))
    }
    const project = projectLabel(ctx, entity)
    if (project) details.appendChild(el(doc, 'span', 'latm-cal-detail latm-cal-project', project))
    if (details.childElementCount > 0) root.appendChild(details)
  }
  return root
}

/** Item interactions of everything in `root`, with `tooltip` as the hover card. */
export function bindItemEvents(
  root: HTMLElement,
  ctx: UiContext,
  tooltip: EntityTooltip,
  opts: {
    /** The page is about to change. */
    beforeOpen?: () => void
    /** The hover card has the dates too. */
    showDates?: boolean
  } = {}
): void {
  const find = (target: EventTarget | null) => {
    const found = itemAt(target)
    return found && { node: found.node, entity: latestEntity(ctx, found.item.entity) }
  }
  root.addEventListener('mousedown', (e) => {
    // Neither Logseq's block editing nor a text selection starts here; the scroll bars still work.
    e.stopPropagation()
    if (asHostElement(e.target)?.closest('button, .latm-cal-item')) e.preventDefault()
  })
  root.addEventListener('click', (e) => {
    e.stopPropagation()
    const found = find(e.target)
    if (!found) return
    e.preventDefault()
    tooltip.hide()
    const status = asHostElement(e.target)!.closest<HTMLElement>('.latm-cal-status')
    if (status) {
      openEntityStatusDialog(ctx, found.entity, status)
      return
    }
    if (!e.shiftKey) opts.beforeOpen?.()
    ctx.openPage(found.entity.originalName, e.shiftKey)
  })
  root.addEventListener('contextmenu', (e) => {
    const found = find(e.target)
    if (!found) return
    e.preventDefault()
    e.stopPropagation()
    tooltip.hide()
    // The menu key reports a position in some browsers, but never the right button.
    const at = e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : undefined
    openEntityContextMenu(ctx, found.entity, found.node, { at, fromPointer: e.button === 2 || e.ctrlKey })
  })
  root.addEventListener('mouseover', (e) => {
    const found = find(e.target)
    // Moves within an item keep its card.
    if (!found || found.node.contains(asHostElement(e.relatedTarget))) return
    tooltip.schedule(found.node, () => tooltipLines(ctx, latestEntity(ctx, found.entity), opts.showDates === true), {
      x: e.clientX,
      y: e.clientY,
    })
  })
  root.addEventListener('mouseout', (e) => {
    const node = asHostElement(e.target)?.closest('.latm-cal-item')
    if (node && !node.contains(asHostElement(e.relatedTarget))) tooltip.hide()
  })
}
