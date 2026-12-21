// @vitest-environment jsdom
/**
 * RED-8: responsive single-row fit of the Properties table's Labels, select, multi-select and
 * Page link rows (`ui/propsRowFit.ts`): the 10-character truncation threshold, `+M` overflow,
 * the first-item floor, re-fitting on resize, and observer cleanup.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CustomPropertyDef, TaskRecord } from '../model/types'
import type { UiContext } from '../ui/context'
import { renderEntityPropertiesTable } from '../ui/entityPropertiesTable'
import { renderEntityRail } from '../ui/entityRail'
import { closeAllPopovers } from '../ui/popoverManager'
import {
  destroyPropsTableFitsIn,
  PROPS_FIT_MIN_CHARS,
  PROPS_FIT_SHRINK_CLASS,
  planPropsRowFit,
  type PropsRowLayout,
} from '../ui/propsRowFit'
import { createMockStore, createMockUiContext, createTaskRecord } from './helpers/factories'
import { BUTTON_CHROME, CH, GAP, setWidth, shownBadge, shownItems, SLACK } from './helpers/propsFit'
import { FakeResizeObserver } from './helpers/resizeObserver'

describe('planPropsRowFit (RED-8)', () => {
  /** 1px per character, 1px gap, no chrome: widths read as character counts. */
  const measure = (t: string) => Array.from(t).length
  const layout = (available: number): PropsRowLayout => ({ available: available + SLACK, gap: 1, itemChrome: 0, badgeChrome: 0 })
  const plan = (texts: string[], available: number) => planPropsRowFit(texts, measure, layout(available))

  it('uses a 10-character minimum for a cut-short item', () => {
    expect(PROPS_FIT_MIN_CHARS).toBe(10)
  })

  it('shows every item whole when they fit, with no count cap', () => {
    const texts = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight']
    expect(plan(texts, 200)).toEqual({ shown: 8, truncated: false })
  })

  it('cuts the next item with … when at least 10 characters (plus …) fit beside the +M badge', () => {
    // `Alpha` (5) + gap + `Second long…` (10 + 1) + gap + `+1` (2) = 20.
    const texts = ['Alpha', 'Second long item', 'Gamma']
    expect(plan(texts, 20)).toEqual({ shown: 2, truncated: true })
    // One pixel less leaves 9 characters: hidden in `+2` instead.
    expect(plan(texts, 19)).toEqual({ shown: 1, truncated: false })
  })

  it('hides an item of 10 characters or fewer that does not fit whole', () => {
    // Room for 9 of `Tenchars10`'s 10 characters: never shown cut short.
    const texts = ['Alpha', 'Tenchars10', 'xyz']
    expect(plan(texts, 5 + 1 + 9 + 1 + 2)).toEqual({ shown: 1, truncated: false })
    expect(plan(texts, 5 + 1 + 10 + 1 + 2)).toEqual({ shown: 2, truncated: false })
  })

  it('reserves room for +M only while items would be hidden after the one placed', () => {
    // The last item fits whole once no badge follows it.
    expect(plan(['aaaa', 'bbbb'], 9)).toEqual({ shown: 2, truncated: false })
    expect(plan(['aaaa', 'bbbb', 'cccc'], 9)).toEqual({ shown: 1, truncated: false })
  })

  it('always shows the first item, cut short, when even 10 characters do not fit', () => {
    expect(plan(['A very long first label', 'b', 'c'], 5)).toEqual({ shown: 1, truncated: true })
    expect(plan(['Short', 'b'], 2)).toEqual({ shown: 1, truncated: true })
  })

  it('shows a single item whole up to the edge and cuts it only past it', () => {
    expect(plan(['Only one value'], 14)).toEqual({ shown: 1, truncated: false })
    expect(plan(['Only one value'], 13)).toEqual({ shown: 1, truncated: true })
  })
})

const DEFS: CustomPropertyDef[] = [
  { key: 'area', label: 'Area', type: 'select', appliesTo: 'both' },
  { key: 'browsers', label: 'Browsers', type: 'multi-select', appliesTo: 'both' },
  { key: 'owners', label: 'Owners', type: 'page-link', appliesTo: 'both', multiple: true },
  { key: 'notes', label: 'Notes', type: 'text', appliesTo: 'both' },
]

