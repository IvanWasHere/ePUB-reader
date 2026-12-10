// Package epub reads DRM-free EPUB 2 and EPUB 3 files: the container, the
// package document (OPF), the spine, the table of contents (EPUB 3 nav.xhtml
// or EPUB 2 NCX) and the cover image.
package epub

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"net/url"
	"path"
	"reflect"
	"strings"
)

// ErrDRM is returned for files whose content is encrypted.
var ErrDRM = errors.New("this EPUB is DRM-protected and cannot be opened")

// Book is an opened EPUB archive.
type Book struct {
	zr       *zip.ReadCloser
	files    map[string]*zip.File
	opfPath  string
	opfDir   string
	Metadata Metadata
	Manifest map[string]ManifestItem // by id
	byHref   map[string]ManifestItem // by full path in the archive
	Spine    []SpineItem
	TOC      []TOCEntry
}

// Metadata is the subset of the OPF metadata the reader uses.
type Metadata struct {
	Title    string
	Author   string
	Language string
	CoverID  string // manifest id of the cover image, if any
}

// ManifestItem is one resource listed in the OPF manifest. Href is the full
// path inside the archive.
type ManifestItem struct {
	ID         string
	Href       string
	MediaType  string
	Properties string
}

// SpineItem is one entry in reading order. Href is the full archive path.
type SpineItem struct {
	ID     string
	Href   string
	Linear bool
}

// TOCEntry is a node of the table of contents. Href is a full archive path,
// optionally followed by "#fragment".
type TOCEntry struct {
	Title    string     `json:"title"`
	Href     string     `json:"href"`
	Children []TOCEntry `json:"children"`
}

// Open opens and parses the EPUB at filePath.
func Open(filePath string) (*Book, error) {
	zr, err := zip.OpenReader(filePath)
	if err != nil {
		return nil, fmt.Errorf("not a valid EPUB (zip) file: %w", err)
	}
	b := &Book{zr: zr, files: map[string]*zip.File{}}
	for _, f := range zr.File {
		b.files[f.Name] = f
	}
	if err := b.parse(); err != nil {
		zr.Close()
		return nil, err
	}
	return b, nil
}

// Close releases the archive.
func (b *Book) Close() error { return b.zr.Close() }

// ReadFile returns the bytes of a file inside the archive (full path).
func (b *Book) ReadFile(name string) ([]byte, error) {
	f, ok := b.files[name]
	if !ok {
		// Some archives percent-encode or differ in case; try a decoded match.
		if dec, err := url.PathUnescape(name); err == nil {
			f, ok = b.files[dec]
		}
		if !ok {
			for n, zf := range b.files {
				if strings.EqualFold(n, name) {
					f, ok = zf, true
					break
				}
			}
		}
		if !ok {
			return nil, fmt.Errorf("%s: not found in EPUB", name)
		}
	}
	rc, err := f.Open()
	if err != nil {
		return nil, err
	}
	defer rc.Close()
	return io.ReadAll(io.LimitReader(rc, 256<<20))
}

// Has reports whether the archive contains the given full path.
func (b *Book) Has(name string) bool { _, ok := b.files[name]; return ok }

// ItemByHref returns the manifest item for a full archive path.
func (b *Book) ItemByHref(href string) (ManifestItem, bool) {
	it, ok := b.byHref[href]
	return it, ok
}

// CoverHref returns the archive path of the cover image, or "".
func (b *Book) CoverHref() string {
	if b.Metadata.CoverID != "" {
		if it, ok := b.Manifest[b.Metadata.CoverID]; ok && strings.HasPrefix(it.MediaType, "image/") {
			return it.Href
		}
	}
	for _, it := range b.Manifest {
		if hasProp(it.Properties, "cover-image") {
			return it.Href
		}
	}
	for _, it := range b.Manifest {
		if strings.HasPrefix(it.MediaType, "image/") && strings.Contains(strings.ToLower(it.ID+it.Href), "cover") {
			return it.Href
		}
	}
	return ""
}

// ---- parsing ----

type xContainer struct {
	Rootfiles []struct {
		FullPath  string `xml:"full-path,attr"`
		MediaType string `xml:"media-type,attr"`
	} `xml:"rootfiles>rootfile"`
}

type xPackage struct {
	Metadata struct {
		Titles   []string `xml:"title"`
		Creators []string `xml:"creator"`
		Language []string `xml:"language"`
		Meta     []struct {
			Name     string `xml:"name,attr"`
			Content  string `xml:"content,attr"`
			Property string `xml:"property,attr"`
			Refines  string `xml:"refines,attr"`
		} `xml:"meta"`
	} `xml:"metadata"`
	Manifest []struct {
		ID         string `xml:"id,attr"`
		Href       string `xml:"href,attr"`
		MediaType  string `xml:"media-type,attr"`
		Properties string `xml:"properties,attr"`
	} `xml:"manifest>item"`
	Spine struct {
		Toc      string `xml:"toc,attr"`
		Itemrefs []struct {
			IDRef  string `xml:"idref,attr"`
			Linear string `xml:"linear,attr"`
		} `xml:"itemref"`
	} `xml:"spine"`
}

