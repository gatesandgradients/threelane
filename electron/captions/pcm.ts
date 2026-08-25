/**
 * Reading and judging the decoded PCM, kept apart from the process
 * plumbing so it can be tested without spawning anything.
 *
 * This is the guard that stops the transcriber being handed silence. It
 * matters more than its size suggests: whisper given audio where nobody
 * spoke does not return nothing, it returns fluent invented sentences —
 * which would then be burned irreversibly into the exported video.
 */

/** Speech is judged against this level. -45 dBFS as a linear amplitude. */
const VOICED_FLOOR = 10 ** (-45 / 20);
/** 20 ms at 16 kHz. */
const FRAME = 320;
/** Below this share of voiced frames, the file is noise rather than talk. */
const VOICED_FRACTION = 0.005;

/**
 * The 16-bit samples out of a WAV file.
 *
 * The data chunk is located by walking the RIFF chunk list rather than
 * assuming the canonical 44-byte header: ffmpeg writes a LIST/INFO chunk
 * naming itself as the encoder, so the samples start further in than the
 * textbook layout says. A fixed offset reads that metadata as audio — and
 * ASCII text read as PCM is loud, which is exactly backwards for a check
 * whose job is to recognise silence.
 */
export function readPcm(buf: Buffer): Int16Array {
  if (buf.length < 12 || buf.toString('ascii', 0, 4) !== 'RIFF') {
    return new Int16Array(0);
  }
  let offset = 12;
  while (offset + 8 <= buf.length) {
    const id = buf.toString('ascii', offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    const body = offset + 8;
    if (id === 'data') {
      const end = Math.min(buf.length, body + size);
      const usable = end - ((end - body) % 2);
      const bytes = buf.subarray(body, usable);
      // Int16Array needs a two-byte-aligned view, and a pooled Buffer
      // offers no such guarantee.
      if ((bytes.byteOffset & 1) === 0) {
        return new Int16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2);
      }
      const copy = Buffer.from(bytes);
      return new Int16Array(copy.buffer, copy.byteOffset, copy.byteLength / 2);
    }
    // Chunks are word-aligned: an odd size carries a pad byte.
    offset = body + size + (size % 2);
  }
  return new Int16Array(0);
}

/**
 * Whether a track holds speech worth transcribing.
 *
 * Two questions, because either alone answers wrongly: is anything in the
 * file loud enough to be a voice at all, and is enough of the file voiced
 * to be someone talking rather than a chair creaking. A recording that is
 * 99% room tone with one thump passes the first and fails the second.
 */
export function hasSpeech(samples: Int16Array): boolean {
  if (samples.length === 0) return false;

  let peak = 0;
  let voicedFrames = 0;
  let frames = 0;

  for (let i = 0; i + FRAME <= samples.length; i += FRAME) {
    let sumSquares = 0;
    for (let j = i; j < i + FRAME; j++) {
      const s = samples[j] / 32768;
      sumSquares += s * s;
      const abs = Math.abs(s);
      if (abs > peak) peak = abs;
    }
    frames++;
    if (Math.sqrt(sumSquares / FRAME) > VOICED_FLOOR) voicedFrames++;
  }

  if (frames === 0) return false;
  if (peak < VOICED_FLOOR) return false;
  return voicedFrames / frames >= VOICED_FRACTION;
}
