import { describe, expect, it } from 'vitest'
import {
  COMMENTS_CONTAINER_CONTENT,
  editedCommentContent,
  findCommentsContainers,
  isCommentsContainerContent,
  newCommentContent,
  normalizeCommentBody,
  parseCommentContent,
  primaryContainerUuid,
  readComments,
  summarizeComments,
} from '../model/comments'
import { isUnpromotedLegacyTodo, parseLinkedTodoBlock } from '../model/legacy'
import { isReservedPropertyKey } from '../model/customProperties'
import { formatTimestampWithSeconds, parseTimestamp } from '../model/dates'
import { formatEntityPageMarkdown } from '../model/markdownExport'
import { collectPagePropertyKeys, normalizePageEntities, rankPageMatches } from '../model/pageIndex'

const T1 = 'Dec 4th, 2026 16:45:09'
const T2 = 'Dec 4th, 2026 16:45:31'
const Z = '\u200b'

describe('comment timestamps', () => {
  it('have second precision and parse back', () => {
    const date = new Date(2026, 11, 4, 16, 45, 9)
    expect(formatTimestampWithSeconds(date)).toBe(T1)
    expect(parseTimestamp(T1)).toEqual(date)
    const dayFirst = formatTimestampWithSeconds(date, 'dd-MM-yyyy')
    expect(dayFirst).toBe('04-12-2026 16:45:09')
    expect(parseTimestamp(dayFirst, new Date(), 'dd-MM-yyyy')).toEqual(date)
  })
})

describe('comment serialization', () => {
  it('writes the body followed by created and edited', () => {
    expect(newCommentContent('\n  Hello\n  world \n\n', T1)).toBe(
      `Hello\nworld\ncreated:: ${T1}\nedited:: ${T1}`
    )
  })

  it.each([
    ['  one line', 'one line'],
    [' \n  ```\n  a\n    b\n  ```\n', '```\na\n  b\n```'],
    ['\tif (a) {\n\t\tb()\n\n\t}', 'if (a) {\n\tb()\n\n}'],
    ['    deep\n  less', '  deep\nless'],
    [' \n\t\n', ''],
  ])('drops only the indent that all lines share: %j', (raw, body) => {
    expect(normalizeCommentBody(raw)).toBe(body)
    expect(normalizeCommentBody(body)).toBe(body)
    expect(parseCommentContent(newCommentContent(raw, T1)).body).toBe(body)
  })

  it('puts properties first when the first line is indented, which Logseq would drop', () => {
    const content = newCommentContent('  TODO deep\nless', T1)
    expect(content).toBe(`created:: ${T1}\nedited:: ${T1}\n  ${Z}TODO deep\nless`)
    expect(parseCommentContent(content).body).toBe('  TODO deep\nless')
  })

  it('keeps an id:: that Logseq adds to a comment starting with code out of the code', () => {
    const body = '```js\nconst a = 1\n```\nend'
    const [first, ...rest] = newCommentContent(body, T1).split('\n')
    // Logseq inserts `id::` right after the first line.
    const content = [first, 'id:: abc', ...rest].join('\n')
    expect(parseCommentContent(content)).toMatchObject({ body, createdAt: T1, editedAt: T1 })
    expect(parseCommentContent(editedCommentContent(content, 'new', T2))).toMatchObject({
      body: 'new',
      propertyLines: [`created:: ${T1}`, 'id:: abc', `edited:: ${T2}`],
    })
  })

  it('turns leading dashes into bullets so Logseq never splits the comment', () => {
    expect(normalizeCommentBody('- a\ntext\n- b\n  - c\n-\n-\td\n-- e\n-f')).toBe(
      '• a\ntext\n• b\n  • c\n•\n•\td\n-- e\n-f'
    )
    expect(normalizeCommentBody('a\r\n- b')).toBe('a\n• b')
  })

  it('leaves dashes, headings and key:: lines inside a closed code block alone', () => {
    const body = 'see\n```yaml\n- a\n# b\nfoo:: bar\n```\nend'
    expect(normalizeCommentBody(body)).toBe(body)
    const content = newCommentContent(body, T1)
    expect(content).toBe(`${body}\ncreated:: ${T1}\nedited:: ${T1}`)
    expect(parseCommentContent(content).body).toBe(body)
  })

  it('treats an unclosed code fence as text', () => {
    expect(normalizeCommentBody('```\n- a')).toBe('```\n• a')
  })

  it('escapes headings and property-like lines invisibly and restores them', () => {
    const body = '# Title\nstatus:: Done\nid:: 123\nstd::vector\n#tag'
    const content = newCommentContent(body, T1)
    expect(content.split('\n').slice(0, 5)).toEqual([
      `${Z}# Title`,
      `status:${Z}: Done`,
      `id:${Z}: 123`,
      'std::vector',
      '#tag',
    ])
    expect(parseCommentContent(content)).toMatchObject({ body, createdAt: T1, editedAt: T1 })
  })

  it.each(['* a\n* b', '1. a\n2. b', 'x\n> quote', '[^1]: note'])(
    'puts properties first when Logseq would read them as part of %j',
    (body) => {
      const content = newCommentContent(body, T1)
      expect(content).toBe(`created:: ${T1}\nedited:: ${T1}\n${body}`)
      expect(parseCommentContent(content)).toMatchObject({ body, createdAt: T1, editedAt: T1 })
    }
  )

  it('escapes code below a list, where a fence does not protect it', () => {
    const body = '* run\n```yaml\n- a\n```'
    const content = newCommentContent(body, T1)
    expect(content.split('\n').slice(2)).toEqual(['* run', '```yaml', `${Z}- a`, '```'])
    expect(parseCommentContent(content).body).toBe(body)
  })
})

