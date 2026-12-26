import { sanitizeTitleForPageName } from './naming'

/** Punctuation that may separate the leading label from the rest of the title. */
const DELIMITERS = '\\-–—:;,.|/'

/**
 * A title's first word, the delimiters after it, and the rest. A delimiter ends the word only when
 * whitespace follows (`Bug-fix login` starts with `Bug-fix`), except `:` (`bug:X`, but not `http://`).
 * After whitespace, punctuation glued to the next word belongs to that word (`Bug .env`, `Bug --force`),
 * except a single dash, colon or pipe before a letter (`BUG -X`).
 */
const LEADING_WORD_RE = new RegExp(
  `^(\\S+?)(?:[${DELIMITERS}]*\\s+(?:[${DELIMITERS}]+\\s+|[-–—:|](?=\\p{L}))?|:+(?!/))(\\S.*)$`,
  'su'
)
const ONLY_DELIMITERS_RE = new RegExp(`^[\\s${DELIMITERS}]*$`)

/** `word` as the known label equal to it: exact first, else the first one ignoring case (as in the labels picker). */
function findKnownLabel(word: string, knownLabels: ReadonlySet<string>): string | null {
  if (knownLabels.has(word)) return word
  const lower = word.toLowerCase()
  for (const label of knownLabels) {
    if (label.toLowerCase() === lower) return label
  }
  return null
}

/**
 * Autolabeling (T-21290): splits `BUG - Feature X` into the existing label `Bug` and the title
 * `Feature X`. Null when the first word is no known label, or when no usable title would be left.
 * Labels containing spaces never match, since only the first word is compared.
 */
export function extractTitleLabel(
  rawTitle: string,
  knownLabels: ReadonlySet<string>
): { title: string; label: string } | null {
  const trimmed = rawTitle.trim()
  // The whole first word goes first, for labels that contain a delimiter themselves (`type:bug`).
  for (const match of [/^(\S+)\s+(\S.*)$/s.exec(trimmed), LEADING_WORD_RE.exec(trimmed)]) {
    const label = match && findKnownLabel(match[1], knownLabels)
    if (!label) continue
    // Re-split behind the matched word, so both forms drop the same delimiters.
    const title = LEADING_WORD_RE.exec(`x${trimmed.slice(match[1].length)}`)?.[2] ?? match[2]
    if (ONLY_DELIMITERS_RE.test(title) || !sanitizeTitleForPageName(title).sanitized) return null
    return { title, label }
  }
  return null
}
