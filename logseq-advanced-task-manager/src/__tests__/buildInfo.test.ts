import { describe, expect, it } from 'vitest'
import {
  createQaBuildBadge,
  formatQaBuildLabel,
  formatQaBuildTooltip,
  QA_BUILD_INFO,
  type QaBuildInfo,
} from '../buildInfo'

const info: QaBuildInfo = {
  branch: 'claude/fix-date-corruption-non-us-1b7431',
  commit: '8a0b212',
  dirty: false,
  worktree: 'fix-date-corruption-non-us-1b7431',
  builtAt: '2026-12-01T15:30:00.000Z',
}

describe('QA build info', () => {
  it('is null outside `build:qa` (including Vitest)', () => {
    expect(QA_BUILD_INFO).toBeNull()
    expect(createQaBuildBadge(document, QA_BUILD_INFO)).toBeNull()
  })

  it('formats the branch and commit, flagging uncommitted changes', () => {
    expect(formatQaBuildLabel(info)).toBe('QA · claude/fix-date-corruption-non-us-1b7431 @ 8a0b212')
    expect(formatQaBuildLabel({ ...info, dirty: true })).toBe(
      'QA · claude/fix-date-corruption-non-us-1b7431 @ 8a0b212*'
    )
  })

  it('lists worktree and build details in the tooltip', () => {
    const tooltip = formatQaBuildTooltip({ ...info, dirty: true })
    expect(tooltip).toContain('Branch: claude/fix-date-corruption-non-us-1b7431')
    expect(tooltip).toContain('Commit: 8a0b212 (with uncommitted changes)')
    expect(tooltip).toContain('Worktree: fix-date-corruption-non-us-1b7431')
    expect(tooltip).toMatch(/^Built: .+$/m)
  })

  it('creates a tagged badge element', () => {
    const badge = createQaBuildBadge(document, info)
    expect(badge?.className).toBe('latm-qa-build-badge')
    expect(badge?.getAttribute('data-latm-qa-build')).toBe(info.branch)
    expect(badge?.textContent).toBe(formatQaBuildLabel(info))
  })
})
