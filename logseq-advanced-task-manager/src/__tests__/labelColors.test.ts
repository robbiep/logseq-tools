import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TaskManagerStore } from '../data/store'
import { parseGraphStateComment } from '../model/graphState'
import {
  diffLabelColorOverrides,
  findLabelColorKey,
  getDefaultLabelColor,
  getLabelColor,
  hasLabelColorOverride,
  listColorableLabels,
  normalizeHexColor,
  setLabelColorOverride,
  STATUS_COLOR_PALETTE,
} from '../model/workflows'
import { labelColorSaver, saveLabelColor } from '../ui/labelColorPalette'
import { closeActivePicker, hasActivePicker, openLabelsPicker } from '../ui/pickers'
import { closeActiveSettingsDrawer, openSettingsDrawer } from '../ui/settingsDrawer'
import { createMockStore, createMockUiContext, createTaskRecord } from './helpers/factories'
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

  it('lists known labels plus overridden ones, de-duplicated ignoring case and sorted', () => {
    expect(listColorableLabels(['ux', 'Bug', 'bug'], { BUG: '#000000', archived: '#111111' })).toEqual(
      ['archived', 'Bug', 'ux']
    )
  })

  it('diffs draft overrides against the initial map', () => {
    const initial = { bug: '#111111', ux: '#222222', keep: '#333333' }
    const draft = { BUG: '#111111', keep: '#444444', fresh: '#555555' }
    expect(diffLabelColorOverrides(initial, draft)).toEqual([
      { label: 'keep', color: '#444444' },
      { label: 'fresh', color: '#555555' },
      { label: 'ux', color: null },
    ])
  })
})

