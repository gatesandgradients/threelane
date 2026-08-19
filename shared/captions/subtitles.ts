import { CAPTION_STYLE, captionMetrics } from './style';
import type { Cue } from './types';

/**
 * Cue list → Advanced SubStation Alpha text, for ffmpeg's `subtitles`
 * filter to burn in.
 *
 * ASS rather than SRT because the style has to travel with the file:
 * font, size, outline width, and margin are all decided here, from the
 * same constants the preview canvas reads. SRT would leave every one of
 * them to the renderer's defaults.
 *
 * This is string output that sits inside the tested seam on purpose. A
 * malformed style directive does not fail an export — it silently produces
 * unstyled captions burned into pixels the user waited minutes for.
 */
export function toSubtitleFile(
  cues: Cue[],
  canvas: { width: number; height: number },
): string {
  const metrics = captionMetrics(canvas.height);
  const events = [...cues]
    .sort((a, b) => a.startMs - b.startMs)
    .filter((cue) => cue.endMs > cue.startMs && cue.lines.length > 0)
    .map(
      (cue) =>
        // Layer, Start, End, Style, Name, MarginL, MarginR, MarginV,
        // Effect, Text. Zero margins mean "inherit the style's".
        `Dialogue: 0,${assTime(cue.startMs)},${assTime(cue.endMs)},Caption,,0,0,0,,` +
        cue.lines.map(sanitizeCaptionLine).join('\\N'),
    );

  return [
    '[Script Info]',
    'ScriptType: v4.00+',
    // PlayRes matches the output frame exactly, so every size below is in
    // output pixels and libass has nothing to rescale.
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
      metrics.fontSizePx.toFixed(1),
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
      '1', // BorderStyle: outline + shadow (not an opaque box)
      metrics.outlinePx.toFixed(1),
      metrics.shadowPx.toFixed(1),
      '2', // Alignment: bottom centre
      '0', // MarginL
      '0', // MarginR
      String(Math.round(metrics.marginBottomPx)),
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

/** `H:MM:SS.cc` — ASS resolves to centiseconds, not milliseconds. */
function assTime(ms: number): string {
  const cs = Math.max(0, Math.round(ms / 10));
  const h = Math.floor(cs / 360_000);
  const m = Math.floor((cs % 360_000) / 6000);
  const s = Math.floor((cs % 6000) / 100);
  return `${h}:${pad(m)}:${pad(s)}.${pad(cs % 100)}`;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** `#RRGGBB` → `&HAABBGGRR`, which is the byte order ASS actually uses. */
function assColour(hex: string): string {
  const rgb = hex.replace('#', '');
  const r = rgb.slice(0, 2);
  const g = rgb.slice(2, 4);
  const b = rgb.slice(4, 6);
  return `&H00${b}${g}${r}`.toUpperCase();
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
