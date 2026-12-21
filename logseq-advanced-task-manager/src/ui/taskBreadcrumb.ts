import {
  firstFittingBreadcrumbIndex,
  listBreadcrumbFits,
  resolveTaskAncestors,
  type BreadcrumbAncestor,
  type BreadcrumbCrumbMeasure,
  type BreadcrumbFitInput,
  type BreadcrumbFitPlan,
} from '../model/breadcrumb'
import type { TaskRecord } from '../model/types'
import type { UiContext } from './context'
import { createUiIcon } from './icons'
import { onLabelFontsLoaded } from './labelFit'

/**
 * Task detail breadcrumb ancestors (RED-10): `Tasks / <Project> / … / <Parent> / T-N`.
 *
 * Renders the task's whole cycle-safe ancestor chain (`resolveTaskAncestors`: `project::` on top
 * of the `parent-task::` chain) as one `.latm-breadcrumb-ancestors` element between the `Tasks`
 * crumb and the current ticket pill. Each ancestor is a `.latm-breadcrumb-segment` (`/` + crumb
 * button: ticket pill and title; the Project crumb also has its icon, task crumbs have none); the
 * direct parent's carries `data-latm-crumb-parent`. With 2+ ancestors a `…` segment
 * (`[data-latm-breadcrumb-ellipsis]`) is attached only while the fit shows it, right after the
 * crumbs it holds (a leftmost run of task ancestors, then the Project too), and opens the deepest
 * of them (`Shift+Click` in the sidebar).
 *
 * A `ResizeObserver` on the identity row re-fits on every width change (and once fonts finish
 * loading; a hidden row or an unchanged width touches no DOM): it resets the segments to
 * their full width, measures them and the row's other children (`Tasks`, current pill, `(i)`,
 * `•••`), applies the layout `planBreadcrumbFit` estimates, then checks the real layout and steps down
 * `listBreadcrumbFits` while anything still overflows (wrapper, a segment or the row), following the
 * RED-10 order (task crumbs pill-reduced leftmost first, then the Project, then task pills folded
 * into `…` leftmost first, the Project last) down to a lone `…` holding every ancestor, so crumbs never overlap or spill. Titles are cut via an inline
 * `max-width` (`data-latm-crumb-fit="truncate"`), crumbs reduced to their pill (`="pill"`; a crumb
 * with no ticket ID keeps a `BREADCRUMB_MIN_LABEL_PX` title instead), folded crumbs hidden
 * (`data-latm-crumb-hidden`, wrapper `data-latm-breadcrumb-collapsed`). Without a
 * `ResizeObserver` (tests) the full chain stays; segments never shrink past their content (only
 * the parent's clips). The `…` segment is only moved when its place changes and keeps keyboard
 * focus across a re-fit (passed to the crumb it opened when the row got room for it). Ancestors
 * resolve through `store.getLiveEntity`, so a reference to a renamed ancestor's old name still finds
 * it. The header registers `destroy` in its controllers, so re-renders and unmounts disconnect the
 * observer; as a backstop it disconnects itself when it fires after the breadcrumb left the
 * document.
 */

/** Narrowest truncated title worth showing (px); below it a crumb drops to its ticket pill. */
export const BREADCRUMB_MIN_LABEL_PX = 32

const FIT_ATTR = 'data-latm-crumb-fit'
const HIDDEN_ATTR = 'data-latm-crumb-hidden'
const NO_PILL_ATTR = 'data-latm-crumb-no-pill'
const MEASURING_ATTR = 'data-latm-crumb-measuring'
const COLLAPSED_ATTR = 'data-latm-breadcrumb-collapsed'
/** Overflow below this (px) is sub-pixel rounding, not a spill. */
const OVERFLOW_TOLERANCE_PX = 1

export interface TaskBreadcrumbAncestors {
  el: HTMLElement
  /** Re-measures and re-fits now (no-op while detached or hidden). */
  refit: () => void
  /** Disconnects the resize observer and the font listener. */
  destroy: () => void
}

interface Segment {
  el: HTMLElement
  btn: HTMLElement
  label: HTMLElement
  hasPill: boolean
}

const crumbTitle = (a: BreadcrumbAncestor) => (a.ticketId ? `${a.ticketId} ${a.title}` : a.title)

function bindOpen(ctx: UiContext, btn: HTMLElement, pageName: string): void {
  btn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    ctx.openPage(pageName, e.shiftKey)
  })
}

function createSeparator(doc: Document): HTMLElement {
  const sep = doc.createElement('span')
  sep.className = 'latm-breadcrumb-sep'
  sep.textContent = '/'
  return sep
}

