import type { BlockEntity, BlockUUIDTuple } from '@logseq/libs/dist/LSPlugin'
import { toWikiLink } from '../model/naming'
import type { Priority, TaskRecord } from '../model/types'
import { moveBlocksToPageEnd } from './blockMove'
import { GraphChangedError, isGraphChangedError } from './graphChanged'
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
  parentTask?: string | null
  /** The block's other properties (`parseBlockForPromotion`), kept as page properties. */
  inheritedPropertyLines?: string[]
  moveChildren: boolean
  remainingBodyLines?: string[]
}

/** Direct child UUIDs of a block, whether expanded (`BlockEntity`) or `['uuid', uuid]` tuples. */
function childUuidsOf(children: Array<BlockEntity | BlockUUIDTuple> | undefined): string[] {
  if (!Array.isArray(children)) return []
  const uuids: string[] = []
  for (const child of children) {
    const uuid = Array.isArray(child) ? (child[0] === 'uuid' ? child[1] : null) : child?.uuid
    if (typeof uuid === 'string' && uuid) uuids.push(uuid)
  }
  return uuids
}

/**
 * Promotes `blockUuid` to a new Task page and replaces it with a link to that page.
 *
 * With `moveChildren`, the block's direct children (with their nested subtrees) are moved to the
 * end of the Task page via `moveBlocksToPageEnd`, keeping their UUIDs so `((block-ref))`s to them
 * still resolve. The source block is only rewritten to the link after every move is confirmed; on
 * failure (or a graph switch) it is left in place and the error says so.
 */
export async function promoteBlockToTask(
  blockUuid: string,
  opts: PromoteBlockOptions,
  mutations: EntityMutations,
  store: TaskManagerStore
): Promise<{ task: TaskRecord; titleChanged: boolean }> {
  const epoch = store.graphEpoch
  const sourceBlock = await logseq.Editor.getBlock(blockUuid, { includeChildren: true })
  if (!sourceBlock) {
    throw new Error('Source block could not be found.')
  }

  const childUuids = opts.moveChildren ? childUuidsOf(sourceBlock.children) : []
  const { task, titleChanged } = await mutations.createTask({
    title: opts.title,
    status: opts.status,
    project: opts.project,
    priority: opts.priority,
    scheduled: opts.scheduled,
    due: opts.due,
    labels: opts.labels,
    parentTask: opts.parentTask,
    inheritedPropertyLines: opts.inheritedPropertyLines,
    bodyLines: opts.remainingBodyLines,
    // The moved children become the page's notes: no stray empty bullet above them.
    skipInitialBlankBlock: childUuids.length > 0,
  })

  const assertGraph = () => {
    if (store.graphEpoch !== epoch) {
      throw new GraphChangedError(
        `The graph changed while promoting: ${task.ticketId} was created, but the original ` +
          'block was left unchanged.',
        { landed: true }
      )
    }
  }

  if (childUuids.length > 0 && task.uuid) {
    try {
      await moveBlocksToPageEnd(task.uuid, childUuids, { assertCurrent: assertGraph })
    } catch (err) {
      if (isGraphChangedError(err)) throw err
      console.error('[logseq-advanced-task-manager] promote child move failed:', err)
      throw new Error(
        `Created ${task.ticketId}, but could not move the child blocks to it ` +
          `(${err instanceof Error ? err.message : String(err)}). ` +
          'The original block was left unchanged; any children not moved are still under it.'
      )
    }
  }

  assertGraph()
  const linkText = toWikiLink(task.originalName)
  await logseq.Editor.updateBlock(blockUuid, linkText)
  await store.refreshPages([task.originalName])
  return { task, titleChanged }
}
