import { useEffect, useMemo, useRef, useState } from 'react'
import { BookmarkItem, HIGHLIGHT_COLORS, HighlightColor, HighlightItem, OpenedBook, TOCEntry } from '../api'
import { BookTab, useSettings } from '../settings'
import { relativeTime, modKey } from '../lib/keys'
import { IconBookmark, IconChevronDown, IconChevronRight, IconPencil, IconTrash } from './Icons'
import { FloatingMenu, MenuItem, MenuState } from './Menu'

export interface NavTarget {
  href: string
  offset?: number
  fraction?: number
}

interface Props {
  book: OpenedBook
  currentHref: string
  highlights: HighlightItem[]
  bookmarks: BookmarkItem[]
  onNavigate: (t: NavTarget) => void
  onHighlightColor: (h: HighlightItem, c: HighlightColor) => void
  onHighlightDelete: (h: HighlightItem) => void
  onBookmarkAdd: () => void
  onBookmarkRename: (b: BookmarkItem, label: string) => void
  onBookmarkDelete: (b: BookmarkItem) => void
}

const TABS: { id: BookTab; label: string }[] = [
  { id: 'chapters', label: 'Chapters' },
  { id: 'highlights', label: 'Highlights' },
  { id: 'bookmarks', label: 'Bookmarks' },
]

export function BookSidebar(p: Props) {
  const { settings, update } = useSettings()
  const tab = settings.bookTab
  const counts: Record<BookTab, number | null> = { chapters: null, highlights: p.highlights.length, bookmarks: p.bookmarks.length }

  return (
    <aside className="book-sidebar" aria-label="Book navigation">
      <header className="bs-header">
        <div className="bs-title" title={p.book.title}>{p.book.title}</div>
        {p.book.author && <div className="bs-author">{p.book.author}</div>}
      </header>
      <div className="tabs" role="tablist">
        {TABS.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} className={`tab${tab === t.id ? ' on' : ''}`} onClick={() => update('bookTab', t.id)}>
            {t.label}{counts[t.id] ? <span className="tab-count">{counts[t.id]}</span> : null}
          </button>
        ))}
      </div>
      <div className="bs-scroll" role="tabpanel">
        {tab === 'chapters' && <ChapterTree toc={p.book.toc} currentHref={p.currentHref} onNavigate={p.onNavigate} />}
        {tab === 'highlights' && <HighlightList {...p} />}
        {tab === 'bookmarks' && <BookmarkList {...p} />}
      </div>
    </aside>
  )
}

const baseHref = (h: string) => h.split('#')[0]

function containsHref(e: TOCEntry, href: string): boolean {
  return baseHref(e.href) === href || e.children.some((c) => containsHref(c, href))
}

function ChapterTree({ toc, currentHref, onNavigate }: { toc: TOCEntry[]; currentHref: string; onNavigate: (t: NavTarget) => void }) {
  const [open, setOpen] = useState<Set<string>>(() => new Set())
  const activeRef = useRef<HTMLButtonElement>(null)

  // Keep the branch of the current chapter expanded.
  useEffect(() => {
    const path: string[] = []
    const walk = (es: TOCEntry[], prefix: string): boolean => {
      for (let i = 0; i < es.length; i++) {
        const key = prefix + i
        if (es[i].children.length && es[i].children.some((c) => containsHref(c, currentHref))) {
          path.push(key)
          walk(es[i].children, key + '.')
          return true
        }
      }
      return false
    }
    walk(toc, '')
    if (path.length) setOpen((s) => new Set([...s, ...path]))
  }, [toc, currentHref])

  useEffect(() => { activeRef.current?.scrollIntoView({ block: 'nearest' }) }, [currentHref])

  // Only the first entry pointing at the current chapter is marked active.
  let marked = false
  const render = (es: TOCEntry[], prefix: string, depth: number) => (
    <ul className="toc" role={depth === 0 ? 'tree' : 'group'}>
      {es.map((e, i) => {
        const key = prefix + i
        const hasKids = e.children.length > 0
        const isOpen = open.has(key)
        const active = !marked && baseHref(e.href) === currentHref
        if (active) marked = true
        return (
          <li key={key} role="treeitem" aria-expanded={hasKids ? isOpen : undefined}>
            <div className={`toc-row${active ? ' active' : ''}`} style={{ paddingLeft: 8 + depth * 14 }}>
              {hasKids ? (
                <button className="toc-twisty" aria-label={isOpen ? 'Collapse' : 'Expand'}
                  onClick={() => setOpen((s) => { const n = new Set(s); n.has(key) ? n.delete(key) : n.add(key); return n })}>
                  {isOpen ? <IconChevronDown size={14} /> : <IconChevronRight size={14} />}
                </button>
              ) : <span className="toc-twisty-space" />}
              <button ref={active ? activeRef : undefined} className="toc-link" onClick={() => onNavigate({ href: e.href })} title={e.title}>
                {e.title || 'Untitled section'}
              </button>
            </div>
            {hasKids && isOpen && render(e.children, key + '.', depth + 1)}
          </li>
        )
      })}
    </ul>
  )
  if (!toc.length) return <p className="bs-empty">This book has no table of contents.</p>
  return render(toc, '', 0)
}

