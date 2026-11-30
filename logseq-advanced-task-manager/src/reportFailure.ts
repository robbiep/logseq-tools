import type { UiContext } from './ui/context'

/** Logseq's RPC bridge can reject with strings or plain objects, not only `Error`s. */
function describeError(err: unknown): string {
  if (typeof err === 'string' && err) return err
  const message = (err as { message?: unknown } | null | undefined)?.message
  return typeof message === 'string' && message ? message : 'Unknown error'
}

/**
 * Terminal error handler for fire-and-forget work (UI callbacks, DB change hooks, timers):
 * logs a rejection and shows it as an error toast. Success is left to the caller.
 */
export function reportFailure(
  ctx: Pick<UiContext, 'showToast'>,
  work: Promise<unknown>,
  label = 'Update failed'
): void {
  work.catch((err: unknown) => {
    console.error(`[logseq-advanced-task-manager] ${label}:`, err)
    ctx.showToast(`${label}: ${describeError(err)}`, 'error')
  })
}
