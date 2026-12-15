import { describe, expect, it } from 'vitest'
import { WordUndoHistory, type TextState } from '../ui/textUndo'

/** Replays typing/deleting into a history like an input would, returning the value. */
function harness() {
  const h = new WordUndoHistory()
  let value = ''
  const at = (v: string): TextState => ({ value: v, selectionStart: v.length, selectionEnd: v.length })
  return {
    h,
    get value() {
      return value
    },
    type(text: string) {
      for (const c of text) h.record((value += c))
    },
    backspace(n: number) {
      for (let i = 0; i < n; i++) h.record((value = value.slice(0, -1)))
    },
    set(v: string) {
      h.record((value = v))
    },
    undo() {
      const s = h.undo(at(value))
      if (s) value = s.value
      return s
    },
    redo() {
      const s = h.redo(at(value))
      if (s) value = s.value
      return s
    },
  }
}

describe('WordUndoHistory (U-28)', () => {
  it('undoes typing one word at a time and redoes it in order', () => {
    const t = harness()
    t.type('fix the bug')
    t.undo()
    expect(t.value).toBe('fix the ')
    t.undo()
    expect(t.value).toBe('fix ')
    t.undo()
    expect(t.value).toBe('')
    expect(t.undo()).toBeNull()
    t.redo()
    expect(t.value).toBe('fix ')
    t.redo()
    t.redo()
    expect(t.value).toBe('fix the bug')
    expect(t.redo()).toBeNull()
  })

  it('keeps repeated spaces with the word before them', () => {
    const t = harness()
    t.type('a   b')
    t.undo()
    expect(t.value).toBe('a   ')
  })

  it('groups deletions by word and separates typing from deleting', () => {
    const t = harness()
    t.type('hello world')
    t.backspace(7) // "world", " ", "o"
    expect(t.value).toBe('hell')
    t.undo()
    expect(t.value).toBe('hello ')
    t.undo()
    expect(t.value).toBe('hello world')
    t.undo()
    expect(t.value).toBe('hello ')
  })

  it('makes a multi-character edit (paste, selection delete) a step of its own', () => {
    const t = harness()
    t.type('ab')
    t.set('ab pasted text')
    t.type('x')
    t.undo()
    expect(t.value).toBe('ab pasted text')
    t.undo()
    expect(t.value).toBe('ab')
  })

  it('starts a new step when the caret moved between edits', () => {
    const h = new WordUndoHistory()
    h.record('a')
    h.record('ab')
    h.record('xab') // typed at the start
    const s = h.undo({ value: 'xab', selectionStart: 1, selectionEnd: 1 })
    expect(s).toEqual({ value: 'ab', selectionStart: 0, selectionEnd: 0 })
  })

  it('selects the text an undo restores', () => {
    const h = new WordUndoHistory()
    h.record('abc')
    h.record('a') // deleted a selection
    expect(h.undo({ value: 'a', selectionStart: 1, selectionEnd: 1 })).toEqual({
      value: 'abc',
      selectionStart: 1,
      selectionEnd: 3,
    })
  })

  it('selects the whole word an undone run of Backspace / Delete restores', () => {
    const h = new WordUndoHistory()
    for (const v of ['a', 'ab', 'abc', 'abcd']) h.record(v)
    h.record('abc')
    h.record('ab') // Backspace twice
    expect(h.undo({ value: 'ab', selectionStart: 2, selectionEnd: 2 })).toEqual({
      value: 'abcd',
      selectionStart: 2,
      selectionEnd: 4,
    })
    h.reset('abcd')
    h.record('bcd')
    h.record('cd') // Delete twice at the start
    expect(h.undo({ value: 'cd', selectionStart: 0, selectionEnd: 0 })).toEqual({
      value: 'abcd',
      selectionStart: 0,
      selectionEnd: 2,
    })
  })

  it('a new edit, endStep and reset drop the redo steps', () => {
    const t = harness()
    t.type('ab cd')
    t.undo()
    t.type('x')
    expect(t.h.redoSeq).toBeNull()
    t.undo()
    t.h.endStep()
    expect(t.h.redoSeq).toBeNull()
    t.h.reset('')
    expect(t.undo()).toBeNull()
  })

  it('stamps each step from the given counter; a step keeps its seq through undo/redo', () => {
    let n = 10
    const h = new WordUndoHistory('', () => ++n)
    h.record('a')
    h.record('ab')
    h.record('ab c')
    expect(h.undoSeq).toBe(12)
    h.undo({ value: 'ab c', selectionStart: 4, selectionEnd: 4 })
    expect([h.undoSeq, h.redoSeq]).toEqual([11, 12])
    h.redo({ value: 'ab ', selectionStart: 3, selectionEnd: 3 })
    expect([h.undoSeq, h.redoSeq]).toEqual([12, null])
  })

  it('endStep makes the next edit a new step', () => {
    const h = new WordUndoHistory()
    h.record('a')
    h.endStep()
    h.record('ab')
    expect(h.undo({ value: 'ab', selectionStart: 2, selectionEnd: 2 })!.value).toBe('a')
  })
})
