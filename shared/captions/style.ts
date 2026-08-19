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
  /** Outline width as a fraction of the resolved font size. Zero: the
   *  caption box behind the text carries legibility now, and an outline
   *  on top of it only thickens the letterforms. Kept as a constant
   *  rather than deleted because both renderers still have to be told
   *  explicitly not to draw one — libass's default is not zero. */
  outlineRatio: 0,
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

/**
 * The rounded box drawn behind a cue.
 *
 * Unlike everything in `CAPTION_STYLE`, the padding and radius here are
 * absolute output pixels rather than ratios of the canvas. That is a
 * deliberate choice and it has a consequence worth knowing: because the
 * font size *is* a ratio of canvas height, the box hugs the text more
 * tightly on the taller portrait preset than on landscape. Switching to
 * ratios of canvas height (24/1920 and 16/1920) would make the shape
 * identical across presets at the cost of the exact pixel values.
 */
export const CAPTION_BOX = {
  /** Gap between the longest line and the left and right box edges. */
  paddingXPx: 24,
  /** Gap above the first line's em box and below the last line's. */
  paddingYPx: 16,
  /** Corner radius. Clamped to half the box's shorter side, so a very
   *  short cue rounds to a stadium rather than inverting. */
  cornerRadiusPx: 24,
  /** Box fill, drawn under the text by both renderers. */
  color: '#000000',
  /** 0 = invisible, 1 = solid. */
  opacity: 0.25,
} as const;

/** The box behind one cue, in canvas pixels. */
export interface CaptionBoxRect {
  x: number;
  y: number;
  width: number;
  height: number;
  /** Already clamped — renderers use it as given. */
  radiusPx: number;
}

/**
 * Where the box goes, given how many lines the cue has and how wide its
 * widest one is.
 *
 * Both renderers call this with a width from `readCaptionFontMetrics`, so
 * both get the same rectangle to the pixel. The vertical extent is derived
 * from the same baseline arithmetic the text uses: the last line's
 * descender sits `marginBottomPx` off the canvas bottom, each earlier line
 * is one `lineHeightPx` above, and one line occupies one em.
 */
export function captionBoxRect(
  canvas: { width: number; height: number },
  lineCount: number,
  maxLineWidthPx: number,
): CaptionBoxRect {
  const { fontSizePx, lineHeightPx, marginBottomPx } = captionMetrics(canvas.height);

  const textBottom = canvas.height - marginBottomPx;
  const textTop = textBottom - fontSizePx - Math.max(0, lineCount - 1) * lineHeightPx;

  const width = maxLineWidthPx + CAPTION_BOX.paddingXPx * 2;
  const height = textBottom - textTop + CAPTION_BOX.paddingYPx * 2;

  return {
    x: canvas.width / 2 - width / 2,
    y: textTop - CAPTION_BOX.paddingYPx,
    width,
    height,
    radiusPx: Math.min(CAPTION_BOX.cornerRadiusPx, width / 2, height / 2),
  };
}

/** Resolved pixel metrics for a given canvas. Both renderers call this. */
export function captionMetrics(canvasHeight: number): {
  fontSizePx: number;
  outlinePx: number;
  shadowPx: number;
  marginBottomPx: number;
  lineHeightPx: number;
  descenderPx: number;
} {
  const fontSizePx = canvasHeight * CAPTION_STYLE.fontSizeRatio;
  return {
    fontSizePx,
    outlinePx: fontSizePx * CAPTION_STYLE.outlineRatio,
    shadowPx: fontSizePx * CAPTION_STYLE.shadowRatio,
    marginBottomPx: canvasHeight * CAPTION_STYLE.marginBottomRatio,
    // How far below the baseline the caption block's bottom edge sits.
    // A fifth of an em is a rounder number than any real font's descender
    // and it is what the preview has always drawn to, so it stays the
    // definition — the exporter converts to the font's true descender
    // when it tells libass where the line goes.
    descenderPx: fontSizePx * 0.2,
    // libass's default line spacing for a style is the font's own line
    // gap; 1.2em is the closest single number that matches it well enough
    // for a two-line cue, and it is what the canvas uses too.
    lineHeightPx: fontSizePx * 1.2,
  };
}
