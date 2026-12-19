import type { ProjectRecord, TaskRecord } from './types'

/**
 * Task detail breadcrumb (RED-10): the current task's ancestor chain and the plan that fits it
 * on the breadcrumb bar's single line. Pure: the UI (`ui/taskBreadcrumb.ts`) measures the DOM
 * and applies the plan.
 */

/** One ancestor crumb, top-most first. */
export interface BreadcrumbAncestor {
  kind: 'project' | 'task'
  /** Page to open on click: the cached record's page name, else the raw property value. */
  pageName: string
  /** `null` for an unresolved reference (no cached record), which renders without a pill. */
  ticketId: string | null
  /** The record's title, else the raw property value. */
  title: string
}

export interface BreadcrumbLookups {
  getTask: (pageName: string) => TaskRecord | null
  getProject: (pageName: string) => ProjectRecord | null
}

/**
 * The task's ancestors, top-most first: its `project::` (when set) above its `parent-task::`
 * chain, e.g. `[Project, Grandparent, Parent]`. Cycle-safe: the walk stops before a task it has
 * already seen (including `task` itself), so a hand-edited `A → B → A` loop ends the chain. An
 * unresolved `parent-task::` is kept as the top of the task chain (raw name, no ticket ID), since
 * nothing above it can be known; an unresolved `project::` likewise.
 */
export function resolveTaskAncestors(task: TaskRecord, lookups: BreadcrumbLookups): BreadcrumbAncestor[] {
  const chain: BreadcrumbAncestor[] = []
  const seen = new Set<string>([task.lowerName])
  let ref = task.parentTask?.trim() || null
  while (ref) {
    const lower = ref.toLowerCase()
    if (seen.has(lower)) break
    seen.add(lower)
    const parent = lookups.getTask(ref)
    if (!parent) {
      chain.push({ kind: 'task', pageName: ref, ticketId: null, title: ref })
      break
    }
    // Also guard on the resolved record, in case a lookup ever resolves aliases to it.
    if (parent.lowerName !== lower && seen.has(parent.lowerName)) break
    seen.add(parent.lowerName)
    chain.push({ kind: 'task', pageName: parent.originalName, ticketId: parent.ticketId, title: parent.title })
    ref = parent.parentTask?.trim() || null
  }
  chain.reverse()

  const projectRef = task.project?.trim()
  if (projectRef) {
    const project = lookups.getProject(projectRef)
    chain.unshift(
      project
        ? { kind: 'project', pageName: project.originalName, ticketId: project.ticketId, title: project.title }
        : { kind: 'project', pageName: projectRef, ticketId: null, title: projectRef }
    )
  }
  return chain
}

/** Rendered widths of one ancestor segment (separator + crumb), in px. */
export interface BreadcrumbCrumbMeasure {
  /** With the full title. */
  full: number
  /** In `pill` mode: icon + ticket ID pill (+ separator), or a short fallback title when there is no pill. */
  pill: number
  /**
   * Without any title: the base a truncated title is added to. Defaults to `pill`; differs only
   * for a crumb without a ticket pill, whose `pill` width includes its fallback title.
   */
  chrome?: number
  /** The Project crumb (always first): it compresses and folds into `…` last. */
  project?: boolean
}

export interface BreadcrumbFitInput {
  /** Room for every ancestor segment (and the `…` segment), in px. */
  available: number
  /** One per ancestor, top-most first. */
  crumbs: BreadcrumbCrumbMeasure[]
  /** Width of the `…` segment (separator + button). */
  ellipsis: number
  /** Gap between segments. */
  gap: number
  /** Narrowest truncated title worth showing; below it the crumb drops to its pill. */
  minLabel: number
}

export type BreadcrumbCrumbFit =
  | { mode: 'full' }
  /** Title cut with an ellipsis at `labelWidth` px. */
  | { mode: 'truncate'; labelWidth: number }
  /** Icon + ticket ID pill only. */
  | { mode: 'pill' }
  /** Folded into the `…` crumb. */
  | { mode: 'hidden' }

export interface BreadcrumbFitPlan {
  /** Some ancestors are folded into `…` (their crumbs are `hidden`). */
  collapsed: boolean
  /**
   * The `…` crumb is shown (exactly while `collapsed`). It stands in for the hidden crumbs, a
   * leftmost run of task ancestors (plus the Project once it folds too), sits where they were,
   * and opens the deepest of them.
   */
  ellipsis: boolean
  /** One per input crumb. */
  crumbs: BreadcrumbCrumbFit[]
}

const sumWithGaps = (widths: number[], gap: number) =>
  widths.reduce((a, b) => a + b, 0) + gap * Math.max(0, widths.length - 1)

const FULL: BreadcrumbCrumbFit = { mode: 'full' }
const PILL: BreadcrumbCrumbFit = { mode: 'pill' }
const HIDDEN: BreadcrumbCrumbFit = { mode: 'hidden' }

