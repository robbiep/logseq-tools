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
import {
  dateRangePatch,
  minutesOfTime,
  TIME_SLOT_MINUTES,
  type DateRangeEdit,
  type DateRangePatch,
  type DateSide,
} from '../model/dateRangeEdit'
import { createUiIcon } from './icons'
import { createPropertyActionButtons } from './propertyActions'
import { anchorPopover } from './popoverFollow'
import { stopEvents, stopTypingEvents, type AnchorRect } from './popoverPosition'
import { isTriggerPress } from './pickerToggle'
import { closePopover, hasOpenChildPopover, isPopoverOpen, POPOVER_KEYS, registerActivePopover } from './popoverManager'
import { createTimeField, type TimeField } from './timeField'

export type { DateSide } from '../model/dateRangeEdit'

export interface DatePickerOptions {
  currentRaw: string | null
  /** Graph `preferredDateFormat`; used both to parse typed/current values and to format the result. */
  dateFormat: string
  startOfWeek: number
  onSelect: (formattedLink: string) => void
  onClear: () => void
  onClose?: () => void
  /**
   * When given, the input row gets a right-arrow button that opens the
   * stored date's journal page (graph format; `shiftKey` → Right Sidebar) (F1.6). It is shown
   * only until the user types in the input.
   */
  onOpenDatePage?: (pageName: string, shiftKey: boolean) => void
}

/** One side of the range picker: its fixed selector label and stored value. */
export interface DateRangePickerSide {
  label: string
  currentRaw: string | null
}

/**
 * The dual-date picker (U-67): the single picker below, headed by two side selectors bridged by
 * `→` (`[data-latm-date-side]`, the active one `aria-pressed="true"`). Each selector always shows
 * its fixed label (U-85), muted (`latm-dp-side-empty`) while that side is unset; the active
 * side's date appears only in the input. Switching sides points the input, open button, time field,
 * grid, quick actions and the `×` clear button at that side. Picking a date closes the picker;
 * `×` clears the active side and keeps the picker open (U-52).
 *
 * Its dates take an optional time (T-21309): typed with the date (`tomorrow 2pm`) or set in the time
 * field (`ui/timeField.ts`), whose `×` makes the date all-day and keeps the picker open. A day from
 * the calendar or quick actions keeps the time. One edit may move both sides
 * (`model/dateRangeEdit.ts`).
 */
export interface DateRangePickerOptions extends Omit<DatePickerOptions, 'currentRaw' | 'onSelect' | 'onClear'> {
  first: DateRangePickerSide
  second: DateRangePickerSide
  initialSide: DateSide
  /**
   * Saves an edit. `patch` holds the new Block 1 values of every side it changes, computed from the
   * values shown; write them together, so one undo reverts them. Bulk callers ignore it and apply
   * `edits`, everything done since the picker opened, to each item with `dateRangePatch`.
   */
  onChange: (patch: DateRangePatch, edits: readonly DateRangeEdit[]) => void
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
  const raws: Record<DateSide, string | null> = {
    first: opts.first.currentRaw,
    second: opts.second.currentRaw,
  }
  const edits: DateRangeEdit[] = []
  return openPicker(
    doc,
    anchor,
    { ...opts, currentRaw: raws[opts.initialSide], onSelect: () => {}, onClear: () => {} },
    {
      first: opts.first,
      second: opts.second,
      initialSide: opts.initialSide,
      raws,
      apply: (edit) => {
        const patch = dateRangePatch(raws, [edit], opts.dateFormat)
        edits.push(edit)
        Object.assign(raws, patch)
        opts.onChange(patch, [...edits])
      },
    }
  )
}

interface RangeHeader {
  first: DateRangePickerSide
  second: DateRangePickerSide
  initialSide: DateSide
  /** Both sides' values, including the edits made while open. */
  raws: Readonly<Record<DateSide, string | null>>
  /** Saves `edit` and updates `raws`. Replaces the options' `onSelect` / `onClear`. */
  apply: (edit: DateRangeEdit) => void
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
    if (range) return parseEntityDateTime(raw, reference, opts.dateFormat)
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
  input.placeholder = range ? 'today, tomorrow 2pm, Dec 1 14:00...' : 'today, tomorrow, +3d, Dec 1...'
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

