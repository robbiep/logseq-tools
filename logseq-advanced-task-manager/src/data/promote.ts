import type { BlockEntity, BlockUUIDTuple, IBatchBlock } from '@logseq/libs/dist/LSPlugin'
import { toWikiLink } from '../model/naming'
import type { Priority, TaskRecord } from '../model/types'
import type { EntityMutations } from './mutations'
import type { TaskManagerStore } from './store'

export interface PromoteBlockOptions {
  title: string
  status: string
  project: string | null
  priority: Priority | null
  scheduled: string | null
  due: string | null
  labels: string[]
  moveChildren: boolean
  remainingBodyLines?: string[]
}

function isUuidTuple(node: BlockEntity | BlockUUIDTuple): node is BlockUUIDTuple {
  return Array.isArray(node) && node[0] === 'uuid'
}

async function toBatchBlockTree(
  children: Array<BlockEntity | BlockUUIDTuple> | undefined
): Promise<{ batch: IBatchBlock[]; childUuids: string[] }> {
  const batch: IBatchBlock[] = []
  const childUuids: string[] = []
  if (!Array.isArray(children) || children.length === 0) {
    return { batch, childUuids }
  }

  for (const child of children) {
    let resolved: BlockEntity | null = null
    if (isUuidTuple(child)) {
      resolved = await logseq.Editor.getBlock(child[1], { includeChildren: true })
    } else {
      resolved = child
    }
    if (!resolved) continue
    childUuids.push(resolved.uuid)
    const nested = await toBatchBlockTree(resolved.children)
    batch.push({
      content: resolved.content ?? '',
      children: nested.batch.length > 0 ? nested.batch : undefined,
    })
  }

  return { batch, childUuids }
}

/** True when `actual` reproduces the nested children shape of `expected` (content may differ). */
function matchesBatchShape(actual: BlockEntity | undefined, expected: IBatchBlock): boolean {
  if (!actual?.uuid) return false
  const expectedChildren = expected.children ?? []
  const actualChildren = Array.isArray(actual.children) ? actual.children : []
  if (actualChildren.length !== expectedChildren.length) return false
  return expectedChildren.every((child, idx) => {
    const node = actualChildren[idx]
    return !isUuidTuple(node) && matchesBatchShape(node, child)
  })
}

/**
 * Confirms an `insertBatchBlock` write. A non-empty array result is trusted and an empty one is a
 * failure. Logseq OG may resolve `null` even on success, so a `null`/`undefined` result is
 * confirmed by reading the page back: the blocks after `anchorUuid` (or the anchor's own children
 * when `asChildren`) must reproduce the batch's nested shape.
 */
async function confirmBatchInserted(
  result: BlockEntity[] | null | undefined,
  pageUuid: string,
  anchorUuid: string,
  batch: IBatchBlock[],
  asChildren: boolean
): Promise<void> {
  if (Array.isArray(result)) {
    if (result.length === 0) throw new Error('insertBatchBlock inserted no blocks')
    return
  }
  const tree = await logseq.Editor.getPageBlocksTree(pageUuid)
  const anchorIdx = Array.isArray(tree) ? tree.findIndex((b) => b?.uuid === anchorUuid) : -1
  if (!tree || anchorIdx < 0) {
    throw new Error('could not read back the copied blocks')
  }
  const anchor = tree[anchorIdx]
  const written: Array<BlockEntity | BlockUUIDTuple> = asChildren
    ? Array.isArray(anchor.children)
      ? anchor.children
      : []
    : tree.slice(anchorIdx + 1, anchorIdx + 1 + batch.length)
  const ok =
    written.length >= batch.length &&
    batch.every((item, idx) => {
      const node = written[idx]
      return !isUuidTuple(node) && matchesBatchShape(node, item)
    })
  if (!ok) throw new Error('the copied blocks did not match the source subtree')
}

/**
 * Appends `batch` (with every nested `children` subtree) after the last top-level block of
 * `pageUuid`. Rejects if any write throws or cannot be confirmed, so callers must only delete the
 * source blocks after this resolves.
 *
 * When `getPageBlocksTree` yields no anchor (a transient `null`/`[]` right after page creation),
 * the first item is appended via `appendBlockInPage` to obtain an anchor, then its children and
 * the remaining top-level items are inserted relative to it, so nested subtrees are never dropped.
 */
async function copyBatchToPageEnd(pageUuid: string, batch: IBatchBlock[]): Promise<void> {
  const pageBlocks = await logseq.Editor.getPageBlocksTree(pageUuid)
  const anchorBlock = pageBlocks?.[pageBlocks.length - 1]
  if (anchorBlock?.uuid) {
    const res = await logseq.Editor.insertBatchBlock(anchorBlock.uuid, batch, { sibling: true })
    await confirmBatchInserted(res, pageUuid, anchorBlock.uuid, batch, false)
    return
  }

  const [first, ...rest] = batch
  const firstBlock = await logseq.Editor.appendBlockInPage(pageUuid, first.content)
  if (!firstBlock?.uuid) {
    throw new Error('appendBlockInPage did not create a block')
  }
  if (first.children && first.children.length > 0) {
    const res = await logseq.Editor.insertBatchBlock(firstBlock.uuid, first.children, {
      sibling: false,
    })
    await confirmBatchInserted(res, pageUuid, firstBlock.uuid, first.children, true)
  }
  if (rest.length > 0) {
    const res = await logseq.Editor.insertBatchBlock(firstBlock.uuid, rest, { sibling: true })
    await confirmBatchInserted(res, pageUuid, firstBlock.uuid, rest, false)
  }
}

export async function promoteBlockToTask(
  blockUuid: string,
  opts: PromoteBlockOptions,
  mutations: EntityMutations,
  store: TaskManagerStore
): Promise<{ task: TaskRecord; titleChanged: boolean }> {
  const sourceBlock = await logseq.Editor.getBlock(blockUuid, { includeChildren: true })
  if (!sourceBlock) {
    throw new Error('Source block could not be found.')
  }

  const { task, titleChanged } = await mutations.createTask({
    title: opts.title,
    status: opts.status,
    project: opts.project,
    priority: opts.priority,
    scheduled: opts.scheduled,
    due: opts.due,
    labels: opts.labels,
    bodyLines: opts.remainingBodyLines,
  })

  if (opts.moveChildren && Array.isArray(sourceBlock.children) && sourceBlock.children.length > 0) {
    const { batch, childUuids } = await toBatchBlockTree(sourceBlock.children)
    if (batch.length > 0 && task.uuid) {
      // Source children are removed only after the whole subtree is confirmed on the task page;
      // on any failure they stay untouched and the source block is not replaced with a link.
      try {
        await copyBatchToPageEnd(task.uuid, batch)
      } catch (err) {
        console.error('[logseq-advanced-task-manager] promote child copy failed:', err)
        throw new Error(
          `Created ${task.ticketId}, but could not copy the child blocks to it ` +
            `(${err instanceof Error ? err.message : String(err)}). ` +
            'The original block and its children were left unchanged.'
        )
      }
      for (const childUuid of childUuids) {
        try {
          await logseq.Editor.removeBlock(childUuid)
        } catch {
          // Child may already have been removed
        }
      }
    }
  }

  const linkText = toWikiLink(task.originalName)
  await logseq.Editor.updateBlock(blockUuid, linkText)
  await store.refreshPages([task.originalName])
  return { task, titleChanged }
}
