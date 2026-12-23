/**
 * The Create Task dialog's description: a small bullet outliner that types like Logseq's own block
 * editor, since a plugin can't mount Logseq's editor outside a page. `getBlocks()` returns the
 * nested blocks to create.
 *
 * Every bullet is a borderless `<textarea>` with the `[[` page autocomplete, kept as high as its
 * text by CSS alone (`.latm-desc-text`: a hidden copy of the text sizes the grid cell).
 *
 * Keys (edits in `model/descriptionOutline.ts`): `Enter` new bullet, `Shift+Enter` new line,
 * `Tab` / `Shift+Tab` indent / outdent, `Backspace` / `Delete` at an edge merge bullets, arrows
 * cross bullets, `Cmd/Ctrl+Enter` submits, `Cmd/Ctrl+Z` undoes text and structure alike (each edit
 * re-renders the list, which drops the browser's own history). The first bullet can't be indented,
 * so there `Tab` and `Shift+Tab` move the focus out of the editor as usual. Pasting a Markdown
 * list adds its bullets.
 *
 * DOM hooks: `[data-latm-description-editor]`; each bullet row is `[data-latm-desc-bullet]` with
 * its `data-latm-desc-depth`.
 */
import {
  indentBullet,
  insertOutline,
  mergeBulletUp,
  outdentBullet,
  outlineToBlocks,
  parseOutlineText,
  splitBullet,
  type OutlineBlock,
  type OutlineBullet,
  type OutlineEdit,
} from '../model/descriptionOutline'
import type { UiContext } from './context'
import { PageAutocompleteController } from './pageAutocomplete'
import { optionPickerUndoAction } from './pickers'

const PLACEHOLDER = 'Add description...'
/** Typing pauses longer than this start a new undo step, ms. */
const UNDO_PAUSE_MS = 600

export interface DescriptionEditor {
  el: HTMLElement
  /** The bullets as nested blocks; `[]` while nothing is typed. */
  getBlocks(): OutlineBlock[]
  destroy(): void
}

