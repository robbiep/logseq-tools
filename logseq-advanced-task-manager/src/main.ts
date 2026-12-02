import '@logseq/libs'
import type { BlockEntity, SettingSchemaDesc } from '@logseq/libs/dist/LSPlugin'
import { EntityMutations } from './data/mutations'
import { GraphHydrationController } from './data/hydration'
import { isPageConfirmedEmpty } from './data/pageEmptiness'
import { PageIndex } from './data/pageIndex'
import { type LiveTicketConflict, TicketReconciler } from './data/reconcile'
import { TaskManagerStore } from './data/store'
import { TodoSyncManager } from './data/todoSync'
import { InlinePillsManager } from './host/inlinePills'
import { HostDomObserver } from './host/observer'
import { PageViewsManager } from './host/pageViews'
import { redirectProjectsPageToTasksHub } from './host/projectsRedirect'
import { SearchResultsManager } from './host/searchResults'
import { SidebarShortcutManager } from './host/sidebar'
import {
  formatEntityPageName,
  formatRenameNotification,
  parseEntityPageName,
  sanitizeTitleForPageName,
  toWikiLink,
} from './model/naming'
import type { EntityRecord } from './model/types'
import { reportFailure } from './reportFailure'
import { STYLES } from './styles'
import { BulkProgressDialog } from './ui/bulkProgress'
import type { UiContext } from './ui/context'
import { closeActiveDatePicker } from './ui/datePicker'
import { closeActiveIconPicker } from './ui/iconPicker'
import {
  closeActiveModal,
  openConfirmDeleteModal,
  openCreateProjectModal,
  openCreateTaskModal,
  openPromoteModalForLegacyItem,
  openPromoteTaskModal,
  openTicketConflictModal,
} from './ui/modals'
import { closeActivePageAutocomplete } from './ui/pageAutocomplete'
import { closeActivePicker } from './ui/pickers'
import { closeActiveProjectSortPopover } from './ui/projectHeader'
import { closeActiveRenamePopover } from './ui/renamePopover'
import { closeActiveSettingsDrawer, openSettingsDrawer } from './ui/settingsDrawer'
import { closeActiveStatusPopover } from './ui/statusPopover'
import { closeActiveHubPopover } from './ui/tasksHub'

const SETTINGS_SCHEMA: SettingSchemaDesc[] = [
  {
    key: 'hideRawPropertiesOnEntityPages',
    type: 'boolean',
    default: true,
    title: 'Hide raw properties on Task & Project pages',
    description:
      'Visually collapse Block 1 raw Markdown properties on Task/Project pages while keeping a toggle in the page header menu.',
  },
  {
    key: 'defaultHubGroupBy',
    type: 'enum',
    enumChoices: ['project', 'status', 'statusGroup', 'priority', 'none'],
    enumPicker: 'select',
    default: 'project',
    title: 'Default Tasks Hub grouping',
    description: 'Default grouping mode when opening the [[Tasks]] Hub.',
  },
  {
    key: 'showCompletedByDefault',
    type: 'boolean',
    default: false,
    title: 'Show completed tasks by default',
    description: 'Include completed and canceled tasks and projects by default in the Tasks Hub.',
  },
  {
    key: 'enableLinkedTodoSync',
    type: 'boolean',
    default: true,
    title: 'Enable 2-way TODO marker sync',
    description:
      'Sync native TODO/DOING/WAITING/DONE/CANCELED markers on blocks explicitly linking to [[Tasks/(T-N) ...]].',
  },
]

function getHostDocument(): Document | null {
  try {
    const doc = (window.top || window.parent)?.document
    if (doc) return doc
  } catch {
    // Ignore cross-origin error
  }
  return null
}

