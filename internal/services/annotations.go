package services

import (
	"encoding/json"
	"errors"
	"sort"
	"strings"
)

// ---- Highlights ----

// Highlight persists text highlights.
type Highlight struct{ core *Core }

// NewHighlight creates the Highlight service.
func NewHighlight(c *Core) *Highlight { return &Highlight{core: c} }

// HighlightColors are the accepted highlight colors.
var HighlightColors = []string{"yellow", "green", "blue", "pink", "purple"}

// HighlightInput creates a highlight. Start and End are character offsets
// into the chapter's text content.
type HighlightInput struct {
	BookID int64  `json:"bookId"`
	Href   string `json:"href"`
	Start  int    `json:"start"`
	End    int    `json:"end"`
	Text   string `json:"text"`
	Color  string `json:"color"`
}

// HighlightItem is a stored highlight.
type HighlightItem struct {
	ID           int64  `json:"id"`
	BookID       int64  `json:"bookId"`
	Href         string `json:"href"`
	ChapterTitle string `json:"chapterTitle"`
	ChapterIndex int    `json:"chapterIndex"`
	Start        int    `json:"start"`
	End          int    `json:"end"`
	Text         string `json:"text"`
	Color        string `json:"color"`
	CreatedAt    int64  `json:"createdAt"`
}

type rangeAnchor struct {
	Start int `json:"start"`
	End   int `json:"end"`
}

