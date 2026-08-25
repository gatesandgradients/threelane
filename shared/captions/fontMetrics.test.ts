import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { readCaptionFontMetrics } from './fontMetrics';
import { CAPTION_STYLE } from './style';

/**
 * These run against the real bundled face, not a fixture. The point of
 * this module is that the number it returns matches the font the exporter
 * actually hands libass — a synthetic font would test the parser and miss
 * the only thing that matters.
 */
const fontBytes = readFileSync(
  fileURLToPath(new URL(`../../assets/fonts/${CAPTION_STYLE.fontFile}`, import.meta.url)),
);
const metrics = readCaptionFontMetrics(fontBytes);

describe('readCaptionFontMetrics', () => {
  it('measures the empty string as nothing', () => {
    expect(metrics.lineWidthPx('', 100)).toBe(0);
  });

  it('scales linearly with font size', () => {
    const at50 = metrics.lineWidthPx('down here', 50);
    const at100 = metrics.lineWidthPx('down here', 100);
    expect(at100).toBeCloseTo(at50 * 2, 6);
  });

  it('returns a plausible advance for a known glyph', () => {
    // A bold capital M is wide but not absurd: comfortably inside half to
    // one-and-a-half em. A parser that mis-reads unitsPerEm or hmtx lands
    // orders of magnitude outside this.
    const m = metrics.lineWidthPx('M', 100);
    expect(m).toBeGreaterThan(50);
    expect(m).toBeLessThan(150);
  });

  it('counts spaces', () => {
    expect(metrics.lineWidthPx('a a', 100)).toBeGreaterThan(
      metrics.lineWidthPx('aa', 100),
    );
  });

  it('grows monotonically as words are added', () => {
    const widths = ['down', 'down here', 'down here and'].map((t) =>
      metrics.lineWidthPx(t, 86.4),
    );
    expect(widths[1]).toBeGreaterThan(widths[0]);
    expect(widths[2]).toBeGreaterThan(widths[1]);
  });

  it('survives characters the font does not map', () => {
    // .notdef has its own advance; the contract is "does not throw and
    // does not return NaN", not any particular width.
    const width = metrics.lineWidthPx('\u{10FFFF} ', 100);
    expect(Number.isFinite(width)).toBe(true);
    expect(width).toBeGreaterThanOrEqual(0);
  });

  it('rejects bytes that are not a font', () => {
    expect(() => readCaptionFontMetrics(new Uint8Array(8))).toThrow();
  });
});
