package services

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"epubreader/internal/epub"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// Book opens books and renders their chapters.
type Book struct{ core *Core }

// NewBook creates the Book service.
func NewBook(c *Core) *Book { return &Book{core: c} }

// SpineEntry is one chapter in reading order.
type SpineEntry struct {
	Index     int    `json:"index"`
	Href      string `json:"href"`
	Title     string `json:"title"`
	ChapterID int64  `json:"chapterId"`
	Linear    bool   `json:"linear"`
}

// Position is a place in a book: a chapter, a character offset into the
// chapter's text and the scroll fraction of the chapter (0..1).
type Position struct {
	Href     string  `json:"href"`
	Offset   int     `json:"offset"`
	Fraction float64 `json:"fraction"`
}

// OpenedBook is what the reader needs to show a book.
type OpenedBook struct {
	ID       int64           `json:"id"`
	Title    string          `json:"title"`
	Author   string          `json:"author"`
	Language string          `json:"language"`
	Spine    []SpineEntry    `json:"spine"`
	TOC      []epub.TOCEntry `json:"toc"`
	Position *Position       `json:"position"` // nil when never read
	Percent  float64         `json:"percent"`
}

// ChapterContent is a rendered chapter.
type ChapterContent struct {
	Href  string `json:"href"`
	Index int    `json:"index"`
	Title string `json:"title"`
	HTML  string `json:"html"`
}

// Open parses a library book and returns its spine, TOC and saved position.
func (s *Book) Open(id int64) (OpenedBook, error) {
	b, err := s.core.openBook(id)
	if err != nil {
		return OpenedBook{}, err
	}
	ob := OpenedBook{ID: id, Title: b.Metadata.Title, Author: b.Metadata.Author, Language: b.Metadata.Language, TOC: b.TOC}

	chapterIDs, err := s.chapterIDs(id, b)
	if err != nil {
		return OpenedBook{}, err
	}
	titles := map[string]string{}
	rows, err := s.core.DB.Query(`SELECT href, title FROM chapters WHERE book_id = ?`, id)
	if err == nil {
		for rows.Next() {
			var h, t string
			rows.Scan(&h, &t)
			titles[h] = t
		}
		rows.Close()
	}
	for i, it := range b.Spine {
		ob.Spine = append(ob.Spine, SpineEntry{Index: i, Href: it.Href, Title: titles[it.Href], ChapterID: chapterIDs[it.Href], Linear: it.Linear})
	}

	var href sql.NullString
	var anchor string
	var percent float64
	err = s.core.DB.QueryRow(`SELECT c.href, p.anchor, p.percent FROM progress p LEFT JOIN chapters c ON c.id = p.chapter_id WHERE p.book_id = ?`, id).
		Scan(&href, &anchor, &percent)
	if err == nil && href.Valid {
		var pos Position
		json.Unmarshal([]byte(anchor), &pos)
		pos.Href = href.String
		ob.Position = &pos
		ob.Percent = percent
	} else if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return OpenedBook{}, err
	}
	s.core.DB.Exec(`UPDATE books SET last_read_at = ? WHERE id = ?`, now(), id)
	return ob, nil
}

// GetChapter renders one chapter (href is the archive path from the spine;
// a "#fragment" is ignored).
func (s *Book) GetChapter(id int64, href string) (ChapterContent, error) {
	b, err := s.core.openBook(id)
	if err != nil {
		return ChapterContent{}, err
	}
	href, _, _ = strings.Cut(href, "#")
	idx := -1
	for i, it := range b.Spine {
		if it.Href == href {
			idx = i
			break
		}
	}
	if idx < 0 && !b.Has(href) {
		return ChapterContent{}, fmt.Errorf("chapter %q not found", href)
	}
	ch, err := b.RenderChapter(href, func(p string) string { return resourceURL(id, p) })
	if err != nil {
		return ChapterContent{}, fmt.Errorf("render %s: %w", href, err)
	}
	return ChapterContent{Href: href, Index: idx, Title: ch.Title, HTML: ch.HTML}, nil
}

// OpenExternal opens an external link from a book in the OS browser.
func (s *Book) OpenExternal(link string) {
	if ctx := s.core.context(); ctx != nil && (strings.HasPrefix(link, "http://") || strings.HasPrefix(link, "https://") || strings.HasPrefix(link, "mailto:")) {
		runtime.BrowserOpenURL(ctx, link)
	}
}

// chapterIDs maps spine hrefs to chapters.id, creating missing rows.
func (s *Book) chapterIDs(bookID int64, b *epub.Book) (map[string]int64, error) {
	ids, err := chapterIDMap(s.core.DB, bookID)
	if err != nil {
		return nil, err
	}
	if len(ids) < len(b.Spine) {
		tx, err := s.core.DB.Begin()
		if err != nil {
			return nil, err
		}
		if err := insertChapters(tx, bookID, b); err != nil {
			tx.Rollback()
			return nil, err
		}
		if err := tx.Commit(); err != nil {
			return nil, err
		}
		return chapterIDMap(s.core.DB, bookID)
	}
	return ids, nil
}

func chapterIDMap(db *sql.DB, bookID int64) (map[string]int64, error) {
	rows, err := db.Query(`SELECT id, href FROM chapters WHERE book_id = ?`, bookID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	m := map[string]int64{}
	for rows.Next() {
		var id int64
		var h string
		if err := rows.Scan(&id, &h); err != nil {
			return nil, err
		}
		m[h] = id
	}
	return m, rows.Err()
}

// chapterID returns chapters.id for a book's chapter href.
func chapterID(db *sql.DB, bookID int64, href string) (int64, error) {
	href, _, _ = strings.Cut(href, "#")
	var id int64
	err := db.QueryRow(`SELECT id FROM chapters WHERE book_id = ? AND href = ?`, bookID, href).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, fmt.Errorf("chapter %q is not part of book %d", href, bookID)
	}
	return id, err
}
