import { describe, expect, it } from 'vitest'
import {
  blockRefPreview,
  parseCommentMarkdown,
  parseTextUrls,
  type CommentInline,
  type CommentMarkdownBlock,
} from '../model/commentMarkdown'

const UUID = '6571f0a2-1b2c-4d3e-8f90-a1b2c3d4e5f6'
const text = (value: string): CommentInline => ({ type: 'text', text: value })
const page = (name: string, label: CommentInline[] | null = null): CommentInline => ({
  type: 'page',
  name,
  isTag: false,
  label,
})
const tag = (name: string): CommentInline => ({ type: 'page', name, isTag: true, label: null })
const url = (href: string, label = href): CommentInline => ({ type: 'url', href, children: [text(label)] })
const paragraph = (...children: CommentInline[]): CommentMarkdownBlock => ({ type: 'paragraph', children })

/** The inline content of a one-paragraph body. */
function inline(body: string): CommentInline[] {
  const blocks = parseCommentMarkdown(body)
  expect(blocks).toHaveLength(1)
  const [block] = blocks
  if (block.type !== 'paragraph') throw new Error(`Expected a paragraph, got ${block.type}`)
  return block.children
}

describe('comment Markdown: page links', () => {
  it('reads links, labelled links and links whose name holds another link', () => {
    expect(inline('See [[Jane Doe]].')).toEqual([text('See '), page('Jane Doe'), text('.')])
    expect(inline('[the doc]([[Specs/Q4]])!')).toEqual([page('Specs/Q4', [text('the doc')]), text('!')])
    expect(inline('[[Tasks/(T-42) Call [[Alice]]]] ok')).toEqual([
      page('Tasks/(T-42) Call [[Alice]]'),
      text(' ok'),
    ])
    expect(inline('[x]([[Tasks/(T-1) a) b]])')).toEqual([page('Tasks/(T-1) a) b', [text('x')])])
    expect(inline('See [[Tasks/(T-1) Fix [v2]]].')).toEqual([
      text('See '),
      page('Tasks/(T-1) Fix [v2]'),
      text('.'),
    ])
  })

  it('formats labels but keeps links in them as text', () => {
    expect(inline('[**big** #x]([[A]])')).toEqual([
      page('A', [{ type: 'bold', children: [text('big')] }, text(' #x')]),
    ])
  })

  it('leaves empty, unclosed and multi-line brackets as text', () => {
    for (const body of ['[[]]', '[[ ]]', '[[Open', 'a ]] b', '[label] (x)']) {
      expect(inline(body)).toEqual([text(body)])
    }
    expect(inline('[[A\nB]]')).toEqual([text('[[A'), { type: 'break' }, text('B]]')])
    expect(inline('[[Open [[B]]')).toEqual([text('[[Open '), page('B')])
  })
})

describe('comment Markdown: tags', () => {
  it('reads single and multi word tags without the punctuation after them', () => {
    expect(inline('#urgent, #a/b #v1.2. (#x) #[[Multi Word Tag]]')).toEqual([
      tag('urgent'),
      text(', '),
      tag('a/b'),
      text(' '),
      tag('v1.2'),
      text('. ('),
      tag('x'),
      text(') '),
      tag('Multi Word Tag'),
    ])
    expect(inline('**#done** _#my_tag_')).toEqual([
      { type: 'bold', children: [tag('done')] },
      text(' '),
      { type: 'italic', children: [tag('my_tag')] },
    ])
  })

  it('does not see tags inside words, headings or a lone #', () => {
    for (const body of ['C# a#b', 'café#b', '# Title', '## Title', 'a # b', '&#x27;']) {
      expect(inline(body)).toEqual([text(body)])
    }
  })
})

