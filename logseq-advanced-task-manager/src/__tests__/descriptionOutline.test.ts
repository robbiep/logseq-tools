import { describe, expect, it } from 'vitest'
import {
  indentBullet,
  insertOutline,
  mergeBulletUp,
  outdentBullet,
  outlineToBlocks,
  parseOutlineText,
  splitBullet,
  type Outline,
  type OutlineBullet,
} from '../model/descriptionOutline'

/** `'a / -b / --c'`: one bullet per part, a leading `-` per level. */
const outline = (spec: string): OutlineBullet[] =>
  spec.split(' / ').map((part) => {
    const [, dashes, text] = /^(-*)(.*)$/s.exec(part)!
    return { text, depth: dashes.length }
  })
const spec = (bullets: Outline | null) =>
  bullets && bullets.map((b) => '-'.repeat(b.depth) + b.text).join(' / ')

describe('description outline', () => {
  it('indents a bullet with its children under the previous sibling only', () => {
    expect(spec(indentBullet(outline('a / b / -c / d'), 1))).toBe('a / -b / --c / d')
    expect(indentBullet(outline('a / b'), 0)).toBeNull()
    expect(indentBullet(outline('a / -b'), 1)).toBeNull()
  })

  it('outdents a bullet with its children; the siblings below become its children', () => {
    expect(spec(outdentBullet(outline('a / -b / --c / -d'), 1))).toBe('a / b / -c / -d')
    expect(outdentBullet(outline('a'), 0)).toBeNull()
  })

  it.each([
    ['in the middle', 'abc / d', 0, 1, 1, 'a / bc / d', 1],
    ['replacing the selection', 'abc', 0, 1, 2, 'a / c', 1],
    ['with children: into the first child', 'abc / -d', 0, 3, 3, 'abc / - / -d', 1],
    ['at the start: a blank bullet above', 'abc / -d', 0, 0, 0, ' / abc / -d', 1],
    ['in a blank last child: outdents', 'a / -b / -', 2, 0, 0, 'a / -b / ', 2],
    ['in a blank child with a sibling below: adds one', 'a / - / -b', 1, 0, 0, 'a / - / - / -b', 2],
    ['in a blank top-level bullet: adds one', 'a / ', 1, 0, 0, 'a /  / ', 2],
  ] as const)('Enter %s', (_, from, index, start, end, to, focus) => {
    const edit = splitBullet(outline(from), index, start, end)
    expect(spec(edit.bullets)).toBe(to)
    expect([edit.index, edit.caret]).toEqual([focus, 0])
  })

  it('merges a bullet into the one above, keeping its children attached', () => {
    const edit = mergeBulletUp(outline('ab / -c / --d / e'), 1)!
    expect(spec(edit.bullets)).toBe('abc / -d / e')
    expect([edit.index, edit.caret]).toEqual([0, 2])
    expect(spec(mergeBulletUp(outline('a / b / -c'), 1)!.bullets)).toBe('ab / -c')
    expect(mergeBulletUp(outline('a'), 0)).toBeNull()
  })

  it('parses pasted Markdown lists with tabs or spaces, continuation lines and code', () => {
    expect(spec(parseOutlineText('- a\n\t- b\n\t\t- c\n- d\n'))).toBe('a / -b / --c / d')
    expect(spec(parseOutlineText('* a\n    * b\n        * c\n    * d'))).toBe('a / -b / --c / -d')
    expect(parseOutlineText('- a\n  more\n\t- ```yaml\n\t  - x\n\t    y\n\t  ```\n- b')).toEqual([
      { text: 'a\nmore', depth: 0 },
      { text: '```yaml\n- x\n  y\n```', depth: 1 },
      { text: 'b', depth: 0 },
    ])
    expect(parseOutlineText('plain\n- a')).toBeNull()
    expect(parseOutlineText('---')).toBeNull()
    expect(parseOutlineText('')).toBeNull()
  })

  it('pastes an outline relative to the bullet, around its selection', () => {
    const edit = insertOutline(outline('a / -xyz / b'), 1, 1, 2, outline('1 / -2'))
    expect(spec(edit.bullets)).toBe('a / -x1 / --2z / b')
    expect([edit.index, edit.caret]).toEqual([2, 1])
  })

  it('converts to nested blocks without trailing blank bullets', () => {
    expect(outlineToBlocks(outline('a / -b / --c / -d / e /  / -'))).toEqual([
      { content: 'a', children: [{ content: 'b', children: [{ content: 'c' }] }, { content: 'd' }] },
      { content: 'e' },
    ])
    expect(outlineToBlocks(outline(' / -b'))).toEqual([{ content: '', children: [{ content: 'b' }] }])
    expect(outlineToBlocks(outline(' / -'))).toEqual([])
  })
})
