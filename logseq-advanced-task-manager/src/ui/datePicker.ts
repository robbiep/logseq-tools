import {
  entityDateOnDay,
  formatEntityDateLink,
  formatLogseqDate,
  getMonthCalendarGrid,
  getMonthTitle,
  getWeekdayShortHeaders,
  isSameDay,
  parseEntityDateTime,
  parsePlaintextDate,
  parseTimeOfDay,
  unwrapEntityDate,
  type EntityDateTime,
} from '../model/dates'
import { createUiIcon } from './icons'
import { createPropertyActionButtons } from './propertyActions'
import { anchorPopover } from './popoverFollow'
import { stopEvents, stopTypingEvents, type AnchorRect } from './popoverPosition'
import { isTriggerPress } from './pickerToggle'
import { closePopover, isPopoverOpen, POPOVER_KEYS, registerActivePopover } from './popoverManager'

export interface DatePickerOptions {
  currentRaw: string | null
  /** Graph `preferredDateFormat`; used both to parse typed/current values and to format the result. */
  dateFormat: string
  startOfWeek: number
  /**
   * Accept a time with the date (`tomorrow 2pm`, `Dec 28 14:30`) and report it after the link
   * (`[[<date>]] HH:mm`). Set for the built-in dates (always by `openDateRangePicker`); custom `date`
   * properties are date-only. Until T-21309 adds a time control, typing is how a time is set or
   * removed: a calendar day or quick action keeps the time the input shows.
   */
  allowTime?: boolean
  onSelect: (formattedLink: string) => void
  /**
   * When given, a day picked from the calendar or quick actions while the input is untouched is
   * reported here instead of to `onSelect`. For bulk edits: the time shown is then only the first
   * item's, so the caller moves each item to `day` at its own time (`dateMovedToDay`).
   */
  onSelectDay?: (day: Date) => void
  onClear: () => void
  onClose?: () => void
  /**
   * When given, the input row gets a right-arrow button that opens the
   * stored date's journal page (graph format; `shiftKey` → Right Sidebar) (F1.6). It is shown
   * only until the user types in the input.
   */
  onOpenDatePage?: (pageName: string, shiftKey: boolean) => void
}

/**
 * The two sides of a built-in date range (U-67): `first` is `Scheduled` (Tasks) / `Start`
 * (Projects), `second` the delivery date, `Due` / `Target`.
 */
export type DateSide = 'first' | 'second'

/** One side of the range picker: its fixed selector label and stored value. */
export interface DateRangePickerSide {
  label: string
  currentRaw: string | null
}

/**
 * The dual-date picker (U-67): the single picker below, headed by two side selectors bridged by
 * `→` (`[data-latm-date-side]`, the active one `aria-pressed="true"`). Each selector always shows
 * its fixed label (U-85), muted (`latm-dp-side-empty`) while that side is unset; the active
 * side's date appears only in the input. Switching sides points the input, open button,
 * grid, quick actions and the `×` clear button at that side. Picking a date closes the picker;
 * `×` clears the active side and keeps the picker open (U-52). Both report the side.
 */
export interface DateRangePickerOptions
  extends Omit<DatePickerOptions, 'currentRaw' | 'allowTime' | 'onSelect' | 'onSelectDay' | 'onClear'> {
  first: DateRangePickerSide
  second: DateRangePickerSide
  initialSide: DateSide
  onSelect: (side: DateSide, formattedLink: string) => void
  onSelectDay?: (side: DateSide, day: Date) => void
  onClear: (side: DateSide) => void
}

export function hasActiveDatePicker(): boolean {
  return isPopoverOpen(POPOVER_KEYS.date)
}

export function closeActiveDatePicker(): void {
  closePopover(POPOVER_KEYS.date)
}

export function openDatePicker(
  doc: Document,
  anchor: AnchorRect,
  opts: DatePickerOptions
): () => void {
  return openPicker(doc, anchor, opts, null)
}

