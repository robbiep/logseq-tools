import { formatJournalDateLink, formatTimestamp, parsePlaintextDate } from '../model/dates'
import { getDescendantTasks, wouldCreateCycle } from '../model/hierarchy'
import {
  computeNextNumericId,
  formatEntityPageName,
  formatTicketId,
  parseEntityPageName,
  sanitizeTitleForPageName,
  stripWikiLink,
  toWikiLink,
} from '../model/naming'
import {
  isPropertiesBlock,
  patchPropertiesContent,
  replacePropertyLinkTarget,
  serializeProperties,
} from '../model/properties'
import type {
  EntityRecord,
  EntityType,
  Priority,
  ProjectRecord,
  TaskRecord,
} from '../model/types'
import { getDefaultStatusName, getLabelColor, resolveStatusDefinition } from '../model/workflows'
import type { TaskManagerStore } from './store'
import type { TodoSyncManager } from './todoSync'

export interface CreateTaskInput {
  title: string
  status?: string
  project?: string | null
  priority?: Priority | null
  scheduled?: string | null
  due?: string | null
  parentTask?: string | null
  labels?: string[]
  bodyLines?: string[]
}

export interface CreateProjectInput {
  title: string
  status?: string
  priority?: Priority | null
  startDate?: string | null
  targetDate?: string | null
  labels?: string[]
}

export class EntityMutations {
  private store: TaskManagerStore
  private todoSync: TodoSyncManager
  private suppressedEditedPages = new Map<string, number>()

  constructor(store: TaskManagerStore, todoSync: TodoSyncManager) {
    this.store = store
    this.todoSync = todoSync
  }

  public suppressEditedTouch(pageName: string, ttlMs = 2000): void {
    const clean = pageName.trim().toLowerCase()
    if (!clean) return
    this.suppressedEditedPages.set(clean, Date.now() + ttlMs)
  }

  public isEditedTouchSuppressed(pageName: string): boolean {
    const clean = pageName.trim().toLowerCase()
    if (!clean) return false
    const expiresAt = this.suppressedEditedPages.get(clean)
    if (!expiresAt) return false
    if (Date.now() > expiresAt) {
      this.suppressedEditedPages.delete(clean)
      return false
    }
    return true
  }

  private formatNowTimestamp(): string {
    return formatTimestamp(new Date(), this.store.dateFormat)
  }

  public async ensureTasksHubPage(): Promise<void> {
    const existing = await logseq.Editor.getPage('Tasks')
    if (!existing) {
      await logseq.Editor.createPage('Tasks', {}, { redirect: false, createFirstBlock: false })
    }
  }

  public async allocateUniquePageName(
    entityType: EntityType,
    rawTitle: string
  ): Promise<{
    pageName: string
    ticketId: string
    numericId: number
    sanitizedTitle: string
    titleChanged: boolean
  }> {
    const { sanitized, changed } = sanitizeTitleForPageName(rawTitle)
    if (!sanitized) {
      throw new Error('Title cannot be empty.')
    }

    const existingNames = new Set<string>(this.store.getAllEntityPageNames())
    try {
      const pages = await logseq.Editor.getAllPages()
      for (const p of pages ?? []) {
        if (p.originalName) existingNames.add(p.originalName)
        else if (p.name) existingNames.add(p.name)
      }
    } catch {
      // Ignore if getAllPages unavailable
    }

    let numericId = computeNextNumericId(existingNames, entityType)
    while (true) {
      const candidate = formatEntityPageName(entityType, numericId, sanitized)
      const ticketId = formatTicketId(entityType, numericId)
      const conflictByName = await logseq.Editor.getPage(candidate)
      const conflictById = this.store.entitiesByTicketId.has(ticketId)
      if (!conflictByName && !conflictById) {
        return {
          pageName: candidate,
          ticketId,
          numericId,
          sanitizedTitle: sanitized,
          titleChanged: changed,
        }
      }
      numericId++
    }
  }

  /**
   * Convert user or picker input into a journal link in the graph's date format.
   * Idempotent: parsing honours that same format, so an already formatted link is
   * returned unchanged. Unrecognized input is passed through trimmed.
   */
  public normalizeDateInput(raw: string | null | undefined): string | null {
    if (!raw || !raw.trim()) return null
    const parsed = parsePlaintextDate(raw, new Date(), this.store.dateFormat)
    if (parsed) {
      return formatJournalDateLink(parsed, this.store.dateFormat)
    }
    return raw.trim()
  }