describe('comment Markdown: block references', () => {
  it('reads plain and labelled references', () => {
    expect(inline(`see ((${UUID}))`)).toEqual([text('see '), { type: 'block-ref', uuid: UUID, label: null }])
    expect(inline(`[here](((${UUID.toUpperCase()})))`)).toEqual([
      { type: 'block-ref', uuid: UUID, label: [text('here')] },
    ])
  })

  it('leaves anything that is not a uuid as text', () => {
    expect(inline('((not a uuid)) ((1234))')).toEqual([text('((not a uuid)) ((1234))')])
  })
})

describe('comment Markdown: URLs', () => {
  it('reads labelled links, autolinks and bare URLs', () => {
    expect(inline('[docs](https://a.dev/x "Title")')).toEqual([url('https://a.dev/x', 'docs')])
    expect(inline('[](https://a.dev/x)')).toEqual([url('https://a.dev/x')])
    expect(inline('[mail](mailto:jo@a.dev)')).toEqual([url('mailto:jo@a.dev', 'mail')])
    expect(inline('<https://a.dev/x>')).toEqual([url('https://a.dev/x')])
    expect(inline('http://a.dev/x mailto:jo@a.dev')).toEqual([
      url('http://a.dev/x'),
      text(' '),
      url('mailto:jo@a.dev'),
    ])
  })

  it('reads escaped punctuation in a link target as the character itself', () => {
    const wiki = 'https://en.wikipedia.org/wiki/Foo_(bar)'
    expect(inline('[Foo](https://en.wikipedia.org/wiki/Foo_\\(bar\\))')).toEqual([url(wiki, 'Foo')])
    expect(inline('[x](javascript\\:alert(1))')).toEqual([text('[x](javascript\\:alert(1))')])
  })

  it('keeps backslashes in a bare URL, so that its host stays the one shown', () => {
    const typed = 'https://example.com\\@evil.dev'
    expect(inline(typed)).toEqual([url('https://example.com/@evil.dev', typed)])
    expect(inline('https://a.dev/?q=a\\_b')).toEqual([url('https://a.dev/?q=a\\_b')])
  })

  it('reads a target in angle brackets only when both are there', () => {
    expect(inline('[a](<https://a.dev/x>)')).toEqual([url('https://a.dev/x', 'a')])
    expect(inline('[a](<https://a.dev/x)')).toEqual([text('[a](<'), url('https://a.dev/x'), text(')')])
    expect(inline('[a](https://a.dev/x>)')).toEqual([text('[a]('), url('https://a.dev/x'), text('>)')])
  })

  it('does not see bare URLs inside words', () => {
    for (const body of ['xhttps://a.dev', 'caféhttps://a.dev']) expect(inline(body)).toEqual([text(body)])
  })

  it('shows an image as a link', () => {
    expect(inline('![d](https://a.dev/d.png)')).toEqual([text('!'), url('https://a.dev/d.png', 'd')])
  })

  it('ends bare URLs before the punctuation and markers around them', () => {
    expect(inline('(see https://a.dev/w_(x)), ok')).toEqual([
      text('(see '),
      url('https://a.dev/w_(x)'),
      text('), ok'),
    ])
    expect(inline('**https://a.dev/x**.')).toEqual([
      { type: 'bold', children: [url('https://a.dev/x')] },
      text('.'),
    ])
    expect(inline('_https://a.dev/x_')).toEqual([{ type: 'italic', children: [url('https://a.dev/x')] }])
    expect(inline('https://a.dev/?t=abc==')).toEqual([url('https://a.dev/?t=abc==')])
    expect(inline('https://a.dev/#x_y_z')).toEqual([url('https://a.dev/#x_y_z')])
  })

  it.each([
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    'java&#115;cript:alert(1)',
    '\u0001javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)',
    'file:///etc/passwd',
    'logseq://graph/x',
    '//evil.dev/x',
    '../assets/x.png',
    'notes.md',
    'https://',
  ])('keeps the source of a link to %s as text', (target) => {
    expect(inline(`[click](${target})`)).toEqual([text(`[click](${target})`)])
    expect(JSON.stringify(parseCommentMarkdown(`${target} <${target}>`))).not.toContain('"href"')
  })
})

