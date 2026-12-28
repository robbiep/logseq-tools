/**
 * Option edit menu (U-29): the floating overlay the option picker's per-row edit (pencil)
 * button opens for one label / custom select option. Sections, each only when its handler is
 * given: Rename (input + Save; `Enter` saves, errors shown inline), Color (`createColorPalette`,
 * applied on every pick while the menu stays open) and Delete (a confirmation step naming how
 * many Tasks/Projects use the value; a `blockedReason` disables it instead).
 *
 * Built on `createBasePopover` as a child popover (`POPOVER_KEYS.optionEdit`, parent `picker`):
 * appended to `doc.body` (never inside the picker's scrolling sections, so never clipped),
 * positioned at its trigger within the viewport (again when its content changes size), closed by
 * `Esc` or a mousedown outside it (other than on an edit button). While it is open the picker leaves both to it
 * (`hasOpenChildPopover`) and a modal's `Esc` closes only the menu (`closeTopPopovers`), so the
 * picker keeps its state; closing the picker closes the menu.
 *
 * Hooks: `[data-latm-option-edit-menu="<value>"]` root, `[data-latm-option-rename-input]`,
 * `[data-latm-option-rename-save]`, `[data-latm-option-delete]`,
 * `[data-latm-option-delete-confirm]`, `[data-latm-option-delete-cancel]`.
 */
import type { OptionRenameResult } from '../model/optionEdits'
import { createColorPalette } from './labelColorPalette'
import { createUiIcon } from './icons'
import { createBasePopover } from './pickers'
import { POPOVER_KEYS } from './popoverManager'
import { stopEvents, toAnchorRect } from './popoverPosition'

/** How many Tasks and Projects hold a value (the delete confirmation's count). */
export interface OptionUsage {
  tasks: number
  projects: number
}

export interface OptionEditMenuOptions {
  value: string
  /** Rename section: `validate` returns the value to write (`unchanged` closes only) or an error. */
  rename?: {
    validate: (raw: string) => OptionRenameResult
    commit: (value: string) => void
  }
  /** Color section. `custom`: the color was picked by the user (highlights its swatch). */
  color?: {
    current: () => string
    custom: () => boolean
    onPick: (hex: string) => void
  }
  /** Delete section. `blockedReason` (non-null) disables Delete and shows why. */
  remove?: {
    usage: () => OptionUsage
    blockedReason?: () => string | null
    commit: () => void
  }
  /** Called once when the menu closes (any way). */
  onClose?: () => void
}

/** "3 tasks and 1 project" / "2 tasks" / "no tasks or projects". */
export function describeOptionUsage(usage: OptionUsage): string {
  const part = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
  if (usage.tasks === 0 && usage.projects === 0) return 'no tasks or projects'
  if (usage.projects === 0) return part(usage.tasks, 'task', 'tasks')
  if (usage.tasks === 0) return part(usage.projects, 'project', 'projects')
  return `${part(usage.tasks, 'task', 'tasks')} and ${part(usage.projects, 'project', 'projects')}`
}

