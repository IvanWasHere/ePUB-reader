import { useCallback, useEffect, useRef, useState } from 'react'
import { EventsOn, OnFileDrop, OnFileDropOff } from '../wailsjs/runtime/runtime'
import {
  Book, BookEntry, Bookmark, BookmarkItem, ChapterContent, Highlight, HighlightColor, HighlightItem, ImportResult, Library,
  OpenedBook, Progress, TTS, errorMessage,
} from './api'
import { useSettings } from './settings'
import { ttsPlayer, useTTS } from './tts/controller'
import { hasMod, isTyping, modKey } from './lib/keys'
import { LibrarySidebar } from './components/LibrarySidebar'
import { BookSidebar, NavTarget } from './components/BookSidebar'
import { PendingTarget, ReadingSurface, SurfaceHandle } from './components/ReadingSurface'
import { LicensesDialog, SettingsPanel } from './components/SettingsPanel'
import { IconImport } from './components/Icons'
import { ResizeHandle } from './components/ResizeHandle'
import { DEFAULTS } from './settings'

interface Toast { id: number; text: string }

// Panel width limits (px). The reading area always keeps READING_MIN.
const LIB_MIN = 200, LIB_MAX = 440
const BOOK_MIN = 250, BOOK_MAX = 520
const RAIL_W = 52
const READING_MIN = 420

