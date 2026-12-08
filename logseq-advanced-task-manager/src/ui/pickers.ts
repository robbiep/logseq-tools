import { sanitizeTitleForPageName } from '../model/naming'
import type { PluginSettings, Priority, ProjectRecord } from '../model/types'
import { getLabelColor, PRIORITY_ORDER, resolveStatusDefinition,
  setLabelColorOverride,
} from '../model/workflows'
import { createLabelColorPalette, type LabelColorChangeHandler } from './labelColorPalette'
import type { UiContext } from './context'
import { createPriorityIcon, createStatusIcon, createUiIcon } from './icons'
import {
  appendRowWithActions,
  createPropertyActionBar,
  type PropertyDialogActions,
} from './propertyActions'
import { positionAnchoredElement, stopEvents, type AnchorRect } from './popoverPosition'
import { closePopover, isPopoverOpen, POPOVER_KEYS, registerActivePopover } from './popoverManager'

export function hasActivePicker(): boolean {
  return isPopoverOpen(POPOVER_KEYS.picker)
}

export function closeActivePicker(): void {
  closePopover(POPOVER_KEYS.picker)
}

export interface BasePopoverOptions {
  /** `data-latm-mount` value (default `picker-popover`). */
  mount?: string
  /** Optional `.latm-popover-header` title shown at the top. */
  header?: string
  /** Mousedowns inside elements matching this selector do not close the popover (e.g. a page autocomplete dropdown it opened). */
  keepOpenOnSelector?: string
}

/**
 * Shared picker popover shell: closes any other open picker, stops click propagation, closes on
 * outside mousedown / `Esc` once `attachGlobalListeners` runs, and registers under `POPOVER_KEYS.picker`.
 * It is positioned immediately; call `reposition()` after filling it if its size changed.
 */
export function createBasePopover(
  doc: Document,
  anchor: AnchorRect,
  ariaLabel: string,
  extraClass = '',
  options: BasePopoverOptions = {}
): {
  pop: HTMLDivElement
  close: () => void
  reposition: () => void
  attachGlobalListeners: (onEscape?: () => void) => void
  /** Registers `fn` to run once when the popover closes (any way: outside click, Esc, replaced). */
  onClose: (fn: () => void) => void
} {
  closeActivePicker()

  const pop = doc.createElement('div')
  pop.className = `latm-popover ${extraClass} forbid-edit`.trim()
  pop.setAttribute('data-latm-mount', options.mount ?? 'picker-popover')
  pop.setAttribute('role', 'dialog')
  pop.setAttribute('aria-label', ariaLabel)
  stopEvents(pop, ['mousedown', 'mouseup', 'click'])
  if (options.header) {
    const header = doc.createElement('div')
    header.className = 'latm-popover-header'
    header.textContent = options.header
    pop.appendChild(header)
  }

  let closed = false
  let cleanupListeners: (() => void) | null = null

  let unregisterPopover = (): void => {}
  const closeHooks: Array<() => void> = []
  const close = () => {
    if (closed) return
    closed = true
    cleanupListeners?.()
    pop.remove()
    unregisterPopover()
    for (const fn of closeHooks.splice(0)) fn()
  }
  const onClose = (fn: () => void) => {
    if (closed) fn()
    else closeHooks.push(fn)
  }

  const attachGlobalListeners = (onEscape?: () => void) => {
    const onOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null
      if (options.keepOpenOnSelector && target?.closest?.(options.keepOpenOnSelector)) return
      if (!pop.contains(e.target as Node)) close()
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onEscape?.()
        close()
      }
    }
    doc.addEventListener('keydown', onKeyDown, true)
    const timer = setTimeout(() => {
      if (!closed) {
        doc.addEventListener('mousedown', onOutside, true)
      }
    }, 0)
    cleanupListeners = () => {
      clearTimeout(timer)
      doc.removeEventListener('mousedown', onOutside, true)
      doc.removeEventListener('keydown', onKeyDown, true)
    }
  }

  pop.style.visibility = 'hidden'
  pop.style.left = '0px'
  pop.style.top = '0px'
  doc.body.appendChild(pop)
  const reposition = () => {
    if (!closed) positionAnchoredElement(doc, pop, anchor)
  }
  reposition()
  pop.style.visibility = 'visible'
  unregisterPopover = registerActivePopover(POPOVER_KEYS.picker, close)

  return { pop, close, reposition, attachGlobalListeners, onClose }
}

