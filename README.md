# EPUB Reader

Offline, cross-platform desktop EPUB reader with on-device narration — built
with Wails v2 (Go) + React/TypeScript, per [`plan.md`](plan.md).

## Features

- **Library sidebar**: grid/list views, search by title/author, sort (recent, title,
  author, progress), import with drag-and-drop or the file picker (⌘/Ctrl+O), remove books.
  Collapses to a 52 px **icon rail** (Library, Import, view, Settings) with tooltips.
- **Book sidebar** with tabs:
  - **Chapters** — EPUB 3 `nav.xhtml` or EPUB 2 NCX as a collapsible tree, current chapter marked.
  - **Highlights** — newest first, with color, snippet, chapter and time; click to jump,
    right-click to recolor or delete.
  - **Bookmarks** — reading order; click to jump, right-click to rename or delete.
- **Reading surface**: top bar (title, chapter, progress %, narration controls,
  bookmark, font & theme, distraction-free) and a clickable progress bar with chapter ticks.
  Light / sepia / dark themes, serif / sans / readable fonts, size and spacing.
  Book CSS and scripts are stripped so themes apply consistently; internal links
  navigate in-app, external links open in the OS browser.
- **Narration (tiny-voca, on-device)**: play from the current position, or select
  text → *Read aloud*. Pause / resume / stop, skip by sentence, 0.75×–2× speed, voices
  F2 / M2. The narrated sentence is highlighted and kept in view; scrolling away or
  changing chapter while playing continues from the new place at the next sentence
  (toggle in settings). No network access.
- **Persistence** (SQLite): reading position, highlights, bookmarks, UI settings.
- **Distraction-free** (⌘/Ctrl+B): both sidebars hidden; the icon rail slides in when
  the pointer reaches the left edge.

Shortcuts: ⌘B focus · ⌘L library · ⌘O import · ⌘D bookmark · ⌘. play/pause ·
Esc stop · ←/→ chapter · ⌘= / ⌘− font size (Ctrl on Windows/Linux).

## Setup

Requires Go 1.22+, Node 18+, and the [Wails v2 CLI](https://wails.io/docs/gettingstarted/installation).

```bash
scripts/fetch-tiny-voca.sh   # installs the TTS engine + 8 MB weights into models/tiny-voca/
wails dev                    # development (browser UI also at http://localhost:34115)
wails build                  # production binary in build/bin/
go test ./internal/...       # backend tests
```

Without step 1 the app works fully, but narration reports that the model is not
installed. `scripts/fetch-tiny-voca.sh --user` installs into the app data directory
instead, which needs no rebuild (it takes precedence over the embedded copy).

## Releases

`.github/workflows/release.yml` builds on GitHub-hosted runners:

| Platform | Output |
|---|---|
| macOS (universal) | `.dmg` and zipped `.app` |
| Windows (amd64) | NSIS installer `-setup.exe` and portable `.exe` |
| Linux (amd64) | `.deb` (Ubuntu 24.04+ / Debian 13+) and `.tar.gz` |

Push a tag such as `v0.1.0` to build and publish a **draft** GitHub Release with
`SHA256SUMS.txt`. Tags with a hyphen, such as `v0.2.0-beta.1`, are marked as prereleases.
Running the workflow by hand only builds the files and attaches them to the run.
Tests run first, and the tiny-voca engine is downloaded once and bundled into every build.

Optional repository settings:
- Variables: `TINY_VOCA_REF` (a commit to pin tiny-voca to) and
  `TINY_VOCA_GGUF_SHA256` (checksum the weights must match).
- macOS signing and notarization secrets: `MAC_CERT_P12` (base64 Developer ID
  certificate), `MAC_CERT_PASSWORD`, `MAC_SIGN_IDENTITY`, `APPLE_ID`, `APPLE_TEAM_ID`,
  `APPLE_APP_PASSWORD`. Without them the macOS build is unsigned, so users must
  right-click → Open the first time. Windows builds are unsigned.

Data lives in the OS config dir (`~/Library/Application Support/EPUBReader`,
`%AppData%\EPUBReader`, `~/.config/EPUBReader`); override with `EPUBREADER_DATA_DIR`.
Imported books are copied there, so the originals are never modified.

## Architecture

```
main.go                     Wails app: binds services, embeds frontend/dist and models/
internal/epub               EPUB parsing (container, OPF, spine, nav/NCX, cover, DRM check)
                            and chapter rendering (sanitize, rewrite resource URLs/links)
internal/store              SQLite (modernc.org/sqlite, pure Go) + migrations — schema from plan §7
internal/services           Bound services: Library, Book, Highlight, Bookmark, Progress,
                            Settings, TTS; asset middleware for /epub/, /covers/, /tts/
frontend/src
  App.tsx                   layout states, navigation, shortcuts, drag & drop
  components/               LibrarySidebar (+ IconRail), BookSidebar, ReadingSurface, SettingsPanel
  lib/textmap.ts            DOM ↔ text-offset mapping (highlights, bookmarks, TTS ranges)
  tts/                      player (controller.ts), worker + tiny-voca loader
```

Positions, highlights and TTS sentences are stored as character offsets into a
chapter's text (UTF-16, as the DOM counts), so they survive re-rendering and theme changes.

**Narration (plan §5.3 / open question "pure-Go vs sidecar").** The Go `TTS` service
owns the narration loop: it splits the chapter into sentences, keeps the queue and
playback state, caps look-ahead at 2 sentences, and emits `tts:state`,
`tts:sentence`, `tts:ended`, `tts:error`. Inference runs in tiny-voca's own
dependency-free JavaScript engine, inside a **Web Worker of the app's web view**,
which acts as the sidecar. That keeps everything on-device with no Python, Node or
native runtime to ship. Go serves the engine and weights from `/tts/`. The worker
returns PCM, the web view plays it with Web Audio and calls `TTS.SentenceDone`, and
Go advances. Only the window that started the narration plays it. If module workers
are unavailable, synthesis falls back to the main thread.

## Status vs. plan

Implemented: MVP and v1 scope (§9), i.e. everything in §5 and §6.

Not done yet:
- v2 items: in-book full-text search, reading statistics, highlight export, sync hooks.
- Pausing narration when the app is backgrounded (§10 mitigation).
- CI packaging / notarization (§10).
- Narration stops at the end of a chapter (as §5.3 specifies); it does not continue to the next one.
