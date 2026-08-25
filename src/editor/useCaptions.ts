import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { platform } from '@/platform';
import type { CaptionsStatus, TrackKind, TrackTranscript } from '@/platform';
import { cueTexts } from '@shared/captions';
import { tracksScenesUse } from './captions';
import type { EditorProject } from './types';

/**
 * Everything the Captions section needs, and nothing the rest of the
 * editor has to know about.
 *
 * The two properties this hook exists to hold onto:
 *
 *   - Generation never blocks. The run happens in the main process and
 *     reports back as it goes, so the editor stays usable for the minutes
 *     it takes. Only the export button waits.
 *   - Partial results are kept. Each track lands independently, so one
 *     failing track costs the user that track rather than the whole run.
 */

export type TrackCaptionState =
  | { status: 'idle' }
  | { status: 'queued' }
  | { status: 'running'; progress: number }
  | { status: 'ready' }
  /** Nobody spoke on this track, so it was never transcribed. */
  | { status: 'silent' }
  | { status: 'error'; message: string };

export type ModelState =
  | { status: 'idle' }
  | { status: 'downloading'; receivedBytes: number; totalBytes: number }
  | { status: 'ready' };

export interface CaptionsController {
  engine: CaptionsStatus | null;
  model: ModelState;
  /** Per-track state, keyed by track id. */
  tracks: Record<string, TrackCaptionState>;
  transcripts: Record<string, TrackTranscript>;
  /** A run is in flight — the export button waits on this. */
  busy: boolean;
  runError: string | null;
  /** How many cue corrections a regeneration would discard. */
  editCount: number;
  cancel: () => void;
  /** Re-attempt every track that isn't already transcribed. */
  retry: () => void;
  /** Tracks that could be transcribed but currently aren't. */
  pendingCount: number;
  regenerate: () => void;
  setCueText: (trackId: string, cueIndex: number, text: string) => void;
  /** Cue text per track, as the transcript panel shows it. */
  cueTextsFor: (trackId: string) => string[];
  /** Which of these tracks have a transcript to show, order preserved. */
  readyTracksIn: (order: readonly TrackKind[]) => TrackKind[];
}