async function main(): Promise<void> {
  logseq.useSettingsSchema(SETTINGS_SCHEMA)
  logseq.provideStyle(STYLES)

  const hostDoc = getHostDocument()
  if (!hostDoc) {
    console.error('[logseq-advanced-task-manager] Cannot access host document')
    return
  }

  const store = new TaskManagerStore()
  store.updateSettings(logseq.settings)

  const todoSync = new TodoSyncManager(store)
  const mutations = new EntityMutations(store, todoSync)
  const bulkProgress = new BulkProgressDialog(hostDoc)
  mutations.setBulkProgressListener(bulkProgress.handle)

  const rawPropsOverrides = new Set<string>()

  const openPage = (pageName: string, shiftKey = false) => {
    if (shiftKey) {
      const opening = logseq.Editor.getPage(pageName).then((page) => {
        if (page?.uuid) {
          logseq.Editor.openInRightSidebar(page.uuid)
        } else {
          logseq.App.pushState('page', { name: pageName })
        }
      })
      reportFailure({ showToast }, opening, 'Could not open page')
    } else {
      logseq.App.pushState('page', { name: pageName })
    }
  }

  const openTasksHubPage = async (shiftKey = false) => {
    await mutations.ensureTasksHubPage()
    if (shiftKey) {
      openPage('Tasks', true)
    } else {
      logseq.App.pushState('page', { name: 'Tasks' })
    }
  }

  const openTasksHubFromUi = (shiftKey = false) =>
    reportFailure({ showToast }, openTasksHubPage(shiftKey), 'Could not open Tasks')

  const redirectProjectsPage = () =>
    redirectProjectsPageToTasksHub(() => mutations.ensureTasksHubPage())

  const showToast = (
    msg: string,
    status: 'success' | 'info' | 'warning' | 'error' = 'info'
  ) => {
    void logseq.UI.showMsg(msg, status)
  }

  const copyToClipboard = async (text: string) => {
    try {
      await (hostDoc.defaultView?.navigator || navigator).clipboard.writeText(text)
      showToast(`Copied ${text}`, 'success')
    } catch {
      showToast(text, 'info')
    }
  }

  let pageViews: PageViewsManager
  let hydration: GraphHydrationController
  const pageIndex = new PageIndex(() => logseq.Editor.getAllPages())

  const ctx: UiContext = {
    doc: hostDoc,
    store,
    mutations,
    todoSync,
    searchPages: (query) => pageIndex.search(query),
    openPage,
    openTasksHub: (pane = 'tasks', shiftKey = false) => {
      if (shiftKey) {
        pageViews.setPendingSidebarHubPane(pane)
      } else {
        pageViews.setHubPane(pane)
      }
      openPage('Tasks', shiftKey)
    },
    showToast,
    copyToClipboard,
    isRawPropsShownForPage: (pageLower: string) => rawPropsOverrides.has(pageLower),
    toggleRawPropsForPage: (pageLower: string) => {
      if (rawPropsOverrides.has(pageLower)) {
        rawPropsOverrides.delete(pageLower)
      } else {
        rawPropsOverrides.add(pageLower)
      }
      pageViews.refreshMounted()
    },
    openCreateTaskModal: (defaults) => openCreateTaskModal(ctx, defaults),
    openCreateProjectModal: (opts) => openCreateProjectModal(ctx, opts),
    openPromoteModalForBlock: async (blockUuid: string, initialContent?: string) => {
      let content = initialContent
      if (content === undefined) {
        const block = await logseq.Editor.getBlock(blockUuid)
        content = block?.content ?? ''
      }
      openPromoteTaskModal(ctx, { blockUuid, rawContent: content })
    },
    openPromoteModalForItem: (item) => openPromoteModalForLegacyItem(ctx, item),
    openConfirmDeleteTask: (task) => {
      const subCount = store
        .getAllTasks()
        .filter((t) => (t.parentTask ?? '').toLowerCase() === task.lowerName).length
      const extra =
        subCount > 0
          ? ` Its ${subCount} direct subtask(s) will be re-parented automatically.`
          : ''
      openConfirmDeleteModal(ctx, {
        title: `Delete ${task.ticketId}?`,
        message: `Are you sure you want to delete "${task.title}"?${extra}`,
        confirmLabel: 'Delete Task',
        onConfirm: async () => {
          await mutations.deleteTask(task.originalName)
          showToast(`Deleted ${task.ticketId}`, 'info')
          openTasksHubFromUi()
        },
      })
    },
    openConfirmDeleteProject: (project) => {
      const linkedCount = store
        .getAllTasks()
        .filter((t) => (t.project ?? '').toLowerCase() === project.lowerName).length
      openConfirmDeleteModal(ctx, {
        title: `Delete ${project.ticketId}?`,
        message: `Are you sure you want to delete "${project.title}"? ${linkedCount} linked task(s) will be moved to Unassigned without being deleted.`,
        confirmLabel: 'Delete Project',
        onConfirm: async () => {
          await mutations.deleteProject(project.originalName)
          showToast(`Deleted ${project.ticketId}`, 'info')
          openTasksHubFromUi()
        },
      })
    },
    openSettingsDrawer: () => openSettingsDrawer(ctx),
    rewriteLiveHubStatusFilters: (taskChanges, projectChanges) => {
      pageViews.rewriteHubStatusFilters(taskChanges, projectChanges)
    },
    saveGraphState: (patch, opts) => store.updateGraphState(patch, opts),
    openTicketConflictModal: (conflict: LiveTicketConflict) => {
      openTicketConflictModal(ctx, reconciler, conflict)
    },
    ensureHydrated: (reason, opts) => {
      hydration.ensureHydrated(reason, opts)
    },
  }

  pageViews = new PageViewsManager(ctx)

  const reconciler = new TicketReconciler(store, mutations, {
    showToast,
    onConflictDetected: (conflict) => {
      ctx.openTicketConflictModal(conflict)
    },
    onRenameCompleted: () => {
      observer.scheduleScan(40)
    },
  })

  const updateEntityStatus = (entity: EntityRecord, nextStatus: string) => {
    reportFailure(
      ctx,
      entity.entityType === 'task'
        ? mutations.updateTaskFields(entity.originalName, { status: nextStatus })
        : mutations.updateProjectFields(entity.originalName, { status: nextStatus })
    )
  }

  const renameEntityFromUi = async (entity: EntityRecord, nextTitle: string) => {
    if (!store.getEntityByPageName(entity.originalName)) {
      await store.refreshPages([entity.originalName])
    }

    const { sanitized } = sanitizeTitleForPageName(nextTitle)
    if (sanitized) {
      const targetName = formatEntityPageName(entity.entityType, entity.numericId, sanitized)
      if (targetName.toLowerCase() !== entity.lowerName) {
        const existingTarget = await logseq.Editor.getPage(targetName)
        // Delete a colliding page only when it is confirmed to be an empty stub; a transient
        // `null`/stale `[]` tree keeps it, and `renameEntity` then reports the collision.
        if (
          existingTarget &&
          (await isPageConfirmedEmpty(
            existingTarget.uuid,
            existingTarget.name || existingTarget.originalName || targetName
          ))
        ) {
          await logseq.Editor.deletePage(
            existingTarget.originalName || existingTarget.name || targetName
          )
        }
      }
    }

    const res = await mutations.renameEntity(entity.originalName, nextTitle)
    if (res.renamed && sanitized) {
      showToast(formatRenameNotification(entity.ticketId, entity.title, sanitized), 'success')
    }

    inlinePills.refreshAll()
  }

  const inlinePills = new InlinePillsManager(hostDoc, {
    getEntity: (pageName) => store.getEntityByPageName(pageName),
    getProject: (pageName) => store.getProject(pageName),
    getSettings: () => store.settings,
    getDateFormat: () => store.dateFormat,
    updateStatus: updateEntityStatus,
    renameEntity: (entity, nextTitle) => renameEntityFromUi(entity, nextTitle),
    searchPages: (query) => pageIndex.search(query),
    openPage,
  })

  const searchResults = new SearchResultsManager(hostDoc, {
    getEntity: (pageName) => store.getEntityByPageName(pageName),
    getSettings: () => store.settings,
  })

  const sidebar = new SidebarShortcutManager(hostDoc, (shiftKey) => {
    openTasksHubFromUi(shiftKey)
  })

  const observer = new HostDomObserver(hostDoc, inlinePills, pageViews, sidebar, searchResults)

  hydration = new GraphHydrationController({
    store,
    getCurrentGraphUrl: async () => {
      try {
        if (typeof logseq.App?.getCurrentGraph !== 'function') return null
        const graph = await logseq.App.getCurrentGraph()
        return graph?.url || graph?.path || graph?.name || null
      } catch {
        return null
      }
    },
    onGraphUrlChanged: () => {
      rawPropsOverrides.clear()
      pageIndex.invalidate()
      pageViews.resetForGraphChange()
    },
    onHydrated: () => {
      pageIndex.invalidate()
      observer.scheduleScan(40)
      void pageViews.refreshLegacyCount()
      void store.statusHistory.load()
      void mutations.backfillStatusChangedTimestamps()
    },
  })

  const unsubscribeStore = store.subscribe(() => {
    pageIndex.invalidate()
    inlinePills.refreshAll()
    searchResults.refreshAll()
    pageViews.refreshMounted()
  })

  // Context menu, Slash commands, Command palette
  const insertLinkIntoBlock = async (blockUuid: string | undefined, pageName: string) => {
    if (!blockUuid) return
    const blk = await logseq.Editor.getBlock(blockUuid)
    if (!blk) return
    const link = toWikiLink(pageName)
    const existing = (blk.content ?? '').trim()
    const next = existing ? `${existing} ${link}` : link
    await logseq.Editor.updateBlock(blockUuid, next)
    observer.scheduleScan(50)
  }

  const insertLinkFromUi = (blockUuid: string, pageName: string) =>
    reportFailure({ showToast }, insertLinkIntoBlock(blockUuid, pageName), 'Could not insert link')

  logseq.Editor.registerBlockContextMenuItem('Promote to Task', async (e) => {
    if (!e?.uuid) return
    await ctx.openPromoteModalForBlock(e.uuid)
  })

  logseq.Editor.registerSlashCommand('New Task', async (e) => {
    openCreateTaskModal(ctx, {
      onCreated: (task) => {
        if (e?.uuid) insertLinkFromUi(e.uuid, task.originalName)
      },
    })
  })

  logseq.Editor.registerSlashCommand('New Project', async (e) => {
    openCreateProjectModal(ctx, (project) => {
      if (e?.uuid) insertLinkFromUi(e.uuid, project.originalName)
    })
  })

  logseq.Editor.registerSlashCommand('Promote to Task', async (e) => {
    const uuid = e?.uuid || (await logseq.Editor.getCurrentBlock())?.uuid
    if (!uuid) {
      showToast('Place cursor inside a block to promote it.', 'warning')
      return
    }
    await ctx.openPromoteModalForBlock(uuid)
  })

  logseq.App.registerCommandPalette(
    { key: 'latm-open-hub', label: 'Advanced Task Manager: Open Tasks Hub' },
    () => openTasksHubFromUi()
  )

  // Logseq never awaits command palette or route callbacks, so their rejections
  // have to be caught here.
  const logFailure = (action: string) => (err: unknown) => {
    console.error(`[logseq-advanced-task-manager] ${action} failed:`, err)
  }
  const reportCommandFailure = (command: string) => (err: unknown) => {
    logFailure(command)(err)
    showToast(`${command} failed. See the developer console for details.`, 'error')
  }

  const newTaskFromPalette = async () => {
    const cur = await logseq.Editor.getCurrentBlock()
    openCreateTaskModal(ctx, {
      onCreated: (task) => {
        if (cur?.uuid) {
          insertLinkFromUi(cur.uuid, task.originalName)
        }
      },
    })
  }

  logseq.App.registerCommandPalette(
    { key: 'latm-new-task', label: 'Advanced Task Manager: New Task' },
    () => {
      newTaskFromPalette().catch(reportCommandFailure('New Task'))
    }
  )

  logseq.App.registerCommandPalette(
    { key: 'latm-new-project', label: 'Advanced Task Manager: New Project' },
    () => {
      openCreateProjectModal(ctx)
    }
  )

  const promoteCurrentBlockFromPalette = async () => {
    const cur = await logseq.Editor.getCurrentBlock()
    if (!cur?.uuid) {
      showToast('Place cursor inside a block to promote it.', 'warning')
      return
    }
    await ctx.openPromoteModalForBlock(cur.uuid, cur.content)
  }

  logseq.App.registerCommandPalette(
    {
      key: 'latm-promote-block',
      label: 'Advanced Task Manager: Promote Current Block to Task',
    },
    () => {
      promoteCurrentBlockFromPalette().catch(reportCommandFailure('Promote Current Block to Task'))
    }
  )

  // Subscriptions & Incremental DB updates
  let dbTimer: ReturnType<typeof setTimeout> | null = null
  const pendingChangedPages = new Set<string>()
  const pendingEditedPages = new Set<string>()
  const pendingChangedBlocks = new Map<string, BlockEntity>()
  let pendingTasksPageChanged = false

  const onEditorFocusOut = (e: Event) => {
    const target = e.target as HTMLElement | null
    if (!target || target.tagName !== 'TEXTAREA') return
    if (target.closest?.('.editor-wrapper')) {
      reconciler.scheduleFlushDeferred(hostDoc, 220)
    }
  }
  hostDoc.addEventListener('focusout', onEditorFocusOut, true)

  const handleRouteChanged = async () => {
    reconciler.scheduleFlushDeferred(hostDoc, 120)
    // The replacement route re-enters this handler for [[Tasks]].
    if (await redirectProjectsPage()) return
    const page = (await logseq.Editor.getCurrentPage()) as {
      originalName?: string
      name?: string
    } | null
    const pageName =
      typeof page?.originalName === 'string'
        ? page.originalName
        : typeof page?.name === 'string'
          ? page.name
          : ''
    const lower = pageName.trim().toLowerCase()
    sidebar.setActive(lower === 'tasks')
    hydration.ensureHydrated('route-changed', {
      forceIfEmpty: lower === 'tasks' || Boolean(parseEntityPageName(pageName)),
    })
    observer.scheduleScan(60)
  }

  const offRoute = logseq.App.onRouteChanged(() => {
    handleRouteChanged().catch(logFailure('Route change handling'))
  })

  const offDb = logseq.DB.onChanged(({ blocks }) => {
    if (Array.isArray(blocks)) {
      for (const blk of blocks) {
        if (!blk) continue
        if (blk.uuid) pendingChangedBlocks.set(blk.uuid, blk)
        const pageName =
          (blk.page as { originalName?: string; name?: string } | undefined)?.originalName ||
          (blk.page as { name?: string } | undefined)?.name
        if (pageName) {
          if (pageName.trim().toLowerCase() === 'tasks') {
            pendingTasksPageChanged = true
          } else if (parseEntityPageName(pageName)) {
            pendingChangedPages.add(pageName)
            if (store.hasHydratedGraph && !mutations.isEditedTouchSuppressed(pageName)) {
              pendingEditedPages.add(pageName)
            }
          }
        } else if (
          typeof blk.content === 'string' &&
          (blk.content.includes('latm-state:') || blk.content.includes('latm-status-history:'))
        ) {
          pendingTasksPageChanged = true
        }
      }
    }

    if (dbTimer) clearTimeout(dbTimer)
    dbTimer = setTimeout(() => {
      dbTimer = null
      const pageBatch = Array.from(pendingChangedPages)
      const editedPageBatch = Array.from(pendingEditedPages)
      const blockBatch = Array.from(pendingChangedBlocks.values())
      const shouldRefreshTasksState = pendingTasksPageChanged
      pendingChangedPages.clear()
      pendingEditedPages.clear()
      pendingChangedBlocks.clear()
      pendingTasksPageChanged = false

      const applyChanges = async () => {
        pageIndex.invalidate()
        if (!store.hasHydratedGraph) {
          hydration.ensureHydrated('db-changed')
        }
        if (shouldRefreshTasksState) {
          await store.refreshGraphStateFromTasksPage()
          await store.statusHistory.load()
        }
        const statusBefore = new Map<string, string | undefined>()
        for (const pageName of editedPageBatch) {
          statusBefore.set(pageName, store.getEntityByPageName(pageName)?.status)
        }
        if (pageBatch.length > 0) {
          await store.refreshPages(pageBatch)
        }
        for (const pageName of editedPageBatch) {
          const prevStatus = statusBefore.get(pageName)
          const nextStatus = store.getEntityByPageName(pageName)?.status
          await mutations.touchEditedTimeIfNeeded(pageName, {
            previousStatus:
              prevStatus !== undefined && nextStatus !== undefined && prevStatus !== nextStatus
                ? prevStatus
                : null,
          })
        }
        if (blockBatch.length > 0) {
          await todoSync.handleDbChangedBlocks(blockBatch, async (taskName, nextStatus, opts) => {
            await mutations.updateTaskFields(taskName, { status: nextStatus }, opts)
          })
          await reconciler.handleChangedBlocks(blockBatch, hostDoc)
        }
        observer.scheduleScan(40)
      }
      reportFailure({ showToast }, applyChanges(), 'Syncing page changes failed')
    }, 180)
  })

  const offGraph = logseq.App.onCurrentGraphChanged(() => {
    rawPropsOverrides.clear()
    pageIndex.invalidate()
    store.resetForGraphChange()
    pageViews.resetForGraphChange()
    void hydration.trigger('graph-changed')
  })

  const offGraphIndexed =
    typeof logseq.App.onGraphAfterIndexed === 'function'
      ? logseq.App.onGraphAfterIndexed(() => {
          pageIndex.invalidate()
          void hydration.trigger('graph-indexed')
        })
      : undefined

  const offSettings = logseq.onSettingsChanged((next) => {
    store.updateSettings(next as Record<string, unknown>)
  })

  logseq.beforeunload(async () => {
    if (dbTimer) clearTimeout(dbTimer)
    hostDoc.removeEventListener('focusout', onEditorFocusOut, true)
    hydration.destroy()
    reconciler.destroy()
    offRoute?.()
    offDb?.()
    offGraph?.()
    offGraphIndexed?.()
    offSettings?.()
    unsubscribeStore()
    observer.destroy()
    inlinePills.destroy()
    searchResults.destroy()
    pageViews.destroy()
    sidebar.destroy()
    closeActiveStatusPopover()
    closeActiveIconPicker()
    closeActiveRenamePopover()
    closeActivePageAutocomplete()
    closeActiveDatePicker()
    closeActivePicker()
    closeActiveHubPopover()
    closeActiveProjectSortPopover()
    closeActiveModal()
    closeActiveSettingsDrawer()
    mutations.setBulkProgressListener(null)
    bulkProgress.destroy()
    hostDoc.documentElement?.classList.remove('latm-dragging-active')
    hostDoc.body?.classList.remove('latm-dragging-active')
  })

  observer.start()
  void hydration.trigger('startup')
  // onRouteChanged doesn't fire for the page already open when the plugin loads.
  void redirectProjectsPage()
}

logseq.ready(main).catch((err) => {
  console.error('[logseq-advanced-task-manager] failed to initialize:', err)
})
