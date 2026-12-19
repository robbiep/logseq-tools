import { describe, expect, it } from 'vitest'
import {
  block1RecordFields,
  isPropertiesBlock,
  parseProjectProperties,
  parseTaskProperties,
  patchPropertiesContent,
  replacePageLinkListTarget,
  replacePropertyLinkTarget,
} from '../model/properties'
import { parseBlock1Meta, serializeBlock1MetaComment } from '../model/latmBlock1'
import type { StatusTransition } from '../model/statusHistory'

describe('properties', () => {
  it('detects pure properties blocks vs prose blocks', () => {
    expect(isPropertiesBlock('status:: Todo\npriority:: High')).toBe(true)
    expect(isPropertiesBlock('This is user prose\nstatus:: Todo')).toBe(false)
    expect(isPropertiesBlock('')).toBe(false)
  })

  it('parses Task and Project Block 1 properties and fallbacks', () => {
    const taskFields = parseTaskProperties(
      [
        'status:: Waiting',
        'project:: [[Projects/(P-5) Q4 Launch]]',
        'priority:: High',
        'scheduled:: [[Nov 28th, 2026]]',
        'due:: [[Dec 1st, 2026]]',
        'parent-task:: [[Tasks/(T-12) Prepare release]]',
        'labels:: backend, release',
      ].join('\n')
    )
    expect(taskFields).toEqual({
      status: 'Waiting',
      project: 'Projects/(P-5) Q4 Launch',
      priority: 'High',
      scheduled: 'Nov 28th, 2026',
      due: 'Dec 1st, 2026',
      parentTask: 'Tasks/(T-12) Prepare release',
      labels: ['backend', 'release'],
      createdAt: null,
      editedAt: null,
      statusChangedAt: null,
    })

    const projFields = parseProjectProperties('', {
      status: 'Active',
      priority: 'Urgent',
      startDate: '[[Nov 26th, 2026]]',
      targetDate: '[[Dec 15th, 2026]]',
      labels: ['eng', 'q4'],
    })
    expect(projFields).toEqual({
      status: 'Active',
      priority: 'Urgent',
      startDate: 'Nov 26th, 2026',
      targetDate: 'Dec 15th, 2026',
      labels: ['eng', 'q4'],
      createdAt: null,
      editedAt: null,
      statusChangedAt: null,
    })
  })

  it('patches Block 1 non-destructively and removes cleared keys', () => {
    const initial = [
      'custom-owner:: Robbie',
      'status:: Todo',
      'priority:: High',
      'due:: [[Dec 1st, 2026]]',
    ].join('\n')

    const patched = patchPropertiesContent(initial, {
      status: 'In Progress',
      due: null,
      labels: 'frontend, ui',
    })

    expect(patched).toBe(
      [
        'custom-owner:: Robbie',
        'status:: In Progress',
        'priority:: High',
        'labels:: frontend, ui',
      ].join('\n')
    )
  })

  it('rewrites project:: and parent-task:: property links on rename', () => {
    const content = 'status:: Todo\nproject:: [[Projects/(P-5) Old Name]]\npriority:: Low'
    const res = replacePropertyLinkTarget(
      content,
      'project',
      'Projects/(P-5) Old Name',
      'Projects/(P-5) New Name'
    )
    expect(res.changed).toBe(true)
    expect(res.content).toContain('project:: [[Projects/(P-5) New Name]]')
    expect(res.content).toContain('priority:: Low')
  })
})

describe('replacePageLinkListTarget (DT-5 page links)', () => {
  const OLD = 'Tasks/(T-1) Alpha'
  const NEW = 'Tasks/(T-1) Beta'

  it('rewrites a single link and only the matching links of a multi-link list', () => {
    const content = [
      'status:: Todo',
      `owner:: [[${OLD}]]`,
      `blockers:: [[Smith, John]], [[tasks/(t-1) alpha]], #[[${OLD}]], [[Tasks/(T-2) Other]]`,
      'notes:: Tasks/(T-1) Alpha is mentioned',
    ].join('\n')
    const owner = replacePageLinkListTarget(content, 'owner', OLD, NEW)
    expect(owner.changed).toBe(true)
    expect(owner.content).toContain(`owner:: [[${NEW}]]`)
    const both = replacePageLinkListTarget(owner.content, 'Blockers', OLD, NEW)
    expect(both.content.split('\n')).toEqual([
      'status:: Todo',
      `owner:: [[${NEW}]]`,
      `blockers:: [[Smith, John]], [[${NEW}]], #[[${NEW}]], [[Tasks/(T-2) Other]]`,
      'notes:: Tasks/(T-1) Alpha is mentioned',
    ])
  })

  it('links a bare whole value, leaves bare list items and non-matches untouched', () => {
    expect(replacePageLinkListTarget(`owner:: ${OLD}`, 'owner', OLD, NEW).content).toBe(`owner:: [[${NEW}]]`)
    const list = `owners:: ${OLD}, Bob`
    expect(replacePageLinkListTarget(list, 'owners', OLD, NEW)).toEqual({ content: list, changed: false })
    const other = 'owner:: [[Tasks/(T-1) Alphabet]]'
    expect(replacePageLinkListTarget(other, 'owner', OLD, NEW)).toEqual({ content: other, changed: false })
  })
})