  public async createTask(
    input: CreateTaskInput
  ): Promise<{ task: TaskRecord; titleChanged: boolean }> {
    const alloc = await this.allocateUniquePageName('task', input.title)
    const status = input.status?.trim() || getDefaultStatusName('task', this.store.settings)
    const project = input.project ? toWikiLink(input.project) : null
    const parentTask = input.parentTask ? toWikiLink(input.parentTask) : null
    const scheduled = this.normalizeDateInput(input.scheduled)
    const due = this.normalizeDateInput(input.due)
    const labels = (input.labels ?? []).map((l) => l.trim()).filter(Boolean)
    const nowTs = this.formatNowTimestamp()

    await this.ensureLabelColors(labels)

    const propsMap: Record<string, string | null> = {
      status,
      project,
      priority: input.priority ?? null,
      scheduled,
      due,
      'parent-task': parentTask,
      labels: labels.length > 0 ? labels.join(', ') : null,
      created: nowTs,
      edited: nowTs,
      'status-changed': nowTs,
    }
    const block1Content = serializeProperties(propsMap)

    this.suppressEditedTouch(alloc.pageName)
    this.todoSync.suppress(`page:${alloc.pageName.toLowerCase()}`)
    const page = await logseq.Editor.createPage(
      alloc.pageName,
      {},
      { redirect: false, createFirstBlock: true }
    )
    if (!page) {
      throw new Error(`Failed to create task page "${alloc.pageName}".`)
    }

    await this.writeInitialBlock1(page.uuid, block1Content)

    if (input.bodyLines && input.bodyLines.length > 0) {
      const bodyText = input.bodyLines.join('\n').trim()
      if (bodyText) {
        await logseq.Editor.appendBlockInPage(page.uuid, bodyText)
      }
    }

    const record: TaskRecord = {
      entityType: 'task',
      uuid: page.uuid,
      originalName: alloc.pageName,
      lowerName: alloc.pageName.toLowerCase(),
      ticketId: alloc.ticketId,
      numericId: alloc.numericId,
      title: alloc.sanitizedTitle,
      status,
      project: input.project?.trim() || null,
      priority: input.priority ?? null,
      scheduled,
      due,
      parentTask: input.parentTask?.trim() || null,
      labels,
      createdAt: nowTs,
      editedAt: nowTs,
      statusChangedAt: nowTs,
      rawBlock1Content: block1Content,
      hasPropertiesBlock: Boolean(block1Content),
    }

    this.store.upsertLocalEntity(record)
    void this.store.statusHistory.record(record.ticketId, { at: nowTs, from: null, to: status })
    return { task: record, titleChanged: alloc.titleChanged }
  }

  public async createProject(
    input: CreateProjectInput
  ): Promise<{ project: ProjectRecord; titleChanged: boolean }> {
    const alloc = await this.allocateUniquePageName('project', input.title)
    const status = input.status?.trim() || getDefaultStatusName('project', this.store.settings)
    const startDate = this.normalizeDateInput(input.startDate)
    const targetDate = this.normalizeDateInput(input.targetDate)
    const labels = (input.labels ?? []).map((l) => l.trim()).filter(Boolean)
    const nowTs = this.formatNowTimestamp()

    await this.ensureLabelColors(labels)

    const propsMap: Record<string, string | null> = {
      status,
      priority: input.priority ?? null,
      'start-date': startDate,
      'target-date': targetDate,
      labels: labels.length > 0 ? labels.join(', ') : null,
      created: nowTs,
      edited: nowTs,
      'status-changed': nowTs,
    }
    const block1Content = serializeProperties(propsMap)

    this.suppressEditedTouch(alloc.pageName)
    const page = await logseq.Editor.createPage(
      alloc.pageName,
      {},
      { redirect: false, createFirstBlock: true }
    )
    if (!page) {
      throw new Error(`Failed to create project page "${alloc.pageName}".`)
    }

    await this.writeInitialBlock1(page.uuid, block1Content)

    const record: ProjectRecord = {
      entityType: 'project',
      uuid: page.uuid,
      originalName: alloc.pageName,
      lowerName: alloc.pageName.toLowerCase(),
      ticketId: alloc.ticketId,
      numericId: alloc.numericId,
      title: alloc.sanitizedTitle,
      status,
      priority: input.priority ?? null,
      startDate,
      targetDate,
      labels,
      createdAt: nowTs,
      editedAt: nowTs,
      statusChangedAt: nowTs,
      rawBlock1Content: block1Content,
      hasPropertiesBlock: Boolean(block1Content),
    }

    this.store.upsertLocalEntity(record)
    void this.store.statusHistory.record(record.ticketId, { at: nowTs, from: null, to: status })
    return { project: record, titleChanged: alloc.titleChanged }
  }