// newDecoder returns a tolerant XML decoder (HTML entities, unknown charsets).
// With htmlVoids it also auto-closes HTML void elements such as <br> or
// <meta>, which rescues sloppy XHTML but breaks well-formed EPUB 3 package
// documents, where <meta property="...">value</meta> has content. So documents
// are parsed as XML first and only retried with htmlVoids if that fails.
func newDecoder(r io.Reader, htmlVoids bool) *xml.Decoder {
	d := xml.NewDecoder(r)
	d.Strict = false
	if htmlVoids {
		d.AutoClose = xml.HTMLAutoClose
	}
	d.Entity = xml.HTMLEntity
	d.CharsetReader = func(_ string, in io.Reader) (io.Reader, error) { return in, nil }
	return d
}

// decodeXML decodes data into v (a pointer to a struct): as XML first, then,
// if that fails, once more treating HTML void elements as self-closing.
func decodeXML(data []byte, v any) error {
	err := newDecoder(bytes.NewReader(data), false).Decode(v)
	if err == nil {
		return nil
	}
	rv := reflect.ValueOf(v).Elem()
	rv.Set(reflect.Zero(rv.Type())) // drop anything the failed attempt filled in
	if newDecoder(bytes.NewReader(data), true).Decode(v) == nil {
		return nil
	}
	return err
}

func (b *Book) parse() error {
	if b.Has("META-INF/encryption.xml") {
		data, _ := b.ReadFile("META-INF/encryption.xml")
		// Font obfuscation is allowed; anything else means DRM.
		s := string(data)
		if strings.Contains(s, "EncryptedData") &&
			!strings.Contains(s, "http://www.idpf.org/2008/embedding") &&
			!strings.Contains(s, "http://ns.adobe.com/pdf/enc#RC") {
			return ErrDRM
		}
	}
	data, err := b.ReadFile("META-INF/container.xml")
	if err != nil {
		return fmt.Errorf("missing META-INF/container.xml: %w", err)
	}
	var c xContainer
	if err := decodeXML(data, &c); err != nil {
		return fmt.Errorf("bad container.xml: %w", err)
	}
	for _, rf := range c.Rootfiles {
		if rf.MediaType == "" || rf.MediaType == "application/oebps-package+xml" {
			b.opfPath = rf.FullPath
			break
		}
	}
	if b.opfPath == "" {
		return errors.New("container.xml names no package document")
	}
	b.opfDir = path.Dir(b.opfPath)
	if b.opfDir == "." {
		b.opfDir = ""
	}
	opf, err := b.ReadFile(b.opfPath)
	if err != nil {
		return err
	}
	var p xPackage
	if err := decodeXML(opf, &p); err != nil {
		return fmt.Errorf("bad package document: %w", err)
	}

	if len(p.Metadata.Titles) > 0 {
		b.Metadata.Title = clean(p.Metadata.Titles[0])
	}
	var authors []string
	for _, c := range p.Metadata.Creators {
		if c = clean(c); c != "" {
			authors = append(authors, c)
		}
	}
	b.Metadata.Author = strings.Join(authors, ", ")
	if len(p.Metadata.Language) > 0 {
		b.Metadata.Language = clean(p.Metadata.Language[0])
	}
	for _, m := range p.Metadata.Meta {
		if m.Name == "cover" {
			b.Metadata.CoverID = m.Content
		}
	}

	b.Manifest = map[string]ManifestItem{}
	b.byHref = map[string]ManifestItem{}
	navID := ""
	for _, it := range p.Manifest {
		mi := ManifestItem{ID: it.ID, Href: Resolve(b.opfPath, it.Href), MediaType: it.MediaType, Properties: it.Properties}
		b.Manifest[it.ID] = mi
		b.byHref[mi.Href] = mi
		if hasProp(it.Properties, "nav") {
			navID = it.ID
		}
	}
	for _, ir := range p.Spine.Itemrefs {
		it, ok := b.Manifest[ir.IDRef]
		if !ok {
			continue
		}
		b.Spine = append(b.Spine, SpineItem{ID: it.ID, Href: it.Href, Linear: ir.Linear != "no"})
	}
	if len(b.Spine) == 0 {
		return errors.New("the EPUB has no readable chapters (empty spine)")
	}

	// Table of contents: EPUB 3 nav first, EPUB 2 NCX as fallback.
	if navID != "" {
		if toc, err := b.parseNav(b.Manifest[navID].Href); err == nil && len(toc) > 0 {
			b.TOC = toc
		}
	}
	if len(b.TOC) == 0 {
		ncxID := p.Spine.Toc
		if ncxID == "" {
			for _, it := range b.Manifest {
				if it.MediaType == "application/x-dtbncx+xml" {
					ncxID = it.ID
				}
			}
		}
		if it, ok := b.Manifest[ncxID]; ok {
			if toc, err := b.parseNCX(it.Href); err == nil {
				b.TOC = toc
			}
		}
	}
	if len(b.TOC) == 0 {
		// No usable TOC: list the spine so navigation still works.
		for i, s := range b.Spine {
			b.TOC = append(b.TOC, TOCEntry{Title: fmt.Sprintf("Section %d", i+1), Href: s.Href})
		}
	}
	if b.Metadata.Title == "" {
		b.Metadata.Title = "Untitled"
	}
	return nil
}

