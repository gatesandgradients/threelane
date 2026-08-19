/**
 * Data shapes for the captions pipeline.
 *
 * Everything here is plain JSON — no Electron, no DOM, no filesystem. Both
 * the renderer (preview canvas) and the main process (exporter) compile this
 * directory, which is the whole point: caption timing is decided in exactly
 * one place so the preview cannot drift from the export.
 */

/**
 * One word as the transcriber reported it, in track-local milliseconds
 * (0 = the first sample of that audio track's file).
 */
export interface TranscriptWord {
  text: string;
  startMs: number;
  endMs: number;
}

/**
 * A display cue: the text shown on screen for one time range, with line
 * breaks already resolved. Renderers draw `lines` verbatim — neither is
 * permitted to wrap, hyphenate, or re-break.
 */
export interface Cue {
  startMs: number;
  endMs: number;
  /** At most `CUE_TIMING.maxLines` entries. Never empty. */
  lines: string[];
}

/**
 * A cue that still remembers which words it was built from. Used internally
 * while cues are being cut and rebased — splitting a cue around a cut means
 * deciding which words survive on each side, which needs word timings.
 * Renderers get the plain `Cue`.
 */
export interface WordCue extends Cue {
  words: TranscriptWord[];
}

/** A cut on the timeline, in project output-time ms. */
export interface CutRange {
  start: number;
  end: number;
}

/**
 * The slice of a scene the captions pipeline needs: where it sits in output
 * time, which audio track it plays, and what has been cut out of it.
 */
export interface CaptionScene {
  id: string;
  /** Output-time ms, same clock as the editor's `Scene.start` / `.end`. */
  start: number;
  end: number;
  /** Track id whose transcript captions this scene. Null = no captions. */
  audioSource: string | null;
  /** Cut ranges living on this scene, in output time. May be unsorted. */
  cuts: CutRange[];
}

/** Where an audio track sits on the project timeline. */
export interface CaptionTrackPlacement {
  /** Output-time ms at which this track's sample 0 plays. */
  offsetMs: number;
}

/** Cues for one scene, rebased into that scene's own clock. */
export interface SceneCues {
  sceneId: string;
  /**
   * Cues in scene-local ms — 0 is the first frame the scene emits, after
   * its cuts have been removed. This is exactly the clock both the preview
   * (per surviving sub-range) and each exported sub-scene file run on.
   */
  cues: Cue[];
}
