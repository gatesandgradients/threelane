import { describe, expect, it } from 'vitest';
import { applyCueEdits, cueTexts } from './edits';
import { chunkWords } from './chunk';
import type { TranscriptWord } from './types';

function speak(texts: string[], from = 0, stepMs = 250): TranscriptWord[] {
  return texts.map((text, i) => ({
    text,
    startMs: from + i * stepMs,
    endMs: from + i * stepMs + stepMs - 50,
  }));
}

describe('cueTexts', () => {
  it('reads back the cue text a user would be shown and correct', () => {
    const words = speak(['alpha', 'bravo', 'charlie', 'delta']);
    expect(cueTexts(words)).toEqual(['alpha bravo charlie delta']);
  });

  it('prefers the user’s correction over what was heard', () => {
    const words = speak(['alpha', 'bravo', 'charlie', 'delta']);
    expect(cueTexts(words, { '0': 'Alpha Bravo Charlie Delta' })).toEqual([
      'Alpha Bravo Charlie Delta',
    ]);
  });
});

describe('applyCueEdits', () => {
  const words = speak(['their', 'a', 'product', 'name', 'here']);

  it('returns the transcript untouched when nothing was corrected', () => {
    expect(applyCueEdits(words, {})).toEqual(words);
  });

  it('renders a correction into the cues the user will see', () => {
    const edited = applyCueEdits(words, { '0': 'Threelane is the name' });
    expect(chunkWords(edited)[0].lines.join(' ')).toBe('Threelane is the name');
  });

  it('keeps a same-length correction on the original word timings', () => {
    const edited = applyCueEdits(words, { '0': 'there a Product name here' });
    expect(edited.map((w) => [w.startMs, w.endMs])).toEqual(
      words.map((w) => [w.startMs, w.endMs]),
    );
  });

  it('spreads a correction of a different length over the same span', () => {
    const edited = applyCueEdits(words, { '0': 'two words' });
    expect(edited).toHaveLength(2);
    expect(edited[0].startMs).toBe(words[0].startMs);
    expect(edited[edited.length - 1].endMs).toBe(words[words.length - 1].endMs);
  });

  it('drops a cue the user emptied', () => {
    const twoCues = speak(['one', 'two', 'six', 'ten', 'two', 'six', 'ten', 'one']);
    const firstCueLength = cueTexts(twoCues)[0].split(' ').length;
    const edited = applyCueEdits(twoCues, { '0': '   ' });
    expect(edited).toEqual(twoCues.slice(firstCueLength));
  });

  it('ignores a correction pointing at a cue that no longer exists', () => {
    expect(applyCueEdits(words, { '9': 'nowhere' })).toEqual(words);
  });

  it('leaves uncorrected cues exactly as transcribed', () => {
    const twoCues = speak(['one', 'two', 'six', 'ten', 'two', 'six', 'ten', 'one']);
    const firstCueLength = cueTexts(twoCues)[0].split(' ').length;
    const edited = applyCueEdits(twoCues, { '1': 'fixed up' });
    expect(edited.slice(0, firstCueLength)).toEqual(
      twoCues.slice(0, firstCueLength),
    );
    expect(edited.slice(firstCueLength).map((w) => w.text)).toEqual([
      'fixed',
      'up',
    ]);
  });

  it('keeps the sidebar’s cue list stable however the correction regroups', () => {
    // The list the user reads and edits is chunked from the raw transcript,
    // so an edit that changes the word count cannot renumber the rows out
    // from under them mid-correction.
    const twoCues = speak(['one', 'two', 'six', 'ten', 'two', 'six', 'ten', 'one']);
    const before = cueTexts(twoCues);
    const after = cueTexts(twoCues, { '1': 'fixed up' });
    expect(after).toHaveLength(before.length);
    expect(after[0]).toBe(before[0]);
    expect(after[1]).toBe('fixed up');
  });
});
