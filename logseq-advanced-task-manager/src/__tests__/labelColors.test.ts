import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TaskManagerStore } from '../data/store'
import { setCustomPropertyOptionColor } from '../model/customProperties'
import { parseGraphStateComment } from '../model/graphState'
import type { CustomPropertyDef } from '../model/types'
import {
  findLabelColorKey,
  getDefaultLabelColor,
  getLabelColor,
  hasLabelColorOverride,
  normalizeHexColor,
  setLabelColorOverride,
  STATUS_COLOR_PALETTE,
} from '../model/workflows'
import { labelColorSaver, saveLabelColor } from '../ui/labelColorPalette'
import { closeActivePicker, hasActivePicker, openLabelsPicker } from '../ui/pickers'
import { createMockStore, createMockUiContext } from './helpers/factories'
import { createFakeLogseq, installFakeLogseq } from './helpers/logseqFake'

const ANCHOR = { top: 0, left: 0, bottom: 10, right: 10, width: 10, height: 10 }

/** jsdom serializes inline colors as `rgb(...)`; compare through the same conversion. */
const toCssColor = (hex: string) => {
  const el = document.createElement('span')
  el.style.backgroundColor = hex
  return el.style.backgroundColor
}

describe('label color model (F1.3)', () => {
  it('normalizes hex colors and rejects anything else', () => {
    expect(normalizeHexColor('#ABCDEF')).toBe('#abcdef')
    expect(normalizeHexColor('abc')).toBe('#aabbcc')
    expect(normalizeHexColor(' #0f0 ')).toBe('#00ff00')
    expect(normalizeHexColor('red')).toBeNull()
    expect(normalizeHexColor('#12345')).toBeNull()
    expect(normalizeHexColor('')).toBeNull()
  })

  it('looks overrides up ignoring case, exact spelling first, own keys only', () => {
    const map = { Urgent: '#111111', bug: '#222222' }
    expect(findLabelColorKey('Urgent', map)).toBe('Urgent')
    expect(findLabelColorKey('urgent', map)).toBe('Urgent')
    expect(findLabelColorKey('BUG', map)).toBe('bug')
    expect(findLabelColorKey('constructor', map)).toBeNull()
    expect(getLabelColor('URGENT', map)).toBe('#111111')
    expect(getLabelColor('constructor', {})).toBe(getDefaultLabelColor('constructor'))
    expect(hasLabelColorOverride('ui', map)).toBe(false)
    expect(getLabelColor('ui', map)).toBe(getDefaultLabelColor('UI'))
  })

  it('sets an override under the given spelling, replacing case variants', () => {
    const map = { urgent: '#111111', bug: '#222222' }
    const next = setLabelColorOverride(map, 'Urgent', '#EF4444')
    expect(next).toEqual({ Urgent: '#ef4444', bug: '#222222' })
    expect(map).toEqual({ urgent: '#111111', bug: '#222222' }) // never mutated
    expect(getLabelColor('urgent', next)).toBe('#ef4444')
  })

  it('resets an override back to the deterministic default', () => {
    const map = { Urgent: '#111111', urgent: '#333333', bug: '#222222' }
    const next = setLabelColorOverride(map, 'urgent', null)
    expect(next).toEqual({ bug: '#222222' })
    expect(getLabelColor('Urgent', next)).toBe(getDefaultLabelColor('Urgent'))
  })

  it('returns the same map when nothing changes', () => {
    const map = { bug: '#222222' }
    expect(setLabelColorOverride(map, 'bug', '#222222')).toBe(map)
    expect(setLabelColorOverride(map, 'ui', null)).toBe(map)
    expect(setLabelColorOverride(map, '  ', '#000000')).toBe(map)
    expect(setLabelColorOverride(map, 'ui', 'not-a-color')).toBe(map)
  })
})

