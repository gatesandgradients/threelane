import {
  CAPTION_BOX,
  CAPTION_STYLE,
  captionBoxRect,
  captionMetrics,
  readCaptionFontMetrics,
  sanitizeCaptionLine,
  type CaptionFontMetrics,
} from '@shared/captions';
// This resolves to a data URI, not a file URL — `vite.config.ts` forces
// this one asset to be inlined. The box needs the font's *bytes*, and the
// packaged app is loaded with `loadFile`, so the renderer's origin is
// file://, where Chromium refuses to fetch a file:// URL. A data URI is
// readable under every mode the app runs in: dev server, web-only, and
// packaged.
import captionFontUrl from '../../assets/fonts/ThreelaneCaption-Bold.ttf?url';

/**
 * Drawing captions onto the preview canvas.
 *
 * The one rule here: this file makes no layout decisions. It receives the
 * lines the shared chunker already broke and draws exactly those, at the
 * size and position the shared style constants dictate. It does not wrap,
 * it does not re-break, it does not measure to decide anything — not even
 * the box behind the text, whose rectangle comes from `captionBoxRect`
 * off a width the shared font metrics computed. Only glyph rasterisation
 * is allowed to differ between this and the export — which is why the
 * same font file feeds both.
 */

/**
 * Register the bundled face under its own family name so the canvas can
 * ask for it. A system font is never used: that is precisely what would
 * make the same project render differently on macOS, Windows, and Linux.
 *
 * The same bytes are parsed for advance widths, because the exporter
 * sizes the caption box from those and the preview has to agree.
 */
let fontLoad: Promise<CaptionFontMetrics | null> | null = null;
let fontMetrics: CaptionFontMetrics | null = null;

export function loadCaptionFont(): Promise<CaptionFontMetrics | null> {
  if (fontLoad) return fontLoad;
  fontLoad = (async () => {
    const bytes = await (await fetch(captionFontUrl)).arrayBuffer();
    if (typeof FontFace !== 'undefined') {
      const face = new FontFace(CAPTION_STYLE.fontFamily, bytes);
      await face.load();
      document.fonts.add(face);
    }
    fontMetrics = readCaptionFontMetrics(bytes);
    return fontMetrics;
  })().catch((e) => {
    console.warn('[captions] the bundled caption font failed to load:', e);
    return null;
  });
  return fontLoad;
}

/**
 * Width of the widest line, in canvas pixels.
 *
 * Prefers the shared metrics so the preview's box is the exporter's box to
 * the pixel. `measureText` is the fallback for the one case where that is
 * impossible — the font never loaded — and it is deliberately the
 * degraded path: it shapes with kerning, so its answer is a few pixels
 * narrower than the burned-in result. Showing a caption in a slightly
 * wrong box beats dropping it from a preview the export still burns.
 */
function widestLine(
  ctx: CanvasRenderingContext2D,
  lines: string[],
  fontSizePx: number,
): number {
  return lines.reduce((widest, line) => {
    const text = sanitizeCaptionLine(line);
    const width = fontMetrics
      ? fontMetrics.lineWidthPx(text, fontSizePx)
      : ctx.measureText(text).width;
    return Math.max(widest, width);
  }, 0);
}

/** `#RRGGBB` at `opacity` → an `rgba()` the canvas accepts. */
function rgba(hex: string, opacity: number): string {
  const value = parseInt(hex.replace('#', ''), 16);
  const r = (value >> 16) & 0xff;
  const g = (value >> 8) & 0xff;
  const b = value & 0xff;
  return `rgba(${r}, ${g}, ${b}, ${opacity})`;
}

/**
 * Draw one cue's lines, bottom-centre anchored, on a rounded box.
 *
 * The box goes down first so the text sits on it. Both are positioned from
 * the same shared arithmetic the subtitle file uses, so the preview and
 * the burned-in export put the same rectangle in the same place.
 */
export function drawCaptionLines(
  ctx: CanvasRenderingContext2D,
  canvas: { width: number; height: number },
  lines: string[],
): void {
  if (lines.length === 0) return;
  const { fontSizePx, outlinePx, lineHeightPx, marginBottomPx, descenderPx } =
    captionMetrics(canvas.height);

  ctx.save();
  ctx.font = `${fontSizePx}px "${CAPTION_STYLE.fontFamily}"`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  // No shadow: at reel resolutions it reads as blur rather than depth, and
  // the box already carries the text over bright and dark video.
  ctx.shadowBlur = 0;
  ctx.shadowColor = 'transparent';

  const box = captionBoxRect(canvas, lines.length, widestLine(ctx, lines, fontSizePx));
  ctx.fillStyle = rgba(CAPTION_BOX.color, CAPTION_BOX.opacity);
  ctx.beginPath();
  ctx.roundRect(box.x, box.y, box.width, box.height, box.radiusPx);
  ctx.fill();

  ctx.fillStyle = CAPTION_STYLE.fillColor;
  // Outline before fill, with a stroke twice the configured width: a
  // canvas stroke straddles the glyph edge, so half of it lands inside the
  // letter. Doubling puts the intended thickness on the outside, where
  // libass puts its whole border. `outlineRatio` is currently zero — the
  // box replaced the outline — so this normally draws nothing, and stays
  // here so turning the ratio back on works in both renderers at once.
  const stroked = outlinePx > 0;
  if (stroked) {
    ctx.lineJoin = 'round';
    ctx.miterLimit = 2;
    ctx.strokeStyle = CAPTION_STYLE.outlineColor;
    ctx.lineWidth = outlinePx * 2;
  }

  const x = canvas.width / 2;
  // The margin is measured to the bottom of the block, so the last
  // baseline sits one descender above it.
  const lastBaseline = canvas.height - marginBottomPx - descenderPx;

  lines.forEach((line, i) => {
    const y = lastBaseline - (lines.length - 1 - i) * lineHeightPx;
    // The same substitution the subtitle file gets. The canvas has no
    // markup to be confused by, but drawing the raw character here while
    // the export draws a substituted one is the preview lying in
    // miniature.
    const text = sanitizeCaptionLine(line);
    if (stroked) ctx.strokeText(text, x, y);
    ctx.fillText(text, x, y);
  });
  ctx.restore();
}
