import { beforeEach, describe, expect, it } from 'vitest'
import {
  clearReferenceEntityProps,
  REFERENCE_PROPS_HIDDEN_CLASS,
  syncReferenceEntityProps,
} from '../host/referenceProps'

/** One Logseq OG reference group: header link to the referencing page, then its blocks. */
function group(pageLower: string, blocksHtml: string): string {
  return `
    <div class="my-2">
      <div class="foldable-title"><a class="page-ref" data-ref="${pageLower}">${pageLower}</a></div>
      <div class="blocks-container">${blocksHtml}</div>
    </div>`
}

const PROPS_BLOCK = (id: string) => `
  <div class="ls-block" blockid="${id}">
    <div class="block-content-wrapper"><div class="block-content pre-block">
      <div class="page-properties">status:: TODO</div>
    </div></div>
  </div>`

const NOTE_BLOCK = (id: string) => `
  <div class="ls-block" blockid="${id}"><div class="block-content">Note mentioning page</div></div>`

function block(id: string): HTMLElement {
  return document.querySelector(`[blockid="${id}"]`) as HTMLElement
}

describe('syncReferenceEntityProps (U-19)', () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <div id="main-content-container">
        <div class="page-blocks-inner">${PROPS_BLOCK('own')}</div>
        <div class="references page-linked">
          <div class="foldable-title"><h2>3 Linked References</h2></div>
          <div class="references-blocks"><div class="content">
            ${group('tasks/(t-1) task1', PROPS_BLOCK('task-props') + NOTE_BLOCK('task-note'))}
            ${group('projects/(p-1) poj', PROPS_BLOCK('project-props'))}
            ${group('regular page', PROPS_BLOCK('regular-props'))}
          </div></div>
        </div>
        <div class="references page-unlinked">
          <div class="references-blocks">
            ${group('tasks/(t-2) task2', PROPS_BLOCK('unlinked-task-props'))}
          </div>
        </div>
      </div>`
  })

  it('hides Block 1 of Task and Project reference groups only', () => {
    syncReferenceEntityProps(document)
    expect(block('task-props').classList.contains(REFERENCE_PROPS_HIDDEN_CLASS)).toBe(true)
    expect(block('project-props').classList.contains(REFERENCE_PROPS_HIDDEN_CLASS)).toBe(true)
    expect(block('unlinked-task-props').classList.contains(REFERENCE_PROPS_HIDDEN_CLASS)).toBe(true)
    // Regular pages, other reference blocks, and the page's own blocks are untouched.
    expect(block('regular-props').classList.contains(REFERENCE_PROPS_HIDDEN_CLASS)).toBe(false)
    expect(block('task-note').classList.contains(REFERENCE_PROPS_HIDDEN_CLASS)).toBe(false)
    expect(block('own').classList.contains(REFERENCE_PROPS_HIDDEN_CLASS)).toBe(false)
  })

  it('still finds the header after the inline pill hides the native link', () => {
    const anchor = document.querySelector('a[data-ref="tasks/(t-1) task1"]') as HTMLElement
    anchor.classList.add('latm-native-ref-hidden')
    anchor.insertAdjacentHTML(
      'afterend',
      '<span class="latm-pill" data-latm-mount="inline-pill"><a class="page-ref" data-ref="regular page"></a></span>'
    )
    syncReferenceEntityProps(document)
    expect(block('task-props').classList.contains(REFERENCE_PROPS_HIDDEN_CLASS)).toBe(true)
  })

  it('recognizes a properties block marked only by .page-properties', () => {
    block('project-props').querySelector('.pre-block')?.classList.remove('pre-block')
    syncReferenceEntityProps(document)
    expect(block('project-props').classList.contains(REFERENCE_PROPS_HIDDEN_CLASS)).toBe(true)
  })

  it('unmarks blocks that no longer qualify and clears on teardown', () => {
    syncReferenceEntityProps(document)
    const header = document.querySelector('a[data-ref="tasks/(t-1) task1"]') as HTMLElement
    header.setAttribute('data-ref', 'renamed regular page')
    syncReferenceEntityProps(document)
    expect(block('task-props').classList.contains(REFERENCE_PROPS_HIDDEN_CLASS)).toBe(false)
    expect(block('project-props').classList.contains(REFERENCE_PROPS_HIDDEN_CLASS)).toBe(true)

    clearReferenceEntityProps(document)
    expect(document.querySelectorAll(`.${REFERENCE_PROPS_HIDDEN_CLASS}`)).toHaveLength(0)
  })
})
