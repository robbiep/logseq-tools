/**
 * Keeps `data-latm-scroll-up` / `-down` on a scroll container (on scroll and resize) while it has
 * hidden content above / below; `.latm-scroll-shadows` CSS draws them as inset edge shadows.
 * Call `update()` after changing the container's content; `destroy()` removes the listeners.
 *
 * `opts.content`: an element inside the container whose own re-renders change the scroll height
 * without resizing the (height-capped) container, e.g. a list that re-renders itself (RED-5's
 * Tasks/Subtasks list). It is observed too, so the shadows follow those re-renders.
 */
export interface ScrollShadowsHandle {
  update: () => void
  destroy: () => void
}

/** Sub-pixel slack so fractional scroll offsets at either end don't show a stale shadow. */
const EDGE_SLACK_PX = 1

export function bindScrollShadows(
  el: HTMLElement,
  opts: { content?: HTMLElement } = {}
): ScrollShadowsHandle {
  el.classList.add('latm-scroll-shadows')
  const update = () => {
    const up = el.scrollTop > EDGE_SLACK_PX
    const down = el.scrollTop + el.clientHeight < el.scrollHeight - EDGE_SLACK_PX
    el.toggleAttribute('data-latm-scroll-up', up)
    el.toggleAttribute('data-latm-scroll-down', down)
  }
  el.addEventListener('scroll', update, { passive: true })
  // The plugin runs in an iframe but renders into the host document: use the element's realm.
  const Observer = el.ownerDocument.defaultView?.ResizeObserver
  const observer = Observer ? new Observer(update) : null
  observer?.observe(el)
  if (opts.content) observer?.observe(opts.content)
  update()
  return {
    update,
    destroy: () => {
      el.removeEventListener('scroll', update)
      observer?.disconnect()
    },
  }
}
