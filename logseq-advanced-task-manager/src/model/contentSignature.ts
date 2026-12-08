import { isLatmBlock1Line } from './latmBlock1'

/**
 * U-7: a page's "meaningful content" signature, compared before and after a hand edit to decide
 * whether `edited::` should be stamped. Two pages that differ only by blank edits (an empty
 * newline / empty block, trailing whitespace) share a signature; any added, changed, removed
 * or moved non-empty text changes it.
 *
 * Ignored, because they are not content the user meaningfully wrote:
 * - blocks whose remaining text is blank (an empty bullet), though their children still count;
 * - `id::` lines (Logseq adds one when a block is referenced) and `collapsed::` lines (folding);
 * - in Block 1, the plugin-managed `edited::` / `status-changed::` stamps and the `latm`
 *   metadata comment (manual order, status history), which the plugin itself writes.
 * Leading/trailing whitespace of each line and blank lines inside a block are ignored too.
 */

/** Minimal block shape read from `Editor.getPageBlocksTree`. */
export interface SignatureBlock {
  content?: unknown
  children?: unknown
}

const IGNORED_LINE_RE = /^(id|collapsed)::/i
const IGNORED_BLOCK1_LINE_RE = /^(edited|status-changed)::/i

function meaningfulText(content: unknown, isBlock1: boolean): string {
  if (typeof content !== 'string') return ''
  return content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(
      (line) =>
        line !== '' &&
        !IGNORED_LINE_RE.test(line) &&
        !(isBlock1 && (IGNORED_BLOCK1_LINE_RE.test(line) || isLatmBlock1Line(line)))
    )
    .join('\n')
}

/**
 * Signature of `blocks` (a page tree, Block 1 first). Each non-blank block contributes its
 * depth and meaningful text, in document order, so indenting/outdenting content counts as a
 * change but adding or removing an empty block does not.
 */
export function meaningfulContentSignature(
  blocks: ReadonlyArray<SignatureBlock> | null | undefined
): string {
  const parts: string[] = []
  const visit = (list: ReadonlyArray<SignatureBlock>, depth: number, topLevel: boolean) => {
    list.forEach((block, index) => {
      if (!block || typeof block !== 'object') return
      const text = meaningfulText(block.content, topLevel && index === 0)
      if (text) parts.push(`${depth}\u0000${text}`)
      if (Array.isArray(block.children)) {
        visit(block.children as SignatureBlock[], depth + 1, false)
      }
    })
  }
  if (Array.isArray(blocks)) visit(blocks, 0, true)
  return parts.join('\u0001')
}
