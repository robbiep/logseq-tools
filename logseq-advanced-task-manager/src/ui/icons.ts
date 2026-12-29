import type { Priority, StatusCategory, StatusIconId } from '../model/types'
import { defaultIconForCategory, isStatusIconId } from '../model/workflows'

const SVG_NS = 'http://www.w3.org/2000/svg'

function makeSvg(doc: Document, size: number, viewBox = '0 0 16 16'): SVGSVGElement {
  const svg = doc.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('width', String(size))
  svg.setAttribute('height', String(size))
  svg.setAttribute('viewBox', viewBox)
  svg.setAttribute('fill', 'none')
  svg.setAttribute('aria-hidden', 'true')
  svg.style.display = 'inline-block'
  svg.style.flexShrink = '0'
  return svg
}

function addPath(
  doc: Document,
  svg: SVGSVGElement,
  d: string,
  attrs: Record<string, string> = {}
): void {
  const p = doc.createElementNS(SVG_NS, 'path')
  p.setAttribute('d', d)
  for (const [k, v] of Object.entries(attrs)) p.setAttribute(k, v)
  svg.appendChild(p)
}

function addCircle(
  doc: Document,
  svg: SVGSVGElement,
  cx: number,
  cy: number,
  r: number,
  attrs: Record<string, string> = {}
): void {
  const c = doc.createElementNS(SVG_NS, 'circle')
  c.setAttribute('cx', String(cx))
  c.setAttribute('cy', String(cy))
  c.setAttribute('r', String(r))
  for (const [k, v] of Object.entries(attrs)) c.setAttribute(k, v)
  svg.appendChild(c)
}

