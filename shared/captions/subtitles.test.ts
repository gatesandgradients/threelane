import { describe, expect, it } from 'vitest';
import { toSubtitleFile } from './subtitles';
import { CAPTION_BOX, CAPTION_STYLE, captionBoxRect, captionMetrics } from './style';
import type { CaptionFontMetrics } from './fontMetrics';
import type { Cue } from './types';

const CANVAS = { width: 1080, height: 1920 };

/**
 * A stand-in for the real font: every character is exactly half an em.
 * The tests here are about the ASS the writer emits, not about glyph
 * advances — `fontMetrics.test.ts` covers those against the real file.
 */
const FONT: CaptionFontMetrics = {
  lineWidthPx: (text, fontSizePx) => text.length * fontSizePx * 0.5,
  // Deliberately not 1.0: an em and an ascent-plus-descent are different
  // heights, and a stub that made them equal would pass whether or not the
  // writer converts between them.
  lineHeightEm: 1.25,
  descentEm: 0.25,
};

function styleLine(text: string, name: string): string[] {
  const line = text
    .split('\n')
    .find((l) => l.startsWith(`Style: ${name},`))!;
  return line.slice('Style: '.length).split(',').map((f) => f.trim());
}

function dialogueLines(text: string): string[] {
  return text.split('\n').filter((l) => l.startsWith('Dialogue: '));
}

/** Just the caption text events, without the box drawing that precedes each. */
function textLines(text: string): string[] {
  return dialogueLines(text).filter((l) => l.includes(',Caption,'));
}

function boxLines(text: string): string[] {
  return dialogueLines(text).filter((l) => l.includes(',Box,'));
}

