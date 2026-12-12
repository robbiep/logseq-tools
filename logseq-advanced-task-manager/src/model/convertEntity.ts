/**
 * Pure rules for converting a Task or Project page in place (U-22): what its status, Block 1
 * properties and cached record become. The page rename, child updates and graph-state cleanup are
 * `EntityMutations.convertEntity` (`data/mutations.ts`).
 */

import type {
  EntityRecord,
  EntityType,
  ParsedEntityName,
  PluginSettings,
  ProjectRecord,
  StatusCategory,
  TaskRecord,
} from './types'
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

/** What a conversion to the other type writes besides moving the dates. */
export interface ConversionStamps {
  status: string
  edited: string
  /** The status name changed, so `status-changed` is stamped too. */
  statusChanged: boolean
}

/**
 * The status an entity of type `from` gets in the other type's workflow: the status with the same
 * name (ignoring case), else one of the matching category (the workflow's default status when it
 * is in that category, else the first), else the default status. A status that is not in the
 * source workflow has no category to match.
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
 * The Block 1 property changes that turn an entity of type `from` into the other type. `raw` is
 * Block 1's properties as on disk (`parseRawProperties`), so date values move verbatim. `null`
 * removes a line; every key not listed here is kept as is.
 *
 * A set source date replaces a stray line already under the target key; without one, that line is
 * left alone. `project` and `parent-task` are dropped both ways: a Project has neither, and a
 * Task made from a Project starts unassigned and top-level.
 */
export function conversionPropertyUpdates(
  raw: Readonly<Record<string, string>>,
  from: EntityType,
  stamps: ConversionStamps
): Record<string, string | null> {
  const updates: Record<string, string | null> = {
    status: stamps.status,
    project: null,
    'parent-task': null,
    edited: stamps.edited,
  }
  if (stamps.statusChanged) updates['status-changed'] = stamps.edited
  for (const [fromKey, toKey] of DATE_KEYS[from]) {
    if (raw[fromKey]) updates[toKey] = raw[fromKey]
    updates[fromKey] = null
  }
  return updates
}

/**
 * `source` as a record of the other entity type, under its new page name `parsed`. Unranked: a
 * manual rank only means something among entities of its own type.
 */
export function convertedRecord(
  source: EntityRecord,
  parsed: ParsedEntityName,
  stamps: ConversionStamps
): EntityRecord {
  const changed = {
    ...parsed,
    status: stamps.status,
    editedAt: stamps.edited,
    statusChangedAt: stamps.statusChanged ? stamps.edited : source.statusChangedAt,
    order: null,
  }
  if (source.entityType === 'task') {
    const { project, parentTask, scheduled, due, ...shared } = source
    return {
      ...shared,
      ...changed,
      entityType: 'project',
      startDate: scheduled,
      targetDate: due,
    } satisfies ProjectRecord
  }
  const { startDate, targetDate, ...shared } = source
  return {
    ...shared,
    ...changed,
    entityType: 'task',
    project: null,
    parentTask: null,
    scheduled: startDate,
    due: targetDate,
  } satisfies TaskRecord
}
