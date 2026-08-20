# Changelog

All notable changes to Threelane will be listed here. This file
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). When
cutting a release, the release workflow picks the topmost `## [x.y.z]`
section and uses it verbatim as the GitHub Release body.

## [Unreleased]

### Editor

- **Closed captions.** A project-wide **Captions** toggle in the right-hand
  rail transcribes the recording's narration on-device and shows the cues
  on the preview exactly as they will appear in the export. Nothing is
  uploaded: transcription runs as a local whisper.cpp child process, the
  way the bundled ffmpeg already does.
  - Cues are paced for short-form video — three to five words, at most two
    twenty-character lines, clearing during pauses in speech.
  - Captions respect timeline cuts. A cue spanning a cut is split around
    it and the surviving words stay on the moments they were spoken.
  - Each scene is captioned from the audio source that scene actually
    plays, and only tracks a scene uses are transcribed.
  - Near-silent tracks are skipped rather than transcribed, so the model
    can't hallucinate sentences over dead air and have them burned in.
  - The transcript sits behind an **Edit transcript** button, which turns
    the whole rail over to the cues — full height, correctable in place,
    with **Transcribe again** alongside them. Corrections save as they are
    typed, are stored with the project apart from the raw transcript, and
    survive reopening.
  - Transcription is non-blocking and cancellable; only the export button
    waits on it. A failing track doesn't cost the tracks that succeeded.
  - Captions are burned into the pixels per scene, as one more filter node
    in each scene's existing graph. The concat step stays a stream copy —
    turning captions on doesn't add a second full transcode.
  - Projects recorded before this release open unchanged, with captions
    off and no migration.

### Distribution

- **whisper.cpp** is built from a pinned upstream revision on each
  platform's release runner and shipped as an unpacked resource beside the
  app (macOS universal, so both dmg architectures work). The ~142 MB
  English-only model is **not** bundled — it downloads on first opt-in,
  is checksum-verified and resumable, and is then shared by every project
  and available offline.
- **A caption font is committed to the repository** and pointed at
  explicitly by both the preview canvas and the subtitle renderer, so the
  same project renders identically on macOS, Windows, and Linux.

### Internal

- New top-level `shared/` directory, compiled by both the renderer and the
  main-process TypeScript configurations. It holds the caption timing and
  styling logic that the preview and the exporter both consume — one copy,
  so the two cannot drift.
- **Vitest** added as the project's test runner, with 59 tests covering
  cue chunking, cut-splitting, scene-local rebasing, subtitle text
  generation, correction handling, and the silence check.

## [0.2.1] - 2026-04-25

Linux support lands alongside two export-path fixes caught while
smoke-testing v0.2.0.

### Editor

- **Fixed export crash on scenes with cursor-follow enabled.** The
  v0.2.0 exporter sub-sampled each follow block at 200 ms ticks and
  built one `split`+`trim`+`scale`+`overlay` sub-chain per sample —
  long follow scenes blew that out to 5000+ filters plus a
  thousand-way `split`, exhausting ffmpeg's filter-graph allocator
  mid-render with `Failed to configure output pad on Parsed_scale_N
  / Error reinitializing filters / Resource temporarily unavailable`.
  Replaced the per-sample fanout with one `scale` + one `overlay`
  per zoom-clip block; cursor waypoints now drive the overlay's x/y
  via an in-chain `sendcmd`, riding the 30 fps scaled-video stream so
  commands fire at output frame rate. Filter count is now linear in
  zoom clips (typically ≤10), not in sample count, and panning reads
  smoother than v0.2.0 since every output frame gets its own position.
- **Circular bubble in exported MP4.** The editor preview already
  rendered the picture-in-picture bubble as a circle; the exporter
  had been leaving it square. Now uses a `geq`-painted alpha mask so
  exported videos match the preview, including the ~2 px white ring
  border the preview draws.

### Distribution

- **Linux AppImage (x64)** added to the release matrix. Single-file
  portable binary — `chmod +x Threelane-<version>.AppImage` and run.
  No code signing on Linux (not a convention). On Wayland sessions
  (Ubuntu 22+, Fedora 36+) screen capture goes through
  xdg-desktop-portal, so users see a "pick a screen" prompt once per
  session; X11 sessions capture silently. Cursor tracking works on
  both.

## [0.2.0] - 2026-04-23

First cross-platform release. macOS (arm64 + x64) and Windows (x64)
installers are built by GitHub Actions on tag push.

### Editor

- **Zoom lane** — drop per-clip zoom effects directly on a dedicated
  timeline lane. Drag either edge to resize, drag the body to move.
  Each clip carries its own zoom factor and follow-cursor toggle,
  replacing the old per-scene zoom model.
- **Trim lane** — mark cut ranges on their own lane. The preview
  playhead skips them, and the exporter omits them from the output MP4
  by pre-splitting the scene into trim-free sub-scenes. Zoom clips are
  clamped or dropped to match the surviving ranges.
- **Scene-level cursor follow** with exponential smoothing (α = 0.25)
  for motion continuity across zoom transitions; per-clip follow
  overrides the scene default.
- **Timeline alignment** — the ruler, scene blocks, zoom/trim pills,
  and the playhead now share the same horizontal coordinate system.
  Clicking a ruler tick seeks to exactly where the scene block
  underneath it starts.
- **Monitor volume + mute** in the transport bar. Preview-only — the
  exported MP4 is unaffected. Level and mute state persist in
  localStorage so the editor reopens at the same level next session.
- Renamed the transport "Delete scene" button to **Delete split** —
  it only ever removed the selected split, not the whole scene record.
- Fixed cursor tracking on multi-display setups — samples are now
  anchored to the correct display bounds rather than the primary
  display.

### Mobile companion

- **Front / back camera flip** button on the phone preview. Swaps
  `facingMode` and uses `RTCRtpSender.replaceTrack` so the laptop's
  live preview keeps flowing without renegotiating the peer
  connection. Disabled during recording (MediaRecorder is welded to
  its original tracks).

### Distribution

- **GitHub Actions release workflow** builds macOS and Windows
  installers on every `v*` tag push. Aggregates artifacts into a
  draft GitHub Release for manual review before publishing.
  `workflow_dispatch` is available for pipeline smoke-tests without
  tagging a release.
- Windows NSIS installer (x64), with directory picker and Start-menu
  shortcut. **Unsigned** — SmartScreen will warn on first launch
  until an EV cert is in place; click "More info → Run anyway".
- macOS bundles remain ad-hoc signed — users right-click → Open on
  first launch, after which TCC remembers camera/mic permission.

## [0.1.0] - Initial prototype

Single-platform macOS build, local electron-builder only. Screen +
multi-cam recording, per-input file storage, and the initial editor
with per-scene zoom. Tracked informally before this changelog existed.
