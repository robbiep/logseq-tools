import { collectForbiddenDropTargets } from '../model/hierarchy'
import type { TaskGroup, TaskRecord } from '../model/types'
import type { DragAdapter, DragItem, DropIndicator, KeyboardStep } from './dragReorder'

/**
 * Tasks list adapter for the drag engine (F1.7, `bindDragReorder`): drop semantics of the
 * grouped Tasks list (`renderGroupedList`, also behind Task Header subtasks and Project Header
 * task lists). Keys are task lower names.
 *
 * Pointer drops: before/after a row (top/bottom 28% with subtasks shown, else halves), "inside"
 * a row (middle band: nest), into an expanded parent's children (below the parent, or on its
 * add-subtask row), above the first / below the last root row, or into a group (empty group,
 * cross-group, or a parent change with no row target). Targets that would create a cycle
 * (`collectForbiddenDropTargets`) and drops that keep the current order are rejected.
 * A pointer drop never expands or collapses the target.
 * Keyboard: Up/Down move one row (across groups), Right nests under the previous sibling,
 * Left promotes after the parent; the new parent is expanded so the grabbed row stays visible.
 */

/** Pixel indent per subtask depth in list mode (drag handle 18px + row gap 7px). */
export const LIST_SUBTASK_INDENT_PX = 25

/** Structural view of a rendered task row (`RenderedTaskEntry` in `groupedList.ts`). */
export interface TaskDragEntry {
  lowerName: string
  originalName: string
  ticketId: string
  title: string
  rowEl: HTMLElement
  handleEl: HTMLElement | null
  groupKey: string
  depth: number
  parentLowerName: string | null
  parentOriginalName: string | null
  hasExpandedChildrenArea: boolean
  addSubtaskRowEl: HTMLElement | null
}

/** Structural view of a rendered group (`RenderedGroupEntry` in `groupedList.ts`). */
export interface TaskDragGroup {
  group: TaskGroup
  groupEl: HTMLElement
  entries: readonly TaskDragEntry[]
}

/** A task drop: everything in a `ReorderTasksRequest` except the dragged names. */
export interface TaskDrop {
  targetTaskName: string | null
  position: 'before' | 'after' | 'inside'
  targetGroup: TaskGroup
  targetParentName: string | null
  isCrossGroup: boolean
  isParentChange: boolean
  /**
   * Keyboard moves only: expand the new parent so the grabbed row stays rendered and focused for
   * the next key. Pointer drops leave the parent's expanded / collapsed state as it was.
   */
  expandTargetParent?: boolean
  /**
   * The list is flat (nested subtasks off), so its rows say nothing about parents: the drop changes
   * the order and the group's value only.
   */
  keepParents?: boolean
  /** Pointer drops only. */
  indicator?: DropIndicator
}

export interface TaskDragDeps {
  /** The list container (hit-test bound). */
  container: HTMLElement
  showSubtasks: boolean
  /** Task Header subtask lists: root rows are this task's children. */
  rootParentOriginalName: string | null
  /** Rendered groups / rows in display order (live: in-place patches replace entries). */
  groups(): readonly TaskDragGroup[]
  entries(): readonly TaskDragEntry[]
  /** Rendered row of a task (O(1)), with its group. */
  entry(lowerName: string): { entry: TaskDragEntry; group: TaskDragGroup } | null
  /** Rendered row containing an event target (`null` for read-only context rows). */
  entryForTarget(target: HTMLElement): TaskDragEntry | null
  /** Selected task lower names (dragging a selected row moves every selected row). */
  selected: ReadonlySet<string>
  allTasks(): readonly TaskRecord[]
  /** Latest record of a rendered task (`group.tasks` as last resort). */
  getTaskRecord(lowerName: string, group: TaskGroup): TaskRecord | null
  /** Applies a drop (`onReorderTasks`, or group/parent mutations). */
  commit(req: TaskDrop & { draggedTaskNames: string[] }): void
}

