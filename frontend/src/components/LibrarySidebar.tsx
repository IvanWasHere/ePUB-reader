import { useMemo, useState } from 'react'
import { BookEntry } from '../api'
import { LibrarySort, useSettings } from '../settings'
import {
  IconCollapse, IconExpand, IconGrid, IconImport, IconLibrary, IconList, IconSearch, IconSettings, IconTrash,
} from './Icons'
import { FloatingMenu, MenuItem, MenuState } from './Menu'
import { modKey } from '../lib/keys'

interface Props {
  books: BookEntry[]
  activeId: number | null
  loading: boolean
  onOpen: (id: number) => void
  onImport: () => void
  onRemove: (book: BookEntry) => void
  onOpenSettings: (anchor: DOMRect) => void
  /** Show the icon rail even when the library is expanded (distraction-free peek). */
  forceRail: boolean
  onExpand: () => void
}

const SORT_LABELS: Record<LibrarySort, string> = {
  recent: 'Recently read',
  title: 'Title',
  author: 'Author',
  progress: 'Progress',
}

function sortBooks(books: BookEntry[], sort: LibrarySort) {
  const s = [...books]
  const byTitle = (a: BookEntry, b: BookEntry) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' })
  switch (sort) {
    case 'recent':
      return s.sort((a, b) => Math.max(b.lastReadAt, b.importedAt) - Math.max(a.lastReadAt, a.importedAt))
    case 'title':
      return s.sort(byTitle)
    case 'author':
      return s.sort((a, b) => a.author.localeCompare(b.author, undefined, { sensitivity: 'base' }) || byTitle(a, b))
    case 'progress':
      return s.sort((a, b) => b.progress - a.progress || byTitle(a, b))
  }
}