describe('comment Markdown: www. URLs', () => {
  it.each([
    ['www.google.com', 'https://www.google.com/'],
    ['www.example.com/path?q=1#top', 'https://www.example.com/path?q=1#top'],
    ['www.example.com?q=1', 'https://www.example.com/?q=1'],
    ['WWW.example.com/a', 'https://www.example.com/a'],
    ['www.example.co.uk:8080/a', 'https://www.example.co.uk:8080/a'],
    ['www.my-site.dev/w_(x)', 'https://www.my-site.dev/w_(x)'],
    ['www.a.dev/x@y', 'https://www.a.dev/x@y'],
  ])('links bare and labelled %s, shown as typed', (typed, href) => {
    expect(inline(typed)).toEqual([url(href, typed)])
    expect(inline(`see ${typed} now`)).toEqual([text('see '), url(href, typed), text(' now')])
    expect(inline(`[label](${typed})`)).toEqual([url(href, 'label')])
    expect(inline(`[](${typed})`)).toEqual([url(href, typed)])
  })

  it('ends them before the punctuation and markers around them', () => {
    const google = url('https://www.google.com/', 'www.google.com')
    expect(inline('(see www.google.com).')).toEqual([text('(see '), google, text(').')])
    for (const after of [',', '...', '?', '!', ': yes', '-', '"', ']', '</b>']) {
      expect(inline(`www.google.com${after}`)).toEqual([google, text(after)])
      expect(inline(`www.google.com:8080${after}`)).toEqual([
        url('https://www.google.com:8080/', 'www.google.com:8080'),
        text(after),
      ])
    }
    expect(inline('(www.a.dev/w_(x)), ok')).toEqual([
      text('('),
      url('https://www.a.dev/w_(x)', 'www.a.dev/w_(x)'),
      text('), ok'),
    ])
    for (const [marker, type] of [
      ['**', 'bold'],
      ['__', 'bold'],
      ['*', 'italic'],
      ['_', 'italic'],
      ['~~', 'strikethrough'],
      ['==', 'highlight'],
    ] as const) {
      expect(inline(`${marker}www.google.com${marker}.`)).toEqual([{ type, children: [google] }, text('.')])
      expect(inline(`${marker}www.a.dev/x${marker}`)).toEqual([
        { type, children: [url('https://www.a.dev/x', 'www.a.dev/x')] },
      ])
    }
  })

  it.each([
    'awww.google.com',
    'foo.www.google.com',
    'foo-www.google.com',
    'foo_www.google.com',
    'jo@www.google.com',
    'a.dev/www.google.com',
    'javascript:www.google.com',
    'ftp://www.google.com',
    '<www.google.com>',
    'www.',
    'www..com',
    'www.foo',
    'www.foo.',
    'www.foo/a.b',
    'www.-foo.com',
    'www.foo.1',
    'www.google.com:99999',
    'www.google.com@evil.dev',
    'www.google.com:80@evil.dev',
    'www.google.com:8080abc',
    'www.google.com:8080é',
    'www.google.com:8080_a',
    'www.google.com:8080.1',
    'www.google.com:8080:9000',
    'www.google.com:abc',
    'google.com',
    'notes.md',
    '../file',
  ])('leaves %s as text', (body) => {
    expect(inline(body)).toEqual([text(body)])
    if (!body.startsWith('<')) expect(inline(`[x](${body})`)).toEqual([text(`[x](${body})`)])
  })

  it('leaves them alone in code, page names and labels, and keeps formatting around invalid ones', () => {
    expect(inline('`www.google.com`')).toEqual([{ type: 'code', code: 'www.google.com' }])
    expect(parseCommentMarkdown('```\nwww.google.com\n```')).toEqual([
      { type: 'code-block', code: 'www.google.com' },
    ])
    expect(inline('[[www.google.com]]')).toEqual([page('www.google.com')])
    expect(inline('[www.google.com](https://a.dev/x)')).toEqual([url('https://a.dev/x', 'www.google.com')])
    expect(inline('_www.foo_')).toEqual([{ type: 'italic', children: [text('www.foo')] }])
    expect(inline('www.foo/[[A]]')).toEqual([text('www.foo/'), page('A')])
  })
})