describe('comments starting with a task marker', () => {
  it.each(['TODO check', 'DONE in [[Tasks/(T-2) Beta]]', 'Done, see [[Tasks/(T-2) Beta]]', 'IN-PROGRESS', 'TODO:: x', 'LATER\n* list'])(
    'keeps %j as text',
    (body) => {
      const content = newCommentContent(body, T1)
      expect(parseLinkedTodoBlock(content)).toBeNull()
      expect(isUnpromotedLegacyTodo(content)).toBe(false)
      expect(content).toContain('\u200b')
      expect(parseCommentContent(content)).toMatchObject({ body, createdAt: T1 })
      expect(parseCommentContent(editedCommentContent(content, body, T2)).body).toBe(body)
    }
  )

  it('leaves other words and later lines alone', () => {
    expect(newCommentContent('Todos\nTODO x', T1)).not.toContain('\u200b')
  })
})

describe('comment parsing', () => {
  it('finds properties wherever Logseq put them', () => {
    // Logseq inserts `id::` right after the first line.
    const parsed = parseCommentContent(`first\nid:: abc\nsecond\ncreated:: ${T1}\nedited:: ${T2}`)
    expect(parsed).toEqual({
      body: 'first\nsecond',
      createdAt: T1,
      editedAt: T2,
      propertyLines: ['id:: abc', `created:: ${T1}`, `edited:: ${T2}`],
    })
  })

  it('reads blocks written by hand', () => {
    expect(parseCommentContent('typed')).toMatchObject({ body: 'typed', createdAt: null, editedAt: null })
    expect(parseCommentContent('')).toMatchObject({ body: '' })
    expect(parseCommentContent(null)).toMatchObject({ body: '' })
  })
})

describe('editedCommentContent', () => {
  it('replaces the body and edited:: and keeps every other property in order', () => {
    const before = `old\nid:: abc\ncreated:: ${T1}\nedited:: ${T1}\nlogseq.order-list-type:: number\nmood:: ok`
    expect(editedCommentContent(before, 'new\n- line', T2)).toBe(
      `new\n• line\nid:: abc\ncreated:: ${T1}\nedited:: ${T2}\nlogseq.order-list-type:: number\nmood:: ok`
    )
  })

  it('adds a missing edited:: without inventing created::', () => {
    expect(editedCommentContent('typed', 'new', T2)).toBe(`new\nedited:: ${T2}`)
  })

  it('collapses duplicate edited:: lines', () => {
    expect(editedCommentContent('a\nedited:: x\nedited:: y', 'a', T2)).toBe(`a\nedited:: ${T2}`)
  })
})

