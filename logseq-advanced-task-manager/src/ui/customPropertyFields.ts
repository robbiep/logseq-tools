/**
 * Custom property editors of the Task and Project detail headers (F1.2): one pill per
 * definition that applies to the entity (`[data-latm-cprop-pill="<key>"]`), showing
 * `<Label>: <value>` (muted `<Label>` when empty), with a type-appropriate editor:
 *
 * - `text` / `number`: a small input popover (Enter saves, empty clears, Esc cancels);
 * - `link`: a URL + optional title popover (same Save / Clear). Its pill holds a real `<a>` next to
 *   the `<Label>:` edit button: the link opens the URL, anywhere else on the pill opens the editor;
 *   a non-empty `page-link` pill works the same way (U-62): each page is a link that opens it, cut
 *   to a fixed width with a `+N` overflow (`fitPageLinks`), and the rest opens the editor;
 * - `page-link` (shown as "Page"): a picker popover without Save/Clear; typing a page name (no `[[` needed) opens the
 *   shared page autocomplete (`PageAutocompleteController` in `'whole-value'` mode: similar pages
 *   and a "Create page:" entry); choosing a page saves it immediately, Enter on an empty input
 *   closes it; the value is stored as `key:: [[Page]]`. Single and `multiple` Page links share one
 *   interface (U-59): the held page(s) are removable chips above a blank, focused input that
 *   suggests recent pages; a single Page link replaces its page (and closes), a `multiple` one
 *   adds it (`key:: [[A]], [[B]]`) and stays open; × removes one; each change is written at once;
 * - `select` / `multi-select`: the shared option picker (`openOptionPicker`, U-18-1) in single /
 *   multi mode: search, Selected section with `Clear` and remove `×`, then the other options;
 *   `select` replaces its value (and closes), `multi-select` writes each toggle; typing a new
 *   value offers `Create "<value>"`, which adds it to the definition's options (U-18-2);
 * - `date`: the shared date picker (`openDatePicker`);
 * - `checkbox`: the pill shows `<Label>: [ ]` (box checked or empty) and toggles on click.
 *
 * On the headers each dialog also gets the F1.6 filter / open-page buttons for its value(s)
 * (`createHeaderPropertyActions(...).custom`): text/number in the title row, select / multi-select
 * values on their Selected rows, Page link chips on each held value; dates get the date
 * picker's journal-page arrow.
 *
 * Unmapped properties (U-43): every other non-reserved Block 1 property of the page (no definition
 * applies to this entity type) follows the configured pills as a Text pill labelled with its key
 * (`[data-latm-cprop-pill="<key>"][data-latm-cprop-unmapped]`), edited with the Text popover
 * without the Hub filter button. Its ad-hoc definition (`unmappedTextPropertyDef`) is never
 * stored, so it shows on that page only; once a definition for the key applies, that wins.
 *
 * Every change is one `EntityMutations.updateCustomProperty` call (one Block 1 write that also
 * stamps `edited::`). Popovers register under `POPOVER_KEYS.picker`, so opening one closes any
 * other picker, and `closeAllPopovers` (modal `Esc`, unload) closes them.
 *
 * The editors read and write through a `CustomPropertyValueTarget`: on the headers an existing
 * entity (`entityValueTarget`), in the New Task / New Project modals (U-44,
 * `modalPickerFields.ts`) the modal field's own value, saved with the entity on Create. The
 * modals open them with `openCustomPropertyTargetEditor` and no F1.6 actions.
 */

import {
  addCustomPropertyOption,
  formatCustomPropertyDisplay,
  getCustomPropertyDefsFor,
  getUnmappedCustomPropertyKeys,
  readCustomPropertyOptionValues,
  readCustomPropertyValue,
  serializeCustomPropertyValue,
  setCustomPropertyOptionColor,
  splitPageLinkValue,
  unmappedTextPropertyDef,
} from '../model/customProperties'
import { formatLinkMarkdown, getLinkHref, linkDisplayText, linkPillText, parseLinkValue } from '../model/linkValue'
import { formatPageDisplayName, parseEntityPageName, stripWikiLink } from '../model/naming'
import type {
  CustomPropertyDef,
  CustomPropertyOption,
  CustomPropertyValue,
  EntityRecord,
} from '../model/types'
import { getLabelColor } from '../model/workflows'
import { reportFailure } from '../reportFailure'
import type { UiContext } from './context'
import { openDatePicker } from './datePicker'
import { createUiIcon, type UiIconName } from './icons'
import { truncateHeaderText } from './metaPill'
import { PageAutocompleteController } from './pageAutocomplete'
import { fitPageLinks } from './pageLinkFit'
import { createRemovableChip } from './chips'
import { createBasePopover, openOptionPicker, type LiveOptionValuesSource } from './pickers'
import { customOptionEditHandlers } from './optionEditActions'
import { applyOptionChangeToDefs } from '../model/optionEdits'
import { persistGraphStatePatch } from './sortUi'
import {
  createHeaderPropertyActions,
  createPropertyActionBar,
  createPropertyActionButtons,
  type PropertyDialogActions,
} from './propertyActions'
import { stopEvents, toAnchorRect, type AnchorRect } from './popoverPosition'

