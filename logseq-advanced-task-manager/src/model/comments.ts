/**
 * Task/Project comments as native Markdown blocks (T-21183; pure, no @logseq/libs or DOM).
 *
 * Comments live on the entity's own page, below one top-level container block:
 *
 *   - ## Comments
 *     latm-comments:: true
 *     - Comment body, possibly
 *       several lines
 *       created:: Dec 4th, 2026 16:45:09
 *       edited:: Dec 4th, 2026 16:45:09
 *
 * - The `latm-comments:: true` property, never the heading text, identifies the container, so a
 *   user's own `## Comments` heading is not mistaken for it. Only top-level blocks count.
 * - Every direct child of a container is one comment, blank ones included, so the count read by
 *   the startup query (which never loads bodies) always equals the number of loaded comments.
 * - Normally there is one container. Sync conflicts can leave several: their comments are read
 *   as one list (document order), and new comments go to the last one, the end of that list.
 *
 * What a body may contain is limited by how Logseq OG re-reads the file (checked against its
 * parser, mldoc 1.6.3). Outside a fenced code block, a line starting with `- ` or `# ` starts a new
 * block, and a `key:: value` line becomes a block property. `normalizeCommentBody` and
 * `serializeCommentContent` therefore rewrite them:
 * - `- ` → `• ` (visible and permanent);
 * - `# ` and `key::` get a zero-width space, which `parseCommentContent` removes again, so they
 *   round-trip exactly as typed. So does `- ` in code below a list, where fences don't protect it;
 * - so does a task marker (`TODO`, `Done`, ...) at the start of the body, which would make the
 *   comment a task: for Logseq, for linked `TODO` sync and for the Hub's Logseq TODOs pane.
 */

import { parseTimestamp } from './dates'

/** Property marking the container block; also the page the startup query finds it by. */
export const COMMENTS_MARKER_KEY = 'latm-comments'

/** No `collapsed::`: whether the section is collapsed is view state (`data/commentsCollapse.ts`). */
export const COMMENTS_CONTAINER_CONTENT = `## Comments\n${COMMENTS_MARKER_KEY}:: true`

/** One comment, as read from (or just written to) its block. */
export interface CommentRecord {
  /** The comment's block uuid. */
  uuid: string
  /** Markdown body without its property lines; may be empty (a blank block added by hand). */
  body: string
  /** `created::` as stored (second precision), or `null` when the block has none. */
  createdAt: string | null
  /** `edited::` as stored; differs from `createdAt` once the comment was edited. */
  editedAt: string | null
}

/** What every Task/Project record knows about its comments without loading them. */
export interface CommentsSummary {
  commentCount: number
  /** The container block (`primaryContainerUuid` of several), or `null` when the page has none. */
  commentsBlockUuid: string | null
}

export const NO_COMMENTS: Readonly<CommentsSummary> = Object.freeze({
  commentCount: 0,
  commentsBlockUuid: null,
})

/** Minimal block shape read from `Editor.getPageBlocksTree`. */
export interface CommentBlockNode {
  uuid?: string
  content?: string | null
  children?: ReadonlyArray<unknown> | null
}

export interface CommentsContainer {
  uuid: string
  /** The comment blocks, in document order. */
  children: CommentBlockNode[]
}

export interface ParsedCommentContent {
  body: string
  createdAt: string | null
  editedAt: string | null
  /** Every property line in document order, verbatim apart from surrounding whitespace. */
  propertyLines: string[]
}

