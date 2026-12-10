# Product Requirements Document (PRD)

## EPUB Reader — Wails + React Desktop App with On-Device TTS

| Field | Value |
| --- | --- |
| Document version | 0.1 (draft) |
| Status | For review |
| Date | 2026-12-10 |
| Author | Product & Engineering |
| Target platforms | Windows 10/11, macOS (Intel + Apple Silicon), Linux (AppImage/deb) |

---

## 1. Overview

This product is a cross-platform desktop EPUB reader built with the **Wails** framework (Go backend + web frontend) and **React + TypeScript** for the UI. It is offline-first and ships with an embedded **tiny-voca** small language model that powers on-device text-to-speech (TTS) narration.

The reading surface is flanked by two left-side panels: a primary **Library sidebar** (collapsible to an icon rail) and a secondary **Book sidebar** that appears when a book is open and switches between **Chapters (TOC)**, **Highlights**, and **Bookmarks** via tabs at its top.

The document is written for a mixed audience — product stakeholders reviewing scope and an engineering team building the app — and is intentionally concise (~1,500 words).

## 2. Problem & Solution

**Problem.** Existing desktop EPUB readers are fragmented: some have great reading UX but weak libraries, some have cloud TTS that raises privacy and offline-use concerns, and almost none integrate a modern on-device LLM for narration without sending book text to a server. Readers who want a clean, private, cross-platform desktop experience with built-in read-aloud have no good single option.

**Solution.** A lightweight Wails desktop app that bundles the EPUB parsing, library management, reading surface, and a tiny-voca LLM inference runtime so that everything — including narration — runs locally. The dual-sidebar design keeps the library one click away while letting readers drill into the current book's structure, highlights, or bookmarks without leaving the reading flow.

## 3. Goals & Non-Goals

**Goals**

- Ship a single cross-platform binary for Windows, macOS, and Linux.
- Provide a clean, collapsible library sidebar that collapses to an icon-only rail.
- Open a per-book secondary sidebar with tabbed access to Chapters, Highlights, and Bookmarks.
- Deliver on-device TTS narration via the embedded tiny-voca model, with no network calls.
- Persist reading progress, highlights, and bookmarks locally.
- Cold-start the app in under 2 seconds and produce first TTS audio in under 800 ms.

**Non-Goals (MVP)**

- No DRM circumvention; the app only opens DRM-free EPUB files.
- No cloud sync of library, highlights, or bookmarks.
- No EPUB authoring or editing.
- No mobile (iOS/Android) build in MVP; noted as future scope only.
- No LLM features beyond TTS (no summarization, translation, or Q&A) in MVP.

## 4. Personas & Key Use Cases

**Persona A — Student (Sara).** Reads textbook chapters on a laptop, highlights passages, and listens to chapters aloud while commuting. Needs fast chapter navigation and persistent highlights.

**Persona B — Casual reader (Mark).** Keeps a growing library and wants it one click away but wants maximum reading area when focused. Uses the icon-rail collapse to reclaim screen space.

**Persona C — Researcher (Lin).** Opens many books, cross-references bookmarks, and uses TTS to proof-read long passages. Relies on the Bookmarks tab and sentence-level TTS highlight tracking.

**Primary use cases**

1. Import an EPUB → it appears in the library → open it → the book sidebar opens to the TOC tab.
2. While reading, switch the book sidebar tab to Highlights to see and jump to saved highlights.
3. Select text → choose "Read aloud" → tiny-voca narrates while the current sentence is visually highlighted.
4. Collapse the library sidebar to the icon rail to maximize reading area; expand it again from the rail.

## 5. Feature Specs

### 5.1 Library Sidebar (primary, collapsible)

- Persistent left panel listing all imported books with cover thumbnail, title, author, and reading progress.
- Two view modes: **grid** (covers) and **list** (compact rows).
- **Collapse behavior**: collapsing the sidebar reduces it to a vertical icon rail (~48 px wide) showing icons for Library, Import, Settings (and the active view). Hovering an icon shows a tooltip; clicking Library re-expands.
- **Import**: drag-and-drop `.epub` files or use the Import icon; files are copied into the app's data directory and metadata is extracted.
- **Search & sort**: search by title/author, sort by recent / title / author / progress.
- State (collapsed/expanded, view mode, sort) is persisted across sessions.

### 5.2 Reader + Book Sidebar (secondary, tabbed)

- When a book is opened from the library, the **Book sidebar** slides in to the right of the library sidebar (or replaces it if the library is collapsed to the rail).
- The Book sidebar has **three tabs at its top**: **Chapters**, **Highlights**, **Bookmarks**.
- **Chapters tab**: renders the EPUB navigation document (NCX / nav.xhtml) as a collapsible tree. Selecting an entry scrolls the reader to that anchor and updates reading position.
- **Highlights tab**: lists all highlights for the current book, newest first, each with a snippet, color, chapter, and timestamp. Clicking a highlight jumps to it; right-click offers delete and color change.
- **Bookmarks tab**: lists user-created bookmarks (position + optional label), sorted by reading order. Clicking jumps to the bookmark.
- The **reading surface** occupies the remaining width, with a top bar (book title, progress %, TTS control, font/theme button) and a bottom progress bar.
- The Book sidebar can be hidden via a toggle (shortcut `Cmd/Ctrl+B`) to enter a distraction-free mode; the library rail remains accessible.

