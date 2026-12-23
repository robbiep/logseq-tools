import { describe, expect, it } from 'vitest'
import {
  computeNextNumericId,
  extractEntityLinksFromText,
  findTopLevelWikiLinks,
  formatEntityPageName,
  formatPageDisplayName,
  formatRenameNotification,
  logseqLinkTargets,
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
      sanitized: 'Fix - API- [v2] now urgent',
      changed: true,
    })
    expect(sanitizeTitleForPageName('Clean Title')).toEqual({
      sanitized: 'Clean Title',
      changed: false,
    })
    expect(sanitizeTitleForPageName('   ?*#   ')).toEqual({
      sanitized: '',
      changed: true,
    })
    expect(sanitizeTitleForPageName('Call [[Alice]] about [[Engineering/RFC]]')).toEqual({
      sanitized: 'Call [[Alice]] about [[Engineering/RFC]]',
      changed: false,
    })
    expect(sanitizeTitleForPageName('Review [[Alice]] / notes')).toEqual({
      sanitized: 'Review [[Alice]] - notes',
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

  it.each([
    ['"', "'"],
    ['/', '-'],
    ['\\', '-'],
    ['|', '-'],
    [':', '-'],
    ['<', '('],
    ['>', ')'],
  ])('remaps forbidden character %s to %s', (from, to) => {
    expect(sanitizeTitleForPageName(`a${from}b`)).toEqual({ sanitized: `a${to}b`, changed: true })
    // One for one: a run is not collapsed
    expect(sanitizeTitleForPageName(`a${from}${from}b`).sanitized).toBe(`a${to}${to}b`)
    // Inside a link `/` is the namespace separator
    expect(sanitizeTitleForPageName(`See [[a${from}b]]`)).toEqual(
      from === '/'
        ? { sanitized: 'See [[a/b]]', changed: false }
        : { sanitized: `See [[a${to}b]]`, changed: true }
    )
  })

  it('remaps around preserved links and leaves an already remapped title unchanged', () => {
    const { sanitized } = sanitizeTitleForPageName('Review [[Engineering/RFC]]: "v1"')
    expect(sanitized).toBe("Review [[Engineering/RFC]]- 'v1'")
    expect(sanitizeTitleForPageName(sanitized)).toEqual({ sanitized, changed: false })
    expect(sanitizeTitleForPageName('After [[Tasks/(T-1) Alpha]]')).toEqual({
      sanitized: 'After [[Tasks/(T-1) Alpha]]',
      changed: false,
    })
  })

  it.each([
    // Single brackets are never changed, a last one included
    ['[v2] Fix', '[v2] Fix'],
    ['Fix [v2] now', 'Fix [v2] now'],
    ['Fix [v2]', 'Fix [v2]'],
    ['Fix [v2]...', 'Fix [v2]'],
    ['Fix [ or ] now', 'Fix [ or ] now'],
    ['Fix ]', 'Fix ]'],
    ['[a] [b]', '[a] [b]'],
    ['a[b[0]] c', 'a[b[0]] c'],
    // Next to and inside page links
    ['[v2] Ask [[Alice]]', '[v2] Ask [[Alice]]'],
    ['[see [[Alice]]]', '[see [[Alice]]]'],
    ['Ask [[Foo [v2]]] now', 'Ask [[Foo [v2]]] now'],
    // Nested links
    ['Some page [[link]]]', 'Some page [[link]]]'],
    ['Review [[Some page [[link]]]]', 'Review [[Some page [[link]]]]'],
    ['Review [[A/B: [[C/D]]]] / x', 'Review [[A/B- [[C/D]]]] - x'],
    // Double brackets that are no link would break the page's own link
    ['Unclosed [[Alice', 'Unclosed Alice'],
    ['a ]] b', 'a b'],
  ])('keeps brackets, and links to the page read back whole: %s', (raw, expected) => {
    expect(sanitizeTitleForPageName(raw)).toEqual({ sanitized: expected, changed: raw !== expected })
    expect(sanitizeTitleForPageName(expected).changed).toBe(false)
    const pageName = `Tasks/(T-1) ${expected}`
    const content = `See [[${pageName}]], [[Tasks/(T-2) Other]] now`
    expect(findTopLevelWikiLinks(content).map((l) => l.inner)).toEqual([pageName, 'Tasks/(T-2) Other'])
    expect(replaceWikiLinkTarget(content, pageName, 'Tasks/(T-1) New').content).toBe(
      'See [[Tasks/(T-1) New]], [[Tasks/(T-2) Other]] now'
    )
  })

  it('leaves brackets around a link out of it', () => {
    const inners = (content: string) => findTopLevelWikiLinks(content).map((l) => l.inner)
    expect(inners('[see [[Tasks/(T-1) Alpha]]]')).toEqual(['Tasks/(T-1) Alpha'])
    expect(inners('[[Alice]]] and [[Some page [[link]]]]]')).toEqual(['Alice', 'Some page [[link]]]'])
    expect(inners('[[Fix [v2]] and [[Bob]]')).toEqual(['Fix [v2', 'Bob'])
  })

  it('lists the names Logseq may cut a link with brackets short to', () => {
    expect(logseqLinkTargets('Tasks/(T-1) Fix [v2] now')).toEqual(['Tasks/(T-1) Fix [v2] now'])
    expect(logseqLinkTargets('Tasks/(T-1) Fix [v2]')).toContain('Tasks/(T-1) Fix [v2')
    expect(logseqLinkTargets('[v2] Ask [[Alice]]')).toContain('[v2] Ask [[Alice')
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
