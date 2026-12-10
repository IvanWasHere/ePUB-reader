import { Ref, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  Book as BookAPI, BookmarkItem, ChapterContent, HIGHLIGHT_COLORS, HighlightColor, HighlightItem, OpenedBook, TTS, errorMessage,
} from '../api'
import { useSettings } from '../settings'
import { CLIENT_ID, ttsPlayer, useTTS } from '../tts/controller'
import { extractBlocks, firstVisibleOffset, offsetOf, offsetsOfRange, rangeFromOffsets, snippetAt, unwrap, wrapOffsets } from '../lib/textmap'
import { modKey } from '../lib/keys'
import {
  IconBookmark, IconBookmarkFilled, IconChevronLeft, IconChevronRight, IconCopy, IconFocus, IconPause, IconPlay,
  IconSidebar, IconSkipBack, IconSkipFwd, IconSpeaker, IconStop, IconText, IconTrash,
} from './Icons'
import { FloatingMenu, MenuItem, MenuState } from './Menu'
import { NavTarget } from './BookSidebar'

export interface PendingTarget {
  offset?: number
  fraction?: number
  fragment?: string
  flashHighlight?: number
  nonce: number
}

export interface SurfaceHandle {
  togglePlay: () => void
  stopNarration: () => void
  toggleBookmark: () => void
}

interface Props {
  ref?: Ref<SurfaceHandle>
  book: OpenedBook
  chapter: ChapterContent | null
  chapterError: string
  target: PendingTarget | null
  highlights: HighlightItem[]
  bookmarks: BookmarkItem[]
  sidebarVisible: boolean
  focusMode: boolean
  onToggleSidebar: () => void
  onToggleFocus: () => void
  onOpenSettings: (anchor: DOMRect) => void
  onNavigate: (t: NavTarget) => void
  onPosition: (p: { offset: number; fraction: number }) => void
  onHighlightCreate: (start: number, end: number, text: string, color: HighlightColor) => void
  onHighlightColor: (h: HighlightItem, c: HighlightColor) => void
  onHighlightDelete: (h: HighlightItem) => void
  onBookmarkAdd: (offset: number, fraction: number, label: string) => void
  onBookmarkDelete: (b: BookmarkItem) => void
  onToast: (msg: string) => void
}

const supportsHighlightAPI = typeof CSS !== 'undefined' && 'highlights' in CSS && typeof (window as any).Highlight === 'function'
const SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2]