const ZWSP = '\u200b'
/** Logseq's parser accepts any key without spaces or colons, followed by a space or line end. */
const PROPERTY_LINE_RE = /^\s*([^\s:]+)::(?:\s+(.*))?$/
const PROPERTY_PREFIX_RE = /^(\s*[^\s:]+):(:(?:\s|$))/
const ESCAPED_PROPERTY_PREFIX_RE = /^(\s*[^\s:]+):\u200b(:(?:\s|$))/
/** `# ` and `- `, which start a new block. */
const BLOCK_PREFIX_RE = /^(\s*)((?:#+|-)(?:\s|$))/
const ESCAPED_BLOCK_PREFIX_RE = /^(\s*)\u200b((?:#+|-)(?:\s|$))/
/** mldoc's task markers, in any case, because the plugin's own (`model/legacy.ts`) ignore it. */
const TASK_MARKER =
  '(?:TODO|DOING|DONE|LATER|NOW|WAITING|WAIT|STARTED|IN-PROGRESS|CANCELED|CANCELLED)\\b'
const TASK_MARKER_PREFIX_RE = new RegExp(`^(\\s*)(?=${TASK_MARKER})`, 'i')
const ESCAPED_TASK_MARKER_PREFIX_RE = new RegExp(`^(\\s*)${ZWSP}(?=${TASK_MARKER})`, 'i')
const BULLET_PREFIX_RE = /^(\s*)-(?=[ \t]|$)/
const FENCE_RE = /^\s*(?:```|~~~)/
/**
 * Lists, quotes and footnotes swallow the lines after them, blank lines included for a list: a
 * property line there is not read as one, and a code fence does not protect its lines.
 */
const SWALLOWS_NEXT_LINES_RE = /^\s*(?:[*+]\s|\d+\.\s|>|\[\^[^\]]+\]:)/
const QUOTE_RE = /^\s*>\s*\S/

function splitLines(text: string): string[] {
  return text.split(/\r\n?|\n/)
}

/**
 * The closed fenced code blocks among `lines` (indexes of their delimiter lines), as Logseq's
 * parser sees them: the first later line starting with either marker closes a fence, and an
 * unclosed fence is plain text.
 */
export function findCodeFences(lines: readonly string[]): Array<{ open: number; close: number }> {
  const fences: Array<{ open: number; close: number }> = []
  for (let i = 0; i < lines.length; i++) {
    if (!FENCE_RE.test(lines[i])) continue
    let close = i + 1
    while (close < lines.length && !FENCE_RE.test(lines[close])) close++
    if (close === lines.length) break
    fences.push({ open: i, close })
    i = close
  }
  return fences
}

/** For each line, whether it is part of a closed fenced code block (delimiters included). */
function fencedLines(lines: readonly string[]): boolean[] {
  const fenced = lines.map(() => false)
  for (const { open, close } of findCodeFences(lines)) fenced.fill(true, open, close + 1)
  return fenced
}

/**
 * Drops blank lines around `lines`, trailing whitespace, and the indent all lines share, so that
 * they stay aligned with each other. At least one line, `''` when all are blank.
 */
function trimBody(lines: readonly string[]): string[] {
  const trimmed = lines.map((line) => line.trimEnd())
  while (trimmed.length > 1 && !trimmed[trimmed.length - 1]) trimmed.pop()
  const start = trimmed.findIndex((line) => line !== '')
  if (start === -1) return ['']
  const body = trimmed.slice(start)
  let indent = /^\s*/.exec(body[0])![0]
  for (const line of body) {
    while (line && !line.startsWith(indent)) indent = indent.slice(0, -1)
  }
  return body.map((line) => line.slice(indent.length))
}

/** The lines of `normalizeCommentBody(raw)`, and which of them are fenced code. */
function normalizeLines(raw: string): { lines: string[]; fenced: boolean[] } {
  const lines = trimBody(splitLines(raw))
  const fenced = fencedLines(lines)
  return {
    lines: lines.map((line, i) => (fenced[i] ? line : line.replace(BULLET_PREFIX_RE, '$1•'))),
    fenced,
  }
}

/**
 * The body a comment typed as `raw` is saved and shown with: `\n` line ends, no surrounding blank
 * lines or shared indent, and leading `- ` turned into `• ` outside code. Empty when there is
 * nothing to save.
 */
export function normalizeCommentBody(raw: string): string {
  return normalizeLines(raw).lines.join('\n')
}

/**
 * Splits a comment block's content into its body and property lines. Properties are found
 * wherever they are outside code: Logseq itself inserts `id::` right after the first line.
 */
export function parseCommentContent(content: string | null | undefined): ParsedCommentContent {
  const lines = splitLines(content ?? '')
  const fenced = fencedLines(lines)
  const propertyLines: string[] = []
  const bodyLines = lines.filter((line, i) => {
    if (fenced[i] || !PROPERTY_LINE_RE.test(line)) return true
    propertyLines.push(line.trim())
    return false
  })
  const unescaped = bodyLines.map((line) =>
    line.replace(ESCAPED_PROPERTY_PREFIX_RE, '$1:$2').replace(ESCAPED_BLOCK_PREFIX_RE, '$1$2')
  )
  return {
    body: trimBody(unescaped).join('\n').replace(ESCAPED_TASK_MARKER_PREFIX_RE, '$1'),
    createdAt: propertyValue(propertyLines, 'created'),
    editedAt: propertyValue(propertyLines, 'edited'),
    propertyLines,
  }
}

/** The first non-empty value of `key` (lower case) in `lines`. */
function propertyValue(lines: readonly string[], key: string): string | null {
  for (const line of lines) {
    const match = PROPERTY_LINE_RE.exec(line)
    if (match?.[1].toLowerCase() === key && match[2]?.trim()) return match[2].trim()
  }
  return null
}

/**
 * Block content for a comment with this `body` (run through `normalizeCommentBody`) and these
 * property lines. They follow the body, but go first when it:
 * - has a list, quote or footnote: Logseq would read lines after those as part of it and lose the
 *   comment's `id::` on re-index;
 * - starts with fenced code: Logseq inserts `id::` after the first line, which would be in the code;
 * - starts with an indented line: a block's first line loses its indent on re-index.
 */
function serializeCommentContent(body: string, propertyLines: readonly string[]): string {
  const { lines, fenced } = normalizeLines(body)
  const swallowsFrom = lines.findIndex((line, i) => !fenced[i] && SWALLOWS_NEXT_LINES_RE.test(line))
  const escaped = lines.map((line, i) =>
    fenced[i] && (swallowsFrom === -1 || i < swallowsFrom)
      ? line
      : line
          .replace(PROPERTY_PREFIX_RE, `$1:${ZWSP}$2`)
          .replace(BLOCK_PREFIX_RE, `$1${ZWSP}$2`)
  )
  escaped[0] = escaped[0].replace(TASK_MARKER_PREFIX_RE, `$1${ZWSP}`)
  const propertiesFirst = swallowsFrom !== -1 || fenced[0] || /^\s/.test(lines[0])
  return (propertiesFirst ? [...propertyLines, ...escaped] : [...escaped, ...propertyLines]).join('\n')
}

/** Block content for a new comment written at `timestamp`. */
export function newCommentContent(body: string, timestamp: string): string {
  return serializeCommentContent(body, [`created:: ${timestamp}`, `edited:: ${timestamp}`])
}

/**
 * `content` with its body replaced and `edited::` set to `timestamp`. `created::`, `id::` and any
 * other property line are kept as they are, in order.
 */
export function editedCommentContent(content: string, body: string, timestamp: string): string {
  const { propertyLines } = parseCommentContent(content)
  const stamp = `edited:: ${timestamp}`
  const isEdited = (line: string) => PROPERTY_LINE_RE.exec(line)?.[1].toLowerCase() === 'edited'
  const at = propertyLines.findIndex(isEdited)
  const next = propertyLines.filter((line, i) => i === at || !isEdited(line))
  if (at === -1) next.push(stamp)
  else next[at] = stamp
  return serializeCommentContent(body, next)
}

/**
 * Whether `content` is a comments container's: it holds the `latm-comments:: true` property. In a
 * quote, which runs to the next blank line, that line is text. Below a list it counts, although
 * Logseq may stop reading it as a property on re-index: `host/commentsBlock.ts` hides a block whose
 * rendered properties include the marker, so refusing one here could leave its comments shown nowhere.
 */
export function isCommentsContainerContent(content: string | null | undefined): boolean {
  if (!content?.toLowerCase().includes(COMMENTS_MARKER_KEY)) return false
  const lines = splitLines(content)
  const fenced = fencedLines(lines)
  let inQuote = false
  const properties = lines.filter((line, i) => {
    if (!line.trim()) inQuote = false
    else if (!fenced[i] && QUOTE_RE.test(line)) inQuote = true
    return !fenced[i] && !inQuote
  })
  return propertyValue(properties, COMMENTS_MARKER_KEY)?.toLowerCase() === 'true'
}

function isBlockNode(value: unknown): value is CommentBlockNode {
  // Unexpanded children come as `["uuid", "..."]` tuples.
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The comments containers among a page's top-level `blocks`, in document order. */
export function findCommentsContainers(
  blocks: ReadonlyArray<CommentBlockNode> | null | undefined
): CommentsContainer[] {
  const containers: CommentsContainer[] = []
  for (const block of blocks ?? []) {
    if (!block?.uuid || !isCommentsContainerContent(block.content)) continue
    containers.push({ uuid: block.uuid, children: (block.children ?? []).filter(isBlockNode) })
  }
  return containers
}

export function toCommentRecord(uuid: string, content: string | null | undefined): CommentRecord {
  const { body, createdAt, editedAt } = parseCommentContent(content)
  return { uuid, body, createdAt, editedAt }
}

/** Every comment in a page's `containers`, oldest first (document order). */
export function readComments(containers: ReadonlyArray<CommentsContainer>): CommentRecord[] {
  return containers.flatMap((container) =>
    container.children.map((child) => toCommentRecord(child.uuid ?? '', child.content))
  )
}

/**
 * The container that stands for a page's comments: the lowest uuid, so that the startup query,
 * which can't see their order on the page, picks the same one as a read of the page. Letter case
 * is ignored, as in `sameUuid`.
 */
export function primaryContainerUuid(uuids: readonly string[]): string | null {
  if (uuids.length === 0) return null
  return uuids.reduce((min, uuid) => (uuid.toLowerCase() < min.toLowerCase() ? uuid : min))
}

export function summarizeComments(containers: ReadonlyArray<CommentsContainer>): CommentsSummary {
  return {
    commentCount: containers.reduce((sum, c) => sum + c.children.length, 0),
    commentsBlockUuid: primaryContainerUuid(containers.map((c) => c.uuid)),
  }
}

/** One step of `planCommentMerge`: where the comment `uuid` goes. */
export interface CommentMove {
  uuid: string
  /** The comment to place it next to, or `null` for the first one of an empty container. */
  anchorUuid: string | null
  /** Directly before the anchor instead of directly after it. */
  before: boolean
}

/**
 * The moves, in order, that merge the comments of other containers (`incoming`, one list per
 * container) into the list `target`, oldest first by `created::`. Comments already in `target` stay
 * where they are, and those written in the same second keep `target`'s first. A comment without a
 * readable `created::` counts as written right after the one above it, so it stays with that one.
 */
export function planCommentMerge(
  target: ReadonlyArray<CommentBlockNode>,
  incoming: ReadonlyArray<ReadonlyArray<CommentBlockNode>>,
  dateFormat?: string
): CommentMove[] {
  const timed = (nodes: ReadonlyArray<CommentBlockNode>): Array<{ uuid: string; time: number }> => {
    let time = -Infinity
    return nodes.flatMap(({ uuid, content }) => {
      const created = parseTimestamp(parseCommentContent(content).createdAt, undefined, dateFormat)
      time = created?.getTime() ?? time
      return uuid ? [{ uuid, time }] : []
    })
  }

  const list = timed(target)
  const moves: CommentMove[] = []
  for (const comment of incoming.flatMap(timed)) {
    const later = list.findIndex((other) => other.time > comment.time)
    const at = later === -1 ? list.length : later
    const anchor = list[at - 1] ?? list[at]
    moves.push({
      uuid: comment.uuid,
      anchorUuid: anchor?.uuid ?? null,
      before: at === 0 && anchor !== undefined,
    })
    list.splice(at, 0, comment)
  }
  return moves
}
