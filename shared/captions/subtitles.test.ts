import { describe, expect, it } from 'vitest';
import { toSubtitleFile } from './subtitles';
import { CAPTION_STYLE, captionMetrics } from './style';
import type { Cue } from './types';

const CANVAS = { width: 1080, height: 1920 };

function styleLine(text: string): string[] {
  const line = text
    .split('\n')
    .find((l) => l.startsWith('Style: '))!;
  return line.slice('Style: '.length).split(',').map((f) => f.trim());
}

function dialogueLines(text: string): string[] {
  return text.split('\n').filter((l) => l.startsWith('Dialogue: '));
}

describe('toSubtitleFile', () => {
  const cue = (startMs: number, endMs: number, lines: string[]): Cue => ({
    startMs,
    endMs,
    lines,
  });

  it('names the bundled font explicitly rather than a system family', () => {
    const out = toSubtitleFile([], CANVAS);
    expect(styleLine(out)[1]).toBe(CAPTION_STYLE.fontFamily);
    expect(out).not.toMatch(/Arial|Helvetica|sans-serif/i);
  });

  it('carries the shared style constants at the canvas’s scale', () => {
    const out = toSubtitleFile([], CANVAS);
    const metrics = captionMetrics(CANVAS.height);
    const fields = styleLine(out);

    // Fontsize, Outline, Shadow and MarginV, by position in the ASS
    // V4+ style format.
    expect(Number(fields[2])).toBeCloseTo(metrics.fontSizePx, 1);
    expect(Number(fields[16])).toBeCloseTo(metrics.outlinePx, 1);
    expect(Number(fields[17])).toBe(0);
    expect(Number(fields[21])).toBeCloseTo(metrics.marginBottomPx, 0);
    // White fill, black outline — legible over bright and dark alike.
    expect(fields[3]).toBe('&H00FFFFFF');
    expect(fields[5]).toBe('&H00000000');
    // Alignment 2 = bottom centre.
    expect(fields[18]).toBe('2');
  });

  it('declares the canvas it was laid out for, so sizes are not rescaled', () => {
    const out = toSubtitleFile([], CANVAS);
    expect(out).toContain('PlayResX: 1080');
    expect(out).toContain('PlayResY: 1920');
    expect(out).toContain('ScaledBorderAndShadow: yes');
  });

  it('disables automatic wrapping so only the chunker decides line breaks', () => {
    expect(toSubtitleFile([], CANVAS)).toContain('WrapStyle: 2');
  });

  it('writes the chunker’s line breaks as explicit breaks', () => {
    const out = toSubtitleFile([cue(0, 1000, ['alpha bravo', 'charlie delta'])], CANVAS);
    const [line] = dialogueLines(out);
    expect(line.endsWith('alpha bravo\\Ncharlie delta')).toBe(true);
    // One dialogue event, on one physical line.
    expect(dialogueLines(out)).toHaveLength(1);
  });

  it('writes cue times as centiseconds, start before end, in order', () => {
    const out = toSubtitleFile(
      [cue(0, 1500, ['first']), cue(1500, 63_090, ['second'])],
      CANVAS,
    );
    const lines = dialogueLines(out);
    expect(lines[0]).toContain('0:00:00.00,0:00:01.50');
    expect(lines[1]).toContain('0:00:01.50,0:01:03.09');
  });

  it('declares exactly as many event fields as each cue writes', () => {
    // A short Format line does not fail — it shifts every field after the
    // missing one and quietly prepends a separator to the caption text.
    const out = toSubtitleFile(
      [cue(0, 1000, ['alpha bravo']), cue(1000, 2000, ['charlie'])],
      CANVAS,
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
    const first = dialogueLines(out)[0];
    const text = first
      .slice('Dialogue: '.length)
      .split(',')
      .slice(declared - 1)
      .join(',');
    expect(text).toBe('alpha bravo');
  });

  it('emits a header but no events for an empty cue list', () => {
    const out = toSubtitleFile([], CANVAS);
    expect(out).toContain('[Events]');
    expect(dialogueLines(out)).toHaveLength(0);
  });

  it('neutralises characters that would be read as style overrides', () => {
    const out = toSubtitleFile([cue(0, 500, ['{\\b1}bold?', 'a\\b'])], CANVAS);
    const [line] = dialogueLines(out);
    expect(line).not.toContain('{');
    expect(line).not.toContain('}');
    // The only backslash left is the one introducing our line break.
    expect(line.match(/\\/g)).toEqual(['\\']);
  });
});
