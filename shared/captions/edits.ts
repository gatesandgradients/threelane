import { chunkWordCues } from './chunk';
import type { TranscriptWord } from './types';

/**
 * The user's corrections, and how they get back into the pipeline.
 *
 * Corrections are stored against cue indices, not against the transcript,
 * so the raw transcript stays exactly what was heard and a regeneration is
 * a clean replacement rather than an unpick. To render, they are folded
 * back into the word stream here — which means everything downstream
 * (cutting, rebasing, the preview, the burn) sees one kind of input and
 * has no idea an edit ever happened.
 *
 * Cue indices are stable because cues are chunked from the raw transcript
 * alone: cutting the timeline changes which cues survive, never how the
 * words were grouped in the first place.
 */

/** The text of each cue as the sidebar shows it, corrections applied. */
export function cueTexts(
  words: TranscriptWord[],
  edits: Record<string, string> = {},
): string[] {
  return chunkWordCues(words).map(
    (cue, i) => edits[String(i)] ?? cue.lines.join(' '),
  );
}

/**
 * Fold corrections into the word stream.
 *
 * A correction with the same number of words as the cue keeps each word's
 * original timing, so a one-word fix stays exactly in sync. Where the word
 * count changed there is no honest mapping left, and the replacement is
 * spread evenly across the span the cue already occupied — cues are three
 * to five words, so the drift stays inside one cue and never leaks into
 * the next.
 *
 * An emptied cue removes its words: a user who clears the text is saying
 * there should be no caption there.
 */
export function applyCueEdits(
  words: TranscriptWord[],
  edits: Record<string, string>,
): TranscriptWord[] {
  if (Object.keys(edits).length === 0) return words;

  const out: TranscriptWord[] = [];
  chunkWordCues(words).forEach((cue, i) => {
    const edit = edits[String(i)];
    if (edit === undefined) {
      out.push(...cue.words);
      return;
    }
    const tokens = edit.trim().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) return;
    if (tokens.length === cue.words.length) {
      cue.words.forEach((word, j) => out.push({ ...word, text: tokens[j] }));
      return;
    }
    const from = cue.words[0].startMs;
    const to = cue.words[cue.words.length - 1].endMs;
    const step = (to - from) / tokens.length;
    tokens.forEach((text, j) => {
      out.push({
        text,
        startMs: Math.round(from + j * step),
        // The last token ends exactly where the cue did, rather than a
        // rounding error short of it.
        endMs: j === tokens.length - 1 ? to : Math.round(from + (j + 1) * step),
      });
    });
  });
  return out;
}
