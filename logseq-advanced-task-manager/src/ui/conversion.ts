/**
 * Starts a U-22 conversion and reports its outcome as a toast: from the Task/Project context menu
 * (`ui/entityContextMenu.ts`) and from Logseq's own page `...` menu (registered in `main.ts`).
 */

import type { ConvertEntityResult } from '../data/mutations'
import type { ConversionTarget } from '../model/convertEntity'
import { parseEntityPageName } from '../model/naming'
import type { EntityRecord, EntityType } from '../model/types'
import { reportFailure } from '../reportFailure'
import type { UiContext } from './context'

type ConversionContext = Pick<UiContext, 'store' | 'mutations' | 'showToast'>

function reportConversion(
  ctx: ConversionContext,
  source: string,
  work: Promise<ConvertEntityResult>
): void {
  reportFailure(
    ctx,
    work.then(({ newPageName, ticketId, failedPages }) => {
      const done = `Converted ${source} to ${ticketId ?? `page "${newPageName}"`}`
      if (failedPages.length === 0) ctx.showToast(done, 'success')
      else ctx.showToast(`${done}, but could not update: ${failedPages.join(', ')}`, 'warning')
    })
  )
}

/** Converts one entity in place. On its own page Logseq's rename moves the route along. */
export function convertEntity(
  ctx: ConversionContext,
  entity: EntityRecord,
  target: ConversionTarget
): void {
  reportConversion(ctx, entity.ticketId, ctx.mutations.convertEntity(entity.originalName, target))
}

/**
 * "Convert to Task / Project" in Logseq's page menu. Logseq shows plugin items on every page, so
 * on a Task/Project page this converts the entity like its own context menu, or says that there
 * is nothing to do. `pageName` comes lower-cased from Logseq.
 */
export function convertFromPageMenu(
  ctx: ConversionContext,
  pageName: string,
  target: EntityType
): void {
  if (!parseEntityPageName(pageName)) {
    reportConversion(ctx, 'page', ctx.mutations.convertPageToEntity(pageName, target))
    return
  }
  const entity = ctx.store.getLiveEntity(pageName)
  if (!entity) ctx.showToast('This page is not loaded yet. Try again in a moment.', 'warning')
  else if (entity.entityType === target) ctx.showToast(`${entity.ticketId} already is a ${target}.`, 'info')
  else convertEntity(ctx, entity, target)
}
