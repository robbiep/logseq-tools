/**
 * Sizes on the Timeline (T-21312) that its layout (`timelineView.ts`) and the stylesheet (`styles.ts`)
 * both need, px. An element's `style` only says where it is, as custom properties: `--latm-tl-left`,
 * `--latm-tl-bar` (the width its dates have) and `--latm-tl-track`; how that is drawn is up to the CSS.
 */
import type { TimelineZoom } from '../model/types'

/** Height of a sub-row and the space above and below them. */
export const TRACK_HEIGHT = 23
export const LANE_PADDING = 4
/** Room each item with both dates gets: one that takes less time has its text go on after its bar. */
export const MIN_ITEM_WIDTH: Readonly<Record<TimelineZoom, number>> = { day: 150, week: 110, month: 110 }

/** A bar without a start or an end fades out over this length, on that side. */
export const OPEN_FADE = 15
/** Between the fade of an open end and the text. */
export const OPEN_END_GAP = 6
/** How far an open start goes on before the first icon. Shorter than the fade, which ends around that icon's middle. */
export const OPEN_START_GAP = 10
/** Between the edge on the side with the date and the text or icon. */
export const OPEN_INSET = 7
/** Such a bar is as wide as its content, up to a title of this width. */
export const OPEN_MAX_TITLE = 320

/** The parts of an item's line. */
export const ITEM_LINE_GAP = 4
export const ITEM_FONT_SIZE = 11.5
export const ITEM_TIME_FONT_SIZE = 10.5
export const STATUS_ICON_SIZE = 13
export const FLAG_ICON_SIZE = 11

/** Custom properties for the constants above that the rules of `styles.ts` use. */
export const timelineMetricsCss = () => `
.latm-tl {
  --latm-tl-track-height: ${TRACK_HEIGHT}px;
  --latm-tl-lane-padding: ${LANE_PADDING}px;
  --latm-tl-fade: ${OPEN_FADE}px;
  --latm-tl-open-end-gap: ${OPEN_END_GAP}px;
  --latm-tl-open-start-gap: ${OPEN_START_GAP}px;
  --latm-tl-open-inset: ${OPEN_INSET}px;
  --latm-tl-open-max-title: ${OPEN_MAX_TITLE}px;
}
${Object.entries(MIN_ITEM_WIDTH)
  .map(([zoom, width]) => `
.latm-tl[data-latm-tl-zoom="${zoom}"] {
  --latm-tl-min-width: ${width}px;
}
`)
  .join('')}`
