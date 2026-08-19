import { CAPTION_STYLE, captionMetrics, sanitizeCaptionLine } from '@shared/captions';
import captionFontUrl from '../../assets/fonts/ThreelaneCaption-Bold.ttf?url';

/**
 * Drawing captions onto the preview canvas.
 *
 * The one rule here: this file makes no layout decisions. It receives the
 * lines the shared chunker already broke and draws exactly those, at the
 * size and position the shared style constants dictate. It does not wrap,
 * it does not re-break, it does not measure to decide anything. Only glyph
 * rasterisation is allowed to differ between this and the export — which is
 * why the same font file feeds both.
 */

/**
 * Register the bundled face under its own family name so the canvas can
 * ask for it. A system font is never used: that is precisely what would
 * make the same project render differently on macOS, Windows, and Linux.
 */
let fontLoad: Promise<void> | null = null;
export function loadCaptionFont(): Promise<void> {
  if (fontLoad) return fontLoad;
  fontLoad = (async () => {
    if (typeof FontFace === 'undefined') return;
    const face = new FontFace(CAPTION_STYLE.fontFamily, `url(${captionFontUrl})`);
    await face.load();
    document.fonts.add(face);
  })().catch((e) => {
    console.warn('[captions] the bundled caption font failed to load:', e);
  });
  return fontLoad;
}

/**
 * Draw one cue's lines, bottom-centre anchored.
 *
 * Outline before fill, with a stroke twice the configured width: a canvas
 * stroke straddles the glyph edge, so half of it lands inside the letter.
 * Doubling puts the intended thickness on the outside, where libass puts
 * its whole border — without it the preview's captions read visibly
 * thinner than the exported ones over bright footage.
 */
export function drawCaptionLines(
  ctx: CanvasRenderingContext2D,
  canvas: { width: number; height: number },
  lines: string[],
): void {
  if (lines.length === 0) return;
  const { fontSizePx, outlinePx, lineHeightPx, marginBottomPx } = captionMetrics(
    canvas.height,
  );

  ctx.save();
  ctx.font = `${fontSizePx}px "${CAPTION_STYLE.fontFamily}"`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;
  ctx.strokeStyle = CAPTION_STYLE.outlineColor;
  ctx.fillStyle = CAPTION_STYLE.fillColor;
  ctx.lineWidth = outlinePx * 2;
  // No shadow: at reel resolutions it reads as blur rather than depth, and
  // the outline alone already carries the text over bright and dark video.
  ctx.shadowBlur = 0;
  ctx.shadowColor = 'transparent';

  const x = canvas.width / 2;
  // The margin is measured to the bottom of the block, so the last
  // baseline sits one descender above it.
  const lastBaseline = canvas.height - marginBottomPx - fontSizePx * 0.2;

  lines.forEach((line, i) => {
    const y = lastBaseline - (lines.length - 1 - i) * lineHeightPx;
    // The same substitution the subtitle file gets. The canvas has no
    // markup to be confused by, but drawing the raw character here while
    // the export draws a substituted one is the preview lying in
    // miniature.
    const text = sanitizeCaptionLine(line);
    ctx.strokeText(text, x, y);
    ctx.fillText(text, x, y);
  });
  ctx.restore();
}
