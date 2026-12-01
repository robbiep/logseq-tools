import { sanitizeTitleForPageName } from './naming'
import type { EntityRecord, ParsedEntityName } from './types'

export interface BlockLike {
  content?: string | null
  children?: BlockLike[] | null
}

export interface TicketConflict {
  ticketId: string
  canonical: EntityRecord
  duplicates: EntityRecord[]
}

export type CollisionDecision =
  | { action: 'none' }
  | { action: 'external-rename'; from: EntityRecord; to: ParsedEntityName }
  | { action: 'auto-rename-stub'; from: EntityRecord; to: ParsedEntityName; sanitizedTitle: string }
  | {
      action: 'conflict'
      canonical: EntityRecord
      duplicate: ParsedEntityName
      reason: 'same-block-both' | 'non-empty-duplicate' | 'empty-title'
    }

/**
 * True when a page block tree holds no non-whitespace content at any depth (`[]` counts as empty).
 * `null`/`undefined` means the tree could not be read (e.g. Logseq still indexing) and is NOT
 * empty. Never delete a page on this alone: a stale `[]` also reads as empty, so destructive
 * callers must use `isPageConfirmedEmpty` (`src/data/pageEmptiness.ts`).
 */
export function isPageBlocksEmpty(blocks: BlockLike[] | null | undefined): boolean {
  if (!Array.isArray(blocks)) return false
  if (blocks.length === 0) return true
  for (const blk of blocks) {
    if (typeof blk?.content === 'string' && blk.content.trim().length > 0) {
      return false
    }
    if (Array.isArray(blk?.children) && blk.children.length > 0) {
      if (!isPageBlocksEmpty(blk.children)) return false
    }
  }
  return true
}

function entityAuthorityScore(e: EntityRecord): number {
  let score = 0
  if (e.hasPropertiesBlock) score += 4
  if (e.rawBlock1Content && e.rawBlock1Content.trim().length > 0) score += 2
  if (e.title.trim().length > 0) score += 1
  return score
}

export function chooseCanonicalEntity(candidates: EntityRecord[]): EntityRecord {
  if (candidates.length === 0) {
    throw new Error('chooseCanonicalEntity requires at least one candidate')
  }
  return [...candidates].sort((a, b) => {
    const scoreDiff = entityAuthorityScore(b) - entityAuthorityScore(a)
    if (scoreDiff !== 0) return scoreDiff
    return a.lowerName.localeCompare(b.lowerName)
  })[0]
}

export function detectTicketConflicts(entities: Iterable<EntityRecord>): TicketConflict[] {
  const byTicket = new Map<string, EntityRecord[]>()
  for (const entity of entities) {
    const list = byTicket.get(entity.ticketId) ?? []
    if (!list.some((e) => e.lowerName === entity.lowerName)) {
      list.push(entity)
      byTicket.set(entity.ticketId, list)
    }
  }

  const conflicts: TicketConflict[] = []
  for (const [ticketId, list] of byTicket.entries()) {
    if (list.length < 2) continue
    const canonical = chooseCanonicalEntity(list)
    const duplicates = list
      .filter((e) => e.lowerName !== canonical.lowerName)
      .sort((a, b) => a.lowerName.localeCompare(b.lowerName))
    conflicts.push({ ticketId, canonical, duplicates })
  }

  return conflicts.sort((a, b) => a.canonical.numericId - b.canonical.numericId)
}

export interface ClassifyCollisionInput {
  parsedLink: ParsedEntityName
  allLinksInBlock: ParsedEntityName[]
  existingForTicket: EntityRecord[]
  canonicalStillExists: boolean
  targetPageIsEmpty: boolean
}

export function classifyEditedLinkCollision(input: ClassifyCollisionInput): CollisionDecision {
  const { parsedLink, allLinksInBlock, existingForTicket, canonicalStillExists, targetPageIsEmpty } =
    input

  if (existingForTicket.length === 0) {
    return { action: 'none' }
  }

  // Exact match with the only known page for this ticket ID -> normal reference
  if (
    existingForTicket.length === 1 &&
    existingForTicket[0].lowerName === parsedLink.lowerName
  ) {
    return { action: 'none' }
  }

  // Pick the best existing entity that isn't the newly edited link itself
  const otherCandidates = existingForTicket.filter((e) => e.lowerName !== parsedLink.lowerName)
  if (otherCandidates.length === 0) {
    return { action: 'none' }
  }

  const canonical = chooseCanonicalEntity(otherCandidates)

  // If the canonical page disappeared (file renamed on disk or native Logseq page rename)
  if (!canonicalStillExists) {
    return { action: 'external-rename', from: canonical, to: parsedLink }
  }

  const { sanitized } = sanitizeTitleForPageName(parsedLink.title)
  if (!sanitized) {
    return {
      action: 'conflict',
      canonical,
      duplicate: parsedLink,
      reason: 'empty-title',
    }
  }

  // If the exact same block still references BOTH the old canonical link and the new link,
  // the user likely pasted the link to create a second task and forgot to bump the ID.
  const sameBlockStillHasCanonical = allLinksInBlock.some(
    (l) => l.lowerName === canonical.lowerName
  )
  if (sameBlockStillHasCanonical) {
    return {
      action: 'conflict',
      canonical,
      duplicate: parsedLink,
      reason: 'same-block-both',
    }
  }

  if (!targetPageIsEmpty) {
    return {
      action: 'conflict',
      canonical,
      duplicate: parsedLink,
      reason: 'non-empty-duplicate',
    }
  }

  return {
    action: 'auto-rename-stub',
    from: canonical,
    to: parsedLink,
    sanitizedTitle: sanitized,
  }
}