export function createStatusIcon(
  doc: Document,
  iconOrCategory: StatusIconId | StatusCategory,
  color: string,
  size = 14
): SVGSVGElement {
  const iconId: StatusIconId = isStatusIconId(iconOrCategory)
    ? iconOrCategory
    : defaultIconForCategory(iconOrCategory)
  const svg = makeSvg(doc, size)
  svg.setAttribute('data-latm-icon', iconId)
  const stroke = color || '#94a3b8'
  const line = {
    stroke,
    'stroke-width': '1.55',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
  }

  switch (iconId) {
    case 'circle-dashed':
      addCircle(doc, svg, 8, 8, 5.5, {
        stroke,
        'stroke-width': '1.6',
        'stroke-dasharray': '2.2 2.2',
      })
      break

    case 'circle':
      addCircle(doc, svg, 8, 8, 5.5, {
        stroke,
        'stroke-width': '1.6',
      })
      break

    case 'circle-dot':
      addCircle(doc, svg, 8, 8, 5.5, { stroke, 'stroke-width': '1.6' })
      addCircle(doc, svg, 8, 8, 2.1, { fill: stroke })
      break

    case 'circle-half':
      addCircle(doc, svg, 8, 8, 5.5, { stroke, 'stroke-width': '1.6' })
      addPath(doc, svg, 'M8 2.5A5.5 5.5 0 0 1 13.5 8H8V2.5Z', { fill: stroke })
      break

    case 'circle-three-quarters':
      addCircle(doc, svg, 8, 8, 5.5, { stroke, 'stroke-width': '1.6' })
      addPath(doc, svg, 'M8 2.5A5.5 5.5 0 1 1 2.5 8H8V2.5Z', { fill: stroke })
      break

    case 'pause-circle':
      addCircle(doc, svg, 8, 8, 5.5, { stroke, 'stroke-width': '1.6' })
      addPath(doc, svg, 'M6.5 5.5V10.5M9.5 5.5V10.5', {
        stroke,
        'stroke-width': '1.6',
        'stroke-linecap': 'round',
      })
      break

    case 'check-circle':
      addCircle(doc, svg, 8, 8, 6, { fill: stroke })
      addPath(doc, svg, 'M5.2 8.2L7.1 10.1L11 6.1', {
        stroke: '#ffffff',
        'stroke-width': '1.7',
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
      })
      break

    case 'check-circle-outline':
      addCircle(doc, svg, 8, 8, 5.5, { stroke, 'stroke-width': '1.6' })
      addPath(doc, svg, 'M5.4 8.2L7.2 10L10.8 6.2', line)
      break

    case 'x-circle':
      addCircle(doc, svg, 8, 8, 5.5, { stroke, 'stroke-width': '1.6' })
      addPath(doc, svg, 'M5.8 5.8L10.2 10.2M10.2 5.8L5.8 10.2', {
        stroke,
        'stroke-width': '1.5',
        'stroke-linecap': 'round',
      })
      break

    case 'minus-circle':
      addCircle(doc, svg, 8, 8, 5.5, { stroke, 'stroke-width': '1.6' })
      addPath(doc, svg, 'M5.3 8H10.7', line)
      break

    case 'clock':
      addCircle(doc, svg, 8, 8, 5.5, { stroke, 'stroke-width': '1.55' })
      addPath(doc, svg, 'M8 4.8V8L10.3 9.5', line)
      break

    case 'hourglass':
      addPath(
        doc,
        svg,
        'M4.5 2.5H11.5M4.5 13.5H11.5M5.3 2.5C5.3 5.2 8 6.5 8 8C8 9.5 5.3 10.8 5.3 13.5M10.7 2.5C10.7 5.2 8 6.5 8 8C8 9.5 10.7 10.8 10.7 13.5',
        line
      )
      break

    case 'play':
      addCircle(doc, svg, 8, 8, 5.5, { stroke, 'stroke-width': '1.55' })
      addPath(doc, svg, 'M6.8 5.7L10.8 8L6.8 10.3V5.7Z', { fill: stroke })
      break

    case 'loader':
      addPath(
        doc,
        svg,
        'M8 2.4V4.4M8 11.6V13.6M2.4 8H4.4M11.6 8H13.6M4.05 4.05L5.45 5.45M10.55 10.55L11.95 11.95M11.95 4.05L10.55 5.45M5.45 10.55L4.05 11.95',
        line
      )
      break

    case 'eye':
      addPath(
        doc,
        svg,
        'M2.2 8C3.6 5.2 5.7 4 8 4C10.3 4 12.4 5.2 13.8 8C12.4 10.8 10.3 12 8 12C5.7 12 3.6 10.8 2.2 8Z',
        line
      )
      addCircle(doc, svg, 8, 8, 1.8, { fill: stroke })
      break

    case 'search':
      addCircle(doc, svg, 7.1, 7.1, 4.1, { stroke, 'stroke-width': '1.55' })
      addPath(doc, svg, 'M10.2 10.2L13.5 13.5', line)
      break

    case 'sparkles':
      addPath(
        doc,
        svg,
        'M8 2.2L9.2 6L13 7.2L9.2 8.4L8 12.2L6.8 8.4L3 7.2L6.8 6L8 2.2Z',
        { ...line, 'stroke-width': '1.4' }
      )
      addPath(doc, svg, 'M12.4 11V13.6M11.1 12.3H13.7', {
        ...line,
        'stroke-width': '1.35',
      })
      break

    case 'rocket':
      addPath(
        doc,
        svg,
        'M9.5 6.5L13.2 2.8C11.4 2.6 9.3 3.2 7.8 4.7L5.3 7.2L3 7.6L4.6 9.2L6.8 11.4L8.4 13L8.8 10.7L11.3 8.2C12.8 6.7 13.4 4.6 13.2 2.8',
        { ...line, 'stroke-width': '1.4' }
      )
      addPath(doc, svg, 'M4.2 11.8L2.8 13.2', line)
      break

    case 'flame':
      addPath(
        doc,
        svg,
        'M8.3 2.3C8.7 4.7 6.5 5.6 6.5 7.5C6.5 8.5 7.2 9.2 8 9.2C8.9 9.2 9.4 8.4 9.5 7.6C11.2 8.7 11.8 10.7 10.7 12.2C9.9 13.3 8.9 13.8 7.8 13.8C5.4 13.8 3.9 12 4.1 9.6C4.3 7.2 6.4 5.4 8.3 2.3Z',
        { ...line, 'stroke-width': '1.45' }
      )
      break

    case 'zap':
      addPath(doc, svg, 'M9 2.2L3.8 8.8H8L7 13.8L12.2 7.2H8L9 2.2Z', {
        ...line,
        'stroke-width': '1.45',
      })
      break

    case 'wrench':
      addPath(
        doc,
        svg,
        'M11.7 3.3A2.8 2.8 0 0 0 8 6.9L3.5 11.4A1.2 1.2 0 1 0 5.2 13.1L9.7 8.6A2.8 2.8 0 0 0 13.3 4.9L11.5 6.7L9.9 5.1L11.7 3.3Z',
        { ...line, 'stroke-width': '1.4' }
      )
      break

    case 'code':
      addPath(doc, svg, 'M5.5 4.8L2.5 8L5.5 11.2M10.5 4.8L13.5 8L10.5 11.2M8.8 3.8L7.2 12.2', {
        ...line,
        'stroke-width': '1.45',
      })
      break

    case 'flask':
      addPath(
        doc,
        svg,
        'M6 2.5H10M6.8 2.5V6L3.6 11.7C3.2 12.4 3.7 13.3 4.5 13.3H11.5C12.3 13.3 12.8 12.4 12.4 11.7L9.2 6V2.5M5.2 9.5H10.8',
        { ...line, 'stroke-width': '1.4' }
      )
      break

    case 'archive':
      addPath(
        doc,
        svg,
        'M2.5 3.2H13.5V6H2.5V3.2ZM3.5 6V12.8H12.5V6M6.5 8.8H9.5',
        { ...line, 'stroke-width': '1.45' }
      )
      break

    case 'flag':
      addPath(doc, svg, 'M3.8 13.6V2.8H12.4L10.4 6L12.4 9.2H3.8', {
        ...line,
        'stroke-width': '1.45',
      })
      break

    case 'star':
      addPath(
        doc,
        svg,
        'M8 2.4L9.7 6L13.6 6.5L10.8 9.2L11.5 13.1L8 11.2L4.5 13.1L5.2 9.2L2.4 6.5L6.3 6L8 2.4Z',
        { ...line, 'stroke-width': '1.4' }
      )
      break

    case 'bookmark':
      addPath(doc, svg, 'M4.5 2.6H11.5V13.4L8 10.9L4.5 13.4V2.6Z', {
        ...line,
        'stroke-width': '1.45',
      })
      break

    case 'alert-triangle':
      addPath(doc, svg, 'M8 2.6L13.6 12.8H2.4L8 2.6Z', {
        ...line,
        'stroke-width': '1.45',
      })
      addPath(doc, svg, 'M8 6.4V9.3M8 11.1H8.01', line)
      break

    case 'alert-octagon':
      addPath(
        doc,
        svg,
        'M5.6 2.5H10.4L13.5 5.6V10.4L10.4 13.5H5.6L2.5 10.4V5.6L5.6 2.5Z',
        { ...line, 'stroke-width': '1.45' }
      )
      addPath(doc, svg, 'M8 5.5V8.6M8 10.7H8.01', line)
      break

    case 'ban':
      addCircle(doc, svg, 8, 8, 5.5, { stroke, 'stroke-width': '1.6' })
      addPath(doc, svg, 'M4.2 4.2L11.8 11.8', line)
      break

    case 'thumbs-up':
      addPath(
        doc,
        svg,
        'M5.5 7.2V13H3.2V7.2H5.5ZM5.5 7.2L7.7 3C8.5 3 9.1 3.7 9 4.5L8.6 6.6H12.2C13 6.6 13.5 7.3 13.3 8.1L12.3 11.9C12.1 12.6 11.5 13 10.8 13H5.5',
        { ...line, 'stroke-width': '1.35' }
      )
      break

    case 'inbox':
      addPath(
        doc,
        svg,
        'M2.5 9.5L4.2 3.5H11.8L13.5 9.5V12.5H2.5V9.5ZM2.5 9.5H5.8L6.8 11H9.2L10.2 9.5H13.5',
        { ...line, 'stroke-width': '1.45' }
      )
      break
  }

  return svg
}

