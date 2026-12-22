import type { BlockEntity } from '@logseq/libs/dist/LSPlugin'
import {
  findCommentsContainers,
  isCommentsContainerContent,
  planCommentMerge,
  type CommentsContainer,
} from '../model/comments'
import { sameUuid } from './uuid'

export interface MoveBlocksOptions {
  /**
   * Called before every write (the temporary anchor and each `moveBlock`), and after
   * `moveCommentsToPage` read the page. Throw from it (e.g. a `GraphChangedError` once
   * `store.graphEpoch` moved on) to stop before the next write lands in a different graph.
   */
  assertCurrent?: () => void
}

/**
 * Moves the top-level blocks `sourceBlockUuids` (each with its whole nested subtree) to the end of
 * the notes on `targetPageId` (page uuid or name), in order, with `logseq.Editor.moveBlock`. Unlike the old
 * `insertBatchBlock` copy + `removeBlock`, every moved block keeps its UUID, so `((block-ref))`s
 * elsewhere in the graph and block-level properties survive.
 *
 * Verified live on Logseq OG (S0.2 check #2): `moveBlock(src, target, { before: false,
 * children: false })` places `src` and its subtree right after `target` as a sibling, across
 * pages, with all UUIDs intact. `children: true` would nest it under `target` instead.
 *
 * - Blocks land after the page's last top-level block, or directly above its `## Comments` block
 *   (`model/comments.ts`), so the page stays ordered as properties, notes, comments.
 * - The target page must exist; it is never created (an unknown name throws).
 * - When the page has no top-level block to anchor on (a transient `null`/`[]` tree right after
 *   creation), a temporary empty anchor is appended and removed again once the moves finish.
 * - After the moves, each block is read back and must sit on the target page; otherwise this
 *   throws. Callers must only delete or rewrite the source (a duplicate page, the promoted block)
 *   after this resolves. A throw midway leaves already-moved blocks on the target page (nothing is
 *   lost, UUIDs intact) and the rest where they were.
 */
export async function moveBlocksToPageEnd(
  targetPageId: string,
  sourceBlockUuids: string[],
  opts: MoveBlocksOptions = {}
): Promise<void> {
  if (sourceBlockUuids.length === 0) return
  const assertCurrent = opts.assertCurrent ?? (() => {})

  const targetPage = await logseq.Editor.getPage(targetPageId)
  if (!targetPage?.uuid) {
    throw new Error(`target page "${targetPageId}" was not found`)
  }

  const targetBlocks = await logseq.Editor.getPageBlocksTree(targetPage.uuid)
  const topLevel = Array.isArray(targetBlocks) ? targetBlocks : []
  const commentsAt = topLevel.findIndex((blk) => isCommentsContainerContent(blk?.content))
  const notes = commentsAt === -1 ? topLevel : topLevel.slice(0, commentsAt)
  let anchorUuid: string | null = notes.filter((blk) => blk?.uuid).at(-1)?.uuid ?? null
  // Nothing above the comments: the first block goes before them, the rest after that one.
  let before = false
  if (!anchorUuid && commentsAt !== -1) {
    anchorUuid = topLevel[commentsAt]?.uuid ?? null
    before = anchorUuid !== null
  }
  let tempAnchorUuid: string | null = null
  if (!anchorUuid) {
    assertCurrent()
    const tempAnchor = await logseq.Editor.appendBlockInPage(targetPage.uuid, '')
    if (!tempAnchor?.uuid) {
      throw new Error('could not create an anchor block on the target page')
    }
    tempAnchorUuid = tempAnchor.uuid
    anchorUuid = tempAnchorUuid
  }

  try {
    for (const srcUuid of sourceBlockUuids) {
      assertCurrent()
      await logseq.Editor.moveBlock(srcUuid, anchorUuid, { before, children: false })
      anchorUuid = srcUuid
      before = false
    }
  } finally {
    // Moves are siblings of the anchor (`children: false`), so it never owns moved blocks and is
    // safe to drop whether or not every move succeeded.
    if (tempAnchorUuid) {
      try {
        await logseq.Editor.removeBlock(tempAnchorUuid)
      } catch (err) {
        console.warn('[logseq-advanced-task-manager] could not remove temporary anchor block:', err)
      }
    }
  }

  for (const srcUuid of sourceBlockUuids) {
    const moved: BlockEntity | null = await logseq.Editor.getBlock(srcUuid)
    if (!moved || moved.page?.id !== targetPage.id) {
      throw new Error('the moved blocks could not be confirmed on the target page')
    }
  }
}

/**
 * Moves every comment of `sources` (another page's comments containers) into the one container of
 * `targetPageUuid`, oldest first by `created::`, and resolves that container as read back. Moved
 * with `moveBlock`, so each comment keeps its uuid, timestamps and nested blocks.
 *
 * - A page without a container gets the first source container itself, at its end.
 * - Further containers of the target page (a sync conflict) are merged and removed as well.
 * - Emptied source containers stay behind: the caller deletes their page.
 * - Throws when the target can't be read or a comment is not confirmed in the container; as with
 *   `moveBlocksToPageEnd`, whatever was moved by then stays moved and nothing is lost.
 */
export async function moveCommentsToPage(
  targetPageUuid: string,
  sources: ReadonlyArray<CommentsContainer>,
  opts: MoveBlocksOptions & { dateFormat?: string } = {}
): Promise<CommentsContainer | null> {
  if (sources.length === 0) return null
  const assertCurrent = opts.assertCurrent ?? (() => {})
  const readContainers = async (): Promise<CommentsContainer[]> => {
    const tree = await logseq.Editor.getPageBlocksTree(targetPageUuid)
    assertCurrent()
    if (!Array.isArray(tree)) throw new Error('the target page could not be read')
    return findCommentsContainers(tree)
  }

  const own = await readContainers()
  let target = own[0]
  let others = [...own.slice(1), ...sources]
  if (!target) {
    await moveBlocksToPageEnd(targetPageUuid, [sources[0].uuid], opts)
    target = sources[0]
    others = sources.slice(1)
  }

  const moves = planCommentMerge(
    target.children,
    others.map((container) => container.children),
    opts.dateFormat
  )
  for (const { uuid, anchorUuid, before } of moves) {
    assertCurrent()
    await logseq.Editor.moveBlock(uuid, anchorUuid ?? target.uuid, {
      before,
      children: anchorUuid === null,
    })
  }

  const after = await readContainers()
  const merged = after.find((container) => sameUuid(container.uuid, target.uuid))
  const leftovers = after.filter((container) => container !== merged)
  if (
    !merged ||
    leftovers.some((container) => container.children.length > 0) ||
    [...target.children, ...moves].some(
      ({ uuid }) => uuid && !merged.children.some((child) => sameUuid(child.uuid, uuid))
    )
  ) {
    throw new Error('the moved comments could not be confirmed on the target page')
  }
  for (const { uuid } of leftovers) {
    assertCurrent()
    await logseq.Editor.removeBlock(uuid)
  }
  return merged
}
