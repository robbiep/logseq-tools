# logseq-notion-table Agent Instructions

Notion-like interactive tables for **Logseq OG**, backed by standard GFM Markdown. See [README.md](README.md) for features. The root [AGENTS.md](../AGENTS.md) also applies.

## Stack & Commands

TypeScript, Vite, Vitest + `jsdom`, vanilla DOM UI (no framework). Uses `npm`; run from `logseq-notion-table/`:

```bash
npm install
npm run dev
npm run typecheck
npm test
npm run build       # only when asked
```

There is no lint script.

## Key Entry Points

- `src/main.ts`: plugin startup, settings schema, and commands.
- `src/host/`: host DOM observer and page index.
- `src/markdown/`: table parsing, operations, column types, and filters.
- `src/ui/`: table view, pickers, popovers, and dialogs.
- `src/styles.ts`: all plugin CSS.
- `src/__tests__/`: Vitest tests.

## Gotchas

- Do not mutate Logseq's React-owned DOM nodes; enhance the rendered `.table-wrapper` elements around them.
- Persist edits as GFM Markdown via `logseq.Editor.updateBlock`. Column schemas and table state live in the `<!-- nt-schema: ... -->` comment below the table.

## Testing Expectations

- Follow the root [UI Testing](../AGENTS.md#ui-testing) rules: test behavior, not CSS or placement.
- Run `npm run typecheck` and `npm test` before finishing.