export function createPriorityIcon(
  doc: Document,
  priority: Priority | null,
  size = 13
): SVGSVGElement {
  const svg = makeSvg(doc, size)
  if (!priority) {
    addPath(doc, svg, 'M3 8H13', {
      stroke: 'currentColor',
      'stroke-width': '1.5',
      'stroke-linecap': 'round',
      opacity: '0.5',
    })
    return svg
  }

  if (priority === 'Urgent') {
    addPath(doc, svg, 'M2.5 13L8 2.5L13.5 13H2.5Z', {
      fill: '#ef4444',
    })
    addPath(doc, svg, 'M8 6.2V9.3M8 11.1H8.01', {
      stroke: '#ffffff',
      'stroke-width': '1.5',
      'stroke-linecap': 'round',
    })
    return svg
  }

  const color =
    priority === 'High' ? '#f97316' : priority === 'Medium' ? '#eab308' : '#3b82f6'
  const activeBars = priority === 'High' ? 3 : priority === 'Medium' ? 2 : 1

  const bars = [
    { x: 3, y1: 10, y2: 13 },
    { x: 7.5, y1: 6.5, y2: 13 },
    { x: 12, y1: 3, y2: 13 },
  ]
  bars.forEach((b, idx) => {
    addPath(doc, svg, `M${b.x} ${b.y1}V${b.y2}`, {
      stroke: idx < activeBars ? color : 'currentColor',
      opacity: idx < activeBars ? '1' : '0.25',
      'stroke-width': '2.1',
      'stroke-linecap': 'round',
    })
  })

  return svg
}

