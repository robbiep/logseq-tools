import type { BlockEntity } from '@logseq/libs/dist/LSPlugin'
import {
  isUnpromotedLegacyTodo,
  parseLinkedTodoBlock,
  replaceLeadingMarker,
} from '../model/legacy'
import type { LegacyTodoItem, StatusCategory } from '../model/types'
import {
  getPrimaryStatusForCategory,
  markerToTaskCategory,
  resolveStatusDefinition,
  taskCategoryToMarker,
} from '../model/workflows'
import { linkTargetClause } from './linkQuery'
import type { TaskManagerStore } from './store'
import { normalizeUuid } from './uuid'

export type UpdateTaskStatusFn = (
  taskPageName: string,
  newStatus: string,
  opts?: { syncTodos?: boolean }
) => Promise<void>

export class TodoSyncManager {
  private store: TaskManagerStore
  private suppressedKeys = new Map<string, number>()

  constructor(store: TaskManagerStore) {
    this.store = store
  }

  public suppress(key: string, ttlMs = 1500): void {
    this.suppressedKeys.set(key.toLowerCase(), Date.now() + ttlMs)
  }

  public isSuppressed(key: string): boolean {
    const lower = key.toLowerCase()
    const expiresAt = this.suppressedKeys.get(lower)
    if (!expiresAt) return false
    if (Date.now() > expiresAt) {
      this.suppressedKeys.delete(lower)
      return false
    }
    return true
  }

  public async queryLegacyTodos(): Promise<LegacyTodoItem[]> {
    try {
      const rows = (await logseq.DB.datascriptQuery(`
        [:find ?uuid ?marker ?content ?page-orig ?page-name
         :where
         [?b :block/marker ?marker]
         [(contains? #{"TODO" "DOING" "LATER" "NOW" "WAITING"} ?marker)]
         [?b :block/uuid ?uuid]
         [?b :block/content ?content]
         [?b :block/page ?p]
         [?p :block/name ?page-name]
         [?p :block/original-name ?page-orig]]
      `)) as Array<[unknown, string, string, string, string]> | null

      const items: LegacyTodoItem[] = []
      for (const row of rows ?? []) {
        const [rawUuid, marker, content, pageOrig, pageLower] = row
        const uuid = normalizeUuid(rawUuid)
        if (!uuid || !isUnpromotedLegacyTodo(content)) continue
        items.push({
          uuid,
          marker,
          content,
          pageOriginalName: pageOrig || pageLower,
          pageLowerName: (pageLower || '').toLowerCase(),
        })
      }
      return items
    } catch (err) {
      console.error('[logseq-advanced-task-manager] queryLegacyTodos failed:', err)
      return []
    }
  }

  public async syncLinkedTodosForTask(
    taskPageName: string,
    newCategory: StatusCategory
  ): Promise<void> {
    if (!this.store.settings.enableLinkedTodoSync) return
    const targetLower = taskPageName.trim().toLowerCase()
    const targetMarker = taskCategoryToMarker(newCategory)

    try {
      const rows = (await logseq.DB.datascriptQuery(
        `
        [:find ?uuid ?content
         :where
         ${linkTargetClause(targetLower)}
         [?b :block/refs ?p]
         [?b :block/marker ?marker]
         [?b :block/uuid ?uuid]
         [?b :block/content ?content]]
      `
      )) as Array<[unknown, string]> | null

      for (const row of rows ?? []) {
        const uuid = normalizeUuid(row[0])
        const content = row[1]
        if (!uuid || typeof content !== 'string') continue
        const linked = parseLinkedTodoBlock(content)
        if (!linked || linked.taskLowerName !== targetLower) continue
        if (linked.marker === targetMarker) continue

        const nextContent = replaceLeadingMarker(content, targetMarker)
        if (nextContent === content) continue

        this.suppress(`block:${uuid}`)
        this.suppress(`page:${targetLower}`)
        await logseq.Editor.updateBlock(uuid, nextContent)
      }
    } catch (err) {
      console.warn('[logseq-advanced-task-manager] syncLinkedTodosForTask failed:', err)
    }
  }

  public async handleDbChangedBlocks(
    blocks: BlockEntity[],
    updateTaskStatus: UpdateTaskStatusFn
  ): Promise<void> {
    if (!this.store.settings.enableLinkedTodoSync) return
    if (!Array.isArray(blocks) || blocks.length === 0) return

    for (const block of blocks) {
      if (!block?.uuid || typeof block.content !== 'string') continue
      if (this.isSuppressed(`block:${block.uuid}`)) continue

      const linked = parseLinkedTodoBlock(block.content)
      if (!linked) continue
      if (this.isSuppressed(`page:${linked.taskLowerName}`)) continue

      const task = this.store.getTask(linked.taskLowerName)
      if (!task) continue

      const blockCategory = markerToTaskCategory(linked.marker)
      const currentDef = resolveStatusDefinition('task', task.status, this.store.settings)
      if (currentDef.category === blockCategory) {
        // Already in the same semantic category — never clobber custom statuses like "In Review"
        continue
      }
      // The block already shows this status: `Backlog` is written as `TODO`, which reads back as
      // `unstarted`, so any edit of the block would otherwise move the task out of Backlog.
      if (linked.marker === taskCategoryToMarker(currentDef.category)) continue

      const nextStatus = getPrimaryStatusForCategory(blockCategory, this.store.settings)
      this.suppress(`block:${block.uuid}`)
      this.suppress(`page:${task.lowerName}`)
      await updateTaskStatus(task.originalName, nextStatus, { syncTodos: false })
    }
  }
}