export function useCaptions(project: EditorProject | null): CaptionsController {
  const projectId = project?.id ?? null;
  const enabled = project?.captionsEnabled === true;
  const supported = platform.capabilities.captions;

  const [engine, setEngine] = useState<CaptionsStatus | null>(null);
  const [model, setModel] = useState<ModelState>({ status: 'idle' });
  const [tracks, setTracks] = useState<Record<string, TrackCaptionState>>({});
  const [transcripts, setTranscripts] = useState<Record<string, TrackTranscript>>({});
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);

  // Tracks we have already handed to the transcriber this session. Without
  // it, a track that failed or came back silent would be retried on every
  // render — the auto-start effect would see "no transcript" forever.
  const attempted = useRef<Set<string>>(new Set());
  // Read in callbacks and effects that must not re-subscribe when the
  // transcripts change.
  const transcriptsRef = useRef(transcripts);
  transcriptsRef.current = transcripts;

  // --- Load: engine status and whatever was generated previously ---

  useEffect(() => {
    if (!supported || !projectId) return;
    let live = true;
    attempted.current = new Set();
    setTracks({});
    setRunError(null);
    void platform.captionsStatus().then((s) => {
      if (!live) return;
      setEngine(s);
      setModel(s.modelReady ? { status: 'ready' } : { status: 'idle' });
    });
    void platform.captionsRead(projectId).then((stored) => {
      if (!live) return;
      // Validated rather than trusted: this value crosses the preload
      // bridge, the one boundary where the two halves' types agree only by
      // assertion. A shape mismatch here would otherwise surface as a
      // crash while rendering the editor.
      const loaded = asTranscriptMap(stored);
      setTranscripts(loaded);
      // A transcript read back from disk is as good as one just generated;
      // reopening a project must not re-run anything.
      setTracks(
        Object.fromEntries(
          Object.keys(loaded).map((id) => [id, { status: 'ready' } as const]),
        ),
      );
      for (const id of Object.keys(loaded)) attempted.current.add(id);
    });
    return () => {
      live = false;
    };
  }, [projectId, supported]);

  // --- Events from the run ---

  useEffect(() => {
    if (!supported) return;
    return platform.captionsSubscribe((evt) => {
      switch (evt.type) {
        case 'model-progress':
          setModel({
            status: 'downloading',
            receivedBytes: evt.receivedBytes,
            totalBytes: evt.totalBytes,
          });
          break;
        case 'model-ready':
          setModel({ status: 'ready' });
          break;
        case 'track-start':
          setTracks((t) => ({ ...t, [evt.trackId]: { status: 'running', progress: 0 } }));
          break;
        case 'track-progress':
          setTracks((t) => ({
            ...t,
            [evt.trackId]: { status: 'running', progress: evt.progress },
          }));
          break;
        case 'track-done':
          setTranscripts((prev) => ({
            ...prev,
            // A fresh transcript arrives with no corrections: the words it
            // replaces are not the words the old corrections were for.
            [evt.trackId]: { words: evt.words, edits: {} },
          }));
          setTracks((t) => ({ ...t, [evt.trackId]: { status: 'ready' } }));
          break;
        case 'track-silent':
          setTracks((t) => ({ ...t, [evt.trackId]: { status: 'silent' } }));
          break;
        case 'track-error':
          setTracks((t) => ({
            ...t,
            [evt.trackId]: { status: 'error', message: evt.message },
          }));
          break;
        case 'run-done':
          setRunning(false);
          break;
        case 'run-cancelled':
        case 'run-error':
          setRunning(false);
          if (evt.type === 'run-error') setRunError(evt.message);
          // Tracks the run never reached would otherwise sit on "waiting…"
          // for the rest of the session with nothing coming.
          setTracks((t) => Object.fromEntries(Object.entries(t).map(stopIfInFlight)));
          break;
      }
    });
  }, [supported]);

  // --- Persist whatever we have, whenever it changes ---
  //
  // Written on every change rather than at the end of a run: a crash after
  // three of four tracks should not cost the three that finished.
  useEffect(() => {
    if (!projectId || !supported) return;
    if (Object.keys(transcripts).length === 0) return;
    const timer = setTimeout(() => {
      void platform
        .captionsSave(projectId, transcripts)
        .catch((e) => console.warn('[captions] could not save transcripts:', e));
    }, 400);
    return () => clearTimeout(timer);
  }, [projectId, supported, transcripts]);

  // --- Start a run when there is something to transcribe ---
  //
  // Enabling the toggle is the trigger; switching a scene to a track that
  // was never transcribed is the same trigger arriving later, which is why
  // this watches the scenes rather than firing once on opt-in.
  const needed = useMemo(() => {
    if (!project || !enabled) return [];
    return tracksScenesUse(project).filter((id) => !transcripts[id]);
  }, [project, enabled, transcripts]);

  useEffect(() => {
    if (!projectId || !enabled || !supported || running) return;
    if (engine && !engine.engineReady) return;
    const todo = needed.filter((id) => !attempted.current.has(id));
    if (todo.length === 0) return;
    for (const id of todo) attempted.current.add(id);
    setTracks((t) => ({
      ...t,
      ...Object.fromEntries(todo.map((id) => [id, { status: 'queued' } as const])),
    }));
    setRunError(null);
    setRunning(true);
    void platform.captionsTranscribe(projectId, todo).catch((e) => {
      setRunning(false);
      setRunError(e instanceof Error ? e.message : String(e));
    });
  }, [projectId, enabled, supported, running, needed, engine]);

  // Turning captions off mid-run stops the work rather than orphaning it.
  useEffect(() => {
    if (enabled || !projectId || !running) return;
    void platform.captionsCancel(projectId);
  }, [enabled, projectId, running]);

  const cancel = useCallback(() => {
    if (!projectId) return;
    void platform.captionsCancel(projectId);
    setTracks((t) => Object.fromEntries(Object.entries(t).map(stopIfInFlight)));
    // The cancelled tracks stay marked as attempted on purpose. Clearing
    // them here would let the auto-start effect fire the moment the run
    // reports itself cancelled — the user would press Cancel and watch it
    // start again. Getting them going is `retry`, which is a button.
  }, [projectId]);

  /**
   * Try again on everything not already transcribed — after a cancel, a
   * failure, or an engine that wasn't ready the first time.
   */
  const retry = useCallback(() => {
    setRunError(null);
    for (const [id, state] of Object.entries(tracks)) {
      if (state.status !== 'ready') attempted.current.delete(id);
    }
    // Nudge the auto-start effect, which is watching for a track that is
    // needed and not yet attempted.
    setTracks((t) => ({ ...t }));
  }, [tracks]);

  const editCount = useMemo(
    () =>
      Object.values(transcripts).reduce(
        (n, t) => n + Object.keys(t.edits).length,
        0,
      ),
    [transcripts],
  );

  /**
   * Throw away every transcript and start over.
   *
   * Corrections go with them. Reattaching them to the new cues — by index,
   * or by matching the text — was considered and rejected: both fail
   * quietly, and a correction reattached to the wrong cue is a wrong word
   * burned into pixels. The caller confirms first, with the count.
   */
  const regenerate = useCallback(() => {
    if (!projectId) return;
    attempted.current = new Set();
    setTranscripts({});
    setTracks({});
    setRunError(null);
    void platform
      .captionsSave(projectId, {})
      .catch((e) => console.warn('[captions] could not clear transcripts:', e));
  }, [projectId]);

  const setCueText = useCallback(
    (trackId: string, cueIndex: number, text: string) => {
      setTranscripts((prev) => {
        const track = prev[trackId];
        if (!track) return prev;
        const original = cueTexts(track.words)[cueIndex];
        const edits = { ...track.edits };
        // Typing a word back to what was transcribed is not an edit — it
        // should not count against the regeneration warning.
        if (original === text) delete edits[String(cueIndex)];
        else edits[String(cueIndex)] = text;
        return { ...prev, [trackId]: { ...track, edits } };
      });
    },
    [],
  );

  const cueTextsFor = useCallback(
    (trackId: string) => {
      const track = transcriptsRef.current[trackId];
      return track ? cueTexts(track.words, track.edits) : [];
    },
    // transcriptsRef is a ref, but the identity has to change when the
    // transcripts do or the cue list will not re-render on an edit.
    [transcripts], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const readyTracksIn = useCallback(
    (order: readonly TrackKind[]) =>
      order.filter((id) => tracks[id]?.status === 'ready'),
    [tracks],
  );

  const pendingCount = needed.filter(
    (id) => (tracks[id]?.status ?? 'idle') !== 'ready',
  ).length;

  const busy =
    running ||
    model.status === 'downloading' ||
    Object.values(tracks).some(
      (t) => t.status === 'running' || t.status === 'queued',
    );

  return {
    engine,
    model,
    tracks,
    transcripts,
    busy,
    runError,
    editCount,
    cancel,
    retry,
    pendingCount,
    regenerate,
    setCueText,
    cueTextsFor,
    readyTracksIn,
  };
}

/** Keep only the entries that really are transcripts. */
function asTranscriptMap(value: unknown): Record<string, TrackTranscript> {
  if (!value || typeof value !== 'object') return {};
  const out: Record<string, TrackTranscript> = {};
  for (const [trackId, entry] of Object.entries(value)) {
    if (
      entry &&
      typeof entry === 'object' &&
      Array.isArray((entry as TrackTranscript).words)
    ) {
      const transcript = entry as TrackTranscript;
      out[trackId] = { words: transcript.words, edits: transcript.edits ?? {} };
    }
  }
  return out;
}

/** Reset a track that was still in flight; leave every settled one alone. */
function stopIfInFlight(
  entry: [string, TrackCaptionState],
): [string, TrackCaptionState] {
  const [id, state] = entry;
  return state.status === 'running' || state.status === 'queued'
    ? [id, { status: 'idle' }]
    : [id, state];
}
