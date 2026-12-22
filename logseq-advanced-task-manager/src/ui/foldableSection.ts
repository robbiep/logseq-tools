export interface FoldableSection {
  /** The section's root; append its content to `column`. */
  card: HTMLElement
  column: HTMLElement
  header: HTMLElement
  setCollapsed: (collapsed: boolean) => void
  setCount: (count: number) => void
}

/**
 * The frame of a section shown among Logseq's own Linked References (Comments, Status Change
 * History): a header with the rotating fold arrow, title and count badge. It only draws
 * `collapsed`; the caller shows and hides the content. A click, `Enter` or `Space` on the header
 * toggles it.
 *
 * Mirrors Logseq's own Linked References DOM (`.references > .content.pt-6 > .flex.flex-col >
 * .content > .foldable-title > a.block-control > .rotating-arrow` + `h2.font-medium`), so the
 * section inherits host typography, spacing and the arrow. The inner `.content` block matters:
 * Logseq styles `.foldable-title { margin: 0 auto }`, which centers it in a bare flex column.
 */
export function createFoldableSection(
  doc: Document,
  opts: {
    title: string
    /** Prefix of the `-card`, `-header` and `-count` classes. */
    classPrefix: string
    count: number
    collapsed: boolean
    onToggle: () => void
  }
): FoldableSection {
  const card = doc.createElement('div')
  card.className = `${opts.classPrefix}-card content pt-6`
  const column = doc.createElement('div')
  column.className = 'flex flex-col'

  const header = doc.createElement('div')
  header.className = `${opts.classPrefix}-header flex-1 flex-row foldable-title cursor`
  header.setAttribute('role', 'button')
  header.tabIndex = 0
  const headerRow = doc.createElement('div')
  headerRow.className = 'flex flex-row items-center'

  const control = doc.createElement('a')
  control.className = 'block-control opacity-50 hover:opacity-100 mr-2'
  control.style.width = '14px'
  control.style.height = '16px'
  control.style.marginLeft = '-30px'
  const controlShow = doc.createElement('span')
  controlShow.className = 'control-show cursor-pointer'
  const arrow = doc.createElement('span')
  const svgNs = 'http://www.w3.org/2000/svg'
  const svg = doc.createElementNS(svgNs, 'svg')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('version', '1.1')
  svg.setAttribute('viewBox', '0 0 192 512')
  svg.setAttribute('fill', 'currentColor')
  svg.setAttribute('display', 'inline-block')
  svg.setAttribute('class', 'h-4 w-4')
  svg.setAttribute('style', 'margin-left: 2px;')
  const path = doc.createElementNS(svgNs, 'path')
  path.setAttribute(
    'd',
    'M0 384.662V127.338c0-17.818 21.543-26.741 34.142-14.142l128.662 128.662c7.81 7.81 7.81 20.474 0 28.284L34.142 398.804C21.543 411.404 0 402.48 0 384.662z'
  )
  path.setAttribute('fill-rule', 'evenodd')
  svg.appendChild(path)
  arrow.appendChild(svg)
  controlShow.appendChild(arrow)
  control.appendChild(controlShow)
  headerRow.appendChild(control)

  const titleWrap = doc.createElement('div')
  titleWrap.className = 'flex flex-row flex-1 justify-between items-center'
  const title = doc.createElement('h2')
  title.className = 'font-medium'
  title.textContent = opts.title
  const count = doc.createElement('span')
  count.className = `latm-progress-pill ${opts.classPrefix}-count latm-tabular-nums`
  title.appendChild(count)
  titleWrap.appendChild(title)
  headerRow.appendChild(titleWrap)
  header.appendChild(headerRow)

  header.addEventListener('mousedown', (e) => {
    e.preventDefault()
    e.stopPropagation()
  })
  header.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    opts.onToggle()
  })
  header.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return
    e.preventDefault()
    // Logseq would also act on it (e.g. open a selected block).
    e.stopPropagation()
    opts.onToggle()
  })
  const headerWrap = doc.createElement('div')
  headerWrap.className = 'content'
  headerWrap.appendChild(header)
  column.appendChild(headerWrap)
  card.appendChild(column)

  const setCollapsed = (collapsed: boolean) => {
    header.setAttribute('aria-expanded', String(!collapsed))
    arrow.className = `rotating-arrow ${collapsed ? 'collapsed' : 'not-collapsed'}`
  }
  const setCount = (next: number) => {
    const text = String(next)
    if (count.textContent !== text) count.textContent = text
  }
  setCollapsed(opts.collapsed)
  setCount(opts.count)
  return { card, column, header, setCollapsed, setCount }
}