describe('toSubtitleFile', () => {
  const cue = (startMs: number, endMs: number, lines: string[]): Cue => ({
    startMs,
    endMs,
    lines,
  });

  it('names the bundled font explicitly rather than a system family', () => {
    const out = toSubtitleFile([], CANVAS, FONT);
    expect(styleLine(out, 'Caption')[1]).toBe(CAPTION_STYLE.fontFamily);
    expect(out).not.toMatch(/Arial|Helvetica|sans-serif/i);
  });

  it('carries the shared style constants at the canvas’s scale', () => {
    const out = toSubtitleFile([], CANVAS, FONT);
    const metrics = captionMetrics(CANVAS.height);
    const fields = styleLine(out, 'Caption');

    // Fontsize, Outline, Shadow and MarginV, by position in the ASS
    // V4+ style format.
    expect(Number(fields[2])).toBeCloseTo(metrics.fontSizePx * FONT.lineHeightEm, 1);
    expect(Number(fields[16])).toBeCloseTo(metrics.outlinePx, 1);
    expect(Number(fields[17])).toBe(0);
    // White fill, fully opaque.
    expect(fields[3]).toBe('&H00FFFFFF');
    // Alignment 2 = bottom centre.
    expect(fields[18]).toBe('2');
  });

  it('converts the em to the ascent-plus-descent height ASS calls Fontsize', () => {
    // The two are different measurements sharing a name. Writing the em
    // through unconverted renders every caption at roughly 82% of the
    // intended size against the bundled face — text that visibly fails to
    // fill the box sized from the same em.
    const metrics = captionMetrics(CANVAS.height);
    const fields = styleLine(toSubtitleFile([], CANVAS, FONT), 'Caption');
    expect(Number(fields[2])).toBeCloseTo(108, 1);
    expect(Number(fields[2])).toBeGreaterThan(metrics.fontSizePx);
  });

  it('offsets MarginV from the canvas descender to the font’s real one', () => {
    // The canvas drops a fixed fifth of an em below the baseline; libass
    // drops the font's actual descender. Left unreconciled the two
    // renderers put the same text on different baselines.
    const metrics = captionMetrics(CANVAS.height);
    const fields = styleLine(toSubtitleFile([], CANVAS, FONT), 'Caption');
    const expected =
      metrics.marginBottomPx +
      metrics.descenderPx -
      FONT.descentEm * metrics.fontSizePx;
    expect(Number(fields[21])).toBe(Math.round(expected));
    expect(Number(fields[21])).not.toBe(Math.round(metrics.marginBottomPx));
  });

  it('draws no glyph outline, so the box alone carries legibility', () => {
    const fields = styleLine(toSubtitleFile([], CANVAS, FONT), 'Caption');
    expect(Number(fields[16])).toBe(0);
    expect(Number(fields[17])).toBe(0);
  });

  it('gives the box style the configured colour and opacity', () => {
    const fields = styleLine(toSubtitleFile([], CANVAS, FONT), 'Box');
    // ASS alpha runs backwards: 25% opaque black is alpha BF, not 40.
    expect(fields[3]).toBe('&HBF000000');
    // Top-left aligned with no margins, so \pos names the corner.
    expect(fields[18]).toBe('7');
    expect(fields.slice(19, 22)).toEqual(['0', '0', '0']);
    // No stroke on the fill — it would fringe the rounded edge.
    expect(Number(fields[16])).toBe(0);
    expect(Number(fields[17])).toBe(0);
  });

  it('declares the canvas it was laid out for, so sizes are not rescaled', () => {
    const out = toSubtitleFile([], CANVAS, FONT);
    expect(out).toContain('PlayResX: 1080');
    expect(out).toContain('PlayResY: 1920');
    expect(out).toContain('ScaledBorderAndShadow: yes');
  });

  it('disables automatic wrapping so only the chunker decides line breaks', () => {
    expect(toSubtitleFile([], CANVAS, FONT)).toContain('WrapStyle: 2');
  });

  it('writes the chunker’s line breaks as explicit breaks', () => {
    const out = toSubtitleFile(
      [cue(0, 1000, ['alpha bravo', 'charlie delta'])],
      CANVAS,
      FONT,
    );
    const [line] = textLines(out);
    expect(line.endsWith('alpha bravo\\Ncharlie delta')).toBe(true);
    // One text event, on one physical line.
    expect(textLines(out)).toHaveLength(1);
  });

  it('puts the box under the text, not over it', () => {
    const out = toSubtitleFile([cue(0, 1000, ['alpha'])], CANVAS, FONT);
    const events = dialogueLines(out);
    expect(events).toHaveLength(2);
    // Box first and on the lower layer — either alone would hide the text.
    expect(events[0]).toContain(',Box,');
    expect(events[0].startsWith('Dialogue: 0,')).toBe(true);
    expect(events[1]).toContain(',Caption,');
    expect(events[1].startsWith('Dialogue: 1,')).toBe(true);
  });

  it('gives the box the same times as the text it sits behind', () => {
    const out = toSubtitleFile([cue(250, 1750, ['alpha'])], CANVAS, FONT);
    const times = (line: string) => line.split(',').slice(1, 3).join(',');
    expect(times(boxLines(out)[0])).toBe(times(textLines(out)[0]));
    expect(times(boxLines(out)[0])).toBe('0:00:00.25,0:00:01.75');
  });

  it('positions the box where the shared geometry puts it', () => {
    const lines = ['alpha bravo'];
    const out = toSubtitleFile([cue(0, 1000, lines)], CANVAS, FONT);
    const { fontSizePx } = captionMetrics(CANVAS.height);
    const expected = captionBoxRect(
      CANVAS,
      lines.length,
      FONT.lineWidthPx(lines[0], fontSizePx),
    );
    expect(boxLines(out)[0]).toContain(
      `\\pos(${Math.round(expected.x)},${Math.round(expected.y)})`,
    );
  });

  it('closes the drawing mode it opens, so the path is never read as text', () => {
    const out = toSubtitleFile([cue(0, 1000, ['alpha'])], CANVAS, FONT);
    const box = boxLines(out)[0];
    expect(box).toContain('\\p4}');
    expect(box.endsWith('{\\p0}')).toBe(true);
    // A closed path: it must return to the point it started from.
    const path = box.slice(box.indexOf('}') + 1, box.lastIndexOf('{'));
    const start = path.match(/^m (-?\d+) (-?\d+)/)!.slice(1, 3).join(' ');
    expect(path.trimEnd().endsWith(start)).toBe(true);
  });

  it('sizes the box to its widest line plus the configured padding', () => {
    const lines = ['a', 'aaaaaaaaaa'];
    const out = toSubtitleFile([cue(0, 1000, lines)], CANVAS, FONT);
    const { fontSizePx } = captionMetrics(CANVAS.height);
    const widest = FONT.lineWidthPx(lines[1], fontSizePx);
    const expected = captionBoxRect(CANVAS, 2, widest);
    expect(expected.width).toBeCloseTo(widest + CAPTION_BOX.paddingXPx * 2, 6);
    // The right edge runs at x = width, in eighth-pixel drawing units,
    // from just below the top corner to just above the bottom one.
    const box = boxLines(out)[0];
    const x = Math.round(expected.width * 8);
    const y = Math.round((expected.height - expected.radiusPx) * 8);
    expect(box).toContain(`l ${x} ${y}`);
  });

  it('grows the box for a second line', () => {
    const one = captionBoxRect(CANVAS, 1, 400);
    const two = captionBoxRect(CANVAS, 2, 400);
    expect(two.height).toBeGreaterThan(one.height);
    // Both are anchored to the same bottom margin, so the taller one
    // starts higher up rather than hanging lower.
    expect(two.y).toBeLessThan(one.y);
    expect(two.y + two.height).toBeCloseTo(one.y + one.height, 6);
  });

  it('writes cue times as centiseconds, start before end, in order', () => {
    const out = toSubtitleFile(
      [cue(0, 1500, ['first']), cue(1500, 63_090, ['second'])],
      CANVAS,
      FONT,
    );
    const lines = textLines(out);
    expect(lines[0]).toContain('0:00:00.00,0:00:01.50');
    expect(lines[1]).toContain('0:00:01.50,0:01:03.09');
  });

  it('declares exactly as many event fields as each cue writes', () => {
    // A short Format line does not fail — it shifts every field after the
    // missing one and quietly prepends a separator to the caption text.
    const out = toSubtitleFile(
      [cue(0, 1000, ['alpha bravo']), cue(1000, 2000, ['charlie'])],
      CANVAS,
      FONT,
    );
    const format = out
      .split('\n')
      .filter((l) => l.startsWith('Format: '))
      .at(-1)!;
    const declared = format.slice('Format: '.length).split(',').length;
    for (const line of dialogueLines(out)) {
      // Text is the last field and may itself contain commas, so compare
      // against a split capped at the declared field count.
      const fields = line.slice('Dialogue: '.length).split(',');
      expect(fields.length).toBeGreaterThanOrEqual(declared);
    }
    expect(format).toContain('MarginV');
    // The text field starts immediately after the declared separators —
    // nothing of the format may bleed into it.
    const first = textLines(out)[0];
    const text = first
      .slice('Dialogue: '.length)
      .split(',')
      .slice(declared - 1)
      .join(',');
    expect(text).toBe('alpha bravo');
  });

  it('emits a header but no events for an empty cue list', () => {
    const out = toSubtitleFile([], CANVAS, FONT);
    expect(out).toContain('[Events]');
    expect(dialogueLines(out)).toHaveLength(0);
  });

  it('neutralises characters that would be read as style overrides', () => {
    const out = toSubtitleFile([cue(0, 500, ['{\\b1}bold?', 'a\\b'])], CANVAS, FONT);
    const [line] = textLines(out);
    expect(line).not.toContain('{');
    expect(line).not.toContain('}');
    // The only backslash left is the one introducing our line break.
    expect(line.match(/\\/g)).toEqual(['\\']);
  });

  it('measures the box against the text it will actually draw', () => {
    // The braces become parentheses before measurement, so a cue with
    // markup in it is not sized against characters nobody will see.
    const raw = '{\\b1}hi';
    const out = toSubtitleFile([cue(0, 500, [raw])], CANVAS, FONT);
    const { fontSizePx } = captionMetrics(CANVAS.height);
    const expected = captionBoxRect(
      CANVAS,
      1,
      FONT.lineWidthPx('(/b1)hi', fontSizePx),
    );
    expect(boxLines(out)[0]).toContain(
      `\\pos(${Math.round(expected.x)},${Math.round(expected.y)})`,
    );
  });
});