/** Icon of each custom property type (header pills; sort options reuse it). */
export const CUSTOM_PROPERTY_TYPE_ICONS: Record<CustomPropertyDef['type'], UiIconName> = {
  text: 'text',
  number: 'hash',
  select: 'selectCircle',
  'multi-select': 'tasks',
  date: 'calendar',
  checkbox: 'check',
  'page-link': 'externalLink',
  link: 'link',
}

/** The checked / empty box of a checkbox property (its control carries `aria-checked`). */
export function createCheckboxBox(doc: Document, checked: boolean): HTMLSpanElement {
  const box = doc.createElement('span')
  box.className = `latm-cprop-checkbox${checked ? ' latm-cprop-checkbox-checked' : ''}`
  box.setAttribute('aria-hidden', 'true')
  if (checked) box.appendChild(createUiIcon(doc, 'check', 10))
  return box
}

/**
 * The custom property pills of `entity`, to append to the header's meta bar, or `null` when no
 * definition applies to its type and it has no unmapped property (U-43). Configured pills come
 * first (definition order), then unmapped ones as Text (Block 1 order). Laid out per
 * `settings.customPropertiesLayout` (U-26): `Wrap` lets the pills flow and wrap inline with the
 * built-in ones (U-16); `Vertical` adds `latm-cprop-bar-column`, a full-width row below them with
 * one pill per line.
 */
export function renderCustomPropertiesBar(ctx: UiContext, entity: EntityRecord): HTMLDivElement | null {
  const { doc, store } = ctx
  const defs = store.settings.customProperties
  const pills: Array<{ def: CustomPropertyDef; unmapped: boolean }> = [
    ...getCustomPropertyDefsFor(defs, entity.entityType).map((def) => ({ def, unmapped: false })),
    ...getUnmappedCustomPropertyKeys(defs, entity.entityType, entity.customProperties).map((key) => ({
      def: unmappedTextPropertyDef(key, entity.entityType),
      unmapped: true,
    })),
  ]
  if (pills.length === 0) return null

  const bar = doc.createElement('div')
  const column = store.settings.customPropertiesLayout === 'Vertical'
  bar.className = `latm-meta-bar latm-cprop-bar${column ? ' latm-cprop-bar-column' : ''}`
  bar.setAttribute('data-latm-custom-properties', 'true')

  for (const { def, unmapped } of pills) {
    const raw = entity.customProperties[def.key] ?? null
    const linkPill =
      def.type === 'link'
        ? createLinkPill(ctx, entity, def, raw)
        : def.type === 'page-link'
          ? createPageLinksPill(ctx, entity, def, raw)
          : null
    if (linkPill) {
      bar.appendChild(linkPill)
      continue
    }
    const pill = doc.createElement('button')
    pill.type = 'button'
    pill.setAttribute('data-latm-cprop-pill', def.key)
    pill.title = unmapped ? `${def.key}:: (not a configured custom property)` : `${def.label} (${def.key}::)`
    if (unmapped) pill.setAttribute('data-latm-cprop-unmapped', 'true')
    const lbl = doc.createElement('span')
    if (def.type === 'checkbox') {
      // A checkbox shows `<Label>: [ ]` (box checked or empty) instead of "Yes"/"No".
      const checked = readCustomPropertyValue(def, raw) === true
      pill.className = 'latm-meta-pill latm-cprop-checkbox-pill forbid-edit'
      pill.setAttribute('role', 'checkbox')
      pill.setAttribute('aria-checked', String(checked))
      // `<Label>: [ ]`
      lbl.textContent = `${def.label}:`
      pill.append(lbl, createCheckboxBox(doc, checked))
    } else {
      const full = formatCustomPropertyDisplay(def, raw, { dateFormat: store.dateFormat })
      // Only a link whose URL can't be opened gets here with a value (see `createLinkPill`).
      const display = def.type === 'link' ? truncateHeaderText(full) : full
      pill.className = `latm-meta-pill ${display ? '' : 'latm-meta-pill-muted'} forbid-edit`
      pill.appendChild(createUiIcon(doc, CUSTOM_PROPERTY_TYPE_ICONS[def.type], 12))
      lbl.textContent = display ? `${def.label}: ${display}` : def.label
      pill.appendChild(lbl)
    }
    pill.addEventListener('mousedown', (e) => e.stopPropagation())
    pill.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      openCustomPropertyEditor(ctx, entity, def, pill, { hubFilter: !unmapped })
    })
    bar.appendChild(pill)
  }
  return bar
}

/**
 * The shell of a header pill holding real links (U-24 URL, U-62 Page): a `<span>` (a link can't be
 * nested in a button) with a `<icon> <Label>:` edit button. A click anywhere on the pill opens the
 * editor unless a link inside keeps it to itself; the inner button is there for the keyboard.
 */