  public async updateTaskFields(
    taskPageName: string,
    patch: Partial<{
      status: string
      project: string | null
      priority: Priority | null
      scheduled: string | null
      due: string | null
      parentTask: string | null
      labels: string[]
    }>,
    opts: { syncTodos?: boolean; touchEdited?: boolean } = {}
  ): Promise<void> {
    const existing = this.store.getTask(taskPageName)
    if (!existing) return

    if (patch.parentTask !== undefined && patch.parentTask !== null) {
      if (wouldCreateCycle(existing.lowerName, patch.parentTask, this.store.tasksByLower)) {
        throw new Error('Cannot set a task or any of its descendants as its own parent.')
      }
    }

    const propUpdates: Record<string, string | null> = {}
    let hasFieldChange = false

    if (patch.status !== undefined) {
      propUpdates.status = patch.status
      if (patch.status !== existing.status) hasFieldChange = true
    }
    if (patch.project !== undefined) {
      propUpdates.project = patch.project ? toWikiLink(patch.project) : null
      if (stripWikiLink(patch.project ?? '').toLowerCase() !== stripWikiLink(existing.project ?? '').toLowerCase()) {
        hasFieldChange = true
      }
    }
    if (patch.priority !== undefined) {
      propUpdates.priority = patch.priority ?? null
      if ((patch.priority ?? null) !== (existing.priority ?? null)) hasFieldChange = true
    }
    if (patch.scheduled !== undefined) {
      propUpdates.scheduled = patch.scheduled ? this.normalizeDateInput(patch.scheduled) : null
      if (stripWikiLink(propUpdates.scheduled ?? '') !== stripWikiLink(existing.scheduled ?? '')) {
        hasFieldChange = true
      }
    }
    if (patch.due !== undefined) {
      propUpdates.due = patch.due ? this.normalizeDateInput(patch.due) : null
      if (stripWikiLink(propUpdates.due ?? '') !== stripWikiLink(existing.due ?? '')) {
        hasFieldChange = true
      }
    }
    if (patch.parentTask !== undefined) {
      propUpdates['parent-task'] = patch.parentTask ? toWikiLink(patch.parentTask) : null
      if (stripWikiLink(patch.parentTask ?? '').toLowerCase() !== stripWikiLink(existing.parentTask ?? '').toLowerCase()) {
        hasFieldChange = true
      }
    }
    if (patch.labels !== undefined) {
      const cleanLabels = patch.labels.map((l) => l.trim()).filter(Boolean)
      propUpdates.labels = cleanLabels.length > 0 ? cleanLabels.join(', ') : null
      if (JSON.stringify(cleanLabels) !== JSON.stringify(existing.labels)) {
        hasFieldChange = true
      }
    }

    if (!hasFieldChange) return

    if (patch.labels) {
      await this.ensureLabelColors(patch.labels)
    }

    const shouldTouchEdited = opts.touchEdited !== false
    const nextEditedAt = shouldTouchEdited ? this.formatNowTimestamp() : existing.editedAt ?? null
    if (shouldTouchEdited && nextEditedAt) {
      propUpdates.edited = nextEditedAt
    }

    const statusChanged = patch.status !== undefined && patch.status !== existing.status
    const nextStatusChangedAt = statusChanged
      ? (shouldTouchEdited && nextEditedAt) || this.formatNowTimestamp()
      : existing.statusChangedAt ?? null
    if (statusChanged && nextStatusChangedAt) {
      propUpdates['status-changed'] = nextStatusChangedAt
    }

    this.suppressEditedTouch(existing.originalName)
    this.todoSync.suppress(`page:${existing.lowerName}`)
    const nextBlock1 = await this.patchPageBlock1(existing.originalName, propUpdates)

    const updated: TaskRecord = {
      ...existing,
      status: patch.status !== undefined ? patch.status : existing.status,
      project: patch.project !== undefined ? patch.project : existing.project,
      priority: patch.priority !== undefined ? patch.priority : existing.priority,
      scheduled:
        patch.scheduled !== undefined ? propUpdates.scheduled ?? null : existing.scheduled,
      due: patch.due !== undefined ? propUpdates.due ?? null : existing.due,
      parentTask: patch.parentTask !== undefined ? patch.parentTask : existing.parentTask,
      labels:
        patch.labels !== undefined
          ? patch.labels.map((l) => l.trim()).filter(Boolean)
          : existing.labels,
      editedAt: nextEditedAt,
      statusChangedAt: nextStatusChangedAt,
      rawBlock1Content: nextBlock1,
      hasPropertiesBlock: isPropertiesBlock(nextBlock1),
    }

    this.store.upsertLocalEntity(updated)
    if (statusChanged && nextStatusChangedAt) {
      void this.store.statusHistory.record(existing.ticketId, {
        at: nextStatusChangedAt,
        from: existing.status,
        to: updated.status,
      })
    }

    // Cascade project:: update to all descendant subtasks
    if (patch.project !== undefined && patch.project !== existing.project) {
      const descendants = getDescendantTasks(existing.lowerName, this.store.tasksByLower.values())
      for (const desc of descendants) {
        await this.updateTaskFields(
          desc.originalName,
          { project: patch.project },
          { syncTodos: false, touchEdited: opts.touchEdited }
        )
      }
    }

    if (
      patch.status !== undefined &&
      patch.status !== existing.status &&
      opts.syncTodos !== false
    ) {
      const def = resolveStatusDefinition('task', patch.status, this.store.settings)
      await this.todoSync.syncLinkedTodosForTask(existing.originalName, def.category)
    }
  }