/** Opens the dual-date picker (U-67) on `opts.initialSide`. */
export function openDateRangePicker(
  doc: Document,
  anchor: AnchorRect,
  opts: DateRangePickerOptions
): () => void {
  let side = opts.initialSide
  // Tracks clears made while open, so switching back to a cleared side shows it empty.
  const raws: Record<DateSide, string | null> = {
    first: opts.first.currentRaw,
    second: opts.second.currentRaw,
  }
  const { onSelectDay } = opts
  const cleared = new Set<DateSide>()
  return openPicker(
    doc,
    anchor,
    {
      ...opts,
      allowTime: true,
      currentRaw: opts[side].currentRaw,
      onSelect: (link) => opts.onSelect(side, link),
      onSelectDay: onSelectDay
        ? (day) => {
            // A side cleared here has no times left to keep, even if that write is still running.
            if (cleared.has(side)) opts.onSelect(side, formatEntityDateLink(entityDateOnDay(day, null), opts.dateFormat))
            else onSelectDay(side, day)
          }
        : undefined,
      onClear: () => {
        cleared.add(side)
        raws[side] = null
        opts.onClear(side)
      },
    },
    {
      first: opts.first,
      second: opts.second,
      initialSide: side,
      onSwitch: (next) => {
        side = next
        return raws[next]
      },
    }
  )
}

interface RangeHeader {
  first: DateRangePickerSide
  second: DateRangePickerSide
  initialSide: DateSide
  /** Makes `side` active; returns its stored value. */
  onSwitch: (side: DateSide) => string | null
}