/** Estimated width of `plan` from the measurements (segments + `…` + gaps). */
function planWidth(plan: BreadcrumbFitPlan, input: BreadcrumbFitInput): number {
  const widths: number[] = []
  plan.crumbs.forEach((fit, i) => {
    const c = input.crumbs[i]!
    if (fit.mode === 'full') widths.push(c.full)
    else if (fit.mode === 'pill') widths.push(c.pill)
    else if (fit.mode === 'truncate') widths.push((c.chrome ?? c.pill) + fit.labelWidth)
  })
  if (plan.ellipsis) widths.push(input.ellipsis)
  return sumWithGaps(widths, input.gap)
}

/**
 * Every layout of the chain from richest to poorest (RED-10). The ancestor count never forces a
 * layout; crumbs give way one at a time, Project last:
 * 1. task ancestors, leftmost first, each cut (a truncated title takes exactly the room the rest
 *    leaves it, skipped when under `minLabel`) then reduced to its ticket pill;
 * 2. then the Project, cut then reduced to its pill;
 * 3. then (2+ ancestors) task pills fold into one `…`, leftmost first: the first fold takes two
 *    pills (one when there is only one task ancestor), then one more per step, until every task
 *    ancestor (direct parent included) is in it;
 * 4. then the Project pill folds in too: a lone `…`.
 * e.g. ancestors `P-1 Project 1 / T-1 Task 1 / T-2 Task 2` (current `T-3`): … →
 * `P-1 Project 1 / T-1 / T-2` → `P-1 / T-1 / T-2` → `P-1 / …` → `…`. A single ancestor ends at
 * its pill.
 */
export function listBreadcrumbFits(input: BreadcrumbFitInput): BreadcrumbFitPlan[] {
  const { available, crumbs, minLabel } = input
  const n = crumbs.length
  if (n === 0) return [{ collapsed: false, ellipsis: false, crumbs: [] }]
  let current: BreadcrumbFitPlan = { collapsed: false, ellipsis: false, crumbs: crumbs.map(() => FULL) }
  const plans: BreadcrumbFitPlan[] = [current]
  const withCrumb = (base: BreadcrumbFitPlan, i: number, fit: BreadcrumbCrumbFit): BreadcrumbFitPlan => ({
    ...base,
    crumbs: base.crumbs.map((f, j) => (j === i ? fit : f)),
  })
  /** A plan with crumb `i` cut to the room the plan's other parts leave, if that is enough. */
  const truncated = (base: BreadcrumbFitPlan, i: number): BreadcrumbFitPlan | null => {
    const c = crumbs[i]!
    const rest = planWidth(withCrumb(base, i, { mode: 'truncate', labelWidth: 0 }), input)
    const labelWidth = Math.floor(available - rest)
    if (labelWidth < minLabel || (c.chrome ?? c.pill) + labelWidth >= c.full) return null
    return withCrumb(base, i, { mode: 'truncate', labelWidth })
  }
  const taskIdx = crumbs.map((c, i) => (c.project ? -1 : i)).filter((i) => i >= 0)
  const projectIdx = crumbs.findIndex((c) => c.project)
  const compressOrder = projectIdx >= 0 ? [...taskIdx, projectIdx] : taskIdx
  for (const i of compressOrder) {
    const cut = truncated(current, i)
    if (cut) plans.push(cut)
    current = withCrumb(current, i, PILL)
    plans.push(current)
  }
  if (n >= 2) {
    const foldOrder = projectIdx >= 0 ? [...taskIdx, projectIdx] : taskIdx
    foldOrder.forEach((i, step) => {
      current = { ...withCrumb(current, i, HIDDEN), collapsed: true, ellipsis: true }
      // `…` stands for several pills: with 2+ task ancestors the first fold takes two at once.
      if (step === 0 && taskIdx.length >= 2) return
      plans.push(current)
    })
  }
  return plans
}

/**
 * Fits the ancestor crumbs into `available` px on one line (RED-10): the richest layout of
 * `listBreadcrumbFits` whose estimated width fits, else the poorest (a lone `…` for 2+
 * ancestors, the ancestor's pill for one, which the bar clips when even that does not fit). The UI
 * then checks the real layout and steps further down the list while anything still overflows.
 */
export function planBreadcrumbFit(input: BreadcrumbFitInput): BreadcrumbFitPlan {
  const plans = listBreadcrumbFits(input)
  return plans[firstFittingBreadcrumbIndex(plans, input)]!
}

/** Index in `plans` (from `listBreadcrumbFits(input)`) of the layout `planBreadcrumbFit` picks. */
export function firstFittingBreadcrumbIndex(plans: BreadcrumbFitPlan[], input: BreadcrumbFitInput): number {
  const i = plans.findIndex((plan) => planWidth(plan, input) <= input.available)
  return i >= 0 ? i : plans.length - 1
}
