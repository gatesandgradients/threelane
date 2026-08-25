import { chunkWordCues, layout } from './chunk';
import { CUE_TIMING } from './style';
import type {
  CaptionScene,
  CaptionTrackPlacement,
  Cue,
  CutRange,
  SceneCues,
  TranscriptWord,
  WordCue,
} from './types';

/**
 * The composed public surface of the captions module — a word-level
 * transcript plus the project's scene and cut structure in, per-scene cue
 * lists in scene-local milliseconds out.
 *
 * Everything downstream is a renderer. The preview asks `sceneLocalMs`
 * which cue is on screen; the exporter asks `splitCuesBySubScene` for the
 * cues each sub-scene file carries. Neither recomputes any of this, which
 * is what stops them from drifting apart.
 */

export interface ResolveCaptionsInput {
  scenes: CaptionScene[];
  /** Word-level transcripts keyed by track id, in track-local ms. */
  transcripts: Record<string, TranscriptWord[]>;
  /** Where each track sits on the project timeline, keyed by track id. */
  trackPlacement: Record<string, CaptionTrackPlacement>;
}

export function resolveSceneCues(input: ResolveCaptionsInput): SceneCues[] {
  // Chunk each track once, not once per scene — several scenes usually
  // share one microphone, and re-chunking per scene could hand them
  // different cue boundaries for the same words.
  const chunked = new Map<string, WordCue[]>();
  const cuesForTrack = (trackId: string): WordCue[] => {
    const cached = chunked.get(trackId);
    if (cached) return cached;
    const offsetMs = input.trackPlacement[trackId]?.offsetMs ?? 0;
    const built = chunkWordCues(input.transcripts[trackId] ?? []).map((cue) =>
      shiftCue(cue, offsetMs),
    );
    chunked.set(trackId, built);
    return built;
  };

  return input.scenes.map((scene) => ({
    sceneId: scene.id,
    cues: scene.audioSource
      ? placeInScene(scene, cuesForTrack(scene.audioSource))
      : [],
  }));
}

/**
 * The scene's time ranges that survive its cuts, in output time. Cuts are
 * clamped to the scene, sorted, and merged first, so callers may pass them
 * in any order and overlapping. Mirrors how the exporter expands a scene
 * into sub-scene files, which is what keeps cue offsets and video offsets
 * agreeing.
 */
export function survivingRanges(scene: CaptionScene): CutRange[] {
  const cuts = (scene.cuts ?? [])
    .map((c) => ({
      start: Math.max(scene.start, Math.min(scene.end, c.start)),
      end: Math.max(scene.start, Math.min(scene.end, c.end)),
    }))
    .filter((c) => c.end > c.start)
    .sort((a, b) => a.start - b.start);

  const ranges: CutRange[] = [];
  let cursor = scene.start;
  for (const cut of cuts) {
    if (cut.start > cursor) ranges.push({ start: cursor, end: cut.start });
    cursor = Math.max(cursor, cut.end);
  }
  if (cursor < scene.end) ranges.push({ start: cursor, end: scene.end });
  return ranges;
}

/**
 * Output time → the scene's own clock, with cut time removed. Returns null
 * for a moment that was cut away or that lies outside the scene. The
 * preview uses this to ask which cue is on screen at the playhead.
 */
export function sceneLocalMs(scene: CaptionScene, outputMs: number): number | null {
  let consumed = 0;
  for (const range of survivingRanges(scene)) {
    if (outputMs >= range.start && outputMs < range.end) {
      return consumed + (outputMs - range.start);
    }
    consumed += range.end - range.start;
  }
  return null;
}

/**
 * Scene-local cues → one cue list per surviving sub-scene, each rebased so
 * its first frame is zero.
 *
 * The exporter renders one file per surviving range and concatenates them
 * with a stream copy, so each file needs cues on its own clock. Cues never
 * straddle a sub-scene boundary — `placeInScene` builds them inside one
 * range — but the clipping here is kept so a hand-built cue list can't
 * silently smear across the seam.
 */