describe('parseTextUrls (T-21257)', () => {
  const plain = (value: string) => ({ text: value, href: null })
  const link = (href: string, label = href) => ({ text: label, href })

  it('reads bare URLs, labelled links and autolinks with the text around them', () => {
    expect(
      parseTextUrls('See http://a.dev/x, www.b.dev/y or mailto:jo@c.dev; [the **doc**](www.d.dev) and <https://e.dev/z>!')
    ).toEqual([
      plain('See '),
      link('http://a.dev/x'),
      plain(', '),
      link('https://www.b.dev/y', 'www.b.dev/y'),
      plain(' or '),
      link('mailto:jo@c.dev'),
      plain('; '),
      link('https://www.d.dev/', 'the **doc**'),
      plain(' and '),
      link('https://e.dev/z'),
      plain('!'),
    ])
    expect(parseTextUrls('[a \\[b\\]](https://a.dev/x)')).toEqual([link('https://a.dev/x', 'a [b]')])
    expect(parseTextUrls('[](https://a.dev/x)')).toEqual([link('https://a.dev/x')])
  })

  it('leaves out trailing punctuation and keeps balanced brackets', () => {
    expect(parseTextUrls('(https://a.dev/w_(x)).')).toEqual([plain('('), link('https://a.dev/w_(x)'), plain(').')])
    expect(parseTextUrls('https://a.dev/[x]]')).toEqual([link('https://a.dev/[x]'), plain(']')])
    expect(parseTextUrls('www.a.dev/w_(x)?')).toEqual([link('https://www.a.dev/w_(x)', 'www.a.dev/w_(x)'), plain('?')])
  })

  it.each(['**', '__', '*', '_', '~~', '=='])('finds a URL inside %s markers, which stay visible', (marker) => {
    expect(parseTextUrls(`${marker}see www.a.dev/x${marker}.`)).toEqual([
      plain(`${marker}see `),
      link('https://www.a.dev/x', 'www.a.dev/x'),
      plain(`${marker}.`),
    ])
  })

  it.each([
    'javascript:alert(1)',
    '[x](javascript:alert(1))',
    '[x](data:text/html,hi)',
    '[x](file:///etc/passwd)',
    '[x](../notes.md)',
    '[x](google.com)',
    '[x](www.foo)',
    'google.com',
    '<www.google.com>',
    '<javascript:alert(1)>',
    'www.foo',
    'www.google.com@evil.dev',
    '[x](www.google.com@evil.dev)',
    'foo_www.example.com',
    // Other syntax stays as typed, and URLs in code, page names and tags are not links.
    '***a** b* __c__ ~~d~~ ==e== **open `code` \\*esc\\* C:\\\\dir',
    '`https://a.dev`',
    '[[https://a.dev]] [x]([[www.google.com]]) #https://a.dev',
    `((${UUID})) [x](((${UUID}))) #tag #[[Two words]] > q`,
  ])('keeps %s unchanged', (value) => {
    expect(parseTextUrls(value)).toEqual([plain(value)])
  })

  it('reads a huge value with every URL inside one pair of markers', () => {
    const count = 150_000
    const parts = parseTextUrls(`*${'https://a.dev '.repeat(count)}x*`)
    expect(parts.filter((part) => part.href)).toHaveLength(count)
  })
})