/**
 * A picker list row with a color dot, its label and, when `selected`, a check mark (labels
 * picker, custom select / multi-select editors). The caller adds the click handler.
 */
export function createDotPickerItem(
  doc: Document,
  opts: { label: string; selected: boolean; dotColor: string; dotClass: string }
): HTMLButtonElement {
  const btn = doc.createElement('button')
  btn.type = 'button'
  btn.className = 'latm-popover-item forbid-edit'
  if (opts.selected) btn.classList.add('latm-popover-item-selected')

  const dot = doc.createElement('span')
  dot.className = opts.dotClass
  dot.style.backgroundColor = opts.dotColor

  const txt = doc.createElement('span')
  txt.className = 'latm-popover-item-label'
  txt.textContent = opts.label
  btn.append(dot, txt)

  if (opts.selected) {
    const ck = doc.createElement('span')
    ck.className = 'latm-popover-item-check'
    ck.appendChild(createUiIcon(doc, 'check', 13))
    btn.appendChild(ck)
  }
  return btn
}

export function openPriorityPicker(
  doc: Document,
  anchor: AnchorRect,
  currentPriority: Priority | null,
  onSelect: (priority: Priority | null) => void,
  actions?: PropertyDialogActions | null
): () => void {
  const { pop, close, attachGlobalListeners } = createBasePopover(
    doc,
    anchor,
    'Select priority'
  )

  const currentPrioLabel = doc.createElement('span')
  currentPrioLabel.className = 'latm-popover-item-label'
  currentPrioLabel.textContent = currentPriority ?? 'No Priority'
  const actionBar = createPropertyActionBar(doc, 'Priority', actions, () => close(), [
    createPriorityIcon(doc, currentPriority, 13),
    currentPrioLabel,
  ])
  if (actionBar) {
    pop.appendChild(actionBar)
  } else {
    const header = doc.createElement('div')
    header.className = 'latm-popover-header'
    header.textContent = 'Priority'
    pop.appendChild(header)
  }

  const list = doc.createElement('div')
  list.className = 'latm-popover-list'
  pop.appendChild(list)

  const choices: Array<Priority | null> = [...PRIORITY_ORDER, null]
  for (const prio of choices) {
    const isCurrent = currentPriority === prio
    const btn = doc.createElement('button')
    btn.type = 'button'
    btn.className = 'latm-popover-item forbid-edit'
    if (isCurrent) btn.classList.add('latm-popover-item-selected')

    btn.appendChild(createPriorityIcon(doc, prio, 13))
    const label = doc.createElement('span')
    label.className = 'latm-popover-item-label'
    label.textContent = prio ?? 'No Priority'
    btn.appendChild(label)

    if (isCurrent) {
      const ck = doc.createElement('span')
      ck.className = 'latm-popover-item-check'
      ck.appendChild(createUiIcon(doc, 'check', 13))
      btn.appendChild(ck)
    }

    btn.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      close()
      onSelect(prio)
    })
    list.appendChild(btn)
  }

  attachGlobalListeners()
  return close
}

export async function createProjectInline(
  ctx: Pick<UiContext, 'mutations' | 'showToast'>,
  title: string
): Promise<ProjectRecord | null> {
  const { sanitized } = sanitizeTitleForPageName(title)
  if (!sanitized) {
    ctx.showToast('Please enter a valid project name.', 'warning')
    return null
  }
  try {
    const res = await ctx.mutations.createProject({ title })
    if (res.titleChanged) {
      ctx.showToast(
        `Created ${res.project.ticketId} (title adjusted to "${res.project.title}")`,
        'info'
      )
    } else {
      ctx.showToast(`Created ${res.project.ticketId}: ${res.project.title}`, 'success')
    }
    return res.project
  } catch (err) {
    ctx.showToast((err as Error).message, 'error')
    return null
  }
}