function createLinksPillShell(
  ctx: UiContext,
  entity: EntityRecord,
  def: CustomPropertyDef,
  pillClass: string
): HTMLSpanElement {
  const { doc } = ctx
  const pill = doc.createElement('span')
  pill.className = `latm-meta-pill ${pillClass} forbid-edit`
  pill.setAttribute('data-latm-cprop-pill', def.key)

  const edit = doc.createElement('button')
  edit.type = 'button'
  edit.className = 'latm-cprop-link-edit forbid-edit'
  edit.title = `Edit ${def.label} (${def.key}::)`
  edit.setAttribute('aria-label', `Edit ${def.label}`)
  const lbl = doc.createElement('span')
  lbl.textContent = `${def.label}:`
  edit.append(createUiIcon(doc, CUSTOM_PROPERTY_TYPE_ICONS[def.type], 12), lbl)

  pill.appendChild(edit)
  pill.addEventListener('mousedown', (e) => e.stopPropagation())
  pill.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    openCustomPropertyEditor(ctx, entity, def, pill)
  })
  return pill
}

/**
 * The pill of a `link` with a URL that is safe to open: `<icon> <Label>: <link>`, the link text
 * (title, else URL without `https://www.`) cut to 20 characters. The `<a>` opens the URL and keeps
 * its clicks to itself, the rest of the pill opens the editor (`createLinksPillShell`). `null`
 * when empty or unsafe: shown as an ordinary pill.
 */
function createLinkPill(
  ctx: UiContext,
  entity: EntityRecord,
  def: CustomPropertyDef,
  raw: string | null
): HTMLSpanElement | null {
  const { doc } = ctx
  const link = parseLinkValue(raw)
  const href = link && getLinkHref(link.url)
  if (!link || !href) return null

  const pill = createLinksPillShell(ctx, entity, def, 'latm-cprop-link-pill')
  // Opened by the host like Logseq's own external links (Electron: in the default browser).
  const a = doc.createElement('a')
  a.className = 'latm-cprop-link forbid-edit'
  a.href = href
  a.target = '_blank'
  a.rel = 'noopener noreferrer'
  a.textContent = truncateHeaderText(linkPillText(link))
  a.title = link.title ? `${link.title}\n${href}` : href
  stopEvents(a, ['mousedown', 'click'])
  pill.appendChild(a)
  return pill
}

/**
 * The pill of a Page link (`page-link`, single or `multiple`) holding at least one page (U-62):
 * `<icon> <Label>: <link> <link> … +N`. Each shown page is a link (`a.latm-cprop-page-link`,
 * `data-latm-cprop-page-link="<page>"`, tooltip: the full page name) that opens the page with
 * `ctx.openPage` (Shift+Click: right sidebar) without opening the editor. The links sit in
 * `.latm-cprop-page-links`, kept within `PAGE_LINKS_MAX_CHARS` by `fitPageLinks`: long names
 * are cut with `…`, and pages past the budget are counted in a `+N` button
 * (`data-latm-cprop-page-more`, tooltip: the hidden pages) that, like the label and the rest
 * of the pill, opens the editor. `null` when empty: shown as the ordinary muted pill.
 */
function createPageLinksPill(
  ctx: UiContext,
  entity: EntityRecord,
  def: CustomPropertyDef,
  raw: string | null
): HTMLSpanElement | null {
  const pages = raw === null ? [] : readNodePages(def, raw)
  if (pages.length === 0) return null

  const pill = createLinksPillShell(ctx, entity, def, 'latm-cprop-link-pill latm-cprop-page-pill')
  pill.appendChild(createPageLinksList(ctx, pages))
  return pill
}

/**
 * The `.latm-cprop-page-links` list of a non-empty Page link value, shared by the header pill
 * (U-62) and the unified Properties table (RED-2): the pages `fitPageLinks` keeps, each an
 * `a.latm-cprop-page-link` (`data-latm-cprop-page-link="<page>"`, tooltip: the full name) that
 * opens the page with `ctx.openPage` (Shift+Click: right sidebar) and keeps the click to itself,
 * then a `+N` button (`data-latm-cprop-page-more`, tooltip: the hidden pages) whose clicks
 * bubble to the surrounding control, which opens the editor.
 */
export function createPageLinksList(ctx: UiContext, pages: readonly string[]): HTMLSpanElement {
  const { doc } = ctx
  const { shown, hidden } = fitPageLinks(pages)
  const links = doc.createElement('span')
  links.className = 'latm-cprop-page-links'
  shown.forEach(({ name, text }, i) => {
    // No `href` (nothing for the host to navigate to): focusable as a link, opened by click/Enter.
    const a = doc.createElement('a')
    a.className = `latm-cprop-link latm-cprop-page-link${i === shown.length - 1 ? ' latm-cprop-page-link-last' : ''} forbid-edit`
    a.setAttribute('data-latm-cprop-page-link', name)
    a.setAttribute('role', 'link')
    a.tabIndex = 0
    a.textContent = text
    a.title = name
    const open = (e: MouseEvent | KeyboardEvent) => {
      e.preventDefault()
      e.stopPropagation()
      ctx.openPage(name, e.shiftKey)
    }
    a.addEventListener('mousedown', (e) => e.stopPropagation())
    a.addEventListener('click', open)
    a.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') open(e)
    })
    links.appendChild(a)
  })
  if (hidden.length > 0) {
    // Clicks bubble to the surrounding pill / table row, which opens the editor.
    const more = doc.createElement('button')
    more.type = 'button'
    more.className = 'latm-progress-pill latm-labels-more-btn latm-cprop-page-more forbid-edit'
    more.textContent = `+${hidden.length}`
    more.title = hidden.join('\n')
    more.setAttribute('aria-label', `${hidden.length} more pages: ${hidden.join(', ')}`)
    more.setAttribute('data-latm-cprop-page-more', String(hidden.length))
    links.appendChild(more)
  }
  return links
}

