# Workspace Agent Instructions

This repository is a multi-project monorepo containing independent sub-projects in top-level directories alongside reference directories. There is **no root `package.json`, workspace manager, or shared lint/CI config**—every sub-project is standalone with its own toolchain and lockfile (`npm`, `yarn`, or `uv`/Python). Always run commands inside the target sub-project directory using its own package manager.

## 1. Sub-Project Discovery & Scope

- **Identify the target sub-project first.** Before editing files or running commands, inspect the relevant top-level directory and read any `AGENTS.md` along the path (especially `<sub-project>/AGENTS.md`).
- **Precedence:** Deeper, more specific `AGENTS.md` files override this root file wherever they conflict.
- **Read-only reference directories:** `logseq-marketplace/` and `logseq-plugin-samples/` are checked-in reference directories. You may read them to inspect Logseq API patterns and examples, but **never modify them** unless explicitly asked.
- **Stay strictly scoped:** Only edit files inside the active sub-project. Do not modify sibling sub-projects, reference directories, or root-level configs unless explicitly asked.

## 2. Logseq Plugin Conventions

- **Target platform:** Logseq plugins in this repo target **Logseq OG** (`@logseq/libs` 0.0.17 / Markdown graphs) unless a sub-project explicitly states otherwise.
- **Cross-platform / graph-scoped state:** State that should travel with a graph across computers and stay isolated per graph (e.g., custom sort orders, saved views, custom statuses, label colors, table schemas) MUST be stored inside the graph as versioned HTML comment metadata (`<!-- <prefix>: {...} -->`) in an owning Markdown page/block—never solely in machine-local `logseq.settings` or `localStorage`. Keep only machine/user UI preferences in `logseq.settings`. Never embed `[[wiki-links]]` inside JSON metadata comments (to prevent phantom Logseq graph backlinks), and escape `-->` sequences inside serialized strings.
- **Preserve plugin contracts:** Do not alter `package.json`'s `logseq` metadata block (`id`, `icon`, `main`, etc.), `useSettingsSchema` keys/defaults, slash commands, macro syntax, block property formats, persisted comment/metadata schemas, or host DOM/CSS hooks unless explicitly asked.
- **Build artifacts:** Keep `dist/` and `node_modules/` gitignored/untracked; verify production builds generate `dist/` cleanly where applicable.

## 3. Maintaining Sub-Project `AGENTS.md` Files

- **New sub-projects:** When scaffolding a new sub-project, create a concise `<sub-project>/AGENTS.md` covering: purpose, tech stack, install/run/build/test/lint commands, key entry points, and any gotchas or overrides to this file.
- **Keep current, not bloated:** Update `<sub-project>/AGENTS.md` when core stack, commands, or architecture change. Record durable facts—never changelogs or temporary task notes.

## 4. Autonomy, Communication & Planning

- Act directly on small, clear, well-scoped tasks.
- Before large, ambiguous, architectural, cross-project, or destructive changes, pause to clarify assumptions or share a brief plan first.
- When a task is complete, communicate the verification steps performed (e.g. `npm run lint`, `npm run test`, `npm run build`, and `npm run typecheck`)  
- Once requirements are satisfied, suggest a simple smoke testing plan to verify the changes.

## 5. Engineering Standards

