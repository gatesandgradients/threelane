import { CAPTION_BOX, CAPTION_STYLE, captionBoxRect, captionMetrics } from './style';
import type { CaptionFontMetrics } from './fontMetrics';
import type { Cue } from './types';

/**
 * Cue list → Advanced SubStation Alpha text, for ffmpeg's `subtitles`
 * filter to burn in.
 *
 * ASS rather than SRT because the style has to travel with the file:
 * font, size, margin, and the box behind the text are all decided here,
 * from the same constants the preview canvas reads. SRT would leave every
 * one of them to the renderer's defaults.
 *
 * This is string output that sits inside the tested seam on purpose. A
 * malformed style directive does not fail an export — it silently produces
 * unstyled captions burned into pixels the user waited minutes for.
 */
export function toSubtitleFile(
  cues: Cue[],
  canvas: { width: number; height: number },
  font: CaptionFontMetrics,
): string {
  const metrics = captionMetrics(canvas.height);
  const events = [...cues]
    .sort((a, b) => a.startMs - b.startMs)
    .filter((cue) => cue.endMs > cue.startMs && cue.lines.length > 0)
    .flatMap((cue) => {
      const lines = cue.lines.map(sanitizeCaptionLine);
      const start = assTime(cue.startMs);
      const end = assTime(cue.endMs);
      // Layer, Start, End, Style, Name, MarginL, MarginR, MarginV,
      // Effect, Text. Zero margins mean "inherit the style's".
      const event = (layer: number, style: string, text: string) =>
        `Dialogue: ${layer},${start},${end},${style},,0,0,0,,${text}`;
      return [
        // The box first and on the lower layer. libass draws layers in
        // ascending order, so the text lands on top of it rather than
        // under it — the one ordering mistake here that still produces a
        // valid file, and an invisible caption.
        event(0, 'Box', boxDrawing(canvas, lines, font, metrics.fontSizePx)),
        event(1, 'Caption', lines.join('\\N')),
      ];
    });

  return [
    '[Script Info]',
    'ScriptType: v4.00+',
    // PlayRes matches the output frame exactly, so every size below is in
    // output pixels and libass has nothing to rescale. The box drawing
    // depends on this: its coordinates are canvas pixels, computed by the
    // same shared function the preview uses.
    `PlayResX: ${Math.round(canvas.width)}`,
    `PlayResY: ${Math.round(canvas.height)}`,
    // Borders scale with the frame rather than being fixed in points.
    'ScaledBorderAndShadow: yes',
    // 2 = no wrapping of any kind; only an explicit \N breaks a line. The
    // chunker has already decided where the breaks go, and a renderer
    // second-guessing it is exactly how the preview starts lying.
    'WrapStyle: 2',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour,' +
      ' OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut,' +
      ' ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow,' +
      ' Alignment, MarginL, MarginR, MarginV, Encoding',
    [
      'Style: Caption',
      CAPTION_STYLE.fontFamily,
      assFontSize(metrics.fontSizePx, font),
      assColour(CAPTION_STYLE.fillColor),
      assColour(CAPTION_STYLE.fillColor),
      assColour(CAPTION_STYLE.outlineColor),
      assColour(CAPTION_STYLE.outlineColor),
      // The bundled face is already bold; asking for bold again would make
      // libass synthesise a second emboldening on top of it.
      '0', // Bold
      '0', // Italic
      '0', // Underline
      '0', // StrikeOut
      '100', // ScaleX
      '100', // ScaleY
      '0', // Spacing
      '0', // Angle
      '1', // BorderStyle: outline + shadow (not an opaque box — the box
      //     here is a drawing, because libass's own is a hard rectangle
      //     and the design calls for rounded corners)
      metrics.outlinePx.toFixed(1),
      metrics.shadowPx.toFixed(1),
      '2', // Alignment: bottom centre
      '0', // MarginL
      '0', // MarginR
      String(Math.round(assMarginBottom(metrics, font))),
      '1', // Encoding: default
    ].join(','),
    [
      // The box style exists only to fill a drawing. Its colour is the
      // fill; its font is never rasterised, but libass still wants a
      // valid one, and margins must be zero so \pos is absolute.
      'Style: Box',
      CAPTION_STYLE.fontFamily,
      assFontSize(metrics.fontSizePx, font),
      assColour(CAPTION_BOX.color, CAPTION_BOX.opacity),
      assColour(CAPTION_BOX.color, CAPTION_BOX.opacity),
      assColour(CAPTION_BOX.color, CAPTION_BOX.opacity),
      assColour(CAPTION_BOX.color, CAPTION_BOX.opacity),
      '0', // Bold
      '0', // Italic
      '0', // Underline
      '0', // StrikeOut
      '100', // ScaleX
      '100', // ScaleY
      '0', // Spacing
      '0', // Angle
      '1', // BorderStyle
      '0', // Outline: a stroke would fringe the rounded edge
      '0', // Shadow
      '7', // Alignment: top left, so \pos names the box's top-left corner
      '0', // MarginL
      '0', // MarginR
      '0', // MarginV
      '1', // Encoding: default
    ].join(','),
    '',
    '[Events]',
    // Field for field with the Dialogue lines below, MarginV included.
    // Drop one and libass does not complain — it shifts every field after
    // it, and the first character of the caption text turns into whatever
    // separator fell off the end.
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV,' +
      ' Effect, Text',
    ...events,
    '',
  ].join('\n');
}

/**
 * The ASS `Fontsize` that makes libass render at `fontSizePx` per em.
 *
 * These are two different measurements wearing the same name. The canvas
 * sizes a font by its em; ASS sizes it by ascent-plus-descent. Passing the
 * em straight through renders every caption at about 82% of the intended
 * size — which nobody notices until something else on screen is measured
 * in em, as the caption box now is, and the text visibly fails to fill it.
 */
