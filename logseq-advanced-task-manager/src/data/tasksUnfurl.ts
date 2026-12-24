import { createLocalEntityFlag } from './localEntityFlag'

/**
 * Which Tasks/Projects have their page's Tasks / Subtasks list unfurled to its full height
 * (T-21242), in `localStorage` (`localEntityFlag.ts`). Lists are compact by default, so only
 * unfurled ones are stored. Independent of the section's expanded state (`tasksExpanded`, Block 1).
 */
const flag = createLocalEntityFlag('latm-tasks-unfurled', 'Tasks section height')

export const readTasksUnfurled = flag.read
export const saveTasksUnfurled = flag.save
