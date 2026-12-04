import type { BlockEntity } from '@logseq/libs/dist/LSPlugin'
import { isPluginMetadataBlockContent } from '../model/orderBlock'

export interface MoveBlocksOptions {
  /**
   * Called before every write (the temporary anchor and each `moveBlock`). Throw from it (e.g. a
   * `GraphChangedError` once `store.graphEpoch` moved on) to stop before the next write lands in
   * a different graph.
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
 * - Blocks land after the last top-level block that is not a plugin metadata comment block
 *   (`latm-status-history` / `latm-order`), i.e. above the page's trailing hidden blocks. When the
 *   page holds only such blocks, the first moved block goes before the first of them.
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
  // Moved blocks are user notes: keep them above the page's hidden metadata block(s).
  let anchorUuid: string | null = null
  for (let i = topLevel.length - 1; i >= 0; i--) {
    const blk = topLevel[i]
    if (blk?.uuid && !isPluginMetadataBlockContent(blk.content)) {
      anchorUuid = blk.uuid
      break
    }
  }
  // Only metadata blocks on the page: put the first moved block before the first of them.
  let firstMoveBefore = false
  if (!anchorUuid) {
    const firstHistory = topLevel.find((blk) => typeof blk?.uuid === 'string' && blk.uuid)
    if (firstHistory) {
      anchorUuid = firstHistory.uuid
      firstMoveBefore = true
    }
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
      await logseq.Editor.moveBlock(srcUuid, anchorUuid, {
        before: firstMoveBefore,
        children: false,
      })
      firstMoveBefore = false
      anchorUuid = srcUuid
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