/** How many recently updated pages an empty Page link input suggests. */
const RECENT_NODE_SUGGESTIONS = 5

/**
 * Where an editor reads the edited property's value and sends each change: an existing entity
 * (`entityValueTarget`) or a create modal's field (U-44).
 */
export interface CustomPropertyValueTarget {
  /** The current raw Block 1 value (`null` when unset). */
  read(): string | null
  /** Applies one change (`null` clears). */
  save(value: CustomPropertyValue): void
  /**
   * Select / multi-select: the outside source the open option picker follows (undo/redo). Without
   * one the target holds the value itself (create modals), so a graph-wide option rename/delete
   * (U-29) made in the picker is saved into it too.
   */
  liveOptionValues?: LiveOptionValuesSource
}

/**
 * `entity`'s value of `def` as an editor target: reads the record as captured, writes each
 * change with `EntityMutations.updateCustomProperty`, and follows the live record in option
 * pickers.
 */
function entityValueTarget(ctx: UiContext, entity: EntityRecord, def: CustomPropertyDef): CustomPropertyValueTarget {
  const { store } = ctx
  return {
    read: () => entity.customProperties[def.key] ?? null,
    save: (value) => reportFailure(ctx, ctx.mutations.updateCustomProperty(entity, def.key, value)),
    liveOptionValues: {
      read: () => {
        const current =
          entity.entityType === 'task' ? store.getTask(entity.originalName) : store.getProject(entity.originalName)
        return current ? readCustomPropertyOptionValues(def, current.customProperties[def.key]) : null
      },
      subscribe: (listener) => store.subscribe(listener),
    },
  }
}

/** F1.6 filter/open buttons for one value of the edited property (null: none for it). */
type ValueActions = (value: string) => PropertyDialogActions | null

/** Options of `openCustomPropertyTargetEditor`. */
interface CustomPropertyTargetEditorOptions {
  /** F1.6 filter/open buttons per value; omitted: none (create modals). */
  actionsFor?: ValueActions
  /** Dates: opens the stored date's journal page from the date picker (omitted: no arrow). */
  onOpenDatePage?: (pageName: string) => void
}

/**
 * Opens the editor of `def` for `entity`, anchored at `anchorEl`, with the F1.6 filter/open
 * buttons for the current value(s) (dates: the journal-page arrow). `hubFilter: false` (an
 * unmapped property, U-43, whose ad-hoc definition Hub filters don't know) omits them.
 */
export function openCustomPropertyEditor(
  ctx: UiContext,
  entity: EntityRecord,
  def: CustomPropertyDef,
  anchorEl: HTMLElement,
  opts: { hubFilter?: boolean } = {}
): void {
  const actions = createHeaderPropertyActions(ctx, entity.entityType === 'task' ? 'tasks' : 'projects')
  openCustomPropertyTargetEditor(ctx, entityValueTarget(ctx, entity, def), def, anchorEl, {
    actionsFor: (value) => (opts.hubFilter === false ? null : actions.custom(def, value)),
    onOpenDatePage: ctx.openPage,
  })
}

/**
 * Opens the editor of `def` for `target`'s value, anchored at `anchorEl` (a checkbox toggles at
 * once). Shared by the headers (`openCustomPropertyEditor`) and the create modals (U-44), which
 * pass no actions.
 */
export function openCustomPropertyTargetEditor(
  ctx: UiContext,
  target: CustomPropertyValueTarget,
  def: CustomPropertyDef,
  anchorEl: HTMLElement,
  opts: CustomPropertyTargetEditorOptions = {}
): void {
  const { doc, store } = ctx
  const actionsFor: ValueActions = opts.actionsFor ?? (() => null)
  const raw = target.read()
  const anchor = toAnchorRect(anchorEl)
  switch (def.type) {
    case 'checkbox':
      target.save(readCustomPropertyValue(def, raw) !== true)
      return
    case 'date':
      openDatePicker(doc, anchor, {
        currentRaw: raw ? stripWikiLink(raw) : null,
        dateFormat: store.dateFormat,
        startOfWeek: store.startOfWeek,
        onSelect: (formatted) => target.save(formatted),
        onClear: () => target.save(null),
        onOpenDatePage: opts.onOpenDatePage,
      })
      return
    case 'select':
    case 'multi-select':
      openOptionsPopover(ctx, target, def, anchor, actionsFor)
      return
    case 'page-link':
      openNodePopover(ctx, target, def, anchor, actionsFor)
      return
    case 'link':
      openLinkPopover(ctx, target, def, anchor, actionsFor)
      return
    default:
      openValuePopover(ctx, target, def, anchor, actionsFor)
  }
}

