/**
 * Thrown when the open graph changes while a multi-step write is still running.
 *
 * Logseq's plugin API always targets the graph that is open right now, so once the user
 * switches graphs the remaining steps of an operation started in the old graph would land
 * in the new one. Writers capture `store.graphEpoch` up front and throw this as soon as it
 * moves on. Its message is user-facing: `reportFailure` shows it as a warning as-is.
 */
export class GraphChangedError extends Error {
  /**
   * True when the operation's own write had already landed in the old graph before the
   * switch was noticed (only follow-up steps were skipped), so bulk progress counts it.
   */
  public readonly landed: boolean

  constructor(
    message = 'The graph changed before this edit finished, so it was not saved.',
    opts: { landed?: boolean } = {}
  ) {
    super(message)
    this.name = 'GraphChangedError'
    this.landed = opts.landed === true
  }
}

export function isGraphChangedError(err: unknown): err is GraphChangedError {
  return err instanceof GraphChangedError
}
