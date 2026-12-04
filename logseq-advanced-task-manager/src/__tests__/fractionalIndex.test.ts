import { describe, expect, it } from 'vitest'
import {
  compareOrderKeys,
  generateKeyBetween,
  generateNKeysBetween,
  INITIAL_ORDER_KEY,
  sanitizeOrderKey,
} from '../model/fractionalIndex'

function expectAscending(keys: string[]): void {
  for (let i = 1; i < keys.length; i++) {
    expect(keys[i - 1] < keys[i], `${keys[i - 1]} < ${keys[i]}`).toBe(true)
  }
}

describe('generateKeyBetween', () => {
  it('returns the initial key for empty bounds', () => {
    expect(generateKeyBetween(null, null)).toBe(INITIAL_ORDER_KEY)
    expect(INITIAL_ORDER_KEY).toBe('a0')
  })

  it('inserts at the start and end', () => {
    expect(generateKeyBetween(null, 'a0')).toBe('Zz')
    expect(generateKeyBetween('a0', null)).toBe('a1')
    expect(generateKeyBetween('az', null)).toBe('b00')
    expect(generateKeyBetween(null, 'a0V')).toBe('a0')
    expect(generateKeyBetween(null, 'Zz') < 'Zz').toBe(true)
  })

  it('inserts at the midpoint', () => {
    expect(generateKeyBetween('a0', 'a2')).toBe('a1')
    expect(generateKeyBetween('a0', 'a1')).toBe('a0V')
    expect(generateKeyBetween('a0V', 'a1')).toBe('a0l')
    expect(generateKeyBetween('Zz', 'a0')).toBe('ZzV')
    const k = generateKeyBetween('a1', 'a1V')
    expect('a1' < k && k < 'a1V').toBe(true)
  })

  it('keeps start/end key growth logarithmic over 1,000+ sequential inserts', () => {
    let end = generateKeyBetween(null, null)
    let start = end
    const ends = [end]
    const starts = [start]
    for (let i = 0; i < 2000; i++) {
      end = generateKeyBetween(end, null)
      start = generateKeyBetween(null, start)
      ends.push(end)
      starts.unshift(start)
    }
    expectAscending(ends)
    expectAscending(starts)
    expect(end.length).toBeLessThanOrEqual(4)
    expect(start.length).toBeLessThanOrEqual(4)
  })

  it('stays ordered and bounded over 1,000 inserts at the same interior boundary', () => {
    // Always insert right after a fixed key (before the previously inserted key).
    const lo = 'a0'
    let hi = 'a1'
    for (let i = 0; i < 1000; i++) {
      const k = generateKeyBetween(lo, hi)
      expect(lo < k && k < hi).toBe(true)
      hi = k
    }
    // ~log2(62) ≈ 6 inserts per character.
    expect(hi.length).toBeLessThan(200)
  })

  it('never throws or loops on equal / inverted / malformed bounds', () => {
    expect(generateKeyBetween('a1', 'a1') > 'a1').toBe(true)
    expect(generateKeyBetween('a5', 'a1') > 'a5').toBe(true)
    expect(generateKeyBetween('not a key!', null)).toBe(INITIAL_ORDER_KEY)
    expect(generateKeyBetween(null, '')).toBe(INITIAL_ORDER_KEY)
    expect(generateKeyBetween('a10', 'a2')).toBe('a1') // 'a10' is malformed (fraction ends in 0)
  })
})

describe('generateNKeysBetween', () => {
  it('returns n ascending keys inside the bounds', () => {
    for (const [a, b] of [
      [null, null],
      ['a0', null],
      [null, 'a0'],
      ['a0', 'a1'],
      ['a0', 'b10'],
    ] as Array<[string | null, string | null]>) {
      const keys = generateNKeysBetween(a, b, 25)
      expect(keys).toHaveLength(25)
      expectAscending(keys)
      if (a) expect(keys[0] > a).toBe(true)
      if (b) expect(keys[keys.length - 1] < b).toBe(true)
    }
  })

  it('handles n = 0 / 1 and inverted bounds', () => {
    expect(generateNKeysBetween('a0', 'a1', 0)).toEqual([])
    expect(generateNKeysBetween('a0', 'a2', 1)).toEqual(['a1'])
    const keys = generateNKeysBetween('a3', 'a1', 3)
    expectAscending(keys)
    expect(keys[0] > 'a3').toBe(true)
  })

  it('spreads keys evenly so they stay short', () => {
    const keys = generateNKeysBetween('a0', 'a1', 1000)
    expectAscending(keys)
    expect(Math.max(...keys.map((k) => k.length))).toBeLessThanOrEqual(5)
  })
})

describe('sanitizeOrderKey / compareOrderKeys', () => {
  it('accepts well-formed keys and trims them', () => {
    expect(sanitizeOrderKey(' a0V ')).toBe('a0V')
    expect(sanitizeOrderKey('Zz')).toBe('Zz')
    expect(sanitizeOrderKey('b10')).toBe('b10')
  })

  it('rejects malformed keys', () => {
    for (const bad of ['', 'a', 'a00', 'a1 0', '[[a0]]', 'b1', '-a0', 'A' + '0'.repeat(26), null, undefined, {}, 'a0' + 'x'.repeat(300)]) {
      expect(sanitizeOrderKey(bad), String(bad)).toBeNull()
    }
  })

  it('compares by code point, not locale', () => {
    expect(compareOrderKeys('Zz', 'a0')).toBe(-1)
    expect(compareOrderKeys('a0', 'a0')).toBe(0)
    expect(compareOrderKeys('aZ', 'a0')).toBe(1)
    expect(['a1', 'Zz', 'a0V', 'a0'].sort(compareOrderKeys)).toEqual(['Zz', 'a0', 'a0V', 'a1'])
  })
})
