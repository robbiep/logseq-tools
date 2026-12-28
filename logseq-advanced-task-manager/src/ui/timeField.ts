/**
 * The date picker's time field (T-21309): a text input (12h or 24h) over a dropdown of 15-minute
 * slots, and a `×` that makes the date all-day. It only edits a time; `ui/datePicker.ts` decides
 * which date it belongs to and saves it.
 *
 * - Focusing or clicking the input opens the list, scrolled to the current time, with nothing
 *   highlighted (U-66). The first arrow key highlights the slot it is scrolled to.
 * - `Enter` saves the highlighted slot, else the typed time as is (`14:17`).
 * - The list is inside the picker but registered as its child popover, so `Esc` (also a modal's)
 *   closes only the list.
 */
import { formatMinutes, TIME_SLOT_MINUTES, timeSlots } from '../model/dateRangeEdit'
import { parseTimeOfDay } from '../model/dates'
import { asHostElement } from './dom'
import { createUiIcon } from './icons'
import { ListNavigation } from './listNavigation'
import { closePopover, isPopoverOpen, POPOVER_KEYS, registerActivePopover } from './popoverManager'

export interface TimeFieldContext {
  /** Slot the list starts at while the field is empty (minutes since midnight). */
  startAt: number
  /** Start of the range this time ends (minutes), for duration hints; null for none. */
  durationFrom: number | null
}

export interface TimeFieldOptions {
  /** Read each time the list opens. */
  context: () => TimeFieldContext
  /** A slot picked, or a typed time confirmed with `Enter`, as `HH:mm`. */
  onCommit: (time: string) => void
  /** `×`, or `Enter` on an emptied field. */
  onClear: () => void
}

export interface TimeField {
  el: HTMLElement
  /** Shows a time (null: none), dropping whatever was typed. */
  show: (time: string | null) => void
  /** What was typed but not confirmed: `HH:mm`, null when emptied, undefined for nothing usable. */
  pending: () => string | null | undefined
}

const LIST_ID = 'latm-dp-time-list'

