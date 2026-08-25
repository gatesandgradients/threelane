import { CUE_TIMING } from './style';
import type { Cue, TranscriptWord, WordCue } from './types';

/**
 * Word-level timestamps in, display cues out.
 *
 * Short-form captions read a few words at a time, so this is not a
 * transcript formatter — it is a pacing decision. Three rules interact:
 * how many words fit (`maxWords`, `maxCharsPerLine`, `maxLines`), how long
 * a cue may stay up (`minCueMs`, `maxCueMs`), and where speech actually
 * pauses (`pauseBreakMs`).
 *
 * Line breaks are resolved *here*, not by a renderer. The canvas draws the
 * lines it is handed and the subtitle style disables wrapping — that is the
 * mechanism keeping the preview honest about the export.
 */
export function chunkWords(words: TranscriptWord[]): Cue[] {
  return chunkWordCues(words).map(({ startMs, endMs, lines }) => ({
    startMs,
    endMs,
    lines,
  }));
}

/**
 * As `chunkWords`, but each cue keeps the words it was built from. The
 * cut-splitter needs them: deciding what survives on either side of a cut
 * is a per-word question, not a per-cue one.
 */
export function chunkWordCues(words: TranscriptWord[]): WordCue[] {
  const clean = words
    .map((word) => ({ ...word, text: word.text.trim() }))
    .filter((word) => word.text.length > 0);
  if (clean.length === 0) return [];

  const groups = rebalance(group(clean));
  return applyTiming(
    groups.map((g) => ({
      startMs: g[0].startMs,
      endMs: g[g.length - 1].endMs,
      // Non-null: `group` only ever accepted a word into this cue after
      // `layout` returned a result for it, so the same call cannot now
      // fail. A cue is also never empty.
      lines: layout(g.map((word) => word.text))!,
      words: g,
    })),
  );
}

/**
 * Greedy fill: keep adding words to the current cue until one of the hard
 * limits says no. A word that cannot join is never dropped — it opens the
 * next cue instead.
 */
function group(words: TranscriptWord[]): TranscriptWord[][] {
  const groups: TranscriptWord[][] = [];
  let current: TranscriptWord[] = [words[0]];

  for (let i = 1; i < words.length; i++) {
    const word = words[i];
    const previous = current[current.length - 1];
    const pause = word.startMs - previous.endMs;
    const wouldRunTo = word.endMs - current[0].startMs;
    const candidate = [...current, word];

    const fits =
      current.length < CUE_TIMING.maxWords &&
      pause <= CUE_TIMING.pauseBreakMs &&
      wouldRunTo <= CUE_TIMING.maxCueMs &&
      layout(candidate.map((c) => c.text)) !== null;

    if (fits) {
      current = candidate;
    } else {
      groups.push(current);
      current = [word];
    }
  }
  groups.push(current);
  return groups;
}

/**
 * Greedy filling leaves orphans: six words become five plus one, which
 * reads as a stutter. Where a cue came up short and its predecessor has
 * words to spare, walk words backwards across the boundary until both
 * sides clear the soft minimum — but only while the layout and duration
 * limits still hold, and never across a speech pause (the gap is the
 * reason the cue broke there, and it must survive).
 */
function rebalance(groups: TranscriptWord[][]): TranscriptWord[][] {
  const out = groups.map((g) => [...g]);
  for (let i = out.length - 1; i >= 1; i--) {
    const current = out[i];
    const previous = out[i - 1];
    const pause = current[0].startMs - previous[previous.length - 1].endMs;
    if (pause > CUE_TIMING.pauseBreakMs) continue;

    while (current.length < CUE_TIMING.minWords && previous.length > CUE_TIMING.minWords) {
      const moved = previous[previous.length - 1];
      const nextCurrent = [moved, ...current];
      const nextPrevious = previous.slice(0, -1);
      if (
        nextCurrent.length > CUE_TIMING.maxWords ||
        layout(nextCurrent.map((c) => c.text)) === null ||
        layout(nextPrevious.map((c) => c.text)) === null ||
        nextCurrent[nextCurrent.length - 1].endMs - moved.startMs > CUE_TIMING.maxCueMs
      ) {
        break;
      }
      previous.pop();
      current.unshift(moved);
    }
  }
  return out;
}

/**
 * Fit words onto at most `maxLines` lines of at most `maxCharsPerLine`.
 * Returns null when they cannot be made to fit, which is the caller's
 * signal to close the cue.
 *
 * A two-line break is balanced rather than greedy — a full top line above
 * a single trailing word is the classic ugly caption. Ties break toward
 * the later index so the top line is the longer of the two.
 */
export function layout(words: string[]): string[] | null {
  const whole = words.join(' ');
  if (whole.length <= CUE_TIMING.maxCharsPerLine) return [whole];
  // Nothing to break: emit the over-long word rather than losing it.
  if (words.length === 1) return [whole];
  if (CUE_TIMING.maxLines < 2) return null;

  let best: { lines: string[]; diff: number } | null = null;
  for (let split = 1; split < words.length; split++) {
    const first = words.slice(0, split).join(' ');
    const second = words.slice(split).join(' ');
    if (
      first.length > CUE_TIMING.maxCharsPerLine ||
      second.length > CUE_TIMING.maxCharsPerLine
    ) {
      continue;
    }
    const diff = Math.abs(first.length - second.length);
    if (!best || diff <= best.diff) best = { lines: [first, second], diff };
  }
  return best ? best.lines : null;
}

/**
 * Turn raw word spans into on-screen durations. Order matters: cap first so
 * a long-running cue cannot then be extended, then lift short cues off the
 * floor, then close the hairline gaps that would otherwise flicker.
 *
 * Gaps wider than `minGapMs` are left alone on purpose — that is a pause in
 * the speech, and the screen should be clear during it.
 */
function applyTiming(cues: WordCue[]): WordCue[] {
  const out = cues.map((c) => ({ ...c }));
  for (let i = 0; i < out.length; i++) {
    const cue = out[i];
    const next = out[i + 1];
    const ceiling = next ? next.startMs : Number.POSITIVE_INFINITY;
    const hardEnd = cue.startMs + CUE_TIMING.maxCueMs;

    cue.endMs = Math.min(cue.endMs, hardEnd, ceiling);
    if (cue.endMs - cue.startMs < CUE_TIMING.minCueMs) {
      cue.endMs = Math.min(cue.startMs + CUE_TIMING.minCueMs, ceiling, hardEnd);
    }
    if (next && next.startMs - cue.endMs < CUE_TIMING.minGapMs) {
      cue.endMs = Math.min(next.startMs, hardEnd);
    }
  }
  return out.filter((c) => c.endMs > c.startMs);
}