  public async updateProjectFields(
    projectPageName: string,
    patch: Partial<{
      status: string
      priority: Priority | null
      startDate: string | null
      targetDate: string | null
      labels: string[]
    }>,
    opts: { touchEdited?: boolean } = {}
  ): Promise<void> {
    const existing = this.store.getProject(projectPageName)
    if (!existing) return

    const propUpdates: Record<string, string | null> = {}
    let hasFieldChange = false

    if (patch.status !== undefined) {
      propUpdates.status = patch.status
      if (patch.status !== existing.status) hasFieldChange = true
    }
    if (patch.priority !== undefined) {
      propUpdates.priority = patch.priority ?? null
      if ((patch.priority ?? null) !== (existing.priority ?? null)) hasFieldChange = true
    }
    if (patch.startDate !== undefined) {
      propUpdates['start-date'] = patch.startDate ? this.normalizeDateInput(patch.startDate) : null
      if (stripWikiLink(propUpdates['start-date'] ?? '') !== stripWikiLink(existing.startDate ?? '')) {
        hasFieldChange = true
      }
    }
    if (patch.targetDate !== undefined) {
      propUpdates['target-date'] = patch.targetDate ? this.normalizeDateInput(patch.targetDate) : null
      if (stripWikiLink(propUpdates['target-date'] ?? '') !== stripWikiLink(existing.targetDate ?? '')) {
        hasFieldChange = true
      }
    }
    if (patch.labels !== undefined) {
      const cleanLabels = patch.labels.map((l) => l.trim()).filter(Boolean)
      propUpdates.labels = cleanLabels.length > 0 ? cleanLabels.join(', ') : null
      if (JSON.stringify(cleanLabels) !== JSON.stringify(existing.labels)) {
        hasFieldChange = true
      }
    }

    if (!hasFieldChange) return

    if (patch.labels) {
      await this.ensureLabelColors(patch.labels)
    }

    const shouldTouchEdited = opts.touchEdited !== false
    const nextEditedAt = shouldTouchEdited ? this.formatNowTimestamp() : existing.editedAt ?? null
    if (shouldTouchEdited && nextEditedAt) {
      propUpdates.edited = nextEditedAt
    }

    const statusChanged = patch.status !== undefined && patch.status !== existing.status
    const nextStatusChangedAt = statusChanged
      ? (shouldTouchEdited && nextEditedAt) || this.formatNowTimestamp()
      : existing.statusChangedAt ?? null
    if (statusChanged && nextStatusChangedAt) {
      propUpdates['status-changed'] = nextStatusChangedAt
    }

    this.suppressEditedTouch(existing.originalName)
    const nextBlock1 = await this.patchPageBlock1(existing.originalName, propUpdates)

    const updated: ProjectRecord = {
      ...existing,
      status: patch.status !== undefined ? patch.status : existing.status,
      priority: patch.priority !== undefined ? patch.priority : existing.priority,
      startDate:
        patch.startDate !== undefined ? propUpdates['start-date'] ?? null : existing.startDate,
      targetDate:
        patch.targetDate !== undefined ? propUpdates['target-date'] ?? null : existing.targetDate,
      labels:
        patch.labels !== undefined
          ? patch.labels.map((l) => l.trim()).filter(Boolean)
          : existing.labels,
      editedAt: nextEditedAt,
      statusChangedAt: nextStatusChangedAt,
      rawBlock1Content: nextBlock1,
      hasPropertiesBlock: isPropertiesBlock(nextBlock1),
    }

    this.store.upsertLocalEntity(updated)
    if (statusChanged && nextStatusChangedAt) {
      void this.store.statusHistory.record(existing.ticketId, {
        at: nextStatusChangedAt,
        from: existing.status,
        to: updated.status,
      })
    }
  }

  public async renameEntity(
    oldPageName: string,
    newRawTitle: string
  ): Promise<{ newPageName: string; titleChanged: boolean; renamed: boolean }> {
    const existing = this.store.getEntityByPageName(oldPageName)
    if (!existing) {
      throw new Error(`Entity "${oldPageName}" not found.`)
    }

    const { sanitized, changed } = sanitizeTitleForPageName(newRawTitle)
    if (!sanitized) {
      throw new Error('Title cannot be empty.')
    }

    const newPageName = formatEntityPageName(existing.entityType, existing.numericId, sanitized)
    if (newPageName === existing.originalName) {
      return { newPageName, titleChanged: changed, renamed: false }
    }

    this.suppressEditedTouch(existing.originalName)
    this.suppressEditedTouch(newPageName)
    await this.renamePagePreservingRoute(existing.originalName, newPageName)

    // Verify & repair property references on child tasks (project:: or parent-task::)
    // in case Logseq OG did not automatically rewrite wiki-links inside page properties.
    await this.repairReferencesAfterRename(existing.entityType, existing.originalName, newPageName)

    const nowTs = this.formatNowTimestamp()
    this.suppressEditedTouch(newPageName)
    if (existing.entityType === 'task') {
      this.todoSync.suppress(`page:${newPageName.toLowerCase()}`)
    }
    const nextBlock1 = await this.patchPageBlock1(newPageName, { edited: nowTs })

    this.store.renameLocalEntity(existing.originalName, newPageName)
    const renamedEntity = this.store.getEntityByPageName(newPageName)
    if (renamedEntity) {
      this.store.upsertLocalEntity({
        ...renamedEntity,
        editedAt: nowTs,
        rawBlock1Content: nextBlock1,
        hasPropertiesBlock: isPropertiesBlock(nextBlock1),
      })
    }
    return { newPageName, titleChanged: changed, renamed: true }
  }

