/**
 * Advance-width measurement for the bundled caption font.
 *
 * The caption box is a rectangle, and a rectangle needs a text width. The
 * two renderers cannot each measure for themselves: the canvas shapes a
 * run with kerning and ligatures, while the exporter is a string builder
 * in the main process with no shaping engine at all. Left to their own
 * devices the two boxes drift apart by a few pixels per line — the preview
 * lying about the export, in the one dimension the user can see.
 *
 * So neither of them measures. Both call this, which sums the font's own
 * advance widths straight out of `hmtx`: no kerning, no ligatures, no
 * shaping. The bundled face does carry a GPOS `kern` feature, so the
 * result is a hair wider than the run libass and the canvas actually
 * draw — and it is *identically* wider in both. A box that is honest
 * about the export beats a box that hugs the glyphs in one renderer only.
 *
 * Only the tables needed for advance widths are read: `head` for the em
 * size, `hhea`/`hmtx` for the advances, `cmap` to get from a character to
 * a glyph. Nothing here rasterises or shapes.
 */

export interface CaptionFontMetrics {
  /** Width of one already-broken caption line, in pixels, at `fontSizePx`. */
  lineWidthPx(text: string, fontSizePx: number): number;
  /**
   * `(ascender − descender) / unitsPerEm`.
   *
   * The conversion between the two things called "font size". CSS and the
   * canvas size a font by its em; ASS `Fontsize` is the ascent-plus-descent
   * height instead. Writing the canvas's em straight into an ASS style
   * therefore renders the text at `1 / lineHeightEm` of the intended size —
   * around 82% for this face — which is small enough to look like a design
   * choice and wrong enough to break a box sized from the canvas.
   */
  readonly lineHeightEm: number;
  /** `|descender| / unitsPerEm`. libass anchors a bottom-aligned line by
   *  its descender, so placing the baseline needs this. */
  readonly descentEm: number;
}

/** Character → glyph index. Returns 0 (.notdef) for anything unmapped. */
type GlyphLookup = (codePoint: number) => number;

/**
 * Parse a TrueType/OpenType file far enough to measure text with it.
 *
 * Throws on a file that is not a font or is missing a table it needs —
 * callers decide what a failure means. In the exporter it must be fatal:
 * silently falling back to an unmeasured box would burn a wrong-sized
 * rectangle into the delivered video.
 */
export function readCaptionFontMetrics(
  source: ArrayBuffer | Uint8Array,
): CaptionFontMetrics {
  const bytes = source instanceof Uint8Array ? source : new Uint8Array(source);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  const tables = readTableDirectory(view);
  const unitsPerEm = view.getUint16(tableOffset(tables, 'head') + 18);
  if (unitsPerEm === 0) throw new Error('caption font declares a zero em size');

  const hhea = tableOffset(tables, 'hhea');
  const ascender = view.getInt16(hhea + 4);
  const descender = view.getInt16(hhea + 6);

  const hmtx = tableOffset(tables, 'hmtx');
  const hMetricCount = view.getUint16(hhea + 34);
  if (hMetricCount === 0) throw new Error('caption font has no horizontal metrics');
  const glyphOf = readCmap(view, tableOffset(tables, 'cmap'));

  /**
   * `hmtx` stores a full metric per glyph only up to `numberOfHMetrics`;
   * every glyph after that reuses the last advance, which is how
   * monospaced tails are compressed. Clamping is the lookup, not a guard.
   */
  const advanceUnits = (glyph: number): number =>
    view.getUint16(hmtx + Math.min(glyph, hMetricCount - 1) * 4);

  return {
    lineHeightEm: (ascender - descender) / unitsPerEm,
    descentEm: Math.abs(descender) / unitsPerEm,

    lineWidthPx(text: string, fontSizePx: number): number {
      let units = 0;
      // Iterating the string itself rather than by index: astral
      // characters are two code units and one advance.
      for (const char of text) units += advanceUnits(glyphOf(char.codePointAt(0)!));
      return (units / unitsPerEm) * fontSizePx;
    },
  };
}

