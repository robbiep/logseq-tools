/**
 * Keyboard shortcuts as saved in the machine-local settings (T-21306): `+`-separated modifiers and
 * one letter or digit, e.g. `mod+shift+d`. `mod` is `Cmd` on macOS and `Ctrl` elsewhere; `ctrl` is
 * the Control key, so off macOS it means the same as `mod`.
 */

export const DEFAULT_NEW_TASK_SHORTCUT = 'mod+shift+d'

const MODIFIERS = ['mod', 'ctrl', 'alt', 'shift'] as const
type Modifier = (typeof MODIFIERS)[number]

/** Other names people type in Logseq's plugin settings. */
const MODIFIER_ALIASES: Readonly<Record<string, Modifier>> = {
  cmd: 'mod',
  command: 'mod',
  meta: 'mod',
  control: 'ctrl',
  option: 'alt',
  opt: 'alt',
}

/** Keys that with only `mod` and / or `ctrl` edit text everywhere or already open a search. */
const RESERVED_KEYS = new Set(['a', 'c', 'f', 'k', 'v', 'x', 'y', 'z'])

function build(modifiers: ReadonlySet<Modifier>, key: string): string {
  return [...MODIFIERS.filter((m) => modifiers.has(m)), key].join('+')
}

/** The canonical form of `raw`, or `null` unless it is a letter or digit with more than `Shift`. */
export function parseShortcut(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const parts = raw.split('+').map((part) => part.trim().toLowerCase())
  const key = parts.pop() ?? ''
  if (!/^[a-z0-9]$/.test(key)) return null
  const modifiers = new Set<Modifier>()
  for (const part of parts) {
    const modifier = MODIFIER_ALIASES[part] ?? MODIFIERS.find((m) => m === part)
    if (!modifier) return null
    modifiers.add(modifier)
  }
  // Without one of these it would fire while typing.
  if (!modifiers.has('mod') && !modifiers.has('ctrl') && !modifiers.has('alt')) return null
  return build(modifiers, key)
}

/** Whether a parsed shortcut would take over copy, paste, undo, select all or a search. */
export function isReservedShortcut(shortcut: string): boolean {
  const modifiers = shortcut.split('+')
  const key = modifiers.pop() ?? ''
  if (modifiers.includes('alt')) return false
  // `mod+ctrl` counts as either one: off macOS both are the same key.
  return modifiers.includes('shift') ? key === 'z' : RESERVED_KEYS.has(key)
}

/** The saved setting in canonical form; the default when it is missing or unusable. */
export function normalizeNewTaskShortcut(raw: unknown): string {
  const parsed = parseShortcut(raw)
  return parsed && !isReservedShortcut(parsed) ? parsed : DEFAULT_NEW_TASK_SHORTCUT
}

type KeyPress = Pick<
  KeyboardEvent,
  'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'getModifierState'
>

function pressedKey(e: KeyPress): string | null {
  // By position: `Shift` changes what a digit key types.
  const digit = /^Digit([0-9])$/.exec(e.code)
  if (digit) return digit[1]
  // Non-Latin layouts, and Option on macOS, report another character than the key's letter.
  const letter = /^Key([A-Z])$/.exec(e.code)
  if (letter && (e.altKey || e.key > '\x7f')) return letter[1].toLowerCase()
  return /^[a-z]$/i.test(e.key) ? e.key.toLowerCase() : null
}

/** The shortcut being pressed, or `null` when the press can't be one (see `parseShortcut`). */
export function shortcutFromEvent(e: KeyPress, isMac: boolean): string | null {
  const key = pressedKey(e)
  // The Windows / Super key belongs to the system.
  if (!key || (!isMac && e.metaKey)) return null
  // `AltGr` types characters, and Windows may report it as `Ctrl+Alt`.
  if (!isMac && e.getModifierState('AltGraph')) return null
  const modifiers = new Set<Modifier>()
  if (isMac ? e.metaKey : e.ctrlKey) modifiers.add('mod')
  if (isMac && e.ctrlKey) modifiers.add('ctrl')
  if (e.altKey) modifiers.add('alt')
  if (e.shiftKey) modifiers.add('shift')
  return parseShortcut(build(modifiers, key))
}

/** Whether `e` presses the parsed `shortcut`, with exactly its modifiers. */
export function matchesShortcut(e: KeyPress, shortcut: string, isMac: boolean): boolean {
  const wanted = isMac ? shortcut : parseShortcut(shortcut.replace(/\bctrl\b/, 'mod'))
  return wanted !== null && shortcutFromEvent(e, isMac) === wanted
}

/** How a parsed shortcut is shown to the user, e.g. `Cmd+Shift+D`. */
export function formatShortcut(shortcut: string, isMac: boolean): string {
  const names: Record<string, string> = {
    mod: isMac ? 'Cmd' : 'Ctrl',
    ctrl: 'Ctrl',
    alt: isMac ? 'Option' : 'Alt',
    shift: 'Shift',
  }
  const shown = shortcut.split('+').map((part) => names[part] ?? part.toUpperCase())
  return [...new Set(shown)].join('+')
}
