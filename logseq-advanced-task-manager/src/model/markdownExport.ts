/**
 * Pure Markdown export helpers for Task and Project pages (U-99).
 *
 * Serializes a page's name and Logseq block tree into clean Markdown for clipboard copy, with or
 * without Block 1's raw `key:: value` properties.
 */

import { COMMENTS_MARKER_KEY, isCommentsContainerContent, parseCommentContent } from './comments'
import { isLatmBlock1Line } from './latmBlock1'
import { findTopLevelWikiLinks, parseEntityPageName } from './naming'
import { isPropertiesBlock } from './properties'

export interface MarkdownBlockNode {
  content?: string | null
  children?: ReadonlyArray<unknown> | null
}

export interface EntityMarkdownOptions {
  includeProperties?: boolean
}

interface NormalizedBlock {
  lines: string[]
  children: NormalizedBlock[]
}

const ENTITY_NAMESPACE_PREFIX_RE = /^(?:Tasks|Projects)\//i
const INTERNAL_BLOCK_LINE_RE = new RegExp(`^\\s*(?:id|collapsed|${COMMENTS_MARKER_KEY})::`, 'i')

/**
 * Strips the page's namespace/hierarchy prefix for use in an H1 heading.
 *
 * For Task/Project pages (`Tasks/(T-1) Task 1`, `Projects/(P-2) Q4 Launch`), only the leading
 * `Tasks/` or `Projects/` prefix is removed so slashes inside wiki-links in the title are kept.
 * For other hierarchical names, strips up to the last `/` outside balanced `[[...]]` links.
 */
export function stripPageNamespace(pageName: string): string {
  const trimmed = (pageName ?? '').trim()
  if (!trimmed) return ''

  if (parseEntityPageName(trimmed)) {
    return trimmed.replace(ENTITY_NAMESPACE_PREFIX_RE, '')
  }

  const links = findTopLevelWikiLinks(trimmed)
  let lastSlash = -1
  let linkIdx = 0
  for (let i = 0; i < trimmed.length; i++) {
    while (linkIdx < links.length && i >= links[linkIdx].end) linkIdx++
    const inLink = linkIdx < links.length && i >= links[linkIdx].start && i < links[linkIdx].end
    if (!inLink && trimmed[i] === '/') lastSlash = i
  }
  return lastSlash >= 0 ? trimmed.slice(lastSlash + 1).trim() : trimmed
}

function extractBlock1PropertyLines(content: string): string[] {
  return content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(
      (line) => line.length > 0 && !isLatmBlock1Line(line) && !INTERNAL_BLOCK_LINE_RE.test(line)
    )
}

function stripInternalBlockLines(content: string): string[] {
  return content.split(/\r?\n/).filter((line) => !INTERNAL_BLOCK_LINE_RE.test(line))
}

/** A comment as it was typed, without the stored escapes, and its properties always below it. */
function commentLines(content: string): string[] {
  const { body, propertyLines } = parseCommentContent(content)
  return [
    ...(body ? body.split('\n') : []),
    ...propertyLines.filter((line) => !INTERNAL_BLOCK_LINE_RE.test(line)),
  ]
}

/** Only a top-level block can be a comments container; its direct children are the comments. */
function normalizeBlock(
  node: MarkdownBlockNode,
  role: 'top-level' | 'comment' | 'nested'
): NormalizedBlock {
  const content = node.content ?? ''
  const isContainer = role === 'top-level' && isCommentsContainerContent(content)
  const rawChildren = Array.isArray(node.children) ? node.children : []
  const children = rawChildren
    .filter((c): c is MarkdownBlockNode => typeof c === 'object' && c !== null && 'content' in c)
    .map((child) => normalizeBlock(child, isContainer ? 'comment' : 'nested'))
  return {
    lines: role === 'comment' ? commentLines(content) : stripInternalBlockLines(content),
    children,
  }
}

function formatBlock(block: NormalizedBlock, depth: number, out: string[]): void {
  const indent = '  '.repeat(depth)
  const firstLine = block.lines[0] ?? ''
  out.push(firstLine ? `${indent}- ${firstLine}` : `${indent}-`)
  for (let i = 1; i < block.lines.length; i++) {
    const line = block.lines[i]
    out.push(line.length > 0 ? `${indent}  ${line}` : '')
  }
  for (const child of block.children) {
    formatBlock(child, depth + 1, out)
  }
}

/**
 * Formats a Task/Project page as Markdown.
 *
 * - Without `includeProperties`: `# <Name without namespace>` followed by the body outline.
 * - With `includeProperties`: same H1, followed directly by Block 1's raw `key:: value` lines
 *   (excluding `<!-- latm: ... -->`), followed by the body outline.
 */
export function formatEntityPageMarkdown(
  pageName: string,
  blocks: ReadonlyArray<MarkdownBlockNode>,
  opts: EntityMarkdownOptions = {}
): string {
  const heading = `# ${stripPageNamespace(pageName)}`
  let propertyLines: string[] = []
  let rawBody: ReadonlyArray<MarkdownBlockNode> = blocks

  if (blocks.length > 0 && isPropertiesBlock(blocks[0].content ?? '')) {
    propertyLines = extractBlock1PropertyLines(blocks[0].content ?? '')
    rawBody = blocks.slice(1)
  }

  const bodyBlocks = rawBody.map((block) => normalizeBlock(block, 'top-level'))
  const isBlankStarterOnly =
    bodyBlocks.length === 1 &&
    bodyBlocks[0].children.length === 0 &&
    bodyBlocks[0].lines.every((line) => line.trim().length === 0)

  const header =
    opts.includeProperties && propertyLines.length > 0
      ? [heading, ...propertyLines].join('\n')
      : heading

  if (bodyBlocks.length === 0 || isBlankStarterOnly) {
    return header
  }

  const bodyLines: string[] = []
  for (const block of bodyBlocks) {
    formatBlock(block, 0, bodyLines)
  }
  return `${header}\n\n${bodyLines.join('\n')}`
}
