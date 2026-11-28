import { parseTitleSegments } from '../model/pageIndex'

/**
 * Render a Task or Project title inside `container`, turning any balanced
 * `[[Page]]` references into clickable page links while preserving plain text.
 */
export function appendRichTitle(
  doc: Document,
  container: HTMLElement,
  title: string,
  openPage?: (pageName: string, shiftKey?: boolean) => void
): void {
  const segments = parseTitleSegments(title)
  if (segments.length === 0) return

  if (segments.every((s) => s.type === 'text')) {
    container.appendChild(doc.createTextNode(title))
    return
  }

  for (const seg of segments) {
    if (seg.type === 'text') {
      container.appendChild(doc.createTextNode(seg.text))
      continue
    }

    const link = doc.createElement('span')
    link.className = 'latm-title-page-link forbid-edit'
    link.setAttribute('data-latm-page-link', seg.pageName)
    link.title = `Open [[${seg.pageName}]] (Shift+Click for right sidebar)`
    link.textContent = seg.pageName
    if (openPage) {
      link.addEventListener('mousedown', (e) => {
        e.preventDefault()
        e.stopPropagation()
      })
      link.addEventListener('click', (e) => {
        e.preventDefault()
        e.stopPropagation()
        openPage(seg.pageName, e.shiftKey)
      })
    }
    container.appendChild(link)
  }
}
