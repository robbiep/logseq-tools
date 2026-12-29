/**
 * "Custom Properties" tab of the Settings drawer (F1.2): add, edit, reorder and delete the
 * graph's custom property definitions. Edits a draft list in place; the drawer's "Save
 * Settings" writes it to `latm-state` (`customProperties`).
 *
 * A definition's Markdown key is not edited directly: it is derived from the name
 * (`normalizeCustomPropertyKey`) whenever the name is edited and shown read-only. Renaming an
 * existing property so its key changes is saved as a key rename (`getCustomPropertyKeyRenames`),
 * which the drawer applies to Task/Project pages (`EntityMutations.renameCustomPropertyKeys`).
 * Deleting a definition never touches Markdown: its `key:: value` lines stay in the pages as
 * ordinary properties, and re-adding the same key brings them back.
 */

import {
  cloneCustomPropertyDef,
  CUSTOM_PROPERTY_TYPES,
  hasOptions,
  isReservedPropertyKey,
  MAX_NODE_FILTER_VALUES,
  normalizePageFilterValue,
  normalizePagePropertyKey,
  MAX_CUSTOM_PROPERTY_LABEL_CHARS,
  MAX_CUSTOM_PROPERTY_OPTIONS,
  normalizeCustomPropertyKey,
  sanitizeCustomPropertyDefs,
  sanitizeCustomPropertyOptions,
  validateCustomPropertyKey,
} from '../model/customProperties'
import type {
  CustomPropertyAppliesTo,
  CustomPropertyDef,
  CustomPropertyPageFilter,
  CustomPropertyType,
} from '../model/types'
import { getLabelColor, LABEL_COLOR_PALETTE } from '../model/workflows'
import { createChipInput, createRemovableChip } from './chips'
import { createUiIcon } from './icons'

/** A definition being edited; `originalKey` is its saved key (`null` for a new row). */
export interface CustomPropertyDraft extends CustomPropertyDef {
  originalKey: string | null
}

export function toCustomPropertyDrafts(defs: readonly CustomPropertyDef[]): CustomPropertyDraft[] {
  return defs.map((d) => ({ ...cloneCustomPropertyDef(d), originalKey: d.key }))
}

/** Existing definitions whose key changed in the drafts (`from` saved key, `to` new key). */
export function getCustomPropertyKeyRenames(
  drafts: readonly CustomPropertyDraft[]
): Array<{ from: string; to: string; appliesTo: CustomPropertyAppliesTo }> {
  return drafts
    .filter((d) => d.originalKey !== null && d.key && d.key !== d.originalKey)
    .map((d) => ({ from: d.originalKey as string, to: d.key, appliesTo: d.appliesTo }))
}

/** The definitions a draft list saves as (sanitized, draft-only fields dropped). */
export function customPropertyDraftsToDefs(drafts: readonly CustomPropertyDraft[]): CustomPropertyDef[] {
  return sanitizeCustomPropertyDefs(
    drafts.map((d) => ({
      key: d.key,
      label: d.label,
      type: d.type,
      appliesTo: d.appliesTo,
      ...(hasOptions(d.type) ? { options: d.options ?? [] } : {}),
      ...(d.type === 'page-link' && d.pageFilter ? { pageFilter: d.pageFilter } : {}),
      ...(d.type === 'page-link' && d.multiple ? { multiple: true } : {}),
      ...(d.hideWhenEmpty === false ? { hideWhenEmpty: false } : {}),
    }))
  )
}

export interface CustomPropertyDraftValidation {
  valid: boolean
  errorsByIndex: Map<number, string>
}

/**
 * The key check, worded for the property name the user typed (the key is derived from it and
 * not editable), or `null` when the derived key is valid, unique and not reserved.
 */
function describeNameKeyError(
  draft: CustomPropertyDraft,
  others: ReadonlyArray<Pick<CustomPropertyDef, 'key'>>
): string | null {
  const { key, error } = validateCustomPropertyKey(draft.key, others)
  if (!error) return null
  const name = draft.label.trim()
  if (!draft.key) {
    return `"${name}" can't be used as a property name: names must start with a letter (a–z) and use only letters, numbers, spaces, dashes or underscores.`
  }
  if (others.some((o) => o.key === draft.key)) {
    return `Another property already uses the name "${name}" (${draft.key}::).`
  }
  return key === null && isReservedPropertyKey(draft.key)
    ? `"${name}" is reserved by Logseq or this plugin (${draft.key}::). Choose another name.`
    : error
}