/**
 * The shared picker shell (`createBasePopover`) with a title header; clicks in the page
 * autocomplete dropdown it may open don't close it. Re-positioned once the caller filled it.
 * `head(close)` may return an F1.6 action header (`createPropertyActionBar`) to show instead of
 * the plain title; it falls back to the title when it returns null.
 */
function createCustomPopover(
  doc: Document,
  anchor: AnchorRect,
  title: string,
  onClose?: () => void,
  head?: (close: () => void) => HTMLElement | null
): { pop: HTMLDivElement; close: () => void; reposition: () => void } {
  const base = createBasePopover(doc, anchor, title, 'latm-cprop-popover', {
    mount: 'custom-property-popover',
    header: head ? undefined : title,
    keepOpenOnSelector: '.latm-page-ac',
  })
  if (head) {
    const el = head(base.close)
    if (el) {
      base.pop.prepend(el)
    } else {
      const plain = doc.createElement('div')
      plain.className = 'latm-popover-header'
      plain.textContent = title
      base.pop.prepend(plain)
    }
  }
  if (onClose) base.onClose(onClose)
  base.attachGlobalListeners()
  queueMicrotask(base.reposition)
  return { pop: base.pop, close: base.close, reposition: base.reposition }
}

/** The inline error line under an editor's input (hidden until `show`); the create modals pass their class. */
export function createInputError(
  doc: Document,
  className = 'latm-rename-error'
): { el: HTMLDivElement; show: (msg: string) => void; hide: () => void } {
  const el = doc.createElement('div')
  el.className = className
  el.hidden = true
  return {
    el,
    show: (msg) => {
      el.textContent = msg
      el.hidden = false
    },
    hide: () => {
      el.hidden = true
    },
  }
}

/**
 * Wires an editor input: typing hides the error, `Enter` submits (after the page autocomplete,
 * if any, had its turn), and the input is focused with its text selected once the popover is
 * shown (unless `focus` is false). `afterFocus` runs right after that focus.
 */
function wireEditorInput(
  input: HTMLInputElement,
  opts: {
    hideError: () => void
    submit: () => void
    ac?: () => PageAutocompleteController | null
    focus?: boolean
    afterFocus?: () => void
  }
): void {
  stopEvents(input, ['mousedown', 'mouseup', 'click'])
  input.addEventListener('input', opts.hideError)
  input.addEventListener('keydown', (e) => {
    e.stopPropagation()
    if (opts.ac?.()?.handleKeyDown(e)) return
    if (e.key === 'Enter') {
      e.preventDefault()
      opts.submit()
    }
  })
  if (opts.focus === false) return
  setTimeout(() => {
    try {
      input.focus({ preventScroll: true })
      input.select()
    } catch {
      // Ignore cross-realm focus errors
    }
    opts.afterFocus?.()
  }, 0)
}

/** The Clear / Save button row of the input popovers. */
function createClearSaveRow(doc: Document, onClear: () => void, onSave: () => void): HTMLDivElement {
  const row = doc.createElement('div')
  row.className = 'latm-popover-actions'
  const add = (text: string, className: string, run: () => void) => {
    const btn = doc.createElement('button')
    btn.type = 'button'
    btn.className = className
    btn.textContent = text
    btn.addEventListener('click', (e) => {
      e.preventDefault()
      run()
    })
    row.appendChild(btn)
  }
  add('Clear', 'latm-btn forbid-edit', onClear)
  add('Save', 'latm-btn latm-btn-primary forbid-edit', onSave)
  return row
}

/** Why a typed `text` / `number` value can't be saved (null: it can, or it is empty). */
export function customValueInputError(def: CustomPropertyDef, text: string): string | null {
  const value = text.trim()
  if (!value || serializeCustomPropertyValue(def, value) !== null) return null
  return def.type === 'number' ? 'Enter a number.' : 'Enter a value.'
}

/** Why a typed `link` URL + title can't be saved (null: it can, or both are empty). */
export function linkInputError(url: string, title: string | null): string | null {
  if ((!url && !title) || formatLinkMarkdown({ url, title }) !== null) return null
  return url ? 'Enter a valid web (http, https) or mailto link.' : 'Enter a URL.'
}

/** A text input of a custom property editor, tagged `<attr>="<key>"`, labelled by its placeholder. */
export function createCustomPropertyInput(doc: Document, attr: string, key: string, placeholder: string): HTMLInputElement {
  const input = doc.createElement('input')
  input.type = 'text'
  input.className = 'latm-input forbid-edit'
  input.setAttribute(attr, key)
  input.placeholder = placeholder
  input.setAttribute('aria-label', placeholder)
  return input
}

/** The color of `value` among `def`'s configured options (else the derived label color). */
export function customOptionColor(def: CustomPropertyDef, value: string): string {
  const lower = value.toLowerCase()
  return def.options?.find((o) => o.value.toLowerCase() === lower)?.color ?? getLabelColor(value, {})
}

