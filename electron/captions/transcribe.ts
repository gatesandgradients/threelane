import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import ffmpegPath from 'ffmpeg-static';
import type { TranscriptWord } from '@shared/captions';
import { whisperBinaryPath } from './binary';
import { ensureModel, modelPath, modelReady } from './model';
import { hasSpeech, readPcm } from './pcm';

/**
 * On-device transcription: one audio track in, word-level timestamps out.
 *
 * Nothing leaves the machine. The track is decoded to the 16 kHz mono PCM
 * whisper.cpp expects, handed to the transcriber as a child process, and
 * the intermediate audio is deleted whether the run succeeds or fails —
 * it goes to the OS temp directory, never into the user's recordings
 * folder, which they did not ask us to fill with files.
 *
 * Tracks are transcribed one at a time. Running them concurrently would
 * have several copies of a CPU-bound model competing for the same cores
 * and finish no sooner, while making the editor unusable in the meantime.
 */

export interface TranscribeTrack {
  trackId: string;
  /** Absolute path to the recorded track file. */
  filePath: string;
}

export interface TranscribeRequest {
  projectId: string;
  tracks: TranscribeTrack[];
}

export type CaptionsEvent =
  | { type: 'model-progress'; receivedBytes: number; totalBytes: number }
  | { type: 'model-ready' }
  | { type: 'track-start'; trackId: string }
  /** `progress` is 0..1. */
  | { type: 'track-progress'; trackId: string; progress: number }
  | { type: 'track-done'; trackId: string; words: TranscriptWord[] }
  /** The track held no speech, so it was never handed to the transcriber. */
  | { type: 'track-silent'; trackId: string }
  | { type: 'track-error'; trackId: string; message: string }
  | { type: 'run-done' }
  | { type: 'run-cancelled' }
  | { type: 'run-error'; message: string };

type Emit = (event: CaptionsEvent) => void;

/** Everything a cancel has to be able to reach into and stop. */
interface Run {
  cancelled: boolean;
  abort: AbortController;
  child: ChildProcess | null;
}

const runs = new Map<string, Run>();

/** Whether a transcription run is in flight for this project. */
export function isTranscribing(projectId: string): boolean {
  return runs.has(projectId);
}

/**
 * Stop a run. Kills the transcriber outright rather than only dropping the
 * UI state — a model chewing four cores after the user has moved on is the
 * thing they were trying to stop.
 */
export function cancelTranscription(projectId: string): void {
  const run = runs.get(projectId);
  if (!run) return;
  run.cancelled = true;
  run.abort.abort();
  run.child?.kill('SIGKILL');
}

