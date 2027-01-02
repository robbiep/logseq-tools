import { DESCRIPTION_PLACEHOLDER_TEXT } from './host/descriptionPlaceholder'
import { TABLE_CELL_INSET_PX, TABLE_COLUMN_GAP_PX, tableLayoutCss } from './ui/table'
import { timelineMetricsCss } from './ui/timelineMetrics'

/**
 * Every native section of the main-view page (title, blocks, properties, references, hierarchy),
 * excluding plugin mounts. `.ls-block` is for an empty page's "Click here to edit..." block, which
 * is outside `.page-blocks-inner` and has no class of its own. Prefixed by a route class on the host `<html>` to pre-hide the native
 * page before a plugin view mounts (`TASKS_HUB_ROUTE_CLASS`, `ENTITY_ROUTE_PENDING_CLASS`).
 */
const NATIVE_MAIN_PAGE_SECTIONS =
  '#main-content-container :is(.ls-page-title, .page-title-sizer-wrapper, .page-blocks-inner, .blocks-container, .ls-block, .add-block, .add-button-link-wrap, .page-properties, .references, .page-linked, .page-unlinked, .page-references, .page-hierarchy, .namespaces):not([data-latm-mount] *)'

/** Below 560px the Tasks/Subtasks header row takes its narrow form (Right Sidebar, narrow main panes). */
const TASKS_SECTION_NARROW_QUERY = '@container latm-entity (width < 560px)'

/** The narrow Tasks/Subtasks header row: icon-only Filter, Display and Add buttons (the split chevron stays). */
const TASKS_SECTION_NARROW_RULES = `
.latm-tasks-btn-label {
  display: none;
}

.latm-tasks-controls .latm-btn {
  padding-left: 7px;
  padding-right: 7px;
}

.latm-tasks-controls .latm-split-btn > .latm-btn:last-child {
  padding-left: 4px;
  padding-right: 4px;
}
`

/** List view lists narrower than this (px) take the narrow row form; shared with the row fit and drag ghosts. */
export const TASK_LIST_NARROW_WIDTH_PX = 460

/** Container query of the narrow List view rows; the container is the list itself (`TASK_LIST_CONTAINER_SELECTOR`). */
const TASK_LIST_NARROW_QUERY = `@container latm-task-list (width < ${TASK_LIST_NARROW_WIDTH_PX}px)`

/**
 * The List view lists: a grouped task list, or the Hub's Projects pane body while it shows its List
 * view. Table view lists (`latm-grouped-list-table`) scroll sideways instead.
 */
export const TASK_LIST_CONTAINER_SELECTOR =
  ':is(.latm-grouped-list:not(.latm-grouped-list-table), .latm-proj-list-body)'

/**
 * What the narrow List view hides: the select checkboxes (kept while a selection is active, so
 * click-to-select mode is never invisible), the progress pill (subtasks / project) and the right
 * cluster.
 */
const TASK_LIST_NARROW_HIDDEN_SELECTORS = [
  `${TASK_LIST_CONTAINER_SELECTOR}:not(.latm-has-selection) .latm-row-select`,
  `${TASK_LIST_CONTAINER_SELECTOR} .latm-task-row-left > .latm-progress-pill`,
  `${TASK_LIST_CONTAINER_SELECTOR} .latm-task-row-right`,
] as const

/**
 * The `Add comment` button, hidden in the narrow List view until its row is hovered or focused, so it
 * reserves no room. Only for `(hover: hover)`: a touch screen could never bring it back.
 */
const TASK_LIST_NARROW_ADD_COMMENT_SELECTOR = `${TASK_LIST_CONTAINER_SELECTOR} :is(.latm-task-row, .latm-proj-list-row):not(:hover, :has(:focus-visible)) .latm-row-comments-btn.latm-hover-reveal:not([aria-expanded='true'])`

/**
 * The narrow List view rows: one line, the left cluster shrinks so the title ellipsizes. Scoped by
 * `TASK_LIST_CONTAINER_SELECTOR` (0,3,0 and up) to out-rank the compact and fitted row rules.
 */
export const TASK_LIST_NARROW_RULES = `
${TASK_LIST_NARROW_HIDDEN_SELECTORS.join(',\n')} {
  display: none;
}

@media (hover: hover) {
  ${TASK_LIST_NARROW_ADD_COMMENT_SELECTOR} {
    display: none;
  }
}

/* No checkbox before the subtasks' drag handles, so none before the add-subtask +. */
${TASK_LIST_CONTAINER_SELECTOR}:not(.latm-has-selection) .latm-subtask-quick-add-row {
  --latm-row-select-space: 0px;
}

${TASK_LIST_CONTAINER_SELECTOR} :is(.latm-task-row, .latm-proj-list-row) {
  flex-wrap: nowrap;
}

${TASK_LIST_CONTAINER_SELECTOR} .latm-task-row-left {
  min-width: 0;
  flex: 1 1 0%;
}
`

/**
 * The narrow rules mirrored onto `.latm-drag-overlay.latm-task-list-narrow`: drag ghosts mount on
 * `doc.body`, outside the container query, so `beginDrag` passes the narrow state as a class.
 */
const toNarrowGhostSelector = (sel: string): string => {
  // The whole List-only scope is swapped, so no `:not(.latm-grouped-list-table)` is left on the
  // overlay; what follows it (`:not(.latm-has-selection)`, descendants) carries over.
  if (!sel.startsWith(TASK_LIST_CONTAINER_SELECTOR)) throw new Error(`Unscoped narrow selector: ${sel}`)
  return `.latm-drag-overlay.latm-task-list-narrow${sel.slice(TASK_LIST_CONTAINER_SELECTOR.length)}`
}

const TASK_LIST_NARROW_GHOST_RULES = `
${TASK_LIST_NARROW_HIDDEN_SELECTORS.map(toNarrowGhostSelector).join(',\n')} {
  display: none;
}

@media (hover: hover) {
  ${toNarrowGhostSelector(TASK_LIST_NARROW_ADD_COMMENT_SELECTOR)} {
    display: none;
  }
}

.latm-drag-overlay.latm-task-list-narrow :is(.latm-task-row, .latm-proj-list-row) {
  flex-wrap: nowrap;
  overflow: hidden;
}

.latm-drag-overlay.latm-task-list-narrow .latm-task-row-left {
  min-width: 0;
  flex: 1 1 0%;
}
`

/** Below 350px the Task/Project header takes its compact form (main view and Right Sidebar alike). */
const ENTITY_COMPACT_HEADER_QUERY = '@container latm-entity (width < 350px)'

/**
 * The compact Task/Project header: tighter padding, 18px title, and the `▸ Properties` arrow
 * toggle in place of the pills row and the table toggle (the table shows below it when expanded).
 */
export const ENTITY_COMPACT_HEADER_RULES = `
.latm-entity-header {
  margin: 0 0 10px 0;
  /* Set only by the two-pane layout, where the header must stay level with the rail. */
  padding: var(--latm-header-pad-top, 10px) 12px 10px;
  border-radius: 8px;
  min-width: 0;
  overflow-wrap: anywhere;
}

.latm-identity-row {
  gap: 4px;
  margin-bottom: 6px;
}

.latm-entity-title,
.latm-entity-title-editor {
  font-size: 18px;
}

.latm-title-row {
  margin-bottom: 8px;
}

.latm-header-props {
  --latm-props-label-width: 96px;
  display: block;
  padding-top: 4px;
  border-top: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.22));
}

.latm-props-section-toggle {
  display: flex;
  padding: 2px 0;
}

.latm-subtasks-card {
  margin-top: 6px;
  padding-top: 6px;
}

.latm-tasks-progress .latm-tasks-progress-track {
  flex-basis: 44px;
}

.latm-header-props-toggle-cell,
.latm-header-props[data-latm-header-props="collapsed"] > .latm-header-props-main {
  display: none;
}

.latm-header-props[data-latm-header-props="expanded"] > .latm-header-props-main {
  margin-top: 6px;
}
`

/**
 * The Wide layout, gated on `.latm-entity-wide`: `PageViewsManager` toggles it on
 * `#main-content-container` from a `ResizeObserver` (`>= 860px`). Not a container query: that would
 * need `container-type` on the host's container, whose layout containment breaks `position: fixed`
 * overlays and stacking.
 *
 * - The header's side panel button is shown.
 * - With the side panel open (`.latm-entity-side-panel`), `.latm-entity-page` becomes a two-column
 *   grid: the page's own children flow in column 1, the `entity-rail` mount is sticky in column 2.
 *   The rail holds the actions, Properties and Details, so the header hides its own.
 *
 * Toggling the panel or crossing 860px only changes which rules apply; nothing re-renders.
 */
const ENTITY_WIDE_RULES = `
.latm-entity-main-container.latm-entity-wide.latm-entity-side-panel .cp__sidebar-main-content {
  width: 100%;
  max-width: min(1000px, 100%);
}

.latm-entity-main-container.latm-entity-wide.latm-entity-side-panel .latm-entity-page,
.latm-entity-main-container.latm-entity-wide.latm-entity-side-panel .latm-entity-page .page-inner {
  max-width: 100%;
}

/* Wide Mode (T-21304): Logseq's own Wide Mode width, as on pages without the side panel. */
.ls-wide-mode .latm-entity-main-container.latm-entity-wide.latm-entity-side-panel .cp__sidebar-main-content,
.is-wide-mode .latm-entity-main-container.latm-entity-wide.latm-entity-side-panel .cp__sidebar-main-content,
.latm-entity-main-container.latm-entity-wide.latm-entity-side-panel .cp__sidebar-main-content.wide {
  max-width: min(1280px, 100%);
}

.latm-entity-wide .latm-entity-page .latm-header-props-toggle-cell .latm-side-panel-toggle {
  display: inline-flex;
}

.latm-entity-wide .latm-entity-page.latm-entity-side-panel {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 295px;
  grid-template-rows: repeat(16, max-content) 1fr;
  column-gap: 28px;
  align-items: start;
  /* Shared by the header card and the rail body so their first rows stay level. */
  --latm-header-pad-top: 16px;
}

.latm-entity-wide .latm-entity-page.latm-entity-side-panel > :not([data-latm-mount="entity-rail"]) {
  grid-column: 1;
  min-width: 0;
}

.latm-entity-wide .latm-entity-page.latm-entity-side-panel > [data-latm-mount="entity-rail"] {
  display: flex;
  grid-column: 2;
  /* Through the trailing 1fr track, which absorbs excess rail height (no gaps in column 1). */
  grid-row: 1 / -1;
  align-self: start;
  /* Non-zero would push the rail down at rest when .page starts near the scrollport top. */
  position: sticky;
  top: 0;
}

/* Level with the header's identity row: its top padding plus the card's 1px border. */
.latm-entity-wide .latm-entity-page.latm-entity-side-panel [data-latm-mount="entity-rail"] .latm-rail-body {
  margin-top: calc(var(--latm-header-pad-top) + 1px);
}

.latm-entity-wide .latm-entity-page.latm-entity-side-panel .latm-entity-header .latm-identity-row {
  min-height: 24px;
}

.latm-entity-wide .latm-entity-page.latm-entity-side-panel [data-latm-mount="entity-rail"] .latm-side-panel-toggle {
  display: inline-flex;
}

.latm-entity-wide .latm-entity-page.latm-entity-side-panel .latm-entity-header .latm-page-info-btn,
.latm-entity-wide .latm-entity-page.latm-entity-side-panel .latm-entity-header .latm-entity-menu-btn,
.latm-entity-wide .latm-entity-page.latm-entity-side-panel .latm-entity-header .latm-header-props {
  display: none;
}

.latm-entity-wide .latm-entity-page.latm-entity-side-panel .latm-entity-header .latm-subtasks-card {
  padding-top: 0;
  border-top: none;
}
`

