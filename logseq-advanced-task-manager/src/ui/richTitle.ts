import { parseTitleSegments } from '../model/pageIndex'

/**
 * Render a Task or Project title inside `container`, turning any balanced
 * `[[Page]]` references into clickable page links while preserving plain text.
 * In a nested link (`[[Some page [[link]]]]`) `link` opens `link`, and the rest the outer page.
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
    // A link nested in the page name is a link of its own, as in Logseq.
    appendRichTitle(doc, link, seg.pageName, openPage)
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

/** The text `appendRichTitle` shows for `title`: its `[[Page]]` links without their brackets. */
export function richTitleText(title: string): string {
  const segments = parseTitleSegments(title)
  if (segments.every((s) => s.type === 'text')) return title
  return segments.map((s) => (s.type === 'text' ? s.text : richTitleText(s.pageName))).join('')
}
