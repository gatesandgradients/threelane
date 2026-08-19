import { useState } from 'react';
import { Captions as CaptionsIcon, Play, RotateCcw, X } from 'lucide-react';
import type { TrackKind } from '@/platform';
import { cn } from '@/lib/utils';
import { Section } from './InspectorSection';
import { CueList } from './CueList';
import type { CaptionsController, TrackCaptionState } from './useCaptions';

interface Props {
  /** Project-wide captions toggle, as persisted on the manifest. */
  enabled: boolean;
  /** Whether this build can transcribe and burn captions at all. */
  supported: boolean;
  onToggle: (enabled: boolean) => void;
  captions: CaptionsController;
  /** Tracks the scenes actually play, in a stable order. */
  trackOrder: TrackKind[];
}

/**
 * Captions live in the right rail, after the scene-level sections, and are
 * always on screen — the toggle is project-wide, so hiding it behind a
 * scene selection or a particular layout would make it findable only by
 * accident.
 *
 * When the platform can't do captions the section stays put and goes
 * visibly dead, the same way project export reports itself as desktop-only
 * rather than vanishing.
 */
export function CaptionsSection({
  enabled,
  supported,
  onToggle,
  captions,
  trackOrder,
}: Props) {
  const [confirmingRegenerate, setConfirmingRegenerate] = useState(false);
  const engineBroken = supported && captions.engine && !captions.engine.engineReady;
  const anyReady = trackOrder.some((id) => captions.tracks[id]?.status === 'ready');

  return (
    <Section title="Captions">
      <label
        className={cn(
          'flex items-start gap-2 px-3 py-2 rounded-md border text-xs',
          enabled && supported
            ? 'border-foreground/70 bg-foreground/10'
            : 'border-border hover:border-foreground/40',
          supported ? 'cursor-pointer' : 'cursor-not-allowed opacity-60',
        )}
        title={
          supported
            ? 'Transcribe this project’s narration on your machine and burn the captions into the export.'
            : 'Captions need the desktop app — the browser build can’t run the transcriber.'
        }
      >
        <input
          type="checkbox"
          className="mt-0.5"
          checked={enabled && supported}
          disabled={!supported}
          onChange={(e) => onToggle(e.target.checked)}
        />
        <span>
          <div className="flex items-center gap-1.5 font-medium text-foreground">
            <CaptionsIcon className="size-3.5" />
            Burn in captions
          </div>
          <div className="text-muted-foreground">
            {supported
              ? 'Transcribed on this machine — no audio leaves your computer.'
              : 'Desktop app only — the browser build can’t transcribe audio.'}
          </div>
        </span>
      </label>

      {enabled && supported && (
        <div className="mt-3 space-y-3">
          {engineBroken && (
            <Notice tone="error">
              The transcriber isn’t available in this build
              {captions.engine?.engineError ? `: ${captions.engine.engineError}` : '.'}
            </Notice>
          )}

          {captions.runError && <Notice tone="error">{captions.runError}</Notice>}

          {captions.model.status === 'downloading' && (
            <div>
              <div className="flex items-center justify-between text-[11px] text-muted-foreground mb-1">
                <span>Downloading speech model…</span>
                <span className="font-mono tabular-nums">
                  {mb(captions.model.receivedBytes)} / {mb(captions.model.totalBytes)}
                </span>
              </div>
              <Bar
                value={
                  captions.model.totalBytes > 0
                    ? captions.model.receivedBytes / captions.model.totalBytes
                    : 0
                }
              />
              <p className="mt-1 text-[11px] text-muted-foreground">
                One download, shared by every project. After this, captions work
                offline.
              </p>
            </div>
          )}

          <div className="space-y-1.5">
            {trackOrder.map((trackId) => (
              <TrackRow
                key={trackId}
                trackId={trackId}
                state={captions.tracks[trackId] ?? { status: 'idle' }}
              />
            ))}
            {trackOrder.length === 0 && (
              <div className="text-[11px] text-muted-foreground">
                No scene has an audio source yet — nothing to transcribe.
              </div>
            )}
          </div>

          {captions.busy ? (
            <button
              type="button"
              onClick={captions.cancel}
              className="flex items-center gap-1.5 px-2.5 py-1.5 w-full justify-center rounded-md border border-border text-xs hover:border-foreground/40"
            >
              <X className="size-3.5" />
              Cancel transcription
            </button>
          ) : (
            captions.pendingCount > 0 &&
            !engineBroken && (
              <button
                type="button"
                onClick={captions.retry}
                className="flex items-center gap-1.5 px-2.5 py-1.5 w-full justify-center rounded-md border border-border text-xs hover:border-foreground/40"
              >
                <Play className="size-3.5" />
                Transcribe {captions.pendingCount} track
                {captions.pendingCount === 1 ? '' : 's'}
              </button>
            )
          )}

          {anyReady &&
            trackOrder.map((trackId) =>
              captions.tracks[trackId]?.status === 'ready' ? (
                <div key={trackId} className="space-y-1.5">
                  {trackOrder.length > 1 && (
                    <div className="text-[11px] text-muted-foreground">{trackId}</div>
                  )}
                  <CueList
                    cues={captions.cueTextsFor(trackId)}
                    onChange={(index, text) =>
                      captions.setCueText(trackId, index, text)
                    }
                  />
                </div>
              ) : null,
            )}

          {anyReady && !captions.busy && (
            <div className="space-y-1.5">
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
              <p className="text-[11px] text-muted-foreground">
                Edit any line above to fix a misheard word. Timings aren’t
                editable.
              </p>
            </div>
          )}
        </div>
      )}
    </Section>
  );
}

function TrackRow({
  trackId,
  state,
}: {
  trackId: string;
  state: TrackCaptionState;
}) {
  return (
    <div className="rounded-md border border-border px-2.5 py-2">
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <span className="font-mono truncate">{trackId}</span>
        <span
          className={cn(
            'shrink-0',
            state.status === 'error' ? 'text-red-400' : 'text-muted-foreground',
          )}
        >
          {label(state)}
        </span>
      </div>
      {state.status === 'running' && (
        <div className="mt-1.5">
          <Bar value={state.progress} />
        </div>
      )}
      {state.status === 'error' && (
        <p className="mt-1 text-[11px] text-red-400 break-words">{state.message}</p>
      )}
    </div>
  );
}

function label(state: TrackCaptionState): string {
  switch (state.status) {
    case 'idle':
      return 'not transcribed';
    case 'queued':
      return 'waiting…';
    case 'running':
      return `${Math.round(state.progress * 100)}%`;
    case 'ready':
      return 'ready';
    case 'silent':
      return 'no speech — skipped';
    case 'error':
      return 'failed';
  }
}

function Bar({ value }: { value: number }) {
  return (
    <div className="h-1 w-full rounded-full bg-secondary overflow-hidden">
      <div
        className="h-full bg-foreground/70 transition-[width]"
        style={{ width: `${Math.max(0, Math.min(1, value)) * 100}%` }}
      />
    </div>
  );
}

function Notice({
  tone,
  children,
}: {
  tone: 'error';
  children: React.ReactNode;
}) {
  return (
    <p
      className={cn(
        'text-[11px] rounded-md border px-2.5 py-2 break-words',
        tone === 'error' && 'border-destructive/50 text-red-400',
      )}
    >
      {children}
    </p>
  );
}

function mb(bytes: number): string {
  return `${(bytes / 1_000_000).toFixed(0)} MB`;
}