function HighlightList({ highlights, onNavigate, onHighlightColor, onHighlightDelete }: Props) {
  const [menu, setMenu] = useState<MenuState | null>(null)
  if (!highlights.length) {
    return <p className="bs-empty">No highlights yet. Select text in the book and pick a color.</p>
  }
  const openMenu = (e: React.MouseEvent, h: HighlightItem) => {
    e.preventDefault()
    setMenu({
      x: e.clientX, y: e.clientY,
      content: <>
        <div className="menu-swatches">
          {HIGHLIGHT_COLORS.map((c) => (
            <button key={c} className={`swatch hl-${c}${c === h.color ? ' on' : ''}`} aria-label={`Color ${c}`} title={c}
              onClick={() => { setMenu(null); onHighlightColor(h, c) }} />
          ))}
        </div>
        <MenuItem danger icon={<IconTrash size={15} />} onClick={() => { setMenu(null); onHighlightDelete(h) }}>Delete highlight</MenuItem>
      </>,
    })
  }
  return (
    <>
      <ul className="annot-list">
        {highlights.map((h) => (
          <li key={h.id}>
            <button className="annot" onClick={() => onNavigate({ href: h.href, offset: h.start })} onContextMenu={(e) => openMenu(e, h)}>
              <span className={`annot-bar hl-${h.color}`} />
              <span className="annot-body">
                <span className="annot-text">{h.text}</span>
                <span className="annot-meta">{h.chapterTitle || `Section ${h.chapterIndex + 1}`} · {relativeTime(h.createdAt)}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      <p className="bs-hint">Right-click a highlight to change its color or delete it.</p>
      <FloatingMenu menu={menu} onClose={() => setMenu(null)} />
    </>
  )
}

function BookmarkList({ bookmarks, onNavigate, onBookmarkAdd, onBookmarkRename, onBookmarkDelete }: Props) {
  const [menu, setMenu] = useState<MenuState | null>(null)
  const [editing, setEditing] = useState<number | null>(null)
  const [draft, setDraft] = useState('')

  const sorted = useMemo(() => bookmarks, [bookmarks])
  const openMenu = (e: React.MouseEvent, b: BookmarkItem) => {
    e.preventDefault()
    setMenu({
      x: e.clientX, y: e.clientY,
      content: <>
        <MenuItem icon={<IconPencil size={15} />} onClick={() => { setMenu(null); setEditing(b.id); setDraft(b.label) }}>Rename</MenuItem>
        <MenuItem danger icon={<IconTrash size={15} />} onClick={() => { setMenu(null); onBookmarkDelete(b) }}>Delete bookmark</MenuItem>
      </>,
    })
  }
  const commit = (b: BookmarkItem) => {
    setEditing(null)
    if (draft.trim() !== b.label) onBookmarkRename(b, draft.trim())
  }
  return (
    <>
      <div className="bs-actions">
        <button className="btn small" onClick={onBookmarkAdd}><IconBookmark size={15} /> Bookmark this page <kbd>{modKey}D</kbd></button>
      </div>
      {!sorted.length ? (
        <p className="bs-empty">No bookmarks yet.</p>
      ) : (
        <ul className="annot-list">
          {sorted.map((b) => (
            <li key={b.id}>
              {editing === b.id ? (
                <div className="annot editing">
                  <input autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} aria-label="Bookmark label"
                    onBlur={() => commit(b)}
                    onKeyDown={(e) => { if (e.key === 'Enter') commit(b); if (e.key === 'Escape') setEditing(null) }} />
                </div>
              ) : (
                <button className="annot" onClick={() => onNavigate({ href: b.href, offset: b.offset, fraction: b.fraction })} onContextMenu={(e) => openMenu(e, b)}>
                  <span className="annot-icon"><IconBookmark size={15} /></span>
                  <span className="annot-body">
                    <span className="annot-text">{b.label || 'Bookmark'}</span>
                    <span className="annot-meta">{b.chapterTitle || `Section ${b.chapterIndex + 1}`} · {relativeTime(b.createdAt)}</span>
                  </span>
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <FloatingMenu menu={menu} onClose={() => setMenu(null)} />
    </>
  )
}