/** `text` / `number` input popover with Clear / Save; the current value's filter button in the title row. */
function openValuePopover(
  ctx: UiContext,
  target: CustomPropertyValueTarget,
  def: CustomPropertyDef,
  anchor: AnchorRect,
  actionsFor: ValueActions
): void {
  const { doc } = ctx
  const currentRaw = target.read()?.trim() || null
  const { pop, close } = createCustomPopover(doc, anchor, def.label, undefined, (closePop) =>
    createPropertyActionBar(doc, def.label, currentRaw ? actionsFor(currentRaw) : null, closePop)
  )

  const body = doc.createElement('div')
  body.className = 'latm-rename-popover-body'
  const input = createCustomPropertyInput(doc, 'data-latm-cprop-input', def.key, def.type === 'number' ? 'Number' : 'Value')
  if (def.type === 'number') input.inputMode = 'decimal'
  input.value = target.read() ?? ''
  const error = createInputError(doc)

  const submit = () => {
    const value = input.value.trim()
    const message = customValueInputError(def, value)
    if (message) {
      error.show(message)
      input.focus()
      return
    }
    close()
    target.save(value || null)
  }
  const clear = () => {
    close()
    target.save(null)
  }
  body.append(input, error.el, createClearSaveRow(doc, clear, submit))
  pop.appendChild(body)
  wireEditorInput(input, { hideError: error.hide, submit })
}

/**
 * `link` popover: URL and optional title inputs (Enter in either saves) with Clear / Save. A URL
 * that can't be opened safely is refused inline; an empty form clears the property.
 */
function openLinkPopover(
  ctx: UiContext,
  target: CustomPropertyValueTarget,
  def: CustomPropertyDef,
  anchor: AnchorRect,
  actionsFor: ValueActions
): void {
  const { doc } = ctx
  const current = parseLinkValue(target.read())
  const { pop, close } = createCustomPopover(doc, anchor, def.label, undefined, (closePop) =>
    createPropertyActionBar(doc, def.label, current ? actionsFor(linkDisplayText(current)) : null, closePop)
  )

  const createInput = (attr: string, placeholder: string, value: string) => {
    const input = createCustomPropertyInput(doc, attr, def.key, placeholder)
    input.value = value
    return input
  }
  const urlInput = createInput('data-latm-cprop-input', 'URL', current?.url ?? '')
  urlInput.inputMode = 'url'
  const titleInput = createInput('data-latm-cprop-link-title', 'Title (optional)', current?.title ?? '')
  const error = createInputError(doc)

  const submit = () => {
    const url = urlInput.value.trim()
    const title = titleInput.value.trim() || null
    const message = linkInputError(url, title)
    if (message) {
      error.show(message)
      urlInput.focus()
      return
    }
    close()
    target.save(url ? { url, title } : null)
  }
  const clear = () => {
    close()
    target.save(null)
  }
  const body = doc.createElement('div')
  body.className = 'latm-rename-popover-body'
  body.append(urlInput, titleInput, error.el, createClearSaveRow(doc, clear, submit))
  pop.appendChild(body)
  wireEditorInput(urlInput, { hideError: error.hide, submit })
  wireEditorInput(titleInput, { hideError: error.hide, submit, focus: false })
}

/**
 * `page-link` picker (U-59): one interface for a single and a `multiple` Page link. The held
 * page(s) are removable chips (filter / open buttons, `×`) above a search field that always opens
 * blank and focused, so the recently updated pages are suggested at once (held pages excluded),
 * with the page results inline (no Save/Clear). Choosing a page (click or Enter) saves it at once:
 * a `multiple` Page link adds it and stays open; a single one replaces its page and closes. `×`
 * removes a page (a single Page link is then cleared) and keeps the picker open. Enter on the
 * empty input just closes.
 */