- **Minimal, scoped diffs:** Match the sub-project's existing conventions, style, and tooling. Avoid drive-by refactors, unrelated formatting, and speculative abstractions.
- **Testing:** Write or update automated tests for non-trivial logic changes in sub-projects that have a test runner (e.g., Vitest in `logseq-notion-table`, `e2e_test.sh` in `LogSeqToObsidian`). For single-file vanilla JS/DOM Logseq plugins without a test runner, do not force a test framework unless introducing non-trivial pure logic; verify with available checks and document manual Logseq smoke tests.
- **UI tests:** Test behavior, not appearance. See [UI Testing](#ui-testing) below.
- **Verification:** Run relevant lint, typecheck, test, or smoke checks in the touched sub-project before finishing. Never claim unverified results; explicitly state what was run and what could not be verified.
- **Build:** Do not build unless explicitly asked to do so.
- **Dependencies & shared config:** Reuse existing libraries and tooling. Keep new dependencies justified, and ask before adding heavy dependencies or changing shared/root configuration.
- **Docs in sync:** Update the sub-project's `README.md` when changes affect its behavior, setup, configuration, CLI, or usage. Document meaningful functionality in the relevant source files, particularly non-obvious runtime behavior, API contracts, data schemas, configuration options, UI hooks, and integration points. Add or update code comments where they clarify intent, explain non-obvious logic, document constraints, or describe expected behavior. Avoid redundant comments that merely restate what the code already makes clear. Documentation must accurately reflect the current implementation.
- **Secrets & hygiene:** Never read, print, hardcode, or commit secrets (`.env`, API keys, tokens, credentials). Clean up or `.gitignore` temporary and generated artifacts.

### UI Testing

A UI test should fail when behavior breaks and survive a harmless restyle or refactor. If it would not, do not write it.

- **Do test:** interaction results (click, keyboard, focus), data written to the graph, whether content is present/hidden/disabled/selected, accessibility roles and labels, and functional regressions.
- **Do not test:** static CSS values (colors, fonts, spacing, sizes, placement), stylesheet text or rule order, exact `className` strings, decorative DOM structure, or large markup snapshots. jsdom has no layout engine, so it cannot verify placement anyway.
- **CSS-only changes, including visual bug fixes:** add no automated test. Cover them in the manual smoke testing plan.
- **Allowed, because they are behavior:**
  - Classes that represent real state (hidden, selected, active). Prefer `aria-*`, `hidden`, or `disabled` when the element already exposes them.
  - Sizes or positions our own code calculates (e.g., label fitting, drag offsets). Prefer testing the calculation as a pure function.
  - Colors that are user data (e.g., a saved label color persists).
- **Existing tests:** Some predate this rule; do not copy them as a pattern. Do not remove or rewrite them as part of other work; a dedicated cleanup is planned. If an intended change breaks one, make the smallest update that gets it passing.

## 6. Git Guardrails

- Never commit, push, merge, rebase, or run destructive git commands (`reset --hard`, `checkout --`, `clean -fd`, `push --force`) unless explicitly asked.
- When asked to commit, stage **only** files in the active sub-project (never `git add -A` or `git add .` at the repo root) and prefix commit messages with the sub-project name (e.g., `<sub-project>: fix parser edge case`).

## 7. Problem Solving & Communication

- Diagnose and fix root causes rather than papering over symptoms or swallowing errors.
- Surface blockers, trade-offs, and assumptions clearly instead of guessing silently.

## 8. Task and Session Naming

When a task includes a `TASK_ID`, that identifier MUST be preserved in all generated session and worktree names. Task ID can be called Story, or Ticket. Format is usually "<TextID>-<NumericID>", for example "PROJ-42" or "F-1.2.1".

Naming conventions:

- **Conversation title:** `<TASK_ID> - <short task description>`
- **Worktree / Git branch:** `<TASK_ID>-<short-kebab-case-description>`

Rules:
- Never omit, abbreviate, or reinterpret the TASK_ID.
- Always put the TASK_ID at the beginning of the name.
- Do not use a semantic summary as a replacement for the identifier.
- Preserve the exact identifier, including periods and other punctuation, in conversation titles.
- For branch/worktree names, preserve the identifier using Git-compatible characters. Replace periods with hyphens if necessary.
- If the TASK_ID is missing, use the existing naming convention.

Examples:

Input:
TASK_ID: S1.2
Change the date datatype to datetime

Expected:
- Conversation: `S1.2 - Change date datatype to datetime`
- Worktree/branch: `S1-2-change-date-datatype-to-datetime`