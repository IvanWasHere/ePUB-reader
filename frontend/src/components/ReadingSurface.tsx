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
  IconPageDouble, IconSidebar, IconSkipBack, IconSkipFwd, IconSpeaker, IconStop, IconText, IconTrash,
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
  /** Turns a page in the paged layouts; returns false in scroll layout. */
  turnPage: (dir: 1 | -1) => boolean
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
/** Gap between pages in the paged layouts (must match the CSS column-gap). */
const PAGE_GAP = 64
/** Narrower than this (reading area, px), "two pages" shows one page. */
const MIN_SPREAD_WIDTH = 820

export function ReadingSurface(p: Props) {
  const { settings, update } = useSettings()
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
  const idx = chapter?.index ?? 0
  const prev = idx > 0 ? p.book.spine[idx - 1] : null
  const next = idx >= 0 && idx < spineCount - 1 ? p.book.spine[idx + 1] : null

  // ---- layout: continuous scroll, or pages (one or two side by side) ----
  const layout = settings.readerLayout
  const paged = layout !== 'scroll'
  const [wideEnough, setWideEnough] = useState(true)
  const cols = layout === 'double' && wideEnough ? 2 : 1
  const [pageInfo, setPageInfo] = useState({ page: 0, pages: 1 })
  const pagedRef = useRef(paged)
  pagedRef.current = paged
  /** Text offset at the top of the view, used to keep the place on re-layout. */
  const anchorOffset = useRef(0)

  // In scroll layout the wrapper scrolls vertically; in paged layouts the
  // article itself scrolls sideways, one screen (= one or two pages) at a time.
  const scrollEl = useCallback((): HTMLElement | null => (pagedRef.current ? articleRef.current : scrollerRef.current), [])
  const pageStep = (sc: HTMLElement) => sc.clientWidth + PAGE_GAP
  const maxOf = (sc: HTMLElement) => (pagedRef.current ? sc.scrollWidth - sc.clientWidth : sc.scrollHeight - sc.clientHeight)
  const fractionOf = (sc: HTMLElement) => {
    const m = maxOf(sc)
    return m > 0 ? Math.min(1, Math.max(0, (pagedRef.current ? sc.scrollLeft : sc.scrollTop) / m)) : 1
  }
  const pagesOf = (sc: HTMLElement) => {
    const step = pageStep(sc)
    const pages = Math.max(1, Math.round((sc.scrollWidth + PAGE_GAP) / step))
    return { page: Math.min(pages - 1, Math.round(sc.scrollLeft / step)), pages }
  }
  const goToPage = (sc: HTMLElement, i: number) => {
    sc.scrollLeft = Math.max(0, Math.min(i, pagesOf(sc).pages - 1)) * pageStep(sc)
  }
  /** Brings a rect (viewport coordinates) into view: its page, or near the top. */
  const reveal = (sc: HTMLElement, rect: DOMRect, topMargin: number) => {
    const box = sc.getBoundingClientRect()
    if (pagedRef.current) goToPage(sc, Math.floor((sc.scrollLeft + rect.left - box.left + 1) / pageStep(sc)))
    else sc.scrollTop = Math.max(0, sc.scrollTop + rect.top - box.top - topMargin)
  }
  const inView = (sc: HTMLElement, rect: DOMRect) => {
    const box = sc.getBoundingClientRect()
    return pagedRef.current
      ? rect.left >= box.left - 2 && rect.left < box.right - 2
      : rect.bottom > box.top && rect.top < box.bottom
  }
  const scrollToFraction = (sc: HTMLElement, f: number) => {
    if (pagedRef.current) goToPage(sc, Math.round((f * maxOf(sc)) / pageStep(sc)))
    else sc.scrollTop = f * maxOf(sc)
  }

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
    const sc = scrollEl(), el = articleRef.current
    if (!sc || !el) return
    programmaticScroll.current = Date.now()
    let placed = false
    if (t.fragment) {
      const anchor = el.querySelector(`[id="${CSS.escape(t.fragment)}"], [name="${CSS.escape(t.fragment)}"]`)
      if (anchor) { reveal(sc, anchor.getBoundingClientRect(), 24); placed = true }
    } else if (t.offset !== undefined && t.offset > 0) {
      const r = rangeFromOffsets(el, t.offset, t.offset + 1)
      const rect = r?.getClientRects()[0] ?? r?.getBoundingClientRect()
      if (rect && rect.height) { reveal(sc, rect, 32); placed = true }
    }
    if (!placed) {
      if (t.fraction && !t.fragment) scrollToFraction(sc, t.fraction)
      else if (pagedRef.current) sc.scrollLeft = 0
      else sc.scrollTop = 0
    }
    if (t.flashHighlight) {
      el.querySelectorAll(`mark[data-hl="${t.flashHighlight}"]`).forEach((m) => {
        m.classList.remove('flash')
        void (m as HTMLElement).offsetWidth
        m.classList.add('flash')
      })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollEl])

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
    const sc = scrollEl()!, el = articleRef.current!
    const box = sc.getBoundingClientRect()
    // Paged: the bottom of the last page on screen; scroll: the bottom middle.
    const x = pagedRef.current ? box.right - 40 : box.left + box.width / 2
    const doc = document as any
    for (let dy = 12; dy < 200; dy += 20) {
      const r = doc.caretRangeFromPoint?.(x, box.bottom - dy)
      if (r && el.contains(r.startContainer)) return offsetOf(el, r.startContainer, r.startOffset)
    }
    return (el.textContent ?? '').length
  }

  const measure = useCallback(() => {
    const sc = scrollEl(), el = articleRef.current
    if (!sc || !el || !chapter) return
    const f = fractionOf(sc)
    const from = Math.max(0, firstVisibleOffset(el, sc))
    anchorOffset.current = from
    if (pagedRef.current) setPageInfo(pagesOf(sc))
    setFraction(f)
    setVisible({ from, to: offsetAtBottom() })
    p.onPosition({ offset: from, fraction: f })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chapter, p.onPosition, scrollEl])

  useEffect(() => {
    const sc = scrollEl(), wrap = scrollerRef.current
    if (!sc || !wrap) return
    let raf = 0, timer = 0
    const onScroll = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => {
        setFraction(fractionOf(sc))
        if (pagedRef.current) setPageInfo(pagesOf(sc))
      })
      clearTimeout(timer)
      timer = window.setTimeout(measure, pagedRef.current ? 60 : 250)
    }
    const markUser = () => { userScrolledAt.current = Date.now() }
    const userEvents = ['wheel', 'touchmove', 'keydown', 'mousedown', 'reader-user-move']
    sc.addEventListener('scroll', onScroll, { passive: true })
    userEvents.forEach((ev) => wrap.addEventListener(ev, markUser, { passive: true }))
    return () => {
      sc.removeEventListener('scroll', onScroll)
      userEvents.forEach((ev) => wrap.removeEventListener(ev, markUser))
      cancelAnimationFrame(raf)
      clearTimeout(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [measure, paged, scrollEl])

  // ---- page turning (paged layouts) ----
  const turnPage = useCallback((dir: 1 | -1): boolean => {
    if (!pagedRef.current) return false
    const sc = articleRef.current
    if (!sc || !chapter) return true
    const { page, pages } = pagesOf(sc)
    userScrolledAt.current = Date.now()
    scrollerRef.current?.dispatchEvent(new Event('reader-user-move'))
    if (dir > 0) {
      if (page < pages - 1) goToPage(sc, page + 1)
      else if (next) p.onNavigate({ href: next.href })
    } else {
      if (page > 0) goToPage(sc, page - 1)
      else if (prev) p.onNavigate({ href: prev.href, fraction: 1 })
    }
    return true
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chapter, next, prev, p.onNavigate])
  const turnPageRef = useRef(turnPage)
  turnPageRef.current = turnPage

  // Mouse wheel / trackpad turn pages in the paged layouts. A swipe is one
  // page turn: events keep the lock while the gesture's momentum lasts.
  useEffect(() => {
    const wrap = scrollerRef.current
    if (!paged || !wrap) return
    let acc = 0, lockedUntil = 0, resetTimer = 0
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey) return // pinch zoom
      e.preventDefault()
      const now = Date.now()
      if (now < lockedUntil) { lockedUntil = now + 220; return }
      acc += Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY
      clearTimeout(resetTimer)
      resetTimer = window.setTimeout(() => { acc = 0 }, 180)
      if (Math.abs(acc) > 40) {
        turnPageRef.current(acc > 0 ? 1 : -1)
        acc = 0
        lockedUntil = now + 380
      }
    }
    wrap.addEventListener('wheel', onWheel, { passive: false })
    return () => { wrap.removeEventListener('wheel', onWheel); clearTimeout(resetTimer) }
  }, [paged])

  // Keep the place when the layout, font or window size changes.
  useLayoutEffect(() => {
    if (!chapter) return
    scrollToTarget({ offset: anchorOffset.current, nonce: -1 })
    measure()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout, cols, settings.fontSize, settings.lineHeight, settings.fontFamily])

  useEffect(() => {
    const wrap = scrollerRef.current
    if (!wrap) return
    let raf = 0, lastW = 0, lastH = 0
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      setWideEnough(width >= MIN_SPREAD_WIDTH)
      if (Math.abs(width - lastW) < 1 && Math.abs(height - lastH) < 1) return
      const first = lastW === 0
      lastW = width
      lastH = height
      if (first || !pagedRef.current) return
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => { scrollToTarget({ offset: anchorOffset.current, nonce: -1 }); measure() })
    })
    ro.observe(wrap)
    return () => { ro.disconnect(); cancelAnimationFrame(raf) }
  }, [scrollToTarget, measure])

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
      const el = articleRef.current, sc = scrollEl()
      startNarration(el && sc ? Math.max(0, firstVisibleOffset(el, sc)) : 0)
    }
  }, [tts.playback.state, startNarration, scrollEl])

  // Current-sentence highlight + auto-scroll.
  useEffect(() => {
    const el = articleRef.current, sc = scrollEl()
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
      const r = range.getClientRects()[0] ?? range.getBoundingClientRect()
      const box = sc.getBoundingClientRect()
      if (pagedRef.current) {
        // Turn to the page where the sentence starts.
        if (!inView(sc, r)) { programmaticScroll.current = Date.now(); reveal(sc, r, 0) }
      } else if (r.top < box.top + 40 || r.bottom > box.bottom - 60) {
        programmaticScroll.current = Date.now()
        sc.scrollTo({ top: sc.scrollTop + r.top - box.top - box.height / 3, behavior: 'smooth' })
      }
    }
    return clear
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tts.sentence, chapter, p.book.id, paged, cols])

  // Karaoke: highlight the word being spoken. Polled per frame from the
  // player's audio clock, so it pauses and resumes with the audio.
  useEffect(() => {
    const el = articleRef.current
    const s = tts.sentence
    if (!el || !s || !chapter || s.href !== chapter.href || s.bookId !== p.book.id || !settings.ttsWordHighlight) return
    const range = rangeFromOffsets(el, s.start, s.end)
    if (!range) return
    // Word k of the sentence text is the k-th run of non-space in the chapter slice.
    const words = [...range.toString().matchAll(/\S+/g)].map((m) => [s.start + m.index!, s.start + m.index! + m[0].length])
    let shown = -1
    let raf = 0
    const clear = () => {
      if (supportsHighlightAPI) (CSS as any).highlights.delete('tts-word')
      else unwrap(el.querySelectorAll('span.tts-word'))
    }
    const tick = () => {
      const w = ttsPlayer.currentWord(s)
      if (w !== shown) {
        clear()
        shown = w
        const at = words[w]
        if (at) {
          if (supportsHighlightAPI) {
            const r = rangeFromOffsets(el, at[0], at[1])
            if (r) {
              const h = new (window as any).Highlight(r)
              h.priority = 1
              ;(CSS as any).highlights.set('tts-word', h)
            }
          } else {
            wrapOffsets(el, at[0], at[1], () => { const sp = document.createElement('span'); sp.className = 'tts-word'; return sp })
          }
        }
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => { cancelAnimationFrame(raf); clear() }
  }, [tts.sentence, chapter, p.book.id, paged, cols, settings.ttsWordHighlight])

  // Manual scroll while narrating: continue from the new position at the
  // next sentence boundary (if enabled and the sentence left the view).
  useEffect(() => {
    if (!narratingHere || !settings.ttsFollowNavigation || tts.playback.state !== 'playing') return
    const wrap = scrollerRef.current, el = articleRef.current
    if (!wrap || !el) return
    let timer = 0
    const onUserScroll = () => {
      clearTimeout(timer)
      timer = window.setTimeout(() => {
        const s = ttsPlayer.getView().sentence
        const sc = scrollEl()
        if (!s || !sc) return
        const range = rangeFromOffsets(el, s.start, s.end)
        const r = range?.getClientRects()[0] ?? range?.getBoundingClientRect()
        if (r && inView(sc, r)) return // still visible
        const from = firstVisibleOffset(el, sc)
        if (from >= 0) startNarration(from)
      }, 900)
    }
    const evs = ['wheel', 'touchmove', 'keydown', 'reader-user-move']
    evs.forEach((ev) => wrap.addEventListener(ev, onUserScroll, { passive: true }))
    return () => {
      clearTimeout(timer)
      evs.forEach((ev) => wrap.removeEventListener(ev, onUserScroll))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [narratingHere, settings.ttsFollowNavigation, tts.playback.state, startNarration, scrollEl])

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
      const el = articleRef.current, sc = scrollEl()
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
    const el = articleRef.current, sc = scrollEl()
    if (!el || !sc || !chapter) return
    if (bookmarkHere) { p.onBookmarkDelete(bookmarkHere); return }
    const from = Math.max(0, firstVisibleOffset(el, sc))
    p.onBookmarkAdd(from, fractionOf(sc), snippetAt(el, from))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookmarkHere, chapter, p.onBookmarkAdd, p.onBookmarkDelete])

  useImperativeHandle(p.ref, () => ({
    togglePlay,
    stopNarration: () => { TTS.stop() },
    toggleBookmark,
    turnPage,
  }), [togglePlay, toggleBookmark, turnPage])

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
          p.onBookmarkAdd(at, fractionOf(scrollEl()!), snippetAt(el, at))
        }}>Add bookmark here</MenuItem>
      </>,
    })
  }

  // ---- layout ----
  const percent = spineCount ? Math.round(((Math.max(idx, 0) + fraction) / spineCount) * 100) : 0
  const spineEntry = chapter && chapter.index >= 0 ? p.book.spine[chapter.index] : null
  const chapterTitle = spineEntry?.title || chapter?.title || (chapter ? `Section ${idx + 1}` : '')
  const articleStyle = {
    '--reader-font-size': `${settings.fontSize}px`,
    '--reader-line-height': settings.lineHeight,
    '--page-gap': `${PAGE_GAP}px`,
  } as React.CSSProperties
  const twoPagesOn = layout === 'double'
  const toggleTwoPages = () => {
    if (twoPagesOn) update('readerLayout', settings.readerLayoutOne)
    else update('readerLayout', 'double')
  }
  const layoutTip = twoPagesOn
    ? (cols === 2 ? 'Show one page' : 'Two pages (window too narrow: showing one). Click for one page')
    : 'Show two pages side by side'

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
          <button className={`icon-btn${twoPagesOn ? ' on' : ''}`} onClick={toggleTwoPages} data-tip={layoutTip}
            aria-label="Two pages" aria-pressed={twoPagesOn}><IconPageDouble /></button>
          <button className="icon-btn" onClick={(e) => p.onOpenSettings(e.currentTarget.getBoundingClientRect())} data-tip="Font & theme" aria-label="Font and theme"><IconText /></button>
          <button className={`icon-btn${p.focusMode ? ' on' : ''}`} onClick={p.onToggleFocus} data-tip={`Distraction-free (${modKey}B)`} aria-label="Distraction-free mode"><IconFocus /></button>
        </div>
      </header>

      <div className={`reader-scroll${paged ? ` paged spread${cols}` : ''}`} ref={scrollerRef} tabIndex={0}>
        {paged && chapter && (
          <>
            <button className="page-turn prev" onClick={() => turnPage(-1)} disabled={pageInfo.page === 0 && !prev}
              aria-label="Previous page" data-tip="Previous page (←)"><IconChevronLeft size={22} /></button>
            <button className="page-turn next" onClick={() => turnPage(1)} disabled={pageInfo.page >= pageInfo.pages - 1 && !next}
              aria-label="Next page" data-tip="Next page (→)"><IconChevronRight size={22} /></button>
          </>
        )}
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
        {chapter && !paged && (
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
        <span className="pb-label">
          {chapter ? `${idx + 1} / ${spineCount}` : ''}
          {chapter && paged ? <span className="pb-page"> · p. {pageInfo.page + 1}/{pageInfo.pages}</span> : null}
        </span>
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
