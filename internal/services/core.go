// Package services holds the Go services bound to the frontend through Wails.
// Each exported struct becomes a binding namespace (Library, Book, Highlight,
// Bookmark, Progress, Settings, TTS).
package services

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io/fs"
	"mime"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"epubreader/internal/epub"
	"epubreader/internal/store"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// Core is the state shared by all services. It is not bound to the frontend.
type Core struct {
	DataDir string
	DB      *sql.DB
	Models  fs.FS // embedded model resources (may be empty)

	mu    sync.Mutex
	ctx   context.Context
	books map[int64]*cachedBook
}

type cachedBook struct {
	book *epub.Book
	used time.Time
}

const maxOpenBooks = 4

// NewCore creates the data directory layout and opens the database.
func NewCore(models fs.FS) (*Core, error) {
	base, err := os.UserConfigDir()
	if err != nil {
		return nil, err
	}
	dir := filepath.Join(base, "EPUBReader")
	if v := os.Getenv("EPUBREADER_DATA_DIR"); v != "" {
		dir = v
	}
	for _, sub := range []string{"", "books", "covers", "models"} {
		if err := os.MkdirAll(filepath.Join(dir, sub), 0o755); err != nil {
			return nil, err
		}
	}
	db, err := store.Open(dir)
	if err != nil {
		return nil, err
	}
	return &Core{DataDir: dir, DB: db, Models: models, books: map[int64]*cachedBook{}}, nil
}

// Startup stores the Wails context; called from OnStartup.
func (c *Core) Startup(ctx context.Context) {
	c.mu.Lock()
	c.ctx = context.WithoutCancel(ctx)
	c.mu.Unlock()
}

// Shutdown closes open books and the database.
func (c *Core) Shutdown() {
	c.mu.Lock()
	for id, b := range c.books {
		b.book.Close()
		delete(c.books, id)
	}
	c.mu.Unlock()
	c.DB.Close()
}

func (c *Core) context() context.Context {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.ctx
}

func (c *Core) emit(event string, data ...any) {
	if ctx := c.context(); ctx != nil {
		runtime.EventsEmit(ctx, event, data...)
	}
}

// openBook returns the parsed EPUB for a library book, keeping a few open.
func (c *Core) openBook(id int64) (*epub.Book, error) {
	c.mu.Lock()
	if cb, ok := c.books[id]; ok {
		cb.used = time.Now()
		c.mu.Unlock()
		return cb.book, nil
	}
	c.mu.Unlock()

	var p string
	if err := c.DB.QueryRow(`SELECT source_path FROM books WHERE id = ?`, id).Scan(&p); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, fmt.Errorf("book %d is not in the library", id)
		}
		return nil, err
	}
	b, err := epub.Open(p)
	if err != nil {
		return nil, err
	}

	c.mu.Lock()
	defer c.mu.Unlock()
	if cb, ok := c.books[id]; ok { // opened concurrently
		b.Close()
		return cb.book, nil
	}
	if len(c.books) >= maxOpenBooks {
		var oldest int64
		var t time.Time
		for k, v := range c.books {
			if t.IsZero() || v.used.Before(t) {
				oldest, t = k, v.used
			}
		}
		c.books[oldest].book.Close()
		delete(c.books, oldest)
	}
	c.books[id] = &cachedBook{book: b, used: time.Now()}
	return b, nil
}

func (c *Core) forgetBook(id int64) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if cb, ok := c.books[id]; ok {
		cb.book.Close()
		delete(c.books, id)
	}
}

// resourceURL is the URL the web view uses for a file inside a book.
func resourceURL(bookID int64, archivePath string) string {
	parts := strings.Split(archivePath, "/")
	for i, p := range parts {
		parts[i] = url.PathEscape(p)
	}
	return "/epub/" + strconv.FormatInt(bookID, 10) + "/" + strings.Join(parts, "/")
}

func coverURL(bookID int64, coverPath string) string {
	if coverPath == "" {
		return ""
	}
	return "/covers/" + strconv.FormatInt(bookID, 10)
}

// ---- asset middleware ----

// Middleware serves book resources, covers and TTS model files to the web
// view. Everything else falls through to the frontend assets.
func (c *Core) Middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p := r.URL.Path
		switch {
		case strings.HasPrefix(p, "/epub/"):
			c.serveBookResource(w, strings.TrimPrefix(p, "/epub/"))
		case strings.HasPrefix(p, "/covers/"):
			c.serveCover(w, r, strings.TrimPrefix(p, "/covers/"))
		case strings.HasPrefix(p, "/tts/"):
			c.serveModelFile(w, r, strings.TrimPrefix(p, "/tts/"))
		default:
			next.ServeHTTP(w, r)
		}
	})
}

func (c *Core) serveBookResource(w http.ResponseWriter, rest string) {
	idStr, file, ok := strings.Cut(rest, "/")
	id, err := strconv.ParseInt(idStr, 10, 64)
	if !ok || err != nil {
		http.NotFound(w, nil)
		return
	}
	if dec, err := url.PathUnescape(file); err == nil {
		file = dec
	}
	b, err := c.openBook(id)
	if err != nil {
		http.Error(w, err.Error(), http.StatusNotFound)
		return
	}
	data, err := b.ReadFile(file)
	if err != nil {
		http.NotFound(w, nil)
		return
	}
	ct := contentType(file)
	if it, ok := b.ItemByHref(file); ok && it.MediaType != "" {
		ct = it.MediaType
	}
	w.Header().Set("Content-Type", ct)
	w.Header().Set("Cache-Control", "max-age=3600")
	w.Write(data)
}

func (c *Core) serveCover(w http.ResponseWriter, r *http.Request, idStr string) {
	id, err := strconv.ParseInt(idStr, 10, 64)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	var p string
	if err := c.DB.QueryRow(`SELECT cover_path FROM books WHERE id = ?`, id).Scan(&p); err != nil || p == "" {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", contentType(p))
	http.ServeFile(w, r, p)
}

// modelFS is the tiny-voca folder: a copy in the data directory takes
// precedence over the one embedded at build time.
func (c *Core) modelFS() fs.FS {
	local := filepath.Join(c.DataDir, "models", "tiny-voca")
	if _, err := os.Stat(filepath.Join(local, modelFile)); err == nil {
		return os.DirFS(local)
	}
	if c.Models != nil {
		if sub, err := fs.Sub(c.Models, "tiny-voca"); err == nil {
			return sub
		}
	}
	return nil
}

func (c *Core) serveModelFile(w http.ResponseWriter, r *http.Request, name string) {
	name = path.Clean(name)
	if name == "." || strings.HasPrefix(name, "..") {
		http.NotFound(w, r)
		return
	}
	mfs := c.modelFS()
	if mfs == nil {
		http.NotFound(w, r)
		return
	}
	data, err := fs.ReadFile(mfs, name)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", contentType(name))
	w.Write(data)
}

func contentType(name string) string {
	ext := strings.ToLower(path.Ext(name))
	switch ext {
	case ".js", ".mjs":
		return "text/javascript; charset=utf-8"
	case ".xhtml":
		return "application/xhtml+xml"
	case ".svg":
		return "image/svg+xml"
	case ".otf":
		return "font/otf"
	case ".ttf":
		return "font/ttf"
	case ".woff":
		return "font/woff"
	case ".woff2":
		return "font/woff2"
	case ".gguf":
		return "application/octet-stream"
	}
	if t := mime.TypeByExtension(ext); t != "" {
		return t
	}
	return "application/octet-stream"
}

func now() int64 { return time.Now().UnixMilli() }
