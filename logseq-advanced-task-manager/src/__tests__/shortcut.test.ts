/** Saved keyboard shortcuts: parsing, validation, matching key presses (T-21306). */
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_NEW_TASK_SHORTCUT,
  formatShortcut,
  isReservedShortcut,
  matchesShortcut,
  normalizeNewTaskShortcut,
  parseShortcut,
  shortcutFromEvent,
} from '../model/shortcut'
import { buildMergedSettings } from '../model/workflows'

const press = (key: string, code: string, init: KeyboardEventInit = {}) =>
  new KeyboardEvent('keydown', { key, code, ...init })
const META_SHIFT = { metaKey: true, shiftKey: true }
const CTRL_SHIFT = { ctrlKey: true, shiftKey: true }

describe('parseShortcut', () => {
  it.each([
    ['mod+shift+d', 'mod+shift+d'],
    [' Shift + Cmd + D ', 'mod+shift+d'],
    ['option+control+5', 'ctrl+alt+5'],
  ])('reads %j', (raw, expected) => {
    expect(parseShortcut(raw)).toBe(expected)
  })

  it.each([undefined, null, 5, '', 'd', 'shift+d', 'mod+', 'mod+enter', 'mod+d+e', 'hyper+d'])(
    'refuses %j',
    (raw) => {
      expect(parseShortcut(raw)).toBeNull()
    }
  )
})

describe('the saved setting', () => {
  it('falls back to the default when missing, invalid or reserved', () => {
    for (const raw of [undefined, '', 'nope', 'mod+c', 'ctrl+k', 'mod+ctrl+c', 'mod+shift+z']) {
      expect(normalizeNewTaskShortcut(raw)).toBe(DEFAULT_NEW_TASK_SHORTCUT)
    }
    expect(normalizeNewTaskShortcut('alt+n')).toBe('alt+n')
    expect(isReservedShortcut('mod+shift+c')).toBe(false)
  })

  it('is machine-local: graph state never carries or overrides it', () => {
    const graphState = { newTaskShortcut: 'alt+x' } as Parameters<typeof buildMergedSettings>[1]
    expect(buildMergedSettings({ newTaskShortcut: 'alt+n' }, graphState).newTaskShortcut).toBe('alt+n')
  })
})

describe('key presses', () => {
  it('takes Cmd on macOS and Ctrl elsewhere for mod', () => {
    expect(matchesShortcut(press('D', 'KeyD', META_SHIFT), 'mod+shift+d', true)).toBe(true)
    expect(matchesShortcut(press('D', 'KeyD', CTRL_SHIFT), 'mod+shift+d', true)).toBe(false)
    expect(matchesShortcut(press('D', 'KeyD', CTRL_SHIFT), 'mod+shift+d', false)).toBe(true)
    expect(matchesShortcut(press('D', 'KeyD', CTRL_SHIFT), 'ctrl+shift+d', false)).toBe(true)
    expect(matchesShortcut(press('D', 'KeyD', META_SHIFT), 'mod+shift+d', false)).toBe(false)
  })

  it('needs exactly the modifiers of the shortcut', () => {
    expect(matchesShortcut(press('d', 'KeyD', { metaKey: true }), 'mod+shift+d', true)).toBe(false)
    expect(matchesShortcut(press('D', 'KeyD', { ...META_SHIFT, altKey: true }), 'mod+shift+d', true)).toBe(false)
  })

  it('goes by the physical key where the typed character differs', () => {
    expect(shortcutFromEvent(press('В', 'KeyD', META_SHIFT), true)).toBe('mod+shift+d')
    expect(shortcutFromEvent(press('Dead', 'KeyN', { altKey: true }), true)).toBe('alt+n')
    expect(shortcutFromEvent(press('!', 'Digit1', META_SHIFT), true)).toBe('mod+shift+1')
    // Dvorak: the typed letter counts.
    expect(shortcutFromEvent(press('d', 'KeyH', META_SHIFT), true)).toBe('mod+shift+d')
  })

  it('leaves AltGr to typing', () => {
    const altGr = press('ń', 'KeyN', { ctrlKey: true, altKey: true, modifierAltGraph: true })
    expect(shortcutFromEvent(altGr, false)).toBeNull()
    expect(shortcutFromEvent(press('n', 'KeyN', { ctrlKey: true, altKey: true }), false)).toBe('mod+alt+n')
  })

  it('is no shortcut without a letter or digit, or with Shift only', () => {
    expect(shortcutFromEvent(press('Shift', 'ShiftLeft', META_SHIFT), true)).toBeNull()
    expect(shortcutFromEvent(press('D', 'KeyD', { shiftKey: true }), true)).toBeNull()
  })
})

it('is shown with the platform key names', () => {
  expect(formatShortcut('mod+shift+d', true)).toBe('Cmd+Shift+D')
  expect(formatShortcut('mod+alt+5', false)).toBe('Ctrl+Alt+5')
})