describe('comments containers', () => {
  const container = (uuid: string, children: Array<{ uuid: string; content: string }>) => ({
    uuid,
    content: COMMENTS_CONTAINER_CONTENT,
    children,
  })

  it('are recognized by the marker property only', () => {
    expect(isCommentsContainerContent(COMMENTS_CONTAINER_CONTENT)).toBe(true)
    // Written while containers were still collapsed (before T-21251).
    expect(isCommentsContainerContent(`${COMMENTS_CONTAINER_CONTENT}\ncollapsed:: true`)).toBe(true)
    expect(COMMENTS_CONTAINER_CONTENT).not.toContain('collapsed::')
    expect(isCommentsContainerContent('## Comments')).toBe(false)
    expect(isCommentsContainerContent('about latm-comments:: true')).toBe(false)
    expect(isCommentsContainerContent('see [[latm-comments]]')).toBe(false)
    expect(isCommentsContainerContent('latm-comments:: false')).toBe(false)
    expect(isCommentsContainerContent('```\nlatm-comments:: true\n```')).toBe(false)
    expect(isCommentsContainerContent('```\n> x\n```\nlatm-comments:: true')).toBe(true)
  })

  it.each(['> quote', '> quote\nstill quoted', '* item\n\n> quote', '> quote\n```\nx\n```'])(
    'are not blocks where the marker is part of the quote in %j',
    (text) => {
      expect(isCommentsContainerContent(`## Comments\n${text}\nlatm-comments:: true`)).toBe(false)
      expect(isCommentsContainerContent(`## Comments\nlatm-comments:: true\n${text}`)).toBe(true)
    }
  )

  // Refusing these would leave the block hidden in the outline and missing in the Comments section.
  it.each(['> quote\n', '> quote\n \ntext', '>', '* item', '* item\n', '1. item', '1. item\n', '[^1]: note', '[^1]: note\n'])(
    'keep their comments when edited by hand to have %j above the marker',
    (text) => {
      expect(isCommentsContainerContent(`## Comments\n${text}\nlatm-comments:: true`)).toBe(true)
    }
  )

  it('are represented by the lowest uuid, whatever its letter case', () => {
    expect(primaryContainerUuid(['a1', 'B0'])).toBe('a1')
    expect(primaryContainerUuid(['b0', 'A1'])).toBe('A1')
    expect(primaryContainerUuid([])).toBeNull()
  })

  it('are read top level only, several as one list', () => {
    const blocks = [
      { uuid: 'b1', content: 'status:: Todo' },
      { uuid: 'user', content: '## Comments', children: [{ uuid: 'x', content: 'mine' }] },
      container('c1', [{ uuid: 'k1', content: 'one' }]),
      { uuid: 'n', content: 'note', children: [container('nested', [{ uuid: 'k9', content: 'no' }])] },
      container('c2', [{ uuid: 'k2', content: 'two' }, { uuid: 'k3', content: '' }]),
    ]
    const containers = findCommentsContainers(blocks)
    expect(readComments(containers).map((c) => [c.uuid, c.body])).toEqual([
      ['k1', 'one'],
      ['k2', 'two'],
      ['k3', ''],
    ])
    expect(summarizeComments(containers)).toEqual({ commentCount: 3, commentsBlockUuid: 'c1' })
    expect(summarizeComments([...containers].reverse()).commentsBlockUuid).toBe('c1')
    expect(summarizeComments(findCommentsContainers(null))).toEqual({
      commentCount: 0,
      commentsBlockUuid: null,
    })
  })
})

describe('internal marker hygiene', () => {
  it('keeps the marker out of page autocomplete and property key listings', () => {
    const candidates = normalizePageEntities([
      { originalName: 'latm-comments', file: {} },
      { originalName: 'Latm notes', file: {}, properties: { latmComments: true, client: 'Acme' } },
    ])
    expect(rankPageMatches(candidates, '').map((r) => r.name)).toEqual(['Latm notes'])
    expect(rankPageMatches(candidates, 'latm-comments')).toEqual([])
    expect(collectPagePropertyKeys(candidates)).toEqual(['client'])
    expect(isReservedPropertyKey('latm-comments')).toBe(true)
  })

  it('keeps the marker out of exported Markdown', () => {
    const md = formatEntityPageMarkdown('Tasks/(T-1) A', [
      { content: COMMENTS_CONTAINER_CONTENT, children: [{ content: 'hi' }] },
    ])
    expect(md).toBe('# (T-1) A\n\n- ## Comments\n  - hi')

    const typed = formatEntityPageMarkdown('Tasks/(T-1) A', [
      { content: COMMENTS_CONTAINER_CONTENT, children: [{ content: newCommentContent('TODO x\n# Title\n* item', T1) }] },
    ])
    expect(typed).toBe(
      `# (T-1) A\n\n- ## Comments\n  - TODO x\n    # Title\n    * item\n    created:: ${T1}\n    edited:: ${T1}`
    )
  })

  it('exports a comment without text as its properties alone', () => {
    const md = formatEntityPageMarkdown('Tasks/(T-1) A', [
      { content: COMMENTS_CONTAINER_CONTENT, children: [{ content: `created:: ${T1}` }, { content: '' }] },
    ])
    expect(md).toBe(`# (T-1) A\n\n- ## Comments\n  - created:: ${T1}\n  -`)
  })

  it('exports blocks below a nested container as they are', () => {
    const child = { content: `created:: ${T1}\ntext` }
    const container = { content: COMMENTS_CONTAINER_CONTENT, children: [child] }
    expect(formatEntityPageMarkdown('Tasks/(T-1) A', [container])).toContain(`- text\n    created:: ${T1}`)
    expect(formatEntityPageMarkdown('Tasks/(T-1) A', [{ content: 'note', children: [container] }])).toBe(
      `# (T-1) A\n\n- note\n  - ## Comments\n    - created:: ${T1}\n      text`
    )
  })
})