export async function transcribeProject(
  req: TranscribeRequest,
  emit: Emit,
): Promise<void> {
  if (runs.has(req.projectId)) return;
  const run: Run = { cancelled: false, abort: new AbortController(), child: null };
  runs.set(req.projectId, run);

  const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'threelane-captions-'));
  try {
    const binary = whisperBinaryPath();
    if (!binary) throw new Error('this build shipped without a transcriber');

    if (!modelReady()) {
      await ensureModel(
        (p) =>
          emit({
            type: 'model-progress',
            receivedBytes: p.receivedBytes,
            totalBytes: p.totalBytes,
          }),
        run.abort.signal,
      );
    }
    if (run.cancelled) return void emit({ type: 'run-cancelled' });
    emit({ type: 'model-ready' });

    for (const track of req.tracks) {
      if (run.cancelled) break;
      emit({ type: 'track-start', trackId: track.trackId });
      // One track failing must not cost the user the tracks that worked —
      // a run over four sources is minutes of work to throw away.
      try {
        const words = await transcribeTrack(run, binary, track, workDir, emit);
        if (run.cancelled) break;
        if (words === null) emit({ type: 'track-silent', trackId: track.trackId });
        else emit({ type: 'track-done', trackId: track.trackId, words });
      } catch (e) {
        if (run.cancelled) break;
        emit({
          type: 'track-error',
          trackId: track.trackId,
          message: e instanceof Error ? e.message : String(e),
        });
      }
    }
    emit({ type: run.cancelled ? 'run-cancelled' : 'run-done' });
  } catch (e) {
    emit(
      run.cancelled
        ? { type: 'run-cancelled' }
        : { type: 'run-error', message: e instanceof Error ? e.message : String(e) },
    );
  } finally {
    runs.delete(req.projectId);
    await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

/** Returns null when the track was skipped as silent. */
async function transcribeTrack(
  run: Run,
  binary: string,
  track: TranscribeTrack,
  workDir: string,
  emit: Emit,
): Promise<TranscriptWord[] | null> {
  const wav = path.join(workDir, `${track.trackId}.wav`);
  try {
    await decodeToPcm(run, track.filePath, wav);
    if (run.cancelled) return null;

    // Silence is not a harmless input. Handed a track where nobody spoke,
    // the transcriber does not return nothing — it hallucinates fluent
    // sentences, which would then be burned irreversibly into the export.
    if (!hasSpeech(readPcm(await fs.readFile(wav)))) return null;

    return await runWhisper(run, binary, wav, track.trackId, emit);
  } finally {
    // Immediately, on both paths: the user's temp directory is not a
    // scratch space we get to leave 100 MB of PCM in.
    await fs.rm(wav, { force: true }).catch(() => {});
    await fs.rm(`${wav}.json`, { force: true }).catch(() => {});
  }
}

function ffmpegBinary(): string {
  if (!ffmpegPath) throw new Error('bundled ffmpeg not found');
  return (ffmpegPath as unknown as string).replace('app.asar', 'app.asar.unpacked');
}

/** Decode any recorded track to the 16 kHz mono PCM whisper.cpp requires. */
function decodeToPcm(run: Run, src: string, dest: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      ffmpegBinary(),
      ['-y', '-i', src, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', '-f', 'wav', dest],
      { stdio: ['ignore', 'ignore', 'pipe'] },
    );
    run.child = child;
    let stderr = '';
    child.stderr.on('data', (d) => {
      stderr += d.toString();
    });
    child.on('error', reject);
    child.on('close', (code) => {
      run.child = null;
      if (code === 0 || run.cancelled) resolve();
      else reject(new Error(`could not decode audio: ${stderr.slice(-300)}`));
    });
  });
}

interface WhisperJson {
  transcription?: { offsets?: { from?: number; to?: number }; text?: string }[];
}

function runWhisper(
  run: Run,
  binary: string,
  wav: string,
  trackId: string,
  emit: Emit,
): Promise<TranscriptWord[]> {
  // whisper-cli appends the format's extension to --output-file.
  const outBase = wav;
  const threads = Math.max(1, Math.min(8, os.cpus().length - 1));
  const args = [
    '-m', modelPath(),
    '-f', wav,
    // Forced, not detected. Auto-detection on a mostly-English recording
    // occasionally picks something else and returns confident nonsense;
    // translation is not offered at all.
    '-l', 'en',
    // One word per segment, split on word boundaries — this is how
    // whisper.cpp reports word-level timings, which the cue chunker needs.
    '--max-len', '1',
    '--split-on-word',
    '--output-json',
    '--output-file', outBase,
    '--print-progress',
    '-t', String(threads),
  ];

  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    run.child = child;
    let stderr = '';
    child.stderr.on('data', (d) => {
      const text = d.toString();
      stderr += text;
      // whisper-cli reports progress as "progress = 42%" on stderr. Nothing
      // else in the pipeline knows how far along a track is.
      for (const m of text.matchAll(/progress\s*=\s*(\d+)\s*%/g)) {
        emit({ type: 'track-progress', trackId, progress: Number(m[1]) / 100 });
      }
    });
    child.on('error', reject);
    child.on('close', async (code) => {
      run.child = null;
      if (run.cancelled) return resolve([]);
      if (code !== 0) {
        return reject(new Error(`transcription failed: ${stderr.slice(-300)}`));
      }
      try {
        const raw = await fs.readFile(`${outBase}.json`, 'utf8');
        resolve(parseWhisperJson(JSON.parse(raw) as WhisperJson));
      } catch (e) {
        reject(
          new Error(
            `could not read the transcript: ${e instanceof Error ? e.message : String(e)}`,
          ),
        );
      }
    });
  });
}

export function parseWhisperJson(json: WhisperJson): TranscriptWord[] {
  return (json.transcription ?? [])
    .map((seg) => ({
      text: (seg.text ?? '').trim(),
      startMs: Math.max(0, Math.round(seg.offsets?.from ?? 0)),
      endMs: Math.max(0, Math.round(seg.offsets?.to ?? 0)),
    }))
    .filter((w) => w.text.length > 0 && w.endMs > w.startMs);
}