export function ReadingSurface(p: Props) {
  const { settings } = useSettings()
  const tts = useTTS()
  const scrollerRef = useRef<HTMLDivElement>(null)
  const articleRef = useRef<HTMLElement>(null)
  const [fraction, setFraction] = useState(0)
  const [visible, setVisible] = useState<{ from: number; to: number }>({ from: 0, to: 0 })
  const [menu, setMenu] = useState<MenuState | null>(null)
  const programmaticScroll = useRef(0)
  const userScrolledAt = useRef(0)
  const lastTarget = useRef<PendingTarget | null>(null)
  const chapter = p.chapter
  const spineCount = p.book.spine.length

  // ---- render chapter HTML (manually, so highlight marks survive re-renders) ----
  useLayoutEffect(() => {
    const el = articleRef.current
    if (!el) return
    el.innerHTML = chapter?.html ?? ''
    el.querySelectorAll('img').forEach((img) => { img.decoding = 'async'; img.draggable = false })
  }, [chapter])

  // ---- user highlights ----
  useLayoutEffect(() => {
    const el = articleRef.current
    if (!el || !chapter) return
    unwrap(el.querySelectorAll('mark[data-hl]'))
    const mine = p.highlights.filter((h) => h.href === chapter.href).sort((a, b) => a.start - b.start)
    for (const h of mine) {
      wrapOffsets(el, h.start, h.end, () => {
        const m = document.createElement('mark')
        m.className = `hl hl-${h.color}`
        m.dataset.hl = String(h.id)
        return m
      })
    }
  }, [chapter, p.highlights])

  // ---- position restore ----
  const scrollToTarget = useCallback((t: PendingTarget) => {
    const sc = scrollerRef.current, el = articleRef.current
    if (!sc || !el) return
    let top = 0
    if (t.fragment) {
      const anchor = el.querySelector(`[id="${CSS.escape(t.fragment)}"], [name="${CSS.escape(t.fragment)}"]`)
      if (anchor) top = sc.scrollTop + anchor.getBoundingClientRect().top - sc.getBoundingClientRect().top - 24
    } else if (t.offset !== undefined && t.offset > 0) {
      const r = rangeFromOffsets(el, t.offset, t.offset + 1)
      const rect = r?.getClientRects()[0] ?? r?.getBoundingClientRect()
      if (rect && rect.height) top = sc.scrollTop + rect.top - sc.getBoundingClientRect().top - 32
      else if (t.fraction) top = t.fraction * (sc.scrollHeight - sc.clientHeight)
    } else if (t.fraction) {
      top = t.fraction * (sc.scrollHeight - sc.clientHeight)
    }
    programmaticScroll.current = Date.now()
    sc.scrollTop = Math.max(0, top)
    if (t.flashHighlight) {
      el.querySelectorAll(`mark[data-hl="${t.flashHighlight}"]`).forEach((m) => {
        m.classList.remove('flash')
        void (m as HTMLElement).offsetWidth
        m.classList.add('flash')
      })
    }
  }, [])

  useLayoutEffect(() => {
    if (!chapter || !p.target || lastTarget.current === p.target) return
    const t = p.target
    lastTarget.current = t
    scrollToTarget(t)
    // Images can shift the layout after they load: re-apply once they have.
    const imgs = [...(articleRef.current?.querySelectorAll('img') ?? [])].filter((i) => !i.complete)
    if (imgs.length && (t.offset || t.fragment || t.fraction)) {
      const start = Date.now()
      Promise.race([
        Promise.all(imgs.map((i) => new Promise((r) => { i.onload = i.onerror = r }))),
        new Promise((r) => setTimeout(r, 1500)),
      ]).then(() => {
        if (lastTarget.current === t && userScrolledAt.current < start) scrollToTarget(t)
      })
    }
    measure()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chapter, p.target, scrollToTarget])

  // ---- scroll tracking ----
  const offsetAtBottom = () => {
    const sc = scrollerRef.current!, el = articleRef.current!
    const box = sc.getBoundingClientRect()
    const doc = document as any
    for (let dy = 12; dy < 200; dy += 20) {
      const r = doc.caretRangeFromPoint?.(box.left + box.width / 2, box.bottom - dy)
      if (r && el.contains(r.startContainer)) return offsetOf(el, r.startContainer, r.startOffset)
    }
    return (el.textContent ?? '').length
  }

  const measure = useCallback(() => {
    const sc = scrollerRef.current, el = articleRef.current
    if (!sc || !el || !chapter) return
    const max = sc.scrollHeight - sc.clientHeight
    const f = max > 0 ? Math.min(1, sc.scrollTop / max) : 1
    const from = Math.max(0, firstVisibleOffset(el, sc))
    setFraction(f)
    setVisible({ from, to: offsetAtBottom() })
    p.onPosition({ offset: from, fraction: f })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chapter, p.onPosition])

  useEffect(() => {
    const sc = scrollerRef.current
    if (!sc) return
    let raf = 0, timer = 0
    const onScroll = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => {
        const max = sc.scrollHeight - sc.clientHeight
        setFraction(max > 0 ? Math.min(1, sc.scrollTop / max) : 1)
      })
      clearTimeout(timer)
      timer = window.setTimeout(measure, 250)
    }
    const markUser = () => { userScrolledAt.current = Date.now() }
    sc.addEventListener('scroll', onScroll, { passive: true })
    sc.addEventListener('wheel', markUser, { passive: true })
    sc.addEventListener('touchmove', markUser, { passive: true })
    sc.addEventListener('keydown', markUser)
    sc.addEventListener('mousedown', markUser)
    return () => {
      sc.removeEventListener('scroll', onScroll)
      sc.removeEventListener('wheel', markUser)
      sc.removeEventListener('touchmove', markUser)
      sc.removeEventListener('keydown', markUser)
      sc.removeEventListener('mousedown', markUser)
      cancelAnimationFrame(raf)
      clearTimeout(timer)
    }
  }, [measure])

  // ---- narration ----
  const narratingHere = !!chapter && tts.playback.state !== 'idle' && tts.playback.bookId === p.book.id && tts.playback.href === chapter.href

  const startNarration = useCallback(async (from: number, until = 0) => {
    const el = articleRef.current
    if (!el || !chapter) return
    const st = tts.status?.available ? tts.status : await ttsPlayer.refreshStatus().catch(() => null)
    if (!st?.available) { p.onToast(st?.reason || 'Text-to-speech is not available.'); return }
    if (tts.engine === 'error') { p.onToast(`TTS engine failed to load: ${tts.engineError}`); return }
    ttsPlayer.notePlayRequested()
    try {
      await TTS.play({ client: CLIENT_ID, bookId: p.book.id, href: chapter.href, blocks: extractBlocks(el), from, until })
    } catch (e) {
      p.onToast(errorMessage(e))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chapter, p.book.id, tts.status, tts.engine, tts.engineError])

  const togglePlay = useCallback(() => {
    const s = tts.playback.state
    if (s === 'playing') TTS.pause()
    else if (s === 'paused') TTS.resume()
    else {
      const el = articleRef.current, sc = scrollerRef.current
      startNarration(el && sc ? Math.max(0, firstVisibleOffset(el, sc)) : 0)
    }
  }, [tts.playback.state, startNarration])

  // Current-sentence highlight + auto-scroll.
  useEffect(() => {
    const el = articleRef.current, sc = scrollerRef.current
    const s = tts.sentence
    const clear = () => {
      if (supportsHighlightAPI) (CSS as any).highlights.delete('tts-sentence')
      if (el) unwrap(el.querySelectorAll('span.tts-current'))
    }
    clear()
    if (!el || !sc || !s || !chapter || s.href !== chapter.href || s.bookId !== p.book.id) return clear
    const range = rangeFromOffsets(el, s.start, s.end)
    if (!range) return clear
    if (supportsHighlightAPI) {
      (CSS as any).highlights.set('tts-sentence', new (window as any).Highlight(range))
    } else {
      wrapOffsets(el, s.start, s.end, () => { const sp = document.createElement('span'); sp.className = 'tts-current'; return sp })
    }
    // Keep the sentence in view unless the reader is scrolling by hand.
    if (Date.now() - userScrolledAt.current > 2500) {
      const r = range.getBoundingClientRect()
      const box = sc.getBoundingClientRect()
      if (r.top < box.top + 40 || r.bottom > box.bottom - 60) {
        programmaticScroll.current = Date.now()
        sc.scrollTo({ top: sc.scrollTop + r.top - box.top - box.height / 3, behavior: 'smooth' })
      }
    }
    return clear
  }, [tts.sentence, chapter, p.book.id])

  // Manual scroll while narrating: continue from the new position at the
  // next sentence boundary (if enabled and the sentence left the view).
  useEffect(() => {
    if (!narratingHere || !settings.ttsFollowNavigation || tts.playback.state !== 'playing') return
    const sc = scrollerRef.current, el = articleRef.current
    if (!sc || !el) return
    let timer = 0
    const onUserScroll = () => {
      clearTimeout(timer)
      timer = window.setTimeout(() => {
        const s = ttsPlayer.getView().sentence
        if (!s) return
        const r = rangeFromOffsets(el, s.start, s.end)?.getBoundingClientRect()
        const box = sc.getBoundingClientRect()
        if (r && r.bottom > box.top && r.top < box.bottom) return // still visible
        const from = firstVisibleOffset(el, sc)
        if (from >= 0) startNarration(from)
      }, 900)
    }
    sc.addEventListener('wheel', onUserScroll, { passive: true })
    sc.addEventListener('touchmove', onUserScroll, { passive: true })
    sc.addEventListener('keydown', onUserScroll)
    return () => {
      clearTimeout(timer)
      sc.removeEventListener('wheel', onUserScroll)
      sc.removeEventListener('touchmove', onUserScroll)
      sc.removeEventListener('keydown', onUserScroll)
    }
  }, [narratingHere, settings.ttsFollowNavigation, tts.playback.state, startNarration])

  // Chapter changed by navigation while narrating: follow it.
  const followRef = useRef<string>('')
  useEffect(() => {
    if (!chapter) return
    const prev = followRef.current
    followRef.current = chapter.href
    const pb = ttsPlayer.getView().playback
    if (!prev || prev === chapter.href || pb.state === 'idle' || pb.bookId !== p.book.id || !settings.ttsFollowNavigation) return
    const t = p.target
    // Wait for the position restore to settle.
    const timer = setTimeout(() => {
      const el = articleRef.current, sc = scrollerRef.current
      startNarration(t?.offset ?? (el && sc ? Math.max(0, firstVisibleOffset(el, sc)) : 0))
    }, 60)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chapter])

  // ---- bookmarks on this page ----
  const bookmarkHere = useMemo(() => {
    if (!chapter) return null
    return p.bookmarks.find((b) => b.href === chapter.href && b.offset >= visible.from && b.offset <= visible.to) ?? null
  }, [p.bookmarks, chapter, visible])

  const toggleBookmark = useCallback(() => {
    const el = articleRef.current, sc = scrollerRef.current
    if (!el || !sc || !chapter) return
    if (bookmarkHere) { p.onBookmarkDelete(bookmarkHere); return }
    const from = Math.max(0, firstVisibleOffset(el, sc))
    const max = sc.scrollHeight - sc.clientHeight
    p.onBookmarkAdd(from, max > 0 ? sc.scrollTop / max : 0, snippetAt(el, from))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookmarkHere, chapter, p.onBookmarkAdd, p.onBookmarkDelete])

  useImperativeHandle(p.ref, () => ({
    togglePlay,
    stopNarration: () => { TTS.stop() },
    toggleBookmark,
  }), [togglePlay, toggleBookmark])

  // ---- selection, links, highlight clicks ----
  const selectionOffsets = () => {
    const el = articleRef.current
    const sel = window.getSelection()
    if (!el || !sel || sel.isCollapsed || !sel.rangeCount) return null
    const range = sel.getRangeAt(0)
    const o = offsetsOfRange(el, range)
    if (!o) return null
    return { ...o, text: sel.toString(), rect: range.getBoundingClientRect() }
  }

  const selectionMenu = (s: { start: number; end: number; text: string }, x: number, y: number) => {
    setMenu({
      x, y,
      content: <>
        <div className="menu-swatches" aria-label="Highlight">
          {HIGHLIGHT_COLORS.map((c) => (
            <button key={c} className={`swatch hl-${c}`} title={`Highlight ${c}`} aria-label={`Highlight ${c}`}
              onClick={() => { setMenu(null); window.getSelection()?.removeAllRanges(); p.onHighlightCreate(s.start, s.end, s.text, c) }} />
          ))}
        </div>
        <MenuItem icon={<IconSpeaker size={15} />} onClick={() => { setMenu(null); startNarration(s.start, s.end) }}>Read aloud</MenuItem>
        <MenuItem icon={<IconCopy size={15} />} shortcut={`${modKey}C`} onClick={() => { setMenu(null); navigator.clipboard?.writeText(s.text) }}>Copy</MenuItem>
      </>,
    })
  }

  const highlightMenu = (h: HighlightItem, x: number, y: number) => {
    setMenu({
      x, y,
      content: <>
        <div className="menu-swatches">
          {HIGHLIGHT_COLORS.map((c) => (
            <button key={c} className={`swatch hl-${c}${c === h.color ? ' on' : ''}`} aria-label={`Color ${c}`} title={c}
              onClick={() => { setMenu(null); p.onHighlightColor(h, c) }} />
          ))}
        </div>
        <MenuItem icon={<IconSpeaker size={15} />} onClick={() => { setMenu(null); startNarration(h.start, h.end) }}>Read aloud</MenuItem>
        <MenuItem icon={<IconCopy size={15} />} onClick={() => { setMenu(null); navigator.clipboard?.writeText(h.text) }}>Copy</MenuItem>
        <MenuItem danger icon={<IconTrash size={15} />} onClick={() => { setMenu(null); p.onHighlightDelete(h) }}>Delete highlight</MenuItem>
      </>,
    })
  }

  const onMouseUp = (e: React.MouseEvent) => {
    if (e.button !== 0) return
    setTimeout(() => {
      const s = selectionOffsets()
      if (s && s.text.trim()) selectionMenu(s, s.rect.left + s.rect.width / 2 - 90, s.rect.bottom + 8)
    }, 0)
  }

  const onClick = (e: React.MouseEvent) => {
    const target = e.target as HTMLElement
    const a = target.closest('a')
    if (a) {
      e.preventDefault()
      const href = a.getAttribute('href') ?? ''
      if (a.dataset.external) { BookAPI.openExternal(href); return }
      if (href.startsWith('#epub:')) {
        const full = href.slice(6)
        const [path, frag] = full.split('#')
        if (chapter && path === chapter.href && frag) {
          scrollToTarget({ fragment: frag, nonce: Date.now() })
        } else {
          p.onNavigate({ href: full })
        }
      }
      return
    }
    const mark = target.closest('mark[data-hl]') as HTMLElement | null
    if (mark && window.getSelection()?.isCollapsed) {
      const h = p.highlights.find((x) => String(x.id) === mark.dataset.hl)
      if (h) highlightMenu(h, e.clientX, e.clientY + 12)
    }
  }

  const onContextMenu = (e: React.MouseEvent) => {
    e.preventDefault()
    const s = selectionOffsets()
    if (s && s.text.trim()) { selectionMenu(s, e.clientX, e.clientY); return }
    const mark = (e.target as HTMLElement).closest('mark[data-hl]') as HTMLElement | null
    const h = mark && p.highlights.find((x) => String(x.id) === mark.dataset.hl)
    if (h) { highlightMenu(h, e.clientX, e.clientY); return }
    const el = articleRef.current!
    const doc = document as any
    const r = doc.caretRangeFromPoint?.(e.clientX, e.clientY)
    const at = r && el.contains(r.startContainer) ? offsetOf(el, r.startContainer, r.startOffset) : 0
    setMenu({
      x: e.clientX, y: e.clientY,
      content: <>
        <MenuItem icon={<IconSpeaker size={15} />} onClick={() => { setMenu(null); startNarration(at) }}>Read aloud from here</MenuItem>
        <MenuItem icon={<IconBookmark size={15} />} shortcut={`${modKey}D`} onClick={() => {
          setMenu(null)
          const sc = scrollerRef.current!
          const max = sc.scrollHeight - sc.clientHeight
          p.onBookmarkAdd(at, max > 0 ? sc.scrollTop / max : 0, snippetAt(el, at))
        }}>Add bookmark here</MenuItem>
      </>,
    })
  }

  // ---- layout ----
  const idx = chapter?.index ?? 0
  const percent = spineCount ? Math.round(((Math.max(idx, 0) + fraction) / spineCount) * 100) : 0
  const spineEntry = chapter && chapter.index >= 0 ? p.book.spine[chapter.index] : null
  const chapterTitle = spineEntry?.title || chapter?.title || (chapter ? `Section ${idx + 1}` : '')
  const prev = idx > 0 ? p.book.spine[idx - 1] : null
  const next = idx >= 0 && idx < spineCount - 1 ? p.book.spine[idx + 1] : null
  const articleStyle = {
    '--reader-font-size': `${settings.fontSize}px`,
    '--reader-line-height': settings.lineHeight,
  } as React.CSSProperties

  const onTrackClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const pos = ((e.clientX - r.left) / r.width) * spineCount
    const i = Math.min(spineCount - 1, Math.max(0, Math.floor(pos)))
    p.onNavigate({ href: p.book.spine[i].href, fraction: pos - i })
  }

  return (
    <section className="reading-surface" aria-label="Reader">
      <header className="topbar">
        <div className="topbar-left">
          <button className="icon-btn" onClick={p.onToggleSidebar} data-tip={`${p.sidebarVisible ? 'Hide' : 'Show'} book panel`} aria-label="Toggle book panel"><IconSidebar /></button>
          <div className="topbar-title">
            <span className="tb-book" title={p.book.title}>{p.book.title}</span>
            {chapterTitle && <span className="tb-chapter" title={chapterTitle}>{chapterTitle}</span>}
          </div>
        </div>
        <div className="topbar-right">
          <span className="tb-percent" aria-label="Progress">{percent}%</span>
          <TTSControls onTogglePlay={togglePlay} />
          <button className={`icon-btn${bookmarkHere ? ' on' : ''}`} onClick={toggleBookmark}
            data-tip={`${bookmarkHere ? 'Remove bookmark' : 'Bookmark this page'} (${modKey}D)`} aria-label="Bookmark">
            {bookmarkHere ? <IconBookmarkFilled /> : <IconBookmark />}
          </button>
          <button className="icon-btn" onClick={(e) => p.onOpenSettings(e.currentTarget.getBoundingClientRect())} data-tip="Font & theme" aria-label="Font and theme"><IconText /></button>
          <button className={`icon-btn${p.focusMode ? ' on' : ''}`} onClick={p.onToggleFocus} data-tip={`Distraction-free (${modKey}B)`} aria-label="Distraction-free mode"><IconFocus /></button>
        </div>
      </header>

      <div className="reader-scroll" ref={scrollerRef} tabIndex={0}>
        {p.chapterError ? (
          <div className="reader-error"><p>Couldn’t open this chapter.</p><p className="muted">{p.chapterError}</p></div>
        ) : null}
        <article
          ref={articleRef}
          className={`chapter font-${settings.fontFamily}${chapter ? '' : ' loading'}`}
          style={articleStyle}
          lang={p.book.language || undefined}
          onMouseUp={onMouseUp}
          onClick={onClick}
          onContextMenu={onContextMenu}
        />
        {chapter && (
          <nav className="chapter-nav">
            {prev ? <button className="btn ghost" onClick={() => p.onNavigate({ href: prev.href, fraction: 1 })}><IconChevronLeft size={16} /> Previous</button> : <span />}
            {next ? <button className="btn" onClick={() => p.onNavigate({ href: next.href })}>Next: {next.title || `Section ${next.index + 1}`} <IconChevronRight size={16} /></button> : <span className="muted">End of book</span>}
          </nav>
        )}
      </div>

      <footer className="progressbar">
        <button className="icon-btn small" disabled={!prev} onClick={() => prev && p.onNavigate({ href: prev.href, fraction: 1 })} aria-label="Previous chapter" data-tip="Previous chapter (←)"><IconChevronLeft size={16} /></button>
        <div className="pb-track" onClick={onTrackClick} role="slider" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-label="Book progress">
          <div className="pb-fill" style={{ width: `${percent}%` }} />
          {p.book.spine.length <= 80 && p.book.spine.slice(1).map((s) => (
            <span key={s.href} className="pb-tick" style={{ left: `${(s.index / spineCount) * 100}%` }} />
          ))}
        </div>
        <span className="pb-label">{chapter ? `${idx + 1} / ${spineCount}` : ''}</span>
        <button className="icon-btn small" disabled={!next} onClick={() => next && p.onNavigate({ href: next.href })} aria-label="Next chapter" data-tip="Next chapter (→)"><IconChevronRight size={16} /></button>
      </footer>

      <FloatingMenu menu={menu} onClose={() => setMenu(null)} />
    </section>
  )
}