  const timeField: TimeField | null = range
    ? createTimeField(doc, { context: timeContext, onCommit: commitTime, onClear: clearTime })
    : null
  if (timeField) pop.appendChild(timeField.el)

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
    closePopover(POPOVER_KEYS.dateTime)
    stopFollowing()
    pop.remove()
    unregisterPopover()
    opts.onClose?.()
  }

  const commit = (value: EntityDateTime) => {
    close()
    if (range && activeSide) range.apply({ side: activeSide, type: 'set', value })
    else opts.onSelect(formatEntityDateLink(value, opts.dateFormat))
  }

  /** `value` with a time typed in the time field but not confirmed yet. */
  const withPendingTime = (value: EntityDateTime): EntityDateTime => {
    const time = timeField?.pending()
    return time === undefined ? value : entityDateOnDay(value.date, time ? { ...value, time } : null)
  }

  /** A picked day, at the time shown, if any. */
  const commitDate = (day: Date) => {
    if (range && activeSide && !inputEdited && timeField?.pending() === undefined) {
      close()
      range.apply({ side: activeSide, type: 'day', day })
      return
    }
    commit(withPendingTime(entityDateOnDay(day, parseTyped(input.value))))
  }

  /** The day a time alone applies to: the side's own, else the other side's, else today. */
  function dayForTime(): Date {
    if (stored) return stored.date
    const other = range && activeSide ? parseValue(range.raws[activeSide === 'first' ? 'second' : 'first']) : null
    return other?.date ?? today
  }

  function commitTime(time: string) {
    if (!range || !activeSide) return
    const typed = inputEdited ? parseTyped(input.value) : null
    if (typed) {
      commit(entityDateOnDay(typed.date, { ...typed, time }))
      return
    }
    const day = dayForTime()
    close()
    range.apply({ side: activeSide, type: 'time', time, fallbackDay: day })
  }

  /** Back to all-day; keeps the picker open. An unsaved date in the input stays unsaved. */
  function clearTime() {
    if (!range || !activeSide) return
    const typed = inputEdited ? parseTyped(input.value) : null
    if (typed) {
      input.value = formatLogseqDate(typed.date, opts.dateFormat)
      timeField?.show(null)
    } else if (stored?.hasTime) {
      range.apply({ side: activeSide, type: 'clearTime' })
      showStored(range.raws[activeSide])
    } else {
      timeField?.show(null)
    }
    input.focus()
  }

  function timeContext(): { startAt: number; durationFrom: number | null } {
    const day = parseTyped(input.value)?.date ?? dayForTime()
    const start = range && activeSide === 'second' ? parseValue(range.raws.first) : null
    const from = start && isSameDay(start.date, day) ? minutesOfTime(start.time) : null
    if (from !== null) return { startAt: from + 60, durationFrom: from }
    if (!isSameDay(day, today)) return { startAt: 9 * 60, durationFrom: null }
    // The next slot from now.
    const now = new Date()
    const slot = Math.floor((now.getHours() * 60 + now.getMinutes()) / TIME_SLOT_MINUTES) + 1
    return { startAt: slot * TIME_SLOT_MINUTES, durationFrom: null }
  }

  /** The journal page is the date alone, without the time. */
  const updateOpenBtn = (parsed: EntityDateTime | null, rawText: string) => {
    openPage =
      !inputEdited && rawText.trim() && parsed ? formatLogseqDate(parsed.date, opts.dateFormat) : null
    if (openBtn) openBtn.hidden = !openPage
  }

  function saveClear() {
    if (range && activeSide) range.apply({ side: activeSide, type: 'clear' })
    else opts.onClear()
  }

  function clearDate() {
    saveClear()
    if (activeSide) markSideEmpty(sideButtons.get(activeSide)!, true)
    showStored(null, { keepMonth: true })
    input.focus()
  }

  /** Points every control at the stored value `raw`, dropping what was typed. */
  function showStored(raw: string | null, view: { keepMonth?: boolean } = {}) {
    currentRaw = raw
    syncClearBtn()
    stored = parseValue(raw)
    selectedDate = stored?.date ?? null
    if (!view.keepMonth) {
      const shown = selectedDate || today
      viewYear = shown.getFullYear()
      viewMonth = shown.getMonth()
    }
    inputEdited = false
    input.value = unwrapEntityDate(raw)
    timeField?.show(stored?.time ?? null)
    updateOpenBtn(stored, input.value)
    renderGrid()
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
      timeField?.show(parsed.time ?? null)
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
        saveClear()
        return
      }
      const parsed = parseTyped(raw)
      if (parsed) commit(withPendingTime(parsed))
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

  /** Range mode: points the input, open button, time field, grid, quick actions and `×` at `side`. */
  function switchSide(side: DateSide) {
    if (!range) return
    markActiveSide(side)
    showStored(range.raws[side])
    input.focus()
    input.select()
  }

  if (range) markActiveSide(range.initialSide)
  showStored(currentRaw)

  const onOutside = (e: MouseEvent) => {
    if (pop.contains(e.target as Node)) return
    if (isTriggerPress(POPOVER_KEYS.date, e)) return
    close()
  }
  const onDocKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      // The time list closes first.
      if (hasOpenChildPopover(POPOVER_KEYS.date)) {
        closePopover(POPOVER_KEYS.dateTime)
        return
      }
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
