/**
 * Starts a U-22 conversion and reports its outcome as a toast: from the Task/Project context menu
 * (`ui/entityContextMenu.ts`) and from Logseq's own page `...` menu (registered in `main.ts`,
 * filtered per page by `host/pageMenuFilter.ts`).
 */

import type { ConvertEntityResult } from '../data/mutations'
import { parseEntityPageName } from '../model/naming'
import type { EntityRecord, EntityType } from '../model/types'
import { reportFailure } from '../reportFailure'
import type { UiContext } from './context'
import { openConfirmDeleteModal } from './modals'

async function announceConversion(
  ctx: UiContext,
  source: string,
  work: Promise<ConvertEntityResult>
): Promise<void> {
  const { newPageName, ticketId, failedPages } = await work
  const done = `Converted ${source} to ${ticketId ?? `page "${newPageName}"`}`
  if (failedPages.length === 0) ctx.showToast(done, 'success')
  else ctx.showToast(`${done}, but could not update: ${failedPages.join(', ')}`, 'warning')
}

/** Asks first: unlike the other conversions, converting back can't restore what this one drops. */
export function confirmConvertToPage(ctx: UiContext, entity: EntityRecord): void {
  const detached =
    entity.entityType === 'task'
      ? 'Its subtasks are detached.'
      : 'Its tasks move to Unassigned, and saved views and Hub filters stop filtering by it.'
  openConfirmDeleteModal(ctx, {
    title: `Convert ${entity.ticketId} to a page?`,
    message:
      `"${entity.title}" keeps its notes, properties and links, but leaves the Tasks Hub and loses ` +
      `its status history and manual order. ${detached} Converting it back does not restore these.`,
    confirmLabel: 'Convert to Page',
    onConfirm: () =>
      announceConversion(ctx, entity.ticketId, ctx.mutations.convertEntity(entity.originalName, 'page')),
  })
}

/** Converts one entity in place. On its own page Logseq's rename moves the route along. */
export function convertEntity(ctx: UiContext, entity: EntityRecord, target: EntityType): void {
  const work = ctx.mutations.convertEntity(entity.originalName, target)
  reportFailure(ctx, announceConversion(ctx, entity.ticketId, work))
}

/**
 * "Convert to Task / Project / Page" in Logseq's page menu (U-38). `host/pageMenuFilter.ts` hides
 * the items that don't apply to the page, but Logseq shows plugin items on every page and the
 * filter can't always tell (page not hydrated yet), so this still refuses safely: on a
 * Task/Project page it converts the entity like its own context menu (`page` asks first, via
 * `confirmConvertToPage`), or says that there is nothing to do. `pageName` comes lower-cased
 * from Logseq. Refusals by the mutation (reserved/journal/whiteboard pages, namespace children)
 * surface as error toasts and change nothing.
 */
export function convertFromPageMenu(ctx: UiContext, pageName: string, target: EntityType | 'page'): void {
  if (!parseEntityPageName(pageName)) {
    if (target === 'page') {
      ctx.showToast('This page already is a regular page.', 'info')
      return
    }
    reportFailure(ctx, announceConversion(ctx, 'page', ctx.mutations.convertPageToEntity(pageName, target)))
    return
  }
  const entity = ctx.store.getLiveEntity(pageName)
  if (!entity) ctx.showToast('This page is not loaded yet. Try again in a moment.', 'warning')
  else if (entity.entityType === target) ctx.showToast(`${entity.ticketId} already is a ${target}.`, 'info')
  else if (target === 'page') confirmConvertToPage(ctx, entity)
  else convertEntity(ctx, entity, target)
}
