import { app } from 'electron';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Locating the two files the captions feature ships alongside the app: the
 * whisper.cpp transcriber and the bundled caption font.
 *
 * Both are plain files spawned or read by path — the same shape as the
 * bundled ffmpeg. Neither is a native Node module, deliberately: the npm
 * wrappers for whisper.cpp compile at install time or clone at runtime, and
 * nothing that does either survives being packaged into an app bundle.
 *
 * The release workflow builds the binary per platform (macOS universal, so
 * both dmg architectures work from the single arm64 runner) and drops it in
 * `resources/whisper/`; electron-builder copies that folder to the app's
 * resources, outside the asar so it stays executable.
 */

const BINARY_NAME = process.platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli';

/** Where CI stages the transcriber before packaging. */
function whisperDir(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'whisper')
    : path.join(app.getAppPath(), 'resources', 'whisper');
}

/**
 * Directory holding the bundled caption font. Handed to ffmpeg's `subtitles`
 * filter as `fontsdir`, so the export uses the committed face rather than
 * whatever the machine happens to have installed.
 */
export function captionFontsDir(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'fonts')
    : path.join(app.getAppPath(), 'assets', 'fonts');
}

/** Absolute path to the transcriber, or null when this build shipped without one. */
export function whisperBinaryPath(): string | null {
  const full = path.join(whisperDir(), BINARY_NAME);
  return fs.existsSync(full) ? full : null;
}

export interface WhisperProbe {
  ok: boolean;
  /** Upstream revision the binary was built from, stamped by CI. */
  version: string;
  path: string | null;
  error?: string;
}

/**
 * Confirm the resolved binary actually runs on this machine.
 *
 * whisper-cli has no `--version` flag, so the version comes from the
 * `VERSION` stamp CI writes next to it and the *binary* is verified by
 * making it print its usage. That distinction matters: a wrong-architecture
 * or missing-dylib build resolves and stamps fine, and only fails when
 * executed.
 */
export async function probeWhisper(): Promise<WhisperProbe> {
  const bin = whisperBinaryPath();
  const version = readVersionStamp();
  if (!bin) {
    return {
      ok: false,
      version,
      path: null,
      error: 'transcriber not found in this build',
    };
  }
  try {
    await new Promise<void>((resolve, reject) => {
      const child = spawn(bin, ['--help'], { stdio: ['ignore', 'pipe', 'pipe'] });
      let output = '';
      child.stdout.on('data', (d) => (output += d.toString()));
      child.stderr.on('data', (d) => (output += d.toString()));
      child.on('error', reject);
      child.on('close', () => {
        // The exit code is not the signal: whisper-cli exits non-zero after
        // printing its usage on some builds. Output is — a binary that
        // spawns and then dies for want of a runtime library produces
        // none, and `spawn` alone would have called that a success.
        if (output.trim().length > 0) resolve();
        else reject(new Error('the transcriber started but produced no output'));
      });
    });
    return { ok: true, version, path: bin };
  } catch (e) {
    return {
      ok: false,
      version,
      path: bin,
      error: e instanceof Error ? e.message : String(e),
    };
  }
}

function readVersionStamp(): string {
  try {
    return fs.readFileSync(path.join(whisperDir(), 'VERSION'), 'utf8').trim();
  } catch {
    return 'unknown';
  }
}
