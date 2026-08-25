#!/usr/bin/env bash
# Build whisper.cpp's CLI from a pinned upstream revision and stage it in
# resources/whisper/ for electron-builder to package.
#
# One script for all three runners so the flags cannot drift between them.
# Called by .github/workflows/release.yml; safe to run locally if you want
# captions in a development build.
set -euo pipefail

# Pinned so a release is reproducible, and so an upstream regression can
# never land in a Threelane build without this line changing.
WHISPER_REF="v1.9.2"
WHISPER_SHA="306c88f4d1286aec1bf96e544632897886af5501"

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
dest="$repo_root/resources/whisper"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

src="$work/whisper.cpp"
git clone --filter=blob:none --no-checkout https://github.com/ggml-org/whisper.cpp "$src"
git -C "$src" checkout "$WHISPER_SHA"

cmake_args=(
  -DCMAKE_BUILD_TYPE=Release
  # Static: one self-contained executable, so there is no sibling .dll/.so
  # to package and no loader path to get wrong inside an app bundle.
  -DBUILD_SHARED_LIBS=OFF
  # Without this ggml compiles with -march=native, baking the runner's own
  # CPU features into the binary — it then crashes on older user machines.
  -DGGML_NATIVE=OFF
  -DWHISPER_BUILD_TESTS=OFF
  -DWHISPER_BUILD_SERVER=OFF
)

case "$(uname -s)" in
  Darwin)
    # The release workflow builds both dmg architectures on a single arm64
    # runner, so the binary has to carry both slices itself.
    cmake_args+=(
      "-DCMAKE_OSX_ARCHITECTURES=arm64;x86_64"
      -DCMAKE_OSX_DEPLOYMENT_TARGET=11.0
      # Metal's shader library is embedded as source rather than shipped as
      # a sidecar .metallib: an external one would need packaging and a
      # runtime lookup, and would not be architecture-neutral.
      -DGGML_METAL=ON
      -DGGML_METAL_EMBED_LIBRARY=ON
    )
    built="bin/whisper-cli"
    out="whisper-cli"
    ;;
  Linux)
    built="bin/whisper-cli"
    out="whisper-cli"
    ;;
  *)
    # MSYS/MINGW — GitHub's windows runner, driven through bash.
    built="bin/Release/whisper-cli.exe"
    out="whisper-cli.exe"
    ;;
esac

cmake -S "$src" -B "$src/build" "${cmake_args[@]}"
cmake --build "$src/build" --config Release -j 4 --target whisper-cli

mkdir -p "$dest"
cp "$src/build/$built" "$dest/$out"
chmod +x "$dest/$out" || true
printf '%s (%s)\n' "$WHISPER_REF" "$WHISPER_SHA" > "$dest/VERSION"
echo "staged $dest/$out"

if [ "$(uname -s)" = "Darwin" ]; then
  # Fail the build rather than ship a single-architecture binary, which
  # would crash on exactly half of the macOS downloads.
  lipo -info "$dest/$out"
  lipo -info "$dest/$out" | grep -q arm64
  lipo -info "$dest/$out" | grep -q x86_64
fi
