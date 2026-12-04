/**
 * Fractional indexing (LexoRank-style) keys for the global custom task order (Block 1 `latm` comment `order`, see `latmBlock1.ts`).
 *
 * Pure, zero-dependency. Keys are base-62 strings over `0-9A-Za-z`, whose ASCII order equals
 * digit order, so keys compare with plain code-point comparison (`a < b`), never
 * `localeCompare`. A key is an *integer part* plus an optional *fraction*:
 * - The integer part's head character encodes its length: `a`–`z` are non-negative integers
 *   with 1–26 digits after the head (`a0`, `a1`, … `az`, `b00`, …), `A`–`Z` are negative
 *   integers (`Zz` is just below `a0`). Appending at either end increments/decrements the
 *   integer, so key length grows only logarithmically with repeated start/end inserts.
 * - The fraction (base-62 digits, never ending in `0`) splits the gap between two adjacent
 *   integers; repeated inserts at the same *interior* gap grow by about one character per
 *   six inserts, which is inherent to any dense order.
 *
 * Based on the public-domain (CC0) algorithm by David Greenspan / rocicorp
 * `fractional-indexing`, adapted to never throw on bad bounds (see `generateKeyBetween`).
 */

const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
const ZERO = DIGITS[0]
const LAST_DIGIT = DIGITS[DIGITS.length - 1]
/** The smallest integer part; not a valid key by itself (nothing could sort before it). */
const SMALLEST_INTEGER = 'A' + ZERO.repeat(26)
const KEY_CHARS_RE = /^[0-9A-Za-z]+$/
/** Keys longer than this are rejected on parse (corrupt or hand-edited values). */
const MAX_KEY_LENGTH = 256

/** The key used when there are no bounds at all. */
export const INITIAL_ORDER_KEY = 'a' + ZERO

function digitIndex(ch: string): number {
  return DIGITS.indexOf(ch)
}

function integerLength(head: string): number | null {
  if (head >= 'a' && head <= 'z') return head.charCodeAt(0) - 'a'.charCodeAt(0) + 2
  if (head >= 'A' && head <= 'Z') return 'Z'.charCodeAt(0) - head.charCodeAt(0) + 2
  return null
}

/** Splits a key into integer part and fraction, or `null` when it is malformed. */
function splitKey(key: string): { int: string; frac: string } | null {
  if (!key || !KEY_CHARS_RE.test(key)) return null
  const len = integerLength(key[0])
  if (len === null || len > key.length) return null
  const int = key.slice(0, len)
  const frac = key.slice(len)
  if (int === SMALLEST_INTEGER && !frac) return null
  if (frac.endsWith(ZERO)) return null
  return { int, frac }
}

/**
 * Returns `raw` trimmed when it is a well-formed order key, else `null` (treated as
 * "unranked"). Use for every key read from a page.
 */
export function sanitizeOrderKey(raw: unknown): string | null {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null
  const key = String(raw).trim()
  if (!key || key.length > MAX_KEY_LENGTH) return null
  return splitKey(key) ? key : null
}

