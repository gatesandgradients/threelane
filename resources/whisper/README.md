# whisper.cpp binary

The transcription engine is **not** committed here. The release workflow
(`.github/workflows/release.yml`) builds `whisper-cli` from a pinned upstream
revision on each platform's own runner and drops the result in this folder
just before `electron-builder` packages the app; `electron-builder.yml` copies
the folder to the app's resources so the binary can be spawned as a child
process, exactly the way the bundled ffmpeg already is.

An npm wrapper was evaluated and rejected: they either compile at install time
against the wrong ABI, or clone and build the library at runtime. Neither
survives packaging.

A local `npm run dist` therefore produces an app with captions unavailable —
`probeWhisper()` reports the binary as missing and the Captions section says
so. Populate this folder by hand (a `whisper-cli` built for your platform plus
a `VERSION` file) if you want captions in a local build.
