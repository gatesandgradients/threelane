import type { TranscriptWord } from './types';

/**
 * The contract between the two halves of the app for captions work.
 *
 * These types live here for the same reason the timing logic does: both
 * the main process and the renderer need them, and two declarations of one
 * contract drift. The IPC bridge can only assert that the shapes match, so
 * the shapes had better come from one file.
 */

/** What the captions engine can do right now, on this machine. */
export interface CaptionsStatus {
  /** The transcriber shipped with this build and runs here. */
  engineReady: boolean;
  /** Upstream revision the transcriber was built from. */
  engineVersion: string;
  engineError?: string;
  /** The model is already downloaded, so opting in costs nothing. */
  modelReady: boolean;
}

/** One track's transcript as it is persisted with the project. */
export interface TrackTranscript {
  /** What the transcriber heard. Never edited in place. */
  words: TranscriptWord[];
  /**
   * The user's corrections, keyed by cue index. Kept apart from `words` so
   * a regeneration can drop them without unpicking anything.
   */
  edits: Record<string, string>;
}

/**
 * Progress and results from a transcription run, delivered as they happen.
 * A run takes minutes, so none of this is a return value.
 */
export type CaptionsEvent =
  | { type: 'model-progress'; receivedBytes: number; totalBytes: number }
  | { type: 'model-ready' }
  | { type: 'track-start'; trackId: string }
  /** `progress` is 0..1. */
  | { type: 'track-progress'; trackId: string; progress: number }
  | { type: 'track-done'; trackId: string; words: TranscriptWord[] }
  /** Nobody spoke on this track, so it was never transcribed. */
  | { type: 'track-silent'; trackId: string }
  | { type: 'track-error'; trackId: string; message: string }
  | { type: 'run-done' }
  | { type: 'run-cancelled' }
  | { type: 'run-error'; message: string };
