import { PAGE_LINKS_MAX_CHARS } from './ui/pageLinkFit'
import { TABLE_CELL_INSET_PX, TABLE_COLUMN_GAP_PX, tableLayoutCss } from './ui/table'

/**
 * Every native section of the main-view page (title, blocks, properties, references, hierarchy),
 * excluding plugin mounts. Prefixed by a route class on the host `<html>` to pre-hide the native
 * page before a plugin view mounts (`TASKS_HUB_ROUTE_CLASS`, `ENTITY_ROUTE_PENDING_CLASS`).
 */
const NATIVE_MAIN_PAGE_SECTIONS =
  '#main-content-container :is(.ls-page-title, .page-title-sizer-wrapper, .page-blocks-inner, .blocks-container, .dummy-block, .add-block, .add-button-link-wrap, .page-properties, .references, .page-linked, .page-unlinked, .page-references, .page-hierarchy, .namespaces):not([data-latm-mount] *)'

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
.latm-hub-page .dummy-block,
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

.latm-hub-main-container .cp__sidebar-main-content {
  width: 100%;
  max-width: min(1280px, 100%);
}

.latm-hub-main-container .latm-hub-page,
.latm-hub-main-container .latm-hub-page .page-inner {
  max-width: 100%;
}

.ls-wide-mode .latm-hub-main-container .cp__sidebar-main-content,
.is-wide-mode .latm-hub-main-container .cp__sidebar-main-content,
.latm-hub-main-container .cp__sidebar-main-content.wide {
  max-width: 100%;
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
  max-width: 100%;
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

.latm-pill-project-icon {
  display: inline-flex;
  align-items: center;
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
  overflow: hidden;
  outline: none;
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

/* F1.6: header labels button holding the colored label chips. */
.latm-meta-pill-labels {
  flex-wrap: wrap;
  gap: 5px;
}

.latm-meta-pill-labels .latm-label-chip {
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

/* U-25: Project page task-linking popover (ui/taskLinkPicker.ts). */
.latm-task-link-picker {
  width: 380px;
  max-width: calc(100vw - 20px);
}

/* Long lists scroll: rows keep their height instead of shrinking to fit. */
.latm-task-link-picker .latm-popover-item {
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

.latm-task-link-empty {
  padding: 8px 10px;
  font-size: 13px;
  color: var(--ls-secondary-text-color, #64748b);
}

.latm-task-link-create {
  padding: 4px;
  border-top: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.2));
}

.latm-task-link-create[hidden] {
  display: none;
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

/* ---------- Option picker Selected section (U-17; labels + custom select / multi-select, U-18-1) ---------- */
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
  padding: 8px 10px;
  border-bottom: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.2));
}

.latm-dp-input {
  width: 100%;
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

.latm-dp-preview-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 5px;
  min-height: 22px;
}

.latm-dp-preview-row .latm-prop-actions[hidden] {
  display: none;
}

.latm-dp-preview {
  min-width: 0;
  font-size: 11.5px;
  color: var(--ls-secondary-text-color, #64748b);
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

/* Task/Project page header: a roomier per-side highlight (+2px each way). */
.latm-meta-pill.latm-date-range .latm-date-range-side {
  padding: 2px 4px;
}

.latm-meta-pill.latm-date-range .latm-date-range-unset {
  padding: 2px 5px;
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

.latm-proj-card:hover .latm-hover-reveal {
  opacity: 0.85;
}

/* ---------- Custom Entity Page Header (Task & Project) ---------- */
.latm-entity-header {
  margin: 0 0 18px 0;
  padding: 16px 18px;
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

/* Project crumb title truncates to the same length as the current entity title. */
/* Entity crumbs (project / parent task) shrink and truncate; root crumbs never do. */
.latm-breadcrumb-entity {
  min-width: 0;
  flex-shrink: 1;
}

.latm-breadcrumb-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 40ch;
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
  color: var(--ls-primary-text-color, inherit);
  font-weight: 500;
}

.latm-breadcrumb-current-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 40ch;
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
  user-select: text;
}

.latm-identity-spacer {
  flex: 1;
}

/* Project header: progress bar sits beside the delete button, after the spacer. */
.latm-identity-row .latm-progress-bar-wrap {
  margin-right: 4px;
}

.latm-identity-row .latm-progress-bar-wrap,
.latm-identity-row .latm-icon-btn {
  flex-shrink: 0;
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
  cursor: text;
  transition: background 0.12s ease;
}

.latm-entity-title:hover {
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.14));
}

.latm-entity-title-input {
  width: 100%;
  box-sizing: border-box;
  padding: 4px 8px;
  margin-left: -8px;
  border-radius: 8px;
  border: 1px solid var(--ls-link-text-color, #3b82f6);
  background: var(--ls-primary-background-color, #ffffff);
  color: var(--ls-primary-text-color, inherit);
  font-size: 26px;
  font-weight: 700;
  line-height: 1.25;
  font-family: inherit;
  outline: none;
}

/* ---------- Interactive Metadata Bar ---------- */
.latm-meta-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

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

.latm-labels-wrap {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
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

/* Header labels pill overflow: "N more" after the first three chips. */
.latm-label-chip-more {
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.15));
  color: var(--ls-secondary-text-color, #64748b);
}

.latm-timestamps-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  margin-top: 10px;
  font-size: 11.5px;
  color: var(--ls-secondary-text-color, #64748b);
}

.latm-timestamp-item {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

/* U-19: the clone source's ticket ID pill in the timestamps row, a link to the source. */
.latm-timestamps-row .latm-ticket-pill {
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

/* ---------- Status Change History (above Linked References) ---------- */
[data-latm-mount="status-history"] {
  user-select: none;
}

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

.latm-subtasks-header {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--ls-secondary-text-color, #64748b);
  cursor: pointer;
  user-select: none;
}

/* Project page: the toggle fills the row, right-justifying the Add Task split button (U-27). */
.latm-project-tasks-header {
  cursor: default;
}

.latm-project-tasks-toggle {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1 1 auto;
  min-width: 0;
  cursor: pointer;
}

.latm-project-tasks-toolbar {
  margin-top: 10px;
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

/* U-48: the List views' label "+N" badge is a button that opens the Labels dialog. */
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

.latm-subtasks-list {
  margin-top: 8px;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.latm-subtasks-list-shell {
  margin-top: 8px;
  border-radius: 8px;
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.25));
  background: var(--ls-primary-background-color, transparent);
  overflow: clip;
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

.latm-subtask-quick-add-row {
  padding-right: 16px;
}

.latm-subtasks-list-shell .latm-group:last-child .latm-group-body > .latm-quick-add-row:last-child {
  border-bottom: none;
}

.latm-hub-body > .latm-group:last-child .latm-group-body > .latm-quick-add-row:last-child {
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
  width: 6px;
  height: 6px;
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

.latm-compact-search {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  width: 200px;
  padding: 4px 9px;
  border-radius: 6px;
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.3));
  background: var(--ls-primary-background-color, transparent);
  color: var(--ls-secondary-text-color, #64748b);
}

.latm-compact-search:focus-within {
  border-color: var(--ls-link-text-color, #3b82f6);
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

.latm-subbar-btn-active {
  border-color: var(--ls-link-text-color, #3b82f6);
  color: var(--ls-link-text-color, #3b82f6);
  background: color-mix(in srgb, var(--ls-link-text-color, #3b82f6) 8%, transparent);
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

.latm-btn:hover {
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.16));
}

.latm-btn-primary {
  background: var(--ls-link-text-color, #3b82f6);
  border-color: var(--ls-link-text-color, #3b82f6);
  color: #ffffff;
}

.latm-btn-primary:hover {
  opacity: 0.92;
  background: var(--ls-link-text-color, #3b82f6);
}

/* Two joined buttons: a main action and a chevron (U-25 Project page "Add Task"). */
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

.latm-btn-danger:hover {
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

.latm-toolbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 10px 12px;
  margin-bottom: 12px;
  border-radius: 10px;
  background: var(--ls-secondary-background-color, rgba(148, 163, 184, 0.08));
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.25));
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

.latm-select {
  padding: 5px 8px;
  border-radius: 7px;
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.35));
  background: var(--ls-primary-background-color, transparent);
  color: var(--ls-primary-text-color, inherit);
  font-size: 12.5px;
  cursor: pointer;
}

.latm-toggle-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  border-radius: 7px;
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.35));
  background: var(--ls-primary-background-color, transparent);
  color: var(--ls-secondary-text-color, #64748b);
  font-size: 12.5px;
  cursor: pointer;
}

.latm-toggle-pill-active {
  border-color: var(--ls-link-text-color, #3b82f6);
  color: var(--ls-link-text-color, #3b82f6);
  background: color-mix(in srgb, var(--ls-link-text-color, #3b82f6) 10%, transparent);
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
  --latm-drop-marker-color: var(--ls-link-text-color, #3b82f6);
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
  pointer-events: none;
  z-index: 9998;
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

.latm-dragging-active .latm-hub-shell,
.latm-dragging-active .latm-subtasks-list-shell {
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

.latm-task-row:hover .latm-hover-reveal {
  opacity: 0.85;
}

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

.latm-row-icon-btn:hover {
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.18));
  color: var(--ls-primary-text-color, inherit);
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

.latm-row-pill-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px;
  border-radius: 5px;
  border: 1px solid transparent;
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.12));
  color: var(--ls-secondary-text-color, #64748b);
  font-size: 11.5px;
  cursor: pointer;
}

.latm-row-pill-btn:hover {
  border-color: var(--ls-border-color, rgba(148, 163, 184, 0.35));
  color: var(--ls-primary-text-color, inherit);
}

.latm-empty-group-msg {
  padding: 10px 16px;
  font-size: 12px;
  color: var(--ls-secondary-text-color, #64748b);
  font-style: italic;
}

/* ---------- Projects Pane (Table & Card Grid) ---------- */
.latm-proj-subbar-left {
  display: flex;
  align-items: center;
  gap: 10px;
}

.latm-proj-subbar-title {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--ls-primary-text-color, inherit);
}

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
  padding-block: 8px;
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
.latm-table-col-project,
.latm-table-col-date {
  display: flex;
  align-items: center;
  min-width: 0;
}

.latm-table-col-project .latm-row-proj-pill {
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

.latm-proj-list-row:hover .latm-hover-reveal {
  opacity: 0.85;
}

.latm-proj-list-left {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  flex: 1;
}

.latm-proj-list-right {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-shrink: 0;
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

/* Create modal custom properties (U-44): two columns that never overflow; URL fields span both. */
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

.latm-drawer {
  width: 100%;
  max-width: 580px;
  height: 100%;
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
   sizing to match the native tabler icon glyph. */
.latm-sidebar-item {
  cursor: pointer;
  user-select: none;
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

/* ---------- [[Page]] Link Autocomplete Popup ---------- */
.latm-page-ac {
  position: fixed;
  z-index: 2147483647;
  width: 300px;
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

.latm-selection-row-click .latm-task-row:hover .latm-hover-reveal,
.latm-selection-row-click .latm-task-row:hover .latm-row-open-btn {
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

.latm-selection-row-click .latm-proj-row:hover .latm-hover-reveal,
.latm-selection-row-click .latm-proj-row:hover .latm-row-open-btn,
.latm-selection-row-click .latm-proj-list-row:hover .latm-hover-reveal,
.latm-selection-row-click .latm-proj-list-row:hover .latm-row-open-btn {
  opacity: 0;
  pointer-events: none;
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

.latm-bulk-bar {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 3px;
  max-width: 100%;
  margin-top: 6px;
  padding: 4px 7px;
  border-radius: 8px;
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.35));
  background: var(--ls-primary-background-color, #ffffff);
  box-shadow: 0 6px 20px rgba(15, 23, 42, 0.18);
  pointer-events: auto;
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
  gap: 4px;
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
   Row rules written as :is(.latm-hub-compact, .latm-entity-compact) are shared with the
   sidebar Task/Project detail view (subtask / project task lists). */
#right-sidebar .sidebar-item.latm-hub-page [id^="sidebar-panel-content-"] {
  padding: 4px !important;
}

.latm-hub-compact {
  margin: 0 0 8px 0;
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

.latm-hub-compact .latm-group-header {
  padding: 5px 10px;
  font-size: 11.5px;
}

:is(.latm-hub-compact, .latm-entity-compact) .latm-quick-add-row {
  padding: 4px 10px;
}

:is(.latm-hub-compact, .latm-entity-compact) .latm-task-row {
  padding: 5px 10px;
  gap: 4px 8px;
  font-size: 13px;
  flex-wrap: wrap;
}

/* Compact Table view (Tasks and Projects alike, U-53): narrower inline padding on the header
   and rows (and the region's minimum width), smaller rows and titles. */
:is(.latm-hub-compact, .latm-entity-compact) {
  --latm-table-pad-inline: 10px;
}

:is(.latm-hub-compact, .latm-entity-compact) .latm-table-row {
  padding-block: 5px;
  font-size: 13px;
}

:is(.latm-hub-compact, .latm-entity-compact) .latm-table-row .latm-proj-title {
  font-size: 13px;
}

:is(.latm-hub-compact, .latm-entity-compact) .latm-task-row-left {
  gap: 5px;
  min-width: 150px;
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
  margin-left: auto;
  flex-wrap: wrap;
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
  gap: 4px 8px;
  flex-wrap: wrap;
  font-size: 13px;
}

:is(.latm-hub-compact, .latm-entity-compact) .latm-bulk-bar-host {
  padding: 0 8px;
}

/* ---------- Compact Task/Project detail view (Right Sidebar, B2.5) ---------- */
#right-sidebar .latm-entity-compact {
  min-width: 0;
  max-width: 100%;
}

.latm-entity-compact .latm-entity-header {
  margin: 0 0 10px 0;
  padding: 10px 12px;
  border-radius: 8px;
  min-width: 0;
  overflow-wrap: anywhere;
}

.latm-entity-compact .latm-identity-row {
  gap: 4px;
  margin-bottom: 6px;
}

.latm-entity-compact .latm-entity-title,
.latm-entity-compact .latm-entity-title-input {
  font-size: 18px;
}

.latm-entity-compact .latm-title-row {
  margin-bottom: 8px;
}

.latm-entity-compact .latm-meta-bar {
  gap: 5px;
}

.latm-entity-compact .latm-meta-pill {
  padding: 3px 7px;
  font-size: 11.5px;
  max-width: 100%;
}

.latm-entity-compact .latm-timestamps-row {
  gap: 4px 10px;
}

/* Custom properties (F1.2): header pills, editor popovers, Settings tab */
/* Nested in the header meta bar: its pills join the parent flex row and wrap with it (U-16). */
.latm-cprop-bar {
  display: contents;
}

/* customPropertiesLayout "Vertical" (U-26): a full-width flex line below the built-in pills. */
.latm-cprop-bar-column {
  display: flex;
  flex: 0 0 100%;
  flex-flow: column nowrap;
  align-items: flex-start;
  min-width: 0;
}

/* Long values wrap inside their pill instead of overflowing the header. */
.latm-cprop-bar-column > .latm-meta-pill {
  max-width: 100%;
  box-sizing: border-box;
  text-align: left;
  overflow-wrap: anywhere;
}

/* Link pill (U-24): a "Label:" edit button and the link side by side in one pill. */
.latm-cprop-link-edit {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 0;
  border: none;
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;
}

.latm-meta-pill a.latm-cprop-link {
  color: var(--ls-link-text-color, #2563eb);
  text-decoration: none;
  white-space: nowrap;
}

.latm-meta-pill a.latm-cprop-link:hover {
  text-decoration: underline;
}

/*
 * Page link pill (U-62): the page links and +N within a fixed width. fitPageLinks already cuts
 * the texts to PAGE_LINKS_MAX_CHARS characters; the width cap (and the last link shrinking with
 * an ellipsis) only catches glyphs wider than the average.
 */
.latm-cprop-page-links {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  /* + room for the links' own padding (a few links' worth), not counted by fitPageLinks */
  max-width: calc(${PAGE_LINKS_MAX_CHARS}ch + 24px);
  overflow: hidden;
}

/* Each page gets a light tint of the link color, so adjacent pages read as separate items. */
.latm-meta-pill a.latm-cprop-page-link {
  flex: 0 0 auto;
  padding: 0 3px;
  border-radius: 3px;
  background: color-mix(in srgb, var(--ls-link-text-color, #2563eb) 10%, transparent);
  cursor: pointer;
}

.latm-meta-pill a.latm-cprop-page-link:hover,
.latm-meta-pill a.latm-cprop-page-link:focus-visible {
  background: color-mix(in srgb, var(--ls-link-text-color, #2563eb) 18%, transparent);
}

.latm-meta-pill a.latm-cprop-page-link-last {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.latm-cprop-page-more {
  flex: 0 0 auto;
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

/* Page link editor: one picker popover (like the project picker) with inline page results. */
.latm-cprop-popover.latm-cprop-node-popover {
  width: 300px;
  max-width: calc(100vw - 24px);
  padding: 0;
}

.latm-cprop-node-chips {
  padding: 8px 8px 0;
}

/* U-59: Page link chips are always one full-width row each; the name truncates, buttons stay right. */
.latm-cprop-node-chips > .latm-cprop-option-chip {
  flex: 1 1 100%;
  width: 100%;
  /* U-63: page names render borderless in the page picker; other option chips keep their border. */
  border: none;
}

.latm-cprop-node-chips > .latm-cprop-option-chip > .import { PAGE_LINKS_MAX_CHARS } from './ui/pageLinkFit'
import { TABLE_CELL_INSET_PX, TABLE_COLUMN_GAP_PX, tableLayoutCss } from './ui/table'

/**
 * Every native section of the main-view page (title, blocks, properties, references, hierarchy),
 * excluding plugin mounts. Prefixed by a route class on the host `<html>` to pre-hide the native
 * page before a plugin view mounts (`TASKS_HUB_ROUTE_CLASS`, `ENTITY_ROUTE_PENDING_CLASS`).
 */
const NATIVE_MAIN_PAGE_SECTIONS =
  '#main-content-container :is(.ls-page-title, .page-title-sizer-wrapper, .page-blocks-inner, .blocks-container, .dummy-block, .add-block, .add-button-link-wrap, .page-properties, .references, .page-linked, .page-unlinked, .page-references, .page-hierarchy, .namespaces):not([data-latm-mount] *)'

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
.latm-hub-page .dummy-block,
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

.latm-hub-main-container .cp__sidebar-main-content {
  width: 100%;
  max-width: min(1280px, 100%);
}

.latm-hub-main-container .latm-hub-page,
.latm-hub-main-container .latm-hub-page .page-inner {
  max-width: 100%;
}

.ls-wide-mode .latm-hub-main-container .cp__sidebar-main-content,
.is-wide-mode .latm-hub-main-container .cp__sidebar-main-content,
.latm-hub-main-container .cp__sidebar-main-content.wide {
  max-width: 100%;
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
  max-width: 100%;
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

.latm-pill-project-icon {
  display: inline-flex;
  align-items: center;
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
  overflow: hidden;
  outline: none;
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

/* F1.6: header labels button holding the colored label chips. */
.latm-meta-pill-labels {
  flex-wrap: wrap;
  gap: 5px;
}

.latm-meta-pill-labels .latm-label-chip {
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

/* U-25: Project page task-linking popover (ui/taskLinkPicker.ts). */
.latm-task-link-picker {
  width: 380px;
  max-width: calc(100vw - 20px);
}

/* Long lists scroll: rows keep their height instead of shrinking to fit. */
.latm-task-link-picker .latm-popover-item {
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

.latm-task-link-empty {
  padding: 8px 10px;
  font-size: 13px;
  color: var(--ls-secondary-text-color, #64748b);
}

.latm-task-link-create {
  padding: 4px;
  border-top: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.2));
}

.latm-task-link-create[hidden] {
  display: none;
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

/* ---------- Option picker Selected section (U-17; labels + custom select / multi-select, U-18-1) ---------- */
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
  padding: 8px 10px;
  border-bottom: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.2));
}

.latm-dp-input {
  width: 100%;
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

.latm-dp-preview-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 5px;
  min-height: 22px;
}

.latm-dp-preview-row .latm-prop-actions[hidden] {
  display: none;
}

.latm-dp-preview {
  min-width: 0;
  font-size: 11.5px;
  color: var(--ls-secondary-text-color, #64748b);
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

/* Task/Project page header: a roomier per-side highlight (+2px each way). */
.latm-meta-pill.latm-date-range .latm-date-range-side {
  padding: 2px 4px;
}

.latm-meta-pill.latm-date-range .latm-date-range-unset {
  padding: 2px 5px;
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

.latm-proj-card:hover .latm-hover-reveal {
  opacity: 0.85;
}

/* ---------- Custom Entity Page Header (Task & Project) ---------- */
.latm-entity-header {
  margin: 0 0 18px 0;
  padding: 16px 18px;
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

/* Project crumb title truncates to the same length as the current entity title. */
/* Entity crumbs (project / parent task) shrink and truncate; root crumbs never do. */
.latm-breadcrumb-entity {
  min-width: 0;
  flex-shrink: 1;
}

.latm-breadcrumb-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 40ch;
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
  color: var(--ls-primary-text-color, inherit);
  font-weight: 500;
}

.latm-breadcrumb-current-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 40ch;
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
  user-select: text;
}

.latm-identity-spacer {
  flex: 1;
}

/* Project header: progress bar sits beside the delete button, after the spacer. */
.latm-identity-row .latm-progress-bar-wrap {
  margin-right: 4px;
}

.latm-identity-row .latm-progress-bar-wrap,
.latm-identity-row .latm-icon-btn {
  flex-shrink: 0;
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
  cursor: text;
  transition: background 0.12s ease;
}

.latm-entity-title:hover {
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.14));
}

.latm-entity-title-input {
  width: 100%;
  box-sizing: border-box;
  padding: 4px 8px;
  margin-left: -8px;
  border-radius: 8px;
  border: 1px solid var(--ls-link-text-color, #3b82f6);
  background: var(--ls-primary-background-color, #ffffff);
  color: var(--ls-primary-text-color, inherit);
  font-size: 26px;
  font-weight: 700;
  line-height: 1.25;
  font-family: inherit;
  outline: none;
}

/* ---------- Interactive Metadata Bar ---------- */
.latm-meta-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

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

.latm-labels-wrap {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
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

/* Header labels pill overflow: "N more" after the first three chips. */
.latm-label-chip-more {
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.15));
  color: var(--ls-secondary-text-color, #64748b);
}

.latm-timestamps-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  margin-top: 10px;
  font-size: 11.5px;
  color: var(--ls-secondary-text-color, #64748b);
}

.latm-timestamp-item {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

/* U-19: the clone source's ticket ID pill in the timestamps row, a link to the source. */
.latm-timestamps-row .latm-ticket-pill {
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

/* ---------- Status Change History (above Linked References) ---------- */
[data-latm-mount="status-history"] {
  user-select: none;
}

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

.latm-subtasks-header {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--ls-secondary-text-color, #64748b);
  cursor: pointer;
  user-select: none;
}

/* Project page: the toggle fills the row, right-justifying the Add Task split button (U-27). */
.latm-project-tasks-header {
  cursor: default;
}

.latm-project-tasks-toggle {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1 1 auto;
  min-width: 0;
  cursor: pointer;
}

.latm-project-tasks-toolbar {
  margin-top: 10px;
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

/* U-48: the List views' label "+N" badge is a button that opens the Labels dialog. */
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

.latm-subtasks-list {
  margin-top: 8px;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.latm-subtasks-list-shell {
  margin-top: 8px;
  border-radius: 8px;
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.25));
  background: var(--ls-primary-background-color, transparent);
  overflow: clip;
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

.latm-subtask-quick-add-row {
  padding-right: 16px;
}

.latm-subtasks-list-shell .latm-group:last-child .latm-group-body > .latm-quick-add-row:last-child {
  border-bottom: none;
}

.latm-hub-body > .latm-group:last-child .latm-group-body > .latm-quick-add-row:last-child {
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
  width: 6px;
  height: 6px;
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

.latm-compact-search {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  width: 200px;
  padding: 4px 9px;
  border-radius: 6px;
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.3));
  background: var(--ls-primary-background-color, transparent);
  color: var(--ls-secondary-text-color, #64748b);
}

.latm-compact-search:focus-within {
  border-color: var(--ls-link-text-color, #3b82f6);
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

.latm-subbar-btn-active {
  border-color: var(--ls-link-text-color, #3b82f6);
  color: var(--ls-link-text-color, #3b82f6);
  background: color-mix(in srgb, var(--ls-link-text-color, #3b82f6) 8%, transparent);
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

.latm-btn:hover {
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.16));
}

.latm-btn-primary {
  background: var(--ls-link-text-color, #3b82f6);
  border-color: var(--ls-link-text-color, #3b82f6);
  color: #ffffff;
}

.latm-btn-primary:hover {
  opacity: 0.92;
  background: var(--ls-link-text-color, #3b82f6);
}

/* Two joined buttons: a main action and a chevron (U-25 Project page "Add Task"). */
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

.latm-btn-danger:hover {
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

.latm-toolbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 10px 12px;
  margin-bottom: 12px;
  border-radius: 10px;
  background: var(--ls-secondary-background-color, rgba(148, 163, 184, 0.08));
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.25));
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

.latm-select {
  padding: 5px 8px;
  border-radius: 7px;
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.35));
  background: var(--ls-primary-background-color, transparent);
  color: var(--ls-primary-text-color, inherit);
  font-size: 12.5px;
  cursor: pointer;
}

.latm-toggle-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  border-radius: 7px;
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.35));
  background: var(--ls-primary-background-color, transparent);
  color: var(--ls-secondary-text-color, #64748b);
  font-size: 12.5px;
  cursor: pointer;
}

.latm-toggle-pill-active {
  border-color: var(--ls-link-text-color, #3b82f6);
  color: var(--ls-link-text-color, #3b82f6);
  background: color-mix(in srgb, var(--ls-link-text-color, #3b82f6) 10%, transparent);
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
  --latm-drop-marker-color: var(--ls-link-text-color, #3b82f6);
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
  pointer-events: none;
  z-index: 9998;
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

.latm-dragging-active .latm-hub-shell,
.latm-dragging-active .latm-subtasks-list-shell {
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

.latm-task-row:hover .latm-hover-reveal {
  opacity: 0.85;
}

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

.latm-row-icon-btn:hover {
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.18));
  color: var(--ls-primary-text-color, inherit);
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

.latm-row-pill-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px;
  border-radius: 5px;
  border: 1px solid transparent;
  background: var(--ls-tertiary-background-color, rgba(148, 163, 184, 0.12));
  color: var(--ls-secondary-text-color, #64748b);
  font-size: 11.5px;
  cursor: pointer;
}

.latm-row-pill-btn:hover {
  border-color: var(--ls-border-color, rgba(148, 163, 184, 0.35));
  color: var(--ls-primary-text-color, inherit);
}

.latm-empty-group-msg {
  padding: 10px 16px;
  font-size: 12px;
  color: var(--ls-secondary-text-color, #64748b);
  font-style: italic;
}

/* ---------- Projects Pane (Table & Card Grid) ---------- */
.latm-proj-subbar-left {
  display: flex;
  align-items: center;
  gap: 10px;
}

.latm-proj-subbar-title {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--ls-primary-text-color, inherit);
}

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
  padding-block: 8px;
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
.latm-table-col-project,
.latm-table-col-date {
  display: flex;
  align-items: center;
  min-width: 0;
}

.latm-table-col-project .latm-row-proj-pill {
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

.latm-proj-list-row:hover .latm-hover-reveal {
  opacity: 0.85;
}

.latm-proj-list-left {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  flex: 1;
}

.latm-proj-list-right {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-shrink: 0;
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

/* Create modal custom properties (U-44): two columns that never overflow; URL fields span both. */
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

.latm-drawer {
  width: 100%;
  max-width: 580px;
  height: 100%;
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
   sizing to match the native tabler icon glyph. */
.latm-sidebar-item {
  cursor: pointer;
  user-select: none;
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

/* ---------- [[Page]] Link Autocomplete Popup ---------- */
.latm-page-ac {
  position: fixed;
  z-index: 2147483647;
  width: 300px;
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

.latm-selection-row-click .latm-task-row:hover .latm-hover-reveal,
.latm-selection-row-click .latm-task-row:hover .latm-row-open-btn {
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

.latm-selection-row-click .latm-proj-row:hover .latm-hover-reveal,
.latm-selection-row-click .latm-proj-row:hover .latm-row-open-btn,
.latm-selection-row-click .latm-proj-list-row:hover .latm-hover-reveal,
.latm-selection-row-click .latm-proj-list-row:hover .latm-row-open-btn {
  opacity: 0;
  pointer-events: none;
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

.latm-bulk-bar {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 3px;
  max-width: 100%;
  margin-top: 6px;
  padding: 4px 7px;
  border-radius: 8px;
  border: 1px solid var(--ls-border-color, rgba(148, 163, 184, 0.35));
  background: var(--ls-primary-background-color, #ffffff);
  box-shadow: 0 6px 20px rgba(15, 23, 42, 0.18);
  pointer-events: auto;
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
  gap: 4px;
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
   Row rules written as :is(.latm-hub-compact, .latm-entity-compact) are shared with the
   sidebar Task/Project detail view (subtask / project task lists). */
#right-sidebar .sidebar-item.latm-hub-page [id^="sidebar-panel-content-"] {
  padding: 4px !important;
}

.latm-hub-compact {
  margin: 0 0 8px 0;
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

.latm-hub-compact .latm-group-header {
  padding: 5px 10px;
  font-size: 11.5px;
}

:is(.latm-hub-compact, .latm-entity-compact) .latm-quick-add-row {
  padding: 4px 10px;
}

:is(.latm-hub-compact, .latm-entity-compact) .latm-task-row {
  padding: 5px 10px;
  gap: 4px 8px;
  font-size: 13px;
  flex-wrap: wrap;
}

/* Compact Table view (Tasks and Projects alike, U-53): narrower inline padding on the header
   and rows (and the region's minimum width), smaller rows and titles. */
:is(.latm-hub-compact, .latm-entity-compact) {
  --latm-table-pad-inline: 10px;
}

:is(.latm-hub-compact, .latm-entity-compact) .latm-table-row {
  padding-block: 5px;
  font-size: 13px;
}

:is(.latm-hub-compact, .latm-entity-compact) .latm-table-row .latm-proj-title {
  font-size: 13px;
}

:is(.latm-hub-compact, .latm-entity-compact) .latm-task-row-left {
  gap: 5px;
  min-width: 150px;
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
  margin-left: auto;
  flex-wrap: wrap;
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
  gap: 4px 8px;
  flex-wrap: wrap;
  font-size: 13px;
}

:is(.latm-hub-compact, .latm-entity-compact) .latm-bulk-bar-host {
  padding: 0 8px;
}

/* ---------- Compact Task/Project detail view (Right Sidebar, B2.5) ---------- */
#right-sidebar .latm-entity-compact {
  min-width: 0;
  max-width: 100%;
}

.latm-entity-compact .latm-entity-header {
  margin: 0 0 10px 0;
  padding: 10px 12px;
  border-radius: 8px;
  min-width: 0;
  overflow-wrap: anywhere;
}

.latm-entity-compact .latm-identity-row {
  gap: 4px;
  margin-bottom: 6px;
}

.latm-entity-compact .latm-entity-title,
.latm-entity-compact .latm-entity-title-input {
  font-size: 18px;
}

.latm-entity-compact .latm-title-row {
  margin-bottom: 8px;
}

.latm-entity-compact .latm-meta-bar {
  gap: 5px;
}

.latm-entity-compact .latm-meta-pill {
  padding: 3px 7px;
  font-size: 11.5px;
  max-width: 100%;
}

.latm-entity-compact .latm-timestamps-row {
  gap: 4px 10px;
}

/* Custom properties (F1.2): header pills, editor popovers, Settings tab */
/* Nested in the header meta bar: its pills join the parent flex row and wrap with it (U-16). */
.latm-cprop-bar {
  display: contents;
}

/* customPropertiesLayout "Vertical" (U-26): a full-width flex line below the built-in pills. */
.latm-cprop-bar-column {
  display: flex;
  flex: 0 0 100%;
  flex-flow: column nowrap;
  align-items: flex-start;
  min-width: 0;
}

/* Long values wrap inside their pill instead of overflowing the header. */
.latm-cprop-bar-column > .latm-meta-pill {
  max-width: 100%;
  box-sizing: border-box;
  text-align: left;
  overflow-wrap: anywhere;
}

/* Link pill (U-24): a "Label:" edit button and the link side by side in one pill. */
.latm-cprop-link-edit {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 0;
  border: none;
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;
}

.latm-meta-pill a.latm-cprop-link {
  color: var(--ls-link-text-color, #2563eb);
  text-decoration: none;
  white-space: nowrap;
}

.latm-meta-pill a.latm-cprop-link:hover {
  text-decoration: underline;
}

/*
 * Page link pill (U-62): the page links and +N within a fixed width. fitPageLinks already cuts
 * the texts to PAGE_LINKS_MAX_CHARS characters; the width cap (and the last link shrinking with
 * an ellipsis) only catches glyphs wider than the average.
 */
.latm-cprop-page-links {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  /* + room for the links' own padding (a few links' worth), not counted by fitPageLinks */
  max-width: calc(${PAGE_LINKS_MAX_CHARS}ch + 24px);
  overflow: hidden;
}

/* Each page gets a light tint of the link color, so adjacent pages read as separate items. */
.latm-meta-pill a.latm-cprop-page-link {
  flex: 0 0 auto;
  padding: 0 3px;
  border-radius: 3px;
  background: color-mix(in srgb, var(--ls-link-text-color, #2563eb) 10%, transparent);
  cursor: pointer;
}

.latm-meta-pill a.latm-cprop-page-link:hover,
.latm-meta-pill a.latm-cprop-page-link:focus-visible {
  background: color-mix(in srgb, var(--ls-link-text-color, #2563eb) 18%, transparent);
}

.latm-meta-pill a.latm-cprop-page-link-last {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.latm-cprop-page-more {
  flex: 0 0 auto;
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

/* Page link editor: one picker popover (like the project picker) with inline page results. */
.latm-cprop-popover.latm-cprop-node-popover {
  width: 300px;
  max-width: calc(100vw - 24px);
  padding: 0;
}

.latm-cprop-node-chips {
  padding: 8px 8px 0;
}

/* U-59: Page link chips are always one full-width row each; the name truncates, buttons stay right. */
.latm-cprop-node-chips > .latm-cprop-option-chip {
  flex: 1 1 100%;
  width: 100%;
  /* U-63: page names render borderless in the page picker; other option chips keep their border. */
  border: none;
}

.latm-cprop-node-chips > .latm-cprop-option-chip > .latm-cprop-option-text {
  flex: 1 1 auto;
  cursor: pointer;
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

.latm-cprop-node-multiple {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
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
`
 {
  flex: 1 1 auto;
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

.latm-cprop-node-multiple {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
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
`
