#!/usr/bin/env bash
# Installs the tiny-voca on-device TTS engine (plain-JS model + phonemizer,
# Apache-2.0) and its packed 8 MB weights into models/tiny-voca/, where the
# Go build embeds them. Re-run `wails build` afterwards.
#
#   scripts/fetch-tiny-voca.sh            # into ./models/tiny-voca (embedded at build)
#   scripts/fetch-tiny-voca.sh --user     # into the app data dir (no rebuild needed)
#
# TINY_VOCA_REF selects the git ref of github.com/n4ze3m/tiny-voca (default: main).
# Pin it to a commit for reproducible builds.
set -euo pipefail

REF="${TINY_VOCA_REF:-main}"
REPO="https://codeload.github.com/n4ze3m/tiny-voca/tar.gz/${REF}"
HF="https://huggingface.co/n4ze3m/tiny-voca/resolve/main"
MODEL="$HF/gguf/tiny-voca-js.gguf"
# Licenses of the phonemizer data packed into the model (CMUdict and others).
DATA_LICENSES=(phonemizer/LICENSE.cmudict phonemizer/LICENSE.homograph-data)

root="$(cd "$(dirname "$0")/.." && pwd)"
dest="$root/models/tiny-voca"
if [[ "${1:-}" == "--user" ]]; then
  case "$(uname -s)" in
    Darwin) base="$HOME/Library/Application Support" ;;
    Linux)  base="${XDG_CONFIG_HOME:-$HOME/.config}" ;;
    *)      base="${APPDATA:?set APPDATA}" ;;
  esac
  dest="${EPUBREADER_DATA_DIR:-$base/EPUBReader}/models/tiny-voca"
fi

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

echo "→ tiny-voca source ($REF)"
curl -fsSL "$REPO" -o "$tmp/src.tgz"
mkdir -p "$tmp/src"
tar xzf "$tmp/src.tgz" -C "$tmp/src" --strip-components=1

echo "→ packed weights (8 MB)"
curl -fSL --progress-bar "$MODEL" -o "$tmp/tiny-voca.gguf"
magic="$(head -c 4 "$tmp/tiny-voca.gguf")"
[[ "$magic" == "GGUF" ]] || { echo "downloaded model is not a GGUF file" >&2; exit 1; }

echo "→ data licenses"
mkdir -p "$tmp/licenses"
for f in "${DATA_LICENSES[@]}"; do
  curl -fsSL "$HF/$f" -o "$tmp/licenses/$(basename "$f")"
done

rm -rf "$dest"
mkdir -p "$dest/dizione" "$dest/licenses"
cp "$tmp/src/js/tiny-voca.js" "$tmp/src/js/text.js" "$dest/"
cp "$tmp/src/js/dizione/"*.js "$dest/dizione/"
cp "$tmp/src/LICENSE" "$dest/LICENSE"
cp "$tmp/licenses/"* "$dest/licenses/"
cp "$tmp/tiny-voca.gguf" "$dest/tiny-voca.gguf"

echo "✓ installed into $dest"
ls -la "$dest"