  /**
   * Calls `logseq.Editor.renamePage(oldName, newName)` while preventing Logseq OG's
   * built-in redirect to `newName` when the user is currently on a different page
   * (e.g., Journals, `[[Tasks]]` Hub, or another note).
   */
  public async renamePagePreservingRoute(oldName: string, newName: string): Promise<void> {
    const oldLower = oldName.trim().toLowerCase()
    const newLower = newName.trim().toLowerCase()

    let prevPageName = ''
    let prevBlockUuid = ''
    let prevHash = ''

    try {
      const cur = (await logseq.Editor.getCurrentPage()) as {
        originalName?: string
        name?: string
        uuid?: string
      } | null
      if (typeof cur?.originalName === 'string' && cur.originalName.trim()) {
        prevPageName = cur.originalName.trim()
      } else if (typeof cur?.name === 'string' && cur.name.trim()) {
        prevPageName = cur.name.trim()
      } else if (typeof cur?.uuid === 'string' && cur.uuid.trim()) {
        prevBlockUuid = cur.uuid.trim()
      }
    } catch {
      // Ignore if getCurrentPage unavailable
    }

    const hostWin = (() => {
      try {
        return (window.top || window.parent || window) as Window
      } catch {
        return null
      }
    })()

    try {
      prevHash = hostWin?.location?.hash ?? ''
    } catch {
      prevHash = ''
    }

    const wasViewingRenamedPage = prevPageName.toLowerCase() === oldLower
    if (wasViewingRenamedPage) {
      await logseq.Editor.renamePage(oldName, newName)
      return
    }

    let restored = false
    let cleanupTimer: ReturnType<typeof setTimeout> | null = null
    let offRoute: (() => void) | undefined

    const cleanup = () => {
      if (cleanupTimer) {
        clearTimeout(cleanupTimer)
        cleanupTimer = null
      }
      offRoute?.()
      offRoute = undefined
    }

    const restoreRouteOnce = () => {
      if (restored) return
      restored = true
      cleanup()
      try {
        if (prevPageName) {
          logseq.App.replaceState('page', { name: prevPageName })
        } else if (prevBlockUuid) {
          logseq.App.replaceState('page', { name: prevBlockUuid })
        } else if (!prevHash || prevHash === '#/' || prevHash === '#') {
          logseq.App.replaceState('home')
        } else if (hostWin) {
          hostWin.location.hash = prevHash
        }
      } catch {
        // Fallback if replaceState is unavailable
      }
    }

    const pathMatchesRenamedTarget = (path: string | undefined): boolean => {
      if (!path) return false
      try {
        const decoded = decodeURIComponent(path).toLowerCase()
        return decoded.includes(newLower)
      } catch {
        return path.toLowerCase().includes(newLower)
      }
    }

    try {
      if (typeof logseq.App?.onRouteChanged === 'function') {
        offRoute = logseq.App.onRouteChanged(({ path }) => {
          if (pathMatchesRenamedTarget(path)) {
            setTimeout(restoreRouteOnce, 0)
          }
        })
      }
    } catch {
      // Ignore if onRouteChanged unavailable
    }

    try {
      await logseq.Editor.renamePage(oldName, newName)
    } catch (err) {
      cleanup()
      throw err
    }

    // Check immediately in case renamePage redirected synchronously before/without firing onRouteChanged
    try {
      const after = (await logseq.Editor.getCurrentPage()) as {
        originalName?: string
        name?: string
      } | null
      const afterName = (
        typeof after?.originalName === 'string'
          ? after.originalName
          : typeof after?.name === 'string'
            ? after.name
            : ''
      )
        .trim()
        .toLowerCase()
      const afterHash = hostWin?.location?.hash ?? ''
      if (
        afterName === newLower ||
        (afterHash && afterHash !== prevHash && pathMatchesRenamedTarget(afterHash))
      ) {
        restoreRouteOnce()
        return
      }
    } catch {
      // Ignore check error and rely on route listener
    }

    if (!restored && offRoute) {
      cleanupTimer = setTimeout(cleanup, 800)
    }
  }