describe('comment Markdown: formatting', () => {
  it('reads every inline style, nested too', () => {
    expect(inline('**b** *i* ~~s~~ ==h== `c`')).toEqual([
      { type: 'bold', children: [text('b')] },
      text(' '),
      { type: 'italic', children: [text('i')] },
      text(' '),
      { type: 'strikethrough', children: [text('s')] },
      text(' '),
      { type: 'highlight', children: [text('h')] },
      text(' '),
      { type: 'code', code: 'c' },
    ])
    expect(inline('***a*** __b__ _c_')).toEqual([
      { type: 'italic', children: [{ type: 'bold', children: [text('a')] }] },
      text(' '),
      { type: 'bold', children: [text('b')] },
      text(' '),
      { type: 'italic', children: [text('c')] },
    ])
    expect(inline('**a *b [[P]]* c**')).toEqual([
      { type: 'bold', children: [text('a '), { type: 'italic', children: [text('b '), page('P')] }, text(' c')] },
    ])
    expect(inline('**a*b**')).toEqual([{ type: 'bold', children: [text('a*b')] }])
  })

  it('leaves unmatched markers, snake_case, math and escapes as text', () => {
    for (const body of ['**open', '2 * 3 * 4', 'snake_case_name', 'a ~ b ~~~ c', '* item', '1. item', '****']) {
      expect(inline(body)).toEqual([text(body)])
    }
    expect(inline('\\*not italic\\* \\[[A]] C:\\dir')).toEqual([text('*not italic* [[A]] C:\\dir')])
  })

  it('takes inline code literally', () => {
    expect(inline('`**a** [[B]] #c` and ``x ` y`` and `open')).toEqual([
      { type: 'code', code: '**a** [[B]] #c' },
      text(' and '),
      { type: 'code', code: 'x ` y' },
      text(' and `open'),
    ])
  })

  it('does not pair brackets inside inline code', () => {
    expect(inline('[the `[[` and `]` syntax](https://a.dev/x)')).toEqual([
      {
        type: 'url',
        href: 'https://a.dev/x',
        children: [text('the '), { type: 'code', code: '[[' }, text(' and '), { type: 'code', code: ']' }, text(' syntax')],
      },
    ])
    expect(inline('`[[` opens [[A]]')).toEqual([{ type: 'code', code: '[[' }, text(' opens '), page('A')])
  })

  it('keeps line breaks and splits paragraphs at blank lines', () => {
    expect(parseCommentMarkdown('a\nb\r\n\n\nc')).toEqual([
      paragraph(text('a'), { type: 'break' }, text('b')),
      paragraph(text('c')),
    ])
    expect(parseCommentMarkdown('')).toEqual([])
  })

  it('reads fenced code literally and an unclosed fence as text', () => {
    expect(parseCommentMarkdown('x\n```js\nif (a) {\n  **b** [[C]]\n\n}\n```\ny')).toEqual([
      paragraph(text('x')),
      { type: 'code-block', code: 'if (a) {\n  **b** [[C]]\n\n}' },
      paragraph(text('y')),
    ])
    expect(parseCommentMarkdown('  ```\n  a\n    b\nc\n  ```')).toEqual([
      { type: 'code-block', code: 'a\n  b\nc' },
    ])
    expect(inline('```\n**a**')).toEqual([
      text('```'),
      { type: 'break' },
      { type: 'bold', children: [text('a')] },
    ])
  })

  it('keeps text on the fence lines visible', () => {
    const code = (value: string): CommentInline => ({ type: 'code', code: value })
    expect(parseCommentMarkdown('```npm install```\nthen run\n```npm start```')).toEqual([
      paragraph(code('npm install')),
      { type: 'code-block', code: 'then run' },
      paragraph(code('npm start')),
    ])
    expect(parseCommentMarkdown('```a```\n```b```')).toEqual([paragraph(code('a'), { type: 'break' }, code('b'))])
    expect(parseCommentMarkdown('``` run this:\nx\n``` see the docs\nok')).toEqual([
      paragraph(text('run this:')),
      { type: 'code-block', code: 'x' },
      paragraph(text('see the docs'), { type: 'break' }, text('ok')),
    ])
  })

  it('reads quotes up to the next blank line, nested and with code', () => {
    expect(parseCommentMarkdown('> a\nstill\n\nb')).toEqual([
      { type: 'quote', children: [paragraph(text('a'), { type: 'break' }, text('still'))] },
      paragraph(text('b')),
    ])
    expect(parseCommentMarkdown('> a\n> > b\n')).toEqual([
      {
        type: 'quote',
        children: [paragraph(text('a')), { type: 'quote', children: [paragraph(text('b'))] }],
      },
    ])
    expect(parseCommentMarkdown('> ```\n> x\n> ```')).toEqual([
      { type: 'quote', children: [{ type: 'code-block', code: 'x' }] },
    ])
  })
})

