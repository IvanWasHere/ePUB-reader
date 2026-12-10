package services

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"strings"

	"epubreader/internal/epub"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// Library manages the imported books.
type Library struct{ core *Core }

// NewLibrary creates the Library service.
func NewLibrary(c *Core) *Library { return &Library{core: c} }

// BookEntry is one book as shown in the library sidebar.
type BookEntry struct {
	ID         int64   `json:"id"`
	Title      string  `json:"title"`
	Author     string  `json:"author"`
	CoverURL   string  `json:"coverUrl"`
	Progress   float64 `json:"progress"` // 0..1
	ImportedAt int64   `json:"importedAt"`
	LastReadAt int64   `json:"lastReadAt"`
}

// ImportError describes a file that could not be imported.
type ImportError struct {
	Path    string `json:"path"`
	Message string `json:"message"`
}

// ImportResult is returned by Import.
type ImportResult struct {
	Imported  []BookEntry   `json:"imported"`
	Duplicate []BookEntry   `json:"duplicate"`
	Errors    []ImportError `json:"errors"`
}

// List returns every book in the library.
func (l *Library) List() ([]BookEntry, error) {
	rows, err := l.core.DB.Query(`SELECT id, title, author, cover_path, progress, imported_at, last_read_at FROM books ORDER BY id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []BookEntry{}
	for rows.Next() {
		var e BookEntry
		var cover string
		if err := rows.Scan(&e.ID, &e.Title, &e.Author, &cover, &e.Progress, &e.ImportedAt, &e.LastReadAt); err != nil {
			return nil, err
		}
		e.CoverURL = coverURL(e.ID, cover)
		out = append(out, e)
	}
	return out, rows.Err()
}

// ChooseAndImport opens the OS file picker for .epub files and imports them.
func (l *Library) ChooseAndImport() (ImportResult, error) {
	ctx := l.core.context()
	if ctx == nil {
		return ImportResult{}, errors.New("app not ready")
	}
	paths, err := runtime.OpenMultipleFilesDialog(ctx, runtime.OpenDialogOptions{
		Title:   "Import EPUB books",
		Filters: []runtime.FileFilter{{DisplayName: "EPUB books (*.epub)", Pattern: "*.epub"}},
	})
	if err != nil || len(paths) == 0 {
		return ImportResult{Imported: []BookEntry{}, Duplicate: []BookEntry{}, Errors: []ImportError{}}, err
	}
	return l.Import(paths)
}

// Import copies the given EPUB files into the data directory and indexes
// them. Files already in the library (same content) are reported as
// duplicates; unreadable files are reported in Errors.
func (l *Library) Import(paths []string) (ImportResult, error) {
	res := ImportResult{Imported: []BookEntry{}, Duplicate: []BookEntry{}, Errors: []ImportError{}}
	for _, p := range paths {
		e, dup, err := l.importOne(p)
		switch {
		case err != nil:
			res.Errors = append(res.Errors, ImportError{Path: p, Message: err.Error()})
		case dup:
			res.Duplicate = append(res.Duplicate, e)
		default:
			res.Imported = append(res.Imported, e)
		}
	}
	if len(res.Imported) > 0 {
		l.core.emit("library:changed")
	}
	return res, nil
}

func (l *Library) importOne(src string) (BookEntry, bool, error) {
	if !strings.EqualFold(filepath.Ext(src), ".epub") {
		return BookEntry{}, false, errors.New("not an .epub file")
	}
	hash, err := fileHash(src)
	if err != nil {
		return BookEntry{}, false, err
	}
	var existing int64
	if err := l.core.DB.QueryRow(`SELECT id FROM books WHERE file_hash = ?`, hash).Scan(&existing); err == nil {
		e, err := l.get(existing)
		return e, true, err
	}

	// Validate before copying.
	b, err := epub.Open(src)
	if err != nil {
		return BookEntry{}, false, err
	}
	defer b.Close()

	dst := filepath.Join(l.core.DataDir, "books", hash+".epub")
	if err := copyFile(src, dst); err != nil {
		return BookEntry{}, false, fmt.Errorf("copy into library: %w", err)
	}

	tx, err := l.core.DB.Begin()
	if err != nil {
		return BookEntry{}, false, err
	}
	defer tx.Rollback()
	r, err := tx.Exec(`INSERT INTO books (title, author, source_path, file_hash, imported_at) VALUES (?, ?, ?, ?, ?)`,
		b.Metadata.Title, b.Metadata.Author, dst, hash, now())
	if err != nil {
		return BookEntry{}, false, err
	}
	id, _ := r.LastInsertId()
	if err := insertChapters(tx, id, b); err != nil {
		return BookEntry{}, false, err
	}
	if href := b.CoverHref(); href != "" {
		if data, err := b.ReadFile(href); err == nil {
			ext := strings.ToLower(path.Ext(href))
			if ext == "" {
				ext = ".jpg"
			}
			cp := filepath.Join(l.core.DataDir, "covers", fmt.Sprintf("%d%s", id, ext))
			if os.WriteFile(cp, data, 0o644) == nil {
				tx.Exec(`UPDATE books SET cover_path = ? WHERE id = ?`, cp, id)
			}
		}
	}
	if err := tx.Commit(); err != nil {
		return BookEntry{}, false, err
	}
	e, err := l.get(id)
	return e, false, err
}

// insertChapters stores the spine with titles taken from the TOC.
func insertChapters(tx *sql.Tx, bookID int64, b *epub.Book) error {
	titles := map[string]string{}
	var walk func([]epub.TOCEntry)
	walk = func(es []epub.TOCEntry) {
		for _, e := range es {
			h, _, _ := strings.Cut(e.Href, "#")
			if _, ok := titles[h]; !ok && e.Title != "" {
				titles[h] = e.Title
			}
			walk(e.Children)
		}
	}
	walk(b.TOC)
	for i, s := range b.Spine {
		if _, err := tx.Exec(`INSERT OR IGNORE INTO chapters (book_id, order_index, href, title) VALUES (?, ?, ?, ?)`,
			bookID, i, s.Href, titles[s.Href]); err != nil {
			return err
		}
	}
	return nil
}

// Remove deletes a book, its copied file, cover and annotations.
func (l *Library) Remove(id int64) error {
	var src, cover string
	if err := l.core.DB.QueryRow(`SELECT source_path, cover_path FROM books WHERE id = ?`, id).Scan(&src, &cover); err != nil {
		return err
	}
	l.core.forgetBook(id)
	if _, err := l.core.DB.Exec(`DELETE FROM books WHERE id = ?`, id); err != nil {
		return err
	}
	os.Remove(src)
	if cover != "" {
		os.Remove(cover)
	}
	l.core.emit("library:changed")
	return nil
}

func (l *Library) get(id int64) (BookEntry, error) {
	var e BookEntry
	var cover string
	err := l.core.DB.QueryRow(`SELECT id, title, author, cover_path, progress, imported_at, last_read_at FROM books WHERE id = ?`, id).
		Scan(&e.ID, &e.Title, &e.Author, &cover, &e.Progress, &e.ImportedAt, &e.LastReadAt)
	e.CoverURL = coverURL(e.ID, cover)
	return e, err
}

func fileHash(p string) (string, error) {
	f, err := os.Open(p)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil))[:32], nil
}

func copyFile(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	tmp := dst + ".part"
	out, err := os.Create(tmp)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		os.Remove(tmp)
		return err
	}
	if err := out.Close(); err != nil {
		os.Remove(tmp)
		return err
	}
	return os.Rename(tmp, dst)
}
