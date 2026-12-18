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
  /** Every ancestor above the direct parent is folded into `…` (the parent too when its crumb is `hidden`). */
  collapsed: boolean
  /** The `…` crumb is shown (only while `collapsed`); it opens the deepest hidden ancestor. */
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
 * Every layout of the chain from richest to poorest (RED-10). A truncated title takes exactly the
 * room the rest leaves it, and is left out when that is under `minLabel`.
 * - 1 ancestor: full → parent cut → parent pill;
 * - 2 ancestors: full → grandparent cut → grandparent pill → parent cut → parent pill;
 * - 3+ ancestors: full → `…` + parent (full → cut → pill);
 * then, for 2+ ancestors whenever even that overflows, `…` + parent pill and finally a lone `…`
 * holding every ancestor, parent included: the ancestor-count rules never win over overlap or
 * overflow. The `…` always opens the deepest ancestor it holds (the grandparent while the parent
 * shows, else the parent).
 */
export function listBreadcrumbFits(input: BreadcrumbFitInput): BreadcrumbFitPlan[] {
  const { available, crumbs, minLabel } = input
  const n = crumbs.length
  if (n === 0) return [{ collapsed: false, ellipsis: false, crumbs: [] }]
  const plans: BreadcrumbFitPlan[] = [{ collapsed: false, ellipsis: false, crumbs: crumbs.map(() => FULL) }]
  /** A plan with crumb `i` cut to the room the plan's other parts leave, if that is enough. */
  const truncated = (base: BreadcrumbFitPlan, i: number): BreadcrumbFitPlan | null => {
    const c = crumbs[i]!
    const rest = planWidth({ ...base, crumbs: base.crumbs.map((f, j) => (j === i ? { mode: 'truncate', labelWidth: 0 } : f)) }, input)
    const labelWidth = Math.floor(available - rest)
    if (labelWidth < minLabel || (c.chrome ?? c.pill) + labelWidth >= c.full) return null
    return { ...base, crumbs: base.crumbs.map((f, j) => (j === i ? { mode: 'truncate', labelWidth } : f)) }
  }
  const push = (plan: BreadcrumbFitPlan | null) => {
    if (plan) plans.push(plan)
  }
  const hiddenAbove = crumbs.slice(0, -1).map(() => HIDDEN)
  if (n <= 2) {
    // Each crumb, top-most first, is cut then reduced to its pill before the next gives way.
    let base = plans[0]!
    for (let i = 0; i < n; i++) {
      push(truncated(base, i))
      base = { ...base, crumbs: base.crumbs.map((f, j) => (j === i ? PILL : f)) }
      plans.push(base)
    }
    if (n === 2) plans.push({ collapsed: true, ellipsis: true, crumbs: [...hiddenAbove, PILL] })
  } else {
    const folded: BreadcrumbFitPlan = { collapsed: true, ellipsis: true, crumbs: [...hiddenAbove, FULL] }
    plans.push(folded)
    push(truncated(folded, n - 1))
    plans.push({ ...folded, crumbs: [...hiddenAbove, PILL] })
  }
  // Not even room for `… / <Parent pill>`: every ancestor folds into one `…` opening the parent.
  if (n >= 2) plans.push({ collapsed: true, ellipsis: true, crumbs: crumbs.map(() => HIDDEN) })
  return plans
}

/**
 * Fits the ancestor crumbs into `available` px on one line (RED-10): the richest layout of
 * `listBreadcrumbFits` whose estimated width fits, else the poorest (a lone `…` for 2+
 * ancestors, the parent's pill for one, which the bar clips when even that does not fit). The UI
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