function TTSControls({ onTogglePlay }: { onTogglePlay: () => void }) {
  const tts = useTTS()
  const { settings, update } = useSettings()
  const state = tts.playback.state
  const unavailable = tts.status !== null && !tts.status.available
  const loading = tts.engine === 'loading'
  const tip = unavailable
    ? tts.status?.reason
    : tts.engine === 'error' ? `TTS engine error: ${tts.engineError}`
    : state === 'playing' ? `Pause narration (${modKey}.)` : state === 'paused' ? `Resume (${modKey}.)` : `Read aloud from here (${modKey}.)`
  return (
    <div className={`tts-controls ${state}`} role="group" aria-label="Narration">
      <button className={`icon-btn tts-main${state !== 'idle' ? ' on' : ''}`} onClick={onTogglePlay}
        disabled={tts.engine === 'error'} data-tip={tip} aria-label={tip}>
        {loading && state === 'idle' ? <span className="spinner" /> : state === 'playing' ? (tts.buffering ? <span className="spinner" /> : <IconPause />) : <IconPlay />}
      </button>
      {state !== 'idle' && (
        <>
          <button className="icon-btn small" onClick={() => TTS.skip(-1)} data-tip="Previous sentence" aria-label="Previous sentence"><IconSkipBack size={15} /></button>
          <button className="icon-btn small" onClick={() => TTS.skip(1)} data-tip="Next sentence" aria-label="Next sentence"><IconSkipFwd size={15} /></button>
          <button className="icon-btn small" onClick={() => TTS.stop()} data-tip="Stop (Esc)" aria-label="Stop narration"><IconStop size={14} /></button>
          <span className="tts-count">{(tts.sentence?.index ?? tts.playback.index) + 1}/{tts.sentence?.count ?? tts.playback.count}</span>
        </>
      )}
      <select className="tts-select" value={settings.ttsSpeed} onChange={(e) => update('ttsSpeed', Number(e.target.value))}
        aria-label="Narration speed" disabled={unavailable}>
        {SPEEDS.map((s) => <option key={s} value={s}>{s}×</option>)}
      </select>
      {(tts.status?.voices.length ?? 0) > 1 && (
        <select className="tts-select" value={settings.ttsVoice} onChange={(e) => update('ttsVoice', e.target.value)} aria-label="Voice" disabled={unavailable}>
          {tts.status!.voices.map((v) => <option key={v} value={v}>{v === 'F2' ? 'Voice F2' : v === 'M2' ? 'Voice M2' : v}</option>)}
        </select>
      )}
    </div>
  )
}