type Rect = { left: number; right: number; width: number; top: number; bottom: number; height: number }

const toRect = (el: HTMLElement): Rect => {
  const r = el.getBoundingClientRect()
  return { left: r.left, right: r.right, width: r.width, top: r.top, bottom: r.bottom, height: r.height }
}

const toItem = (e: TaskDragEntry): DragItem => ({ key: e.lowerName, el: e.rowEl, handle: e.handleEl })

export function createTaskDragAdapter(deps: TaskDragDeps): DragAdapter<TaskDrop> {
  const { container, showSubtasks } = deps
  const rootParentOriginalName = deps.rootParentOriginalName
  const rootParentLowerName = rootParentOriginalName ? rootParentOriginalName.toLowerCase() : null

  // Per-drag state (set by `onDragStart`, cleared by `onDragEnd`).
  let draggingLowerSet = new Set<string>()
  let draggingLowers: string[] = []
  let forbiddenTargetLowers = new Set<string>()
  let sourceGroup: TaskGroup | null = null
  // Element → rendered row/add-row/group lookups for O(1) hit-testing, built once per drag
  // (rows do not change mid-drag; a store re-render ends the drag).
  let rowHitMap = new WeakMap<HTMLElement, { grp: TaskDragGroup; idx: number }>()
  let addRowHitMap = new WeakMap<HTMLElement, { grp: TaskDragGroup; idx: number }>()
  let groupHitMap = new WeakMap<HTMLElement, TaskDragGroup>()
  let groupIndexByLower = new Map<TaskDragGroup, Map<string, number>>()
  // Same-parent sibling orders for the no-op drop check, keyed by group and parent, so
  // dragging within a large group allocates nothing per frame.
  let siblingCache = new Map<string, { curOrder: string[]; movedSibs: string[]; remaining: string[] }>()

  const recordOf = (lower: string): TaskRecord | null =>
    sourceGroup ? deps.getTaskRecord(lower, sourceGroup) : null
  const draggedHasParentOtherThan = (parentLower: string | null): boolean =>
    showSubtasks && draggingLowers.some((n) => (recordOf(n)?.parentTask?.toLowerCase() ?? null) !== parentLower)

  const findTargetGroupEntry = (clientY: number): TaskDragGroup | null => {
    const groups = deps.groups()
    if (groups.length === 0) return null
    let best = groups[0]
    let bestDist = Infinity
    for (const grpEntry of groups) {
      const r = grpEntry.groupEl.getBoundingClientRect()
      if (clientY >= r.top && clientY <= r.bottom) return grpEntry
      const dist = clientY < r.top ? r.top - clientY : clientY - r.bottom
      if (dist < bestDist) {
        bestDist = dist
        best = grpEntry
      }
    }
    return best
  }

  /** Rows `lowers` can't be dropped on: in a flat list a task may go next to its own subtasks. */
  const forbiddenTargets = (lowers: Iterable<string>): Set<string> =>
    showSubtasks ? collectForbiddenDropTargets(lowers, deps.allTasks()) : new Set(lowers)

  /** The row, add-subtask row or group under the pointer, or `undefined` (rect scan). */
  const hitTest = (
    hitEl: HTMLElement | null
  ): { grp: TaskDragGroup; rowIdx: number; addIdx: number } | undefined => {
    const el = hitEl?.closest<HTMLElement>('.latm-task-row, .latm-subtask-quick-add-row, .latm-group')
    if (!el || !container.contains(el)) return undefined
    const row = rowHitMap.get(el)
    if (row) return { grp: row.grp, rowIdx: row.idx, addIdx: -1 }
    const add = addRowHitMap.get(el)
    if (add) return { grp: add.grp, rowIdx: -1, addIdx: add.idx }
    const grp = groupHitMap.get(el)
    return grp ? { grp, rowIdx: -1, addIdx: -1 } : undefined
  }

  /** A drop into the group itself (no row target): cross-group or a parent change only. */
  const groupDrop = (target: TaskDragGroup, isCrossGroup: boolean): TaskDrop | null => {
    const draggedHasDiffParent = draggedHasParentOtherThan(rootParentLowerName)
    if (!isCrossGroup && !draggedHasDiffParent) return null
    return {
      targetGroup: target.group,
      targetTaskName: null,
      position: 'after',
      targetParentName: rootParentOriginalName,
      isCrossGroup,
      isParentChange: draggedHasDiffParent,
      indicator: { group: target.groupEl },
    }
  }

  const resolveDrop = (clientX: number, clientY: number, hitEl: HTMLElement | null): TaskDrop | null => {
    const hit = hitTest(hitEl)
    const targetGrpEntry = hit?.grp ?? findTargetGroupEntry(clientY)
    if (!targetGrpEntry || !sourceGroup) return null

    const isCrossGroup = targetGrpEntry.group.key !== sourceGroup.key
    const entries = targetGrpEntry.entries
    const isParentForbidden = (parentLower: string | null): boolean =>
      Boolean(parentLower && forbiddenTargetLowers.has(parentLower))

    if (entries.length === 0) return groupDrop(targetGrpEntry, isCrossGroup)

    // Rects are read lazily and only for the rows the hit-test needs (S6.4): never a full
    // `getBoundingClientRect()` sweep of the group per frame when `elementFromPoint` works.
    const rowRectCache = new Map<number, Rect>()
    const rowRect = (i: number): Rect => {
      let r = rowRectCache.get(i)
      if (!r) {
        r = toRect(entries[i].rowEl)
        rowRectCache.set(i, r)
      }
      return r
    }
    const addRectCache = new Map<number, Rect | null>()
    const addRect = (i: number): Rect | null => {
      if (addRectCache.has(i)) return addRectCache.get(i)!
      const el = entries[i].addSubtaskRowEl
      const r = el ? toRect(el) : null
      addRectCache.set(i, r)
      return r
    }
    const sameGroupHit = hit && hit.grp === targetGrpEntry ? hit : undefined

    type ResolvedDrop = {
      targetEntry: TaskDragEntry | null
      position: 'before' | 'after' | 'inside'
      targetParentName: string | null
      markerX: number
      markerY: number
      markerW: number
      drawLine?: boolean
    }
    let resolved: ResolvedDrop | null = null
    /** A line under/over `r`, indented to `depth`. */
    const lineAt = (r: Rect, y: number, depth: number) => {
      const indentOffset = depth * LIST_SUBTASK_INDENT_PX
      return { markerX: r.left + 12 + indentOffset, markerY: y, markerW: Math.max(0, r.width - 24 - indentOffset) }
    }

    const inY = (r: Rect | null): boolean => r !== null && r.height > 0 && clientY >= r.top && clientY <= r.bottom
    let hitRowIdx = -1
    if (sameGroupHit) {
      if (sameGroupHit.rowIdx !== -1 && inY(rowRect(sameGroupHit.rowIdx))) hitRowIdx = sameGroupHit.rowIdx
    } else {
      for (let i = 0; i < entries.length; i++) {
        if (inY(rowRect(i))) {
          hitRowIdx = i
          break
        }
      }
    }

    if (hitRowIdx !== -1) {
      const re = entries[hitRowIdx]
      const r = rowRect(hitRowIdx)
      if (forbiddenTargetLowers.has(re.lowerName)) return null
      const relY = (clientY - r.top) / r.height
      const topThreshold = showSubtasks ? 0.28 : 0.5
      const bottomThreshold = showSubtasks ? 0.72 : 0.5

      if (showSubtasks && relY > topThreshold && relY < bottomThreshold) {
        // Nesting a task under its current parent changes nothing.
        if (!isCrossGroup && draggingLowers.length === 1) {
          const dt = recordOf(draggingLowers[0])
          if (dt && (dt.parentTask ?? '').toLowerCase() === re.lowerName) return null
        }
        resolved = {
          targetEntry: re,
          position: 'inside',
          targetParentName: re.originalName,
          markerX: r.left,
          markerY: r.top,
          markerW: r.width,
        }
      } else if (relY <= topThreshold) {
        if (isParentForbidden(re.parentLowerName)) return null
        resolved = {
          targetEntry: re,
          position: 'before',
          targetParentName: re.parentOriginalName,
          ...lineAt(r, r.top, re.depth),
        }
      } else if (re.hasExpandedChildrenArea && !forbiddenTargetLowers.has(re.lowerName)) {
        // Bottom of an expanded parent: first among its children.
        const firstChild = entries.find(
          (e) => e.parentLowerName === re.lowerName && !draggingLowerSet.has(e.lowerName)
        )
        resolved = firstChild
          ? {
              targetEntry: firstChild,
              position: 'before',
              targetParentName: re.originalName,
              ...lineAt(r, r.bottom, re.depth + 1),
            }
          : {
              targetEntry: re,
              position: 'inside',
              targetParentName: re.originalName,
              ...lineAt(r, r.bottom, re.depth + 1),
              drawLine: true,
            }
      } else {
        if (isParentForbidden(re.parentLowerName)) return null
        resolved = {
          targetEntry: re,
          position: 'after',
          targetParentName: re.parentOriginalName,
          ...lineAt(r, r.bottom, re.depth),
        }
      }
    } else {
      let hitAddIdx = -1
      if (sameGroupHit) {
        if (sameGroupHit.addIdx !== -1 && inY(addRect(sameGroupHit.addIdx))) hitAddIdx = sameGroupHit.addIdx
      } else {
        for (let i = 0; i < entries.length; i++) {
          if (entries[i].addSubtaskRowEl && inY(addRect(i))) {
            hitAddIdx = i
            break
          }
        }
      }
      if (hitAddIdx !== -1) {
        // An add-subtask row: last among the owner's children, or (bottom / left part) after
        // the owner itself.
        const owner = entries[hitAddIdx]
        const ar = addRect(hitAddIdx)!
        const isOutdent =
          clientY > ar.top + ar.height * 0.65 || clientX < ar.left + 16 + owner.depth * LIST_SUBTASK_INDENT_PX + 20
        if (!isOutdent) {
          if (forbiddenTargetLowers.has(owner.lowerName)) return null
          const ownerChildren = entries.filter(
            (e) => e.parentLowerName === owner.lowerName && !draggingLowerSet.has(e.lowerName)
          )
          const lastChild = ownerChildren[ownerChildren.length - 1]
          resolved = lastChild
            ? {
                targetEntry: lastChild,
                position: 'after',
                targetParentName: owner.originalName,
                ...lineAt(ar, ar.top, owner.depth + 1),
              }
            : {
                targetEntry: owner,
                position: 'inside',
                targetParentName: owner.originalName,
                ...lineAt(ar, ar.top, owner.depth + 1),
                drawLine: true,
              }
        } else {
          if (forbiddenTargetLowers.has(owner.lowerName) || isParentForbidden(owner.parentLowerName)) return null
          resolved = {
            targetEntry: owner,
            position: 'after',
            targetParentName: owner.parentOriginalName,
            ...lineAt(ar, ar.bottom, owner.depth),
          }
        }
      } else {
        const firstRect = rowRect(0)
        const lastRect = rowRect(entries.length - 1)
        // The group's bottom edge is the last row or an add-subtask row of it or one of its
        // ancestors (each renders after its expanded children): O(depth), not O(rows).
        let maxBottom = lastRect.bottom
        const byLower = groupIndexByLower.get(targetGrpEntry)
        let chainIdx: number | undefined = entries.length - 1
        const seen = new Set<number>()
        while (chainIdx !== undefined && !seen.has(chainIdx)) {
          seen.add(chainIdx)
          const ar = addRect(chainIdx)
          if (ar && ar.height > 0 && ar.bottom > maxBottom) maxBottom = ar.bottom
          const parentLower: string | null = entries[chainIdx].parentLowerName
          chainIdx = parentLower ? byLower?.get(parentLower) : undefined
        }

        if (firstRect.height > 0 && clientY < firstRect.top) {
          const firstRoot = entries.find((e) => e.depth === 0 && !draggingLowerSet.has(e.lowerName))
          if (firstRoot) {
            resolved = {
              targetEntry: firstRoot,
              position: 'before',
              targetParentName: rootParentOriginalName,
              ...lineAt(firstRect, firstRect.top, 0),
            }
          }
        } else if (lastRect.height > 0 && clientY > maxBottom) {
          let lastRoot: TaskDragEntry | null = null
          for (let i = entries.length - 1; i >= 0; i--) {
            if (entries[i].depth === 0 && !draggingLowerSet.has(entries[i].lowerName)) {
              lastRoot = entries[i]
              break
            }
          }
          if (lastRoot) {
            resolved = {
              targetEntry: lastRoot,
              position: 'after',
              targetParentName: rootParentOriginalName,
              ...lineAt(lastRect, maxBottom, 0),
            }
          }
        } else {
          // Rows are in vertical order: binary-search the first row whose midpoint is
          // below the pointer (O(log n) rect reads).
          let lo = 0
          let hi = entries.length
          while (lo < hi) {
            const mid = (lo + hi) >> 1
            const r = rowRect(mid)
            if (clientY < r.top + r.height / 2) hi = mid
            else lo = mid + 1
          }
          const slotIdx = lo
          let refIdx = -1
          let pos: 'before' | 'after' = 'before'
          for (let i = slotIdx; i < entries.length; i++) {
            if (!draggingLowerSet.has(entries[i].lowerName)) {
              refIdx = i
              pos = 'before'
              break
            }
          }
          if (refIdx === -1) {
            for (let i = slotIdx - 1; i >= 0; i--) {
              if (!draggingLowerSet.has(entries[i].lowerName)) {
                refIdx = i
                pos = 'after'
                break
              }
            }
          }
          if (refIdx !== -1) {
            const refEntry = entries[refIdx]
            const refRect = rowRect(refIdx)
            if (isParentForbidden(refEntry.parentLowerName)) return null
            resolved = {
              targetEntry: refEntry,
              position: pos,
              targetParentName: refEntry.parentOriginalName,
              ...lineAt(refRect, pos === 'before' ? refRect.top : refRect.bottom, refEntry.depth),
            }
          }
        }
      }
    }

    if (!resolved || !resolved.targetEntry) return groupDrop(targetGrpEntry, isCrossGroup)

    const targetParentLower = resolved.targetParentName?.toLowerCase() ?? null
    const isParentChange = draggedHasParentOtherThan(targetParentLower)

    if (!isCrossGroup && !isParentChange && resolved.position !== 'inside') {
      const sibKey = `${targetGrpEntry.group.key}\u0000${targetParentLower ?? ''}`
      let sib = siblingCache.get(sibKey)
      if (!sib) {
        sib = { curOrder: [], movedSibs: [], remaining: [] }
        for (const e of entries) {
          if (e.parentLowerName !== targetParentLower) continue
          sib.curOrder.push(e.lowerName)
          ;(draggingLowerSet.has(e.lowerName) ? sib.movedSibs : sib.remaining).push(e.lowerName)
        }
        siblingCache.set(sibKey, sib)
      }
      const { curOrder, movedSibs, remaining } = sib
      if (movedSibs.length === draggingLowerSet.size && movedSibs.length > 0) {
        const targetSibIdx = remaining.indexOf(resolved.targetEntry.lowerName)
        if (targetSibIdx !== -1) {
          // No-op iff the moved block would land exactly where it already sits:
          // compare the simulated order with the current one without allocating it.
          const insertAt = resolved.position === 'before' ? targetSibIdx : targetSibIdx + 1
          let same = true
          for (let k = 0; k < curOrder.length && same; k++) {
            const simVal =
              k < insertAt
                ? remaining[k]
                : k < insertAt + movedSibs.length
                  ? movedSibs[k - insertAt]
                  : remaining[k - movedSibs.length]
            same = simVal === curOrder[k]
          }
          if (same) return null
        }
      }
    }

    const indicator: DropIndicator =
      resolved.position === 'inside' && !resolved.drawLine
        ? { inside: resolved.targetEntry.rowEl }
        : { line: { x: resolved.markerX, y: resolved.markerY, length: resolved.markerW } }
    if (isCrossGroup) indicator.group = targetGrpEntry.groupEl

    const targetTask = deps.getTaskRecord(resolved.targetEntry.lowerName, targetGrpEntry.group)
    return {
      targetGroup: targetGrpEntry.group,
      targetTaskName: targetTask?.originalName ?? null,
      position: resolved.position,
      targetParentName: resolved.targetParentName,
      isCrossGroup,
      isParentChange,
      indicator,
    }
  }

  const keyboardStep = (key: string, dir: 'up' | 'down' | 'left' | 'right'): KeyboardStep<TaskDrop> => {
    const found = deps.entry(key)
    if (!found) return null
    const { entry } = found
    const group = found.group.group
    const rendered = deps.entries()
    const curIdx = rendered.findIndex((r) => r.lowerName === entry.lowerName)
    if (curIdx === -1) return null
    const forbidden = () => forbiddenTargets([entry.lowerName])

    if (dir === 'right' && showSubtasks) {
      let prevSibling: TaskDragEntry | null = null
      for (let i = curIdx - 1; i >= 0; i--) {
        const cand = rendered[i]
        if (cand.groupKey !== entry.groupKey || cand.depth < entry.depth) break
        if (cand.parentLowerName === entry.parentLowerName) {
          prevSibling = cand
          break
        }
      }
      if (!prevSibling || forbidden().has(prevSibling.lowerName)) {
        return { message: `Cannot nest ${entry.ticketId} further here.` }
      }
      return {
        drop: {
          targetTaskName: prevSibling.originalName,
          position: 'inside',
          targetGroup: group,
          targetParentName: prevSibling.originalName,
          isCrossGroup: false,
          isParentChange: true,
          expandTargetParent: true,
        },
        message: `Nested ${entry.ticketId} under ${prevSibling.ticketId}.`,
      }
    }

    if (dir === 'left' && showSubtasks && entry.depth > 0 && entry.parentLowerName) {
      const parentEntry = rendered.find(
        (r) => r.lowerName === entry.parentLowerName && r.groupKey === entry.groupKey
      )
      if (!parentEntry) return {}
      return {
        drop: {
          targetTaskName: parentEntry.originalName,
          position: 'after',
          targetGroup: group,
          targetParentName: parentEntry.parentOriginalName,
          isCrossGroup: false,
          isParentChange: true,
          expandTargetParent: true,
        },
        message: `Moved ${entry.ticketId} out of ${parentEntry.ticketId}.`,
      }
    }

    if (dir === 'up' || dir === 'down') {
      const blocked = forbidden()
      const step = dir === 'up' ? -1 : 1
      let nextIdx = curIdx + step
      while (
        nextIdx >= 0 &&
        nextIdx < rendered.length &&
        (blocked.has(rendered[nextIdx].lowerName) ||
          Boolean(rendered[nextIdx].parentLowerName && blocked.has(rendered[nextIdx].parentLowerName!)))
      ) {
        nextIdx += step
      }
      if (nextIdx < 0 || nextIdx >= rendered.length) {
        return {
          message:
            dir === 'up'
              ? `${entry.ticketId} is at the top of the list.`
              : `${entry.ticketId} is at the bottom of the list.`,
        }
      }

      const targetEntry = rendered[nextIdx]
      const targetGroupEntry = deps.groups().find((g) => g.group.key === targetEntry.groupKey)
      const targetTask = targetGroupEntry ? deps.getTaskRecord(targetEntry.lowerName, targetGroupEntry.group) : null
      if (!targetGroupEntry || !targetTask) return {}

      return {
        drop: {
          targetTaskName: targetTask.originalName,
          position: dir === 'up' ? 'before' : 'after',
          targetGroup: targetGroupEntry.group,
          targetParentName: targetEntry.parentOriginalName,
          isCrossGroup: targetEntry.groupKey !== entry.groupKey,
          isParentChange: (entry.parentLowerName ?? null) !== (targetEntry.parentLowerName ?? null),
          expandTargetParent: true,
        },
        message: `Moved ${entry.ticketId} to position ${nextIdx + 1} of ${rendered.length}.`,
      }
    }
    return null
  }

  return {
    itemFor(target) {
      const entry = deps.entryForTarget(target)
      return entry ? toItem(entry) : null
    },
    item(key) {
      const found = deps.entry(key)
      return found ? toItem(found.entry) : null
    },
    items: () => deps.entries().map(toItem),
    movedKeys(key) {
      if (!deps.selected.has(key)) return [key]
      return deps
        .entries()
        .filter((r) => deps.selected.has(r.lowerName))
        .map((r) => r.lowerName)
    },
    onDragStart(key, moved) {
      sourceGroup = deps.entry(key)?.group.group ?? null
      draggingLowers = [...moved]
      draggingLowerSet = new Set(moved)
      forbiddenTargetLowers = forbiddenTargets(draggingLowerSet)
      rowHitMap = new WeakMap()
      addRowHitMap = new WeakMap()
      groupHitMap = new WeakMap()
      groupIndexByLower = new Map()
      siblingCache = new Map()
      for (const grp of deps.groups()) {
        groupHitMap.set(grp.groupEl, grp)
        const byLower = new Map<string, number>()
        grp.entries.forEach((re, idx) => {
          byLower.set(re.lowerName, idx)
          rowHitMap.set(re.rowEl, { grp, idx })
          if (re.addSubtaskRowEl) addRowHitMap.set(re.addSubtaskRowEl, { grp, idx })
        })
        groupIndexByLower.set(grp, byLower)
      }
      return { secondaryKeys: forbiddenTargetLowers }
    },
    onDragEnd() {
      sourceGroup = null
      draggingLowers = []
      draggingLowerSet = new Set()
      forbiddenTargetLowers = new Set()
      siblingCache = new Map()
      groupIndexByLower = new Map()
    },
    resolveDrop: (x, y, ctx) => resolveDrop(x, y, ctx.hitElement()),
    indicatorFor: (drop) => drop.indicator ?? {},
    keyboardStep,
    commit(drop, movedKeys) {
      const draggedTaskNames: string[] = []
      for (const lower of movedKeys) {
        const name = deps.entry(lower)?.entry.originalName
        if (name) draggedTaskNames.push(name)
      }
      deps.commit({
        draggedTaskNames,
        targetTaskName: drop.targetTaskName,
        position: drop.position,
        targetGroup: drop.targetGroup,
        targetParentName: drop.targetParentName,
        isCrossGroup: drop.isCrossGroup,
        isParentChange: drop.isParentChange,
        expandTargetParent: drop.expandTargetParent,
        keepParents: showSubtasks ? undefined : true,
      })
    },
    describe(key) {
      const entry = deps.entry(key)?.entry
      return { id: entry?.ticketId ?? key, title: entry?.title ?? '' }
    },
  }
}