export default function App() {
  const { settings, loaded, update } = useSettings()
  const [books, setBooks] = useState<BookEntry[]>([])
  const [loadingBooks, setLoadingBooks] = useState(true)
  const [book, setBook] = useState<OpenedBook | null>(null)
  const [chapter, setChapter] = useState<ChapterContent | null>(null)
  const [chapterError, setChapterError] = useState('')
  const [target, setTarget] = useState<PendingTarget | null>(null)
  const [highlights, setHighlights] = useState<HighlightItem[]>([])
  const [bookmarks, setBookmarks] = useState<BookmarkItem[]>([])
  const [focusMode, setFocusMode] = useState(false)
  const [railPeek, setRailPeek] = useState(false)
  // Widths while a separator is being dragged (saved to settings on release).
  const [liveLibW, setLiveLibW] = useState<number | null>(null)
  const [liveBookW, setLiveBookW] = useState<number | null>(null)
  const [winW, setWinW] = useState(window.innerWidth)
  useEffect(() => {
    const onResize = () => setWinW(window.innerWidth)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  const [settingsAnchor, setSettingsAnchor] = useState<DOMRect | null>(null)
  const [toasts, setToasts] = useState<Toast[]>([])
  const [confirmRemove, setConfirmRemove] = useState<BookEntry | null>(null)
  const [showLicenses, setShowLicenses] = useState(false)
  const surface = useRef<SurfaceHandle>(null)
  const chapterReq = useRef(0)
  const bookRef = useRef<OpenedBook | null>(null)
  const chapterRef = useRef<ChapterContent | null>(null)
  const highlightsRef = useRef<HighlightItem[]>([])
  bookRef.current = book
  chapterRef.current = chapter
  highlightsRef.current = highlights

  const toast = useCallback((text: string) => {
    const id = Date.now() + Math.random()
    setToasts((t) => [...t.slice(-2), { id, text }])
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), Math.max(4500, text.length * 60))
  }, [])

  // ---- library ----
  const refreshBooks = useCallback(() => {
    Library.list().then(setBooks).catch((e) => toast(errorMessage(e))).finally(() => setLoadingBooks(false))
  }, [toast])

  useEffect(() => {
    refreshBooks()
    ttsPlayer.start()
    const off = EventsOn('library:changed', refreshBooks)
    return () => off()
  }, [refreshBooks])

  // Narration that failed (no audio output, synthesis error) says why.
  const { lastError: ttsError } = useTTS()
  useEffect(() => { if (ttsError) toast(ttsError) }, [ttsError, toast])

  // Keep the Go narration controller's voice and speed in step with settings.
  useEffect(() => { if (loaded) TTS.setVoice(settings.ttsVoice) }, [loaded, settings.ttsVoice])
  useEffect(() => { if (loaded) TTS.setSpeed(settings.ttsSpeed) }, [loaded, settings.ttsSpeed])

  useEffect(() => { document.documentElement.dataset.theme = settings.theme }, [settings.theme])

  const reportImport = useCallback((r: ImportResult) => {
    const parts: string[] = []
    if (r.imported.length) parts.push(`Imported ${r.imported.length} book${r.imported.length > 1 ? 's' : ''}`)
    if (r.duplicate.length) parts.push(`${r.duplicate.length} already in library`)
    if (parts.length) toast(parts.join(' · '))
    for (const e of r.errors) toast(`${e.path.split(/[\\/]/).pop()}: ${e.message}`)
  }, [toast])

  const importDialog = useCallback(() => {
    Library.chooseAndImport().then(reportImport).catch((e) => toast(errorMessage(e)))
  }, [reportImport, toast])

  useEffect(() => {
    OnFileDrop((_x, _y, paths) => {
      const epubs = paths.filter((p) => /\.epub$/i.test(p))
      if (!epubs.length) { toast('Only .epub files can be imported.'); return }
      Library.import(epubs).then(reportImport).catch((e) => toast(errorMessage(e)))
    }, true)
    return () => OnFileDropOff()
  }, [reportImport, toast])

  // ---- opening books and chapters ----
  const loadChapter = useCallback(async (bookId: number, href: string, t: Omit<PendingTarget, 'nonce'>) => {
    const req = ++chapterReq.current
    const [base, fragment] = href.split('#')
    const nextTarget: PendingTarget = { ...t, fragment: t.fragment ?? fragment, nonce: req }
    if (chapterRef.current && chapterRef.current.href === base) {
      setTarget(nextTarget)
      return
    }
    try {
      const ch = await Book.getChapter(bookId, base)
      if (req !== chapterReq.current) return
      setChapterError('')
      setChapter(ch)
      setTarget(nextTarget)
    } catch (e) {
      if (req !== chapterReq.current) return
      setChapterError(errorMessage(e))
    }
  }, [])

  const openBook = useCallback(async (id: number) => {
    if (bookRef.current?.id === id) return
    try {
      const ob = await Book.open(id)
      const pb = ttsPlayer.getView().playback
      if (pb.state !== 'idle' && pb.bookId !== id) TTS.stop()
      setBook(ob)
      setChapter(null)
      setChapterError('')
      setHighlights([])
      setBookmarks([])
      Highlight.list(id).then(setHighlights).catch(() => {})
      Bookmark.list(id).then(setBookmarks).catch(() => {})
      const first = ob.spine.find((s) => s.linear) ?? ob.spine[0]
      const pos = ob.position
      await loadChapter(id, pos?.href ?? first.href, pos ? { offset: pos.offset, fraction: pos.fraction } : {})
      setBooks((bs) => bs.map((b) => (b.id === id ? { ...b, lastReadAt: Date.now() } : b)))
    } catch (e) {
      toast(`Couldn’t open the book: ${errorMessage(e)}`)
    }
  }, [loadChapter, toast])

  const navigate = useCallback((t: NavTarget) => {
    const b = bookRef.current
    if (!b) return
    loadChapter(b.id, t.href, { offset: t.offset, fraction: t.fraction })
  }, [loadChapter])

  const navigateToHighlight = useCallback((t: NavTarget) => {
    const b = bookRef.current
    if (!b) return
    const h = highlights.find((x) => x.href === t.href.split('#')[0] && x.start === t.offset)
    loadChapter(b.id, t.href, { offset: t.offset, fraction: t.fraction, flashHighlight: h?.id })
  }, [highlights, loadChapter])

  // ---- progress (debounced) ----
  const pendingProgress = useRef<{ bookId: number; href: string; offset: number; fraction: number; percent: number } | null>(null)
  const progressTimer = useRef(0)
  const flushProgress = useCallback(() => {
    const p = pendingProgress.current
    pendingProgress.current = null
    clearTimeout(progressTimer.current)
    if (p) Progress.save(p).catch((e) => console.error('progress', e))
  }, [])

  const onPosition = useCallback((pos: { offset: number; fraction: number }) => {
    const b = bookRef.current, ch = chapterRef.current
    if (!b || !ch || ch.index < 0) return
    const percent = (ch.index + pos.fraction) / b.spine.length
    pendingProgress.current = { bookId: b.id, href: ch.href, offset: pos.offset, fraction: pos.fraction, percent }
    setBooks((bs) => bs.map((x) => (x.id === b.id ? { ...x, progress: percent } : x)))
    clearTimeout(progressTimer.current)
    progressTimer.current = window.setTimeout(flushProgress, 800)
  }, [flushProgress])

  useEffect(() => {
    window.addEventListener('beforeunload', flushProgress)
    return () => window.removeEventListener('beforeunload', flushProgress)
  }, [flushProgress])
  useEffect(() => flushProgress, [book?.id, flushProgress])

  // ---- annotations ----
  const colorHighlight = useCallback(async (h: HighlightItem, c: HighlightColor) => {
    try {
      const nh = await Highlight.setColor(h.id, c)
      setHighlights((hs) => hs.map((x) => (x.id === h.id ? nh : x)))
    } catch (e) { toast(errorMessage(e)) }
  }, [toast])

  const createHighlight = useCallback(async (start: number, end: number, text: string, color: HighlightColor) => {
    const b = bookRef.current, ch = chapterRef.current
    if (!b || !ch) return
    // A selection inside an existing highlight recolors it instead of stacking a duplicate.
    const covering = highlightsRef.current.find((h) => h.href === ch.href && h.start <= start && h.end >= end)
    if (covering) {
      if (covering.color !== color) colorHighlight(covering, color)
      return
    }
    try {
      const h = await Highlight.save({ bookId: b.id, href: ch.href, start, end, text, color })
      setHighlights((hs) => [h, ...hs])
    } catch (e) { toast(errorMessage(e)) }
  }, [toast, colorHighlight])

  const deleteHighlight = useCallback(async (h: HighlightItem) => {
    try {
      await Highlight.delete(h.id)
      setHighlights((hs) => hs.filter((x) => x.id !== h.id))
    } catch (e) { toast(errorMessage(e)) }
  }, [toast])

  const addBookmark = useCallback(async (offset: number, fraction: number, label: string) => {
    const b = bookRef.current, ch = chapterRef.current
    if (!b || !ch) return
    try {
      const bm = await Bookmark.save({ bookId: b.id, href: ch.href, offset, fraction, label })
      setBookmarks((bs) => [...bs, bm].sort((x, y) => x.chapterIndex - y.chapterIndex || x.offset - y.offset))
      toast('Bookmark added')
    } catch (e) { toast(errorMessage(e)) }
  }, [toast])

  const renameBookmark = useCallback(async (bm: BookmarkItem, label: string) => {
    try {
      await Bookmark.rename(bm.id, label)
      setBookmarks((bs) => bs.map((x) => (x.id === bm.id ? { ...x, label } : x)))
    } catch (e) { toast(errorMessage(e)) }
  }, [toast])

  const deleteBookmark = useCallback(async (bm: BookmarkItem) => {
    try {
      await Bookmark.delete(bm.id)
      setBookmarks((bs) => bs.filter((x) => x.id !== bm.id))
    } catch (e) { toast(errorMessage(e)) }
  }, [toast])

  const removeBook = useCallback(async (b: BookEntry) => {
    setConfirmRemove(null)
    try {
      if (bookRef.current?.id === b.id) {
        TTS.stop()
        pendingProgress.current = null
        setBook(null)
        setChapter(null)
      }
      await Library.remove(b.id)
      toast(`Removed “${b.title}”`)
    } catch (e) { toast(errorMessage(e)) }
  }, [toast])

  // ---- keyboard shortcuts ----
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = hasMod(e)
      const k = e.key.toLowerCase()
      if (mod && k === 'b') { e.preventDefault(); if (bookRef.current) setFocusMode((f) => !f); return }
      if (mod && k === 'l') { e.preventDefault(); setFocusMode(false); update('libraryCollapsed', !settings.libraryCollapsed); return }
      if (mod && k === 'o') { e.preventDefault(); importDialog(); return }
      if (mod && k === 'd') { e.preventDefault(); surface.current?.toggleBookmark(); return }
      if (mod && k === '.') { e.preventDefault(); surface.current?.togglePlay(); return }
      if (mod && (k === '=' || k === '+')) { e.preventDefault(); update('fontSize', Math.min(30, settings.fontSize + 1)); return }
      if (mod && k === '-') { e.preventDefault(); update('fontSize', Math.max(14, settings.fontSize - 1)); return }
      if (isTyping(e) || mod || e.altKey) return
      if (e.key === 'Escape') {
        if (document.querySelector('.menu, .popover, .modal')) return
        if (ttsPlayer.getView().playback.state !== 'idle') TTS.stop()
        else if (focusMode) setFocusMode(false)
        return
      }
      // Paged layouts: arrows, Page Up/Down and Space turn pages.
      const pageDir = e.key === 'ArrowRight' || e.key === 'PageDown' || (e.key === ' ' && !e.shiftKey) ? 1
        : e.key === 'ArrowLeft' || e.key === 'PageUp' || (e.key === ' ' && e.shiftKey) ? -1 : 0
      if (pageDir && surface.current?.turnPage(pageDir)) { e.preventDefault(); return }
      const b = bookRef.current, ch = chapterRef.current
      if (!b || !ch || ch.index < 0) return
      if (e.key === 'ArrowRight' && ch.index < b.spine.length - 1) { e.preventDefault(); navigate({ href: b.spine[ch.index + 1].href }) }
      if (e.key === 'ArrowLeft' && ch.index > 0) { e.preventDefault(); navigate({ href: b.spine[ch.index - 1].href, fraction: 1 }) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [settings.libraryCollapsed, settings.fontSize, focusMode, importDialog, navigate, update])

  // Distraction-free: the icon rail slides in when the pointer reaches the
  // left edge and stays until the pointer moves well away from it.
  useEffect(() => {
    if (!focusMode) { setRailPeek(false); return }
    const onMove = (e: MouseEvent) => {
      if (e.clientX <= 8) setRailPeek(true)
      else if (e.clientX > 140) setRailPeek(false)
    }
    window.addEventListener('mousemove', onMove)
    return () => window.removeEventListener('mousemove', onMove)
  }, [focusMode])

  // ---- layout ----
  const openSettings = useCallback((r: DOMRect) => setSettingsAnchor(r), [])
  const closeSettings = useCallback(() => setSettingsAnchor(null), [])
  const closeLicenses = useCallback(() => setShowLicenses(false), [])
  const showBookSidebar = !!book && settings.bookSidebarVisible && !focusMode
  const libExpanded = !settings.libraryCollapsed && !(focusMode && book)

  // Effective panel widths: what the user chose, limited so the page keeps room.
  const clampW = (w: number, min: number, max: number) => Math.round(Math.min(Math.max(w, min), Math.max(min, max)))
  const wantLib = liveLibW ?? settings.libraryWidth
  const wantBook = liveBookW ?? settings.bookSidebarWidth
  const libMax = Math.min(LIB_MAX, winW - READING_MIN - (showBookSidebar ? BOOK_MIN : 0))
  const libW = clampW(wantLib, LIB_MIN, libMax)
  const libSpace = libExpanded ? libW : focusMode && book ? 0 : RAIL_W
  const bookMax = Math.min(BOOK_MAX, winW - READING_MIN - libSpace)
  const bookW = clampW(wantBook, BOOK_MIN, bookMax)
  const panelVars = { '--lib-w': `${libW}px`, '--book-w': `${bookW}px` } as React.CSSProperties

  if (!loaded) return <div className="app booting" />

  return (
    <div className={`app${focusMode && book ? ' focus' : ''}`} style={{ '--wails-drop-target': 'drop', ...panelVars } as React.CSSProperties}>
      <div className={`library-slot${focusMode && book && railPeek ? ' open' : ''}`}>
        <LibrarySidebar
          books={books}
          activeId={book?.id ?? null}
          loading={loadingBooks}
          onOpen={openBook}
          onImport={importDialog}
          onRemove={setConfirmRemove}
          onOpenSettings={openSettings}
          forceRail={focusMode && !!book}
          onExpand={() => { setFocusMode(false); update('libraryCollapsed', false) }}
        />
      </div>
      {libExpanded && (
        <ResizeHandle
          label="Resize library"
          value={libW}
          min={LIB_MIN}
          max={libMax}
          defaultValue={DEFAULTS.libraryWidth}
          onChange={(w, commit) => {
            if (commit) { setLiveLibW(null); update('libraryWidth', w) } else setLiveLibW(w)
          }}
        />
      )}

      {showBookSidebar && (
        <BookSidebar
          book={book!}
          currentHref={chapter?.href ?? ''}
          highlights={highlights}
          bookmarks={bookmarks}
          onNavigate={(t) => (settings.bookTab === 'highlights' ? navigateToHighlight(t) : navigate(t))}
          onHighlightColor={colorHighlight}
          onHighlightDelete={deleteHighlight}
          onBookmarkAdd={() => surface.current?.toggleBookmark()}
          onBookmarkRename={renameBookmark}
          onBookmarkDelete={deleteBookmark}
        />
      )}
      {showBookSidebar && (
        <ResizeHandle
          label="Resize book panel"
          value={bookW}
          min={BOOK_MIN}
          max={bookMax}
          defaultValue={DEFAULTS.bookSidebarWidth}
          onChange={(w, commit) => {
            if (commit) { setLiveBookW(null); update('bookSidebarWidth', w) } else setLiveBookW(w)
          }}
        />
      )}

      <main className="main">
        {book ? (
          <ReadingSurface
            ref={surface}
            book={book}
            chapter={chapter}
            chapterError={chapterError}
            target={target}
            highlights={highlights}
            bookmarks={bookmarks}
            sidebarVisible={showBookSidebar}
            focusMode={focusMode}
            onToggleSidebar={() => { setFocusMode(false); update('bookSidebarVisible', !settings.bookSidebarVisible || focusMode) }}
            onToggleFocus={() => setFocusMode((f) => !f)}
            onOpenSettings={openSettings}
            onNavigate={navigate}
            onPosition={onPosition}
            onHighlightCreate={createHighlight}
            onHighlightColor={colorHighlight}
            onHighlightDelete={deleteHighlight}
            onBookmarkAdd={addBookmark}
            onBookmarkDelete={deleteBookmark}
            onToast={toast}
          />
        ) : (
          <EmptyReader hasBooks={books.length > 0} onImport={importDialog} />
        )}
      </main>

      <SettingsPanel anchor={settingsAnchor} onClose={closeSettings} onShowLicenses={() => setShowLicenses(true)} />
      <LicensesDialog open={showLicenses} onClose={closeLicenses} />

      {confirmRemove && (
        <div className="modal-backdrop" onMouseDown={() => setConfirmRemove(null)}>
          <div className="modal" role="alertdialog" aria-labelledby="rm-title" onMouseDown={(e) => e.stopPropagation()}>
            <h2 id="rm-title">Remove “{confirmRemove.title}”?</h2>
            <p className="muted">The book, its highlights, bookmarks and reading progress will be deleted from this computer. The original file you imported is not touched.</p>
            <div className="modal-actions">
              <button className="btn ghost" autoFocus onClick={() => setConfirmRemove(null)}>Cancel</button>
              <button className="btn danger" onClick={() => removeBook(confirmRemove)}>Remove</button>
            </div>
          </div>
        </div>
      )}

      <div className="drop-overlay" aria-hidden="true">
        <div className="drop-card"><IconImport size={28} /><span>Drop EPUB files to import</span></div>
      </div>

      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => <div key={t.id} className="toast">{t.text}</div>)}
      </div>
    </div>
  )
}

function EmptyReader({ hasBooks, onImport }: { hasBooks: boolean; onImport: () => void }) {
  return (
    <div className="empty-reader">
      <img className="empty-logo" src="/app-icon.png" alt="" width={112} height={112} />
      <h2>{hasBooks ? 'Pick a book from your library' : 'Your library is empty'}</h2>
      <p className="muted">
        {hasBooks ? 'Your place, highlights and bookmarks are saved on this computer.' : 'Drop .epub files anywhere in this window, or import them.'}
      </p>
      {!hasBooks && <button className="btn primary" onClick={onImport}><IconImport size={16} /> Import EPUB <kbd>{modKey}O</kbd></button>}
    </div>
  )
}
