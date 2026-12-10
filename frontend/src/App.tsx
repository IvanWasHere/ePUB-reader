import { useCallback, useEffect, useRef, useState } from 'react'
import { EventsOn, OnFileDrop, OnFileDropOff } from '../wailsjs/runtime/runtime'
import {
  Book, BookEntry, Bookmark, BookmarkItem, ChapterContent, Highlight, HighlightColor, HighlightItem, ImportResult, Library,
  OpenedBook, Progress, TTS, errorMessage,
} from './api'
import { useSettings } from './settings'
import { ttsPlayer } from './tts/controller'
import { hasMod, isTyping, modKey } from './lib/keys'
import { LibrarySidebar } from './components/LibrarySidebar'
import { BookSidebar, NavTarget } from './components/BookSidebar'
import { PendingTarget, ReadingSurface, SurfaceHandle } from './components/ReadingSurface'
import { SettingsPanel } from './components/SettingsPanel'
import { IconImport } from './components/Icons'

interface Toast { id: number; text: string }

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
  const [settingsAnchor, setSettingsAnchor] = useState<DOMRect | null>(null)
  const [toasts, setToasts] = useState<Toast[]>([])
  const [confirmRemove, setConfirmRemove] = useState<BookEntry | null>(null)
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
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4500)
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
  const showBookSidebar = !!book && settings.bookSidebarVisible && !focusMode

  if (!loaded) return <div className="app booting" />

  return (
    <div className={`app${focusMode && book ? ' focus' : ''}`} style={{ '--wails-drop-target': 'drop' } as React.CSSProperties}>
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

      <SettingsPanel anchor={settingsAnchor} onClose={closeSettings} />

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