export type UiIconName =
  | 'project'
  | 'chevronRight'
  | 'chevronDown'
  | 'chevronLeft'
  | 'chevronUp'
  | 'layers'
  | 'grip'
  | 'plus'
  | 'gear'
  | 'calendar'
  | 'timeline'
  | 'tag'
  | 'search'
  | 'clipboard'
  | 'copy'
  | 'trash'
  | 'ellipsis'
  | 'close'
  | 'inbox'
  | 'externalLink'
  | 'link'
  | 'check'
  | 'subtask'
  | 'pencil'
  | 'tasks'
  | 'projects'
  | 'filter'
  | 'sliders'
  | 'list'
  | 'table'
  | 'grid'
  | 'refresh'
  | 'bookmark'
  | 'sort'
  | 'arrowUp'
  | 'arrowDown'
  | 'arrowRight'
  | 'hash'
  | 'text'
  | 'clock'
  | 'flag'
  | 'status'
  | 'star'
  | 'openPanel'
  | 'comment'
  | 'selectCircle'
  | 'info'

export function createUiIcon(doc: Document, name: UiIconName, size = 14): SVGSVGElement {
  const svg = makeSvg(doc, size)
  const common = {
    stroke: 'currentColor',
    'stroke-width': '1.6',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
  }

  switch (name) {
    case 'project':
      addPath(
        doc,
        svg,
        'M2.5 4.5C2.5 3.7 3.2 3 4 3H6.6L8 4.5H12C12.8 4.5 13.5 5.2 13.5 6V11.5C13.5 12.3 12.8 13 12 13H4C3.2 13 2.5 12.3 2.5 11.5V4.5Z',
        common
      )
      break
    case 'chevronRight':
      addPath(doc, svg, 'M6 3.5L10.5 8L6 12.5', common)
      break
    case 'chevronDown':
      addPath(doc, svg, 'M3.5 6L8 10.5L12.5 6', common)
      break
    case 'chevronLeft':
      addPath(doc, svg, 'M10 3.5L5.5 8L10 12.5', common)
      break
    case 'chevronUp':
      addPath(doc, svg, 'M3.5 10L8 5.5L12.5 10', common)
      break
    case 'layers':
      addPath(
        doc,
        svg,
        'M8 2.5L13.5 5.5L8 8.5L2.5 5.5L8 2.5ZM2.5 8.5L8 11.5L13.5 8.5M2.5 11.2L8 14L13.5 11.2',
        { ...common, 'stroke-width': '1.45' }
      )
      break
    case 'grip':
      for (const y of [4.2, 8, 11.8]) {
        addCircle(doc, svg, 5.5, y, 1, { fill: 'currentColor' })
        addCircle(doc, svg, 10.5, y, 1, { fill: 'currentColor' })
      }
      break
    case 'plus':
      addPath(doc, svg, 'M8 3V13M3 8H13', common)
      break
    case 'gear':
      addCircle(doc, svg, 8, 8, 2.2, { ...common, 'stroke-width': '1.45' })
      addPath(
        doc,
        svg,
        'M7.1 1.9H8.9L9.3 3.5L10.4 4L11.8 3.1L12.9 4.2L12 5.6L12.5 6.7L14.1 7.1V8.9L12.5 9.3L12 10.4L12.9 11.8L11.8 12.9L10.4 12L9.3 12.5L8.9 14.1H7.1L6.7 12.5L5.6 12L4.2 12.9L3.1 11.8L4 10.4L3.5 9.3L1.9 8.9V7.1L3.5 6.7L4 5.6L3.1 4.2L4.2 3.1L5.6 4L6.7 3.5Z',
        { ...common, 'stroke-width': '1.45' }
      )
      break
    case 'calendar':
      addPath(doc, svg, 'M3 4.5H13V13H3V4.5ZM5.5 2.5V4.5M10.5 2.5V4.5M3 7H13', common)
      break
    case 'timeline':
      addPath(doc, svg, 'M2.5 4.5H8.5M5.5 8H12M8 11.5H13.5', { ...common, 'stroke-width': '2' })
      break
    case 'info':
      addCircle(doc, svg, 8, 8, 6, common)
      addPath(doc, svg, 'M8 7.5V11', common)
      addCircle(doc, svg, 8, 5.2, 0.8, { fill: 'currentColor' })
      break
    case 'selectCircle':
      addCircle(doc, svg, 8, 8, 5.6, common)
      addPath(doc, svg, 'M5.6 7L8 9.4L10.4 7', common)
      break
    case 'tag':
      addPath(doc, svg, 'M2.5 8.2V3.5H7.2L13 9.3L8.3 14L2.5 8.2Z', common)
      addCircle(doc, svg, 5.4, 6.1, 0.9, { fill: 'currentColor' })
      break
    case 'search':
      addCircle(doc, svg, 7, 7, 4.2, common)
      addPath(doc, svg, 'M10.2 10.2L13.5 13.5', common)
      break
    case 'clipboard':
      addPath(
        doc,
        svg,
        'M6 2.5H10V4.5H6V2.5ZM6 3.5H4.2C3.5 3.5 3 4 3 4.7V12.8C3 13.5 3.5 14 4.2 14H11.8C12.5 14 13 13.5 13 12.8V4.7C13 4 12.5 3.5 11.8 3.5H10',
        common
      )
      break
    case 'copy':
      addPath(doc, svg, 'M5.5 5.5H13V13H5.5V5.5ZM3 10.5V3H10.5', common)
      break
    case 'trash':
      addPath(doc, svg, 'M3 4.5H13M6 4.5V3H10V4.5M4.5 4.5L5.2 13H10.8L11.5 4.5', common)
      break
    case 'ellipsis':
      addCircle(doc, svg, 3.5, 8, 1.1, { fill: 'currentColor' })
      addCircle(doc, svg, 8, 8, 1.1, { fill: 'currentColor' })
      addCircle(doc, svg, 12.5, 8, 1.1, { fill: 'currentColor' })
      break
    case 'close':
      addPath(doc, svg, 'M4 4L12 12M12 4L4 12', common)
      break
    case 'inbox':
      addPath(
        doc,
        svg,
        'M2.5 9.5L4.2 3.5H11.8L13.5 9.5V12.5H2.5V9.5ZM2.5 9.5H5.8L6.8 11H9.2L10.2 9.5H13.5',
        common
      )
      break
    case 'externalLink':
      addPath(doc, svg, 'M9.5 3H13V6.5M13 3L7.5 8.5M11.5 9.5V13H3V4.5H6.5', common)
      break
    case 'link':
      addPath(
        doc,
        svg,
        'M6.8 9.2a2.6 2.6 0 0 0 3.7 0l2.2-2.2a2.6 2.6 0 0 0-3.7-3.7L8 4.3M9.2 6.8a2.6 2.6 0 0 0-3.7 0L3.3 9a2.6 2.6 0 0 0 3.7 3.7l1-1',
        common
      )
      break
    case 'check':
      addPath(doc, svg, 'M3.5 8.5L6.5 11.5L12.5 4.5', common)
      break
    case 'subtask':
      addPath(doc, svg, 'M4 3V10.5H12.5M10 8L12.5 10.5L10 13', common)
      break
    case 'pencil':
      addPath(
        doc,
        svg,
        'M11.3 2.5a1.5 1.5 0 0 1 2.2 2.2L5.6 12.6L2.5 13.5l.9-3.1L11.3 2.5Z',
        common
      )
      break
    case 'tasks':
      addCircle(doc, svg, 3.25, 4.5, 1.4, { stroke: 'currentColor', 'stroke-width': '1.4' })
      addPath(doc, svg, 'M8.6 4.5H14.2M1.8 11.5L3.1 12.8L5.4 10.2M8.6 11.5H14.2', {
        ...common,
        'stroke-width': '1.45',
      })
      break
    case 'projects':
      addPath(
        doc,
        svg,
        'M8 2L13.5 5V11L8 14L2.5 11V5L8 2ZM2.5 5L8 8L13.5 5M8 8V14',
        { ...common, 'stroke-width': '1.45' }
      )
      break
    case 'filter':
      addPath(doc, svg, 'M2.5 4H13.5M4.5 8H11.5M6.5 12H9.5', {
        ...common,
        'stroke-width': '1.5',
      })
      break
    case 'sliders':
      addPath(doc, svg, 'M2 5H6M10 5H14M2 11H8.5M12.5 11H14', {
        ...common,
        'stroke-width': '1.45',
      })
      addCircle(doc, svg, 8, 5, 1.6, { stroke: 'currentColor', 'stroke-width': '1.4' })
      addCircle(doc, svg, 10.5, 11, 1.6, { stroke: 'currentColor', 'stroke-width': '1.4' })
      break
    case 'list':
      addPath(doc, svg, 'M3 4.5H13M3 8H13M3 11.5H13', {
        ...common,
        'stroke-width': '1.5',
      })
      break
    case 'table':
      addPath(
        doc,
        svg,
        'M2.5 3.5H13.5V12.5H2.5V3.5ZM2.5 6.5H13.5M6.5 6.5V12.5',
        { ...common, 'stroke-width': '1.4' }
      )
      break
    case 'grid':
      addPath(
        doc,
        svg,
        'M2.5 2.5H7V7H2.5V2.5ZM9 2.5H13.5V7H9V2.5ZM2.5 9H7V13.5H2.5V9ZM9 9H13.5V13.5H9V9Z',
        { ...common, 'stroke-width': '1.4' }
      )
      break
    case 'refresh':
      addPath(doc, svg, 'M13 8A5 5 0 1 1 11.5 4.5M13 2.5V5.5H10', {
        ...common,
        'stroke-width': '1.5',
      })
      break
    case 'bookmark':
      addPath(doc, svg, 'M4 2.5H12V13.5L8 10.5L4 13.5V2.5Z', {
        ...common,
        'stroke-width': '1.45',
      })
      break
    case 'sort':
      addPath(doc, svg, 'M5 3V13M5 3L2.8 5.2M5 3L7.2 5.2M11 13V3M11 13L8.8 10.8M11 13L13.2 10.8', {
        ...common,
        'stroke-width': '1.45',
      })
      break
    case 'arrowUp':
      addPath(doc, svg, 'M8 13V3M8 3L4 7M8 3L12 7', common)
      break
    case 'arrowDown':
      addPath(doc, svg, 'M8 3V13M8 13L4 9M8 13L12 9', common)
      break
    case 'arrowRight':
      addPath(doc, svg, 'M3 8H13M13 8L9 4M13 8L9 12', common)
      break
    case 'hash':
      addPath(doc, svg, 'M6 2.5L4.8 13.5M11.2 2.5L10 13.5M2.8 6H13.2M2.4 10H12.8', {
        ...common,
        'stroke-width': '1.45',
      })
      break
    case 'comment':
      addPath(doc, svg, 'M2.5 3.5H13.5V11H7.5L4.5 13.5V11H2.5V3.5Z', common)
      break
    case 'text':
      addPath(doc, svg, 'M3 4H11M7 4V12.5M10.5 7.5H14M12.2 7.5V12.5', {
        ...common,
        'stroke-width': '1.45',
      })
      break
    case 'clock':
      addCircle(doc, svg, 8, 8, 5.5, { ...common, 'stroke-width': '1.45' })
      addPath(doc, svg, 'M8 4.8V8L10.3 9.5', { ...common, 'stroke-width': '1.45' })
      break
    case 'flag':
      addPath(doc, svg, 'M3.8 13.6V2.8H12.4L10.4 6L12.4 9.2H3.8', {
        ...common,
        'stroke-width': '1.45',
      })
      break
    case 'status':
      addCircle(doc, svg, 8, 8, 5.5, {
        stroke: 'currentColor',
        'stroke-width': '1.5',
        'stroke-dasharray': '2.2 2.2',
      })
      break
    case 'star':
      addPath(
        doc,
        svg,
        'M8 2.4L9.7 6L13.6 6.5L10.8 9.2L11.5 13.1L8 11.2L4.5 13.1L5.2 9.2L2.4 6.5L6.3 6L8 2.4Z',
        { ...common, 'stroke-width': '1.4' }
      )
      break
    case 'openPanel': {
      const rect = doc.createElementNS(SVG_NS, 'rect')
      rect.setAttribute('x', '2')
      rect.setAttribute('y', '3')
      rect.setAttribute('width', '12')
      rect.setAttribute('height', '10')
      rect.setAttribute('rx', '1.8')
      rect.setAttribute('stroke', 'currentColor')
      rect.setAttribute('stroke-width', '1.35')
      svg.appendChild(rect)
      const pane = doc.createElementNS(SVG_NS, 'rect')
      pane.setAttribute('x', '8.2')
      pane.setAttribute('y', '4.2')
      pane.setAttribute('width', '4.6')
      pane.setAttribute('height', '7.6')
      pane.setAttribute('rx', '0.8')
      pane.setAttribute('fill', 'currentColor')
      svg.appendChild(pane)
      break
    }
  }
  return svg
}
