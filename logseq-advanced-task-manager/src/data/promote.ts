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
      const pageBlocks = await logseq.Editor.getPageBlocksTree(task.uuid)
      const anchorBlock = pageBlocks?.[pageBlocks.length - 1]
      if (anchorBlock?.uuid) {
        await logseq.Editor.insertBatchBlock(anchorBlock.uuid, batch, { sibling: true })
      } else {
        for (const item of batch) {
          await logseq.Editor.appendBlockInPage(task.uuid, item.content)
        }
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