function assFontSize(fontSizePx: number, font: CaptionFontMetrics): string {
  return (fontSizePx * font.lineHeightEm).toFixed(1);
}

/**
 * The ASS `MarginV` that puts the last baseline where the canvas puts it.
 *
 * Both renderers anchor the caption block to the bottom of the frame, but
 * they measure to different places: the canvas drops `descenderPx` below
 * the baseline by convention, while libass drops the font's real
 * descender. The difference is a few pixels of drift between the preview
 * and the burned-in result, so it is reconciled here rather than left to
 * cancel out by luck.
 */
function assMarginBottom(
  metrics: { marginBottomPx: number; fontSizePx: number; descenderPx: number },
  font: CaptionFontMetrics,
): number {
  const libassDescent = font.descentEm * metrics.fontSizePx;
  return metrics.marginBottomPx + metrics.descenderPx - libassDescent;
}

/**
 * Drawing-command scale exponent. `\p4` divides every coordinate by
 * 2^(4-1) = 8, which buys an eighth of a pixel of precision. Integers
 * alone would round the box up to half a pixel away from where the canvas
 * puts it — small, but it is exactly the kind of drift this module exists
 * to not have.
 */
const DRAW_SCALE_EXPONENT = 4;
const DRAW_SCALE = 1 << (DRAW_SCALE_EXPONENT - 1);

/**
 * Circle-to-bezier constant. A quarter arc of radius r is approximated by
 * a cubic whose control points sit 0.5523r along the tangents; this is the
 * standard value, accurate to well under a tenth of a pixel at any radius
 * a caption box will use.
 */
const KAPPA = 0.5522847498;

/**
 * The rounded rectangle behind one cue, as an ASS drawing.
 *
 * `\an7` plus `\pos` puts the drawing's own origin at the box's top-left
 * corner, so the path below can be written in plain box-local coordinates
 * starting at (0, 0).
 */
function boxDrawing(
  canvas: { width: number; height: number },
  lines: string[],
  font: CaptionFontMetrics,
  fontSizePx: number,
): string {
  const widest = lines.reduce(
    (max, line) => Math.max(max, font.lineWidthPx(line, fontSizePx)),
    0,
  );
  const box = captionBoxRect(canvas, lines.length, widest);
  const path = roundedRectPath(box.width, box.height, box.radiusPx);
  return (
    `{\\an7\\pos(${round(box.x)},${round(box.y)})\\p${DRAW_SCALE_EXPONENT}}` +
    `${path}{\\p0}`
  );
}

/** Clockwise from the top-left corner's end, in drawing units. */
function roundedRectPath(width: number, height: number, radius: number): string {
  const w = width;
  const h = height;
  const r = radius;
  const k = radius * KAPPA;

  return [
    `m ${d(r)} ${d(0)}`,
    `l ${d(w - r)} ${d(0)}`,
    `b ${d(w - r + k)} ${d(0)} ${d(w)} ${d(r - k)} ${d(w)} ${d(r)}`,
    `l ${d(w)} ${d(h - r)}`,
    `b ${d(w)} ${d(h - r + k)} ${d(w - r + k)} ${d(h)} ${d(w - r)} ${d(h)}`,
    `l ${d(r)} ${d(h)}`,
    `b ${d(r - k)} ${d(h)} ${d(0)} ${d(h - r + k)} ${d(0)} ${d(h - r)}`,
    `l ${d(0)} ${d(r)}`,
    `b ${d(0)} ${d(r - k)} ${d(r - k)} ${d(0)} ${d(r)} ${d(0)}`,
  ].join(' ');
}

/** A canvas-pixel length as a `\p4` drawing coordinate. */
const d = (px: number): number => Math.round(px * DRAW_SCALE);

/** Positions are plain pixels; a whole pixel is precise enough for them. */
const round = (px: number): number => Math.round(px);

/** `H:MM:SS.cc` — ASS resolves to centiseconds, not milliseconds. */
function assTime(ms: number): string {
  const cs = Math.max(0, Math.round(ms / 10));
  const h = Math.floor(cs / 360_000);
  const m = Math.floor((cs % 360_000) / 6000);
  const s = Math.floor((cs % 6000) / 100);
  return `${h}:${pad(m)}:${pad(s)}.${pad(cs % 100)}`;
}

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * `#RRGGBB` → `&HAABBGGRR`, which is the byte order ASS actually uses.
 *
 * The alpha byte runs the other way from every other colour format in the
 * app: 00 is opaque and FF is invisible. Passing an opacity rather than an
 * alpha keeps that inversion in one place.
 */
function assColour(hex: string, opacity = 1): string {
  const rgb = hex.replace('#', '');
  const r = rgb.slice(0, 2);
  const g = rgb.slice(2, 4);
  const b = rgb.slice(4, 6);
  const clamped = Math.min(1, Math.max(0, opacity));
  const alpha = Math.round((1 - clamped) * 255)
    .toString(16)
    .padStart(2, '0');
  return `&H${alpha}${b}${g}${r}`.toUpperCase();
}

/**
 * Keep transcribed speech from being read as markup. Braces open an
 * override block in ASS and a backslash starts an escape, so a caption
 * containing either would render as something other than the words.
 *
 * Exported because the preview canvas has to apply it too. The canvas has
 * no markup to be confused by and would happily draw a brace — which is
 * exactly the problem: the preview would then show a character the export
 * does not. Both renderers draw the same substituted text.
 */
export function sanitizeCaptionLine(line: string): string {
  return line
    .replace(/\\/g, '/')
    .replace(/\{/g, '(')
    .replace(/\}/g, ')')
    .replace(/[\r\n]+/g, ' ');
}
