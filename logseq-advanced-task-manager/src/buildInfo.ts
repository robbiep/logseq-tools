/**
 * Build stamp injected by `vite.config.ts` through the `__LATM_QA_BUILD__`
 * define. It is only populated by `npm run build:qa` (Vite `--mode qa`) so
 * testers can tell which branch/worktree is loaded in Logseq; every other
 * build (and Vitest) gets `null`, and the Tasks Hub shows no badge.
 */
export interface QaBuildInfo {
  branch: string
  /** Short commit SHA of HEAD at build time. */
  commit: string
  /** True when the sub-project had uncommitted changes at build time. */
  dirty: boolean
  /** Basename of the git worktree the build ran in. */
  worktree: string
  /** ISO-8601 build timestamp. */
  builtAt: string
}

declare const __LATM_QA_BUILD__: QaBuildInfo | null

export const QA_BUILD_INFO: QaBuildInfo | null =
  typeof __LATM_QA_BUILD__ === 'undefined' ? null : __LATM_QA_BUILD__

/** Short badge text, e.g. `QA · my-branch @ abc1234*` (`*` = uncommitted changes). */
export function formatQaBuildLabel(info: QaBuildInfo): string {
  return `QA · ${info.branch} @ ${info.commit}${info.dirty ? '*' : ''}`
}

/** Multi-line tooltip with the full build details. */
export function formatQaBuildTooltip(info: QaBuildInfo): string {
  const built = new Date(info.builtAt)
  const builtText = Number.isNaN(built.getTime()) ? info.builtAt : built.toLocaleString()
  return [
    `Branch: ${info.branch}`,
    `Commit: ${info.commit}${info.dirty ? ' (with uncommitted changes)' : ''}`,
    `Worktree: ${info.worktree}`,
    `Built: ${builtText}`,
  ].join('\n')
}

/** Creates the Tasks Hub QA badge, or returns `null` for non-QA builds. */
export function createQaBuildBadge(doc: Document, info: QaBuildInfo | null): HTMLElement | null {
  if (!info) return null
  const badge = doc.createElement('span')
  badge.className = 'latm-qa-build-badge'
  badge.setAttribute('data-latm-qa-build', info.branch)
  badge.textContent = formatQaBuildLabel(info)
  badge.title = formatQaBuildTooltip(info)
  return badge
}
