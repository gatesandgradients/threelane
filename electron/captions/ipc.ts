import { BrowserWindow, ipcMain } from 'electron';
import type { CaptionsEvent, TrackTranscript } from '@shared/captions';
import { probeWhisper } from './binary';
import { modelReady } from './model';
import {
  readTranscripts,
  trackFilePath,
  trackStamp,
  writeTranscripts,
  type StoredTrackTranscript,
} from './store';
import {
  cancelTranscription,
  isTranscribing,
  transcribeProject,
} from './transcribe';

/**
 * The captions IPC surface.
 *
 * Transcription is fire-and-forget rather than a request/response: a run
 * takes minutes, and the editor has to stay usable throughout. The caller
 * starts a run and then listens on the event channel, which is also what
 * lets progress and per-track failures arrive as they happen instead of
 * all at once at the end.
 */

function broadcast(event: CaptionsEvent): void {
  for (const w of BrowserWindow.getAllWindows()) {
    try {
      w.webContents.send('captions:event', event);
    } catch {
      // window may be closing
    }
  }
}

export function registerCaptionsIpc(): void {
  ipcMain.handle('captions:status', async () => {
    const probe = await probeWhisper();
    return {
      engineReady: probe.ok,
      engineVersion: probe.version,
      engineError: probe.error,
      modelReady: modelReady(),
    };
  });

  ipcMain.handle(
    'captions:transcribe',
    async (_e, payload: { projectId: string; trackIds: string[] }) => {
      if (isTranscribing(payload.projectId)) return;
      const tracks: { trackId: string; filePath: string }[] = [];
      for (const trackId of payload.trackIds) {
        const filePath = await trackFilePath(payload.projectId, trackId);
        if (filePath) tracks.push({ trackId, filePath });
      }
      // Deliberately not awaited: the handler returns as soon as the run is
      // under way, and everything after that arrives on the event channel.
      void transcribeProject({ projectId: payload.projectId, tracks }, broadcast);
    },
  );

  ipcMain.handle('captions:cancel', async (_e, projectId: string) => {
    cancelTranscription(projectId);
  });

  ipcMain.handle('captions:read', async (_e, projectId: string) => {
    // Unwrap the on-disk envelope. The `version` field is this side's
    // business; the renderer is handed the bare track map its type says it
    // gets. (TypeScript cannot check this: the preload bridge is the one
    // place where the two halves' types meet only by assertion.)
    const stored = await readTranscripts(projectId);
    return stored ? stored.tracks : null;
  });

  ipcMain.handle(
    'captions:save',
    async (
      _e,
      payload: {
        projectId: string;
        tracks: Record<string, TrackTranscript>;
      },
    ) => {
      // The renderer holds the words and the edits; only the main process
      // can see the audio files, so it is the one that stamps each entry
      // with the size and mtime the transcript is valid for.
      const tracks: Record<string, StoredTrackTranscript> = {};
      for (const [trackId, entry] of Object.entries(payload.tracks)) {
        const stamp = await trackStamp(payload.projectId, trackId);
        if (!stamp) continue;
        tracks[trackId] = { ...stamp, words: entry.words, edits: entry.edits };
      }
      await writeTranscripts(payload.projectId, { version: 1, tracks });
    },
  );
}
