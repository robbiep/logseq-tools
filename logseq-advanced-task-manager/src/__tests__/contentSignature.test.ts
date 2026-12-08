import { describe, expect, it } from 'vitest'
import { meaningfulContentSignature } from '../model/contentSignature'

const BLOCK1 = [
  'task-type:: task',
  'status:: Todo',
  'edited:: 2026-11-27 09:00',
  'status-changed:: 2026-11-27 09:00',
  '<!-- latm: {"v":1,"order":"a0"} -->',
].join('\n')

describe('meaningfulContentSignature (U-7)', () => {
  const base = [{ content: BLOCK1 }, { content: 'Some notes' }]
  const sig = meaningfulContentSignature(base)

  it('ignores blank blocks, blank lines and surrounding whitespace', () => {
    expect(meaningfulContentSignature([...base, { content: '' }])).toBe(sig)
    expect(meaningfulContentSignature([{ content: BLOCK1 }, { content: '' }, { content: 'Some notes' }])).toBe(sig)
    expect(meaningfulContentSignature([{ content: BLOCK1 }, { content: '  Some notes  \n\n' }])).toBe(sig)
    expect(
      meaningfulContentSignature([{ content: BLOCK1 }, { content: 'Some notes', children: [{ content: ' ' }] }])
    ).toBe(sig)
  })

  it('ignores id::/collapsed:: lines and Block 1 stamps + latm comment', () => {
    expect(
      meaningfulContentSignature([{ content: BLOCK1 }, { content: 'Some notes\nid:: 6571-abc\ncollapsed:: true' }])
    ).toBe(sig)
    const restamped = BLOCK1.replace('edited:: 2026-11-27 09:00', 'edited:: 2026-11-28 10:00')
      .replace('status-changed:: 2026-11-27 09:00', 'status-changed:: 2026-11-28 10:00')
      .replace('"order":"a0"', '"order":"b1"')
    expect(meaningfulContentSignature([{ content: restamped }, { content: 'Some notes' }])).toBe(sig)
  })

  it('changes when non-empty content is added, modified, removed, moved or re-nested', () => {
    expect(meaningfulContentSignature([...base, { content: 'More' }])).not.toBe(sig)
    expect(meaningfulContentSignature([{ content: BLOCK1 }, { content: 'Some notes!' }])).not.toBe(sig)
    expect(meaningfulContentSignature([{ content: BLOCK1 }])).not.toBe(sig)
    expect(
      meaningfulContentSignature([{ content: BLOCK1 }, { content: 'B' }, { content: 'A' }])
    ).not.toBe(meaningfulContentSignature([{ content: BLOCK1 }, { content: 'A' }, { content: 'B' }]))
    expect(
      meaningfulContentSignature([{ content: BLOCK1 }, { content: 'A', children: [{ content: 'B' }] }])
    ).not.toBe(meaningfulContentSignature([{ content: BLOCK1 }, { content: 'A' }, { content: 'B' }]))
    // Hand-edited Block 1 properties are content.
    expect(
      meaningfulContentSignature([{ content: BLOCK1.replace('Todo', 'Done') }, { content: 'Some notes' }])
    ).not.toBe(sig)
  })

  it('only treats edited::/status-changed:: as stamps in Block 1', () => {
    expect(meaningfulContentSignature([...base, { content: 'edited:: yesterday' }])).not.toBe(sig)
  })

  it('handles missing or malformed trees', () => {
    expect(meaningfulContentSignature(null)).toBe('')
    expect(meaningfulContentSignature([{ content: 42 }, { content: '' }])).toBe('')
  })
})
