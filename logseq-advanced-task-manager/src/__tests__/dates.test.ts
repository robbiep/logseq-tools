import { describe, expect, it } from 'vitest'
import {
  formatJournalDateLink,
  formatLogseqDate,
  isDateOverdue,
  isDateToday,
  isDateUpcoming,
  normalizeLogseqStartOfWeek,
  parseOrgScheduleTimestamp,
  parsePlaintextDate,
} from '../model/dates'

describe('dates', () => {
  const ref = new Date(2026, 10, 26) // Thu Nov 26, 2026

  it('formats dates using Logseq preferredDateFormat tokens', () => {
    expect(formatLogseqDate(ref, 'MMM do, yyyy')).toBe('Nov 26th, 2026')
    expect(formatJournalDateLink(ref, 'yyyy-MM-dd')).toBe('[[2026-11-26]]')
  })

  it('parses relative, natural-language, ISO, and journal-link dates', () => {
    expect(parsePlaintextDate('today', ref)?.getDate()).toBe(26)
    expect(parsePlaintextDate('tomorrow', ref)?.getDate()).toBe(27)
    expect(parsePlaintextDate('+3d', ref)?.getDate()).toBe(29)
    expect(parsePlaintextDate('[[Dec 1st, 2026]]', ref)?.getMonth()).toBe(11)
    expect(parsePlaintextDate('2026-12-15', ref)?.getDate()).toBe(15)
    expect(parsePlaintextDate('next monday', ref)?.getDate()).toBe(30)
  })

  it('parses Org SCHEDULED and DEADLINE lines', () => {
    const day = { date: new Date(2026, 11, 3), hasTime: false }
    const timed = { date: new Date(2026, 11, 3, 9, 0), hasTime: true, time: '09:00' }
    expect(parseOrgScheduleTimestamp('<2026-12-03 Thu>')).toEqual(day)
    expect(parseOrgScheduleTimestamp('<2026-12-03>')).toEqual(day)
    expect(parseOrgScheduleTimestamp('<2026-12-03 Thu .+1d>')).toEqual(day)
    expect(parseOrgScheduleTimestamp('<2026-12-03 Thu 09:00>')).toEqual(timed)
    expect(parseOrgScheduleTimestamp('<2026-12-03 Thu 9:00>')).toEqual(timed)
    expect(parseOrgScheduleTimestamp('<2026-12-03 Thu 09:00 .+1d>')).toEqual(timed)
    expect(parseOrgScheduleTimestamp('<2026-12-03 Thu 25:00>')).toEqual(day)
    expect(parseOrgScheduleTimestamp('<2026-02-30 Mon 09:00>')).toBeNull()
    expect(parseOrgScheduleTimestamp('tomorrow')).toBeNull()
  })

  it('calculates overdue/today/upcoming, never overdue when closed', () => {
    expect(isDateOverdue('[[Nov 25th, 2026]]', false, ref)).toBe(true)
    expect(isDateOverdue('[[Nov 25th, 2026]]', true, ref)).toBe(false)
    expect(isDateOverdue('[[Nov 26th, 2026]]', false, ref)).toBe(false)
    expect(isDateToday('[[Nov 26th, 2026]]', ref)).toBe(true)
    expect(isDateUpcoming('[[Nov 28th, 2026]]', ref)).toBe(true)
  })

  it('normalizes Logseq start of week', () => {
    expect(normalizeLogseqStartOfWeek(0)).toBe(1) // Logseq 0 = Monday -> JS 1
    expect(normalizeLogseqStartOfWeek(6)).toBe(0) // Logseq 6 = Sunday -> JS 0
    expect(normalizeLogseqStartOfWeek('monday')).toBe(1)
  })
})
