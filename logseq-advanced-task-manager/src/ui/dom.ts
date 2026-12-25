/**
 * Cross-realm-safe host DOM helpers.
 *
 * Logseq plugins run inside a sandboxed `<iframe>` while reading and mutating the host
 * (`window.top` / `window.parent`) document, so `hostNode instanceof Element` (or
 * `HTMLElement`) is always `false` there: each realm has its own `Element` constructor.
 * Identify elements by `nodeType === 1` plus duck-typed `closest` / `matches` instead.
 * Never use `instanceof Element` / `instanceof HTMLElement` on host DOM nodes.
 */

/** True for an element node from any realm (`nodeType === 1` with `closest` and `matches`). */
export function isHostElement(node: unknown): node is HTMLElement {
  if (!node || typeof node !== 'object') return false
  const candidate = node as { nodeType?: unknown; closest?: unknown; matches?: unknown }
  return (
    candidate.nodeType === 1 &&
    typeof candidate.closest === 'function' &&
    typeof candidate.matches === 'function'
  )
}

/**
 * The element for an event target or node: the node itself when it is an element, else its
 * `parentElement` (e.g. for a text node), else `null`.
 */
export function asHostElement(
  target: EventTarget | Node | null | undefined
): HTMLElement | null {
  if (!target || typeof target !== 'object') return null
  if (isHostElement(target)) return target
  const parent = (target as { parentElement?: unknown }).parentElement
  return isHostElement(parent) ? parent : null
}

/** Anything the plugin renders: its page views, popovers, dialogs and drawers. */
export const PLUGIN_UI_SELECTOR =
  '[data-latm-mount], .latm-hub, .latm-popover, .latm-page-ac, .latm-modal-backdrop, .latm-drawer-backdrop'

/** True for a text-editing element (`input`, `textarea`, `select`, editable content): its keys are its own. */
export function isEditableElement(el: Element): boolean {
  return el.matches('input, textarea, select, [contenteditable="true"], [contenteditable=""]')
}

/**
 * Whether a `click` came from a pointer. Browsers report `detail` 0 for a click made with `Enter` /
 * `Space` (or `el.click()`). Lets a popover return focus to its button only for keyboard users: after
 * a mouse click, `Esc` would otherwise leave a focus ring on the icon (T-21157).
 */
export function isPointerClick(e: MouseEvent): boolean {
  return e.detail > 0
}
