import { describe, expect, it } from 'vitest'
import {
  isUnpromotedLegacyTodo,
  parseBlockForPromotion,
  parseBlockSchedule,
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
      due: '[[Dec 1st, 2026]] 17:00',
      remainingBodyLines: ['Extra context note'],
    })
  })

  it('reads SCHEDULED/DEADLINE lines without assigning them to entity properties', () => {
    expect(
      parseBlockSchedule([
        'Note',
        'SCHEDULED: <2026-11-28 Sat 14:00 .+1d>',
        'DEADLINE: <2026-12-01 Tue>',
        'DEADLINE: <not a date>',
      ])
    ).toEqual({
      scheduled: { date: new Date(2026, 10, 28, 14, 0), hasTime: true, time: '14:00' },
      deadline: { date: new Date(2026, 11, 1), hasTime: false },
      otherLines: ['Note', 'DEADLINE: <not a date>'],
    })
    expect(parseBlockSchedule([])).toEqual({ scheduled: null, deadline: null, otherLines: [] })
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