export function LibrarySidebar({ books, activeId, loading, onOpen, onImport, onRemove, onOpenSettings, forceRail, onExpand }: Props) {
  const { settings, update } = useSettings()
  const [query, setQuery] = useState('')
  const [menu, setMenu] = useState<MenuState | null>(null)
  const collapsed = settings.libraryCollapsed || forceRail

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    const filtered = q ? books.filter((b) => b.title.toLowerCase().includes(q) || b.author.toLowerCase().includes(q)) : books
    return sortBooks(filtered, settings.librarySort)
  }, [books, query, settings.librarySort])

  const contextMenu = (e: React.MouseEvent, book: BookEntry) => {
    e.preventDefault()
    setMenu({
      x: e.clientX, y: e.clientY,
      content: <>
        <MenuItem onClick={() => { setMenu(null); onOpen(book.id) }}>Open</MenuItem>
        <MenuItem danger icon={<IconTrash size={15} />} onClick={() => { setMenu(null); onRemove(book) }}>Remove from library</MenuItem>
      </>,
    })
  }

  if (collapsed) {
    const ViewIcon = settings.libraryView === 'grid' ? IconGrid : IconList
    return (
      <nav className="icon-rail" aria-label="Library (collapsed)">
        <button className="rail-btn" data-tip={`Library (${modKey}L)`} onClick={onExpand} aria-label="Expand library">
          <IconLibrary size={20} />
        </button>
        <button className="rail-btn" data-tip={`Import EPUB (${modKey}O)`} onClick={onImport} aria-label="Import EPUB">
          <IconImport size={20} />
        </button>
        <button className="rail-btn" data-tip={settings.libraryView === 'grid' ? 'Grid view' : 'List view'}
          onClick={onExpand} aria-label="Library view">
          <ViewIcon size={20} />
        </button>
        <div className="rail-spacer" />
        <button className="rail-btn" data-tip="Settings" onClick={(e) => onOpenSettings(e.currentTarget.getBoundingClientRect())} aria-label="Settings">
          <IconSettings size={20} />
        </button>
      </nav>
    )
  }

  return (
    <aside className="library-sidebar" aria-label="Library">
      <header className="lib-header">
        <h1>Library</h1>
        <div className="lib-header-actions">
          <button className="icon-btn" data-tip={`Import (${modKey}O)`} onClick={onImport} aria-label="Import EPUB"><IconImport /></button>
          <button className="icon-btn" data-tip="Settings" onClick={(e) => onOpenSettings(e.currentTarget.getBoundingClientRect())} aria-label="Settings"><IconSettings /></button>
          <button className="icon-btn" data-tip={`Collapse (${modKey}L)`} onClick={() => update('libraryCollapsed', true)} aria-label="Collapse library"><IconCollapse /></button>
        </div>
      </header>
      <div className="lib-tools">
        <label className="search">
          <IconSearch size={15} />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search title or author" aria-label="Search library" />
        </label>
        <div className="lib-tools-row">
          <select value={settings.librarySort} onChange={(e) => update('librarySort', e.target.value as LibrarySort)} aria-label="Sort by">
            {Object.entries(SORT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <div className="segmented" role="group" aria-label="View mode">
            <button className={settings.libraryView === 'grid' ? 'on' : ''} onClick={() => update('libraryView', 'grid')} aria-label="Grid view" data-tip="Grid"><IconGrid size={15} /></button>
            <button className={settings.libraryView === 'list' ? 'on' : ''} onClick={() => update('libraryView', 'list')} aria-label="List view" data-tip="List"><IconList size={15} /></button>
          </div>
        </div>
      </div>

      <div className="lib-scroll">
        {loading ? null : books.length === 0 ? (
          <div className="lib-empty">
            <p>No books yet.</p>
            <p className="muted">Drop .epub files anywhere in the window, or</p>
            <button className="btn primary" onClick={onImport}><IconImport size={16} /> Import EPUB</button>
          </div>
        ) : visible.length === 0 ? (
          <p className="lib-empty muted">No books match “{query}”.</p>
        ) : settings.libraryView === 'grid' ? (
          <ul className="book-grid">
            {visible.map((b) => (
              <li key={b.id}>
                <button className={`book-card${b.id === activeId ? ' active' : ''}`} onClick={() => onOpen(b.id)} onContextMenu={(e) => contextMenu(e, b)} title={`${b.title}${b.author ? ' — ' + b.author : ''}`}>
                  <Cover book={b} />
                  <span className="book-card-title">{b.title}</span>
                  <span className="book-card-author">{b.author || 'Unknown author'}</span>
                  <ProgressMeter value={b.progress} />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <ul className="book-list">
            {visible.map((b) => (
              <li key={b.id}>
                <button className={`book-row${b.id === activeId ? ' active' : ''}`} onClick={() => onOpen(b.id)} onContextMenu={(e) => contextMenu(e, b)}>
                  <Cover book={b} small />
                  <span className="book-row-text">
                    <span className="book-row-title">{b.title}</span>
                    <span className="book-row-author">{b.author || 'Unknown author'}</span>
                    <ProgressMeter value={b.progress} />
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <FloatingMenu menu={menu} onClose={() => setMenu(null)} />
    </aside>
  )
}

function ProgressMeter({ value }: { value: number }) {
  const pct = Math.round(value * 100)
  return (
    <span className="meter" title={`${pct}% read`}>
      <span className="meter-track"><span className="meter-fill" style={{ width: `${pct}%` }} /></span>
      <span className="meter-label">{pct > 0 ? `${pct}%` : 'New'}</span>
    </span>
  )
}

const COVER_HUES = [12, 32, 145, 190, 215, 262, 330]

export function Cover({ book, small }: { book: BookEntry; small?: boolean }) {
  const [failed, setFailed] = useState(false)
  if (book.coverUrl && !failed) {
    return <img className={`cover${small ? ' small' : ''}`} src={book.coverUrl} alt="" loading="lazy" onError={() => setFailed(true)} />
  }
  let h = 0
  for (const c of book.title) h = (h * 31 + c.charCodeAt(0)) >>> 0
  const hue = COVER_HUES[h % COVER_HUES.length]
  return (
    <span className={`cover placeholder${small ? ' small' : ''}`} style={{ '--cover-hue': hue } as React.CSSProperties} aria-hidden="true">
      <span className="ph-title">{book.title}</span>
      {!small && <span className="ph-author">{book.author}</span>}
    </span>
  )
}