export function splitCuesBySubScene(scene: CaptionScene, cues: Cue[]): Cue[][] {
  let consumed = 0;
  return survivingRanges(scene).map((range) => {
    const from = consumed;
    const to = consumed + (range.end - range.start);
    consumed = to;
    return cues
      .filter((cue) => cue.endMs > from && cue.startMs < to)
      .map((cue) => ({
        startMs: Math.max(cue.startMs, from) - from,
        endMs: Math.min(cue.endMs, to) - from,
        lines: cue.lines,
      }));
  });
}

/**
 * Clip a track's cues to one scene, split them around that scene's cuts,
 * and rebase what survives onto the scene's own clock.
 *
 * A cue is not an atom here. Where a cut runs through the middle of one,
 * each surviving side keeps the words actually spoken during it and is
 * re-laid-out from those words — otherwise a caption would name a
 * sentence the footage no longer contains.
 */
function placeInScene(scene: CaptionScene, cues: WordCue[]): Cue[] {
  const ranges = survivingRanges(scene);
  const localStarts: number[] = [];
  let consumed = 0;
  for (const range of ranges) {
    localStarts.push(consumed);
    consumed += range.end - range.start;
  }

  const out: Cue[] = [];
  for (const cue of cues) {
    // The windows this cue is still visible through.
    const windows = ranges
      .map((range, i) => ({
        index: i,
        startMs: Math.max(cue.startMs, range.start),
        endMs: Math.min(cue.endMs, range.end),
      }))
      .filter((w) => {
        if (w.endMs <= w.startMs) return false;
        // The sub-200 ms rule is about cuts, not about scenes. A cue
        // shortened by a cut and left too brief to read is a flash and
        // gets dropped; the same cue merely running up to a scene
        // boundary is still playing on the other side of it, and dropping
        // that would lose words from footage nobody removed.
        if (!shortenedByCut(scene, ranges[w.index], cue)) return true;
        return w.endMs - w.startMs >= CUE_TIMING.minFragmentMs;
      });
    if (windows.length === 0) continue;

    // Each word goes to exactly one window — the one it is most audible
    // in. A word with no surviving overlap was cut away with its audio.
    const kept = windows.map((w) => ({ window: w, words: [] as TranscriptWord[] }));
    for (const word of cue.words) {
      let best = -1;
      let bestOverlap = 0;
      for (let i = 0; i < windows.length; i++) {
        const overlap =
          Math.min(word.endMs, windows[i].endMs) -
          Math.max(word.startMs, windows[i].startMs);
        if (overlap > bestOverlap) {
          best = i;
          bestOverlap = overlap;
        }
      }
      if (best >= 0) kept[best].words.push(word);
    }

    for (const part of kept) {
      if (part.words.length === 0) continue;
      const range = ranges[part.window.index];
      const base = localStarts[part.window.index] - range.start;
      out.push({
        startMs: part.window.startMs + base,
        endMs: part.window.endMs + base,
        // Non-null: these are a subset of words that already laid out
        // together, and fewer words never fail to fit.
        lines: layout(part.words.map((w) => w.text))!,
      });
    }
  }
  return out.sort((a, b) => a.startMs - b.startMs);
}

/**
 * Whether a cut — rather than the scene's own extent — is what clipped
 * this cue inside this range. A range edge strictly inside the scene is a
 * cut edge; a range edge at the scene's own start or end is not.
 */
function shortenedByCut(
  scene: CaptionScene,
  range: CutRange,
  cue: Cue,
): boolean {
  const clippedAtStart = cue.startMs < range.start && range.start > scene.start;
  const clippedAtEnd = cue.endMs > range.end && range.end < scene.end;
  return clippedAtStart || clippedAtEnd;
}

function shiftCue(cue: WordCue, offsetMs: number): WordCue {
  if (offsetMs === 0) return cue;
  return {
    startMs: cue.startMs + offsetMs,
    endMs: cue.endMs + offsetMs,
    lines: cue.lines,
    words: cue.words.map((w) => ({
      ...w,
      startMs: w.startMs + offsetMs,
      endMs: w.endMs + offsetMs,
    })),
  };
}
