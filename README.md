<p align="center"><img src="build/appicon.png" width="128" height="128" alt="EPUB Reader icon"></p>

# EPUB Reader

A private, offline desktop reader for EPUB books, for Windows, macOS and Linux,
with built-in read-aloud. The narration is generated on your computer by the
small **tiny-voca** speech model, so nothing you read is ever sent anywhere.

Built with [Wails v2](https://wails.io) (Go) and React + TypeScript, following [`plan.md`](plan.md).

![EPUB Reader: library, chapter list and reading view](docs/screenshots/overview.jpg)

## Contents

- [Getting started](#getting-started)
- [Features](#features)
  - [Library](#library)
  - [Icon rail](#icon-rail)
  - [Book panel: chapters, highlights, bookmarks](#book-panel)
  - [Resizing the panels](#resizing-the-panels)
  - [Reading view](#reading-view)
  - [Page layout: scroll, one page or two pages](#page-layout-scroll-one-page-or-two-pages)
  - [Highlights](#highlights)
  - [Bookmarks](#bookmarks)
  - [Read aloud (narration)](#read-aloud-narration)
  - [Themes and typography](#themes-and-typography)
  - [Distraction-free mode](#distraction-free-mode)
  - [Keyboard shortcuts](#keyboard-shortcuts)
  - [Privacy and your data](#privacy-and-your-data)
- [Building from source](#building-from-source)
- [Releases](#releases)
- [Architecture](#architecture)
- [Status and limitations](#status-and-limitations)
- [License](#license)

---

## Getting started

### Install

Download the file for your system from the project's **Releases** page:

| System | File | Notes |
|---|---|---|
| macOS 11+ (Intel and Apple Silicon) | `EPUB-Reader-…-macos-universal.dmg` | Open the disk image and drag **EPUB Reader** to Applications. Unsigned builds: the first time, right-click the app → **Open**. |
| Windows 10/11 | `EPUB-Reader-…-windows-amd64-setup.exe` | Installs the app and, if missing, Microsoft WebView2. A `-portable.exe` that needs no install is also provided. SmartScreen may warn about an unsigned app: **More info → Run anyway**. |
| Linux (Ubuntu 24.04+, Debian 13+) | `EPUB-Reader-…-linux-amd64.deb` | `sudo apt install ./EPUB-Reader-…-linux-amd64.deb`. Other distributions: the `.tar.gz` binary needs GTK 3, WebKitGTK 4.1 and, for narration, the GStreamer “good” plugins (see [below](#no-sound-on-linux)). |

#### No sound on Linux

Narration plays through GStreamer and needs its “good” plugins. The `.deb` pulls
them in; with the `.tar.gz` or your own build you may have to install them:

```bash
sudo pacman -S gst-plugins-good              # Arch
sudo dnf install gstreamer1-plugins-good     # Fedora
sudo apt install gstreamer1.0-plugins-good   # Debian / Ubuntu
```

`gst-inspect-1.0 autoaudiosink` shows whether they are found. Restart the app afterwards.

### First steps

1. **Add books**: drag `.epub` files onto the window, or click the **Import** icon (⬇) and choose files.
2. **Open a book**: click its cover. The book panel opens on the table of contents.
3. **Read**: scroll, or use **←** / **→** to move between chapters. The app remembers your place.
4. **Listen**: press **▶** in the top bar to have the book read aloud from where you are.

Only DRM-free EPUB files can be opened. Books bought from stores that lock them
to their own apps cannot be read here.

---

## Features

### Library

![Library in list view, filtered by a search](docs/screenshots/library-list-search.jpg)

The left panel holds every book you have imported.

- **Import** by dragging `.epub` files anywhere onto the window (a "Drop EPUB files
  to import" overlay appears), with the **Import** button, or with **⌘O / Ctrl+O**.
  Several files can be imported at once.
  - Each book is **copied into the app's own folder**, so your original file is
    never modified and moving or deleting it later does no harm.
  - Importing the **same book twice** is detected by its content and reported as
    "already in library". No duplicate is created.
  - Files that are damaged, aren't EPUBs or are DRM-protected are rejected, with
    a message naming the file and the reason.
- **Covers** come from the book itself. A book without a cover gets a generated one
  with its title, in a color derived from the title (see *Letters from the Northern Coast* above).
- **Grid or list view**: the grid shows large covers; the list is compact, with a small cover, title and author.
- **Search** filters by title or author as you type.
- **Sort** by *Recently read*, *Title*, *Author* or *Progress*.
- **Progress**: every book shows how much you have read as a bar and a percentage.
  Unread books say *New*, finished books show 100%.
- **Remove a book**: right-click it → *Remove from library*. A confirmation explains
  that the book, its highlights, bookmarks and reading position will be deleted from
  the app; the original file you imported is not touched.

View mode, sort order and whether the panel is collapsed are remembered between sessions.

### Icon rail

![Library collapsed to the icon rail, sepia theme, Highlights tab](docs/screenshots/icon-rail-highlights-sepia.jpg)

Collapse the library (the panel button at its top right, or **⌘L / Ctrl+L**) to
turn it into a narrow **icon rail** and give the page more room. The rail keeps
the essentials one click away, each with a tooltip:

| Icon | Action |
|---|---|
| Books | Expand the library again |
| ⬇ | Import EPUB files |
| Grid / list | The current library view; click to expand the library |
| ⚙ (bottom) | Open the reading settings |

### Book panel

The second panel appears when a book is open. Its three tabs are at the top;
the Highlights and Bookmarks tabs show how many each one holds.

- **Chapters**: the book's table of contents as a tree (EPUB 3 navigation or
  EPUB 2 NCX). Sections with sub-entries fold open and closed with the arrow. The
  chapter you are reading is highlighted, and its branch opens automatically as
  you move through the book. Click any entry to jump there, including to a heading
  in the middle of a chapter. Books with no table of contents list their sections instead.
- **Highlights**: see [Highlights](#highlights).
- **Bookmarks**: see [Bookmarks](#bookmarks).

Hide the panel with the panel button at the left of the top bar to widen the page.
The choice is remembered.

### Resizing the panels

The borders between the library, the book panel and the page are draggable.
Hover over a border until a colored line and the resize cursor appear, then drag
it left or right.

- **Library**: 200–440 px wide. In grid view, more covers fit per row as it widens.
- **Book panel**: 250–520 px wide, so long chapter titles and highlights fit on one line.
- The page always keeps at least 420 px, and panels shrink automatically when the window gets smaller.
- **Double-click** a border to return that panel to its default width.
- **Keyboard**: press **Tab** to focus a border, then **←/→** (16 px; with Shift 64 px),
  **Home/End** for the smallest/largest width, **Enter** to reset.

The widths are remembered between sessions. With two-page layout on, a narrower
side panel leaves room for both pages.

### Reading view

The page is laid out for comfortable reading: a centered column of a comfortable
line length, justified with hyphenation, in the font, size and spacing you choose.

**Top bar**, from left to right:
- panel button (show or hide the book panel), book title and current chapter
- percentage of the whole book read
- the narration controls (see [Read aloud](#read-aloud-narration))
- **bookmark** button: filled when the visible page already has a bookmark
- **two pages** toggle (see [Page layout](#page-layout-scroll-one-page-or-two-pages))
- **Aa**: theme, font and narration settings
- **distraction-free** mode

**Bottom bar**: previous and next chapter buttons, and a progress bar for the
whole book with a tick at every chapter boundary. Click anywhere on the bar to
jump to that point in the book. The counter shows the chapter number, e.g. *1 / 4*.

**At the end of each chapter** there are *Previous* and *Next: chapter title* buttons.

**Content handling:**
- Images in the book are shown, scaled to the column width.
- **Links inside the book** (notes, cross-references, the table of contents)
  move to the right chapter and position in the app.
- **Web links** open in your normal web browser.
- The book's own fonts, colors and scripts are removed, so the theme you choose
  always applies and a book cannot run code.

**Your place is saved automatically** as you scroll: the chapter and the exact
passage at the top of the screen. When you open the book again it returns there,
even after you change the font size.

### Page layout: scroll, one page or two pages

![Two pages side by side, like an open book](docs/screenshots/two-pages.jpg)

Choose how the book is laid out in **Aa → Layout**:

| Layout | What you see | How you move |
|---|---|---|
| **Scroll** (default) | The chapter as one long column | Scroll; **←/→** change chapter |
| **One page** | One page at a time | Turn pages |
| **Two pages** | Two pages side by side with a divider, like an open book | Turn pages |

The **open-book button** in the top bar switches between two pages and your
one-page choice (Scroll or One page) in a single click.

**Turning pages** in the paged layouts:
- **→**, **Page Down** or **Space** for the next page; **←**, **Page Up** or **Shift+Space** to go back
- the **‹ ›** arrows at the sides of the page
- a **swipe on the trackpad or a turn of the mouse wheel**, one page per gesture

Turning past the last page opens the next chapter. Going back from a chapter's
first page opens the previous chapter at its *last* page. The bottom bar shows the
page inside the chapter, e.g. *1 / 4 · p. 1/2*.

Two pages need room. When the reading area is too narrow (a small window, or
both side panels open on a laptop), *Two pages* shows one page until there is
space again. Collapsing the library (⌘L) or the book panel usually makes enough
room on a laptop screen.

Your place is kept when you switch layouts, resize the window or change the
font: the passage you were reading stays on screen. Narration, bookmarks and
highlights work the same in every layout, and narration turns the page itself
when it reaches the next one.

### Highlights

![Selecting text shows highlight colors, Read aloud and Copy](docs/screenshots/selection-menu.jpg)

Select any passage with the mouse and a small menu appears next to it:

- **Five colors**: yellow, green, blue, pink and purple. Click one to highlight the selection.
- **Read aloud**: narrate just the selected sentences.
- **Copy**: copy the text.

The same menu appears when you right-click a selection.

![Bookmarks tab, and the menu of an existing highlight](docs/screenshots/bookmarks-highlight-menu.jpg)

**Clicking an existing highlight** in the text opens its menu: change its color
(the current one is circled), read it aloud, copy it, or **delete** it. Selecting
text inside an existing highlight and choosing a color recolors that highlight
instead of stacking a second one on top.

The **Highlights tab** lists every highlight in the book, newest first, with its
color, text, chapter and when it was made. Click one to jump to it (it briefly
flashes so you can find it); right-click it to recolor or delete it.

Highlights are tied to the exact characters, so they stay in place when you
change theme, font or size.

### Bookmarks

- **Add a bookmark** for the page you are on with the bookmark button in the top
  bar, **⌘D / Ctrl+D**, or *Bookmark this page* in the Bookmarks tab. To bookmark an
  exact spot, right-click in the text → *Add bookmark here*.
- The bookmark button turns **filled** when the visible page has a bookmark; click
  it again to remove that bookmark.
- Each bookmark is labeled automatically with the first words at that spot.
- The **Bookmarks tab** lists them in **reading order** (by chapter, then position),
  with the chapter and the date. Click to jump; right-click to **rename** or **delete**.

### Read aloud (narration)

![Narration playing in the dark theme: the spoken sentence is underlined and tinted](docs/screenshots/narration-dark.jpg)

The book can be read to you by **tiny-voca**, a small speech model (about 8 MB) that
runs entirely on your computer. No account, internet connection or cloud service is used.

**Starting**
- **▶ in the top bar** (or **⌘. / Ctrl+.**) reads from the top of what you see to the end of the chapter.
- **Select text → Read aloud** reads only the selected sentences, then stops.
- **Right-click in the text → Read aloud from here** starts at that sentence.
- **Click a highlight → Read aloud** reads the highlighted passage.

**While it plays**, the controls expand:

| Control | What it does |
|---|---|
| ⏸ / ▶ | Pause and resume (**⌘.**) |
| ⏮ / ⏭ | Go back or forward one sentence |
| ■ | Stop (**Esc**) |
| *2/50* | Current sentence of the passage being read |
| *1×* | Speed from 0.75× to 2×, without changing the pitch of the voice |
| *Voice F2 / M2* | The two tiny-voca voices (female, male) |

**Following along**: the sentence being spoken is tinted and underlined, and the
page scrolls to keep it in view. If you scroll by hand, the page stops following
for a moment so you can look around.

**Moving while listening**: when you scroll away from the spoken sentence, or
pick another chapter, narration carries on from the new place at the next
sentence. Turn this off in **Aa → Follow when I scroll or change chapter**
if you prefer narration to stay where it is.

Narration stops at the end of the chapter. The speed and voice you choose are remembered.

If the speech model isn't installed (for example in a build made without it),
▶ shows a short message explaining how to add it, and everything else works normally.
See [Installing the speech model](#installing-the-speech-model).

### Themes and typography

![Reading settings: theme, font, size, spacing, narration and shortcuts](docs/screenshots/settings-panel-dark.jpg)

Open the settings with **Aa** in the top bar (or ⚙ in the library or rail):

- **Theme**: *Light*, *Sepia* or *Dark*. The whole app follows, including highlight
  colors, which are toned down in the dark theme.
- **Font**: *Serif* (book-style), *Sans* (clean) or *Readable* (wide letterforms and
  extra spacing, easier for some readers, including people with dyslexia).
- **Size**: 14–30 px (also **⌘= / ⌘−**).
- **Spacing**: line height from compact to airy.
- **Layout**: Scroll, One page or Two pages (see [Page layout](#page-layout-scroll-one-page-or-two-pages)).
- **Narration**: speed, voice, and whether narration follows your scrolling. When
  you have used narration, the time it took for the first audio to start is shown here.
- **Keyboard shortcuts**: a quick reference.

All of these are saved and apply to every book.

### Distraction-free mode

| Hidden panels | Moving the pointer to the left edge |
|---|---|
| ![Distraction-free mode](docs/screenshots/focus-mode.jpg) | ![The icon rail slides in from the left edge](docs/screenshots/focus-rail-peek.jpg) |

Press **⌘B / Ctrl+B** (or the corner-brackets button at the top right) to hide both
panels and keep only the page, top bar and progress bar. The library stays one
gesture away: **move the pointer to the left edge** and the icon rail slides in;
move away and it hides again. Press **⌘B** again or **Esc** to come back.

### Keyboard shortcuts

On Windows and Linux use **Ctrl** instead of **⌘**.

| Shortcut | Action |
|---|---|
| ⌘B | Distraction-free mode on / off |
| ⌘L | Collapse / expand the library |
| ⌘O | Import EPUB files |
| ⌘D | Bookmark this page (again to remove) |
| ⌘. | Narration: play / pause |
| Esc | Stop narration, close a menu, or leave distraction-free mode |
| ← / → | Previous / next page (chapter in Scroll layout) |
| Space / Shift+Space | Next / previous page (paged layouts) |
| Page Down / Page Up | Next / previous page (paged layouts) |
| ⌘= / ⌘− | Larger / smaller text |

### Privacy and your data

- The app works **completely offline**. Books, highlights and narration never leave your computer.
- Everything is stored in one folder:
  - macOS: `~/Library/Application Support/EPUBReader`
  - Windows: `%AppData%\EPUBReader`
  - Linux: `~/.config/EPUBReader`

  It contains your imported books (`books/`), their covers (`covers/`), and a
  database (`library.db`) with reading positions, highlights, bookmarks and
  settings. Back up this folder to keep your library. Set `EPUBREADER_DATA_DIR` to
  use a different folder.
- Images or fonts that a book tries to load from the internet are not loaded.

---

## Building from source

Requires Go 1.22+, Node 18+ and the [Wails v2 CLI](https://wails.io/docs/gettingstarted/installation)
(`go install github.com/wailsapp/wails/v2/cmd/wails@v2.13.0`). On Linux also
`libgtk-3-dev` and `libwebkit2gtk-4.1-dev` (build with `-tags webkit2_41`).

```bash
scripts/fetch-tiny-voca.sh   # 1. speech engine and model → models/tiny-voca/
wails dev                    # 2. run in development (UI also at http://localhost:34115)
wails build                  # 3. production app in build/bin/
go test ./internal/...       # backend tests
```

### Installing the speech model

tiny-voca (Apache-2.0, [code](https://github.com/n4ze3m/tiny-voca),
[weights](https://huggingface.co/n4ze3m/tiny-voca)) is not stored in this repository.
`scripts/fetch-tiny-voca.sh` downloads its JavaScript engine and the packed 8 MB
weights into `models/tiny-voca/`, and `wails build` bundles them into the app.

- `scripts/fetch-tiny-voca.sh --user` installs into the app's data folder
  instead (`<data folder>/models/tiny-voca/`), which an already-built app picks
  up without a rebuild. That copy takes priority over the bundled one.
- Set `TINY_VOCA_REF` to a commit to pin the engine version.

---

## Releases

`.github/workflows/release.yml` builds all platforms on GitHub-hosted runners:

| Platform | Output |
|---|---|
| macOS (universal) | `.dmg` and zipped `.app` |
| Windows (amd64) | NSIS installer `-setup.exe` and portable `.exe` |
| Linux (amd64) | `.deb` and `.tar.gz` |

Push a tag such as `v0.1.0` (or create a release with a new tag on GitHub) and
the workflow builds all platforms and attaches the apps to that release, together
with `LICENSE`, `THIRD_PARTY_NOTICES.md` and `SHA256SUMS.txt`. The release is
published and marked as latest. Tags with a hyphen, such as `v0.2.0-beta.1`, are
marked as prereleases instead. If any platform fails to build, nothing is attached,
so a release never ships with apps missing. Fix the problem and release a new tag. Running the workflow by hand only builds the files and attaches them
to the run. Tests run first, and the speech model is downloaded once and bundled
into every build.

Optional repository settings:
- Variables: `TINY_VOCA_REF` (commit to pin tiny-voca to) and `TINY_VOCA_GGUF_SHA256`
  (checksum the weights must match).
- macOS signing and notarization secrets: `MAC_CERT_P12` (base64 Developer ID
  certificate), `MAC_CERT_PASSWORD`, `MAC_SIGN_IDENTITY`, `APPLE_ID`,
  `APPLE_TEAM_ID`, `APPLE_APP_PASSWORD`. Without them the macOS build is
  unsigned. Windows builds are unsigned.

---

## Architecture

```
main.go                     Wails app: binds the services, embeds frontend/dist and models/
build/appicon.png           app icon (1024 px); Wails generates the macOS .icns from it
build/windows/icon.ico      Windows icon (16–256 px); build/linux/icon.png for Linux
internal/epub               EPUB parsing (container, OPF, spine, nav/NCX, cover, DRM check)
                            and chapter rendering (sanitizing, resource and link rewriting)
internal/store              SQLite (modernc.org/sqlite, pure Go) and migrations
internal/services           Bound services: Library, Book, Highlight, Bookmark, Progress,
                            Settings, TTS; asset middleware for /epub/, /covers/, /tts/
frontend/src
  App.tsx                   layout states, navigation, shortcuts, drag and drop
  components/               LibrarySidebar (+ icon rail), BookSidebar, ReadingSurface, SettingsPanel
  lib/textmap.ts            DOM ↔ text-offset mapping (highlights, bookmarks, narration)
  tts/                      narration player, Web Worker and tiny-voca loader
```

Reading positions, highlights and narrated sentences are stored as character
offsets into a chapter's text (UTF-16, as the browser counts), so they survive
re-rendering and font changes.

**Narration.** The Go `TTS` service owns the narration: it splits the chapter
into sentences, keeps the queue and playback state, allows at most 2 sentences to
be prepared ahead, and emits `tts:state`, `tts:sentence`, `tts:ended` and
`tts:error` events. Speech is generated by tiny-voca's dependency-free JavaScript
engine inside a Web Worker of the app window, with no Python, Node or native
runtime to ship. The window plays the audio with Web Audio and tells Go when each
sentence ends, and Go moves to the next one. Only the window that started the
narration plays it. If background workers are unavailable, generation falls back
to the main thread.

---

## Status and limitations

Implemented: the MVP and v1 scope of the plan (§5, §6, §9).

Not yet:
- v2 items: searching inside a book, reading statistics, exporting highlights, sync hooks.
- Pausing narration automatically when the app is in the background.
- Code signing for Windows; macOS signing and notarization only run once the secrets above are configured.
- An AppImage package for Linux (a `.deb` and `.tar.gz` are provided).
- Narration does not continue into the next chapter.

About the screenshots: they were taken from a development build with sample books
generated for the purpose. The narration screenshot shows the real playback
interface, but the audio during that capture came from a stand-in test engine,
not tiny-voca.

---

## License

EPUB Reader is released under the [MIT License](LICENSE). Copyright © 2026 Ivan Marinkovic.

The MIT License covers this project's own code, artwork and documentation. The
app also includes third-party components that keep their own licenses:

| Component | License | Where |
|---|---|---|
| Wails, go-webview2, go-humanize, go-isatty, uniseg, go-strftime and others | MIT | compiled into the app |
| modernc.org/sqlite and libc, golang.org/x/net and x/sys, google/uuid, pkg/errors, bigfft | BSD-3-Clause | compiled into the app |
| React, React DOM, scheduler | MIT | bundled frontend |
| tiny-voca engine and weights | Apache-2.0 | bundled by `fetch-tiny-voca.sh` |
| Phonemizer data in the model (from the CMU Pronouncing Dictionary and others) | BSD-style / see license files | bundled by `fetch-tiny-voca.sh` |

All of them allow use in an MIT project and in commercial distribution, provided
their notices are included. That's what [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)
is for. It is generated by `scripts/gen-notices.sh` and checked in CI. The app
also shows all license texts under **Settings → About & licenses**, and the
Linux packages install them under `/usr/share/doc/epub-reader/`.