/** Tag → file offset, for the tables this module reads. */
function readTableDirectory(view: DataView): Map<string, number> {
  if (view.byteLength < 12) throw new Error('caption font file is truncated');
  const tables = new Map<string, number>();
  const count = view.getUint16(4);
  for (let i = 0; i < count; i++) {
    const record = 12 + i * 16;
    if (record + 16 > view.byteLength) break;
    const tag = String.fromCharCode(
      view.getUint8(record),
      view.getUint8(record + 1),
      view.getUint8(record + 2),
      view.getUint8(record + 3),
    );
    tables.set(tag, view.getUint32(record + 8));
  }
  return tables;
}

function tableOffset(tables: Map<string, number>, tag: string): number {
  const offset = tables.get(tag);
  if (offset === undefined) throw new Error(`caption font has no ${tag} table`);
  return offset;
}

/**
 * Pick the most capable character map in the file and return a lookup for
 * it. Format 12 covers all of Unicode and is preferred; format 4 covers
 * the basic plane, which is every caption anyone will actually write, and
 * is the fallback. A file offering neither is not usable here.
 */
function readCmap(view: DataView, cmap: number): GlyphLookup {
  const count = view.getUint16(cmap + 2);
  let best = -1;
  let bestRank = 0;

  for (let i = 0; i < count; i++) {
    const record = cmap + 4 + i * 8;
    const platform = view.getUint16(record);
    const encoding = view.getUint16(record + 2);
    const subtable = cmap + view.getUint32(record + 4);
    if (subtable + 4 > view.byteLength) continue;
    const rank = rankSubtable(platform, encoding, view.getUint16(subtable));
    if (rank > bestRank) {
      bestRank = rank;
      best = subtable;
    }
  }

  if (best < 0) throw new Error('caption font has no usable character map');
  return view.getUint16(best) === 12
    ? segmentedCoverage(view, best)
    : segmentMapping(view, best);
}

/** Higher is better; 0 means unusable. */
function rankSubtable(platform: number, encoding: number, format: number): number {
  if (format === 12) return platform === 3 && encoding === 10 ? 4 : 3;
  if (format === 4) return platform === 3 && encoding === 1 ? 2 : 1;
  return 0;
}

/** cmap format 4 — the segment-mapping table every font ships. */
function segmentMapping(view: DataView, subtable: number): GlyphLookup {
  const segCountX2 = view.getUint16(subtable + 6);
  const segCount = segCountX2 / 2;
  const endCodes = subtable + 14;
  // The reserved pad between the end and start arrays is why this is not
  // simply `endCodes + segCountX2`.
  const startCodes = endCodes + segCountX2 + 2;
  const idDeltas = startCodes + segCountX2;
  const idRangeOffsets = idDeltas + segCountX2;

  return (codePoint) => {
    if (codePoint > 0xffff) return 0;

    // First segment whose end is at or past the character.
    let lo = 0;
    let hi = segCount - 1;
    let segment = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (view.getUint16(endCodes + mid * 2) >= codePoint) {
        segment = mid;
        hi = mid - 1;
      } else {
        lo = mid + 1;
      }
    }
    if (segment < 0) return 0;

    const start = view.getUint16(startCodes + segment * 2);
    if (codePoint < start) return 0;

    const delta = view.getUint16(idDeltas + segment * 2);
    const rangeOffset = view.getUint16(idRangeOffsets + segment * 2);
    if (rangeOffset === 0) return (codePoint + delta) & 0xffff;

    // The offset is measured from the position of the entry itself, not
    // from the start of the table — the one genuinely strange thing about
    // this format.
    const at = idRangeOffsets + segment * 2 + rangeOffset + (codePoint - start) * 2;
    if (at + 2 > view.byteLength) return 0;
    const glyph = view.getUint16(at);
    // A zero here means "unmapped", and must not have the delta applied.
    return glyph === 0 ? 0 : (glyph + delta) & 0xffff;
  };
}

/** cmap format 12 — grouped ranges, full Unicode. */
function segmentedCoverage(view: DataView, subtable: number): GlyphLookup {
  const groupCount = view.getUint32(subtable + 12);
  const groups = subtable + 16;

  return (codePoint) => {
    let lo = 0;
    let hi = groupCount - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const group = groups + mid * 12;
      const start = view.getUint32(group);
      const end = view.getUint32(group + 4);
      if (codePoint < start) hi = mid - 1;
      else if (codePoint > end) lo = mid + 1;
      else return view.getUint32(group + 8) + (codePoint - start);
    }
    return 0;
  };
}
