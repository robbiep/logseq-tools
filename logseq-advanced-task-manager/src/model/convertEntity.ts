/**
 * Pure rules for converting a Task or Project page in place (U-22): its status and Block 1
 * properties. The rest is `EntityMutations.convertEntity` (`data/mutations.ts`).
 */

import type { EntityType, PluginSettings, StatusCategory } from './types'
import { getDefaultStatusName, getStatusList } from './workflows'

/** What a Task or Project can be converted into: the other entity type or a regular page. */
export type ConversionTarget = EntityType | 'page'

/** The category with the same meaning in the other entity type's workflow (both directions). */
const OTHER_TYPE_CATEGORY: Record<StatusCategory, StatusCategory> = {
  backlog: 'backlog',
  completed: 'completed',
  canceled: 'canceled',
  unstarted: 'planned',
  planned: 'unstarted',
  started: 'active',
  active: 'started',
  blocked: 'paused',
  paused: 'blocked',
}

/**
 * The other type's status for a `from` entity's `status`: same name (ignoring case), else the
 * matching category (preferring the default status in it), else the default status.
 */
export function mapStatusForConversion(
  status: string,
  from: EntityType,
  settings: PluginSettings
): string {
  const to: EntityType = from === 'task' ? 'project' : 'task'
  const targets = getStatusList(to, settings)
  const lower = status.trim().toLowerCase()
  const sameName = targets.find((s) => s.name.toLowerCase() === lower)
  if (sameName) return sameName.name

  const fallback = getDefaultStatusName(to, settings)
  const source = getStatusList(from, settings).find((s) => s.name.toLowerCase() === lower)
  if (!source) return fallback
  const category = OTHER_TYPE_CATEGORY[source.category]
  const sameCategory = targets.filter((s) => s.category === category)
  return (sameCategory.find((s) => s.name === fallback) ?? sameCategory[0])?.name ?? fallback
}

/** Source date key -> the target type's key with the same meaning. */
const DATE_KEYS: Record<EntityType, ReadonlyArray<readonly [from: string, to: string]>> = {
  task: [
    ['scheduled', 'start-date'],
    ['due', 'target-date'],
  ],
  project: [
    ['start-date', 'scheduled'],
    ['target-date', 'due'],
  ],
}

/**
 * The Block 1 property changes that turn an entity of type `from` into the other type (`null`
 * removes a line). `raw` is Block 1 as on disk, so date values move verbatim. A set source date
 * replaces a stray line already under the target key; without one, that line is left alone.
 */
export function conversionPropertyUpdates(
  raw: Readonly<Record<string, string>>,
  from: EntityType,
  status: string,
  now: string
): Record<string, string | null> {
  const updates: Record<string, string | null> = {
    status,
    project: null,
    'parent-task': null,
    edited: now,
  }
  for (const [fromKey, toKey] of DATE_KEYS[from]) {
    if (raw[fromKey]) updates[toKey] = raw[fromKey]
    updates[fromKey] = null
  }
  return updates
}
