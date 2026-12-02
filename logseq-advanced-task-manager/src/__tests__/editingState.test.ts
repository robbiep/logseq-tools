import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { isAnyBlockActivelyEditing, isBlockActivelyEditing } from '../data/editingState'
import { createFakeLogseq, installFakeLogseq, type FakeLogseq } from './helpers/logseqFake'

let fake: FakeLogseq
let restore: () => void
const cleanup: Array<() => void> = []

beforeEach(() => {
  fake = createFakeLogseq()
  restore = installFakeLogseq(fake)
})

afterEach(() => {
  for (const fn of cleanup.splice(0)) fn()
  restore()
})

/** Focuses a textarea, optionally inside `.editor-wrapper` and a `[blockid]` element. */
function focusTextarea(opts: { blockId?: string | null; inEditor?: boolean } = {}): void {
  const { blockId = 'b1', inEditor = true } = opts
  const root = document.createElement('div')
  if (blockId !== null) root.setAttribute('blockid', blockId)
  root.innerHTML = inEditor
    ? '<div class="editor-wrapper"><textarea></textarea></div>'
    : '<textarea></textarea>'
  document.body.appendChild(root)
  root.querySelector('textarea')!.focus()
  cleanup.push(() => root.remove())
}

describe('editingState', () => {
  describe('host DOM textarea', () => {
    it('detects the focused editor textarea of a matching block', async () => {
      focusTextarea({ blockId: 'b1' })
      await expect(isBlockActivelyEditing('b1', document)).resolves.toBe(true)
      await expect(isAnyBlockActivelyEditing(['x', 'B1'], document)).resolves.toBe(true)
      expect(fake.Editor.checkEditing).not.toHaveBeenCalled()
    })

    it('is not editing when the focused textarea belongs to a different block', async () => {
      focusTextarea({ blockId: 'other' })
      await expect(isBlockActivelyEditing('b1', document)).resolves.toBe(false)
    })

    it('conservatively reports editing when the editor textarea has no [blockid]', async () => {
      focusTextarea({ blockId: null })
      await expect(isBlockActivelyEditing('b1', document)).resolves.toBe(true)
      await expect(isAnyBlockActivelyEditing([], document)).resolves.toBe(true)
    })

    it('ignores textareas outside .editor-wrapper', async () => {
      focusTextarea({ blockId: 'b1', inEditor: false })
      await expect(isBlockActivelyEditing('b1', document)).resolves.toBe(false)
    })

    it('works with a null host document', async () => {
      await expect(isBlockActivelyEditing('b1', null)).resolves.toBe(false)
    })
  })

  describe('logseq.Editor.checkEditing() fallback', () => {
    it('detects the matching editing block uuid', async () => {
      fake.state.editingBlockUuid = 'b1'
      await expect(isBlockActivelyEditing('b1', null)).resolves.toBe(true)
      await expect(isAnyBlockActivelyEditing(['a', 'b1'], document)).resolves.toBe(true)
    })

    it('is not editing for a different uuid', async () => {
      fake.state.editingBlockUuid = 'other'
      await expect(isBlockActivelyEditing('b1', null)).resolves.toBe(false)
    })

    it('is not editing when checkEditing() returns false', async () => {
      await expect(isBlockActivelyEditing('b1', null)).resolves.toBe(false)
    })

    it('is not editing when checkEditing() throws', async () => {
      fake.Editor.checkEditing.mockImplementation(() => {
        throw new Error('unavailable')
      })
      await expect(isBlockActivelyEditing('b1', null)).resolves.toBe(false)
    })

    it('never reports an empty uuid list as editing', async () => {
      fake.state.editingBlockUuid = 'b1'
      await expect(isAnyBlockActivelyEditing([], null)).resolves.toBe(false)
    })
  })
})
