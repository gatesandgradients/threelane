import { describe, expect, it } from 'vitest';
import { chunkWords } from './chunk';
import { CUE_TIMING } from './style';
import type { TranscriptWord } from './types';

/** Build a word. Defaults to a 200 ms utterance starting at `startMs`. */
function w(text: string, startMs: number, endMs = startMs + 200): TranscriptWord {
  return { text, startMs, endMs };
}

/** A run of `n` back-to-back words, `stepMs` apart, no gaps worth breaking on. */
function run(text: string, n: number, stepMs = 250, from = 0): TranscriptWord[] {
  return Array.from({ length: n }, (_, i) =>
    w(text, from + i * stepMs, from + i * stepMs + stepMs - 50),
  );
}

const wordsIn = (cue: { lines: string[] }) => cue.lines.join(' ').split(' ').length;

describe('chunkWords', () => {
  it('returns nothing for an empty transcript', () => {
    expect(chunkWords([])).toEqual([]);
  });

  it('emits a single-word transcript as one cue', () => {
    const cues = chunkWords([w('hello', 1000, 1150)]);
    expect(cues).toHaveLength(1);
    expect(cues[0].lines).toEqual(['hello']);
    expect(cues[0].startMs).toBe(1000);
  });

  it('puts at most five words in a cue', () => {
    const cues = chunkWords(run('one', 10));
    expect(cues).toHaveLength(2);
    for (const c of cues) expect(wordsIn(c)).toBeLessThanOrEqual(CUE_TIMING.maxWords);
    expect(cues[0].lines).toEqual(['one one one one one']);
  });

  it('breaks a cue into two balanced lines when one line would overflow', () => {
    const cues = chunkWords([
      w('alpha', 0, 200),
      w('bravo', 250, 450),
      w('charlie', 500, 700),
      w('delta', 750, 950),
    ]);
    expect(cues).toHaveLength(1);
    expect(cues[0].lines).toEqual(['alpha bravo', 'charlie delta']);
  });

  it('never emits a line over the character limit or more than two lines', () => {
    const cues = chunkWords(run('charlie', 8));
    expect(cues).toHaveLength(2);
    for (const c of cues) {
      expect(c.lines.length).toBeLessThanOrEqual(CUE_TIMING.maxLines);
      for (const line of c.lines) {
        expect(line.length).toBeLessThanOrEqual(CUE_TIMING.maxCharsPerLine);
      }
    }
    expect(cues[0].lines).toEqual(['charlie charlie', 'charlie charlie']);
  });

  it('emits a word longer than a whole line rather than dropping it', () => {
    const cues = chunkWords([w('supercalifragilisticexpialidocious', 0, 900)]);
    expect(cues).toHaveLength(1);
    expect(cues[0].lines).toEqual(['supercalifragilisticexpialidocious']);
  });

  it('rebalances rather than leaving a one-word tail', () => {
    const cues = chunkWords(run('one', 6));
    expect(cues).toHaveLength(2);
    expect(wordsIn(cues[0])).toBe(3);
    expect(wordsIn(cues[1])).toBe(3);
  });

  it('extends a too-short cue into the gap that follows it', () => {
    // One word lasting 120 ms, then two seconds of nothing.
    const cues = chunkWords([w('hi', 0, 120)]);
    expect(cues[0].endMs - cues[0].startMs).toBe(CUE_TIMING.minCueMs);
  });

  it('does not extend a short cue past the next cue', () => {
    const cues = chunkWords([
      w('hi', 0, 100),
      // 900 ms of silence ends the first cue; next speech starts at 1000.
      w('there', 1000, 1200),
    ]);
    expect(cues).toHaveLength(2);
    expect(cues[0].endMs).toBeLessThanOrEqual(cues[1].startMs);
    expect(cues[0].endMs - cues[0].startMs).toBe(CUE_TIMING.minCueMs);
  });

  it('caps a cue at the maximum duration', () => {
    // Five words spread over eight seconds with no gap long enough to break.
    const cues = chunkWords([
      w('one', 0, 600),
      w('two', 1200, 1800),
      w('six', 2400, 3000),
      w('ten', 3600, 4200),
      w('two', 4800, 5400),
    ]);
    for (const c of cues) {
      expect(c.endMs - c.startMs).toBeLessThanOrEqual(CUE_TIMING.maxCueMs);
    }
  });

  it('closes a sub-threshold gap by extending the earlier cue', () => {
    // Ten words back to back; the greedy split lands a ~100 ms gap between
    // the two cues, which would flicker if left open.
    const cues = chunkWords(run('one', 10, 250));
    expect(cues).toHaveLength(2);
    expect(cues[0].endMs).toBe(cues[1].startMs);
  });

  it('ends a cue on a speech pause instead of stretching over the silence', () => {
    const cues = chunkWords([
      w('one', 0, 200),
      w('two', 250, 450),
      // 1.2 s of silence — well past the pause threshold.
      w('six', 1650, 1850),
      w('ten', 1900, 2100),
    ]);
    expect(cues).toHaveLength(2);
    expect(cues[0].lines).toEqual(['one two']);
    expect(cues[1].lines).toEqual(['six ten']);
    // The gap must survive: the caption clears while nobody is speaking.
    expect(cues[0].endMs).toBeLessThan(cues[1].startMs);
  });

  it('produces cues in time order that never overlap', () => {
    const cues = chunkWords(run('one', 30, 220));
    expect(cues.length).toBeGreaterThan(1);
    for (let i = 1; i < cues.length; i++) {
      expect(cues[i].startMs).toBeGreaterThanOrEqual(cues[i - 1].endMs);
      expect(cues[i].endMs).toBeGreaterThan(cues[i].startMs);
    }
  });

  it('ignores whitespace the transcriber pads words with', () => {
    const cues = chunkWords([w(' hello', 0, 200), w(' there', 250, 450)]);
    expect(cues[0].lines).toEqual(['hello there']);
  });
});
