import '@logseq/libs'
import type { SettingSchemaDesc, SimpleCommandKeybinding } from '@logseq/libs/dist/LSPlugin'
import { DbChangeProcessor, isHistoryTx } from './data/dbChangeProcessor'
import { EntityMutations } from './data/mutations'
import { ExternalSyncController } from './data/externalSync'
import { GraphHydrationController } from './data/hydration'
import { namesFromRows, PAGES_WITH_BLOCKS_QUERY, PageIndex } from './data/pageIndex'
import { type LiveTicketConflict, TicketReconciler } from './data/reconcile'
import { isCommentsOnlyChange, TaskManagerStore } from './data/store'
import { TodoSyncManager } from './data/todoSync'
import { InlinePillsManager } from './host/inlinePills'
import { PAGE_MENU_CONVERSIONS, PageMenuFilter } from './host/pageMenuFilter'
import { RecentPillsManager } from './host/recentPills'
import { ReferenceCommentsManager } from './host/referenceComments'
import { clearReferenceEntityProps } from './host/referenceProps'
import { HostDomObserver } from './host/observer'
import { PageViewsManager } from './host/pageViews'
import { TASKS_HUB_PAGE_LOWER, TASKS_HUB_PAGE_NAME } from './hubPage'
import { redirectNamespacePagesToTasksHub } from './host/projectsRedirect'
import { SearchResultsManager } from './host/searchResults'
import { SidebarShortcutManager } from './host/sidebar'
import { TopbarShortcutManager } from './host/topbar'
import {
  isPossiblyStaleEntityName,
  redirectStaleRoute,
  resolveStaleEntityTarget,
} from './host/staleEntityRedirect'
import {
  formatRenameNotification,
  parseEntityPageName,
  sanitizeTitleForPageName,
  toWikiLink,
} from './model/naming'
import { createNotifier } from './model/notifications'
import { DEFAULT_NEW_TASK_SHORTCUT } from './model/shortcut'
import type { PageSearchOptions, PageSearchResult } from './model/pageIndex'
import type { EntityRecord } from './model/types'
import { reportFailure, showFailureToast } from './reportFailure'
import { STYLES } from './styles'
import { BulkProgressDialog } from './ui/bulkProgress'
import { clearFailedComments } from './ui/commentThread'
import type { UiContext } from './ui/context'
import { convertFromPageMenu } from './ui/conversion'
import { openCreateTaskModal } from './ui/createTaskDialog'
import { installOpenModifierTracker } from './ui/inlineTitleCell'
import { destroyLabelTextMeasurers } from './ui/labelFit'
import { annotateEntitySearchResults } from './ui/pageAutocomplete'
import { installLogseqSearchShortcut } from './ui/logseqSearchShortcut'
import { installNewTaskShortcut } from './ui/newTaskShortcut'
import {
  closeActiveModal,
  openConfirmDeleteModal,
  openCreateProjectModal,
  openPromoteModalForLegacyItem,
  openPromoteTaskModal,
  openTicketConflictModal,
} from './ui/modals'
import { closeAllPopovers } from './ui/popoverManager'
import { closeActiveSettingsDrawer, openSettingsDrawer } from './ui/settingsDrawer'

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
  {
    key: 'newTaskShortcut',
    type: 'string',
    default: DEFAULT_NEW_TASK_SHORTCUT,
    title: 'New Task shortcut',
    description:
      'Opens the New Task dialog from anywhere. Modifiers (mod, ctrl, alt, shift) and one letter or digit joined with "+"; mod is Cmd on macOS and Ctrl elsewhere. The default is used when this is not a valid shortcut.',
  },
  // Toast notification toggles (U-30, `model/notifications.ts`). Machine-local, all on by default.
  {
    key: 'notificationsHeading',
    type: 'heading',
    default: null,
    title: 'Notifications',
    description: 'Toast messages the plugin shows. Console logging, dialogs and inline form errors are never silenced.',
  },
  {
    key: 'showNotifications',
    type: 'boolean',
    default: true,
    title: 'Show notifications',
    description: 'Show plugin toast notifications at all. When off, no toast shows, whatever the group settings below say.',
  },
  {
    key: 'showErrorNotifications',
    type: 'boolean',
    default: true,
    title: 'Errors',
    description: 'Failures, invalid input, conflicts, partial failures and edits stopped by a graph switch.',
  },
  {
    key: 'showInfoNotifications',
    type: 'boolean',
    default: true,
    title: 'Info',
    description:
      'Confirmations and informational messages: created, renamed, promoted, cloned, deleted, converted, copied, views and settings saved, adjusted titles, duplicate-link fixes.',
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
  // Pointer cursor over row titles while Shift/Cmd/Ctrl is held (U-74), and the sidebar icon on
  // row Open buttons while Shift is (T-21250).
  const removeOpenModifierTracker = installOpenModifierTracker(hostDoc)
  mutations.setBulkProgressListener(bulkProgress.handle)

  const rawPropsOverrides = new Set<string>()

  const staleRedirectDeps = {
    store,
    isRenaming: (ticketId: string) => mutations.isRenaming(ticketId),
  }
  // Stale names redirected away from, whose empty auto-created page (if any) is deleted by the
  // next route change once the route has left them (`cleanUpStalePages`). Per graph: cleared on
  // graph change, so a name from graph A never deletes a same-named page in graph B (M-19).
  const staleNamesToClean = new Set<string>()
  // Bumped on every route change (and graph change), so a handler that awaited can tell a newer
  // route arrived.
  let routeSeq = 0
  // Set by `beforeunload`: in-flight navigations stop instead of acting on a torn-down plugin.
  let unloaded = false
  /**
   * Whether an async navigation started at `epoch` may still act: Logseq OG's `pushState` /
   * `openInRightSidebar` act on whichever graph is open NOW, so one that resolves after a graph
   * switch would open (and create) graph A's page in graph B (M-19).
   */
  const navigationStillValid = (epoch: number) => !unloaded && epoch === store.graphEpoch

  const openResolvedPage = (pageName: string, shiftKey: boolean) => {
    if (shiftKey) {
      const epoch = store.graphEpoch
      const opening = logseq.Editor.getPage(pageName).then((page) => {
        if (!navigationStillValid(epoch)) return
        if (page?.uuid) {
          logseq.Editor.openInRightSidebar(page.uuid)
        } else {
          logseq.App.pushState('page', { name: pageName })
        }
      })
      reportFailure({ showToast }, opening, 'Could not open page')
    } else {
      // Already at the top of the Hub: no duplicate history entry (one Back press per repeated click).
      if (pageName.trim().toLowerCase() === TASKS_HUB_PAGE_LOWER && pageViews.reopenMountedHub()) return
      logseq.App.pushState('page', { name: pageName })
    }
  }

  // DT-4: a stale pre-rename Task/Project name (old pill, breadcrumb or title link) opens the live
  // renamed page instead, since navigating to the old name would make Logseq recreate it. Names
  // the store holds, and non-entity pages, open synchronously as before.
  const openPage = (pageName: string, shiftKey = false) => {
    if (!isPossiblyStaleEntityName(pageName, store)) {
      openResolvedPage(pageName, shiftKey)
      return
    }
    const epoch = store.graphEpoch
    const opening = resolveStaleEntityTarget(pageName, staleRedirectDeps).then((live) => {
      if (!navigationStillValid(epoch)) return
      if (live) staleNamesToClean.add(pageName)
      openResolvedPage(live ?? pageName, shiftKey)
    })
    reportFailure({ showToast }, opening, 'Could not open page')
  }

  const getBlockContent = async (blockUuid: string): Promise<string | null> => {
    const block = await logseq.Editor.getBlock(blockUuid)
    return block?.content ?? null
  }

  // Looked up first: like an unknown page name, Logseq would open an unknown uuid as a new page.
  const openBlock = (blockUuid: string, shiftKey = false) => {
    const epoch = store.graphEpoch
    const opening = getBlockContent(blockUuid).then((content) => {
      if (!navigationStillValid(epoch)) return
      if (content === null) showToast('This block no longer exists.', 'warning')
      else if (shiftKey) logseq.Editor.openInRightSidebar(blockUuid)
      else logseq.App.pushState('page', { name: blockUuid })
    })
    reportFailure({ showToast }, opening, 'Could not open block')
  }

  const openTasksHubPage = async (shiftKey = false) => {
    await mutations.ensureTasksHubPage()
    openPage(TASKS_HUB_PAGE_NAME, shiftKey)
  }

  const openTasksHubFromUi = (shiftKey = false) =>
    reportFailure({ showToast }, openTasksHubPage(shiftKey), 'Could not open Tasks')

  const redirectNamespacePage = () =>
    redirectNamespacePagesToTasksHub(
      () => mutations.ensureTasksHubPage(),
      // [[Tasks]] / [[Projects]] open their own Hub pane; [[Tasks Hub]] keeps the last one.
      (pane) => pageViews.setHubPane(pane)
    )

  // The only `logseq.UI.showMsg` call: every toast passes the notification settings check.
  const showToast = createNotifier(
    () => store.settings,
    (msg, status) => {
      void logseq.UI.showMsg(msg, status)
    }
  )

  const copyToClipboard = async (text: string, opts?: { successMessage?: string; errorMessage?: string }) => {
    try {
      await (hostDoc.defaultView?.navigator || navigator).clipboard.writeText(text)
      showToast(opts?.successMessage ?? `Copied ${text}`, 'success')
    } catch {
      // A failure, so a warning (Errors group): still shown with Info toasts off, and the text
      // in it is the user's only way to copy it by hand.
      showToast(opts?.errorMessage ?? `Could not copy to clipboard: ${text}`, 'warning')
    }
  }

  let pageViews: PageViewsManager
  let hydration: GraphHydrationController
  const pageIndex = new PageIndex(
    () => logseq.Editor.getAllPages(),
    async () => namesFromRows(await logseq.DB.datascriptQuery(PAGES_WITH_BLOCKS_QUERY))
  )
  // Every `PageAutocompleteController` searches through this: Task/Project results carry their
  // ticket, title and status so they render as pills without the namespace (U-36).
  const searchPagesForAutocomplete = async (
    query: string,
    opts?: PageSearchOptions
  ): Promise<PageSearchResult[]> =>
    annotateEntitySearchResults(await pageIndex.search(query, opts), {
      getEntity: (pageName) => store.getEntityByPageName(pageName),
      getSettings: () => store.settings,
    })

  const ctx: UiContext = {
    doc: hostDoc,
    store,
    mutations,
    todoSync,
    searchPages: searchPagesForAutocomplete,
    listPagePropertyKeys: () => pageIndex.listPropertyKeys(),
    openPage,
    openBlock,
    getBlockContent,
    renameEntity: (entity, nextTitle) => renameEntityFromUi(entity, nextTitle),
    openTasksHub: (pane = 'tasks', shiftKey = false) => {
      if (shiftKey) {
        pageViews.setPendingSidebarHubPane(pane)
      } else {
        pageViews.setHubPane(pane)
      }
      // Ensure the page first: a Right Sidebar open needs its UUID.
      reportFailure(
        { showToast },
        mutations.ensureTasksHubPage().then(() => openPage(TASKS_HUB_PAGE_NAME, shiftKey)),
        'Could not open Tasks Hub'
      )
    },
    openHubTempView: (req) => {
      pageViews.openHubTempView(req)
      const opening = mutations
        .ensureTasksHubPage()
        .then(() => openPage(TASKS_HUB_PAGE_NAME, false))
        .catch((err: unknown) => {
          // Never leave the request pending: the next, unrelated Hub open would show it.
          pageViews.cancelPendingTempView(req)
          throw err
        })
      reportFailure({ showToast }, opening, 'Could not open Tasks Hub')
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
      pageViews.refreshMounted({ allowPatch: false })
      // Block 1's links have no pills while it is hidden.
      inlinePills.scan()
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
    refreshLegacyTodos: () => pageViews.refreshLegacyCount(),
    openConfirmDeleteTask: (task, opts) => {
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
          if (!opts?.keepRoute) openTasksHubFromUi()
        },
      })
    },
    openConfirmDeleteProject: (project, opts) => {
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
          if (!opts?.keepRoute) openTasksHubFromUi()
        },
      })
    },
    openSettingsDrawer: () => openSettingsDrawer(ctx),
    rewriteLiveHubStatusFilters: (taskChanges, projectChanges) => {
      pageViews.rewriteHubStatusFilters(taskChanges, projectChanges)
    },
    rewriteLiveHubCustomPropertyKeys: (taskRenames, projectRenames) => {
      pageViews.rewriteHubCustomPropertyKeys(taskRenames, projectRenames)
    },
    rewriteLiveHubFilters: (task, project) => {
      pageViews.rewriteHubFilters(task, project)
    },
    saveGraphState: (patch, opts) => store.updateGraphState(patch, opts),
    openTicketConflictModal: (conflict: LiveTicketConflict) => {
      openTicketConflictModal(ctx, reconciler, conflict)
    },
    ensureHydrated: (reason, opts) => {
      hydration.ensureHydrated(reason, opts)
    },
    onEntityPageOpened: (pageName) => externalSync.pageOpened(pageName),
  }

  pageViews = new PageViewsManager(ctx)
  mutations.setEntityDeletedListener((deleted) => pageViews.pruneDeletedEntityFromHubs(deleted))
  mutations.setRouteRestoringListener((pageName) => pageViews.onRouteRestoring(pageName))
  store.setPageMovedListener((move) =>
    reportFailure(ctx, mutations.repairReferencesAfterPageMove(move), 'Repairing renamed links')
  )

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

    // `renameEntity` itself clears an empty stub at the target name (or reports a non-empty one).
    const { sanitized } = sanitizeTitleForPageName(nextTitle)
    const res = await mutations.renameEntity(entity.originalName, nextTitle, {
      expectedUuid: entity.uuid,
    })
    if (res.renamed && sanitized) {
      showToast(formatRenameNotification(entity.ticketId, entity.title, sanitized), 'success')
    }

    inlinePills.refreshAll()
  }

  const inlinePills = new InlinePillsManager(hostDoc, {
    // `InlinePillsManager.resolveTarget` (M-22): the exact page when it has properties, else the
    // page the pill showed before (by uuid, DT-2), else the live entity a pre-rename name stands
    // for (DT-4 / B2.3), so status/rename edits and clicks target the renamed page, not the old
    // one, while a property-less page sharing the ticket ID in a conflict keeps its own pill.
    getEntity: (pageName) => store.getEntityByPageName(pageName),
    getLiveEntity: (pageName) => store.getLiveEntity(pageName),
    getEntityByUuid: (uuid) => store.getEntityByUuid(uuid),
    getEntitiesByTicketId: (ticketId) => store.getEntitiesByTicketId(ticketId),
    getProject: (pageName) => store.getProject(pageName),
    getSettings: () => store.settings,
    getDateFormat: () => store.dateFormat,
    updateStatus: updateEntityStatus,
    renameEntity: (entity, nextTitle) => renameEntityFromUi(entity, nextTitle),
    searchPages: (query) => searchPagesForAutocomplete(query),
    openPage,
  })

  const searchResults = new SearchResultsManager(hostDoc, {
    getEntity: (pageName) => store.getEntityByPageName(pageName),
    getSettings: () => store.settings,
  })

  const recentPills = new RecentPillsManager(hostDoc, {
    getLiveEntity: (pageName) => store.getLiveEntity(pageName),
    getSettings: () => store.settings,
  })

  const sidebar = new SidebarShortcutManager(
    hostDoc,
    (shiftKey) => openTasksHubFromUi(shiftKey),
    (pane, shiftKey) => ctx.openTasksHub?.(pane, shiftKey)
  )

  const topbar = new TopbarShortcutManager(hostDoc, (shiftKey) => {
    openTasksHubFromUi(shiftKey)
  })
  const referenceComments = new ReferenceCommentsManager(ctx)

  const observer = new HostDomObserver(
    hostDoc,
    inlinePills,
    pageViews,
    sidebar,
    searchResults,
    topbar,
    referenceComments,
    recentPills
  )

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
    onGraphUrlChanged: () => resetViewsForGraphChange(),
    onHydrated: () => {
      pageIndex.invalidate()
      observer.scheduleScan(40)
      void pageViews.refreshLegacyCount()
    },
  })

  const unsubscribeStore = store.subscribe(() => {
    const change = store.lastChange
    referenceComments.sync()
    pageViews.refreshMounted()
    // Before `inlinePills.scan()`: links in what this shows again get their pills there.
    pageViews.syncLinkedReferences()
    // Nothing else shows comments or their count.
    if (change.kind !== 'full' && isCommentsOnlyChange(change)) return
    pageIndex.invalidate()
    // Not `refreshAll`: the views above may just have shown a native block (a setting changed).
    inlinePills.scan()
    searchResults.refreshAll()
    recentPills.scan()
    pageViews.syncCloneIndicators()
  })
  // Status history is shown only on Task/Project entity pages: its loads/writes refresh just
  // those sections, never Hubs, inline pills, search results or the page index.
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

  // Logseq never awaits command palette or route callbacks, so their rejections
  // have to be caught here.
  const logFailure = (action: string) => (err: unknown) => {
    console.error(`[logseq-advanced-task-manager] ${action} failed:`, err)
  }
  const removeSearchShortcut = installLogseqSearchShortcut(hostDoc, {
    openSearch: async () => logseq.App.invokeExternalCommand('logseq.go/search'),
    dismissBulkProgress: () => bulkProgress.dismiss(),
    onError: logFailure('Opening Logseq search'),
  })
  // Over an open dialog or the Settings drawer, whose input stays.
  const newTaskShortcut = installNewTaskShortcut(hostDoc, {
    getShortcut: () => store.settings.newTaskShortcut,
    open: (sidebarItem) =>
      openCreateTaskModal(ctx, pageViews.getNewTaskDefaults(sidebarItem), { stack: true }),
  })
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

  const promoteCurrentBlockFromPalette = async () => {
    const cur = await logseq.Editor.getCurrentBlock()
    if (!cur?.uuid) {
      showToast('Place cursor inside a block to promote it.', 'warning')
      return
    }
    await ctx.openPromoteModalForBlock(cur.uuid, cur.content)
  }

  // Logseq OG's `unregister_plugin_simple_command` (called on plugin reload/disable) only removes
  // command-palette entries present in `@shortcut-config/*shortcut-cmds`, which `register_plugin_simple_command`
  // populates only when `keybinding` is truthy. Passing `{ binding: '' }` registers the entry in
  // `*shortcut-cmds` without binding any shortcut, so reloading the plugin cleanly unregisters
  // these commands instead of logging "Command with same id already exist".
  const PALETTE_NO_KEYBINDING: SimpleCommandKeybinding = { binding: '' }

  logseq.Editor.registerBlockContextMenuItem('Promote to Task', async (e) => {
    if (!e?.uuid) return
    await ctx.openPromoteModalForBlock(e.uuid)
  })

  // Logseq's own page `...` menu (see `convertFromPageMenu`). Logseq renders these on every page;
  // `PageMenuFilter` hides the ones that don't apply to the page the menu was opened for (U-38).
  for (const [label, target] of PAGE_MENU_CONVERSIONS) {
    logseq.App.registerPageMenuItem(label, (e) => {
      if (e?.page) convertFromPageMenu(ctx, e.page, target)
    })
  }
  const pageMenuFilter = new PageMenuFilter(hostDoc, async (name) => {
    const page = await logseq.Editor.getPage(name)
    return page ? { journal: Boolean(page['journal?']), whiteboard: page.type === 'whiteboard' } : null
  })
  pageMenuFilter.start()

  logseq.App.registerCommandPalette(
    {
      key: 'latm-open-hub',
      label: 'Advanced Task Manager: Open Tasks Hub',
      keybinding: PALETTE_NO_KEYBINDING,
    },
    () => openTasksHubFromUi()
  )

  logseq.App.registerCommandPalette(
    {
      key: 'latm-new-task',
      label: 'Advanced Task Manager: New Task',
      keybinding: PALETTE_NO_KEYBINDING,
    },
    () => {
      newTaskFromPalette().catch(reportCommandFailure('New Task'))
    }
  )

  logseq.App.registerCommandPalette(
    {
      key: 'latm-new-project',
      label: 'Advanced Task Manager: New Project',
      keybinding: PALETTE_NO_KEYBINDING,
    },
    () => {
      openCreateProjectModal(ctx)
    }
  )

  logseq.App.registerCommandPalette(
    {
      key: 'latm-promote-block',
      label: 'Advanced Task Manager: Promote Current Block to Task',
      keybinding: PALETTE_NO_KEYBINDING,
    },
    () => {
      promoteCurrentBlockFromPalette().catch(reportCommandFailure('Promote Current Block to Task'))
    }
  )

  // Subscriptions & Incremental DB updates
  const dbChangeProcessor = new DbChangeProcessor({
    store,
    mutations,
    todoSync,
    reconciler,
    pageIndex,
    hydration,
    observer,
    resolvePageName: async (pageId) => {
      const page = await logseq.Editor.getPage(pageId)
      return page?.originalName || page?.name || null
    },
    getHostDoc: () => hostDoc,
    onStageError: (stage, err) => {
      showFailureToast({ showToast }, err, `Syncing page changes failed (${stage})`)
    },
  })

  // Changes made to files outside Logseq, which `DB.onChanged` never reports (T-21294).
  const externalSync = new ExternalSyncController({
    store,
    processor: dbChangeProcessor,
    isVisible: () => !hostDoc.hidden,
    hasOpenViews: () => pageViews.hasMountedViews(),
  })
  store.setReindexedPageReader((pageName) => dbChangeProcessor.refreshExternalPages([pageName]))
  const onWindowActive = () => externalSync.request()
  hostDoc.defaultView?.addEventListener('focus', onWindowActive)
  hostDoc.addEventListener('visibilitychange', onWindowActive)

  const onEditorFocusOut = (e: Event) => {
    const target = e.target as HTMLElement | null
    if (!target || target.tagName !== 'TEXTAREA') return
    if (target.closest?.('.editor-wrapper')) {
      reconciler.scheduleFlushDeferred(hostDoc, 220)
      dbChangeProcessor.scheduleFlushDeferred(220)
    }
  }
  hostDoc.addEventListener('focusout', onEditorFocusOut, true)

  /**
   * Drops per-graph state held outside the store on a graph switch or unload (M-19): pending
   * stale-page deletions, in-flight route handlers (`routeSeq`), and the reconciler's and
   * mutations' rename/move bookkeeping, none of which may act on the next graph.
   */
  function resetGraphScopedState(): void {
    staleNamesToClean.clear()
    routeSeq++
    reconciler.resetForGraphChange()
    mutations.resetForGraphChange()
    pageMenuFilter.reset()
    externalSync.resetForGraphChange()
    clearFailedComments()
  }

  /** `resetGraphScopedState` plus everything shown or indexed from the graph just left. */
  function resetViewsForGraphChange(): void {
    resetGraphScopedState()
    rawPropsOverrides.clear()
    pageIndex.invalidate()
    pageViews.resetForGraphChange()
    referenceComments.resetForGraphChange()
  }

  /** Deletes the empty pages left at stale names the route has since moved off (DT-4). */
  const cleanUpStalePages = async (currentLower: string) => {
    for (const name of Array.from(staleNamesToClean)) {
      if (name.trim().toLowerCase() === currentLower) continue
      staleNamesToClean.delete(name)
      await mutations.deleteEmptyStalePage(name)
    }
  }

  const handleRouteChanged = async (seq: number) => {
    reconciler.scheduleFlushDeferred(hostDoc, 120)
    dbChangeProcessor.scheduleFlushDeferred(120)
    externalSync.request()
    pageViews.syncMainRoute()
    // The replacement route re-enters this handler for [[Tasks Hub]].
    if (await redirectNamespacePage()) return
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
    const isHubPage = lower === TASKS_HUB_PAGE_LOWER
    const isEntityPage = Boolean(parseEntityPageName(pageName))
    // DT-4: Back/Forward or a native link onto a stale pre-rename name replaces the route with the
    // live page (the replacement route re-enters this handler, which then deletes the empty page
    // Logseq may have created at the old name). Skipped when a newer route arrived meanwhile, so
    // it never replaces a page the user has since moved to.
    if (isEntityPage && isPossiblyStaleEntityName(pageName, store)) {
      if (await redirectStaleRoute(pageName, staleRedirectDeps, () => seq === routeSeq)) {
        staleNamesToClean.add(pageName)
        return
      }
    }
    // A newer route (or a graph switch) arrived while this one awaited: it handles the rest.
    if (seq !== routeSeq) return
    if (staleNamesToClean.size > 0) {
      cleanUpStalePages(lower).catch(logFailure('Stale page cleanup'))
    }
    sidebar.setActive(isHubPage)
    hydration.ensureHydrated('route-changed', { forceIfEmpty: isHubPage || isEntityPage })
    // Mount the Hub / Task / Project view right away (their native page is pre-hidden, so
    // otherwise briefly empty); the DOM observer rescans if Logseq hasn't rendered the page
    // container yet.
    observer.scheduleScan(isHubPage || isEntityPage ? 0 : 60)
  }

  const offRoute = logseq.App.onRouteChanged(() => {
    newTaskShortcut.routeChanged()
    handleRouteChanged(++routeSeq).catch(logFailure('Route change handling'))
  })

  // Undo/redo transactions refresh pages but never trigger plugin writes (B2.6): any write
  // would clear Logseq's redo stack and record the undone change as a new one.
  const offDb = logseq.DB.onChanged(({ blocks, txData, txMeta }) => {
    dbChangeProcessor.enqueue(blocks, { fromHistory: isHistoryTx(txMeta), txData })
  })

  const offGraph = logseq.App.onCurrentGraphChanged(() => {
    store.resetForGraphChange()
    dbChangeProcessor.resetForGraphChange()
    resetViewsForGraphChange()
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
    unloaded = true
    // First, while the Logseq API is still usable: write the debounced Hub view
    // (`latm-hub-view`) so quitting right after a Hub click doesn't lose it.
    try {
      await store.flushPendingWrites()
    } catch (err) {
      console.warn('[logseq-advanced-task-manager] failed flushing [[Tasks]] writes on unload:', err)
    }
    store.cancelUnconfirmedRechecks()
    resetGraphScopedState()
    externalSync.destroy()
    hostDoc.defaultView?.removeEventListener('focus', onWindowActive)
    hostDoc.removeEventListener('visibilitychange', onWindowActive)
    dbChangeProcessor.destroy()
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
    pageMenuFilter.destroy()
    inlinePills.destroy()
    referenceComments.destroy()
    clearReferenceEntityProps(hostDoc)
    searchResults.destroy()
    recentPills.destroy()
    pageViews.destroy()
    sidebar.destroy()
    topbar.destroy()
    // Every popover registers with `ui/popoverManager` while open. `pageViews.destroy()` already
    // closed them all; this also catches any opened since, before the modal and drawer go.
    closeAllPopovers()
    closeActiveModal()
    closeActiveSettingsDrawer()
    mutations.setBulkProgressListener(null)
    mutations.setEntityDeletedListener(null)
    mutations.setRouteRestoringListener(null)
    store.setPageMovedListener(null)
    store.setReindexedPageReader(null)
    bulkProgress.destroy()
    removeOpenModifierTracker()
    removeSearchShortcut()
    newTaskShortcut.destroy()
    hostDoc.documentElement?.classList.remove('latm-dragging-active')
    hostDoc.body?.classList.remove('latm-dragging-active')
    // Last, once nothing can fit pills again (that would re-attach it): the fits' one
    // `document.fonts` listener.
    destroyLabelTextMeasurers(hostDoc)
  })

  observer.start()
  externalSync.start()
  void hydration.trigger('startup')
  // onRouteChanged doesn't fire for the page already open when the plugin loads.
  void redirectNamespacePage()
}

logseq.ready(main).catch((err) => {
  console.error('[logseq-advanced-task-manager] failed to initialize:', err)
})