/** Every row needs a label whose key is valid, unique and not reserved; select types an option. */
export function validateCustomPropertyDrafts(
  drafts: readonly CustomPropertyDraft[]
): CustomPropertyDraftValidation {
  const errorsByIndex = new Map<number, string>()
  drafts.forEach((d, i) => {
    if (!d.label.trim()) {
      errorsByIndex.set(i, 'Enter a name.')
      return
    }
    // A saved key that was never changed stays valid even if the rules got stricter since.
    if (d.key !== d.originalKey || drafts.some((o, j) => j !== i && o.key === d.key)) {
      const others = drafts.filter((_, j) => j !== i).map((o) => ({ key: o.key }))
      const error = describeNameKeyError(d, others)
      if (error) {
        errorsByIndex.set(i, error)
        return
      }
    }
    if (hasOptions(d.type) && (d.options ?? []).length === 0) {
      errorsByIndex.set(i, 'Add at least one option.')
      return
    }
    const nf = d.type === 'page-link' ? d.pageFilter : undefined
    if (nf?.kind === 'property' && !normalizePagePropertyKey(nf.property)) {
      errorsByIndex.set(i, 'Choose a page property to filter by.')
    } else if (nf && nf.values.length === 0) {
      errorsByIndex.set(i, nf.kind === 'tag' ? 'Add a tag to filter by.' : 'Add a property value to filter by.')
    }
  })
  return { valid: errorsByIndex.size === 0, errorsByIndex }
}

const APPLIES_TO_CHOICES: ReadonlyArray<[CustomPropertyAppliesTo, string]> = [
  ['both', 'Tasks & Projects'],
  ['task', 'Tasks only'],
  ['project', 'Projects only'],
]

const TYPE_CHOICES: ReadonlyArray<[CustomPropertyType, string]> = CUSTOM_PROPERTY_TYPES.map((t) => [t.type, t.label])

/** A `<select>` of `[value, text]` choices with `value` selected. */
function createSelect(
  doc: Document,
  ariaLabel: string,
  choices: ReadonlyArray<readonly [string, string]>,
  value: string,
  extraClass = ''
): HTMLSelectElement {
  const sel = doc.createElement('select')
  sel.className = `latm-input forbid-edit ${extraClass}`.trim()
  sel.setAttribute('aria-label', ariaLabel)
  for (const [val, text] of choices) {
    const opt = doc.createElement('option')
    opt.value = val
    opt.textContent = text
    if (val === value) opt.selected = true
    sel.appendChild(opt)
  }
  return sel
}

/**
 * Renders the tab into a container it owns (re-rendered in place on structural changes).
 * `onChange` runs after every edit so the drawer can refresh its Save state.
 */