// Save stores a new highlight.
func (h *Highlight) Save(in HighlightInput) (HighlightItem, error) {
	if in.End <= in.Start {
		return HighlightItem{}, errors.New("empty highlight")
	}
	if !validColor(in.Color) {
		in.Color = "yellow"
	}
	cid, err := chapterID(h.core.DB, in.BookID, in.Href)
	if err != nil {
		return HighlightItem{}, err
	}
	anchor, _ := json.Marshal(rangeAnchor{in.Start, in.End})
	r, err := h.core.DB.Exec(`INSERT INTO highlights (book_id, chapter_id, anchor, text, color, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
		in.BookID, cid, string(anchor), strings.TrimSpace(in.Text), in.Color, now())
	if err != nil {
		return HighlightItem{}, err
	}
	id, _ := r.LastInsertId()
	return h.get(id)
}

// SetColor changes a highlight's color.
func (h *Highlight) SetColor(id int64, color string) (HighlightItem, error) {
	if !validColor(color) {
		return HighlightItem{}, errors.New("unknown color " + color)
	}
	if _, err := h.core.DB.Exec(`UPDATE highlights SET color = ? WHERE id = ?`, color, id); err != nil {
		return HighlightItem{}, err
	}
	return h.get(id)
}

// Delete removes a highlight.
func (h *Highlight) Delete(id int64) error {
	_, err := h.core.DB.Exec(`DELETE FROM highlights WHERE id = ?`, id)
	return err
}

// List returns a book's highlights, newest first.
func (h *Highlight) List(bookID int64) ([]HighlightItem, error) {
	return h.query(`WHERE h.book_id = ? ORDER BY h.created_at DESC, h.id DESC`, bookID)
}

func (h *Highlight) get(id int64) (HighlightItem, error) {
	items, err := h.query(`WHERE h.id = ?`, id)
	if err != nil {
		return HighlightItem{}, err
	}
	if len(items) == 0 {
		return HighlightItem{}, errors.New("highlight not found")
	}
	return items[0], nil
}

func (h *Highlight) query(where string, args ...any) ([]HighlightItem, error) {
	rows, err := h.core.DB.Query(`SELECT h.id, h.book_id, c.href, c.title, c.order_index, h.anchor, h.text, h.color, h.created_at
		FROM highlights h JOIN chapters c ON c.id = h.chapter_id `+where, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []HighlightItem{}
	for rows.Next() {
		var it HighlightItem
		var anchor string
		if err := rows.Scan(&it.ID, &it.BookID, &it.Href, &it.ChapterTitle, &it.ChapterIndex, &anchor, &it.Text, &it.Color, &it.CreatedAt); err != nil {
			return nil, err
		}
		var a rangeAnchor
		json.Unmarshal([]byte(anchor), &a)
		it.Start, it.End = a.Start, a.End
		out = append(out, it)
	}
	return out, rows.Err()
}

func validColor(c string) bool {
	for _, v := range HighlightColors {
		if v == c {
			return true
		}
	}
	return false
}

// ---- Bookmarks ----

// Bookmark persists bookmarks.
type Bookmark struct{ core *Core }

// NewBookmark creates the Bookmark service.
func NewBookmark(c *Core) *Bookmark { return &Bookmark{core: c} }

// BookmarkInput creates a bookmark at a position.
type BookmarkInput struct {
	BookID   int64   `json:"bookId"`
	Href     string  `json:"href"`
	Offset   int     `json:"offset"`
	Fraction float64 `json:"fraction"`
	Label    string  `json:"label"`
}

// BookmarkItem is a stored bookmark.
type BookmarkItem struct {
	ID           int64   `json:"id"`
	BookID       int64   `json:"bookId"`
	Href         string  `json:"href"`
	ChapterTitle string  `json:"chapterTitle"`
	ChapterIndex int     `json:"chapterIndex"`
	Offset       int     `json:"offset"`
	Fraction     float64 `json:"fraction"`
	Label        string  `json:"label"`
	CreatedAt    int64   `json:"createdAt"`
}

type pointAnchor struct {
	Offset   int     `json:"offset"`
	Fraction float64 `json:"fraction"`
}

// Save stores a new bookmark.
func (b *Bookmark) Save(in BookmarkInput) (BookmarkItem, error) {
	cid, err := chapterID(b.core.DB, in.BookID, in.Href)
	if err != nil {
		return BookmarkItem{}, err
	}
	anchor, _ := json.Marshal(pointAnchor{in.Offset, in.Fraction})
	r, err := b.core.DB.Exec(`INSERT INTO bookmarks (book_id, chapter_id, anchor, label, created_at) VALUES (?, ?, ?, ?, ?)`,
		in.BookID, cid, string(anchor), strings.TrimSpace(in.Label), now())
	if err != nil {
		return BookmarkItem{}, err
	}
	id, _ := r.LastInsertId()
	items, err := b.query(`WHERE m.id = ?`, id)
	if err != nil || len(items) == 0 {
		return BookmarkItem{}, err
	}
	return items[0], nil
}

// Rename changes a bookmark's label.
func (b *Bookmark) Rename(id int64, label string) error {
	_, err := b.core.DB.Exec(`UPDATE bookmarks SET label = ? WHERE id = ?`, strings.TrimSpace(label), id)
	return err
}

// Delete removes a bookmark.
func (b *Bookmark) Delete(id int64) error {
	_, err := b.core.DB.Exec(`DELETE FROM bookmarks WHERE id = ?`, id)
	return err
}

// List returns a book's bookmarks in reading order.
func (b *Bookmark) List(bookID int64) ([]BookmarkItem, error) {
	items, err := b.query(`WHERE m.book_id = ?`, bookID)
	if err != nil {
		return nil, err
	}
	// Reading order: chapter, then offset within the chapter.
	sort.SliceStable(items, func(i, j int) bool {
		x, y := items[i], items[j]
		if x.ChapterIndex != y.ChapterIndex {
			return x.ChapterIndex < y.ChapterIndex
		}
		return x.Offset < y.Offset
	})
	return items, nil
}

func (b *Bookmark) query(where string, args ...any) ([]BookmarkItem, error) {
	rows, err := b.core.DB.Query(`SELECT m.id, m.book_id, c.href, c.title, c.order_index, m.anchor, m.label, m.created_at
		FROM bookmarks m JOIN chapters c ON c.id = m.chapter_id `+where, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []BookmarkItem{}
	for rows.Next() {
		var it BookmarkItem
		var anchor string
		if err := rows.Scan(&it.ID, &it.BookID, &it.Href, &it.ChapterTitle, &it.ChapterIndex, &anchor, &it.Label, &it.CreatedAt); err != nil {
			return nil, err
		}
		var a pointAnchor
		json.Unmarshal([]byte(anchor), &a)
		it.Offset, it.Fraction = a.Offset, a.Fraction
		out = append(out, it)
	}
	return out, rows.Err()
}

// ---- Progress ----

// Progress persists the reading position.
type Progress struct{ core *Core }

// NewProgress creates the Progress service.
func NewProgress(c *Core) *Progress { return &Progress{core: c} }

// ProgressInput is the current reading position and overall percentage (0..1).
type ProgressInput struct {
	BookID   int64   `json:"bookId"`
	Href     string  `json:"href"`
	Offset   int     `json:"offset"`
	Fraction float64 `json:"fraction"`
	Percent  float64 `json:"percent"`
}

// Save stores the reading position and updates the book's progress.
func (p *Progress) Save(in ProgressInput) error {
	cid, err := chapterID(p.core.DB, in.BookID, in.Href)
	if err != nil {
		return err
	}
	pct := min(max(in.Percent, 0), 1)
	anchor, _ := json.Marshal(pointAnchor{in.Offset, in.Fraction})
	t := now()
	if _, err := p.core.DB.Exec(`INSERT INTO progress (book_id, chapter_id, anchor, percent, updated_at) VALUES (?, ?, ?, ?, ?)
		ON CONFLICT(book_id) DO UPDATE SET chapter_id = excluded.chapter_id, anchor = excluded.anchor, percent = excluded.percent, updated_at = excluded.updated_at`,
		in.BookID, cid, string(anchor), pct, t); err != nil {
		return err
	}
	_, err = p.core.DB.Exec(`UPDATE books SET progress = ?, last_read_at = ? WHERE id = ?`, pct, t, in.BookID)
	return err
}

// ---- Settings ----

// Settings is a persistent key/value store for UI state.
type Settings struct{ core *Core }

// NewSettings creates the Settings service.
func NewSettings(c *Core) *Settings { return &Settings{core: c} }

// GetAll returns every stored setting.
func (s *Settings) GetAll() (map[string]string, error) {
	rows, err := s.core.DB.Query(`SELECT key, value FROM settings`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]string{}
	for rows.Next() {
		var k, v string
		if err := rows.Scan(&k, &v); err != nil {
			return nil, err
		}
		out[k] = v
	}
	return out, rows.Err()
}

// Set stores one setting.
func (s *Settings) Set(key, value string) error {
	_, err := s.core.DB.Exec(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, key, value)
	return err
}