export function createTimeField(doc: Document, opts: TimeFieldOptions): TimeField {
  let shown = ''

  const el = doc.createElement('div')
  el.className = 'latm-dp-time'

  const input = doc.createElement('input')
  input.type = 'text'
  input.className = 'latm-dp-input latm-dp-time-input latm-tabular-nums forbid-edit'
  input.placeholder = 'Add time'
  input.autocomplete = 'off'
  input.setAttribute('aria-label', 'Time')
  input.setAttribute('role', 'combobox')
  input.setAttribute('aria-autocomplete', 'none')
  input.setAttribute('aria-controls', LIST_ID)

  const clearBtn = doc.createElement('button')
  clearBtn.type = 'button'
  clearBtn.className = 'latm-prop-action-btn latm-labels-remove-btn forbid-edit'
  clearBtn.setAttribute('data-latm-time-clear', '')
  clearBtn.setAttribute('aria-label', 'Remove time')
  clearBtn.title = 'Remove time'
  clearBtn.appendChild(createUiIcon(doc, 'close', 12))

  const list = doc.createElement('div')
  list.id = LIST_ID
  list.className = 'latm-dp-time-list'
  list.setAttribute('role', 'listbox')
  list.setAttribute('aria-label', 'Times')
  list.hidden = true

  el.append(createUiIcon(doc, 'clock', 13), input, clearBtn, list)

  const rows = () => Array.from(list.children) as HTMLElement[]
  const nav = new ListNavigation({ rows })
  nav.bindHover(list)

  const typedTime = (): string | null => {
    const time = parseTimeOfDay(input.value)
    return time && formatMinutes(time.hours * 60 + time.minutes)
  }
  /** The slot at or before the time in the field, else where the list starts. */
  const nearestRow = (): number => {
    const time = parseTimeOfDay(input.value)
    const minutes = time ? time.hours * 60 + time.minutes : opts.context().startAt
    return Math.min(Math.floor(minutes / TIME_SLOT_MINUTES), rows().length - 1)
  }
  const scrollToNearest = () => {
    list.scrollTop = rows()[nearestRow()]?.offsetTop ?? 0
  }
  const syncActive = () => {
    const id = nav.activeRow?.id
    if (id) input.setAttribute('aria-activedescendant', id)
    else input.removeAttribute('aria-activedescendant')
  }
  const syncInput = () => {
    clearBtn.hidden = !input.value.trim()
    input.removeAttribute('aria-invalid')
  }

  let unregister = (): void => {}
  const hideList = () => {
    unregister()
    list.hidden = true
    nav.clear()
    syncActive()
    input.setAttribute('aria-expanded', 'false')
  }
  const isOpen = () => !list.hidden

  const openList = () => {
    // Not for a focus event arriving while the picker is closing.
    if (isOpen() || !isPopoverOpen(POPOVER_KEYS.date)) return
    const current = typedTime()
    list.replaceChildren(
      ...timeSlots(opts.context().durationFrom).map(({ time, hint }) => {
        const row = doc.createElement('button')
        row.type = 'button'
        row.tabIndex = -1
        row.id = `${LIST_ID}-${time.replace(':', '')}`
        row.className = 'latm-popover-item latm-tabular-nums forbid-edit'
        row.setAttribute('role', 'option')
        row.setAttribute('aria-selected', String(time === current))
        row.classList.toggle('latm-popover-item-selected', time === current)
        row.textContent = hint ? `${time} (${hint})` : time
        row.addEventListener('click', (e) => {
          e.preventDefault()
          e.stopPropagation()
          opts.onCommit(time)
        })
        return row
      })
    )
    list.hidden = false
    input.setAttribute('aria-expanded', 'true')
    unregister = registerActivePopover(POPOVER_KEYS.dateTime, hideList, { parent: POPOVER_KEYS.date, doc })
    scrollToNearest()
  }
  const closeList = () => closePopover(POPOVER_KEYS.dateTime)

  // Keeps focus (and so the list) on the input while the list is clicked or scrolled.
  list.addEventListener('mousedown', (e) => e.preventDefault())
  input.addEventListener('focus', openList)
  input.addEventListener('click', openList)
  el.addEventListener('focusout', (e) => {
    const next = asHostElement(e.relatedTarget)
    if (isOpen() && !(next && el.contains(next))) closeList()
  })

  input.addEventListener('input', () => {
    syncInput()
    openList()
    nav.clear()
    syncActive()
    scrollToNearest()
  })

  input.addEventListener('keydown', (e) => {
    if (e.isComposing) return
    if (e.key === 'Escape') {
      if (!isOpen()) return
      e.preventDefault()
      e.stopPropagation()
      closeList()
      return
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      openList()
      if (!nav.activeRow) {
        // One before the slot in view, so the key lands on it.
        const all = rows()
        const back = e.key === 'ArrowDown' ? -1 : 1
        nav.set(all[(nearestRow() + back + all.length) % all.length], { scroll: false })
      }
    }
    if (nav.handleKeyDown(e)) {
      syncActive()
      return
    }
    if (e.key !== 'Enter') return
    e.preventDefault()
    e.stopPropagation()
    const time = typedTime()
    if (time) opts.onCommit(time)
    else if (input.value.trim()) input.setAttribute('aria-invalid', 'true')
    else if (shown) opts.onClear()
    else closeList()
  })

  clearBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    opts.onClear()
  })

  const show = (time: string | null) => {
    shown = time ?? ''
    input.value = shown
    closeList()
    syncInput()
  }
  input.setAttribute('aria-expanded', 'false')
  syncInput()

  return {
    el,
    show,
    pending: () => {
      const text = input.value.trim()
      if (text === shown) return undefined
      return text ? (typedTime() ?? undefined) : null
    },
  }
}
