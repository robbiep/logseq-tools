/**
 * Keeps background re-renders away from an inline title edit in progress (DT-4).
 *
 * A store notification re-renders the Hub (`refreshHub`) and Task/Project headers
 * (`renderEntityView`) by replacing their DOM. Doing that while the user types in an inline title
 * field would detach it, and the detach `blur` would commit a half-typed rename. So each
 * inline title editor registers here while it is open, and those render paths call
 * `deferRenderWhileTitleEditing` first: while an edit is open inside the view they skip the
 * render, and re-run it once the edit ends (committed or cancelled).
 *
 * Editors still ignore a `blur` that arrives after their input was detached (`!input.isConnected`)
 * for any render path that doesn't go through this guard.
 */

const EDITING_ATTR = 'data-latm-title-editing'

/** The field of an inline title editor: Hub rows use an input, page headers a wrapping textarea. */
export type TitleEditField = HTMLInputElement | HTMLTextAreaElement

const endListeners = new WeakMap<Element, Set<() => void>>()

/**
 * Marks `input` as an open inline title edit. Returns `end`, which the editor calls exactly when
 * the edit finishes (commit, cancel or discard); later calls are no-ops.
 */
export function beginTitleEdit(input: TitleEditField): () => void {
  input.setAttribute(EDITING_ATTR, 'true')
  endListeners.set(input, new Set())
  let ended = false
  return () => {
    if (ended) return
    ended = true
    input.removeAttribute(EDITING_ATTR)
    const listeners = endListeners.get(input)
    endListeners.delete(input)
    listeners?.forEach((fn) => {
      try {
        fn()
      } catch (err) {
        console.error('[logseq-advanced-task-manager] re-render after title edit failed:', err)
      }
    })
  }
}

/** The open inline title edit inside `container`, if any. */
export function findOpenTitleEdit(container: ParentNode): TitleEditField | null {
  return container.querySelector<TitleEditField>(`[${EDITING_ATTR}]`)
}

/**
 * When `container` holds an open inline title edit, registers `rerender` to run once it ends and
 * returns `true` (the caller skips its render). Passing the same function again while the edit is
 * open registers it once.
 */
export function deferRenderWhileTitleEditing(container: ParentNode, rerender: () => void): boolean {
  const input = findOpenTitleEdit(container)
  if (!input) return false
  endListeners.get(input)?.add(rerender)
  return true
}
