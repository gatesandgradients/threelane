import fs from 'node:fs/promises';
import path from 'node:path';
import type { TrackTranscript } from '@shared/captions';
import { projectsRoot } from '../editor/projects';

/**
 * Transcripts on disk, one file per project.
 *
 * A separate file rather than a manifest field, for one reason above all:
 * its *absence* means "not generated yet". That is what lets every project
 * recorded before this feature open untouched, with no migration and no
 * version negotiation.
 *
 * The raw transcript and the user's corrections are stored apart. A
 * regeneration replaces the first and drops the second — and it can only
 * do that cleanly if they were never mixed together.
 */

const FILE = 'captions.json';

/** A transcript plus the identity of the audio it was made from. */
export interface StoredTrackTranscript extends TrackTranscript {
  fileSize: number;
  fileMtimeMs: number;
}

export interface StoredTranscripts {
  version: 1;
  tracks: Record<string, StoredTrackTranscript>;
}

/** The project's folder on disk. `basename` strips any traversal an id
 *  might smuggle in from the renderer. */
function projectDir(projectId: string): string {
  return path.join(projectsRoot(), path.basename(projectId));
}

/**
 * Read a project's transcripts, dropping any whose audio has since been
 * re-recorded.
 *
 * Freshness is keyed on the track file's size and modification time. A
 * re-recorded track changes both, so its transcript is discarded here
 * rather than surviving to caption new audio with the old words — the one
 * failure mode where stale data is worse than no data.
 */
export async function readTranscripts(
  projectId: string,
): Promise<StoredTranscripts | null> {
  const dir = projectDir(projectId);
  let parsed: StoredTranscripts;
  try {
    parsed = JSON.parse(await fs.readFile(path.join(dir, FILE), 'utf8'));
  } catch {
    // Missing, unreadable, or corrupt — all mean "not generated yet".
    return null;
  }
  if (parsed?.version !== 1 || !parsed.tracks) return null;

  const files = await trackFiles(dir);
  const tracks: Record<string, StoredTrackTranscript> = {};
  for (const [trackId, entry] of Object.entries(parsed.tracks)) {
    const file = files[trackId];
    if (!file) continue;
    const stat = await fs.stat(path.join(dir, file)).catch(() => null);
    if (!stat) continue;
    if (stat.size !== entry.fileSize || Math.round(stat.mtimeMs) !== entry.fileMtimeMs) {
      continue;
    }
    tracks[trackId] = entry;
  }
  return { version: 1, tracks };
}

export async function writeTranscripts(
  projectId: string,
  data: StoredTranscripts,
): Promise<void> {
  const dir = projectDir(projectId);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(
    path.join(dir, FILE),
    JSON.stringify(data, null, 2),
    'utf8',
  );
}

/**
 * The size/mtime stamp to file a freshly-generated transcript under. Taken
 * at write time from the same file that was just transcribed.
 */
export async function trackStamp(
  projectId: string,
  trackId: string,
): Promise<{ fileSize: number; fileMtimeMs: number } | null> {
  const dir = projectDir(projectId);
  const files = await trackFiles(dir);
  const file = files[trackId];
  if (!file) return null;
  const stat = await fs.stat(path.join(dir, file)).catch(() => null);
  if (!stat) return null;
  return { fileSize: stat.size, fileMtimeMs: Math.round(stat.mtimeMs) };
}

/** trackId → filename, read from the recording's manifest. */
async function trackFiles(dir: string): Promise<Record<string, string>> {
  try {
    const manifest = JSON.parse(await fs.readFile(path.join(dir, 'manifest.json'), 'utf8'));
    const out: Record<string, string> = {};
    for (const t of manifest.tracks ?? []) {
      if (t?.id && typeof t.file === 'string') out[t.id] = path.basename(t.file);
    }
    return out;
  } catch {
    return {};
  }
}

/** Absolute path to a track's recorded audio, for the transcriber. */
export async function trackFilePath(
  projectId: string,
  trackId: string,
): Promise<string | null> {
  const dir = projectDir(projectId);
  const files = await trackFiles(dir);
  return files[trackId] ? path.join(dir, files[trackId]) : null;
}