### 5.3 tiny-voca TTS (on-device narration)

- An embedded **tiny-voca** small language model performs text-to-speech fully on-device.
- **Entry points**: (a) select text → context menu "Read aloud"; (b) play button in the top bar reads from the current scroll position to the end of the chapter.
- **Controls**: play / pause / stop, skip forward/back by sentence, speed control (0.75x–2x), voice selection if multiple tiny-voca voices are bundled.
- **Visual sync**: the sentence currently being narrated is highlighted in the reading surface; auto-scroll keeps the narrated sentence in view.
- **Behavior on navigation**: if the user manually scrolls or clicks a chapter while playing, narration continues from the new position at the next sentence boundary (configurable).
- **Resource limits**: inference runs on a background goroutine with a capped queue; long chapters are streamed sentence-by-sentence to keep memory bounded.
- No book text ever leaves the machine; no network permission is required for TTS.

## 6. UX & Screen States

Sidebar visibility matrix:

| State | Library sidebar | Book sidebar | Reading surface |
| --- | --- | --- | --- |
| Library only (no book open) | Expanded | Hidden | Empty / placeholder |
| Library only, collapsed | Icon rail | Hidden | Empty / placeholder |
| Book open, both expanded | Expanded | Expanded (tabbed) | Visible |
| Book open, library collapsed | Icon rail | Expanded (tabbed) | Visible (max width) |
| Book open, distraction-free | Hidden | Hidden | Full width |

Text wireframe — book open, both sidebars expanded:

```
+--------+------------------+--------------------------------+
| Library| Book sidebar     |  [Title]  42%   [▶ TTS] [⚙]   |
| grid   | [Chapters|Hil|BM]|  ----------------------------  |
| [b1]   | > Part 1         |                                |
| [b2] ► |   > Ch 1         |   Chapter body text...         |
| [b3]   |   > Ch 2         |   [highlighted sentence ◀ TTS] |
|        |   > Ch 3         |   more text...                 |
| [+]    |                  |                                |
+--------+------------------+--------------------------------+
```

Text wireframe — library collapsed to icon rail:

```
+--+------------------+--------------------------------+
|📚| [Chapters|Hil|BM]|  [Title]  42%   [▶ TTS] [⚙]   |
|📥| > Part 1         |  ----------------------------  |
|⚙ |   > Ch 1         |   Chapter body text...         |
|  |   > Ch 2         |                                |
+--+------------------+--------------------------------+
```

## 7. Technical Architecture

**Stack.** Wails v2 (Go 1.22+) as the desktop shell and IPC host; React 18 + TypeScript + Vite as the frontend; SQLite (via `modernc.org/sqlite`, pure-Go) for local persistence; the tiny-voca runtime invoked from Go.

**Frontend component tree (sketch).**

```
<App>
  <LibrarySidebar>          // collapsible -> IconRail
    <BookGrid /> | <BookList />
    <ImportDropzone />
  </LibrarySidebar>
  <ReaderArea>
    <BookSidebar>           // secondary, tabbed
      <Tabs: Chapters | Highlights | Bookmarks />
      <ChapterTree /> | <HighlightList /> | <BookmarkList />
    </BookSidebar>
    <ReadingSurface>
      <TopBar (progress, TTS, theme) />
      <ChapterView />
      <ProgressBar />
    </ReadingSurface>
  </ReaderArea>
  <TTSController />         // global, subscribes to playback state
</App>
```

**IPC boundary (Wails bindings).** Frontend calls Go via typed bindings; Go pushes events via `runtime.EventsEmit`.

| Direction | Method / Event | Purpose |
| --- | --- | --- |
| FE → BE | `Library.Import(files)` | Copy & index EPUBs |
| FE → BE | `Library.List()` | Return library entries |
| FE → BE | `Book.Open(id)` | Parse EPUB, return manifest + spine |
| FE → BE | `Book.GetChapter(href)` | Return rendered chapter HTML |
| FE → BE | `Highlight.Save/Delete` | Persist highlights |
| FE → BE | `Bookmark.Save/Delete` | Persist bookmarks |
| FE → BE | `Progress.Save` | Persist reading position |
| FE → BE | `TTS.Play(text|position)` | Start narration |
| FE → BE | `TTS.Pause/Resume/Stop/Skip` | Playback control |
| BE → FE | `tts:sentence` | Push current sentence index for highlight |
| BE → FE | `tts:ended` | Narration finished |

**Key Go services.**

