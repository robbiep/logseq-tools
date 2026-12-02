/**
 * JSON serialization for the single-line HTML metadata comments stored on [[Tasks]]
 * (pure, no @logseq/libs or DOM).
 */

const JSON_STRING_LITERAL_RE = /"(?:\\.|[^"\\])*"/g

/**
 * `JSON.stringify` with string contents made safe to embed in `<!-- ... -->`:
 * - `[[` / `]]` become `\u005b\u005b` / `\u005d\u005d`, because Logseq indexes wiki-links
 *   even inside HTML comments;
 * - `-->` becomes `--\u003e`, so a value cannot close the comment early.
 *
 * Only string literals (keys and values) are rewritten: structural brackets such as nested
 * arrays must stay literal to remain valid JSON. `JSON.parse` restores the original strings.
 */
export function stringifyForHtmlComment(payload: unknown): string {
  return JSON.stringify(payload).replace(JSON_STRING_LITERAL_RE, (literal) =>
    literal
      .replace(/\[\[/g, '\\u005b\\u005b')
      .replace(/\]\]/g, '\\u005d\\u005d')
      .replace(/-->/g, '--\\u003e')
  )
}