describe('Properties table row fit (RED-8)', () => {
  let ctx: UiContext
  let task: TaskRecord
  let container: HTMLElement

  beforeEach(() => {
    FakeResizeObserver.all = []
    vi.stubGlobal('ResizeObserver', FakeResizeObserver)
    task = createTaskRecord({
      numericId: 1,
      title: 'Alpha',
      status: 'TODO',
      labels: ['Frontend', 'Needs design review', 'QA'],
      customProperties: {
        area: 'A very long select option value',
        browsers: 'Electron, macOS, Linux, Windows, Mobile',
        owners: '[[Ada Lovelace]], [[Tasks/(T-3) Ship it]], [[Grace Hopper]]',
      },
    })
    ctx = createMockUiContext({ store: createMockStore({ tasks: [task], settings: { customProperties: DEFS } }) })
    container = document.createElement('div')
    document.body.appendChild(container)
  })

  afterEach(() => {
    closeAllPopovers()
    document.body.innerHTML = ''
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  const render = () => {
    const table = renderEntityPropertiesTable(ctx, task)
    container.replaceChildren(table)
    return table
  }
  const cell = (table: HTMLElement, key: string) =>
    table.querySelector<HTMLElement>(`[data-latm-prop-row="${key}"] .latm-props-value`)!
  const observerOf = (table: HTMLElement) => FakeResizeObserver.all.find((o) => o.targets.some((t) => table.contains(t)))!
  /**
   * Lays a row's value cell out with `width` px of content room and lets the table's observer
   * fire (the Labels cell is a `<button>`: its jsdom padding and border are added).
   */
  const layOut = (table: HTMLElement, key: string, width: number) => {
    setWidth(cell(table, key), width + (key === 'labels' ? BUTTON_CHROME : 0))
    observerOf(table).fire()
  }

  // Labels: `Frontend` (8), `Needs design review` (19), `QA` (2), at CH px a character.
  const FRONTEND = 8 * CH
  const badge = (m: number) => GAP + `+${m}`.length * CH
  const MIN_CUT = (PROPS_FIT_MIN_CHARS + 1) * CH

  it('shows every item on one line and no badge before the first fit', () => {
    const table = render()
    const labels = cell(table, 'labels')
    expect(labels.getAttribute('data-latm-props-fit')).toBe('labels')
    expect(shownItems(labels)).toEqual(['Frontend', 'Needs design review', 'QA'])
    expect(shownBadge(labels)).toBeNull()
    expect(labels.textContent).toBe('FrontendNeeds design reviewQA')
  })

  it('shows whole labels up to the edge, cuts the next with … at 10+ characters, else counts it in +M', () => {
    const table = render()
    const labels = cell(table, 'labels')

    // Everything fits.
    layOut(table, 'labels', Math.ceil(FRONTEND + GAP + 19 * CH + GAP + 2 * CH + SLACK))
    expect(shownItems(labels)).toEqual(['Frontend', 'Needs design review', 'QA'])
    expect(shownBadge(labels)).toBeNull()

    // `Needs design review` cut short (11 characters' room beside `+1`): `QA` in the badge.
    layOut(table, 'labels', Math.ceil(FRONTEND + GAP + MIN_CUT + badge(1) + SLACK))
    expect(shownItems(labels)).toEqual(['Frontend', 'Needs design review'])
    const cut = labels.querySelector('[data-latm-label-pill="Needs design review"]')!
    expect(cut.classList.contains(PROPS_FIT_SHRINK_CLASS)).toBe(true)
    expect(cut.getAttribute('title')).toBe('Needs design review')
    let more = shownBadge(labels)!
    expect(more.textContent).toBe('+1')
    expect(more.title).toBe('QA')
    expect(more.getAttribute('aria-label')).toBe('1 more labels: QA')

    // Fewer than 10 characters left: hidden in `+2` instead.
    layOut(table, 'labels', Math.floor(FRONTEND + GAP + MIN_CUT + badge(2)))
    expect(shownItems(labels)).toEqual(['Frontend'])
    more = shownBadge(labels)!
    expect(more.textContent).toBe('+2')
    expect(more.title).toBe('Needs design review, QA')
    expect(more.getAttribute('data-latm-labels-more')).toBe('2')
  })

  it('keeps the first item, cut short, when the row cannot fit 10 characters of it', () => {
    const table = render()
    const labels = cell(table, 'labels')
    layOut(table, 'labels', 40)
    expect(shownItems(labels)).toEqual(['Frontend'])
    expect(labels.querySelector('[data-latm-label-pill="Frontend"]')!.classList.contains(PROPS_FIT_SHRINK_CLASS)).toBe(true)
    expect(shownBadge(labels)!.textContent).toBe('+2')
  })

  it('re-fits when the table width changes', () => {
    const table = render()
    const labels = cell(table, 'labels')
    layOut(table, 'labels', 40)
    expect(shownItems(labels)).toHaveLength(1)
    layOut(table, 'labels', 1000)
    expect(shownItems(labels)).toHaveLength(3)
    expect(shownBadge(labels)).toBeNull()
    // The last shown item is the one CSS may cut.
    expect(labels.querySelector(`.${PROPS_FIT_SHRINK_CLASS}`)!.textContent).toBe('QA')
    layOut(table, 'labels', 40)
    expect(shownItems(labels)).toHaveLength(1)
  })

  it('fits select, multi-select and page-link rows with no fixed caps', () => {
    const table = render()
    // A single select chip fills the row; past its edge it is cut, never hidden.
    layOut(table, 'cprop:area', 1000)
    expect(shownItems(cell(table, 'cprop:area'))).toEqual(['A very long select option value'])
    layOut(table, 'cprop:area', 60)
    const area = cell(table, 'cprop:area')
    expect(shownItems(area)).toEqual(['A very long select option value'])
    expect(area.querySelector(`.${PROPS_FIT_SHRINK_CLASS}`)).toBeTruthy()
    expect(shownBadge(area)).toBeNull()

    // Five multi-select values all show in a wide row (formerly capped at 3).
    layOut(table, 'cprop:browsers', 1000)
    const browsers = cell(table, 'cprop:browsers')
    expect(shownItems(browsers)).toEqual(['Electron', 'macOS', 'Linux', 'Windows', 'Mobile'])
    layOut(table, 'cprop:browsers', Math.ceil(8 * CH + GAP + 5 * CH + badge(3) + SLACK))
    expect(shownItems(browsers)).toEqual(['Electron', 'macOS'])
    const more = shownBadge(browsers)!
    expect(more.textContent).toBe('+3')
    expect(more.title).toBe('Linux, Windows, Mobile')
    expect(more.getAttribute('aria-label')).toBe('3 more: Linux, Windows, Mobile')

    // Page links print their whole display names (no 20 / 50 character budgets).
    layOut(table, 'cprop:owners', 1000)
    const owners = cell(table, 'cprop:owners')
    expect(shownItems(owners)).toEqual(['Ada Lovelace', 'T-3 Ship it', 'Grace Hopper'])
    layOut(table, 'cprop:owners', Math.ceil(12 * CH + GAP + MIN_CUT + badge(1) + SLACK))
    expect(shownItems(owners)).toEqual(['Ada Lovelace', 'T-3 Ship it'])
    const pageMore = shownBadge(owners)!
    expect(pageMore.textContent).toBe('+1')
    expect(pageMore.title).toBe('Grace Hopper')
    expect(pageMore.getAttribute('data-latm-cprop-page-more')).toBe('1')
    // A <span> like the other `+M` badges: no host button styling / animation.
    expect(pageMore.tagName).toBe('SPAN')
  })

  it('page links still open their page while +M and the row open the editor', () => {
    const table = render()
    layOut(table, 'cprop:owners', 60)
    const owners = cell(table, 'cprop:owners')
    const link = owners.querySelector<HTMLElement>('[data-latm-cprop-page-link="Ada Lovelace"]')!
    link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    expect(ctx.openPage).toHaveBeenCalledWith('Ada Lovelace', false)
    expect(document.querySelector('[data-latm-mount="custom-property-popover"]')).toBeNull()
    shownBadge(owners)!.click()
    expect(document.querySelector('[data-latm-mount="custom-property-popover"]')).toBeTruthy()
  })

  describe('observer lifecycle', () => {
    const tableObservers = () => FakeResizeObserver.live()

    it('watches one representative value cell of the 2+ item rows', () => {
      const table = render()
      expect(tableObservers()).toHaveLength(1)
      expect(observerOf(table).targets).toEqual([cell(table, 'labels')])
    })

    it('single-item rows get no +N badge, and a table with only those no observer', () => {
      task.labels = ['Frontend']
      task.customProperties = { area: 'A very long select option value', owners: '[[Ada Lovelace]]' }
      const table = render()
      expect(table.querySelectorAll('[data-latm-props-fit]')).toHaveLength(3)
      expect(table.querySelector('[data-latm-props-fit-more]')).toBeNull()
      expect(FakeResizeObserver.all).toHaveLength(0)
      // CSS alone cuts the item.
      expect(table.querySelectorAll(`.${PROPS_FIT_SHRINK_CLASS}`)).toHaveLength(3)
    })

    it('reads every row before writing to any', () => {
      const table = render()
      const log: string[] = []
      for (const key of ['labels', 'cprop:browsers', 'cprop:owners']) {
        const el = cell(table, key)
        vi.spyOn(el, 'getBoundingClientRect').mockImplementation(() => {
          // Any earlier write would already show as a hidden item.
          const written = table.querySelector('[data-latm-props-fit-item][style*="none"]') !== null
          log.push(`${key}:${written}`)
          return { width: 60 } as DOMRect
        })
      }
      observerOf(table).fire()
      expect(log).toEqual(['labels:false', 'cprop:browsers:false', 'cprop:owners:false'])
      expect(shownBadge(cell(table, 'labels'))).not.toBeNull()
      expect(shownBadge(cell(table, 'cprop:owners'))).not.toBeNull()
    })

    it('replaces its observer when the table re-renders in place (empty toggle)', () => {
      const table = render()
      const first = observerOf(table)
      table.querySelector<HTMLButtonElement>('[data-latm-props-empty-toggle]')!.click()
      expect(first.disconnected).toBe(true)
      expect(tableObservers()).toHaveLength(1)
      // The new rows are fitted by the new observer.
      layOut(table, 'labels', 40)
      expect(shownItems(cell(table, 'labels'))).toEqual(['Frontend'])
    })

    it('disconnects through destroyPropsTableFitsIn (host re-render / unmount)', () => {
      const table = render()
      destroyPropsTableFitsIn(container)
      expect(observerOf(table).disconnected).toBe(true)
      expect(tableObservers()).toHaveLength(0)
      // Safe to call again.
      destroyPropsTableFitsIn(table)
    })

    it('disconnects itself when it fires after the table left the document', () => {
      const table = render()
      const observer = observerOf(table)
      observer.fire()
      table.remove()
      observer.fire()
      expect(observer.disconnected).toBe(true)
    })

    it('stays alive when it fires before the table is first attached', () => {
      const table = renderEntityPropertiesTable(ctx, task)
      const observer = observerOf(table)
      observer.fire()
      expect(observer.disconnected).toBe(false)
      container.replaceChildren(table)
      layOut(table, 'labels', 40)
      expect(shownItems(cell(table, 'labels'))).toEqual(['Frontend'])
    })

    it('drops the previous rail table observer on every rail render', () => {
      const rail = document.createElement('aside')
      document.body.appendChild(rail)
      renderEntityRail(rail, ctx, task, {})
      const first = FakeResizeObserver.live()
      expect(first).toHaveLength(1)
      renderEntityRail(rail, ctx, task, {})
      expect(first[0]!.disconnected).toBe(true)
      expect(FakeResizeObserver.live()).toHaveLength(1)
      destroyPropsTableFitsIn(rail)
      expect(FakeResizeObserver.live()).toHaveLength(0)
    })
  })
})