export function createDescriptionEditor(
  ctx: Pick<UiContext, 'doc' | 'searchPages'>,
  opts: { onSubmit: () => void }
): DescriptionEditor {
  const { doc, searchPages } = ctx
  const el = doc.createElement('div')
  el.className = 'latm-desc-editor forbid-edit'
  el.setAttribute('data-latm-description-editor', '')
  el.setAttribute('role', 'group')
  el.setAttribute('aria-label', 'Description')

  let bullets: OutlineBullet[] = [{ text: '', depth: 0 }]
  let inputs: HTMLTextAreaElement[] = []
  let autocompletes: PageAutocompleteController[] = []

  const undoStack: OutlineEdit[] = []
  const redoStack: OutlineEdit[] = []
  let lastTyping: { index: number; at: number } | null = null
  const snapshot = (index: number): OutlineEdit => ({ bullets, index, caret: inputs[index].selectionStart })

  const focus = (index: number, caret: number) => {
    inputs[index].focus()
    inputs[index].setSelectionRange(caret, caret)
  }
  const show = (edit: OutlineEdit) => {
    bullets = edit.bullets
    lastTyping = null
    render()
    focus(edit.index, edit.caret)
  }
  /** Applies a structural edit made in bullet `index` as one undo step. */
  const apply = (index: number, edit: OutlineEdit | null) => {
    if (!edit) return
    undoStack.push(snapshot(index))
    redoStack.length = 0
    show(edit)
  }
  const travel = (from: OutlineEdit[], to: OutlineEdit[], index: number) => {
    const step = from.pop()
    if (!step) return
    to.push(snapshot(index))
    show(step)
  }

  /**
   * Stores the text typed (or completed) in bullet `index`; a burst of typing is one undo step.
   * `separateStep` (a completion) joins neither the typing before it nor after it.
   */
  const saveText = (index: number, separateStep = false) => {
    const now = Date.now()
    if (separateStep || lastTyping?.index !== index || now - lastTyping.at > UNDO_PAUSE_MS) {
      undoStack.push({ bullets, index, caret: bullets[index].text.length })
    }
    redoStack.length = 0
    lastTyping = separateStep ? null : { index, at: now }
    const text = inputs[index].value
    bullets = bullets.map((b, i) => (i === index ? { ...b, text } : b))
    syncText(index)
  }
  /** Sizes the bullet to its text (see the module comment); only an empty editor has a placeholder. */
  const syncText = (index: number) => {
    inputs[index].parentElement!.dataset.latmDescText = bullets[index].text
    inputs[0].placeholder = bullets.length === 1 ? PLACEHOLDER : ''
  }

  const onKeyDown = (e: KeyboardEvent, index: number) => {
    // Composing (IME): `Enter` and arrows belong to the composition.
    if (e.isComposing) return
    if (autocompletes[index]?.handleKeyDown(e)) return
    const input = inputs[index]
    const { selectionStart: start, selectionEnd: end, value } = input
    const collapsed = start === end
    const plain = !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey
    const handled = () => {
      e.preventDefault()
      e.stopPropagation()
    }

    const history = optionPickerUndoAction(e)
    if (history) {
      handled()
      if (history === 'undo') travel(undoStack, redoStack, index)
      else travel(redoStack, undoStack, index)
      return
    }
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      handled()
      opts.onSubmit()
      return
    }
    if (e.key === 'Enter' && plain) {
      handled()
      apply(index, splitBullet(bullets, index, start, end))
      return
    }
    if (e.key === 'Tab' && index > 0 && !e.altKey && !e.metaKey && !e.ctrlKey) {
      handled()
      const next = e.shiftKey ? outdentBullet(bullets, index) : indentBullet(bullets, index)
      apply(index, next && { bullets: next, index, caret: start })
      return
    }
    if (!plain || !collapsed) return
    const atStart = start === 0
    const atEnd = start === value.length
    const hasNext = index < bullets.length - 1
    if (e.key === 'Backspace' && atStart && index > 0) {
      handled()
      apply(index, mergeBulletUp(bullets, index))
    } else if (e.key === 'Delete' && atEnd && hasNext) {
      handled()
      apply(index, mergeBulletUp(bullets, index + 1))
    } else if (e.key === 'ArrowLeft' && atStart && index > 0) {
      handled()
      focus(index - 1, bullets[index - 1].text.length)
    } else if (e.key === 'ArrowRight' && atEnd && hasNext) {
      handled()
      focus(index + 1, 0)
    } else if (e.key === 'ArrowUp' && index > 0 && (atStart || (!value.slice(0, start).includes('\n') && !isWrapped(input)))) {
      handled()
      const above = bullets[index - 1].text
      const lastLine = above.lastIndexOf('\n') + 1
      focus(index - 1, Math.min(lastLine + start, above.length))
    } else if (e.key === 'ArrowDown' && hasNext && (atEnd || (!value.slice(start).includes('\n') && !isWrapped(input)))) {
      handled()
      const column = start - (value.slice(0, start).lastIndexOf('\n') + 1)
      const firstLine = bullets[index + 1].text.split('\n', 1)[0]
      focus(index + 1, Math.min(column, firstLine.length))
    }
  }

  const onPaste = (e: ClipboardEvent, index: number) => {
    e.stopPropagation()
    const pasted = parseOutlineText(e.clipboardData?.getData('text/plain') ?? '')
    if (!pasted) return
    e.preventDefault()
    const { selectionStart, selectionEnd } = inputs[index]
    apply(index, insertOutline(bullets, index, selectionStart, selectionEnd, pasted))
  }

  const destroyAutocompletes = () => {
    for (const ac of autocompletes) ac.destroy()
    autocompletes = []
  }

  const createRow = (bullet: OutlineBullet, index: number): HTMLElement => {
    const row = doc.createElement('div')
    row.className = 'latm-desc-bullet'
    row.setAttribute('data-latm-desc-bullet', '')
    row.dataset.latmDescDepth = String(bullet.depth)
    row.style.setProperty('--latm-desc-depth', String(bullet.depth))
    const dot = doc.createElement('span')
    dot.className = 'latm-desc-dot'
    dot.setAttribute('aria-hidden', 'true')
    const cell = doc.createElement('div')
    cell.className = 'latm-desc-text'
    const input = doc.createElement('textarea')
    input.rows = 1
    input.className = 'latm-desc-input forbid-edit'
    input.value = bullet.text
    input.setAttribute('aria-label', `Description, level ${bullet.depth + 1}`)
    input.addEventListener('input', () => saveText(index))
    input.addEventListener('keydown', (e) => onKeyDown(e, index))
    input.addEventListener('paste', (e) => onPaste(e, index))
    cell.appendChild(input)
    row.append(dot, cell)
    inputs.push(input)
    if (searchPages) {
      autocompletes.push(
        new PageAutocompleteController({ doc, input, searchPages, onApplied: () => saveText(index, true) })
      )
    }
    return row
  }

  const render = () => {
    destroyAutocompletes()
    inputs = []
    el.replaceChildren(...bullets.map(createRow))
    bullets.forEach((_, index) => syncText(index))
  }

  // A click beside the text (a bullet's dot, the blank area below) continues that bullet / the last one.
  el.addEventListener('mousedown', (e) => {
    const target = e.target as Element
    if (target.closest('.latm-desc-input')) return
    e.preventDefault()
    const row = target.closest('[data-latm-desc-bullet]')
    const index = row ? Array.from(el.children).indexOf(row) : bullets.length - 1
    focus(index, bullets[index].text.length)
  })

  render()
  return { el, getBlocks: () => outlineToBlocks(bullets), destroy: destroyAutocompletes }
}

/** Whether a line of `input` is wrapped: the arrows then move within the bullet first. */
function isWrapped(input: HTMLTextAreaElement): boolean {
  const lineHeight = parseFloat(input.ownerDocument.defaultView?.getComputedStyle(input).lineHeight ?? '')
  if (!lineHeight) return false
  return Math.round(input.clientHeight / lineHeight) > input.value.split('\n').length
}
