import { describe, expect, it } from 'vitest'
import {
  COMMENTS_CONTAINER_CONTENT,
  editedCommentContent,
  findCommentsContainers,
  isCommentsContainerContent,
  newCommentContent,
  normalizeCommentBody,
  parseCommentContent,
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
    expect(newCommentContent('  Hello\nworld \n\n', T1)).toBe(
      `Hello\nworld\ncreated:: ${T1}\nedited:: ${T1}`
    )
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
    expect(isCommentsContainerContent('## Comments')).toBe(false)
    expect(isCommentsContainerContent('about latm-comments:: true')).toBe(false)
    expect(isCommentsContainerContent('see [[latm-comments]]')).toBe(false)
    expect(isCommentsContainerContent('latm-comments:: false')).toBe(false)
    expect(isCommentsContainerContent('```\nlatm-comments:: true\n```')).toBe(false)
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
})
