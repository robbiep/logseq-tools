/**
 * The bullet outline typed into the Create Task dialog's description editor
 * (`ui/descriptionEditor.ts`): pure edits that follow Logseq's own outliner, and its conversion to
 * the block batch `createTask` inserts below Block 1 (`CreateTaskInput.bodyBlocks`).
 *
 * An outline is a flat list of bullets in document order, each with its nesting `depth`. A
 * bullet's children are the deeper bullets right after it, so the outline is valid when the first
 * depth is 0 and each next one is at most one deeper than the bullet before it. Every edit keeps
 * that, and returns a new outline (never mutates), or `null` when it doesn't apply.
 */
export interface OutlineBullet {
  /** Markdown of the block; may span lines (`Shift+Enter`). */
  text: string
  depth: number
}

export type Outline = readonly OutlineBullet[]

/** One block of the batch (a structural subset of Logseq's `IBatchBlock`). */
export interface OutlineBlock {
  content: string
  children?: OutlineBlock[]
}

/** An edited outline and where the caret goes. */
export interface OutlineEdit {
  bullets: OutlineBullet[]
  index: number
  caret: number
}

/** Index right after the last descendant of the bullet at `index`. */
function subtreeEnd(bullets: Outline, index: number): number {
  let end = index + 1
  while (end < bullets.length && bullets[end].depth > bullets[index].depth) end++
  return end
}

function shiftDepth(bullets: Outline, from: number, to: number, by: number): OutlineBullet[] {
  return bullets.map((b, i) => (i >= from && i < to ? { ...b, depth: b.depth + by } : b))
}

/** `Tab`: nests the bullet, with its children, under its previous sibling; `null` without one. */
export function indentBullet(bullets: Outline, index: number): OutlineBullet[] | null {
  if (index === 0 || bullets[index].depth > bullets[index - 1].depth) return null
  return shiftDepth(bullets, index, subtreeEnd(bullets, index), 1)
}

/**
 * `Shift+Tab`: moves the bullet, with its children, one level up; `null` at the top level. The
 * siblings below it become its children, as in Logseq.
 */
export function outdentBullet(bullets: Outline, index: number): OutlineBullet[] | null {
  if (bullets[index].depth === 0) return null
  return shiftDepth(bullets, index, subtreeEnd(bullets, index), -1)
}

/**
 * `Enter` with `[start, end)` selected: splits the bullet there. The new bullet is a sibling, or
 * the first child when the bullet has children. At the start of a non-empty bullet a blank one is
 * added above it instead (its children stay put), and in a blank last child `Enter` outdents.
 */
export function splitBullet(bullets: Outline, index: number, start: number, end: number): OutlineEdit {
  const { text, depth } = bullets[index]
  const next = bullets[index + 1]
  const hasChildren = next !== undefined && next.depth > depth
  if (!text.trim() && !hasChildren && next?.depth !== depth) {
    const outdented = outdentBullet(bullets, index)
    if (outdented) return { bullets: outdented, index, caret: 0 }
  }
  if (end === 0 && text) {
    return {
      bullets: [...bullets.slice(0, index), { text: '', depth }, ...bullets.slice(index)],
      index: index + 1,
      caret: 0,
    }
  }
  return {
    bullets: [
      ...bullets.slice(0, index),
      { text: text.slice(0, start), depth },
      { text: text.slice(end), depth: hasChildren ? depth + 1 : depth },
      ...bullets.slice(index + 1),
    ],
    index: index + 1,
    caret: 0,
  }
}

/**
 * `Backspace` at the start of a bullet (or `Delete` at the end of the one above it): appends its
 * text to the bullet above. Its children stay, moved up as far as their new parent needs. `null`
 * for the first bullet.
 */
export function mergeBulletUp(bullets: Outline, index: number): OutlineEdit | null {
  if (index === 0) return null
  const above = bullets[index - 1]
  const { text, depth } = bullets[index]
  const end = subtreeEnd(bullets, index)
  const children = shiftDepth(bullets.slice(index + 1, end), 0, end, -Math.max(0, depth - above.depth))
  return {
    bullets: [
      ...bullets.slice(0, index - 1),
      { text: above.text + text, depth: above.depth },
      ...children,
      ...bullets.slice(end),
    ],
    index: index - 1,
    caret: above.text.length,
  }
}

const BULLET_LINE = /^(\s*)[-*](?:\s+(.*))?$/
const TAB_WIDTH = 2

/**
 * Reads pasted text as an outline when its first line is a `-` / `*` bullet (as copied from
 * Logseq or any Markdown list), else `null`. Lines without a bullet continue the one above.
 */
export function parseOutlineText(text: string): OutlineBullet[] | null {
  const lines = text.replace(/\r\n?/g, '\n').replace(/^\n+|\s+$/g, '').split('\n')
  if (!BULLET_LINE.test(lines[0])) return null
  const bullets: OutlineBullet[] = []
  /** Indentation of the bullets the current one is nested in, outermost first. */
  const indents: number[] = []
  /** Characters before the current bullet's text: its other lines are indented as far. */
  let textOffset = 0
  for (const line of lines) {
    const current = bullets[bullets.length - 1]
    // A `-` line inside a code block is code.
    const inCode = current !== undefined && current.text.split('```').length % 2 === 0
    const match = inCode ? null : BULLET_LINE.exec(line)
    if (!match) {
      current.text += `\n${line.replace(new RegExp(`^\\s{0,${textOffset}}`), '')}`
      continue
    }
    textOffset = match[1].length + 2
    const indent = match[1].replace(/\t/g, ' '.repeat(TAB_WIDTH)).length
    while (indents.length > 0 && indents[indents.length - 1] >= indent) indents.pop()
    bullets.push({ text: match[2] ?? '', depth: indents.length })
    indents.push(indent)
  }
  return bullets
}

/**
 * Pastes `pasted` over `[start, end)` of the bullet: its first bullet joins the text before the
 * selection, the text after it goes behind the last one, and nesting is kept relative to the bullet.
 */
export function insertOutline(
  bullets: Outline,
  index: number,
  start: number,
  end: number,
  pasted: Outline
): OutlineEdit {
  const { text, depth } = bullets[index]
  const added = pasted.map((b) => ({ text: b.text, depth: b.depth + depth }))
  added[0].text = text.slice(0, start) + added[0].text
  const last = added[added.length - 1]
  const caret = last.text.length
  last.text += text.slice(end)
  return {
    bullets: [...bullets.slice(0, index), ...added, ...bullets.slice(index + 1)],
    index: index + added.length - 1,
    caret,
  }
}

/**
 * The outline as nested blocks for `insertBatchBlock`. Blank bullets at the end (left by a last
 * `Enter`) are dropped, so an outline without any text is `[]`.
 */
export function outlineToBlocks(bullets: Outline): OutlineBlock[] {
  let count = bullets.length
  while (count > 0 && !bullets[count - 1].text.trim()) count--
  const roots: OutlineBlock[] = []
  /** The last block at each depth. */
  const path: OutlineBlock[] = []
  for (const { text, depth } of bullets.slice(0, count)) {
    const block: OutlineBlock = { content: text.trimEnd() }
    path.length = depth
    if (depth === 0) roots.push(block)
    else (path[depth - 1].children ??= []).push(block)
    path[depth] = block
  }
  return roots
}
