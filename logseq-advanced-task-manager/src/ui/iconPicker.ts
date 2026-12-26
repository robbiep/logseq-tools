import type { StatusIconId, StatusIconMeta } from '../model/types'
import { STATUS_COLOR_PALETTE, STATUS_ICON_CATALOG } from '../model/workflows'
import { createStatusIcon, createUiIcon } from './icons'
import { anchorPopover } from './popoverFollow'
import { stopEvents, type AnchorRect } from './popoverPosition'
import { closePopover, POPOVER_KEYS, registerActivePopover } from './popoverManager'

export interface IconPickerOptions {
  currentIcon: StatusIconId
  currentColor: string
  onChange: (next: { icon: StatusIconId; color: string }) => void
}

export function closeActiveIconPicker(): void {
  closePopover(POPOVER_KEYS.icon)
}

export function openIconPicker(
  doc: Document,
  anchor: AnchorRect,
  opts: IconPickerOptions
): () => void {
  closeActiveIconPicker()

  let selectedIcon: StatusIconId = opts.currentIcon
  let selectedColor: string = opts.currentColor || '#3b82f6'

  const pop = doc.createElement('div')
  pop.className = 'latm-popover latm-icon-picker-popover forbid-edit'
  pop.setAttribute('data-latm-mount', 'icon-picker')
  pop.setAttribute('role', 'dialog')
  pop.setAttribute('aria-label', 'Choose status icon and color')
  stopEvents(pop, ['mousedown', 'mouseup', 'click'])

  // Search header: a padded row holding one bordered field box (search icon +
  // borderless input). The popover is appended to the host document, so the
  // input uses its own `.latm-icon-picker-search-input` reset (not
  // `.latm-popover-search`) to override Logseq's global text-input styles;
  // the focus ring is drawn on the field box via `:focus-within`.
  const searchWrap = doc.createElement('div')
  searchWrap.className = 'latm-icon-picker-search-wrap'
  const searchField = doc.createElement('label')
  searchField.className = 'latm-icon-picker-search'
  searchField.appendChild(createUiIcon(doc, 'search', 12))
  const searchInput = doc.createElement('input')
  searchInput.type = 'text'
  searchInput.className = 'latm-icon-picker-search-input forbid-edit'
  searchInput.placeholder = 'Search icons...'
  searchInput.setAttribute('aria-label', 'Search icons')
  searchInput.autocomplete = 'off'
  searchInput.spellcheck = false
  stopEvents(searchInput, ['keydown', 'keyup', 'input'])
  searchField.appendChild(searchInput)
  searchWrap.appendChild(searchField)
  pop.appendChild(searchWrap)

  // Color swatches bar
  const colorBar = doc.createElement('div')
  colorBar.className = 'latm-icon-picker-colors'

  const swatchBtns: HTMLButtonElement[] = []
  const customColorInput = doc.createElement('input')
  customColorInput.type = 'color'
  customColorInput.className = 'latm-icon-picker-custom-color forbid-edit'
  customColorInput.title = 'Custom color'
  customColorInput.value = selectedColor.startsWith('#') ? selectedColor : '#3b82f6'

  const updateSwatchSelection = () => {
    swatchBtns.forEach((btn) => {
      const sw = btn.dataset.swatchColor ?? ''
      btn.classList.toggle(
        'latm-color-swatch-active',
        sw.toLowerCase() === selectedColor.toLowerCase()
      )
    })
    if (selectedColor.startsWith('#') && selectedColor.length === 7) {
      customColorInput.value = selectedColor
    }
  }

  for (const hex of STATUS_COLOR_PALETTE) {
    const sw = doc.createElement('button')
    sw.type = 'button'
    sw.className = 'latm-color-swatch forbid-edit'
    sw.dataset.swatchColor = hex
    sw.title = hex
    sw.setAttribute('aria-label', `Color ${hex}`)
    sw.style.backgroundColor = hex
    sw.addEventListener('mousedown', (e) => {
      e.preventDefault()
      e.stopPropagation()
    })
    sw.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      selectedColor = hex
      updateSwatchSelection()
      renderGrid()
      opts.onChange({ icon: selectedIcon, color: selectedColor })
    })
    swatchBtns.push(sw)
    colorBar.appendChild(sw)
  }

  customColorInput.addEventListener('input', () => {
    selectedColor = customColorInput.value
    updateSwatchSelection()
    renderGrid()
    opts.onChange({ icon: selectedIcon, color: selectedColor })
  })
  colorBar.appendChild(customColorInput)
  pop.appendChild(colorBar)

  // Scrollable visual icon grid
  const gridBody = doc.createElement('div')
  gridBody.className = 'latm-icon-picker-body'
  pop.appendChild(gridBody)

  let closed = false
  let attachTimer: ReturnType<typeof setTimeout> | null = null

  const onOutside = (e: MouseEvent) => {
    if (!pop.contains(e.target as Node)) close()
  }
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      close()
    }
  }

  let unregisterPopover = (): void => {}
  let stopFollowing = (): void => {}
  const close = () => {
    if (closed) return
    closed = true
    if (attachTimer !== null) {
      clearTimeout(attachTimer)
      attachTimer = null
    }
    doc.removeEventListener('mousedown', onOutside, true)
    doc.removeEventListener('keydown', onKeyDown, true)
    stopFollowing()
    pop.remove()
    unregisterPopover()
  }

  const renderGrid = () => {
    gridBody.textContent = ''
    const q = searchInput.value.trim().toLowerCase()
    const filtered = q
      ? STATUS_ICON_CATALOG.filter(
          (meta) =>
            meta.label.toLowerCase().includes(q) ||
            meta.id.toLowerCase().includes(q) ||
            meta.keywords.some((kw) => kw.includes(q))
        )
      : STATUS_ICON_CATALOG

    if (filtered.length === 0) {
      const empty = doc.createElement('div')
      empty.className = 'latm-icon-picker-empty'
      empty.textContent = 'No matching icons'
      gridBody.appendChild(empty)
      return
    }

    const sections = new Map<StatusIconMeta['section'], StatusIconMeta[]>()
    for (const meta of filtered) {
      const list = sections.get(meta.section) ?? []
      list.push(meta)
      sections.set(meta.section, list)
    }

    for (const [secName, items] of sections.entries()) {
      const secTitle = doc.createElement('div')
      secTitle.className = 'latm-popover-section-label'
      secTitle.textContent = secName
      gridBody.appendChild(secTitle)

      const grid = doc.createElement('div')
      grid.className = 'latm-icon-picker-grid'

      for (const meta of items) {
        const isSelected = meta.id === selectedIcon
        const btn = doc.createElement('button')
        btn.type = 'button'
        btn.className = `latm-icon-picker-cell forbid-edit ${isSelected ? 'latm-icon-picker-cell-active' : ''}`
        btn.title = meta.label
        btn.setAttribute('aria-label', meta.label)
        btn.setAttribute('data-latm-icon-opt', meta.id)
        btn.appendChild(createStatusIcon(doc, meta.id, selectedColor, 16))
        btn.addEventListener('mousedown', (e) => {
          e.preventDefault()
          e.stopPropagation()
        })
        btn.addEventListener('click', (e) => {
          e.preventDefault()
          e.stopPropagation()
          selectedIcon = meta.id
          opts.onChange({ icon: selectedIcon, color: selectedColor })
          close()
        })
        grid.appendChild(btn)
      }

      gridBody.appendChild(grid)
    }
  }

  searchInput.addEventListener('input', renderGrid)
  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      close()
    }
  })

  updateSwatchSelection()
  renderGrid()

  pop.style.visibility = 'hidden'
  pop.style.left = '0px'
  pop.style.top = '0px'
  doc.body.appendChild(pop)
  stopFollowing = anchorPopover(doc, pop, anchor, { key: POPOVER_KEYS.icon }).destroy
  pop.style.visibility = 'visible'

  unregisterPopover = registerActivePopover(POPOVER_KEYS.icon, close, { doc })
  doc.addEventListener('keydown', onKeyDown, true)
  attachTimer = setTimeout(() => {
    attachTimer = null
    if (!closed) {
      doc.addEventListener('mousedown', onOutside, true)
      try {
        searchInput.focus({ preventScroll: true })
      } catch {
        // Ignore cross-realm focus errors
      }
    }
  }, 0)

  return close
}
