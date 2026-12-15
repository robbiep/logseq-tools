/**
 * Word-grouped undo/redo history of a plain text input (U-34: the option picker's search input),
 * used instead of the native per-character undo (which has no working redo inside Logseq). Call
 * `record()` on every `input` event; `undo()` / `redo()` return the state to put back. Each step
 * carries a sequence number from `stamp` so a caller can interleave it with another history by
 * recency (`undoSeq` / `redoSeq`). The edit is located by diffing old and new value, so with
 * repeated characters (Backspace in `aab` after the first `a`) its position may be off by one:
 * the restored value is always right, only word grouping and the restored selection may differ.
 */

export interface TextState {
  value: string
  selectionStart: number
  selectionEnd: number
}

type EditKind = 'insert' | 'delete'

/** The open step that single-character edits may still join. */
interface OpenGroup {
  kind: EditKind
  /** Caret position right after the last edit of the group. */
  caret: number
  /** Whether a deletion group has removed a non-space character yet. */
  sawWord: boolean
}

const isSpace = (c: string) => /\s/.test(c)

/** A history step: the state to restore and its sequence number (when it was first made). */
interface Step {
  state: TextState
  seq: number
}

export class WordUndoHistory {
  private undoStack: Step[] = []
  private redoStack: Step[] = []
  private group: OpenGroup | null = null
  private value: string
  private readonly stamp: () => number

  /** `stamp`: the next sequence number (default: a private counter). */
  constructor(initial = '', stamp?: () => number) {
    this.value = initial
    let n = 0
    this.stamp = stamp ?? (() => ++n)
  }

  /** Sequence number of the step `undo()` would revert, or null. */
  get undoSeq(): number | null {
    return this.undoStack.at(-1)?.seq ?? null
  }

  /** Sequence number of the step `redo()` would reapply, or null. */
  get redoSeq(): number | null {
    return this.redoStack.at(-1)?.seq ?? null
  }

  /**
   * Records the input's new value after a user edit, grouping edits into undo steps: one-character
   * typing or deleting builds one step per word (a step ends before a non-space typed after a
   * space, or before deleting a space once a non-space was deleted); switching between typing and
   * deleting, a moved caret, or a multi-character edit (paste, selection delete) starts a new step.
   * Clears the redo steps.
   */
  record(next: string): void {
    const prev = this.value
    if (next === prev) return
    this.value = next

    // The edit as one replaced range: common prefix `p`, then `removed` → `inserted`.
    let p = 0
    const max = Math.min(prev.length, next.length)
    while (p < max && prev[p] === next[p]) p++
    let s = 0
    while (s < max - p && prev[prev.length - 1 - s] === next[next.length - 1 - s]) s++
    const removed = prev.slice(p, prev.length - s)
    const inserted = next.slice(p, next.length - s)

    // Restoring `prev` selects what this edit removed (or puts the caret where it inserted).
    const before: TextState = { value: prev, selectionStart: p, selectionEnd: p + removed.length }
    this.redoStack.length = 0

    const single = (removed.length === 1 && inserted === '') || (inserted.length === 1 && removed === '')
    if (!single) {
      this.push(before)
      this.group = null
      return
    }

    if (inserted) {
      const g = this.group
      const joins = g?.kind === 'insert' && g.caret === p && !(!isSpace(inserted) && p > 0 && isSpace(next[p - 1]))
      if (!joins) this.push(before)
      this.group = { kind: 'insert', caret: p + 1, sawWord: false }
      return
    }

    // One character deleted: Backspace leaves the caret at `p` coming from `p + 1`, Delete at `p`.
    const g = this.group
    const adjacent = g?.kind === 'delete' && (g.caret === p + 1 || g.caret === p)
    const joins = adjacent && !(isSpace(removed) && g.sawWord)
    if (!joins) {
      this.push(before)
    } else {
      // Grow the step's restored selection (in the text before the step) over this character too.
      const top = this.undoStack[this.undoStack.length - 1].state
      if (g.caret === p + 1) top.selectionStart = p
      else top.selectionEnd += 1
    }
    this.group = { kind: 'delete', caret: p, sawWord: (joins && g.sawWord) || !isSpace(removed) }
  }

  /** The state before the last step (`current`: the input as it is now, kept for redo), or null. */
  undo(current: TextState): TextState | null {
    return this.move(this.undoStack, this.redoStack, current)
  }

  /** The state the last undo left (`current`: the input as it is now, kept for undo), or null. */
  redo(current: TextState): TextState | null {
    return this.move(this.redoStack, this.undoStack, current)
  }

  private push(state: TextState): void {
    this.undoStack.push({ state, seq: this.stamp() })
  }

  /** Pops a step from `from` and pushes `current` (with the step's seq) onto `to`. */
  private move(from: Step[], to: Step[], current: TextState): TextState | null {
    const step = from.pop()
    if (!step) return null
    to.push({ state: current, seq: step.seq })
    this.value = step.state.value
    this.group = null
    return step.state
  }

  /**
   * Another change happened (outside this history): the next edit starts a new step, and the redo
   * steps no longer apply.
   */
  endStep(): void {
    this.group = null
    this.redoStack.length = 0
  }

  /** Forgets everything; `value` is the input's value now (e.g. `''` after it was cleared). */
  reset(value = ''): void {
    this.undoStack.length = 0
    this.redoStack.length = 0
    this.group = null
    this.value = value
  }
}
