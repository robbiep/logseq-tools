import { isGraphChangedError } from './data/graphChanged'
import type { UiContext } from './ui/context'

/** Logseq's RPC bridge can reject with strings or plain objects, not only `Error`s. */
function describeError(err: unknown, fallback = 'Unknown error'): string {
  if (typeof err === 'string' && err) return err
  const message = (err as { message?: unknown } | null | undefined)?.message
  return typeof message === 'string' && message ? message : fallback
}

/**
 * Shows a failure as a toast. A `GraphChangedError` (the user switched graphs mid-edit) is
 * expected, not a bug: its message already explains what happened, so it is shown as a
 * warning without the `label` prefix.
 */
export function showFailureToast(
  ctx: Pick<UiContext, 'showToast'>,
  err: unknown,
  label = 'Update failed'
): void {
  if (isGraphChangedError(err)) {
    console.warn(`[logseq-advanced-task-manager] ${err.message}`)
    ctx.showToast(err.message, 'warning')
    return
  }
  console.error(`[logseq-advanced-task-manager] ${label}:`, err)
  ctx.showToast(`${label}: ${describeError(err)}`, 'error')
}

/**
 * Shows a caught error's own message (already user-facing, e.g. a rename conflict) as an error
 * toast, without `showFailureToast`'s label prefix; `fallback` when it has none. Like
 * `showFailureToast`, a `GraphChangedError` is shown as a warning (and logged with
 * `console.warn`, by `showFailureToast`); any other error is logged with `console.error`.
 */
export function showErrorMessageToast(
  ctx: Pick<UiContext, 'showToast'>,
  err: unknown,
  fallback = 'Update failed'
): void {
  if (isGraphChangedError(err)) {
    showFailureToast(ctx, err)
    return
  }
  console.error('[logseq-advanced-task-manager]', err)
  ctx.showToast(describeError(err, fallback), 'error')
}

/**
 * Terminal error handler for fire-and-forget work (UI callbacks, DB change hooks, timers):
 * reports a rejection via `showFailureToast`. Success is left to the caller.
 */
export function reportFailure(
  ctx: Pick<UiContext, 'showToast'>,
  work: Promise<unknown>,
  label = 'Update failed'
): void {
  work.catch((err: unknown) => showFailureToast(ctx, err, label))
}