type xNavPoint struct {
	Label   string `xml:"navLabel>text"`
	Content struct {
		Src string `xml:"src,attr"`
	} `xml:"content"`
	Children []xNavPoint `xml:"navPoint"`
}

func (b *Book) parseNCX(href string) ([]TOCEntry, error) {
	data, err := b.ReadFile(href)
	if err != nil {
		return nil, err
	}
	var n struct {
		Points []xNavPoint `xml:"navMap>navPoint"`
	}
	if err := decodeXML(data, &n); err != nil {
		return nil, err
	}
	var conv func([]xNavPoint) []TOCEntry
	conv = func(ps []xNavPoint) []TOCEntry {
		out := []TOCEntry{}
		for _, p := range ps {
			out = append(out, TOCEntry{Title: clean(p.Label), Href: Resolve(href, p.Content.Src), Children: conv(p.Children)})
		}
		return out
	}
	return conv(n.Points), nil
}

// parseNav walks the XHTML navigation document token by token and builds the
// tree from the <nav epub:type="toc"> list.
func (b *Book) parseNav(href string) ([]TOCEntry, error) {
	data, err := b.ReadFile(href)
	if err != nil {
		return nil, err
	}
	if toc := parseNavTokens(href, data, false); len(toc) > 0 {
		return toc, nil
	}
	return parseNavTokens(href, data, true), nil
}

func parseNavTokens(href string, data []byte, htmlVoids bool) []TOCEntry {
	d := newDecoder(bytes.NewReader(data), htmlVoids)
	var (
		inTOC    bool
		navDepth int
		root     []TOCEntry
		stack    []*[]TOCEntry // current list being filled, per <ol>
		cur      *TOCEntry     // the <li>'s entry being built
		liStack  []*TOCEntry
		inLabel  bool
		label    strings.Builder
	)
	for {
		tok, err := d.Token()
		if err == io.EOF {
			break
		}
		if err != nil {
			break
		}
		switch t := tok.(type) {
		case xml.StartElement:
			name := strings.ToLower(t.Name.Local)
			if name == "nav" {
				if inTOC {
					navDepth++
					continue
				}
				for _, a := range t.Attr {
					if a.Name.Local == "type" && hasProp(a.Value, "toc") {
						inTOC, navDepth = true, 0
					}
				}
				continue
			}
			if !inTOC {
				continue
			}
			switch name {
			case "ol":
				if len(stack) == 0 {
					stack = append(stack, &root)
				} else if cur != nil {
					stack = append(stack, &cur.Children)
				} else {
					stack = append(stack, stack[len(stack)-1])
				}
			case "li":
				if len(stack) == 0 {
					continue
				}
				list := stack[len(stack)-1]
				*list = append(*list, TOCEntry{Children: []TOCEntry{}})
				cur = &(*list)[len(*list)-1]
				liStack = append(liStack, cur)
			case "a", "span":
				if cur != nil && cur.Title == "" {
					inLabel = true
					label.Reset()
					if name == "a" {
						for _, a := range t.Attr {
							if a.Name.Local == "href" {
								cur.Href = Resolve(href, a.Value)
							}
						}
					}
				}
			}
		case xml.EndElement:
			name := strings.ToLower(t.Name.Local)
			if !inTOC {
				continue
			}
			switch name {
			case "nav":
				if navDepth == 0 {
					return root
				}
				navDepth--
			case "ol":
				if len(stack) > 0 {
					stack = stack[:len(stack)-1]
				}
			case "li":
				if len(liStack) > 0 {
					liStack = liStack[:len(liStack)-1]
				}
				if len(liStack) > 0 {
					cur = liStack[len(liStack)-1]
				} else {
					cur = nil
				}
			case "a", "span":
				if inLabel && cur != nil {
					cur.Title = clean(label.String())
					inLabel = false
				}
			}
		case xml.CharData:
			if inLabel {
				label.Write(t)
			}
		}
	}
	return root
}

// Resolve resolves ref relative to the archive path base (a file path). The
// fragment, if any, is kept. Absolute URLs (http:, mailto:, data:) are
// returned unchanged.
func Resolve(base, ref string) string {
	if ref == "" {
		return base
	}
	if u, err := url.Parse(ref); err == nil && u.Scheme != "" {
		return ref
	}
	frag := ""
	if i := strings.IndexByte(ref, '#'); i >= 0 {
		ref, frag = ref[:i], ref[i:]
	}
	if ref == "" {
		return base + frag
	}
	if dec, err := url.PathUnescape(ref); err == nil {
		ref = dec
	}
	dir := path.Dir(base)
	if dir == "." {
		dir = ""
	}
	p := path.Clean(path.Join(dir, ref))
	p = strings.TrimPrefix(p, "/")
	return p + frag
}

func hasProp(props, want string) bool {
	for _, p := range strings.Fields(props) {
		if p == want {
			return true
		}
	}
	return false
}

func clean(s string) string { return strings.Join(strings.Fields(s), " ") }
