import { describe, expect, it } from 'vitest';
import { hasSpeech, readPcm } from './pcm';

/**
 * Build a WAV the way ffmpeg does — including the LIST/INFO chunk it
 * writes to name itself as the encoder, which is what pushes the samples
 * past the textbook 44-byte header.
 */
function wav(samples: Int16Array, withListChunk = true): Buffer {
  const data = Buffer.alloc(samples.length * 2);
  samples.forEach((s, i) => data.writeInt16LE(s, i * 2));

  const fmt = Buffer.alloc(24);
  fmt.write('fmt ', 0, 'ascii');
  fmt.writeUInt32LE(16, 4);
  fmt.writeUInt16LE(1, 8); // PCM
  fmt.writeUInt16LE(1, 10); // mono
  fmt.writeUInt32LE(16_000, 12);
  fmt.writeUInt32LE(32_000, 16);
  fmt.writeUInt16LE(2, 20);
  fmt.writeUInt16LE(16, 22);

  const list = Buffer.alloc(34);
  list.write('LIST', 0, 'ascii');
  list.writeUInt32LE(26, 4);
  list.write('INFOISFT', 8, 'ascii');
  list.writeUInt32LE(14, 16);
  list.write('Lavf62.0.0\0\0\0\0', 20, 'ascii');

  const header = Buffer.alloc(8);
  header.write('data', 0, 'ascii');
  header.writeUInt32LE(data.length, 4);

  const body = Buffer.concat(
    withListChunk ? [fmt, list, header, data] : [fmt, header, data],
  );
  const riff = Buffer.alloc(12);
  riff.write('RIFF', 0, 'ascii');
  riff.writeUInt32LE(4 + body.length, 4);
  riff.write('WAVE', 8, 'ascii');
  return Buffer.concat([riff, body]);
}

const SECOND = 16_000;

function tone(amplitude: number, samples = SECOND): Int16Array {
  return Int16Array.from({ length: samples }, (_, i) =>
    Math.round(Math.sin((i / SECOND) * 440 * 2 * Math.PI) * amplitude * 32767),
  );
}

describe('readPcm', () => {
  it('finds the samples past the encoder metadata ffmpeg writes', () => {
    const samples = tone(0.5, 1000);
    expect(Array.from(readPcm(wav(samples)))).toEqual(Array.from(samples));
  });

  it('reads a file with no metadata chunk just the same', () => {
    const samples = tone(0.5, 1000);
    expect(Array.from(readPcm(wav(samples, false)))).toEqual(Array.from(samples));
  });

  it('returns nothing for a file that is not a RIFF container', () => {
    expect(readPcm(Buffer.from('not a wav at all'))).toHaveLength(0);
  });
});

describe('hasSpeech', () => {
  it('accepts a track at normal speaking level', () => {
    expect(hasSpeech(tone(0.3))).toBe(true);
  });

  it('accepts a quietly recorded track', () => {
    // ~-34 dBFS: audible but timid, the sort of take this must not throw
    // away.
    expect(hasSpeech(tone(0.02))).toBe(true);
  });

  it('rejects digital silence', () => {
    expect(hasSpeech(new Int16Array(SECOND))).toBe(false);
  });

  it('rejects a track that is only room tone', () => {
    // -60 dBFS of noise, well under the voiced floor.
    const noise = Int16Array.from({ length: SECOND }, () =>
      Math.round((Math.random() - 0.5) * 2 * 0.001 * 32767),
    );
    expect(hasSpeech(noise)).toBe(false);
  });

  it('rejects near-silence broken by a single thump', () => {
    // One loud 20 ms transient in a minute of nothing is a chair, not a
    // sentence — and it is exactly what a peak-only check would pass.
    const track = new Int16Array(SECOND * 60);
    for (let i = 0; i < 320; i++) track[SECOND * 30 + i] = 20_000;
    expect(hasSpeech(track)).toBe(false);
  });

  it('rejects an empty file', () => {
    expect(hasSpeech(new Int16Array(0))).toBe(false);
  });

  it('rejects the metadata bytes a naive header offset would have read', () => {
    // Regression: assuming a 44-byte header made the check read the fmt
    // and LIST chunks as audio. ASCII text read as PCM is loud, so a
    // silent track would have been declared speech and handed to the
    // transcriber to invent words over.
    const file = wav(new Int16Array(SECOND));
    expect(hasSpeech(readPcm(file))).toBe(false);
    const naive = new Int16Array(
      file.buffer,
      file.byteOffset + 44,
      Math.floor((file.length - 44) / 2),
    );
    expect(hasSpeech(naive)).toBe(true);
  });
});
