/**
 * Right-click menu of every external URL the plugin renders (T-21321): **Copy link** copies the URL
 * the link opens. `createExternalLink` binds it, so no caller has to.
 *
 * Opened by the `contextmenu` event, so the keyboard's menu key works too. Like the entity menu
 * (`entityContextMenu.ts`) it is a `createBasePopover` under `POPOVER_KEYS.picker`: a singleton
 * that closes on outside click, `Esc` and when the page it was opened on goes away.
 */
import type { UiContext } from './context'
import { createUiIcon } from './icons'
import { createBasePopover } from './pickers'
import { stopEvents, toAnchorRect } from './popoverPosition'

/** Opens the menu on a right-click of `link`. `url` is copied as is: no label, no Markdown. */
export function bindLinkContextMenu(ctx: UiContext, link: HTMLElement, url: string): void {
  link.addEventListener('contextmenu', (e) => {
    // Neither the browser's menu nor Logseq's block / page menus.
    e.preventDefault()
    e.stopPropagation()
    openLinkContextMenu(ctx, link, url, e)
  })
}

function openLinkContextMenu(ctx: UiContext, link: HTMLElement, url: string, e: MouseEvent): void {
  const { doc } = ctx
  // The menu key reports a position in some browsers, but never the right button.
  const fromPointer = e.button === 2 || e.ctrlKey
  const { pop, close, reposition, attachGlobalListeners } = createBasePopover(
    doc,
    e.clientX || e.clientY ? { left: e.clientX, top: e.clientY, el: link } : toAnchorRect(link),
    'Link actions',
    'latm-context-menu',
    { mount: 'link-context-menu' }
  )
  pop.setAttribute('role', 'menu')
  // Scrolls, unlike other menus: a cut-off Text value scrolls back to its start when its link loses
  // the focus to the menu (`createLinkedTextValue`), which can hide the link.
  const focusLink = () => link.focus()
  const returnFocus = () => {
    if (!fromPointer) focusLink()
  }

  const copy = doc.createElement('button')
  copy.type = 'button'
  copy.className = 'latm-popover-item forbid-edit'
  copy.setAttribute('role', 'menuitem')
  copy.setAttribute('data-latm-menu-item', 'copy-link')
  const label = doc.createElement('span')
  label.className = 'latm-popover-item-label'
  label.textContent = 'Copy link'
  copy.append(createUiIcon(doc, 'copy', 14), label)
  copy.addEventListener('click', () => {
    close()
    returnFocus()
    void ctx.copyToClipboard(url)
  })

  const list = doc.createElement('div')
  list.className = 'latm-popover-list'
  list.setAttribute('role', 'none')
  list.appendChild(copy)
  pop.appendChild(list)

  // `Enter` / `Space` click the focused item natively; nothing reaches Logseq's shortcuts.
  stopEvents(pop, ['keydown', 'keyup'])
  pop.addEventListener('keydown', (ev) => {
    if (ev.key === 'Tab') {
      ev.preventDefault()
      close()
      focusLink()
    } else if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      // The only item keeps the focus; the page must not scroll.
      ev.preventDefault()
    }
  })

  reposition()
  attachGlobalListeners(returnFocus)
  copy.focus({ preventScroll: true })
}