  public async repairReferencesAfterRename(
    entityType: EntityType,
    oldPageName: string,
    newPageName: string
  ): Promise<void> {
    const oldLower = oldPageName.trim().toLowerCase()
    if (entityType === 'project') {
      const children = this.store
        .getAllTasks()
        .filter((t) => (t.project ?? '').toLowerCase() === oldLower)
      for (const child of children) {
        await this.repairPropertyLinkIfNeeded(
          child.originalName,
          'project',
          oldPageName,
          newPageName
        )
        this.store.upsertLocalEntity({ ...child, project: newPageName }, false)
      }
    } else {
      const subtasks = this.store
        .getAllTasks()
        .filter((t) => (t.parentTask ?? '').toLowerCase() === oldLower)
      for (const sub of subtasks) {
        await this.repairPropertyLinkIfNeeded(
          sub.originalName,
          'parent-task',
          oldPageName,
          newPageName
        )
        this.store.upsertLocalEntity({ ...sub, parentTask: newPageName }, false)
      }
    }
  }

  public async deleteProject(projectPageName: string): Promise<void> {
    const proj = this.store.getProject(projectPageName)
    if (!proj) return

    const linkedTasks = this.store
      .getAllTasks()
      .filter((t) => (t.project ?? '').toLowerCase() === proj.lowerName)

    for (const task of linkedTasks) {
      await this.updateTaskFields(task.originalName, { project: null }, { syncTodos: false })
    }

    this.suppressEditedTouch(proj.originalName)
    await logseq.Editor.deletePage(proj.originalName)
    this.store.removeLocalEntity(proj.originalName)
    void this.store.statusHistory.remove(proj.ticketId)
  }

  public async deleteTask(taskPageName: string): Promise<void> {
    const task = this.store.getTask(taskPageName)
    if (!task) return

    const directSubtasks = this.store
      .getAllTasks()
      .filter((t) => (t.parentTask ?? '').toLowerCase() === task.lowerName)

    for (const sub of directSubtasks) {
      await this.updateTaskFields(
        sub.originalName,
        { parentTask: task.parentTask ?? null },
        { syncTodos: false }
      )
    }

    this.suppressEditedTouch(task.originalName)
    await logseq.Editor.deletePage(task.originalName)
    this.store.removeLocalEntity(task.originalName)
    void this.store.statusHistory.remove(task.ticketId)
  }

  public async bulkUpdateTaskFields(
    taskPageNames: string[],
    patch: Partial<{
      status: string
      project: string | null
      priority: Priority | null
      scheduled: string | null
      due: string | null
      parentTask: string | null
      labels: string[]
    }>
  ): Promise<void> {
    const unique = Array.from(new Set(taskPageNames.map((n) => n.trim()).filter(Boolean)))
    for (const pageName of unique) {
      await this.updateTaskFields(pageName, patch)
    }
  }

  public async bulkModifyTaskLabels(
    taskPageNames: string[],
    change: { add?: string; remove?: string }
  ): Promise<void> {
    const unique = Array.from(new Set(taskPageNames.map((n) => n.trim()).filter(Boolean)))
    const addClean = change.add?.trim()
    const removeLower = change.remove?.trim().toLowerCase()
    for (const pageName of unique) {
      const task = this.store.getTask(pageName)
      if (!task) continue
      let nextLabels = [...task.labels]
      if (addClean && !nextLabels.some((l) => l.toLowerCase() === addClean.toLowerCase())) {
        nextLabels.push(addClean)
      }
      if (removeLower) {
        nextLabels = nextLabels.filter((l) => l.toLowerCase() !== removeLower)
      }
      if (JSON.stringify(nextLabels) !== JSON.stringify(task.labels)) {
        await this.updateTaskFields(pageName, { labels: nextLabels })
      }
    }
  }

  public async bulkDeleteTasks(taskPageNames: string[]): Promise<void> {
    const unique = Array.from(new Set(taskPageNames.map((n) => n.trim()).filter(Boolean)))
    for (const pageName of unique) {
      await this.deleteTask(pageName)
    }
  }

  public async bulkUpdateProjectFields(
    projectPageNames: string[],
    patch: Partial<{
      status: string
      priority: Priority | null
      startDate: string | null
      targetDate: string | null
      labels: string[]
    }>
  ): Promise<void> {
    const unique = Array.from(new Set(projectPageNames.map((n) => n.trim()).filter(Boolean)))
    for (const pageName of unique) {
      await this.updateProjectFields(pageName, patch)
    }
  }

  public async bulkModifyProjectLabels(
    projectPageNames: string[],
    change: { add?: string; remove?: string }
  ): Promise<void> {
    const unique = Array.from(new Set(projectPageNames.map((n) => n.trim()).filter(Boolean)))
    const addClean = change.add?.trim()
    const removeLower = change.remove?.trim().toLowerCase()
    for (const pageName of unique) {
      const project = this.store.getProject(pageName)
      if (!project) continue
      let nextLabels = [...project.labels]
      if (addClean && !nextLabels.some((l) => l.toLowerCase() === addClean.toLowerCase())) {
        nextLabels.push(addClean)
      }
      if (removeLower) {
        nextLabels = nextLabels.filter((l) => l.toLowerCase() !== removeLower)
      }
      if (JSON.stringify(nextLabels) !== JSON.stringify(project.labels)) {
        await this.updateProjectFields(pageName, { labels: nextLabels })
      }
    }
  }

