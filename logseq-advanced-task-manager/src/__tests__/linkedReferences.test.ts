import { describe, expect, it } from 'vitest'
import {
  adjustReferenceCount,
  type ExcludedChild,
  findExcludedChildren,
  formatReferenceCount,
  parseReferenceCount,
  parseReferenceFilters,
} from '../model/linkedReferences'
import type { EntityRecord } from '../model/types'
import { createMockStore, createProjectRecord, createTaskRecord } from './helpers/factories'

/** T-21261: child Tasks left out of Linked References, and the count without them. */

const P1 = 'Projects/(P-1) Alpha'
const T1 = 'Tasks/(T-1) Parent'

const project = (block1 = 'status:: Active') =>
  createProjectRecord({ numericId: 1, title: 'Alpha', rawBlock1Content: block1 })
const parentTask = (block1 = 'status:: Todo') =>
  createTaskRecord({ numericId: 1, title: 'Parent', rawBlock1Content: block1 })

/** Whether a Task with Block 1 `block1` is excluded on `viewed`, `null` when it is not. */
function exclude(viewed: EntityRecord, block1: string, fields = {}): ExcludedChild | null {
  const child = createTaskRecord({
    numericId: 5,
    title: 'Child',
    project: P1,
    parentTask: T1,
    rawBlock1Content: block1,
    ...fields,
  })
  const store = createMockStore({
    tasks: viewed.entityType === 'task' ? [viewed, child] : [child],
    projects: viewed.entityType === 'project' ? [viewed] : [],
  })
  const excluded = findExcludedChildren(
    viewed,
    store.getAllTasks(),
    (name) => store.getLiveEntity(name)?.lowerName ?? null
  )
  return excluded.get(child.lowerName) ?? null
}

describe('findExcludedChildren', () => {
  it('excludes a Task that links to the page only as its child', () => {
    const block1 = `status:: Todo\nproject:: [[${P1}]]\nparent-task:: [[${T1}]]\n<!-- latm: {"order":"a0"} -->`
    expect(exclude(project(), block1)).toEqual({ matchesFilter: true })
    expect(exclude(parentTask(), block1)).toEqual({ matchesFilter: true })
  })

  it('reads property names with underscores as Logseq does', () => {
    expect(exclude(parentTask(), `parent_task:: [[${T1}]]`)).not.toBeNull()
  })

  it.each([
    ['a Page property', `customProp:: [[${P1}]]`],
    ['a multi-value Page property', `related:: [[Other]], [[${P1}]]`],
    ['a # link', `customProp:: #[[${P1}]]`],
    ['a labelled link', `customProp:: [see]([[${P1}]])`],
    ['clones', `clones:: [[${P1}]]`],
    ['a link in tags', `tags:: [[${P1}]]`],
    ['a plain comma-separated tag', `tags:: foo, ${P1}`],
    ['an alias of the page', 'customProp:: [[Alpha Alias]]'],
    ['a # tag of an alias', 'customProp:: see #alpha'],
    ['text below the properties', `See [[${P1}]]`],
  ])('keeps a Task that also links to the page through %s', (_, line) => {
    const viewed = project('alias:: [[Alpha Alias]], alpha')
    expect(exclude(viewed, `project:: [[${P1}]]\n${line}`)).toBeNull()
  })

  it.each([
    ['unlinked text', `customProp:: ${P1}`],
    ['a quoted value', `customProp:: "[[${P1}]]"`],
    ['a built-in Logseq never links', `title:: [[${P1}]]`],
    ['another page', 'customProp:: [[Projects/(P-10) Alpha]]'],
  ])('ignores %s in another property, which Logseq does not count', (_, line) => {
    expect(exclude(project(), `project:: [[${P1}]]\n${line}`)).not.toBeNull()
  })

  it('keeps a Task whose child property is no link, since Logseq counts no reference to subtract', () => {
    expect(exclude(project(), `project:: ${P1}`)).toBeNull()
    expect(exclude(project(), `project:: "[[${P1}]]"`)).toBeNull()
    expect(exclude(project(), 'status:: Todo', { rawBlock1Content: null })).toBeNull()
  })

  it('does not treat a Project link as a child link on a Task page, or a Task of another page', () => {
    expect(exclude(parentTask(), `project:: [[${P1}]]`, { parentTask: null })).toBeNull()
    expect(exclude(project(), 'project:: [[Projects/(P-2) B]]', { project: 'Projects/(P-2) B' })).toBeNull()
  })

  it('tells apart two Projects with the same ticket ID', () => {
    const alpha = project()
    const beta = createProjectRecord({ numericId: 1, title: 'Beta', uuid: 'uuid-beta', rawBlock1Content: '' })
    const child = createTaskRecord({
      numericId: 5,
      project: beta.originalName,
      rawBlock1Content: `project:: [[${beta.originalName}]]`,
    })
    const store = createMockStore({ projects: [alpha, beta], tasks: [child] })
    const excludedOn = (viewed: EntityRecord) => [
      ...findExcludedChildren(
        viewed,
        store.getAllTasks(),
        (name) => store.getLiveEntity(name)?.lowerName ?? null
      ).keys(),
    ]
    expect(excludedOn(alpha)).toEqual([])
    expect(excludedOn(beta)).toEqual([child.lowerName])
  })

  it('follows a rename of the page that Block 1 does not have yet', () => {
    const renamed = createProjectRecord({ numericId: 1, title: 'Renamed', rawBlock1Content: '' })
    expect(exclude(renamed, `project:: [[${P1}]]`)).not.toBeNull()
    expect(exclude(renamed, `project:: [[${P1}]]\ncustomProp:: [[${P1}]]`)).toBeNull()
  })

  it.each([
    ['{"urgent" true}', true],
    ['{"urgent" true, "missing" true}', false],
    ['{"urgent" false}', false],
    ['{"missing" false}', true],
    ['{"tasks/(t-5) child" true}', true],
    ['{"projects" false}', false],
    ['{"status" true}', true],
    ['{}', true],
  ])('tells whether Block 1 passes the filter %s', (filters, matches) => {
    const viewed = project(`status:: Active\nfilters:: ${filters}`)
    const block1 = `status:: Todo\nproject:: [[${P1}]]\npriority:: [[Urgent]]`
    expect(exclude(viewed, block1)).toEqual({ matchesFilter: matches })
  })
})

