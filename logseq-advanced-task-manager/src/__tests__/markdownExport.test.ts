import { describe, expect, it } from 'vitest'
import { formatEntityPageMarkdown, stripPageNamespace } from '../model/markdownExport'

describe('stripPageNamespace', () => {
  it('strips Tasks/ and Projects/ prefixes from entity page names', () => {
    expect(stripPageNamespace('Tasks/(T-1) Task 1')).toBe('(T-1) Task 1')
    expect(stripPageNamespace('Projects/(P-2) Q4 Launch')).toBe('(P-2) Q4 Launch')
    expect(stripPageNamespace('tasks/(T-12) Lowercase ns')).toBe('(T-12) Lowercase ns')
    expect(stripPageNamespace('projects/(P-3)')).toBe('(P-3)')
  })

  it('keeps slashes inside wiki-links in entity titles', () => {
    expect(stripPageNamespace('Tasks/(T-3) Review [[Docs/API]]')).toBe('(T-3) Review [[Docs/API]]')
    expect(stripPageNamespace('Projects/(P-4) Ship [[Org/Team/Alpha]]')).toBe(
      '(P-4) Ship [[Org/Team/Alpha]]'
    )
  })

  it('strips namespace prefixes from non-entity hierarchical names outside wiki-links', () => {
    expect(stripPageNamespace('Area/Sub/Note')).toBe('Note')
    expect(stripPageNamespace('Area/Review [[Docs/API]]')).toBe('Review [[Docs/API]]')
    expect(stripPageNamespace('Plain Page')).toBe('Plain Page')
    expect(stripPageNamespace('  ')).toBe('')
  })
})

describe('formatEntityPageMarkdown', () => {
  const block1 = [
    'status:: In Progress',
    'priority:: High',
    'project:: [[Projects/(P-2) Q4 Launch]]',
    'labels:: backend, urgent',
    '<!-- latm: {"v":1,"order":"a0V","history":[{"at":"2026-01-01 10:00","from":null,"to":"Todo"}]} -->',
  ].join('\n')

  it('formats body blocks without Block 1 properties and strips internal lines', () => {
    const md = formatEntityPageMarkdown('Tasks/(T-1) Task 1', [
      { content: block1 },
      {
        content: 'First note\nid:: 11111111-1111-1111-1111-111111111111\ncollapsed:: true',
        children: [
          {
            content: 'Child note\n  ID:: 22222222-2222-2222-2222-222222222222',
            children: [
              { content: 'Grandchild note\nCOLLAPSED:: false' },
              ['uuid-tuple-ignored'] as unknown,
            ],
          },
        ],
      },
      { content: 'Second note' },
    ])

    expect(md).toBe(
      [
        '# (T-1) Task 1',
        '',
        '- First note',
        '  - Child note',
        '    - Grandchild note',
        '- Second note',
      ].join('\n')
    )
  })

  it('includes raw Block 1 property lines directly under H1 without latm or internal lines', () => {
    const block1WithInternal = [
      block1,
      'id:: 99999999-9999-9999-9999-999999999999',
      'collapsed:: true',
    ].join('\n')

    const md = formatEntityPageMarkdown(
      'Projects/(P-2) Q4 Launch',
      [
        { content: block1WithInternal },
        { content: 'Kickoff notes' },
      ],
      { includeProperties: true }
    )

    expect(md).toBe(
      [
        '# (P-2) Q4 Launch',
        'status:: In Progress',
        'priority:: High',
        'project:: [[Projects/(P-2) Q4 Launch]]',
        'labels:: backend, urgent',
        '',
        '- Kickoff notes',
      ].join('\n')
    )
  })

  it('omits empty body for no blocks, lone blank starter block, or metadata-only starter block', () => {
    expect(formatEntityPageMarkdown('Tasks/(T-1) Empty', [{ content: block1 }])).toBe(
      '# (T-1) Empty'
    )
    expect(
      formatEntityPageMarkdown('Tasks/(T-1) Empty', [{ content: block1 }, { content: '   ' }])
    ).toBe('# (T-1) Empty')
    expect(
      formatEntityPageMarkdown('Tasks/(T-1) Empty', [
        { content: block1 },
        { content: 'id:: abc\ncollapsed:: true' },
      ])
    ).toBe('# (T-1) Empty')

    expect(
      formatEntityPageMarkdown(
        'Tasks/(T-1) Empty',
        [{ content: block1 }, { content: '' }],
        { includeProperties: true }
      )
    ).toBe(
      [
        '# (T-1) Empty',
        'status:: In Progress',
        'priority:: High',
        'project:: [[Projects/(P-2) Q4 Launch]]',
        'labels:: backend, urgent',
      ].join('\n')
    )
  })

  it('preserves a non-properties Block 1 as body content even with includeProperties', () => {
    const md = formatEntityPageMarkdown(
      'Tasks/(T-5) Prose First',
      [
        { content: 'Summary paragraph', children: [{ content: 'Detail bullet' }] },
        { content: 'Follow up' },
      ],
      { includeProperties: true }
    )

    expect(md).toBe(
      ['# (T-5) Prose First', '', '- Summary paragraph', '  - Detail bullet', '- Follow up'].join(
        '\n'
      )
    )
  })

  it('indents multi-line blocks and keeps blank continuation lines clean', () => {
    const md = formatEntityPageMarkdown('Tasks/(T-6) Multi-line', [
      { content: block1 },
      {
        content: 'Line one\n\n```ts\nconst x = 1\n```\nLine two',
        children: [{ content: 'Child line 1\nChild line 2' }],
      },
    ])

    expect(md).toBe(
      [
        '# (T-6) Multi-line',
        '',
        '- Line one',
        '',
        '  ```ts',
        '  const x = 1',
        '  ```',
        '  Line two',
        '  - Child line 1',
        '    Child line 2',
      ].join('\n')
    )
  })

  it('keeps an empty parent bullet when it has child blocks', () => {
    const md = formatEntityPageMarkdown('Tasks/(T-7) Empty parent', [
      { content: block1 },
      { content: 'id:: 123', children: [{ content: 'Nested item' }] },
    ])

    expect(md).toBe(['# (T-7) Empty parent', '', '-', '  - Nested item'].join('\n'))
  })

  it('handles pages with zero blocks', () => {
    expect(formatEntityPageMarkdown('Tasks/(T-8) Blank page', [])).toBe('# (T-8) Blank page')
    expect(
      formatEntityPageMarkdown('Tasks/(T-8) Blank page', [], { includeProperties: true })
    ).toBe('# (T-8) Blank page')
  })
})