function createAncestorSegment(ctx: UiContext, ancestor: BreadcrumbAncestor, index: number): Segment {
  const { doc } = ctx
  const seg = doc.createElement('span')
  seg.className = 'latm-breadcrumb-segment'
  seg.setAttribute('data-latm-crumb-index', String(index))
  seg.setAttribute('data-latm-crumb-kind', ancestor.kind)
  if (!ancestor.ticketId) seg.setAttribute(NO_PILL_ATTR, '')
  const btn = doc.createElement('button')
  btn.type = 'button'
  btn.className = 'latm-breadcrumb-btn latm-breadcrumb-entity forbid-edit'
  btn.title = crumbTitle(ancestor)
  if (ancestor.kind === 'project') btn.appendChild(createUiIcon(doc, 'project', 12))
  if (ancestor.ticketId) {
    const pill = doc.createElement('span')
    pill.className = 'latm-ticket-pill'
    pill.textContent = ancestor.ticketId
    btn.appendChild(pill)
  }
  const label = doc.createElement('span')
  label.className = 'latm-breadcrumb-label'
  label.textContent = ancestor.title
  btn.appendChild(label)
  bindOpen(ctx, btn, ancestor.pageName)
  seg.append(createSeparator(doc), btn)
  return { el: seg, btn, label, hasPill: Boolean(ancestor.ticketId) }
}

/**
 * The `…` crumb. It opens `target` as set at click time: `retarget` points it at the deepest
 * ancestor it currently holds (the grandparent beside a shown parent, else the parent).
 */
function createEllipsisSegment(
  ctx: UiContext,
  initial: BreadcrumbAncestor
): { el: HTMLElement; btn: HTMLElement; retarget: (target: BreadcrumbAncestor) => void } {
  const { doc } = ctx
  const seg = doc.createElement('span')
  seg.className = 'latm-breadcrumb-segment latm-breadcrumb-ellipsis-seg'
  const btn = doc.createElement('button')
  btn.type = 'button'
  btn.className = 'latm-breadcrumb-btn latm-breadcrumb-ellipsis forbid-edit'
  btn.setAttribute('data-latm-breadcrumb-ellipsis', '')
  btn.textContent = '…'
  let target = initial
  const retarget = (next: BreadcrumbAncestor) => {
    target = next
    btn.title = `Open ${crumbTitle(next)}`
    btn.setAttribute('aria-label', `Open ${crumbTitle(next)} (hidden ancestors)`)
  }
  retarget(initial)
  btn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    ctx.openPage(target.pageName, e.shiftKey)
  })
  seg.append(createSeparator(doc), btn)
  return { el: seg, btn, retarget }
}

