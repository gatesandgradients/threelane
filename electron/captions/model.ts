import { app } from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

/**
 * The transcription model, fetched on first opt-in rather than bundled.
 *
 * Bundling ~142 MB into every installer would tax every user for a feature
 * many will never turn on. Downloading it means handling the failure modes
 * that come with a network: a dropped connection must be resumable, and a
 * half-written file must never be mistaken for a model — whisper.cpp given
 * a truncated model does not fail cleanly, it produces garbage.
 *
 * Stored in the app's user-data directory, so it is downloaded once and
 * reused by every project, and works offline afterwards.
 */

const MODEL = {
  /** The English-only base tier. There is deliberately no picker. */
  file: 'ggml-base.en.bin',
  url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en.bin',
  sha256: 'a03779c86df3323075f5e796cb2ce5029f00ec8869eee3fdfb897afe36c6d002',
  bytes: 147_964_211,
} as const;

function modelDir(): string {
  return path.join(app.getPath('userData'), 'captions-models');
}

export function modelPath(): string {
  return path.join(modelDir(), MODEL.file);
}

/** Byte count of a fully-downloaded model, for progress reporting. */
export const MODEL_TOTAL_BYTES = MODEL.bytes;

/** Whether a verified model is already on disk. */
export function modelReady(): boolean {
  try {
    return fs.statSync(modelPath()).size === MODEL.bytes;
  } catch {
    return false;
  }
}

export interface ModelProgress {
  receivedBytes: number;
  totalBytes: number;
}

/** How many times a dropped connection is resumed before giving up. */
const MAX_ATTEMPTS = 5;

/**
 * Ensure the model is present, downloading it if not. Resolves immediately
 * when it already is — which is what makes the second project, and every
 * offline session after the first, free.
 *
 * The download lands in a `.part` file and is only renamed into place after
 * its checksum matches. A connection that drops partway leaves that `.part`
 * on disk and the next attempt resumes from its current length, so a flaky
 * network costs the user the remainder rather than the whole 142 MB.
 *
 * A short read is not corruption. Only a `.part` that reached the full
 * length and still hashes wrong is discarded — resuming cannot repair
 * wrong bytes, but it is the entire point for missing ones.
 */
export async function ensureModel(
  onProgress: (p: ModelProgress) => void,
  signal?: AbortSignal,
): Promise<string> {
  const target = modelPath();
  if (modelReady()) return target;

  await fsp.mkdir(modelDir(), { recursive: true });
  const part = `${target}.part`;
  let have = await sizeOf(part);

  // A `.part` longer than the finished model means the previous attempt was
  // writing something else entirely — an error page, a redirect body. Start
  // over rather than resuming into nonsense.
  if (have > MODEL.bytes) {
    await fsp.rm(part, { force: true });
    have = 0;
  }

  for (let attempt = 1; have < MODEL.bytes; attempt++) {
    if (attempt > MAX_ATTEMPTS) {
      throw new Error(
        `model download stalled at ${have} of ${MODEL.bytes} bytes after ` +
          `${MAX_ATTEMPTS} attempts — check your connection and retry`,
      );
    }
    try {
      have = await fetchInto(part, have, onProgress, signal);
    } catch (e) {
      // Cancelling is the user's decision, not a failure to retry through.
      if (signal?.aborted) throw e;
      // Anything else keeps whatever bytes landed and goes round again.
      have = await sizeOf(part);
    }
  }

  const digest = await sha256(part);
  if (digest !== MODEL.sha256) {
    // Full length, wrong bytes. No amount of resuming fixes that, so remove
    // it and let the next attempt start clean.
    await fsp.rm(part, { force: true });
    throw new Error('downloaded model failed its checksum — please retry');
  }

  await fsp.rename(part, target);
  return target;
}

/**
 * One pass at the remaining bytes, appending to the `.part`. Returns the
 * file's length afterwards — read back from disk rather than counted from
 * the socket, because that length is what the next Range request resumes
 * from and only the file itself knows it for certain.
 */
async function fetchInto(
  part: string,
  have: number,
  onProgress: (p: ModelProgress) => void,
  signal?: AbortSignal,
): Promise<number> {
  const res = await fetch(MODEL.url, {
    signal,
    headers: have > 0 ? { Range: `bytes=${have}-` } : {},
  });
  if (!res.ok || !res.body) {
    throw new Error(`model download failed: HTTP ${res.status}`);
  }
  // A server that ignores our Range replies 200 with the whole file. If we
  // appended that to what we already had, the result would be a corrupt
  // file that only the checksum would catch — restart instead.
  if (have > 0 && res.status !== 206) have = 0;

  let received = have;
  onProgress({ receivedBytes: received, totalBytes: MODEL.bytes });
  const out = fs.createWriteStream(part, { flags: have > 0 ? 'a' : 'w' });
  const source = Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]);
  source.on('data', (chunk: Buffer) => {
    received += chunk.length;
    onProgress({ receivedBytes: received, totalBytes: MODEL.bytes });
  });
  await pipeline(source, out);
  return sizeOf(part);
}

async function sizeOf(file: string): Promise<number> {
  try {
    return (await fsp.stat(file)).size;
  } catch {
    return 0;
  }
}

function sha256(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(file);
    stream.on('error', reject);
    stream.on('data', (d) => hash.update(d));
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}
