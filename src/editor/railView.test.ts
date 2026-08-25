import { describe, expect, it } from 'vitest';
import { resolveRailView, transcriptSummary } from './railView';
import type { TrackTranscript } from '@shared/captions';
import type { TranscriptWord } from '@shared/captions';

/** Words paced so every four of them land in one cue. */
function speak(texts: string[], stepMs = 250): TranscriptWord[] {
  return texts.map((text, i) => ({
    text,
    startMs: i * stepMs,
    endMs: i * stepMs + stepMs - 50,
  }));
}

function transcript(words: string[], edits: Record<string, string> = {}): TrackTranscript {
  return { words: speak(words), edits };
}

describe('resolveRailView', () => {
  it('shows the clip’s controls when a zoom clip is selected, even mid-transcript', () => {
    expect(
      resolveRailView({
        transcriptPanelOpen: true,
        zoomClipSelected: true,
        sceneSelected: true,
      }),
    ).toBe('zoom-clip');
  });

  it('shows the transcript instead of the scene settings while the panel is open', () => {
    expect(
      resolveRailView({
        transcriptPanelOpen: true,
        zoomClipSelected: false,
        sceneSelected: true,
      }),
    ).toBe('transcript');
  });

  it('shows the scene settings when nothing else is asking for the rail', () => {
    expect(
      resolveRailView({
        transcriptPanelOpen: false,
        zoomClipSelected: false,
        sceneSelected: true,
      }),
    ).toBe('scene');
  });

  it('asks the user to pick a scene when none is selected', () => {
    expect(
      resolveRailView({
        transcriptPanelOpen: false,
        zoomClipSelected: false,
        sceneSelected: false,
      }),
    ).toBe('empty');
  });

  it('still shows the transcript when no scene is selected', () => {
    expect(
      resolveRailView({
        transcriptPanelOpen: true,
        zoomClipSelected: false,
        sceneSelected: false,
      }),
    ).toBe('transcript');
  });
});

describe('transcriptSummary', () => {
  it('counts the caption lines on every ready track, not just the first', () => {
    const transcripts = {
      'laptop-mic': transcript(['one', 'two', 'six', 'ten', 'two', 'six', 'ten', 'one']),
      'mobile-cam': transcript(['alpha', 'bravo', 'charlie', 'delta']),
    };
    expect(
      transcriptSummary(transcripts, ['laptop-mic', 'mobile-cam']).cueCount,
    ).toBe(3);
  });

  it('counts the corrections made on every track', () => {
    const transcripts = {
      'laptop-mic': transcript(['alpha', 'bravo', 'charlie', 'delta'], {
        '0': 'Alpha Bravo Charlie Delta',
      }),
      'mobile-cam': transcript(['one', 'two', 'six', 'ten', 'two', 'six', 'ten', 'one'], {
        '0': 'won too six ten',
        '1': 'two six ten one',
      }),
    };
    expect(
      transcriptSummary(transcripts, ['laptop-mic', 'mobile-cam']).correctionCount,
    ).toBe(3);
  });

  it('reports no corrections on an untouched transcript, so the caller can say nothing about them', () => {
    const transcripts = { 'laptop-mic': transcript(['alpha', 'bravo', 'charlie']) };
    expect(transcriptSummary(transcripts, ['laptop-mic']).correctionCount).toBe(0);
  });

  it('reports nothing transcribed rather than throwing when no track is ready', () => {
    expect(transcriptSummary({}, [])).toEqual({ cueCount: 0, correctionCount: 0 });
  });

  it('ignores a ready track whose transcript hasn’t landed yet', () => {
    const transcripts = { 'laptop-mic': transcript(['alpha', 'bravo', 'charlie']) };
    expect(transcriptSummary(transcripts, ['laptop-mic', 'mobile-cam'])).toEqual({
      cueCount: 1,
      correctionCount: 0,
    });
  });

  it('leaves out the lines of a track no scene plays any more', () => {
    const transcripts = {
      'laptop-mic': transcript(['alpha', 'bravo', 'charlie']),
      'mobile-cam': transcript(['one', 'two', 'six', 'ten']),
    };
    expect(transcriptSummary(transcripts, ['laptop-mic']).cueCount).toBe(1);
  });

  it('still counts a correction on a track no scene plays, because regenerating loses it', () => {
    // The summary and the discard warning describe the same decision, so
    // they must not report different numbers of corrections.
    const transcripts = {
      'laptop-mic': transcript(['alpha', 'bravo', 'charlie'], { '0': 'Alpha Bravo Charlie' }),
      'mobile-cam': transcript(['one', 'two', 'six', 'ten'], { '0': 'won too six ten' }),
    };
    expect(transcriptSummary(transcripts, ['laptop-mic']).correctionCount).toBe(2);
  });
});
