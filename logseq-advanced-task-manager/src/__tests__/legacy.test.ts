import { describe, expect, it } from 'vitest'
import {
  isUnpromotedLegacyTodo,
  parseBlockForPromotion,
  parseLinkedTodoBlock,
  replaceLeadingMarker,
} from '../model/legacy'
import { DEFAULT_SETTINGS } from '../model/workflows'

describe('legacy TODO interop', () => {
  it('strips marker, priority cookie, and SCHEDULED/DEADLINE lines on promotion', () => {
    const raw = [
      'DOING [#A] Ship release notes',
      'SCHEDULED: <2026-11-28 Sat>',
      'DEADLINE: <2026-12-01 Tue 17:00>',
      'Extra context note',
    ].join('\n')

    const parsed = parseBlockForPromotion(raw, DEFAULT_SETTINGS, 'MMM do, yyyy')
    expect(parsed).toEqual({
      title: 'Ship release notes',
      marker: 'DOING',
      status: 'In Progress',
      priority: 'High',
      scheduled: '[[Nov 28th, 2026]]',
      due: '[[Dec 1st, 2026]]',
      project: null,
      parentTask: null,
      labels: [],
      inheritedPropertyLines: [],
      remainingBodyLines: ['Extra context note'],
    })
  })

  describe('block properties on promotion (T-21336)', () => {
    const parse = (...lines: string[]) =>
      parseBlockForPromotion(lines.join('\n'), DEFAULT_SETTINGS, 'MMM do, yyyy')

    it('reads built-in properties, which win over the marker, cookie and SCHEDULED/DEADLINE', () => {
      const parsed = parse(
        'TODO [#C] Ship it',
        'SCHEDULED: <2026-11-28 Sat>',
        'DEADLINE: <2026-12-01 Tue>',
        'status:: in review',
        'priority:: urgent',
        'scheduled:: [[Dec 5th, 2026]] 14:00',
        'due:: [[Dec 6th, 2026]]',
        'project:: [[Projects/(P-1) Alpha]]',
        'parent-task:: [[Tasks/(T-3) Parent]]',
        'labels:: backend, [[ux]]'
      )
      expect(parsed).toMatchObject({
        title: 'Ship it',
        status: 'In Review',
        priority: 'Urgent',
        scheduled: '[[Dec 5th, 2026]] 14:00',
        due: '[[Dec 6th, 2026]]',
        project: 'Projects/(P-1) Alpha',
        parentTask: 'Tasks/(T-3) Parent',
        labels: ['backend', 'ux'],
        inheritedPropertyLines: [],
        remainingBodyLines: [],
      })
    })

    it('falls back to the marker, cookie and SCHEDULED/DEADLINE for unusable values', () => {
      const plain = ['DOING [#A] Ship it', 'SCHEDULED: <2026-11-28 Sat>', 'DEADLINE: <2026-12-01 Tue>']
      expect(
        parse(...plain, 'status:: Nope', 'priority:: P0', 'scheduled:: someday', 'due::')
      ).toEqual(parse(...plain))
    })

    it('keeps other properties as written and drops managed, identity and block-only ones', () => {
      const parsed = parse(
        'Call the client',
        'Client:: [[Acme]], [[Beta Corp]]',
        'alias:: acme call',
        'start-date:: [[Dec 5th, 2026]]',
        'estimate::',
        'created:: Jan 1st, 2020 10:00',
        'edited:: Jan 1st, 2020 10:00',
        'status-changed:: Jan 1st, 2020 10:00',
        'clones:: [[Tasks/(T-9) Old]]',
        'title:: Other',
        'task-id:: 9',
        'task-type:: x',
        'id:: 6561f0a0-0000-4000-8000-000000000000',
        'collapsed:: true',
        'heading:: true',
        'background-color:: red',
        'template:: t',
        'template-including-parent:: false',
        'logseq.order-list-type:: number',
        'A note'
      )
      expect(parsed.inheritedPropertyLines).toEqual([
        'Client:: [[Acme]], [[Beta Corp]]',
        'alias:: acme call',
        'start-date:: [[Dec 5th, 2026]]',
        'estimate::',
      ])
      expect(parsed.remainingBodyLines).toEqual(['A note'])
    })

    it('takes the title from the first line that is not a property', () => {
      expect(parse('client:: Acme', 'TODO Call them')).toMatchObject({
        title: 'Call them',
        marker: 'TODO',
        inheritedPropertyLines: ['client:: Acme'],
        remainingBodyLines: [],
      })
      expect(parse('client:: Acme').title).toBe('')
    })

    it('leaves `key:: value` lines of a code block in the body', () => {
      const code = ['```', 'client:: Acme', '```']
      expect(parse('Snippet', ...code, 'effort:: 3')).toMatchObject({
        inheritedPropertyLines: ['effort:: 3'],
        remainingBodyLines: code,
      })
      // A snippet closed on its own line opens no code block.
      expect(parse('Snippet', '```npm test```', 'effort:: 3')).toMatchObject({
        inheritedPropertyLines: ['effort:: 3'],
        remainingBodyLines: ['```npm test```'],
      })
    })
  })

  it('excludes blocks already linked to Tasks/(T-N) from legacy triage', () => {
    expect(isUnpromotedLegacyTodo('TODO Buy milk')).toBe(true)
    expect(isUnpromotedLegacyTodo('WAITING Check PR')).toBe(true)
    expect(isUnpromotedLegacyTodo('DONE Already done')).toBe(false)
    expect(isUnpromotedLegacyTodo('TODO [[Tasks/(T-42) Call dad]]')).toBe(false)
  })

  it('parses linked TODO blocks and replaces markers cleanly', () => {
    const linked = parseLinkedTodoBlock('WAITING [[Tasks/(T-42) Call dad]]')
    expect(linked).toEqual({
      marker: 'WAITING',
      taskLowerName: 'tasks/(t-42) call dad',
      taskOriginalName: 'Tasks/(T-42) Call dad',
    })
    expect(parseLinkedTodoBlock('TODO [[T-1]] [[Tasks/(T-2) A]] [[Tasks/(T-3) B]]')).toBeNull()

    expect(replaceLeadingMarker('TODO [[Tasks/(T-42) Call dad]]', 'DONE')).toBe(
      'DONE [[Tasks/(T-42) Call dad]]'
    )
  })
})
