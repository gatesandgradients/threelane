import { describe, expect, it } from 'vitest';
import { resolveSceneCues, sceneLocalMs, splitCuesBySubScene } from './timeline';
import { CUE_TIMING } from './style';
import type { CaptionScene, CutRange, TranscriptWord } from './types';

/**
 * Tests for the one seam this feature is tested at: a word-level transcript
 * plus the project's scene and cut structure in, per-scene cue lists in
 * scene-local milliseconds out.
 *
 * These assert only on the cues that come out. How the chunker, the
 * splitter, and the rebaser divide the work between them is free to change.
 */

const TRACK = 'laptop-mic';

/** Words spoken back to back, `stepMs` apart, from track-local `from`. */
function speak(texts: string[], from = 0, stepMs = 250): TranscriptWord[] {
  return texts.map((text, i) => ({
    text,
    startMs: from + i * stepMs,
    endMs: from + i * stepMs + stepMs - 50,
  }));
}

function scene(
  id: string,
  start: number,
  end: number,
  cuts: CutRange[] = [],
  audioSource: string | null = TRACK,
): CaptionScene {
  return { id, start, end, audioSource, cuts };
}

function resolve(
  scenes: CaptionScene[],
  words: TranscriptWord[],
  offsetMs = 0,
) {
  return resolveSceneCues({
    scenes,
    transcripts: { [TRACK]: words },
    trackPlacement: { [TRACK]: { offsetMs } },
  });
}

describe('resolveSceneCues', () => {
  it('returns an entry per scene, even when there is nothing to say', () => {
    const out = resolve([scene('a', 0, 5000), scene('b', 5000, 9000)], []);
    expect(out.map((s) => s.sceneId)).toEqual(['a', 'b']);
    expect(out.every((s) => s.cues.length === 0)).toBe(true);
  });

  it('emits no cues for a scene with no audio source', () => {
    const out = resolve([scene('a', 0, 5000, [], null)], speak(['one', 'two']));
    expect(out[0].cues).toEqual([]);
  });

  it('passes a project with no cuts straight through', () => {
    const out = resolve([scene('a', 0, 10_000)], speak(['alpha', 'bravo']));
    expect(out[0].cues).toHaveLength(1);
    expect(out[0].cues[0]).toMatchObject({
      startMs: 0,
      lines: ['alpha bravo'],
    });
  });

  it('places track-relative words at the output time the track sits at', () => {
    const out = resolve([scene('a', 0, 10_000)], speak(['alpha', 'bravo']), 2000);
    expect(out[0].cues[0].startMs).toBe(2000);
  });

  it('leaves a cue that falls entirely outside a cut alone', () => {
    const withoutCut = resolve([scene('a', 0, 10_000)], speak(['alpha', 'bravo']));
    const withCut = resolve(
      [scene('a', 0, 10_000, [{ start: 5000, end: 6000 }])],
      speak(['alpha', 'bravo']),
    );
    expect(withCut[0].cues).toEqual(withoutCut[0].cues);
  });

  it('removes a cue that falls entirely inside a cut', () => {
    const out = resolve(
      [scene('a', 0, 10_000, [{ start: 2500, end: 4000 }])],
      speak(['alpha', 'bravo'], 3000),
    );
    expect(out[0].cues).toEqual([]);
  });

  it('splits a cue straddling a cut, each part keeping its own words', () => {
    // One cue, 0–1200 ms, five words. The cut lands between word 2 and
    // word 4, swallowing word 3 entirely.
    const words = speak(['one', 'two', 'six', 'ten', 'two']);
    const out = resolve([scene('a', 0, 10_000, [{ start: 460, end: 740 }])], words);

    expect(out[0].cues).toEqual([
      { startMs: 0, endMs: 460, lines: ['one two'] },
      // The 280 ms cut is gone from the scene's clock, so the surviving
      // tail starts exactly where the first part ended.
      { startMs: 460, endMs: 920, lines: ['ten two'] },
    ]);
  });

  it('discards a fragment left under the drop threshold', () => {
    const words = speak(['one', 'two', 'six', 'ten', 'two']);
    // Leaves a 150 ms head fragment (dropped) and a 200 ms tail (kept).
    const out = resolve([scene('a', 0, 10_000, [{ start: 150, end: 1000 }])], words);
    expect(out[0].cues).toHaveLength(1);
    expect(out[0].cues[0].lines).toEqual(['two']);
    expect(out[0].cues[0].endMs - out[0].cues[0].startMs).toBe(
      CUE_TIMING.minFragmentMs,
    );
  });

  it('keeps a short tail at a scene boundary — only cuts drop fragments', () => {
    // The 200 ms rule exists so a cut can't leave a caption flashing. A
    // scene boundary is not a cut: the footage keeps playing on the other
    // side, so the words spoken over it must not disappear.
    const words = speak(['alpha', 'bravo', 'charlie']);
    // The cue runs 0–700; scene a ends 100 ms in.
    const out = resolve([scene('a', 0, 100), scene('b', 100, 5000)], words);
    expect(out[0].cues).toHaveLength(1);
    expect(out[0].cues[0]).toMatchObject({ startMs: 0, endMs: 100 });
    expect(out[0].cues[0].lines).toEqual(['alpha']);
  });

  it('handles several cuts inside one scene', () => {
    const words = speak(['one', 'two', 'six', 'ten', 'two']);
    const out = resolve(
      [
        scene('a', 0, 10_000, [
          { start: 210, end: 240 },
          { start: 460, end: 740 },
          { start: 960, end: 990 },
        ]),
      ],
      words,
    );
    // Every surviving part is contiguous on the scene's own clock — no
    // silent drift accumulating across the three cuts.
    const cues = out[0].cues;
    expect(cues.length).toBeGreaterThan(1);
    for (let i = 1; i < cues.length; i++) {
      expect(cues[i].startMs).toBeGreaterThanOrEqual(cues[i - 1].endMs);
    }
    expect(cues.flatMap((c) => c.lines.join(' ').split(' '))).toEqual([
      'one',
      'two',
      'ten',
      'two',
    ]);
  });

  it('handles a cut landing exactly on a scene boundary', () => {
    const words = speak(['alpha', 'bravo', 'charlie']);
    // The cut opens at the scene's first millisecond.
    const out = resolve([scene('a', 0, 10_000, [{ start: 0, end: 500 }])], words);
    expect(out[0].cues).toHaveLength(1);
    expect(out[0].cues[0].startMs).toBe(0);
    expect(out[0].cues[0].lines).toEqual(['charlie']);
  });

  it('rebases a cue that spans two scenes into each scene’s own clock', () => {
    const words = speak(['alpha', 'bravo', 'charlie', 'delta', 'echo']);
    const out = resolve([scene('a', 0, 1000), scene('b', 1000, 5000)], words);

    expect(out[0].cues).toEqual([
      { startMs: 0, endMs: 1000, lines: ['alpha bravo', 'charlie delta'] },
    ]);
    // Scene b starts at output 1000, so the tail of the cue lands at 0.
    expect(out[1].cues).toEqual([{ startMs: 0, endMs: 200, lines: ['echo'] }]);
  });

  it('captions each scene from the audio source that scene actually uses', () => {
    const out = resolveSceneCues({
      scenes: [
        { id: 'a', start: 0, end: 4000, audioSource: 'laptop-mic', cuts: [] },
        { id: 'b', start: 4000, end: 8000, audioSource: 'mobile-cam', cuts: [] },
      ],
      transcripts: {
        'laptop-mic': speak(['laptop', 'words']),
        'mobile-cam': speak(['phone', 'words'], 4000),
      },
      trackPlacement: {
        'laptop-mic': { offsetMs: 0 },
        'mobile-cam': { offsetMs: 0 },
      },
    });
    expect(out[0].cues[0].lines).toEqual(['laptop words']);
    expect(out[1].cues[0].lines).toEqual(['phone words']);
  });
});