describe('select option colors (F1.3)', () => {
  const defs: CustomPropertyDef[] = [
    { key: 'phase', label: 'Phase', type: 'select', appliesTo: 'both', options: [{ value: 'Alpha' }] },
    { key: 'note', label: 'Note', type: 'text', appliesTo: 'both' },
  ]

  it('sets an option color by value ignoring case, without mutating', () => {
    const next = setCustomPropertyOptionColor(defs, 'phase', 'alpha', '#ABC')
    expect(next[0].options).toEqual([{ value: 'Alpha', color: '#aabbcc' }])
    expect(defs[0].options).toEqual([{ value: 'Alpha' }])
    expect(next[1]).toBe(defs[1])
  })

  it('returns the same list for unknown properties/options, invalid or unchanged colors', () => {
    expect(setCustomPropertyOptionColor(defs, 'phase', 'Gamma', '#000000')).toBe(defs)
    expect(setCustomPropertyOptionColor(defs, 'nope', 'Alpha', '#000000')).toBe(defs)
    expect(setCustomPropertyOptionColor(defs, 'phase', 'Alpha', 'red')).toBe(defs)
    const once = setCustomPropertyOptionColor(defs, 'phase', 'Alpha', '#000000')
    expect(setCustomPropertyOptionColor(once, 'phase', 'Alpha', '#000')).toBe(once)
  })
})

describe('labels picker color control (F1.3, edit menu U-29)', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })
  afterEach(() => {
    closeActivePicker()
    document.body.innerHTML = ''
  })

  const colorBtn = (label: string) =>
    document.querySelector<HTMLButtonElement>(`[data-latm-option-edit="${label}"]`)!
  const chip = (label: string) =>
    document.querySelector<HTMLElement>(`[title="${label}"] .latm-option-chip`)!
  const palette = () => document.querySelector<HTMLElement>('[data-latm-label-color-palette]')

  it('has no edit button without onLabelColorChange or edit (the label is a colored chip)', () => {
    openLabelsPicker(document, ANCHOR, {
      selectedLabels: [],
      availableLabels: ['Bug'],
      labelColors: {},
      onChange: vi.fn(),
    })
    expect(document.querySelector('[data-latm-option-edit]')).toBeNull()
    expect(chip('Bug').classList.contains('latm-label-chip')).toBe(true)
    expect(chip('Bug').style.color).toBe(toCssColor(getDefaultLabelColor('Bug')))
  })

  it('picks a swatch without closing the picker or toggling the label', () => {
    const onChange = vi.fn()
    const onLabelColorChange = vi.fn()
    openLabelsPicker(document, ANCHOR, {
      selectedLabels: [],
      availableLabels: ['Bug', 'UI'],
      labelColors: {},
      onChange,
      onLabelColorChange,
    })

    expect(palette()).toBeNull()
    colorBtn('Bug').click()
    expect(palette()?.getAttribute('data-latm-label-color-palette')).toBe('Bug')

    const swatch = STATUS_COLOR_PALETTE[2]
    palette()!.querySelector<HTMLButtonElement>(`[data-swatch-color="${swatch}"]`)!.click()

    expect(onLabelColorChange).toHaveBeenLastCalledWith('Bug', swatch)
    expect(onChange).not.toHaveBeenCalled()
    expect(hasActivePicker()).toBe(true)
    // The picker recolors its own chip at once and keeps the palette open on the active swatch.
    expect(chip('Bug').style.color).toBe(toCssColor(swatch))
    expect(
      palette()!.querySelector(`[data-swatch-color="${swatch}"]`)!.classList.contains(
        'latm-color-swatch-active'
      )
    ).toBe(true)

    // The label toggle still works next to the edit button.
    document.querySelector<HTMLButtonElement>('.latm-option-row .latm-popover-item')!.click()
    expect(onChange).toHaveBeenCalledWith(['Bug'])
  })

  it('applies a custom color on change and closes the menu from its edit button', () => {
    const onLabelColorChange = vi.fn()
    openLabelsPicker(document, ANCHOR, {
      selectedLabels: ['UI'],
      availableLabels: [],
      labelColors: { ui: '#111111' },
      onChange: vi.fn(),
      onLabelColorChange,
    })
    colorBtn('UI').click()
    const custom = palette()!.querySelector<HTMLInputElement>('input[type="color"]')!
    expect(custom.value).toBe('#111111')
    custom.value = '#12ab34'
    custom.dispatchEvent(new Event('change'))
    expect(onLabelColorChange).toHaveBeenLastCalledWith('UI', '#12ab34')

    colorBtn('UI').click()
    expect(palette()).toBeNull()
  })

  it('applies a typed hex value on Enter and flags invalid input', () => {
    const onLabelColorChange = vi.fn()
    openLabelsPicker(document, ANCHOR, {
      selectedLabels: [],
      availableLabels: ['Bug'],
      labelColors: {},
      onChange: vi.fn(),
      onLabelColorChange,
    })
    colorBtn('Bug').click()
    const hex = palette()!.querySelector<HTMLInputElement>('.latm-label-color-hex')!
    expect(hex.value).toBe(getDefaultLabelColor('Bug').toUpperCase())

    hex.value = 'nope'
    hex.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
    expect(hex.classList.contains('latm-input-error')).toBe(true)
    expect(onLabelColorChange).not.toHaveBeenCalled()

    hex.value = '#81FDCE'
    hex.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
    expect(onLabelColorChange).toHaveBeenLastCalledWith('Bug', '#81fdce')
  })
})