function openPicker(
  doc: Document,
  anchor: AnchorRect,
  opts: DatePickerOptions,
  range: RangeHeader | null
): () => void {
  closeActiveDatePicker()

  const today = new Date()
  let currentRaw = opts.currentRaw
  const parseValue = (raw: string | null, reference = today): EntityDateTime | null => {
    if (opts.allowTime) return parseEntityDateTime(raw, reference, opts.dateFormat)
    const date = parsePlaintextDate(raw, reference, opts.dateFormat)
    return date && { date, hasTime: false }
  }
  /** The stored value; a time typed alone (`14:00`) applies to its day, else to today. */
  let stored = parseValue(currentRaw)
  const parseTyped = (raw: string) =>
    parseValue(raw, stored && parseTimeOfDay(raw) ? stored.date : today)
  let selectedDate: Date | null = stored?.date ?? null
  const initialView = selectedDate || today
  let viewYear = initialView.getFullYear()
  let viewMonth = initialView.getMonth()

  const pop = doc.createElement('div')
  pop.className = 'latm-popover latm-date-popover forbid-edit'
  pop.setAttribute('data-latm-mount', 'date-popover')
  pop.setAttribute('role', 'dialog')
  pop.setAttribute('aria-label', 'Date picker')

  stopEvents(pop, ['mousedown', 'mouseup', 'click'])
  stopTypingEvents(pop)

  // U-67: side selectors (range mode only); wired to `switchSide` below.
  const sideButtons = new Map<DateSide, HTMLButtonElement>()
  if (range) {
    pop.classList.add('latm-date-range-popover')
    const sidesEl = doc.createElement('div')
    sidesEl.className = 'latm-dp-sides'
    for (const side of ['first', 'second'] as const) {
      const btn = doc.createElement('button')
      btn.type = 'button'
      btn.className = 'latm-dp-side-btn forbid-edit'
      btn.setAttribute('data-latm-date-side', side)
      btn.title = range[side].label
      const txt = doc.createElement('span')
      txt.className = 'latm-truncate'
      txt.textContent = range[side].label
      btn.append(createUiIcon(doc, 'calendar', 12), txt)
      markSideEmpty(btn, !range[side].currentRaw)
      btn.addEventListener('click', (e) => {
        e.preventDefault()
        e.stopPropagation()
        switchSide(side)
      })
      sideButtons.set(side, btn)
    }
    const arrow = doc.createElement('span')
    arrow.className = 'latm-dp-sides-arrow'
    arrow.setAttribute('aria-hidden', 'true')
    arrow.textContent = '→'
    sidesEl.append(sideButtons.get('first')!, arrow, sideButtons.get('second')!)
    pop.appendChild(sidesEl)
  }
  /** U-85: the label never changes; only the muted unset styling follows the stored value. */
  function markSideEmpty(btn: HTMLButtonElement, empty: boolean) {
    btn.classList.toggle('latm-dp-side-empty', empty)
  }
  let activeSide: DateSide | null = range ? range.initialSide : null
  const markActiveSide = (active: DateSide) => {
    activeSide = active
    for (const [side, btn] of sideButtons) {
      btn.classList.toggle('latm-dp-side-active', side === active)
      btn.setAttribute('aria-pressed', String(side === active))
    }
  }

  const inputWrap = doc.createElement('div')
  inputWrap.className = 'latm-dp-input-wrap'

  const input = doc.createElement('input')
  input.type = 'text'
  input.className = 'latm-dp-input forbid-edit'
  input.placeholder = opts.allowTime ? 'today, tomorrow 2pm, Dec 1 14:00...' : 'today, tomorrow, +3d, Dec 1...'
  input.value = unwrapEntityDate(currentRaw)

  /**
   * U-52: `×` clears the stored date (active side in range mode) without closing the picker.
   * U-78: same close-icon remove button as the option picker's Selected rows
   * (`latm-labels-remove-btn`, see `openOptionPicker`), placed after the `→` (`[input] [→] [×]`);
   * shown only while a date is stored, regardless of what is typed in the input (see `syncClearBtn`).
   */
  const clearBtn = doc.createElement('button')
  clearBtn.type = 'button'
  clearBtn.className = 'latm-prop-action-btn latm-labels-remove-btn forbid-edit'
  clearBtn.setAttribute('data-latm-date-clear', '')
  clearBtn.appendChild(createUiIcon(doc, 'close', 12))
  const syncClearBtn = () => {
    clearBtn.hidden = !currentRaw
    const label = currentRaw ? `Remove ${unwrapEntityDate(currentRaw)}` : 'Remove date'
    clearBtn.setAttribute('aria-label', label)
    clearBtn.title = label
  }
  syncClearBtn()
  clearBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    clearDate()
  })
  /**
   * Arrow to the stored date's journal page: shown only while the input still holds the stored
   * value untouched (and it parses); hidden for good once the user types a new date.
   */
  let openPage: string | null = null
  let inputEdited = false
  const onOpenDatePage = opts.onOpenDatePage
  const openBtn = onOpenDatePage
    ? createPropertyActionButtons(
        doc,
        {
          onOpen: (shiftKey) => {
            if (openPage) onOpenDatePage(openPage, shiftKey)
          },
          openTitle: 'Open journal page (Shift+Click for right sidebar)',
        },
        () => close()
      )
    : null
  inputWrap.appendChild(input)
  if (openBtn) inputWrap.appendChild(openBtn)
  inputWrap.appendChild(clearBtn)
  pop.appendChild(inputWrap)

  const headerEl = doc.createElement('div')
  headerEl.className = 'latm-dp-cal-header'

  const prevBtn = doc.createElement('button')
  prevBtn.type = 'button'
  prevBtn.className = 'latm-dp-nav-btn forbid-edit'
  prevBtn.setAttribute('aria-label', 'Previous month')
  prevBtn.appendChild(createUiIcon(doc, 'chevronLeft', 14))

  const monthTitle = doc.createElement('span')
  monthTitle.className = 'latm-dp-month-title'

  const nextBtn = doc.createElement('button')
  nextBtn.type = 'button'
  nextBtn.className = 'latm-dp-nav-btn forbid-edit'
  nextBtn.setAttribute('aria-label', 'Next month')
  nextBtn.appendChild(createUiIcon(doc, 'chevronRight', 14))

  headerEl.append(prevBtn, monthTitle, nextBtn)

  const weekdaysEl = doc.createElement('div')
  weekdaysEl.className = 'latm-dp-weekdays'
  for (const wd of getWeekdayShortHeaders(opts.startOfWeek)) {
    const cell = doc.createElement('span')
    cell.className = 'latm-dp-weekday'
    cell.textContent = wd
    weekdaysEl.appendChild(cell)
  }

  const gridEl = doc.createElement('div')
  gridEl.className = 'latm-dp-grid'

  pop.append(headerEl, weekdaysEl, gridEl)

  let closed = false
  let unregisterPopover = (): void => {}
  let stopFollowing = (): void => {}
  const close = () => {
    if (closed) return
    closed = true
    doc.removeEventListener('mousedown', onOutside, true)
    doc.removeEventListener('keydown', onDocKey, true)
    stopFollowing()
    pop.remove()
    unregisterPopover()
    opts.onClose?.()
  }

  const commit = (value: EntityDateTime) => {
    close()
    opts.onSelect(formatEntityDateLink(value, opts.dateFormat))
  }

  /** A picked day, at the time the input shows, if any. */
  const commitDate = (day: Date) => {
    if (opts.onSelectDay && !inputEdited) {
      close()
      opts.onSelectDay(day)
      return
    }
    commit(entityDateOnDay(day, parseTyped(input.value)))
  }

  /** The journal page is the date alone, without the time. */
  const updateOpenBtn = (parsed: EntityDateTime | null, rawText: string) => {
    openPage =
      !inputEdited && rawText.trim() && parsed ? formatLogseqDate(parsed.date, opts.dateFormat) : null
    if (openBtn) openBtn.hidden = !openPage
  }

  function clearDate() {
    opts.onClear()
    currentRaw = null
    syncClearBtn()
    stored = null
    selectedDate = null
    inputEdited = false
    input.value = ''
    updateOpenBtn(null, '')
    if (activeSide) markSideEmpty(sideButtons.get(activeSide)!, true)
    renderGrid()
    input.focus()
  }

  const renderGrid = () => {
    monthTitle.textContent = getMonthTitle(viewYear, viewMonth)
    gridEl.textContent = ''
    for (const item of getMonthCalendarGrid(viewYear, viewMonth, opts.startOfWeek)) {
      const btn = doc.createElement('button')
      btn.type = 'button'
      btn.className = 'latm-dp-day forbid-edit'
      btn.textContent = String(item.date.getDate())
      if (!item.inCurrentMonth) btn.classList.add('latm-dp-outside')
      if (isSameDay(item.date, today)) btn.classList.add('latm-dp-today')
      if (isSameDay(item.date, selectedDate)) btn.classList.add('latm-dp-selected')
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault()
        e.stopPropagation()
      })
      btn.addEventListener('click', (e) => {
        e.preventDefault()
        e.stopPropagation()
        commitDate(item.date)
      })
      gridEl.appendChild(btn)
    }
  }

  prevBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    viewMonth--
    if (viewMonth < 0) {
      viewMonth = 11
      viewYear--
    }
    renderGrid()
  })

  nextBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    viewMonth++
    if (viewMonth > 11) {
      viewMonth = 0
      viewYear++
    }
    renderGrid()
  })

  input.addEventListener('input', () => {
    inputEdited = true
    const parsed = parseTyped(input.value)
    updateOpenBtn(parsed, input.value)
    if (parsed) {
      selectedDate = parsed.date
      viewYear = parsed.date.getFullYear()
      viewMonth = parsed.date.getMonth()
      renderGrid()
    }
  })

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      e.stopPropagation()
      const raw = input.value.trim()
      if (!raw) {
        close()
        opts.onClear()
        return
      }
      const parsed = parseTyped(raw)
      if (parsed) commit(parsed)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      close()
    }
  })

  const footer = doc.createElement('div')
  footer.className = 'latm-dp-footer'

  const makeQuick = (label: string, onClick: () => void) => {
    const b = doc.createElement('button')
    b.type = 'button'
    b.className = 'latm-dp-quick-btn forbid-edit'
    b.textContent = label
    b.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      onClick()
    })
    return b
  }

  footer.append(
    makeQuick('Today', () => commitDate(today)),
    makeQuick('Tomorrow', () =>
      commitDate(new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1))
    ),
    makeQuick('+1w', () =>
      commitDate(new Date(today.getFullYear(), today.getMonth(), today.getDate() + 7))
    )
  )
  pop.appendChild(footer)

  /** Range mode: points the input, open button, grid, quick actions and `×` at `side`. */
  function switchSide(side: DateSide) {
    if (!range) return
    currentRaw = range.onSwitch(side)
    syncClearBtn()
    stored = parseValue(currentRaw)
    selectedDate = stored?.date ?? null
    const view = selectedDate || today
    viewYear = view.getFullYear()
    viewMonth = view.getMonth()
    inputEdited = false
    input.value = unwrapEntityDate(currentRaw)
    markActiveSide(side)
    updateOpenBtn(stored, input.value)
    renderGrid()
    input.focus()
    input.select()
  }

  if (range) markActiveSide(range.initialSide)
  updateOpenBtn(stored, input.value)
  renderGrid()

  const onOutside = (e: MouseEvent) => {
    if (pop.contains(e.target as Node)) return
    if (isTriggerPress(POPOVER_KEYS.date, e)) return
    close()
  }
  const onDocKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      close()
    }
  }

  pop.style.visibility = 'hidden'
  pop.style.left = '0px'
  pop.style.top = '0px'
  doc.body.appendChild(pop)
  stopFollowing = anchorPopover(doc, pop, anchor, { key: POPOVER_KEYS.date }).destroy
  pop.style.visibility = 'visible'

  unregisterPopover = registerActivePopover(POPOVER_KEYS.date, close, { doc, anchor: anchor.el })
  setTimeout(() => {
    if (!closed) {
      doc.addEventListener('mousedown', onOutside, true)
      doc.addEventListener('keydown', onDocKey, true)
      input.focus()
      input.select()
    }
  }, 0)

  return close
}