/** Code-point comparison of two order keys (`-1`, `0`, `1`). */
export function compareOrderKeys(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

/** Fraction strictly between fractions `a` and `b` (`b === null`: no upper bound). */
function midpoint(a: string, b: string | null): string {
  if (b !== null) {
    // Shared prefix (treating a missing digit of `a` as zero) is copied verbatim.
    let n = 0
    while (n < b.length && (a[n] ?? ZERO) === b[n]) n++
    if (n > 0) return b.slice(0, n) + midpoint(a.slice(n), b.slice(n))
  }
  const da = a ? digitIndex(a[0]) : 0
  const db = b !== null ? digitIndex(b[0]) : DIGITS.length
  if (db - da > 1) {
    return DIGITS[Math.round((da + db) / 2)]
  }
  // Adjacent digits: use `b`'s first digit when `b` continues past it (that prefix is
  // < b and > a), else keep `a`'s digit and recurse into the rest of `a`.
  if (b !== null && b.length > 1) return b.slice(0, 1)
  return DIGITS[da] + midpoint(a.slice(1), null)
}

function incrementInteger(int: string): string | null {
  const head = int[0]
  const digits = int.slice(1).split('')
  let carry = true
  for (let i = digits.length - 1; carry && i >= 0; i--) {
    const d = digitIndex(digits[i]) + 1
    if (d === DIGITS.length) {
      digits[i] = ZERO
    } else {
      digits[i] = DIGITS[d]
      carry = false
    }
  }
  if (!carry) return head + digits.join('')
  if (head === 'Z') return 'a' + ZERO
  if (head === 'z') return null
  const nextHead = String.fromCharCode(head.charCodeAt(0) + 1)
  // Positive integers grow a digit, negative ones lose a digit.
  if (nextHead > 'a') digits.push(ZERO)
  else digits.pop()
  return nextHead + digits.join('')
}

function decrementInteger(int: string): string | null {
  const head = int[0]
  const digits = int.slice(1).split('')
  let borrow = true
  for (let i = digits.length - 1; borrow && i >= 0; i--) {
    const d = digitIndex(digits[i]) - 1
    if (d === -1) {
      digits[i] = LAST_DIGIT
    } else {
      digits[i] = DIGITS[d]
      borrow = false
    }
  }
  if (!borrow) return head + digits.join('')
  if (head === 'a') return 'Z' + LAST_DIGIT
  if (head === 'A') return null
  const nextHead = String.fromCharCode(head.charCodeAt(0) - 1)
  if (nextHead < 'Z') digits.push(LAST_DIGIT)
  else digits.pop()
  return nextHead + digits.join('')
}

function keyAfter(a: string): string {
  const { int, frac } = splitKey(a)!
  const next = incrementInteger(int)
  return next === null ? int + midpoint(frac, null) : next
}

function keyBefore(b: string): string {
  const { int, frac } = splitKey(b)!
  if (int === SMALLEST_INTEGER) return int + midpoint('', frac)
  if (int < b) return int
  const prev = decrementInteger(int)
  // Only `A0…0` cannot be decremented, and it was handled above.
  return prev ?? int + midpoint('', frac)
}

function strictKeyBetween(a: string, b: string): string {
  const sa = splitKey(a)!
  const sb = splitKey(b)!
  if (sa.int === sb.int) return sa.int + midpoint(sa.frac, sb.frac)
  const next = incrementInteger(sa.int)
  if (next !== null && next < b) return next
  return sa.int + midpoint(sa.frac, null)
}

/**
 * Returns a key strictly between `a` and `b` (`a < key < b`): before `b` when `a` is
 * `null`, after `a` when `b` is `null`, `INITIAL_ORDER_KEY` when both are `null`.
 *
 * Never throws and never loops: malformed bounds are treated as `null`, and when
 * `a >= b` (equal or inverted keys, e.g. two machines ranked the same slot) it falls back
 * deterministically to a key after `a`. Callers that need strict placement must pass
 * ordered, distinct bounds (`planCustomOrderMove` in `query.ts` rebalances collisions first).
 */
export function generateKeyBetween(a: string | null, b: string | null): string {
  const lo = a === null ? null : sanitizeOrderKey(a)
  const hi = b === null ? null : sanitizeOrderKey(b)
  if (lo === null && hi === null) return INITIAL_ORDER_KEY
  if (lo === null) return keyBefore(hi!)
  if (hi === null || lo >= hi) return keyAfter(lo)
  return strictKeyBetween(lo, hi)
}

/**
 * Returns `n` ascending keys strictly between `a` and `b` (same bound rules as
 * `generateKeyBetween`). Interior gaps are split by bisection, so keys stay short and
 * evenly spread; open-ended runs step the integer part.
 */
export function generateNKeysBetween(a: string | null, b: string | null, n: number): string[] {
  const count = Math.max(0, Math.floor(n))
  if (count === 0) return []
  const lo = a === null ? null : sanitizeOrderKey(a)
  let hi = b === null ? null : sanitizeOrderKey(b)
  if (lo !== null && hi !== null && lo >= hi) hi = null
  if (count === 1) return [generateKeyBetween(lo, hi)]
  if (hi === null) {
    const out: string[] = []
    let cur = lo
    for (let i = 0; i < count; i++) {
      cur = generateKeyBetween(cur, null)
      out.push(cur)
    }
    return out
  }
  if (lo === null) {
    const out: string[] = []
    let cur: string = hi
    for (let i = 0; i < count; i++) {
      cur = generateKeyBetween(null, cur)
      out.push(cur)
    }
    return out.reverse()
  }
  const mid = Math.floor(count / 2)
  const c = generateKeyBetween(lo, hi)
  return [...generateNKeysBetween(lo, c, mid), c, ...generateNKeysBetween(c, hi, count - mid - 1)]
}
