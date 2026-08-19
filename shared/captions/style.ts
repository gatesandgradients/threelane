/**
 * The single source of truth for how captions look and when they change.
 *
 * The preview canvas and the ffmpeg subtitle renderer both read these
 * constants. Nothing downstream is allowed to invent its own value —
 * "the preview lies" is the failure mode this file exists to prevent.
 */

/**
 * Cue timing rules. These are starting defaults, meant to be tuned against
 * a real recording before release; `pauseBreakMs` is the one most likely to
 * move. Change them here and both renderers follow.
 */
export const CUE_TIMING = {
  /** Preferred floor for words in a cue. Soft — a pause or a line-length
   *  limit can legitimately produce a shorter cue. */
  minWords: 3,
  /** Hard ceiling for words in a cue. */
  maxWords: 5,
  /** Characters per rendered line. */
  maxCharsPerLine: 20,
  /** Rendered lines per cue. */
  maxLines: 2,
  /** Cues shorter than this extend into the following gap rather than
   *  flashing on screen. */
  minCueMs: 400,
  /** No cue lingers longer than this, however long the words ran. */
  maxCueMs: 3000,
  /** Gaps shorter than this between consecutive cues are closed by
   *  extending the earlier cue — otherwise the text visibly flickers. */
  minGapMs: 150,
  /** A silence longer than this ends the cue, so captions clear during
   *  pauses instead of hanging over dead air. */
  pauseBreakMs: 700,
  /** Cue fragments shorter than this after a timeline cut are dropped
   *  rather than flashed for an instant. */
  minFragmentMs: 200,
} as const;

/**
 * Caption appearance. Fixed — there are deliberately no user controls, so
 * every value here is a constant rather than a setting.
 *
 * Sizes are expressed relative to the canvas so a project renders the same
 * shape in the portrait, landscape, and square presets.
 */
export const CAPTION_STYLE = {
  /** Font family name as it appears inside the bundled TTF. Deliberately a
   *  name no system font claims — see assets/fonts/README.md. */
  fontFamily: 'Threelane Caption',
  /** Filename of the bundled font, relative to the fonts directory. */
  fontFile: 'ThreelaneCaption-Bold.ttf',
  /** Font size as a fraction of canvas height. */
  fontSizeRatio: 0.045,
  /** Outline width as a fraction of the resolved font size. */
  outlineRatio: 0.08,
  /** No drop shadow — the outline alone carries legibility over bright and
   *  dark content, and a shadow reads as blur at reel resolutions. */
  shadowRatio: 0,
  /** Distance from the bottom of the canvas to the bottom of the caption
   *  block, as a fraction of canvas height. Keeps text clear of the
   *  platform's own UI chrome once uploaded. */
  marginBottomRatio: 0.12,
  fillColor: '#FFFFFF',
  outlineColor: '#000000',
} as const;

/** Resolved pixel metrics for a given canvas. Both renderers call this. */
export function captionMetrics(canvasHeight: number): {
  fontSizePx: number;
  outlinePx: number;
  shadowPx: number;
  marginBottomPx: number;
  lineHeightPx: number;
} {
  const fontSizePx = canvasHeight * CAPTION_STYLE.fontSizeRatio;
  return {
    fontSizePx,
    outlinePx: fontSizePx * CAPTION_STYLE.outlineRatio,
    shadowPx: fontSizePx * CAPTION_STYLE.shadowRatio,
    marginBottomPx: canvasHeight * CAPTION_STYLE.marginBottomRatio,
    // libass's default line spacing for a style is the font's own line
    // gap; 1.2em is the closest single number that matches it well enough
    // for a two-line cue, and it is what the canvas uses too.
    lineHeightPx: fontSizePx * 1.2,
  };
}
