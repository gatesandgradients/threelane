import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Captions as CaptionsIcon, RotateCcw } from 'lucide-react';
import type { TrackKind } from '@/platform';
import { CueList } from './CueList';
import type { CaptionsController } from './useCaptions';

interface Props {
  /** Tracks that have a transcript to show, in the rail's stable order. */
  readyTracks: TrackKind[];
  /**
   * How many audio sources the project has, which is what decides whether
   * a track label earns its line — not how many have finished. Keyed off
   * the ready count instead, a single-source project would stay unlabelled
   * while a two-source one silently grew labels as the second track
   * landed, shifting the list under the user mid-correction.
   */
  audioSourceCount: number;
  captions: CaptionsController;
  onBack: () => void;
}

/**
 * The transcript, given the whole right rail.
 *
 * Reading the transcript and correcting it are not the same task: the
 * first is a glance, the second is a sit-down job that wants the room.
 * Opening this unmounts the canvas controls, the scene sections and the
 * Captions section — a partial takeover would put the cue list back in the
 * letterbox it came out of.
 *
 * Nothing here is buffered. Corrections go straight into the transcripts
 * state as they are typed and the existing debounced save persists them,
 * so leaving by any route — the back link, a click on a zoom clip, opening
 * another project — costs the user nothing. That is also what makes it
 * safe to open this while another track is still transcribing: a track
 * landing underneath adds its cues rather than invalidating a draft.
 *
 * Run status, progress and errors are deliberately not mirrored here.
 * There is one place that reports on a run and it is the settings view —
 * and since confirming a regeneration closes this panel, that is where the
 * user is standing whenever a run is in flight.
 */
export function TranscriptPanel({
  readyTracks,
  audioSourceCount,
  captions,
  onBack,
}: Props) {
  const [confirmingRegenerate, setConfirmingRegenerate] = useState(false);
  const listAreaRef = useRef<HTMLDivElement>(null);
  const [measuredHeight, setMeasuredHeight] = useState<number | null>(null);

  // The list can't know how tall the rail is, so the panel tells it, and
  // keeps telling it: a taller window should mean more cue rows without a
  // reload. Observing rather than reading once on mount is what makes a
  // resize re-window instead of leaving a gap at the bottom.
  useEffect(() => {
    const area = listAreaRef.current;
    if (!area || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      setMeasuredHeight(entry.contentRect.height);
    });
    observer.observe(area);
    return () => observer.disconnect();
  }, []);

  // Undefined until a measurement lands, which leaves the list on its own
  // fallback height for the first render. Handed down as measured rather
  // than divided between tracks: the list caps at this height and the area
  // around it scrolls, so a second source costs a scroll rather than an
  // arithmetic guess at what the labels and gaps between them came to.
  const listHeight = measuredHeight ?? undefined;

  return (
    <div className="flex-1 flex flex-col min-h-0 gap-3">
      <button
        type="button"
        onClick={onBack}
        className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground shrink-0"
      >
        <ArrowLeft className="size-3.5" />
        Back to scene
      </button>
      <div className="flex items-center gap-1.5 text-xs uppercase tracking-wider text-muted-foreground shrink-0">
        <CaptionsIcon className="size-3.5" />
        Transcript
      </div>

      <div ref={listAreaRef} className="flex-1 min-h-0 flex flex-col gap-3 overflow-y-auto">
        {readyTracks.map((trackId) => (
          <div key={trackId} className="flex flex-col min-h-0 gap-1.5">
            {/* A label on a single-source project would be a heading that
                says nothing — it only earns its line once the user has to
                tell two recordings apart. */}
            {audioSourceCount > 1 && (
              <div className="text-[11px] text-muted-foreground shrink-0">{trackId}</div>
            )}
            <CueList
              cues={captions.cueTextsFor(trackId)}
              onChange={(index, text) => captions.setCueText(trackId, index, text)}
              viewportHeight={listHeight}
            />
          </div>
        ))}
      </div>

      <p className="text-[11px] text-muted-foreground shrink-0">
        Edit any line to fix a misheard word. Timings aren’t editable.
      </p>

      {/* Regenerating is decided here, while reading what the transcriber
          got wrong — not two screens away in the settings view. */}
      {!captions.busy && (
        <div className="shrink-0">
          {confirmingRegenerate ? (
            <div className="rounded-md border border-border p-2.5 space-y-2">
              <p className="text-[11px] text-muted-foreground">
                {captions.editCount > 0
                  ? `Transcribing again discards ${captions.editCount} correction${
                      captions.editCount === 1 ? '' : 's'
                    } you’ve made. They can’t be reapplied to the new text.`
                  : 'Transcribe this project’s audio again from scratch?'}
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmingRegenerate(false)}
                  className="px-2 py-1.5 rounded-md border border-border text-xs hover:border-foreground/40"
                >
                  Keep
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setConfirmingRegenerate(false);
                    captions.regenerate();
                    // Leaving the user inside an editing surface with
                    // nothing left to edit would be a dead screen, and the
                    // run they just started reports itself on the view
                    // they land on.
                    onBack();
                  }}
                  className="px-2 py-1.5 rounded-md border border-destructive/60 text-xs text-red-400 hover:border-destructive"
                >
                  Discard
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmingRegenerate(true)}
              className="flex items-center gap-1.5 px-2.5 py-1.5 w-full justify-center rounded-md border border-border text-xs hover:border-foreground/40"
            >
              <RotateCcw className="size-3.5" />
              Transcribe again
            </button>
          )}
        </div>
      )}
    </div>
  );
}
