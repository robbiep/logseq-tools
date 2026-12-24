import { createLocalEntityFlag, MAX_FLAGGED } from './localEntityFlag'

/**
 * Which Tasks/Projects have their page's Comments section collapsed (T-21183.4), in `localStorage`
 * (`localEntityFlag.ts`). Sections are expanded by default, so only collapsed ones are stored.
 */
const flag = createLocalEntityFlag('latm-comments-collapsed', 'Comments section state')

export const MAX_COLLAPSED = MAX_FLAGGED
export const readCommentsCollapsed = flag.read
export const saveCommentsCollapsed = flag.save