export function openProjectPicker(
  doc: Document,
  anchor: AnchorRect,
  opts: {
    projects: ProjectRecord[]
    currentProject: string | null
    settings: PluginSettings
    onSelect: (projectPageName: string | null) => void
    onCreateNewProject?: (title: string) => void
    /** Filter/open buttons for the current project (F1.6). */
    actions?: PropertyDialogActions | null
  }
): () => void {
  const { pop, close, attachGlobalListeners } = createBasePopover(
    doc,
    anchor,
    'Select project'
  )
  const currentProj = opts.currentProject
    ? opts.projects.find((p) => p.lowerName === opts.currentProject!.toLowerCase()) ?? null
    : null
  const currentProjLabel = doc.createElement('span')
  currentProjLabel.className = 'latm-popover-item-label'
  currentProjLabel.textContent = currentProj
    ? `${currentProj.ticketId} ${currentProj.title}`
    : opts.currentProject ?? 'No Project'
  const currentProjStatus = currentProj
    ? resolveStatusDefinition('project', currentProj.status, opts.settings)
    : null
  const actionBar = createPropertyActionBar(doc, 'Project', opts.actions, () => close(), [
    ...(currentProjStatus
      ? [createStatusIcon(doc, currentProjStatus.icon, currentProjStatus.color, 13)]
      : []),
    currentProjLabel,
  ])
  if (actionBar) pop.appendChild(actionBar)

  const searchWrap = doc.createElement('div')
  searchWrap.className = 'latm-popover-search-wrap'
  const searchInput = doc.createElement('input')
  searchInput.type = 'text'
  searchInput.className = 'latm-popover-search forbid-edit'
  searchInput.placeholder = 'Search projects...'
  stopEvents(searchInput, ['keydown', 'keyup', 'input'])
  searchWrap.appendChild(searchInput)
  pop.appendChild(searchWrap)

  const list = doc.createElement('div')
  list.className = 'latm-popover-list'
  pop.appendChild(list)

  const renderList = () => {
    list.textContent = ''
    const rawQuery = searchInput.value.trim()
    const q = rawQuery.toLowerCase()

    if (!q) {
      const noneBtn = doc.createElement('button')
      noneBtn.type = 'button'
      noneBtn.className = 'latm-popover-item forbid-edit'
      if (!opts.currentProject) noneBtn.classList.add('latm-popover-item-selected')
      const noneLabel = doc.createElement('span')
      noneLabel.className = 'latm-popover-item-label'
      noneLabel.textContent = 'No Project'
      noneBtn.appendChild(noneLabel)
      if (!opts.currentProject) {
        const ck = doc.createElement('span')
        ck.className = 'latm-popover-item-check'
        ck.appendChild(createUiIcon(doc, 'check', 13))
        noneBtn.appendChild(ck)
      }
      noneBtn.addEventListener('click', () => {
        close()
        opts.onSelect(null)
      })
      list.appendChild(noneBtn)
    }

    const matched = opts.projects.filter(
      (p) =>
        !q ||
        p.title.toLowerCase().includes(q) ||
        p.ticketId.toLowerCase().includes(q)
    )

    for (const proj of matched) {
      const isCurrent =
        (opts.currentProject ?? '').toLowerCase() === proj.lowerName
      const st = resolveStatusDefinition('project', proj.status, opts.settings)
      const btn = doc.createElement('button')
      btn.type = 'button'
      btn.className = 'latm-popover-item forbid-edit'
      if (isCurrent) btn.classList.add('latm-popover-item-selected')

      btn.appendChild(createStatusIcon(doc, st.icon, st.color, 13))
      const label = doc.createElement('span')
      label.className = 'latm-popover-item-label'
      label.textContent = `[${proj.ticketId}] ${proj.title}`
      btn.appendChild(label)

      if (isCurrent) {
        const ck = doc.createElement('span')
        ck.className = 'latm-popover-item-check'
        ck.appendChild(createUiIcon(doc, 'check', 13))
        btn.appendChild(ck)
      }

      btn.addEventListener('click', () => {
        close()
        opts.onSelect(proj.originalName)
      })
      list.appendChild(btn)
    }

    const exactExists =
      rawQuery.length > 0 &&
      opts.projects.some(
        (p) => p.title.toLowerCase() === q || p.ticketId.toLowerCase() === q
      )
    if (opts.onCreateNewProject && (!rawQuery || !exactExists)) {
      const div = doc.createElement('div')
      div.className = 'latm-popover-divider'
      list.appendChild(div)

      const newBtn = doc.createElement('button')
      newBtn.type = 'button'
      newBtn.className = 'latm-popover-item forbid-edit'
      newBtn.dataset.latmCreateProject = 'true'
      newBtn.appendChild(createUiIcon(doc, 'plus', 13))
      const lbl = doc.createElement('span')
      lbl.className = 'latm-popover-item-label'
      lbl.textContent = rawQuery ? `Create "${rawQuery}"` : 'New Project...'
      newBtn.appendChild(lbl)
      newBtn.addEventListener('click', (e) => {
        e.preventDefault()
        e.stopPropagation()
        const title = searchInput.value.trim()
        if (!title) {
          searchInput.placeholder = 'Type project name...'
          searchInput.focus()
          return
        }
        close()
        opts.onCreateNewProject?.(title)
      })
      list.appendChild(newBtn)
    }
  }

  searchInput.addEventListener('input', renderList)
  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      close()
    }
  })

  renderList()
  attachGlobalListeners()
  setTimeout(() => searchInput.focus(), 0)
  return close
}