function openNodePopover(
  ctx: UiContext,
  target: CustomPropertyValueTarget,
  def: CustomPropertyDef,
  anchor: AnchorRect,
  actionsFor: ValueActions
): void {
  const { doc } = ctx
  const raw = target.read() ?? ''
  const multi = def.multiple === true
  let ac: PageAutocompleteController | null = null
  /** Set once the popover is dismissed: a page check still in flight must not save then. */
  let closed = false
  const { pop, close, reposition } = createCustomPopover(doc, anchor, def.label, () => {
    closed = true
    ac?.destroy()
  })
  pop.classList.add('latm-cprop-node-popover')
  /** The held page(s): at most one for a single Page link. */
  let pages: string[] = readNodePages(def, raw)
  /** Writes `pages` (null when empty): the list for a `multiple` Page link, else its one page. */
  const savePages = () => target.save(pages.length === 0 ? null : multi ? [...pages] : pages[0])

  const input = doc.createElement('input')
  input.type = 'text'
  // One picker (like the project picker): search field, then its page results.
  input.className = 'latm-popover-search forbid-edit'
  input.setAttribute('data-latm-cprop-input', def.key)
  // Always blank (the held pages are chips); a typed bare page name is saved as `[[Page]]`.
  input.value = ''
  input.placeholder = multi ? 'Add page' : pages.length > 0 ? 'Replace page' : 'Page name'
  const error = createInputError(doc)

  // [chips] / search field + error / inline page results, all in this popover.
  const chips = doc.createElement('div')
  chips.className = 'latm-cprop-options latm-cprop-node-chips'
  chips.setAttribute('data-latm-cprop-pages', def.key)
  const renderChips = () => {
    chips.textContent = ''
    chips.hidden = pages.length === 0
    for (const page of pages) {
      chips.appendChild(
        createRemovableChip(doc, {
          // A Task/Project page shows as `T-1 Title`, like a Task's Project property.
          text: formatPageDisplayName(page),
          removeLabel: `Remove ${formatPageDisplayName(page)}`,
          attr: ['data-latm-cprop-page', page],
          // F1.6: each held page gets its filter / open buttons.
          trailing: createPropertyActionButtons(doc, actionsFor(page), close),
          onRemove: () => {
            pages = pages.filter((p) => p !== page)
            savePages()
            renderChips()
            if (!multi) input.placeholder = 'Page name'
            input.focus()
            // The removed page is a suggestion again.
            void ac?.refresh().then(reposition)
          },
        })
      )
    }
  }
  renderChips()
  pop.appendChild(chips)
  const searchWrap = doc.createElement('div')
  searchWrap.className = 'latm-popover-search-wrap'
  searchWrap.append(input, error.el)
  const results = doc.createElement('div')
  results.className = 'latm-cprop-node-results'
  pop.append(searchWrap, results)

  if (ctx.searchPages) {
    const searchPages = ctx.searchPages
    ac = new PageAutocompleteController({
      doc,
      input,
      // Before typing: the 5 most recently updated pages the filter allows (Logseq's page
      // `updatedAt`, not the plugin's `edited::`).
      // Pages the Page link already holds are not suggested again.
      searchPages: async (q) => {
        const found = await searchPages(q, {
          pageFilter: def.pageFilter,
          ...(q ? {} : { limit: RECENT_NODE_SUGGESTIONS + pages.length }),
        })
        const held = new Set(pages.map((p) => p.toLowerCase()))
        const fresh = found.filter((r) => r.isNew || !held.has(r.name.toLowerCase()))
        return q ? fresh : fresh.slice(0, RECENT_NODE_SUGGESTIONS)
      },
      mode: 'whole-value',
      suggestWhenEmpty: true,
      inlineContainer: results,
      onApplied: () => submit(),
    })
  }

  /** Saves a checked page: replaces a single value (and closes), or adds to a multiple Page link. */
  const accept = (value: string) => {
    if (!multi) {
      close()
      pages = [value]
      savePages()
      return
    }
    if (!pages.some((p) => p.toLowerCase() === value.toLowerCase())) {
      pages = [...pages, value]
      savePages()
      renderChips()
    }
    input.value = ''
    input.focus()
    void ac?.refresh()
  }

  let checking = false
  const submit = () => {
    const typed = input.value.trim()
    const value = stripWikiLink(typed)
    if (value && serializeCustomPropertyValue(def, value) === null) {
      error.show('Enter a value.')
      input.focus()
      return
    }
    // The pages the save will actually link: `serializeCustomPropertyValue` drops a leading `#`
    // and splits comma lists (`[[A]], [[B]]`), keeping only the first for a single Page link.
    const candidates = splitPageLinkValue(typed)
    const pagesToCheck = multi ? candidates : candidates.slice(0, 1)
    if (value && (def.pageFilter || pagesToCheck.some((p) => parseEntityPageName(p)))) {
      // A filtered Page link may only link a page that matches the filter; a missing page is
      // created with the matching tag/property first. Any Page link is refused a missing
      // Task/Project name whose ticket ID already exists (DT-5).
      if (checking) return
      checking = true
      const check = async (): Promise<string | null> => {
        for (const page of pagesToCheck) {
          const mismatch = await ctx.mutations.prepareNodePage(page, def.pageFilter)
          if (mismatch) return mismatch
        }
        return null
      }
      reportFailure(
        ctx,
        check().then(
          (mismatch) => {
            checking = false
            // Dismissed meanwhile (Esc, outside click): never save behind the user's back.
            if (closed) return
            if (mismatch) {
              error.show(mismatch)
              input.focus()
              return
            }
            accept(value)
          },
          (err: unknown) => {
            checking = false
            close()
            throw err
          }
        )
      )
      return
    }
    // Enter on the empty input closes (a page is removed with its chip's ×).
    if (!value) {
      close()
      return
    }
    accept(value)
  }
  wireEditorInput(input, {
    hideError: error.hide,
    submit,
    ac: () => ac,
    // Open with the recent pages listed, then fit the grown popover to the viewport.
    afterFocus: () => {
      if (!input.value.trim()) void ac?.refresh().then(reposition)
    },
  })
}

/**
 * `select` (`'single'` mode: picking a value replaces it and closes; `×` / `Clear` remove it) and
 * `multi-select` (`'multi'` mode: each toggle writes the full list) editor: the shared
 * `openOptionPicker` (U-18-1), so both get the labels picker's U-17 layout (search, Selected
 * section with F1.6 actions and remove `×`, shared 8-row budget, scroll shadows) and live
 * undo/redo sync. Options keep their configured order. Typing a value that is no option (ignoring
 * case) offers `Create "<value>"` (U-18-2): `Enter` or a click adds the sanitized value to the
 * definition's options (`addCustomPropertyOption`, `[[Tasks]]` `latm-state` `customProperties`,
 * capped at `MAX_CUSTOM_PROPERTY_OPTIONS`) and then selects it on the entity (Block 1 write).
 * Configured options get the edit menu's Color section (F1.3, saved into the definition), new
 * ones at once; hand-typed values that are not options stay shown and removable, without one
 * (their color isn't stored). Every value gets Rename / Delete (U-29, `customOptionEditHandlers`:
 * graph-wide; a configured option is renamed/removed in the definition too, and the last
 * configured option can't be deleted). `Cmd+Z` of a creation in the open dialog (U-34) deselects
 * the value and removes the option from the definition again; `Cmd+Shift+Z` re-adds it with the
 * color it had.
 */
