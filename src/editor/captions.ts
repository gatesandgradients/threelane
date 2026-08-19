import type { TrackKind, TrackTranscript } from '@/platform';
import {
  applyCueEdits,
  resolveSceneCues,
  sceneLocalMs,
  type CaptionScene,
  type Cue,
  type SceneCues,
  type TranscriptWord,
} from '@shared/captions';
import type { EditorProject, Scene } from './types';

/**
 * The editor's adapter onto the shared captions module: project state in,
 * resolved cues out.
 *
 * Everything that decides *when* a caption is on screen lives in `shared/`.
 * This file only translates the editor's own shapes into that module's
 * vocabulary, and it is the single place that does so — the preview and
 * the export request both call `resolveProjectCaptions`, so they cannot
 * end up looking at different cues.
 */

/** Audio tracks at least one scene actually plays. */
export function tracksScenesUse(project: EditorProject): TrackKind[] {
  const used = new Set<TrackKind>();
  for (const scene of project.scenes) {
    if (scene.audioSource) used.add(scene.audioSource);
  }
  // Tracks that were recorded but no scene plays are left out on purpose:
  // transcribing them is minutes of the user's time spent on audio that
  // will never reach the video.
  return [...used];
}

/** One scene, in the vocabulary the shared module speaks. */
export function captionSceneFor(scene: Scene): CaptionScene {
  return {
    id: scene.id,
    start: scene.start,
    end: scene.end,
    audioSource: scene.audioSource,
    cuts: scene.trimClips.map((c) => ({ start: c.start, end: c.end })),
  };
}

function captionScenes(project: EditorProject): CaptionScene[] {
  return project.scenes.map(captionSceneFor);
}

/**
 * The cue on screen at an output-time playhead, or null.
 *
 * Cues are stored on the scene's own post-cut clock, so the playhead has
 * to be compressed onto that clock first — which also answers "is this
 * moment cut away", since `sceneLocalMs` returns nothing for a cut one.
 */
export function cueAt(
  scene: Scene,
  cues: Cue[],
  playheadMs: number,
): Cue | null {
  const localMs = sceneLocalMs(captionSceneFor(scene), playheadMs);
  if (localMs === null) return null;
  return cues.find((c) => localMs >= c.startMs && localMs < c.endMs) ?? null;
}

/**
 * Fold every track's corrections into its word stream, once. Separated
 * from `resolveProjectCaptions` so callers can cache it against the
 * transcripts alone — it is the costlier half, and it does not depend on
 * anything about the timeline.
 */
export function applyTranscriptEdits(
  transcripts: Record<string, TrackTranscript>,
): Record<string, TranscriptWord[]> {
  const out: Record<string, TranscriptWord[]> = {};
  for (const [trackId, transcript] of Object.entries(transcripts)) {
    out[trackId] = applyCueEdits(transcript.words, transcript.edits);
  }
  return out;
}

/**
 * Resolve every scene's cues from the edited transcripts — cuts applied,
 * timings rebased onto each scene's own clock.
 *
 * Returns an empty list when captions are off, which is what makes "off"
 * mean the same thing to the preview and the exporter.
 */
export function resolveProjectCaptions(
  project: EditorProject,
  editedWords: Record<string, TranscriptWord[]>,
): SceneCues[] {
  if (!project.captionsEnabled) return [];

  const trackPlacement: Record<string, { offsetMs: number }> = {};
  for (const track of project.tracks) {
    trackPlacement[track.id] = {
      offsetMs: track.startedAtMs - project.sessionStartMs,
    };
  }

  return resolveSceneCues({
    scenes: captionScenes(project),
    transcripts: editedWords,
    trackPlacement,
  });
}