describe('saving label colors (F1.3)', () => {
  let restore: (() => void) | null = null
  afterEach(() => {
    restore?.()
    restore = null
    closeActivePicker()
    document.body.innerHTML = ''
  })

  it('updates the store (notifying views) and resets back to the default', () => {
    const store = createMockStore({ settings: { labelColors: { ops: '#000000' } } })
    const listener = vi.fn()
    store.subscribe(listener)
    const ctx = createMockUiContext({ store })

    saveLabelColor(ctx, 'Bug', '#EF4444')
    expect(store.settings.labelColors).toEqual({ ops: '#000000', Bug: '#ef4444' })
    expect(getLabelColor('bug', store.settings.labelColors)).toBe('#ef4444')
    expect(listener).toHaveBeenCalledTimes(1)

    labelColorSaver(ctx)('bug', null)
    expect(store.settings.labelColors).toEqual({ ops: '#000000' })
    expect(listener).toHaveBeenCalledTimes(2)

    // No-op changes write nothing.
    vi.mocked(store.updateGraphState).mockClear()
    saveLabelColor(ctx, 'bug', null)
    expect(store.updateGraphState).not.toHaveBeenCalled()
  })

  it('prefers ctx.saveGraphState when the host wires it', () => {
    const store = createMockStore()
    const saveGraphState = vi.fn()
    saveLabelColor(createMockUiContext({ store, saveGraphState }), 'ux', '#22c55e')
    expect(saveGraphState).toHaveBeenCalledWith({ labelColors: { ux: '#22c55e' } })
  })

  it('persists the override in [[Tasks]] latm-state and removes it on reset', async () => {
    const fake = createFakeLogseq({ pages: [{ name: 'Tasks', blocks: ['Intro'] }] })
    restore = installFakeLogseq(fake)
    const store = new TaskManagerStore()
    await store.hydrate()
    const flush = () => new Promise((r) => setTimeout(r, 10))
    const diskLabelColors = () => {
      const content = fake.inspect.contents('Tasks').join('\n')
      return parseGraphStateComment(content).parsed?.labelColors
    }

    saveLabelColor({ store }, 'Bug', '#ef4444')
    await flush()
    expect(diskLabelColors()).toEqual({ Bug: '#ef4444' })

    saveLabelColor({ store }, 'bug', null)
    await flush()
    expect(diskLabelColors()).toEqual({})
  })
})