function openOptionsPopover(
  ctx: UiContext,
  target: CustomPropertyValueTarget,
  def: CustomPropertyDef,
  anchor: AnchorRect,
  actionsFor: ValueActions
): void {
  const { doc, store } = ctx
  const multi = def.type === 'multi-select'
  const configured = def.options ?? []
  // Read the definition live: options created (or recolored) while the dialog is open count.
  const liveDef = () => store.settings.customProperties.find((d) => d.key === def.key) ?? def
  const findOption = (value: string) => {
    const lower = value.toLowerCase()
    return liveDef().options?.find((o) => o.value.toLowerCase() === lower)
  }
  /**
   * Options removed by undoing their creation (U-34), by lowercased value, so redo keeps their
   * color (as does re-creating the same value by hand while this dialog is open).
   */
  const undoneOptions = new Map<string, CustomPropertyOption>()
  const saveSelection = (next: string[]) => target.save(multi ? (next.length > 0 ? next : null) : (next[0] ?? null))
  openOptionPicker(doc, anchor, {
    mode: multi ? 'multi' : 'single',
    name: def.label,
    placeholder: `Filter or create ${def.label.toLowerCase()}...`,
    selected: readCustomPropertyOptionValues(def, target.read()),
    options: configured.map((o) => o.value),
    onChange: saveSelection,
    allowCreate: true,
    createValue: (query) => addCustomPropertyOption(store.settings.customProperties, def.key, query)?.value ?? null,
    onCreate: (value) => saveNewOption(ctx, def.key, value, undoneOptions.get(value.toLowerCase())?.color),
    onUndoCreate: (value) => {
      const removed = removeOption(ctx, def.key, value)
      if (removed) undoneOptions.set(value.toLowerCase(), removed)
    },
    live: target.liveOptionValues,
    valueActions: actionsFor,
    colorOf: (value) => customOptionColor(liveDef(), value),
    hasCustomColor: (value) => findOption(value)?.color !== undefined,
    onColorChange: (value, hex) => saveOptionColor(ctx, def.key, value, hex),
    canEditColor: (value) => findOption(value) !== undefined,
    edit: customOptionEditHandlers(ctx, def, target.liveOptionValues ? {} : { onSelectionEdited: saveSelection }),
    order: 'given',
    optionAttr: 'data-latm-cprop-option',
    popoverClass: 'latm-cprop-popover',
    mount: 'custom-property-popover',
  })
}

/**
 * Writes one select option's color into its property definition (`[[Tasks]]` `latm-state`
 * `customProperties`), notifying the store so every chip re-renders. Unchanged writes nothing.
 */
function saveOptionColor(ctx: UiContext, key: string, value: string, color: string): void {
  const current = ctx.store.settings.customProperties
  const next = setCustomPropertyOptionColor(current, key, value, color)
  if (next === current) return
  persistGraphStatePatch(ctx, { customProperties: [...next] })
}

/**
 * Adds `value` as a new option of property `key` (`[[Tasks]]` `latm-state` `customProperties`),
 * notifying the store so Settings and every other dialog list it. Nothing is written when it
 * is already an option or can't be added (see `addCustomPropertyOption`).
 */
function saveNewOption(ctx: UiContext, key: string, value: string, color?: string): void {
  const current = ctx.store.settings.customProperties
  let next = addCustomPropertyOption(current, key, value)?.defs
  if (!next || next === current) return
  if (color) next = setCustomPropertyOptionColor(next, key, value, color)
  persistGraphStatePatch(ctx, { customProperties: [...next] })
}

/**
 * Removes option `value` from property `key` (`[[Tasks]]` `latm-state` `customProperties`) when
 * the dialog undoes its creation (U-34), even if it was the last one (as before it was created).
 * Returns the removed option, or `null` if it is gone.
 */
function removeOption(ctx: UiContext, key: string, value: string): CustomPropertyOption | null {
  const defs = ctx.store.settings.customProperties
  const lower = value.toLowerCase()
  const removed = defs.find((d) => d.key === key)?.options?.find((o) => o.value.toLowerCase() === lower)
  const next = applyOptionChangeToDefs(defs, key, { from: value, to: null }, { allowEmpty: true })
  if (!removed || !next || next === defs) return null
  persistGraphStatePatch(ctx, { customProperties: [...next] })
  return { ...removed }
}

/** The page(s) a Page link value holds, as chips of the `page-link` picker: at most one unless `multiple`. */
export function readNodePages(def: CustomPropertyDef, raw: string): string[] {
  const value = readCustomPropertyValue(def, raw)
  if (Array.isArray(value)) return value.map(String)
  return value ? [String(value)] : []
}