describe('parseReferenceFilters', () => {
  it('reads included and excluded names, with escaped quotes', () => {
    expect(parseReferenceFilters('filters:: {"Page A" true, "say \\"hi\\"" false}')).toEqual({
      include: ['page a'],
      exclude: ['say "hi"'],
    })
    expect(parseReferenceFilters(null)).toEqual({ include: [], exclude: [] })
  })
})

describe('reference counts', () => {
  const excluded = (...matches: boolean[]) =>
    new Map(matches.map((matchesFilter, i) => [`t${i}`, { matchesFilter }]))
  const adjust = (text: string, children: Map<string, ExcludedChild>, visible?: number) =>
    formatReferenceCount(text, adjustReferenceCount(parseReferenceCount(text)!, children, visible))

  it('subtracts all children from the total and only matching ones from the filtered number', () => {
    expect(adjust('5 Linked References', excluded(true, true))).toBe('3 Linked References')
    expect(adjust('3 Linked References', excluded(true, true))).toBe('1 Linked Reference')
    expect(adjust('4 of 6 Linked References', excluded(true, false, false))).toBe('3 of 3 Linked References')
    expect(adjust('1 of 3 Linked References', excluded(true, false))).toBe('0 of 1 Linked Reference')
  })

  it('never goes below zero or the groups on screen', () => {
    expect(adjust('1 Linked Reference', excluded(true, true))).toBe('0 Linked References')
    expect(adjust('1 of 2 Linked References', excluded(true, true, true))).toBe('0 of 0 Linked References')
    expect(adjust('2 Linked References', excluded(true, true), 1)).toBe('1 Linked Reference')
  })

  it("keeps the words and number order of Logseq's other languages", () => {
    expect(adjust('4 de 6 Referencias vinculadas', excluded(true, true))).toBe('2 de 4 Referencias vinculadas')
    expect(adjust('6 個中 4 件', excluded(true, true, false))).toBe('3 個中 2 件')
    expect(parseReferenceCount('Linked References')).toBeNull()
  })
})