/** Builds the ancestor crumbs for `task`, or `null` when it has none (`Tasks / T-N`). */
export function createTaskBreadcrumbAncestors(ctx: UiContext, task: TaskRecord): TaskBreadcrumbAncestors | null {
  const { doc, store } = ctx
  const ancestors = resolveTaskAncestors(task, {
    getTask: (name) => {
      const live = store.getLiveEntity(name)
      return live?.entityType === 'task' ? live : null
    },
    getProject: (name) => {
      const live = store.getLiveEntity(name)
      return live?.entityType === 'project' ? live : null
    },
  })
  if (ancestors.length === 0) return null

  const wrapper = doc.createElement('div')
  wrapper.className = 'latm-breadcrumb-ancestors'
  wrapper.setAttribute('data-latm-breadcrumb-ancestors', String(ancestors.length))
  const segments = ancestors.map((a, i) => createAncestorSegment(ctx, a, i))
  const parentSeg = segments[segments.length - 1]!
  parentSeg.el.setAttribute('data-latm-crumb-parent', '')
  for (const seg of segments) wrapper.appendChild(seg.el)
  const ellipsisCrumb = ancestors.length >= 2 ? createEllipsisSegment(ctx, ancestors[ancestors.length - 2]!) : null
  const ellipsis = ellipsisCrumb?.el ?? null

  /** Index of the ancestor `…` opens. */
  let ellipsisTarget = ancestors.length - 2

  const apply = (plan: BreadcrumbFitPlan) => {
    if (ellipsis) {
      if (plan.ellipsis) {
        // `…` stands in for the hidden crumbs (a leftmost run of task ancestors, plus the Project
        // once it folds too): it sits right after the deepest of them and opens it.
        // (None hidden: the measuring pass, which only reads the `…` width, so it can stay where
        // it is.) Moving it would drop its focus, so only do so when its place changes.
        let deepest = -1
        plan.crumbs.forEach((fit, i) => {
          if (fit.mode === 'hidden') deepest = i
        })
        const next = segments[deepest + 1]?.el ?? null
        const placed = ellipsis.parentElement === wrapper
        if (!placed || (deepest >= 0 && ellipsis.nextElementSibling !== next)) wrapper.insertBefore(ellipsis, next)
        if (deepest >= 0) {
          ellipsisTarget = deepest
          ellipsisCrumb!.retarget(ancestors[deepest]!)
        }
      } else ellipsis.remove()
    }
    if (plan.collapsed) wrapper.setAttribute(COLLAPSED_ATTR, '')
    else wrapper.removeAttribute(COLLAPSED_ATTR)
    plan.crumbs.forEach((fit, i) => {
      const seg = segments[i]!
      seg.el.removeAttribute(FIT_ATTR)
      seg.el.removeAttribute(HIDDEN_ATTR)
      seg.label.style.maxWidth = ''
      if (fit.mode === 'hidden') seg.el.setAttribute(HIDDEN_ATTR, '')
      else if (fit.mode === 'pill') {
        seg.el.setAttribute(FIT_ATTR, 'pill')
        // No ticket pill to fall back on: keep a short cut title instead of an empty button.
        if (!seg.hasPill) seg.label.style.maxWidth = `${BREADCRUMB_MIN_LABEL_PX}px`
      } else if (fit.mode === 'truncate') {
        seg.el.setAttribute(FIT_ATTR, 'truncate')
        seg.label.style.maxWidth = `${fit.labelWidth}px`
      }
    })
  }

  const overflows = (row: HTMLElement) => {
    const spills = (el: Element) => el.scrollWidth - el.clientWidth > OVERFLOW_TOLERANCE_PX
    return spills(row) || spills(wrapper) || segments.some((seg) => !seg.el.hasAttribute(HIDDEN_ATTR) && spills(seg.el))
  }

  /** The row's `clientWidth` at the last fit; -1 forces the next one. */
  let lastWidth = -1

  const refit = () => {
    const row = wrapper.parentElement
    const win = doc.defaultView
    // Hidden or not laid out: every width reads 0, so keep the last fit.
    if (!row || !wrapper.isConnected || !win || row.clientWidth <= 0) return
    lastWidth = row.clientWidth
    const ellipsisFocused = ellipsisCrumb !== null && doc.activeElement === ellipsisCrumb.btn
    const px = (v: string) => Number.parseFloat(v) || 0

    // Back to the natural (full) layout, so every width below is the unconstrained one.
    wrapper.setAttribute(MEASURING_ATTR, '')
    apply({ collapsed: false, ellipsis: Boolean(ellipsis), crumbs: segments.map(() => ({ mode: 'full' })) })

    const rowStyle = win.getComputedStyle(row)
    const rowGap = px(rowStyle.columnGap)
    let others = 0
    let gaps = 0
    for (const child of Array.from(row.children)) {
      if (child === wrapper || win.getComputedStyle(child).display === 'none') continue
      gaps += rowGap
      // The spacer only takes what is left over.
      if (!child.classList.contains('latm-identity-spacer')) others += child.getBoundingClientRect().width
    }
    const available = row.clientWidth - px(rowStyle.paddingLeft) - px(rowStyle.paddingRight) - others - gaps
    const crumbs: BreadcrumbCrumbMeasure[] = segments.map((seg) => {
      const full = seg.el.getBoundingClientRect().width
      const label = seg.label.getBoundingClientRect().width
      const chrome = full - label
      return {
        full,
        chrome,
        pill: chrome + (seg.hasPill ? 0 : Math.min(label, BREADCRUMB_MIN_LABEL_PX)),
        project: seg.el.getAttribute('data-latm-crumb-kind') === 'project',
      }
    })
    const input: BreadcrumbFitInput = {
      available,
      crumbs,
      ellipsis: ellipsis?.getBoundingClientRect().width ?? 0,
      gap: px(win.getComputedStyle(wrapper).columnGap),
      minLabel: BREADCRUMB_MIN_LABEL_PX,
    }
    wrapper.removeAttribute(MEASURING_ATTR)

    // The estimate first, then poorer layouts while the real layout still overflows.
    const plans = listBreadcrumbFits(input)
    for (let i = firstFittingBreadcrumbIndex(plans, input); i < plans.length; i++) {
      apply(plans[i]!)
      if (!overflows(row)) break
    }
    if (!ellipsisFocused) return
    const focusTarget = ellipsis!.parentElement === wrapper ? ellipsisCrumb!.btn : segments[ellipsisTarget]!.btn
    if (doc.activeElement !== focusTarget) focusTarget.focus({ preventScroll: true })
  }

  // The plugin runs in an iframe but renders into the host document: use the wrapper's realm.
  const Observer = doc.defaultView?.ResizeObserver
  if (!Observer) return { el: wrapper, refit, destroy: () => {} }
  let observingRow = false
  const observer = new Observer(() => {
    const row = wrapper.parentElement
    if (!wrapper.isConnected || !row) {
      if (observingRow) destroy()
      return
    }
    if (!observingRow) {
      // Built detached: once placed, follow the row's width (container resizes) instead.
      observingRow = true
      observer.unobserve(wrapper)
      observer.observe(row)
    }
    if (row.clientWidth !== lastWidth) refit()
  })
  const offFonts = onLabelFontsLoaded(doc, () => {
    if (!wrapper.isConnected) {
      if (observingRow) destroy()
      return
    }
    // A row hidden right now re-fits when it is shown again.
    lastWidth = -1
    refit()
  })
  const destroy = () => {
    observer.disconnect()
    offFonts()
  }
  observer.observe(wrapper)
  return { el: wrapper, refit, destroy }
}
