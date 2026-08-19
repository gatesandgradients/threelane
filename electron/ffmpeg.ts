import ffmpegPath from 'ffmpeg-static';

/**
 * Path to the bundled ffmpeg.
 *
 * In dev `ffmpegPath` is a plain absolute path. In a packaged app it points
 * inside `app.asar`, which cannot be executed — electron-builder is
 * configured to unpack `ffmpeg-static`, so the runnable copy is at the
 * matching path under `app.asar.unpacked`.
 */
export function ffmpegBinary(): string {
  if (!ffmpegPath) throw new Error('bundled ffmpeg not found');
  return (ffmpegPath as unknown as string).replace('app.asar', 'app.asar.unpacked');
}