describe('Block 1 latm metadata comment (B2.6)', () => {
  const T1: StatusTransition = { at: '2026-12-04 16:35', from: null, to: 'Todo' }
  const T2: StatusTransition = { at: '2026-12-04 16:44', from: 'Todo', to: 'In Progress' }
  const comment = (meta: { order?: string | null; history?: StatusTransition[] }) =>
    serializeBlock1MetaComment({ order: meta.order ?? null, history: meta.history ?? [] })!

  it('round-trips compact metadata and omits empty keys / the whole comment', () => {
    const line = comment({ order: 'a0V', history: [T1] })
    expect(line).toBe(
      '<!-- latm: {"v":1,"order":"a0V","history":[{"at":"2026-12-04 16:35","from":null,"to":"Todo"}]} -->'
    )
    expect(parseBlock1Meta(`status:: Todo\n${line}`)).toEqual({ order: 'a0V', history: [T1] })
    expect(comment({ history: [T1] })).not.toContain('order')
    expect(serializeBlock1MetaComment({ order: null, history: [] })).toBeNull()
    // Wiki-links and `-->` are escaped inside the JSON.
    const tricky = comment({ history: [{ at: 't', from: '[[A]]', to: 'x-->y' }] })
    expect(tricky).not.toContain('[[')
    expect(tricky.match(/-->/g)).toHaveLength(1)
    expect(parseBlock1Meta(tricky).history[0].to).toBe('x-->y')
  })

  it('RED-2: round-trips propsExpanded: true, omits it when false, keeps order and history', () => {
    const line = serializeBlock1MetaComment({ order: 'a0V', history: [T1], propsExpanded: true })!
    expect(line).toBe(
      '<!-- latm: {"v":1,"order":"a0V","history":[{"at":"2026-12-04 16:35","from":null,"to":"Todo"}],"propsExpanded":true} -->'
    )
    expect(parseBlock1Meta(`status:: Todo\n${line}`)).toStrictEqual({ order: 'a0V', history: [T1], propsExpanded: true })
    // Collapsed is the default: `false` is never written, and alone it leaves nothing to store.
    expect(serializeBlock1MetaComment({ order: 'a0V', history: [T1], propsExpanded: false })).toBe(
      comment({ order: 'a0V', history: [T1] })
    )
    expect(serializeBlock1MetaComment({ order: null, history: [], propsExpanded: false })).toBeNull()
    expect(serializeBlock1MetaComment({ order: null, history: [], propsExpanded: true })).toBe(
      '<!-- latm: {"v":1,"propsExpanded":true} -->'
    )
    // Absent, or anything but a literal `true` (hand edits), reads as collapsed (key omitted).
    expect(parseBlock1Meta(`status:: Todo\n${comment({ order: 'a0' })}`)).toStrictEqual({ order: 'a0', history: [] })
    for (const v of ['"true"', '1', 'false', 'null']) {
      expect(parseBlock1Meta(`<!-- latm: {"v":1,"propsExpanded":${v}} -->`).propsExpanded).toBeUndefined()
    }
    // The patcher keeps the flag when other metadata changes (e.g. a reorder or a status change).
    const patched = patchPropertiesContent(`status:: Todo\n${line}`, { priority: 'High' }, {
      ...parseBlock1Meta(`status:: Todo\n${line}`),
      order: 'a1',
    })
    expect(parseBlock1Meta(patched)).toStrictEqual({ order: 'a1', history: [T1], propsExpanded: true })
    expect(block1RecordFields(patched).propsExpanded).toBe(true)
    expect(block1RecordFields('status:: Todo').propsExpanded).toBe(false)
  })

  it('RED-12: round-trips tasksExpanded: true beside propsExpanded, omits it when false', () => {
    const line = serializeBlock1MetaComment({ order: 'a0V', history: [], propsExpanded: true, tasksExpanded: true })!
    expect(line).toBe('<!-- latm: {"v":1,"order":"a0V","propsExpanded":true,"tasksExpanded":true} -->')
    expect(parseBlock1Meta(`status:: Todo\n${line}`)).toStrictEqual({
      order: 'a0V',
      history: [],
      propsExpanded: true,
      tasksExpanded: true,
    })
    // Collapsed (the default) is never written.
    expect(serializeBlock1MetaComment({ order: null, history: [], tasksExpanded: false })).toBeNull()
    expect(serializeBlock1MetaComment({ order: null, history: [], tasksExpanded: true })).toBe(
      '<!-- latm: {"v":1,"tasksExpanded":true} -->'
    )
    // Anything but a literal `true` (hand edits) reads as collapsed.
    for (const v of ['"true"', '1', 'false', 'null', '{}']) {
      expect(parseBlock1Meta(`<!-- latm: {"v":1,"tasksExpanded":${v}} -->`).tasksExpanded).toBeUndefined()
    }
    expect(block1RecordFields('status:: Todo\n<!-- latm: {broken -->').tasksExpanded).toBe(false)
    // The patcher keeps the flag when other metadata changes.
    const patched = patchPropertiesContent(`status:: Todo\n${line}`, { priority: 'High' }, {
      ...parseBlock1Meta(`status:: Todo\n${line}`),
      order: 'a1',
    })
    expect(block1RecordFields(patched)).toMatchObject({ propsExpanded: true, tasksExpanded: true })
    expect(block1RecordFields('status:: Todo').tasksExpanded).toBe(false)
  })

  it('treats malformed or missing metadata as empty without throwing', () => {
    expect(parseBlock1Meta('status:: Todo\n<!-- latm: {not json -->')).toEqual({ order: null, history: [] })
    expect(parseBlock1Meta('status:: Todo\n<!-- latm: [1,2] -->')).toEqual({ order: null, history: [] })
    expect(parseBlock1Meta('status:: Todo')).toEqual({ order: null, history: [] })
    expect(parseBlock1Meta(null)).toEqual({ order: null, history: [] })
    expect(
      parseBlock1Meta('<!-- latm: {"v":1,"order":"??","history":[{"at":"","to":"x"},{"at":"t","to":"Done"}]} -->')
    ).toEqual({ order: null, history: [{ at: 't', from: null, to: 'Done' }] })
  })

  it('keeps Block 1 a properties block with its comment; prose or a lone comment is not', () => {
    const line = comment({ order: 'a0' })
    expect(isPropertiesBlock(`status:: Todo\n${line}`)).toBe(true)
    // A hand edit that left a property below the comment is still Block 1 (repaired on write).
    expect(isPropertiesBlock(`status:: Todo\n${line}\npriority:: High`)).toBe(true)
    // A duplicated comment (sync conflict) too: never prepend a second properties block.
    expect(isPropertiesBlock(`status:: Todo\n${line}\n${line}`)).toBe(true)
    expect(isPropertiesBlock(line)).toBe(false)
    expect(isPropertiesBlock(`status:: Todo\n${line}\nsome prose`)).toBe(false)
    expect(isPropertiesBlock('status:: Todo\n<!-- some other comment -->')).toBe(false)
    // Parsed properties ignore the comment.
    expect(parseTaskProperties(`status:: Done\n${line}`).status).toBe('Done')
  })

  it('inserts, updates and removes properties above the comment, re-emitting it last', () => {
    const line = comment({ history: [T1] })
    const base = `status:: Todo\nedited:: x\n${line}`
    expect(patchPropertiesContent(base, { status: 'In Progress', priority: 'High', edited: null })).toBe(
      `status:: In Progress\npriority:: High\n${line}`
    )
  })

  it('replaces the metadata in the same patch, or drops it with null', () => {
    const base = `status:: Todo\n${comment({ order: 'a0', history: [T1] })}`
    expect(
      patchPropertiesContent(base, { status: 'In Progress' }, { order: 'a0', history: [T1, T2] })
    ).toBe(`status:: In Progress\n${comment({ order: 'a0', history: [T1, T2] })}`)
    expect(patchPropertiesContent(base, {}, null)).toBe('status:: Todo')
    expect(patchPropertiesContent('', { status: 'Todo' }, { order: null, history: [T1] })).toBe(
      `status:: Todo\n${comment({ history: [T1] })}`
    )
    // A comment with no property above it is never written.
    expect(patchPropertiesContent('', {}, { order: 'a0', history: [] })).toBe('')
  })

  it('repairs properties a hand edit left below the comment, and malformed / duplicate comments', () => {
    const line = comment({ history: [T1] })
    expect(patchPropertiesContent(`status:: Todo\n${line}\npriority:: High`, {})).toBe(
      `status:: Todo\npriority:: High\n${line}`
    )
    expect(
      patchPropertiesContent('status:: Todo\n<!-- latm: {broken -->', {}, { order: null, history: [T2] })
    ).toBe(`status:: Todo\n${comment({ history: [T2] })}`)
    expect(patchPropertiesContent(`status:: Todo\n${line}\n${comment({ order: 'a0' })}`, {})).toBe(
      `status:: Todo\n${line}`
    )
  })
})

describe('replacePageLinkListTarget with nested [[links]] in titles (M-15)', () => {
  it('re-points a linked title that contains a nested [[Page]] link', () => {
    const old = 'Tasks/(T-1) Call [[Alice]]'
    const res = replacePageLinkListTarget(
      `status:: Todo\nrelated:: [[${old}]], [[Other]]`,
      'related',
      old,
      'Tasks/(T-1) Call [[Alice]] back'
    )
    expect(res.changed).toBe(true)
    expect(res.content).toBe('status:: Todo\nrelated:: [[Tasks/(T-1) Call [[Alice]] back]], [[Other]]')
  })

  it('never matches the nested link on its own', () => {
    const res = replacePageLinkListTarget('related:: [[Tasks/(T-1) Call [[Alice]]]]', 'related', 'Alice', 'Bob')
    expect(res.changed).toBe(false)
  })
})
