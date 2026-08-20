import { ArrowLeft, Captions as CaptionsIcon } from 'lucide-react';
import type { TrackKind } from '@/platform';
import { CueList } from './CueList';
import type { CaptionsController } from './useCaptions';

interface Props {
  /** Tracks that have a transcript to show, in the rail's stable order. */
  readyTracks: TrackKind[];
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
 * There is one place that reports on a run and it is the settings view.
 */
export function TranscriptPanel({ readyTracks, captions, onBack }: Props) {
  return (
    <div className="flex flex-col h-full min-h-0 gap-3">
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

      <div className="flex-1 min-h-0 flex flex-col gap-3 overflow-y-auto">
        {readyTracks.map((trackId) => (
          <div key={trackId} className="flex flex-col min-h-0 gap-1.5">
            {/* A label on a single-source project would be a heading that
                says nothing — it only earns its line once the user has to
                tell two recordings apart. */}
            {readyTracks.length > 1 && (
              <div className="text-[11px] text-muted-foreground shrink-0">{trackId}</div>
            )}
            <CueList
              cues={captions.cueTextsFor(trackId)}
              onChange={(index, text) => captions.setCueText(trackId, index, text)}
            />
          </div>
        ))}
      </div>

      <p className="text-[11px] text-muted-foreground shrink-0">
        Edit any line to fix a misheard word. Timings aren’t editable.
      </p>
    </div>
  );
}