/** Opens the edit menu for `opts.value` at `trigger`; returns its `close`. */
export function openOptionEditMenu(doc: Document, trigger: HTMLElement, opts: OptionEditMenuOptions): () => void {
  const { value } = opts
  const picker = trigger.closest('.latm-popover')
  const { pop: menu, close, reposition, attachGlobalListeners, onClose } = createBasePopover(
    doc,
    toAnchorRect(trigger),
    `Edit ${value}`,
    'latm-option-edit-menu',
    {
      mount: 'option-edit-menu',
      key: POPOVER_KEYS.optionEdit,
      parent: POPOVER_KEYS.picker,
      // The pencils toggle / switch the menu themselves (their buttons are re-rendered).
      keepOpenOnSelector: '[data-latm-option-edit]',
      findTrigger: () =>
        Array.from(picker?.querySelectorAll<HTMLElement>('[data-latm-option-edit]') ?? []).find(
          (el) => el.getAttribute('data-latm-option-edit') === value
        ),
    }
  )
  menu.setAttribute('data-latm-option-edit-menu', value)
  if (opts.onClose) onClose(opts.onClose)

  const header = (text: string) => {
    const h = doc.createElement('div')
    h.className = 'latm-popover-header'
    h.textContent = text
    return h
  }

  const button = (className: string, attr: string, label: string | Node[], onClick: () => void) => {
    const btn = doc.createElement('button')
    btn.type = 'button'
    btn.className = `${className} forbid-edit`
    btn.setAttribute(attr, '')
    if (typeof label === 'string') btn.textContent = label
    else btn.append(...label)
    btn.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      onClick()
    })
    return btn
  }

  /** Focuses `el` once it is laid out (the menu was just filled), then runs `after`. */
  const focusSoon = (el: HTMLElement, after?: () => void) =>
    setTimeout(() => {
      if (!el.isConnected) return
      el.focus()
      after?.()
    }, 0)

  const renameSection = (rename: NonNullable<OptionEditMenuOptions['rename']>): HTMLElement => {
    const section = doc.createElement('div')
    section.className = 'latm-option-edit-section latm-option-edit-rename-section'
    const row = doc.createElement('div')
    row.className = 'latm-option-edit-rename-row'
    const input = doc.createElement('input')
    input.type = 'text'
    input.className = 'latm-popover-search latm-option-edit-input forbid-edit'
    input.setAttribute('data-latm-option-rename-input', '')
    input.setAttribute('aria-label', `Rename ${value}`)
    input.value = value
    input.spellcheck = false
    input.autocomplete = 'off'
    stopEvents(input, ['keydown', 'keyup', 'input'])
    const error = doc.createElement('div')
    error.className = 'latm-option-edit-error'
    error.setAttribute('role', 'alert')
    error.hidden = true
    const save = () => {
      const res = rename.validate(input.value)
      if (res.error !== null) {
        error.textContent = res.error
        error.hidden = false
        input.classList.add('latm-input-error')
        reposition()
        return
      }
      close()
      if (!res.unchanged) rename.commit(res.value)
    }
    input.addEventListener('input', () => {
      error.hidden = true
      input.classList.remove('latm-input-error')
    })
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault()
        save()
      }
    })
    row.append(input, button('latm-btn latm-btn-sm latm-btn-primary', 'data-latm-option-rename-save', 'Save', save))
    section.append(header('Name'), row, error)
    focusSoon(input, () => input.select())
    return section
  }

  const colorSection = (color: NonNullable<OptionEditMenuOptions['color']>): HTMLElement => {
    const section = doc.createElement('div')
    section.className = 'latm-option-edit-section'
    const renderPalette = (): HTMLElement =>
      createColorPalette(doc, {
        name: value,
        current: color.current(),
        custom: color.custom(),
        onPick: (hex) => {
          color.onPick(hex)
          palette.replaceWith((palette = renderPalette()))
        },
      })
    let palette = renderPalette()
    section.append(header('Color'), palette)
    return section
  }

  const deleteSection = (remove: NonNullable<OptionEditMenuOptions['remove']>): HTMLElement => {
    const blocked = remove.blockedReason?.() ?? null
    const section = doc.createElement('div')
    section.className = 'latm-option-edit-section latm-option-edit-delete-section'
    const label = doc.createElement('span')
    label.className = 'latm-popover-item-label'
    label.textContent = 'Delete'
    const del = button(
      'latm-popover-item latm-option-edit-delete',
      'data-latm-option-delete',
      [createUiIcon(doc, 'trash', 13), label],
      () => renderConfirm(remove)
    )
    del.disabled = blocked !== null
    section.appendChild(del)
    if (blocked) {
      const note = doc.createElement('div')
      note.className = 'latm-option-edit-note'
      note.textContent = blocked
      section.appendChild(note)
    }
    return section
  }

  const renderMain = () => {
    const sections: HTMLElement[] = []
    if (opts.rename) sections.push(renameSection(opts.rename))
    if (opts.color) sections.push(colorSection(opts.color))
    if (opts.remove) sections.push(deleteSection(opts.remove))
    menu.replaceChildren(...sections)
    reposition()
  }

  const renderConfirm = (remove: NonNullable<OptionEditMenuOptions['remove']>) => {
    const section = doc.createElement('div')
    section.className = 'latm-option-edit-section latm-option-edit-confirm'
    section.setAttribute('data-latm-option-delete-confirmation', '')
    const msg = doc.createElement('div')
    msg.className = 'latm-option-edit-message'
    const usage = remove.usage()
    msg.textContent =
      usage.tasks + usage.projects > 0
        ? `Delete "${value}"? It will be removed from ${describeOptionUsage(usage)}.`
        : `Delete "${value}"? No tasks or projects use it.`
    const actions = doc.createElement('div')
    actions.className = 'latm-option-edit-actions'
    const confirm = button('latm-btn latm-btn-sm latm-btn-danger', 'data-latm-option-delete-confirm', 'Delete', () => {
      close()
      remove.commit()
    })
    actions.append(button('latm-btn latm-btn-sm', 'data-latm-option-delete-cancel', 'Cancel', renderMain), confirm)
    section.append(msg, actions)
    menu.replaceChildren(header(`Delete ${value}`), section)
    reposition()
    focusSoon(confirm)
  }

  renderMain()
  attachGlobalListeners()
  return close
}