- `LibraryService` — imports, indexes, stores covers (extracted from EPUB metadata), manages the data directory.
- `BookService` — parses EPUB (OPF, NCX/nav.xhtml), resolves spine, renders chapter HTML, resolves anchors.
- `HighlightService` / `BookmarkService` / `ProgressService` — CRUD against SQLite.
- `TTSController` — owns the tiny-voca inference loop, sentence segmentation, audio output, and event emission; enforces the resource caps in §5.3.

**SQLite schema (sketch).**

```sql
CREATE TABLE books (
  id INTEGER PRIMARY KEY,
  title TEXT, author TEXT, cover_path TEXT,
  source_path TEXT, imported_at INTEGER,
  last_read_at INTEGER, progress REAL
);
CREATE TABLE chapters (
  id INTEGER PRIMARY KEY,
  book_id INTEGER, order_index INTEGER,
  href TEXT, title TEXT
);
CREATE TABLE highlights (
  id INTEGER PRIMARY KEY,
  book_id INTEGER, chapter_id INTEGER,
  anchor TEXT, text TEXT, color TEXT,
  created_at INTEGER
);
CREATE TABLE bookmarks (
  id INTEGER PRIMARY KEY,
  book_id INTEGER, chapter_id INTEGER,
  anchor TEXT, label TEXT, created_at INTEGER
);
CREATE TABLE progress (
  book_id PRIMARY KEY, chapter_id INTEGER,
  anchor TEXT, percent REAL, updated_at INTEGER
);
CREATE TABLE settings (
  key PRIMARY KEY, value TEXT
);
```

**tiny-voca integration.** The model weights and runtime are bundled as app resources. Inference is driven by the `TTSController` in Go (or a sidecar process if the chosen runtime requires it); audio is streamed to the OS audio backend. The frontend never touches raw model weights — it only issues play/control commands and listens for `tts:*` events.

## 8. Success Metrics

- **TTS first-audio latency**: under 800 ms from `TTS.Play` to first audible sample (p95).
- **Cold start**: app window interactive in under 2 s on a mid-range laptop.
- **Crash-free sessions**: above 99% over a 7-day rolling window post-launch.
- **MVP feature completion**: 100% of MVP scope (§9) shipped and verified on all three platforms.
- **Reader retention**: median returning readers complete at least 3 reading sessions in week 1.
- **TTS adoption**: at least 30% of active readers trigger TTS at least once per week.

## 9. Roadmap

| Milestone | Scope | Target |
| --- | --- | --- |
| **MVP** | Library sidebar (grid/list, collapse to rail, import), reader surface, Book sidebar with Chapters tab only, tiny-voca TTS (play/pause/speed/sentence highlight), progress persistence. | First cross-platform build on Win/macOS/Linux. |
| **v1** | Highlights tab + highlight persistence, Bookmarks tab + bookmark persistence, reading themes (sepia/dark), keyboard shortcuts, font size/family controls. | Public beta. |
| **v2** | Full-text search within a book, reading statistics, export highlights (Markdown/JSON), sync hooks (interface only, no cloud in build), accessibility audit. | Stable release. |

## 10. Risks & Mitigations

| Risk | Impact | Mitigation |
| --- | --- | --- |
| tiny-voca model bundle inflates installer size | Large download, slow install | Quantize/compress weights; ship one default voice; offer extra voices as optional download post-install. |
| EPUB spec fragmentation (DRM, malformed files, odd NCX) | Failed opens, broken TOC | Use a battle-tested EPUB parser; validate on import; surface a clear error and still open parseable chapters. |
| TTS audio quality below user expectations | Low TTS adoption | Tune default voice/speed; allow voice selection; collect feedback in v1 to guide model tuning. |
| Wails framework version churn | Build breakage | Pin Wails version; maintain a thin adapter layer over `runtime.*` calls; track Wails release notes. |
| On-device inference CPU/battery cost | Poor laptop battery life | Cap inference concurrency, stream sentence-by-sentence, pause TTS when the app is backgrounded. |
| Cross-platform packaging edge cases (notarization, AppImage) | Release delays | Start CI packaging early in MVP; automate notarization for macOS; test on clean VMs per OS. |

## 11. Appendix

**Glossary**

- **Wails** — Go framework for building desktop apps with web frontends; exposes Go functions to the frontend via bindings and events.
- **tiny-voca** — A small language model used here for on-device text-to-speech narration.
- **EPUB** — Open e-book standard; a ZIP archive of XHTML chapters plus OPF/NCX/nav metadata.
- **IPC** — Inter-process communication; in Wails, the typed bindings and event bus between Go and the web frontend.

**Open questions**

- Exact tiny-voca runtime (pure-Go vs. sidecar) — to be decided in the MVP spike.
- Whether to support EPUB 2 (NCX) and EPUB 3 (nav.xhtml) symmetrically or EPUB 3-first.
- Default keyboard shortcut set and whether to support user remapping in v1.
- Whether the icon rail should also surface a "recent books" quick-access row.