export function renderCustomPropertiesSettings(
  doc: Document,
  drafts: CustomPropertyDraft[],
  onChange: () => void,
  opts: { listPagePropertyKeys?: () => Promise<string[]> } = {}
): HTMLDivElement {
  // Page property keys for the Page link filter picker, loaded once per Settings drawer.
  let propertyKeys: Promise<string[]> | null = null
  const loadPropertyKeys = () =>
    (propertyKeys ??= (opts.listPagePropertyKeys?.() ?? Promise.resolve([])).catch(() => []))
  const root = doc.createElement('div')
  root.className = 'latm-cprop-settings'
  root.setAttribute('data-latm-custom-properties-settings', 'true')
  const errEls: HTMLDivElement[] = []

  const refreshErrors = () => {
    const { errorsByIndex } = validateCustomPropertyDrafts(drafts)
    errEls.forEach((el, i) => {
      const msg = errorsByIndex.get(i) ?? ''
      el.textContent = msg
      el.style.display = msg ? 'block' : 'none'
    })
  }
  const changed = () => {
    refreshErrors()
    onChange()
  }
  /** Re-focuses the `attr` input of card `index` after a re-render. */
  const focusCardInput = (index: number, attr: string) => {
    root.querySelector<HTMLInputElement>(`[data-latm-cprop-index="${index}"] [${attr}]`)?.focus()
  }

  const render = () => {
    root.textContent = ''
    errEls.length = 0

    const hint = doc.createElement('div')
    hint.className = 'latm-settings-hint latm-cprop-hint'
    hint.textContent =
      'Values are stored as native "key:: value" lines in each page\'s first block. ' +
      'Deleting a property removes only its definition: existing lines stay in your pages.'
    root.appendChild(hint)

    const list = doc.createElement('div')
    list.className = 'latm-settings-groups-wrap'
    if (drafts.length === 0) {
      const empty = doc.createElement('div')
      empty.className = 'latm-settings-group-empty'
      empty.textContent = 'No custom properties yet.'
      list.appendChild(empty)
    }
    drafts.forEach((draft, index) => list.appendChild(renderCard(draft, index)))
    root.appendChild(list)

    const addBtn = doc.createElement('button')
    addBtn.type = 'button'
    addBtn.className = 'latm-btn latm-btn-sm forbid-edit'
    addBtn.setAttribute('data-latm-add-custom-property', 'true')
    addBtn.appendChild(createUiIcon(doc, 'plus', 12))
    const addTxt = doc.createElement('span')
    addTxt.textContent = 'Add property'
    addBtn.appendChild(addTxt)
    addBtn.addEventListener('click', () => {
      drafts.push({ key: '', label: '', type: 'text', appliesTo: 'both', originalKey: null })
      render()
      onChange()
      const inputs = root.querySelectorAll<HTMLInputElement>('[data-latm-cprop-label]')
      inputs[inputs.length - 1]?.focus()
    })
    root.appendChild(addBtn)
    refreshErrors()
  }

  const iconButton = (icon: Parameters<typeof createUiIcon>[1], label: string, onClick: () => void, disabled = false) => {
    const btn = doc.createElement('button')
    btn.type = 'button'
    btn.className = 'latm-icon-btn forbid-edit'
    btn.title = label
    btn.setAttribute('aria-label', label)
    btn.disabled = disabled
    btn.appendChild(createUiIcon(doc, icon, 13))
    btn.addEventListener('click', (e) => {
      e.preventDefault()
      onClick()
    })
    return btn
  }

  const renderCard = (draft: CustomPropertyDraft, index: number): HTMLDivElement => {
    const card = doc.createElement('div')
    card.className = 'latm-settings-group-card latm-cprop-card'
    card.setAttribute('data-latm-cprop-index', String(index))

    const row = doc.createElement('div')
    row.className = 'latm-cprop-row'

    const labelInput = doc.createElement('input')
    labelInput.type = 'text'
    labelInput.className = 'latm-input forbid-edit latm-cprop-label'
    labelInput.setAttribute('data-latm-cprop-label', 'true')
    labelInput.placeholder = 'Property name'
    labelInput.maxLength = MAX_CUSTOM_PROPERTY_LABEL_CHARS
    labelInput.value = draft.label

    const typeSel = createSelect(doc, 'Property type', TYPE_CHOICES, draft.type, 'latm-cprop-type')
    typeSel.addEventListener('change', () => {
      draft.type = typeSel.value as CustomPropertyType
      if (hasOptions(draft.type)) draft.options = draft.options ?? []
      else delete draft.options
      if (draft.type !== 'page-link') {
        delete draft.pageFilter
        delete draft.multiple
      }
      render()
      onChange()
    })

    const appliesSel = createSelect(doc, 'Applies to', APPLIES_TO_CHOICES, draft.appliesTo, 'latm-cprop-applies')
    appliesSel.addEventListener('change', () => {
      draft.appliesTo = appliesSel.value as CustomPropertyAppliesTo
      changed()
    })

    const move = (delta: number) => {
      const target = index + delta
      if (target < 0 || target >= drafts.length) return
      const [moved] = drafts.splice(index, 1)
      drafts.splice(target, 0, moved)
      render()
      onChange()
    }
    row.append(
      labelInput,
      typeSel,
      appliesSel,
      iconButton('arrowUp', 'Move up', () => move(-1), index === 0),
      iconButton('arrowDown', 'Move down', () => move(1), index === drafts.length - 1),
      iconButton('trash', 'Delete property', () => {
        drafts.splice(index, 1)
        render()
        onChange()
      })
    )
    card.appendChild(row)

    // Key: derived from the name, read-only. A changed saved key shows `old:: → new::`.
    const keyRow = doc.createElement('div')
    keyRow.className = 'latm-cprop-key-row'
    const keyLbl = doc.createElement('span')
    keyLbl.className = 'latm-settings-hint'
    keyLbl.textContent = 'Markdown key'
    const keyCode = doc.createElement('code')
    keyCode.className = 'latm-cprop-key-fixed'
    keyCode.setAttribute('data-latm-cprop-key', 'true')
    const showKey = () => {
      const now = draft.key ? `${draft.key}::` : '—'
      keyCode.textContent =
        draft.originalKey && draft.key !== draft.originalKey ? `${draft.originalKey}:: → ${now}` : now
      keyCode.title =
        draft.originalKey && draft.key !== draft.originalKey
          ? `On save, "${draft.originalKey}::" is renamed to "${draft.key}::" on Task/Project pages.`
          : ''
    }
    showKey()
    keyRow.append(keyLbl, keyCode)
    card.appendChild(keyRow)

    labelInput.addEventListener('input', () => {
      draft.label = labelInput.value
      draft.key = normalizeCustomPropertyKey(labelInput.value) ?? ''
      showKey()
      changed()
    })

    if (hasOptions(draft.type)) card.appendChild(renderOptions(draft))
    if (draft.type === 'page-link') card.appendChild(renderPageFilter(draft, index))

    // Whether the Properties table hides the property behind `+ N empty` while it has no value.
    const hideLabel = doc.createElement('label')
    hideLabel.className = 'latm-settings-hint latm-cprop-check'
    if (draft.type === 'checkbox') hideLabel.title = 'An unchecked checkbox counts as empty'
    const hideBox = doc.createElement('input')
    hideBox.type = 'checkbox'
    hideBox.className = 'forbid-edit'
    hideBox.setAttribute('data-latm-cprop-hide-empty', 'true')
    hideBox.checked = draft.hideWhenEmpty !== false
    hideBox.addEventListener('change', () => {
      if (hideBox.checked) delete draft.hideWhenEmpty
      else draft.hideWhenEmpty = false
      changed()
    })
    const hideText = doc.createElement('span')
    hideText.textContent = 'Hide when empty'
    hideLabel.append(hideBox, hideText)
    card.appendChild(hideLabel)

    const err = doc.createElement('div')
    err.className = 'latm-form-error'
    err.style.display = 'none'
    errEls[index] = err
    card.appendChild(err)
    return card
  }

  /**
   * Page link filter: "Suggest any page / pages with tag / pages with property", then `is` /
   * `is one of` and the tag(s) or value(s) as removable chips (`#Tag` and `Tag` both accepted;
   * nothing has to exist yet). The property input suggests the graph's page property keys and
   * accepts new ones.
   */
  const renderPageFilter = (draft: CustomPropertyDraft, index: number): HTMLDivElement => {
    const wrap = doc.createElement('div')
    wrap.className = 'latm-cprop-page-filter'
    wrap.setAttribute('data-latm-cprop-page-filter', 'true')
    const nf = draft.pageFilter

    const row = doc.createElement('div')
    row.className = 'latm-cprop-row'
    const kindSel = createSelect(
      doc,
      'Suggested pages',
      [
        ['', 'Suggest any page'],
        ['tag', 'Pages with tag'],
        ['property', 'Pages with property'],
      ],
      nf?.kind ?? ''
    )
    kindSel.setAttribute('data-latm-cprop-node-kind', 'true')
    kindSel.addEventListener('change', () => {
      const kind = kindSel.value
      if (kind === 'tag' || kind === 'property') {
        const next: CustomPropertyPageFilter = { kind, operator: nf?.operator ?? 'is', values: [] }
        if (kind === 'property') next.property = ''
        draft.pageFilter = next
      } else {
        delete draft.pageFilter
      }
      render()
      onChange()
    })
    row.appendChild(kindSel)

    // One page or several (`key:: [[A]], [[B]]`).
    const multiLabel = doc.createElement('label')
    multiLabel.className = 'latm-settings-hint latm-cprop-check'
    const multiBox = doc.createElement('input')
    multiBox.type = 'checkbox'
    multiBox.className = 'forbid-edit'
    multiBox.setAttribute('data-latm-cprop-node-multiple', 'true')
    multiBox.checked = draft.multiple === true
    multiBox.addEventListener('change', () => {
      if (multiBox.checked) draft.multiple = true
      else delete draft.multiple
      changed()
    })
    const multiText = doc.createElement('span')
    multiText.textContent = 'Allow multiple pages'
    multiLabel.append(multiBox, multiText)
    row.appendChild(multiLabel)

    wrap.appendChild(row)
    if (!nf) return wrap

    if (nf.kind === 'property') {
      const listId = `latm-cprop-page-props-${index}`
      const propInput = doc.createElement('input')
      propInput.type = 'text'
      propInput.className = 'latm-input forbid-edit'
      propInput.setAttribute('data-latm-cprop-node-property', 'true')
      propInput.setAttribute('list', listId)
      propInput.placeholder = 'Property, e.g. type'
      propInput.value = nf.property ?? ''
      const list = doc.createElement('datalist')
      list.id = listId
      void loadPropertyKeys().then((keys) => {
        for (const key of keys) {
          const opt = doc.createElement('option')
          opt.value = key
          list.appendChild(opt)
        }
      })
      propInput.addEventListener('input', () => {
        nf.property = normalizePagePropertyKey(propInput.value) ?? propInput.value.trim()
        changed()
      })
      row.append(propInput, list)
    }

    const opSel = createSelect(
      doc,
      'Match',
      [
        ['is', 'is'],
        ['one-of', 'is one of'],
      ],
      nf.operator
    )
    opSel.setAttribute('data-latm-cprop-node-operator', 'true')
    opSel.addEventListener('change', () => {
      nf.operator = opSel.value === 'one-of' ? 'one-of' : 'is'
      if (nf.operator === 'is') nf.values = nf.values.slice(0, 1)
      render()
      onChange()
    })
    row.appendChild(opSel)

    const chips = doc.createElement('div')
    chips.className = 'latm-cprop-options'
    nf.values.forEach((value, i) => {
      chips.appendChild(
        createRemovableChip(doc, {
          text: nf.kind === 'tag' ? `#${value}` : value,
          removeLabel: `Remove ${value}`,
          attr: ['data-latm-cprop-node-value', value],
          onRemove: () => {
            nf.values.splice(i, 1)
            render()
            onChange()
          },
        })
      )
    })
    if (nf.operator === 'one-of' ? nf.values.length < MAX_NODE_FILTER_VALUES : nf.values.length === 0) {
      const attr = 'data-latm-cprop-node-value-input'
      chips.appendChild(
        createChipInput(doc, {
          placeholder: nf.kind === 'tag' ? 'Add tag (#Tag or Tag), press Enter' : 'Add value, press Enter',
          attr,
          onAdd: (raw) => {
            const value = normalizePageFilterValue(raw)
            if (!value || nf.values.some((v) => v.toLowerCase() === value.toLowerCase())) return false
            nf.values.push(value)
            render()
            onChange()
            focusCardInput(index, attr)
            return true
          },
        })
      )
    }
    wrap.appendChild(chips)
    return wrap
  }

  const renderOptions = (draft: CustomPropertyDraft): HTMLDivElement => {
    const wrap = doc.createElement('div')
    wrap.className = 'latm-cprop-options'
    const options = draft.options ?? (draft.options = [])
    options.forEach((opt, i) => {
      const color = opt.color ?? getLabelColor(opt.value, {})
      const dot = doc.createElement('button')
      dot.type = 'button'
      dot.className = 'latm-cprop-option-dot forbid-edit'
      dot.title = 'Change color'
      dot.setAttribute('aria-label', `Change color of ${opt.value}`)
      dot.style.backgroundColor = color
      dot.addEventListener('click', (e) => {
        e.preventDefault()
        // Cycle through the label palette.
        const at = LABEL_COLOR_PALETTE.indexOf(color)
        opt.color = LABEL_COLOR_PALETTE[(at + 1) % LABEL_COLOR_PALETTE.length]
        render()
        onChange()
      })
      wrap.appendChild(
        createRemovableChip(doc, {
          text: opt.value,
          removeLabel: `Remove option ${opt.value}`,
          leading: dot,
          onRemove: () => {
            options.splice(i, 1)
            render()
            onChange()
          },
        })
      )
    })

    if (options.length < MAX_CUSTOM_PROPERTY_OPTIONS) {
      const attr = 'data-latm-cprop-option-input'
      wrap.appendChild(
        createChipInput(doc, {
          placeholder: 'Add option, press Enter',
          attr,
          onAdd: (raw) => {
            const next = sanitizeCustomPropertyOptions([...options, { value: raw }])
            if (next.length === options.length) return false
            draft.options = next
            render()
            onChange()
            focusCardInput(drafts.indexOf(draft), attr)
            return true
          },
        })
      )
    }
    return wrap
  }

  render()
  return root
}
