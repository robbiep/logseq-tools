import { describe, expect, it } from 'vitest'
import {
  computeNextNumericId,
  extractEntityLinksFromText,
  formatEntityPageName,
  formatPageDisplayName,
  formatRenameNotification,
  parseEntityPageName,
  replaceWikiLinkTarget,
  sanitizeTitleForPageName,
} from '../model/naming'

describe('formatPageDisplayName', () => {
  it('shows Task/Project pages as ticket ID + title, other pages as given', () => {
    expect(formatPageDisplayName('Tasks/(T-12) Ship it')).toBe('T-12 Ship it')
    expect(formatPageDisplayName('projects/(p-3) Alpha')).toBe('P-3 Alpha')
    expect(formatPageDisplayName('Tasks/(T-4)')).toBe('T-4')
    expect(formatPageDisplayName('Acme Corp')).toBe('Acme Corp')
    expect(formatPageDisplayName('Notes/(T-1) Not a task')).toBe('Notes/(T-1) Not a task')
  })
})

describe('naming', () => {
  it('parses Task and Project page names from originalName', () => {
    const task = parseEntityPageName('Tasks/(T-42) Call dad')
    expect(task).toEqual({
      entityType: 'task',
      ticketId: 'T-42',
      numericId: 42,
      title: 'Call dad',
      originalName: 'Tasks/(T-42) Call dad',
      lowerName: 'tasks/(t-42) call dad',
    })

    const proj = parseEntityPageName('projects/(p-5) Q4 Launch')
    expect(proj).toEqual({
      entityType: 'project',
      ticketId: 'P-5',
      numericId: 5,
      title: 'Q4 Launch',
      originalName: 'projects/(p-5) Q4 Launch',
      lowerName: 'projects/(p-5) q4 launch',
    })
  })

  it('handles empty-title edge cases gracefully and ignores non-entity pages', () => {
    const emptyTitle = parseEntityPageName('Tasks/(T-7)')
    expect(emptyTitle?.ticketId).toBe('T-7')
    expect(emptyTitle?.title).toBe('')

    expect(parseEntityPageName('Tasks')).toBeNull()
    expect(parseEntityPageName('Q4 Launch')).toBeNull()
    expect(parseEntityPageName('Tasks/Random Note')).toBeNull()
    expect(parseEntityPageName('Tasks/(X-1) Invalid')).toBeNull()
  })

  it('formats entity page names cleanly', () => {
    expect(formatEntityPageName('task', 12, 'Write tests')).toBe('Tasks/(T-12) Write tests')
    expect(formatEntityPageName('project', 3, 'Mobile App')).toBe('Projects/(P-3) Mobile App')
    expect(formatRenameNotification('T-1', 'Task 1', 'Task 2')).toBe(
      'Renamed T-1 from "Task 1" to "Task 2"'
    )
  })

  it('sanitizes filesystem and wiki-link unsafe characters while preserving balanced [[Page]] links', () => {
    expect(sanitizeTitleForPageName('Fix / API: [v2]? *now* #urgent...')).toEqual({
      sanitized: 'Fix API v2 now urgent',
      changed: true,
    })
    expect(sanitizeTitleForPageName('Clean Title')).toEqual({
      sanitized: 'Clean Title',
      changed: false,
    })
    expect(sanitizeTitleForPageName('   ///   ')).toEqual({
      sanitized: '',
      changed: true,
    })
    expect(sanitizeTitleForPageName('Call [[Alice]] about [[Engineering/RFC]]')).toEqual({
      sanitized: 'Call [[Alice]] about [[Engineering/RFC]]',
      changed: false,
    })
    expect(sanitizeTitleForPageName('Review [[Alice]] / notes')).toEqual({
      sanitized: 'Review [[Alice]] notes',
      changed: true,
    })
    expect(sanitizeTitleForPageName('Unclosed [[Alice')).toEqual({
      sanitized: 'Unclosed Alice',
      changed: true,
    })
    expect(sanitizeTitleForPageName('Empty [[]] task')).toEqual({
      sanitized: 'Empty task',
      changed: true,
    })
  })

  it('extracts and rewrites entity wiki-links containing nested [[Page]] links', () => {
    const content =
      'TODO [[Tasks/(T-42) Review [[Design Spec]] with [[Alice]]]] and [[Projects/(P-5) [[Q4]] Launch]]'
    const links = extractEntityLinksFromText(content)
    expect(links.map((l) => [l.ticketId, l.title])).toEqual([
      ['T-42', 'Review [[Design Spec]] with [[Alice]]'],
      ['P-5', '[[Q4]] Launch'],
    ])

    const replaced = replaceWikiLinkTarget(
      content,
      'Tasks/(T-42) Review [[Design Spec]] with [[Alice]]',
      'Tasks/(T-42) Review [[Design Spec]] with [[Bob]]'
    )
    expect(replaced).toEqual({
      content:
        'TODO [[Tasks/(T-42) Review [[Design Spec]] with [[Bob]]]] and [[Projects/(P-5) [[Q4]] Launch]]',
      changed: true,
    })
  })

  it('computes monotonically increasing IDs independently per entity type', () => {
    const pages = [
      'Tasks/(T-1) One',
      'Tasks/(T-9) Nine',
      'Projects/(P-2) Alpha',
      'Journal Note',
    ]
    expect(computeNextNumericId(pages, 'task')).toBe(10)
    expect(computeNextNumericId(pages, 'project')).toBe(3)
    expect(computeNextNumericId([], 'task')).toBe(1)
  })

  it('extracts unique Task/Project wiki-links from block content', () => {
    const links = extractEntityLinksFromText(
      'See [[Tasks/(T-4) First]], [[Normal Page]], [[Projects/(P-2) Beta]], [[tasks/(t-4) first]]'
    )
    expect(links.map((l) => l.ticketId)).toEqual(['T-4', 'P-2'])
  })

  it('rewrites matching wiki-link targets case-insensitively without altering other links', () => {
    const res = replaceWikiLinkTarget(
      'Work on [[tasks/(t-1) task 1]] and [[Other Page]] today',
      'Tasks/(T-1) Task 1',
      'Tasks/(T-1) Task 2'
    )
    expect(res).toEqual({
      content: 'Work on [[Tasks/(T-1) Task 2]] and [[Other Page]] today',
      changed: true,
    })

    const unchanged = replaceWikiLinkTarget(
      'See [[Tasks/(T-2) Another]]',
      'Tasks/(T-1) Task 1',
      'Tasks/(T-1) Task 2'
    )
    expect(unchanged).toEqual({
      content: 'See [[Tasks/(T-2) Another]]',
      changed: false,
    })
  })
})
