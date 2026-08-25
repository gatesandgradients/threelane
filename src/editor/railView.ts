import { cueTexts, type TrackTranscript } from '@shared/captions';

/**
 * What the right rail resolves to, and what the Captions section says
 * about the transcript sitting behind its button.
 *
 * Both are decisions over plain data — a precedence ordering and a pair of
 * counts — pulled out of the Inspector so they can be checked without
 * mounting anything. Nothing here touches React, the DOM, or the platform:
 * that is the whole point of the file, and it is what keeps the test run
 * on plain node with no jsdom.
 */

/** The four things the rail can be showing. Exactly one at a time. */
export type RailView = 'transcript' | 'zoom-clip' | 'scene' | 'empty';

export interface RailSelection {
  /** The transcript panel has been opened and not yet left. */
  transcriptPanelOpen: boolean;
  /** A zoom clip is selected on the timeline. */
  zoomClipSelected: boolean;
  /** A scene is selected, or the playhead is sitting in one. */
  sceneSelected: boolean;
}

/**
 * Clicking a zoom clip on the timeline is an unambiguous instruction to go
 * and look at something else, so it outranks an open transcript panel —
 * otherwise the transcript would trap the user on the timeline. The panel
 * in turn outranks the scene settings, because it is a full takeover the
 * user asked for.
 */
export function resolveRailView(selection: RailSelection): RailView {
  if (selection.zoomClipSelected) return 'zoom-clip';
  if (selection.transcriptPanelOpen) return 'transcript';
  if (selection.sceneSelected) return 'scene';
  return 'empty';
}

/** What the Captions section reports about a transcript it isn't showing. */
export interface TranscriptSummary {
  /** Caption lines the panel would show, across every ready track. */
  cueCount: number;
  /** Corrections the user has made, wherever they made them. */
  correctionCount: number;
}

/**
 * Count what is behind the Edit transcript button.
 *
 * The two counts are scoped differently, on purpose. Cues are counted over
 * the tracks that are ready, because that is what the panel will show:
 * counting a transcript for a track no scene plays any more would promise
 * lines that aren't there. A ready track whose transcript hasn't landed
 * contributes nothing rather than throwing — the two arrive separately.
 *
 * Corrections are counted over every transcript held, because that is what
 * a regeneration would throw away. This number and the one in the discard
 * warning have to be the same number, or the section and the dialog tell
 * the user two different things about the same decision.
 *
 * Corrections are counted, not judged: zero is returned as zero and the
 * caller decides whether a clause saying so is worth showing.
 */
export function transcriptSummary(
  transcripts: Record<string, TrackTranscript>,
  readyTrackIds: readonly string[],
): TranscriptSummary {
  let cueCount = 0;
  for (const trackId of readyTrackIds) {
    const transcript = transcripts[trackId];
    if (!transcript) continue;
    cueCount += cueTexts(transcript.words).length;
  }
  const correctionCount = Object.values(transcripts).reduce(
    (total, transcript) => total + Object.keys(transcript.edits ?? {}).length,
    0,
  );
  return { cueCount, correctionCount };
}