describe('labels picker color control (F1.3)', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })
  afterEach(() => {
    closeActivePicker()
    document.body.innerHTML = ''
  })

  const colorBtn = (label: string) =>
    document.querySelector<HTMLButtonElement>(`[data-latm-label-color-btn="${label}"]`)!
  const palette = () => document.querySelector<HTMLElement>('[data-latm-label-color-palette]')

  it('has no color control without onLabelColorChange (dot stays inside the row)', () => {
    openLabelsPicker(document, ANCHOR, {
      selectedLabels: [],
      availableLabels: ['Bug'],
      labelColors: {},
      onChange: vi.fn(),
    })
    expect(document.querySelector('[data-latm-label-color-btn]')).toBeNull()
    expect(document.querySelector('.latm-popover-item .latm-label-dot')).not.toBeNull()
  })

  it('picks a swatch without closing the picker or toggling the label, then resets', () => {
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
    const reset = palette()!.querySelector<HTMLButtonElement>('[data-latm-label-color-reset]')!
    expect(reset.disabled).toBe(true)

    const swatch = STATUS_COLOR_PALETTE[2]
    palette()!.querySelector<HTMLButtonElement>(`[data-swatch-color="${swatch}"]`)!.click()

    expect(onLabelColorChange).toHaveBeenLastCalledWith('Bug', swatch)
    expect(onChange).not.toHaveBeenCalled()
    expect(hasActivePicker()).toBe(true)
    // The picker recolors its own dot at once and keeps the palette open on the active swatch.
    expect(colorBtn('Bug').querySelector<HTMLElement>('.latm-label-dot')!.style.backgroundColor).toBe(
      toCssColor(swatch)
    )
    expect(
      palette()!.querySelector(`[data-swatch-color="${swatch}"]`)!.classList.contains(
        'latm-color-swatch-active'
      )
    ).toBe(true)

    palette()!.querySelector<HTMLButtonElement>('[data-latm-label-color-reset]')!.click()
    expect(onLabelColorChange).toHaveBeenLastCalledWith('Bug', null)
    expect(colorBtn('Bug').querySelector<HTMLElement>('.latm-label-dot')!.style.backgroundColor).toBe(
      toCssColor(getDefaultLabelColor('Bug'))
    )

    // The label toggle still works next to the color button.
    document.querySelector<HTMLButtonElement>('.latm-label-picker-row .latm-popover-item')!.click()
    expect(onChange).toHaveBeenCalledWith(['Bug'])
  })

  it('applies a custom color on change and collapses the palette from the dot button', () => {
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
    expect(palette()!.querySelector<HTMLButtonElement>('[data-latm-label-color-reset]')!.disabled).toBe(
      false
    )
    custom.value = '#12ab34'
    custom.dispatchEvent(new Event('change'))
    expect(onLabelColorChange).toHaveBeenLastCalledWith('UI', '#12ab34')

    colorBtn('UI').click()
    expect(palette()).toBeNull()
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

describe('Settings drawer Label Colors section (F1.3)', () => {
  afterEach(() => {
    closeActiveSettingsDrawer()
    document.body.innerHTML = ''
  })

  const setup = (labelColors: Record<string, string> = {}) => {
    const store = createMockStore({
      settings: { labelColors },
      tasks: [createTaskRecord({ labels: ['Bug', 'UX'] })],
    })
    const ctx = createMockUiContext({
      store,
      saveGraphState: (patch) => store.updateGraphState(patch, { persist: false }),
    })
    openSettingsDrawer(ctx)
    const drawer = document.querySelector('[data-latm-mount="settings-drawer"]')!
    const section = () => drawer.querySelector('[data-latm-settings-section="label-colors"]')!
    const row = (label: string) =>
      section().querySelector<HTMLButtonElement>(`[data-latm-label-color-row="${label}"]`)!
    const save = () =>
      drawer.querySelector<HTMLButtonElement>('[data-latm-save-settings="true"]')!.click()
    return { store, drawer, section, row, save }
  }

  it('lists every known label and configured override', () => {
    const { section } = setup({ archived: '#111111' })
    const names = Array.from(section().querySelectorAll('[data-latm-label-color-row]')).map((el) =>
      el.getAttribute('data-latm-label-color-row')
    )
    expect(names).toEqual(['archived', 'Bug', 'UX'])
    expect(section().querySelectorAll('.latm-label-colors-badge')).toHaveLength(1)
  })

  it('edits a draft color and persists it on Save', () => {
    const { store, section, row, save } = setup()
    row('Bug').click()
    const swatch = STATUS_COLOR_PALETTE[5]
    section().querySelector<HTMLButtonElement>(`[data-swatch-color="${swatch}"]`)!.click()

    // Draft only until Save; the row shows the picked color and a Custom badge.
    expect(store.settings.labelColors).toEqual({})
    expect(row('Bug').querySelector<HTMLElement>('.latm-label-dot')!.style.backgroundColor).toBe(
      toCssColor(swatch)
    )
    expect(row('Bug').querySelector('.latm-label-colors-badge')).not.toBeNull()

    save()
    expect(store.settings.labelColors).toEqual({ Bug: swatch })
  })

  it('resets an override on Save and keeps overrides changed elsewhere meanwhile', () => {
    const { store, section, row, save } = setup({ Bug: '#111111' })
    row('Bug').click()
    section().querySelector<HTMLButtonElement>('[data-latm-label-color-reset]')!.click()
    expect(row('Bug').querySelector('.latm-label-colors-badge')).toBeNull()

    // E.g. the labels picker colored UX while the drawer was open.
    store.updateGraphState({ labelColors: { Bug: '#111111', UX: '#222222' } }, { persist: false })
    save()
    expect(store.settings.labelColors).toEqual({ UX: '#222222' })
  })

  it('Reset Defaults clears all label overrides in the draft', () => {
    const { store, drawer, save } = setup({ Bug: '#111111', UX: '#222222' })
    const resetDefaults = Array.from(drawer.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent === 'Reset Defaults'
    )!
    resetDefaults.click()
    save()
    expect(store.settings.labelColors).toEqual({})
  })
})