describe('splitCuesBySubScene', () => {
  it('gives every surviving sub-scene its cues, each rebased to zero', () => {
    const s = scene('a', 0, 10_000, [{ start: 460, end: 740 }]);
    const [resolved] = resolve([s], speak(['one', 'two', 'six', 'ten', 'two']));
    const perSubScene = splitCuesBySubScene(s, resolved.cues);

    expect(perSubScene).toHaveLength(2);
    expect(perSubScene[0]).toEqual([{ startMs: 0, endMs: 460, lines: ['one two'] }]);
    expect(perSubScene[1]).toEqual([{ startMs: 0, endMs: 460, lines: ['ten two'] }]);
  });

  it('returns one list for a scene with no cuts', () => {
    const s = scene('a', 0, 10_000);
    const [resolved] = resolve([s], speak(['alpha', 'bravo']));
    expect(splitCuesBySubScene(s, resolved.cues)).toEqual([resolved.cues]);
  });
});

describe('sceneLocalMs', () => {
  it('compresses output time by the cuts that precede it', () => {
    const s = scene('a', 1000, 10_000, [{ start: 2000, end: 3000 }]);
    expect(sceneLocalMs(s, 1500)).toBe(500);
    expect(sceneLocalMs(s, 3500)).toBe(1500);
  });

  it('reports nothing for a moment that was cut out or lies outside', () => {
    const s = scene('a', 1000, 10_000, [{ start: 2000, end: 3000 }]);
    expect(sceneLocalMs(s, 2500)).toBeNull();
    expect(sceneLocalMs(s, 500)).toBeNull();
  });
});