export const STYLES = `
/* ==========================================================================
   logseq-advanced-task-manager scoped styles (.latm-*)
   Uses Logseq CSS custom properties for native light/dark theme integration.
   ========================================================================== */

.latm-native-ref-hidden {
  display: none !important;
}

.latm-hidden-native-title .ls-page-title,
.latm-hidden-native-title .page-title-sizer-wrapper,
.latm-hidden-native-title > .title {
  display: none !important;
}

/* U-19: Task/Project Block 1 (page properties) shown as a Linked/Unlinked Reference
   (marked by host/referenceProps.ts); the entity pill header stays. */
.latm-ref-props-hidden {
  display: none !important;
}

/* T-21261: child Tasks left out of a Task/Project page's Linked References, and Logseq's count
   while the corrected one is shown (host/linkedReferences.ts). */
.latm-references-hidden,
.latm-reference-count-hidden {
  display: none !important;
}

/* T-21183.4: the native "## Comments" block in the outliner of its own Task/Project page, shown
   by the Comments section instead (host/commentsBlock.ts). Never in another view of the block. */
.latm-hidden-comments-block:not(:is(.references, .embed-page, .embed-block, .custom-query) *) {
  display: none !important;
}

/* U-116: "T-2 cloned as" before a clone's pill in its source's Linked References
   (host/cloneIndicators.ts). The flex line keeps both on one row; a long pill title truncates.
   \`!important\`: the parent is Logseq's page-preview (Tippy) wrapper, which has an inline
   \`display: inline\`. The 4px gap plus the pill's own 2px margin matches the prefix's 6px. */
.references :has(> .latm-clone-indicator) {
  display: inline-flex !important;
  align-items: center;
  gap: 4px;
  max-width: 100%;
}

.latm-clone-indicator {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
  white-space: nowrap;
  color: var(--ls-primary-text-color, inherit);
}

/* Hide native page properties on Task & Project pages (main view & right sidebar) */
.latm-hide-page-props :is(.page-blocks-inner, .sidebar-item-content) .pre-block:not(.ls-block .ls-block):not(.embed-page .pre-block):not(.references .pre-block),
.latm-hide-page-props :is(.page-blocks-inner, .sidebar-item-content) .page-properties:not(.ls-block .ls-block .page-properties):not(.embed-page .page-properties):not(.references .page-properties),
.latm-hide-page-props .latm-hidden-raw-props-block,
.latm-hide-raw-props .page-blocks-inner > :is(.ls-block:first-child, div > .ls-block:first-child),
.latm-hide-raw-props .latm-hidden-raw-props-block {
  display: none !important;
}

.latm-hide-page-props :is(.page-blocks-inner, .sidebar-item-content) .ls-block:not(.ls-block .ls-block):not(.embed-page .ls-block):not(.references .ls-block):has(> :not(.block-children-container) .page-properties:not(.embed-page .page-properties)) {
  display: none !important;
}

/* U-94: "Add description..." on Task/Project pages with no body content beyond Block 1
   (host/descriptionPlaceholder.ts). Visual only: a pseudo-element on the blank first body
   block (Logseq's own click-to-edit still applies), or a plugin row when there is no body
   block, which replaces Logseq's "+" add button beside it. The text and the block's bullet
   show only while no block of the page is being edited: Logseq swaps .block-content for the
   editor, and on Enter / click-away it re-renders the blank block before the new block's editor
   moves the page out of the empty state, which would otherwise flash the text for a frame. */
.page-blocks-inner:not(:has(.editor-wrapper)) .ls-block.latm-description-empty .block-content::before {
  content: '${DESCRIPTION_PLACEHOLDER_TEXT}';
  color: var(--ls-primary-text-color, currentColor);
  opacity: 0.35;
  cursor: text;
}

.page-blocks-inner:not(:has(.editor-wrapper)) .ls-block.latm-description-empty .bullet-container {
  visibility: hidden;
}

[data-latm-mount="description-placeholder"] ~ .add-button-link-wrap {
  display: none !important;
}

.latm-description-placeholder {
  /* Same box as a Logseq OG .ls-block; inner layout comes from OG's global
     .block-control-wrap / .block-control / .bullet-container rules. */
  min-height: 24px;
  padding: 2px 0;
  border-bottom: 1px solid transparent;
  cursor: text;
  outline: none;
}

/* The row sits beside .page-blocks-inner, which Logseq OG shifts left 20px in the main view
   only (inline style; 0 in the Right Sidebar and with the fold button on the right): match it so
   the text lines up with block text. */
#main-content-container [data-latm-mount="description-placeholder"] {
  margin-left: -20px;
}

main.ls-fold-button-on-right #main-content-container [data-latm-mount="description-placeholder"] {
  margin-left: 0;
}

/* Fold-button-on-right mode renders no fold control for a childless block. */
main.ls-fold-button-on-right [data-latm-mount="description-placeholder"] .block-control {
  display: none;
}

.latm-description-placeholder .bullet-container {
  visibility: hidden;
}

.latm-description-placeholder-body {
  display: flex;
  align-items: center;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 24px;
}

.latm-description-placeholder-text {
  color: var(--ls-primary-text-color, currentColor);
  opacity: 0.35;
}

/* Hidden from the press (:active) and, once a click / Enter starts the edit, until the row is
   gone (activating class), so it never flashes back while the block is added and opened.
   Keyboard focus alone only shows a focus ring. */
.latm-description-placeholder:active .latm-description-placeholder-text,
.latm-description-placeholder.latm-description-placeholder-activating .latm-description-placeholder-text {
  visibility: hidden;
}

.latm-description-placeholder:focus-visible {
  outline: 2px solid var(--ls-active-primary-color, #3b82f6);
  outline-offset: 2px;
  border-radius: 4px;
}

/* Hide native Logseq Hierarchy section on Tasks Management, Task, and Project pages */
.latm-hide-hierarchy .page-hierarchy,
.latm-hide-hierarchy .page-hierarchy-links,
.latm-hide-hierarchy .cp__page-hierarchy,
.latm-hide-hierarchy .latm-hidden-hierarchy-section {
  display: none !important;
}

/* Hide native page references and block editor on [[Tasks]] Management Page */
.latm-hub-page .references,
.latm-hub-page .page-linked,
.latm-hub-page .page-unlinked,
.latm-hub-page .page-references,
.latm-hub-page .references-blocks,
.latm-hub-page .page-blocks-inner,
.latm-hub-page .blocks-container:not([data-latm-mount] .blocks-container),
.latm-hub-page .ls-block:not([data-latm-mount] .ls-block),
.latm-hub-page .add-block,
.latm-hub-page .add-button-link-wrap,
.latm-hub-page .page-properties,
.latm-hub-page .ls-page-title,
.latm-hub-page .page-title-sizer-wrapper,
.latm-hub-page .page-hierarchy,
.latm-hub-page .namespaces,
.latm-hub-main-container .references,
.latm-hub-main-container .page-linked,
.latm-hub-main-container .page-unlinked,
.latm-hub-main-container .page-references,
.latm-hub-main-container .references-blocks,
.latm-hub-main-container .page-blocks-inner,
.latm-hub-main-container .add-block,
.latm-hub-main-container .add-button-link-wrap,
.latm-hub-main-container .page-properties,
#right-sidebar .sidebar-item:has(.sidebar-item-header a.page-ref[data-ref="tasks hub" i]) :is(.page-blocks-inner, .add-block, .add-button-link-wrap, .references, .page-linked, .page-unlinked, .page-hierarchy) {
  display: none !important;
}

/* Pre-hide Logseq's native page from the first frame of the route (html classes set
   synchronously from the URL hash), so it never flashes before the plugin view mounts:
   [[Tasks Hub]] for the whole route, Task/Project pages until their detail view is mounted. */
html.latm-tasks-hub-route ${NATIVE_MAIN_PAGE_SECTIONS},
html.latm-entity-route-pending ${NATIVE_MAIN_PAGE_SECTIONS} {
  display: none !important;
}

.latm-hub-page,
.latm-hub-main-container {
  cursor: default;
}

/* Same width with and without Wide Mode, whose own cap is also 1280px (T-21304). */
.latm-hub-main-container .cp__sidebar-main-content {
  width: 100%;
  max-width: min(1280px, 100%);
}

.latm-hub-main-container .latm-hub-page,
.latm-hub-main-container .latm-hub-page .page-inner {
  max-width: 100%;
}

/* The Wide layout's right rail (ui/entityRail.ts), shown by ENTITY_WIDE_RULES. */
[data-latm-mount="entity-rail"] {
  display: none;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
  max-height: calc(100vh - 96px);
  overflow-y: auto;
  overscroll-behavior: contain;
  font-size: 12px;
  color: var(--ls-primary-text-color, inherit);
}

.latm-rail-body {
  --latm-props-label-width: 96px;
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
  padding-left: 20px;
  border-left: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.25));
}

/* Heading (left) and actions (right) on one 24px row, level with the header's identity row. */
.latm-rail-props-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 24px;
  margin-bottom: 6px;
}

.latm-rail-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
  min-height: 24px;
}

.latm-rail-actions .latm-entity-menu-btn {
  flex-shrink: 0;
  height: 24px;
  min-width: 24px;
  padding: 0 4px;
}

.latm-rail-heading {
  padding: 0 6px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--ls-secondary-text-color, #64748b);
}

.latm-rail-details {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 12px 6px 0;
  border-top: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.2));
}

.latm-rail-details .latm-rail-heading {
  padding: 0 0 2px;
}

.latm-rail-details .latm-page-info-row-clones {
  padding-top: 4px;
  border-top: none;
}

/* ---------- Inline Task & Project Pills ---------- */
.latm-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 1px 7px 1px 5px;
  margin: 0 2px;
  border-radius: 6px;
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.14));
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.28));
  color: var(--ls-primary-text-color, inherit);
  font-size: 0.9em;
  line-height: 1.45;
  vertical-align: baseline;
  cursor: pointer;
  user-select: none;
  transition: background 0.12s ease, border-color 0.12s ease;
  /* Never wider than the line box: when space is tight the title (the only shrinkable
     part) truncates with an ellipsis, and the fixed controls below keep their size. */
  max-width: 100%;
  min-width: 0;
  box-sizing: border-box;
}

/* U-88: Linked/Unlinked References (main view and Right Sidebar) nest pills (group headers,
   inline links in referenced blocks) inside Logseq's flex rows, whose items default to
   \`min-width: auto\` and so grow to the pill's full nowrap title instead of shrinking with
   the reference card. Letting every reference container that holds a pill shrink makes the
   pill's \`max-width: 100%\` resolve against the card's real width, so the title truncates
   instead of overflowing the card or pane. \`min-width: 0\` is already the value for
   non-flex/grid boxes, so wide layouts are unchanged. The one-line comments
   (.latm-ref-comment) are nowrap text too and need the same. */
.references:has(.latm-pill, .latm-ref-comment),
.references :has(.latm-pill, .latm-ref-comment) {
  min-width: 0;
}

.latm-pill:hover {
  background: var(--ls-quaternary-background-color, rgba(148, 163, 184, 0.22));
  border-color: var(--ls-link-text-color, #3b82f6);
}

.latm-pill-project {
  background: color-mix(in srgb, var(--ls-link-text-color, #3b82f6) 10%, var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.14)));
  border-color: color-mix(in srgb, var(--ls-link-text-color, #3b82f6) 30%, var(--ls-border-color, rgba(148, 163, 184, 0.3)));
}

.latm-pill-status-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  padding: 2px;
  margin: 0;
  border: none;
  background: transparent;
  cursor: pointer;
  border-radius: 999px;
  line-height: 1;
  transition: background 0.12s ease, box-shadow 0.12s ease, transform 0.1s ease;
}

.latm-pill-status-btn:hover {
  background: var(--ls-primary-background-color, rgba(255, 255, 255, 0.85));
  box-shadow:
    inset 0 0 0 1px var(--ls-border-color, rgba(148, 163, 184, 0.4)),
    0 0 3px 1px color-mix(in srgb, var(--ls-link-text-color, #3b82f6) 28%, transparent);
}

.latm-pill-status-btn:active {
  transform: scale(0.94);
}

.latm-pill-status-btn:focus-visible {
  outline: none;
  background: var(--ls-primary-background-color, rgba(255, 255, 255, 0.85));
  box-shadow: inset 0 0 0 1px var(--ls-link-text-color, #3b82f6);
}

/* Display-only status in a pill without buttons; same box as .latm-pill-status-btn. */
.latm-pill-status-icon {
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  padding: 2px;
  line-height: 1;
}

.latm-pill-project-icon {
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  color: var(--ls-link-text-color, #3b82f6);
}

.latm-pill-ticket {
  display: inline-flex;
  align-items: center;
  padding: 0 5px;
  border-radius: 4px;
  background: var(--ls-primary-background-color, rgba(148, 163, 184, 0.16));
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.28));
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 0.8em;
  font-weight: 600;
  line-height: 1.35;
  color: var(--ls-secondary-text-color, #64748b);
  flex-shrink: 0;
}

.latm-pill-project .latm-pill-ticket {
  color: var(--ls-link-text-color, #3b82f6);
  border-color: color-mix(in srgb, var(--ls-link-text-color, #3b82f6) 30%, var(--ls-border-color, rgba(148, 163, 184, 0.3)));
}

.latm-pill-title {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.latm-pill-completed {
  opacity: 0.68;
}

.latm-pill-completed .latm-pill-title {
  text-decoration: line-through;
}

.latm-pill-edit-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  padding: 2px;
  margin: 0 -2px 0 1px;
  border: none;
  background: transparent;
  color: var(--ls-secondary-text-color, #64748b);
  cursor: pointer;
  border-radius: 4px;
  line-height: 1;
  opacity: 0.55;
  transition: opacity 0.12s ease, background 0.12s ease, color 0.12s ease;
}

.latm-pill:hover .latm-pill-edit-btn,
.latm-pill:focus-within .latm-pill-edit-btn {
  opacity: 0.9;
}

.latm-pill-edit-btn:hover,
.latm-pill-edit-btn:focus-visible {
  opacity: 1 !important;
  background: var(--ls-primary-background-color, rgba(255, 255, 255, 0.85));
  color: var(--ls-link-text-color, #3b82f6);
  outline: none;
}

.latm-rename-popover {
  min-width: 260px;
  max-width: 340px;
}

.latm-rename-popover-body {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
}

.latm-rename-error {
  font-size: 12px;
  color: #ef4444;
}

.latm-popover-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
}

/* ---------- Duplicate Ticket Conflict Banner & Modal ---------- */
.latm-conflict-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 14px;
  margin: 0 18px 8px;
  border-radius: 8px;
  border: 1px solid rgba(245, 158, 11, 0.45);
  background: color-mix(in srgb, #f59e0b 10%, var(--ls-secondary-background-color, rgba(245, 158, 11, 0.08)));
  font-size: 16px;
}

.latm-conflict-banner-text {
  color: var(--ls-primary-text-color, inherit);
  font-weight: 500;
}

.latm-conflict-desc {
  margin: 0 0 14px 0;
  font-size: 13.5px;
  line-height: 1.5;
}

.latm-conflict-actions {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

/* ---------- Search Result & Autocomplete Enhancements ---------- */
.latm-search-status-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  line-height: 1;
  flex-shrink: 0;
}

.latm-search-result {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  max-width: 100%;
  vertical-align: middle;
}

.latm-search-result-project .latm-pill-ticket {
  color: var(--ls-link-text-color, #3b82f6);
  border-color: color-mix(in srgb, var(--ls-link-text-color, #3b82f6) 30%, var(--ls-border-color, rgba(148, 163, 184, 0.3)));
}

.latm-search-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.latm-search-result-completed {
  opacity: 0.7;
}

.latm-search-result-completed .latm-search-title {
  text-decoration: line-through;
}

.latm-search-breadcrumb {
  gap: 4px;
  cursor: pointer;
}

.latm-search-breadcrumb .latm-pill-ticket {
  font-size: 0.9em;
  padding: 0 4px;
}

.latm-ac-result {
  gap: 5px;
}

/* ---------- Hover Tooltip ---------- */
.latm-tooltip {
  position: fixed;
  z-index: 9999;
  min-width: 170px;
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--ls-primary-background-color, #ffffff);
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.35));
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.18);
  color: var(--ls-primary-text-color, #1e293b);
  font-size: 12px;
  pointer-events: none;
}

.latm-tooltip-row {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  padding: 2px 0;
}

.latm-tooltip-key {
  color: var(--ls-secondary-text-color, #64748b);
}

.latm-tooltip-val {
  font-weight: 500;
}

.latm-text-danger {
  color: #ef4444 !important;
}

/* ---------- Popovers ---------- */
.latm-popover {
  position: fixed;
  z-index: 10050;
  min-width: 200px;
  max-width: 300px;
  background: var(--ls-primary-background-color, #ffffff);
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.35));
  border-radius: 10px;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.22);
  color: var(--ls-primary-text-color, #1e293b);
  font-size: 16px;
  /* Scrolls as a whole only in a window too short for it (margins of ui/popoverPosition.ts). */
  max-height: calc(100vh - 20px);
  overflow: hidden auto;
  outline: none;
}

/* A picker opened from a pill in a comment. \`:where\` lets the higher tiers below still win. */
:where(.latm-comments-popover) ~ .latm-popover {
  z-index: 10060;
}

.latm-popover-header {
  padding: 8px 12px 6px;
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--ls-secondary-text-color, #64748b);
  border-bottom: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.2));
}

/* F1.6: property dialog filter / open-page buttons (header bar and labels rows). */
.latm-prop-actions-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.latm-prop-actions {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}

.latm-prop-action-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  margin: 0;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--ls-secondary-text-color, #64748b);
  cursor: pointer;
  text-transform: none;
}

.latm-prop-action-btn:hover,
.latm-prop-action-btn:focus-visible {
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.16));
  color: var(--ls-link-text-color, #3b82f6);
  outline: none;
}

.latm-popover-item-row {
  display: flex;
  align-items: center;
  gap: 2px;
  padding-right: 4px;
}

.latm-popover-item-row > .latm-popover-item {
  flex: 1 1 auto;
  min-width: 0;
}

.latm-prop-select-head {
  border-bottom: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.2));
}

.latm-prop-select-head > .latm-prop-select-title {
  border-bottom: none;
  padding-bottom: 2px;
}

.latm-prop-current-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 8px 6px 12px;
}

.latm-prop-current-value {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1 1 auto;
  /* U-37: same size as the option items in the dialog body (.latm-popover-item) and the
     same weight as the selected one (.latm-popover-item-selected). */
  font-size: 16px;
  font-weight: 600;
  overflow: hidden;
  white-space: nowrap;
  color: var(--ls-primary-text-color, #0f172a);
}

/* F1.6: header labels button holding the colored label chips. U-69: one line, fitted by
   ui/headerLabelsFit.ts to the room left on its meta row (inline max-width); chips keep their
   width except the last one (.latm-label-pill-shrink), which ellipsizes if the fit is off by a
   few px, and the shared +N badge never shrinks. Never wider than the bar (narrow sidebars).
   The fit reads gap, chip/badge padding + border and chip font size from these rules at runtime;
   the HEADER_* fallbacks in ui/headerLabelsFit.ts mirror them for when no element is rendered. */
.latm-meta-pill-labels {
  flex-wrap: nowrap;
  gap: 5px;
  min-width: 0;
  max-width: 100%;
  box-sizing: border-box;
  overflow: hidden;
}

.latm-meta-pill-labels > svg {
  flex-shrink: 0;
}

.latm-meta-pill-labels .latm-label-chip {
  flex: 0 0 auto;
  min-width: 0;
  padding-block: 2px;
  line-height: 1.2;
  white-space: nowrap;
  cursor: inherit;
}

.latm-meta-pill-labels .latm-label-chip.latm-label-pill-shrink {
  flex: 0 1 auto;
  max-width: 100%;
}

.latm-meta-pill-labels .latm-labels-more-btn {
  flex: 0 0 auto;
  cursor: inherit;
}

.latm-popover-search-wrap {
  padding: 8px;
  border-bottom: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.2));
}

.latm-popover-search {
  width: 100%;
  box-sizing: border-box;
  padding: 6px 9px;
  border-radius: 6px;
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.35));
  background: var(--ls-secondary-background-color, #f8fafc);
  color: var(--ls-primary-text-color, #1e293b);
  font-size: 16px;
  outline: none;
}

.latm-popover-search:focus {
  border-color: var(--ls-link-text-color, #3b82f6);
}

.latm-popover-list {
  padding: 4px;
  max-height: 260px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.latm-popover-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 7px 10px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--ls-primary-text-color, inherit);
  font-size: 16px;
  text-align: left;
  cursor: pointer;
}

.latm-popover-item:hover,
.latm-popover-item-active {
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.16));
}

/* U-66: while the arrow keys drive the highlight, a row under a resting mouse doesn't look hovered. */
[data-latm-kbd-nav] .latm-popover-item:hover:not(.latm-popover-item-active),
[data-latm-kbd-nav] .latm-page-ac-item:hover:not(.latm-page-ac-selected) {
  background: transparent;
}

.latm-popover-item-selected {
  font-weight: 600;
}

.latm-popover-item-label {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.latm-popover-item-check {
  color: var(--ls-link-text-color, #3b82f6);
  display: inline-flex;
}

.latm-popover-divider {
  height: 1px;
  margin: 4px 0;
  background: var(--ls-border-color, rgba(148, 163, 184, 0.2));
}

/*
 * T-21259: the pickers that list projects, tasks or pages are wider than other popovers, so long
 * names stay readable. The 20px is the 10px viewport margin of positionAnchoredElement, twice.
 */
.latm-popover:is(.latm-project-picker, .latm-task-link-picker, .latm-cprop-node-popover) {
  box-sizing: border-box;
  width: 480px;
  max-width: calc(100vw - 20px);
}

/* U-25: Project / Task page task-linking popover (ui/taskLinkPicker.ts): its rows also hold a project tag. */
.latm-popover.latm-task-link-picker {
  width: 560px;
}

/* The title and the search field read as one block: no divider, one small gap. */
.latm-task-link-picker > .latm-popover-header {
  padding-bottom: 0;
  border-bottom: none;
}

.latm-task-link-picker > .latm-popover-header + .latm-popover-search-wrap {
  padding-top: 6px;
}

/* Long lists scroll: rows keep their height instead of shrinking to fit. (Not the Selected rows'
   items: they shrink in width to leave room for the remove button.) */
:is(.latm-task-link-picker, .latm-parent-task-picker) .latm-popover-list > .latm-popover-item {
  flex-shrink: 0;
}

.latm-task-link-project {
  flex-shrink: 0;
  max-width: 40%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  color: var(--ls-secondary-text-color, #64748b);
}

/* The option picker's message for a list without rows, and its pinned create row. */
.latm-option-empty {
  padding: 8px 10px;
  font-size: 13px;
  color: var(--ls-secondary-text-color, #64748b);
}

.latm-option-pinned-create {
  padding: 4px;
  border-top: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.2));
}

.latm-context-menu {
  min-width: 210px;
}

.latm-context-menu-section + .latm-context-menu-section {
  border-top: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.2));
}

.latm-context-menu .latm-popover-item {
  font-size: 14px;
}

.latm-context-menu .latm-popover-item:focus-visible {
  outline: none;
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.16));
}

.latm-popover-section-label {
  padding: 5px 10px 2px;
  font-size: 10.5px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--ls-secondary-text-color, #64748b);
  user-select: none;
}

/* Status picker groups (T-21293). With more than 9 statuses, ui/statusPopover.ts sets the height that shows 9 (T-21300). */
.latm-status-popover .latm-popover-list {
  max-height: min(var(--latm-status-rows-height, 60vh), 60vh);
}

.latm-status-popover-group {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

/* ---------- Option picker Selected section (U-17; every openOptionPicker, T-21262) ---------- */
.latm-labels-selected {
  border-bottom: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.2));
}

.latm-labels-selected-header {
  gap: 8px;
  border-bottom: none;
  padding-bottom: 2px;
}

.latm-labels-selected-count {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.latm-labels-clear-btn {
  flex-shrink: 0;
  padding: 1px 6px;
  margin: -2px -4px -2px 0;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--ls-secondary-text-color, #64748b);
  font-size: 11px;
  font-weight: 500;
  text-transform: none;
  letter-spacing: normal;
  cursor: pointer;
}

.latm-labels-clear-btn:hover,
.latm-labels-clear-btn:focus-visible {
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.16));
  color: var(--ls-link-text-color, #3b82f6);
  outline: none;
}

/* openOptionPicker sets both scroll areas' max-height inline, padding included. */
.latm-labels-selected-body,
.latm-option-picker .latm-popover-list {
  box-sizing: border-box;
}

.latm-labels-selected-row > .latm-popover-item {
  cursor: default;
  background: transparent;
}

.latm-labels-selected-body {
  overflow-y: auto;
  padding: 0 4px 4px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

/* A .latm-prop-action-btn that stays neutral on hover. */
.latm-labels-remove-btn {
  flex-shrink: 0;
}

.latm-labels-remove-btn:hover,
.latm-labels-remove-btn:focus-visible {
  color: var(--ls-primary-text-color, #1e293b);
}

/*
 * Scroll shadows (ui/scrollShadows.ts): inset shadows on the container itself, so rows never shift.
 * Both are always declared and only their colors change: transitions pair shadow-list entries by
 * position, so a list growing from one entry to two would animate the bottom shadow upward.
 */
.latm-scroll-shadows {
  --latm-scroll-shadow-up: rgba(0, 0, 0, 0);
  --latm-scroll-shadow-down: rgba(0, 0, 0, 0);
  box-shadow:
    inset 0 10px 8px -8px var(--latm-scroll-shadow-up),
    inset 0 -10px 8px -8px var(--latm-scroll-shadow-down);
  transition: box-shadow 120ms ease;
}

.latm-scroll-shadows[data-latm-scroll-up] {
  --latm-scroll-shadow-up: rgba(0, 0, 0, 0.18);
}

.latm-scroll-shadows[data-latm-scroll-down] {
  --latm-scroll-shadow-down: rgba(0, 0, 0, 0.18);
}

/* ---------- Date Picker Popover ---------- */
.latm-date-popover {
  width: 264px;
  padding-bottom: 8px;
}

.latm-dp-input-wrap {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 8px 10px;
  border-bottom: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.2));
}

.latm-dp-input {
  flex: 1 1 auto;
  min-width: 0;
  box-sizing: border-box;
  padding: 6px 8px;
  border-radius: 6px;
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.35));
  background: var(--ls-secondary-background-color, #f8fafc);
  color: var(--ls-primary-text-color, inherit);
  font-size: 12.5px;
  outline: none;
}

.latm-dp-input:focus {
  border-color: var(--ls-link-text-color, #3b82f6);
}

.latm-dp-input-wrap [data-latm-date-clear][hidden] {
  display: none;
}

.latm-dp-input-wrap .latm-prop-actions[hidden] {
  display: none;
}

/* Time field: its list lies over the calendar, so the popover never changes size. */
.latm-dp-time {
  position: relative;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  border-bottom: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.2));
}

.latm-dp-time > svg {
  flex: none;
  color: var(--ls-secondary-text-color, #64748b);
}

.latm-dp-time-input[aria-invalid='true'] {
  border-color: #ef4444;
}

.latm-dp-time [data-latm-time-clear][hidden],
.latm-dp-time-list[hidden] {
  display: none;
}

.latm-dp-time-list {
  position: absolute;
  z-index: 1;
  top: calc(100% - 2px);
  left: 10px;
  right: 10px;
  max-height: 200px;
  overflow-y: auto;
  overscroll-behavior: contain;
  box-sizing: border-box;
  padding: 4px;
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.35));
  border-radius: 8px;
  background: var(--ls-primary-background-color, #ffffff);
  box-shadow: 0 8px 20px rgba(0, 0, 0, 0.2);
}

.latm-dp-time-list > .latm-popover-item {
  padding: 5px 8px;
  font-size: 12.5px;
}

.latm-dp-cal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 10px 4px;
}

.latm-dp-month-title {
  font-weight: 600;
  font-size: 16px;
}

.latm-dp-nav-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--ls-secondary-text-color, #64748b);
  cursor: pointer;
}

.latm-dp-nav-btn:hover {
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.18));
  color: var(--ls-primary-text-color, inherit);
}

.latm-dp-weekdays,
.latm-dp-grid {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  padding: 0 8px;
  gap: 2px;
}

.latm-dp-weekday {
  text-align: center;
  font-size: 11px;
  font-weight: 600;
  color: var(--ls-secondary-text-color, #64748b);
  padding: 4px 0;
}

.latm-dp-day {
  height: 28px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--ls-primary-text-color, inherit);
  font-size: 12px;
  cursor: pointer;
}

.latm-dp-day:hover {
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.2));
}

.latm-dp-outside {
  opacity: 0.4;
}

.latm-dp-today {
  border: 1px solid var(--ls-link-text-color, #3b82f6);
  font-weight: 600;
}

.latm-dp-selected {
  background: var(--ls-link-text-color, #3b82f6) !important;
  color: #ffffff !important;
  font-weight: 600;
}

.latm-dp-footer {
  display: flex;
  gap: 4px;
  padding: 8px 10px 2px;
  border-top: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.2));
  margin-top: 6px;
}

.latm-dp-quick-btn {
  flex: 1;
  padding: 5px 6px;
  border-radius: 6px;
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.3));
  background: var(--ls-secondary-background-color, transparent);
  color: var(--ls-primary-text-color, inherit);
  font-size: 11.5px;
  cursor: pointer;
}

.latm-dp-quick-btn:hover {
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.2));
}

/* ---------- Built-in date range (U-67) ---------- */
.latm-date-range {
  white-space: nowrap;
}

.latm-date-range-arrow {
  opacity: 0.55;
}

/* Each side of an interactive range (a button) gets its own hover highlight, drawn over the
   control's hover, so it is clear which date a click opens. The unset side's dash is padded wider
   to make it an easier target. */
.latm-date-range-side {
  border-radius: 4px;
  transition: background 0.12s ease, color 0.12s ease, opacity 0.12s ease;
}

button.latm-date-range .latm-date-range-side {
  padding: 0 2px;
  /* Trims the hover background 1px top and bottom without changing layout. */
  clip-path: inset(1px 0 round 4px);
}

button.latm-date-range .latm-date-range-unset {
  padding: 0 3px;
}

/* Task/Project page header: a roomier per-side highlight. */
.latm-meta-pill.latm-date-range .latm-date-range-side {
  padding: 3px 4px;
}

.latm-meta-pill.latm-date-range .latm-date-range-unset {
  padding: 3px 5px;
}

/* The highlighted side follows the hovered HALF of the control (U-67, data-latm-hover-side,
   set by applyDateRangeHover), not the span itself: anywhere in the left half shows the first
   date, the right half the second, matching where a click opens the picker. */
button.latm-date-range[data-latm-hover-side='first'] .latm-date-range-side[data-latm-date-side='first'],
button.latm-date-range[data-latm-hover-side='second'] .latm-date-range-side[data-latm-date-side='second'] {
  background: var(--ls-quaternary-background-color, rgba(148, 163, 184, 0.3));
  color: var(--ls-primary-text-color, inherit);
  opacity: 1;
}

button.latm-date-range:is(.latm-text-danger, .latm-meta-pill-overdue)[data-latm-hover-side] .latm-date-range-side {
  color: inherit;
}

.latm-date-range-unset {
  opacity: 0.6;
}

/* Tasks Hub: an unset side carries its own calendar icon before the dash. */
.latm-date-range-unset-marked {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}

.latm-table-col-date .latm-date-range > .latm-date-range-side {
  overflow: hidden;
  text-overflow: ellipsis;
}

.latm-group-dates {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.latm-dp-sides {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 10px;
  border-bottom: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.2));
}

.latm-dp-side-btn {
  flex: 1 1 0;
  min-width: 0;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 8px;
  border-radius: 6px;
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.3));
  background: transparent;
  color: var(--ls-primary-text-color, inherit);
  font-size: 12px;
  cursor: pointer;
}

.latm-dp-side-btn:hover {
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.16));
}

.latm-dp-side-empty {
  color: var(--ls-secondary-text-color, #64748b);
}

.latm-dp-side-active {
  border-color: var(--ls-link-text-color, #3b82f6);
  background: color-mix(in srgb, var(--ls-link-text-color, #3b82f6) 10%, transparent);
}

.latm-dp-sides-arrow {
  flex: none;
  color: var(--ls-secondary-text-color, #64748b);
}

/* ---------- Custom Entity Page Header (Task & Project) ---------- */
/* U-71: clicking, Shift+Clicking or dragging across the Task/Project page UI never highlights text;
   only text fields allow selection (Shift+mousedown is also guarded in ui/textSelectionGuard.ts). */
:is(.latm-entity-header, [data-latm-mount="entity-rail"], .latm-page-info-popover) {
  -webkit-user-select: none;
  user-select: none;
}

:is(.latm-entity-header, [data-latm-mount="entity-rail"], .latm-page-info-popover)
  :is(input, textarea, [contenteditable="true"], [contenteditable=""]) {
  -webkit-user-select: text;
  user-select: text;
}

.latm-entity-header {
  margin: 0 0 18px 0;
  padding: var(--latm-header-pad-top, 16px) 18px 16px;
  border-radius: 12px;
  background: var(--ls-secondary-background-color, rgba(148, 163, 184, 0.08));
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.25));
  color: var(--ls-primary-text-color, inherit);
}

.latm-identity-row {
  display: flex;
  align-items: center;
  /* Always one line: long project/entity titles truncate instead of wrapping (U-9). */
  flex-wrap: nowrap;
  min-width: 0;
  gap: 4px;
  margin-bottom: 10px;
  font-size: 12.5px;
}

.latm-breadcrumb-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 6px;
  flex-shrink: 0;
  white-space: nowrap;
  border-radius: 6px;
  border: none;
  background: transparent;
  color: var(--ls-secondary-text-color, #64748b);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
}

/* Entity crumbs (project / ancestor tasks) shrink and truncate; root crumbs never do. */
.latm-breadcrumb-entity {
  min-width: 0;
  flex-shrink: 1;
}

.latm-breadcrumb-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* Task ancestor crumbs, fitted by ui/taskBreadcrumb.ts: titles are cut, then crumbs drop to their
   pill, then fold into "…". Only the direct parent's segment shrinks, clipping its own content. */
.latm-breadcrumb-ancestors {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  flex: 0 1 auto;
  overflow: hidden;
}

.latm-breadcrumb-segment {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.latm-breadcrumb-segment[data-latm-crumb-parent] {
  min-width: 0;
  flex-shrink: 1;
  overflow: hidden;
}

.latm-breadcrumb-segment[data-latm-crumb-hidden] {
  display: none;
}

.latm-breadcrumb-segment[data-latm-crumb-fit="pill"]:not([data-latm-crumb-no-pill]) .latm-breadcrumb-label {
  display: none;
}

/* While measuring, every segment keeps its natural width. */
.latm-breadcrumb-ancestors[data-latm-crumb-measuring] > .latm-breadcrumb-segment {
  flex-shrink: 0;
}

.latm-breadcrumb-ellipsis {
  letter-spacing: 0.05em;
}

/* Ancestor ticket pills are part of a clickable crumb; the current page's pill stays default. */
.latm-breadcrumb-entity .latm-ticket-pill {
  cursor: pointer;
}

.latm-breadcrumb-btn:hover {
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.16));
  color: var(--ls-primary-text-color, inherit);
}

.latm-breadcrumb-sep {
  flex-shrink: 0;
  color: var(--ls-secondary-text-color, #94a3b8);
  opacity: 0.6;
}

.latm-breadcrumb-current {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  /* Same horizontal padding as .latm-breadcrumb-btn so every crumb sits evenly beside "/". */
  padding: 3px 6px;
  min-width: 0;
  flex-shrink: 0;
  color: var(--ls-primary-text-color, inherit);
  font-weight: 500;
}

/* Plain, non-interactive ticket ID pill in the detail-page breadcrumb (U-9). */
.latm-ticket-pill {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  padding: 1px 7px;
  border-radius: 6px;
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.3));
  background: var(--ls-primary-background-color, transparent);
  color: var(--ls-secondary-text-color, #64748b);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11.5px;
  font-weight: 600;
  cursor: default;
}

.latm-identity-spacer {
  flex: 1;
}

/* Compact (i) and ••• buttons: leave the room to the crumbs. */
.latm-identity-row .latm-icon-btn {
  flex-shrink: 0;
  padding: 2px 4px;
  gap: 3px;
}

.latm-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 5px 8px;
  border-radius: 6px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--ls-secondary-text-color, #64748b);
  font-size: 12.5px;
  cursor: pointer;
}

.latm-icon-btn:hover {
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.18));
  color: var(--ls-primary-text-color, inherit);
}

.latm-title-row {
  margin-bottom: 12px;
}

.latm-entity-title {
  margin: 0;
  padding: 4px 6px;
  margin-left: -6px;
  border-radius: 8px;
  font-size: 26px;
  font-weight: 700;
  line-height: 1.25;
  /* As the editor below breaks long words. */
  overflow-wrap: anywhere;
  cursor: text;
  transition: background 0.12s ease;
}

.latm-entity-title:hover {
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.14));
}

/* The title while it is edited (createTitleField in ui/entityHeaderShell.ts). The textarea and a
   hidden copy of its text (::after) share one grid cell: the copy wraps like the title, sets the
   height, and the textarea stretches to it. Box and font match .latm-entity-title (1px of the
   padding is the border), so opening the editor moves nothing. The comment field
   (.latm-comment-field, below) grows the same way. */
.latm-entity-title-editor,
.latm-comment-field {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
}

.latm-entity-title-editor {
  margin-left: -6px;
  font-size: 26px;
  font-weight: 700;
  line-height: 1.25;
}

.latm-entity-title-editor > .latm-entity-title-input,
.latm-entity-title-editor::after,
.latm-comment-field > .latm-comment-input,
.latm-comment-field::after {
  grid-area: 1 / 1;
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  min-height: 0;
  margin: 0;
  padding: 3px 5px;
  border: 1px solid transparent;
  /* Not the font shorthand: it would reset the host's font features and change the wrapping. */
  font-family: inherit;
  font-size: inherit;
  font-weight: inherit;
  line-height: inherit;
  letter-spacing: inherit;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.latm-entity-title-editor::after,
.latm-comment-field::after {
  /* The space gives an empty text, or an empty last line, its height. */
  content: attr(data-latm-title-text) ' ';
  visibility: hidden;
  pointer-events: none;
}

.latm-entity-title-editor > .latm-entity-title-input,
.latm-comment-field > .latm-comment-input {
  display: block;
  resize: none;
  overflow: hidden;
  border-color: var(--ls-link-text-color, #3b82f6);
  border-radius: 8px;
  background: var(--ls-primary-background-color, #ffffff);
  color: var(--ls-primary-text-color, inherit);
  outline: none;
}

/* ---------- Interactive Metadata Bar ---------- */
.latm-meta-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  border-radius: 7px;
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.3));
  background: var(--ls-primary-background-color, transparent);
  color: var(--ls-primary-text-color, #0f172a);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  transition: border-color 0.12s ease, background 0.12s ease, color 0.12s ease;
}

.latm-meta-pill:hover {
  border-color: var(--ls-link-text-color, #3b82f6);
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.12));
}

.latm-meta-pill-muted {
  color: color-mix(in srgb, var(--ls-secondary-text-color, #64748b) 68%, transparent);
  font-weight: 400;
}

.latm-meta-pill-muted:hover {
  color: var(--ls-secondary-text-color, #64748b);
}

.latm-meta-pill-overdue {
  border-color: rgba(239, 68, 68, 0.5);
  color: #ef4444;
  background: rgba(239, 68, 68, 0.08);
}

/* Header properties region (ui/headerPropertiesRegion.ts): the pills row or the Properties table,
   and the toggles top-right. */
.latm-header-props {
  /* One height for every pill and toggle, so they line up whatever they hold. */
  --latm-header-pill-height: 30px;
  --latm-props-label-width: 124px;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: start;
  gap: 8px;
}

.latm-header-props-main {
  min-width: 0;
}

.latm-header-props-toggle-cell {
  display: flex;
  gap: 6px;
}

/* The region's two toggles: the side panel button (hidden unless ENTITY_WIDE_RULES show it) and the
   Properties table button. */
.latm-side-panel-toggle,
.latm-props-toggle {
  align-items: center;
  box-sizing: border-box;
  height: var(--latm-header-pill-height, 30px);
  border-radius: 7px;
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.3));
  background: var(--ls-primary-background-color, transparent);
  color: var(--ls-secondary-text-color, #64748b);
  cursor: pointer;
  transition: border-color 0.12s ease, background 0.12s ease, color 0.12s ease;
}

.latm-side-panel-toggle:hover,
.latm-props-toggle:hover {
  border-color: var(--ls-link-text-color, #3b82f6);
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.12));
  color: var(--ls-primary-text-color, #0f172a);
}

.latm-side-panel-toggle-active,
.latm-side-panel-toggle-active:hover,
.latm-props-toggle-active,
.latm-props-toggle-active:hover {
  border-color: color-mix(in srgb, var(--ls-link-text-color, #3b82f6) 45%, transparent);
  background: color-mix(in srgb, var(--ls-link-text-color, #3b82f6) 12%, transparent);
  color: var(--ls-link-text-color, #3b82f6);
}

.latm-entity-title:focus-visible,
.latm-side-panel-toggle:focus-visible,
.latm-props-toggle:focus-visible,
.latm-props-section-toggle:focus-visible,
.latm-tasks-toggle:focus-visible {
  outline: 2px solid var(--ls-link-text-color, #3b82f6);
  outline-offset: 1px;
}

.latm-side-panel-toggle {
  display: none;
  justify-content: center;
  min-width: var(--latm-header-pill-height, 30px);
  padding: 0 7px;
}

.latm-rail-actions .latm-side-panel-toggle {
  height: 24px;
  min-width: 24px;
  padding: 0 4px;
}

.latm-props-toggle {
  display: inline-flex;
  gap: 4px;
  padding: 0 8px;
  line-height: 1;
  font-size: 12.5px;
  font-weight: 500;
  white-space: nowrap;
}

.latm-props-toggle > svg {
  flex-shrink: 0;
}

.latm-props-toggle-count {
  font-variant-numeric: tabular-nums;
}

/* Strictly one line: ui/headerLabelsFit.ts narrows, compacts and hides pills when the row is
   short, so no pill flex-shrinks. What still overflows is clipped (the margin keeps focus rings). */
.latm-meta-bar-single {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: 8px;
  min-width: 0;
  overflow-x: clip;
  overflow-clip-margin: 3px;
}

.latm-meta-bar-single > .latm-meta-pill {
  flex: 0 0 auto;
  box-sizing: border-box;
  height: var(--latm-header-pill-height);
  padding-top: 0;
  padding-bottom: 0;
  line-height: 1;
  white-space: nowrap;
}

.latm-meta-bar-single > .latm-meta-pill-project {
  max-width: 145px;
}

/* Row fit: a narrowed pill cuts only its [data-latm-fit-shrink] part (any part once vanishing); the
   compact form hides the [data-latm-fit-drop] parts. */
.latm-meta-bar-single > .latm-meta-pill:not(.latm-meta-pill-labels) > * {
  flex-shrink: 0;
}

.latm-meta-bar-single > .latm-meta-pill > [data-latm-fit-shrink],
.latm-meta-bar-single > .latm-meta-pill[data-latm-fit-vanishing] > span {
  flex-shrink: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.latm-meta-bar-single > .latm-meta-pill[data-latm-fit-compact] > [data-latm-fit-drop] {
  display: none;
}

/* The second date condensed to its time names its day again while the first date is hidden. */
.latm-meta-bar-single > .latm-meta-pill[data-latm-fit-compact] > [data-latm-date-day]::before {
  content: attr(data-latm-date-day);
}

.latm-meta-bar-single > .latm-meta-pill[data-latm-fit-vanishing] {
  overflow: hidden;
}

.latm-meta-bar-single > .latm-meta-pill[data-latm-fit-hidden] {
  display: none;
}

/* The compact form's ▸ Properties arrow toggle (shown by ENTITY_COMPACT_HEADER_RULES). */
.latm-props-section-toggle {
  display: none;
  align-items: center;
  gap: 8px;
  width: 100%;
  box-sizing: border-box;
  margin: 0;
  padding: 4px 0;
  border: 0;
  border-radius: 5px;
  background: transparent;
  /* Same text as the Tasks/Subtasks header row below it (.latm-tasks-section-header). */
  color: var(--ls-secondary-text-color, #64748b);
  font: inherit;
  font-size: 12.5px;
  font-weight: 600;
  line-height: 1.3;
  text-align: left;
  cursor: pointer;
}

.latm-props-section-toggle > svg {
  flex-shrink: 0;
}

/* The -4px halves the toggle's 8px gap: change them together. */
.latm-props-section-toggle > .latm-props-section-count {
  margin-left: -4px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}

.latm-label-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 8px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 600;
  border: 1px solid transparent;
  cursor: pointer;
}

/* The header's (i) Page Info popover; its rows are shared with the rail's Details. */
.latm-identity-row .latm-page-info-btn[data-latm-page-info-open] {
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.16));
  color: var(--ls-primary-text-color, inherit);
}

.latm-page-info-popover {
  width: 240px;
}

.latm-page-info {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px;
  font-size: 12px;
}

.latm-page-info-title {
  padding-bottom: 4px;
  border-bottom: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.2));
  font-weight: 600;
  color: var(--ls-primary-text-color, inherit);
}

.latm-page-info-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.latm-page-info-row-clones {
  padding-top: 6px;
  border-top: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.2));
}

.latm-page-info-label {
  color: var(--ls-secondary-text-color, #64748b);
}

.latm-page-info-value {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  color: var(--ls-primary-text-color, inherit);
}

.latm-page-info-empty {
  color: var(--ls-secondary-text-color, #64748b);
  opacity: 0.7;
}

:is(.latm-page-info, .latm-rail-details) .latm-ticket-pill {
  font-size: 10.5px;
  padding: 0 6px;
}

.latm-ticket-pill-link {
  cursor: pointer;
  user-select: none;
}

.latm-ticket-pill-link:hover,
.latm-ticket-pill-link:focus-visible {
  color: var(--ls-link-text-color, #3b82f6);
  border-color: currentColor;
}

/* ---------- Comments & Status Change History (above Linked References) ---------- */
:is(.latm-comments-header, .latm-status-history-header) {
  user-select: none;
}

:is(.latm-comments-header, .latm-status-history-header, .latm-comment-link, .latm-comment-block-ref[role="link"], .latm-comment-action, .latm-comments-popover-open):focus-visible {
  outline: 2px solid var(--ls-active-primary-color, #3b82f6);
  outline-offset: 2px;
  border-radius: 4px;
}

/* Drawn inwards: the comment list and the one-line comments clip what sticks out. */
:is(.latm-comment-link, .latm-comment-block-ref[role="link"], .latm-comment-action):focus-visible {
  outline-offset: -1px;
}

.latm-comments-body {
  margin-top: 8px;
}

/* U-81: the fold arrow sits in the left gutter (\`.block-control\` margin-left: -30px, as in
   Logseq's own foldable). The main page has that gutter; the Right Sidebar does not, and its
   scroll container clips the arrow. Logseq OG gives its sidebar \`.references\` a 28px side
   margin for exactly this reason; mirror it so the arrow and heading line up with the
   native Linked References header below. Main view is unaffected. */
:is(#right-sidebar, .cp__right-sidebar) :is([data-latm-mount="comments"], [data-latm-mount="status-history"]) {
  margin-left: 28px;
  margin-right: 28px;
  min-width: 0;
}

.latm-comments-count,
.latm-status-history-count {
  margin-left: 8px;
  vertical-align: middle;
}

.latm-status-history-list {
  margin-top: 8px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.latm-status-history-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 4px 8px;
  border-radius: 6px;
  font-size: 12.5px;
}

.latm-status-history-row:hover {
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.12));
}

.latm-status-history-change {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  flex-wrap: wrap;
}

.latm-status-history-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--ls-primary-text-color, #0f172a);
}

.latm-status-history-muted,
.latm-status-history-time,
.latm-status-history-empty {
  color: var(--ls-secondary-text-color, #64748b);
}

.latm-status-history-time {
  flex-shrink: 0;
  font-size: 11.5px;
}

.latm-status-history-empty {
  padding: 4px 8px;
  font-size: 12px;
}

/* ---------- Subtasks Card ---------- */
.latm-subtasks-card {
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.22));
}

/* Tasks/Subtasks header row (ui/entityTasksSection.ts): never wraps. The toggle gives way first
   (only its progress track shrinks, never the count); the controls keep their size. */
.latm-tasks-section-header {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  min-width: 0;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--ls-secondary-text-color, #64748b);
  cursor: default;
  user-select: none;
  /* "Show less" scrolls the header into view. */
  scroll-margin-top: 8px;
}

.latm-tasks-toggle {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex: 1 1 0;
  min-width: 0;
  margin: 0;
  padding: 2px 0;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  white-space: nowrap;
  overflow: hidden;
  cursor: pointer;
}

.latm-tasks-toggle > svg,
.latm-tasks-toggle-label {
  flex-shrink: 0;
}

.latm-tasks-progress {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.latm-tasks-progress .latm-tasks-progress-track {
  flex: 0 1 80px;
  min-width: 0;
}

.latm-tasks-progress-count {
  flex-shrink: 0;
  font-size: 11px;
  font-weight: 400;
  white-space: nowrap;
}

.latm-tasks-controls {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.latm-tasks-ctl {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 26px;
  box-sizing: border-box;
  margin: 0;
  padding: 0 7px;
  border-radius: 6px;
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.35));
  background: transparent;
  color: var(--ls-secondary-text-color, #64748b);
  font: inherit;
  font-size: 12.5px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
}

.latm-tasks-ctl:hover,
.latm-tasks-ctl-active,
.latm-tasks-ctl[aria-expanded="true"] {
  color: var(--ls-primary-text-color, #0f172a);
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.18));
}

/* After the hover rule above: an active filter or sort keeps the Tasks Hub's accent. */
.latm-tasks-ctl.latm-hub-icon-action-active {
  border-color: var(--ls-link-text-color, #3b82f6);
  color: var(--ls-link-text-color, #3b82f6);
  background: color-mix(in srgb, var(--ls-link-text-color, #3b82f6) 8%, transparent);
}

.latm-tasks-controls .latm-btn {
  height: 26px;
  box-sizing: border-box;
  white-space: nowrap;
}

/* "Show all N" / "Show less" (T-21242), partly in the header card's bottom padding. */
.latm-tasks-unfurl-footer {
  display: flex;
  justify-content: center;
  margin: 4px 0 -8px;
}

.latm-tasks-unfurl-btn {
  padding: 4px 10px;
  font-size: 12px;
}

/* "Show less" in the header row of a long list. The controls grow like the toggle, so it is centered
   while there is room; then the toggle's progress track shrinks. */
.latm-tasks-unfurl-top {
  flex-shrink: 0;
  padding: 4px 6px;
  white-space: nowrap;
}

.latm-tasks-unfurl-top ~ .latm-tasks-controls {
  flex: 1 0 0;
  min-width: max-content;
  justify-content: flex-end;
}

/* Too narrow for the count next to it even without the track: hide it rather than cut its digits. */
@container latm-entity (width < 380px) {
  .latm-tasks-section-header:has(> .latm-tasks-unfurl-top) .latm-tasks-progress {
    display: none;
  }

  .latm-tasks-section-header > .latm-tasks-unfurl-top {
    padding-inline: 2px;
  }

  .latm-tasks-unfurl-top ~ .latm-tasks-controls {
    gap: 2px;
  }
}

/* Its height includes the footer's negative margin. */
.latm-tasks-section {
  display: flow-root;
}

.latm-tasks-section .latm-tasks-search-row {
  display: flex;
  min-width: 0;
  margin-top: 8px;
}

.latm-tasks-search-clear[hidden] {
  display: none;
}

/* The expanded list is height-capped so the Logseq notes below stay in view: keep in step with
   TASKS_SECTION_MAX_HEIGHT_PX. Keeps Logseq's scrollbar thumb but drops its gray track, which
   shows as a separate column inside the rounded box. */
.latm-tasks-scroll {
  margin-top: 8px;
  max-height: 300px;
  overflow-x: hidden;
  overflow-y: auto;
  scrollbar-color: var(--lx-gray-05, var(--ls-scrollbar-foreground-color, rgba(0, 0, 0, 0.1))) transparent;
  border-radius: 8px;
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.25));
  background: var(--ls-primary-background-color, transparent);
}

/* Unfurled (T-21242): full height. Clipped rather than hidden, so it is no scroll container and the
   page is what scrolls (also for the drag auto-scroll). */
.latm-tasks-section[data-latm-tasks-unfurled] .latm-tasks-scroll {
  max-height: none;
  overflow: clip;
}

.latm-progress-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.18));
  color: var(--ls-secondary-text-color, #64748b);
  font-size: 11.5px;
  font-weight: 600;
  flex-shrink: 0;
  white-space: nowrap;
}

/* U-48: the List views' label "+N" badge is a button that opens the Labels dialog (a span inside
   the header Labels pill, U-69). */
.latm-labels-more-btn {
  border: none;
  font-family: inherit;
  line-height: inherit;
  cursor: pointer;
}

.latm-labels-more-btn:hover,
.latm-labels-more-btn:focus-visible {
  color: var(--ls-primary-text-color, #0f172a);
  background: color-mix(in srgb, var(--ls-secondary-text-color, #64748b) 22%, transparent);
}

/* The compact List row labels control (ui/metaPill.ts): see-through at rest like the chips it
   stands for (--ls-tertiary-background-color is opaque in Logseq themes). */
.latm-labels-compact-btn:not(:hover):not(:focus-visible) {
  background: color-mix(in srgb, var(--ls-secondary-text-color, #64748b) 12%, transparent);
}

.latm-progress-bar-wrap {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.latm-progress-track {
  /* Hub rows/cards build the track and fill as <span>s: without an explicit display
     an inline fill ignores its width and the bar never fills. */
  display: inline-block;
  vertical-align: middle;
  flex-shrink: 0;
  width: 84px;
  height: 6px;
  border-radius: 999px;
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.25));
  overflow: hidden;
}

.latm-progress-fill {
  display: block;
  height: 100%;
  border-radius: 999px;
  background: #22c55e;
  transition: width 0.2s ease;
}

.latm-quick-add-row {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 7px 16px 7px 37px;
  border-bottom: 1px solid color-mix(in srgb, var(--ls-border-color, rgba(148, 163, 184, 0.25)) 55%, transparent);
  color: var(--ls-secondary-text-color, #64748b);
  font-size: 16px;
  transition: background 0.1s ease;
}

.latm-quick-add-row:focus-within {
  background: color-mix(in srgb, var(--ls-link-text-color, #3b82f6) 5%, transparent);
}

/* --latm-row-select-space: the select checkbox (14px) and the gap after it, i.e. what precedes a
   task row's drag handle. The row's inline padding (ui/groupedList.ts) adds it to the subtask
   indent so the + lines up with the subtasks' handles. Compact and narrow lists override it. */
.latm-subtask-quick-add-row {
  --latm-row-select-space: 21px;
  padding-right: 16px;
}

:is(.latm-hub-body, .latm-tasks-scroll > .latm-grouped-list) > .latm-group:last-child .latm-group-body > .latm-quick-add-row:last-child {
  border-bottom: none;
}

.latm-quick-add-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 22px;
  padding: 0;
  border: none;
  border-radius: 4px;
  opacity: 0.33;
  flex-shrink: 0;
  transition: opacity 0.12s ease, background 0.12s ease, color 0.12s ease;
}

.latm-quick-add-icon:hover,
.latm-quick-add-icon:focus-visible {
  opacity: 1;
}

.latm-quick-add-input {
  flex: 1;
  min-width: 0;
  height: 22px;
  min-height: 0;
  margin: 0 !important;
  padding: 0 !important;
  border: none !important;
  border-radius: 0 !important;
  box-shadow: none !important;
  background: transparent !important;
  color: var(--ls-primary-text-color, inherit);
  font-size: 16px;
  line-height: 22px;
  outline: none;
}

/* Only the empty-state placeholder is faded; typed text stays fully opaque. */
.latm-quick-add-input::placeholder {
  color: var(--ls-secondary-text-color, #94a3b8);
  opacity: 35%;
}

/* ---------- Tasks Hub (Linear Classic) ---------- */
.latm-hub {
  margin: 0 0 24px 0;
  color: var(--ls-primary-text-color, inherit);
  container-type: inline-size;
  /* U-65: clicking, Shift+Clicking or dragging across the Hub never highlights text; only text
     fields allow selection (Shift+mousedown is also guarded in ui/textSelectionGuard.ts). */
  -webkit-user-select: none;
  user-select: none;
}

.latm-hub :is(input, textarea, [contenteditable="true"], [contenteditable=""]) {
  -webkit-user-select: text;
  user-select: text;
}

.latm-hub-shell {
  border-radius: 10px;
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.28));
  background: var(--ls-primary-background-color, transparent);
  overflow: clip;
}

.latm-hub-topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
  padding: 10px 16px;
  border-bottom: 1px solid color-mix(in srgb, var(--ls-border-color, rgba(148, 163, 184, 0.28)) 70%, transparent);
}

.latm-segmented {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border-radius: 8px;
  background: var(--ls-secondary-background-color, rgba(148, 163, 184, 0.1));
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.24));
}

.latm-seg-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border-radius: 6px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--ls-secondary-text-color, #64748b);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  transition: background 0.12s ease, color 0.12s ease, border-color 0.12s ease;
}

.latm-seg-btn:hover {
  color: var(--ls-primary-text-color, inherit);
}

.latm-seg-btn-active {
  background: var(--ls-primary-background-color, #ffffff);
  color: var(--ls-primary-text-color, inherit);
  border-color: var(--ls-border-color, rgba(148, 163, 184, 0.28));
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.06);
  font-weight: 600;
}

.latm-hub-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.latm-hub-pane-actions {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.latm-hub-icon-action {
  position: relative;
  width: 28px;
  height: 28px;
  padding: 0;
  border-radius: 6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid transparent;
}

.latm-hub-icon-action-active {
  border-color: var(--ls-link-text-color, #3b82f6);
  color: var(--ls-link-text-color, #3b82f6);
  background: color-mix(in srgb, var(--ls-link-text-color, #3b82f6) 8%, transparent);
}

.latm-icon-action-badge {
  position: absolute;
  top: -4px;
  right: -4px;
  min-width: 14px;
  height: 14px;
  padding: 0 3px;
  border-radius: 999px;
  background: var(--ls-link-text-color, #3b82f6);
  color: #ffffff;
  font-size: 9.5px;
  font-weight: 700;
  line-height: 1;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}

.latm-icon-action-dot {
  position: absolute;
  top: 2px;
  right: 2px;
  width: 5px;
  height: 5px;
  border-radius: 999px;
  background: var(--ls-link-text-color, #3b82f6);
  pointer-events: none;
}

.latm-topbar-search-wrap {
  display: inline-flex;
  align-items: center;
}

.latm-topbar-search {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  width: 148px;
  height: 28px;
  padding: 0 7px;
  box-sizing: border-box;
  border-radius: 6px;
  border: 1px solid var(--ls-link-text-color, #3b82f6);
  background: var(--ls-primary-background-color, transparent);
  color: var(--ls-secondary-text-color, #64748b);
}

.latm-topbar-search-clear {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--ls-secondary-text-color, #64748b);
  cursor: pointer;
  flex-shrink: 0;
}

.latm-topbar-search-clear:hover {
  color: var(--ls-primary-text-color, inherit);
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.16));
}

.latm-hub-subbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
  padding: 0 16px;
  min-height: 40px;
  background: color-mix(in srgb, var(--ls-secondary-background-color, rgba(148, 163, 184, 0.08)) 65%, transparent);
  border-bottom: 1px solid color-mix(in srgb, var(--ls-border-color, rgba(148, 163, 184, 0.26)) 70%, transparent);
}

.latm-hub-subbar-tasks {
  flex-wrap: nowrap;
  justify-content: flex-start;
  gap: 12px;
}

.latm-preset-tabs {
  display: flex;
  align-items: center;
  gap: 16px;
}

.latm-core-tabs {
  flex-shrink: 0;
}

.latm-preset-tab {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 10px 0;
  border: none;
  background: transparent;
  color: var(--ls-secondary-text-color, #64748b);
  font-size: 12.5px;
  font-weight: 500;
  white-space: nowrap;
  flex-shrink: 0;
  cursor: pointer;
  transition: color 0.12s ease;
}

.latm-preset-tab:hover {
  color: var(--ls-primary-text-color, inherit);
}

.latm-preset-tab-active {
  color: var(--ls-primary-text-color, inherit);
  font-weight: 600;
}

/* F1.6: unsaved temporary view tab (Status/Priority pill click), italic with a close button. */
.latm-temp-view-tab {
  font-style: italic;
  cursor: default;
}

.latm-temp-view-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  padding: 0;
  margin: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--ls-secondary-text-color, #64748b);
  cursor: pointer;
}

.latm-temp-view-close:hover,
.latm-temp-view-close:focus-visible {
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.16));
  color: var(--ls-primary-text-color, #0f172a);
  outline: none;
}

.latm-preset-tab-active::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: -1px;
  height: 2px;
  border-radius: 2px;
  background: var(--ls-link-text-color, #3b82f6);
}

.latm-preset-count {
  font-size: 11px;
  opacity: 0.65;
}

.latm-preset-divider {
  width: 1px;
  height: 16px;
  background: color-mix(in srgb, var(--ls-border-color, rgba(148, 163, 184, 0.35)) 85%, transparent);
  flex-shrink: 0;
}

.latm-custom-views-shell {
  position: relative;
  display: flex;
  align-items: center;
  gap: 12px;
  flex: 1;
  min-width: 0;
  overflow-x: clip;
  overflow-y: visible;
}

.latm-save-view-inline-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 10px 2px;
  border: none;
  background: transparent;
  color: var(--ls-secondary-text-color, #94a3b8);
  opacity: 0.72;
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
  flex-shrink: 0;
  cursor: pointer;
  transition: opacity 0.12s ease, color 0.12s ease, background 0.12s ease;
}

.latm-save-view-inline-btn:hover {
  opacity: 1;
  color: var(--ls-primary-text-color, inherit);
}

.latm-save-view-compact {
  padding: 5px;
  border-radius: 6px;
}

.latm-save-view-compact:hover {
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.16));
}

.latm-save-view-compact .latm-save-view-label {
  display: none;
}

.latm-views-more-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 3px 9px;
  border: none;
  border-radius: 999px;
  background: color-mix(in srgb, var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.16)) 85%, transparent);
  color: var(--ls-secondary-text-color, #64748b);
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
  flex-shrink: 0;
  cursor: pointer;
  transition: background 0.12s ease, color 0.12s ease;
}

.latm-views-more-btn:hover,
.latm-views-more-btn[aria-expanded='true'] {
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.28));
  color: var(--ls-primary-text-color, inherit);
}

.latm-view-context-menu {
  min-width: 150px;
}

.latm-view-subpopover {
  z-index: 10060;
}

.latm-view-row-menu-btn {
  padding: 3px 5px;
  opacity: 0.72;
}

.latm-view-row:hover .latm-view-row-menu-btn,
.latm-view-row-menu-btn:focus-visible {
  opacity: 1;
}

.latm-view-footer-btn {
  color: var(--ls-secondary-text-color, #64748b);
  font-weight: 500;
}

.latm-view-footer-btn:hover {
  color: var(--ls-primary-text-color, inherit);
}

.latm-view-ctx-rename {
  padding: 8px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 210px;
}

.latm-saved-view-tab {
  gap: 5px;
  flex: 0 0 auto;
}

.latm-saved-view-label {
  white-space: nowrap;
}

.latm-saved-view-tab svg,
.latm-saved-view-tab .latm-preset-count {
  flex-shrink: 0;
}

.latm-view-dirty-dot {
  display: none;
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: var(--ls-link-text-color, #3b82f6);
  flex-shrink: 0;
}

.latm-view-tab-dirty .latm-view-dirty-dot {
  display: inline-block;
}

.latm-tabular-nums {
  font-variant-numeric: tabular-nums;
}

.latm-subbar-controls {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 0;
  flex-shrink: 0;
}

.latm-subbar-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 9px;
  border-radius: 6px;
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.3));
  background: var(--ls-primary-background-color, transparent);
  color: var(--ls-secondary-text-color, #64748b);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: background 0.12s ease, color 0.12s ease, border-color 0.12s ease;
}

.latm-subbar-btn:hover {
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.14));
  color: var(--ls-primary-text-color, inherit);
}

.latm-hub-filters-strip {
  display: none;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding: 7px 16px;
  background: color-mix(in srgb, var(--ls-link-text-color, #3b82f6) 4%, transparent);
  border-bottom: 1px solid color-mix(in srgb, var(--ls-border-color, rgba(148, 163, 184, 0.26)) 70%, transparent);
}

.latm-clear-filters-btn {
  border: none;
  background: transparent;
  color: var(--ls-secondary-text-color, #64748b);
  font-size: 12px;
  cursor: pointer;
  padding: 2px 6px;
}

.latm-clear-filters-btn:hover {
  color: var(--ls-primary-text-color, inherit);
  text-decoration: underline;
}

.latm-view-strip-actions {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.latm-view-action-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 5px;
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.35));
  background: var(--ls-primary-background-color, transparent);
  color: var(--ls-primary-text-color, inherit);
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
}

.latm-view-action-btn:hover {
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.14));
}

.latm-view-action-btn-primary {
  border-color: var(--ls-link-text-color, #3b82f6);
  color: var(--ls-link-text-color, #3b82f6);
  background: color-mix(in srgb, var(--ls-link-text-color, #3b82f6) 8%, transparent);
}

.latm-view-action-btn-primary:hover {
  background: color-mix(in srgb, var(--ls-link-text-color, #3b82f6) 15%, transparent);
}

.latm-hub-body {
  min-height: 120px;
}

.latm-empty-state {
  padding: 40px 20px;
  text-align: center;
  font-size: 12.5px;
  color: var(--ls-secondary-text-color, #64748b);
}

.latm-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 11px;
  border-radius: 6px;
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.35));
  background: var(--ls-primary-background-color, transparent);
  color: var(--ls-primary-text-color, inherit);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
}

.latm-btn-sm {
  padding: 4px 9px;
  font-size: 12px;
}

.latm-btn:hover:where(:not(:disabled, [aria-disabled='true'])) {
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.16));
}

.latm-btn-primary {
  background: var(--ls-link-text-color, #3b82f6);
  border-color: var(--ls-link-text-color, #3b82f6);
  color: #ffffff;
}

.latm-btn-primary:hover:where(:not(:disabled, [aria-disabled='true'])) {
  opacity: 0.92;
  background: var(--ls-link-text-color, #3b82f6);
}

/* Two joined buttons: a main action and a chevron (U-25 "Add Task" / "Add Subtask"). */
.latm-split-btn {
  display: inline-flex;
  align-items: stretch;
  flex-shrink: 0;
}

.latm-split-btn > .latm-btn:first-child {
  border-top-right-radius: 0;
  border-bottom-right-radius: 0;
}

.latm-split-btn > .latm-btn:last-child {
  padding-left: 5px;
  padding-right: 5px;
  border-top-left-radius: 0;
  border-bottom-left-radius: 0;
  border-left-color: rgba(255, 255, 255, 0.4);
}

.latm-btn-danger {
  background: #ef4444;
  border-color: #ef4444;
  color: #ffffff;
}

.latm-btn-danger:hover:where(:not(:disabled, [aria-disabled='true'])) {
  opacity: 0.92;
  background: #dc2626;
}

.latm-badge-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 17px;
  height: 17px;
  padding: 0 5px;
  border-radius: 999px;
  background: rgba(245, 158, 11, 0.22);
  color: #d97706;
  font-size: 10.5px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

/* Only rendered by \`npm run build:qa\` builds (see src/buildInfo.ts). */
.latm-qa-build-badge {
  display: inline-flex;
  align-items: center;
  max-width: 100%;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px dashed rgba(217, 119, 6, 0.6);
  background: rgba(245, 158, 11, 0.14);
  color: #d97706;
  font-family: var(--ls-font-family-code, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 11px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: default;
}

.latm-search-box {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex: 1;
  min-width: 180px;
  padding: 5px 10px;
  border-radius: 7px;
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.3));
  background: var(--ls-primary-background-color, transparent);
}

.latm-search-input {
  flex: 1;
  width: 100%;
  min-width: 0;
  height: 20px;
  min-height: 0;
  margin: 0 !important;
  padding: 0 !important;
  border: none !important;
  border-radius: 0 !important;
  box-shadow: none !important;
  background: transparent !important;
  color: var(--ls-primary-text-color, inherit);
  font-size: 12px;
  line-height: 20px;
  outline: none;
}

.latm-filter-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 8px;
  border-radius: 6px;
  background: color-mix(in srgb, var(--ls-link-text-color, #3b82f6) 11%, transparent);
  border: 1px solid color-mix(in srgb, var(--ls-link-text-color, #3b82f6) 30%, transparent);
  color: var(--ls-primary-text-color, inherit);
  font-size: 11.5px;
}

.latm-filter-chip-remove {
  border: none;
  background: transparent;
  color: inherit;
  opacity: 0.7;
  cursor: pointer;
  padding: 0;
  display: inline-flex;
}

.latm-filter-chip-remove:hover {
  opacity: 1;
}

/* ---------- Hub Filter & Display Popovers ---------- */
.latm-hub-filter-popover {
  min-width: 260px;
  max-width: 310px;
}

.latm-hub-display-popover {
  min-width: 240px;
  max-width: 280px;
}

.latm-hub-views-popover {
  min-width: 275px;
  max-width: 340px;
}

.latm-view-save-form {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px;
  border-radius: 7px;
  border: 1px solid color-mix(in srgb, var(--ls-border-color, rgba(148, 163, 184, 0.3)) 80%, transparent);
  background: color-mix(in srgb, var(--ls-secondary-background-color, rgba(148, 163, 184, 0.08)) 65%, transparent);
}

.latm-view-save-summary {
  font-size: 11px;
  color: var(--ls-secondary-text-color, #64748b);
  line-height: 1.35;
}

.latm-view-save-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
  margin-top: 2px;
}

.latm-view-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 4px 6px;
  border-radius: 6px;
}

.latm-view-row:hover {
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.14));
}

.latm-view-row-active {
  background: color-mix(in srgb, var(--ls-link-text-color, #3b82f6) 10%, transparent);
}

.latm-view-select-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex: 1;
  min-width: 0;
  padding: 2px 0;
  border: none;
  background: transparent;
  color: var(--ls-primary-text-color, inherit);
  font-size: 12px;
  font-weight: 500;
  text-align: left;
  cursor: pointer;
}

.latm-view-row-actions {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}

.latm-popover-header-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.latm-link-btn {
  border: none;
  background: transparent;
  color: var(--ls-link-text-color, #3b82f6);
  font-size: 11px;
  font-weight: 500;
  text-transform: none;
  letter-spacing: normal;
  cursor: pointer;
  padding: 0;
}

.latm-link-btn:hover {
  text-decoration: underline;
}

.latm-hub-pop-body {
  padding: 10px 12px;
  max-height: 360px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.latm-hub-pop-section {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.latm-hub-pop-label {
  font-size: 11px;
  font-weight: 600;
  color: var(--ls-secondary-text-color, #64748b);
}

.latm-hub-pop-checks {
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-height: 130px;
  overflow-y: auto;
}

.latm-view-rows {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.latm-hub-pop-check-row {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 4px 6px;
  border-radius: 5px;
  font-size: 12px;
  cursor: pointer;
}

.latm-hub-pop-check-row:hover {
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.14));
}

.latm-hub-pop-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.latm-pop-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 8px;
  border-radius: 6px;
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.3));
  background: transparent;
  color: var(--ls-primary-text-color, inherit);
  font-size: 11.5px;
  cursor: pointer;
}

.latm-pop-pill:hover {
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.14));
}

.latm-pop-pill-active {
  border-color: var(--ls-link-text-color, #3b82f6);
  background: color-mix(in srgb, var(--ls-link-text-color, #3b82f6) 12%, transparent);
  font-weight: 600;
}

.latm-pop-grid-2 {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 5px;
}

.latm-pop-grid-3 {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 5px;
}

.latm-pop-grid-btn {
  padding: 6px 8px;
  border-radius: 6px;
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.3));
  background: transparent;
  color: var(--ls-secondary-text-color, #64748b);
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}

.latm-pop-grid-btn:hover {
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.14));
  color: var(--ls-primary-text-color, inherit);
}

.latm-pop-grid-btn-active {
  border-color: var(--ls-link-text-color, #3b82f6);
  background: color-mix(in srgb, var(--ls-link-text-color, #3b82f6) 11%, transparent);
  color: var(--ls-primary-text-color, inherit);
  font-weight: 600;
}

.latm-pop-toggle-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding-top: 6px;
  border-top: 1px solid color-mix(in srgb, var(--ls-border-color, rgba(148, 163, 184, 0.25)) 60%, transparent);
  font-size: 12px;
  cursor: pointer;
}

/* ---------- Flat Hairline Grouped List (Linear Classic) ---------- */
.latm-group {
  position: relative;
  transition: background 0.12s ease;
}

.latm-group-drop-active {
  background: color-mix(in srgb, var(--ls-link-text-color, #3b82f6) 4%, transparent);
}

.latm-group-drop-active::after {
  content: '';
  position: absolute;
  inset: 0;
  pointer-events: none;
  border: 1px solid color-mix(in srgb, var(--ls-link-text-color, #3b82f6) 70%, transparent);
  z-index: 2;
}

/* One row height for every header and row in both List and Table (U-55), plus the active-filters
   strip (U-87), so switching views
   never jitters. Headers are fixed to it (border included); rows use it as a minimum so long
   titles can still wrap. Compact mode overrides it below. */
:is(.latm-group-header, .latm-table-header, .latm-task-row, .latm-proj-list-row, .latm-table-row, .latm-quick-add-row, .latm-hub-filters-strip) {
  --latm-row-height: 39px;
  box-sizing: border-box;
}

.latm-group-header,
.latm-table-header,
.latm-quick-add-row {
  block-size: var(--latm-row-height);
}

/* Projects List: the group's project/status icon takes the 22px width of the priority button in
   the rows below, so the two icons share a center line. */
.latm-proj-group > .latm-group-header:not(.latm-group-header-table) .latm-group-header-left > svg {
  flex: 0 0 22px;
}

.latm-task-row,
.latm-proj-list-row,
.latm-table-row,
.latm-hub-filters-strip {
  min-block-size: var(--latm-row-height);
}

.latm-group-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 16px;
  background: color-mix(in srgb, var(--ls-secondary-background-color, rgba(148, 163, 184, 0.08)) 55%, transparent);
  border-bottom: 1px solid color-mix(in srgb, var(--ls-border-color, rgba(148, 163, 184, 0.25)) 65%, transparent);
  font-size: 12.5px;
  font-weight: 600;
  user-select: none;
}

.latm-group-header-left {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.latm-group-toggle {
  width: 18px;
  height: 22px;
  padding: 0;
  border: none;
  border-radius: 4px;
  flex-shrink: 0;
}

.latm-group-label {
  color: var(--ls-primary-text-color, inherit);
}

.latm-group-ticket {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0 5px;
  border-radius: 4px;
  background: var(--ls-primary-background-color, rgba(148, 163, 184, 0.16));
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.28));
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11px;
  font-weight: 600;
  line-height: 1.35;
  color: var(--ls-secondary-text-color, #64748b);
  flex-shrink: 0;
  white-space: nowrap;
}

.latm-group-count {
  font-size: 11.5px;
  font-weight: 500;
  color: var(--ls-secondary-text-color, #64748b);
  font-variant-numeric: tabular-nums;
}

.latm-group-title-btn {
  border: none;
  background: transparent;
  color: var(--ls-primary-text-color, inherit);
  font-weight: 600;
  font-size: 12.5px;
  cursor: pointer;
  padding: 0;
  text-align: left;
}

.latm-group-title-btn:hover {
  color: var(--ls-link-text-color, #3b82f6);
}

.latm-group-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
  font-size: 11.5px;
  font-weight: 500;
  color: var(--ls-secondary-text-color, #64748b);
}

.latm-group-body {
  display: flex;
  flex-direction: column;
}

.latm-task-row {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 7px 16px;
  border-bottom: 1px solid color-mix(in srgb, var(--ls-border-color, rgba(148, 163, 184, 0.25)) 55%, transparent);
  font-size: 16px;
  transition: background 0.1s ease, scale 0.12s ease, box-shadow 0.12s ease, opacity 0.12s ease;
  /*
   * Let the browser skip layout/paint of off-screen rows in long lists. The
   * intrinsic size is the content-box height of a row never rendered: padding
   * (7px + 7px) and the 1px border are added on top, giving the usual 39px row.
   * \`auto\` keeps a row's last rendered size. Full
   * re-renders replace every row, so \`ui/rowLayout.ts\` copies each old row's
   * height onto its replacement and restores the top visible row's position;
   * without it rows above the viewport fall back to the placeholder and scroll jumps.
   * Paint containment only clips descendants: the row's own box-shadow/outline
   * still render, and popovers/menus mount on \`doc.body\`, outside the row.
   */
  content-visibility: auto;
  contain-intrinsic-size: auto 24px;
}

.latm-task-row:hover {
  background: color-mix(in srgb, var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.12)) 55%, transparent);
}

.latm-task-row-selected {
  background: color-mix(in srgb, var(--ls-link-text-color, #3b82f6) 11%, transparent) !important;
}

.latm-task-row-selected:hover {
  background: color-mix(in srgb, var(--ls-link-text-color, #3b82f6) 16%, transparent) !important;
}

.latm-grouped-list {
  position: relative;
}

/* Size container of the narrow row layout (TASK_LIST_NARROW_QUERY). Popovers, drag overlays and the
   drop line mount on <body>, so the containment never clips them. */
${TASK_LIST_CONTAINER_SELECTOR} {
  container: latm-task-list / inline-size;
}

/* Drop line: one fixed element on <body>, moved with transform during drag (S6.4), so no
   inherited custom properties invalidate the list's descendants on every pointermove. */
.latm-drop-indicator {
  position: fixed;
  left: 0;
  top: 0;
  width: 0;
  height: 4px;
  margin-top: -2px;
  border-radius: 999px;
  background: var(--ls-link-text-color, #3b82f6);
  pointer-events: none;
  z-index: 9999;
  will-change: transform;
}

.latm-drop-indicator[hidden] {
  display: none;
}

.latm-drop-indicator::before {
  content: '';
  position: absolute;
  left: -8px;
  top: -3px;
  width: 10px;
  height: 10px;
  border-radius: 999px;
  border: 2.5px solid var(--ls-link-text-color, #3b82f6);
  background: var(--ls-primary-background-color, #ffffff);
  box-sizing: border-box;
}

@media (forced-colors: active) {
  .latm-drop-indicator {
    background: Highlight;
  }
  .latm-drop-indicator::before {
    border-color: Highlight;
  }
}

.latm-drag-ghost-more {
  position: fixed;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  color: #ffffff;
  background: var(--ls-link-text-color, #3b82f6);
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.2);
  white-space: nowrap;
}

.latm-drag-overlay {
  position: fixed;
  inset: 0;
  margin: 0;
  pointer-events: none;
  z-index: 9998;
}

/* A list inside a popover: above popovers and their sub-popovers. */
.latm-drag-overlay.latm-drag-above-popovers,
.latm-drop-indicator.latm-drag-above-popovers {
  z-index: 10065;
}

/* Generic drag classes (F1.7, \`ui/dragReorder.ts\`), shared by task rows and project items. */
.latm-drag-ghost,
.latm-drag-ghost:hover,
.latm-drag-ghost.latm-task-row-selected,
.latm-drag-ghost.latm-task-row-selected:hover,
.latm-drag-ghost.latm-proj-item-selected {
  position: fixed;
  z-index: 30;
  pointer-events: none;
  background: transparent !important;
  box-shadow: 0 8px 22px rgba(15, 23, 42, 0.16), 0 2px 6px rgba(15, 23, 42, 0.08);
  border-radius: 6px;
  scale: 1.01;
  opacity: 0.96;
}

.latm-drag-source {
  opacity: 0.3;
  pointer-events: none;
}

.latm-drag-source-secondary {
  opacity: 0.45;
  pointer-events: none;
}

.latm-drop-inside {
  box-shadow: inset 0 0 0 3px var(--ls-link-text-color, #3b82f6);
  background: color-mix(in srgb, var(--ls-link-text-color, #3b82f6) 10%, transparent) !important;
  border-radius: 5px;
}

.latm-subtask-toggle {
  width: 18px;
  height: 18px;
  padding: 2px;
  flex-shrink: 0;
  color: var(--ls-primary-text-color, inherit);
  transition: opacity 0.12s ease, background 0.12s ease, color 0.12s ease;
}

.latm-subtask-toggle-empty,
.latm-subtask-toggle-empty:hover {
  color: var(--ls-secondary-text-color, #94a3b8);
}

.latm-subtask-toggle-empty {
  opacity: 10%;
}

.latm-task-row:hover .latm-subtask-toggle-empty,
.latm-subtask-toggle-empty:focus-visible,
.latm-subtask-toggle-empty[aria-expanded='true'] {
  opacity: 0.42;
}

.latm-subtask-toggle-empty:hover {
  opacity: 0.62 !important;
}

.latm-drag-kbd-grabbed {
  position: relative;
  z-index: 10;
  background: color-mix(in srgb, var(--ls-link-text-color, #3b82f6) 10%, var(--ls-primary-background-color, #ffffff));
  box-shadow: 0 4px 14px rgba(15, 23, 42, 0.12);
  outline: 2px solid var(--ls-link-text-color, #3b82f6);
  outline-offset: -2px;
  border-radius: 5px;
}

.latm-task-row:has(.latm-drag-handle:focus-visible) {
  outline: 2px solid var(--ls-link-text-color, #3b82f6);
  outline-offset: -2px;
  border-radius: 5px;
}

/* No universal selector (S6.4): cursor/user-select on <html>/<body> plus the rows and
   handles that set their own cursor, instead of restyling every node in the document. */
html.latm-dragging-active,
body.latm-dragging-active,
.latm-dragging-active .latm-task-row,
.latm-dragging-active .latm-drag-source,
.latm-dragging-active .latm-drag-handle {
  cursor: grabbing !important;
  -webkit-user-select: none !important;
  user-select: none !important;
}

.latm-dragging-active .latm-hub-shell {
  overflow: visible;
}

.latm-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

@media (prefers-reduced-motion: reduce) {
  .latm-task-row,
  .latm-drag-handle,
  .latm-group {
    transition: none !important;
  }
}

.latm-task-row-done .latm-task-row-title {
  text-decoration: line-through;
  opacity: 0.55;
}

/* Closed status group rows are de-emphasized (row-level, so the title is not dimmed twice) */
.latm-task-row-closed {
  opacity: 0.55;
}

.latm-task-row-closed:hover,
.latm-task-row-closed:focus-within {
  opacity: 0.8;
}

.latm-task-row-closed.latm-task-row-done .latm-task-row-title {
  opacity: 1;
}

/* Context rows: ancestors excluded by filters, kept to preserve hierarchy (Notion-style) */
.latm-task-row-context {
  opacity: 0.5;
}

.latm-task-row-context:hover {
  opacity: 0.7;
}

.latm-task-row-context .latm-task-row-title {
  font-style: italic;
}

.latm-task-row-context .latm-row-select,
.latm-task-row-context .latm-subtask-toggle {
  pointer-events: none;
}

.latm-task-row-context .latm-row-select {
  visibility: hidden;
}

.latm-task-row-context .latm-row-title-area {
  cursor: default;
}

.latm-task-row-context button:disabled {
  cursor: default;
}

.latm-task-row.latm-task-row-context .latm-hover-reveal {
  visibility: hidden;
}

.latm-task-row-left {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  flex: 1;
}

.latm-drag-handle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 22px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--ls-secondary-text-color, #94a3b8);
  opacity: 0.35;
  cursor: grab;
  touch-action: none;
  -webkit-user-select: none;
  user-select: none;
  flex-shrink: 0;
  transition: opacity 0.12s ease, background 0.12s ease, color 0.12s ease;
}

.latm-task-row:hover .latm-drag-handle {
  opacity: 0.85;
}

.latm-drag-handle:is(:hover, :focus-visible, [data-latm-menu-open]) {
  opacity: 1;
  outline: none;
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.18));
  color: var(--ls-primary-text-color, inherit);
}

.latm-drag-handle[aria-pressed='true'] {
  opacity: 1;
  background: color-mix(in srgb, var(--ls-link-text-color, #3b82f6) 16%, transparent);
  color: var(--ls-link-text-color, #3b82f6);
}

/* F1.4: Projects pane manual-order handles (table, list, card grid). Like Tasks rows, the grip
   is always shown (base .latm-drag-handle opacity) and brightens on row hover. */
.latm-proj-row:hover .latm-proj-drag-handle,
.latm-proj-list-row:hover .latm-proj-drag-handle,
.latm-proj-card:hover .latm-proj-drag-handle,
.latm-proj-drag-handle:is(:focus-visible, [data-latm-menu-open]) {
  opacity: 0.85;
}

/* Card grid drop line: vertical, between two cards. */
.latm-drop-indicator.latm-drop-indicator-vertical {
  width: 4px;
  height: 0;
  margin-top: 0;
  margin-left: -2px;
}

.latm-drop-indicator.latm-drop-indicator-vertical::before {
  left: -3px;
  top: -8px;
}

.latm-hover-reveal {
  opacity: 0;
  transition: opacity 0.12s ease;
}

/* Faint while its row or card is hovered or has keyboard focus. \`:where\` keeps this as weak as the
   base rule, so the button's own states below win in every list. */
:where(.latm-task-row, .latm-proj-list-row, .latm-proj-row, .latm-proj-card):where(:hover, :not(.latm-row-editing):has(:focus-visible)) .latm-hover-reveal {
  opacity: 0.85;
}

/* A touch screen has no hover to reveal \`Add comment\`. */
@media (hover: none) {
  :where(.latm-row-comments-btn).latm-hover-reveal {
    opacity: 0.85;
  }
}

/* The empty labels icon is dimmed by its own 68% color-mix, which must not compound with 0.85. */
:where(.latm-task-row, .latm-proj-list-row):where(:hover, :not(.latm-row-editing):has(:focus-visible)) .latm-hover-reveal[data-latm-labels-empty],
.latm-hover-reveal:is(:hover, :focus-visible, [aria-expanded='true']) {
  opacity: 1;
}

/* A row's comments button (T-21183.5); without comments it is a .latm-hover-reveal placeholder. */
.latm-row-comments-btn,
.latm-row-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--ls-secondary-text-color, #64748b);
  cursor: pointer;
  flex-shrink: 0;
}

.latm-row-comments-btn {
  gap: 4px;
  width: auto;
  min-width: 22px;
  padding: 0 4px;
  font-size: 11.5px;
  font-weight: 600;
  white-space: nowrap;
}

.latm-row-comments-btn[aria-expanded='true'],
:is(.latm-row-comments-btn, .latm-row-icon-btn):is(:hover, :focus-visible) {
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.18));
  color: var(--ls-primary-text-color, inherit);
}

/* Match the Task/Project header's empty labels pill (.latm-meta-pill-muted) when revealed on
   row hover/focus without direct hover on the button itself. */
.latm-row-icon-btn[data-latm-labels-empty]:not(:hover):not(:focus-visible) {
  color: color-mix(in srgb, var(--ls-secondary-text-color, #64748b) 68%, transparent);
}

.latm-task-row-ticket-col {
  display: inline-flex;
  align-items: center;
  justify-content: flex-start;
  flex-shrink: 0;
  width: var(--latm-ticket-col-width, auto);
}

.latm-task-row-ticket {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0 5px;
  border-radius: 4px;
  background: var(--ls-primary-background-color, rgba(148, 163, 184, 0.16));
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.28));
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11.5px;
  font-weight: 600;
  line-height: 1.35;
  color: var(--ls-secondary-text-color, #64748b);
  min-width: 34px;
  flex-shrink: 0;
  white-space: nowrap;
}

.latm-row-title-area {
  position: relative;
  display: flex;
  align-items: center;
  flex: 1 1 0%;
  min-width: 0;
  min-height: 22px;
  cursor: text;
}

.latm-task-row-title {
  color: var(--ls-primary-text-color, inherit);
  font-size: 16px;
  font-weight: 400;
  text-align: left;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}

/* Shift/Cmd/Ctrl held (U-74): a click opens the page, so show a pointer (read-only rows too). */
.latm-open-modifier-held .latm-row-title-area:not(.latm-row-title-area-editing) {
  cursor: pointer;
}

.latm-row-title-input {
  width: 100%;
  min-width: 0;
  flex: 1;
  border: none;
  outline: none;
  border-radius: 4px;
  padding: 1px 1px;
  margin: -1px -1px;
  font: inherit;
  font-size: 16px;
  font-weight: 400;
  line-height: 1.4;
  color: var(--ls-primary-text-color, inherit);
  background: var(--ls-primary-background-color, #ffffff);
  box-shadow: 0 0 0 1.5px var(--ls-link-text-color, #3b82f6);
  box-sizing: border-box;
}

.latm-proj-list-row .latm-row-title-input {
  font-weight: 500;
}

.latm-row-open-btn {
  position: absolute;
  right: 0;
  top: 50%;
  transform: translateY(-50%);
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 22px;
  padding: 0 7px;
  border-radius: 5px;
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.38));
  background: var(--ls-primary-background-color, #ffffff);
  color: var(--ls-secondary-text-color, #64748b);
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  line-height: 1;
  cursor: pointer;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08);
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.12s ease, background 0.12s ease, color 0.12s ease, border-color 0.12s ease;
  z-index: 2;
  white-space: nowrap;
}

.latm-task-row:hover .latm-row-open-btn,
.latm-proj-row:hover .latm-row-open-btn,
.latm-proj-list-row:hover .latm-row-open-btn,
.latm-row-open-btn:focus-visible {
  opacity: 1;
  pointer-events: auto;
}

/* The icon shows where a click opens the page: main view, or the right sidebar with Shift (T-21250). */
:root:not(.latm-shift-held) .latm-row-open-icon-sidebar,
.latm-shift-held .latm-row-open-icon-main {
  display: none;
}

.latm-row-open-btn:hover {
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.18));
  color: var(--ls-primary-text-color, inherit);
  border-color: var(--ls-border-color, rgba(148, 163, 184, 0.55));
}

.latm-row-open-btn:focus-visible {
  outline: 2px solid var(--ls-link-text-color, #3b82f6);
  outline-offset: 1px;
}

.latm-row-editing .latm-row-open-btn {
  opacity: 0 !important;
  pointer-events: none !important;
}

.latm-task-row-right {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-shrink: 0;
}

/* Property slots of a List row (ui/rowProps.ts): never shrink, so each variant measures as drawn;
   ui/rowPropsFit.ts picks the variant shown. */
.latm-row-prop,
.latm-row-prop-variant {
  display: flex;
  align-items: center;
  gap: inherit;
  flex-shrink: 0;
}

.latm-row-prop[data-latm-row-prop-fit="hidden"],
.latm-row-prop[data-latm-row-prop-fit="compact"] > .latm-row-prop-full,
.latm-row-prop:not([data-latm-row-prop-fit="compact"]) > .latm-row-prop-compact,
.latm-row-prop > .latm-row-prop-min {
  display: none;
}

/* Shrunk: the full form inside the slot's inline max-width (never below its measured
   .latm-row-prop-min cut), ellipsizing its text (e.g. the project name's .latm-truncate). */
.latm-row-prop[data-latm-row-prop-fit="shrunk"] {
  overflow: hidden;
}

.latm-row-prop[data-latm-row-prop-fit="shrunk"] > .latm-row-prop-full {
  flex-shrink: 1;
  min-width: 0;
}

/* While a row is measured (one frame, before paint), every slot and variant is drawn. */
.latm-row-props-measuring .latm-row-prop,
.latm-row-props-measuring .latm-row-prop-variant {
  display: flex !important;
}

/* ...at its natural width: a slot measured again while shrunk (after web fonts load) drops its
   inline max-width, so its full form is not read squeezed. */
.latm-row-props-measuring .latm-row-prop {
  max-width: none !important;
  overflow: visible !important;
}

.latm-row-props-measuring .latm-row-prop-variant {
  flex-shrink: 0 !important;
}

.latm-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex-shrink: 0;
}

.latm-truncate {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* U-48: Tasks Hub row/card/table label pill. Paired with .latm-label-chip (the header pill
   look: tinted background + colored text set inline from the label's resolved color, no dot);
   this rule only sizes it for rows and lets the name ellipsize in narrow containers. */
.latm-row-label-chip {
  gap: 0;
  max-width: 140px;
  min-width: 0;
  padding: 1px 7px;
  font-size: 11px;
  white-space: nowrap;
  overflow: hidden;
}

.latm-row-label-chip:hover {
  box-shadow: inset 0 0 0 1px color-mix(in srgb, currentColor 35%, transparent);
}

/* A task row's project pill, and a flat list's parent task pill (T-21325). */
.latm-row-proj-pill {
  position: relative;
  display: inline-flex;
  align-items: center;
  max-width: 154px;
  overflow: hidden;
  border-radius: 5px;
  border: 1px solid color-mix(in srgb, var(--ls-border-color, rgba(148, 163, 184, 0.28)) 75%, transparent);
  background: color-mix(in srgb, var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.12)) 65%, transparent);
  color: var(--ls-secondary-text-color, #64748b);
  font-size: 11px;
  transition: border-color 0.12s ease, color 0.12s ease;
}

.latm-row-proj-pill:hover,
.latm-row-proj-pill:focus-within {
  color: var(--ls-primary-text-color, inherit);
  border-color: var(--ls-border-color, rgba(148, 163, 184, 0.45));
}

.latm-row-proj-link {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  max-width: 100%;
  padding: 2px 6px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: inherit;
  font: inherit;
  white-space: nowrap;
  cursor: pointer;
  transition: color 0.12s ease;
}

.latm-row-proj-link:focus-visible {
  outline: 2px solid var(--ls-link-text-color, #3b82f6);
  outline-offset: -2px;
}

.latm-row-date-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 5px;
  border-radius: 5px;
  border: none;
  background: transparent;
  color: var(--ls-secondary-text-color, #64748b);
  font-size: 11.5px;
  white-space: nowrap;
  cursor: pointer;
}

.latm-row-date-btn:hover {
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.16));
  color: var(--ls-primary-text-color, inherit);
}

.latm-row-timestamp {
  display: inline-flex;
  align-items: center;
  padding: 2px 6px;
  border-radius: 5px;
  color: var(--ls-secondary-text-color, #64748b);
  font-size: 11px;
  flex-shrink: 0;
  white-space: nowrap;
}

.latm-row-ghost-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 6px;
  border-radius: 5px;
  border: none;
  background: transparent;
  color: var(--ls-secondary-text-color, #64748b);
  font-size: 11px;
  cursor: pointer;
}

.latm-row-ghost-btn:hover {
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.16));
  color: var(--ls-primary-text-color, inherit);
  opacity: 1 !important;
}

/* ---------- Projects Pane (Table & Card Grid) ---------- */
.latm-view-toggle {
  display: inline-flex;
  align-items: center;
  padding: 2px;
  border-radius: 6px;
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.3));
  background: var(--ls-primary-background-color, transparent);
}

.latm-view-toggle-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 3px 6px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--ls-secondary-text-color, #64748b);
  cursor: pointer;
}

.latm-view-toggle-btn:hover {
  color: var(--ls-primary-text-color, inherit);
}

.latm-view-toggle-btn-active {
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.2));
  color: var(--ls-primary-text-color, inherit);
}

.latm-table-scroll-wrap {
  overflow-x: auto;
  max-inline-size: 100%;
  container-type: inline-size;
}

.latm-table-scroll-wrap:focus-visible {
  outline: 2px solid var(--ls-link-text-color, #3b82f6);
  outline-offset: -2px;
}

/* Shared Table view (Tasks + Projects, U-46/U-53; ui/table.ts). Each .latm-table-layout-<id>
   rule (generated from TABLE_LAYOUTS) sets the grid tracks and their minimum width; the header,
   rows and their scroll region all carry it. Compact layouts narrow --latm-table-pad-inline. */
${tableLayoutCss()}

.latm-table-header,
.latm-table-row {
  display: grid;
  grid-template-columns: var(--latm-table-columns);
  gap: ${TABLE_COLUMN_GAP_PX}px;
  align-items: center;
  justify-content: stretch;
  padding: 7px var(--latm-table-pad-inline, 16px);
  min-width: calc(var(--latm-table-min-tracks) + 2 * var(--latm-table-pad-inline, 16px));
  box-sizing: border-box;
}

/* Group headers stay at the top level; each group (or the ungrouped table) is its own scroll
   region whose children (header, rows, quick-add, empty message) span the full table width. */
.latm-table-scroll-wrap > * {
  min-width: calc(var(--latm-table-min-tracks) + 2 * var(--latm-table-pad-inline, 16px));
  box-sizing: border-box;
}

.latm-table-row {
  border-bottom: 1px solid color-mix(in srgb, var(--ls-border-color, rgba(148, 163, 184, 0.25)) 55%, transparent);
  font-size: 16px;
}

.latm-table-row:hover {
  background: color-mix(in srgb, var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.12)) 55%, transparent);
}

/* Table header first column: select-all checkbox + spacers matching the row controls
   (drag handle / subtask chevron, 18px each) so the label lines up with the ticket pills. */
.latm-table-header-spacer {
  flex: 0 0 18px;
  inline-size: 18px;
}

/* Table view group header: no checkbox, so center the 18px collapse chevron over the 14px
   checkbox column below it (U-46). */
.latm-group-header-table .latm-group-toggle {
  margin-inline-start: -2px;
}

.latm-table-header-checkbox-spacer {
  flex-basis: 14px;
  inline-size: 14px;
}

.latm-table-header-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.latm-table-header {
  position: sticky;
  inset-block-start: 0;
  z-index: 2;
  border-bottom: 1px solid color-mix(in srgb, var(--ls-border-color, rgba(148, 163, 184, 0.25)) 60%, transparent);
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--ls-secondary-text-color, #64748b);
  background: var(--ls-secondary-background-color, var(--ls-primary-background-color, #f8fafc));
}

.latm-table-header-cell {
  white-space: nowrap;
  /* Center the uppercase titles on their cap height rather than the font's line box, which
     leaves them sitting slightly high (U-55). No-op where text-box is unsupported. */
  text-box: trim-both cap alphabetic;
}

/* Header titles after the first column are inset by the cell controls' inline padding
   (TABLE_CELL_INSET_PX), so they line up with their column's content, not the control's
   padding box (U-53). */
.latm-table-header-cell + .latm-table-header-cell {
  min-width: 0;
  padding-inline-start: ${TABLE_CELL_INSET_PX}px;
  overflow: hidden;
  text-overflow: ellipsis;
}

.latm-table-col-name {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.latm-table-col-status,
.latm-table-col-priority,
.latm-table-col-parent,
.latm-table-col-project,
.latm-table-col-date {
  display: flex;
  align-items: center;
  min-width: 0;
}

:is(.latm-table-col-parent, .latm-table-col-project) .latm-row-proj-pill {
  max-width: 100%;
}

.latm-table-col-progress {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  /* Same inset as the cell buttons' padding, so it lines up with its header title. */
  padding-inline-start: ${TABLE_CELL_INSET_PX}px;
  white-space: nowrap;
}

.latm-table-col-progress .latm-progress-track {
  width: 72px;
  flex-shrink: 0;
}

.latm-table-col-labels {
  display: flex;
  align-items: center;
  /* Left-aligned like the other columns: header title and the label pills. */
  justify-content: flex-start;
  gap: 4px;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
}

/* U-48/U-53: the labels column has a fixed width (TABLE_COLUMN_WIDTHS.labels, ui/table.ts).
   Each label is its own pill button starting at the cell edge, like the List view.
   fitLabelPills picks how many pills fit; they render at full width and only the last one
   (.latm-label-pill-shrink) shrinks and ellipsizes, so earlier pills are never cut short. */
.latm-table-col-labels .latm-row-label-chip {
  flex: 0 0 auto;
  max-width: none;
  font-family: inherit;
}

.latm-table-col-labels .latm-row-label-chip.latm-label-pill-shrink {
  flex: 0 1 auto;
  min-width: 0;
  max-width: 100%;
}

.latm-table-col-labels .latm-labels-more-btn {
  flex: 0 0 auto;
}

/* Projects List View */
.latm-proj-list {
  display: flex;
  flex-direction: column;
}

.latm-proj-list-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 7px 16px;
  border-bottom: 1px solid color-mix(in srgb, var(--ls-border-color, rgba(148, 163, 184, 0.25)) 55%, transparent);
  font-size: 16px;
  transition: background 0.1s ease;
}

.latm-proj-list-row:hover {
  background: color-mix(in srgb, var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.12)) 55%, transparent);
}

.latm-proj-row {
  transition: background 0.1s ease;
}

.latm-proj-title {
  color: var(--ls-primary-text-color, inherit);
  font-size: 16px;
  text-align: left;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}

.latm-proj-status-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 100%;
  min-width: 0;
  padding: 2px ${TABLE_CELL_INSET_PX}px;
  border-radius: 6px;
  border: 1px solid color-mix(in srgb, var(--ls-border-color, rgba(148, 163, 184, 0.28)) 75%, transparent);
  background: color-mix(in srgb, var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.12)) 65%, transparent);
  color: var(--ls-primary-text-color, inherit);
  font-size: 11.5px;
  white-space: nowrap;
  cursor: pointer;
}

.latm-proj-status-pill svg {
  flex-shrink: 0;
}

.latm-proj-status-pill:hover {
  border-color: var(--ls-border-color, rgba(148, 163, 184, 0.45));
}

.latm-proj-cell-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 100%;
  min-width: 0;
  padding: 2px ${TABLE_CELL_INSET_PX}px;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--ls-secondary-text-color, #64748b);
  font-size: 12px;
  white-space: nowrap;
  cursor: pointer;
}

/* An empty table cell's "—" button (Project, Due/Target, Labels; not Priority, whose icon
   always shows) sits 3px further right so the dash lines up under the column title. */
.latm-table-cell-empty {
  margin-inline-start: 3px;
}

.latm-proj-cell-btn svg {
  flex-shrink: 0;
}

.latm-proj-cell-btn:hover {
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.16));
  color: var(--ls-primary-text-color, inherit);
}

.latm-proj-prog-count {
  font-size: 11.5px;
  color: var(--ls-secondary-text-color, #64748b);
}

/* Projects Card Grid */
.latm-proj-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 12px;
  padding: 16px;
}

.latm-proj-card {
  display: flex;
  flex-direction: column;
  border-radius: 10px;
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.28));
  background: var(--ls-primary-background-color, transparent);
  overflow: hidden;
  transition: border-color 0.12s ease;
}

.latm-proj-card:hover {
  border-color: color-mix(in srgb, var(--ls-link-text-color, #3b82f6) 55%, var(--ls-border-color, rgba(148, 163, 184, 0.35)));
}

.latm-proj-card-body {
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  flex: 1;
}

.latm-proj-card-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.latm-proj-card-id,
.latm-proj-card-meta {
  display: flex;
  align-items: center;
  gap: 6px;
}

.latm-proj-card-status {
  font-size: 11px;
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.14));
  color: var(--ls-secondary-text-color, #64748b);
}

.latm-proj-card-title {
  border: none;
  background: transparent;
  padding: 0;
  text-align: left;
  font-size: 14px;
  font-weight: 600;
  color: var(--ls-primary-text-color, inherit);
  cursor: pointer;
}

.latm-proj-card-title:hover {
  color: var(--ls-link-text-color, #3b82f6);
}

.latm-proj-card-labels {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: auto;
  padding-top: 4px;
}

.latm-proj-card-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 9px 14px;
  border-top: 1px solid color-mix(in srgb, var(--ls-border-color, rgba(148, 163, 184, 0.25)) 60%, transparent);
  background: color-mix(in srgb, var(--ls-secondary-background-color, rgba(148, 163, 184, 0.08)) 65%, transparent);
}

.latm-proj-card-prog {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1;
}

.latm-progress-track-flex {
  flex: 1 1 auto;
  width: auto;
}

.latm-proj-card-foot-right {
  display: flex;
  align-items: center;
  gap: 6px;
}

/* ---------- Logseq TODOs Pane (Embedded Triage List) ---------- */
.latm-legacy-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 14px;
  padding: 10px 16px;
  border-bottom: 1px solid color-mix(in srgb, var(--ls-border-color, rgba(148, 163, 184, 0.25)) 55%, transparent);
  transition: background 0.1s ease;
}

.latm-legacy-row:hover {
  background: color-mix(in srgb, var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.12)) 55%, transparent);
}

.latm-legacy-row-left {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  min-width: 0;
  flex: 1;
}

.latm-legacy-marker {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 2px 7px;
  border-radius: 5px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.03em;
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.18));
  color: var(--ls-secondary-text-color, #64748b);
  flex-shrink: 0;
  margin-top: 1px;
}

.latm-legacy-marker-doing,
.latm-legacy-marker-now {
  background: rgba(59, 130, 246, 0.16);
  color: #3b82f6;
}

.latm-legacy-marker-waiting {
  background: rgba(245, 158, 11, 0.18);
  color: #d97706;
}

.latm-legacy-text-col {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  flex: 1;
}

.latm-legacy-content {
  font-size: 16px;
  line-height: 1.45;
  color: var(--ls-primary-text-color, inherit);
  white-space: pre-wrap;
  word-break: break-word;
}

.latm-legacy-page-btn {
  align-self: flex-start;
  border: none;
  background: transparent;
  padding: 0;
  font-size: 11.5px;
  color: var(--ls-secondary-text-color, #64748b);
  cursor: pointer;
}

.latm-legacy-page-btn:hover {
  color: var(--ls-link-text-color, #3b82f6);
  text-decoration: underline;
}

.latm-legacy-row-right {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

/* ---------- Modals & Slide-Over Drawers ---------- */
.latm-modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 10040;
  background: rgba(15, 23, 42, 0.45);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
}

.latm-modal {
  width: 100%;
  max-width: 520px;
  max-height: 88vh;
  overflow-y: auto;
  border-radius: 12px;
  background: var(--ls-primary-background-color, #ffffff);
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.35));
  box-shadow: 0 20px 50px rgba(0, 0, 0, 0.3);
  color: var(--ls-primary-text-color, #1e293b);
  padding: 18px 20px;
}

/* Beside the slot it was opened from (src/ui/modalPlacement.ts), which stays readable. */
.latm-modal-backdrop[data-latm-modal-beside] {
  background: rgba(15, 23, 42, 0.15);
}

.latm-modal-backdrop[data-latm-modal-beside] > .latm-modal {
  position: fixed;
  box-sizing: border-box;
}

.latm-modal-title {
  margin: 0 0 14px 0;
  font-size: 17px;
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.latm-form-field {
  margin-bottom: 12px;
}

.latm-form-label {
  display: block;
  font-size: 12px;
  font-weight: 600;
  color: var(--ls-secondary-text-color, #64748b);
  margin-bottom: 5px;
}

/* Settings drawer: Notifications (U-30). Group toggles sit under, and are greyed out by, the master. */
.latm-settings-notifications {
  border-top: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.22));
  padding-top: 12px;
  margin-top: 4px;
}

.latm-settings-notification-groups {
  padding-left: 24px;
}

.latm-settings-notification-groups-disabled {
  opacity: 0.5;
}

.latm-settings-notification-groups-disabled label {
  cursor: not-allowed !important;
}

.latm-input {
  width: 100%;
  box-sizing: border-box;
  padding: 7px 10px;
  border-radius: 7px;
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.35));
  background: var(--ls-secondary-background-color, #f8fafc);
  color: var(--ls-primary-text-color, inherit);
  font-size: 13.5px;
  outline: none;
}

.latm-input:focus {
  border-color: var(--ls-link-text-color, #3b82f6);
}

.latm-picker-trigger {
  width: 100%;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 7px 10px;
  border-radius: 7px;
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.35));
  background: var(--ls-secondary-background-color, #f8fafc);
  color: var(--ls-primary-text-color, inherit);
  font-size: 13.5px;
  text-align: left;
  cursor: pointer;
  outline: none;
  transition: border-color 0.12s ease, background 0.12s ease;
}

.latm-picker-trigger:hover,
.latm-picker-trigger:focus-visible {
  border-color: var(--ls-link-text-color, #3b82f6);
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.12));
}

.latm-picker-trigger-muted {
  color: var(--ls-secondary-text-color, #64748b);
}

.latm-picker-trigger-label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.latm-picker-trigger-chevron {
  display: inline-flex;
  align-items: center;
  color: var(--ls-secondary-text-color, #64748b);
  flex-shrink: 0;
}

.latm-modal-labels-field {
  width: 100%;
  box-sizing: border-box;
  min-height: 36px;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  padding: 5px 8px;
  border-radius: 7px;
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.35));
  background: var(--ls-secondary-background-color, #f8fafc);
}

.latm-form-grid-2 {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}

.latm-form-error {
  margin-top: 4px;
  font-size: 12px;
  color: #ef4444;
}

/* New Project modal custom properties (U-44): two columns that never overflow; URL fields span both. */
.latm-modal-cprops {
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  column-gap: 10px;
  row-gap: 0;
}

.latm-modal-cprops .latm-form-field-wide {
  grid-column: 1 / -1;
}

.latm-modal-cprop-link-inputs {
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
}

.latm-modal-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 16px;
}

/* Create Task dialog (src/ui/createTaskDialog.ts): large title, Properties table, description outliner. */
.latm-modal.latm-modal-create-task {
  max-width: 680px;
}

/* Borderless: !important keeps Logseq's and themes' input styles (focus ring included) out. */
.latm-create-task-title {
  width: 100%;
  box-sizing: border-box;
  margin: 0 !important;
  padding: 0 6px !important;
  border: none !important;
  border-radius: 0 !important;
  background: transparent !important;
  box-shadow: none !important;
  color: var(--ls-primary-text-color, inherit);
  font-family: inherit;
  font-size: 24px;
  font-weight: 700;
  line-height: 1.35;
  outline: none !important;
}

/* Same look as a Task page's description placeholder (.latm-description-placeholder-text), which
   also goes away once the description is being edited. */
.latm-create-task-title::placeholder,
.latm-desc-input::placeholder {
  color: var(--ls-primary-text-color, currentColor);
  opacity: 0.35;
}

.latm-desc-input:focus::placeholder {
  opacity: 0;
}

.latm-modal-create-task .latm-form-error {
  padding: 0 6px;
}

.latm-create-task-props {
  --latm-props-label-width: 124px;
  margin-top: 12px;
}

/* Description outliner (src/ui/descriptionEditor.ts). */
.latm-desc-editor {
  min-height: 120px;
  margin-top: 12px;
  padding: 12px 6px 0;
  border-top: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.3));
  font-size: 14px;
  line-height: 1.5;
  cursor: text;
}

.latm-desc-bullet {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 2px 0;
  padding-left: calc(var(--latm-desc-depth, 0) * 24px);
}

.latm-desc-dot {
  flex: 0 0 auto;
  width: 6px;
  height: 6px;
  /* Centered on the first line (1.5em high). */
  margin: calc(0.75em - 3px) 4px 0;
  border-radius: 50%;
  background: var(--ls-block-bullet-color, #94a3b8);
}

/* The hidden copy of the text gives the cell, and so the textarea on top of it, its height. */
.latm-desc-text {
  display: grid;
  flex: 1 1 auto;
  min-width: 0;
}

.latm-desc-text::after {
  content: attr(data-latm-desc-text) ' ';
  visibility: hidden;
}

.latm-desc-text::after,
.latm-desc-input {
  grid-area: 1 / 1;
  min-width: 0;
  /* !important as on the title: the textarea must wrap exactly like the copy that sizes it. */
  margin: 0 !important;
  padding: 0 !important;
  border: none !important;
  font-family: inherit;
  font-size: inherit;
  font-weight: inherit;
  line-height: inherit;
  letter-spacing: inherit;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.latm-desc-input {
  width: 100%;
  height: 100%;
  min-height: 0 !important;
  resize: none;
  overflow: hidden;
  border-radius: 0 !important;
  background: transparent !important;
  box-shadow: none !important;
  color: var(--ls-primary-text-color, inherit);
  outline: none !important;
}

/* Bulk update progress warning (src/ui/bulkProgress.ts): above other plugin modals. */
.latm-bulk-progress-backdrop {
  z-index: 10050;
}

.latm-modal.latm-bulk-progress {
  max-width: 420px;
}

.latm-bulk-progress-title {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 8px 0;
  font-size: 14px;
  font-weight: 700;
  letter-spacing: 0.04em;
  color: #d97706;
}

.latm-bulk-progress-message {
  margin: 0 0 14px 0;
  font-size: 13.5px;
  line-height: 1.5;
}

.latm-bulk-progress-bar {
  width: 100%;
  height: 8px;
  border-radius: 999px;
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.25));
  overflow: hidden;
}

.latm-bulk-progress-fill {
  width: 0;
  height: 100%;
  border-radius: 999px;
  background: #f59e0b;
  transition: width 0.2s ease;
}

.latm-bulk-progress-count {
  margin-top: 6px;
  font-size: 12.5px;
  color: var(--ls-secondary-text-color, #64748b);
  font-variant-numeric: tabular-nums;
}

.latm-drawer-backdrop {
  position: fixed;
  inset: 0;
  z-index: 10030;
  background: rgba(15, 23, 42, 0.35);
  display: flex;
  justify-content: flex-end;
}

/* Logseq's header and right sidebar top bar are Electron window-drag regions, which take clicks even
   from elements painted over them. The drawer opts out so its close button works (T-21317). */
.latm-drawer {
  width: 100%;
  max-width: 580px;
  height: 100%;
  -webkit-app-region: no-drag;
  background: var(--ls-primary-background-color, #ffffff);
  border-left: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.35));
  box-shadow: -8px 0 32px rgba(0, 0, 0, 0.25);
  color: var(--ls-primary-text-color, #1e293b);
  display: flex;
  flex-direction: column;
}

.latm-drawer-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 18px;
  border-bottom: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.25));
}

.latm-drawer-body {
  flex: 1;
  overflow-y: auto;
  padding: 16px 18px;
}

.latm-settings-tabs {
  margin-bottom: 14px;
}

.latm-settings-hint {
  font-size: 12px;
  color: var(--ls-secondary-text-color, #64748b);
  line-height: 1.45;
}

.latm-settings-groups-wrap {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin-bottom: 16px;
}

.latm-settings-group-card {
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.28));
  border-radius: 10px;
  background: var(--ls-secondary-background-color, rgba(148, 163, 184, 0.05));
  padding: 10px 12px;
  transition: border-color 0.14s ease, background 0.14s ease, box-shadow 0.14s ease;
}

.latm-settings-group-drop-active {
  border-color: var(--ls-link-text-color, #3b82f6);
  background: color-mix(in srgb, var(--ls-link-text-color, #3b82f6) 8%, var(--ls-secondary-background-color, transparent));
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--ls-link-text-color, #3b82f6) 18%, transparent);
}

.latm-settings-group-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
}

.latm-settings-group-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 16px;
}

.latm-settings-group-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.latm-settings-group-empty {
  font-size: 12px;
  color: var(--ls-secondary-text-color, #64748b);
  border: 1px dashed var(--ls-border-color, rgba(148, 163, 184, 0.35));
  border-radius: 7px;
  padding: 10px 12px;
  text-align: center;
}

.latm-status-row-wrap {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.latm-status-dnd-row {
  display: grid;
  grid-template-columns: 18px 46px 1fr auto 28px;
  gap: 8px;
  align-items: center;
  padding: 4px 6px;
  border-radius: 7px;
  background: var(--ls-primary-background-color, #ffffff);
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.25));
  transition: opacity 0.12s ease, border-color 0.12s ease, box-shadow 0.12s ease;
}

.latm-status-default-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  border-radius: 999px;
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.3));
  background: transparent;
  color: var(--ls-secondary-text-color, #64748b);
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.12s ease, border-color 0.12s ease, color 0.12s ease;
}

.latm-status-default-btn:hover {
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.14));
  color: var(--ls-primary-text-color, inherit);
}

.latm-status-default-btn-active {
  border-color: color-mix(in srgb, var(--ls-link-text-color, #3b82f6) 45%, transparent);
  background: color-mix(in srgb, var(--ls-link-text-color, #3b82f6) 12%, transparent);
  color: var(--ls-link-text-color, #3b82f6);
  font-weight: 600;
}

.latm-status-default-btn-active svg {
  fill: currentColor;
}

.latm-settings-migration-banner {
  margin-top: 10px;
  padding: 8px 11px;
  border-radius: 8px;
  border: 1px solid color-mix(in srgb, var(--ls-link-text-color, #3b82f6) 35%, transparent);
  background: color-mix(in srgb, var(--ls-link-text-color, #3b82f6) 8%, var(--ls-secondary-background-color, transparent));
  color: var(--ls-primary-text-color, inherit);
  font-size: 12px;
  line-height: 1.45;
}

.latm-status-dnd-row:hover {
  border-color: var(--ls-border-color, rgba(148, 163, 184, 0.5));
}

.latm-status-row-dragging {
  opacity: 0.45;
}

.latm-status-row-drop-before {
  box-shadow: 0 -2px 0 0 var(--ls-link-text-color, #3b82f6);
}

.latm-settings-grip {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--ls-secondary-text-color, #94a3b8);
  cursor: grab;
}

.latm-settings-grip:active {
  cursor: grabbing;
}

.latm-icon-picker-trigger {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  height: 30px;
  padding: 0 6px;
  border-radius: 6px;
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.35));
  background: var(--ls-secondary-background-color, rgba(148, 163, 184, 0.08));
  color: var(--ls-primary-text-color, inherit);
  cursor: pointer;
  transition: border-color 0.12s ease, background 0.12s ease;
}

.latm-icon-picker-trigger:hover {
  border-color: var(--ls-link-text-color, #3b82f6);
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.16));
}

.latm-icon-picker-caret {
  display: inline-flex;
  color: var(--ls-secondary-text-color, #64748b);
}

.latm-status-add-box {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 6px;
  border-radius: 7px;
  border: 1px dashed var(--ls-link-text-color, #3b82f6);
  background: var(--ls-primary-background-color, #ffffff);
}

.latm-status-add-row {
  display: grid;
  grid-template-columns: 46px 1fr auto 28px;
  gap: 6px;
  align-items: center;
}

.latm-input-error {
  border-color: #ef4444 !important;
  box-shadow: 0 0 0 1px rgba(239, 68, 68, 0.25);
}

.latm-inline-field-error {
  font-size: 11.5px;
  color: #ef4444;
  padding-left: 24px;
}

.latm-status-add-box .latm-inline-field-error {
  padding-left: 52px;
}

/* ---------- Visual Icon Picker Popover ---------- */
.latm-icon-picker-popover {
  width: 288px;
  max-width: 296px;
  z-index: 10070;
}

.latm-icon-picker-search-wrap {
  padding: 8px 10px;
  border-bottom: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.2));
}

/* Bordered field box (icon + input on one row); the focus ring lives here. */
.latm-icon-picker-search {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 8px;
  margin: 0;
  box-sizing: border-box;
  border-radius: 6px;
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.35));
  background: var(--ls-secondary-background-color, #f8fafc);
  color: var(--ls-secondary-text-color, #64748b);
  cursor: text;
  transition: border-color 0.12s ease, box-shadow 0.12s ease;
}

.latm-icon-picker-search:focus-within {
  border-color: var(--ls-link-text-color, #3b82f6);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--ls-link-text-color, #3b82f6) 22%, transparent);
}

.latm-icon-picker-search svg {
  flex-shrink: 0;
}

/* Bare input: !important beats Logseq's global input[type="text"] /
   form-plugin styles (border, padding, height, focus box-shadow), since the
   popover is appended to the host document. Same reset as .latm-search-input. */
.latm-icon-picker-search-input {
  flex: 1;
  width: 100%;
  min-width: 0;
  height: 20px;
  min-height: 0;
  margin: 0 !important;
  padding: 0 !important;
  border: none !important;
  border-radius: 0 !important;
  box-shadow: none !important;
  outline: none !important;
  background: transparent !important;
  color: var(--ls-primary-text-color, #1e293b);
  font-size: 13px;
  line-height: 20px;
}

.latm-icon-picker-search-input::placeholder {
  color: var(--ls-secondary-text-color, #64748b);
  opacity: 0.8;
}

.latm-icon-picker-colors {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  padding: 8px 10px;
  border-bottom: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.2));
}

.latm-color-swatch {
  width: 17px;
  height: 17px;
  border-radius: 999px;
  border: 2px solid transparent;
  padding: 0;
  cursor: pointer;
  transition: transform 0.1s ease, box-shadow 0.1s ease;
}

.latm-color-swatch:hover {
  transform: scale(1.14);
}

.latm-color-swatch-active {
  box-shadow: 0 0 0 2px var(--ls-primary-background-color, #ffffff), 0 0 0 3.5px var(--ls-link-text-color, #3b82f6);
}

.latm-icon-picker-custom-color {
  width: 22px;
  height: 22px;
  padding: 0;
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.35));
  border-radius: 5px;
  background: transparent;
  cursor: pointer;
  margin-left: auto;
}

/* ---------- Label colors (F1.3): labels picker rows + Settings section ---------- */
.latm-label-color-palette {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

/* ---------- Option picker chips + edit menu (U-29) ---------- */
/* The value as a colored chip; long values truncate inside it. */
.latm-option-item {
  min-width: 0;
}

.latm-option-chip {
  max-width: 100%;
  min-width: 0;
  cursor: inherit;
}

.latm-option-edit-btn {
  flex-shrink: 0;
}

/* Unselected rows: the edit button shows on row hover / keyboard focus (or while its menu is open). */
.latm-option-row .latm-option-edit-btn {
  opacity: 0;
}

.latm-option-row:hover .latm-option-edit-btn,
.latm-option-row:focus-within .latm-option-edit-btn,
.latm-option-row .latm-option-edit-btn[aria-expanded='true'] {
  opacity: 1;
}

.latm-option-edit-menu {
  width: 248px;
  padding: 2px 0 4px;
  font-size: 13px;
}

.latm-option-edit-section {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 0 10px 8px;
}

/* Section titles: compact, no rule under them (the menu is small). */
.latm-option-edit-section > .latm-popover-header {
  padding: 8px 0 0;
  border-bottom: none;
}

.latm-option-edit-menu > .latm-popover-header {
  padding: 8px 10px 0;
  border-bottom: none;
}

/* One rule between consecutive sections (below Name, above Delete). */
.latm-option-edit-section + .latm-option-edit-section {
  border-top: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.2));
}

.latm-option-edit-rename-section {
  padding-bottom: 10px;
}

.latm-option-edit-rename-row {
  display: flex;
  align-items: stretch;
  gap: 6px;
}

.latm-option-edit-rename-row .latm-option-edit-input {
  flex: 1 1 auto;
  min-width: 0;
  margin: 0;
  padding: 5px 8px;
  font-size: 13px;
}

.latm-option-edit-rename-row .latm-btn {
  flex-shrink: 0;
  justify-content: center;
  white-space: nowrap;
}

.latm-option-edit-error {
  font-size: 11.5px;
  color: var(--ls-error-text-color, #dc2626);
}

.latm-option-edit-delete-section {
  padding: 4px 4px 0;
}

.latm-option-edit-delete-section .latm-option-edit-note {
  padding: 0 6px 4px;
}

.latm-option-edit-delete {
  gap: 6px;
  padding: 6px 6px;
  font-size: 13px;
  color: var(--ls-error-text-color, #dc2626);
}

.latm-option-edit-delete:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.latm-option-edit-note {
  font-size: 12px;
  color: var(--ls-secondary-text-color, #64748b);
}

.latm-option-edit-message {
  font-size: 12px;
  color: var(--ls-primary-text-color, #1e293b);
  line-height: 1.4;
}

.latm-option-edit-confirm {
  padding-top: 6px;
}

.latm-option-edit-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
}

.latm-label-color-swatches {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: 4px;
}

/* Smaller than the status icon picker's swatches so all 12 fit on one row. */
.latm-label-color-swatches .latm-color-swatch {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
}

/* Native picker and hex field share one left-aligned row of equal height. */
.latm-label-color-custom-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.latm-label-color-custom-row .latm-label-color-custom {
  width: 26px;
  height: 26px;
  margin: 0;
  flex-shrink: 0;
}

.latm-label-color-hex {
  box-sizing: border-box;
  width: 84px;
  height: 26px;
  margin: 0;
  padding: 0 6px;
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.35));
  border-radius: 6px;
  background: var(--ls-primary-background-color, transparent);
  color: var(--ls-primary-text-color, inherit);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  line-height: 24px;
  text-transform: uppercase;
}

.latm-label-color-hex:focus {
  outline: none;
  border-color: var(--ls-link-text-color, #3b82f6);
}

.latm-icon-picker-body {
  padding: 6px 8px 10px;
  max-height: 260px;
  overflow-y: auto;
}

.latm-icon-picker-grid {
  display: grid;
  grid-template-columns: repeat(6, 1fr);
  gap: 4px;
  margin: 4px 0 8px;
}

.latm-icon-picker-cell {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 36px;
  border-radius: 7px;
  border: 1px solid transparent;
  background: transparent;
  cursor: pointer;
  transition: background 0.1s ease, border-color 0.1s ease;
}

.latm-icon-picker-cell:hover {
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.16));
}

.latm-icon-picker-cell-active {
  border-color: var(--ls-link-text-color, #3b82f6);
  background: color-mix(in srgb, var(--ls-link-text-color, #3b82f6) 12%, transparent);
}

.latm-icon-picker-empty {
  padding: 18px 8px;
  text-align: center;
  font-size: 12px;
  color: var(--ls-secondary-text-color, #64748b);
}

/* ---------- Left Sidebar Shortcut ----------
   Markup mirrors native .nav-header items, so Logseq's own CSS supplies row
   padding, typography and hover/active states. Only the inline SVG needs
   sizing to match the native tabler icon glyph. The toggle shares the row's grid
   cell, so it sits over the row's right edge without nesting inside it. */
.latm-sidebar-nav {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
}

.latm-sidebar-item,
.latm-sidebar-toggle {
  grid-area: 1 / 1;
}

.latm-sidebar-item,
.latm-sidebar-subitem {
  cursor: pointer;
  user-select: none;
}

.latm-sidebar-toggle {
  justify-self: end;
  align-self: center;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  margin-right: 4px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: inherit;
  opacity: 0.6;
  cursor: pointer;
  transition: background-color 0.15s, opacity 0.15s;
}

/* Mixed from the text color: the theme's own hover color is what Logseq paints the hovered or
   active row with, so it would be invisible on top of it. */
.latm-sidebar-toggle:hover,
.latm-sidebar-toggle:focus-visible {
  background: color-mix(in srgb, currentColor 18%, transparent);
  opacity: 1;
}

/* \`a.item\` is needed to outrank Logseq's \`.left-sidebar-inner a.item\` padding and hover. The
   indent lines the icons up with the parent row's label. */
.left-sidebar-inner a.item.latm-sidebar-subitem {
  padding-left: 34px;
}

.left-sidebar-inner a.item.latm-sidebar-subitem[aria-disabled='true'] {
  background: transparent;
  opacity: 0.45;
  cursor: default;
}

.latm-sidebar-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.latm-sidebar-icon svg {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
}

/* Recents rows (T-21320) are native \`justify-between\` flex links: keep the pill at the row's
   start, indented to sit ~10px left of the page glyphs in other rows (T-21330), which start 17px
   in: Logseq's icon box (\`.page-icon.ml-3.justify-center\`) has a 12px margin and centers the ~10px
   wide glyph in 20px. The pill shrinks with the sidebar, cutting the title (.latm-pill). */
.latm-recent-pill {
  margin: 0 auto 0 7px;
}

/* The pill takes the page icon's place (T-21330). Tied to the pill being in the row, so the
   icon goes and comes back with it. */
#left-sidebar .recent-item a:has(> .latm-recent-pill) > .page-icon {
  display: none;
}

/* Logseq's ••• button, shown on hover, is absolutely positioned over the last ~34px of the row,
   past the row's own 24px padding. Always reserve its space, so the pill does not resize on hover. */
#left-sidebar .recent-item a:has(> .latm-recent-pill) {
  padding-right: 38px;
}

/* ---------- Top Navbar Shortcut ----------
   Logseq's own \`.button.icon\` header CSS supplies size, hover and colors. The inbox icon has a
   16-unit viewBox, so thin its stroke to match the native 20px tabler glyphs. */
.latm-topbar-item svg {
  flex-shrink: 0;
}

.latm-topbar-item svg * {
  stroke-width: 1.35;
}

/* ---------- [[Page]] Link Autocomplete Popup ---------- */
.latm-page-ac {
  position: fixed;
  z-index: 2147483647;
  box-sizing: border-box;
  /* The floating dropdown's width is set inline (pageAutocompleteWidth in ui/pageAutocomplete.ts). */
  max-width: calc(100vw - 24px);
  border-radius: 8px;
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.35));
  background: var(--ls-primary-background-color, #ffffff);
  color: var(--ls-primary-text-color, #1e293b);
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.24);
  overflow: hidden;
  font-size: 16px;
  line-height: 1.35;
  user-select: none;
}

.latm-page-ac-header {
  padding: 5px 10px;
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--ls-secondary-text-color, #64748b);
  border-bottom: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.2));
  background: var(--ls-secondary-background-color, rgba(148, 163, 184, 0.08));
}

.latm-page-ac-list {
  max-height: 240px;
  overflow-y: auto;
  padding: 4px;
}

.latm-page-ac-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  padding: 6px 8px;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.latm-page-ac-item:hover,
.latm-page-ac-item.latm-page-ac-selected {
  background: var(--ls-tertiary-background-color, rgba(59, 130, 246, 0.14));
}

.latm-page-ac-item.latm-page-ac-selected {
  box-shadow: inset 2px 0 0 0 var(--ls-link-text-color, #3b82f6);
}

.latm-page-ac-main {
  min-width: 0;
  flex: 1 1 auto;
}

.latm-page-ac-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.latm-page-ac-match {
  background: color-mix(in srgb, var(--ls-link-text-color, #3b82f6) 22%, transparent);
  color: inherit;
  font-weight: 600;
  border-radius: 2px;
  padding: 0 1px;
}

/* U-36: Task/Project results as [status icon] [T-N pill] Title (display-only icon). */
.latm-page-ac-title.latm-page-ac-entity {
  display: flex;
  overflow: hidden;
}

.latm-page-ac-entity .latm-search-title {
  min-width: 0;
}

.latm-page-ac-new-prefix {
  color: var(--ls-link-text-color, #3b82f6);
  font-weight: 500;
}

.latm-page-ac-alias {
  font-size: 11px;
  color: var(--ls-secondary-text-color, #64748b);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.latm-page-ac-badge {
  flex: 0 0 auto;
  font-size: 10px;
  font-weight: 600;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--ls-secondary-background-color, rgba(148, 163, 184, 0.16));
  color: var(--ls-secondary-text-color, #64748b);
}

.latm-page-ac-badge-new {
  background: color-mix(in srgb, var(--ls-link-text-color, #3b82f6) 15%, transparent);
  color: var(--ls-link-text-color, #3b82f6);
}

/* ---------- Inline [[Page]] Links Inside Task & Project Titles ---------- */
.latm-title-page-link {
  color: var(--ls-link-text-color, #3b82f6);
  text-decoration: none;
  border-radius: 3px;
  padding: 0 2px;
  cursor: pointer;
}

.latm-title-page-link:hover {
  text-decoration: underline;
  background: color-mix(in srgb, var(--ls-link-text-color, #3b82f6) 12%, transparent);
}

/* ---------- Comment Bodies (T-21183.2) ---------- */
/* Line breaks are <br>s, so \`pre-wrap\` only keeps typed indentation. */
.latm-comment-body {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  line-height: 1.5;
}

.latm-comment-body :is(p, .latm-comment-quote, .latm-comment-code-block) {
  margin: 0 0 6px;
}

.latm-comment-body :is(p, .latm-comment-quote, .latm-comment-code-block):last-child {
  margin-bottom: 0;
}

.latm-comment-body code {
  padding: 1px 4px;
  border-radius: 4px;
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.16));
  color: inherit;
  font-family: var(--ls-font-family-code, ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace);
  font-size: 0.9em;
}

.latm-comment-code-block {
  padding: 8px 10px;
  overflow-x: auto;
  border-radius: 6px;
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.16));
  white-space: pre;
  overflow-wrap: normal;
}

.latm-comment-code-block code {
  padding: 0;
  background: none;
}

.latm-comment-quote {
  padding: 0 0 0 10px;
  border: none;
  border-left: 3px solid var(--ls-border-color, rgba(148, 163, 184, 0.4));
  background: none;
  color: var(--ls-secondary-text-color, #64748b);
}

.latm-comment-body mark {
  padding: 0 2px;
  border-radius: 2px;
  background: var(--ls-page-mark-bg-color, #fef3ac);
  color: var(--ls-page-mark-color, #262626);
}

:is(.latm-comment-link, .latm-comment-block-ref[role="link"]) {
  color: var(--ls-link-text-color, #3b82f6);
  text-decoration: none;
  cursor: pointer;
}

:is(.latm-comment-link, .latm-comment-block-ref[role="link"]):hover {
  text-decoration: underline;
}

.latm-comment-block-ref[role="link"] {
  border-bottom: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.4));
}

.latm-comment-block-ref-missing {
  color: var(--ls-secondary-text-color, #64748b);
}

/* ---------- Comment Thread & Composer (T-21183.3) ---------- */
/* In a host with a limited height only the list scrolls; the composer stays at the bottom. */
.latm-comment-thread {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  min-height: 0;
  color: var(--ls-primary-text-color, inherit);
  font-size: 13.5px;
}

.latm-comment-thread [hidden] {
  display: none !important;
}

.latm-comment-list {
  flex: 0 1 auto;
  min-height: 0;
  overflow-y: auto;
}

.latm-comment-status {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--ls-secondary-text-color, #64748b);
  font-size: 12.5px;
}

.latm-comment {
  padding: 6px 0 8px;
}

.latm-comment + .latm-comment {
  border-top: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.25));
}

/* Always one line of the same height, so nothing moves when the delete confirmation opens (T-21256). */
.latm-comment-head {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 26px;
  color: var(--ls-secondary-text-color, #64748b);
  font-size: 12px;
}

/* Dimmed here, not on the head, so the action and delete controls keep full strength. */
.latm-comment-time,
.latm-comment-edited {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  opacity: 0.7;
  cursor: default;
}

.latm-comment-actions,
.latm-comment-confirm {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 4px;
  margin-left: auto;
}

/* No taller than the head's min-height. */
.latm-comment-confirm .latm-btn {
  height: 26px;
  padding-block: 0;
}

/* Hidden by opacity, so the buttons stay reachable with the keyboard. */
.latm-comment-actions {
  opacity: 0;
}

.latm-comment:hover .latm-comment-actions,
.latm-comment-actions:focus-within {
  opacity: 1;
}

@media (hover: none) {
  .latm-comment-actions {
    opacity: 1;
  }
}

.latm-comment-action {
  padding: 4px;
}

.latm-comment-thread .latm-btn:disabled,
.latm-comment-thread .latm-btn[aria-disabled='true'] {
  opacity: 0.45;
  cursor: default;
}

/* Shares the auto-grow rules of .latm-entity-title-editor: the hidden copy of the text sets the
   height, here up to a limit from which the textarea scrolls (see createCommentField). */
.latm-comment-field {
  flex: 1 1 auto;
  min-width: 0;
  line-height: 1.5;
}

.latm-comment-field > .latm-comment-input,
.latm-comment-field::after {
  padding: 6px 9px;
}

.latm-comment-field::after {
  content: attr(data-latm-comment-text) ' ';
  max-height: 240px;
  overflow: hidden;
}

.latm-comment-field > .latm-comment-input {
  overflow-y: auto;
  border-color: var(--ls-border-color, rgba(148, 163, 184, 0.35));
  border-radius: 7px;
}

.latm-comment-field > .latm-comment-input:focus {
  border-color: var(--ls-link-text-color, #3b82f6);
}

.latm-comment-edit-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  margin-top: 6px;
}

.latm-comment-note {
  margin-right: auto;
  /* Amber, moved toward the theme's text color to be readable at this size. */
  color: color-mix(in srgb, #d97706 70%, var(--ls-primary-text-color, #1e293b));
  font-size: 12px;
}

.latm-comment-composer {
  display: flex;
  flex: none;
  align-items: flex-end;
  gap: 6px;
}

.latm-comment-submit {
  flex: none;
  padding: 9px;
}

/* ---------- Comments in Linked References (T-21253) ---------- */
/* One line per comment: text (cut with an ellipsis), times, actions (host/referenceComments.ts). */
.latm-ref-comment-block > .block-content-wrapper,
.latm-ref-comments-box > .breadcrumb,
.latm-ref-comment[hidden] {
  display: none !important;
}

.latm-ref-comments-box {
  margin: 6px 0;
  padding: 8px 10px;
  border: 1px solid color-mix(in srgb, var(--ls-link-text-color, #3b82f6) 28%, transparent);
  border-radius: 8px;
  background: color-mix(in srgb, var(--ls-link-text-color, #3b82f6) 7%, transparent);
}

.latm-ref-comments-title {
  margin-bottom: 4px;
  color: var(--ls-secondary-text-color, #64748b);
  font-size: 12px;
  font-weight: 600;
}

.latm-ref-comment {
  flex: 1 1 0;
}

.latm-ref-comment .latm-comment {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding: 0;
}

.latm-ref-comment .latm-comment-body {
  flex: 1 1 0;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.latm-ref-comment .latm-comment-body q {
  color: var(--ls-secondary-text-color, #64748b);
}

.latm-ref-comment .latm-comment-head {
  flex: none;
  white-space: nowrap;
}

/* The field and the confirmation need the room of the times. */
.latm-ref-comment .latm-comment[data-mode='edit'] > .latm-comment-head,
.latm-ref-comment .latm-comment[data-mode='confirm-delete'] :is(.latm-comment-time, .latm-comment-edited) {
  display: none;
}

.latm-ref-comment .latm-comment-edit {
  display: flex;
  flex: 1 1 0;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 6px;
  min-width: 0;
}

/* In a narrow sidebar the buttons go below the field. */
.latm-ref-comment .latm-comment-field {
  flex: 1 1 160px;
}

.latm-ref-comment .latm-comment-edit-actions {
  flex: none;
  max-width: 100%;
  margin: 0 0 4px auto;
}

/* ---------- Comments Popover (T-21183.5) ---------- */
/* ui/commentsPopover.ts sets the side of the row it opens to, and its max-height there. */
.latm-comments-popover {
  display: flex;
  flex-direction: column;
  gap: 8px;
  box-sizing: border-box;
  width: 380px;
  max-width: calc(100vw - 20px);
  padding: 10px 12px 12px;
  overflow: hidden;
  animation: latm-comments-inflate 0.13s ease-out;
}

@keyframes latm-comments-inflate {
  from {
    opacity: 0;
    transform: scale(0.92);
  }
}

@media (prefers-reduced-motion: reduce) {
  .latm-comments-popover {
    animation: none;
  }
}

.latm-comments-popover-header {
  display: flex;
  flex: none;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.latm-comments-popover-title {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13.5px;
  font-weight: 600;
}

.latm-comments-popover-open {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 4px;
  padding: 3px 6px;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--ls-secondary-text-color, #64748b);
  font-size: 12px;
  cursor: pointer;
}

.latm-comments-popover-open:is(:hover, :focus-visible) {
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.16));
  color: var(--ls-link-text-color, #3b82f6);
}

.latm-comments-popover > .latm-comment-thread {
  flex: 0 1 auto;
}

/* Only the list shrinks, so a taller field would push Send out of a short popover. That gets at
   least about half the window (planCommentsPopover); 95px covers its header, padding and gaps. */
.latm-comments-popover .latm-comment-composer .latm-comment-field::after {
  max-height: min(140px, 50vh - 95px);
}

/* ---------- Row Checkboxes, Selection, Bulk Bar, Sort UI & Remove-Sort Modal ---------- */
.latm-row-select {
  --latm-check-icon: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='black' stroke-width='2.3' stroke-linecap='round' stroke-linejoin='round'><path d='M3.5 8.5l3 3 6-7'/></svg>");
  --latm-dash-icon: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='black' stroke-width='2.3' stroke-linecap='round'><path d='M3.5 8h9'/></svg>");

  appearance: none;
  -webkit-appearance: none;
  position: relative;
  flex: 0 0 14px;
  display: inline-grid;
  place-content: center;
  inline-size: 14px;
  block-size: 14px;
  margin: 0;
  padding: 0;
  box-sizing: border-box;
  border: 1.5px solid var(--ls-border-color, rgba(148, 163, 184, 0.45));
  border-radius: 3.5px;
  background: var(--ls-primary-background-color, #ffffff);
  cursor: pointer;
  opacity: 0;
  transition: opacity 0.12s ease, background-color 0.12s ease, border-color 0.12s ease;
}

.latm-row-select::before {
  content: '';
  inline-size: 10px;
  block-size: 10px;
  background-color: #ffffff;
  scale: 0;
  transition: scale 0.1s ease;
  -webkit-mask: var(--latm-check-icon) center / contain no-repeat;
  mask: var(--latm-check-icon) center / contain no-repeat;
}

.latm-row-select:checked,
.latm-row-select:indeterminate {
  border-color: var(--ls-link-text-color, #3b82f6);
  background: var(--ls-link-text-color, #3b82f6);
  opacity: 1;
}

.latm-row-select:checked::before {
  scale: 1;
}

.latm-row-select:indeterminate::before {
  scale: 1;
  -webkit-mask: var(--latm-dash-icon) center / contain no-repeat;
  mask: var(--latm-dash-icon) center / contain no-repeat;
}

.latm-task-row:hover .latm-row-select,
.latm-proj-row:hover .latm-row-select,
.latm-proj-list-row:hover .latm-row-select,
.latm-proj-card:hover .latm-row-select,
.latm-group-header:hover .latm-row-select,
.latm-table-header:hover .latm-row-select,
.latm-has-selection .latm-row-select,
.latm-row-select:focus-visible {
  opacity: 1;
}

.latm-selection-row-click .latm-task-row,
.latm-selection-row-click .latm-row-title-area {
  cursor: pointer;
}

.latm-selection-row-click .latm-title-page-link:hover {
  text-decoration: none;
}

/* Clicking anywhere in a row selects it, so nothing is revealed (\`Add comment\` on touch included). */
.latm-selection-row-click .latm-hover-reveal,
.latm-selection-row-click :is(.latm-task-row, .latm-proj-row, .latm-proj-list-row):hover .latm-row-open-btn {
  opacity: 0;
  pointer-events: none;
}

/* Projects pane selection (list rows, table rows, cards) */
.latm-proj-row.latm-proj-item-selected,
.latm-proj-list-row.latm-proj-item-selected {
  background: color-mix(in srgb, var(--ls-link-text-color, #3b82f6) 11%, transparent);
}

.latm-proj-row.latm-proj-item-selected:hover,
.latm-proj-list-row.latm-proj-item-selected:hover {
  background: color-mix(in srgb, var(--ls-link-text-color, #3b82f6) 16%, transparent);
}

.latm-proj-card.latm-proj-item-selected {
  border-color: var(--ls-link-text-color, #3b82f6);
  background: color-mix(in srgb, var(--ls-link-text-color, #3b82f6) 7%, var(--ls-primary-background-color, transparent));
}

.latm-selection-row-click .latm-proj-row,
.latm-selection-row-click .latm-proj-list-row,
.latm-selection-row-click .latm-proj-card,
.latm-selection-row-click .latm-proj-row .latm-row-title-area,
.latm-selection-row-click .latm-proj-list-row .latm-row-title-area {
  cursor: pointer;
}

.latm-bulk-bar-host {
  display: none;
  position: sticky;
  top: 8px;
  z-index: 25;
  block-size: 0;
  height: 0;
  padding: 0 16px;
  margin: 0;
  overflow: visible;
  justify-content: center;
  align-items: flex-start;
  pointer-events: none;
}

/* Tasks Hub: the bar stands on the bottom edge of the views row, so it never covers the first rows.
   The height is set by ui/hubBulkBar.ts; without it the bar would stick above the visible area. */
.latm-hub-bulk-dock {
  display: flex;
  position: sticky;
  top: calc(8px + var(--latm-hub-bulk-bar-height, 0px));
  z-index: 25;
  height: 0;
  padding: 0 16px;
  overflow: visible;
  justify-content: center;
  align-items: flex-end;
  pointer-events: none;
}

.latm-hub-bulk-dock > .latm-bulk-bar-host {
  position: static;
  /* The full width: the bar is fitted to it (ui/bulkBar.ts). */
  flex: 1 1 auto;
  min-width: 0;
  block-size: auto;
  height: auto;
  padding: 0 0 2px;
}

.latm-hub-bulk-dock .latm-bulk-bar {
  margin-top: 0;
}

.latm-bulk-bar {
  display: inline-flex;
  /* One line, at its natural width: ui/bulkBar.ts measures it and collapses the bar to fit. */
  flex: none;
  align-items: center;
  gap: 1px;
  white-space: nowrap;
  margin-top: 6px;
  padding: 4px 7px;
  border-radius: 8px;
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.35));
  background: var(--ls-primary-background-color, #ffffff);
  box-shadow: 0 6px 20px rgba(15, 23, 42, 0.18);
  pointer-events: auto;
}

.latm-bulk-bar [hidden] {
  display: none;
}

.latm-bulk-count {
  padding: 0 6px;
  font-size: 12px;
  font-weight: 600;
  color: var(--ls-link-text-color, #3b82f6);
  white-space: nowrap;
}

.latm-bulk-sep {
  width: 1px;
  height: 16px;
  margin: 0 3px;
  background: var(--ls-border-color, rgba(148, 163, 184, 0.35));
}

.latm-bulk-btn {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 4px 8px;
  border-radius: 6px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--ls-primary-text-color, inherit);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}

.latm-bulk-btn:hover {
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.16));
}

.latm-bulk-btn:disabled {
  opacity: 0.5;
  background: transparent;
  cursor: default;
}

.latm-bulk-btn-danger {
  color: #ef4444;
}

.latm-bulk-btn-danger:hover {
  background: rgba(239, 68, 68, 0.12);
}

.latm-bulk-clear-btn {
  margin-left: 2px;
}

.latm-sort-section-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.latm-sort-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.latm-sort-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  padding: 5px 8px;
  border-radius: 6px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--ls-primary-text-color, inherit);
  font-size: 12.5px;
  text-align: left;
  cursor: pointer;
}

.latm-sort-item:hover {
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.14));
}

.latm-sort-item-active {
  border-color: color-mix(in srgb, var(--ls-link-text-color, #3b82f6) 45%, transparent);
  background: color-mix(in srgb, var(--ls-link-text-color, #3b82f6) 11%, transparent);
  font-weight: 600;
}

.latm-sort-item-left {
  display: inline-flex;
  align-items: center;
  gap: 7px;
}

.latm-sort-dir-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 5px;
  margin-top: 6px;
}

.latm-sort-dir-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 5px 8px;
  border-radius: 6px;
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.3));
  background: transparent;
  color: var(--ls-secondary-text-color, #64748b);
  font-size: 12px;
  cursor: pointer;
}

.latm-sort-dir-btn:hover {
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.14));
  color: var(--ls-primary-text-color, inherit);
}

.latm-sort-dir-btn-active {
  border-color: var(--ls-link-text-color, #3b82f6);
  background: color-mix(in srgb, var(--ls-link-text-color, #3b82f6) 11%, transparent);
  color: var(--ls-primary-text-color, inherit);
  font-weight: 600;
}

.latm-modal-remove-sort {
  width: min(340px, 92vw);
  padding: 18px 18px 16px;
  text-align: center;
}

.latm-remove-sort-title {
  margin: 0 0 6px;
  font-size: 15px;
  font-weight: 700;
  color: var(--ls-primary-text-color, inherit);
}

.latm-remove-sort-hint {
  margin: 0 0 14px;
  font-size: 12px;
  line-height: 1.4;
  color: var(--ls-secondary-text-color, #64748b);
}

.latm-remove-sort-actions {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.latm-btn-remove-sort-danger,
.latm-btn-remove-sort-cancel {
  width: 100%;
  padding: 8px 12px;
  border-radius: 7px;
  font-size: 16px;
  font-weight: 600;
  cursor: pointer;
}

.latm-btn-remove-sort-danger {
  border: 1px solid rgba(239, 68, 68, 0.55);
  background: rgba(239, 68, 68, 0.08);
  color: #ef4444;
}

.latm-btn-remove-sort-danger:hover {
  background: rgba(239, 68, 68, 0.15);
}

.latm-btn-remove-sort-cancel {
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.4));
  background: transparent;
  color: var(--ls-primary-text-color, inherit);
}

.latm-btn-remove-sort-cancel:hover {
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.12));
}

/* ---------- Compact Tasks Hub (Right Sidebar) ----------
   Rules on :is(.latm-hub-compact, .latm-entity-compact) are shared with the task lists of the
   sidebar Task/Project detail view. */
#right-sidebar .sidebar-item.latm-hub-page [id^="sidebar-panel-content-"] {
  padding: 4px !important;
}

.latm-hub-compact {
  --latm-table-pad-inline: 10px;
  margin: 0 0 8px 0;
}

.latm-entity-compact {
  --latm-table-pad-inline: 10px;
}

.latm-hub-compact .latm-hub-shell {
  border-radius: 8px;
}

.latm-hub-compact .latm-hub-topbar {
  padding: 6px 10px;
  gap: 6px;
}

.latm-hub-compact .latm-seg-btn {
  padding: 3px 7px;
  font-size: 11.5px;
  gap: 4px;
}

.latm-hub-compact .latm-hub-icon-action {
  width: 24px;
  height: 24px;
}

.latm-hub-compact .latm-topbar-search {
  width: 120px;
  height: 24px;
}

.latm-hub-compact .latm-btn-primary {
  padding: 4px 8px;
  font-size: 11.5px;
}

.latm-hub-compact .latm-hub-subbar,
.latm-hub-compact .latm-hub-subbar-tasks {
  flex-wrap: wrap;
  padding: 0 10px;
  gap: 2px 10px;
  min-height: 32px;
}

.latm-hub-compact .latm-preset-tabs {
  gap: 10px;
}

.latm-hub-compact .latm-preset-tab {
  padding: 6px 0;
  font-size: 11.5px;
}

.latm-hub-compact .latm-hub-filters-strip {
  padding: 5px 10px;
  gap: 4px;
}

:is(.latm-hub-compact, .latm-entity-compact) .latm-group-header {
  padding: 5px 10px;
  font-size: 11.5px;
}

:is(.latm-hub-compact, .latm-entity-compact) .latm-quick-add-row {
  padding: 4px 10px;
}

:is(.latm-hub-compact, .latm-entity-compact) .latm-task-row {
  padding: 5px 10px;
  gap: 8px;
  font-size: 13px;
}

/* Compact Table view (Tasks and Projects alike, U-53): narrower inline padding on the header
   and rows (and the region's minimum width), smaller rows and titles. */
:is(.latm-hub-compact, .latm-entity-compact) .latm-table-row {
  padding-block: 5px;
  font-size: 13px;
}

/* Compact row height shared by every header and row (U-55; see --latm-row-height). */
:is(.latm-hub-compact, .latm-entity-compact) :is(.latm-group-header, .latm-table-header, .latm-task-row, .latm-proj-list-row, .latm-table-row, .latm-quick-add-row, .latm-hub-filters-strip) {
  --latm-row-height: 35px;
}

.latm-hub-compact .latm-table-row .latm-proj-title {
  font-size: 13px;
}

:is(.latm-hub-compact, .latm-entity-compact) .latm-task-row-left {
  gap: 5px;
}

/* 14px checkbox + the 5px gap above (Table view keeps its 7px gap). */
:is(.latm-hub-compact, .latm-entity-compact) ${TASK_LIST_CONTAINER_SELECTOR} .latm-subtask-quick-add-row {
  --latm-row-select-space: 19px;
}

:is(.latm-hub-compact, .latm-entity-compact) .latm-task-row-title,
:is(.latm-hub-compact, .latm-entity-compact) .latm-row-title-input {
  font-size: 13px;
}

:is(.latm-hub-compact, .latm-entity-compact) .latm-task-row-ticket {
  font-size: 10.5px;
  padding: 0 4px;
  min-width: 28px;
}

:is(.latm-hub-compact, .latm-entity-compact) .latm-task-row-right {
  gap: 4px;
}

:is(.latm-hub-compact, .latm-entity-compact) .latm-row-proj-pill {
  max-width: 110px;
  font-size: 10.5px;
}

:is(.latm-hub-compact, .latm-entity-compact) .latm-row-label-chip {
  font-size: 10.5px;
  padding: 0 5px;
}

:is(.latm-hub-compact, .latm-entity-compact) .latm-row-date-btn {
  font-size: 10.5px;
  padding: 1px 4px;
}

.latm-hub-compact .latm-proj-list-row {
  padding: 5px 10px;
  gap: 8px;
  font-size: 13px;
}

.latm-hub-compact .latm-hub-bulk-dock {
  padding: 0 8px;
}

/* Keep the drag overlay flush with the viewport even when it carries .latm-hub-compact. */
.latm-drag-overlay.latm-hub-compact {
  margin: 0;
}

/* Detail-page Tasks/Subtasks bulk bar: mounted above .latm-tasks-scroll so short (1-2 row) lists
   never clip the bar or obscure their rows. */
.latm-tasks-section > .latm-bulk-bar-host.latm-tasks-bulk-bar-host {
  position: static;
  top: auto;
  block-size: auto;
  height: auto;
  padding: 0;
  margin-top: 8px;
  overflow: visible;
}

.latm-tasks-section > .latm-bulk-bar-host.latm-tasks-bulk-bar-host .latm-bulk-bar {
  margin-top: 0;
  box-shadow: 0 2px 10px rgba(15, 23, 42, 0.12);
}

/* ---------- Calendar (T-21311, ui/calendarView.ts); .latm-cal, its toolbar, drawer and items are also the Timeline's ---------- */
.latm-cal {
  --latm-cal-line: color-mix(in srgb, var(--ls-border-color, rgba(148, 163, 184, 0.28)) 70%, transparent);
  --latm-cal-gutter: 48px;
  /* HOUR_HEIGHT. */
  --latm-cal-hour: 48px;
  --latm-cal-bg: var(--ls-primary-background-color, #ffffff);
  /* Room left for the grid under the Hub's own bars. */
  --latm-cal-max-height: clamp(320px, calc(100vh - 280px), 860px);
  container: latm-cal / inline-size;
  display: flex;
  flex-direction: column;
  font-size: 12px;
  color: var(--ls-primary-text-color, inherit);
  -webkit-user-select: none;
  user-select: none;
}

.latm-cal-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 10px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--latm-cal-line);
}

.latm-cal-nav {
  display: inline-flex;
  gap: 4px;
}

.latm-cal-range {
  margin-right: auto;
  font-size: 13.5px;
  font-weight: 600;
  white-space: nowrap;
}

.latm-cal-modes .latm-seg-btn {
  padding: 2px 9px;
  font-size: 12px;
}

.latm-cal-main {
  display: flex;
  flex: 1;
  min-height: 0;
  /* The drawer slides in from outside. */
  overflow: clip;
}

.latm-cal-scroll {
  flex: 1;
  min-width: 0;
  overflow: auto;
}

.latm-cal:not([data-latm-cal-mode="month"]) .latm-cal-scroll {
  max-height: var(--latm-cal-max-height);
}

.latm-cal-drawer {
  flex: 0 0 230px;
  box-sizing: border-box;
  max-height: var(--latm-cal-max-height);
  overflow-y: auto;
  padding: 6px;
  border-left: 1px solid var(--latm-cal-line);
}

/* Separate keyframes: changing only the direction would not start the animation again. */
.latm-cal-drawer[data-latm-cal-slide="in"] {
  animation: latm-cal-drawer-in 0.16s ease-out;
}

.latm-cal-drawer[data-latm-cal-slide="out"] {
  animation: latm-cal-drawer-out 0.16s ease-in forwards;
}

@keyframes latm-cal-drawer-in {
  from {
    margin-right: -230px;
  }
}

@keyframes latm-cal-drawer-out {
  to {
    margin-right: -230px;
  }
}

@keyframes latm-cal-drawer-in-top {
  from {
    max-height: 0;
    padding-block: 0;
  }
}

@keyframes latm-cal-drawer-out-top {
  to {
    max-height: 0;
    padding-block: 0;
  }
}

.latm-cal-drawer-empty {
  padding: 10px 6px;
  color: var(--ls-secondary-text-color, #64748b);
}

/* Narrow: the drawer goes above the grid, which scrolls sideways instead of squeezing its days. */
@container latm-cal (width < 640px) {
  .latm-cal-main {
    flex-direction: column;
  }

  .latm-cal-drawer {
    order: -1;
    flex: 0 0 auto;
    max-height: 150px;
    border-left: none;
    border-bottom: 1px solid var(--latm-cal-line);
  }

  .latm-cal-drawer[data-latm-cal-slide="in"] {
    animation-name: latm-cal-drawer-in-top;
  }

  .latm-cal-drawer[data-latm-cal-slide="out"] {
    animation-name: latm-cal-drawer-out-top;
  }
}

@media (prefers-reduced-motion: reduce) {
  .latm-cal-drawer:is([data-latm-cal-slide="in"], [data-latm-cal-slide="out"]) {
    animation: none;
  }
}

/* Detail pages: as high as DATE_LAYOUT_MAX_HEIGHT_PX (ui/entityTasksSection.ts), or as the view itself. */
.latm-tasks-section[data-latm-tasks-date-layout] .latm-tasks-scroll {
  max-height: none;
  overflow: clip;
}

.latm-tasks-section[data-latm-tasks-date-layout]:not([data-latm-tasks-unfurled]) .latm-cal {
  height: 480px;
}

.latm-tasks-section[data-latm-tasks-date-layout] .latm-cal {
  --latm-cal-max-height: none;
}

/* Day and Week: every row has the hours' gutter, then one column per day. */
.latm-cal-days {
  min-width: calc(var(--latm-cal-gutter) + var(--latm-cal-cols) * 88px);
}

.latm-cal-day-names,
.latm-cal-all-day,
.latm-cal-hours {
  display: grid;
  grid-template-columns: var(--latm-cal-gutter) repeat(var(--latm-cal-cols), minmax(0, 1fr));
}

/* The extra pixel hides what shows above a pinned row at fractional scroll positions. */
.latm-cal-head,
.latm-cal-month-names {
  position: sticky;
  top: -1px;
}

.latm-cal-head {
  padding-top: 1px;
  z-index: 5;
  background: var(--latm-cal-bg);
  border-bottom: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.28));
}

.latm-cal-gutter {
  position: sticky;
  left: 0;
  z-index: 4;
  background: var(--latm-cal-bg);
  color: var(--ls-secondary-text-color, #64748b);
  font-size: 10.5px;
}

.latm-cal-day-name {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 5px 0;
  color: var(--ls-secondary-text-color, #64748b);
}

.latm-cal-day-number {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  min-width: 20px;
  height: 20px;
  padding: 0 4px;
  border-radius: 999px;
  color: var(--ls-primary-text-color, inherit);
  font-weight: 600;
}

.latm-cal-day-number-today {
  background: var(--ls-link-text-color, #3b82f6);
  color: #ffffff;
}

.latm-cal-day-names + .latm-cal-all-day {
  border-top: 1px solid var(--latm-cal-line);
}

.latm-cal-all-day-label {
  padding: 5px 4px 0 0;
  font-size: 10px;
  text-align: right;
  white-space: nowrap;
}

/* Expands and collapses a deep strip; at the bottom of the label's cell, which is then at least four rows high. */
.latm-cal-all-day-toggle {
  position: absolute;
  inset: auto 0 2px;
  margin: 0 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 24px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--ls-secondary-text-color, #64748b);
  cursor: pointer;
}

.latm-cal-all-day-toggle:hover {
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.18));
  color: var(--ls-primary-text-color, inherit);
}

/* Expanded, a very deep strip scrolls itself: the hours stay reachable under it. */
.latm-cal-all-day-grid {
  grid-column: 2 / -1;
  display: grid;
  grid-template-columns: repeat(var(--latm-cal-cols), minmax(0, 1fr));
  grid-auto-rows: 21px;
  align-content: start;
  box-sizing: border-box;
  min-height: 25px;
  max-height: 220px;
  padding: 2px 0;
  position: relative;
  overflow-y: auto;
  scrollbar-width: none;
  background-image: linear-gradient(to right, var(--latm-cal-line) 1px, transparent 1px);
  background-size: calc(100% / var(--latm-cal-cols)) 100%;
}

.latm-cal-hours {
  height: calc(24 * var(--latm-cal-hour));
}

.latm-cal-hour-label {
  position: absolute;
  right: 6px;
  transform: translateY(-50%);
}

.latm-cal-column {
  position: relative;
  border-left: 1px solid var(--latm-cal-line);
  background-image: linear-gradient(to bottom, var(--latm-cal-line) 1px, transparent 1px);
  background-size: 100% var(--latm-cal-hour);
}

.latm-cal-now-line {
  position: absolute;
  inset-inline: 0;
  z-index: 3;
  height: 2px;
  margin-top: -1px;
  background: #ef4444;
  opacity: 0.5;
  pointer-events: none;
}

.latm-cal-now-line::before {
  content: "";
  position: absolute;
  left: -4px;
  top: -3px;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: inherit;
}

.latm-cal-now-badge {
  position: absolute;
  right: 3px;
  z-index: 1;
  transform: translateY(-50%);
  padding: 1px 4px;
  border-radius: 4px;
  background: #ef4444;
  color: #ffffff;
  font-weight: 600;
  pointer-events: none;
}

/* Month: the day cells span their week's rows, behind its items. */
.latm-cal-month {
  min-width: 560px;
}

.latm-cal-month-names,
.latm-cal-week {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
}

.latm-cal-month-names {
  z-index: 2;
  padding: 6px 0 5px;
  background: var(--latm-cal-bg);
  color: var(--ls-secondary-text-color, #64748b);
  text-align: center;
}

/* Day number, MONTH_TRACKS lines, the "+N more" line. */
.latm-cal-week {
  grid-template-rows: 26px repeat(5, 21px) 3px;
  border-top: 1px solid var(--latm-cal-line);
}

.latm-cal-cell {
  grid-row: 1 / -1;
  min-width: 0;
  padding: 3px 4px;
}

.latm-cal-cell + .latm-cal-cell {
  border-left: 1px solid var(--latm-cal-line);
}

.latm-cal-cell-outside {
  background: color-mix(in srgb, var(--ls-secondary-background-color, rgba(148, 163, 184, 0.1)) 55%, transparent);
}

.latm-cal-cell-outside > .latm-cal-day-number:not(.latm-cal-day-number-today) {
  opacity: 0.45;
}

.latm-cal-more {
  position: relative;
  min-width: 0;
  margin: 1px 3px;
  padding: 0 5px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--ls-secondary-text-color, #64748b);
  font: inherit;
  font-size: 11px;
  line-height: 19px;
  text-align: left;
  white-space: nowrap;
  overflow: hidden;
  cursor: pointer;
}

.latm-cal-more:hover,
.latm-cal-more[aria-expanded="true"] {
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.18));
  color: var(--ls-primary-text-color, inherit);
}

/* Items. --latm-cal-color is the status color. */
.latm-cal-item {
  position: relative;
  box-sizing: border-box;
  min-width: 0;
  overflow: hidden;
  border-radius: 5px;
  font-size: 11.5px;
  cursor: pointer;
  outline: none;
}

.latm-cal-item-line,
.latm-cal-details {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}

.latm-cal-item :is(.latm-cal-status, .latm-cal-title) {
  margin: 0;
  padding: 0;
  border: none;
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;
}

.latm-cal-status {
  display: inline-flex;
  flex-shrink: 0;
  border-radius: 50%;
}

.latm-cal-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-align: left;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.latm-cal :is(button):focus-visible,
.latm-cal-day-popover button:focus-visible {
  outline: 2px solid var(--ls-link-text-color, #3b82f6);
  outline-offset: -1px;
}

.latm-cal-flag {
  display: inline-flex;
  flex-shrink: 0;
  color: var(--latm-cal-color);
}

.latm-cal-time,
.latm-cal-ticket,
.latm-cal-detail {
  flex-shrink: 0;
  color: var(--ls-secondary-text-color, #64748b);
  font-size: 10.5px;
  white-space: nowrap;
}

/* Squeezed, a short block gives up its time before its title. */
.latm-cal-item-block > .latm-cal-item-line > .latm-cal-time {
  flex-shrink: 1000;
  min-width: 0;
  overflow: hidden;
}

.latm-cal-item-block .latm-cal-title {
  flex: 1 1 auto;
}

.latm-cal-project {
  flex-shrink: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.latm-cal-item-closed {
  opacity: 0.55;
}

.latm-cal-item-closed .latm-cal-title {
  text-decoration: line-through;
}

.latm-cal-item-block > .latm-cal-item-line {
  line-height: 17px;
}

.latm-cal-item:is(.latm-cal-item-bar, .latm-cal-item-entry) {
  align-self: start;
  margin: 1px 3px;
  padding: 0 4px;
  height: 19px;
  line-height: 19px;
}

.latm-cal-item-bar,
.latm-cal-item-block {
  border-left: 3px solid var(--latm-cal-color);
  background: color-mix(in srgb, var(--latm-cal-color) 15%, var(--ls-primary-background-color, #ffffff));
}

.latm-cal-item:is(.latm-cal-item-bar, .latm-cal-item-block):hover {
  background: color-mix(in srgb, var(--latm-cal-color) 25%, var(--ls-primary-background-color, #ffffff));
}

.latm-cal-item:is(.latm-cal-item-entry, .latm-cal-item-row):hover {
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.16));
}

/* A bar going on in the row before or after ends square at the edge. */
.latm-cal-item-bar[data-latm-cal-continues-before] {
  margin-left: 0;
  border-left: none;
  border-top-left-radius: 0;
  border-bottom-left-radius: 0;
}

.latm-cal-item-bar[data-latm-cal-continues-after] {
  margin-right: 0;
  border-top-right-radius: 0;
  border-bottom-right-radius: 0;
}

/* A deadline alone is a marker on its day, not a bar of work. */
.latm-cal-item-bar[data-latm-cal-milestone="deadline"] {
  border: 1px dashed color-mix(in srgb, var(--latm-cal-color) 65%, transparent);
  background: transparent;
  line-height: 17px;
}

.latm-cal-item-block {
  position: absolute;
  z-index: 1;
  padding: 1px 4px;
  /* Keeps side-by-side blocks apart. */
  box-shadow: 0 0 0 1px var(--latm-cal-bg);
}

/* The parts of a block over midnight end square there. */
.latm-cal-item-block[data-latm-cal-continues-before] {
  border-top-left-radius: 0;
  border-top-right-radius: 0;
}

.latm-cal-item-block[data-latm-cal-continues-after] {
  border-bottom-left-radius: 0;
  border-bottom-right-radius: 0;
}

/* No end was set: the block's length is only a default. */
.latm-cal-item-block[data-latm-cal-anchor="start"] {
  border-bottom: 2px dotted color-mix(in srgb, var(--latm-cal-color) 60%, transparent);
  border-bottom-left-radius: 0;
  border-bottom-right-radius: 0;
}

/* Due at its bottom edge. */
.latm-cal-item-block[data-latm-cal-anchor="deadline"] {
  border-bottom: 2px solid var(--latm-cal-color);
}

.latm-cal-item-block > .latm-cal-time {
  display: block;
  line-height: 14px;
}

.latm-cal-item-row {
  padding: 4px 6px;
}

.latm-cal-day-popover {
  width: 290px;
}

.latm-cal-day-list {
  max-height: min(340px, 60vh);
  padding: 0 6px 8px;
  overflow-y: auto;
}

/* Above the day list, whose items have it too. */
.latm-tooltip[data-latm-mount="calendar-tooltip"] {
  z-index: 10070;
  max-width: 320px;
}

.latm-tooltip[data-latm-mount="calendar-tooltip"] .latm-tooltip-row {
  align-items: center;
}

.latm-tooltip[data-latm-mount="calendar-tooltip"] .latm-tooltip-key {
  flex-shrink: 0;
  font-weight: 500;
}

.latm-tooltip[data-latm-mount="calendar-tooltip"] .latm-tooltip-val {
  display: flex;
  justify-content: flex-end;
  min-width: 0;
  font-weight: 400;
  overflow-wrap: anywhere;
}

.latm-cal-tip-heading,
.latm-cal-tip-value {
  display: flex;
  align-items: center;
  min-width: 0;
}

.latm-cal-tip-heading {
  gap: 6px;
  padding-bottom: 4px;
  font-weight: 600;
}

.latm-cal-tip-value {
  gap: 5px;
}

.latm-cal-tip-value svg {
  flex-shrink: 0;
}

/* Dragging (T-21313, ui/scheduleDrag.ts). The edges of a block are at its top and bottom, those of a bar
   at its sides. */
.latm-cal-resize {
  position: absolute;
  z-index: 1;
  inset-block: 0;
  width: 6px;
  cursor: ew-resize;
  touch-action: none;
}

.latm-cal-resize[data-latm-cal-resize="start"] {
  left: 0;
}

.latm-cal-resize[data-latm-cal-resize="end"] {
  right: 0;
}

.latm-cal-item-block > .latm-cal-resize {
  inset-inline: 0;
  inset-block: auto;
  width: auto;
  height: 5px;
  cursor: ns-resize;
}

.latm-cal-item-block > .latm-cal-resize[data-latm-cal-resize="start"] {
  top: 0;
}

.latm-cal-item-block > .latm-cal-resize[data-latm-cal-resize="end"] {
  bottom: 0;
}

/* On a bar shorter than its text, where the bar ends. */
.latm-cal-item-bar[data-latm-tl-short] > .latm-cal-resize[data-latm-cal-resize="end"] {
  right: auto;
  left: max(4px, calc(var(--latm-tl-bar) - 4px));
}

.latm-cal-item[data-latm-cal-drag-source] {
  opacity: 0.4;
}

.latm-cal[data-latm-cal-dragging],
.latm-cal[data-latm-cal-dragging] :is(.latm-cal-item, .latm-cal-item button) {
  cursor: grabbing;
}

.latm-cal[data-latm-cal-dragging="resize-hours"],
.latm-cal[data-latm-cal-dragging="slot"] {
  cursor: ns-resize;
}

.latm-cal[data-latm-cal-dragging="resize-days"],
.latm-cal[data-latm-cal-mode="month"][data-latm-cal-dragging="slot"],
.latm-tl[data-latm-cal-dragging="slot"] {
  cursor: ew-resize;
}

/* The range that a drop gives, or that is selected. */
.latm-cal-range-box {
  position: absolute;
  z-index: 2;
  box-sizing: border-box;
  border: 1.5px solid var(--ls-link-text-color, #3b82f6);
  border-radius: 5px;
  background: color-mix(in srgb, var(--ls-link-text-color, #3b82f6) 18%, transparent);
  pointer-events: none;
}

.latm-cal-range-hours {
  inset-inline: 1px;
  padding: 0 5px;
  overflow: hidden;
  color: var(--ls-primary-text-color, inherit);
  font-size: 10.5px;
  font-weight: 600;
  text-align: right;
}

.latm-cal-range-all-day {
  inset-block: 1px;
}

.latm-tl-range {
  inset-block: 1px;
  left: var(--latm-tl-left);
  width: var(--latm-tl-bar);
}

.latm-cal-cell[data-latm-cal-drop],
.latm-tl-lane[data-latm-cal-drop] > .latm-tl-items {
  background: color-mix(in srgb, var(--ls-link-text-color, #3b82f6) 14%, transparent);
}

/* Follows the pointer with what is dragged and where it would go. */
.latm-cal-drag-tag {
  position: fixed;
  top: 14px;
  left: 14px;
  z-index: 10065;
  display: flex;
  flex-direction: column;
  max-width: 280px;
  padding: 4px 8px;
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.28));
  border-radius: 6px;
  background: var(--ls-primary-background-color, #ffffff);
  color: var(--ls-primary-text-color, inherit);
  font-size: 11.5px;
  box-shadow: 0 4px 14px rgba(15, 23, 42, 0.18);
  pointer-events: none;
}

.latm-cal-drag-tag[data-latm-cal-no-drop] {
  opacity: 0.6;
}

.latm-cal-drag-when {
  font-weight: 600;
}

/* ---------- Timeline (T-21312, ui/timelineView.ts) ----------
   Toolbar, drawer and items are the Calendar's (.latm-cal*). One element scrolls both ways: the names
   stick to its left edge and the dates to its top. --latm-tl-canvas (the width of all days) and
   --latm-tl-now are set by the view; those of the bars are described in ui/timelineMetrics.ts. */
${timelineMetricsCss()}
.latm-tl .latm-cal-scroll {
  --latm-tl-side: 250px;
  --latm-tl-head: 45px;
  /* An item focused with the keyboard doesn't end up behind the names or dates. */
  scroll-padding: var(--latm-tl-head) 0 0 var(--latm-tl-side);
  overscroll-behavior-x: contain;
}

/* One lane without a name: no column for it. */
.latm-tl[data-latm-tl-nameless] .latm-cal-scroll {
  --latm-tl-side: 0px;
}

.latm-tl[data-latm-tl-nameless] .latm-tl-side {
  display: none;
}

.latm-tl-grid {
  display: flex;
  flex-direction: column;
  width: calc(var(--latm-tl-side) + var(--latm-tl-canvas));
  min-height: 100%;
}

.latm-tl-head {
  position: sticky;
  top: 0;
  z-index: 5;
  display: flex;
  box-sizing: border-box;
  height: var(--latm-tl-head);
  background: var(--latm-cal-bg);
}

/* On the cells of the header and of the lanes, not around them: the names cover the line of the current
   time and its dot with their border too. */
.latm-tl-head > * {
  box-sizing: border-box;
  border-bottom: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.28));
}

.latm-tl-side {
  position: sticky;
  left: 0;
  z-index: 4;
  flex: 0 0 var(--latm-tl-side);
  box-sizing: border-box;
  min-width: 0;
  background: var(--latm-cal-bg);
  border-right: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.28));
}

.latm-tl-dates,
.latm-tl-items {
  position: relative;
  flex: 0 0 var(--latm-tl-canvas);
}

.latm-tl-tier {
  position: relative;
  height: 22px;
  color: var(--ls-secondary-text-color, #64748b);
  font-size: 11px;
  line-height: 22px;
}

.latm-tl-tier-major {
  color: var(--ls-primary-text-color, inherit);
  font-size: 12px;
  font-weight: 600;
}

:is(.latm-tl-tick, .latm-tl-weekend, .latm-tl-line) {
  left: var(--latm-tl-left);
  width: var(--latm-tl-bar);
}

.latm-tl-tick {
  position: absolute;
  inset-block: 0;
  box-sizing: border-box;
  overflow: clip;
  border-left: 1px solid var(--latm-cal-line);
  white-space: nowrap;
}

/* Stays in view while its month or week does. */
.latm-tl-tick-label {
  position: sticky;
  left: calc(var(--latm-tl-side) + 4px);
  display: inline-block;
  padding: 0 4px;
}

/* Today's month, or its week, which is named by its first day. */
.latm-tl-tick[aria-current] .latm-tl-tick-label {
  color: var(--ls-link-text-color, #3b82f6);
  font-weight: 600;
}

.latm-tl[data-latm-tl-zoom="day"] .latm-tl-tick[aria-current] .latm-tl-tick-label {
  margin-left: 2px;
  padding: 0 6px;
  border-radius: 999px;
  background: var(--ls-link-text-color, #3b82f6);
  color: #ffffff;
  line-height: 18px;
}

.latm-tl-body {
  position: relative;
  flex: 1;
  display: flex;
  flex-direction: column;
}

.latm-tl-rest {
  flex: 1;
  display: flex;
}

.latm-tl-backdrop {
  position: absolute;
  inset-block: 0;
  left: var(--latm-tl-side);
  width: var(--latm-tl-canvas);
}

.latm-tl-weekend,
.latm-tl-line {
  position: absolute;
  inset-block: 0;
}

.latm-tl-weekend {
  background: color-mix(in srgb, var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.18)) 55%, transparent);
}

.latm-tl-line {
  border-left: 1px solid var(--latm-cal-line);
}

.latm-tl-lane {
  position: relative;
  display: flex;
}

.latm-tl-lane > * {
  border-bottom: 1px solid var(--latm-cal-line);
}

.latm-tl-items {
  box-sizing: content-box;
  /* At least: it is as high as the names, so that their bottom lines meet. */
  min-height: calc(var(--latm-tl-tracks) * var(--latm-tl-track-height) + 2 * var(--latm-tl-lane-padding));
  overflow: clip;
}

.latm-tl-items > :is(.latm-cal-item-bar, .latm-tl-composite) {
  position: absolute;
  top: calc(var(--latm-tl-lane-padding) + var(--latm-tl-track, 0) * var(--latm-tl-track-height));
  left: var(--latm-tl-left);
  width: max(var(--latm-tl-bar), var(--latm-tl-min-width));
}

.latm-tl-lane-header > .latm-tl-side,
.latm-tl-lane-header > .latm-tl-items {
  background: color-mix(in srgb, var(--ls-secondary-background-color, #f8fafc) 70%, var(--latm-cal-bg));
}

/* The names of a tall lane stay under the dates. */
.latm-tl-names {
  position: sticky;
  top: var(--latm-tl-head);
  padding: 4px 8px;
}

.latm-tl-side-line {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  height: 23px;
}

.latm-tl-side-line > :is(svg, button, .latm-group-count) {
  flex-shrink: 0;
}

.latm-tl-side-line > :is(.latm-group-title-btn, .latm-group-label) {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  font-size: 12px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.latm-tl-side-line > [data-latm-cal-action^="add "] {
  margin-left: auto;
}

.latm-tl-side-line > .latm-progress-bar-wrap {
  flex: 1;
  padding-left: 24px;
  color: var(--ls-secondary-text-color, #64748b);
  font-size: 11px;
}

.latm-tl-side-line .latm-progress-track {
  flex: 1;
  width: auto;
}

.latm-tl-empty {
  background: var(--latm-cal-bg);
  flex: 1;
  position: sticky;
  left: 0;
  width: min(100%, 100cqw);
  box-sizing: border-box;
}

.latm-tl-now {
  position: absolute;
  inset-block: 0;
  left: calc(var(--latm-tl-side) + var(--latm-tl-now));
  z-index: 2;
  width: 2px;
  margin-left: -1px;
  background: #ef4444;
  opacity: 0.5;
  pointer-events: none;
}

/* Ends where the line starts: they would be darker where they overlap. */
.latm-tl-now-dot {
  position: absolute;
  bottom: -1px;
  left: var(--latm-tl-now);
  width: 8px;
  height: 8px;
  margin-left: -4px;
  border-radius: 50%;
  background: #ef4444;
  opacity: 0.5;
  pointer-events: none;
}

/* Clipped rather than hidden, so that its text can stick to the names while the bar goes on. */
.latm-tl-items > .latm-cal-item-bar {
  margin: 0;
  overflow: clip;
}

.latm-tl-items .latm-cal-item-line {
  position: sticky;
  left: calc(var(--latm-tl-side) + 6px);
  width: max-content;
  max-width: 100%;
}

/* Its bar is shorter than its text: --latm-tl-bar is the bar's width. */
.latm-tl-items > .latm-cal-item-bar[data-latm-tl-short] {
  padding-left: 7px;
  border-left: none;
  background: transparent;
}

.latm-tl-items > .latm-cal-item-bar[data-latm-tl-short="tiny"] {
  padding-left: calc(var(--latm-tl-bar) + 4px);
}

.latm-tl-items > .latm-cal-item-bar[data-latm-tl-short]::before {
  content: "";
  position: absolute;
  inset-block: 0;
  left: 0;
  box-sizing: border-box;
  width: var(--latm-tl-bar);
  border-left: 3px solid var(--latm-cal-color);
  border-radius: 5px;
  background: color-mix(in srgb, var(--latm-cal-color) 15%, var(--ls-primary-background-color, #ffffff));
}

.latm-tl-items > .latm-cal-item-bar[data-latm-tl-short]:hover::before {
  background: color-mix(in srgb, var(--latm-cal-color) 30%, var(--ls-primary-background-color, #ffffff));
}

/* One date only: the bar is as wide as its content (see openContentWidth), at least as its date, and fades
   out on the side without one. */
.latm-tl-items > .latm-cal-item-bar[data-latm-cal-milestone] {
  width: max-content;
  min-width: calc(var(--latm-tl-bar) + var(--latm-tl-fade));
  padding: 0 var(--latm-tl-open-inset);
  border: none;
  background: transparent;
  line-height: 19px;
}

.latm-tl-items > .latm-cal-item-bar[data-latm-cal-milestone] .latm-cal-title {
  max-width: var(--latm-tl-open-max-title);
}

.latm-tl-items > .latm-cal-item-bar[data-latm-cal-milestone="start"] {
  padding-right: calc(var(--latm-tl-open-end-gap) + var(--latm-tl-fade));
}

/* Ends with its date, and fades in up to the middle of its first icon. */
.latm-tl-items > .latm-cal-item-bar[data-latm-cal-milestone="deadline"] {
  right: calc(100% - var(--latm-tl-left) - var(--latm-tl-bar));
  left: auto;
  padding-left: var(--latm-tl-open-start-gap);
}

.latm-tl-items > .latm-cal-item-bar[data-latm-cal-milestone]::before {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: 5px;
  background: color-mix(in srgb, var(--latm-cal-color) 15%, var(--ls-primary-background-color, #ffffff));
}

.latm-tl-items > .latm-cal-item-bar[data-latm-cal-milestone]:hover::before {
  background: color-mix(in srgb, var(--latm-cal-color) 30%, var(--ls-primary-background-color, #ffffff));
}

.latm-tl-items > .latm-cal-item-bar[data-latm-cal-milestone="start"]::before {
  border-left: 3px solid var(--latm-cal-color);
  -webkit-mask-image: linear-gradient(to left, transparent, #000 var(--latm-tl-fade));
  mask-image: linear-gradient(to left, transparent, #000 var(--latm-tl-fade));
}

.latm-tl-items > .latm-cal-item-bar[data-latm-cal-milestone="deadline"]::before {
  border-right: 3px solid var(--latm-cal-color);
  -webkit-mask-image: linear-gradient(to right, transparent, #000 var(--latm-tl-fade));
  mask-image: linear-gradient(to right, transparent, #000 var(--latm-tl-fade));
}

/* All items of a collapsed group as one bar, --latm-tl-bar wide. */
.latm-tl-items > .latm-tl-composite {
  box-sizing: border-box;
  width: var(--latm-tl-bar);
  height: 19px;
  margin: 0;
  padding: 0 7px;
  border: none;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 11.5px;
  line-height: 19px;
  text-align: left;
  white-space: nowrap;
  cursor: pointer;
}

.latm-tl-items > .latm-tl-composite[data-latm-tl-short] {
  width: max-content;
  padding-left: calc(var(--latm-tl-bar) + 6px);
}

.latm-tl-composite::before {
  content: "";
  position: absolute;
  inset-block: 0;
  left: 0;
  box-sizing: border-box;
  width: var(--latm-tl-bar);
  border: 1.5px dotted var(--ls-secondary-text-color, #64748b);
  border-radius: 5px;
}

.latm-tl-composite:hover::before {
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.16));
}

.latm-tl-items > [data-latm-cal-overdue] .latm-cal-title {
  color: #ef4444;
}

.latm-tl-done {
  position: absolute;
  left: 0;
  bottom: 0;
  width: calc(var(--latm-tl-bar) * var(--latm-tl-percent) / 100);
  height: 3px;
  background: #22c55e;
  pointer-events: none;
}

@container latm-cal (width < 640px) {
  .latm-tl .latm-cal-scroll {
    --latm-tl-side: 150px;
  }

  .latm-tl-side-line {
    gap: 4px;
  }
}

/* ---------- Task/Project detail view in the Right Sidebar (B2.5) ---------- */
#right-sidebar .latm-entity-compact {
  min-width: 0;
  max-width: 100%;
}

/* Size container of the detail-view breakpoints. Popovers, drag overlays and tooltips mount on
   <body>, so the containment never clips them. */
:is([data-latm-mount="task-header"], [data-latm-mount="project-header"]) {
  container: latm-entity / inline-size;
}

/* Custom properties (F1.2): value links in the Properties table, editor popovers, Settings tab */
.latm-props-table a.latm-cprop-link {
  color: var(--ls-link-text-color, #2563eb);
  text-decoration: none;
  white-space: nowrap;
}

.latm-props-table a.latm-cprop-link:hover {
  text-decoration: underline;
}

/* Each page gets a light tint of the link color, so adjacent pages read as separate items. */
.latm-props-table a.latm-cprop-page-link {
  flex: 0 0 auto;
  padding: 0 3px;
  border-radius: 3px;
  background: color-mix(in srgb, var(--ls-link-text-color, #2563eb) 10%, transparent);
  cursor: pointer;
}

.latm-props-table a.latm-cprop-page-link:hover,
.latm-props-table a.latm-cprop-page-link:focus-visible {
  background: color-mix(in srgb, var(--ls-link-text-color, #2563eb) 18%, transparent);
}

/* Properties table (ui/entityPropertiesTable.ts): key–value rows whose label column comes from the
   host's --latm-props-label-width (.latm-header-props, .latm-rail-body). Values stay on one line. */
.latm-props-table {
  display: flex;
  flex-direction: column;
  min-width: 0;
  font-size: 12.5px;
  line-height: 1.4;
}

.latm-props-section {
  display: flex;
  flex-direction: column;
  gap: 1px;
}

/* The rows below the divider read as one list. */
.latm-props-section + .latm-props-section {
  margin-top: 1px;
}

.latm-props-row {
  display: grid;
  grid-template-columns: var(--latm-props-label-width, 120px) minmax(0, 1fr);
  align-items: center;
  gap: 8px;
  min-height: 26px;
  padding: 2px 6px;
  border-radius: 5px;
  cursor: pointer;
}

.latm-props-row:hover {
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.12));
}

.latm-props-row-empty {
  opacity: 0.65;
}

.latm-props-label {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--ls-secondary-text-color, #64748b);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.latm-props-label-text,
.latm-props-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.latm-props-value {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  overflow: hidden;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--ls-primary-text-color, inherit);
  font: inherit;
  text-align: left;
  white-space: nowrap;
  cursor: pointer;
}

.latm-props-label > svg,
.latm-props-value > svg {
  flex: 0 0 auto;
}

.latm-props-value-strong {
  font-weight: 500;
}

.latm-props-value-overdue {
  color: #ef4444;
  font-weight: 500;
}

.latm-props-empty-value {
  color: color-mix(in srgb, var(--ls-secondary-text-color, #64748b) 68%, transparent);
}

/* Fitted rows (ui/propsRowFit.ts): only the last shown item may shrink, with an ellipsis. No
   per-item max-width: the fit reads gap, chrome and font here. */
.latm-props-fit {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: 4px;
  min-width: 0;
  max-width: 100%;
  overflow: hidden;
  white-space: nowrap;
}

.latm-props-fit > [data-latm-props-fit-item] {
  flex: 0 0 auto;
  min-width: 0;
  max-width: none;
}

.latm-props-fit > [data-latm-props-fit-item].latm-props-fit-shrink {
  flex: 0 1 auto;
  overflow: hidden;
  text-overflow: ellipsis;
}

.latm-props-fit > .latm-label-chip.latm-props-fit-shrink > .latm-truncate {
  min-width: 0;
}

.latm-props-fit > [data-latm-props-fit-more] {
  flex: 0 0 auto;
  /* Re-shown on every re-render / re-fit: never animate it in. */
  transition: none;
  animation: none;
}

.latm-props-table a.latm-props-link {
  display: block;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.latm-props-divider {
  height: 0;
  margin: 4px 0;
  border-top: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.3));
}

.latm-props-empty-toggle {
  /* Full-width row footprint (click target + hover/focus) like the rows above; the 6px
     inline padding matches .latm-props-row so the label stays aligned with row labels. */
  display: block;
  align-self: stretch;
  width: 100%;
  box-sizing: border-box;
  text-align: left;
  margin-top: 4px;
  padding: 2px 6px;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--ls-secondary-text-color, #64748b);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.latm-props-empty-toggle:hover,
.latm-props-empty-toggle:focus-visible {
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.12));
  color: var(--ls-primary-text-color, inherit);
}

.latm-cprop-popover {
  min-width: 240px;
  max-width: 320px;
}

.latm-cprop-hint {
  margin-bottom: 12px;
}

.latm-cprop-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.latm-cprop-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.latm-cprop-row .latm-cprop-label {
  flex: 1 1 auto;
  min-width: 0;
}

.latm-cprop-row select {
  flex: 0 0 auto;
  width: auto;
}

.latm-cprop-key-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.latm-cprop-key-fixed {
  font-size: 12px;
}

.latm-cprop-node-popover .latm-rename-error {
  margin-top: 6px;
}

.latm-page-ac.latm-page-ac-inline {
  position: static;
  z-index: auto;
  width: auto;
  max-width: none;
  border: none;
  border-radius: 0;
  box-shadow: none;
  background: transparent;
  font-size: inherit;
}

.latm-page-ac-inline .latm-page-ac-header {
  background: transparent;
  border-bottom: none;
  padding: 8px 12px 2px;
}

.latm-cprop-checkbox {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 13px;
  height: 13px;
  border: 1.5px solid var(--ls-secondary-text-color, #888);
  border-radius: 3px;
  box-sizing: border-box;
  flex: 0 0 auto;
}

.latm-cprop-checkbox-checked {
  background: var(--ls-link-text-color, #2563eb);
  border-color: var(--ls-link-text-color, #3b82f6);
  color: #fff;
}

.latm-cprop-check {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
}

/* Only the box and its text are clickable, not the rest of the card's width. */
.latm-cprop-card > .latm-cprop-check {
  align-self: flex-start;
}

.latm-cprop-page-filter {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.latm-cprop-options {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.latm-cprop-option-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  /* U-59: a long value truncates inside the chip instead of wrapping or overflowing its row. */
  max-width: 100%;
  min-width: 0;
  box-sizing: border-box;
  padding: 2px 4px 2px 6px;
  border-radius: 999px;
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.3));
  font-size: 12px;
}

/* Only the text shrinks; the dot, filter/open buttons and × always stay whole. */
.latm-cprop-option-chip > * {
  flex-shrink: 0;
}

.latm-cprop-option-chip > .latm-cprop-option-text {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.latm-cprop-option-dot {
  width: 10px;
  height: 10px;
  padding: 0;
  border: none;
  border-radius: 50%;
  cursor: pointer;
}

.latm-cprop-option-remove {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 18px;
  height: 18px;
  margin: 0;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--ls-secondary-text-color, #64748b);
  cursor: pointer;
  padding: 0 3px;
  font-size: 13px;
  line-height: 1;
}

/* U-59: same hover / keyboard-focus feedback as .latm-prop-action-btn. */
.latm-cprop-option-remove:hover,
.latm-cprop-option-remove:focus-visible {
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.16));
  color: var(--ls-link-text-color, #3b82f6);
  outline: none;
}

.latm-cprop-options .latm-cprop-option-input {
  flex: 1 1 140px;
  min-width: 120px;
}

/* Out-ranks the base rules it overrides, so its place in STYLES does not matter. */
${ENTITY_WIDE_RULES}

/* Same specificity as the base rules it overrides: keep it after them. */
${TASKS_SECTION_NARROW_QUERY} {
${TASKS_SECTION_NARROW_RULES}
}

/* A List whose rows are fitted (ui/rowPropsFit.ts): controls left of the title never shrink, so the
   title starts at the offset the fit measured once per row. */
.latm-row-props-fit .latm-task-row-left > :not(.latm-row-title-area) {
  flex-shrink: 0;
}

${TASK_LIST_NARROW_QUERY} {
${TASK_LIST_NARROW_RULES}
}

${TASK_LIST_NARROW_GHOST_RULES}

/* Keep LAST in STYLES: its rules have the same specificity as the base rules they override
   (guarded by headerPropertiesRegion.test.ts). */
${ENTITY_COMPACT_HEADER_QUERY} {
${ENTITY_COMPACT_HEADER_RULES}
}
`