describe('comment Markdown: hostile input', () => {
  const nesting = (value: unknown): number =>
    Array.isArray(value)
      ? value.reduce<number>((max, child) => Math.max(max, nesting(child)), 0)
      : typeof value === 'object' && value !== null && 'children' in value
        ? 1 + nesting(value.children)
        : 0

  // Quadratic parsing would take minutes on these, so the test timeout is the assertion on time.
  it.each([
    ['open brackets', '['.repeat(100_000)],
    ['open links', '[a]('.repeat(25_000)],
    ['nested open links', '['.repeat(25_000) + ']('.repeat(25_000)],
    ['nested links with an invalid target', '['.repeat(25_000) + '](a b)'.repeat(25_000)],
    ['nested links to a blank page', '['.repeat(25_000) + ']([[ ]])'.repeat(25_000)],
    ['open page links', '[[a '.repeat(25_000)],
    ['nested page links', '[['.repeat(25_000) + ']]'.repeat(25_000)],
    ['open emphasis', '*a _b '.repeat(20_000) + 'c_ '.repeat(20_000)],
    ['nested emphasis', '*a **b '.repeat(10_000) + 'c** d* '.repeat(10_000)],
    ['backticks', '` `` ``` '.repeat(10_000)],
    ['code padding', '`' + ' a'.repeat(50_000) + '`'],
    ['mailto', 'mailto:'.repeat(15_000)],
    ['invalid URLs', 'http://['.repeat(12_000)],
    ['closing parentheses', 'https://a.dev/' + ')'.repeat(100_000)],
    ['URLs without spaces', 'https://a)'.repeat(40_000)],
    ['www. URLs without spaces', 'www.a.dev)'.repeat(40_000)],
    ['invalid www. URLs', 'www.a/('.repeat(40_000)],
    ['www. URLs with an invalid port', 'www.a.dev:99999/('.repeat(20_000)],
    ['www. URLs with a glued port', 'www.a.dev:80x('.repeat(20_000)],
    ['www. host labels', 'www.' + 'a.'.repeat(50_000) + '@'],
    ['www. host hyphens', 'www.a' + '-'.repeat(100_000) + '!'],
    ['repeated www.', 'www.'.repeat(50_000)],
    ['fences', '```\n'.repeat(100_000)],
    ['quotes', '> '.repeat(50_000) + 'x'],
  ])('parses many %s quickly and without deep nesting', (_name, body) => {
    expect(nesting(parseCommentMarkdown(body))).toBeLessThan(250)
  })
})

describe('blockRefPreview', () => {
  it('is the first line as plain text, without properties', () => {
    expect(blockRefPreview(`## Plan for **[[Jane]]** #x\nid:: ${UUID}\nmore`)).toBe('Plan for Jane #x')
    expect(blockRefPreview('[docs](https://a.dev) in [[Tasks/(T-1) Ship]]')).toBe('docs in T-1 Ship')
    expect(blockRefPreview('> quoted\ntext')).toBe('quoted')
    expect(blockRefPreview('> ## Title\n> text')).toBe('Title')
    expect(blockRefPreview('**bold\nstill bold** end')).toBe('bold')
    expect(blockRefPreview('```js\nrun()\n```')).toBe('run()')
    expect(blockRefPreview(`id:: ${UUID}`)).toBe('')
  })
})