/**
 * Live view of one entity's labels for an open labels picker: `read()` returns the labels as
 * the store has them now (`null` once the entity is gone), `subscribe` reports store changes.
 */
export interface LiveLabelsSource {
  read: () => string[] | null
  subscribe: (listener: () => void) => () => void
}

/** `LiveLabelsSource` for the Task/Project page `pageName` in `store`. */
export function liveEntityLabels(
  store: {
    subscribe: (listener: () => void) => () => void
    getTask: (name: string) => { labels: string[] } | null
    getProject: (name: string) => { labels: string[] } | null
  },
  entityType: 'task' | 'project',
  pageName: string
): LiveLabelsSource {
  return {
    read: () => (entityType === 'task' ? store.getTask(pageName) : store.getProject(pageName))?.labels ?? null,
    subscribe: (listener) => store.subscribe(listener),
  }
}

/** Case-insensitive, order-insensitive identity of a label list. */
function labelSetKey(labels: readonly string[]): string {
  return Array.from(new Set(labels.map((l) => l.toLowerCase()))).sort().join('\u0000')
}

/**
 * Multi-select labels popover. Every toggle calls `onChange` with the full next list.
 *
 * With `live`, the checkmarks follow changes the picker did not make itself, e.g. a Logseq
 * `Cmd+Z` / `Cmd+Shift+Z` while the picker is open (B2.6): label writes are not optimistic,
 * so the picker remembers the lists it committed that the store has not shown yet. A store
 * value matching one of them is its own write landing (later commits stay checked); any other
 * new value is an outside change and replaces the selection. The picker closes once the entity
 * is gone.
 */