  public async bulkDeleteProjects(projectPageNames: string[]): Promise<void> {
    const unique = Array.from(new Set(projectPageNames.map((n) => n.trim()).filter(Boolean)))
    for (const pageName of unique) {
      await this.deleteProject(pageName)
    }
  }

  public async applyStatusMigrations(
    entityType: EntityType,
    statusMap: ReadonlyMap<string, string>,
    opts: { categoryChangedLower?: ReadonlySet<string> } = {}
  ): Promise<{ updatedCount: number; failedPages: string[] }> {
    if (statusMap.size === 0) {
      return { updatedCount: 0, failedPages: [] }
    }

    const failedPages: string[] = []
    let updatedCount = 0

    if (entityType === 'task') {
      // Snapshot targets upfront so status swaps (e.g. A -> B and B -> A) never double-update.
      const targets: Array<{ task: TaskRecord; oldLower: string; nextStatus: string }> = []
      for (const task of this.store.getAllTasks()) {
        if (parseEntityPageName(task.originalName)?.entityType !== 'task') continue
        const oldLower = task.status.trim().toLowerCase()
        const nextStatus = statusMap.get(oldLower)
        if (nextStatus && nextStatus !== task.status) {
          targets.push({ task, oldLower, nextStatus })
        }
      }

      for (const { task, oldLower, nextStatus } of targets) {
        try {
          this.suppressEditedTouch(task.originalName)
          this.todoSync.suppress(`page:${task.lowerName}`)
          const nextBlock1 = await this.patchPageBlock1(task.originalName, { status: nextStatus })
          const updated: TaskRecord = {
            ...task,
            status: nextStatus,
            rawBlock1Content: nextBlock1,
            hasPropertiesBlock: isPropertiesBlock(nextBlock1),
          }
          this.store.upsertLocalEntity(updated, false)
          if (opts.categoryChangedLower?.has(oldLower)) {
            const def = resolveStatusDefinition('task', nextStatus, this.store.settings)
            await this.todoSync.syncLinkedTodosForTask(task.originalName, def.category)
          }
          updatedCount++
        } catch (err) {
          console.error(
            `[logseq-advanced-task-manager] failed to migrate task status on "${task.originalName}":`,
            err
          )
          failedPages.push(task.originalName)
        }
      }
    } else {
      const targets: Array<{ project: ProjectRecord; nextStatus: string }> = []
      for (const project of this.store.getAllProjects()) {
        if (parseEntityPageName(project.originalName)?.entityType !== 'project') continue
        const oldLower = project.status.trim().toLowerCase()
        const nextStatus = statusMap.get(oldLower)
        if (nextStatus && nextStatus !== project.status) {
          targets.push({ project, nextStatus })
        }
      }

      for (const { project, nextStatus } of targets) {
        try {
          this.suppressEditedTouch(project.originalName)
          const nextBlock1 = await this.patchPageBlock1(project.originalName, { status: nextStatus })
          const updated: ProjectRecord = {
            ...project,
            status: nextStatus,
            rawBlock1Content: nextBlock1,
            hasPropertiesBlock: isPropertiesBlock(nextBlock1),
          }
          this.store.upsertLocalEntity(updated, false)
          updatedCount++
        } catch (err) {
          console.error(
            `[logseq-advanced-task-manager] failed to migrate project status on "${project.originalName}":`,
            err
          )
          failedPages.push(project.originalName)
        }
      }
    }

    if (updatedCount > 0) {
      this.store.notify()
    }

    return { updatedCount, failedPages }
  }

  private statusChangedBackfillRunning = false

  /**
   * Housekeeping: copy `edited::` (falling back to `created::`) into a missing
   * `status-changed::` on existing Tasks/Projects. Idempotent; never bumps `edited::`.
   */
  public async backfillStatusChangedTimestamps(): Promise<{
    updatedCount: number
    failedPages: string[]
  }> {
    const failedPages: string[] = []
    let updatedCount = 0
    if (this.statusChangedBackfillRunning || !this.store.hasHydratedGraph) {
      return { updatedCount, failedPages }
    }
    this.statusChangedBackfillRunning = true
    try {
      const targets: EntityRecord[] = [
        ...this.store.getAllTasks(),
        ...this.store.getAllProjects(),
      ].filter((e) => !e.statusChangedAt && Boolean(e.editedAt || e.createdAt))

      for (const entity of targets) {
        // Re-read in case the entity changed while earlier pages were being patched.
        const current = this.store.getEntityByPageName(entity.originalName)
        if (!current || current.statusChangedAt) continue
        const stamp = current.editedAt || current.createdAt
        if (!stamp) continue
        try {
          this.suppressEditedTouch(current.originalName)
          if (current.entityType === 'task') {
            this.todoSync.suppress(`page:${current.lowerName}`)
          }
          const nextBlock1 = await this.patchPageBlock1(current.originalName, {
            'status-changed': stamp,
          })
          this.store.upsertLocalEntity(
            {
              ...current,
              statusChangedAt: stamp,
              rawBlock1Content: nextBlock1,
              hasPropertiesBlock: isPropertiesBlock(nextBlock1),
            },
            false
          )
          updatedCount++
        } catch (err) {
          console.error(
            `[logseq-advanced-task-manager] failed to backfill status-changed on "${current.originalName}":`,
            err
          )
          failedPages.push(current.originalName)
        }
      }
    } finally {
      this.statusChangedBackfillRunning = false
    }

    if (updatedCount > 0) {
      this.store.notify()
    }
    return { updatedCount, failedPages }
  }

  private async ensureLabelColors(labels: string[]): Promise<void> {
    if (labels.length === 0) return
    const currentColors = { ...this.store.settings.labelColors }
    let changed = false
    for (const label of labels) {
      const clean = label.trim()
      if (!clean) continue
      if (!currentColors[clean]) {
        currentColors[clean] = getLabelColor(clean, currentColors)
        changed = true
      }
    }
    if (changed) {
      this.store.updateGraphState({ labelColors: currentColors })
    }
  }

  private async writeInitialBlock1(pageUuid: string, block1Content: string): Promise<void> {
    if (!block1Content) return
    const blocks = await logseq.Editor.getPageBlocksTree(pageUuid)
    if (blocks && blocks.length > 0) {
      const first = blocks[0]
      if (!first.content?.trim()) {
        await logseq.Editor.updateBlock(first.uuid, block1Content)
        return
      }
    }
    await logseq.Editor.prependBlockInPage(pageUuid, block1Content)
  }

  private async patchPageBlock1(
    pageName: string,
    updates: Record<string, string | null | undefined>
  ): Promise<string> {
    const page = await logseq.Editor.getPage(pageName)
    const pageId = page?.uuid ?? pageName
    const blocks = await logseq.Editor.getPageBlocksTree(pageId)

    if (!blocks || blocks.length === 0) {
      const next = patchPropertiesContent('', updates)
      if (next) {
        await logseq.Editor.prependBlockInPage(pageId, next)
      }
      return next
    }

    const first = blocks[0]
    const firstContent = first.content ?? ''

    if (!firstContent.trim() || isPropertiesBlock(firstContent)) {
      const next = patchPropertiesContent(firstContent, updates)
      await logseq.Editor.updateBlock(first.uuid, next)
      return next
    }

    // First block holds user-authored prose (manually created Task/Project page):
    // prepend a dedicated properties Block 1 above it so zero user text is lost.
    const next = patchPropertiesContent('', updates)
    if (next) {
      await logseq.Editor.prependBlockInPage(pageId, next)
    }
    return next
  }

  /**
   * Stamp `edited::` after a user edit made directly in the page Markdown.
   * When `previousStatus` differs from the current status (the user hand-edited
   * `status::`), also stamp `status-changed::` and record the transition.
   */
  public async touchEditedTimeIfNeeded(
    pageName: string,
    opts: { previousStatus?: string | null } = {}
  ): Promise<boolean> {
    if (!this.store.hasHydratedGraph) return false
    if (this.isEditedTouchSuppressed(pageName)) return false
    const existing = this.store.getEntityByPageName(pageName)
    if (!existing) return false

    const nowTs = this.formatNowTimestamp()
    const previousStatus = opts.previousStatus ?? null
    const stampStatus = previousStatus !== null && previousStatus !== existing.status
    if (existing.editedAt === nowTs && !stampStatus) return false

    const updates: Record<string, string | null> = { edited: nowTs }
    if (stampStatus) updates['status-changed'] = nowTs

    this.suppressEditedTouch(existing.originalName)
    if (existing.entityType === 'task') {
      this.todoSync.suppress(`page:${existing.lowerName}`)
    }
    const nextBlock1 = await this.patchPageBlock1(existing.originalName, updates)
    this.store.upsertLocalEntity({
      ...existing,
      editedAt: nowTs,
      ...(stampStatus ? { statusChangedAt: nowTs } : {}),
      rawBlock1Content: nextBlock1,
      hasPropertiesBlock: isPropertiesBlock(nextBlock1),
    })
    if (stampStatus) {
      void this.store.statusHistory.record(existing.ticketId, {
        at: nowTs,
        from: previousStatus,
        to: existing.status,
      })
    }
    return true
  }

  private async repairPropertyLinkIfNeeded(
    taskPageName: string,
    propertyKey: string,
    oldPageName: string,
    newPageName: string
  ): Promise<void> {
    const blocks = await logseq.Editor.getPageBlocksTree(taskPageName)
    const first = blocks?.[0]
    if (!first || typeof first.content !== 'string' || !isPropertiesBlock(first.content)) {
      return
    }
    const patched = replacePropertyLinkTarget(first.content, propertyKey, oldPageName, newPageName)
    if (patched.changed) {
      this.suppressEditedTouch(taskPageName)
      this.todoSync.suppress(`page:${taskPageName.toLowerCase()}`)
      await logseq.Editor.updateBlock(first.uuid, patched.content)
    }
  }
}