export function openLabelsPicker(
  doc: Document,
  anchor: AnchorRect,
  opts: {
    selectedLabels: string[]
    availableLabels: string[]
    labelColors: Record<string, string>
    onChange: (nextLabels: string[]) => void
    live?: LiveLabelsSource
    /** Filter/open buttons on each selected label's row (F1.6); null hides them for a label. */
    labelActions?: (label: string) => PropertyDialogActions | null
    /** Sets (`color`) or resets (`null`) a label's color; enables the per-row color control (F1.3). */
    onLabelColorChange?: LabelColorChangeHandler
  }
): () => void {
  const { pop, close, attachGlobalListeners, onClose } = createBasePopover(
    doc,
    anchor,
    'Select labels'
  )

  const selected = new Set<string>(opts.selectedLabels)
  const known = new Set<string>([...opts.availableLabels, ...opts.selectedLabels])
  /** Colors as the picker shows them, updated on each color edit made here. */
  let labelColors = opts.labelColors
  /** Label whose inline color palette is expanded (lower-cased), if any. */
  let colorEditingLower: string | null = null
  const onLabelColorChange = opts.onLabelColorChange

  const searchWrap = doc.createElement('div')
  searchWrap.className = 'latm-popover-search-wrap'
  const input = doc.createElement('input')
  input.type = 'text'
  input.className = 'latm-popover-search forbid-edit'
  input.placeholder = 'Filter or create label...'
  stopEvents(input, ['keydown', 'keyup', 'input'])
  searchWrap.appendChild(input)
  pop.appendChild(searchWrap)

  const list = doc.createElement('div')
  list.className = 'latm-popover-list'
  pop.appendChild(list)

  /** Store value last seen by the picker, and committed lists not yet seen in the store. */
  let lastSeenKey = labelSetKey(opts.live?.read() ?? opts.selectedLabels)
  let pendingKeys: string[] = []

  const commit = () => {
    const next = Array.from(selected)
    if (opts.live) pendingKeys.push(labelSetKey(next))
    opts.onChange(next)
  }

  const render = () => {
    list.textContent = ''
    const q = input.value.trim()
    const qLower = q.toLowerCase()

    const sorted = Array.from(known).sort((a, b) => a.localeCompare(b))
    const matching = sorted.filter((l) => !qLower || l.toLowerCase().includes(qLower))

    for (const labelName of matching) {
      const isSelected = selected.has(labelName)
      const btn = createDotPickerItem(doc, {
        label: labelName,
        selected: isSelected,
        dotColor: getLabelColor(labelName, labelColors),
        dotClass: 'latm-label-dot',
      })

      btn.addEventListener('click', (e) => {
        e.preventDefault()
        e.stopPropagation()
        if (selected.has(labelName)) {
          selected.delete(labelName)
        } else {
          selected.add(labelName)
        }
        commit()
        render()
      })
      // F1.3: move the dot into its own color button before the toggle (a button can't nest).
      let rowEl: HTMLElement = btn
      const lower = labelName.toLowerCase()
      const editing = onLabelColorChange !== undefined && colorEditingLower === lower
      if (onLabelColorChange) {
        const dot = btn.querySelector('.latm-label-dot')
        const colorBtn = doc.createElement('button')
        colorBtn.type = 'button'
        colorBtn.className = 'latm-label-color-btn forbid-edit'
        colorBtn.setAttribute('data-latm-label-color-btn', labelName)
        colorBtn.setAttribute('aria-label', `Change color of label ${labelName}`)
        colorBtn.setAttribute('aria-expanded', String(editing))
        colorBtn.title = 'Change color'
        if (dot) colorBtn.appendChild(dot)
        colorBtn.addEventListener('click', (e) => {
          e.preventDefault()
          e.stopPropagation()
          colorEditingLower = editing ? null : lower
          render()
        })
        rowEl = doc.createElement('div')
        rowEl.className = 'latm-label-picker-row'
        rowEl.append(colorBtn, btn)
      }
      // Filter/open only for selected labels (F1.6), always visible.
      appendRowWithActions(doc, list, rowEl, isSelected ? opts.labelActions?.(labelName) : null, close)
      if (editing && onLabelColorChange) {
        list.appendChild(
          createLabelColorPalette(doc, {
            label: labelName,
            labelColors,
            onChange: (label, color) => {
              labelColors = setLabelColorOverride(labelColors, label, color)
              onLabelColorChange(label, color)
              render()
            },
          })
        )
      }
    }

    const exactExists = sorted.some((l) => l.toLowerCase() === qLower)
    if (q && !exactExists) {
      const createBtn = doc.createElement('button')
      createBtn.type = 'button'
      createBtn.className = 'latm-popover-item forbid-edit'
      createBtn.appendChild(createUiIcon(doc, 'plus', 13))
      const txt = doc.createElement('span')
      txt.className = 'latm-popover-item-label'
      txt.textContent = `Create "${q}"`
      createBtn.appendChild(txt)
      createBtn.addEventListener('click', (e) => {
        e.preventDefault()
        e.stopPropagation()
        known.add(q)
        selected.add(q)
        input.value = ''
        commit()
        render()
      })
      list.appendChild(createBtn)
    }
  }

  input.addEventListener('input', render)
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const q = input.value.trim()
      if (q) {
        e.preventDefault()
        e.stopPropagation()
        known.add(q)
        selected.add(q)
        input.value = ''
        commit()
        render()
      }
    } else if (e.key === 'Escape') {
      e.preventDefault()
      close()
    }
  })

  if (opts.live) {
    const live = opts.live
    const syncFromStore = () => {
      const current = live.read()
      if (current === null) {
        close()
        return
      }
      const key = labelSetKey(current)
      if (key === lastSeenKey) return
      lastSeenKey = key
      const own = pendingKeys.indexOf(key)
      if (own >= 0) {
        pendingKeys = pendingKeys.slice(own + 1)
        if (pendingKeys.length > 0) return
      } else {
        pendingKeys = []
      }
      if (labelSetKey(Array.from(selected)) === key) return
      selected.clear()
      for (const label of current) {
        selected.add(label)
        known.add(label)
      }
      render()
    }
    onClose(live.subscribe(syncFromStore))
  }

  render()
  attachGlobalListeners()
  setTimeout(() => input.focus(), 0)
  return close
}
